import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  buildClearSessionCookieHeader,
  buildClearWebAuthnChallengeCookie,
  buildSessionCookieHeader,
  buildWebAuthnChallengeCookie,
  createSessionToken,
  getSessionFromRequest,
  hashPassword,
  readWebAuthnChallenge,
  toPublicUser,
  verifyPassword,
} from './_lib/auth.js';
import {
  checkRateLimit,
  getClientIp,
  parseCookies,
  readJsonBody,
  sanitizeString,
  sendJson,
} from './_lib/http.js';
import { moderateTextServer } from './_lib/moderation.js';
import {
  createDefaultSiteConfig,
  F3DN_OWNER_EMAILS,
  F3DN_ROOT_ADMIN_EMAIL,
  F3DN_SPECIAL_UID,
  getStorageMode,
  mutateDb,
  normalizeSiteConfig,
  readDb,
  resolveUidForUser,
  serializePostForActor,
} from './_lib/store.js';
import type {
  ActivityEvent,
  ChatAttachment,
  CustomGalleryImage,
  SiteConfig,
  SiteContentOverrides,
  DatabaseState,
  DbUser,
  GameScoreEntry,
  GamesProgressPayload,
  PostCodeSnippet,
  PublicUser,
  StoredAiMessage,
  StoredChatMessage,
  StoredCommunityPost,
  StoredDirectMessage,
  ThreadSection,
} from './_lib/types.js';

const STARTED_AT = Date.now();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEFAULT_BIO = 'FPT 3 Da Nang · FTC Team #25152 — Robotics, STEM & Innovation';
const DEFAULT_FOLLOWS = ['f3dn.25152'];

function normalizeHandle(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32);
}

function getActorId(req: IncomingMessage, session: ReturnType<typeof getSessionFromRequest>): string {
  if (session?.id) return session.id;
  const headerId = req.headers['x-f3dn-client'];
  if (typeof headerId === 'string' && headerId.trim()) {
    return `anon_${headerId.trim().slice(0, 48)}`;
  }
  return `ip_${getClientIp(req)}`;
}

async function parseBodyOrError(
  req: IncomingMessage,
  res: ServerResponse
): Promise<Record<string, unknown> | null> {
  try {
    return await readJsonBody(req);
  } catch (err) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      sendJson(res, 413, { error: 'Dữ liệu gửi lên vượt quá giới hạn cho phép (1.5 MB).' });
      return null;
    }
    sendJson(res, 400, { error: 'Dữ liệu JSON không hợp lệ.' });
    return null;
  }
}

function isOwnerIdentity(email?: string): boolean {
  const cleanEmail = (email || '').trim().toLowerCase();
  return (F3DN_OWNER_EMAILS as readonly string[]).includes(cleanEmail);
}

function isAdminIdentity(email?: string, username?: string): boolean {
  const configuredEmails = (
    process.env.ADMIN_EMAILS ||
    'vunguyen4490@gmail.com,lebathiennhan2010@gmail.com,f3dn43.25152@gmail.com'
  )
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const configuredUsers = (
    process.env.ADMIN_USERNAMES || 'lebathiennhan2010,f3dn.25152'
  )
    .split(',')
    .map((u) => u.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanUser = (username || '').trim().toLowerCase().replace(/^@/, '');
  return (
    isOwnerIdentity(cleanEmail) ||
    (Boolean(cleanEmail) && configuredEmails.includes(cleanEmail)) ||
    (Boolean(cleanUser) && configuredUsers.includes(cleanUser))
  );
}

function normalizeThreadSection(raw: unknown): ThreadSection {
  if (raw === 'qa' || raw === 'general' || raw === 'admin-share') return raw;
  return 'general';
}

function sanitizeCodeSnippet(raw: unknown): PostCodeSnippet | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const code = typeof obj.code === 'string' ? obj.code.trim().slice(0, 6000) : '';
  if (!code) return undefined;
  const lang = sanitizeString(obj.lang, 24).toLowerCase() || 'text';
  return { lang, code };
}

function sanitizeActivityType(raw: unknown): 'photo' | 'code' | 'activity' | undefined {
  if (raw === 'photo' || raw === 'code' || raw === 'activity') return raw;
  return undefined;
}

function pushActivity(
  db: DatabaseState,
  actorId: string,
  type: ActivityEvent['type'],
  summary: string,
  targetId?: string
): void {
  db.activityLog = db.activityLog || [];
  db.activityLog.unshift({
    id: `act-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    actorId,
    type,
    targetId,
    summary: summary.slice(0, 140),
    createdAt: new Date().toISOString(),
  });
  if (db.activityLog.length > 1500) {
    db.activityLog.length = 1500;
  }
}

function sanitizeAiMessages(raw: unknown): StoredAiMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredAiMessage[] = [];
  for (const item of raw.slice(-60)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const role = obj.role === 'user' || obj.role === 'assistant' ? obj.role : null;
    const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 12000) : '';
    if (!role || !content) continue;
    const id = sanitizeString(obj.id, 64) || `ai-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const createdAt =
      typeof obj.createdAt === 'string' && Number.isFinite(Date.parse(obj.createdAt))
        ? obj.createdAt
        : new Date().toISOString();

    let meta: StoredAiMessage['meta'];
    if (obj.meta && typeof obj.meta === 'object' && !Array.isArray(obj.meta)) {
      const m = obj.meta as Record<string, unknown>;
      meta = {
        source: m.source === 'online' || m.source === 'offline' ? m.source : undefined,
        model: sanitizeString(m.model, 64) || undefined,
        elapsedMs: typeof m.elapsedMs === 'number' && Number.isFinite(m.elapsedMs) ? Math.max(0, Math.round(m.elapsedMs)) : undefined,
        stopped: typeof m.stopped === 'boolean' ? m.stopped : undefined,
        thoughts: Array.isArray(m.thoughts)
          ? m.thoughts.filter((t): t is string => typeof t === 'string').map((t) => t.slice(0, 200)).slice(0, 8)
          : undefined,
        citations: Array.isArray(m.citations)
          ? m.citations
              .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
              .slice(0, 8)
              .map((c) => ({
                id: sanitizeString(c.id, 64),
                title: sanitizeString(c.title, 160),
                category: sanitizeString(c.category, 64),
              }))
              .filter((c) => c.id && c.title)
          : undefined,
      };
    }

    out.push({ id, role, content, createdAt, meta });
  }
  return out;
}

function getClientHeaderActorId(req: IncomingMessage): string | null {
  const headerId = req.headers['x-f3dn-client'];
  if (typeof headerId === 'string' && headerId.trim()) {
    return `anon_${headerId.trim().slice(0, 48)}`;
  }
  return null;
}

function sanitizeAttachments(raw: unknown): ChatAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const cleaned: ChatAttachment[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = sanitizeString(obj.name, 120);
    if (!name) continue;
    const size = typeof obj.size === 'number' && Number.isFinite(obj.size) ? Math.max(0, Math.min(obj.size, 25_000_000)) : 0;
    const ext = sanitizeString(obj.ext, 16) || 'file';
    const previewUrl =
      typeof obj.previewUrl === 'string' &&
      ((obj.previewUrl.startsWith('data:image/') && obj.previewUrl.length <= 350_000) ||
        obj.previewUrl.startsWith('/assets/'))
        ? obj.previewUrl
        : undefined;
    cleaned.push({ name, size, ext, previewUrl });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url || '/', 'http://localhost');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = (req.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-F3DN-Client, X-Admin-Key',
    });
    res.end();
    return;
  }

  const session = getSessionFromRequest(req);
  const ip = getClientIp(req);

  // ---------------------------------------------------------------------------
  // 1. Health & Metrics
  // ---------------------------------------------------------------------------
  if (path === '/api/health' && method === 'GET') {
    const db = await readDb();
    return sendJson(res, 200, {
      ok: true,
      service: 'f3dn-25152-api',
      storage: getStorageMode(),
      uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
      stats: {
        visitors: db.visitors,
        users: db.users.length,
        posts: db.posts.length,
        chat: db.chat.length,
        contacts: db.contacts.length,
        gameScores: db.gameScores.length,
      },
      timestamp: new Date().toISOString(),
    });
  }

  if (path === '/api/metrics' && method === 'GET') {
    const db = await readDb();
    return sendJson(res, 200, {
      visitors: db.visitors,
      postsCount: db.posts.length,
      membersCount: db.users.length,
      chatCount: db.chat.length,
    });
  }

  if (path === '/api/metrics/visit' && method === 'POST') {
    const visitors = await mutateDb((db) => {
      db.visitors = (db.visitors || 0) + 1;
      return db.visitors;
    });
    return sendJson(res, 200, { visitors });
  }

  // ---------------------------------------------------------------------------
  // 2. Authentication & Profile
  // ---------------------------------------------------------------------------
  if (path === '/api/auth/me' && method === 'GET') {
    if (!session) {
      return sendJson(res, 200, { user: null, followedHandles: DEFAULT_FOLLOWS });
    }
    const db = await readDb();
    let dbUser = db.users.find((u) => u.id === session.id || u.username === session.username);
    if (dbUser) {
      const shouldBeAdmin = isAdminIdentity(dbUser.email, dbUser.username) && dbUser.role !== 'admin';
      const expectedSpecialUid = dbUser.email.toLowerCase() === F3DN_ROOT_ADMIN_EMAIL ? F3DN_SPECIAL_UID : undefined;
      const needsUid = !dbUser.uid || (Boolean(expectedSpecialUid) && dbUser.uid !== expectedSpecialUid);
      if (shouldBeAdmin || needsUid) {
        dbUser =
          (await mutateDb<DbUser | null>((mut) => {
            const target = mut.users.find((u) => u.id === dbUser!.id || u.username === dbUser!.username);
            if (!target) return null;
            target.uid = resolveUidForUser(mut, target.email, target.uid);
            if (isAdminIdentity(target.email, target.username)) target.role = 'admin';
            target.updatedAt = new Date().toISOString();
            return target;
          })) || dbUser;
      }
      const pub = toPublicUser(dbUser);
      const extraHeaders =
        pub.role !== session.role
          ? { 'Set-Cookie': buildSessionCookieHeader(createSessionToken(pub)) }
          : undefined;
      return sendJson(
        res,
        200,
        {
          user: pub,
          followedHandles: dbUser.followedHandles?.length ? dbUser.followedHandles : DEFAULT_FOLLOWS,
        },
        extraHeaders
      );
    }
    const fallbackUser: PublicUser = {
      id: session.id,
      username: session.username,
      displayName: session.displayName,
      role: isAdminIdentity(undefined, session.username) ? 'admin' : session.role,
      bio: DEFAULT_BIO,
    };
    return sendJson(res, 200, { user: fallbackUser, followedHandles: DEFAULT_FOLLOWS });
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const rl = checkRateLimit(`auth_reg:${ip}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const rawUsername = sanitizeString(body.username, 40);
    const username = normalizeHandle(rawUsername);
    const email = sanitizeString(body.email, 120).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const displayName = sanitizeString(body.displayName || rawUsername, 48) || username;

    if (username.length < 2) {
      return sendJson(res, 400, { field: 'username', error: 'Tên tài khoản phải có ít nhất 2 ký tự hợp lệ.' });
    }
    if (!EMAIL_RE.test(email)) {
      return sendJson(res, 400, { field: 'email', error: 'Địa chỉ email không hợp lệ.' });
    }
    if (password.length < 8 || !/\d/.test(password) || !/[^A-Za-z0-9\s]/.test(password)) {
      return sendJson(res, 400, {
        field: 'password',
        error: 'Mật khẩu cần ít nhất 8 ký tự, gồm 1 chữ số và 1 ký tự đặc biệt.',
      });
    }

    const result = await mutateDb<{ error?: string; field?: string; user?: DbUser }>((db) => {
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        return { field: 'email', error: 'Email này đã được đăng ký.' };
      }
      if (db.users.some((u) => u.username.toLowerCase() === username)) {
        return { field: 'username', error: 'Tên tài khoản này đã được sử dụng.' };
      }
      const { hash, salt } = hashPassword(password);
      const now = new Date().toISOString();
      const newUser: DbUser = {
        id: `u_${crypto.randomBytes(6).toString('hex')}`,
        uid: resolveUidForUser(db, email),
        username,
        email,
        displayName,
        role: isAdminIdentity(email, username) ? 'admin' : 'member',
        bio: DEFAULT_BIO,
        passwordHash: hash,
        passwordSalt: salt,
        followedHandles: [...DEFAULT_FOLLOWS],
        createdAt: now,
        updatedAt: now,
      };
      db.users.push(newUser);
      return { user: newUser };
    });

    if (result.error || !result.user) {
      return sendJson(res, 409, { field: result.field, error: result.error || 'Không thể đăng ký.' });
    }

    const publicUser = toPublicUser(result.user);
    const token = createSessionToken(publicUser);
    return sendJson(
      res,
      201,
      { user: publicUser, followedHandles: result.user.followedHandles },
      { 'Set-Cookie': buildSessionCookieHeader(token) }
    );
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const rl = checkRateLimit(`auth_login:${ip}`, 20, 10 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Quá nhiều lần thử đăng nhập. Vui lòng đợi vài phút.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const emailInput = sanitizeString(body.email, 120).toLowerCase();
    const usernameInput = normalizeHandle(sanitizeString(body.username, 40));
    const password = typeof body.password === 'string' ? body.password : '';

    if (!emailInput && !usernameInput) {
      return sendJson(res, 400, { field: 'email', error: 'Vui lòng nhập email hoặc tên tài khoản.' });
    }
    if (password.length < 4) {
      return sendJson(res, 400, { field: 'password', error: 'Mật khẩu cần ít nhất 4 ký tự.' });
    }

    const db = await readDb();
    const matched = db.users.find(
      (u) =>
        (emailInput && u.email.toLowerCase() === emailInput) ||
        (usernameInput && u.username.toLowerCase() === usernameInput)
    );

    if (!matched) {
      return sendJson(res, 401, {
        field: 'email',
        error: 'Tài khoản chưa tồn tại. Vui lòng chuyển sang tab Đăng ký để tạo tài khoản.',
      });
    }

    if (!verifyPassword(password, matched.passwordHash, matched.passwordSalt)) {
      return sendJson(res, 401, {
        field: 'password',
        error: 'Mật khẩu không chính xác. Vui lòng thử lại.',
      });
    }

    const publicUser = toPublicUser(matched);
    const token = createSessionToken(publicUser);
    return sendJson(
      res,
      200,
      { user: publicUser, followedHandles: matched.followedHandles },
      { 'Set-Cookie': buildSessionCookieHeader(token) }
    );
  }

  if (path === '/api/auth/profile' && method === 'PATCH') {
    if (!session) {
      return sendJson(res, 401, { error: 'Vui lòng đăng nhập để cập nhật hồ sơ.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    // UID is permanently locked and cannot be modified
    if (body.uid !== undefined) {
      return sendJson(res, 403, {
        field: 'uid',
        error: 'UID được khóa cứng vĩnh viễn và không thể thay đổi.',
      });
    }

    const USERNAME_COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000; // 3 months (90 days)
    const DISPLAY_NAME_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

    const hasDisplayName = typeof body.displayName === 'string';
    const hasUsername = typeof body.username === 'string';
    const hasBio = typeof body.bio === 'string';
    const hasAvatar = typeof body.avatarUrl === 'string' || body.avatarUrl === null;

    const nextDisplayName = hasDisplayName ? sanitizeString(body.displayName, 48) : '';
    const nextUsername = hasUsername ? normalizeHandle(sanitizeString(body.username, 36)) : '';
    const nextBio = hasBio ? sanitizeString(body.bio, 240) : '';

    let nextAvatar: string | undefined | null = undefined;
    if (hasAvatar) {
      if (body.avatarUrl === null || body.avatarUrl === '') {
        nextAvatar = null; // explicitly clear avatar
      } else if (typeof body.avatarUrl === 'string') {
        const rawAv = body.avatarUrl.trim();
        const isValidDataImg = rawAv.startsWith('data:image/') && rawAv.length <= 350_000;
        const isValidHttps = /^https:\/\/[^\s]{4,500}$/i.test(rawAv);
        if (!isValidDataImg && !isValidHttps) {
          return sendJson(res, 400, {
            field: 'avatarUrl',
            error: 'Ảnh đại diện không hợp lệ (chỉ hỗ trợ ảnh tải lên ≤ 350KB hoặc link https://).',
          });
        }
        nextAvatar = rawAv;
      }
    }

    if (hasDisplayName && nextDisplayName.length < 2) {
      return sendJson(res, 400, {
        field: 'displayName',
        error: 'Tên hiển thị phải có ít nhất 2 ký tự.',
      });
    }
    if (hasUsername && nextUsername.length < 2) {
      return sendJson(res, 400, {
        field: 'username',
        error: 'Username phải có ít nhất 2 ký tự (chữ thường, số, ., _, -).',
      });
    }

    const formatDateVi = (ms: number): string => {
      const d = new Date(ms);
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      return `${dd}/${mm}/${yyyy}`;
    };

    const outcome = await mutateDb<{ user?: DbUser; status?: number; field?: string; error?: string }>((db) => {
      const user = db.users.find((u) => u.id === session.id || u.username === session.username);
      if (!user) return { status: 404, error: 'Không tìm thấy tài khoản.' };

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // 1. Validate Username change (3 months = 90 days cooldown)
      const isChangingUsername = hasUsername && nextUsername.toLowerCase() !== user.username.toLowerCase();
      if (isChangingUsername) {
        if (user.usernameChangedAt) {
          const lastMs = Date.parse(user.usernameChangedAt);
          if (Number.isFinite(lastMs) && nowMs - lastMs < USERNAME_COOLDOWN_MS) {
            const unlockMs = lastMs + USERNAME_COOLDOWN_MS;
            const daysLeft = Math.max(1, Math.ceil((unlockMs - nowMs) / (24 * 60 * 60 * 1000)));
            return {
              status: 429,
              field: 'username',
              error: `Bạn chỉ có thể đổi username 3 tháng/lần. Còn ${daysLeft} ngày nữa (sau ${formatDateVi(unlockMs)}).`,
            };
          }
        }
        const taken = db.users.some(
          (u) => u.id !== user.id && u.username.toLowerCase() === nextUsername.toLowerCase()
        );
        if (taken) {
          return { status: 409, field: 'username', error: 'Username này đã có người sử dụng.' };
        }
      }

      // 2. Validate Display Name change (7 days cooldown)
      const isChangingDisplayName = hasDisplayName && nextDisplayName !== user.displayName;
      if (isChangingDisplayName) {
        if (user.displayNameChangedAt) {
          const lastMs = Date.parse(user.displayNameChangedAt);
          if (Number.isFinite(lastMs) && nowMs - lastMs < DISPLAY_NAME_COOLDOWN_MS) {
            const unlockMs = lastMs + DISPLAY_NAME_COOLDOWN_MS;
            const daysLeft = Math.max(1, Math.ceil((unlockMs - nowMs) / (24 * 60 * 60 * 1000)));
            return {
              status: 429,
              field: 'displayName',
              error: `Bạn chỉ có thể đổi tên hiển thị 7 ngày/lần. Còn ${daysLeft} ngày nữa (sau ${formatDateVi(unlockMs)}).`,
            };
          }
        }
      }

      // Apply validated updates
      const oldUsername = user.username;
      if (isChangingUsername) {
        user.username = nextUsername;
        user.usernameChangedAt = nowIso;
        // Keep user's posts & comments handle in sync
        for (const post of db.posts) {
          if (post.authorId === user.id || post.authorHandle.toLowerCase() === oldUsername.toLowerCase()) {
            post.authorHandle = nextUsername;
          }
          for (const c of post.comments) {
            if (c.authorId === user.id || c.author.toLowerCase() === oldUsername.toLowerCase()) {
              c.author = nextUsername;
            }
          }
        }
      }

      if (isChangingDisplayName) {
        user.displayName = nextDisplayName;
        user.displayNameChangedAt = nowIso;
        for (const post of db.posts) {
          if (post.authorId === user.id) post.author = nextDisplayName;
        }
        for (const msg of db.chat) {
          if (msg.authorId === user.id) msg.author = nextDisplayName;
        }
      }

      if (hasBio) {
        user.bio = nextBio || DEFAULT_BIO;
      }

      if (Array.isArray(body.interests)) {
        user.interests = body.interests
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().slice(0, 28))
          .filter(Boolean)
          .slice(0, 8);
      }

      if (typeof body.websiteUrl === 'string') {
        const rawLink = body.websiteUrl.trim().slice(0, 200);
        if (!rawLink) {
          delete user.websiteUrl;
        } else if (/^https?:\/\/[^\s]+$/i.test(rawLink)) {
          user.websiteUrl = rawLink;
        } else if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(rawLink)) {
          user.websiteUrl = `https://${rawLink}`;
        }
      }

      if (typeof body.showRecentViews === 'boolean') {
        user.showRecentViews = body.showRecentViews;
      }

      if (typeof body.isPrivateProfile === 'boolean') {
        user.isPrivateProfile = body.isPrivateProfile;
      }

      if (nextAvatar === null) {
        delete user.avatarUrl;
      } else if (typeof nextAvatar === 'string') {
        user.avatarUrl = nextAvatar;
      }

      user.updatedAt = nowIso;
      return { user };
    });

    if (outcome.error || !outcome.user) {
      return sendJson(res, outcome.status || 400, {
        field: outcome.field,
        error: outcome.error || 'Không thể cập nhật hồ sơ.',
      });
    }

    const publicUser = toPublicUser(outcome.user);
    const token = createSessionToken(publicUser);
    return sendJson(
      res,
      200,
      { user: publicUser },
      { 'Set-Cookie': buildSessionCookieHeader(token) }
    );
  }

  if (path === '/api/auth/change-password' && method === 'POST') {
    if (!session) {
      return sendJson(res, 401, { error: 'Vui lòng đăng nhập để đổi mật khẩu.' });
    }
    const rl = checkRateLimit(`auth_pw:${ip}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Bạn đã thử đổi mật khẩu quá nhiều lần. Vui lòng đợi vài phút.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (currentPassword.length < 4) {
      return sendJson(res, 400, { field: 'currentPassword', error: 'Vui lòng nhập mật khẩu hiện tại.' });
    }
    if (newPassword.length < 8 || !/\d/.test(newPassword) || !/[^A-Za-z0-9\s]/.test(newPassword)) {
      return sendJson(res, 400, {
        field: 'newPassword',
        error: 'Mật khẩu mới cần ít nhất 8 ký tự, gồm 1 chữ số và 1 ký tự đặc biệt.',
      });
    }
    if (newPassword === currentPassword) {
      return sendJson(res, 400, {
        field: 'newPassword',
        error: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
      });
    }

    const result = await mutateDb<{ error?: string; field?: string; user?: DbUser }>((db) => {
      const user = db.users.find((u) => u.id === session.id || u.username === session.username);
      if (!user) {
        return { error: 'Tài khoản này chưa có mật khẩu trên máy chủ (hoặc đăng nhập nhanh).' };
      }
      if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
        return { field: 'currentPassword', error: 'Mật khẩu hiện tại không chính xác.' };
      }
      const { hash, salt } = hashPassword(newPassword);
      user.passwordHash = hash;
      user.passwordSalt = salt;
      user.updatedAt = new Date().toISOString();
      return { user };
    });

    if (result.error || !result.user) {
      const status = result.field === 'currentPassword' ? 401 : 404;
      return sendJson(res, status, { field: result.field, error: result.error || 'Không thể đổi mật khẩu.' });
    }

    const publicUser = toPublicUser(result.user);
    const token = createSessionToken(publicUser);
    return sendJson(
      res,
      200,
      { ok: true, user: publicUser },
      { 'Set-Cookie': buildSessionCookieHeader(token) }
    );
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    return sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': buildClearSessionCookieHeader() }
    );
  }

  // Google OAuth 2.0
  if (path === '/api/auth/providers' && method === 'GET') {
    const googleEnabled = Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
    );
    return sendJson(res, 200, { google: googleEnabled, passkey: true });
  }

  // ---------------------------------------------------------------------------
  // 2a. WebAuthn Passkeys (Register & Sign-In via Face ID / Touch ID / Windows Hello)
  // ---------------------------------------------------------------------------
  if (path.startsWith('/api/auth/passkey/')) {
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = typeof protoHeader === 'string' && protoHeader ? protoHeader.split(',')[0].trim() : 'http';
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:5173';
    const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader).split(',')[0].trim();
    const expectedOrigin = `${proto}://${host}`;
    const rpID = host.replace(/:\d+$/, '');
    const rpName = 'F3DN · FTC #25152';

    if (path === '/api/auth/passkey/list' && method === 'GET') {
      if (!session) return sendJson(res, 401, { error: 'Vui lòng đăng nhập.' });
      const db = await readDb();
      const user = db.users.find((u) => u.id === session.id);
      if (!user) return sendJson(res, 404, { error: 'Không tìm thấy tài khoản.' });
      return sendJson(res, 200, {
        passkeys: (user.passkeys || []).map((pk) => ({
          id: pk.id,
          deviceName: pk.deviceName,
          createdAt: pk.createdAt,
        })),
      });
    }

    const delPkMatch = path.match(/^\/api\/auth\/passkey\/([^/]+)$/);
    if (delPkMatch && method === 'DELETE') {
      if (!session) return sendJson(res, 401, { error: 'Vui lòng đăng nhập.' });
      const pkId = decodeURIComponent(delPkMatch[1]);
      const updated = await mutateDb<DbUser | null>((db) => {
        const user = db.users.find((u) => u.id === session.id);
        if (!user || !user.passkeys) return null;
        const idx = user.passkeys.findIndex((p) => p.id === pkId);
        if (idx === -1) return null;
        user.passkeys.splice(idx, 1);
        user.updatedAt = new Date().toISOString();
        return user;
      });
      if (!updated) return sendJson(res, 404, { error: 'Không tìm thấy Passkey.' });
      return sendJson(res, 200, { ok: true, user: toPublicUser(updated) });
    }

    if (path === '/api/auth/passkey/register/options' && method === 'POST') {
      if (!session) return sendJson(res, 401, { error: 'Vui lòng đăng nhập trước khi thêm Passkey.' });
      const db = await readDb();
      const user = db.users.find((u) => u.id === session.id);
      if (!user) return sendJson(res, 404, { error: 'Không tìm thấy tài khoản.' });

      const options = await generateRegistrationOptions({
        rpName,
        rpID,
        userName: user.email || user.username,
        userDisplayName: user.displayName || user.username,
        attestationType: 'none',
        excludeCredentials: (user.passkeys || []).map((pk) => ({
          id: pk.id,
          transports: pk.transports as AuthenticatorTransport[] | undefined,
        })),
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'preferred',
        },
      });

      res.setHeader('Set-Cookie', buildWebAuthnChallengeCookie(options.challenge, user.id));
      return sendJson(res, 200, { options });
    }

    if (path === '/api/auth/passkey/register/verify' && method === 'POST') {
      if (!session) return sendJson(res, 401, { error: 'Vui lòng đăng nhập.' });
      const ch = readWebAuthnChallenge(req);
      if (!ch || ch.userId !== session.id) {
        return sendJson(res, 400, { error: 'Phiên tạo Passkey đã hết hạn, vui lòng thử lại.' });
      }
      const body = await parseBodyOrError(req, res);
      if (!body || !body.response) return sendJson(res, 400, { error: 'Thiếu dữ liệu xác thực Passkey.' });

      try {
        const verification = await verifyRegistrationResponse({
          response: body.response as RegistrationResponseJSON,
          expectedChallenge: ch.challenge,
          expectedOrigin,
          expectedRPID: rpID,
          requireUserVerification: false,
        });

        if (!verification.verified || !verification.registrationInfo) {
          return sendJson(res, 400, { error: 'Không thể xác minh Passkey từ thiết bị.' });
        }

        const { credential } = verification.registrationInfo;
        const deviceName =
          sanitizeString(body.deviceName, 60) || 'Passkey thiết bị này';
        const now = new Date().toISOString();

        const updatedUser = await mutateDb<DbUser | null>((db) => {
          const user = db.users.find((u) => u.id === session.id);
          if (!user) return null;
          user.passkeys = user.passkeys || [];
          const exists = user.passkeys.some((p) => p.id === credential.id);
          if (!exists) {
            user.passkeys.push({
              id: credential.id,
              publicKey: Buffer.from(credential.publicKey).toString('base64url'),
              counter: credential.counter,
              transports: credential.transports,
              deviceName,
              createdAt: now,
            });
          }
          user.updatedAt = now;
          return user;
        });

        if (!updatedUser) return sendJson(res, 404, { error: 'Không tìm thấy tài khoản.' });
        res.setHeader('Set-Cookie', buildClearWebAuthnChallengeCookie());
        return sendJson(res, 200, {
          ok: true,
          user: toPublicUser(updatedUser),
          passkey: { id: credential.id, deviceName, createdAt: now },
        });
      } catch (err) {
        return sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Xác minh Passkey thất bại.',
        });
      }
    }

    if (path === '/api/auth/passkey/login/options' && method === 'POST') {
      const body = (await parseBodyOrError(req, res)) || {};
      const identifier = sanitizeString(body.identifier, 120).trim().toLowerCase();
      const db = await readDb();

      let allowCredentials: Array<{ id: string; transports?: AuthenticatorTransport[] }> | undefined;
      if (identifier) {
        const cleanHandle = identifier.replace(/^@/, '');
        const matched = db.users.find(
          (u) => u.email.toLowerCase() === identifier || u.username.toLowerCase() === cleanHandle
        );
        if (matched && matched.passkeys && matched.passkeys.length > 0) {
          allowCredentials = matched.passkeys.map((pk) => ({
            id: pk.id,
            transports: pk.transports as AuthenticatorTransport[] | undefined,
          }));
        }
      }

      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'preferred',
        ...(allowCredentials ? { allowCredentials } : {}),
      });

      res.setHeader('Set-Cookie', buildWebAuthnChallengeCookie(options.challenge));
      return sendJson(res, 200, { options });
    }

    if (path === '/api/auth/passkey/login/verify' && method === 'POST') {
      const ch = readWebAuthnChallenge(req);
      if (!ch) {
        return sendJson(res, 400, { error: 'Phiên đăng nhập Passkey đã hết hạn, vui lòng thử lại.' });
      }
      const body = await parseBodyOrError(req, res);
      if (!body || !body.response) return sendJson(res, 400, { error: 'Thiếu dữ liệu Passkey.' });

      const authResponse = body.response as AuthenticationResponseJSON;
      const db = await readDb();
      let matchedUser: DbUser | undefined;
      let matchedPkIdx = -1;

      for (const u of db.users) {
        const idx = (u.passkeys || []).findIndex((pk) => pk.id === authResponse.id);
        if (idx >= 0) {
          matchedUser = u;
          matchedPkIdx = idx;
          break;
        }
      }

      if (!matchedUser || matchedPkIdx === -1 || !matchedUser.passkeys) {
        return sendJson(res, 404, {
          error: 'Không tìm thấy Passkey này trên hệ thống. Hãy đăng nhập bằng Email/Google rồi thêm Passkey trước.',
        });
      }

      const storedPk = matchedUser.passkeys[matchedPkIdx];
      try {
        const verification = await verifyAuthenticationResponse({
          response: authResponse,
          expectedChallenge: ch.challenge,
          expectedOrigin,
          expectedRPID: rpID,
          credential: {
            id: storedPk.id,
            publicKey: new Uint8Array(Buffer.from(storedPk.publicKey, 'base64url')),
            counter: storedPk.counter,
            transports: storedPk.transports as AuthenticatorTransport[] | undefined,
          },
          requireUserVerification: false,
        });

        if (!verification.verified) {
          return sendJson(res, 401, { error: 'Xác thực Passkey không hợp lệ.' });
        }

        const updatedUser = await mutateDb<DbUser | null>((mutDb) => {
          const u = mutDb.users.find((x) => x.id === matchedUser!.id);
          if (!u || !u.passkeys) return null;
          const pk = u.passkeys.find((p) => p.id === storedPk.id);
          if (pk) pk.counter = verification.authenticationInfo.newCounter;
          u.uid = resolveUidForUser(mutDb, u.email, u.uid);
          if (isAdminIdentity(u.email, u.username)) u.role = 'admin';
          u.updatedAt = new Date().toISOString();
          return u;
        });

        if (!updatedUser) return sendJson(res, 500, { error: 'Lỗi cập nhật phiên đăng nhập.' });
        const publicUser = toPublicUser(updatedUser);
        const sessionToken = createSessionToken(publicUser);
        res.setHeader('Set-Cookie', [
          buildClearWebAuthnChallengeCookie(),
          buildSessionCookieHeader(sessionToken),
        ]);
        return sendJson(res, 200, { ok: true, user: publicUser });
      } catch (err) {
        return sendJson(res, 401, {
          error: err instanceof Error ? err.message : 'Xác thực Passkey thất bại.',
        });
      }
    }

    return sendJson(res, 404, { error: 'Passkey endpoint not found.' });
  }

  if (path === '/api/auth/google' && method === 'GET') {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = typeof protoHeader === 'string' && protoHeader ? protoHeader.split(',')[0].trim() : 'http';
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:5173';
    const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
    const origin = process.env.PUBLIC_APP_URL?.trim().replace(/\/$/, '') || `${proto}://${host}`;
    const redirectUri = `${origin}/api/auth/google/callback`;

    if (!clientId || !clientSecret) {
      res.writeHead(302, { Location: `${origin}/#home?auth_error=google_not_configured` });
      res.end();
      return;
    }

    const state = crypto.randomBytes(20).toString('hex');
    const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' ? '; Secure' : '';
    const stateCookie = `f3dn_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`;

    const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    googleAuthUrl.searchParams.set('client_id', clientId);
    googleAuthUrl.searchParams.set('redirect_uri', redirectUri);
    googleAuthUrl.searchParams.set('response_type', 'code');
    googleAuthUrl.searchParams.set('scope', 'openid email profile');
    googleAuthUrl.searchParams.set('prompt', 'select_account');
    googleAuthUrl.searchParams.set('state', state);

    res.writeHead(302, {
      'Set-Cookie': stateCookie,
      Location: googleAuthUrl.toString(),
    });
    res.end();
    return;
  }

  if (path === '/api/auth/google/callback' && method === 'GET') {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = typeof protoHeader === 'string' && protoHeader ? protoHeader.split(',')[0].trim() : 'http';
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:5173';
    const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
    const origin = process.env.PUBLIC_APP_URL?.trim().replace(/\/$/, '') || `${proto}://${host}`;
    const redirectUri = `${origin}/api/auth/google/callback`;
    const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' ? '; Secure' : '';
    const clearStateCookie = `f3dn_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;

    const code = url.searchParams.get('code') || '';
    const state = url.searchParams.get('state') || '';
    const cookies = parseCookies(req.headers.cookie);

    if (!clientId || !clientSecret || !code || !state || cookies.f3dn_oauth_state !== state) {
      res.writeHead(302, {
        'Set-Cookie': clearStateCookie,
        Location: `${origin}/#home?auth_error=google_state_invalid`,
      });
      res.end();
      return;
    }

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokenRes.ok) {
        throw new Error(`Google token exchange failed (${tokenRes.status})`);
      }
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) throw new Error('Missing Google access_token');

      const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!profileRes.ok) {
        throw new Error(`Google userinfo failed (${profileRes.status})`);
      }
      const profile = (await profileRes.json()) as {
        sub?: string;
        email?: string;
        name?: string;
        picture?: string;
      };
      const email = (profile.email || '').trim().toLowerCase();
      if (!email) throw new Error('Google account has no email');

      const displayName = sanitizeString(profile.name || email.split('@')[0], 48) || 'F3DN Member';
      const avatarUrl = typeof profile.picture === 'string' && profile.picture.startsWith('https://') ? profile.picture : undefined;
      const googleSub = sanitizeString(profile.sub, 80) || undefined;

      const dbUser = await mutateDb<DbUser>((db) => {
        const existing = db.users.find(
          (u) => u.email.toLowerCase() === email || (googleSub && u.googleSub === googleSub)
        );
        const now = new Date().toISOString();
        if (existing) {
          existing.displayName = existing.displayName || displayName;
          if (avatarUrl && (!existing.avatarUrl || existing.avatarUrl.includes('googleusercontent.com'))) {
            existing.avatarUrl = avatarUrl;
          }
          if (googleSub) existing.googleSub = googleSub;
          if (isAdminIdentity(email, existing.username)) existing.role = 'admin';
          existing.uid = resolveUidForUser(db, email, existing.uid);
          existing.updatedAt = now;
          return existing;
        }

        const baseHandle = normalizeHandle(email.split('@')[0] || 'member') || 'member';
        let uniqueHandle = baseHandle;
        let suffix = 1;
        while (db.users.some((u) => u.username.toLowerCase() === uniqueHandle.toLowerCase())) {
          uniqueHandle = `${baseHandle.slice(0, 26)}${suffix++}`;
        }

        const randomSecret = crypto.randomBytes(24).toString('hex');
        const { hash, salt } = hashPassword(randomSecret);
        const created: DbUser = {
          id: `u_${crypto.randomBytes(6).toString('hex')}`,
          uid: resolveUidForUser(db, email),
          username: uniqueHandle,
          email,
          displayName: email === F3DN_ROOT_ADMIN_EMAIL ? 'FTC_F3DN.43' : displayName,
          avatarUrl,
          googleSub,
          role: isAdminIdentity(email, uniqueHandle) ? 'admin' : 'member',
          bio: DEFAULT_BIO,
          passwordHash: hash,
          passwordSalt: salt,
          followedHandles: [...DEFAULT_FOLLOWS],
          createdAt: now,
          updatedAt: now,
        };
        db.users.push(created);
        return created;
      });

      const publicUser = toPublicUser(dbUser);
      const sessionToken = createSessionToken(publicUser);
      res.writeHead(302, {
        'Set-Cookie': [clearStateCookie, buildSessionCookieHeader(sessionToken)],
        Location: `${origin}/#/community?google_auth=ok`,
      });
      res.end();
      return;
    } catch {
      res.writeHead(302, {
        'Set-Cookie': clearStateCookie,
        Location: `${origin}/#home?auth_error=google_failed`,
      });
      res.end();
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // 2b. Admin User & UID Role Management (Admin-only)
  // ---------------------------------------------------------------------------
  if (path === '/api/admin/users' && method === 'GET') {
    const adminKey = process.env.ADMIN_API_KEY || '';
    const reqKey = typeof req.headers['x-admin-key'] === 'string' ? req.headers['x-admin-key'] : '';
    const isOwnerOrAdmin =
      session?.role === 'admin' ||
      isAdminIdentity(undefined, session?.username) ||
      (Boolean(adminKey) && reqKey === adminKey);
    if (!isOwnerOrAdmin) {
      return sendJson(res, 403, { error: 'Chỉ Owner/Admin mới có quyền xem danh sách UID & người dùng.' });
    }

    const db = await readDb();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    let list = db.users.map((u) => ({
      ...toPublicUser(u),
      createdAt: u.createdAt,
    }));
    if (q) {
      list = list.filter(
        (u) =>
          (u.uid || '').toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q)
      );
    }
    return sendJson(res, 200, { users: list, total: db.users.length });
  }

  if (path === '/api/admin/users/role' && method === 'POST') {
    const adminKey = process.env.ADMIN_API_KEY || '';
    const reqKey = typeof req.headers['x-admin-key'] === 'string' ? req.headers['x-admin-key'] : '';
    const isAdmin =
      session?.role === 'admin' ||
      isAdminIdentity(undefined, session?.username) ||
      (Boolean(adminKey) && reqKey === adminKey);
    if (!isAdmin) {
      return sendJson(res, 403, { error: 'Chỉ Admin mới có quyền cấp hoặc thu hồi quyền Admin.' });
    }

    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const identifier = sanitizeString(body.uid || body.email || body.username, 120).trim();
    const role = body.role === 'admin' ? 'admin' : body.role === 'member' ? 'member' : null;
    if (!identifier || !role) {
      return sendJson(res, 400, { error: 'Vui lòng cung cấp UID, Email hoặc @username hợp lệ và quyền (admin hoặc member).' });
    }

    const needle = identifier.toLowerCase().replace(/^@/, '');
    const outcome = await mutateDb<{ user?: DbUser; status?: number; error?: string }>((db) => {
      const target = db.users.find(
        (u) =>
          (u.uid || '').toLowerCase() === needle ||
          u.email.toLowerCase() === needle ||
          u.username.toLowerCase() === needle
      );
      if (!target) {
        return { status: 404, error: `Không tìm thấy người dùng với UID/Email "${identifier}".` };
      }
      if (isOwnerIdentity(target.email)) {
        return { status: 403, error: 'Không thể thay đổi quyền của Owner (Chủ sở hữu toàn bộ website).' };
      }
      if (role === 'member' && isAdminIdentity(target.email, target.username)) {
        return { status: 403, error: 'Không thể hạ quyền tài khoản Admin cộng đồng gốc.' };
      }
      if (role === 'member' && session && target.id === session.id) {
        return { status: 400, error: 'Bạn không thể tự hạ quyền Admin của chính mình.' };
      }
      target.role = role;
      target.updatedAt = new Date().toISOString();
      return { user: target };
    });

    if (outcome.error || !outcome.user) {
      return sendJson(res, outcome.status || 400, { error: outcome.error || 'Không thể cập nhật quyền.' });
    }

    return sendJson(res, 200, { ok: true, user: toPublicUser(outcome.user) });
  }

  // ---------------------------------------------------------------------------
  // 2b-bis. Public Site Config (Content overrides, Custom Gallery, Sim Toggle)
  // ---------------------------------------------------------------------------
  if (path === '/api/site/config' && method === 'GET') {
    const db = await readDb();
    return sendJson(res, 200, { config: normalizeSiteConfig(db.siteConfig) });
  }

  // ---------------------------------------------------------------------------
  // 2c. Exclusive Website Owner Panel APIs (ONLY vunguyen4490@gmail.com & lebathiennhan2010@gmail.com)
  // ---------------------------------------------------------------------------
  if (path.startsWith('/api/owner/')) {
    if (!session) {
      return sendJson(res, 401, { error: 'Vui lòng đăng nhập tài khoản Owner.' });
    }
    const checkDb = await readDb();
    const sessionUser = checkDb.users.find((u) => u.id === session.id);
    if (!sessionUser || !isOwnerIdentity(sessionUser.email)) {
      return sendJson(res, 403, {
        error: 'Truy cập bị từ chối: chỉ 2 tài khoản Owner quản trị toàn trang web mới có quyền này.',
      });
    }

    if (path === '/api/owner/overview' && method === 'GET') {
      return sendJson(res, 200, {
        ownerEmail: sessionUser.email,
        ownerEmails: [...F3DN_OWNER_EMAILS],
        storageMode: getStorageMode(),
        timestamp: new Date().toISOString(),
        stats: {
          visitors: checkDb.visitors,
          usersCount: checkDb.users.length,
          adminsCount: checkDb.users.filter((u) => u.role === 'admin' || isOwnerIdentity(u.email)).length,
          postsCount: checkDb.posts.length,
          chatCount: checkDb.chat.length,
          contactsCount: checkDb.contacts.length,
          dmCount: (checkDb.directMessages || []).length,
          gameScoresCount: checkDb.gameScores.length,
        },
        users: checkDb.users.map((u) => ({
          ...toPublicUser(u),
          createdAt: u.createdAt,
        })),
        posts: checkDb.posts.map((p) => ({
          id: p.id,
          section: p.section || 'general',
          title: p.title,
          body: p.body,
          author: p.author,
          authorHandle: p.authorHandle,
          votes: p.votes,
          commentsCount: (p.comments || []).length,
          createdAt: p.createdAt,
        })),
        contacts: checkDb.contacts.slice(0, 200),
        chat: checkDb.chat.slice(-150).reverse(),
        activityLog: (checkDb.activityLog || []).slice(0, 80),
        siteConfig: normalizeSiteConfig(checkDb.siteConfig),
      });
    }

    if (path === '/api/owner/site-config' && method === 'PATCH') {
      const body = await parseBodyOrError(req, res);
      if (!body) return;

      const sanitizeOverrides = (raw: unknown): SiteContentOverrides => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        const obj = raw as Record<string, unknown>;
        const out: SiteContentOverrides = {};
        const keys: Array<[keyof SiteContentOverrides, number]> = [
          ['heroBadge', 140],
          ['heroCtaPrimary', 80],
          ['heroCtaSecondary', 80],
          ['aboutHeading', 140],
          ['aboutIntro', 1200],
          ['achievementsHeading', 140],
          ['contactTitle', 120],
          ['contactEmail', 120],
          ['contactAddress', 240],
          ['footerNote', 240],
        ];
        for (const [k, maxLen] of keys) {
          if (typeof obj[k] === 'string') {
            const cleaned = obj[k].trim().slice(0, maxLen);
            if (cleaned) out[k] = cleaned;
          }
        }
        return out;
      };

      const updated = await mutateDb<SiteConfig>((db) => {
        const cur = normalizeSiteConfig(db.siteConfig);
        if (body.resetOverrides === true) {
          cur.overrides = { Vietnamese: {}, English: {} };
        }
        if (typeof body.simEnabled === 'boolean') {
          cur.simEnabled = body.simEnabled;
        }
        if (typeof body.simUrl === 'string') {
          const urlStr = body.simUrl.trim().slice(0, 300);
          if (/^https?:\/\/[^\s]+$/i.test(urlStr)) {
            cur.simUrl = urlStr;
          } else if (!urlStr) {
            cur.simUrl = createDefaultSiteConfig().simUrl;
          }
        }
        if (body.overrides && typeof body.overrides === 'object' && !Array.isArray(body.overrides)) {
          const ov = body.overrides as Record<string, unknown>;
          if (ov.Vietnamese && typeof ov.Vietnamese === 'object') {
            cur.overrides.Vietnamese = sanitizeOverrides(ov.Vietnamese);
          }
          if (ov.English && typeof ov.English === 'object') {
            cur.overrides.English = sanitizeOverrides(ov.English);
          }
        }
        if (Array.isArray(body.hiddenImageFiles)) {
          cur.hiddenImageFiles = body.hiddenImageFiles
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim().slice(0, 120))
            .filter(Boolean)
            .slice(0, 200);
        }
        cur.updatedAt = new Date().toISOString();
        db.siteConfig = cur;
        pushActivity(
          db,
          sessionUser.id,
          'owner',
          `Owner cập nhật cấu hình trang web (Sim: ${cur.simEnabled ? 'BẬT' : 'TẮT'})`
        );
        return cur;
      });

      return sendJson(res, 200, { ok: true, config: updated });
    }

    if (path === '/api/owner/gallery/images' && method === 'POST') {
      const body = await parseBodyOrError(req, res);
      if (!body) return;
      const categoryId = sanitizeString(body.categoryId, 80);
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const descriptionVi = sanitizeString(body.descriptionVi, 300);
      const descriptionEn = sanitizeString(body.descriptionEn, 300) || descriptionVi;

      const isDataImg = rawUrl.startsWith('data:image/') && rawUrl.length <= 550_000;
      const isHttps = /^https?:\/\/[^\s]{4,600}$/i.test(rawUrl);
      if (!categoryId) {
        return sendJson(res, 400, { error: 'Vui lòng chọn danh mục hình ảnh.' });
      }
      if (!isDataImg && !isHttps) {
        return sendJson(res, 400, {
          error: 'Ảnh không hợp lệ (hỗ trợ ảnh tải lên ≤ 550KB sau nén hoặc đường dẫn https://).',
        });
      }

      const result = await mutateDb<{ image: CustomGalleryImage; config: SiteConfig }>((db) => {
        const cur = normalizeSiteConfig(db.siteConfig);
        const image: CustomGalleryImage = {
          id: `gimg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          categoryId,
          url: rawUrl,
          descriptionVi: descriptionVi || 'Khoảnh khắc F3DN #25152',
          descriptionEn: descriptionEn || 'F3DN #25152 moment',
          createdAt: new Date().toISOString(),
        };
        cur.customImages = [image, ...cur.customImages].slice(0, 120);
        cur.updatedAt = new Date().toISOString();
        db.siteConfig = cur;
        pushActivity(db, sessionUser.id, 'owner', `Owner thêm ảnh mới vào mục ${categoryId}`);
        return { image, config: cur };
      });

      return sendJson(res, 201, { ok: true, image: result.image, config: result.config });
    }

    const delGalleryMatch = path.match(/^\/api\/owner\/gallery\/images\/([^/]+)$/);
    if (delGalleryMatch && method === 'DELETE') {
      const imgId = decodeURIComponent(delGalleryMatch[1]);
      const outcome = await mutateDb<{ ok?: boolean; config?: SiteConfig }>((db) => {
        const cur = normalizeSiteConfig(db.siteConfig);
        const idx = cur.customImages.findIndex((img) => img.id === imgId);
        if (idx === -1) return { ok: false };
        cur.customImages.splice(idx, 1);
        cur.updatedAt = new Date().toISOString();
        db.siteConfig = cur;
        pushActivity(db, sessionUser.id, 'owner', `Owner đã xóa ảnh tùy chỉnh (${imgId})`);
        return { ok: true, config: cur };
      });
      if (!outcome.ok) return sendJson(res, 404, { error: 'Không tìm thấy ảnh cần xóa.' });
      return sendJson(res, 200, { ok: true, config: outcome.config });
    }

    if (path === '/api/owner/gallery/toggle-hide' && method === 'POST') {
      const body = await parseBodyOrError(req, res);
      if (!body) return;
      const file = sanitizeString(body.file, 120);
      if (!file) return sendJson(res, 400, { error: 'Thiếu tên tệp ảnh.' });

      const config = await mutateDb<SiteConfig>((db) => {
        const cur = normalizeSiteConfig(db.siteConfig);
        const set = new Set(cur.hiddenImageFiles);
        const shouldHide = typeof body.hidden === 'boolean' ? body.hidden : !set.has(file);
        if (shouldHide) set.add(file);
        else set.delete(file);
        cur.hiddenImageFiles = Array.from(set);
        cur.updatedAt = new Date().toISOString();
        db.siteConfig = cur;
        pushActivity(
          db,
          sessionUser.id,
          'owner',
          `Owner ${shouldHide ? 'ẩn/xóa' : 'khôi phục'} ảnh ${file}`
        );
        return cur;
      });

      return sendJson(res, 200, { ok: true, config });
    }

    if (path === '/api/owner/export' && method === 'GET') {
      const sanitizedUsers = checkDb.users.map(({ passwordHash: _h, passwordSalt: _s, ...rest }) => rest);
      return sendJson(res, 200, {
        exportedAt: new Date().toISOString(),
        exportedBy: sessionUser.email,
        data: {
          ...checkDb,
          users: sanitizedUsers,
        },
      });
    }

    if (path === '/api/owner/visitors' && method === 'POST') {
      const body = await parseBodyOrError(req, res);
      if (!body) return;
      const nextVisitors = Number(body.visitors);
      if (!Number.isFinite(nextVisitors) || nextVisitors < 0 || nextVisitors > 100000000) {
        return sendJson(res, 400, { error: 'Số lượt truy cập không hợp lệ.' });
      }
      const updated = await mutateDb<number>((db) => {
        db.visitors = Math.floor(nextVisitors);
        pushActivity(db, sessionUser.id, 'owner', `Owner cập nhật lượt truy cập thành ${db.visitors}`);
        return db.visitors;
      });
      return sendJson(res, 200, { ok: true, visitors: updated });
    }

    const delUserMatch = path.match(/^\/api\/owner\/users\/([^/]+)$/);
    if (delUserMatch && method === 'DELETE') {
      const targetId = decodeURIComponent(delUserMatch[1]);
      const outcome = await mutateDb<{ ok?: boolean; status?: number; error?: string }>((db) => {
        const idx = db.users.findIndex((u) => u.id === targetId);
        if (idx === -1) return { status: 404, error: 'Không tìm thấy người dùng.' };
        const target = db.users[idx];
        if (isOwnerIdentity(target.email)) {
          return { status: 403, error: 'Không thể xóa tài khoản Owner.' };
        }
        if (target.email.toLowerCase() === F3DN_ROOT_ADMIN_EMAIL) {
          return { status: 403, error: 'Không thể xóa tài khoản Admin cộng đồng chính thức F3DN.' };
        }
        db.users.splice(idx, 1);
        pushActivity(db, sessionUser.id, 'owner', `Owner đã xóa tài khoản @${target.username}`);
        return { ok: true };
      });
      if (outcome.error) return sendJson(res, outcome.status || 400, { error: outcome.error });
      return sendJson(res, 200, { ok: true, id: targetId });
    }

    const delContactMatch = path.match(/^\/api\/owner\/contacts\/([^/]+)$/);
    if (delContactMatch && method === 'DELETE') {
      const contactId = decodeURIComponent(delContactMatch[1]);
      const found = await mutateDb<boolean>((db) => {
        const idx = db.contacts.findIndex((c) => c.id === contactId);
        if (idx === -1) return false;
        db.contacts.splice(idx, 1);
        return true;
      });
      if (!found) return sendJson(res, 404, { error: 'Không tìm thấy liên hệ.' });
      return sendJson(res, 200, { ok: true, id: contactId });
    }

    const delChatMatch = path.match(/^\/api\/owner\/chat\/([^/]+)$/);
    if (delChatMatch && method === 'DELETE') {
      const chatId = decodeURIComponent(delChatMatch[1]);
      const found = await mutateDb<boolean>((db) => {
        const idx = db.chat.findIndex((c) => c.id === chatId);
        if (idx === -1) return false;
        db.chat.splice(idx, 1);
        return true;
      });
      if (!found) return sendJson(res, 404, { error: 'Không tìm thấy tin nhắn chat.' });
      return sendJson(res, 200, { ok: true, id: chatId });
    }

    return sendJson(res, 404, { error: 'Không tìm thấy endpoint Owner.' });
  }

  // ---------------------------------------------------------------------------
  // 3. Community Posts
  // ---------------------------------------------------------------------------
  if (path === '/api/community/posts' && method === 'GET') {
    const db = await readDb();
    const actorId = getActorId(req, session);
    const sectionFilter = (url.searchParams.get('section') || '').trim().toLowerCase();
    const tagFilter = (url.searchParams.get('tag') || '').trim().toLowerCase();
    const qFilter = (url.searchParams.get('q') || '').trim().toLowerCase();

    let items = db.posts.map((p) => serializePostForActor(p, actorId, db.users));
    if (sectionFilter === 'qa' || sectionFilter === 'general' || sectionFilter === 'admin-share') {
      items = items.filter((p) => (p.section || 'general') === sectionFilter);
    }
    if (tagFilter && tagFilter !== 'all') {
      items = items.filter((p) => p.tags.some((t) => t.toLowerCase() === tagFilter));
    }
    if (qFilter) {
      items = items.filter((p) =>
        `${p.title} ${p.body} ${p.author} ${p.authorHandle} ${p.tags.join(' ')} ${p.codeSnippet?.code || ''}`
          .toLowerCase()
          .includes(qFilter)
      );
    }
    return sendJson(res, 200, { posts: items });
  }

  if (path === '/api/community/posts' && method === 'POST') {
    if (!session) {
      return sendJson(res, 401, {
        error: 'Vui lòng đăng nhập tài khoản để đăng bài viết.',
      });
    }
    const rl = checkRateLimit(`post_create:${ip}`, 15, 5 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Bạn đang đăng bài quá nhanh. Vui lòng thử lại sau ít phút.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const section = normalizeThreadSection(body.section);
    const adminKey = process.env.ADMIN_API_KEY || '';
    const reqAdminKey = typeof req.headers['x-admin-key'] === 'string' ? req.headers['x-admin-key'] : '';
    const isAdminActor = session?.role === 'admin' || (Boolean(adminKey) && reqAdminKey === adminKey);

    if (section === 'admin-share' && !isAdminActor) {
      return sendJson(res, 403, {
        error: 'Chỉ Admin F3DN mới có quyền đăng bài trong mục Chia sẻ từ Admin F3DN.',
      });
    }

    const title = sanitizeString(body.title, 180);
    const content = sanitizeString(body.body, 4000);
    const attachments = sanitizeAttachments(body.attachments);
    const codeSnippet = sanitizeCodeSnippet(body.codeSnippet);
    const activityType = sanitizeActivityType(body.activityType);

    if (!title && !content && !attachments?.length && !codeSnippet) {
      return sendJson(res, 400, { error: 'Vui lòng nhập tiêu đề, nội dung, hình ảnh hoặc đoạn code.' });
    }

    const mod = moderateTextServer(`${title}\n${content}`);
    if (!mod.ok) {
      return sendJson(res, 422, { error: mod.message, reasons: mod.reasons });
    }

    const rawTags = Array.isArray(body.tags) ? body.tags : [];
    const tags = rawTags
      .map((t) => sanitizeString(t, 28))
      .filter(Boolean)
      .slice(0, 6);

    const actorId = getActorId(req, session);
    const author =
      section === 'admin-share' && !session?.displayName
        ? 'Team F3DN Admin'
        : session?.displayName || sanitizeString(body.author, 48) || 'F3DN Member';
    const authorHandle =
      section === 'admin-share' && !session?.username
        ? 'f3dn.25152'
        : session?.username || normalizeHandle(sanitizeString(body.authorHandle, 32)) || 'f3dn.member';

    const created = await mutateDb<StoredCommunityPost>((db) => {
      const post: StoredCommunityPost = {
        id: `post-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        section,
        title,
        body: content || title,
        author,
        authorHandle,
        authorId: session?.id,
        tags: tags.length ? tags : ['FTC'],
        attachments,
        codeSnippet,
        activityType,
        votes: 1,
        votedBy: [actorId],
        bookmarkedBy: [],
        repostedBy: [],
        reactions: {},
        comments: [],
        createdAt: new Date().toISOString(),
      };
      db.posts.unshift(post);
      if (db.posts.length > 300) db.posts.length = 300;
      pushActivity(db, actorId, 'post', post.title || post.body, post.id);
      return post;
    });

    return sendJson(res, 201, { post: serializePostForActor(created, actorId) });
  }

  // Post sub-routes: /api/community/posts/:id[/action]
  const postMatch = path.match(/^\/api\/community\/posts\/([^/]+)(?:\/(vote|bookmark|repost|react|comments))?$/);
  if (postMatch) {
    const postId = decodeURIComponent(postMatch[1]);
    const action = postMatch[2];
    const actorId = getActorId(req, session);

    if (!action && method === 'DELETE') {
      if (!session) {
        return sendJson(res, 401, { error: 'Vui lòng đăng nhập để xóa bài viết.' });
      }
      const deleted = await mutateDb<'ok' | 'not_found' | 'forbidden'>((db) => {
        const idx = db.posts.findIndex((p) => p.id === postId);
        if (idx === -1) return 'not_found';
        const post = db.posts[idx];
        const isOwner =
          (post.authorId && post.authorId === session.id) ||
          post.authorHandle.toLowerCase() === session.username.toLowerCase() ||
          session.role === 'admin';
        if (!isOwner) return 'forbidden';
        db.posts.splice(idx, 1);
        return 'ok';
      });
      if (deleted === 'not_found') return sendJson(res, 404, { error: 'Không tìm thấy bài viết.' });
      if (deleted === 'forbidden') return sendJson(res, 403, { error: 'Bạn không có quyền xóa bài viết này.' });
      return sendJson(res, 200, { ok: true, id: postId });
    }

    if (action === 'vote' && method === 'POST') {
      const updated = await mutateDb<StoredCommunityPost | null>((db) => {
        const post = db.posts.find((p) => p.id === postId);
        if (!post) return null;
        const idx = post.votedBy.indexOf(actorId);
        if (idx >= 0) {
          post.votedBy.splice(idx, 1);
          post.votes = Math.max(0, post.votes - 1);
          pushActivity(db, actorId, 'unlike', post.title || post.body, post.id);
        } else {
          post.votedBy.push(actorId);
          post.votes += 1;
          pushActivity(db, actorId, 'like', post.title || post.body, post.id);
        }
        return post;
      });
      if (!updated) return sendJson(res, 404, { error: 'Không tìm thấy bài viết.' });
      return sendJson(res, 200, { post: serializePostForActor(updated, actorId) });
    }

    if (action === 'bookmark' && method === 'POST') {
      const updated = await mutateDb<StoredCommunityPost | null>((db) => {
        const post = db.posts.find((p) => p.id === postId);
        if (!post) return null;
        const idx = post.bookmarkedBy.indexOf(actorId);
        if (idx >= 0) {
          post.bookmarkedBy.splice(idx, 1);
          pushActivity(db, actorId, 'unbookmark', post.title || post.body, post.id);
        } else {
          post.bookmarkedBy.push(actorId);
          pushActivity(db, actorId, 'bookmark', post.title || post.body, post.id);
        }
        return post;
      });
      if (!updated) return sendJson(res, 404, { error: 'Không tìm thấy bài viết.' });
      return sendJson(res, 200, { post: serializePostForActor(updated, actorId) });
    }

    if (action === 'repost' && method === 'POST') {
      const updated = await mutateDb<StoredCommunityPost | null>((db) => {
        const post = db.posts.find((p) => p.id === postId);
        if (!post) return null;
        const idx = post.repostedBy.indexOf(actorId);
        if (idx >= 0) {
          post.repostedBy.splice(idx, 1);
          pushActivity(db, actorId, 'unrepost', post.title || post.body, post.id);
        } else {
          post.repostedBy.push(actorId);
          pushActivity(db, actorId, 'repost', post.title || post.body, post.id);
        }
        return post;
      });
      if (!updated) return sendJson(res, 404, { error: 'Không tìm thấy bài viết.' });
      return sendJson(res, 200, { post: serializePostForActor(updated, actorId) });
    }

    if (action === 'react' && method === 'POST') {
      const body = await parseBodyOrError(req, res);
      if (!body) return;
      const emoji = sanitizeString(body.emoji, 12);
      if (!emoji) return sendJson(res, 400, { error: 'Emoji không hợp lệ.' });

      const updated = await mutateDb<StoredCommunityPost | null>((db) => {
        const post = db.posts.find((p) => p.id === postId);
        if (!post) return null;
        post.reactions = post.reactions || {};
        post.reactions[emoji] = (post.reactions[emoji] || 0) + 1;
        post.reactedBy = post.reactedBy || {};
        post.reactedBy[actorId] = Array.from(new Set([...(post.reactedBy[actorId] || []), emoji]));
        pushActivity(db, actorId, 'reaction', `${emoji} ${post.title || post.body}`, post.id);
        return post;
      });
      if (!updated) return sendJson(res, 404, { error: 'Không tìm thấy bài viết.' });
      return sendJson(res, 200, { post: serializePostForActor(updated, actorId) });
    }

    if (action === 'comments' && method === 'POST') {
      const rl = checkRateLimit(`comment_create:${ip}`, 30, 5 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(res, 429, { error: 'Bạn đang bình luận quá nhanh. Vui lòng thử lại sau.' });
      }
      const body = await parseBodyOrError(req, res);
      if (!body) return;
      const text = sanitizeString(body.body, 1500);
      if (!text) return sendJson(res, 400, { error: 'Nội dung bình luận không được để trống.' });

      const mod = moderateTextServer(text);
      if (!mod.ok) {
        return sendJson(res, 422, { error: mod.message, reasons: mod.reasons });
      }

      const author = session?.username || normalizeHandle(sanitizeString(body.author, 32)) || 'f3dn.member';
      const parentId = sanitizeString(body.parentId, 80) || undefined;
      const result = await mutateDb<{ post: StoredCommunityPost; comment: StoredCommunityPost['comments'][number] } | null>((db) => {
        const post = db.posts.find((p) => p.id === postId);
        if (!post) return null;
        const comment = {
          id: `c-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          ...(parentId ? { parentId } : {}),
          author,
          authorId: session?.id,
          body: text,
          createdAt: new Date().toISOString(),
        };
        post.comments.push(comment);
        pushActivity(db, actorId, 'comment', text, post.id);
        return { post, comment };
      });

      if (!result) return sendJson(res, 404, { error: 'Không tìm thấy bài viết.' });
      return sendJson(res, 201, {
        comment: result.comment,
        post: serializePostForActor(result.post, actorId),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Community Follows
  // ---------------------------------------------------------------------------
  if (path === '/api/community/follows' && method === 'GET') {
    if (!session) return sendJson(res, 200, { followed: DEFAULT_FOLLOWS });
    const db = await readDb();
    const user = db.users.find((u) => u.id === session.id || u.username === session.username);
    return sendJson(res, 200, {
      followed: user?.followedHandles?.length ? user.followedHandles : DEFAULT_FOLLOWS,
    });
  }

  if (path === '/api/community/follows/toggle' && method === 'POST') {
    const body = await parseBodyOrError(req, res);
    if (!body) return;
    const handle = normalizeHandle(sanitizeString(body.handle, 32));
    if (!handle) return sendJson(res, 400, { error: 'Handle không hợp lệ.' });

    if (!session) {
      return sendJson(res, 200, { followed: null, localOnly: true });
    }

    const followed = await mutateDb<string[] | null>((db) => {
      const user = db.users.find((u) => u.id === session.id || u.username === session.username);
      if (!user) return null;
      const set = new Set(user.followedHandles || DEFAULT_FOLLOWS);
      if (set.has(handle)) {
        set.delete(handle);
        pushActivity(db, session.id, 'unfollow', `@${handle}`, handle);
      } else {
        set.add(handle);
        pushActivity(db, session.id, 'follow', `@${handle}`, handle);
      }
      user.followedHandles = Array.from(set);
      return user.followedHandles;
    });

    return sendJson(res, 200, { followed: followed ?? DEFAULT_FOLLOWS });
  }

  // ---------------------------------------------------------------------------
  // 5. Community Live Chat
  // ---------------------------------------------------------------------------
  if (path === '/api/community/chat' && method === 'GET') {
    const db = await readDb();
    const since = url.searchParams.get('since');
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 80));
    let messages = db.chat;
    if (since) {
      const sinceMs = Date.parse(since);
      if (Number.isFinite(sinceMs)) {
        messages = messages.filter((m) => Date.parse(m.createdAt) > sinceMs);
      }
    }
    return sendJson(res, 200, { messages: messages.slice(-limit) });
  }

  if (path === '/api/community/chat' && method === 'POST') {
    const rl = checkRateLimit(`chat_send:${ip}`, 40, 2 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Bạn đang gửi tin nhắn quá nhanh.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const text = sanitizeString(body.body, 1500);
    const attachments = sanitizeAttachments(body.attachments);
    if (!text && !attachments) {
      return sendJson(res, 400, { error: 'Tin nhắn không được để trống.' });
    }

    if (text) {
      const mod = moderateTextServer(text);
      if (!mod.ok) {
        return sendJson(res, 422, { error: mod.message, reasons: mod.reasons });
      }
    }

    const actorId = getActorId(req, session);
    const author = session?.displayName || sanitizeString(body.author, 48) || 'F3DN Member';
    const message = await mutateDb<StoredChatMessage>((db) => {
      const msg: StoredChatMessage = {
        id: `chat-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        author,
        authorId: session?.id,
        body: text,
        attachments,
        createdAt: new Date().toISOString(),
      };
      db.chat.push(msg);
      if (db.chat.length > 500) {
        db.chat = db.chat.slice(-500);
      }
      pushActivity(db, actorId, 'chat', text || `[${attachments?.length ?? 0} tệp đính kèm]`, msg.id);
      return msg;
    });

    return sendJson(res, 201, { message });
  }

  // ---------------------------------------------------------------------------
  // 6. Contact Form
  // ---------------------------------------------------------------------------
  if (path === '/api/contact' && method === 'POST') {
    const rl = checkRateLimit(`contact:${ip}`, 6, 10 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Bạn đã gửi quá nhiều liên hệ. Vui lòng thử lại sau.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const name = sanitizeString(body.name, 80);
    const email = sanitizeString(body.email, 120).toLowerCase();
    const message = sanitizeString(body.message, 3000);

    if (name.length < 2) {
      return sendJson(res, 400, { field: 'name', error: 'Vui lòng nhập họ và tên (ít nhất 2 ký tự).' });
    }
    if (!EMAIL_RE.test(email)) {
      return sendJson(res, 400, { field: 'email', error: 'Email không đúng định dạng.' });
    }
    if (message.length < 2) {
      return sendJson(res, 400, { field: 'message', error: 'Vui lòng nhập nội dung tin nhắn.' });
    }

    const entry = await mutateDb((db) => {
      const item = {
        id: `ct-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        name,
        email,
        message,
        ip,
        createdAt: new Date().toISOString(),
      };
      db.contacts.unshift(item);
      if (db.contacts.length > 500) db.contacts.length = 500;
      return item;
    });

    // Optional server-side webhook notification (e.g., Discord/Slack/Resend webhook)
    const webhookUrl = process.env.CONTACT_WEBHOOK_URL;
    if (webhookUrl) {
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: `**Liên hệ mới từ F3DN Website**\n• Tên: ${name}\n• Email: ${email}\n• Nội dung:\n${message}`,
        }),
      }).catch(() => {});
    }

    return sendJson(res, 201, { ok: true, id: entry.id, createdAt: entry.createdAt });
  }

  if (path === '/api/contact' && method === 'GET') {
    const adminKey = process.env.ADMIN_API_KEY;
    const reqKey = typeof req.headers['x-admin-key'] === 'string' ? req.headers['x-admin-key'] : '';
    const isAdmin = session?.role === 'admin' || (adminKey && reqKey === adminKey);
    if (!isAdmin) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    const db = await readDb();
    return sendJson(res, 200, { contacts: db.contacts });
  }

  // ---------------------------------------------------------------------------
  // 7. Games Leaderboard & Progress Sync
  // ---------------------------------------------------------------------------
  if (path === '/api/games/leaderboard' && method === 'GET') {
    const db = await readDb();
    const quiz = db.gameScores
      .filter((s) => s.mode === 'quiz')
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);
    const blast = db.gameScores
      .filter((s) => s.mode === 'blast')
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);
    const match = db.gameScores
      .filter((s) => s.mode === 'match' && typeof s.durationSec === 'number')
      .sort((a, b) => (a.durationSec ?? 9999) - (b.durationSec ?? 9999))
      .slice(0, 10);
    return sendJson(res, 200, { quiz, match, blast });
  }

  if (path === '/api/games/score' && method === 'POST') {
    const rl = checkRateLimit(`games_score:${ip}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Too many score submissions.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const mode = body.mode;
    if (mode !== 'quiz' && mode !== 'match' && mode !== 'blast') {
      return sendJson(res, 400, { error: 'Invalid game mode.' });
    }
    const score = typeof body.score === 'number' && Number.isFinite(body.score) ? Math.max(0, Math.round(body.score)) : 0;
    const accuracy =
      typeof body.accuracy === 'number' && Number.isFinite(body.accuracy)
        ? Math.max(0, Math.min(100, Math.round(body.accuracy)))
        : undefined;
    const durationSec =
      typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
        ? Math.max(1, Math.round(body.durationSec * 10) / 10)
        : undefined;

    const playerName = session?.displayName || sanitizeString(body.playerName, 40) || 'F3DN Player';
    const playerHandle = session?.username || normalizeHandle(sanitizeString(body.playerHandle, 32)) || 'guest';

    const entry = await mutateDb<GameScoreEntry>((db) => {
      const item: GameScoreEntry = {
        id: `gs-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        playerName,
        playerHandle,
        mode,
        score,
        accuracy,
        durationSec,
        createdAt: new Date().toISOString(),
      };
      db.gameScores.push(item);
      if (db.gameScores.length > 500) {
        db.gameScores = db.gameScores.slice(-500);
      }
      return item;
    });

    return sendJson(res, 201, { entry });
  }

  if (path === '/api/games/progress' && method === 'GET') {
    if (!session) return sendJson(res, 200, { progress: null });
    const db = await readDb();
    return sendJson(res, 200, { progress: db.gameProgressByUser[session.id] ?? null });
  }

  if (path === '/api/games/progress' && method === 'PUT') {
    if (!session) return sendJson(res, 401, { error: 'Login required to sync progress.' });
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const rawMatchTimes =
      body.bestMatchTimes && typeof body.bestMatchTimes === 'object' && !Array.isArray(body.bestMatchTimes)
        ? (body.bestMatchTimes as Record<string, unknown>)
        : {};
    const bestMatchTimes: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawMatchTimes).slice(0, 50)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        bestMatchTimes[k.slice(0, 40)] = v;
      }
    }

    const payload: GamesProgressPayload = {
      knownIds: Array.isArray(body.knownIds) ? body.knownIds.filter((x): x is string => typeof x === 'string').slice(0, 500) : [],
      learningIds: Array.isArray(body.learningIds) ? body.learningIds.filter((x): x is string => typeof x === 'string').slice(0, 500) : [],
      bestQuizScore: typeof body.bestQuizScore === 'number' && Number.isFinite(body.bestQuizScore) ? Math.max(0, body.bestQuizScore) : 0,
      bestQuizAccuracy: typeof body.bestQuizAccuracy === 'number' && Number.isFinite(body.bestQuizAccuracy) ? Math.max(0, Math.min(100, body.bestQuizAccuracy)) : 0,
      bestMatchTimes,
      bestBlastScore: typeof body.bestBlastScore === 'number' && Number.isFinite(body.bestBlastScore) ? Math.max(0, body.bestBlastScore) : 0,
      totalSessions: typeof body.totalSessions === 'number' && Number.isFinite(body.totalSessions) ? Math.max(0, body.totalSessions) : 0,
      updatedAt: new Date().toISOString(),
    };

    await mutateDb((db) => {
      db.gameProgressByUser[session.id] = payload;
    });
    return sendJson(res, 200, { progress: payload });
  }

  // ---------------------------------------------------------------------------
  // 8. AI Bot Conversation History (Per-Account & Per-Client Persistent Sync)
  // ---------------------------------------------------------------------------
  if (path === '/api/ai/history' && method === 'GET') {
    const db = await readDb();
    const actorId = getActorId(req, session);
    const anonId = getClientHeaderActorId(req);
    const primary = db.aiHistoryByActor[actorId] || [];
    const guestFallback =
      session && anonId && anonId !== actorId ? db.aiHistoryByActor[anonId] || [] : [];

    // Merge guest & account messages without duplicates when user signs in
    const seen = new Set<string>();
    const merged: StoredAiMessage[] = [];
    for (const msg of [...guestFallback, ...primary]) {
      if (!seen.has(msg.id)) {
        seen.add(msg.id);
        merged.push(msg);
      }
    }
    merged.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    return sendJson(res, 200, { messages: merged.slice(-60) });
  }

  if (path === '/api/ai/history' && method === 'PUT') {
    const body = await parseBodyOrError(req, res);
    if (!body) return;
    const actorId = getActorId(req, session);
    const messages = sanitizeAiMessages(body.messages);
    await mutateDb((db) => {
      db.aiHistoryByActor = db.aiHistoryByActor || {};
      db.aiHistoryByActor[actorId] = messages;
    });
    return sendJson(res, 200, { ok: true, count: messages.length, messages });
  }

  if (path === '/api/ai/history' && method === 'DELETE') {
    const actorId = getActorId(req, session);
    const anonId = getClientHeaderActorId(req);
    await mutateDb((db) => {
      db.aiHistoryByActor = db.aiHistoryByActor || {};
      delete db.aiHistoryByActor[actorId];
      if (anonId && anonId !== actorId) {
        delete db.aiHistoryByActor[anonId];
      }
    });
    return sendJson(res, 200, { ok: true });
  }

  // ---------------------------------------------------------------------------
  // 9. User Full Activity History & Data Export (Likes, Saved, Posts, Chat, Bot)
  // ---------------------------------------------------------------------------
  if (path === '/api/user/history' && method === 'GET') {
    const db = await readDb();
    const actorId = getActorId(req, session);
    const anonId = getClientHeaderActorId(req);
    const actorSet = new Set([actorId, ...(anonId ? [anonId] : [])]);

    const likedPosts = db.posts
      .filter((p) => p.votedBy.some((id) => actorSet.has(id)))
      .map((p) => serializePostForActor(p, actorId));
    const bookmarkedPosts = db.posts
      .filter((p) => p.bookmarkedBy.some((id) => actorSet.has(id)))
      .map((p) => serializePostForActor(p, actorId));
    const repostedPosts = db.posts
      .filter((p) => p.repostedBy.some((id) => actorSet.has(id)))
      .map((p) => serializePostForActor(p, actorId));
    const myPosts = db.posts
      .filter((p) => (session && (p.authorId === session.id || p.authorHandle === session.username)))
      .map((p) => serializePostForActor(p, actorId));
    const activity = (db.activityLog || [])
      .filter((ev) => actorSet.has(ev.actorId))
      .slice(0, 100);
    const myChat = db.chat.filter(
      (m) => (session && m.authorId === session.id) || (session && m.author === session.displayName)
    );
    const aiMessages = db.aiHistoryByActor?.[actorId] || [];

    return sendJson(res, 200, {
      likedPosts,
      bookmarkedPosts,
      repostedPosts,
      myPosts,
      activity,
      counts: {
        likes: likedPosts.length,
        bookmarks: bookmarkedPosts.length,
        reposts: repostedPosts.length,
        posts: myPosts.length,
        chat: myChat.length,
        aiMessages: aiMessages.length,
      },
    });
  }

  if (path === '/api/user/export' && method === 'GET') {
    const db = await readDb();
    const actorId = getActorId(req, session);
    const dbUser = session ? db.users.find((u) => u.id === session.id || u.username === session.username) : null;
    const likedPostIds = db.posts.filter((p) => p.votedBy.includes(actorId)).map((p) => p.id);
    const bookmarkedPostIds = db.posts.filter((p) => p.bookmarkedBy.includes(actorId)).map((p) => p.id);
    const repostedPostIds = db.posts.filter((p) => p.repostedBy.includes(actorId)).map((p) => p.id);
    const myPosts = db.posts
      .filter((p) => session && (p.authorId === session.id || p.authorHandle === session.username))
      .map((p) => serializePostForActor(p, actorId));
    const myChat = db.chat.filter((m) => session && m.authorId === session.id);
    const aiHistory = db.aiHistoryByActor?.[actorId] || [];
    const gameProgress = session ? db.gameProgressByUser[session.id] || null : null;
    const activity = (db.activityLog || []).filter((ev) => ev.actorId === actorId).slice(0, 200);

    return sendJson(res, 200, {
      exportedAt: new Date().toISOString(),
      account: dbUser ? toPublicUser(dbUser) : null,
      followedHandles: dbUser?.followedHandles || DEFAULT_FOLLOWS,
      likedPostIds,
      bookmarkedPostIds,
      repostedPostIds,
      myPosts,
      myChat,
      aiHistory,
      gameProgress,
      activity,
    });
  }

  // ---------------------------------------------------------------------------
  // 9b. Private Direct Messages (Instagram-style 1-on-1 DMs)
  // ---------------------------------------------------------------------------
  if (path === '/api/dm/users' && method === 'GET') {
    if (!session) {
      return sendJson(res, 401, { error: 'Vui lòng đăng nhập để tìm kiếm thành viên nhắn tin.' });
    }
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const db = await readDb();
    const list = db.users
      .filter((u) => u.id !== session.id)
      .filter((u) => {
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          (u.uid || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPin = a.uid === F3DN_SPECIAL_UID ? 2 : a.role === 'admin' ? 1 : 0;
        const bPin = b.uid === F3DN_SPECIAL_UID ? 2 : b.role === 'admin' ? 1 : 0;
        return bPin - aPin;
      })
      .slice(0, 40)
      .map((u) => ({
        id: u.id,
        uid: u.uid,
        username: u.username,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        role: u.role,
        bio: u.bio,
      }));
    return sendJson(res, 200, { users: list });
  }

  if (path === '/api/dm/threads' && method === 'GET') {
    if (!session) {
      return sendJson(res, 401, { error: 'Vui lòng đăng nhập để xem hộp thư tin nhắn riêng.' });
    }
    const db = await readDb();
    const dms = db.directMessages || [];
    const userMap = new Map(db.users.map((u) => [u.id, u]));
    const byPeer = new Map<
      string,
      {
        peer: {
          id: string;
          uid?: string;
          username: string;
          displayName: string;
          avatarUrl?: string;
          role: 'member' | 'admin';
        };
        lastMessage: StoredDirectMessage;
        unreadCount: number;
      }
    >();

    for (const m of dms) {
      const isMine = m.fromUserId === session.id;
      const isToMe = m.toUserId === session.id;
      if (!isMine && !isToMe) continue;
      const peerId = isMine ? m.toUserId : m.fromUserId;
      const peerDb = userMap.get(peerId);
      const peerInfo = {
        id: peerId,
        uid: peerDb?.uid,
        username: peerDb?.username || (isMine ? m.toUsername : m.fromUsername),
        displayName: peerDb?.displayName || (isMine ? m.toDisplayName : m.fromDisplayName),
        avatarUrl: peerDb?.avatarUrl || (isMine ? m.toAvatar : m.fromAvatar),
        role: (peerDb?.role || 'member') as 'member' | 'admin',
      };
      const existing = byPeer.get(peerId);
      const unreadAdd = isToMe && !m.readByRecipient ? 1 : 0;
      if (!existing) {
        byPeer.set(peerId, { peer: peerInfo, lastMessage: m, unreadCount: unreadAdd });
      } else {
        existing.unreadCount += unreadAdd;
        if (Date.parse(m.createdAt) >= Date.parse(existing.lastMessage.createdAt)) {
          existing.lastMessage = m;
        }
      }
    }

    const threads = Array.from(byPeer.values()).sort(
      (a, b) => Date.parse(b.lastMessage.createdAt) - Date.parse(a.lastMessage.createdAt)
    );
    return sendJson(res, 200, { threads });
  }

  if (path === '/api/dm/messages' && method === 'GET') {
    if (!session) {
      return sendJson(res, 401, { error: 'Vui lòng đăng nhập để xem tin nhắn.' });
    }
    const peerId = (url.searchParams.get('peerId') || '').trim();
    if (!peerId) {
      return sendJson(res, 400, { error: 'Thiếu peerId.' });
    }
    const result = await mutateDb((db) => {
      const dms = db.directMessages || (db.directMessages = []);
      const msgs: StoredDirectMessage[] = [];
      for (const m of dms) {
        const match =
          (m.fromUserId === session.id && m.toUserId === peerId) ||
          (m.fromUserId === peerId && m.toUserId === session.id);
        if (!match) continue;
        if (m.toUserId === session.id && !m.readByRecipient) {
          m.readByRecipient = true;
        }
        msgs.push(m);
      }
      msgs.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      const peerDb = db.users.find((u) => u.id === peerId);
      return {
        messages: msgs.slice(-200),
        peer: peerDb
          ? {
              id: peerDb.id,
              uid: peerDb.uid,
              username: peerDb.username,
              displayName: peerDb.displayName,
              avatarUrl: peerDb.avatarUrl,
              role: peerDb.role,
              bio: peerDb.bio,
            }
          : null,
      };
    });
    return sendJson(res, 200, result);
  }

  if (path === '/api/dm/messages' && method === 'POST') {
    if (!session) {
      return sendJson(res, 401, { error: 'Vui lòng đăng nhập để gửi tin nhắn riêng.' });
    }
    const rl = checkRateLimit(`dm:${session.id}`, 40, 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: 'Bạn gửi tin nhắn quá nhanh. Vui lòng chờ vài giây.' });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;
    const toUserId = sanitizeString(body.toUserId, 80);
    const text = sanitizeString(body.body, 2000);
    const rawVoice = body.voice as { duration?: unknown; bars?: unknown } | undefined;
    const voice =
      rawVoice && typeof rawVoice.duration === 'string' && Array.isArray(rawVoice.bars)
        ? {
            duration: sanitizeString(rawVoice.duration, 16),
            bars: rawVoice.bars
              .slice(0, 24)
              .map((n) => Math.max(3, Math.min(24, Number(n) || 6))),
          }
        : undefined;
    const rawSticker = body.sticker as { id?: unknown; label?: unknown } | undefined;
    const sticker =
      rawSticker && typeof rawSticker.id === 'string'
        ? {
            id: sanitizeString(rawSticker.id, 40),
            label: sanitizeString(rawSticker.label, 80),
          }
        : undefined;
    const rawGif = sanitizeString(body.gifUrl, 500);
    const gifUrl = /^https:\/\//i.test(rawGif) ? rawGif : undefined;
    const attachments: ChatAttachment[] | undefined = Array.isArray(body.attachments)
      ? body.attachments
          .slice(0, 4)
          .map((a) => {
            const obj = a as Record<string, unknown>;
            const preview = typeof obj.previewUrl === 'string' ? obj.previewUrl : undefined;
            const safePreview =
              preview &&
              preview.length < 450_000 &&
              (/^(data:image\/(png|jpeg|jpg|webp|gif);base64,|https:\/\/)/i.test(preview))
                ? preview
                : undefined;
            return {
              name: sanitizeString(obj.name, 120) || 'file',
              size: Math.max(0, Math.min(50_000_000, Number(obj.size) || 0)),
              ext: sanitizeString(obj.ext, 12) || 'file',
              ...(safePreview ? { previewUrl: safePreview } : {}),
            };
          })
      : undefined;

    if (!toUserId) {
      return sendJson(res, 400, { error: 'Thiếu người nhận.' });
    }
    if (!text && !voice && !sticker && !gifUrl && (!attachments || attachments.length === 0)) {
      return sendJson(res, 400, { error: 'Nội dung tin nhắn không được để trống.' });
    }
    if (toUserId === session.id) {
      return sendJson(res, 400, { error: 'Không thể tự nhắn tin cho chính mình.' });
    }
    if (text) {
      const mod = moderateTextServer(text);
      if (!mod.ok) {
        return sendJson(res, 422, { error: mod.message, reasons: mod.reasons });
      }
    }

    let created: StoredDirectMessage | null = null;
    let notFound = false;
    await mutateDb((db) => {
      const sender = db.users.find((u) => u.id === session.id);
      const recipient = db.users.find((u) => u.id === toUserId);
      if (!recipient) {
        notFound = true;
        return;
      }
      const fallbackBody = voice
        ? `Tin nhắn thoại (${voice.duration || '0:01'})`
        : sticker
          ? `[Sticker] ${sticker.label || sticker.id}`
          : gifUrl
            ? '[GIF]'
            : attachments && attachments.length > 0
              ? `[Tệp đính kèm: ${attachments[0].name}]`
              : '';
      const msg: StoredDirectMessage = {
        id: `dm_${crypto.randomBytes(6).toString('hex')}`,
        fromUserId: session.id,
        fromUsername: sender?.username || session.username,
        fromDisplayName: sender?.displayName || session.displayName,
        fromAvatar: sender?.avatarUrl,
        toUserId: recipient.id,
        toUsername: recipient.username,
        toDisplayName: recipient.displayName,
        toAvatar: recipient.avatarUrl,
        body: text || fallbackBody,
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
        ...(sticker ? { sticker } : {}),
        ...(gifUrl ? { gifUrl } : {}),
        ...(voice ? { voice } : {}),
        readByRecipient: false,
        createdAt: new Date().toISOString(),
      };
      if (!Array.isArray(db.directMessages)) db.directMessages = [];
      db.directMessages.push(msg);
      if (db.directMessages.length > 2000) {
        db.directMessages = db.directMessages.slice(-2000);
      }
      created = msg;
    });

    if (notFound || !created) {
      return sendJson(res, 404, { error: 'Không tìm thấy tài khoản người nhận.' });
    }
    return sendJson(res, 201, { message: created });
  }

  // ---------------------------------------------------------------------------
  // 10. AI Assistant Proxy (Pollinations OpenAI-compatible)
  // ---------------------------------------------------------------------------
  if (path === '/api/pollinations' && method === 'POST') {
    const rl = checkRateLimit(`ai_proxy:${ip}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: { message: 'Quá nhiều yêu cầu AI. Vui lòng thử lại sau ít phút.' } });
    }
    const body = await parseBodyOrError(req, res);
    if (!body) return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 22000);
    try {
      const upstream = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://f3dn-25152-website.vercel.app',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(text);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upstream proxy error';
      return sendJson(res, 502, { error: { message: msg } });
    } finally {
      clearTimeout(timer);
    }
  }

  return sendJson(res, 404, { error: 'API endpoint not found' });
}

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ClientCommunityPost, DatabaseState, DbUser, SiteConfig, StoredCommunityPost } from './types.js';

export const F3DN_OWNER_EMAILS = [
  'vunguyen4490@gmail.com',
  'lebathiennhan2010@gmail.com',
] as const;
export const F3DN_COMMUNITY_ADMIN_EMAIL = 'f3dn43.25152@gmail.com';
export const F3DN_ROOT_ADMIN_EMAIL = F3DN_COMMUNITY_ADMIN_EMAIL;
export const F3DN_SPECIAL_UID = 'F3DN43#25152';

const KV_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const KV_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const KV_STATE_KEY = 'f3dn:25152:db:v1';

const IS_VERCEL = process.env.VERCEL === '1';
const LOCAL_DB_PATH = IS_VERCEL
  ? '/tmp/f3dn-25152-db.json'
  : path.join(process.cwd(), 'data', 'f3dn-db.json');

export function getStorageMode(): 'kv' | 'file' {
  return KV_URL && KV_TOKEN ? 'kv' : 'file';
}

export function createDefaultSiteConfig(): SiteConfig {
  return {
    simEnabled: true,
    simUrl: 'https://sim.25152.vn/',
    overrides: {
      Vietnamese: {},
      English: {},
    },
    customImages: [],
    hiddenImageFiles: [],
  };
}

export function normalizeSiteConfig(raw: Partial<SiteConfig> | null | undefined): SiteConfig {
  const def = createDefaultSiteConfig();
  if (!raw || typeof raw !== 'object') return def;
  return {
    simEnabled: typeof raw.simEnabled === 'boolean' ? raw.simEnabled : true,
    simUrl: typeof raw.simUrl === 'string' && raw.simUrl.trim() ? raw.simUrl.trim() : def.simUrl,
    overrides: {
      Vietnamese:
        raw.overrides?.Vietnamese && typeof raw.overrides.Vietnamese === 'object'
          ? raw.overrides.Vietnamese
          : {},
      English:
        raw.overrides?.English && typeof raw.overrides.English === 'object'
          ? raw.overrides.English
          : {},
    },
    customImages: Array.isArray(raw.customImages) ? raw.customImages : [],
    hiddenImageFiles: Array.isArray(raw.hiddenImageFiles) ? raw.hiddenImageFiles : [],
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

function createSeedState(): DatabaseState {
  const now = Date.now();
  return {
    visitors: 128,
    users: [],
    posts: [
      {
        id: 'seed-1',
        section: 'admin-share',
        activityType: 'activity',
        title: 'Nhật ký mùa giải FTC #25152 — Khởi động website & Cộng đồng mới',
        body: 'Chào mừng các thành viên F3DN và các đội bạn FTC! Khu vực Admin F3DN sẽ thường xuyên cập nhật hình ảnh hoạt động thực tế, mã nguồn Robot FTC và các mốc hành trình mùa giải mới.',
        author: 'F3DN',
        authorHandle: 'f3dn.25152',
        tags: ['FTC', 'Outreach'],
        votes: 42,
        votedBy: [],
        bookmarkedBy: [],
        repostedBy: [],
        reactions: { '🤖': 5, '🔥': 3 },
        comments: [
          {
            id: 'c-1',
            author: 'F3DN',
            body: 'Hẹn gặp các đội bạn tại mùa giải FIRST Tech Challenge năm nay!',
            createdAt: new Date(now - 1000 * 60 * 120).toISOString(),
          },
        ],
        createdAt: new Date(now - 1000 * 60 * 180).toISOString(),
      },
      {
        id: 'seed-4',
        section: 'admin-share',
        activityType: 'code',
        title: 'Chia sẻ khung code Field-Centric Mecanum Drive (Java FTC SDK)',
        body: 'Admin F3DN chia sẻ đoạn khung Field-Centric Mecanum giúp Driver điều khiển robot mượt hơn bất kể góc xoay IMU. Các đội bạn có thể copy trực tiếp để thử nghiệm trên Robot Controller.',
        author: 'F3DN',
        authorHandle: 'f3dn.25152',
        tags: ['Autonomous', 'Robot'],
        codeSnippet: {
          lang: 'java',
          code: `double y = -gamepad1.left_stick_y;
double x = gamepad1.left_stick_x * 1.1;
double rx = gamepad1.right_stick_x;

double botHeading = imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS);
double rotX = x * Math.cos(-botHeading) - y * Math.sin(-botHeading);
double rotY = x * Math.sin(-botHeading) + y * Math.cos(-botHeading);

double denom = Math.max(Math.abs(rotY) + Math.abs(rotX) + Math.abs(rx), 1.0);
frontLeft.setPower((rotY + rotX + rx) / denom);
backLeft.setPower((rotY - rotX + rx) / denom);
frontRight.setPower((rotY - rotX - rx) / denom);
backRight.setPower((rotY + rotX - rx) / denom);`,
        },
        votes: 36,
        votedBy: [],
        bookmarkedBy: [],
        repostedBy: [],
        reactions: { '⚡': 6, '❤️': 4 },
        comments: [],
        createdAt: new Date(now - 1000 * 60 * 260).toISOString(),
      },
      {
        id: 'seed-2',
        section: 'qa',
        title: 'Hỏi đáp: Tối ưu PIDF & Odometry cho 30 giây Autonomous?',
        body: 'Đội bạn nào đang gặp tình trạng trượt bánh Mecanum hoặc lệch góc khi chạy 30 giây Autonomous thì đặt câu hỏi ngay tại đây nhé! Mình và team Software sẽ hỗ trợ giải đáp cách tune kP, kD và feed-forward.',
        author: 'F3DN',
        authorHandle: 'f3dn.25152',
        tags: ['Autonomous', 'Robot'],
        votes: 28,
        votedBy: [],
        bookmarkedBy: [],
        repostedBy: [],
        reactions: { '⚡': 4 },
        comments: [],
        createdAt: new Date(now - 1000 * 60 * 420).toISOString(),
      },
      {
        id: 'seed-3',
        section: 'general',
        title: 'Bản thiết kế cơ cấu Intake mới bằng CAD Onshape — mọi người thấy sao?',
        body: 'Vừa hoàn thiện vòng lặp bản vẽ thứ 4 cho cụm Intake nhẹ hơn 18% so với khung cũ, dễ bảo trì giữa các lượt đấu vòng loại. Các đội khác mùa này đang dùng Intake kiểu gì rồi?',
        author: 'F3DN',
        authorHandle: 'f3dn.25152',
        tags: ['Mechanical', 'Robot'],
        votes: 19,
        votedBy: [],
        bookmarkedBy: [],
        repostedBy: [],
        reactions: { '🔧': 3 },
        comments: [],
        createdAt: new Date(now - 1000 * 60 * 780).toISOString(),
      },
    ],
    chat: [
      {
        id: 'chat-1',
        author: 'F3DN Bot',
        body: 'Chào mừng đến với phòng chat thời gian thực của F3DN #25152! Tin nhắn hiện đã được đồng bộ trực tiếp qua máy chủ backend.',
        createdAt: new Date(now - 1000 * 60 * 30).toISOString(),
      },
    ],
    contacts: [],
    directMessages: [],
    gameScores: [],
    gameProgressByUser: {},
    aiHistoryByActor: {},
    activityLog: [],
    siteConfig: createDefaultSiteConfig(),
  };
}

export function allocateNextUid(db: DatabaseState): string {
  const used = new Set((db.users || []).map((u) => u.uid).filter(Boolean));
  let seq = typeof db.nextUidSeq === 'number' && db.nextUidSeq >= 1 ? Math.floor(db.nextUidSeq) : 1;
  let candidate = `25152${String(seq).padStart(4, '0')}`;
  while (used.has(candidate)) {
    seq += 1;
    candidate = `25152${String(seq).padStart(4, '0')}`;
  }
  db.nextUidSeq = seq + 1;
  return candidate;
}

export function resolveUidForUser(db: DatabaseState, email?: string, currentUid?: string): string {
  if ((email || '').trim().toLowerCase() === F3DN_ROOT_ADMIN_EMAIL) {
    return F3DN_SPECIAL_UID;
  }
  if (currentUid && currentUid !== F3DN_SPECIAL_UID) {
    return currentUid;
  }
  return allocateNextUid(db);
}

function ensureRootAdminAccount(state: DatabaseState): void {
  const existing = state.users.find(
    (u) => u.email.trim().toLowerCase() === F3DN_ROOT_ADMIN_EMAIL
  );
  if (existing) {
    existing.uid = F3DN_SPECIAL_UID;
    existing.role = 'admin';
    if (!existing.displayName) existing.displayName = 'FTC_F3DN.43';
    return;
  }
  const now = new Date().toISOString();
  const salt = crypto.randomBytes(16).toString('hex');
  const seedSecret = process.env.F3DN_ADMIN_PASSWORD || crypto.randomBytes(24).toString('hex');
  const hash = crypto.scryptSync(seedSecret, salt, 64).toString('hex');
  const rootAdmin: DbUser = {
    id: 'u_f3dn43_25152_admin',
    uid: F3DN_SPECIAL_UID,
    username: 'f3dn.25152',
    email: F3DN_ROOT_ADMIN_EMAIL,
    displayName: 'FTC_F3DN.43',
    role: 'admin',
    bio: 'FPT 3 Da Nang · FTC Team #25152 — Community Admin Account',
    passwordHash: hash,
    passwordSalt: salt,
    followedHandles: ['f3dn.25152'],
    createdAt: now,
    updatedAt: now,
  };
  state.users.unshift(rootAdmin);
}

function normalizeState(raw: Partial<DatabaseState> | null | undefined): DatabaseState {
  const seed = createSeedState();
  if (!raw || typeof raw !== 'object') {
    ensureRootAdminAccount(seed);
    return seed;
  }
  const state: DatabaseState = {
    visitors: typeof raw.visitors === 'number' && Number.isFinite(raw.visitors) ? raw.visitors : seed.visitors,
    nextUidSeq: typeof raw.nextUidSeq === 'number' && Number.isFinite(raw.nextUidSeq) ? raw.nextUidSeq : 1,
    users: Array.isArray(raw.users) ? raw.users : [],
    posts: Array.isArray(raw.posts) && raw.posts.length > 0 ? raw.posts : seed.posts,
    chat: Array.isArray(raw.chat) && raw.chat.length > 0 ? raw.chat : seed.chat,
    directMessages: Array.isArray(raw.directMessages) ? raw.directMessages : [],
    contacts: Array.isArray(raw.contacts) ? raw.contacts : [],
    gameScores: Array.isArray(raw.gameScores) ? raw.gameScores : [],
    gameProgressByUser:
      raw.gameProgressByUser && typeof raw.gameProgressByUser === 'object' ? raw.gameProgressByUser : {},
    aiHistoryByActor:
      raw.aiHistoryByActor && typeof raw.aiHistoryByActor === 'object' ? raw.aiHistoryByActor : {},
    activityLog: Array.isArray(raw.activityLog) ? raw.activityLog : [],
    siteConfig: normalizeSiteConfig(raw.siteConfig),
  };
  ensureRootAdminAccount(state);
  // Backfill immutable UIDs for any existing users who don't have one yet
  for (const u of state.users) {
    u.uid = resolveUidForUser(state, u.email, u.uid);
  }
  return state;
}

async function kvGet(): Promise<DatabaseState | null> {
  if (!KV_URL || !KV_TOKEN) return null;
  const res = await fetch(`${KV_URL.replace(/\/$/, '')}/get/${encodeURIComponent(KV_STATE_KEY)}`, {
    headers: { Authorization: `Bearer ${KV_TOKEN}` },
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { result?: string | null };
  if (!json.result) return null;
  try {
    return normalizeState(JSON.parse(json.result) as Partial<DatabaseState>);
  } catch {
    return null;
  }
}

async function kvSet(state: DatabaseState): Promise<void> {
  if (!KV_URL || !KV_TOKEN) return;
  await fetch(`${KV_URL.replace(/\/$/, '')}/set/${encodeURIComponent(KV_STATE_KEY)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KV_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(state),
  });
}

let memoryCache: DatabaseState | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();

async function loadFromDisk(): Promise<DatabaseState> {
  try {
    const raw = await fs.readFile(LOCAL_DB_PATH, 'utf8');
    return normalizeState(JSON.parse(raw) as Partial<DatabaseState>);
  } catch {
    const seed = createSeedState();
    await saveToDisk(seed).catch(() => {});
    return seed;
  }
}

async function saveToDisk(state: DatabaseState): Promise<void> {
  const dir = path.dirname(LOCAL_DB_PATH);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${LOCAL_DB_PATH}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  await fs.rename(tmpPath, LOCAL_DB_PATH);
}

export async function readDb(): Promise<DatabaseState> {
  if (getStorageMode() === 'kv') {
    try {
      const remote = await kvGet();
      if (remote) {
        memoryCache = remote;
        return remote;
      }
    } catch {
      // Fallback to cache/seed if KV temporarily unreachable
    }
    if (!memoryCache) {
      memoryCache = createSeedState();
      await kvSet(memoryCache).catch(() => {});
    }
    return memoryCache;
  }

  if (!memoryCache) {
    memoryCache = await loadFromDisk();
  }
  return memoryCache;
}

export function mutateDb<T>(mutator: (db: DatabaseState) => T | Promise<T>): Promise<T> {
  const task = writeQueue.then(async () => {
    const db = await readDb();
    const result = await mutator(db);
    memoryCache = db;
    if (getStorageMode() === 'kv') {
      await kvSet(db).catch(() => {});
    } else {
      await saveToDisk(db).catch(() => {});
    }
    return result;
  });
  writeQueue = task.catch(() => {});
  return task;
}

export function serializePostForActor(
  post: StoredCommunityPost,
  actorId: string | null,
  users?: DatabaseState['users']
): ClientCommunityPost {
  let authorAvatar: string | undefined;
  if (users && users.length > 0) {
    const matched = users.find(
      (u) =>
        (post.authorId && u.id === post.authorId) ||
        u.username.toLowerCase() === post.authorHandle.toLowerCase()
    );
    authorAvatar = matched?.avatarUrl;
  }
  return {
    id: post.id,
    section: post.section || 'general',
    title: post.title,
    body: post.body,
    author: post.author,
    authorHandle: post.authorHandle,
    authorAvatar,
    tags: post.tags,
    attachments: post.attachments,
    codeSnippet: post.codeSnippet,
    activityType: post.activityType,
    votes: post.votes,
    voted: actorId ? post.votedBy.includes(actorId) : false,
    bookmarked: actorId ? post.bookmarkedBy.includes(actorId) : false,
    reposted: actorId ? post.repostedBy.includes(actorId) : false,
    reactions: post.reactions || {},
    comments: post.comments || [],
    createdAt: post.createdAt,
  };
}

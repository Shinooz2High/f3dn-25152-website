import type {
  ChatAttachment,
  ChatMessage,
  CommunityComment,
  CommunityPost,
  CommunityUser,
  CustomGalleryImage,
  PostCodeSnippet,
  SiteConfig,
  SiteContentOverrides,
  ThreadSection,
} from '../types';
import type { GamesProgressState } from '../features/games/ftcDeckData';
import type { AiChatMessage } from '../features/ai/types';

const CLIENT_ID_KEY = 'f3dn_client_id_v1';

function getClientId(): string {
  if (typeof window === 'undefined') return 'ssr';
  try {
    let id = window.localStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      window.localStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch {
    return 'anon';
  }
}

export class ApiError extends Error {
  status: number;
  field?: string;
  networkError: boolean;

  constructor(message: string, status: number, field?: string, networkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.field = field;
    this.networkError = networkError;
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'X-F3DN-Client': getClientId(),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('Network unavailable', 0, undefined, true);
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj = data && typeof data === 'object' ? (data as { error?: string; field?: string }) : {};
    throw new ApiError(errObj.error || `HTTP ${res.status}`, res.status, errObj.field, false);
  }

  return data as T;
}

export const apiClient = {
  // Metrics
  recordVisit: () => requestJson<{ visitors: number }>('/api/metrics/visit', { method: 'POST' }),
  getMetrics: () =>
    requestJson<{ visitors: number; postsCount: number; membersCount: number; chatCount: number }>('/api/metrics'),

  // Auth & Profile
  getAuthProviders: () => requestJson<{ google: boolean }>('/api/auth/providers'),
  getMe: () => requestJson<{ user: CommunityUser | null; followedHandles?: string[] }>('/api/auth/me'),
  register: (payload: { username: string; email: string; password: string; displayName?: string }) =>
    requestJson<{ user: CommunityUser; followedHandles: string[] }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email?: string; username?: string; password: string }) =>
    requestJson<{ user: CommunityUser; followedHandles: string[] }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProfile: (payload: {
    displayName?: string;
    username?: string;
    bio?: string;
    avatarUrl?: string | null;
    interests?: string[];
    websiteUrl?: string;
    showRecentViews?: boolean;
    isPrivateProfile?: boolean;
  }) =>
    requestJson<{ user: CommunityUser }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    requestJson<{ ok: boolean; user: CommunityUser }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Community Posts
  getPosts: (section?: ThreadSection | 'all') =>
    requestJson<{ posts: CommunityPost[] }>(
      section && section !== 'all'
        ? `/api/community/posts?section=${encodeURIComponent(section)}`
        : '/api/community/posts'
    ),
  createPost: (
    payload: {
      section?: ThreadSection;
      title: string;
      body: string;
      tags: string[];
      attachments?: ChatAttachment[];
      codeSnippet?: PostCodeSnippet;
      activityType?: 'photo' | 'code' | 'activity';
      author?: string;
      authorHandle?: string;
    },
    adminKey?: string
  ) =>
    requestJson<{ post: CommunityPost }>('/api/community/posts', {
      method: 'POST',
      headers: adminKey ? { 'X-Admin-Key': adminKey } : undefined,
      body: JSON.stringify(payload),
    }),
  deletePost: (postId: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/community/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
    }),
  toggleVote: (postId: string) =>
    requestJson<{ post: CommunityPost }>(`/api/community/posts/${encodeURIComponent(postId)}/vote`, {
      method: 'POST',
    }),
  toggleBookmark: (postId: string) =>
    requestJson<{ post: CommunityPost }>(`/api/community/posts/${encodeURIComponent(postId)}/bookmark`, {
      method: 'POST',
    }),
  toggleRepost: (postId: string) =>
    requestJson<{ post: CommunityPost }>(`/api/community/posts/${encodeURIComponent(postId)}/repost`, {
      method: 'POST',
    }),
  addReaction: (postId: string, emoji: string) =>
    requestJson<{ post: CommunityPost }>(`/api/community/posts/${encodeURIComponent(postId)}/react`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    }),
  addComment: (postId: string, body: string, author?: string, parentId?: string) =>
    requestJson<{ comment: CommunityComment; post: CommunityPost }>(
      `/api/community/posts/${encodeURIComponent(postId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({ body, author, ...(parentId ? { parentId } : {}) }),
      }
    ),

  // Follows
  getFollows: () => requestJson<{ followed: string[] }>('/api/community/follows'),
  toggleFollow: (handle: string) =>
    requestJson<{ followed: string[] | null; localOnly?: boolean }>('/api/community/follows/toggle', {
      method: 'POST',
      body: JSON.stringify({ handle }),
    }),

  // Chat
  getChat: (since?: string) =>
    requestJson<{ messages: ChatMessage[] }>(
      since ? `/api/community/chat?since=${encodeURIComponent(since)}` : '/api/community/chat'
    ),
  sendChat: (payload: { body: string; attachments?: ChatAttachment[]; author?: string }) =>
    requestJson<{ message: ChatMessage }>('/api/community/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Contact
  submitContact: (payload: { name: string; email: string; message: string }) =>
    requestJson<{ ok: boolean; id: string; createdAt: string }>('/api/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Games
  submitGameScore: (payload: {
    mode: 'quiz' | 'match' | 'blast';
    score: number;
    accuracy?: number;
    durationSec?: number;
    playerName?: string;
    playerHandle?: string;
  }) =>
    requestJson<{ entry: { id: string } }>('/api/games/score', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getGameProgress: () => requestJson<{ progress: GamesProgressState | null }>('/api/games/progress'),
  saveGameProgress: (progress: GamesProgressState) =>
    requestJson<{ progress: GamesProgressState }>('/api/games/progress', {
      method: 'PUT',
      body: JSON.stringify(progress),
    }),

  // AI Bot History
  getAiHistory: () => requestJson<{ messages: AiChatMessage[] }>('/api/ai/history'),
  saveAiHistory: (messages: AiChatMessage[]) =>
    requestJson<{ ok: boolean; count: number; messages: AiChatMessage[] }>('/api/ai/history', {
      method: 'PUT',
      body: JSON.stringify({ messages }),
    }),
  clearAiHistory: () => requestJson<{ ok: boolean }>('/api/ai/history', { method: 'DELETE' }),

  // Admin UID & Role Management
  adminListUsers: (q?: string) =>
    requestJson<{ users: Array<CommunityUser & { createdAt?: string }>; total: number }>(
      q ? `/api/admin/users?q=${encodeURIComponent(q)}` : '/api/admin/users'
    ),
  adminSetUserRole: (uid: string, role: 'admin' | 'member') =>
    requestJson<{ ok: boolean; user: CommunityUser }>('/api/admin/users/role', {
      method: 'POST',
      body: JSON.stringify({ uid, role }),
    }),

  // User Full History & Export
  getUserHistory: () =>
    requestJson<{
      likedPosts: CommunityPost[];
      bookmarkedPosts: CommunityPost[];
      repostedPosts: CommunityPost[];
      myPosts: CommunityPost[];
      activity: Array<{ id: string; type: string; targetId?: string; summary: string; createdAt: string }>;
      counts: { likes: number; bookmarks: number; reposts: number; posts: number; chat: number; aiMessages: number };
    }>('/api/user/history'),
  exportUserData: () => requestJson<Record<string, unknown>>('/api/user/export'),

  // Private Direct Messages (Instagram-style 1-on-1 DMs)
  searchDmUsers: (q?: string) =>
    requestJson<{
      users: Array<{
        id: string;
        uid?: string;
        username: string;
        displayName: string;
        avatarUrl?: string;
        role: 'member' | 'admin';
        bio?: string;
      }>;
    }>(q ? `/api/dm/users?q=${encodeURIComponent(q)}` : '/api/dm/users'),
  getDmThreads: () =>
    requestJson<{
      threads: Array<{
        peer: {
          id: string;
          uid?: string;
          username: string;
          displayName: string;
          avatarUrl?: string;
          role: 'member' | 'admin';
        };
        lastMessage: {
          id: string;
          fromUserId: string;
          toUserId: string;
          body: string;
          voice?: { duration: string; bars: number[] };
          readByRecipient: boolean;
          createdAt: string;
        };
        unreadCount: number;
      }>;
    }>('/api/dm/threads'),
  getDmMessages: (peerId: string) =>
    requestJson<{
      messages: Array<{
        id: string;
        fromUserId: string;
        fromUsername: string;
        fromDisplayName: string;
        fromAvatar?: string;
        toUserId: string;
        toUsername: string;
        toDisplayName: string;
        toAvatar?: string;
        body: string;
        attachments?: ChatAttachment[];
        sticker?: { id: string; label: string };
        gifUrl?: string;
        voice?: { duration: string; bars: number[] };
        readByRecipient: boolean;
        createdAt: string;
      }>;
      peer: {
        id: string;
        uid?: string;
        username: string;
        displayName: string;
        avatarUrl?: string;
        role: 'member' | 'admin';
        bio?: string;
      } | null;
    }>(`/api/dm/messages?peerId=${encodeURIComponent(peerId)}`),
  sendDmMessage: (
    toUserId: string,
    body: string,
    options?: {
      voice?: { duration: string; bars: number[] };
      attachments?: ChatAttachment[];
      sticker?: { id: string; label: string };
      gifUrl?: string;
    }
  ) =>
    requestJson<{
      message: {
        id: string;
        fromUserId: string;
        fromUsername: string;
        fromDisplayName: string;
        fromAvatar?: string;
        toUserId: string;
        toUsername: string;
        toDisplayName: string;
        toAvatar?: string;
        body: string;
        attachments?: ChatAttachment[];
        sticker?: { id: string; label: string };
        gifUrl?: string;
        voice?: { duration: string; bars: number[] };
        readByRecipient: boolean;
        createdAt: string;
      };
    }>('/api/dm/messages', {
      method: 'POST',
      body: JSON.stringify({ toUserId, body, ...(options || {}) }),
    }),

  // Exclusive Owner Control Panel APIs (vunguyen4490@gmail.com & lebathiennhan2010@gmail.com)
  ownerGetOverview: () => requestJson<OwnerOverviewResponse>('/api/owner/overview'),
  ownerExportBackup: () =>
    requestJson<{ exportedAt: string; exportedBy: string; data: unknown }>('/api/owner/export'),
  ownerSetVisitors: (visitors: number) =>
    requestJson<{ ok: boolean; visitors: number }>('/api/owner/visitors', {
      method: 'POST',
      body: JSON.stringify({ visitors }),
    }),
  ownerDeleteUser: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/owner/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  ownerDeleteContact: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/owner/contacts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  ownerDeleteChat: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/owner/chat/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Public Site Config & Owner Site/Gallery CMS
  getSiteConfig: () => requestJson<{ config: SiteConfig }>('/api/site/config'),
  ownerUpdateSiteConfig: (payload: {
    simEnabled?: boolean;
    simUrl?: string;
    overrides?: { Vietnamese?: SiteContentOverrides; English?: SiteContentOverrides };
    hiddenImageFiles?: string[];
    resetOverrides?: boolean;
  }) =>
    requestJson<{ ok: boolean; config: SiteConfig }>('/api/owner/site-config', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  ownerAddGalleryImage: (payload: {
    categoryId: string;
    url: string;
    descriptionVi: string;
    descriptionEn?: string;
  }) =>
    requestJson<{ ok: boolean; image: CustomGalleryImage; config: SiteConfig }>('/api/owner/gallery/images', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ownerDeleteGalleryImage: (id: string) =>
    requestJson<{ ok: boolean; config: SiteConfig }>(`/api/owner/gallery/images/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  ownerToggleHideGalleryImage: (file: string, hidden?: boolean) =>
    requestJson<{ ok: boolean; config: SiteConfig }>('/api/owner/gallery/toggle-hide', {
      method: 'POST',
      body: JSON.stringify({ file, hidden }),
    }),

  // Real WebAuthn Passkey APIs
  listPasskeys: () =>
    requestJson<{
      passkeys: Array<{ id: string; deviceName: string; createdAt: string }>;
    }>('/api/auth/passkey/list'),
  deletePasskey: (id: string) =>
    requestJson<{ ok: boolean; user: CommunityUser }>(`/api/auth/passkey/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getPasskeyRegisterOptions: () =>
    requestJson<{ options: unknown }>('/api/auth/passkey/register/options', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  verifyPasskeyRegister: (response: unknown, deviceName: string) =>
    requestJson<{
      ok: boolean;
      user: CommunityUser;
      passkey: { id: string; deviceName: string; createdAt: string };
    }>('/api/auth/passkey/register/verify', {
      method: 'POST',
      body: JSON.stringify({ response, deviceName }),
    }),
  getPasskeyLoginOptions: (identifier?: string) =>
    requestJson<{ options: unknown }>('/api/auth/passkey/login/options', {
      method: 'POST',
      body: JSON.stringify({ identifier: identifier || '' }),
    }),
  verifyPasskeyLogin: (response: unknown) =>
    requestJson<{ ok: boolean; user: CommunityUser }>('/api/auth/passkey/login/verify', {
      method: 'POST',
      body: JSON.stringify({ response }),
    }),
};

export interface OwnerOverviewResponse {
  ownerEmail: string;
  ownerEmails: string[];
  storageMode: 'kv' | 'file';
  timestamp: string;
  stats: {
    visitors: number;
    usersCount: number;
    adminsCount: number;
    postsCount: number;
    chatCount: number;
    contactsCount: number;
    dmCount: number;
    gameScoresCount: number;
  };
  users: Array<CommunityUser & { createdAt: string }>;
  posts: Array<{
    id: string;
    section: string;
    title: string;
    body: string;
    author: string;
    authorHandle: string;
    votes: number;
    commentsCount: number;
    createdAt: string;
  }>;
  contacts: Array<{
    id: string;
    name: string;
    email: string;
    message: string;
    createdAt: string;
  }>;
  chat: Array<{
    id: string;
    author: string;
    body: string;
    createdAt: string;
  }>;
  activityLog: Array<{
    id: string;
    actorId: string;
    type: string;
    summary: string;
    createdAt: string;
  }>;
  siteConfig?: SiteConfig;
}

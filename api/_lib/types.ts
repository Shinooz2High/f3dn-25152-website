export interface StoredPasskey {
  id: string;
  publicKey: string;
  counter: number;
  transports?: string[];
  deviceName: string;
  createdAt: string;
}

export interface DbUser {
  id: string;
  uid: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  googleSub?: string;
  role: 'member' | 'admin';
  bio: string;
  passwordHash: string;
  passwordSalt: string;
  passkeys?: StoredPasskey[];
  followedHandles: string[];
  usernameChangedAt?: string;
  displayNameChangedAt?: string;
  interests?: string[];
  websiteUrl?: string;
  showRecentViews?: boolean;
  isPrivateProfile?: boolean;
  preferences?: {
    lang?: 'Vietnamese' | 'English';
    theme?: 'dark' | 'light';
  };
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  uid?: string;
  username: string;
  email?: string;
  displayName: string;
  avatarUrl?: string;
  role: 'member' | 'guest' | 'admin';
  isOwner?: boolean;
  passkeysCount?: number;
  bio?: string;
  usernameChangedAt?: string;
  displayNameChangedAt?: string;
  interests?: string[];
  websiteUrl?: string;
  showRecentViews?: boolean;
  isPrivateProfile?: boolean;
}

export interface CommunityComment {
  id: string;
  parentId?: string;
  author: string;
  authorId?: string;
  body: string;
  createdAt: string;
}

export type ThreadSection = 'qa' | 'general' | 'admin-share';

export interface PostCodeSnippet {
  lang: string;
  code: string;
}

export interface StoredCommunityPost {
  id: string;
  section?: ThreadSection;
  title: string;
  body: string;
  author: string;
  authorHandle: string;
  authorId?: string;
  tags: string[];
  attachments?: ChatAttachment[];
  codeSnippet?: PostCodeSnippet;
  activityType?: 'photo' | 'code' | 'activity';
  votes: number;
  votedBy: string[];
  bookmarkedBy: string[];
  repostedBy: string[];
  reactions: Record<string, number>;
  reactedBy?: Record<string, string[]>;
  comments: CommunityComment[];
  createdAt: string;
}

export interface ClientCommunityPost {
  id: string;
  section: ThreadSection;
  title: string;
  body: string;
  author: string;
  authorHandle: string;
  authorAvatar?: string;
  tags: string[];
  attachments?: ChatAttachment[];
  codeSnippet?: PostCodeSnippet;
  activityType?: 'photo' | 'code' | 'activity';
  votes: number;
  voted: boolean;
  bookmarked: boolean;
  reposted: boolean;
  reactions: Record<string, number>;
  comments: CommunityComment[];
  createdAt: string;
}

export interface ChatAttachment {
  name: string;
  size: number;
  ext: string;
  previewUrl?: string;
}

export interface StoredChatMessage {
  id: string;
  author: string;
  authorId?: string;
  body: string;
  attachments?: ChatAttachment[];
  createdAt: string;
}

export interface ContactSubmission {
  id: string;
  name: string;
  email: string;
  message: string;
  ip?: string;
  createdAt: string;
}

export interface GameScoreEntry {
  id: string;
  playerName: string;
  playerHandle: string;
  mode: 'quiz' | 'match' | 'blast';
  score: number;
  accuracy?: number;
  durationSec?: number;
  createdAt: string;
}

export interface GamesProgressPayload {
  knownIds: string[];
  learningIds: string[];
  bestQuizScore: number;
  bestQuizAccuracy: number;
  bestMatchTimes: Record<string, number>;
  bestBlastScore: number;
  totalSessions: number;
  updatedAt?: string;
}

export interface StoredAiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  meta?: {
    source?: 'online' | 'offline';
    model?: string;
    citations?: Array<{ id: string; title: string; category: string }>;
    thoughts?: string[];
    elapsedMs?: number;
    stopped?: boolean;
  };
}

export interface ActivityEvent {
  id: string;
  actorId: string;
  type: 'like' | 'unlike' | 'bookmark' | 'unbookmark' | 'repost' | 'unrepost' | 'reaction' | 'comment' | 'post' | 'follow' | 'unfollow' | 'chat' | 'owner';
  targetId?: string;
  summary: string;
  createdAt: string;
}

export interface StoredDirectMessage {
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
  sticker?: {
    id: string;
    label: string;
  };
  gifUrl?: string;
  voice?: {
    duration: string;
    bars: number[];
  };
  readByRecipient: boolean;
  createdAt: string;
}

export interface CustomGalleryImage {
  id: string;
  categoryId: string;
  url: string;
  descriptionVi: string;
  descriptionEn: string;
  createdAt: string;
}

export interface SiteContentOverrides {
  heroBadge?: string;
  heroCtaPrimary?: string;
  heroCtaSecondary?: string;
  aboutHeading?: string;
  aboutIntro?: string;
  achievementsHeading?: string;
  contactTitle?: string;
  contactEmail?: string;
  contactAddress?: string;
  footerNote?: string;
}

export interface SiteConfig {
  simEnabled: boolean;
  simUrl: string;
  overrides: {
    Vietnamese: SiteContentOverrides;
    English: SiteContentOverrides;
  };
  customImages: CustomGalleryImage[];
  hiddenImageFiles: string[];
  updatedAt?: string;
}

export interface DatabaseState {
  visitors: number;
  nextUidSeq?: number;
  users: DbUser[];
  posts: StoredCommunityPost[];
  chat: StoredChatMessage[];
  directMessages?: StoredDirectMessage[];
  contacts: ContactSubmission[];
  gameScores: GameScoreEntry[];
  gameProgressByUser: Record<string, GamesProgressPayload>;
  aiHistoryByActor: Record<string, StoredAiMessage[]>;
  activityLog: ActivityEvent[];
  siteConfig?: SiteConfig;
}

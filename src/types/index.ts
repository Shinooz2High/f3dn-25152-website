export type Language = 'Vietnamese' | 'English';
export type ThemeMode = 'dark' | 'light';
export type AppRoute = 'home' | 'honor' | 'faq' | 'community' | 'games' | 'terms' | 'privacy' | 'owner' | 'not-found';
export type HomeSectionId = 'home' | 'about' | 'achievements' | 'faq' | 'community' | 'games' | 'contact';

export interface CommunityUser {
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
  body: string;
  createdAt: string;
}

export type ThreadSection = 'qa' | 'general' | 'admin-share';

export interface PostCodeSnippet {
  lang: string;
  code: string;
}

export interface CommunityPost {
  id: string;
  section?: ThreadSection;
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
  voted?: boolean;
  bookmarked?: boolean;
  reposted?: boolean;
  reactions?: Record<string, number>;
  comments: CommunityComment[];
  createdAt: string;
}

export interface ChatAttachment {
  name: string;
  size: number;
  ext: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  author: string;
  body: string;
  attachments?: ChatAttachment[];
  createdAt: string;
}

export interface ToastItem {
  id: string;
  title: string;
  message?: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

export interface TeamMember {
  id: number;
  name: string;
  role: string;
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

export interface AchievementImage {
  file: string;
  description: string;
}

export interface AchievementCategory {
  id: string;
  name: string;
  images: AchievementImage[];
}

export interface AchievementContent {
  heading: string;
  subheadingPrefix: string;
  subheadingLink: string;
  randomSelectionLabel: string;
  pickedFromPrefix: string;
  pickedFromSuffix: string;
  pickedOrPrefix: string;
  pickedOrLink: string;
  prevImageLabel: string;
  nextImageLabel: string;
  categories: AchievementCategory[];
}

export interface ContactContent {
  title: string;
  emailLabel: string;
  email: string;
  emailCopiedNotice: string;
  addressLabel: string;
  address: string;
  addressUrl: string;
  socialTitle: string;
  youtube: string;
  facebook: string;
  tiktok: string;
  instagram: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface LocalizedContent {
  nav: {
    home: string;
    about: string;
    achievements: string;
    contact: string;
    faq: string;
    community: string;
    games: string;
    homeSubtitle: string;
  };
  hero: {
    badge: string;
    ctaPrimary: string;
    ctaSecondary: string;
    scrollHint: string;
  };
  about: {
    eyebrow: string;
    heading: string;
    intro: string;
    leadersTitle: string;
    membersTitle: string;
    membersSubtitle: string;
  };
  achievements: AchievementContent;
  contact: ContactContent;
  faqPage: {
    eyebrow: string;
    title: string;
    subtitle: string;
    items: FaqItem[];
  };
  communityPage: {
    eyebrow: string;
    title: string;
    subtitle: string;
    statusBadge: string;
    highlights: Array<{ title: string; body: string }>;
    ctaSocial: string;
  };
  gamesPage: {
    eyebrow: string;
    title: string;
    subtitle: string;
    statusBadge: string;
    highlights: Array<{ title: string; body: string }>;
    ctaBack: string;
  };
  members: TeamMember[];
  ui: {
    commandPlaceholder: string;
    commandEmpty: string;
    switchToLight: string;
    switchToDark: string;
    switchLang: string;
    copyEmail: string;
    backToTop: string;
    loading: string;
    notFoundTitle: string;
    notFoundBody: string;
    notFoundCta: string;
    footerNote: string;
    close: string;
    backToList: string;
  };
}

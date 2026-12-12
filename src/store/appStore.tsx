import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CONTENT } from '../data/content';
import { ApiError, apiClient } from '../services/apiClient';
import type {
  AppRoute,
  CommunityUser,
  HomeSectionId,
  Language,
  LocalizedContent,
  SiteConfig,
  ThemeMode,
  ToastItem,
} from '../types';

const STORAGE_LANG = 'f3dn_lang';
const STORAGE_THEME = 'f3dn_theme';
const STORAGE_USER = 'f3dn_user_v1';
const STORAGE_SITE_CONFIG = 'f3dn_site_config_v1';

const DEFAULT_SITE_CONFIG: SiteConfig = {
  simEnabled: true,
  simUrl: 'https://sim.25152.vn/',
  overrides: { Vietnamese: {}, English: {} },
  customImages: [],
  hiddenImageFiles: [],
};

function parseRouteFromHash(): { route: AppRoute; section: HomeSectionId | null } {
  if (typeof window === 'undefined') return { route: 'home', section: null };
  const raw = window.location.hash.replace(/^#/, '').split('?')[0].trim();
  if (!raw || raw === '/' || raw === 'home') return { route: 'home', section: 'home' };
  if (raw === 'about' || raw === 'achievements' || raw === 'contact') {
    return { route: 'home', section: raw };
  }
  const clean = raw.replace(/^\/+/, '').toLowerCase();
  if (clean === 'honor') return { route: 'honor', section: null };
  if (clean === 'faq') return { route: 'home', section: 'faq' };
  if (clean === 'community') return { route: 'community', section: null };
  if (clean === 'games') return { route: 'home', section: 'games' };
  if (clean === 'terms') return { route: 'terms', section: null };
  if (clean === 'privacy') return { route: 'privacy', section: null };
  if (clean === 'owner') return { route: 'owner', section: null };
  if (clean === 'home' || clean === '') return { route: 'home', section: 'home' };
  return { route: 'not-found', section: null };
}

interface AppContextValue {
  lang: Language;
  langPhase: 'idle' | 'out' | 'in';
  setLang: (lang: Language) => void;
  toggleLang: () => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: (origin?: { x: number; y: number } | null) => void;
  route: AppRoute;
  activeSection: HomeSectionId;
  setActiveSection: (section: HomeSectionId) => void;
  navigate: (route: AppRoute, section?: HomeSectionId) => void;
  content: LocalizedContent;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
  commandOpen: boolean;
  setCommandOpen: React.Dispatch<React.SetStateAction<boolean>>;
  user: CommunityUser | null;
  authModalOpen: boolean;
  setAuthModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  signIn: (emailOrUser: string, password: string, displayName?: string) => Promise<{ ok: boolean; error?: string; field?: string }>;
  signUp: (username: string, email: string, password: string) => Promise<{ ok: boolean; error?: string; field?: string }>;
  updateUserProfile: (payload: {
    displayName?: string;
    username?: string;
    bio?: string;
    avatarUrl?: string | null;
    interests?: string[];
    websiteUrl?: string;
    showRecentViews?: boolean;
    isPrivateProfile?: boolean;
  }) => Promise<{ ok: boolean; error?: string; field?: string }>;
  continueAsGuest: () => void;
  signOut: () => Promise<void>;
  visitorCount: number | null;
  siteConfig: SiteConfig;
  setSiteConfig: (next: SiteConfig) => void;
  refreshSiteConfig: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    if (typeof window === 'undefined') return 'Vietnamese';
    return window.localStorage.getItem(STORAGE_LANG) === 'English' ? 'English' : 'Vietnamese';
  });
  const [langPhase, setLangPhase] = useState<'idle' | 'out' | 'in'>('idle');
  const langTimersRef = useRef<number[]>([]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.langPhase = langPhase;
  }, [langPhase]);

  useEffect(() => {
    return () => {
      langTimersRef.current.forEach((id) => window.clearTimeout(id));
      langTimersRef.current = [];
    };
  }, []);

  const [theme, setThemeState] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return 'dark';
    return window.localStorage.getItem(STORAGE_THEME) === 'light' ? 'light' : 'dark';
  });

  const [user, setUser] = useState<CommunityUser | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const saved = window.localStorage.getItem(STORAGE_USER);
      return saved ? (JSON.parse(saved) as CommunityUser) : null;
    } catch {
      return null;
    }
  });

  const initial = parseRouteFromHash();
  const [route, setRoute] = useState<AppRoute>(initial.route);
  const [activeSection, setActiveSection] = useState<HomeSectionId>(initial.section ?? 'home');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [commandOpen, setCommandOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [visitorCount, setVisitorCount] = useState<number | null>(null);
  const [siteConfig, setSiteConfigState] = useState<SiteConfig>(() => {
    if (typeof window === 'undefined') return DEFAULT_SITE_CONFIG;
    try {
      const saved = window.localStorage.getItem(STORAGE_SITE_CONFIG);
      if (!saved) return DEFAULT_SITE_CONFIG;
      const parsed = JSON.parse(saved) as Partial<SiteConfig>;
      return {
        ...DEFAULT_SITE_CONFIG,
        ...parsed,
        overrides: {
          Vietnamese: parsed.overrides?.Vietnamese || {},
          English: parsed.overrides?.English || {},
        },
        customImages: Array.isArray(parsed.customImages) ? parsed.customImages : [],
        hiddenImageFiles: Array.isArray(parsed.hiddenImageFiles) ? parsed.hiddenImageFiles : [],
      };
    } catch {
      return DEFAULT_SITE_CONFIG;
    }
  });

  const setSiteConfig = useCallback((next: SiteConfig) => {
    setSiteConfigState(next);
    try {
      window.localStorage.setItem(STORAGE_SITE_CONFIG, JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);

  const refreshSiteConfig = useCallback(async () => {
    try {
      const res = await apiClient.getSiteConfig();
      if (res?.config) {
        setSiteConfig(res.config);
      }
    } catch {
      // Offline fallback: keep cached/default config
    }
  }, [setSiteConfig]);

  useEffect(() => {
    void refreshSiteConfig();
  }, [refreshSiteConfig]);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const setLang = useCallback(
    (next: Language) => {
      if (next === lang) return;
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) {
        setLangState(next);
        window.localStorage.setItem(STORAGE_LANG, next);
        return;
      }
      langTimersRef.current.forEach((id) => window.clearTimeout(id));
      langTimersRef.current = [];
      setLangPhase('out');
      const t1 = window.setTimeout(() => {
        setLangState(next);
        window.localStorage.setItem(STORAGE_LANG, next);
        setLangPhase('in');
        const t2 = window.setTimeout(() => setLangPhase('idle'), 440);
        langTimersRef.current.push(t2);
      }, 240);
      langTimersRef.current.push(t1);
    },
    [lang]
  );

  const toggleLang = useCallback(() => {
    setLang(lang === 'Vietnamese' ? 'English' : 'Vietnamese');
  }, [lang, setLang]);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    window.localStorage.setItem(STORAGE_THEME, next);
  }, []);

  const toggleTheme = useCallback((origin?: { x: number; y: number } | null) => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    const apply = () => {
      document.documentElement.setAttribute('data-theme', next);
      window.localStorage.setItem(STORAGE_THEME, next);
      flushSync(() => setThemeState(next));
    };

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };

    if (!doc.startViewTransition || reduced) {
      apply();
      return;
    }

    const x = origin?.x ?? window.innerWidth - 48;
    const y = origin?.y ?? 34;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = doc.startViewTransition(() => {
      apply();
    });

    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 700,
            easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      })
      .catch(() => {});
  }, [theme]);

  // Sync optional Vercel/Node API session & visitor metrics (zero-error fallback when offline)
  useEffect(() => {
    const VISIT_SESSION_KEY = 'f3dn_visit_counted_api_v1';
    const counted = typeof window !== 'undefined' && window.sessionStorage.getItem(VISIT_SESSION_KEY) === '1';

    (counted ? apiClient.getMetrics() : apiClient.recordVisit())
      .then((data) => {
        if (typeof data.visitors === 'number') {
          setVisitorCount(data.visitors);
          if (!counted) window.sessionStorage.setItem(VISIT_SESSION_KEY, '1');
        }
      })
      .catch(() => {});

    apiClient
      .getMe()
      .then((data) => {
        if (data?.user) {
          setUser(data.user);
          window.localStorage.setItem(STORAGE_USER, JSON.stringify(data.user));
          if (typeof window !== 'undefined' && window.location.hash.includes('google_auth=ok')) {
            pushToast({
              title: lang === 'Vietnamese' ? 'Đăng nhập Google thành công!' : 'Signed in with Google!',
              message: `@${data.user.username}`,
              type: 'success',
            });
            window.history.replaceState(null, '', window.location.hash.split('?')[0]);
          }
        }
      })
      .catch(() => {});

    if (typeof window !== 'undefined' && window.location.hash.includes('auth_error=')) {
      pushToast({
        title: lang === 'Vietnamese' ? 'Đăng nhập Google chưa thành công' : 'Google sign-in failed',
        message:
          lang === 'Vietnamese'
            ? 'Vui lòng thử lại hoặc kiểm tra cấu hình Google OAuth.'
            : 'Please try again or check Google OAuth configuration.',
        type: 'error',
      });
      window.history.replaceState(null, '', window.location.hash.split('?')[0]);
    }
  }, []);

  const signIn = useCallback(
    async (
      emailOrUser: string,
      password: string,
      displayName?: string
    ): Promise<{ ok: boolean; error?: string; field?: string }> => {
      const trimmed = emailOrUser.trim();
      const isEmail = trimmed.includes('@');
      const handleBase = (isEmail ? trimmed.split('@')[0] : trimmed)
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '') || 'member';

      try {
        const res = await apiClient.login({
          email: isEmail ? trimmed.toLowerCase() : undefined,
          username: isEmail ? undefined : handleBase,
          password,
        });
        setUser(res.user);
        window.localStorage.setItem(STORAGE_USER, JSON.stringify(res.user));
        setAuthModalOpen(false);
        return { ok: true };
      } catch (err) {
        // Only fall back to local session if the backend API is unreachable (static hosting / offline)
        if (err instanceof ApiError && !err.networkError && err.status !== 404 && err.status !== 502 && err.status !== 503) {
          return { ok: false, error: err.message, field: err.field };
        }
        const fallbackUser: CommunityUser = {
          id: `u_${handleBase}`,
          username: handleBase,
          email: isEmail ? trimmed.toLowerCase() : undefined,
          displayName: displayName?.trim() || handleBase,
          role: 'member',
        };
        setUser(fallbackUser);
        window.localStorage.setItem(STORAGE_USER, JSON.stringify(fallbackUser));
        setAuthModalOpen(false);
        return { ok: true };
      }
    },
    []
  );

  const signUp = useCallback(
    async (
      username: string,
      email: string,
      password: string
    ): Promise<{ ok: boolean; error?: string; field?: string }> => {
      const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'member';
      const cleanEmail = email.trim().toLowerCase();

      try {
        const res = await apiClient.register({
          username: cleanUser,
          email: cleanEmail,
          password,
          displayName: username.trim() || cleanUser,
        });
        setUser(res.user);
        window.localStorage.setItem(STORAGE_USER, JSON.stringify(res.user));
        setAuthModalOpen(false);
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError && !err.networkError && err.status !== 404 && err.status !== 502 && err.status !== 503) {
          return { ok: false, error: err.message, field: err.field };
        }
        const fallbackUser: CommunityUser = {
          id: `u_${cleanUser}`,
          username: cleanUser,
          email: cleanEmail,
          displayName: username.trim() || cleanUser,
          role: 'member',
        };
        setUser(fallbackUser);
        window.localStorage.setItem(STORAGE_USER, JSON.stringify(fallbackUser));
        setAuthModalOpen(false);
        return { ok: true };
      }
    },
    []
  );

  const updateUserProfile = useCallback(
    async (payload: {
      displayName?: string;
      username?: string;
      bio?: string;
      avatarUrl?: string | null;
      interests?: string[];
      websiteUrl?: string;
      showRecentViews?: boolean;
      isPrivateProfile?: boolean;
    }): Promise<{ ok: boolean; error?: string; field?: string }> => {
      try {
        const res = await apiClient.updateProfile(payload);
        setUser(res.user);
        window.localStorage.setItem(STORAGE_USER, JSON.stringify(res.user));
        return { ok: true };
      } catch (err) {
        if (
          err instanceof ApiError &&
          !err.networkError &&
          err.status !== 404 &&
          err.status !== 502 &&
          err.status !== 503
        ) {
          return { ok: false, error: err.message, field: err.field };
        }
        // Offline / static hosting fallback
        setUser((prev) => {
          if (!prev) return prev;
          const next: CommunityUser = {
            ...prev,
            ...(payload.displayName ? { displayName: payload.displayName } : {}),
            ...(payload.username ? { username: payload.username } : {}),
            ...(typeof payload.bio === 'string' ? { bio: payload.bio } : {}),
            ...(Array.isArray(payload.interests) ? { interests: payload.interests } : {}),
            ...(typeof payload.websiteUrl === 'string' ? { websiteUrl: payload.websiteUrl || undefined } : {}),
            ...(typeof payload.showRecentViews === 'boolean' ? { showRecentViews: payload.showRecentViews } : {}),
            ...(typeof payload.isPrivateProfile === 'boolean' ? { isPrivateProfile: payload.isPrivateProfile } : {}),
            ...(payload.avatarUrl === null
              ? { avatarUrl: undefined }
              : typeof payload.avatarUrl === 'string'
                ? { avatarUrl: payload.avatarUrl }
                : {}),
          };
          window.localStorage.setItem(STORAGE_USER, JSON.stringify(next));
          return next;
        });
        return { ok: true };
      }
    },
    []
  );

  const continueAsGuest = useCallback(() => {
    const guest: CommunityUser = {
      id: `guest_${Math.random().toString(36).slice(2, 6)}`,
      username: 'guest',
      displayName: lang === 'Vietnamese' ? 'Khách F3DN' : 'F3DN Guest',
      role: 'guest',
    };
    setUser(guest);
    window.localStorage.setItem(STORAGE_USER, JSON.stringify(guest));
    setAuthModalOpen(false);
  }, [lang]);

  const signOut = useCallback(async () => {
    try {
      await apiClient.logout();
    } catch {
      // Ignore
    }
    setUser(null);
    window.localStorage.removeItem(STORAGE_USER);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang === 'English' ? 'en' : 'vi';
  }, [lang]);

  const scrollToSection = useCallback((section: HomeSectionId) => {
    window.requestAnimationFrame(() => {
      const el = document.getElementById(section);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }, []);

  const navigate = useCallback(
    (nextRoute: AppRoute, section?: HomeSectionId) => {
      setRoute(nextRoute);
      if (nextRoute === 'home') {
        const targetSection = section ?? 'home';
        setActiveSection(targetSection);
        const hash = targetSection === 'home' ? '#home' : `#${targetSection}`;
        if (window.location.hash !== hash) window.history.pushState(null, '', hash);
        window.setTimeout(() => scrollToSection(targetSection), 40);
      } else {
        const hash = `#/${nextRoute}`;
        if (window.location.hash !== hash) window.history.pushState(null, '', hash);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [scrollToSection]
  );

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseRouteFromHash();
      setRoute(parsed.route);
      if (parsed.route === 'home' && parsed.section) {
        setActiveSection(parsed.section);
        window.setTimeout(() => scrollToSection(parsed.section!), 40);
      } else {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [scrollToSection]);

  const content = useMemo<LocalizedContent>(() => {
    const base = CONTENT[lang];
    const ov = siteConfig.overrides?.[lang] || {};
    const hiddenSet = new Set(siteConfig.hiddenImageFiles || []);
    const customImgs = siteConfig.customImages || [];

    const mergedCategories = base.achievements.categories.map((cat) => {
      const filteredBuiltIns = cat.images.filter((img) => !hiddenSet.has(img.file));
      const addedForCat = customImgs
        .filter((ci) => ci.categoryId === cat.id)
        .map((ci) => ({
          file: ci.url,
          description: lang === 'English' ? ci.descriptionEn || ci.descriptionVi : ci.descriptionVi,
        }));
      return {
        ...cat,
        images: [...addedForCat, ...filteredBuiltIns],
      };
    });

    return {
      ...base,
      hero: {
        ...base.hero,
        ...(ov.heroBadge ? { badge: ov.heroBadge } : {}),
        ...(ov.heroCtaPrimary ? { ctaPrimary: ov.heroCtaPrimary } : {}),
        ...(ov.heroCtaSecondary ? { ctaSecondary: ov.heroCtaSecondary } : {}),
      },
      about: {
        ...base.about,
        ...(ov.aboutHeading ? { heading: ov.aboutHeading } : {}),
        ...(ov.aboutIntro ? { intro: ov.aboutIntro } : {}),
      },
      achievements: {
        ...base.achievements,
        ...(ov.achievementsHeading ? { heading: ov.achievementsHeading } : {}),
        categories: mergedCategories,
      },
      contact: {
        ...base.contact,
        ...(ov.contactTitle ? { title: ov.contactTitle } : {}),
        ...(ov.contactEmail ? { email: ov.contactEmail } : {}),
        ...(ov.contactAddress ? { address: ov.contactAddress } : {}),
      },
      ui: {
        ...base.ui,
        ...(ov.footerNote ? { footerNote: ov.footerNote } : {}),
      },
    };
  }, [lang, siteConfig]);

  const value = useMemo<AppContextValue>(
    () => ({
      lang,
      langPhase,
      setLang,
      toggleLang,
      theme,
      setTheme,
      toggleTheme,
      route,
      activeSection,
      setActiveSection,
      navigate,
      content,
      toasts,
      pushToast,
      dismissToast,
      commandOpen,
      setCommandOpen,
      user,
      authModalOpen,
      setAuthModalOpen,
      signIn,
      signUp,
      updateUserProfile,
      continueAsGuest,
      signOut,
      visitorCount,
      siteConfig,
      setSiteConfig,
      refreshSiteConfig,
    }),
    [
      lang,
      langPhase,
      setLang,
      toggleLang,
      theme,
      setTheme,
      toggleTheme,
      route,
      activeSection,
      navigate,
      content,
      toasts,
      pushToast,
      dismissToast,
      commandOpen,
      user,
      authModalOpen,
      signIn,
      signUp,
      updateUserProfile,
      continueAsGuest,
      signOut,
      visitorCount,
      siteConfig,
      setSiteConfig,
      refreshSiteConfig,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useAppStore(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppProvider');
  return ctx;
}

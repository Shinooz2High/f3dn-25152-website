import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { achievementImage, CONTENT } from '../data/content';
import { apiClient, type OwnerOverviewResponse } from '../services/apiClient';
import { useAppStore } from '../store/appStore';
import type { Language, SiteContentOverrides } from '../types';

const OWNER_EMAILS = ['vunguyen4490@gmail.com', 'lebathiennhan2010@gmail.com'];

export function isWebsiteOwner(user?: { email?: string; isOwner?: boolean } | null): boolean {
  if (!user) return false;
  if (user.isOwner) return true;
  const email = (user.email || '').trim().toLowerCase();
  return OWNER_EMAILS.includes(email);
}

type OwnerTab = 'site' | 'gallery' | 'users' | 'posts' | 'contacts' | 'chat' | 'activity';

function compressGalleryImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Vui lòng chọn tệp hình ảnh (JPG, PNG, WebP).'));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error('Ảnh gốc quá lớn (tối đa 15 MB).'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Không thể đọc tệp ảnh.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Tệp ảnh không hợp lệ.'));
      img.onload = () => {
        const maxDim = 1280;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        let quality = 0.82;
        let out = canvas.toDataURL('image/jpeg', quality);
        while (out.length > 520_000 && quality > 0.4) {
          quality -= 0.1;
          out = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(out);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

function formatTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const OwnerDashboardPage: React.FC = () => {
  const { user, lang, navigate, pushToast, setAuthModalOpen, siteConfig, setSiteConfig } = useAppStore();
  const isVi = lang === 'Vietnamese';
  const allowed = isWebsiteOwner(user);

  const [tab, setTab] = useState<OwnerTab>('site');
  const [data, setData] = useState<OwnerOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [visitorsInput, setVisitorsInput] = useState('');
  const [savingVisitors, setSavingVisitors] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Site Content & Sim Editor state
  const [editLang, setEditLang] = useState<Language>('Vietnamese');
  const [simUrlInput, setSimUrlInput] = useState(siteConfig.simUrl || 'https://sim.25152.vn/');
  const [savingSite, setSavingSite] = useState(false);
  const [overridesDraft, setOverridesDraft] = useState<{
    Vietnamese: SiteContentOverrides;
    English: SiteContentOverrides;
  }>({
    Vietnamese: { ...(siteConfig.overrides?.Vietnamese || {}) },
    English: { ...(siteConfig.overrides?.English || {}) },
  });

  // Gallery Manager state
  const builtInCategories = CONTENT.Vietnamese.achievements.categories;
  const [newImgCat, setNewImgCat] = useState(builtInCategories[0]?.id || 'ftc-vietnam-2025');
  const [newImgUrl, setNewImgUrl] = useState('');
  const [newImgDescVi, setNewImgDescVi] = useState('');
  const [newImgDescEn, setNewImgDescEn] = useState('');
  const [addingImg, setAddingImg] = useState(false);
  const [galleryFilterCat, setGalleryFilterCat] = useState(builtInCategories[0]?.id || '');
  const galleryFileRef = useRef<HTMLInputElement>(null);

  const loadOverview = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiClient.ownerGetOverview();
      setData(res);
      setVisitorsInput(String(res.stats.visitors));
      if (res.siteConfig) {
        setSiteConfig(res.siteConfig);
        setSimUrlInput(res.siteConfig.simUrl || 'https://sim.25152.vn/');
        setOverridesDraft({
          Vietnamese: { ...(res.siteConfig.overrides?.Vietnamese || {}) },
          English: { ...(res.siteConfig.overrides?.English || {}) },
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải dữ liệu quản trị.');
    } finally {
      setLoading(false);
    }
  }, [allowed, setSiteConfig]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredUsers = useMemo(() => {
    const list = data?.users || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) =>
        (u.uid || '').toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
    );
  }, [data?.users, search]);

  const filteredPosts = useMemo(() => {
    const list = data?.posts || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q) ||
        p.authorHandle.toLowerCase().includes(q)
    );
  }, [data?.posts, search]);

  const handleSetRole = async (uid: string, nextRole: 'admin' | 'member') => {
    setBusyId(uid);
    try {
      await apiClient.adminSetUserRole(uid, nextRole);
      pushToast({
        type: 'success',
        title: nextRole === 'admin' ? 'Đã cấp quyền Admin Cộng đồng' : 'Đã chuyển về User thường',
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Không thể cập nhật quyền.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteUser = async (id: string, username: string) => {
    if (!window.confirm(`Xóa vĩnh viễn tài khoản @${username}?`)) return;
    setBusyId(id);
    try {
      await apiClient.ownerDeleteUser(id);
      pushToast({ type: 'success', title: `Đã xóa tài khoản @${username}` });
      await loadOverview();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Không thể xóa tài khoản.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePost = async (id: string) => {
    if (!window.confirm('Xóa vĩnh viễn bài viết này?')) return;
    setBusyId(id);
    try {
      await apiClient.deletePost(id);
      pushToast({ type: 'success', title: 'Đã xóa bài viết.' });
      await loadOverview();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Không thể xóa bài viết.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteContact = async (id: string) => {
    setBusyId(id);
    try {
      await apiClient.ownerDeleteContact(id);
      pushToast({ type: 'success', title: 'Đã xóa tin nhắn liên hệ.' });
      await loadOverview();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Không thể xóa liên hệ.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteChat = async (id: string) => {
    setBusyId(id);
    try {
      await apiClient.ownerDeleteChat(id);
      pushToast({ type: 'success', title: 'Đã xóa tin nhắn phòng chat.' });
      await loadOverview();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Không thể xóa tin nhắn.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveVisitors = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(visitorsInput);
    if (!Number.isFinite(num) || num < 0) return;
    setSavingVisitors(true);
    try {
      await apiClient.ownerSetVisitors(Math.floor(num));
      pushToast({ type: 'success', title: 'Đã cập nhật bộ đếm lượt truy cập.' });
      await loadOverview();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Không thể cập nhật lượt truy cập.',
      });
    } finally {
      setSavingVisitors(false);
    }
  };

  const handleExportBackup = async () => {
    setExporting(true);
    try {
      const payload = await apiClient.ownerExportBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `f3dn-25152-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast({ type: 'success', title: 'Đã tải bản sao lưu toàn bộ dữ liệu (.json).' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Không thể xuất sao lưu.',
      });
    } finally {
      setExporting(false);
    }
  };

  if (!allowed) {
    return (
      <section className="min-h-[82vh] pt-28 pb-16 px-4 flex items-center justify-center">
        <div
          className="max-w-lg w-full rounded-3xl border p-8 text-center space-y-4"
          style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)' }}
        >
          <div
            className="w-12 h-12 mx-auto rounded-2xl border grid place-items-center"
            style={{ background: 'var(--accent-soft)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          </div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--fg)' }}>
            {isVi ? 'Khu vực Quản trị Toàn Web (Chỉ Owner)' : 'Website Owner Panel (Restricted)'}
          </h1>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--fg-muted)' }}>
            {isVi
              ? 'Mục này chỉ dành riêng cho 2 tài khoản Owner quản lý toàn bộ trang web & dữ liệu hệ thống. Tài khoản FTC Cộng đồng chỉ có quyền quản lý trong Cộng đồng.'
              : 'This panel is strictly restricted to the 2 Website Owner accounts. Community Admin accounts only manage the Community section.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            {!user && (
              <>
                <button
                  type="button"
                  className="f3-btn f3-btn-primary"
                  onClick={() => {
                    window.location.href = '/api/auth/google';
                  }}
                >
                  {isVi ? 'Đăng nhập bằng Google' : 'Continue with Google'}
                </button>
                <button
                  type="button"
                  className="f3-btn"
                  onClick={() => setAuthModalOpen(true)}
                >
                  {isVi ? 'Đăng nhập bằng Email' : 'Sign in with Email'}
                </button>
              </>
            )}
            <button
              type="button"
              className="f3-btn"
              onClick={() => navigate('home', 'home')}
            >
              {isVi ? 'Quay lại Trang chủ' : 'Back to Home'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="min-h-screen pt-24 pb-24">
      <div className="f3-container max-w-6xl space-y-6">
        {/* Header */}
        <div
          className="rounded-3xl border p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4"
          style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)' }}
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold uppercase"
                style={{ background: 'var(--fg)', color: 'var(--bg)' }}
              >
                OWNER · FULL ACCESS
              </span>
              <span className="text-xs font-mono" style={{ color: 'var(--fg-faint)' }}>
                {user?.email}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold mt-2" style={{ color: 'var(--fg)' }}>
              {isVi ? 'Quản trị Toàn bộ Website & Dữ liệu' : 'Website & Full Data Control Panel'}
            </h1>
            <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--fg-muted)' }}>
              {isVi
                ? 'Quyền truy cập độc quyền dành cho vunguyen4490@gmail.com và lebathiennhan2010@gmail.com.'
                : 'Exclusive full-site management for vunguyen4490@gmail.com and lebathiennhan2010@gmail.com.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="f3-btn"
              disabled={loading}
              onClick={() => void loadOverview()}
            >
              {loading ? '...' : isVi ? 'Làm mới' : 'Refresh'}
            </button>
            <button
              type="button"
              className="f3-btn f3-btn-primary"
              disabled={exporting}
              onClick={() => void handleExportBackup()}
            >
              {exporting ? '...' : isVi ? 'Sao lưu toàn bộ DB (.json)' : 'Export Full DB (.json)'}
            </button>
          </div>
        </div>

        {error && (
          <div
            className="rounded-2xl border p-4 text-sm"
            style={{ background: 'rgba(239,68,68,0.1)', borderColor: 'rgba(239,68,68,0.35)', color: '#fca5a5' }}
          >
            {error}
          </div>
        )}

        {/* Stats Grid + Visitor Counter Editor */}
        {data && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: isVi ? 'Lượt truy cập' : 'Visitors', value: data.stats.visitors },
              { label: isVi ? 'Tài khoản' : 'Users', value: data.stats.usersCount },
              { label: isVi ? 'Bài viết' : 'Posts', value: data.stats.postsCount },
              { label: isVi ? 'Liên hệ' : 'Contacts', value: data.stats.contactsCount },
              { label: isVi ? 'Tin nhắn DM' : 'DMs', value: data.stats.dmCount },
              { label: isVi ? 'Chat trực tiếp' : 'Live Chat', value: data.stats.chatCount },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-2xl border p-4"
                style={{ background: 'var(--bg-raised)', borderColor: 'var(--line)' }}
              >
                <div className="text-[11px] font-mono uppercase" style={{ color: 'var(--fg-faint)' }}>
                  {s.label}
                </div>
                <div className="text-2xl font-bold mt-1 font-mono" style={{ color: 'var(--fg)' }}>
                  {s.value.toLocaleString('en-US')}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Quick System Controls */}
        {data && (
          <form
            onSubmit={(e) => void handleSaveVisitors(e)}
            className="rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3"
            style={{ background: 'var(--bg-raised)', borderColor: 'var(--line)' }}
          >
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono" style={{ color: 'var(--fg-muted)' }}>
              <span>
                Storage: <strong style={{ color: 'var(--fg)' }}>{data.storageMode.toUpperCase()}</strong>
              </span>
              <span>·</span>
              <span>
                Owner Accounts: <strong style={{ color: 'var(--fg)' }}>2</strong>
              </span>
              <span>·</span>
              <span>
                Admins: <strong style={{ color: 'var(--fg)' }}>{data.stats.adminsCount}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium" style={{ color: 'var(--fg-muted)' }}>
                {isVi ? 'Chỉnh lượt truy cập:' : 'Set visitors:'}
              </label>
              <input
                type="number"
                min={0}
                value={visitorsInput}
                onChange={(e) => setVisitorsInput(e.target.value)}
                className="w-28 px-2.5 py-1.5 rounded-xl border text-xs font-mono"
                style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
              />
              <button
                type="submit"
                disabled={savingVisitors}
                className="px-3 py-1.5 rounded-xl border-0 text-xs font-bold cursor-pointer"
                style={{ background: 'var(--fg)', color: 'var(--bg)' }}
              >
                {savingVisitors ? '...' : isVi ? 'Lưu' : 'Save'}
              </button>
            </div>
          </form>
        )}

        {/* Tabs & Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['site', isVi ? 'Nội dung & Sim' : 'Site & Sim'],
                ['gallery', isVi ? `Hình ảnh (${siteConfig.customImages.length})` : `Gallery (${siteConfig.customImages.length})`],
                ['users', isVi ? `Người dùng (${data?.users.length ?? 0})` : `Users (${data?.users.length ?? 0})`],
                ['posts', isVi ? `Bài viết (${data?.posts.length ?? 0})` : `Posts (${data?.posts.length ?? 0})`],
                ['contacts', isVi ? `Liên hệ (${data?.contacts.length ?? 0})` : `Contacts (${data?.contacts.length ?? 0})`],
                ['chat', isVi ? `Chat (${data?.chat.length ?? 0})` : `Chat (${data?.chat.length ?? 0})`],
                ['activity', isVi ? 'Nhật ký' : 'Activity Log'],
              ] as Array<[OwnerTab, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors"
                style={
                  tab === k
                    ? { background: 'var(--fg)', color: 'var(--bg)', borderColor: 'var(--fg)' }
                    : { background: 'var(--bg-raised)', color: 'var(--fg-muted)', borderColor: 'var(--line)' }
                }
              >
                {label}
              </button>
            ))}
          </div>

          {(tab === 'users' || tab === 'posts') && (
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isVi ? 'Tìm UID, email, tên, nội dung...' : 'Search UID, email, name...'}
              className="w-full sm:w-72 px-3 py-2 rounded-xl border text-xs"
              style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
            />
          )}
        </div>

        {/* Tab Content */}
        <div
          className="rounded-3xl border overflow-hidden divide-y"
          style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)' }}
        >
          {tab === 'site' && (
            <div className="p-5 sm:p-6 space-y-6">
              {/* F3Sim 1.0 On/Off Toggle Card */}
              <div
                className="rounded-2xl border p-4 sm:p-5 space-y-4"
                style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold" style={{ color: 'var(--fg)' }}>
                        {isVi ? 'Bật / Tắt F3Sim 1.0 (Mô phỏng 3D)' : 'Enable / Disable F3Sim 1.0'}
                      </h3>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase"
                        style={
                          siteConfig.simEnabled
                            ? { background: 'rgba(34,197,94,0.18)', color: '#4ade80' }
                            : { background: 'rgba(239,68,68,0.18)', color: '#f87171' }
                        }
                      >
                        {siteConfig.simEnabled ? (isVi ? 'ĐANG BẬT' : 'ENABLED') : isVi ? 'ĐANG TẮT' : 'DISABLED'}
                      </span>
                    </div>
                    <p className="text-xs" style={{ color: 'var(--fg-faint)' }}>
                      {isVi
                        ? 'Tắt đi sẽ ẩn toàn bộ khu vực mô phỏng F3Sim 1.0 trên trang chủ với mọi người dùng.'
                        : 'Disabling hides the F3Sim 1.0 section from the homepage for all visitors.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={siteConfig.simEnabled}
                    disabled={savingSite}
                    onClick={async () => {
                      setSavingSite(true);
                      try {
                        const res = await apiClient.ownerUpdateSiteConfig({
                          simEnabled: !siteConfig.simEnabled,
                        });
                        setSiteConfig(res.config);
                        pushToast({
                          type: 'success',
                          title: res.config.simEnabled
                            ? isVi
                              ? 'Đã BẬT F3Sim 1.0 trên trang chủ'
                              : 'F3Sim 1.0 enabled'
                            : isVi
                              ? 'Đã TẮT F3Sim 1.0 trên trang chủ'
                              : 'F3Sim 1.0 disabled',
                        });
                      } catch (err) {
                        pushToast({
                          type: 'error',
                          title: err instanceof Error ? err.message : 'Không thể cập nhật trạng thái Sim.',
                        });
                      } finally {
                        setSavingSite(false);
                      }
                    }}
                    className="w-14 h-7 rounded-full p-1 border-0 cursor-pointer transition flex items-center disabled:opacity-50"
                    style={{
                      background: siteConfig.simEnabled ? '#22c55e' : 'var(--line-strong)',
                      justifyContent: siteConfig.simEnabled ? 'flex-end' : 'flex-start',
                    }}
                  >
                    <span className="w-5 h-5 rounded-full bg-white block shadow" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--line)' }}>
                  <label className="text-xs font-semibold shrink-0" style={{ color: 'var(--fg-muted)' }}>
                    {isVi ? 'Đường dẫn Sim:' : 'Sim URL:'}
                  </label>
                  <input
                    type="url"
                    value={simUrlInput}
                    onChange={(e) => setSimUrlInput(e.target.value)}
                    placeholder="https://sim.25152.vn/"
                    className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl border text-xs font-mono outline-none"
                    style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                  />
                  <button
                    type="button"
                    disabled={savingSite}
                    onClick={async () => {
                      setSavingSite(true);
                      try {
                        const res = await apiClient.ownerUpdateSiteConfig({ simUrl: simUrlInput.trim() });
                        setSiteConfig(res.config);
                        pushToast({ type: 'success', title: isVi ? 'Đã lưu đường dẫn Sim' : 'Saved Sim URL' });
                      } catch (err) {
                        pushToast({
                          type: 'error',
                          title: err instanceof Error ? err.message : 'Lỗi lưu URL Sim',
                        });
                      } finally {
                        setSavingSite(false);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-xl border-0 text-xs font-bold cursor-pointer"
                    style={{ background: 'var(--fg)', color: 'var(--bg)' }}
                  >
                    {isVi ? 'Lưu URL' : 'Save URL'}
                  </button>
                </div>
              </div>

              {/* Homepage Content Text Editor */}
              <div
                className="rounded-2xl border p-4 sm:p-5 space-y-4"
                style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold" style={{ color: 'var(--fg)' }}>
                      {isVi ? 'Chỉnh sửa nội dung ngoài trang chủ' : 'Edit External Homepage Content'}
                    </h3>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--fg-faint)' }}>
                      {isVi
                        ? 'Để trống ô nào thì web sẽ tự dùng chữ mặc định ban đầu.'
                        : 'Leave any field blank to fall back to the built-in default text.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(['Vietnamese', 'English'] as Language[]).map((l) => (
                      <button
                        key={l}
                        type="button"
                        onClick={() => setEditLang(l)}
                        className="px-3 py-1 rounded-lg border text-xs font-semibold cursor-pointer"
                        style={
                          editLang === l
                            ? { background: 'var(--fg)', color: 'var(--bg)', borderColor: 'var(--fg)' }
                            : { background: 'transparent', color: 'var(--fg-muted)', borderColor: 'var(--line-strong)' }
                        }
                      >
                        {l === 'Vietnamese' ? 'Tiếng Việt' : 'English'}
                      </button>
                    ))}
                  </div>
                </div>

                {(() => {
                  const baseC = CONTENT[editLang];
                  const curOv = overridesDraft[editLang] || {};
                  const setField = (key: keyof SiteContentOverrides, value: string) => {
                    setOverridesDraft((prev) => ({
                      ...prev,
                      [editLang]: {
                        ...prev[editLang],
                        [key]: value,
                      },
                    }));
                  };
                  const fields: Array<{
                    key: keyof SiteContentOverrides;
                    label: string;
                    placeholder: string;
                    multiline?: boolean;
                  }> = [
                    { key: 'heroBadge', label: 'Hero — Nhãn phụ (Badge)', placeholder: baseC.hero.badge },
                    { key: 'heroCtaPrimary', label: 'Hero — Nút chính', placeholder: baseC.hero.ctaPrimary },
                    { key: 'heroCtaSecondary', label: 'Hero — Nút phụ', placeholder: baseC.hero.ctaSecondary },
                    { key: 'aboutHeading', label: 'Về chúng tôi — Tiêu đề', placeholder: baseC.about.heading },
                    { key: 'aboutIntro', label: 'Về chúng tôi — Đoạn giới thiệu', placeholder: baseC.about.intro, multiline: true },
                    { key: 'achievementsHeading', label: 'Thành tích — Tiêu đề', placeholder: baseC.achievements.heading },
                    { key: 'contactTitle', label: 'Liên hệ — Tiêu đề', placeholder: baseC.contact.title },
                    { key: 'contactEmail', label: 'Liên hệ — Email', placeholder: baseC.contact.email },
                    { key: 'contactAddress', label: 'Liên hệ — Địa chỉ', placeholder: baseC.contact.address },
                    { key: 'footerNote', label: 'Chân trang — Ghi chú', placeholder: baseC.ui.footerNote },
                  ];

                  return (
                    <div className="grid sm:grid-cols-2 gap-3.5">
                      {fields.map((f) => (
                        <div key={f.key} className={f.multiline ? 'sm:col-span-2 space-y-1' : 'space-y-1'}>
                          <label className="text-xs font-semibold block" style={{ color: 'var(--fg-muted)' }}>
                            {f.label}
                          </label>
                          {f.multiline ? (
                            <textarea
                              rows={3}
                              value={curOv[f.key] ?? ''}
                              onChange={(e) => setField(f.key, e.target.value)}
                              placeholder={f.placeholder}
                              className="w-full px-3 py-2 rounded-xl border text-xs outline-none resize-y"
                              style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                            />
                          ) : (
                            <input
                              type="text"
                              value={curOv[f.key] ?? ''}
                              onChange={(e) => setField(f.key, e.target.value)}
                              placeholder={f.placeholder}
                              className="w-full px-3 py-2 rounded-xl border text-xs outline-none"
                              style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })()}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={savingSite}
                    onClick={async () => {
                      if (!window.confirm('Khôi phục toàn bộ nội dung chữ về mặc định ban đầu?')) return;
                      setSavingSite(true);
                      try {
                        const res = await apiClient.ownerUpdateSiteConfig({ resetOverrides: true });
                        setSiteConfig(res.config);
                        setOverridesDraft({ Vietnamese: {}, English: {} });
                        pushToast({ type: 'success', title: isVi ? 'Đã khôi phục nội dung mặc định' : 'Restored defaults' });
                      } finally {
                        setSavingSite(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
                    style={{ background: 'transparent', borderColor: 'var(--line-strong)', color: 'var(--fg-muted)' }}
                  >
                    {isVi ? 'Khôi phục mặc định' : 'Reset defaults'}
                  </button>
                  <button
                    type="button"
                    disabled={savingSite}
                    onClick={async () => {
                      setSavingSite(true);
                      try {
                        const res = await apiClient.ownerUpdateSiteConfig({
                          overrides: overridesDraft,
                        });
                        setSiteConfig(res.config);
                        pushToast({
                          type: 'success',
                          title: isVi ? 'Đã lưu nội dung trang chủ!' : 'Homepage content saved!',
                        });
                      } catch (err) {
                        pushToast({
                          type: 'error',
                          title: err instanceof Error ? err.message : 'Không thể lưu nội dung.',
                        });
                      } finally {
                        setSavingSite(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl border-0 text-xs font-bold cursor-pointer"
                    style={{ background: 'var(--fg)', color: 'var(--bg)' }}
                  >
                    {savingSite ? '...' : isVi ? 'Lưu nội dung trang chủ' : 'Save homepage content'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'gallery' && (
            <div className="p-5 sm:p-6 space-y-6">
              {/* Add New Image Card */}
              <div
                className="rounded-2xl border p-4 sm:p-5 space-y-4"
                style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)' }}
              >
                <h3 className="text-base font-bold" style={{ color: 'var(--fg)' }}>
                  {isVi ? 'Thêm hình ảnh mới ra trang Thành tích' : 'Add New Photo to Achievements Gallery'}
                </h3>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold block" style={{ color: 'var(--fg-muted)' }}>
                      {isVi ? 'Chọn mục Thành tích' : 'Category'}
                    </label>
                    <select
                      value={newImgCat}
                      onChange={(e) => setNewImgCat(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border text-xs outline-none"
                      style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                    >
                      {builtInCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold block" style={{ color: 'var(--fg-muted)' }}>
                      {isVi ? 'Tải ảnh từ máy hoặc dán link https://' : 'Upload image or paste https:// URL'}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newImgUrl.startsWith('data:image/') ? '[Ảnh đã tải từ máy]' : newImgUrl}
                        onChange={(e) => setNewImgUrl(e.target.value)}
                        placeholder="https://..."
                        className="flex-1 px-3 py-2 rounded-xl border text-xs outline-none"
                        style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                      />
                      <input
                        ref={galleryFileRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          try {
                            const compressed = await compressGalleryImage(file);
                            setNewImgUrl(compressed);
                          } catch (err) {
                            pushToast({
                              type: 'error',
                              title: err instanceof Error ? err.message : 'Lỗi đọc ảnh.',
                            });
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => galleryFileRef.current?.click()}
                        className="px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer shrink-0"
                        style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                      >
                        {isVi ? 'Chọn ảnh' : 'Upload'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold block" style={{ color: 'var(--fg-muted)' }}>
                      {isVi ? 'Mô tả (Tiếng Việt)' : 'Caption (Vietnamese)'}
                    </label>
                    <input
                      type="text"
                      value={newImgDescVi}
                      onChange={(e) => setNewImgDescVi(e.target.value)}
                      placeholder={isVi ? 'Ví dụ: Đội F3DN nhận giải tại FTC Vietnam...' : 'Vietnamese caption...'}
                      className="w-full px-3 py-2 rounded-xl border text-xs outline-none"
                      style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold block" style={{ color: 'var(--fg-muted)' }}>
                      {isVi ? 'Mô tả (Tiếng Anh — tùy chọn)' : 'Caption (English — optional)'}
                    </label>
                    <input
                      type="text"
                      value={newImgDescEn}
                      onChange={(e) => setNewImgDescEn(e.target.value)}
                      placeholder="English caption..."
                      className="w-full px-3 py-2 rounded-xl border text-xs outline-none"
                      style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                    />
                  </div>
                </div>

                {newImgUrl && (
                  <div className="flex items-center gap-3">
                    <img
                      src={newImgUrl}
                      alt="Preview"
                      className="w-24 h-16 object-cover rounded-xl border"
                      style={{ borderColor: 'var(--line-strong)' }}
                    />
                    <button
                      type="button"
                      onClick={() => setNewImgUrl('')}
                      className="text-xs border-0 bg-transparent cursor-pointer underline"
                      style={{ color: 'var(--fg-faint)' }}
                    >
                      {isVi ? 'Bỏ chọn ảnh' : 'Clear'}
                    </button>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={addingImg || !newImgUrl.trim()}
                    onClick={async () => {
                      setAddingImg(true);
                      try {
                        const res = await apiClient.ownerAddGalleryImage({
                          categoryId: newImgCat,
                          url: newImgUrl.trim(),
                          descriptionVi: newImgDescVi.trim() || 'Khoảnh khắc F3DN #25152',
                          descriptionEn: newImgDescEn.trim() || newImgDescVi.trim() || 'F3DN #25152 moment',
                        });
                        setSiteConfig(res.config);
                        setNewImgUrl('');
                        setNewImgDescVi('');
                        setNewImgDescEn('');
                        pushToast({
                          type: 'success',
                          title: isVi ? 'Đã thêm hình ảnh lên trang chủ!' : 'Photo added to gallery!',
                        });
                      } catch (err) {
                        pushToast({
                          type: 'error',
                          title: err instanceof Error ? err.message : 'Không thể thêm ảnh.',
                        });
                      } finally {
                        setAddingImg(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl border-0 text-xs font-bold cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--fg)', color: 'var(--bg)' }}
                  >
                    {addingImg ? '...' : isVi ? '+ Thêm ảnh lên web' : '+ Add photo'}
                  </button>
                </div>
              </div>

              {/* Custom Added Images */}
              <div className="space-y-3">
                <h4 className="text-sm font-bold" style={{ color: 'var(--fg)' }}>
                  {isVi ? `Ảnh Owner đã thêm (${siteConfig.customImages.length})` : `Owner-added Photos (${siteConfig.customImages.length})`}
                </h4>
                {siteConfig.customImages.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--fg-faint)' }}>
                    {isVi ? 'Chưa có ảnh tùy chỉnh nào được thêm.' : 'No custom photos added yet.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {siteConfig.customImages.map((img) => (
                      <div
                        key={img.id}
                        className="rounded-xl border overflow-hidden flex flex-col"
                        style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)' }}
                      >
                        <img src={img.url} alt={img.descriptionVi} className="w-full h-28 object-cover" />
                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                          <div className="text-[11px] line-clamp-2" style={{ color: 'var(--fg-muted)' }}>
                            {img.descriptionVi}
                          </div>
                          <button
                            type="button"
                            disabled={busyId === img.id}
                            onClick={async () => {
                              if (!window.confirm('Xóa vĩnh viễn ảnh này khỏi trang chủ?')) return;
                              setBusyId(img.id);
                              try {
                                const res = await apiClient.ownerDeleteGalleryImage(img.id);
                                setSiteConfig(res.config);
                                pushToast({ type: 'success', title: isVi ? 'Đã xóa ảnh' : 'Photo deleted' });
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="w-full py-1 rounded-lg border text-[11px] font-semibold cursor-pointer"
                            style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#f87171', background: 'transparent' }}
                          >
                            {isVi ? 'Xóa ảnh' : 'Delete'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Built-in Gallery Images (Hide / Restore) */}
              <div className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--line)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-bold" style={{ color: 'var(--fg)' }}>
                    {isVi ? 'Ảnh có sẵn trên web (Ẩn / Khôi phục)' : 'Built-in Photos (Hide / Restore)'}
                  </h4>
                  <select
                    value={galleryFilterCat}
                    onChange={(e) => setGalleryFilterCat(e.target.value)}
                    className="px-3 py-1.5 rounded-xl border text-xs outline-none"
                    style={{ background: 'var(--bg)', borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                  >
                    {builtInCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.images.length})
                      </option>
                    ))}
                  </select>
                </div>

                {(() => {
                  const cat = builtInCategories.find((c) => c.id === galleryFilterCat) || builtInCategories[0];
                  const hiddenSet = new Set(siteConfig.hiddenImageFiles || []);
                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                      {cat.images.map((img) => {
                        const isHidden = hiddenSet.has(img.file);
                        return (
                          <div
                            key={img.file}
                            className="rounded-xl border overflow-hidden flex flex-col"
                            style={{
                              background: 'var(--bg)',
                              borderColor: isHidden ? 'rgba(239,68,68,0.4)' : 'var(--line)',
                              opacity: isHidden ? 0.55 : 1,
                            }}
                          >
                            <img
                              src={achievementImage(img.file)}
                              alt={img.file}
                              loading="lazy"
                              className="w-full h-24 object-cover"
                            />
                            <div className="p-2 flex flex-col gap-1.5">
                              <div className="text-[10px] font-mono truncate" style={{ color: 'var(--fg-faint)' }}>
                                {img.file}
                              </div>
                              <button
                                type="button"
                                disabled={busyId === img.file}
                                onClick={async () => {
                                  setBusyId(img.file);
                                  try {
                                    const res = await apiClient.ownerToggleHideGalleryImage(img.file, !isHidden);
                                    setSiteConfig(res.config);
                                    pushToast({
                                      type: 'info',
                                      title: !isHidden
                                        ? isVi
                                          ? `Đã ẩn ${img.file} khỏi trang chủ`
                                          : `Hidden ${img.file}`
                                        : isVi
                                          ? `Đã khôi phục ${img.file}`
                                          : `Restored ${img.file}`,
                                    });
                                  } finally {
                                    setBusyId(null);
                                  }
                                }}
                                className="w-full py-1 rounded-lg border text-[11px] font-semibold cursor-pointer"
                                style={
                                  isHidden
                                    ? { borderColor: 'rgba(34,197,94,0.45)', color: '#4ade80', background: 'transparent' }
                                    : { borderColor: 'rgba(239,68,68,0.45)', color: '#f87171', background: 'transparent' }
                                }
                              >
                                {isHidden ? (isVi ? 'Hiện lại' : 'Restore') : isVi ? 'Xóa khỏi web' : 'Hide'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {tab === 'users' &&
            (filteredUsers.length === 0 ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--fg-faint)' }}>
                {isVi ? 'Không có người dùng nào.' : 'No users found.'}
              </div>
            ) : (
              filteredUsers.map((u) => {
                const targetIsOwner = isWebsiteOwner(u);
                const isCommunityRoot =
                  (u.email || '').toLowerCase() === 'f3dn43.25152@gmail.com' ||
                  u.uid === 'F3DN43#25152';
                const isAdmin = u.role === 'admin' || targetIsOwner || isCommunityRoot;
                return (
                  <div
                    key={u.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3"
                    style={{ borderColor: 'var(--line)' }}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold" style={{ color: 'var(--fg)' }}>
                          {u.displayName}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border"
                          style={
                            targetIsOwner
                              ? { background: 'var(--fg)', borderColor: 'var(--fg)', color: 'var(--bg)' }
                              : isAdmin
                                ? { background: 'var(--accent-soft)', borderColor: 'var(--accent)', color: 'var(--accent)' }
                                : { background: 'transparent', borderColor: 'var(--line-strong)', color: 'var(--fg-faint)' }
                          }
                        >
                          {targetIsOwner ? 'Owner' : isCommunityRoot ? 'Admin Cộng đồng' : isAdmin ? 'Admin' : 'User'}
                        </span>
                      </div>
                      <div className="text-xs font-mono mt-0.5 flex flex-wrap gap-2" style={{ color: 'var(--fg-faint)' }}>
                        <span>@{u.username}</span>
                        {u.uid && <span>· UID {u.uid}</span>}
                        {u.email && <span>· {u.email}</span>}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {targetIsOwner ? (
                        <span className="text-xs font-mono px-2.5 py-1 rounded-xl border" style={{ borderColor: 'var(--line-strong)', color: 'var(--fg-muted)' }}>
                          {isVi ? 'Owner · Toàn quyền' : 'Owner · Protected'}
                        </span>
                      ) : isCommunityRoot ? (
                        <span className="text-xs font-mono px-2.5 py-1 rounded-xl border" style={{ borderColor: 'var(--line-strong)', color: 'var(--fg-muted)' }}>
                          {isVi ? 'Admin Cộng đồng F3DN' : 'F3DN Community Admin'}
                        </span>
                      ) : (
                        <>
                          {u.uid && (
                            <button
                              type="button"
                              disabled={busyId === u.uid}
                              onClick={() => void handleSetRole(u.uid!, isAdmin ? 'member' : 'admin')}
                              className="px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer"
                              style={{ borderColor: 'var(--line-strong)', color: 'var(--fg)' }}
                            >
                              {isAdmin
                                ? isVi ? 'Hạ về User' : 'Revoke Admin'
                                : isVi ? 'Cấp Admin CĐ' : 'Grant Admin'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={() => void handleDeleteUser(u.id, u.username)}
                            className="px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer"
                            style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#f87171' }}
                          >
                            {isVi ? 'Xóa' : 'Delete'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            ))}

          {tab === 'posts' &&
            (filteredPosts.length === 0 ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--fg-faint)' }}>
                {isVi ? 'Không có bài viết nào.' : 'No posts found.'}
              </div>
            ) : (
              filteredPosts.map((p) => (
                <div
                  key={p.id}
                  className="p-4 flex flex-wrap items-start justify-between gap-3"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono" style={{ color: 'var(--fg-faint)' }}>
                      <span className="uppercase px-2 py-0.5 rounded border" style={{ borderColor: 'var(--line-strong)' }}>
                        {p.section}
                      </span>
                      <span>@{p.authorHandle}</span>
                      <span>· {formatTime(p.createdAt)}</span>
                      <span>· {p.votes} thích · {p.commentsCount} bình luận</span>
                    </div>
                    <div className="text-sm font-bold mt-1" style={{ color: 'var(--fg)' }}>
                      {p.title || '(Không tiêu đề)'}
                    </div>
                    <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--fg-muted)' }}>
                      {p.body}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => void handleDeletePost(p.id)}
                    className="px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer shrink-0"
                    style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#f87171' }}
                  >
                    {isVi ? 'Xóa bài' : 'Delete'}
                  </button>
                </div>
              ))
            ))}

          {tab === 'contacts' &&
            ((data?.contacts.length ?? 0) === 0 ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--fg-faint)' }}>
                {isVi ? 'Chưa có tin nhắn nào từ biểu mẫu Liên hệ.' : 'No contact submissions yet.'}
              </div>
            ) : (
              data!.contacts.map((c) => (
                <div
                  key={c.id}
                  className="p-4 flex flex-wrap items-start justify-between gap-3"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold" style={{ color: 'var(--fg)' }}>
                      {c.name}{' '}
                      <span className="font-mono text-xs font-normal" style={{ color: 'var(--fg-faint)' }}>
                        ({c.email})
                      </span>
                    </div>
                    <p className="text-xs mt-1 whitespace-pre-wrap" style={{ color: 'var(--fg-muted)' }}>
                      {c.message}
                    </p>
                    <div className="text-[11px] font-mono mt-1.5" style={{ color: 'var(--fg-faint)' }}>
                      {formatTime(c.createdAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void handleDeleteContact(c.id)}
                    className="px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer shrink-0"
                    style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#f87171' }}
                  >
                    {isVi ? 'Xóa' : 'Delete'}
                  </button>
                </div>
              ))
            ))}

          {tab === 'chat' &&
            ((data?.chat.length ?? 0) === 0 ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--fg-faint)' }}>
                {isVi ? 'Chưa có tin nhắn chat nào.' : 'No live chat messages.'}
              </div>
            ) : (
              data!.chat.map((m) => (
                <div
                  key={m.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold" style={{ color: 'var(--fg)' }}>
                      {m.author}{' '}
                      <span className="font-mono font-normal" style={{ color: 'var(--fg-faint)' }}>
                        · {formatTime(m.createdAt)}
                      </span>
                    </div>
                    <div className="text-xs mt-0.5" style={{ color: 'var(--fg-muted)' }}>
                      {m.body}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    onClick={() => void handleDeleteChat(m.id)}
                    className="px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer shrink-0"
                    style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#f87171' }}
                  >
                    {isVi ? 'Xóa' : 'Delete'}
                  </button>
                </div>
              ))
            ))}

          {tab === 'activity' &&
            ((data?.activityLog.length ?? 0) === 0 ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--fg-faint)' }}>
                {isVi ? 'Chưa có nhật ký hoạt động.' : 'No activity events yet.'}
              </div>
            ) : (
              data!.activityLog.map((a) => (
                <div
                  key={a.id}
                  className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono uppercase text-[10px] px-2 py-0.5 rounded border" style={{ borderColor: 'var(--line-strong)', color: 'var(--fg-faint)' }}>
                      {a.type}
                    </span>
                    <span className="truncate" style={{ color: 'var(--fg)' }}>
                      {a.summary}
                    </span>
                  </div>
                  <span className="font-mono text-[11px]" style={{ color: 'var(--fg-faint)' }}>
                    {formatTime(a.createdAt)}
                  </span>
                </div>
              ))
            ))}
        </div>
      </div>
    </section>
  );
};

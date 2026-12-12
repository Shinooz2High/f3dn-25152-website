import React, { useEffect, useState } from 'react';
import { useAppStore } from '../store/appStore';
import { Reveal } from '../ui/Reveal';

const F3SIM_URL = 'https://sim.25152.vn/';

export const GamesSection: React.FC = () => {
  const { lang, siteConfig } = useAppStore();
  const isVi = lang === 'Vietnamese';
  const simUrl = siteConfig.simUrl || F3SIM_URL;

  const [simFullscreen, setSimFullscreen] = useState(false);
  const [simReloadKey, setSimReloadKey] = useState(0);
  const [isMobilePortrait, setIsMobilePortrait] = useState(false);
  const [isMobileLandscape, setIsMobileLandscape] = useState(false);

  // Detect mobile portrait / landscape to enforce landscape play on phones
  useEffect(() => {
    const updateOrientation = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const portrait = h > w;
      const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      const isPhoneSize = Math.min(w, h) <= 768 && (coarse || w <= 768);
      setIsMobilePortrait(isPhoneSize && portrait);
      setIsMobileLandscape(isPhoneSize && !portrait && h <= 560);
    };

    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    window.screen?.orientation?.addEventListener?.('change', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
      window.screen?.orientation?.removeEventListener?.('change', updateOrientation);
    };
  }, []);

  const handleRequestLandscapeFullscreen = async () => {
    setSimFullscreen(true);
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      const orientation = window.screen?.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      // iOS Safari or browser policy may require manual physical rotation
    }
  };

  // Lock body scroll & handle ESC while F3Sim is fullscreen
  useEffect(() => {
    if (!simFullscreen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSimFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [simFullscreen]);

  const purposeCards = isVi
    ? [
        {
          num: '01',
          title: 'Mô phỏng 3D F3Sim 1.0',
          desc: 'Trải nghiệm trực tiếp sân đấu & giải đấu FTC 3D do chính đội F3DN phát triển tại sim.25152.vn.',
        },
        {
          num: '02',
          title: 'Luyện phản xạ Driver Team',
          desc: 'Rèn kỹ năng điều khiển robot, tối ưu đường chạy và chiến thuật ghi điểm ngay trên trình duyệt.',
        },
        {
          num: '03',
          title: 'Chơi ngay không cần đăng nhập',
          desc: 'Trải nghiệm sân đấu 3D toàn màn hình và luyện tập mọi lúc mọi nơi mà không cần tài khoản.',
        },
      ]
    : [
        {
          num: '01',
          title: 'F3Sim 1.0 3D Simulator',
          desc: 'Play F3DN’s official 3D FTC tournament simulator (sim.25152.vn) embedded directly inside our website.',
        },
        {
          num: '02',
          title: 'Driver Reflex Training',
          desc: 'Practice driving paths, scoring cycles, and match strategy right inside your browser.',
        },
        {
          num: '03',
          title: 'Instant Open Access',
          desc: 'Jump straight into the full-screen 3D simulator anytime—no sign-in required.',
        },
      ];

  return (
    <section
      id="games"
      className="py-24 sm:py-28 border-t scroll-mt-20"
      style={{ borderColor: 'var(--line)' }}
    >
      <div className="w-full max-w-[1520px] mx-auto px-3 sm:px-5 lg:px-8">
        <div className="f3-stage-panel !p-4 sm:!p-6 lg:!p-8 space-y-8">
          {/* Section Header + Purpose Introduction */}
          <Reveal className="space-y-6">
            <div
              className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b"
              style={{ borderColor: 'var(--line)' }}
            >
              <div className="space-y-2 max-w-2xl">
                <p className="f3-eyebrow">
                  F3DN #25152 · {isVi ? 'MÔ PHỎNG 3D FTC' : '3D FTC SIMULATOR'}
                </p>
                <h2
                  className="f3-display"
                  style={{ fontSize: 'clamp(34px, 4.4vw, 52px)', lineHeight: 1.08, color: 'var(--fg)' }}
                >
                  {isVi ? 'Đấu trường 3D F3Sim 1.0' : 'F3Sim 1.0 · 3D FTC Arena'}
                </h2>
                <p className="text-sm sm:text-base" style={{ color: 'var(--fg-muted)' }}>
                  {isVi
                    ? 'Nền tảng mô phỏng giải đấu Robotics 3D của đội tuyển F3DN giúp bạn trải nghiệm cảm giác lái robot FTC và luyện tập chiến thuật trực tiếp trên web.'
                    : 'F3DN’s 3D FTC tournament simulator built for hands-on robot driving practice and strategy testing right on the web.'}
                </p>
              </div>

              <span
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full font-mono text-xs border self-start md:self-auto"
                style={{
                  background: 'var(--accent-soft)',
                  borderColor: 'var(--line-strong)',
                  color: 'var(--fg)',
                }}
              >
                <span className="w-2 h-2 rounded-full" style={{ background: 'var(--green)' }} />
                {isVi ? 'Chơi tự do · Không cần đăng nhập' : 'Open Play · No Login Required'}
              </span>
            </div>

            {/* 3 Purpose Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {purposeCards.map((card) => (
                <div
                  key={card.num}
                  className="rounded-2xl p-5 border space-y-2"
                  style={{ background: 'var(--bg-raised)', borderColor: 'var(--line)' }}
                >
                  <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                    {card.num}
                  </span>
                  <h3 className="f3-display text-xl sm:text-2xl" style={{ color: 'var(--fg)' }}>
                    {card.title}
                  </h3>
                  <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--fg-muted)' }}>
                    {card.desc}
                  </p>
                </div>
              ))}
            </div>
          </Reveal>

          {/* Full-Width F3Sim 1.0 Embedded 3D Simulator */}
          <div
            className="rounded-3xl p-2.5 sm:p-3.5 border space-y-3"
            style={{ background: 'var(--bg-raised)', borderColor: 'var(--line-strong)', boxShadow: 'var(--shadow-2)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-1.5">
              <div className="flex items-center gap-2 font-mono text-xs" style={{ color: 'var(--fg-muted)' }}>
                <span className="w-2 h-2 rounded-full" style={{ background: 'var(--green)' }} />
                <span>F3Sim 1.0 · sim.25152.vn</span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSimReloadKey((k) => k + 1)}
                  className="f3-btn f3-btn-line text-xs py-1.5 px-3"
                >
                  ↻ {isVi ? 'Tải lại' : 'Reload'}
                </button>
                <button
                  type="button"
                  onClick={() => setSimFullscreen(true)}
                  className="f3-btn f3-btn-primary text-xs py-1.5 px-3.5"
                >
                  ⛶ {isVi ? 'Toàn màn hình' : 'Fullscreen'}
                </button>
                <a
                  href={simUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="f3-btn f3-btn-line text-xs py-1.5 px-3"
                >
                  sim.25152.vn ↗
                </a>
              </div>
            </div>

            <div
              className={
                simFullscreen
                  ? 'fixed inset-0 z-[95] bg-[#02122f] flex flex-col'
                  : isMobilePortrait
                    ? 'relative w-full min-h-[420px] rounded-2xl overflow-hidden border bg-[#02122f] flex flex-col'
                    : isMobileLandscape
                      ? 'relative w-full h-[86dvh] min-h-[320px] rounded-2xl overflow-hidden border bg-[#02122f] flex flex-col'
                      : 'relative w-full h-[560px] sm:h-[650px] lg:h-[740px] xl:h-[800px] rounded-2xl overflow-hidden border bg-[#02122f] flex flex-col'
              }
              style={{ borderColor: 'var(--line-strong)' }}
            >
              <style>{`
                @keyframes f3-phone-rotate {
                  0%, 18% { transform: rotate(0deg); }
                  45%, 72% { transform: rotate(-90deg); }
                  95%, 100% { transform: rotate(0deg); }
                }
                .f3-phone-rotate-anim {
                  animation: f3-phone-rotate 2.6s cubic-bezier(.4, 0, .2, 1) infinite;
                }
                @media (prefers-reduced-motion: reduce) {
                  .f3-phone-rotate-anim { animation: none; transform: rotate(-90deg); }
                }
              `}</style>

              {simFullscreen && (
                <div
                  className="flex items-center justify-between gap-3 px-4 py-2.5 border-b shrink-0"
                  style={{ background: 'var(--bg-raised)', borderColor: 'var(--line)' }}
                >
                  <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold" style={{ color: 'var(--fg)' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 2 2 7l10 5 10-5-10-5Z" />
                      <path d="m2 17 10 5 10-5" />
                      <path d="m2 12 10 5 10-5" />
                    </svg>
                    <span>F3Sim 1.0 · sim.25152.vn</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <a
                      href={simUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="f3-btn f3-btn-line text-xs py-1 px-3"
                    >
                      {isVi ? 'Mở tab mới ↗' : 'New tab ↗'}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setSimFullscreen(false);
                        if (document.fullscreenElement && document.exitFullscreen) {
                          document.exitFullscreen().catch(() => {});
                        }
                      }}
                      className="f3-btn f3-btn-primary text-xs py-1 px-3.5"
                    >
                      ✕ {isVi ? 'Thu nhỏ (ESC)' : 'Exit (ESC)'}
                    </button>
                  </div>
                </div>
              )}

              {isMobilePortrait ? (
                <div
                  className="flex-1 flex flex-col items-center justify-center text-center px-6 py-10 gap-5"
                  style={{
                    background:
                      'radial-gradient(circle at 50% 25%, rgba(139, 163, 197, 0.22), rgba(2, 18, 47, 0.96) 72%)',
                  }}
                >
                  <div
                    className="w-20 h-20 rounded-2xl border flex items-center justify-center shadow-lg"
                    style={{
                      background: 'rgba(35, 53, 77, 0.65)',
                      borderColor: 'rgba(139, 163, 197, 0.4)',
                      color: '#F0ECDD',
                    }}
                    aria-hidden="true"
                  >
                    <svg
                      className="w-10 h-10 f3-phone-rotate-anim"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
                      <path d="M10.5 18.5h3" />
                      <path d="M9.5 6h5" opacity="0.5" />
                    </svg>
                  </div>

                  <div className="max-w-xs space-y-2">
                    <p
                      className="font-mono text-[11px] uppercase tracking-[0.16em]"
                      style={{ color: '#8BA3C5' }}
                    >
                      F3SIM 1.0 · {isVi ? 'YÊU CẦU MÀN HÌNH NGANG' : 'LANDSCAPE REQUIRED'}
                    </p>
                    <h3 className="f3-display text-2xl" style={{ color: '#F0ECDD' }}>
                      {isVi ? 'Xoay ngang điện thoại để chơi' : 'Rotate your phone to play'}
                    </h3>
                    <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'rgba(240,236,221,0.75)' }}>
                      {isVi
                        ? 'Đấu trường 3D F3Sim 1.0 cần chế độ nằm ngang để hiển thị trọn vẹn sân đấu và bộ điều khiển robot.'
                        : 'F3Sim 1.0 requires landscape orientation so the 3D FTC field and robot controls display cleanly.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleRequestLandscapeFullscreen}
                      className="f3-btn f3-btn-primary text-xs py-2 px-4"
                    >
                      ↻ {isVi ? 'Xoay ngang toàn màn hình' : 'Enter landscape fullscreen'}
                    </button>
                    <a
                      href={simUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="f3-btn f3-btn-line text-xs py-2 px-3.5"
                      style={{ color: '#F0ECDD', borderColor: 'rgba(139,163,197,0.45)' }}
                    >
                      sim.25152.vn ↗
                    </a>
                  </div>
                </div>
              ) : (
                <iframe
                  key={simReloadKey}
                  src={simUrl}
                  title="F3Sim 1.0 — F3DN FTC 3D Simulator"
                  className="w-full h-full flex-1 border-0 bg-[#02122f]"
                  allow="fullscreen; gamepad; accelerometer; gyroscope"
                  allowFullScreen
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

import { useEffect, useRef } from 'react';
import CurvedLoop from "../reactbits/CurvedLoop/CurvedLoop";
import { AnchorIcon } from "./icons/AnchorIcon";
import { useTranslation } from "react-i18next"

const VIDEO_SRC = '/videos/BIG-BEN-TO-DOVER.mp4';

// Total scrollable height beyond the sticky viewport, scrubbed across the single video
const SCROLL_VH = 400;

const VIDEO_STYLE: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  filter: 'brightness(0.55) contrast(1.08) saturate(0.82)',
};

export default function HeroSection() {
  const { t, i18n } = useTranslation()
  const wrapRef  = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // ── Load video (paused) on mount ─────────────────────────────────
  useEffect(() => {
    const v = videoRef.current;
    if (v) { v.src = VIDEO_SRC; v.load(); }
  }, []);

  // ── Scroll → seek ────────────────────────────────────────────────
  useEffect(() => {
    const onScroll = () => {
      const wrap = wrapRef.current;
      const v    = videoRef.current;
      if (!wrap || !v) return;

      const wrapTop  = wrap.getBoundingClientRect().top + window.scrollY;
      const scrolled = window.scrollY - wrapTop;
      const budget   = wrap.offsetHeight - window.innerHeight;
      if (budget <= 0) return;

      // progress: 0 (section just entered) → 1 (section about to leave)
      const p = Math.max(0, Math.min(1, scrolled / budget));

      if (v.readyState >= 2 && v.duration) {
        v.currentTime = p * v.duration;
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll(); // seed on mount (scroll = 0)
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    /*
     * Tall outer wrapper — creates the scroll budget.
     * The inner sticky div stays pinned at top:0 while the
     * user scrolls through all SCROLL_VH of it.
     */
    <div
      ref={wrapRef}
      id="hero"
      style={{ height: `calc(100vh + ${SCROLL_VH}vh)` }}
    >
      <div
        className="sticky top-0 overflow-hidden"
        style={{ height: '100vh', background: 'var(--lp-bg)' }}
      >
        {/* ── Hero video ───────────────────────────────────────── */}
        <video
          ref={videoRef}
          muted
          playsInline
          style={{ ...VIDEO_STYLE, zIndex: 2 }}
        />

        {/* ── Top fade ─────────────────────────────────────────── */}
        <div
          className="absolute top-0 end-0 start-0 pointer-events-none"
          style={{
            height: '200px', zIndex: 4,
            background: 'linear-gradient(to bottom, rgba(1,8,20,0.72) 0%, transparent 100%)',
          }}
        />

        {/* ── Bottom fade → next section ───────────────────────── */}
        <div
          className="absolute bottom-0 end-0 start-0 pointer-events-none"
          style={{
            height: '52%', zIndex: 4,
            background: 'linear-gradient(to top, var(--lp-bg-s2) 0%, rgba(2,23,50,0.5) 38%, transparent 100%)',
          }}
        />

        {/* ── Content ──────────────────────────────────────────── */}
        <div
          className="absolute inset-0 flex flex-col justify-end pb-28 px-6 sm:px-12 lg:px-20"
          style={{ zIndex: 5 }}
        >
          <div className="max-w-md animate-fade-up" style={{ animationDelay: '0.16s' }}>
            <p
              className="text-[#9CCBE6]/80 leading-relaxed mb-7"
              style={{ fontSize: 'clamp(0.95rem, 1.4vw, 1.1rem)' }}
            >
              {t('landing.hero.lead')}{' '}
              <span className="text-[#9CCBE6]/95">{t('landing.hero.leadAccent')}</span>
            </p>
            <div className="flex flex-row gap-3">
              <a
                href="/register"
                className="btn-gold px-8 py-3.5 text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <AnchorIcon />
                {t('landing.hero.start')}
              </a>
              <a
                href="#grades"
                className="btn-outline px-7 py-3.5 text-sm font-semibold inline-block cursor-pointer"
              >
                {t('landing.hero.more')}
              </a>
            </div>
          </div>
        </div>

        {/* ── Stats bar ────────────────────────────────────────── */}
        <div
          className="absolute end-0 start-0 animate-fade-up"
          style={{ bottom: '28px', zIndex: 6, animationDelay: '0.38s' }}
        >
          <div className="flex items-center justify-center">
            {[
              { num: '+10,000', label: t('landing.hero.stats.students') },
              { num: '+500',    label: t('landing.hero.stats.lessons') },
              { num: '60/60',   label: t('landing.hero.stats.goal') },
            ].map((stat, i) => (
              <div key={stat.label} className="flex items-center">
                {i > 0 && (
                  <div className="w-px h-8 mx-10 sm:mx-14 bg-gradient-to-b from-transparent via-[rgba(152,184,212,0.18)] to-transparent" />
                )}
                <div className="text-center">
                  <div className="font-display text-xl sm:text-2xl font-black leading-none shimmer-text">
                    {stat.num}
                  </div>
                  <div className="text-[#9CCBE6]/32 text-[10px] mt-1 tracking-wide">{stat.label}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Scroll progress hint ─────────────────────────────── */}
        <div
          className="absolute left-1/2 -translate-x-1/2 flex flex-col items-center gap-1"
          style={{ bottom: '10px', zIndex: 7 }}
        >
          <svg width="14" height="20" viewBox="0 0 18 26" fill="none" className="animate-bounce" style={{ animationDuration: '2s' }}>
            <polygon points="9,1 12,13 9,11 6,13" fill="rgba(152,184,212,0.28)" />
            <polygon points="9,25 12,13 9,15 6,13" fill="rgba(156,203,230,0.10)" />
          </svg>
          <span className="text-[6px] text-[#9CCBE6]/20 tracking-[0.25em] font-mono uppercase">scroll</span>
        </div>

        {/* ── Marquee ──────────────────────────────────────────── */}
        <div
          className="absolute bottom-5 end-0 start-0 pointer-events-none overflow-hidden"
          style={{ zIndex: 6 }}
        >
          <CurvedLoop
            key={i18n.language}
            marqueeText={t('landing.hero.marquee')}
            speed={2}
            curveAmount={60}
            direction="left"
            interactive={false}
            className="text-[#377EA3]/18 font-semibold text-xs"
          />
        </div>
      </div>
    </div>
  );
}

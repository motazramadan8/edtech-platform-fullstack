import { lazy, Suspense } from 'react';
import CurvedLoop from '../reactbits/CurvedLoop/CurvedLoop';

const HeroCanvas = lazy(() => import('./HeroCanvas'));

// ── Inline SVG icons (no emoji) ─────────────────────────────────
const HelmIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" opacity="0.6"/>
    <circle cx="12" cy="12" r="2.5" fill="currentColor"/>
    {[0,1,2,3,4,5,6,7].map(i => {
      const a = (i / 8) * Math.PI * 2;
      return (
        <line
          key={i}
          x1={12 + Math.cos(a) * 2.5} y1={12 + Math.sin(a) * 2.5}
          x2={12 + Math.cos(a) * 10}  y2={12 + Math.sin(a) * 10}
          stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"
        />
      );
    })}
  </svg>
);

const AnchorIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="5" r="3"/>
    <line x1="12" y1="8" x2="12" y2="22"/>
    <path d="M5 15c0 3.87 3.13 7 7 7s7-3.13 7-7"/>
    <line x1="5" y1="12" x2="19" y2="12"/>
  </svg>
);

// ── Compass-rose corner SVGs ─────────────────────────────────────
const CompassCornerTL = () => (
  <svg width="60" height="60" viewBox="0 0 60 60" fill="none" aria-hidden="true">
    <line x1="30" y1="2"  x2="30" y2="30" stroke="#C9922A" strokeWidth="1" strokeOpacity="0.45"/>
    <line x1="2"  y1="30" x2="30" y2="30" stroke="#C9922A" strokeWidth="1" strokeOpacity="0.45"/>
    <path d="M2 2 L18 2 M2 2 L2 18" stroke="#C9922A" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.70"/>
    <circle cx="30" cy="30" r="3" fill="#C9922A" fillOpacity="0.50"/>
    <circle cx="30" cy="30" r="7" stroke="#C9922A" strokeWidth="0.8" strokeOpacity="0.25"/>
    {/* North pointer */}
    <polygon points="30,2 27,9 33,9" fill="#C9922A" fillOpacity="0.55"/>
    {/* West pointer */}
    <polygon points="2,30 9,27 9,33" fill="#C9922A" fillOpacity="0.35"/>
  </svg>
);

const CompassCornerTR = () => (
  <svg width="60" height="60" viewBox="0 0 60 60" fill="none" aria-hidden="true">
    <line x1="30" y1="2"  x2="30" y2="30" stroke="#C9922A" strokeWidth="1" strokeOpacity="0.45"/>
    <line x1="58" y1="30" x2="30" y2="30" stroke="#C9922A" strokeWidth="1" strokeOpacity="0.45"/>
    <path d="M58 2 L42 2 M58 2 L58 18" stroke="#C9922A" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.70"/>
    <circle cx="30" cy="30" r="3" fill="#C9922A" fillOpacity="0.50"/>
    <circle cx="30" cy="30" r="7" stroke="#C9922A" strokeWidth="0.8" strokeOpacity="0.25"/>
    {/* North pointer */}
    <polygon points="30,2 27,9 33,9" fill="#C9922A" fillOpacity="0.55"/>
    {/* East pointer */}
    <polygon points="58,30 51,27 51,33" fill="#C9922A" fillOpacity="0.35"/>
  </svg>
);

export default function HeroSection() {
  return (
    <section
      id="hero"
      className="relative h-screen overflow-hidden bg-[#021732] grid-pattern"
    >
      {/* 3D ship wheel canvas */}
      <Suspense fallback={null}>
        <HeroCanvas />
      </Suspense>

      {/* Vignette */}
      <div
        className="absolute inset-0 z-[1] pointer-events-none"
        style={{
          background: [
            'radial-gradient(ellipse 70% 60% at 50% 50%, transparent 0%, rgba(2,23,50,0.40) 60%, rgba(2,23,50,0.88) 100%)',
            'linear-gradient(to bottom, rgba(2,23,50,0.60) 0%, transparent 20%, transparent 72%, rgba(2,23,50,0.82) 100%)',
          ].join(', '),
        }}
      />

      {/* ── Compass-rose corner pieces ── */}
      <div className="absolute top-[88px] left-6 hidden lg:block z-[2]">
        <CompassCornerTL />
      </div>
      <div className="absolute top-[88px] right-6 hidden lg:block z-[2]">
        <CompassCornerTR />
      </div>

      {/* ── Cardinal N indicator ── */}
      <div className="absolute top-[90px] left-1/2 -translate-x-1/2 z-[2] hidden lg:flex flex-col items-center gap-0.5 pointer-events-none">
        <svg width="10" height="14" viewBox="0 0 10 14" fill="none" aria-hidden="true">
          <polygon points="5,0 0,10 5,7 10,10" fill="#C9922A" fillOpacity="0.35"/>
        </svg>
        <span className="text-[9px] text-[#C9922A]/35 tracking-[0.3em] font-mono uppercase">N</span>
      </div>

      {/* ── Hero content ── */}
      <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center px-6 text-center">

        {/* Captain's bridge label */}
        <div className="mb-3 flex items-center gap-2">
          <div className="h-px w-8 bg-gradient-to-r from-transparent to-[#C9922A]/40" />
          <span className="text-[10px] tracking-[0.35em] text-[#C9922A]/50 font-mono uppercase">
            Captain's Bridge
          </span>
          <div className="h-px w-8 bg-gradient-to-l from-transparent to-[#C9922A]/40" />
        </div>

        {/* Badge */}
        <div className="section-badge mb-6">
          <HelmIcon />
          <span>منصة الثانوية العامة الأولى في مصر</span>
        </div>

        {/* Logo */}
        <div className="mb-6">
          <div className="relative inline-flex items-center justify-center">
            <div
              className="absolute inset-0 rounded-full pulse-ring border border-[#C9922A]/30"
              style={{ transform: 'scale(1.6)' }}
            />
            <div
              className="absolute inset-0 rounded-full pointer-events-none"
              style={{
                background: 'radial-gradient(circle, rgba(201,146,42,0.18) 0%, transparent 70%)',
                transform: 'scale(3.5)',
              }}
            />
            <img
              src="/logos/iconmark.png"
              alt="Captain English logo"
              className="relative w-16 h-16 sm:w-20 sm:h-20 object-contain drop-shadow-lg"
            />
          </div>
        </div>

        {/* Headline */}
        <h1
          className="font-black text-[#F2F2F2] leading-[1.05] tracking-tight mb-5"
          style={{ fontSize: 'clamp(2.8rem, 8vw, 5.8rem)' }}
        >
          تعلّم الإنجليزي
          <br />
          <span className="text-gold font-display italic">بطريقة مختلفة</span>
        </h1>

        <p
          className="text-[#9CCBE6]/70 max-w-lg mb-8 leading-relaxed"
          style={{ fontSize: 'clamp(1rem, 1.8vw, 1.15rem)' }}
        >
          منصة متكاملة لطلاب الثانوية العامة في مصر —{' '}
          <span className="text-[#9CCBE6]/90">فيديوهات، تمارين تفاعلية، واختبارات مستمرة</span>
        </p>

        {/* CTAs */}
        <div className="flex flex-col sm:flex-row gap-4 mb-10">
          <a
            href="/register"
            className="btn-gold px-10 py-4 text-base font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <AnchorIcon />
            ابدأ رحلتك الآن
          </a>
          <a
            href="#grades"
            className="btn-outline px-10 py-4 text-base font-semibold inline-block cursor-pointer"
          >
            اعرف أكثر
          </a>
        </div>

        {/* Course heading label */}
        <div className="flex items-center gap-3 mb-3 w-full max-w-sm">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent to-[#C9922A]/25" />
          <span className="text-[9px] tracking-[0.3em] text-[#C9922A]/40 font-mono uppercase whitespace-nowrap">
            HEADING ↗ 60/60
          </span>
          <div className="h-px flex-1 bg-gradient-to-l from-transparent to-[#C9922A]/25" />
        </div>

        {/* Stats — ship's manifest */}
        <div
          className="flex items-center gap-8 sm:gap-12 px-8 py-4 rounded-2xl"
          style={{
            background: 'rgba(25,78,107,0.20)',
            border: '1px solid rgba(156,203,230,0.12)',
            backdropFilter: 'blur(16px)',
          }}
        >
          {[
            { num: '+10,000', label: 'طالب مسجّل' },
            { num: '+500',    label: 'درس متاح' },
            { num: '60/60',   label: 'هدفنا الوحيد' },
          ].map((stat, i) => (
            <div key={stat.label} className="flex items-center gap-8 sm:gap-12">
              <div className="text-center">
                <div className="font-display text-xl sm:text-2xl font-black text-gold leading-none">
                  {stat.num}
                </div>
                <div className="text-[#9CCBE6]/50 text-xs mt-1">{stat.label}</div>
              </div>
              {i < 2 && (
                <div className="flex flex-col items-center gap-0.5">
                  <div className="w-px h-2 bg-[#C9922A]/30" />
                  <div className="w-1 h-1 rounded-full bg-[#C9922A]/40" />
                  <div className="w-px h-2 bg-[#C9922A]/30" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* ── Marquee strip ── */}
      <div className="absolute bottom-10 left-0 right-0 z-[2] pointer-events-none overflow-hidden">
        <CurvedLoop
          marqueeText="استوعب المنهج • وفّر في الوقت • احصل على الدرجة النهائية • "
          speed={2}
          curveAmount={120}
          direction="left"
          interactive={false}
          className="text-[#377EA3]/60 font-semibold text-xs sm:text-sm"
        />
      </div>

      {/* ── Compass-needle scroll indicator ── */}
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-[3] flex flex-col items-center gap-1">
        <svg width="18" height="26" viewBox="0 0 18 26" fill="none" aria-label="Scroll down" className="animate-bounce">
          {/* North needle — gold */}
          <polygon points="9,1 12,13 9,11 6,13" fill="#C9922A" fillOpacity="0.55"/>
          {/* South needle — blue */}
          <polygon points="9,25 12,13 9,15 6,13" fill="#9CCBE6" fillOpacity="0.25"/>
          <circle cx="9" cy="13" r="2" fill="#C9922A" fillOpacity="0.45"/>
        </svg>
        <span className="text-[8px] text-[#9CCBE6]/25 tracking-[0.3em] font-mono uppercase">scroll</span>
      </div>
    </section>
  );
}

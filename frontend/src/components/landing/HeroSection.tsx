import { lazy, Suspense } from 'react';
import CurvedLoop from '../reactbits/CurvedLoop/CurvedLoop';

const HeroCanvas = lazy(() => import('./HeroCanvas'));

export default function HeroSection() {
  return (
    <section
      id="hero"
      className="relative h-screen overflow-hidden bg-[#021732] grid-pattern"
    >
      {/* 3D particle globe */}
      <Suspense fallback={null}>
        <HeroCanvas />
      </Suspense>

      {/* Vignette — darkens edges so text is always readable */}
      <div
        className="absolute inset-0 z-[1] pointer-events-none"
        style={{
          background: [
            'radial-gradient(ellipse 70% 60% at 50% 50%, transparent 0%, rgba(2,23,50,0.45) 60%, rgba(2,23,50,0.90) 100%)',
            'linear-gradient(to bottom, rgba(2,23,50,0.65) 0%, transparent 18%, transparent 75%, rgba(2,23,50,0.80) 100%)',
          ].join(', '),
        }}
      />

      {/* Corner brackets */}
      <div className="absolute top-24 left-8 w-10 h-10 border-t-2 border-l-2 border-[#C9922A]/30 hidden lg:block z-[2]" />
      <div className="absolute top-24 right-8 w-10 h-10 border-t-2 border-r-2 border-[#C9922A]/30 hidden lg:block z-[2]" />

      {/* ── Hero content — centred in the viewport ── */}
      <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center px-6 text-center">

        {/* Badge */}
        <div className="section-badge mb-6">
          <span>⚓</span>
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
              alt="Captain English"
              className="relative w-16 h-16 sm:w-20 sm:h-20 object-contain drop-shadow-lg"
            />
          </div>
        </div>

        {/* Headline — the star of the show */}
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
          <a href="/register" className="btn-gold px-10 py-4 text-base font-bold inline-block cursor-pointer">
            ابدأ رحلتك الآن ←
          </a>
          <a href="#grades" className="btn-outline px-10 py-4 text-base font-semibold inline-block cursor-pointer">
            اعرف أكثر
          </a>
        </div>

        {/* Stats */}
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
              {i < 2 && <div className="w-px h-6 bg-[#194E6B]/80" />}
            </div>
          ))}
        </div>
      </div>

      {/* ── Marquee strip — absolutely pinned to bottom ── */}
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

      {/* Scroll indicator */}
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-[3] flex flex-col items-center gap-1.5">
        <div className="w-5 h-8 rounded-full border border-[#9CCBE6]/20 flex items-start justify-center p-1.5">
          <div className="w-1 h-2 bg-[#C9922A]/60 rounded-full animate-bounce" />
        </div>
      </div>
    </section>
  );
}

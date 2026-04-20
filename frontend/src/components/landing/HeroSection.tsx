import { lazy, Suspense } from 'react';
import CurvedLoop from '../reactbits/CurvedLoop/CurvedLoop';
import CircularText from '../reactbits/CircularText/CircularText';

const HeroCanvas = lazy(() => import('./HeroCanvas'));

export default function HeroSection() {
  return (
    <section
      id="hero"
      className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden bg-[#021732] grid-pattern"
    >
      {/* 3D particle globe canvas */}
      <Suspense fallback={null}>
        <HeroCanvas />
      </Suspense>

      {/* Base gradient below the canvas */}
      <div
        className="absolute inset-0 z-[1] pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 90% 70% at 50% 50%, rgba(25,78,107,0.18) 0%, rgba(2,23,50,0.55) 60%, rgba(2,23,50,0.85) 100%)',
        }}
      />

      {/* Corner accent lines */}
      <div className="absolute top-24 left-8 w-14 h-14 border-t border-l border-[#C9922A]/30 hidden lg:block z-[2]" />
      <div className="absolute top-24 right-8 w-14 h-14 border-t border-r border-[#C9922A]/30 hidden lg:block z-[2]" />

      {/* All hero content */}
      <div className="relative z-[2] flex flex-col items-center text-center px-6 pt-24 pb-12 max-w-5xl mx-auto w-full">

        {/* Badge */}
        <div className="section-badge mb-8">
          <span>⚓</span>
          <span>منصة الثانوية العامة الأولى في مصر</span>
        </div>

        {/* Circular spinning logo */}
        <div className="relative flex items-center justify-center mb-10">
          <div className="relative">
            <CircularText
              text="CAPTAIN ENGLISH • CAPTAIN ENGLISH • "
              spinDuration={18}
              onHover="slowDown"
              className="text-[#9CCBE6]/60"
            />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="relative">
                <div
                  className="absolute inset-0 rounded-full pulse-ring border border-[#C9922A]/30"
                  style={{ transform: 'scale(1.4)' }}
                />
                <div
                  className="absolute inset-0 rounded-full"
                  style={{
                    background: 'radial-gradient(circle, rgba(201,146,42,0.2) 0%, transparent 70%)',
                    transform: 'scale(2.5)',
                  }}
                />
                <img
                  src="/logos/iconmark.png"
                  alt="Captain English"
                  className="relative w-20 h-20 object-contain drop-shadow-lg"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Main headline */}
        <h1
          className="font-black text-[#F2F2F2] mb-5 leading-[1.1] tracking-tight"
          style={{ fontSize: 'clamp(2.8rem, 8vw, 5.5rem)' }}
        >
          تعلّم الإنجليزي
          <br />
          <span className="text-gold font-display italic">بطريقة مختلفة</span>
        </h1>

        <p className="text-lg sm:text-xl text-[#9CCBE6]/70 max-w-2xl mb-10 leading-relaxed font-light">
          منصة متكاملة لطلاب الثانوية العامة في مصر —{' '}
          <span className="text-[#9CCBE6]/90">فيديوهات، تمارين تفاعلية، واختبارات مستمرة</span>
        </p>

        {/* CTAs */}
        <div className="flex flex-col sm:flex-row gap-4 mb-14">
          <a href="/register" className="btn-gold px-10 py-4 text-base font-bold inline-block">
            ابدأ رحلتك الآن  ←
          </a>
          <a href="#grades" className="btn-outline px-10 py-4 text-base font-semibold inline-block">
            اعرف أكثر
          </a>
        </div>

        {/* Stats bar */}
        <div className="flex items-center gap-6 sm:gap-10 mb-14 px-6 sm:px-10 py-5 glass-card">
          {[
            { num: '+10,000', label: 'طالب مسجّل' },
            { num: '+500', label: 'درس متاح' },
            { num: '60/60', label: 'هدفنا الوحيد' },
          ].map((stat, i) => (
            <div key={stat.label} className="flex items-center gap-6 sm:gap-10">
              <div className="text-center">
                <div className="font-display text-2xl sm:text-3xl font-black text-gold">{stat.num}</div>
                <div className="text-[#9CCBE6]/55 text-xs mt-0.5">{stat.label}</div>
              </div>
              {i < 2 && <div className="w-px h-8 bg-[#194E6B]/80" />}
            </div>
          ))}
        </div>

        {/* Curved slogan */}
        <div className="w-full max-w-4xl">
          <CurvedLoop
            marqueeText="استوعب المنهج • وفّر في الوقت • احصل على الدرجة النهائية • "
            speed={2}
            curveAmount={200}
            direction="left"
            interactive={true}
            className="text-[#377EA3] font-bold text-sm uppercase"
          />
        </div>
      </div>

      {/* Scroll indicator */}
      <div className="absolute bottom-8 z-[2] flex flex-col items-center gap-2">
        <span className="text-[#9CCBE6]/35 text-xs tracking-[0.2em] uppercase">اسحب للأسفل</span>
        <div className="w-5 h-8 rounded-full border border-[#9CCBE6]/20 flex items-start justify-center p-1.5 mt-1">
          <div className="w-1 h-2 bg-[#C9922A]/60 rounded-full animate-bounce" />
        </div>
      </div>
    </section>
  );
}

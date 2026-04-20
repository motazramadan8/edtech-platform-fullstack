import Ballpit from '../reactbits/Ballpit/Ballpit';

export default function NewYearSection() {
  return (
    <section className="relative h-screen flex flex-col items-center justify-center overflow-hidden bg-[#021732]">

      {/* Ballpit — gold & brand celebration colors */}
      <div className="absolute inset-0 z-0">
        <Ballpit
          count={180}
          gravity={0.35}
          friction={0.88}
          wallBounce={0.92}
          followCursor={true}
          colors={[0xC9922A, 0xE8B84B, 0x9CCBE6, 0x377EA3, 0xF2F2F2, 0xC9922A, 0xE8B84B]}
          minSize={0.4}
          maxSize={0.9}
          lightIntensity={250}
          ambientColor={0x071e38}
          ambientIntensity={1.2}
        />
      </div>

      {/* Gradient vignette so content stays readable */}
      <div
        className="absolute inset-0 z-[5] pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 70% 70% at 50% 50%, rgba(2,23,50,0.45) 0%, rgba(2,23,50,0.72) 100%)',
        }}
      />

      {/* Bottom fade into next section */}
      <div
        className="absolute bottom-0 left-0 right-0 h-40 z-[6] pointer-events-none"
        style={{ background: 'linear-gradient(to bottom, transparent, #021732)' }}
      />

      {/* Content */}
      <div className="relative z-10 flex flex-col items-center text-center px-6 max-w-3xl mx-auto">

        {/* Floating logo */}
        <div className="relative mb-8">
          <div
            className="absolute inset-0 rounded-full blur-3xl"
            style={{ background: 'rgba(201,146,42,0.25)', transform: 'scale(2)' }}
          />
          <img
            src="/logos/logo-original.png"
            alt="Captain English"
            className="relative w-24 h-24 object-contain animate-float drop-shadow-2xl"
          />
        </div>

        <div className="section-badge mb-6">
          <span>🎊</span>
          <span>مبروك العام الدراسي الجديد 2025</span>
          <span>🎊</span>
        </div>

        <h2
          className="font-black text-[#F2F2F2] mb-5 leading-[1.1] tracking-tight"
          style={{ fontSize: 'clamp(2.6rem, 7vw, 5rem)' }}
        >
          ابدأ قوي
          <br />
          <span className="text-gold font-display italic">من أول يوم</span>
        </h2>

        <p className="text-[#9CCBE6]/75 text-lg sm:text-xl max-w-lg mb-10 leading-relaxed">
          العام الدراسي الجديد فرصتك الذهبية تبدأ صح مع{' '}
          <span className="text-[#9CCBE6]">Captain English</span> — المنصة اللي هتوصّلك لـ{' '}
          <span className="text-gold font-bold">60/60</span>
        </p>

        {/* Stats */}
        <div
          className="flex items-center gap-8 mb-10 px-8 py-5 rounded-2xl"
          style={{
            background: 'rgba(201,146,42,0.08)',
            border: '1px solid rgba(201,146,42,0.2)',
            backdropFilter: 'blur(12px)',
          }}
        >
          {[
            { num: '+10,000', label: 'طالب مسجّل' },
            { num: '+500', label: 'درس' },
            { num: '60/60', label: 'الهدف' },
          ].map((stat, i) => (
            <div key={stat.label} className="flex items-center gap-8">
              <div className="text-center">
                <div className="font-display text-xl sm:text-2xl font-black text-gold">{stat.num}</div>
                <div className="text-[#9CCBE6]/55 text-xs mt-0.5">{stat.label}</div>
              </div>
              {i < 2 && <div className="w-px h-6 bg-[#194E6B]" />}
            </div>
          ))}
        </div>

        {/* CTAs */}
        <div className="flex flex-col sm:flex-row gap-4">
          <a href="/register" className="btn-gold px-12 py-5 text-lg font-bold inline-block">
            سجّل مجاناً الآن  ←
          </a>
          <a href="#grades" className="btn-outline px-12 py-5 text-lg font-semibold inline-block">
            اعرف أكثر
          </a>
        </div>
      </div>
    </section>
  );
}

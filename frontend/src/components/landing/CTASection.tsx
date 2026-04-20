import CircularText from '../reactbits/CircularText/CircularText';

export default function CTASection() {
  return (
    <section id="cta" className="relative py-28 overflow-hidden grid-pattern"
      style={{ background: 'linear-gradient(180deg, #021732 0%, #071e38 40%, #021732 100%)' }}
    >
      {/* Ambient glow */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-[#C9922A]/5 rounded-full blur-[100px]" />
      </div>

      {/* Gold top accent */}
      <div className="absolute top-0 left-0 right-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 10%, #C9922A 50%, transparent 90%)' }}
      />

      <div className="max-w-4xl mx-auto px-4 text-center relative z-10">

        {/* Circular logo */}
        <div className="flex justify-center mb-10">
          <div className="relative">
            <CircularText
              text="JOIN NOW • انضم الآن • JOIN NOW • انضم الآن • "
              spinDuration={12}
              onHover="speedUp"
              className="text-[#C9922A]/50"
            />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="relative">
                <div className="absolute inset-0 rounded-full glow-gold opacity-60" />
                <img
                  src="/logos/logo-original.png"
                  alt="Captain English"
                  className="relative w-16 h-16 object-contain"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="section-badge mb-6 mx-auto w-fit">
          <span>🚀</span>
          <span>ابدأ رحلتك</span>
        </div>

        <h2 className="text-4xl sm:text-6xl font-black text-[#F2F2F2] mb-5 leading-tight">
          مستنّي إيه؟
          <br />
          <span className="text-gold font-display italic">ابدأ دلوقتي</span>
        </h2>
        <p className="text-[#9CCBE6]/65 text-lg max-w-2xl mx-auto mb-12 leading-relaxed">
          انضم لآلاف الطلاب اللي بيذاكروا مع Captain English وحققوا نتيجة مميزة في الإنجليزي
        </p>

        <div className="flex flex-col sm:flex-row gap-4 justify-center mb-20">
          <a href="/register" className="btn-gold px-12 py-5 text-lg font-bold inline-block">
            سجّل مجاناً الآن  ←
          </a>
          <a href="/login" className="btn-outline px-12 py-5 text-lg font-semibold inline-block">
            لديّ حساب
          </a>
        </div>

        {/* Stats bar */}
        <div className="grid grid-cols-3 gap-6 pt-12 relative">
          <div className="absolute top-0 left-0 right-0 h-px"
            style={{ background: 'linear-gradient(90deg, transparent, rgba(201,146,42,0.3), transparent)' }}
          />
          {[
            { num: '+10,000', label: 'طالب مسجّل' },
            { num: '+500', label: 'درس متاح' },
            { num: '60/60', label: 'هدفنا الوحيد' },
          ].map((stat) => (
            <div key={stat.label} className="text-center">
              <div className="font-display text-3xl sm:text-5xl font-black text-gold mb-2 shimmer-text">
                {stat.num}
              </div>
              <div className="text-[#9CCBE6]/50 text-sm">{stat.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Gold bottom accent */}
      <div className="absolute bottom-0 left-0 right-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 10%, #C9922A 50%, transparent 90%)' }}
      />
    </section>
  );
}

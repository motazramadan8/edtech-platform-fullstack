import ScrollStack, { ScrollStackItem } from '../reactbits/ScrollStack/ScrollStack';

const reasons = [
  {
    title: 'شرح بسيط ومفهوم',
    desc: 'شرح واضح ومبسط يصل لكل طالب بطريقة سهلة ومفهومة — بدون تعقيد وبدون حشو',
    icon: '💡',
    num: '01',
    accent: '#C9922A',
  },
  {
    title: 'فيديوهات برسومات توضيحية',
    desc: 'فيديوهات تعليمية احترافية مع رسومات توضيحية تساعدك على الفهم السريع وتثبيت المعلومة',
    icon: '🎬',
    num: '02',
    accent: '#9CCBE6',
  },
  {
    title: 'تمارين تفاعلية + اختبارات مستمرة',
    desc: 'أسئلة تفاعلية بعد كل درس واختبارات دورية لمتابعة تقدمك وضمان استيعابك للمنهج كاملاً',
    icon: '✏️',
    num: '03',
    accent: '#E8B84B',
  },
  {
    title: 'مرونة كاملة في المذاكرة',
    desc: 'ذاكر في أي وقت ومن أي مكان على حسب جدولك الخاص — المنصة دايماً معاك',
    icon: '⏰',
    num: '04',
    accent: '#377EA3',
  },
  {
    title: 'محتوى متكامل ومحدّث',
    desc: 'منهج الثانوية العامة كاملاً منظماً بشكل احترافي ومحدّث باستمرار ليواكب أي تغييرات وزارية',
    icon: '📚',
    num: '05',
    accent: '#C9922A',
  },
  {
    title: 'مجتمع طلابي ضخم',
    desc: 'انضم لمجتمع من +10,000 طالب يذاكرون معاً ويدعمون بعضهم في رحلة الثانوية',
    icon: '👥',
    num: '06',
    accent: '#9CCBE6',
  },
];

export default function WhyUsSection() {
  return (
    <section id="why-us" className="relative bg-[#021732]">
      {/* Section header — outside ScrollStack so it's always visible */}
      <div className="text-center pt-24 pb-10 px-4">
        <div className="section-badge mb-5 mx-auto w-fit">
          <span>⚓</span>
          <span>لماذا نحن</span>
        </div>
        <h2 className="text-3xl sm:text-5xl font-black text-[#F2F2F2] mb-4 leading-tight">
          ليه تختار{' '}
          <span className="text-gold font-display italic">Captain English؟</span>
        </h2>
        <p className="text-[#9CCBE6]/55 text-base max-w-xl mx-auto">
          ستة أسباب تخليك تختار المنصة الصح
        </p>
      </div>

      {/* ScrollStack — useWindowScroll avoids the internal-scroll height trap */}
      <ScrollStack
        useWindowScroll={true}
        itemDistance={120}
        itemScale={0.04}
        itemStackDistance={40}
        stackPosition="15%"
        baseScale={0.82}
        rotationAmount={0}
        blurAmount={2}
      >
        {reasons.map((reason) => (
          <ScrollStackItem
            key={reason.num}
            itemClassName="max-w-3xl mx-auto"
          >
            <div
              className="relative w-full h-full rounded-[32px] overflow-hidden flex flex-col justify-between p-10"
              style={{
                background: 'linear-gradient(135deg, rgba(15,35,65,0.98) 0%, rgba(8,22,48,0.99) 100%)',
                border: `1px solid rgba(${reason.accent === '#C9922A' ? '201,146,42' : reason.accent === '#9CCBE6' ? '156,203,230' : reason.accent === '#E8B84B' ? '232,184,75' : '55,126,163'},0.18)`,
                boxShadow: `0 0 60px rgba(${reason.accent === '#C9922A' ? '201,146,42' : '55,126,163'},0.06)`,
              }}
            >
              {/* Gold top accent line */}
              <div
                className="absolute top-0 left-0 right-0 h-0.5"
                style={{ background: `linear-gradient(90deg, transparent, ${reason.accent}, transparent)` }}
              />

              {/* Ghost number */}
              <div
                className="absolute bottom-4 right-8 font-display font-black leading-none select-none pointer-events-none"
                style={{ fontSize: '9rem', color: `${reason.accent}0d` }}
              >
                {reason.num}
              </div>

              <div className="flex items-start justify-between mb-6 relative z-10">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center text-3xl"
                  style={{ background: `${reason.accent}18`, border: `1px solid ${reason.accent}30` }}
                >
                  {reason.icon}
                </div>
                <span
                  className="text-sm font-bold tracking-[0.3em] font-display"
                  style={{ color: `${reason.accent}99` }}
                >
                  {reason.num}
                </span>
              </div>

              <div className="relative z-10">
                <h3
                  className="text-2xl sm:text-3xl font-black text-[#F2F2F2] mb-4 leading-tight"
                  style={{ textShadow: `0 0 30px ${reason.accent}22` }}
                >
                  {reason.title}
                </h3>
                <p className="text-[#9CCBE6]/65 text-base sm:text-lg leading-relaxed max-w-lg">
                  {reason.desc}
                </p>
              </div>

              {/* Bottom accent */}
              <div
                className="absolute bottom-0 left-0 right-0 h-px"
                style={{ background: `linear-gradient(90deg, transparent, ${reason.accent}40, transparent)` }}
              />
            </div>
          </ScrollStackItem>
        ))}
      </ScrollStack>
    </section>
  );
}

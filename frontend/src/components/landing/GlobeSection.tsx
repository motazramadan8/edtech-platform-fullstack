import { lazy, Suspense } from 'react';

const GlobeCanvas = lazy(() => import('./GlobeCanvas'));

const ukPillars = [
  {
    en: 'Oxford English',
    ar: 'المرجع الأكاديمي الأصيل',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
      </svg>
    ),
  },
  {
    en: 'BBC Pronunciation',
    ar: 'النطق البريطاني الرسمي',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
        <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
      </svg>
    ),
  },
  {
    en: 'Dover to Cairo',
    ar: 'خط تواصل مباشر مع الثقافة',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/>
        <line x1="2" y1="12" x2="22" y2="12"/>
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
      </svg>
    ),
  },
  {
    en: 'GCSE Standard',
    ar: 'مطابق لمعايير امتحان الثانوية',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="8" r="6"/>
        <path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>
      </svg>
    ),
  },
];

// Big Ben silhouette SVG
function BigBenSVG({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 90 320"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      fill="currentColor"
    >
      {/* Finial spire */}
      <polygon points="45,0 51,22 39,22" />
      {/* Corner pinnacles */}
      <rect x="26" y="20" width="7" height="12" rx="1" />
      <rect x="57" y="20" width="7" height="12" rx="1" />
      {/* Belfry cornice */}
      <rect x="20" y="30" width="50" height="7" />
      <polygon points="20,37 26,43 64,43 70,37" />
      {/* Clock stage */}
      <rect x="24" y="43" width="42" height="56" />
      {/* Clock face ring */}
      <circle cx="45" cy="71" r="15" fill="rgba(0,0,0,0.22)" />
      <circle cx="45" cy="71" r="11" fill="rgba(0,0,0,0.12)" />
      {/* Clock hands */}
      <line x1="45" y1="71" x2="45" y2="60" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
      <line x1="45" y1="71" x2="53" y2="75" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
      {/* Lower cornice */}
      <polygon points="20,99 24,106 66,106 70,99" />
      {/* Main shaft */}
      <rect x="28" y="106" width="34" height="178" />
      {/* Shaft windows */}
      {[120, 152, 184, 216, 248].map((y) => (
        <>
          <rect key={`l${y}`} x="34" y={y} width="10" height="16" rx="5" fill="rgba(0,0,0,0.18)" />
          <rect key={`r${y}`} x="46" y={y} width="10" height="16" rx="5" fill="rgba(0,0,0,0.18)" />
        </>
      ))}
      {/* Base levels */}
      <rect x="18" y="280" width="54" height="10" />
      <rect x="8" y="288" width="74" height="10" />
      <rect x="0" y="296" width="90" height="24" />
    </svg>
  );
}

export default function GlobeSection() {
  return (
    <section
      id="globe"
      className="relative py-24 overflow-hidden"
      style={{ background: 'linear-gradient(180deg, #021732 0%, #020b18 50%, #021732 100%)' }}
    >
      {/* Subtle Union Jack watermark */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden opacity-[0.018]">
        {/* Horizontal bar */}
        <div className="absolute top-1/2 left-0 right-0 h-[30%] -translate-y-1/2" style={{ background: "rgba(152,184,212,1)" }} />
        {/* Vertical bar */}
        <div className="absolute top-0 bottom-0 left-1/2 w-[12%] -translate-x-1/2" style={{ background: "rgba(152,184,212,1)" }} />
        {/* Diagonal lines */}
        <div className="absolute inset-0" style={{
          background: "repeating-linear-gradient(45deg, rgba(152,184,212,0.8) 0px, rgba(152,184,212,0.8) 4px, transparent 4px, transparent 40px), repeating-linear-gradient(-45deg, rgba(152,184,212,0.8) 0px, rgba(152,184,212,0.8) 4px, transparent 4px, transparent 40px)"
        }} />
      </div>

      {/* Top silver accent */}
      <div
        className="absolute top-0 left-0 right-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 10%, rgba(152,184,212,0.35) 50%, transparent 90%)' }}
      />

      <div className="max-w-7xl mx-auto px-4 relative z-10">
        <div className="flex flex-col lg:flex-row items-center gap-10 lg:gap-16">

          {/* Globe — first in DOM → right side in RTL */}
          <div className="w-full lg:w-1/2 flex justify-center order-last lg:order-first">
            <div className="relative w-full max-w-[480px] aspect-square">
              {/* Decorative rings */}
              <div
                className="absolute inset-0 rounded-full pointer-events-none"
                style={{
                  border: "1px solid rgba(152,184,212,0.07)",
                  transform: "scale(1.18)",
                }}
              />
              <div
                className="absolute inset-0 rounded-full pointer-events-none"
                style={{
                  border: "1px solid rgba(152,184,212,0.03)",
                  transform: "scale(1.35)",
                }}
              />
              {/* Glow behind globe */}
              <div
                className="absolute inset-0 rounded-full pointer-events-none"
                style={{
                  background: "radial-gradient(circle, rgba(80,130,190,0.12) 0%, transparent 65%)",
                  filter: "blur(20px)",
                }}
              />
              <Suspense fallback={
                <div className="w-full h-full rounded-full flex items-center justify-center"
                  style={{ background: "rgba(2,11,24,0.6)", border: "1px solid rgba(152,184,212,0.08)" }}>
                  <div className="w-12 h-12 rounded-full border-2 border-[rgba(152,184,212,0.2)] border-t-[rgba(152,184,212,0.7)] animate-spin" />
                </div>
              }>
                <GlobeCanvas />
              </Suspense>

              {/* London marker label */}
              <div
                className="absolute top-[18%] left-[28%] flex items-center gap-1.5 pointer-events-none"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-[#cce4f8] shadow-lg" style={{ boxShadow: "0 0 6px rgba(204,228,248,0.8)" }} />
                <span className="text-[10px] font-bold text-[#cce4f8]/70 tracking-wide">LONDON</span>
              </div>
            </div>
          </div>

          {/* Text — second in DOM → left side in RTL */}
          <div className="w-full lg:w-1/2 order-first lg:order-last">
            {/* Section badge */}
            <div className="flex items-center gap-4 mb-5">
              <div className="section-badge">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10"/>
                  <line x1="2" y1="12" x2="22" y2="12"/>
                  <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                </svg>
                <span>الإنجليزية البريطانية الأصيلة</span>
              </div>
            </div>

            <h2
              className="font-black text-[#F2F2F2] mb-6 leading-[1.05] tracking-tight"
              style={{ fontSize: "clamp(2rem, 5vw, 3.5rem)" }}
            >
              اللغة من مصدرها
              <br />
              <span className="text-gold font-display">لندن • المملكة المتحدة</span>
            </h2>

            <p className="text-[#9CCBE6]/60 leading-relaxed mb-10 max-w-md" style={{ fontSize: "1rem" }}>
              المنهج المصري مبني على اللغة الإنجليزية البريطانية الرسمية. نغطي كل ما تحتاجه من نطق أوكسفورد لمعايير GCSE — من القاهرة إلى لندن، بخط واحد.
            </p>

            {/* UK pillars grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ukPillars.map((pillar) => (
                <div
                  key={pillar.en}
                  className="flex items-center gap-3 p-4 rounded-xl transition-all duration-300 hover:scale-[1.02] cursor-default group"
                  style={{
                    background: "rgba(2,11,24,0.55)",
                    border: "1px solid rgba(152,184,212,0.08)",
                  }}
                  onMouseEnter={e => {
                    (e.currentTarget as HTMLDivElement).style.borderColor = "rgba(152,184,212,0.22)";
                    (e.currentTarget as HTMLDivElement).style.boxShadow = "0 0 20px rgba(100,150,200,0.08)";
                  }}
                  onMouseLeave={e => {
                    (e.currentTarget as HTMLDivElement).style.borderColor = "rgba(152,184,212,0.08)";
                    (e.currentTarget as HTMLDivElement).style.boxShadow = "none";
                  }}
                >
                  <div
                    className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                    style={{
                      background: "rgba(152,184,212,0.10)",
                      color: "#cce4f8",
                      border: "1px solid rgba(152,184,212,0.15)",
                    }}
                  >
                    {pillar.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-[#cce4f8] text-xs tracking-wide mb-0.5">{pillar.en}</div>
                    <div className="text-[#9CCBE6]/50 text-xs leading-tight">{pillar.ar}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Coordinates hint */}
            <div className="flex items-center gap-3 mt-8">
              <div className="h-px flex-1 bg-gradient-to-r from-transparent to-[rgba(152,184,212,0.2)]" />
              <span className="text-[9px] tracking-[0.3em] text-[#9CCBE6]/30 font-mono uppercase whitespace-nowrap">
                51°30'N 0°07'W → 30°03'N 31°14'E
              </span>
              <div className="h-px flex-1 bg-gradient-to-l from-transparent to-[rgba(152,184,212,0.2)]" />
            </div>
          </div>
        </div>
      </div>

      {/* Big Ben silhouette — right edge decoration */}
      <div
        className="absolute bottom-0 left-6 pointer-events-none hidden lg:block"
        style={{ color: "rgba(152,184,212,0.045)", height: "260px", width: "80px" }}
      >
        <BigBenSVG className="w-full h-full" />
      </div>

      {/* Bottom silver accent */}
      <div
        className="absolute bottom-0 left-0 right-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 10%, rgba(152,184,212,0.25) 50%, transparent 90%)' }}
      />
    </section>
  );
}

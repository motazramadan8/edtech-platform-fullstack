import CircularText from '../reactbits/CircularText/CircularText';
import { useTranslation } from 'react-i18next';

// Big Ben silhouette for CTA background
function BigBenBg() {
  return (
    <svg
      viewBox="0 0 90 320"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="w-full h-full"
      fill="currentColor"
    >
      <polygon points="45,0 51,22 39,22" />
      <rect x="26" y="20" width="7" height="12" rx="1" />
      <rect x="57" y="20" width="7" height="12" rx="1" />
      <rect x="20" y="30" width="50" height="7" />
      <polygon points="20,37 26,43 64,43 70,37" />
      <rect x="24" y="43" width="42" height="56" />
      <circle cx="45" cy="71" r="15" fill="rgba(0,0,0,0.2)" />
      <circle cx="45" cy="71" r="11" fill="rgba(0,0,0,0.12)" />
      <line x1="45" y1="71" x2="45" y2="60" stroke="rgba(255,255,255,0.15)" strokeWidth="2" />
      <line x1="45" y1="71" x2="53" y2="75" stroke="rgba(255,255,255,0.10)" strokeWidth="1.5" />
      <polygon points="20,99 24,106 66,106 70,99" />
      <rect x="28" y="106" width="34" height="178" />
      {[120, 152, 184, 216, 248].map((y) => [
        <rect key={`l${y}`} x="34" y={y} width="10" height="16" rx="5" fill="rgba(0,0,0,0.15)" />,
        <rect key={`r${y}`} x="46" y={y} width="10" height="16" rx="5" fill="rgba(0,0,0,0.15)" />,
      ])}
      <rect x="18" y="280" width="54" height="10" />
      <rect x="8" y="288" width="74" height="10" />
      <rect x="0" y="296" width="90" height="24" />
    </svg>
  );
}

export default function CTASection() {
  const { t } = useTranslation();
  return (
    <section
      className="relative py-32 overflow-hidden grid-pattern"
      style={{ background: 'var(--lp-bg-cta)', transition: 'background 0.4s ease' }}
    >
      {/* Multi-layer ambient glow */}
      <div className="absolute inset-0 pointer-events-none">
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[500px] rounded-full"
          style={{
            background: "radial-gradient(ellipse at center, rgba(100,155,210,0.07) 0%, rgba(60,110,170,0.03) 50%, transparent 75%)",
            filter: "blur(20px)",
          }}
        />
      </div>

      {/* Big Ben silhouette — right side */}
      <div
        className="absolute bottom-0 start-16 pointer-events-none hidden xl:block"
        style={{ color: "var(--lp-divider)", height: "320px", width: "100px", opacity: 0.35 }}
      >
        <BigBenBg />
      </div>
      {/* Big Ben silhouette — left side (mirrored) */}
      <div
        className="absolute bottom-0 end-16 pointer-events-none hidden xl:block"
        style={{ color: "var(--lp-divider)", height: "260px", width: "80px", transform: "scaleX(-1)", opacity: 0.25 }}
      >
        <BigBenBg />
      </div>

      {/* Silver top accent */}
      <div
        className="absolute top-0 end-0 start-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 10%, rgba(152,184,212,0.35) 50%, transparent 90%)' }}
      />

      <div className="max-w-4xl mx-auto px-4 text-center relative z-10">

        {/* Circular logo */}
        <div className="flex justify-center mb-12">
          <div className="relative">
            <CircularText
              text="JOIN NOW • انضم الآن • JOIN NOW • انضم الآن • "
              spinDuration={12}
              onHover="speedUp"
              className="circular-text-ring"
            />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="relative">
                <div
                  className="absolute inset-0 rounded-full"
                  style={{
                    background: "radial-gradient(circle, rgba(100,155,210,0.22) 0%, transparent 70%)",
                    filter: "blur(8px)",
                    transform: "scale(1.8)",
                  }}
                />
                <img
                  src="/logos/logo-original.png"
                  alt="Captain English"
                  className="relative w-16 h-16 object-contain"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Badge */}
        <div className="section-badge mb-6 mx-auto w-fit">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
          </svg>
          <span>{t('landing.cta.badge')}</span>
        </div>

        <h2
          className="font-black mb-6 leading-[1.0] tracking-tight"
          style={{ fontSize: "clamp(2.8rem, 8vw, 5.5rem)", color: 'var(--lp-text-h)' }}
        >
          {t('landing.cta.heading')}
          <br />
          <span className="text-gold font-display">{t('landing.cta.headingAccent')}</span>
        </h2>
        <p className="text-lg max-w-2xl mx-auto mb-14 leading-relaxed" style={{ color: 'var(--lp-text-body)' }}>
          {t('landing.cta.body')}
        </p>

        {/* CTA buttons */}
        <div className="flex flex-col sm:flex-row gap-4 justify-center mb-20">
          <a
            href="/register"
            className="btn-gold px-12 py-5 text-lg font-bold inline-flex items-center justify-center gap-3 cursor-pointer"
          >
            {t('landing.cta.register')}
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12"/>
              <polyline points="12 5 19 12 12 19"/>
            </svg>
          </a>
          <a
            href="/login"
            className="btn-outline px-12 py-5 text-lg font-semibold inline-block cursor-pointer"
          >
            {t('landing.cta.haveAccount')}
          </a>
        </div>

        {/* Stats bar */}
        <div className="relative">
          <div
            className="absolute top-0 end-0 start-0 h-px"
            style={{ background: 'linear-gradient(90deg, transparent, rgba(152,184,212,0.22), transparent)' }}
          />
          <div className="grid grid-cols-3 gap-6 pt-10">
            {[
              { num: '+10,000', label: t('landing.hero.stats.students') },
              { num: '+500',    label: t('landing.hero.stats.lessons') },
              { num: '60/60',   label: t('landing.hero.stats.goal') },
            ].map((stat, i) => (
              <div key={stat.label} className="text-center relative">
                {i > 0 && (
                  <div
                    className="absolute start-0 top-1/2 -translate-y-1/2 w-px h-10 hidden sm:block"
                    style={{ background: "linear-gradient(to bottom, transparent, rgba(152,184,212,0.12), transparent)" }}
                  />
                )}
                <div className="font-display text-3xl sm:text-5xl font-black mb-2 shimmer-text">
                  {stat.num}
                </div>
                <div className="text-sm" style={{ color: 'var(--lp-text-muted)' }}>{stat.label}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom accent */}
      <div
        className="absolute bottom-0 end-0 start-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 10%, rgba(152,184,212,0.28) 50%, transparent 90%)' }}
      />
    </section>
  );
}

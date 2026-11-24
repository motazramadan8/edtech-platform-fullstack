import Ballpit from "../reactbits/Ballpit/Ballpit";
import { useTranslation } from "react-i18next";

export default function NewYearSection() {
  const { t } = useTranslation();
  return (
    <section
      className="relative h-screen flex flex-col items-center justify-center overflow-hidden"
      style={{ background: "var(--lp-bg)", transition: "background 0.4s ease" }}
      id="cta"
    >
      {/* Ballpit — gold & brand celebration colors */}
      <div className="absolute inset-0 z-0">
        <Ballpit
          count={180}
          gravity={0.35}
          friction={0.88}
          wallBounce={0.92}
          followCursor={true}
          colors={[
            0xc9922a, 0xe8b84b, 0x9ccbe6, 0x377ea3, 0xf2f2f2, 0xc9922a,
            0xe8b84b,
          ]}
          minSize={0.4}
          maxSize={0.9}
          lightIntensity={250}
          ambientColor={0x071e38}
          ambientIntensity={1.2}
        />
      </div>

      {/* Gradient vignette so content stays readable */}
      <div className="ballpit-overlay absolute inset-0 z-[5] pointer-events-none" />

      {/* Bottom fade into next section */}
      <div
        className="absolute bottom-0 end-0 start-0 h-40 z-[6] pointer-events-none"
        style={{
          background: "linear-gradient(to bottom, transparent, var(--lp-bg))",
        }}
      />

      {/* Content */}
      <div className="relative z-10 flex flex-col items-center text-center px-6 max-w-3xl mx-auto">
        {/* Floating logo */}
        <div className="relative mb-8">
          <div
            className="absolute inset-0 rounded-full blur-3xl"
            style={{
              background: "rgba(201,146,42,0.25)",
              transform: "scale(2)",
            }}
          />
          <img
            src="/logos/logo-original.png"
            alt="Captain English"
            className="relative w-24 h-24 object-contain animate-float drop-shadow-2xl"
          />
        </div>

        <div className="section-badge mb-6">
          <span>🎊</span>
          <span>{t('landing.newYear.badge')}</span>
          <span>🎊</span>
        </div>

        <h2
          className="font-black mb-5 leading-[1.1] tracking-tight"
          style={{
            color: "var(--lp-text-h)",
            fontSize: "clamp(2.6rem, 7vw, 5rem)",
          }}
        >
          {t('landing.newYear.heading')}
          <br />
          <span className="text-gold font-display">{t('landing.newYear.headingAccent')}</span>
        </h2>

        <p
          className="text-lg sm:text-xl max-w-lg mb-10 leading-relaxed"
          style={{ color: "var(--lp-text-body)" }}
        >
          {t('landing.newYear.body1')}{" "}
          <span style={{ color: "var(--lp-text-h)" }}>Captain English</span> —
          {t('landing.newYear.body2')}{" "}
          <span className="text-gold font-bold">60/60</span>
        </p>

        {/* Stats */}
        <div
          className="flex items-center gap-8 mb-10 px-8 py-5 rounded-2xl"
          style={{
            background: "rgba(201,146,42,0.08)",
            border: "1px solid rgba(201,146,42,0.2)",
            backdropFilter: "blur(12px)",
          }}
        >
          {[
            { num: "+10,000", label: t('landing.stats.students') },
            { num: "+500", label: t('landing.stats.lessons') },
            { num: "60/60", label: t('landing.stats.goal') },
          ].map((stat, i) => (
            <div key={stat.label} className="flex items-center gap-8">
              <div className="text-center">
                <div className="font-display text-xl sm:text-2xl font-black text-gold">
                  {stat.num}
                </div>
                <div
                  className="text-xs mt-0.5"
                  style={{ color: "var(--lp-text-muted)" }}
                >
                  {stat.label}
                </div>
              </div>
              {i < 2 && <div className="w-px h-6 bg-[#194E6B]" />}
            </div>
          ))}
        </div>

        {/* CTAs */}
        <div className="flex flex-col sm:flex-row gap-4">
          <a
            href="/register"
            className="btn-gold px-12 py-5 text-lg font-bold inline-block"
          >
            {t('landing.newYear.registerFree')}
          </a>
          <a
            href="#grades"
            className="btn-outline px-12 py-5 text-lg font-semibold inline-block"
          >
            {t('landing.hero.more')}
          </a>
        </div>
      </div>
    </section>
  );
}

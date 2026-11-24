import TiltedCard from "../reactbits/TiltedCard/TiltedCard";
import { GradeCard } from "./GradeCard";
import { useTranslation } from "react-i18next";

interface GradesSectionProps {
  isDark: boolean;
}

const grades = [
  {
    year: "landing.grades.g1.year",
    english: "First Secondary",
    grade: "1",
    desc: "landing.grades.g1.desc",
    color: "#4e7a9c",
    units: 8,
    hours: "120+",
  },
  {
    year: "landing.grades.g2.year",
    english: "Second Secondary",
    grade: "2",
    desc: "landing.grades.g2.desc",
    color: "#7aa8c8",
    units: 10,
    hours: "150+",
  },
  {
    year: "landing.grades.g3.year",
    english: "Third Secondary",
    grade: "3",
    desc: "landing.grades.g3.desc",
    color: "#cce4f8",
    units: 12,
    hours: "200+",
  },
  {
    year: "Fluency",
    english: "Adult Learners",
    grade: "adult",
    desc: "landing.grades.adult.desc",
    color: "#C9922A",
    units: 6,
    hours: "∞",
  },
];

// Dover White Cliffs — jagged cliff top silhouette
function DoverCliffsDivider() {
  return (
    <svg
      viewBox="0 0 1440 80"
      preserveAspectRatio="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="w-full h-full"
    >
      {/* Rough cliff-top edge, then filled downward */}
      <path
        d="M0,55 L60,42 L110,50 L160,32 L220,45 L280,28 L340,44 L390,22 L440,38 L500,18 L550,35 L610,15 L660,34 L720,20 L770,38 L820,16 L880,40 L930,22 L990,44 L1040,28 L1100,46 L1160,30 L1210,50 L1270,35 L1340,48 L1380,38 L1440,52 L1440,80 L0,80 Z"
        style={{ fill: 'var(--lp-bg-deep)' }}
      />
    </svg>
  );
}

export default function GradesSection({ isDark }: GradesSectionProps) {
  const { t } = useTranslation();
  return (
    <section
      id="grades"
      className="relative pb-28 overflow-hidden"
      style={{ background: "linear-gradient(180deg, var(--lp-bg-s2) 0%, var(--lp-bg-deep) 40%, var(--lp-bg-deep) 80%, var(--lp-bg-s2) 100%)", transition: 'background 0.4s ease' }}
    >
      {/* Heritage — radial spotlight from above, like a cathedral or hall */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div
          style={{
            position: "absolute", top: "-10%", left: "50%", transform: "translateX(-50%)",
            width: "600px", height: "700px",
            background: "radial-gradient(ellipse at top, rgba(100,155,210,0.07) 0%, rgba(50,90,150,0.04) 40%, transparent 70%)",
          }}
        />
        {/* Side ambient glows */}
        <div
          style={{
            position: "absolute", top: "30%", left: "-5%",
            width: "400px", height: "500px",
            background: "radial-gradient(circle, rgba(50,100,160,0.05) 0%, transparent 65%)",
            filter: "blur(40px)",
          }}
        />
        <div
          style={{
            position: "absolute", top: "30%", right: "-5%",
            width: "400px", height: "500px",
            background: "radial-gradient(circle, rgba(50,100,160,0.05) 0%, transparent 65%)",
            filter: "blur(40px)",
          }}
        />
      </div>

      {/* Dover Cliffs top divider */}
      <div className="absolute top-0 end-0 start-0 pointer-events-none" style={{ height: "80px" }}>
        <DoverCliffsDivider />
      </div>

      <div className="max-w-6xl mx-auto px-4 relative z-10 pt-20">

        {/* Header */}
        <div className="text-center mb-16">
          <div className="flex items-center justify-center gap-4 mb-5">
            <div className="h-px w-12 bg-gradient-to-r from-transparent to-[rgba(152,184,212,0.35)]" />
            <div className="section-badge">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 10v6M2 10l10-5 10 5-10 5z"/>
                <path d="M6 12v5c3 3 9 3 12 0v-5"/>
              </svg>
              <span>{t('landing.grades.badge')}</span>
            </div>
            <div className="h-px w-12 bg-gradient-to-l from-transparent to-[rgba(152,184,212,0.35)]" />
          </div>

          <h2
            className="font-black mb-5 leading-[1.05] tracking-tight"
            style={{ fontSize: "clamp(2.2rem, 6vw, 4rem)", color: 'var(--lp-text-h)' }}
          >
            {t('landing.grades.heading')}
            <span className="text-gold font-display"> {t('landing.grades.headingAccent')}</span>
          </h2>
          <p className="text-base max-w-lg mx-auto leading-relaxed" style={{ color: 'var(--lp-text-body)' }}>
            {t('landing.grades.sub')}
          </p>
        </div>

        {/* Grade cards */}
        <div className="flex flex-wrap justify-center gap-8">
          {grades.map((g) => ({ ...g, year: t(g.year), desc: t(g.desc) })).map((grade) => (
            <div key={grade.grade} className="relative">
              {/* Per-card ambient glow */}
              <div
                className="absolute -inset-6 rounded-full opacity-25 pointer-events-none"
                style={{
                  background: `radial-gradient(circle, ${grade.color}55 0%, transparent 70%)`,
                  filter: "blur(35px)",
                }}
              />
              <TiltedCard
                containerHeight="420px"
                containerWidth="310px"
                scaleOnHover={1.04}
                rotateAmplitude={10}
                showMobileWarning={false}
                showTooltip={false}
                displayOverlayContent={true}
                overlayContent={<GradeCard grade={grade} isDark={isDark} />}
                imageSrc={`https://placehold.co/310x420/060f1e/8BAABF?text=Grade+${grade.grade}`}
                altText={grade.year}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Bottom wave back to main bg */}
      <div className="wave-divider z-[2]" style={{ height: "60px" }}>
        <svg viewBox="0 0 1440 60" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M0,0 C480,60 960,0 1440,0 L1440,60 L0,60 Z" style={{ fill: 'var(--lp-bg-s2)' }} />
        </svg>
      </div>
    </section>
  );
}

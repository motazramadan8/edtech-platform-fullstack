import { useEffect, useRef, useState } from 'react';
import FallingText from '../reactbits/FallingText/FallingText';
import { useTranslation } from 'react-i18next';

// London Underground tube-line decorations
const TUBE_LINES = [
  { color: '#E32017', label: 'Central',      x: '8%',  y: '15%', w: '18%' },
  { color: '#003688', label: 'Piccadilly',   x: '78%', y: '22%', w: '14%' },
  { color: '#9B0056', label: 'Victoria',     x: '5%',  y: '72%', w: '12%' },
  { color: '#00782A', label: 'District',     x: '75%', y: '78%', w: '16%' },
  { color: '#F3A9BB', label: 'Hammersmith',  x: '40%', y: '8%',  w: '20%' },
];

export default function VocabSection() {
  const { t } = useTranslation();
  const sectionRef = useRef<HTMLDivElement>(null);
  const [inView, setInView]   = useState(false);
  const [runKey, setRunKey]   = useState(0);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setRunKey(k => k + 1);
          setInView(true);
        } else {
          setInView(false);
        }
      },
      { threshold: 0.3 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      className="relative py-24 overflow-hidden"
      style={{ background: 'var(--lp-bg-s2)', transition: 'background 0.4s ease' }}
    >
      {/* London Underground colour-band accents (very subtle) */}
      {TUBE_LINES.map((line) => (
        <div
          key={line.label}
          className="absolute pointer-events-none hidden lg:block"
          style={{
            left: line.x,
            top: line.y,
            width: line.w,
            height: '3px',
            background: line.color,
            opacity: 0.06,
            borderRadius: '2px',
          }}
          aria-hidden="true"
        />
      ))}

      {/* Circle-line roundel watermark — bottom right */}
      <div
        className="absolute bottom-12 start-10 pointer-events-none hidden lg:block"
        style={{ opacity: 0.035 }}
        aria-hidden="true"
      >
        <svg width="80" height="80" viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg">
          <circle cx="40" cy="40" r="36" fill="none" stroke="#cce4f8" strokeWidth="6" />
          <rect x="4" y="32" width="72" height="16" fill="#cce4f8" />
        </svg>
      </div>

      {/* Top wave */}
      <div className="absolute top-0 end-0 start-0 overflow-hidden pointer-events-none" style={{ height: "55px" }}>
        <svg viewBox="0 0 1440 55" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
          <path d="M0,28 C360,0 1080,55 1440,28 L1440,0 L0,0 Z" style={{ fill: 'var(--lp-bg-s2)' }} />
        </svg>
      </div>

      <div className="max-w-5xl mx-auto px-4">
        {/* Header */}
        <div className="text-center mb-12">
          <div className="flex items-center justify-center gap-4 mb-5">
            <div className="h-px w-12 bg-gradient-to-r from-transparent to-[rgba(152,184,212,0.35)]" />
            <div className="section-badge">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>
                <path d="m9 9.5 3 3 3-3"/>
              </svg>
              <span>{t('landing.vocab.badge')}</span>
            </div>
            <div className="h-px w-12 bg-gradient-to-l from-transparent to-[rgba(152,184,212,0.35)]" />
          </div>

          <h2
            className="font-black mb-5 leading-[1.05] tracking-tight"
            style={{ fontSize: "clamp(2.2rem, 6vw, 4rem)", color: 'var(--lp-text-h)' }}
          >
            {t('landing.vocab.heading')}
            <span className="text-gold font-display"> {t('landing.vocab.headingAccent')}</span>
          </h2>
          <p className="text-base max-w-lg mx-auto leading-relaxed" style={{ color: 'var(--lp-text-body)' }}>
            {t('landing.vocab.body')}
          </p>
        </div>

        {/* Physics playground */}
        <div
          ref={sectionRef}
          className="relative h-[460px] w-full rounded-3xl overflow-hidden"
          style={{
            background: "var(--lp-card-bg)",
            border: "1px solid var(--lp-card-border)",
          }}
        >
          {/* Inner gradient */}
          <div
            className="absolute inset-0 pointer-events-none rounded-3xl"
            style={{
              background:
                "radial-gradient(ellipse 70% 50% at 50% 100%, rgba(80,130,200,0.04) 0%, transparent 70%)",
            }}
          />

          {inView && (
            <FallingText
              key={runKey}
              text="vocabulary grammar reading listening writing speaking translation pronunciation fluency comprehension idioms phrases tenses articles prepositions conjunctions"
              highlightWords={['vocabulary', 'grammar', 'fluency']}
              trigger="auto"
              backgroundColor="transparent"
              wireframes={false}
              gravity={0.56}
              fontSize="1.5rem"
              mouseConstraintStiffness={0.9}
            />
          )}
        </div>

        <p className="text-center text-xs mt-4 tracking-wide" style={{ color: 'var(--lp-text-muted)' }}>
          {t('landing.vocab.hint')}
        </p>
      </div>

      {/* Bottom wave */}
      <div className="wave-divider" style={{ height: "55px" }}>
        <svg viewBox="0 0 1440 55" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M0,28 C480,0 960,55 1440,28 L1440,55 L0,55 Z" style={{ fill: 'var(--lp-bg-s2)' }} />
        </svg>
      </div>
    </section>
  );
}

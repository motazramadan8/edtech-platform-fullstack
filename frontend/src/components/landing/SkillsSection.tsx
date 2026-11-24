import InfiniteMenu from '../reactbits/InfiniteMenu/InfiniteMenu';
import { useTranslation } from 'react-i18next'

const skillItems = [
  { image: 'https://placehold.co/300x300/0d2744/9CCBE6?text=Reading',    link: '#skills', title: 'Reading',     description: 'landing.skills.reading' },
  { image: 'https://placehold.co/300x300/112d52/B8CCE0?text=Listening',  link: '#skills', title: 'Listening',   description: 'landing.skills.listening'       },
  { image: 'https://placehold.co/300x300/0a2040/9CCBE6?text=Writing',    link: '#skills', title: 'Writing',     description: 'landing.skills.writing'         },
  { image: 'https://placehold.co/300x300/152e4e/CCE4F8?text=Speaking',   link: '#skills', title: 'Speaking',    description: 'landing.skills.speaking'          },
  { image: 'https://placehold.co/300x300/0d2744/9CCBE6?text=Grammar',    link: '#skills', title: 'Grammar',     description: 'landing.skills.grammar'           },
  { image: 'https://placehold.co/300x300/112d52/B8CCE0?text=Vocabulary', link: '#skills', title: 'Vocabulary',  description: 'landing.skills.vocabulary'      },
  { image: 'https://placehold.co/300x300/0a2040/9CCBE6?text=Translation',link: '#skills', title: 'Translation', description: 'landing.skills.translation'               },
  { image: 'https://placehold.co/300x300/152e4e/CCE4F8?text=Exams',      link: '#skills', title: 'Exams',       description: 'landing.skills.exams'            },
];

export default function SkillsSection() {
  const { t, i18n } = useTranslation()
  return (
    <section
      id="skills"
      className="relative pb-24 overflow-hidden blueprint-pattern"
      style={{ background: 'var(--lp-bg-s1)', transition: 'background 0.4s ease' }}
    >
      {/* Blueprint ambient — top centre */}
      <div
        className="absolute top-0 left-1/2 -translate-x-1/2 w-[700px] h-[350px] pointer-events-none"
        style={{
          background: "radial-gradient(ellipse at top, rgba(80,140,210,0.07) 0%, transparent 70%)",
        }}
      />

      {/* Top corner bracket decorations — engineering / blueprint style */}
      <div className="absolute top-8 end-8 w-10 h-10 pointer-events-none hidden lg:block"
        style={{ borderTop: "1.5px solid rgba(152,184,212,0.15)", borderLeft: "1.5px solid rgba(152,184,212,0.15)" }}
      />
      <div className="absolute top-8 start-8 w-10 h-10 pointer-events-none hidden lg:block"
        style={{ borderTop: "1.5px solid rgba(152,184,212,0.15)", borderRight: "1.5px solid rgba(152,184,212,0.15)" }}
      />

      <div className="relative z-10 text-center pt-20 pb-14 px-4">
        {/* Section label */}
        <div className="flex items-center justify-center gap-4 mb-5">
          <div className="h-px w-12 bg-gradient-to-r from-transparent to-[rgba(152,184,212,0.35)]" />
          <div className="section-badge">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
            </svg>
            <span>{t('landing.skills.badge')}</span>
          </div>
          <div className="h-px w-12 bg-gradient-to-l from-transparent to-[rgba(152,184,212,0.35)]" />
        </div>

        <h2
          className="font-black mb-5 leading-[1.05] tracking-tight"
          style={{ fontSize: "clamp(2.2rem, 6vw, 4rem)", color: 'var(--lp-text-h)' }}
        >
          {t('landing.skills.heading')}
          <br />
          <span className="text-gold font-display">{t('landing.skills.headingAccent')}</span>
        </h2>

        <p className="text-base max-w-lg mx-auto leading-relaxed" style={{ color: 'var(--lp-text-body)' }}>
          {t('landing.skills.sub')}
        </p>

        {/* Blueprint ruler decoration */}
        <div className="flex items-center justify-center gap-0 mt-8 opacity-20">
          {Array.from({ length: 20 }).map((_, i) => (
            <div key={i} className="flex flex-col items-center gap-0.5">
              <div style={{ height: i % 5 === 0 ? '10px' : '5px', width: '1px', background: 'rgba(152,184,212,1)' }} />
              {i % 5 === 0 && <span style={{ fontSize: '6px', color: 'rgba(152,184,212,1)', fontFamily: 'monospace' }}>{i * 5}</span>}
            </div>
          ))}
        </div>
      </div>

      {/* Skills globe */}
      <div
        className="relative h-[600px] w-full overflow-hidden"
        style={{ background: 'linear-gradient(180deg, rgba(2,26,48,0) 0%, rgba(8,28,55,0.45) 50%, rgba(2,26,48,0) 100%)' }}
      >
        <InfiniteMenu key={i18n.language} items={skillItems.map((s) => ({ ...s, description: t(s.description) }))} />
      </div>

      {/* Bottom fade + wave */}
      <div className="absolute bottom-0 end-0 start-0 h-24 pointer-events-none"
        style={{ background: "linear-gradient(to bottom, transparent, #021a30)" }}
      />

      {/* Wave transition to next section */}
      <div className="wave-divider z-[2]" style={{ height: "55px" }}>
        <svg viewBox="0 0 1440 55" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M0,28 C360,55 1080,0 1440,28 L1440,55 L0,55 Z" style={{ fill: 'var(--lp-bg-s2)' }} />
        </svg>
      </div>
    </section>
  );
}

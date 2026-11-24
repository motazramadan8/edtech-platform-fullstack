import { T } from '@/components/T';
import { useState } from 'react';
import Folder from '../reactbits/Folder/Folder';
import { useTranslation } from 'react-i18next';

const units = [
  {
    id: 'reading',
    label: 'Reading',
    labelAr: 'landing.lecture.unit.reading',
    color: '#5a8aae',
    count: 12,
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg> <T k="landing.lecture.item.video" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg> <T k="landing.lecture.item.pdf" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> <T k="landing.lecture.item.quiz" /></div>,
    ],
  },
  {
    id: 'grammar',
    label: 'Grammar',
    labelAr: 'landing.lecture.unit.grammar',
    color: '#7aa8c8',
    count: 18,
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg> <T k="landing.lecture.item.video" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg> <T k="landing.lecture.item.pdf" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> <T k="landing.lecture.item.quiz" /></div>,
    ],
  },
  {
    id: 'writing',
    label: 'Writing',
    labelAr: 'landing.lecture.unit.writing',
    color: '#98b8d4',
    count: 8,
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg> <T k="landing.lecture.item.video" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg> <T k="landing.lecture.item.pdf" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> <T k="landing.lecture.item.quiz" /></div>,
    ],
  },
  {
    id: 'vocabulary',
    label: 'Vocabulary',
    labelAr: 'landing.lecture.unit.vocabulary',
    color: '#cce4f8',
    count: 10,
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg> <T k="landing.lecture.item.video" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg> <T k="landing.lecture.item.pdf" /></div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> <T k="landing.lecture.item.quiz" /></div>,
    ],
  },
];

const contentTypes = [
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polygon points="5 3 19 12 5 21 5 3"/>
      </svg>
    ),
    label: 'landing.lecture.type.video',
    desc: 'landing.lecture.type.videoDesc',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
        <polyline points="14 2 14 8 20 8"/>
        <line x1="16" y1="13" x2="8" y2="13"/>
        <line x1="16" y1="17" x2="8" y2="17"/>
      </svg>
    ),
    label: 'landing.lecture.type.pdf',
    desc: 'landing.lecture.type.pdfDesc',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
      </svg>
    ),
    label: 'landing.lecture.type.quiz',
    desc: 'landing.lecture.type.quizDesc',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="20 6 9 17 4 12"/>
      </svg>
    ),
    label: 'landing.lecture.type.answers',
    desc: 'landing.lecture.type.answersDesc',
  },
];

export default function LectureSection() {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = (id: string) => setOpenId(prev => (prev === id ? null : id));

  return (
    <section
      className="relative py-28 overflow-hidden column-pattern"
      style={{ background: 'var(--lp-bg-s2)', transition: 'background 0.4s ease' }}
    >
      {/* Scholarly ambient — slightly cooler / more academic blue */}
      <div className="absolute inset-0 pointer-events-none">
        <div
          style={{
            position: "absolute", top: "20%", left: "50%", transform: "translateX(-50%)",
            width: "900px", height: "600px",
            background: "radial-gradient(ellipse at center, rgba(60,100,160,0.05) 0%, transparent 65%)",
          }}
        />
      </div>

      {/* Top accent */}
      <div
        className="absolute top-0 left-1/2 -translate-x-1/2 h-px w-64"
        style={{ background: 'linear-gradient(90deg, transparent, rgba(152,184,212,0.30), transparent)' }}
      />

      <div className="max-w-6xl mx-auto px-4">

        {/* Header */}
        <div className="text-center mb-16">
          <div className="flex items-center justify-center gap-4 mb-5">
            <div className="h-px w-12 bg-gradient-to-r from-transparent to-[rgba(152,184,212,0.35)]" />
            <div className="section-badge">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
              </svg>
              <span>{t('landing.lecture.badge')}</span>
            </div>
            <div className="h-px w-12 bg-gradient-to-l from-transparent to-[rgba(152,184,212,0.35)]" />
          </div>
          <h2
            className="font-black mb-5 leading-[1.05] tracking-tight"
            style={{ fontSize: "clamp(2.2rem, 6vw, 4rem)", color: 'var(--lp-text-h)' }}
          >
            {t('landing.lecture.heading')}
            <span className="text-gold font-display"> {t('landing.lecture.headingAccent')}</span>
          </h2>
          <p className="text-base max-w-xl mx-auto leading-relaxed" style={{ color: 'var(--lp-text-body)' }}>
            {t('landing.lecture.sub')}
          </p>
        </div>

        {/* Side-by-side */}
        <div className="flex flex-col lg:flex-row gap-12 items-start">

          {/* Feature list */}
          <div className="w-full lg:w-5/12 flex flex-col gap-4">
            <h3 className="font-bold text-xs tracking-[0.18em] uppercase mb-1" style={{ color: 'var(--lp-text-muted)' }}>{t('landing.lecture.inEach')}</h3>
            {contentTypes.map((item, idx) => (
              <div
                key={item.label}
                className="flex items-center gap-4 p-5 rounded-2xl transition-all duration-300 hover:scale-[1.02] cursor-default"
                style={{
                  background: "var(--lp-card-bg)",
                  border: "1px solid var(--lp-card-border)",
                }}
                onMouseEnter={e => {
                  (e.currentTarget as HTMLDivElement).style.borderColor = "var(--lp-divider)";
                  (e.currentTarget as HTMLDivElement).style.boxShadow = "0 0 24px var(--lp-glow)";
                }}
                onMouseLeave={e => {
                  (e.currentTarget as HTMLDivElement).style.borderColor = "var(--lp-card-border)";
                  (e.currentTarget as HTMLDivElement).style.boxShadow = "none";
                }}
              >
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    background: "rgba(152,184,212,0.10)",
                    color: "#cce4f8",
                    border: "1px solid rgba(152,184,212,0.18)",
                  }}
                >
                  {item.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-sm mb-0.5" style={{ color: 'var(--lp-text-h)' }}>{t(item.label)}</div>
                  <div className="text-xs" style={{ color: 'var(--lp-text-body)' }}>{t(item.desc)}</div>
                </div>
                {/* Step number */}
                <div
                  className="text-[10px] font-mono font-bold shrink-0"
                  style={{ color: "rgba(152,184,212,0.25)" }}
                >
                  0{idx + 1}
                </div>
              </div>
            ))}
          </div>

          {/* Folder grid */}
          <div className="w-full lg:w-7/12">
            <h3 className="font-bold text-xs tracking-[0.18em] uppercase mb-5" style={{ color: 'var(--lp-text-muted)' }}>{t('landing.lecture.subjects')}</h3>
            <div className="grid grid-cols-2 gap-4">
              {units.map((unit) => {
                const isOpen = openId === unit.id;
                return (
                  <div
                    key={unit.id}
                    className="relative flex flex-col items-center gap-3 cursor-pointer rounded-3xl p-5 transition-all duration-300"
                    onClick={() => toggle(unit.id)}
                    style={{
                      background: isOpen
                        ? `rgba(20,45,75,0.70)`
                        : 'var(--lp-card-bg)',
                      border: `1px solid ${isOpen ? `${unit.color}30` : 'var(--lp-card-border)'}`,
                      boxShadow: isOpen ? `0 0 28px ${unit.color}12` : 'none',
                      transform: isOpen ? 'translateY(-3px)' : undefined,
                    }}
                  >
                    {/* Top accent line */}
                    <div
                      className="absolute top-0 left-1/2 -translate-x-1/2 h-0.5 rounded-full transition-all duration-500"
                      style={{
                        width: isOpen ? '60%' : '0%',
                        background: `linear-gradient(90deg, transparent, ${unit.color}, transparent)`,
                      }}
                    />
                    <div className="pointer-events-none">
                      <Folder color={unit.color} size={1.2} items={unit.items} open={isOpen} />
                    </div>
                    <div className="text-center">
                      <div
                        className="font-display font-bold text-sm transition-colors duration-300"
                        style={{ color: isOpen ? unit.color : '#F2F2F2' }}
                      >
                        {unit.label}
                      </div>
                      <div className="text-[#9CCBE6]/50 text-xs mt-0.5">{t(unit.labelAr)}</div>
                      <div
                        className="text-xs font-bold mt-2 px-2.5 py-0.5 rounded-full inline-block"
                        style={{
                          background: `${unit.color}12`,
                          color: unit.color,
                          border: `1px solid ${unit.color}25`,
                        }}
                      >
                        {t('landing.lecture.lessons', { count: unit.count })}
                      </div>
                    </div>
                    <div
                      className="text-[10px] tracking-wide transition-all duration-300"
                      style={{ color: isOpen ? unit.color : 'rgba(152,184,212,0.25)' }}
                    >
                      {isOpen ? t('landing.lecture.close') : t('landing.lecture.open')}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom accent */}
      <div
        className="absolute bottom-0 left-1/2 -translate-x-1/2 h-px w-64"
        style={{ background: 'linear-gradient(90deg, transparent, rgba(152,184,212,0.25), transparent)' }}
      />
    </section>
  );
}

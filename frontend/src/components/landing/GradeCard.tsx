import { useTranslation } from 'react-i18next'

interface GradeCardProps {
  grade: {
    year: string
    english: string
    grade: string
    desc: string
    color: string
    units: number
    hours: string
  }
  isDark: boolean
}

export function GradeCard({ grade, isDark }: GradeCardProps) {
  const { t } = useTranslation()
  const isFeatured = grade.grade === '3'
  const isAdult    = grade.grade === 'adult'

  // Card background
  const cardBg = isAdult
    ? isDark
      ? 'linear-gradient(145deg, #2a1a06, #1a1006)'
      : 'linear-gradient(145deg, #fff8eb, #fff1d6)'
    : isFeatured
      ? isDark
        ? 'linear-gradient(145deg, #1a3a5c, #0d2744)'
        : 'linear-gradient(145deg, #daeeff, #c8e5ff)'
      : isDark
        ? 'linear-gradient(145deg, #102840, #0a1f35)'
        : 'linear-gradient(145deg, #eaf4ff, #d8ecff)'

  // Text colors
  const headingColor = isAdult ? '#C9922A' : isDark ? '#F2F2F2' : '#0a2540'
  const subColor     = isAdult ? 'rgba(201,146,42,0.65)' : isDark ? 'rgba(156,203,230,0.52)' : 'rgba(25,78,107,0.55)'
  const descColor    = isAdult ? 'rgba(201,146,42,0.72)' : isDark ? 'rgba(156,203,230,0.65)' : 'rgba(10,37,64,0.65)'
  const statBoxBg    = isDark ? 'rgba(2,23,50,0.50)' : 'rgba(255,255,255,0.60)'
  const statBoxBd    = isAdult
    ? 'rgba(201,146,42,0.22)'
    : isDark ? 'rgba(55,126,163,0.20)' : 'rgba(55,126,163,0.25)'
  const statNumColor = isAdult ? '#C9922A' : isFeatured ? '#C9922A' : isDark ? '#9CCBE6' : '#194e6b'
  const statLabelColor = isDark ? 'rgba(156,203,230,0.45)' : 'rgba(10,37,64,0.45)'
  const wmColor      = isAdult
    ? 'rgba(201,146,42,0.10)'
    : isFeatured
      ? 'rgba(201,146,42,0.08)'
      : isDark ? 'rgba(156,203,230,0.05)' : 'rgba(55,126,163,0.07)'

  return (
    <div
      className="relative w-[280px] h-[390px] rounded-3xl p-6 flex flex-col justify-between overflow-hidden"
      style={{
        background: cardBg,
        border: isAdult
          ? '1px solid rgba(201,146,42,0.55)'
          : isFeatured
            ? `1px solid ${isDark ? 'rgba(201,146,42,0.40)' : 'rgba(55,126,163,0.40)'}`
            : `1px solid ${isDark ? 'rgba(156,203,230,0.1)' : 'rgba(55,126,163,0.22)'}`,
        boxShadow: isAdult
          ? '0 0 50px rgba(201,146,42,0.18), inset 0 1px 0 rgba(201,146,42,0.12)'
          : isFeatured
            ? `0 0 40px ${isDark ? 'rgba(201,146,42,0.12)' : 'rgba(55,126,163,0.15)'}`
            : 'none',
      }}
    >
      {/* Background watermark */}
      <div
        className="absolute top-2 end-3 font-display font-black leading-none select-none pointer-events-none"
        style={{
          fontSize: isAdult ? '5.5rem' : '8rem',
          color: wmColor,
          top: isAdult ? '1rem' : undefined,
        }}
      >
        {isAdult ? 'F' : grade.grade}
      </div>

      {/* Top badge */}
      {isAdult ? (
        <div className="flex items-center gap-2 mb-3">
          <div
            className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold"
            style={{
              background: 'rgba(201,146,42,0.15)',
              border: '1px solid rgba(201,146,42,0.35)',
              color: '#C9922A',
            }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
              <circle cx="12" cy="7" r="4"/>
            </svg>
            <span>{t('landing.grades.card.adults')}</span>
          </div>
          <div
            className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold"
            style={{ background: 'rgba(201,146,42,0.08)', color: 'rgba(201,146,42,0.70)' }}
          >
            <span>{t('landing.grades.card.new')}</span>
          </div>
        </div>
      ) : isFeatured ? (
        <div className="section-badge mb-3 w-fit text-xs">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
          </svg>
          <span>{t('landing.grades.card.key')}</span>
        </div>
      ) : null}

      <div className="relative">
        <p className="text-xs font-semibold mb-1 uppercase tracking-[0.15em]" style={{ color: subColor }}>
          {grade.english}
        </p>
        <h3 className="font-black leading-tight" style={{ color: headingColor, fontSize: isAdult ? '2rem' : undefined }}>
          {grade.year}
        </h3>
      </div>

      <p className="text-sm leading-relaxed" style={{ color: descColor }}>
        {grade.desc}
      </p>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl p-3 text-center"
          style={{ background: isAdult ? 'rgba(201,146,42,0.08)' : statBoxBg, border: `1px solid ${statBoxBd}` }}>
          <div className="font-display font-black text-xl" style={{ color: statNumColor }}>{grade.units}</div>
          <div className="text-xs" style={{ color: statLabelColor }}>{isAdult ? t('landing.grades.card.levels') : t('landing.grades.card.units')}</div>
        </div>
        <div className="rounded-xl p-3 text-center"
          style={{ background: isAdult ? 'rgba(201,146,42,0.08)' : statBoxBg, border: `1px solid ${statBoxBd}` }}>
          <div className="font-display font-black text-xl" style={{ color: statNumColor }}>{grade.hours}</div>
          <div className="text-xs" style={{ color: statLabelColor }}>{isAdult ? t('landing.grades.card.unlimited') : t('landing.grades.card.hours')}</div>
        </div>
      </div>

      <a
        href="/register"
        className="block text-center py-3 rounded-2xl font-bold text-sm transition-all cursor-pointer"
        style={
          isAdult
            ? {
                background: 'linear-gradient(135deg, rgba(201,146,42,0.22), rgba(201,146,42,0.12))',
                border: '1px solid rgba(201,146,42,0.45)',
                color: '#C9922A',
              }
            : {
                background: isDark ? 'rgba(55,126,163,0.20)' : 'rgba(55,126,163,0.12)',
                border: `1px solid ${isDark ? 'rgba(55,126,163,0.30)' : 'rgba(55,126,163,0.35)'}`,
                color: isDark ? '#9CCBE6' : '#194e6b',
              }
        }
      >
        {isAdult ? t('landing.grades.card.startLearning') : t('landing.grades.card.subscribe')}
      </a>
    </div>
  )
}

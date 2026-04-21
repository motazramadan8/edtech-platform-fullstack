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
}

export function GradeCard({ grade }: GradeCardProps) {
  const isFeatured = grade.grade === '3'
  return (
    <div
      className="relative w-[280px] h-[390px] rounded-3xl p-6 flex flex-col justify-between overflow-hidden"
      style={{
        background: isFeatured
          ? 'linear-gradient(145deg, #1a3a5c, #0d2744)'
          : 'linear-gradient(145deg, #102840, #0a1f35)',
        border: isFeatured ? '1px solid rgba(201,146,42,0.4)' : '1px solid rgba(156,203,230,0.1)',
        boxShadow: isFeatured ? '0 0 40px rgba(201,146,42,0.12)' : 'none',
      }}
    >
      <div
        className="absolute top-2 left-4 font-display font-black text-[8rem] leading-none select-none pointer-events-none"
        style={{ color: isFeatured ? 'rgba(201,146,42,0.08)' : 'rgba(156,203,230,0.05)' }}
      >
        {grade.grade}
      </div>

      {isFeatured && (
        <div className="section-badge mb-3 w-fit text-xs">
          <span>⭐</span>
          <span>الأهم</span>
        </div>
      )}

      <div className="relative">
        <p className="text-maya/50 text-xs font-semibold mb-1 uppercase tracking-[0.15em]">
          {grade.english}
        </p>
        <h3 className="text-foreground text-xl font-black leading-tight">{grade.year}</h3>
      </div>

      <p className="text-maya/65 text-sm leading-relaxed">{grade.desc}</p>

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-chosen-blue/50 rounded-xl p-3 text-center border border-atlantic/20">
          <div className={`font-display font-black text-xl ${isFeatured ? 'text-gold' : 'text-maya'}`}>
            {grade.units}
          </div>
          <div className="text-maya/45 text-xs">وحدة</div>
        </div>
        <div className="bg-chosen-blue/50 rounded-xl p-3 text-center border border-atlantic/20">
          <div className={`font-display font-black text-xl ${isFeatured ? 'text-gold' : 'text-maya'}`}>
            {grade.hours}
          </div>
          <div className="text-maya/45 text-xs">ساعة محتوى</div>
        </div>
      </div>

      <a
        href="/register"
        className={`block text-center py-3 rounded-2xl font-bold text-sm transition-all ${
          isFeatured
            ? 'btn-gold'
            : 'bg-atlantic/40 hover:bg-atlantic/60 text-maya border border-atlantic/40'
        }`}
      >
        اشترك الآن
      </a>
    </div>
  )
}

import TiltedCard from '../reactbits/TiltedCard/TiltedCard';

const grades = [
  {
    year: 'الصف الأول الثانوي',
    english: 'First Secondary',
    grade: '1',
    desc: 'الأساس — ابني قاعدتك اللغوية الصح من البداية',
    color: '#194E6B',
    units: 8,
    hours: '120+',
  },
  {
    year: 'الصف الثاني الثانوي',
    english: 'Second Secondary',
    grade: '2',
    desc: 'الوسط — تعمّق في المهارات وجهّز نفسك للثانوية',
    color: '#377EA3',
    units: 10,
    hours: '150+',
  },
  {
    year: 'الصف الثالث الثانوي',
    english: 'Third Secondary',
    grade: '3',
    desc: 'القمة — ركّز على الامتحانات وحقق الـ 60/60',
    color: '#9CCBE6',
    units: 12,
    hours: '200+',
  },
];

interface GradeCardProps {
  grade: typeof grades[0];
}

function GradeCard({ grade }: GradeCardProps) {
  const isFeatured = grade.grade === '3';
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
      {/* Ghost number */}
      <div className="absolute top-2 left-4 font-display font-black text-[8rem] leading-none select-none pointer-events-none"
        style={{ color: isFeatured ? 'rgba(201,146,42,0.08)' : 'rgba(156,203,230,0.05)' }}
      >
        {grade.grade}
      </div>

      {/* Featured badge */}
      {isFeatured && (
        <div className="section-badge mb-3 w-fit text-xs">
          <span>⭐</span>
          <span>الأهم</span>
        </div>
      )}

      <div className="relative">
        <p className="text-[#9CCBE6]/50 text-xs font-semibold mb-1 uppercase tracking-[0.15em]">
          {grade.english}
        </p>
        <h3 className="text-[#F2F2F2] text-xl font-black leading-tight">{grade.year}</h3>
      </div>

      <p className="text-[#9CCBE6]/65 text-sm leading-relaxed">{grade.desc}</p>

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-[#021732]/50 rounded-xl p-3 text-center border border-[#194E6B]/20">
          <div className={`font-display font-black text-xl ${isFeatured ? 'text-gold' : 'text-[#9CCBE6]'}`}>{grade.units}</div>
          <div className="text-[#9CCBE6]/45 text-xs">وحدة</div>
        </div>
        <div className="bg-[#021732]/50 rounded-xl p-3 text-center border border-[#194E6B]/20">
          <div className={`font-display font-black text-xl ${isFeatured ? 'text-gold' : 'text-[#9CCBE6]'}`}>{grade.hours}</div>
          <div className="text-[#9CCBE6]/45 text-xs">ساعة محتوى</div>
        </div>
      </div>

      <a
        href="/register"
        className={`block text-center py-3 rounded-2xl font-bold text-sm transition-all ${
          isFeatured
            ? 'btn-gold'
            : 'bg-[#194E6B]/40 hover:bg-[#194E6B]/60 text-[#9CCBE6] border border-[#194E6B]/40'
        }`}
      >
        اشترك الآن
      </a>
    </div>
  );
}

export default function GradesSection() {
  return (
    <section id="grades" className="relative py-24 bg-[#021732]">
      <div className="max-w-6xl mx-auto px-4">
        <div className="text-center mb-16">
          <div className="section-badge mb-5 mx-auto w-fit">
            <span>🎓</span>
            <span>الصفوف الدراسية</span>
          </div>
          <h2 className="text-3xl sm:text-5xl font-black text-[#F2F2F2] mb-4 leading-tight">
            اختار
            <span className="text-gold font-display italic"> صفّك</span>
          </h2>
          <p className="text-[#9CCBE6]/60 text-base max-w-xl mx-auto">
            محتوى مخصص لكل صف من صفوف الثانوية العامة
          </p>
        </div>

        <div className="flex flex-wrap justify-center gap-8">
          {grades.map((grade) => (
            <TiltedCard
              key={grade.grade}
              containerHeight="420px"
              containerWidth="310px"
              scaleOnHover={1.05}
              rotateAmplitude={10}
              showMobileWarning={false}
              showTooltip={false}
              displayOverlayContent={true}
              overlayContent={<GradeCard grade={grade} />}
              imageSrc={`https://placehold.co/310x420/0d2744/9CCBE6?text=Grade+${grade.grade}`}
              altText={grade.year}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

import TiltedCard from "../reactbits/TiltedCard/TiltedCard";
import { GradeCard } from "./GradeCard";

const grades = [
  {
    year: "الصف الأول الثانوي",
    english: "First Secondary",
    grade: "1",
    desc: "الأساس — ابني قاعدتك اللغوية الصح من البداية",
    color: "#194E6B",
    units: 8,
    hours: "120+",
  },
  {
    year: "الصف الثاني الثانوي",
    english: "Second Secondary",
    grade: "2",
    desc: "الوسط — تعمّق في المهارات وجهّز نفسك للثانوية",
    color: "#377EA3",
    units: 10,
    hours: "150+",
  },
  {
    year: "الصف الثالث الثانوي",
    english: "Third Secondary",
    grade: "3",
    desc: "القمة — ركّز على الامتحانات وحقق الـ 60/60",
    color: "#9CCBE6",
    units: 12,
    hours: "200+",
  },
];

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
            <span className="text-gold font-display"> صفّك</span>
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

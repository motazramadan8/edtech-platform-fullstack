import InfiniteMenu from '../reactbits/InfiniteMenu/InfiniteMenu';

const skillItems = [
  {
    image: 'https://placehold.co/300x300/194E6B/9CCBE6?text=Reading',
    link: '#skills',
    title: 'Reading',
    description: 'مهارة القراءة والفهم',
  },
  {
    image: 'https://placehold.co/300x300/377EA3/F2F2F2?text=Listening',
    link: '#skills',
    title: 'Listening',
    description: 'مهارة الاستماع',
  },
  {
    image: 'https://placehold.co/300x300/021732/9CCBE6?text=Writing',
    link: '#skills',
    title: 'Writing',
    description: 'مهارة الكتابة',
  },
  {
    image: 'https://placehold.co/300x300/9CCBE6/021732?text=Speaking',
    link: '#skills',
    title: 'Speaking',
    description: 'مهارة التحدث',
  },
  {
    image: 'https://placehold.co/300x300/194E6B/F2F2F2?text=Grammar',
    link: '#skills',
    title: 'Grammar',
    description: 'قواعد اللغة',
  },
  {
    image: 'https://placehold.co/300x300/377EA3/021732?text=Vocabulary',
    link: '#skills',
    title: 'Vocabulary',
    description: 'المفردات اللغوية',
  },
  {
    image: 'https://placehold.co/300x300/021732/F2F2F2?text=Translation',
    link: '#skills',
    title: 'Translation',
    description: 'الترجمة',
  },
  {
    image: 'https://placehold.co/300x300/9CCBE6/194E6B?text=Exams',
    link: '#skills',
    title: 'Exams',
    description: 'الاختبارات',
  },
];

export default function SkillsSection() {
  return (
    <section id="skills" className="relative py-20 bg-[#021732]">
      {/* Top gradient fade from hero */}
      <div className="absolute top-0 left-0 right-0 h-24 bg-gradient-to-b from-[#021732] to-transparent z-10 pointer-events-none" />

      <div className="text-center mb-12 px-4">
        <div className="section-badge mb-5 mx-auto w-fit">
          <span>📚</span>
          <span>المهارات اللغوية</span>
        </div>
        <h2 className="text-3xl sm:text-5xl font-black text-[#F2F2F2] mb-4 leading-tight">
          كل مهارات اللغة الإنجليزية
          <br />
          <span className="text-gold font-display italic">في مكان واحد</span>
        </h2>
        <p className="text-[#9CCBE6]/60 text-base max-w-xl mx-auto">
          نغطي جميع مهارات اللغة الإنجليزية المطلوبة في منهج الثانوية العامة
        </p>
      </div>

      <div
        className="h-[600px] w-full rounded-2xl overflow-hidden"
        style={{ background: 'linear-gradient(180deg, rgba(2,23,50,0) 0%, rgba(10,30,60,0.6) 50%, rgba(2,23,50,0) 100%)' }}
      >
        <InfiniteMenu items={skillItems} />
      </div>
    </section>
  );
}

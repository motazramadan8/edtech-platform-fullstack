import { useEffect, useRef, useState } from 'react';
import FallingText from '../reactbits/FallingText/FallingText';

export default function VocabSection() {
  const sectionRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.4 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="relative py-20 bg-[#021732] overflow-hidden">
      <div className="text-center mb-8 px-4">
        <div className="section-badge mb-5 mx-auto w-fit">
          <span>📖</span>
          <span>المفردات</span>
        </div>
        <h2 className="text-3xl sm:text-5xl font-black text-[#F2F2F2] mb-4 leading-tight">
          المفردات
          <span className="text-gold font-display italic"> هتبقى أسهل حاجة</span>
        </h2>
        <p className="text-[#9CCBE6]/60 text-base max-w-xl mx-auto">
          شوف السحر — حفظ المفردات مع Captain English بطريقة مختلفة
        </p>
      </div>

      <div ref={sectionRef} className="relative h-[500px] w-full max-w-4xl mx-auto">
        {inView && (
          <FallingText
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

      <p className="text-center text-[#9CCBE6]/40 text-sm mt-4">
        يتفعّل تلقائياً عند الوصول للقسم
      </p>
    </section>
  );
}

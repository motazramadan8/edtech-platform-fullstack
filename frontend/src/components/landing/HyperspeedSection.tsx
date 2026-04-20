import Hyperspeed from '../reactbits/Hyperspeed/Hyperspeed';
import { hyperspeedPresets } from '../reactbits/Hyperspeed/HyperSpeedPresets';

export default function HyperspeedSection() {
  return (
    <section className="relative h-screen flex flex-col items-center justify-center overflow-hidden">
      {/* Hyperspeed background */}
      <div className="absolute inset-0 z-0">
        <Hyperspeed effectOptions={hyperspeedPresets.one} />
      </div>

      {/* Dark overlay for readability */}
      <div className="absolute inset-0 z-[5] bg-[#021732]/40 pointer-events-none" />

      {/* Content overlay */}
      <div className="relative z-10 text-center px-4">
        <div className="section-badge mb-6 mx-auto w-fit">
          <span>⚡</span>
          <span>السرعة القصوى</span>
        </div>
        <h2 className="text-4xl sm:text-6xl lg:text-7xl font-black text-[#F2F2F2] mb-5 leading-tight">
          بسرعة الضوء
          <span className="block text-gold font-display italic">⚡ Light Speed</span>
        </h2>
        <p className="text-[#F2F2F2]/70 text-lg max-w-xl mx-auto mb-10">
          منهج الثانوية العامة كامل — منظم ومرتب — تقدر تخلصه في وقت قياسي
        </p>
        <div className="section-badge mx-auto w-fit cursor-default">
          اضغط مطوّل للتسريع
        </div>
      </div>
    </section>
  );
}

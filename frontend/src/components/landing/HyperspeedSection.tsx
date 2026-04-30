import Hyperspeed from '../reactbits/Hyperspeed/Hyperspeed';
import { hyperspeedPresets } from '../reactbits/Hyperspeed/HyperSpeedPresets';

export default function HyperspeedSection() {
  return (
    <section className="relative h-screen flex flex-col items-center justify-center overflow-hidden">
      {/* Hyperspeed background */}
      <div className="absolute inset-0 z-0">
        <Hyperspeed effectOptions={hyperspeedPresets.one} />
      </div>

      {/* Overlay for readability — light in light mode, dark in dark mode */}
      <div className="hyper-overlay absolute inset-0 z-[5] pointer-events-none" />

      {/* Content overlay */}
      <div className="relative z-10 text-center px-4">
        <div className="section-badge mb-6 mx-auto w-fit">
          <span>⚡</span>
          <span>السرعة القصوى</span>
        </div>
        <h2 className="text-4xl sm:text-6xl lg:text-7xl font-black mb-5 leading-tight"
          style={{ color: 'var(--lp-text-h)' }}>
          بسرعة الضوء
          <span className="block text-gold font-display">Light Speed ⚡</span>
        </h2>
        <p className="text-lg max-w-xl mx-auto mb-10" style={{ color: 'var(--lp-text-body)' }}>
          منهج الثانوية العامة كامل — منظم ومرتب — تقدر تخلصه في وقت قياسي
        </p>
        <div className="section-badge mx-auto w-fit cursor-default">
          اضغط مطوّل للتسريع
        </div>
      </div>
    </section>
  );
}

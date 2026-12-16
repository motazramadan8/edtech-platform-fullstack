import { MARQUEE_WORDS } from "./content";

function Spark() {
  return (
    <svg viewBox="0 0 24 24" className="size-[0.7em] shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6z" />
    </svg>
  );
}

function Row({ reverse = false }: { reverse?: boolean }) {
  // Two identical halves → animating xPercent 0 → -50 loops seamlessly.
  return (
    <div data-marquee-row={reverse ? "reverse" : "forward"} className="flex w-max will-change-transform">
      {[0, 1].map((half) => (
        <div key={half} className="flex shrink-0">
          {[...MARQUEE_WORDS, ...MARQUEE_WORDS].map((w, i) => (
            <span key={`${w}-${i}`} className="flex items-center gap-8 px-8 text-[2rem] leading-[1.3] sm:text-[3rem]">
              <span className="aw-serif">{w}</span>
              <Spark />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Two crossing strips that speed up, reverse and skew with scroll velocity.
 * dir="ltr" on the section: the strips translate on x, so their layout origin must be the left edge
 * (the Arabic text inside still shapes and reads right-to-left).
 */
export function Marquee() {
  return (
    <section data-marquee dir="ltr" aria-label="استوعب المنهج، وفّر في الوقت، احصل على الدرجة النهائية" className="relative overflow-hidden bg-[var(--aw-cream)] py-20">
      <p className="sr-only">استوعب المنهج. وفّر في الوقت. احصل على الدرجة النهائية.</p>
      <div aria-hidden="true">
        <div className="relative z-10 -rotate-2 bg-[var(--aw-navy)] py-5 text-white shadow-[0_20px_50px_-25px_rgba(var(--aw-shadow),0.7)]">
          <Row />
        </div>
        <div className="mt-2 rotate-[1.5deg] bg-[var(--aw-gold)] py-5 text-[#021732]">
          <Row reverse />
        </div>
      </div>
    </section>
  );
}

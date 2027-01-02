import { useEditorial } from "./primitives";

function Spark() {
  return (
    <svg viewBox="0 0 24 24" className="size-[0.7em] shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6z" />
    </svg>
  );
}

function Row({ words, reverse = false }: { words: string[]; reverse?: boolean }) {
  // Two identical halves → animating xPercent 0 → -50 loops seamlessly.
  return (
    <div data-marquee-row={reverse ? "reverse" : "forward"} className="flex w-max will-change-transform">
      {[0, 1].map((half) => (
        <div key={half} className="flex shrink-0">
          {[...words, ...words].map((w, i) => (
            <span key={`${w}-${i}`} className="flex items-center gap-8 px-8 text-[2.2rem] uppercase leading-none sm:text-[3.4rem]">
              <span className="ed-pixel font-bold">{w}</span>
              <Spark />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Two crossing strips that speed up, reverse and skew with scroll velocity. The strips slide on x from the left edge, so
 * on a right-to-left page they are laid out left to right (the Arabic words inside still read right to left).
 */
export function Marquee() {
  const { content: { marquee }, rtl } = useEditorial();
  if (!marquee) return null;
  return (
    <section data-marquee aria-label={marquee.label} className="relative overflow-hidden bg-[var(--ed-surface)] py-20">
      <p className="sr-only">{marquee.summary}</p>
      <div aria-hidden="true" dir={rtl ? "ltr" : undefined}>
        <div className="relative z-10 -rotate-2 bg-[var(--ed-brand)] py-5 text-[var(--ed-surface)] shadow-[0_20px_50px_-25px_var(--ed-brand-deep-70)]">
          <Row words={marquee.words} />
        </div>
        <div className="mt-2 rotate-[1.5deg] bg-[var(--ed-accent)] py-5 text-[var(--ed-ink)]">
          <Row words={marquee.words} reverse />
        </div>
      </div>
    </section>
  );
}

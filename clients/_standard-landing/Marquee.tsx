import { useLanding } from "./primitives";

function Spark() {
  return (
    <svg viewBox="0 0 24 24" className="size-[0.7em] shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6z" />
    </svg>
  );
}

function Row({ words, reverse = false }: { words: string[]; reverse?: boolean }) {
  // Two identical halves: animating xPercent 0 to -50 loops seamlessly.
  return (
    <div data-marquee-row={reverse ? "reverse" : "forward"} className="flex w-max will-change-transform">
      {[0, 1].map((half) => (
        <div key={half} className="flex shrink-0">
          {[...words, ...words].map((w, i) => (
            <span key={`${w}-${i}`} className="flex items-center gap-8 px-8 text-[2rem] leading-[1.3] sm:text-[3rem]">
              <span className="sl-display">{w}</span>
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
 * (Arabic text inside still shapes and reads right to left).
 */
export function Marquee() {
  const { content, ui } = useLanding();
  const words = content.marquee;
  if (!words || words.length === 0) return null;
  return (
    <section data-marquee dir="ltr" aria-label={ui.marqueeLabel} className="relative overflow-hidden bg-[var(--sl-surface)] py-20">
      <p className="sr-only">{words.join(". ")}.</p>
      <div aria-hidden="true">
        <div className="sl-strip-brand relative z-10 -rotate-2 bg-[var(--sl-brand)] py-5 text-white">
          <Row words={words} />
        </div>
        <div className="mt-2 rotate-[1.5deg] bg-[var(--sl-accent)] py-5 text-[var(--sl-on-accent)]">
          <Row words={words} reverse />
        </div>
      </div>
    </section>
  );
}

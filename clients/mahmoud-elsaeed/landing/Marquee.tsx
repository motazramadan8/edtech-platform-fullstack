const WORDS = ["Learn", "Practice", "Succeed", "Grammar", "Speaking", "Exams"];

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
          {[...WORDS, ...WORDS].map((w, i) => (
            <span key={`${w}-${i}`} className="flex items-center gap-8 px-8 text-[2.2rem] uppercase leading-none sm:text-[3.4rem]">
              <span className="me-pixel font-bold">{w}</span>
              <Spark />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Two crossing strips that speed up, reverse and skew with scroll velocity. */
export function Marquee() {
  return (
    <section data-marquee aria-label="Learn, practice, succeed" className="relative overflow-hidden bg-[var(--me-cream)] py-20">
      <p className="sr-only">Learn. Practice. Succeed. Grammar, speaking and exams.</p>
      <div aria-hidden="true">
        <div className="relative z-10 -rotate-2 bg-[var(--me-burgundy)] py-5 text-[var(--me-cream)] shadow-[0_20px_50px_-25px_rgba(79,7,17,0.7)]">
          <Row />
        </div>
        <div className="mt-2 rotate-[1.5deg] bg-[var(--me-gold)] py-5 text-[var(--me-ink)]">
          <Row reverse />
        </div>
      </div>
    </section>
  );
}

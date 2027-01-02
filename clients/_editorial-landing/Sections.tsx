import { Check } from "lucide-react";
import { LondonSkyline } from "./LondonSkyline";
import { BookButton, Lines, Reveal, Stars, pillarNumber, useEditorial } from "./primitives";

const wrap = "mx-auto max-w-[1280px] px-5 sm:px-8 lg:px-12";
const tiltCard = "ed-tilt relative";

/* ─────────────────────────── What changes here ─────────────────────────── */
export function WhatChanges() {
  const { content: { learn, pillars, art }, rtl } = useEditorial();
  if (!learn) return null;
  return (
    <section id="learn" aria-labelledby="ed-changes-title" className="relative overflow-hidden bg-[var(--ed-surface)] py-24 lg:py-32">
      {art === "london" && <div className="pointer-events-none absolute -right-10 top-6 w-[min(640px,80vw)] text-[var(--ed-brand)] opacity-[0.12] lg:right-[4%]">
        <LondonSkyline draw className="w-full" />
      </div>}
      <div className={`relative ${wrap}`}>
        {learn.kicker && <p className="flex items-center gap-3 text-sm font-semibold text-[var(--ed-ink)]">
          <span data-line-grow className="h-[3px] w-8 rounded-full bg-[var(--ed-accent)]" aria-hidden="true" />
          {learn.kicker}
        </p>}
        <h2 id="ed-changes-title" className="ed-serif mt-5 max-w-[16ch] text-[2.4rem] leading-[1.06] tracking-[-0.02em] sm:text-[3.2rem] lg:max-w-none lg:text-[4rem]">
          <span data-scrub-words className="block">{learn.title}</span>
          {learn.highlight && <span data-scrub-words className="block font-bold text-[var(--ed-brand)]">{learn.highlight}</span>}
        </h2>

        {pillars.length > 0 && <ol data-card-group className="mt-16 grid gap-5 md:grid-cols-3 lg:mt-20">
          {pillars.map((p, i) => (
            <li key={i} data-card-3d>
              <article
                data-tilt
                className={`${tiltCard} h-full rounded-[1.75rem] border border-[var(--ed-brand-14)] bg-white/70 p-7 shadow-[0_20px_50px_-35px_var(--ed-brand-deep-45)] backdrop-blur`}
              >
                <span className="ed-pixel grid size-11 place-items-center rounded-full bg-[var(--ed-accent)] text-sm font-bold text-[var(--ed-ink)]">
                  {pillarNumber(i)}
                </span>
                <h3 className="ed-serif mt-6 text-[1.7rem] leading-tight">{p.title}</h3>
                <p className="mt-3 leading-relaxed text-[var(--ed-body)]">{p.body}</p>
                <span className={`mt-6 block h-px w-full ${rtl ? "origin-right" : "origin-left"} scale-x-0 bg-[var(--ed-brand)] transition-[scale] duration-500 [.ed-tilt:hover_&]:scale-x-100`} aria-hidden="true" />
              </article>
            </li>
          ))}
        </ol>}
      </div>
    </section>
  );
}

/* ─────────────────────────── Next chapter ─────────────────────────── */
function Squiggle({ className = "" }: { className?: string }) {
  return (
    <svg data-draw-once viewBox="0 0 90 70" className={className} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <path d="M8 10c10 20 4 44 18 46 13 2 10-30 0-26-12 5 8 34 50 28" />
      <path d="M66 50l11 8-12 6" />
    </svg>
  );
}

export function NextChapter() {
  const { content: { chapter } } = useEditorial();
  if (!chapter) return null;
  return (
    <section id="chapter" aria-labelledby="ed-chapter-title" className="bg-[var(--ed-surface-alt)] py-24 lg:py-28">
      <div className={wrap}>
        <div className="grid items-center gap-12 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <h2 id="ed-chapter-title" data-split className="ed-serif text-[2.4rem] leading-[1.08] tracking-[-0.02em] sm:text-[3.2rem] lg:text-[3.8rem]">
              {chapter.line1}
              {chapter.line2 && <br className="hidden sm:block" />}
              {chapter.line2 && ` ${chapter.line2}`}
            </h2>
            <Reveal className="mt-10 flex items-center gap-4">
              <Squiggle className="hidden h-16 w-20 shrink-0 text-[var(--ed-accent-deep)] sm:block" />
              <BookButton />
            </Reveal>
          </div>
          {chapter.outcomes.length > 0 && <ul className="space-y-5 lg:justify-self-end">
            {chapter.outcomes.map((o) => (
              <li key={o} data-check-item className="flex items-center gap-4 text-[1.15rem] font-medium">
                <span data-check-icon className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--ed-brand)] text-white">
                  <Check className="size-4" strokeWidth={3} aria-hidden="true" />
                </span>
                {o}
              </li>
            ))}
          </ul>}
        </div>

        {chapter.motto && <div className="mt-20 flex items-center justify-center gap-6">
          <span data-line-grow className="h-px w-16 bg-[var(--ed-accent-deep)] sm:w-28" aria-hidden="true" />
          <p data-scramble-in className="ed-serif text-center text-[1.7rem] sm:text-[2.2rem]">{chapter.motto}</p>
          <span data-line-grow className="h-px w-16 bg-[var(--ed-accent-deep)] sm:w-28" aria-hidden="true" />
        </div>}
      </div>
    </section>
  );
}

/* ─────────────────────────── Testimonials ─────────────────────────── */
export function Testimonials() {
  const { content: { testimonials, chapter, hero: { portrait } }, label, nameLines, rtl } = useEditorial();
  // relative: contains the absolutely positioned sr-only heading, which otherwise escaped 1px past the
  // page edge (RTL document, LTR landing). overflow-x-clip guards the section without creating a scroll
  // container, so sticky/scroll effects keep working.
  if (!testimonials) return null;
  const { featured, rating, items } = testimonials;
  // the chapter above has the same background and its own space below; without it this section brings its own
  return (
    <section id="testimonials" aria-labelledby="ed-testimonials-title" className={`relative overflow-x-clip bg-[var(--ed-surface-alt)] pb-28${chapter ? "" : " pt-24 lg:pt-28"}`}>
      <h2 id="ed-testimonials-title" className="sr-only">{testimonials.title}</h2>
      <div className={wrap}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,2fr)]">
          <figure
            data-clip
            className="relative h-full min-h-[340px] overflow-hidden rounded-[1.75rem] bg-[radial-gradient(90%_70%_at_70%_20%,var(--ed-photo-glow)_0%,var(--ed-brand)_55%,var(--ed-brand-deep)_100%)]"
          >
            <div className="ed-orb absolute -right-10 -top-16 size-64 rounded-full bg-[var(--ed-highlight)] opacity-40 blur-2xl" aria-hidden="true" />
            <img
              src={portrait.src}
              alt={label}
              loading="lazy"
              width={portrait.width}
              height={portrait.height}
              className="absolute inset-x-0 bottom-0 h-[92%] w-full object-cover object-[50%_0%]"
            />
            <figcaption className={`absolute bottom-0 ${rtl ? "right-0 rounded-tl-2xl" : "left-0 rounded-tr-2xl"} bg-[var(--ed-accent)] px-5 py-2.5 text-[0.75rem] font-bold uppercase leading-tight tracking-wide text-[var(--ed-ink)]`}>
              <Lines of={nameLines} />
            </figcaption>
          </figure>

          <Reveal className="h-full">
            <figure
              data-tilt
              className={`${tiltCard} flex h-full flex-col gap-8 rounded-[1.75rem] bg-white p-8 shadow-[0_30px_60px_-40px_var(--ed-brand-deep-40)] sm:flex-row sm:items-center sm:p-10 lg:p-12`}
            >
              <div className="flex-1">
                <Stars className="text-2xl" />
                <blockquote className="ed-serif mt-6 text-[1.6rem] leading-snug sm:text-[2rem]">“{featured.quote}”</blockquote>
                <figcaption className="mt-7">
                  <p className="text-lg font-semibold">{featured.name}</p>
                  {featured.role && <p className="text-sm text-[var(--ed-body)]">{featured.role}</p>}
                </figcaption>
              </div>
              {rating && <div className={`border-t border-[var(--ed-brand-14)] pt-6 text-center ${rtl ? "sm:border-r" : "sm:border-l"} sm:border-t-0 ${rtl ? "sm:pr-10" : "sm:pl-10"} sm:pt-0`}>
                <p data-count={rating.value} className="ed-serif text-[3.4rem] leading-none tabular-nums text-[var(--ed-brand)]">
                  {rating.value}
                </p>
                <p className="mt-2 text-[0.72rem] font-semibold uppercase tracking-[0.16em] text-[var(--ed-body)]">{rating.label}</p>
              </div>}
            </figure>
          </Reveal>
        </div>

        {items.length > 0 && <ul data-card-group className="mt-5 grid gap-5 md:grid-cols-3">
          {items.map((t) => (
            <li key={t.name} data-card-3d>
              <figure
                data-tilt
                className={`${tiltCard} flex h-full flex-col rounded-[1.5rem] bg-white p-7 shadow-[0_24px_50px_-40px_var(--ed-brand-deep-45)]`}
              >
                <Stars />
                <blockquote className="ed-serif mt-4 flex-1 text-[1.25rem] leading-snug">“{t.quote}”</blockquote>
                <figcaption className="mt-6 flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-full bg-[var(--ed-brand)] text-sm font-bold text-white" aria-hidden="true">
                    {Array.from(t.name)[0]}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">{t.name}</span>
                    {t.role && <span className="block text-xs text-[var(--ed-body)]">{t.role}</span>}
                  </span>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>}
      </div>
    </section>
  );
}

/* ─────────────────────────── Final CTA ─────────────────────────── */
export function FinalCta() {
  const { content: { finale, art } } = useEditorial();
  if (!finale) return null;
  return (
    <section
      data-expand
      data-spotlight
      aria-labelledby="ed-final-title"
      className="ed-spotlight relative isolate overflow-hidden bg-[radial-gradient(80%_120%_at_50%_0%,var(--ed-finale-top)_0%,var(--ed-finale-mid)_60%,var(--ed-finale-edge)_100%)] py-28 text-center text-white lg:py-40"
    >
      {art === "london" && <>
        <div className="pointer-events-none absolute bottom-0 left-[-8%] -z-10 w-[min(560px,70vw)] scale-x-[-1] text-white opacity-[0.14]">
          <LondonSkyline draw className="w-full" />
        </div>
        <div className="pointer-events-none absolute bottom-0 right-[-6%] -z-10 hidden w-[min(560px,70vw)] text-white opacity-[0.14] md:block">
          <LondonSkyline draw className="w-full" />
        </div>
      </>}
      <div className={wrap}>
        {finale.badge && <Reveal>
          <p className="ed-badge-pulse inline-block rounded-full bg-[var(--ed-accent)] px-4 py-1.5 text-[0.72rem] font-bold uppercase tracking-[0.12em] text-[var(--ed-ink)]">
            {finale.badge}
          </p>
        </Reveal>}
        <h2
          id="ed-final-title"
          data-split
          className="ed-serif mx-auto mt-7 max-w-[22ch] text-[2.4rem] leading-[1.1] tracking-[-0.02em] sm:max-w-none sm:text-[3.4rem] lg:text-[4.2rem]"
        >
          {finale.line2 || finale.highlight ? `${finale.line1} ` : finale.line1}
          {(finale.line2 || finale.highlight) && <br className="hidden sm:block" />}
          {finale.line2 && (finale.highlight ? `${finale.line2} ` : finale.line2)}
          {finale.highlight && <span className="ed-shimmer font-bold">{finale.highlight}</span>}
        </h2>
        <Reveal className="mt-10">
          <BookButton />
        </Reveal>
      </div>
    </section>
  );
}

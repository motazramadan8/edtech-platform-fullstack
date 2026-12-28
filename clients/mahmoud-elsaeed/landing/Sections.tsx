import { Check } from "lucide-react";
import { FEATURED_TESTIMONIAL, OUTCOMES, PILLARS, PORTRAIT, RATING, TESTIMONIALS } from "./content";
import { LondonSkyline } from "./LondonSkyline";
import { BookButton, Reveal, Stars } from "./primitives";

const wrap = "mx-auto max-w-[1280px] px-5 sm:px-8 lg:px-12";
const tiltCard = "me-tilt relative";

/* ─────────────────────────── What changes here ─────────────────────────── */
export function WhatChanges() {
  return (
    <section id="learn" aria-labelledby="me-changes-title" className="relative overflow-hidden bg-[var(--me-cream)] py-24 lg:py-32">
      <div className="pointer-events-none absolute -right-10 top-6 w-[min(640px,80vw)] text-[var(--me-burgundy)] opacity-[0.12] lg:right-[4%]">
        <LondonSkyline draw className="w-full" />
      </div>
      <div className={`relative ${wrap}`}>
        <p className="flex items-center gap-3 text-sm font-semibold text-[var(--me-ink)]">
          <span data-line-grow className="h-[3px] w-8 rounded-full bg-[var(--me-gold)]" aria-hidden="true" />
          What Changes Here
        </p>
        <h2 id="me-changes-title" className="me-serif mt-5 max-w-[16ch] text-[2.4rem] leading-[1.06] tracking-[-0.02em] sm:text-[3.2rem] lg:max-w-none lg:text-[4rem]">
          <span data-scrub-words className="block">You don’t just learn English.</span>
          <span data-scrub-words className="block font-bold text-[var(--me-burgundy)]">You build a better future.</span>
        </h2>

        <ol data-card-group className="mt-16 grid gap-5 md:grid-cols-3 lg:mt-20">
          {PILLARS.map((p) => (
            <li key={p.n} data-card-3d>
              <article
                data-tilt
                className={`${tiltCard} h-full rounded-[1.75rem] border border-[var(--me-line)] bg-white/70 p-7 shadow-[0_20px_50px_-35px_rgba(79,7,17,0.45)] backdrop-blur`}
              >
                <span className="me-pixel grid size-11 place-items-center rounded-full bg-[var(--me-gold)] text-sm font-bold text-[var(--me-ink)]">
                  {p.n}
                </span>
                <h3 className="me-serif mt-6 text-[1.7rem] leading-tight">{p.title}</h3>
                <p className="mt-3 leading-relaxed text-[var(--me-body)]">{p.body}</p>
                <span className="mt-6 block h-px w-full origin-left scale-x-0 bg-[var(--me-burgundy)] transition-[scale] duration-500 [.me-tilt:hover_&]:scale-x-100" aria-hidden="true" />
              </article>
            </li>
          ))}
        </ol>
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
  return (
    <section id="chapter" aria-labelledby="me-chapter-title" className="bg-[var(--me-cream-2)] py-24 lg:py-28">
      <div className={wrap}>
        <div className="grid items-center gap-12 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <h2 id="me-chapter-title" data-split className="me-serif text-[2.4rem] leading-[1.08] tracking-[-0.02em] sm:text-[3.2rem] lg:text-[3.8rem]">
              Your next chapter starts
              <br className="hidden sm:block" /> with better English.
            </h2>
            <Reveal className="mt-10 flex items-center gap-4">
              <Squiggle className="hidden h-16 w-20 shrink-0 text-[var(--me-gold-deep)] sm:block" />
              <BookButton />
            </Reveal>
          </div>
          <ul className="space-y-5 lg:justify-self-end">
            {OUTCOMES.map((o) => (
              <li key={o} data-check-item className="flex items-center gap-4 text-[1.15rem] font-medium">
                <span data-check-icon className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--me-burgundy)] text-white">
                  <Check className="size-4" strokeWidth={3} aria-hidden="true" />
                </span>
                {o}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-20 flex items-center justify-center gap-6">
          <span data-line-grow className="h-px w-16 bg-[var(--me-gold-deep)] sm:w-28" aria-hidden="true" />
          <p data-scramble-in className="me-serif text-center text-[1.7rem] sm:text-[2.2rem]">Learn. Practice. Succeed.</p>
          <span data-line-grow className="h-px w-16 bg-[var(--me-gold-deep)] sm:w-28" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}

/* ─────────────────────────── Testimonials ─────────────────────────── */
export function Testimonials() {
  // relative: contains the absolutely positioned sr-only heading, which otherwise escaped 1px past the
  // page edge (RTL document, LTR landing). overflow-x-clip guards the section without creating a scroll
  // container, so sticky/scroll effects keep working.
  if (!FEATURED_TESTIMONIAL) return null;
  return (
    <section id="testimonials" aria-labelledby="me-testimonials-title" className="relative overflow-x-clip bg-[var(--me-cream-2)] pb-28">
      <h2 id="me-testimonials-title" className="sr-only">What students say</h2>
      <div className={wrap}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,2fr)]">
          <figure
            data-clip
            className="relative h-full min-h-[340px] overflow-hidden rounded-[1.75rem] bg-[radial-gradient(90%_70%_at_70%_20%,#b01a31_0%,#7a0c1c_55%,#4f0711_100%)]"
          >
            <div className="me-orb absolute -right-10 -top-16 size-64 rounded-full bg-[var(--me-red)] opacity-40 blur-2xl" aria-hidden="true" />
            <img
              src={PORTRAIT}
              alt="Mahmoud El-Saeed"
              loading="lazy"
              width={1280}
              height={1229}
              className="absolute inset-x-0 bottom-0 h-[92%] w-full object-cover object-[50%_0%]"
            />
            <figcaption className="absolute bottom-0 left-0 rounded-tr-2xl bg-[var(--me-gold)] px-5 py-2.5 text-[0.75rem] font-bold uppercase leading-tight tracking-wide text-[var(--me-ink)]">
              Mahmoud
              <br />
              El-Saeed
            </figcaption>
          </figure>

          <Reveal className="h-full">
            <figure
              data-tilt
              className={`${tiltCard} flex h-full flex-col gap-8 rounded-[1.75rem] bg-white p-8 shadow-[0_30px_60px_-40px_rgba(79,7,17,0.4)] sm:flex-row sm:items-center sm:p-10 lg:p-12`}
            >
              <div className="flex-1">
                <Stars className="text-2xl" />
                <blockquote className="me-serif mt-6 text-[1.6rem] leading-snug sm:text-[2rem]">“{FEATURED_TESTIMONIAL.quote}”</blockquote>
                <figcaption className="mt-7">
                  <p className="text-lg font-semibold">{FEATURED_TESTIMONIAL.name}</p>
                  <p className="text-sm text-[var(--me-body)]">{FEATURED_TESTIMONIAL.role}</p>
                </figcaption>
              </div>
              {RATING && <div className="border-t border-[var(--me-line)] pt-6 text-center sm:border-l sm:border-t-0 sm:pl-10 sm:pt-0">
                <p data-count={RATING.value} className="me-serif text-[3.4rem] leading-none tabular-nums text-[var(--me-burgundy)]">
                  {RATING.value}
                </p>
                <p className="mt-2 text-[0.72rem] font-semibold uppercase tracking-[0.16em] text-[var(--me-body)]">{RATING.label}</p>
              </div>}
            </figure>
          </Reveal>
        </div>

        <ul data-card-group className="mt-5 grid gap-5 md:grid-cols-3">
          {TESTIMONIALS.map((t) => (
            <li key={t.name} data-card-3d>
              <figure
                data-tilt
                className={`${tiltCard} flex h-full flex-col rounded-[1.5rem] bg-white p-7 shadow-[0_24px_50px_-40px_rgba(79,7,17,0.45)]`}
              >
                <Stars />
                <blockquote className="me-serif mt-4 flex-1 text-[1.25rem] leading-snug">“{t.quote}”</blockquote>
                <figcaption className="mt-6 flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-full bg-[var(--me-burgundy)] text-sm font-bold text-white" aria-hidden="true">
                    {t.name[0]}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">{t.name}</span>
                    <span className="block text-xs text-[var(--me-body)]">{t.role}</span>
                  </span>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ─────────────────────────── Final CTA ─────────────────────────── */
export function FinalCta() {
  return (
    <section
      data-expand
      data-spotlight
      aria-labelledby="me-final-title"
      className="me-spotlight relative isolate overflow-hidden bg-[radial-gradient(80%_120%_at_50%_0%,#8e0f22_0%,#5c0814_60%,#3d040c_100%)] py-28 text-center text-white lg:py-40"
    >
      <div className="pointer-events-none absolute bottom-0 left-[-8%] -z-10 w-[min(560px,70vw)] scale-x-[-1] text-white opacity-[0.14]">
        <LondonSkyline draw className="w-full" />
      </div>
      <div className="pointer-events-none absolute bottom-0 right-[-6%] -z-10 hidden w-[min(560px,70vw)] text-white opacity-[0.14] md:block">
        <LondonSkyline draw className="w-full" />
      </div>
      <div className={wrap}>
        <Reveal>
          <p className="me-badge-pulse inline-block rounded-full bg-[var(--me-gold)] px-4 py-1.5 text-[0.72rem] font-bold uppercase tracking-[0.12em] text-[var(--me-ink)]">
            Ready when you are
          </p>
        </Reveal>
        <h2
          id="me-final-title"
          data-split
          className="me-serif mx-auto mt-7 max-w-[22ch] text-[2.4rem] leading-[1.1] tracking-[-0.02em] sm:max-w-none sm:text-[3.4rem] lg:text-[4.2rem]"
        >
          Your next chapter starts <br className="hidden sm:block" />
          with <span className="me-shimmer font-bold">Mahmoud El&#8209;Saeed.</span>
        </h2>
        <Reveal className="mt-10">
          <BookButton />
        </Reveal>
      </div>
    </section>
  );
}

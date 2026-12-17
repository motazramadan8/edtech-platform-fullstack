import { Check, GraduationCap } from "lucide-react";
import type { CardsSection, ChecklistSection, LevelsSection, PillarsSection, Section, TestimonialsSection } from "./types";
import { ActionLink, CtaButton, Portrait, Reveal, Stars, useLanding } from "./primitives";

const wrap = "mx-auto max-w-[1280px] px-5 sm:px-8 lg:px-12";
const tiltCard = "sl-tilt relative";
const tone = (index: number) => (index % 2 === 0 ? "bg-[var(--sl-surface)]" : "bg-[var(--sl-surface-alt)]");

/** Column layout of a card grid by item count (full class names: Tailwind cannot build them from parts). */
function grid(count: number) {
  if (count === 5) return { list: "md:grid-cols-2 lg:grid-cols-6", span: (i: number) => (i < 3 ? "lg:col-span-2" : "lg:col-span-3") };
  if (count === 3 || count === 6) return { list: "md:grid-cols-2 lg:grid-cols-3", span: () => "" };
  return { list: "md:grid-cols-2", span: () => "" };
}

function Kicker({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p className="mb-5 flex items-center gap-3 text-base font-semibold text-[var(--sl-ink)]">
      <span data-line-grow className="h-[3px] w-8 rounded-full bg-[var(--sl-accent)]" aria-hidden="true" />
      {text}
    </p>
  );
}

function Pillars({ s, index }: { s: PillarsSection; index: number }) {
  const { brand } = useLanding();
  const g = grid(s.items.length);
  return (
    <section id={s.id} aria-labelledby={`sl-${s.id}-title`} className={`relative overflow-hidden py-24 lg:py-32 ${tone(index)}`}>
      <img
        src={brand.assets.iconmark || undefined}
        alt=""
        aria-hidden="true"
        loading="lazy"
        className="pointer-events-none absolute end-[-2.5rem] top-6 w-[min(380px,60vw)] opacity-[0.07] lg:end-[4%]"
      />
      <div className={`relative ${wrap}`}>
        <Kicker text={s.kicker} />
        <h2 id={`sl-${s.id}-title`} data-scrub-words className="sl-display max-w-[20ch] text-[2.2rem] leading-[1.25] sm:text-[3rem] lg:max-w-[28ch] lg:text-[3.6rem]">
          {s.title}
        </h2>
        <ol data-card-group className={`mt-16 grid gap-5 lg:mt-20 ${g.list}`}>
          {s.items.map((p, i) => (
            <li key={p.title} data-card-3d className={g.span(i)}>
              <article data-tilt className={`${tiltCard} sl-card h-full rounded-[1.75rem] border border-[var(--sl-line)] p-7 backdrop-blur`}>
                <span dir="ltr" className="grid size-11 place-items-center rounded-full bg-[var(--sl-accent)] text-sm font-bold tabular-nums text-[var(--sl-on-accent)]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="sl-display mt-6 text-[1.5rem] leading-tight">{p.title}</h3>
                <p className="mt-3 leading-[1.8] text-[var(--sl-body)]">{p.body}</p>
                <span className="sl-rule mt-6 block h-px w-full scale-x-0 bg-[var(--sl-brand-text)] transition-[scale] duration-500" aria-hidden="true" />
              </article>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Squiggle({ className = "" }: { className?: string }) {
  return (
    <svg data-draw-once viewBox="4 4 77 64" className={className} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <path d="M8 10c10 20 4 44 18 46 13 2 10-30 0-26-12 5 8 34 50 28" />
      <path d="M66 50l11 8-12 6" />
    </svg>
  );
}

function Checklist({ s, index, first }: { s: ChecklistSection; index: number; first: boolean }) {
  const { content } = useLanding();
  return (
    <section id={s.id} aria-labelledby={`sl-${s.id}-title`} className={`py-24 lg:py-28 ${tone(index)}`}>
      <div className={wrap}>
        <div className="grid items-center gap-12 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <Kicker text={s.kicker} />
            <h2 id={`sl-${s.id}-title`} data-split className="sl-display text-[2.2rem] leading-[1.3] sm:text-[3rem] lg:text-[3.4rem]">
              {s.title}
            </h2>
            {s.lead && <p className="mt-4 max-w-[34rem] text-[1.1rem] leading-[1.8] text-[var(--sl-body)]">{s.lead}</p>}
            <Reveal className="mt-10 flex items-center gap-1">
              <CtaButton />
              <Squiggle className="hidden h-16 w-[77px] shrink-0 text-[var(--sl-brand-text)] sm:block ltr:-scale-x-100" />
            </Reveal>
          </div>
          <ul className="space-y-5 lg:justify-self-end">
            {s.items.map((o) => (
              <li key={o} data-check-item className="flex items-center gap-4 text-[1.15rem] font-medium">
                <span data-check-icon className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--sl-brand)] text-white">
                  <Check className="size-4" strokeWidth={3} aria-hidden="true" />
                </span>
                {o}
              </li>
            ))}
          </ul>
        </div>
        {first && content.hero.words.length > 0 && (
          <div className="mt-20 flex items-center justify-center gap-6">
            <span data-line-grow className="h-px w-10 bg-[var(--sl-brand-text)] sm:w-24" aria-hidden="true" />
            <p className="sl-display text-center text-[1.4rem] leading-[1.5] sm:text-[2rem]">{content.hero.words.join(" • ")}</p>
            <span data-line-grow className="h-px w-10 bg-[var(--sl-brand-text)] sm:w-24" aria-hidden="true" />
          </div>
        )}
      </div>
    </section>
  );
}

function Cards({ s, index }: { s: CardsSection; index: number }) {
  const { content } = useLanding();
  const cols = s.items.length === 3 ? "sm:grid-cols-2 lg:grid-cols-3" : s.items.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4";
  return (
    <section id={s.id} aria-labelledby={`sl-${s.id}-title`} className={`relative overflow-x-clip pb-28 pt-24 ${tone(index)}`}>
      <div className={wrap}>
        <Kicker text={s.kicker} />
        <h2 id={`sl-${s.id}-title`} className="sl-display text-[2.2rem] leading-[1.3] sm:text-[3rem]">{s.title}</h2>
        <ul data-card-group className={`mt-12 grid gap-5 ${cols}`}>
          {s.items.map((g) => (
            <li key={g.title} data-card-3d>
              <article data-tilt className={`${tiltCard} sl-card-solid flex h-full flex-col rounded-[1.5rem] p-7 ring-1 ring-[var(--sl-line)]`}>
                <h3 className="sl-display text-[1.5rem] leading-tight">{g.title}</h3>
                <p className="mt-3 flex-1 leading-[1.8] text-[var(--sl-body)]">{g.body}</p>
                {g.cta && (
                  <ActionLink to={content.cta.href} className="mt-6 inline-block font-bold text-[var(--sl-brand-text)] underline decoration-[var(--sl-accent)] decoration-2 underline-offset-8">
                    {g.cta}
                  </ActionLink>
                )}
              </article>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Levels({ s, index }: { s: LevelsSection; index: number }) {
  const { ui } = useLanding();
  const imageLayout = "aspect-[4/3] w-full rounded-2xl";
  return (
    <section id={s.id} aria-labelledby={`sl-${s.id}-title`} className={`py-24 lg:py-28 ${tone(index)}`}>
      <div className="mx-auto max-w-[1520px] px-5 sm:px-8 lg:px-12">
        <h2 id={`sl-${s.id}-title`} className="sl-display text-center text-[2.2rem] sm:text-[3rem]">{s.title}</h2>
        <span className="mx-auto mt-4 block h-1 w-14 rounded-full bg-[var(--sl-accent)]" aria-hidden="true" />
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {s.items.map((item) => (
            <li key={item.title} className="min-w-0">
              <article className="sl-level-card flex h-full flex-col rounded-3xl border p-4">
                {item.image ? (
                  <img src={item.image} alt={item.title} loading="lazy" className={`${imageLayout} object-cover`} />
                ) : (
                  <div role="img" aria-label={ui.levelPlaceholder} className={`${imageLayout} grid place-items-center bg-linear-to-br from-[var(--sl-brand)] to-[var(--sl-deep)] text-white`}>
                    <GraduationCap className="size-12" strokeWidth={1.5} aria-hidden="true" />
                  </div>
                )}
                <h3 className="sl-display mt-4 text-xl">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--sl-body)]">{item.desc}</p>
                {item.tags.length > 0 && (
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {item.tags.map((tag, tagIndex) => (
                      <li key={`${tag}-${tagIndex}`} dir="auto" className="rounded-full border border-[var(--sl-line)] px-2.5 py-1 text-xs font-semibold text-[var(--sl-brand-text)]">
                        {tag}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-auto pt-5">
                  <CtaButton action={item.cta} className="sl-level-cta w-full justify-center text-center" />
                </div>
              </article>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Testimonials({ s, index }: { s: TestimonialsSection; index: number }) {
  const [featured, ...rest] = s.items;
  // relative + overflow-x-clip: contains the off-screen animation start states without making a scroll container.
  return (
    <section id={s.id} aria-labelledby={`sl-${s.id}-title`} className={`relative overflow-x-clip pb-28 pt-24 ${tone(index)}`}>
      <div className={wrap}>
        <Kicker text={s.kicker} />
        <h2 id={`sl-${s.id}-title`} className="sl-display mb-10 text-[2.2rem] leading-[1.3] sm:text-[3rem]">{s.title}</h2>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,2fr)]">
          <figure data-clip className="sl-portrait-card relative hidden h-full min-h-[340px] overflow-hidden rounded-[1.75rem] lg:block">
            <div className="sl-orb absolute -end-10 -top-16 size-64 rounded-full bg-[var(--sl-accent)] opacity-30 blur-2xl" aria-hidden="true" />
            <Portrait className="absolute inset-x-0 bottom-0 h-[92%] w-full object-contain object-bottom" />
          </figure>

          <Reveal className="h-full">
            <figure data-tilt className={`${tiltCard} sl-card-solid flex h-full flex-col gap-8 rounded-[1.75rem] p-8 sm:flex-row sm:items-center sm:p-10 lg:p-12`}>
              <div className="flex-1">
                <Stars className="text-2xl" />
                <blockquote className="sl-display mt-6 text-[1.5rem] leading-snug sm:text-[1.9rem]">“{featured.quote}”</blockquote>
                <figcaption className="mt-7">
                  <p className="text-lg font-semibold">{featured.name}</p>
                  {featured.role && <p className="text-sm text-[var(--sl-body)]">{featured.role}</p>}
                </figcaption>
              </div>
              {s.rating && (
                <div className="border-t border-[var(--sl-line)] pt-6 text-center sm:border-s sm:border-t-0 sm:ps-10 sm:pt-0">
                  <p data-count={s.rating.value} dir="ltr" className="sl-display text-[3.4rem] leading-none tabular-nums text-[var(--sl-brand-text)]">
                    {s.rating.value}
                  </p>
                  <p className="mt-2 text-[0.8rem] font-semibold text-[var(--sl-body)]">{s.rating.label}</p>
                </div>
              )}
            </figure>
          </Reveal>
        </div>

        {rest.length > 0 && (
          <ul data-card-group className="mt-5 grid gap-5 md:grid-cols-3">
            {rest.map((t) => (
              <li key={t.name} data-card-3d>
                <figure data-tilt className={`${tiltCard} sl-card-solid flex h-full flex-col rounded-[1.5rem] p-7`}>
                  <Stars />
                  <blockquote className="sl-display mt-4 flex-1 text-[1.2rem] leading-snug">“{t.quote}”</blockquote>
                  <figcaption className="mt-6 flex items-center gap-3">
                    <span className="grid size-9 place-items-center rounded-full bg-[var(--sl-brand)] text-sm font-bold text-white" aria-hidden="true">
                      {Array.from(t.name)[0]}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold">{t.name}</span>
                      {t.role && <span className="block text-xs text-[var(--sl-body)]">{t.role}</span>}
                    </span>
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** The sections in page order, alternating the two surfaces. */
export function Sections() {
  const { content } = useLanding();
  let firstChecklist = true;
  return (
    <>
      {content.sections.map((s: Section, i) => {
        switch (s.type) {
          case "pillars":
            return <Pillars key={s.id} s={s} index={i} />;
          case "checklist": {
            const first = firstChecklist;
            firstChecklist = false;
            return <Checklist key={s.id} s={s} index={i} first={first} />;
          }
          case "cards":
            return <Cards key={s.id} s={s} index={i} />;
          case "levels":
            return <Levels key={s.id} s={s} index={i} />;
          case "testimonials":
            return <Testimonials key={s.id} s={s} index={i} />;
        }
      })}
    </>
  );
}

/** The closing call to action (content.finale). */
export function Finale() {
  const { brand, content, ui } = useLanding();
  const f = content.finale;
  if (!f) return null;
  return (
    <section
      data-expand
      data-spotlight
      aria-labelledby="sl-finale-title"
      className="sl-spotlight sl-finale relative isolate overflow-hidden py-28 text-center text-white lg:py-40"
    >
      <img
        src={brand.assets.iconmark || undefined}
        alt=""
        aria-hidden="true"
        loading="lazy"
        className="pointer-events-none absolute bottom-[-10%] start-[-4%] -z-10 hidden w-[min(420px,40vw)] opacity-[0.08] md:block"
      />
      <div className={wrap}>
        <h2 id="sl-finale-title" data-split className="sl-display mx-auto max-w-[22ch] text-[2.2rem] leading-[1.3] sm:max-w-[26ch] sm:text-[3.2rem] lg:text-[4rem]">
          {f.title}
        </h2>
        {f.body && <p className="mx-auto mt-5 max-w-[40rem] text-[1.1rem] leading-[1.8] text-white/80">{f.body}</p>}
        <Reveal className="mt-10 flex flex-wrap items-center justify-center gap-4">
          <CtaButton />
          <a href="/login" className="rounded-full px-6 py-3.5 font-semibold ring-1 ring-white/40 transition-colors hover:bg-white/10 sm:px-7 sm:py-4">
            {ui.haveAccount}
          </a>
        </Reveal>
      </div>
    </section>
  );
}

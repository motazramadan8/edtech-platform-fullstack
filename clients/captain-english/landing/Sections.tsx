import { Check } from "lucide-react";
import { BRAND } from "@client/brand";
import { GRADES, HERO, ICONMARK, LESSON_ITEMS, PILLARS } from "./content";
import { BookButton, Reveal } from "./primitives";

const wrap = "mx-auto max-w-[1280px] px-5 sm:px-8 lg:px-12";
const tiltCard = "aw-tilt relative";

/* ─────────────────────────── Why us ─────────────────────────── */
export function WhatChanges() {
  return (
    <section id="learn" aria-labelledby="aw-changes-title" className="relative overflow-hidden bg-[var(--aw-cream)] py-24 lg:py-32">
      <img
        src={ICONMARK}
        alt=""
        aria-hidden="true"
        loading="lazy"
        width={560}
        height={722}
        className="pointer-events-none absolute -left-10 top-6 w-[min(380px,60vw)] opacity-[0.07] lg:left-[4%]"
      />
      <div className={`relative ${wrap}`}>
        <p className="flex items-center gap-3 text-base font-semibold text-[var(--aw-ink)]">
          <span data-line-grow className="h-[3px] w-8 rounded-full bg-[var(--aw-gold)]" aria-hidden="true" />
          لماذا {BRAND.legalName}
        </p>
        <h2 id="aw-changes-title" className="aw-serif mt-5 max-w-[16ch] text-[2.2rem] leading-[1.35] sm:text-[3rem] lg:max-w-none lg:text-[3.6rem]">
          <span data-scrub-words className="block">ليه تختار {BRAND.legalName}؟</span>
          <span data-scrub-words className="block text-[var(--aw-navy-text)]">ستة أسباب تخليك تختار المنصة الصح</span>
        </h2>

        <ol data-card-group className="mt-16 grid gap-5 md:grid-cols-2 lg:mt-20 lg:grid-cols-6">
          {PILLARS.map((p, i) => (
            <li key={p.n} data-card-3d className={i < 3 ? "lg:col-span-2" : "lg:col-span-3"}>
              <article
                data-tilt
                className={`${tiltCard} h-full rounded-[1.75rem] border border-[var(--aw-line)] bg-[var(--aw-card)] p-7 shadow-[0_20px_50px_-35px_rgba(var(--aw-shadow),0.45)] backdrop-blur`}
              >
                <span dir="ltr" className="grid size-11 place-items-center rounded-full bg-[var(--aw-gold)] text-sm font-bold tabular-nums text-[#021732]">
                  {p.n}
                </span>
                <h3 className="aw-serif mt-6 text-[1.5rem]">{p.title}</h3>
                <p className="mt-3 leading-[1.9] text-[var(--aw-body)]">{p.body}</p>
                <span className="mt-6 block h-px w-full origin-right scale-x-0 bg-[var(--aw-navy-text)] transition-[scale] duration-500 [.aw-tilt:hover_&]:scale-x-100" aria-hidden="true" />
              </article>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ─────────────────────────── Every lesson ─────────────────────────── */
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
    <section id="chapter" aria-labelledby="aw-chapter-title" className="bg-[var(--aw-cream-2)] py-24 lg:py-28">
      <div className={wrap}>
        <div className="grid items-center gap-12 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <h2 id="aw-chapter-title" data-split className="aw-serif text-[2.2rem] leading-[1.4] sm:text-[3rem] lg:text-[3.4rem]">
              كل درس فيه كل حاجة
            </h2>
            <p className="mt-4 max-w-[34rem] text-[1.1rem] leading-[1.9] text-[var(--aw-body)]">
              كل محاضرة مكتملة بفيديو الشرح + ملف PDF + اختبار + حل الأسئلة
            </p>
            <Reveal className="mt-10 flex items-center gap-4">
              <BookButton />
              <Squiggle className="hidden h-16 w-20 shrink-0 -scale-x-100 text-[var(--aw-gold-deep)] sm:block" />
            </Reveal>
          </div>
          <ul className="space-y-5 lg:justify-self-end">
            {LESSON_ITEMS.map((o) => (
              <li key={o} data-check-item className="flex items-center gap-4 text-[1.15rem] font-medium">
                <span data-check-icon className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--aw-navy)] text-white">
                  <Check className="size-4" strokeWidth={3} aria-hidden="true" />
                </span>
                {o}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-20 flex items-center justify-center gap-6">
          <span data-line-grow className="h-px w-10 bg-[var(--aw-gold-deep)] sm:w-24" aria-hidden="true" />
          <p className="aw-serif text-center text-[1.4rem] leading-[1.5] sm:text-[2rem]">{HERO.words.join(" • ")}</p>
          <span data-line-grow className="h-px w-10 bg-[var(--aw-gold-deep)] sm:w-24" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}

/* ─────────────────────────── Grades (Awaad's own content; replaces the testimonials block) ─────────────────────────── */
export function Grades() {
  return (
    <section id="grades" aria-labelledby="aw-grades-title" className="relative overflow-x-clip bg-[var(--aw-cream-2)] pb-28">
      <div className={wrap}>
        <h2 id="aw-grades-title" className="aw-serif text-[2.2rem] leading-[1.4] sm:text-[3rem]">
          اختار <span className="text-[var(--aw-navy-text)]">مستواك</span>
        </h2>
        <p className="mt-3 max-w-[40rem] text-[1.1rem] leading-[1.9] text-[var(--aw-body)]">
          محتوى مخصص لكل صف من الثانوية العامة — وكمان للمتعلم البالغ في أي مرحلة
        </p>
        <ul data-card-group className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {GRADES.map((g) => (
            <li key={g.title} data-card-3d>
              <article
                data-tilt
                className={`${tiltCard} flex h-full flex-col rounded-[1.5rem] bg-[var(--aw-card-solid)] p-7 shadow-[0_24px_50px_-40px_rgba(var(--aw-shadow),0.45)] ring-1 ring-[var(--aw-line)]`}
              >
                <h3 className="aw-serif text-[1.5rem]">{g.title}</h3>
                <p className="mt-3 flex-1 leading-[1.9] text-[var(--aw-body)]">{g.body}</p>
                <a href="/register" className="mt-6 inline-block font-bold text-[var(--aw-navy-text)] underline decoration-[var(--aw-gold)] decoration-2 underline-offset-8">
                  {g.cta}
                </a>
              </article>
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
      aria-labelledby="aw-final-title"
      className="aw-spotlight relative isolate overflow-hidden bg-[radial-gradient(80%_120%_at_50%_0%,#1d5b7d_0%,#0f3248_60%,#05182b_100%)] py-28 text-center text-white lg:py-40"
    >
      <img
        src={ICONMARK}
        alt=""
        aria-hidden="true"
        loading="lazy"
        width={560}
        height={722}
        className="pointer-events-none absolute bottom-[-10%] left-[-4%] -z-10 hidden w-[min(420px,40vw)] opacity-[0.08] md:block"
      />
      <div className={wrap}>
        <Reveal>
          <p className="aw-badge-pulse inline-block rounded-full bg-[var(--aw-gold)] px-5 py-1.5 text-[0.9rem] font-bold text-[#021732]">
            ابدأ رحلتك
          </p>
        </Reveal>
        <h2
          id="aw-final-title"
          data-split
          className="aw-serif mx-auto mt-7 max-w-[22ch] text-[2.2rem] leading-[1.4] sm:max-w-none sm:text-[3.2rem] lg:text-[4rem]"
        >
          مستنّي إيه؟ <span className="aw-shimmer">ابدأ دلوقتي</span>
        </h2>
        <p className="mx-auto mt-5 max-w-[40rem] text-[1.1rem] leading-[1.9] text-white/80">
          انضم للطلاب اللي بيذاكروا مع {BRAND.legalName} وحقق نتيجة مميزة في الإنجليزي
        </p>
        <Reveal className="mt-10 flex flex-wrap items-center justify-center gap-4">
          <BookButton />
          <a href="/login" className="rounded-full px-6 py-3.5 font-semibold ring-1 ring-white/40 transition-colors hover:bg-white/10 sm:px-7 sm:py-4">
            لديّ حساب
          </a>
        </Reveal>
      </div>
    </section>
  );
}

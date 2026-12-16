import { BRAND } from "@client/brand";
import ErrorBoundary from "@/components/ErrorBoundary";
import { HERO, HERO_PILLARS, PORTRAIT_PNG, PORTRAIT_WEBP } from "./content";
import { BookButton } from "./primitives";
import { PixelField } from "./fx/PixelField";

/**
 * Hero. Desktop: portrait centred, intro on the right (reading start), pillars on the left, navy wash and
 * headline at the bottom. Mobile: intro → portrait → headline + CTA, stacked.
 * Wrappers are layered on purpose: scroll parallax, mouse parallax and the intro each own a different element.
 */
export function Hero() {
  return (
    <section
      data-hero
      aria-labelledby="aw-hero-title"
      className="relative isolate overflow-hidden bg-[radial-gradient(120%_80%_at_50%_0%,var(--aw-hero-a)_0%,var(--aw-hero-b)_55%,var(--aw-hero-c)_100%)] lg:h-[max(100svh,780px)] lg:max-h-[1080px]"
    >
      <div className="relative z-10 px-5 pt-32 sm:px-8 lg:static lg:p-0">
        {/* Intro copy */}
        <div data-hero-intro className="lg:absolute lg:right-[4%] lg:top-[22%] lg:w-[min(31%,560px)]">
          <div data-depth="-14">
            <h1
              id="aw-hero-title"
              data-hero-title
              className="aw-serif text-[2.4rem] leading-[1.3] sm:text-[3.2rem] lg:text-[clamp(2.3rem,3.1vw,3.8rem)]"
            >
              تعلّم الإنجليزي
              <br />
              مع <span className="text-[var(--aw-navy-text)]">{BRAND.legalName}</span>
            </h1>
            <div data-hero-copy>
              <p className="mt-5 max-w-[34rem] text-[1.05rem] leading-[1.9] text-[var(--aw-body)] lg:text-[clamp(1rem,1.25vw,1.25rem)]">
                {HERO.lead}
              </p>
              <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.95rem] font-bold text-[var(--aw-ink)] lg:text-[1.05rem]">
                {HERO.words.map((w, i) => (
                  <span key={w} className="flex items-center gap-4">
                    {i > 0 && <span className="size-1.5 rounded-full bg-[var(--aw-gold)]" aria-hidden="true" />}
                    <span>{w}</span>
                  </span>
                ))}
              </p>
            </div>
          </div>
        </div>

        {/* Pillars */}
        <div data-hero-pillars className="mt-8 lg:absolute lg:left-[4%] lg:top-[33%] lg:mt-0 lg:w-[min(24%,420px)]">
          <ol data-depth="16" className="flex flex-col gap-2 lg:block lg:[--aw-step:1.1rem]" aria-label="ما ستتقنه">
            {HERO_PILLARS.map((p, i) => (
              <li
                key={p.n}
                data-hero-pillar
                className="flex items-baseline gap-3 lg:mb-4"
                style={{ paddingInlineStart: `calc(${i} * var(--aw-step, 0px))` }}
              >
                <span data-num dir="ltr" className="text-[0.85rem] font-semibold tabular-nums text-[var(--aw-navy-text)] lg:text-[1.05rem]">
                  ({p.n})
                </span>
                <span className="aw-serif text-[1.15rem] leading-snug text-[var(--aw-ink)] lg:text-[clamp(1.2rem,1.55vw,1.75rem)]">{p.title}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* Portrait + navy wash */}
      <div
        data-hero-portrait-wrap
        className="relative z-0 -mt-4 h-[118vw] max-h-[620px] sm:h-[96vw] sm:max-h-[720px] lg:absolute lg:inset-0 lg:mt-0 lg:h-auto lg:max-h-none"
      >
        <div data-depth="9" data-depth-y className="absolute inset-0">
          <picture>
            <source srcSet={PORTRAIT_WEBP} type="image/webp" />
            <img
              data-hero-portrait
              src={PORTRAIT_PNG}
              alt={`مدرّس اللغة الإنجليزية — ${BRAND.legalName}`}
              width={880}
              height={1100}
              fetchPriority="high"
              className="absolute bottom-0 left-1/2 h-full w-auto max-w-none -translate-x-1/2 select-none object-contain object-bottom will-change-transform lg:h-[93%]"
              draggable={false}
            />
          </picture>
        </div>
        <div
          data-hero-wash
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[62%] lg:h-[50%]"
          style={{
            background:
              "linear-gradient(to bottom, rgba(var(--aw-wash-rgb),0) 0%, rgba(var(--aw-wash-rgb),0.5) 28%, rgba(var(--aw-wash-rgb),0.9) 55%, var(--aw-wash-end) 78%, var(--aw-wash-end) 100%)",
          }}
          aria-hidden="true"
        />
      </div>

      {/* Decorative canvas: a failed or unavailable canvas must never blank the landing */}
      <ErrorBoundary>
        <PixelField className="pointer-events-none absolute inset-0 z-[5] size-full" />
      </ErrorBoundary>

      {/* Headline + CTA */}
      <div
        data-hero-pixel
        className="relative z-20 -mt-[34vw] bg-[linear-gradient(to_bottom,transparent,var(--aw-wash-end)_30%)] px-5 pb-12 sm:-mt-[26vw] sm:px-8 lg:absolute lg:inset-x-0 lg:bottom-[6%] lg:mt-0 lg:bg-none lg:px-[5%] lg:pb-0"
      >
        <p className="aw-pixel-headline text-center text-[2.2rem] sm:text-[3.4rem] lg:whitespace-nowrap lg:text-[clamp(2.6rem,4.6vw,5.4rem)]">
          <span data-pixel-line className="block">{HERO.line1}</span>
          <span data-pixel-line className="block lg:hidden">{HERO.line2}</span>
        </p>
        <div className="mt-8 flex flex-col items-center gap-6 lg:mt-[0.9vw] lg:flex-row lg:items-end lg:gap-0">
          <div data-hero-cta className="lg:mb-[0.6vw] lg:w-[34%]">
            <BookButton />
          </div>
          <span
            data-pixel-line
            className="aw-pixel-headline hidden whitespace-nowrap text-[clamp(2.6rem,4.6vw,5.4rem)] lg:block"
          >
            {HERO.line2}
          </span>
        </div>
      </div>
    </section>
  );
}

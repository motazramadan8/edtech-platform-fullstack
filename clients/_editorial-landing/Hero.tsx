import { Fragment } from "react";
import ErrorBoundary from "@/components/ErrorBoundary";
import { rgba } from "./colours";
import { BookButton, pillarNumber, useEditorial } from "./primitives";
import { PixelField } from "./fx/PixelField";

/**
 * Hero.
 * Desktop: portrait centred, pillars left, intro right, brand wash + pixel headline at the bottom.
 * Mobile: intro → portrait → pixel headline + CTA, stacked.
 * Wrappers are layered on purpose: scroll parallax, mouse parallax and the intro each own a different element.
 */
export function Hero() {
  const { content: { hero, pillars }, colours, effects, rtl } = useEditorial();
  const { title, headline, portrait } = hero;
  const glow = (alpha: number) => rgba(colours.brandBright, alpha);
  return (
    <section
      data-hero
      aria-labelledby="ed-hero-title"
      className="relative isolate overflow-hidden bg-[radial-gradient(120%_80%_at_50%_0%,var(--ed-hero-top)_0%,var(--ed-hero-mid)_55%,var(--ed-hero-edge)_100%)] lg:h-[max(100svh,780px)] lg:max-h-[1080px]"
    >
      <div className="relative z-10 px-5 pt-32 sm:px-8 lg:static lg:p-0">
        {/* Intro copy */}
        <div data-hero-intro className={`lg:absolute ${rtl ? "lg:right-[5%]" : "lg:right-[4%]"} lg:top-[22%] lg:w-[min(33%,600px)]`}>
          <div data-depth="-14">
            <h1
              id="ed-hero-title"
              data-hero-title
              className="ed-serif text-[2.6rem] leading-[1.04] tracking-[-0.02em] text-[var(--ed-ink)] sm:text-[3.4rem] lg:text-[clamp(2.5rem,3.35vw,4rem)]"
            >
              {title.line1}
              {(title.line2 || title.highlight) && <br />}
              {title.line2 && (title.highlight ? `${title.line2} ` : title.line2)}
              {title.highlight && <span className="text-[var(--ed-brand)]">{title.highlight}</span>}
            </h1>
            <div data-hero-copy>
              <p className="mt-5 max-w-[34rem] text-[1.05rem] leading-relaxed text-[var(--ed-body)] lg:text-[clamp(1rem,1.35vw,1.3rem)]">
                {hero.lead}
              </p>
              {hero.words.length > 0 && <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.8rem] font-bold uppercase tracking-[0.28em] text-[var(--ed-ink)] lg:text-[0.9rem]">
                {hero.words.map((word, i) => (
                  <Fragment key={i}>
                    {i > 0 && <span className="size-1.5 rounded-full bg-[var(--ed-highlight)]" aria-hidden="true" />}
                    <span data-scramble>{word}</span>
                  </Fragment>
                ))}
              </p>}
            </div>
          </div>
        </div>

        {/* Pillars */}
        {pillars.length > 0 && <div data-hero-pillars className="mt-8 lg:absolute lg:left-[5%] lg:top-[33%] lg:mt-0">
          <ol data-depth="16" className="flex flex-wrap gap-x-6 gap-y-2 lg:block lg:[--ed-step:1.1rem]" aria-label={hero.pillarsLabel}>
            {pillars.map((p, i) => (
              <li
                key={i}
                data-hero-pillar
                className="flex items-baseline gap-3 lg:mb-4"
                style={{ paddingInlineStart: `calc(${i} * var(--ed-step, 0px))` }}
              >
                <span data-num className="text-[0.85rem] font-semibold tabular-nums text-[var(--ed-highlight)] lg:text-[1.05rem]">
                  ({pillarNumber(i)})
                </span>
                <span className="ed-serif text-[1.25rem] text-[var(--ed-ink)] lg:text-[clamp(1.6rem,2.25vw,2.4rem)]">{p.title}</span>
              </li>
            ))}
          </ol>
        </div>}
      </div>

      {/* Portrait + brand wash */}
      <div
        data-hero-portrait-wrap
        className="relative z-0 -mt-4 h-[118vw] max-h-[620px] sm:h-[96vw] sm:max-h-[720px] lg:absolute lg:inset-0 lg:mt-0 lg:h-auto lg:max-h-none"
      >
        <div data-depth="9" data-depth-y className="absolute inset-0">
          <img
            data-hero-portrait
            src={portrait.src}
            alt={portrait.alt}
            width={portrait.width}
            height={portrait.height}
            fetchPriority="high"
            className="absolute bottom-0 left-1/2 h-full w-auto max-w-none -translate-x-1/2 select-none object-contain object-bottom will-change-transform lg:h-[93%]"
            draggable={false}
          />
        </div>
        <div
          data-hero-wash
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[62%] lg:h-[50%]"
          style={{
            background:
              `linear-gradient(to bottom, ${glow(0)} 0%, ${glow(0.45)} 28%, ${rgba(colours.washMid, 0.88)} 55%, ${colours.washLow} 78%, ${colours.washBase} 100%)`,
          }}
          aria-hidden="true"
        />
      </div>

      {/* Decorative canvas: a failed or unavailable canvas must never blank the landing */}
      {effects && <ErrorBoundary>
        <PixelField className="pointer-events-none absolute inset-0 z-[5] size-full" top={colours.brandBright} bottom={colours.pixels} />
      </ErrorBoundary>}

      {/* Pixel headline + CTA */}
      <div
        data-hero-pixel
        className="relative z-20 -mt-[34vw] bg-[linear-gradient(to_bottom,transparent,var(--ed-wash-base)_30%)] px-5 pb-12 sm:-mt-[26vw] sm:px-8 lg:absolute lg:inset-x-0 lg:bottom-[6%] lg:mt-0 lg:bg-none lg:px-[5%] lg:pb-0"
      >
        {headline && <p className="ed-pixel-headline text-center text-[9.4vw] sm:text-[8vw] lg:whitespace-nowrap lg:text-[clamp(3rem,5.5vw,6.6rem)]">
          <span className="sr-only">{headline.spoken}</span>
          <span data-pixel-line aria-hidden="true" className="block">{headline.line1}</span>
          {headline.line2 && <span data-pixel-line aria-hidden="true" className="mt-[0.12em] block lg:hidden">{headline.line2}</span>}
        </p>}
        <div className="mt-8 flex flex-col items-center gap-6 lg:mt-[0.9vw] lg:flex-row lg:items-end lg:gap-0">
          <div data-hero-cta className="lg:mb-[0.6vw] lg:w-[28%]">
            <BookButton />
          </div>
          {headline?.line2 && <span
            data-pixel-line
            aria-hidden="true"
            className={`ed-pixel-headline hidden whitespace-nowrap text-[clamp(3rem,5.5vw,6.6rem)] lg:block${rtl ? " lg:flex-1 lg:pl-[28%] lg:text-center" : ""}`}
          >
            {headline.line2}
          </span>}
        </div>
      </div>
    </section>
  );
}

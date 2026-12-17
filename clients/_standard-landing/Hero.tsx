import ErrorBoundary from "@/components/ErrorBoundary";
import { CtaButton, Portrait, useLanding } from "./primitives";
import { PixelField } from "./fx/PixelField";
import { isLatin } from "./ui";
import { ShowcaseHero } from "./ShowcaseHero";

/** `hero.layout` in landing.json picks the hero: "classic" (default) or "showcase" (ShowcaseHero.tsx). */
export function Hero() {
  const { content } = useLanding();
  return content.hero.layout === "showcase" ? <ShowcaseHero /> : <ClassicHero />;
}

/**
 * Classic hero. Desktop: portrait centred, intro on the reading-start side (right), numbered pillars on the left, a wash
 * of the brand colour and the headline at the bottom. Mobile: intro, portrait, headline + CTA, stacked.
 * Wrappers are layered on purpose: scroll parallax, mouse parallax and the intro each own a different element.
 */
function ClassicHero() {
  const { content, label, effects } = useLanding();
  const { hero } = content;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <section data-hero aria-labelledby="sl-hero-title" className="sl-hero relative isolate overflow-hidden lg:h-[max(100svh,780px)] lg:max-h-[1080px]">
      <div className="relative z-10 px-5 pt-32 sm:px-8 lg:static lg:p-0">
        {/* Intro copy */}
        <div data-hero-intro className="lg:absolute lg:right-[4%] lg:top-[22%] lg:w-[min(33%,600px)]">
          <div data-depth="-14">
            <p data-hero-title className="sl-display text-[2.3rem] leading-[1.25] sm:text-[3rem] lg:text-[clamp(2.2rem,3vw,3.7rem)]">
              <span className="text-[var(--sl-brand-text)]">{label}</span>
            </p>
            <div data-hero-copy>
              <p className="mt-5 max-w-[34rem] text-[1.05rem] leading-[1.8] text-[var(--sl-body)] lg:text-[clamp(1rem,1.3vw,1.3rem)]">{hero.lead}</p>
              <p className="sl-words mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.95rem] font-bold text-[var(--sl-ink)] lg:text-[1.05rem]">
                {hero.words.map((w, i) => (
                  <span key={w} className="flex items-center gap-4">
                    {i > 0 && <span className="size-1.5 rounded-full bg-[var(--sl-accent)]" aria-hidden="true" />}
                    <span {...(isLatin(w) ? { "data-scramble": "" } : {})}>{w}</span>
                  </span>
                ))}
              </p>
            </div>
          </div>
        </div>

        {/* Pillars */}
        {hero.pillars.length > 0 && (
          <div data-hero-pillars className="mt-8 lg:absolute lg:left-[5%] lg:top-[33%] lg:mt-0">
            <ol data-depth="16" className="flex flex-wrap gap-x-6 gap-y-2 lg:block lg:[--sl-step:1.1rem]">
              {hero.pillars.map((p, i) => (
                <li key={p} data-hero-pillar className="flex items-baseline gap-3 lg:mb-4" style={{ paddingInlineStart: `calc(${i} * var(--sl-step, 0px))` }}>
                  <span data-num dir="ltr" className="text-[0.85rem] font-semibold tabular-nums text-[var(--sl-brand-text)] lg:text-[1.05rem]">
                    ({pad(i + 1)})
                  </span>
                  <span className="sl-display text-[1.15rem] leading-snug text-[var(--sl-ink)] lg:text-[clamp(1.2rem,1.7vw,1.9rem)]">{p}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      {/* Portrait + wash */}
      <div data-hero-portrait-wrap className="relative z-0 -mt-4 h-[118vw] max-h-[620px] sm:h-[96vw] sm:max-h-[720px] lg:absolute lg:inset-0 lg:mt-0 lg:h-auto lg:max-h-none">
        <div data-depth="9" data-depth-y className="absolute inset-0">
          <Portrait
            eager
            data-hero-portrait
            className="absolute bottom-0 left-1/2 h-full w-auto max-w-none -translate-x-1/2 select-none object-contain object-bottom will-change-transform lg:h-[93%]"
          />
        </div>
        <div data-hero-wash className="sl-wash pointer-events-none absolute inset-x-0 bottom-0 h-[62%] lg:h-[50%]" aria-hidden="true" />
      </div>

      {/* Decorative canvas: a failed or unavailable canvas must never blank the landing */}
      {effects && <ErrorBoundary>
        <PixelField className="pointer-events-none absolute inset-0 z-[5] size-full" />
      </ErrorBoundary>}

      {/* Headline + CTA */}
      <div
        data-hero-pixel
        className="relative z-20 -mt-[34vw] bg-[linear-gradient(to_bottom,transparent,var(--sl-deep)_30%)] px-5 pb-12 sm:-mt-[26vw] sm:px-8 lg:absolute lg:inset-x-0 lg:bottom-[6%] lg:mt-0 lg:bg-none lg:px-[5%] lg:pb-0"
      >
        <h1 id="sl-hero-title" className="sl-headline text-center text-[2.2rem] sm:text-[3.4rem] lg:whitespace-nowrap lg:text-[clamp(2.4rem,4.4vw,5.2rem)]">
          <span className="sr-only">{`${hero.line1} ${hero.line2}`}</span>
          <span data-pixel-line aria-hidden="true" className="block">{hero.line1}</span>
          <span data-pixel-line aria-hidden="true" className="block lg:hidden">{hero.line2}</span>
        </h1>
        <div className="mt-8 flex flex-col items-center gap-6 lg:mt-[0.9vw] lg:flex-row lg:items-end lg:gap-0">
          <div data-hero-cta className="lg:mb-[0.6vw] lg:w-[34%]">
            <CtaButton />
          </div>
          <span data-pixel-line aria-hidden="true" className="sl-headline hidden whitespace-nowrap text-[clamp(2.4rem,4.4vw,5.2rem)] lg:block">
            {hero.line2}
          </span>
        </div>
      </div>
    </section>
  );
}

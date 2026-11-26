import { PILLARS, PORTRAIT } from "./content";
import { BookButton } from "./primitives";
import { PixelField } from "./fx/PixelField";

/**
 * Hero — "Your English Journey Starts Here".
 * Desktop: portrait centred, pillars left, intro right, red wash + pixel headline at the bottom.
 * Mobile: intro → portrait → pixel headline + CTA, stacked.
 * Wrappers are layered on purpose: scroll parallax, mouse parallax and the intro each own a different element.
 */
export function Hero() {
  return (
    <section
      data-hero
      aria-labelledby="me-hero-title"
      className="relative isolate overflow-hidden bg-[radial-gradient(120%_80%_at_50%_0%,#fbf6f1_0%,#f6ece6_55%,#f1dcd8_100%)] lg:h-[max(100svh,780px)] lg:max-h-[1080px]"
    >
      <div className="relative z-10 px-5 pt-32 sm:px-8 lg:static lg:p-0">
        {/* Intro copy */}
        <div data-hero-intro className="lg:absolute lg:right-[4%] lg:top-[22%] lg:w-[min(33%,600px)]">
          <div data-depth="-14">
            <h1
              id="me-hero-title"
              data-hero-title
              className="me-serif text-[2.6rem] leading-[1.04] tracking-[-0.02em] text-[var(--me-ink)] sm:text-[3.4rem] lg:text-[clamp(2.5rem,3.35vw,4rem)]"
            >
              Learn English
              <br />
              with <span className="text-[var(--me-burgundy)]">Mahmoud El&#8209;Saeed</span>
            </h1>
            <div data-hero-copy>
              <p className="mt-5 max-w-[34rem] text-[1.05rem] leading-relaxed text-[var(--me-body)] lg:text-[clamp(1rem,1.35vw,1.3rem)]">
                Expert English teacher, helping you speak confidently, achieve your goals, and unlock new opportunities.
              </p>
              <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.8rem] font-bold uppercase tracking-[0.28em] text-[var(--me-ink)] lg:text-[0.9rem]">
                <span data-scramble>Learn</span>
                <span className="size-1.5 rounded-full bg-[var(--me-red)]" aria-hidden="true" />
                <span data-scramble>Practice</span>
                <span className="size-1.5 rounded-full bg-[var(--me-red)]" aria-hidden="true" />
                <span data-scramble>Succeed</span>
              </p>
            </div>
          </div>
        </div>

        {/* Pillars */}
        <div data-hero-pillars className="mt-8 lg:absolute lg:left-[5%] lg:top-[33%] lg:mt-0">
          <ol data-depth="16" className="flex flex-wrap gap-x-6 gap-y-2 lg:block lg:[--me-step:1.1rem]" aria-label="What you’ll master">
            {PILLARS.map((p, i) => (
              <li
                key={p.n}
                data-hero-pillar
                className="flex items-baseline gap-3 lg:mb-4"
                style={{ paddingInlineStart: `calc(${i} * var(--me-step, 0px))` }}
              >
                <span data-num className="text-[0.85rem] font-semibold tabular-nums text-[var(--me-red)] lg:text-[1.05rem]">
                  ({p.n})
                </span>
                <span className="me-serif text-[1.25rem] text-[var(--me-ink)] lg:text-[clamp(1.6rem,2.25vw,2.4rem)]">{p.title}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* Portrait + red wash */}
      <div
        data-hero-portrait-wrap
        className="relative z-0 -mt-4 h-[118vw] max-h-[620px] sm:h-[96vw] sm:max-h-[720px] lg:absolute lg:inset-0 lg:mt-0 lg:h-auto lg:max-h-none"
      >
        <div data-depth="9" data-depth-y className="absolute inset-0">
          <img
            data-hero-portrait
            src={PORTRAIT}
            alt="Mahmoud El-Saeed, English teacher"
            width={1280}
            height={1229}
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
              "linear-gradient(to bottom, rgba(163,22,43,0) 0%, rgba(163,22,43,0.45) 28%, rgba(142,13,30,0.88) 55%, #7d0a1a 78%, #6a0716 100%)",
          }}
          aria-hidden="true"
        />
      </div>

      <PixelField className="pointer-events-none absolute inset-0 z-[5] size-full" />

      {/* Pixel headline + CTA */}
      <div
        data-hero-pixel
        className="relative z-20 -mt-[34vw] bg-[linear-gradient(to_bottom,transparent,#6a0716_30%)] px-5 pb-12 sm:-mt-[26vw] sm:px-8 lg:absolute lg:inset-x-0 lg:bottom-[6%] lg:mt-0 lg:bg-none lg:px-[5%] lg:pb-0"
      >
        <p className="me-pixel-headline text-center text-[9.4vw] sm:text-[8vw] lg:whitespace-nowrap lg:text-[clamp(3rem,5.5vw,6.6rem)]">
          <span className="sr-only">Your English journey starts here.</span>
          <span data-pixel-line aria-hidden="true" className="block">Your English Journey</span>
          <span data-pixel-line aria-hidden="true" className="mt-[0.12em] block lg:hidden">Starts Here.</span>
        </p>
        <div className="mt-8 flex flex-col items-center gap-6 lg:mt-[0.9vw] lg:flex-row lg:items-end lg:gap-0">
          <div data-hero-cta className="lg:mb-[0.6vw] lg:w-[28%]">
            <BookButton />
          </div>
          <span
            data-pixel-line
            aria-hidden="true"
            className="me-pixel-headline hidden whitespace-nowrap text-[clamp(3rem,5.5vw,6.6rem)] lg:block"
          >
            Starts Here.
          </span>
        </div>
      </div>
    </section>
  );
}

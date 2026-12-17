import { useEffect, useRef, type ReactNode } from "react";
import ErrorBoundary from "@/components/ErrorBoundary";
import { Icon } from "./Icons";
import { CtaButton, Portrait, useLanding } from "./primitives";
import { PixelField } from "./fx/PixelField";

/** The headline's last line with `underline` (a phrase of it) marked and a hand-drawn swash under it. */
function Underlined({ text, phrase }: { text: string; phrase?: string }): ReactNode {
  const at = phrase ? text.indexOf(phrase) : -1;
  if (!phrase || at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="relative inline-block">
        {phrase}
        <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-x-[-2%] bottom-[-0.2em] h-[0.2em] w-[104%] text-[var(--sl-accent)]">
          <path data-draw-once d="M2 9C28 3 62 2 98 6" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
      </span>
      {text.slice(at + phrase.length)}
    </>
  );
}

/** The stepped block behind the portrait, in the hero stage's own coordinates (viewBox 230 205 760 736). */
function Stairs() {
  return (
    <svg viewBox="230 205 760 736" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full ltr:-scale-x-100">
      <path className="fill-[var(--sl-brand)]" d="M230 941V600H290V540H430V395H560V280H800V205H905V275H985V941Z" />
      <path className="fill-[var(--sl-sky-2)]" opacity="0.55" d="M230 941V600H290V540H430V395H560V941Z" />
      <path className="fill-[var(--sl-deep)]" opacity="0.35" d="M800 205H905V275H985V941H800Z" />
    </svg>
  );
}

/** Little squares of the brand blue (pixel accents), in the whole stage's coordinates (viewBox 1672 x 941). */
const SQUARES: [number, number, number, "brand" | "sky" | "sky2"][] = [
  [428, 172, 10, "brand"], [452, 172, 12, "sky"], [470, 176, 12, "sky"], [466, 192, 10, "sky2"],
  [975, 416, 10, "brand"], [990, 430, 12, "sky"], [1004, 443, 10, "sky2"], [1010, 450, 12, "sky"],
  [55, 563, 10, "sky"], [75, 582, 10, "brand"],
  [1640, 0, 32, "sky"], [1648, 64, 10, "sky"],
  [955, 758, 70, "sky2"], [1025, 758, 36, "sky"], [1025, 794, 36, "sky2"], [1061, 794, 36, "sky"], [1061, 830, 36, "sky2"], [1097, 830, 36, "sky"], [1097, 866, 30, "sky2"],
];
const FILL = { brand: "fill-[var(--sl-brand)]", sky: "fill-[var(--sl-sky)]", sky2: "fill-[var(--sl-sky-2)]" };

function Accents() {
  return (
    <svg viewBox="0 0 1672 941" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-0 hidden size-full lg:block ltr:-scale-x-100">
      {SQUARES.map(([x, y, s, tone]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={s} height={s} className={FILL[tone]} />
      ))}
    </svg>
  );
}

/**
 * Hero, `showcase` layout. Desktop: a 1672:941 stage that scales with the page width (container units), text on the
 * reading-start side with glass chips under the CTA, portrait over a stepped block with the overlay word.
 * Phone: the same parts stacked (text, CTA, features, portrait, chips). All placement uses logical properties, so
 * a left-to-right client gets the mirror image.
 */
export function ShowcaseHero() {
  const { content } = useLanding();
  const { hero } = content;
  const heroRef = useRef<HTMLElement>(null);
  const words = (hero.overlayWord ?? "").split(/\s+/).filter(Boolean);

  useEffect(() => {
    const section = heroRef.current;
    if (!hero.parallax || !section || !window.matchMedia) return;

    const motion = window.matchMedia("(min-width: 64rem) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    let targetX = 0;
    let targetY = 0;
    let x = 0;
    let y = 0;
    let frame = 0;

    const tick = () => {
      const settled = Math.abs(targetX - x) < 0.05 && Math.abs(targetY - y) < 0.05;
      x = settled ? targetX : x + (targetX - x) * 0.14;
      y = settled ? targetY : y + (targetY - y) * 0.14;
      section.style.setProperty("--sl-parallax-x", `${x}px`);
      section.style.setProperty("--sl-parallax-y", `${y}px`);
      frame = settled ? 0 : requestAnimationFrame(tick);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(tick); };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const rect = section.getBoundingClientRect();
      const offset = (position: number, size: number) => Math.max(-1, Math.min(1, (2 * position) / size - 1)) * 10;
      targetX = offset(event.clientX - rect.left, rect.width);
      targetY = offset(event.clientY - rect.top, rect.height);
      schedule();
    };
    const leave = () => {
      targetX = 0;
      targetY = 0;
      schedule();
    };
    const detach = () => {
      section.removeEventListener("pointermove", move);
      section.removeEventListener("pointerleave", leave);
      cancelAnimationFrame(frame);
      frame = targetX = targetY = x = y = 0;
      section.style.removeProperty("--sl-parallax-x");
      section.style.removeProperty("--sl-parallax-y");
    };
    const sync = () => {
      if (motion.matches) {
        section.addEventListener("pointermove", move, { passive: true });
        section.addEventListener("pointerleave", leave);
      } else {
        detach();
      }
    };
    motion.addEventListener("change", sync);
    sync();
    return () => {
      motion.removeEventListener("change", sync);
      detach();
    };
  }, [hero.parallax]);

  return (
    <section ref={heroRef} data-hero aria-labelledby="sl-hero-title" className="sl-showcase relative isolate overflow-hidden lg:flex lg:min-h-svh lg:items-end">
      <div className="sl-stage relative mx-auto flex max-w-[1920px] flex-col px-5 pb-8 pt-28 sm:px-10 lg:block lg:aspect-[1672/941] lg:w-[min(100%,calc(100svh*1672/941))] lg:p-0">
        {/* Text block */}
        <div data-hero-intro className="relative z-20 lg:absolute lg:start-[2.7%] lg:top-[16.5%] lg:w-[40%]">
          <h1 id="sl-hero-title" data-hero-title className="sl-showcase-title text-[clamp(2.1rem,10.2vw,3.4rem)] leading-[1.25] lg:text-[5.35cqw] lg:leading-[1.28]">
            <span className="sr-only">{`${hero.line1} ${hero.line2}`}</span>
            <span aria-hidden="true" className="block">{hero.line1}</span>
            <span aria-hidden="true" className="block">
              <Underlined text={hero.line2} phrase={hero.underline} />
            </span>
          </h1>
          <div data-hero-copy>
            <p className="mt-6 max-w-[34rem] text-[1rem] font-semibold leading-[1.85] text-[var(--sl-body)] lg:mt-[1.7cqw] lg:max-w-none lg:text-[1.5cqw]">{hero.lead}</p>
          </div>
        </div>

        {hero.features.length > 0 && (
          <ul data-hero-pillars className="relative z-20 mt-6 grid grid-cols-3 lg:absolute lg:start-[3.6%] lg:top-[56.4%] lg:mt-0 lg:w-[37%]">
            {hero.features.map((f, i) => (
              <li key={f.text} data-hero-pillar className={`${i > 0 ? "border-s border-[var(--sl-line)] " : ""}flex flex-col items-center gap-2 px-1.5 text-center lg:gap-[0.6cqw] lg:px-[0.5cqw]`}>
                <Icon name={f.icon} className="size-7 text-[var(--sl-brand-text)] lg:size-[2.5cqw]" />
                <span className="sl-display text-[0.8rem] leading-snug text-[var(--sl-ink)] lg:text-[1.08cqw]">{f.text}</span>
              </li>
            ))}
          </ul>
        )}

        <div data-hero-cta className="relative z-20 mt-6 flex justify-center lg:absolute lg:start-[6.1%] lg:top-[68.8%] lg:mt-0 lg:block lg:w-[24.6%]">
          <CtaButton className="sl-cta-soft w-full justify-center lg:py-[1.5cqw] lg:text-[2.15cqw]" />
        </div>

        {/* Art: stepped block + portrait + overlay word */}
        <div data-hero-portrait-wrap className="relative z-10 mt-4 aspect-[760/736] w-full lg:absolute lg:inset-0 lg:mt-0 lg:aspect-auto">
          <div className="absolute inset-x-0 bottom-0 top-[6%] lg:inset-x-auto lg:bottom-0 lg:end-[13.8%] lg:top-[21.8%] lg:w-[45.5%]">
            <div className="sl-parallax-detail pointer-events-none absolute inset-0">
              <Stairs />
            </div>
            <div data-hero-portrait-box className="sl-parallax-portrait absolute inset-0">
              <Portrait
                eager
                data-hero-portrait
                className="absolute -bottom-[3%] left-1/2 h-[104%] w-auto max-w-none -translate-x-1/2 select-none object-contain lg:-bottom-[6.3%] lg:left-auto lg:end-[12.2%] lg:h-[123%] lg:translate-x-0"
              />
            </div>
          </div>
          <div data-hero-wash className="sl-sc-wash pointer-events-none absolute inset-x-0 bottom-0 h-[26%] lg:end-[8%] lg:start-auto lg:h-[24%] lg:w-[55%]" aria-hidden="true" />
          {words.length > 0 && (
            <div className="pointer-events-none absolute bottom-[4%] end-[5%] z-10 lg:bottom-[11.5%] lg:end-[4.8%]">
              <span className="sr-only">{hero.overlayWord}</span>
              <p dir="ltr" lang="en" aria-hidden="true" className="sl-overlay text-[16.5cqw] leading-[0.92] lg:text-[9.1cqw]">
                {words.map((w) => (
                  <span key={w} data-pixel-line aria-hidden="true" className="block">{w}</span>
                ))}
              </p>
            </div>
          )}
        </div>

        {/* Chips */}
        {hero.chips.length > 0 && (
          <ul className="relative z-20 mt-4 flex flex-wrap justify-center gap-2.5 lg:absolute lg:start-[2.7%] lg:top-[83%] lg:mt-0 lg:w-[37%] lg:flex-nowrap lg:gap-[1cqw]">
            {hero.chips.map((c) => (
              <li key={c.text} data-hero-pillar className="sl-chip flex items-center gap-2.5 rounded-2xl px-4 py-2.5 lg:min-w-0 lg:flex-1 lg:gap-[0.65cqw] lg:rounded-[1.6cqw] lg:px-[1cqw] lg:py-[0.9cqw]">
                <Icon name={c.icon} className="size-6 shrink-0 text-[var(--sl-brand-text)] lg:size-[1.9cqw]" />
                <span className="sl-display text-[0.9rem] leading-snug text-[var(--sl-ink)] lg:text-[1.05cqw] lg:wrap-anywhere">{c.text}</span>
              </li>
            ))}
          </ul>
        )}

        {hero.pixelAccents && (
          <div className="sl-parallax-detail pointer-events-none absolute inset-0 hidden lg:block">
            <Accents />
          </div>
        )}

        {/* Decorative canvas: a failed or unavailable canvas must never blank the landing */}
        <ErrorBoundary>
          <PixelField className="pointer-events-none absolute inset-0 z-[5] hidden size-full lg:block" />
        </ErrorBoundary>
      </div>
    </section>
  );
}

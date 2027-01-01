/** Page-level FX chrome: intro loader, scroll progress bar and custom cursor. Driven by initLandingFx. */
import { useEditorial } from "../primitives";

export function Loader() {
  const { content: { mark }, colours, label } = useEditorial();
  return (
    <div data-loader aria-hidden="true" className="fixed inset-0 z-[90] grid place-items-center bg-[var(--ed-brand-deep)]">
      <div className="flex flex-col items-center gap-7">
        {mark && <svg viewBox={`-3 -3 ${mark.width + 6} ${mark.height + 6}`} className="w-28 overflow-visible sm:w-36">
          <path data-loader-path d={mark.base} fill={colours.accent} fillOpacity={0} stroke={colours.accent} strokeWidth={1.4} strokeLinejoin="round" />
          {mark.facet && <path data-loader-path d={mark.facet} fill={colours.accentLight} fillOpacity={0} stroke={colours.accentLight} strokeWidth={1.4} strokeLinejoin="round" />}
        </svg>}
        <p className="ed-pixel flex items-center gap-4 text-xs tracking-[0.35em] text-white/70">
          <span>{label}</span>
          <span data-loader-count className="text-[var(--ed-accent)]">000</span>
        </p>
      </div>
    </div>
  );
}

export function ProgressBar() {
  return (
    <div
      data-progress
      aria-hidden="true"
      className="fixed inset-x-0 top-0 z-[80] h-[3px] origin-left bg-gradient-to-r from-[var(--ed-accent)] via-[var(--ed-accent-light)] to-[var(--ed-highlight)]"
      style={{ transform: "scaleX(0)" }}
    />
  );
}

export function Cursor() {
  return (
    <>
      <div
        data-cursor-ring
        aria-hidden="true"
        className="ed-cursor-ring pointer-events-none fixed left-0 top-0 z-[100] hidden size-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--ed-accent)]"
      />
      <div
        data-cursor-dot
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[100] hidden size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ed-accent)]"
      />
    </>
  );
}

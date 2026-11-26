/** Page-level FX chrome: intro loader, scroll progress bar and custom cursor. Driven by initLandingFx. */
import { M_FULL, M_LEG } from "../primitives";

export function Loader() {
  return (
    <div data-loader aria-hidden="true" className="fixed inset-0 z-[90] grid place-items-center bg-[var(--me-burgundy-deep)]">
      <div className="flex flex-col items-center gap-7">
        <svg viewBox="-3 -3 104 78" className="w-28 overflow-visible sm:w-36">
          <path data-loader-path d={M_FULL} fill="#f5b52e" fillOpacity={0} stroke="#f5b52e" strokeWidth={1.4} strokeLinejoin="round" />
          <path data-loader-path d={M_LEG} fill="#ffd36e" fillOpacity={0} stroke="#ffd36e" strokeWidth={1.4} strokeLinejoin="round" />
        </svg>
        <p className="me-pixel flex items-center gap-4 text-xs tracking-[0.35em] text-white/70">
          <span>Mahmoud El-Saeed</span>
          <span data-loader-count className="text-[var(--me-gold)]">000</span>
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
      className="fixed inset-x-0 top-0 z-[80] h-[3px] origin-left bg-gradient-to-r from-[var(--me-gold)] via-[#ffd36e] to-[var(--me-red)]"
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
        className="me-cursor-ring pointer-events-none fixed left-0 top-0 z-[100] hidden size-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--me-gold)]"
      />
      <div
        data-cursor-dot
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[100] hidden size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--me-gold)]"
      />
    </>
  );
}

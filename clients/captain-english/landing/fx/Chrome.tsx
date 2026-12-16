/** Page-level FX chrome: intro loader, scroll progress bar and custom cursor. Driven by initLandingFx. */
import { BRAND } from "@client/brand";
import { ICONMARK } from "../content";

export function Loader() {
  return (
    <div data-loader aria-hidden="true" className="fixed inset-0 z-[90] grid place-items-center bg-[var(--aw-navy-deep)]">
      <div className="flex flex-col items-center gap-6">
        <img src={ICONMARK} alt="" width={96} height={124} className="h-28 w-auto sm:h-32" />
        <p className="aw-serif flex items-center gap-4 text-lg text-white/80">
          <span>{BRAND.legalName}</span>
          <span data-loader-count dir="ltr" className="text-[var(--aw-gold)]">000</span>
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
      className="fixed inset-x-0 top-0 z-[80] h-[3px] origin-right bg-gradient-to-l from-[var(--aw-gold)] via-[#e8b84b] to-[var(--aw-blue)]"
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
        className="aw-cursor-ring pointer-events-none fixed left-0 top-0 z-[100] hidden size-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--aw-gold)]"
      />
      <div
        data-cursor-dot
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[100] hidden size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--aw-gold)]"
      />
    </>
  );
}

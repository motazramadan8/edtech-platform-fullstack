/** Page-level FX chrome: intro loader, scroll progress bar and custom cursor. Driven by initLandingFx. */
import { BRAND } from "@client/brand";
import { useLanding } from "../primitives";

export function Loader() {
  const { label } = useLanding();
  return (
    <div data-loader aria-hidden="true" className="fixed inset-0 z-[90] grid place-items-center bg-[var(--sl-deep)]">
      <div className="flex flex-col items-center gap-6">
        <img data-loader-mark src={BRAND.assets.iconmark} alt="" className="h-28 w-auto max-w-[10rem] object-contain sm:h-32" />
        <p className="sl-display flex items-center gap-4 text-lg text-white/80">
          <span>{label}</span>
          <span data-loader-count dir="ltr" className="text-[var(--sl-accent)]">000</span>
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
      className="sl-progress fixed inset-x-0 top-0 z-[80] h-[3px] origin-left rtl:origin-right bg-[var(--sl-accent)]"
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
        className="sl-cursor-ring pointer-events-none fixed left-0 top-0 z-[100] hidden size-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--sl-accent)]"
      />
      <div
        data-cursor-dot
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[100] hidden size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--sl-accent)]"
      />
    </>
  );
}

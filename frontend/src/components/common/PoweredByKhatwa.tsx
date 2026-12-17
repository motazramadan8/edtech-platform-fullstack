import { useLayoutEffect, useRef } from "react";
import {
  KHATWA_SIGNATURE_ENABLED,
  KHATWA_SIGNATURE_VARIANT,
  KHATWA_SITE_LIVE,
  KHATWA_SITE_URL,
  type KhatwaSignatureVariant,
} from "@/constants/khatwa";
import { backdropOf, contrastRatio, over, type Rgba } from "@/lib/contrast";

// Khatwa brand v1 (owner approved 17 Dec 18:45; wt/design-audit/brand-v1): the client footer signature is ALWAYS
// monochrome, never Khatwa blue or any accent. The wordmark is white on a dark footer and carbon on a light one,
// whichever contrasts more with the footer as measured (data-tone, set here, never by React, so a re-render cannot
// undo it). A footer that cannot be measured (a gradient or image) leaves the footer's own text colour.
const WHITE: Rgba = [1, 1, 1, 1];
const CARBON: Rgba = [16 / 255, 18 / 255, 23 / 255, 1]; // brand-tokens.json "carbon" #101217
const REST_OPACITY = 0.8;
// the Captain footer fades its background on a theme switch (Footer.tsx, 0.4 s): measure again after it
const THEME_FADE_MS = 450;

// the brand-v1 wordmark (khatwa-wordmark-white.svg / -carbon.svg: one path, the same in both), drawn in currentColor
const WORDMARK_PATH =
  "M0 0H18.7597V71.6279L0 89.5349V0ZM0 96.3566L62.2481 40.0775H89.5349L44.3411 83.5659H53.7209L89.5349 123.643H63.9535L34.1085 92.093L0 123.643V96.3566ZM92.093 14.4961L110 0V53.7209C118.527 43.4884 128.76 39.2248 140.698 39.2248C158.605 39.2248 170.543 52.8682 170.543 71.6279V122.791H152.636V73.3333C152.636 61.3953 144.961 56.2791 134.729 56.2791C120.233 56.2791 110 66.5116 110 80.155V122.791H92.093V14.4961ZM220 38.3721C231.085 38.3721 240.465 42.6357 247.287 52.0155V40.0775H266.047V122.791H247.287V110.853C240.465 120.233 231.085 124.496 220 124.496C196.124 124.496 177.364 105.736 177.364 81.8605C177.364 57.1318 196.124 38.3721 220 38.3721ZM220.853 55.4264C206.357 55.4264 195.271 66.5116 195.271 81.8605C195.271 96.3566 206.357 107.442 220.853 107.442C235.349 107.442 247.287 96.3566 247.287 81.8605C247.287 66.5116 235.349 55.4264 220.853 55.4264ZM277.132 23.876L294.186 9.37984V40.0775H310.388L318.915 56.2791H294.186V94.6512C294.186 103.178 299.302 106.589 306.977 106.589C312.946 106.589 318.062 104.884 322.326 102.326V121.085C318.062 123.643 311.24 124.496 305.271 124.496C287.364 124.496 277.132 112.558 277.132 94.6512V56.2791H272.016V40.0775H277.132V23.876ZM317.209 40.0775H338.527L359.845 78.4496L349.612 98.062L317.209 40.0775ZM353.876 104.884L393.101 40.0775L416.977 80.155L405.039 97.2093L397.364 84.4186L399.07 71.6279L395.659 72.4806L364.109 123.643L353.876 104.884ZM411.008 104.884L450.233 40.0775H471.55L421.24 123.643L411.008 104.884ZM503.953 38.3721C515.039 38.3721 524.419 42.6357 531.24 52.0155V40.0775H550V122.791H531.24V110.853C524.419 120.233 515.039 124.496 503.953 124.496C480.078 124.496 461.318 105.736 461.318 81.8605C461.318 57.1318 480.078 38.3721 503.953 38.3721ZM504.806 55.4264C490.31 55.4264 480.078 66.5116 480.078 81.8605C480.078 96.3566 490.31 107.442 504.806 107.442C519.302 107.442 531.24 96.3566 531.24 81.8605C531.24 66.5116 519.302 55.4264 504.806 55.4264Z";

function Wordmark() {
  return (
    <svg role="img" aria-label="Khatwa" className="khatwa-signature-wordmark-svg" viewBox="0 0 550 125" fill="currentColor">
      <path d={WORDMARK_PATH} />
    </svg>
  );
}

/** "light" (white ink) or "dark" (carbon ink): whichever, as shown at rest, contrasts more with the footer behind
 *  the signature; null when the footer cannot be measured. */
function toneFor(root: Element): "light" | "dark" | null {
  const backdrop = backdropOf(root);
  if (!backdrop) return null;
  const shown = (ink: Rgba) => over([ink[0], ink[1], ink[2], REST_OPACITY], backdrop);
  return contrastRatio(shown(WHITE), backdrop) >= contrastRatio(shown(CARBON), backdrop) ? "light" : "dark";
}

function previewVariant(): KhatwaSignatureVariant | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search).get("khatwaSig");
  if (q === "mono-pill" || q === "pill") return "pill";
  if (q === "mono-text" || q === "text") return "text";
  return null;
}

type PoweredByKhatwaProps = { variant?: KhatwaSignatureVariant };

export function PoweredByKhatwa(props: PoweredByKhatwaProps) {
  const preview = previewVariant();
  if (!KHATWA_SIGNATURE_ENABLED && !preview) return null;
  return <Signature variant={preview ?? props.variant ?? KHATWA_SIGNATURE_VARIANT} />;
}

function Signature({ variant: shape }: { variant: KhatwaSignatureVariant }) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const tone = toneFor(root);
      if (tone) root.setAttribute("data-tone", tone);
      else root.removeAttribute("data-tone");
    };
    measure();
    const onTheme = () => {
      measure();
      clearTimeout(timer);
      timer = setTimeout(measure, THEME_FADE_MS);
    };
    const watch = new MutationObserver(onTheme);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    return () => {
      watch.disconnect();
      clearTimeout(timer);
    };
  }, [shape]);

  const props = {
    className: `khatwa-signature khatwa-signature-${shape}`,
    dir: "ltr",
    lang: "en",
    children: (
      <>
        <span className="khatwa-signature-label">Powered by</span>{" "}
        <span className="khatwa-signature-wordmark">
          <Wordmark />
        </span>
        {shape === "pill" && KHATWA_SITE_LIVE && <span aria-hidden="true" className="khatwa-signature-arrow">↗</span>}
      </>
    ),
  };

  return KHATWA_SITE_LIVE ? (
    <a {...props} ref={ref as React.Ref<HTMLAnchorElement>} href={KHATWA_SITE_URL} target="_blank" rel="noopener" />
  ) : (
    <p {...props} ref={ref as React.Ref<HTMLParagraphElement>} />
  );
}

import { useLayoutEffect, useRef } from "react";
import {
  KHATWA_SIGNATURE_ENABLED,
  KHATWA_SIGNATURE_VARIANT,
  KHATWA_SITE_LIVE,
  KHATWA_SITE_URL,
  type KhatwaSignatureVariant,
} from "@/constants/khatwa";
import { useClientConfigQuery } from "@/services/configApi";
import { backdropOf, contrastRatio, over, parseCssColor } from "@/lib/contrast";

// The signature carries no colour of its own (index.css, .khatwa-signature): the mark and "Khatwa" take the
// client's accent, "Powered by" the footer's text colour. If the accent fails AA on the footer, both take the
// footer's text colour instead (owner 17 Dec 08:43).
const AA = 4.5;
const REST_OPACITY = 0.8;
// (the attribute is set here, never by React, so a re-render cannot undo it)
// the Captain footer fades its background on a theme switch (Footer.tsx, 0.4 s): measure again after it
const THEME_FADE_MS = 450;

function KhatwaMark() {
  return (
    <svg aria-hidden="true" className="khatwa-signature-mark shrink-0" viewBox="0 0 220 220" fill="currentColor">
      <path d="M6.875 31.625C6.875 14.2083 15.5833 5.5 33 5.5H78.375C82.9583 5.5 85.25 7.79167 85.25 12.375V67.375L140.938 13.0625C146.438 8.02083 152.854 5.5 160.188 5.5H211.062C216.562 5.5 217.25 8.02083 213.125 13.0625L138.188 96.9375C115.271 97.3958 95.1042 104.958 77.6875 119.625C56.6042 136.583 33 162.708 6.875 198V31.625Z" />
      <path d="M22 191.813C22 182.646 26.5833 178.063 35.75 178.063L103.812 183.563V209.688H22V191.813ZM61.1875 154C61.1875 144.375 65.7708 140.479 74.9375 142.313L152.625 151.938V177.375L61.1875 168.438V154ZM101.75 114.125C101.75 104.5 106.562 101.063 116.188 103.813L192.5 119.625V145.063L101.75 129.938V114.125Z" />
      <path d="M103.812 183.562C103.812 175.771 107.25 171.875 114.125 171.875L145.75 173.938V209.688H103.812V183.562Z" />
      <path d="M152.625 150.562C152.625 144.146 156.062 140.938 162.938 140.938H192.5V191.812C192.5 203.729 186.542 209.688 174.625 209.688H152.625V150.562Z" />
    </svg>
  );
}

/** True when the client's accent, as the signature shows it at rest, fails AA on the footer behind it.
 *  Fails safe: an accent or footer that cannot be measured counts as failing (footer text colour is used). */
function accentFailsAA(root: HTMLElement): boolean {
  const word = root.querySelector(".khatwa-signature-wordmark");
  if (!word) return false;
  const accent = parseCssColor(getComputedStyle(word).color);
  const backdrop = backdropOf(root);
  if (!accent || !backdrop) return true;
  const shown = over([accent[0], accent[1], accent[2], accent[3] * REST_OPACITY], backdrop);
  return contrastRatio(shown, backdrop) < AA;
}

function previewVariant(): KhatwaSignatureVariant | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search).get("khatwaSig");
  if (q === "mono-pill" || q === "pill") return "pill";
  if (q === "mono-text" || q === "text") return "text";
  return null;
}

type PoweredByKhatwaProps = { variant?: KhatwaSignatureVariant };

/**
 * The per-client switch (the signed features file -> `powered_by_khatwa` on GET /api/client-config/, public).
 * Only the server's literal `false` hides the signature. While the config has not answered and nothing is cached
 * the signature is NOT drawn, so a client that hides it never sees it flash in and out; a client that shows it
 * gets it one request later (the landing already waits on this query for its flags, and RTK Query keeps the answer
 * for an hour, so later footers are instant). A failed or unavailable config (no answer after the query's retries)
 * shows it: the default is ON.
 */
function ServerGated({ variant }: { variant: KhatwaSignatureVariant }) {
  const { data, isError } = useClientConfigQuery();
  if (data ? data.powered_by_khatwa === false : !isError) return null;
  return <Signature variant={variant} />;
}

export function PoweredByKhatwa(props: PoweredByKhatwaProps) {
  const preview = previewVariant();
  if (preview) return <Signature variant={preview} />;
  if (!KHATWA_SIGNATURE_ENABLED) return null;
  return <ServerGated variant={props.variant ?? KHATWA_SIGNATURE_VARIANT} />;
}

function Signature({ variant: shape }: { variant: KhatwaSignatureVariant }) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      // measure the accent itself, not the fallback a previous measurement may have switched to
      root.removeAttribute("data-contrast");
      if (accentFailsAA(root)) root.setAttribute("data-contrast", "low");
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
        <KhatwaMark />
        <span className="inline-flex items-baseline gap-1.5">
          <span className="khatwa-signature-label">Powered by</span>{" "}
          <span className="khatwa-signature-wordmark">Khatwa</span>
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

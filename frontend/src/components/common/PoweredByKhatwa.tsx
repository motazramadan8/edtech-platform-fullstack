import { useId } from "react";
import {
  KHATWA_SIGNATURE_VARIANT,
  KHATWA_SITE_LIVE,
  KHATWA_SITE_URL,
  type KhatwaSignatureVariant,
} from "@/constants/khatwa";

function KhatwaMark() {
  const id = useId();
  return (
    <svg aria-hidden="true" className="khatwa-signature-mark shrink-0" viewBox="0 0 220 220">
      <defs>
        <linearGradient id={`${id}-steps`} x1="22" y1="102.896" x2="118.083" y2="256.298" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--khatwa-mark-start)" />
          <stop offset="1" stopColor="var(--khatwa-mark-end)" />
        </linearGradient>
        <linearGradient id={`${id}-tip`} x1="152.625" y1="140.938" x2="212.3" y2="175.549" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--khatwa-mark-start)" />
          <stop offset="1" stopColor="var(--khatwa-mark-end)" />
        </linearGradient>
      </defs>
      <path d="M6.875 31.625C6.875 14.2083 15.5833 5.5 33 5.5H78.375C82.9583 5.5 85.25 7.79167 85.25 12.375V67.375L140.938 13.0625C146.438 8.02083 152.854 5.5 160.188 5.5H211.062C216.562 5.5 217.25 8.02083 213.125 13.0625L138.188 96.9375C115.271 97.3958 95.1042 104.958 77.6875 119.625C56.6042 136.583 33 162.708 6.875 198V31.625Z" fill="var(--khatwa-mark-start)" />
      <path d="M22 191.813C22 182.646 26.5833 178.063 35.75 178.063L103.812 183.563V209.688H22V191.813ZM61.1875 154C61.1875 144.375 65.7708 140.479 74.9375 142.313L152.625 151.938V177.375L61.1875 168.438V154ZM101.75 114.125C101.75 104.5 106.562 101.063 116.188 103.813L192.5 119.625V145.063L101.75 129.938V114.125Z" fill={`url(#${id}-steps)`} />
      <path d="M103.812 183.562C103.812 175.771 107.25 171.875 114.125 171.875L145.75 173.938V209.688H103.812V183.562Z" fill="var(--khatwa-mark-start)" />
      <path d="M152.625 150.562C152.625 144.146 156.062 140.938 162.938 140.938H192.5V191.812C192.5 203.729 186.542 209.688 174.625 209.688H152.625V150.562Z" fill={`url(#${id}-tip)`} />
    </svg>
  );
}

type PoweredByKhatwaProps = {
  tone?: "onDark" | "onLight";
  variant?: KhatwaSignatureVariant;
};

export function PoweredByKhatwa({
  tone = "onDark",
  variant = KHATWA_SIGNATURE_VARIANT,
}: PoweredByKhatwaProps) {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const preview = new URLSearchParams(window.location.search).get("khatwaSig");
    if (preview === "pill" || preview === "text") variant = preview;
  }

  const isPill = variant === "pill";
  const mark = <KhatwaMark />;
  const props = {
    className: `khatwa-signature khatwa-signature-${variant}`,
    "data-tone": tone,
    dir: "ltr",
    lang: "en",
    children: (
      <>
        {isPill ? <span className="khatwa-signature-tile">{mark}</span> : mark}
        <span className="inline-flex items-baseline gap-1.5">
          <span className="khatwa-signature-label">Powered by</span>{" "}
          <span className="khatwa-signature-wordmark">Khatwa</span>
        </span>
        {isPill && KHATWA_SITE_LIVE && <span aria-hidden="true" className="khatwa-signature-arrow">↗</span>}
      </>
    ),
  };

  return KHATWA_SITE_LIVE ? (
    <a {...props} href={KHATWA_SITE_URL} target="_blank" rel="noopener" />
  ) : (
    <p {...props} />
  );
}

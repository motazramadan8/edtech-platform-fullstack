import { useId } from "react";
import { KHATWA_SITE_LIVE, KHATWA_SITE_URL } from "@/constants/khatwa";

export function PoweredByKhatwa({ tone = "onDark" }: { tone?: "onDark" | "onLight" }) {
  const id = useId();
  const onDark = tone === "onDark";
  const light = "var(--khatwa-indigo-light)";
  const gradientEnd = onDark ? "white" : "var(--khatwa-indigo-gradient)";
  const className = `mx-auto mt-2 mb-3 flex w-fit items-center gap-1.5 rounded-sm text-xs sm:text-sm ${onDark ? "text-white/70" : "text-[var(--khatwa-indigo-mark)]"}`;
  const content = (
    <>
      <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 220 220" fill="none">
        <defs>
          <linearGradient id={`${id}-steps`} x1="22" y1="102.896" x2="118.083" y2="256.298" gradientUnits="userSpaceOnUse">
            <stop stopColor={light} />
            <stop offset="1" stopColor={gradientEnd} />
          </linearGradient>
          <linearGradient id={`${id}-tip`} x1="152.625" y1="140.938" x2="212.3" y2="175.549" gradientUnits="userSpaceOnUse">
            <stop stopColor={light} />
            <stop offset="1" stopColor={gradientEnd} />
          </linearGradient>
        </defs>
        <path d="M6.875 31.625C6.875 14.2083 15.5833 5.5 33 5.5H78.375C82.9583 5.5 85.25 7.79167 85.25 12.375V67.375L140.938 13.0625C146.438 8.02083 152.854 5.5 160.188 5.5H211.062C216.562 5.5 217.25 8.02083 213.125 13.0625L138.188 96.9375C115.271 97.3958 95.1042 104.958 77.6875 119.625C56.6042 136.583 33 162.708 6.875 198V31.625Z" fill={onDark ? light : "var(--khatwa-indigo-mark)"} />
        <path d="M22 191.813C22 182.646 26.5833 178.063 35.75 178.063L103.812 183.563V209.688H22V191.813ZM61.1875 154C61.1875 144.375 65.7708 140.479 74.9375 142.313L152.625 151.938V177.375L61.1875 168.438V154ZM101.75 114.125C101.75 104.5 106.562 101.063 116.188 103.813L192.5 119.625V145.063L101.75 129.938V114.125Z" fill={`url(#${id}-steps)`} />
        <path d="M103.812 183.562C103.812 175.771 107.25 171.875 114.125 171.875L145.75 173.938V209.688H103.812V183.562Z" fill={light} />
        <path d="M152.625 150.562C152.625 144.146 156.062 140.938 162.938 140.938H192.5V191.812C192.5 203.729 186.542 209.688 174.625 209.688H152.625V150.562Z" fill={`url(#${id}-tip)`} />
      </svg>
      <span>Powered by{" "}<span className={`font-semibold ${onDark ? "text-white" : ""}`}>Khatwa</span></span>
    </>
  );

  return KHATWA_SITE_LIVE ? (
    <a
      href={KHATWA_SITE_URL}
      target="_blank"
      rel="noopener"
      dir="ltr"
      lang="en"
      className={`${className} focus-visible:outline-2 focus-visible:outline-offset-4 ${onDark ? "focus-visible:outline-white" : "focus-visible:outline-[var(--khatwa-indigo)]"}`}
    >
      {content}
    </a>
  ) : (
    <p dir="ltr" lang="en" className={className}>{content}</p>
  );
}

export const KHATWA_SITE_URL = "https://khatwahq.com";
// The owner flips this after buying the domain. Until then, the signature has no link.
export const KHATWA_SITE_LIVE = false;

// The signature waits for the new Khatwa brand (Supervisor 17 Dec 09:35): off, so nothing renders.
// The dev preview (?khatwaSig=mono-text|mono-pill) still shows it.
export const KHATWA_SIGNATURE_ENABLED = false;

// Both shapes are monochrome and take the client's colours (owner 17 Dec 08:43). The owner picks one.
export type KhatwaSignatureVariant = "pill" | "text";
export const KHATWA_SIGNATURE_VARIANT: KhatwaSignatureVariant = "pill";

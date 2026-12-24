export const KHATWA_SITE_URL = "https://khatwahq.com";
// The owner flips this after buying the domain. Until then, the signature has no link.
export const KHATWA_SITE_LIVE = false;

// The signature shows by default (owner decision, 24 Dec): the per-client control is the signed features key
// `powered_by_khatwa` (GET /api/client-config/), read by lib/khatwaSwitch.ts. This constant stays as the global
// kill switch for a release that must hide it everywhere. The dev preview (?khatwaSig=mono-text|mono-pill) shows
// the landing signature whatever the two say.
export const KHATWA_SIGNATURE_ENABLED = true;

// Both shapes are monochrome and take the client's colours (owner 17 Dec 08:43). The owner picks one.
export type KhatwaSignatureVariant = "pill" | "text";
export const KHATWA_SIGNATURE_VARIANT: KhatwaSignatureVariant = "pill";

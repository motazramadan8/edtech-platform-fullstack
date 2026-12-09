/**
 * Service paused (backend core.suspension; design P2 §3.3, §4): what the staff dashboard reads.
 *
 * - `useSuspension()`: `suspended` and the support link from features-state, polled once a minute and on focus.
 * - `useReadOnly()`: true while paused, for screens that choose to disable their main "create" buttons. v1 does
 *   not disable any button: the server refuses every write with an Arabic `detail` the forms already show, and
 *   the banner is highlighted (store/index.ts).
 * - The support link is a join credential: it is accepted only when it passes the same allow-list as the server
 *   (core.suspension.SUPPORT_WHATSAPP), and opened in a new tab with rel="noopener noreferrer".
 */
import { useEffect } from "react";
import { currentLanguage } from "@/i18n";
import { FEATURES_STATE_POLL_MS, useFeaturesStateQuery } from "@/services/featuresStateApi";

/** The platform vendor (not a client): its support team runs the WhatsApp group. Not translated text. */
export const PLATFORM_VENDOR = { en: "Khatwa", ar: "خطوة" } as const;

export function vendorName(): string {
  return PLATFORM_VENDOR[currentLanguage()];
}

/** The server's rule, copied (core.suspension.SUPPORT_WHATSAPP): exact scheme and host, no user, port, query or fragment. */
const SUPPORT_WHATSAPP = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{20,24}$/;
const SUPPORT_WHATSAPP_MAX = 64;

/** The link when it passes the allow-list, else null (then the banner is text only). */
export function safeSupportLink(url: unknown): string | null {
  return typeof url === "string" && url.length <= SUPPORT_WHATSAPP_MAX && SUPPORT_WHATSAPP.test(url) ? url : null;
}

export function useSuspension(): { suspended: boolean; supportLink: string | null } {
  const { data, refetch } = useFeaturesStateQuery(undefined, { pollingInterval: FEATURES_STATE_POLL_MS });
  useEffect(() => {
    const onFocus = () => { void refetch(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);
  return { suspended: data?.suspended === true, supportLink: safeSupportLink(data?.support_whatsapp_url) };
}

/** True while the service is paused: the server refuses every write (a screen may disable its "create" button). */
export function useReadOnly(): boolean {
  return useSuspension().suspended;
}

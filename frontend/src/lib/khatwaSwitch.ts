import type { KhatwaSignatureVariant } from "@/constants/khatwa";
import { useClientConfigQuery } from "@/services/configApi";

/**
 * The per-client "Powered by Khatwa" switch (signed features key `powered_by_khatwa`, GET /api/client-config/).
 * Only the server's literal `false` hides it. Nothing is shown while the config has not answered and nothing is
 * cached (no flash for a client that hides it); a failed request or an older server without the key shows it.
 */
export function useShowKhatwa(): boolean {
  const { data, isError } = useClientConfigQuery();
  return data ? data.powered_by_khatwa !== false : isError;
}

/** Dev only: `?khatwaSig=mono-pill|mono-text` forces the signature on, whatever the switches say. */
export function previewVariant(): KhatwaSignatureVariant | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search).get("khatwaSig");
  if (q === "mono-pill" || q === "pill") return "pill";
  if (q === "mono-text" || q === "text") return "text";
  return null;
}

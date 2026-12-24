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

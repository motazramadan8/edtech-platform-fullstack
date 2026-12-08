import { vi } from "vitest";

/**
 * Replace every RTK Query hook a module exports with a plain stub (no store, no network), keeping its other
 * exports. Queries answer `data[hookName]`; mutations return `mutations[hookName]` (or a no-op).
 * Use inside vi.mock: vi.mock("@/services/x", async (orig) => stubHooks(await orig(), h.data, h.mutations)).
 */
export function stubHooks(
  real: Record<string, unknown>,
  data: Record<string, unknown>,
  mutations: Record<string, unknown> = {},
): Record<string, unknown> {
  const done = () => ({ unwrap: async () => ({}) });
  return Object.fromEntries(Object.entries(real).map(([name, value]) => {
    if (!/^use[A-Z]\w*(Query|Mutation)$/.test(name)) return [name, value];
    if (name.endsWith("Mutation")) return [name, () => [mutations[name] ?? vi.fn(done), { isLoading: false, reset: () => {} }]];
    if (name.startsWith("useLazy")) return [name, () => [vi.fn(done), {}]];
    return [name, () => ({ data: data[name], isLoading: false, isFetching: false, isError: false })];
  }));
}

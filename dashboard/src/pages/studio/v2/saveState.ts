import { useContext, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";

/** The studio's own writes (studioApi): chapters, questions placed in the video, the recorded video length. */
const STUDIO_WRITES: ReadonlySet<string> = new Set([
  "saveStudioChapters", "createStudioCheckpoint", "updateStudioCheckpoint", "deleteStudioCheckpoint", "recordDuration",
]);

export type SaveState = "saved" | "saving" | "failed";

interface MutationEntry { endpointName?: string; status?: string; startedTimeStamp?: number }

/**
 * The header's save status, read from the studio mutations already in the store (no request of its own):
 * "saving" while one runs, "failed" when the latest one was refused, otherwise "saved".
 */
export function saveState(mutations: Record<string, MutationEntry | undefined> | undefined): SaveState {
  const writes = Object.values(mutations ?? {}).filter((m): m is MutationEntry => !!m && STUDIO_WRITES.has(m.endpointName ?? ""));
  if (writes.some((m) => m.status === "pending")) return "saving";
  const latest = writes.reduce<MutationEntry | null>((a, m) => (!a || (m.startedTimeStamp ?? 0) > (a.startedTimeStamp ?? 0) ? m : a), null);
  return latest?.status === "rejected" ? "failed" : "saved";
}

type WithApi = { api?: { mutations?: Record<string, MutationEntry | undefined> } };
const noSubscribe = () => () => {};

/** Follows the store when there is one (always, in the app); a tree without a store has nothing unsaved. */
export function useSaveState(): SaveState {
  const store = useContext(ReactReduxContext)?.store;
  return useSyncExternalStore(
    store ? store.subscribe : noSubscribe,
    () => (store ? saveState((store.getState() as WithApi).api?.mutations) : "saved"),
  );
}

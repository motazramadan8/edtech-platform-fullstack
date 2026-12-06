import { useContext, useEffect, useRef, useState } from "react";
import { ReactReduxContext } from "react-redux";

/**
 * The studio's own writes (studioApi): chapters, questions placed in the video, publishing. The recorded video
 * length is a background write nobody made by hand, so it never shows here. A question's text and choices are
 * saved in the side panel, which shows its own result.
 */
const STUDIO_WRITES: ReadonlySet<string> = new Set([
  "saveStudioChapters", "createStudioCheckpoint", "updateStudioCheckpoint", "deleteStudioCheckpoint", "publishStudioLecture",
]);

export type SaveState = "saved" | "saving" | "failed";

interface MutationEntry { endpointName?: string; status?: string; startedTimeStamp?: number; fulfilledTimeStamp?: number }
type Mutations = Record<string, MutationEntry | undefined> | undefined;

/** the newest settled write seen so far, remembered by the header: RTK Query drops a mutation's entry when the
 *  editor that made it closes, and a refused save must not turn back into "saved" then */
export interface LastWrite { at: number; failed: boolean }

const writesOf = (mutations: Mutations) =>
  Object.values(mutations ?? {}).filter((m): m is MutationEntry => !!m && STUDIO_WRITES.has(m.endpointName ?? ""));

/** Save status and the newest settled write, from the store's mutations and the one remembered before. */
export function nextSaveState(mutations: Mutations, last: LastWrite | null): { state: SaveState; last: LastWrite | null } {
  const writes = writesOf(mutations);
  let newest = last;
  for (const m of writes) {
    if (m.status !== "fulfilled" && m.status !== "rejected") continue;
    const at = m.fulfilledTimeStamp ?? m.startedTimeStamp ?? 0;
    if (!newest || at > newest.at) newest = { at, failed: m.status === "rejected" };
  }
  const state: SaveState = writes.some((m) => m.status === "pending") ? "saving" : newest?.failed ? "failed" : "saved";
  return { state, last: newest };
}

/**
 * The header's save status, read from the studio mutations already in the store (no request of its own):
 * "saving" while one runs, "failed" when the latest one was refused, otherwise "saved".
 */
export function saveState(mutations: Mutations): SaveState {
  return nextSaveState(mutations, null).state;
}

type WithApi = { api?: { mutations?: Mutations } };

/** Follows the store when there is one (always, in the app); a tree without a store has nothing unsaved. */
export function useSaveState(): SaveState {
  const store = useContext(ReactReduxContext)?.store;
  const last = useRef<LastWrite | null>(null);
  const read = () => (store ? nextSaveState((store.getState() as WithApi).api?.mutations, null).state : "saved");
  const [state, setState] = useState<SaveState>(read);
  useEffect(() => {
    if (!store) return;
    const tick = () => {
      const next = nextSaveState((store.getState() as WithApi).api?.mutations, last.current);
      last.current = next.last;
      setState(next.state);
    };
    tick();
    return store.subscribe(tick);
  }, [store]);
  return state;
}

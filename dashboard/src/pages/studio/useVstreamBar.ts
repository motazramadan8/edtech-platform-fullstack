import { useEffect, useRef, useState } from "react";

/** VStream's bar hides 2 s after the last mouse move, and at once when the mouse leaves its frame. */
export const BAR_REST_MS = 2000;
/** a mouse that moves meets the layer well within this */
export const BAR_ANSWER_MS = 200;

type Phase = "shown" | "asking" | "hidden";
type Place = { clientX: number; clientY: number };

/**
 * Is VStream's bar on the screen? Their frame sends no message about it, and a mouse over it sends this page no move.
 * So a clear layer (`watch`) asks from time to time: 2 s after the last known move it lies over the picture, never over
 * the bar and its settings menu. A mouse that moves meets it at once: it goes away, and the next move is theirs again.
 * No move: the mouse rests, their bar goes, and what we draw in it goes too, until the first move on the layer.
 * A mouse on the bar itself looks the same as one at rest; their own button is then seen under ours, which still takes
 * the press. Without a mouse (`asks` false: a touch screen) nothing is asked and it counts as shown.
 */
export function useVstreamBar(playing: boolean, asks = window.matchMedia?.("(hover: hover)").matches ?? false) {
  const [phase, setPhase] = useState<Phase>("shown");
  const [moves, setMoves] = useState(0);
  const place = useRef("");
  const running = playing && asks;

  const show = () => { setPhase("shown"); setMoves((n) => n + 1); };
  useEffect(() => {
    if (!running) return;
    const ask = window.setTimeout(() => setPhase((p) => (p === "hidden" ? p : "asking")), BAR_REST_MS);
    const rest = window.setTimeout(() => setPhase("hidden"), BAR_REST_MS + BAR_ANSWER_MS);
    return () => { window.clearTimeout(ask); window.clearTimeout(rest); setPhase("shown"); };
  }, [running, moves]);

  const at = (e: Place) => `${e.clientX},${e.clientY}`;
  return {
    shown: !running || phase !== "hidden",
    /** the box around the frame */
    box: {
      onMouseEnter: () => { if (running) show(); },
      onMouseLeave: () => { if (running) setPhase("hidden"); },
    },
    /** the layer over the picture; null while the mouse is theirs */
    watch: !running || phase === "shown" ? null : {
      // a layer that appears under the mouse is told where this page last saw it: that is no move
      onMouseOver: (e: Place) => { place.current = at(e); },
      onMouseMove: (e: Place) => { if (at(e) !== place.current) show(); },
    },
  };
}

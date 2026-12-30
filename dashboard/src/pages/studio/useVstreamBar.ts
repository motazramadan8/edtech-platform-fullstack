import { useEffect, useRef, useState } from "react";

/** VStream's bar hides 2 s after the last mouse move, and at once when the mouse leaves its frame. */
export const BAR_REST_MS = 2000;
/** a mouse that moves meets the layer well within this */
export const BAR_ANSWER_MS = 200;

type Phase = "shown" | "asking" | "hidden";
type Place = { clientX: number; clientY: number };
type OnStrip = Place & { currentTarget: Element };

/** what the layer leaves free at the bottom right: the bar's settings menu, its largest pages included */
const CORNER = { width: 360, height: 340 };
/** the strip's width; the clip paths of the two layers hold these numbers too */
const STRIP = 40;
/** a mouse not heard of on the strip for this long has left it: their frame gets its moves, and nothing says so here */
const CROSSING_MS = 150;

/** Does a mouse that went from `a` to `b` on the strip go towards the bar and its menu? */
function towardsBar(a: Place, b: Place, box: DOMRect): boolean {
  const besideTheCorner = box.right - b.clientX <= CORNER.width + STRIP && box.bottom - b.clientY <= CORNER.height;
  return besideTheCorner ? b.clientX >= a.clientX : b.clientY >= a.clientY;
}

/**
 * Is VStream's bar on the screen? Their frame sends no message about it, and a mouse over it sends this page no move.
 * So a clear layer (`watch`) asks from time to time: 2 s after the last known move it lies over the picture, never over
 * the bar and its settings menu. A mouse that moves meets it at once: it goes away, and the next move is theirs again.
 * No move: the mouse rests, their bar goes, and what we draw in it goes too, until the first move on the layer.
 * A mouse on the bar or in its menu would look the same as one at rest. So a narrow strip around them (`edge`) is always
 * there, and tells which way the mouse crossed it: towards the bar, nothing goes until it comes back or leaves.
 * Without a mouse (`asks` false: a touch screen) nothing is asked and it counts as shown.
 */
export function useVstreamBar(playing: boolean, asks = window.matchMedia?.("(hover: hover)").matches ?? false) {
  const [phase, setPhase] = useState<Phase>("shown");
  const [moves, setMoves] = useState(0);
  const place = useRef("");
  const onBar = useRef(false);
  const lastOnStrip = useRef<Place & { at: number } | null>(null);
  const running = playing && asks;

  const show = () => { setPhase("shown"); setMoves((n) => n + 1); };
  useEffect(() => {
    if (!running) return;
    const ask = window.setTimeout(() => setPhase((p) => (p === "hidden" ? p : "asking")), BAR_REST_MS);
    const rest = window.setTimeout(() => { if (!onBar.current) setPhase("hidden"); }, BAR_REST_MS + BAR_ANSWER_MS);
    return () => { window.clearTimeout(ask); window.clearTimeout(rest); setPhase("shown"); };
  }, [running, moves]);

  const at = (e: Place) => `${e.clientX},${e.clientY}`;
  return {
    shown: !running || phase !== "hidden",
    /** the box around the frame */
    box: {
      onMouseEnter: () => { if (running) show(); },
      onMouseLeave: () => { onBar.current = false; if (running) setPhase("hidden"); },
    },
    /** our own button in the bar */
    button: { onMouseMove: () => { onBar.current = true; } },
    /** the strip around the bar and the menu's corner; null without a mouse */
    edge: !asks ? null : {
      onMouseMove: (e: OnStrip) => {
        const now = Date.now();
        const last = lastOnStrip.current;
        const from = last && now - last.at < CROSSING_MS ? last : e;
        lastOnStrip.current = { clientX: e.clientX, clientY: e.clientY, at: now };
        onBar.current = towardsBar(from, e, e.currentTarget.getBoundingClientRect());
        if (running) show();
      },
    },
    /** the layer over the picture; null while the mouse is theirs */
    watch: !running || phase === "shown" ? null : {
      // a layer that appears under the mouse is told where this page last saw it: that is no move
      onMouseOver: (e: Place) => { place.current = at(e); },
      onMouseMove: (e: Place) => { if (at(e) !== place.current) { onBar.current = false; show(); } },
    },
  };
}

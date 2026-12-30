import { useEffect, useRef, useState } from "react";

/** VStream's bar hides 2 s after the last mouse move, and at once when the mouse leaves its frame. */
export const BAR_REST_MS = 2000;
/** a mouse that moves meets the layer well within this */
export const BAR_ANSWER_MS = 200;

type Phase = "shown" | "asking" | "hidden";
type Place = { clientX: number; clientY: number };
type OnStrip = Place & { currentTarget: Element; movementX: number; movementY: number };

/** what the two layers leave free: the bar with its whole seek slider, and at the right the corner of its settings menu,
 * the largest pages included. The clip paths of the layers hold these numbers too. */
const BAR = 72;
const CORNER = { width: 360, height: 340 };
const STRIP = 40;
/** a mouse that will be off the strip after this many steps like its last one counts as gone to the bar */
const STEPS_AHEAD = 4;
/** our button looks hovered for this long after the last move on it */
const HOVER_MS = 1200;
/** a mouse not heard of on the strip for this long has left it: their frame gets its moves, and nothing says so here */
const CROSSING_MS = 150;

/** Is a mouse at this place of the strip, whose last step was `x`, `y`, about to reach the bar or its menu? */
function goesToTheBar(e: Place, step: { x: number; y: number }, box: DOMRect): boolean {
  const right = box.right - e.clientX;
  const bottom = box.bottom - e.clientY;
  const besideTheCorner = right > CORNER.width && right <= CORNER.width + STRIP && bottom <= CORNER.height;
  const [left, towards] = besideTheCorner ? [right - CORNER.width, step.x]
    : [bottom - (right <= CORNER.width + STRIP ? CORNER.height : BAR), step.y];
  return towards > 0 && left <= towards * STEPS_AHEAD;
}

/**
 * Is VStream's bar on the screen? Their frame sends no message about it, and a mouse over it sends this page no move.
 * So a clear layer (`watch`) asks from time to time: 2 s after the last known move it lies over the picture, never over
 * the bar and its settings menu. A mouse that moves meets it at once: it goes away, and the next move is theirs again.
 * No move: the mouse rests, their bar goes, and what we draw in it goes too, until the first move on the layer.
 * A mouse on the bar or in its menu would look the same as one at rest. So while the video plays a narrow strip around
 * them (`edge`) tells whether the mouse went there: then nothing goes until it comes back or leaves.
 * Without a mouse (`asks` false: a touch screen) nothing is asked and it counts as shown.
 */
export function useVstreamBar(playing: boolean, asks = window.matchMedia?.("(hover: hover)").matches ?? false) {
  const [phase, setPhase] = useState<Phase>("shown");
  const [moves, setMoves] = useState(0);
  const place = useRef("");
  const onBar = useRef(false);
  const lastOnStrip = useRef<Place & { at: number } | null>(null);
  const [hovered, setHovered] = useState(false);
  const hoverEnds = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hoverEnds.current), []);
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
    /** Our own button in the bar. A mouse that goes from it into their frame is never reported as gone (so no CSS
     *  `:hover`, which would stay): the look ends by itself. */
    hovered,
    button: {
      onMouseMove: () => {
        onBar.current = true;
        if (!asks) return;
        setHovered(true);
        window.clearTimeout(hoverEnds.current);
        hoverEnds.current = window.setTimeout(() => setHovered(false), HOVER_MS);
      },
      onMouseLeave: () => { window.clearTimeout(hoverEnds.current); setHovered(false); },
    },
    /** the strip around the bar and the menu's corner; null while paused, when their own buttons may lie there */
    edge: !running ? null : {
      onMouseMove: (e: OnStrip) => {
        const now = Date.now();
        const last = lastOnStrip.current;
        // the first event of a crossing has no place before it here: the browser knows the step
        const step = last && now - last.at < CROSSING_MS
          ? { x: e.clientX - last.clientX, y: e.clientY - last.clientY } : { x: e.movementX || 0, y: e.movementY || 0 };
        lastOnStrip.current = { clientX: e.clientX, clientY: e.clientY, at: now };
        onBar.current = goesToTheBar(e, step, e.currentTarget.getBoundingClientRect());
        show();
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

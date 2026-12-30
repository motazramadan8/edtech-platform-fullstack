import { useEffect, useRef, useState } from "react";

/** VStream's bar hides 2 s after the last mouse move, and at once when the mouse leaves its frame. */
export const BAR_REST_MS = 2000;
/** a mouse that moves meets the layer well within this */
export const BAR_ANSWER_MS = 200;

type Phase = "shown" | "asking" | "hidden";
type Place = { clientX: number; clientY: number };
type OnLayer = Place & { currentTarget: Element };
type OnStrip = OnLayer & { movementX: number; movementY: number };

/** The bar with its whole seek slider; and, at the right, the corner of its settings menu, the largest pages included.
 * The shapes of the layers (`BAR_SHAPES`) hold these numbers too. */
const BAR = 72;
const CORNER = { width: 360, height: 340 };
const STRIP = 40;
/** a mouse that will be off the strip after this many steps like its last one counts as gone */
const STEPS_AHEAD = 4;
/** our button looks hovered for this long after the last move on it */
const HOVER_MS = 1200;
/** a mouse not heard of on the strip for this long has left it: their frame gets its moves, and nothing says so here */
const CROSSING_MS = 150;

/** Clip paths of the two layers. The bar and the menu's corner are always free: the menu can be open whenever
 * the bar is there (it closes with it), and nobody tells this page. */
export const BAR_SHAPES = {
  strip: "polygon(0 calc(100% - 72px), calc(100% - 360px) calc(100% - 72px), calc(100% - 360px) calc(100% - 340px), 100% calc(100% - 340px), 100% calc(100% - 380px), calc(100% - 400px) calc(100% - 380px), calc(100% - 400px) calc(100% - 112px), 0 calc(100% - 112px))",
  watch: "polygon(0 0, 100% 0, 100% calc(100% - 340px), calc(100% - 360px) calc(100% - 340px), calc(100% - 360px) calc(100% - 72px), 0 calc(100% - 72px))",
};

/** Is this place on the bar or in its menu's corner? */
function isFree(e: Place, box: DOMRect): boolean {
  const bottom = box.bottom - e.clientY;
  return bottom <= BAR || (bottom <= CORNER.height && box.right - e.clientX <= CORNER.width);
}

/** How far the mouse at this place of the strip still is from the bar (or its menu's corner), and its last step that way. */
function toTheBar(e: Place, step: { x: number; y: number }, box: DOMRect): [left: number, step: number] {
  const right = box.right - e.clientX;
  const bottom = box.bottom - e.clientY;
  if (right > CORNER.width && right <= CORNER.width + STRIP && bottom <= CORNER.height) return [right - CORNER.width, step.x];
  return [bottom - (right <= CORNER.width + STRIP ? CORNER.height : BAR), step.y];
}

/**
 * Is VStream's bar on the screen? Their frame sends no message about it, and a mouse over it sends this page no move.
 * So a clear layer (`watch`) asks from time to time: 2 s after the last known move it lies over the picture. A mouse that
 * moves meets it at once: it goes away, and the next move is theirs again. No move: the mouse rests, their bar goes, and
 * what we draw in it goes too, until the first move on the layer. The layer never lies over the bar or its menu's corner, whatever
 * this page believes: it cannot know that the mouse is there when it played from their own button.
 * A mouse on the bar or in its menu would look the same as one at rest. So while the video plays a narrow strip (`edge`)
 * tells whether the mouse went to the bar or its menu's corner: then nothing goes until it comes back or leaves.
 * Without a mouse (`asks` false: a touch screen) nothing is asked and it counts as shown.
 */
export function useVstreamBar(playing: boolean, asks = window.matchMedia?.("(hover: hover)").matches ?? false) {
  const [phase, setPhase] = useState<Phase>("shown");
  const [moves, setMoves] = useState(0);
  const [onBar, setOnBar] = useState(false);
  const [hovered, setHovered] = useState(false);
  const place = useRef("");
  const lastOnStrip = useRef<Place & { at: number; cameFromBar: boolean } | null>(null);
  const hoverEnds = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hoverEnds.current), []);
  const running = playing && asks;

  const show = () => { setPhase("shown"); setMoves((n) => n + 1); };
  const overBar = () => { if (running) { setOnBar(true); show(); } };
  useEffect(() => {
    if (!running) return;
    const ask = window.setTimeout(() => setPhase((p) => (p === "hidden" ? p : "asking")), BAR_REST_MS);
    const rest = onBar ? undefined : window.setTimeout(() => setPhase("hidden"), BAR_REST_MS + BAR_ANSWER_MS);
    return () => { window.clearTimeout(ask); window.clearTimeout(rest); };
  }, [running, moves, onBar]);
  useEffect(() => () => { setOnBar(false); setPhase("shown"); }, [running]);   // nothing is known of a mouse that moved while it was paused

  const at = (e: Place) => `${e.clientX},${e.clientY}`;
  return {
    shown: !running || phase !== "hidden",
    /** the box around the frame */
    box: {
      onMouseEnter: (e: OnLayer) => {
        if (!running) return;
        setOnBar(isFree(e, e.currentTarget.getBoundingClientRect()));   // it may come straight onto the bar, from below or from the side
        show();
      },
      onMouseLeave: () => { setOnBar(false); if (running) setPhase("hidden"); },
    },
    /** Our own button in the bar. A mouse that goes from it into their frame is never reported as gone (so no CSS
     *  `:hover`, which would stay): the look ends by itself. */
    hovered,
    button: {
      onMouseMove: () => {
        if (!asks) return;
        overBar();
        setHovered(true);
        window.clearTimeout(hoverEnds.current);
        hoverEnds.current = window.setTimeout(() => setHovered(false), HOVER_MS);
      },
      onMouseLeave: () => { window.clearTimeout(hoverEnds.current); setHovered(false); },
    },
    /** our spot over their "fill the screen" button: a mouse on it is on the bar */
    cover: { onMouseMove: overBar },
    /** the strip; null without a mouse, and while paused, when their own buttons may lie there */
    edge: !running ? null : {
      style: { clipPath: BAR_SHAPES.strip },
      onMouseMove: (e: OnStrip) => {
        const now = Date.now();
        const last = lastOnStrip.current;
        const going = last && now - last.at < CROSSING_MS ? last : null;
        // the first event of a crossing has no place before it here: the browser knows the step
        const step = going ? { x: e.clientX - going.clientX, y: e.clientY - going.clientY } : { x: e.movementX || 0, y: e.movementY || 0 };
        const cameFromBar = going ? going.cameFromBar : onBar;
        lastOnStrip.current = { clientX: e.clientX, clientY: e.clientY, at: now, cameFromBar };
        const [left, towards] = toTheBar(e, step, e.currentTarget.getBoundingClientRect());
        // every step decides anew, so a mouse that slows down on the strip and rests there has not crossed it
        const on = cameFromBar ? !(towards < 0 && STRIP - left <= -towards * STEPS_AHEAD) : towards > 0 && left <= towards * STEPS_AHEAD;
        setOnBar(on);
        show();
      },
    },
    /** the layer over the picture; null while the mouse is theirs */
    watch: !running || phase === "shown" ? null : {
      style: { clipPath: BAR_SHAPES.watch },
      // a layer that appears under the mouse is told where this page last saw it: that is no move
      onMouseOver: (e: Place) => { place.current = at(e); },
      onMouseMove: (e: OnLayer) => {
        if (at(e) === place.current) return;
        setOnBar(false);   // it never lies over the bar or its menu
        show();
      },
    },
  };
}

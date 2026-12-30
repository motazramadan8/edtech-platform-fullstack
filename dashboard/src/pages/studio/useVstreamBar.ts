import { useEffect, useRef, useState } from "react";

/** VStream's bar hides 2 s after the last mouse move, and at once when the mouse leaves its frame. */
export const BAR_REST_MS = 2000;
/** how soon the browser says that the mouse rests on a layer that has just appeared under it */
const REST_ANSWER_MS = 300;

type Phase = "shown" | "asking" | "hidden";

/**
 * Is VStream's bar on the screen? Their frame sends no message about it, and a mouse over it sends this page no move.
 * So a clear layer (`watch`) asks from time to time: 2 s after the last known move it appears over the picture, never
 * over the bar and its settings menu. The mouse rests on it: the bar goes (their frame sees the mouse leave), and so
 * does what we draw beside it. The first move on the layer takes it away again, and the next one is theirs, which
 * brings their bar back. Without a mouse (`asks` false: a touch screen) nothing is asked and it counts as shown.
 */
export function useVstreamBar(playing: boolean, asks = window.matchMedia?.("(hover: hover)").matches ?? false) {
  const [phase, setPhase] = useState<Phase>("shown");
  const [moves, setMoves] = useState(0);
  const inside = useRef(false);
  const askedAt = useRef(0);
  const restsAt = useRef<string | null>(null);
  const running = playing && asks;

  const show = () => { restsAt.current = null; setPhase("shown"); setMoves((n) => n + 1); };
  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => {
      askedAt.current = performance.now();
      setPhase(inside.current ? "asking" : "hidden");
    }, BAR_REST_MS);
    return () => { window.clearTimeout(timer); restsAt.current = null; setPhase("shown"); };
  }, [running, moves]);

  return {
    shown: !running || phase !== "hidden",
    /** the box around the frame */
    box: {
      onMouseEnter: () => { inside.current = true; if (running) show(); },
      onMouseLeave: () => { inside.current = false; if (running) setPhase("hidden"); },
    },
    /** the layer over the picture; null while the mouse is theirs */
    watch: !running || phase === "shown" ? null : {
      asking: phase === "asking",
      onMouseEnter: (e: { clientX: number; clientY: number }) => {
        if (phase !== "asking") return;
        // the answer to our question, or the mouse coming off the bar later on
        if (performance.now() - askedAt.current > REST_ANSWER_MS) { show(); return; }
        restsAt.current = `${e.clientX},${e.clientY}`;
        setPhase("hidden");
      },
      onMouseMove: (e: { clientX: number; clientY: number }) => {
        if (restsAt.current !== `${e.clientX},${e.clientY}`) show();
      },
    },
  };
}

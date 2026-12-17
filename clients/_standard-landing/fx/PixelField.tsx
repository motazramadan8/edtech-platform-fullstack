import { useEffect, useRef } from "react";

/**
 * Interactive pixel grid behind the hero headline: sparse pixels twinkle in the brand wash (denser toward the
 * bottom) and light up around the pointer. Colours come from the page's CSS variables, so a theme switch
 * recolours it. Pauses when off-screen; renders nothing for reduced-motion users or when no 2D canvas context
 * exists (the caller also wraps it in an error boundary: a failed effect never blanks the page).
 */
export function PixelField({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    const draw2d = ctx;

    const CELL = 14;
    const GAP = 3;
    const RADIUS = 150;
    let w = 0, h = 0, cols = 0, rows = 0;
    let level = new Float32Array(0);
    let seed = new Float32Array(0);
    const mouse = { x: -1e4, y: -1e4 };
    let visible = true;
    let raf = 0;
    let frame = 0;
    let top = "";
    let bottom = "";
    const t0 = performance.now();

    const readColours = () => {
      const style = getComputedStyle(canvas);
      top = style.getPropertyValue("--sl-brand").trim() || "currentColor";
      bottom = style.getPropertyValue("--sl-pixel-light").trim() || "white";
    };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      draw2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(w / CELL);
      rows = Math.ceil(h / CELL);
      level = new Float32Array(cols * rows);
      seed = Float32Array.from({ length: cols * rows }, () => Math.random());
    };

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (!visible) return;
      if (frame++ % 30 === 0) readColours();
      const t = (now - t0) / 1000;
      draw2d.clearRect(0, 0, w, h);
      for (let j = 0; j < rows; j++) {
        const yn = j / rows;
        const base = Math.max(0, (yn - 0.45) / 0.55);
        draw2d.fillStyle = yn < 0.55 ? top : bottom;
        for (let i = 0; i < cols; i++) {
          const k = j * cols + i;
          const s = seed[k];
          const tw = 0.5 + 0.5 * Math.sin(t * (0.5 + s * 1.6) + s * 60);
          let target = tw > 0.9 ? base * base * 0.35 * tw : 0;
          const d = Math.hypot(i * CELL + CELL / 2 - mouse.x, j * CELL + CELL / 2 - mouse.y);
          if (d < RADIUS) target = Math.max(target, (1 - d / RADIUS) * (0.25 + 0.45 * s));
          level[k] += (target - level[k]) * 0.1;
          if (level[k] > 0.015) {
            draw2d.globalAlpha = level[k];
            draw2d.fillRect(i * CELL, j * CELL, CELL - GAP, CELL - GAP);
          }
        }
      }
      draw2d.globalAlpha = 1;
    };

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
    };
    const onLeave = () => { mouse.x = mouse.y = -1e4; };

    readColours();
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => (visible = entry.isIntersecting));
    io.observe(canvas);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return <canvas ref={ref} data-pixel-field aria-hidden="true" className={className} />;
}

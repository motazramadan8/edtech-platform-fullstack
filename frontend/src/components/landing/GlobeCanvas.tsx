import { useEffect, useRef } from 'react';
import createGlobe from 'cobe';

export default function GlobeCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const globeRef  = useRef<{ update: (s: object) => void; destroy: () => void } | null>(null);
  const rafRef    = useRef<number>(0);
  const phiRef    = useRef(0);
  const thetaRef  = useRef(0.25);
  const dragging  = useRef(false);
  const lastX     = useRef(0);
  const lastY     = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const init = () => {
      cancelAnimationFrame(rafRef.current);
      globeRef.current?.destroy();

      const rect = canvas.getBoundingClientRect();
      const sz   = Math.min(rect.width || 480, rect.height || 480);
      const dpr  = window.devicePixelRatio || 1;
      canvas.width  = sz * dpr;
      canvas.height = sz * dpr;

      globeRef.current = createGlobe(canvas, {
        devicePixelRatio: dpr,
        width:  sz * dpr,
        height: sz * dpr,
        phi:   phiRef.current,
        theta: thetaRef.current,
        dark: 1,
        scale: 1.08,
        diffuse: 1.3,
        mapSamples: 22000,
        mapBrightness: 7,
        baseColor:   [0.10, 0.24, 0.50],
        markerColor: [0.72, 0.88, 0.98],
        glowColor:   [0.22, 0.52, 0.82],
        markers: [
          { location: [51.5, -0.12], size: 0.07 }, // London
          { location: [30.0,  31.2], size: 0.07 }, // Cairo
        ],
      });

      const animate = () => {
        rafRef.current = requestAnimationFrame(animate);
        if (!dragging.current) phiRef.current += 0.003;
        globeRef.current?.update({
          phi:   phiRef.current,
          theta: thetaRef.current,
        });
      };
      animate();
    };

    const down = (e: MouseEvent) => {
      dragging.current = true;
      lastX.current = e.clientX;
      lastY.current = e.clientY;
      canvas.style.cursor = 'grabbing';
    };
    const move = (e: MouseEvent) => {
      if (!dragging.current) return;
      phiRef.current  += (e.clientX - lastX.current) * 0.005;
      thetaRef.current = Math.max(
        -Math.PI / 2,
        Math.min(Math.PI / 2, thetaRef.current - (e.clientY - lastY.current) * 0.005)
      );
      lastX.current = e.clientX;
      lastY.current = e.clientY;
    };
    const up = () => { dragging.current = false; canvas.style.cursor = 'grab'; };

    init();
    canvas.addEventListener('mousedown', down);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseup',   up);
    canvas.addEventListener('mouseleave', up);
    window.addEventListener('resize', init);

    return () => {
      cancelAnimationFrame(rafRef.current);
      canvas.removeEventListener('mousedown', down);
      canvas.removeEventListener('mousemove', move);
      canvas.removeEventListener('mouseup',   up);
      canvas.removeEventListener('mouseleave', up);
      window.removeEventListener('resize', init);
      globeRef.current?.destroy();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full block"
      style={{ cursor: 'grab' }}
    />
  );
}

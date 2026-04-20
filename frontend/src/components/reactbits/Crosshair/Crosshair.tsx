import React, { useEffect, useRef, RefObject } from 'react';
import { gsap } from 'gsap';

const lerp = (a: number, b: number, n: number): number => (1 - n) * a + n * b;

const getMousePos = (e: Event, container?: HTMLElement | null): { x: number; y: number } => {
  const mouseEvent = e as MouseEvent;
  if (container) {
    const bounds = container.getBoundingClientRect();
    return { x: mouseEvent.clientX - bounds.left, y: mouseEvent.clientY - bounds.top };
  }
  return { x: mouseEvent.clientX, y: mouseEvent.clientY };
};

// ── Sniper Scope SVG Reticle ────────────────────────────────────
const ScopeReticle: React.FC<{ color: string; targeted: boolean }> = ({ color, targeted }) => {
  const S = 220; // total size
  const cx = S / 2;
  const cy = S / 2;
  const outerR  = S / 2 - 3;
  const innerR1 = outerR * 0.72;
  const innerR2 = outerR * 0.42;
  const gap     = 14; // center gap in reticle lines

  // Mil-dot positions along the lines
  const milPositions = [-3, -2, -1, 1, 2, 3];

  return (
    <svg
      width={S}
      height={S}
      viewBox={`0 0 ${S} ${S}`}
      style={{ display: 'block', overflow: 'visible' }}
    >
      {/* ── Outer scope housing ring ── */}
      <circle
        cx={cx} cy={cy} r={outerR}
        fill="rgba(2,23,50,0.18)"
        stroke={color} strokeWidth="3"
        style={{ filter: targeted ? `drop-shadow(0 0 8px ${color})` : undefined }}
      />

      {/* ── Inner secondary ring ── */}
      <circle
        cx={cx} cy={cy} r={innerR1}
        fill="none"
        stroke={color} strokeWidth="0.7" strokeOpacity="0.4"
        strokeDasharray="5 4"
      />

      {/* ── Innermost reticle circle ── */}
      <circle
        cx={cx} cy={cy} r={innerR2}
        fill="none"
        stroke={color} strokeWidth="0.6" strokeOpacity="0.25"
      />

      {/* ── Cross lines (with center gap) ── */}
      {/* Horizontal – left */}
      <line x1={2} y1={cy} x2={cx - gap} y2={cy} stroke={color} strokeWidth="1.2" />
      {/* Horizontal – right */}
      <line x1={cx + gap} y1={cy} x2={S - 2} y2={cy} stroke={color} strokeWidth="1.2" />
      {/* Vertical – top */}
      <line x1={cx} y1={2} x2={cx} y2={cy - gap} stroke={color} strokeWidth="1.2" />
      {/* Vertical – bottom */}
      <line x1={cx} y1={cy + gap} x2={cx} y2={S - 2} stroke={color} strokeWidth="1.2" />

      {/* ── Center dot ── */}
      <circle cx={cx} cy={cy} r={targeted ? 5 : 3.5} fill={color}
        style={{ filter: targeted ? `drop-shadow(0 0 4px ${color})` : undefined }}
      />

      {/* ── Mil-dots on horizontal line ── */}
      {milPositions.map(n => (
        <circle
          key={`mh-${n}`}
          cx={cx + n * (outerR / 3.2)} cy={cy}
          r={Math.abs(n) % 2 === 0 ? 2.2 : 1.5}
          fill={color} fillOpacity={Math.abs(n) % 2 === 0 ? 0.9 : 0.65}
        />
      ))}

      {/* ── Mil-dots on vertical line ── */}
      {milPositions.map(n => (
        <circle
          key={`mv-${n}`}
          cx={cx} cy={cy + n * (outerR / 3.2)}
          r={Math.abs(n) % 2 === 0 ? 2.2 : 1.5}
          fill={color} fillOpacity={Math.abs(n) % 2 === 0 ? 0.9 : 0.65}
        />
      ))}

      {/* ── Elevation hash marks (vertical axis) ── */}
      {[-3, -2, -1, 1, 2, 3].map(n => {
        const y   = cy + n * (outerR / 3.2);
        const hw  = Math.abs(n) === 3 ? 12 : Math.abs(n) === 2 ? 9 : 6;
        const thick = Math.abs(n) % 3 === 0 ? '1.2' : '0.8';
        return <line key={`eh-${n}`} x1={cx - hw} y1={y} x2={cx + hw} y2={y} stroke={color} strokeWidth={thick} strokeOpacity="0.7" />;
      })}

      {/* ── Windage hash marks (horizontal axis) ── */}
      {[-3, -2, -1, 1, 2, 3].map(n => {
        const x  = cx + n * (outerR / 3.2);
        const hh = Math.abs(n) === 3 ? 12 : Math.abs(n) === 2 ? 9 : 6;
        const thick = Math.abs(n) % 3 === 0 ? '1.2' : '0.8';
        return <line key={`wh-${n}`} x1={x} y1={cy - hh} x2={x} y2={cy + hh} stroke={color} strokeWidth={thick} strokeOpacity="0.7" />;
      })}

      {/* ── 45° corner tick marks at outer ring ── */}
      {[45, 135, 225, 315].map(deg => {
        const rad = (deg * Math.PI) / 180;
        const x1 = cx + Math.cos(rad) * (outerR - 14);
        const y1 = cy + Math.sin(rad) * (outerR - 14);
        const x2 = cx + Math.cos(rad) * (outerR - 1);
        const y2 = cy + Math.sin(rad) * (outerR - 1);
        return <line key={`ct-${deg}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth="2" strokeOpacity="0.6" />;
      })}

      {/* ── Range indicator text (decorative) ── */}
      {[
        { label: '100M', deg: 5 },
        { label: '200M', deg: 355 },
      ].map(({ label, deg }) => {
        const rad = (deg * Math.PI) / 180;
        return (
          <text
            key={label}
            x={cx + Math.cos(rad) * (outerR - 22)}
            y={cy + Math.sin(rad) * (outerR - 22) + 4}
            fill={color} fontSize="8" fontFamily="monospace"
            fillOpacity="0.35" textAnchor="middle"
          >
            {label}
          </text>
        );
      })}

      {/* ── Scope scale numbers along right horizontal ── */}
      {[1, 2, 3].map(n => (
        <text
          key={`rn-${n}`}
          x={cx + n * (outerR / 3.2) + 3}
          y={cy - 5}
          fill={color} fontSize="7" fontFamily="monospace"
          fillOpacity="0.4"
        >
          {n}
        </text>
      ))}

      {/* ── Targeted lock-on pulse ring ── */}
      {targeted && (
        <circle
          cx={cx} cy={cy} r={outerR + 6}
          fill="none" stroke={color}
          strokeWidth="1" strokeOpacity="0.3"
          strokeDasharray="8 6"
        />
      )}
    </svg>
  );
};

// ── Main Crosshair Component ─────────────────────────────────────
interface CrosshairProps {
  color?: string;
  containerRef?: RefObject<HTMLElement | null>;
  targeted?: boolean;
}

const Crosshair: React.FC<CrosshairProps> = ({
  color = 'white',
  containerRef = null,
  targeted = false,
}) => {
  const cursorRef        = useRef<HTMLDivElement>(null);
  const lineHorizontalRef = useRef<HTMLDivElement>(null);
  const lineVerticalRef   = useRef<HTMLDivElement>(null);
  const scopeRef          = useRef<HTMLDivElement>(null);
  const filterXRef        = useRef<SVGFETurbulenceElement>(null);
  const filterYRef        = useRef<SVGFETurbulenceElement>(null);

  const SCOPE_SIZE = 220;

  let mouse = { x: -9999, y: -9999 };

  useEffect(() => {
    const handleMouseMove = (ev: Event) => {
      mouse = getMousePos(ev, containerRef?.current);
      if (containerRef?.current) {
        const bounds = containerRef.current.getBoundingClientRect();
        const { clientX, clientY } = ev as MouseEvent;
        const outside =
          clientX < bounds.left || clientX > bounds.right ||
          clientY < bounds.top  || clientY > bounds.bottom;
        gsap.to(
          [lineHorizontalRef.current, lineVerticalRef.current, scopeRef.current].filter(Boolean),
          { opacity: outside ? 0 : 1, duration: 0.3 }
        );
      }
    };

    const target: HTMLElement | Window = containerRef?.current || window;
    target.addEventListener('mousemove', handleMouseMove);

    const renderedStyles: Record<string, { previous: number; current: number; amt: number }> = {
      tx: { previous: 0, current: 0, amt: 0.12 },
      ty: { previous: 0, current: 0, amt: 0.12 },
    };

    gsap.set(
      [lineHorizontalRef.current, lineVerticalRef.current, scopeRef.current].filter(Boolean),
      { opacity: 0 }
    );

    const onFirstMove = () => {
      renderedStyles.tx.previous = renderedStyles.tx.current = mouse.x;
      renderedStyles.ty.previous = renderedStyles.ty.current = mouse.y;
      gsap.to(
        [lineHorizontalRef.current, lineVerticalRef.current, scopeRef.current].filter(Boolean),
        { duration: 0.8, ease: 'power3.out', opacity: 1 }
      );
      requestAnimationFrame(render);
      target.removeEventListener('mousemove', onFirstMove);
    };
    target.addEventListener('mousemove', onFirstMove);

    // Turbulence glitch on link hover
    const primitiveValues = { turbulence: 0 };
    const tl = gsap.timeline({
      paused: true,
      onStart() {
        if (lineHorizontalRef.current) lineHorizontalRef.current.style.filter = 'url(#filter-noise-x)';
        if (lineVerticalRef.current)   lineVerticalRef.current.style.filter   = 'url(#filter-noise-y)';
      },
      onUpdate() {
        filterXRef.current?.setAttribute('baseFrequency', primitiveValues.turbulence.toString());
        filterYRef.current?.setAttribute('baseFrequency', primitiveValues.turbulence.toString());
      },
      onComplete() {
        if (lineHorizontalRef.current) lineHorizontalRef.current.style.filter = 'none';
        if (lineVerticalRef.current)   lineVerticalRef.current.style.filter   = 'none';
      },
    }).to(primitiveValues, { duration: 0.5, ease: 'power1', startAt: { turbulence: 1 }, turbulence: 0 });

    const links: NodeListOf<HTMLAnchorElement> = containerRef?.current
      ? containerRef.current.querySelectorAll('a')
      : document.querySelectorAll('a');
    links.forEach(link => {
      link.addEventListener('mouseenter', () => tl.restart());
      link.addEventListener('mouseleave', () => tl.progress(1).kill());
    });

    let rafId: number;
    const render = () => {
      renderedStyles.tx.current = mouse.x;
      renderedStyles.ty.current = mouse.y;
      for (const key in renderedStyles) {
        const s = renderedStyles[key];
        s.previous = lerp(s.previous, s.current, s.amt);
      }

      if (lineVerticalRef.current)
        gsap.set(lineVerticalRef.current, { x: renderedStyles.tx.previous });
      if (lineHorizontalRef.current)
        gsap.set(lineHorizontalRef.current, { y: renderedStyles.ty.previous });
      if (scopeRef.current)
        gsap.set(scopeRef.current, {
          x: renderedStyles.tx.previous - SCOPE_SIZE / 2,
          y: renderedStyles.ty.previous - SCOPE_SIZE / 2,
        });

      rafId = requestAnimationFrame(render);
    };

    return () => {
      cancelAnimationFrame(rafId);
      target.removeEventListener('mousemove', handleMouseMove);
      target.removeEventListener('mousemove', onFirstMove);
      links.forEach(link => {
        link.removeEventListener('mouseenter', () => tl.restart());
        link.removeEventListener('mouseleave', () => tl.progress(1).kill());
      });
    };
  }, [containerRef]);

  return (
    <div
      ref={cursorRef}
      className={`${containerRef ? 'absolute' : 'fixed'} top-0 left-0 w-full h-full pointer-events-none z-[10000]`}
    >
      {/* SVG filters for turbulence glitch */}
      <svg className="absolute top-0 left-0 w-0 h-0">
        <defs>
          <filter id="filter-noise-x">
            <feTurbulence type="fractalNoise" baseFrequency="0.000001" numOctaves="1" ref={filterXRef} />
            <feDisplacementMap in="SourceGraphic" scale="40" />
          </filter>
          <filter id="filter-noise-y">
            <feTurbulence type="fractalNoise" baseFrequency="0.000001" numOctaves="1" ref={filterYRef} />
            <feDisplacementMap in="SourceGraphic" scale="40" />
          </filter>
        </defs>
      </svg>

      {/* Full-width horizontal line */}
      <div
        ref={lineHorizontalRef}
        className="absolute w-full pointer-events-none opacity-0"
        style={{
          height: '1px',
          background: `linear-gradient(90deg, transparent 0%, ${color}55 15%, ${color}99 40%, ${color}99 60%, ${color}55 85%, transparent 100%)`,
        }}
      />

      {/* Full-height vertical line */}
      <div
        ref={lineVerticalRef}
        className="absolute h-full pointer-events-none opacity-0"
        style={{
          width: '1px',
          background: `linear-gradient(180deg, transparent 0%, ${color}55 15%, ${color}99 40%, ${color}99 60%, ${color}55 85%, transparent 100%)`,
        }}
      />

      {/* ── Sniper scope circle at cursor ── */}
      <div
        ref={scopeRef}
        className="absolute pointer-events-none opacity-0"
        style={{ width: SCOPE_SIZE, height: SCOPE_SIZE, top: 0, left: 0 }}
      >
        <ScopeReticle color={color} targeted={targeted} />
      </div>
    </div>
  );
};

export default Crosshair;

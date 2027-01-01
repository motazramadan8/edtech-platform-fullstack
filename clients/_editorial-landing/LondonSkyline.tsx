/** Line-art Big Ben + London Eye. Uses currentColor so callers set tint/opacity. */
export function LondonSkyline({ className = "", strokeWidth = 1.6, draw = false }: { className?: string; strokeWidth?: number; draw?: boolean }) {
  const cx = 330;
  const cy = 250;
  const r = 165;
  const spokes = Array.from({ length: 24 }, (_, i) => (i * Math.PI * 2) / 24);
  return (
    <svg data-draw={draw || undefined} viewBox="0 0 520 440" className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} aria-hidden="true">
      {/* ── London Eye ── */}
      <circle cx={cx} cy={cy} r={r} />
      <circle cx={cx} cy={cy} r={r - 8} />
      <circle cx={cx} cy={cy} r={10} />
      {spokes.map((a, i) => (
        <g key={i}>
          <line x1={cx + Math.cos(a) * 10} y1={cy + Math.sin(a) * 10} x2={cx + Math.cos(a) * (r - 8)} y2={cy + Math.sin(a) * (r - 8)} strokeWidth={strokeWidth * 0.55} />
          <rect
            x={cx + Math.cos(a) * (r + 7) - 5}
            y={cy + Math.sin(a) * (r + 7) - 3.5}
            width={10}
            height={7}
            rx={3.5}
            transform={`rotate(${(a * 180) / Math.PI + 90} ${cx + Math.cos(a) * (r + 7)} ${cy + Math.sin(a) * (r + 7)})`}
          />
        </g>
      ))}
      <path d={`M${cx} ${cy} L${cx - 60} 440 M${cx} ${cy} L${cx + 60} 440 M${cx - 38} 380 H${cx + 38}`} />

      {/* ── Big Ben (Elizabeth Tower) ── */}
      <g transform="translate(40 0)">
        <path d="M60 4 L60 18 M54 70 L60 18 L66 70" />
        <path d="M44 112 L60 70 L76 112 Z" />
        <path d="M40 112 H80 M42 112 V150 H78 V112" />
        {[48, 56, 64, 72].map((x) => (
          <path key={x} d={`M${x - 2.5} 146 V126 Q${x} 120 ${x + 2.5} 126 V146`} strokeWidth={strokeWidth * 0.7} />
        ))}
        <path d="M36 150 H84 V214 H36 Z" />
        <path d="M36 150 L32 138 M84 150 L88 138" />
        <circle cx="60" cy="182" r="20" />
        <circle cx="60" cy="182" r="15" strokeWidth={strokeWidth * 0.6} />
        <path d="M60 182 V170 M60 182 L69 186" />
        <path d="M38 214 H82 V440 M38 214 V440" />
        <path d="M48 214 V440 M72 214 V440" strokeWidth={strokeWidth * 0.5} />
        {[240, 280, 320, 360, 400].map((y) => (
          <path key={y} d={`M38 ${y} H82 M52 ${y + 10} V${y + 26} M68 ${y + 10} V${y + 26}`} strokeWidth={strokeWidth * 0.6} />
        ))}
      </g>
      <path d="M0 439 H520" />
    </svg>
  );
}

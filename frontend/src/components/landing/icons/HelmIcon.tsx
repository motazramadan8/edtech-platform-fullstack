export function HelmIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" opacity="0.6" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        const a = (i / 8) * Math.PI * 2
        return (
          <line
            key={i}
            x1={12 + Math.cos(a) * 2.5}
            y1={12 + Math.sin(a) * 2.5}
            x2={12 + Math.cos(a) * 10}
            y2={12 + Math.sin(a) * 10}
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        )
      })}
    </svg>
  )
}

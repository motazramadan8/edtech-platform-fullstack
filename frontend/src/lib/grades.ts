/** Text colour for a percentage grade (same thresholds everywhere students / parents see grades). */
export function gradeTone(pct: number | null | undefined) {
  if (pct === null || pct === undefined) return 'text-muted-foreground'
  return pct >= 70 ? 'text-emerald-500 dark:text-emerald-400' : pct >= 50 ? 'text-gold' : 'text-red-500 dark:text-red-400'
}

import type { Tone } from '@/components/kit'

/** Same thresholds as lib/grades.ts gradeTone (70 / 50), as a kit tone. */
export function gradeKitTone(pct: number | null | undefined): Tone {
  if (pct === null || pct === undefined) return 'neutral'
  return pct >= 70 ? 'good' : pct >= 50 ? 'warn' : 'bad'
}

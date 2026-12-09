import type { ReactNode } from 'react'
import { IconBox } from './IconBox'
import type { Tone } from './styles'

/** Hidden when the value is unknown: never shown as 0 or a placeholder (§5). */
export function StatTile({ icon, tone = 'primary', value, label }: {
  icon: ReactNode
  tone?: Tone
  value: ReactNode | null | undefined
  label: string
}) {
  if (value === null || value === undefined || value === '') return null
  return (
    <div className="flex items-center gap-3.5 rounded-[22px] bg-ui-card shadow-ui-card p-5">
      <IconBox tone={tone}>{icon}</IconBox>
      <div className="flex flex-col">
        <b className="font-ui-display text-[22px] leading-tight text-ui-ink">{value}</b>
        <span className="text-[13px] text-ui-ink-muted">{label}</span>
      </div>
    </div>
  )
}

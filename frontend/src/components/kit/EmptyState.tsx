import type { ReactNode } from 'react'
import { IconBox } from './IconBox'

/** Icon, one line and one action: shown whenever a list is empty. */
export function EmptyState({ icon, title, action }: { icon: ReactNode; title: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-3xl bg-ui-card shadow-ui-card px-6 py-12 text-center">
      <IconBox tone="neutral" size="lg">{icon}</IconBox>
      <p className="text-[15px] font-semibold text-ui-ink">{title}</p>
      {action}
    </div>
  )
}

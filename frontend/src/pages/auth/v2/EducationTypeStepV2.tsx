/**
 * The first register step, redesigned (ui_v2). Same three `registration_track_*` flags as EducationTypeStep, read
 * the same way: a track closed on this server is not offered, and with all three closed the same notice shows.
 */
import { useTranslation } from 'react-i18next'
import { Briefcase, Globe2, GraduationCap } from 'lucide-react'
import { IconBox } from '@/components/kit'
import { useFlag } from '@/lib/flags'
import { cn } from '@/lib/utils'
import type { EducationType } from '@/types/register'

const OPTIONS = [
  { type: 'general' as const, Icon: GraduationCap },
  { type: 'international' as const, Icon: Globe2 },
  { type: 'adult' as const, Icon: Briefcase },
]

export function EducationTypeStepV2({ value, onSelect }: {
  value: EducationType
  onSelect: (type: 'general' | 'international' | 'adult') => void
}) {
  const { t } = useTranslation()
  const open = {
    general: useFlag('registration_track_school'),
    international: useFlag('registration_track_ig'),
    adult: useFlag('registration_track_adult'),
  }
  const options = OPTIONS.filter(({ type }) => open[type])
  return (
    <div className="flex flex-col gap-3">
      <h2 className="mb-2 text-center text-lg font-bold text-ui-ink">{t('register.type.heading')}</h2>
      {options.length === 0 && (
        <p className="text-center text-sm text-ui-ink-soft" role="status">{t('register.type.closed')}</p>
      )}
      {options.map(({ type, Icon }) => {
        const active = value === type
        return (
          <button key={type} type="button" onClick={() => onSelect(type)} data-track={type}
            className={cn(
              'flex w-full items-center gap-4 rounded-3xl border-2 p-4 text-start transition-colors cursor-pointer',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink',
              active ? 'border-ui-primary bg-ui-tint-primary' : 'border-ui-line-strong bg-ui-card hover:border-ui-primary-ink',
            )}>
            <IconBox tone={active ? 'primary' : 'accent'}><Icon className="h-6 w-6" /></IconBox>
            <span className="min-w-0">
              <span className="mb-0.5 block text-base font-bold text-ui-ink">{t(`register.type.${type}.title`)}</span>
              <span className="block text-sm text-ui-ink-soft">{t(`register.type.${type}.desc`)}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

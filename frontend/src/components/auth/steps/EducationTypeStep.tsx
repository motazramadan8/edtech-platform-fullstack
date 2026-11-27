import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { EducationType } from '@/types/register'
import { useTranslation } from 'react-i18next'
import { useFlag } from '@/lib/flags'

interface EducationTypeStepProps {
  value: EducationType
  onSelect: (type: 'general' | 'international' | 'adult') => void
}

const OPTIONS = [
  { type: 'general' as const, icon: '🎓' },
  { type: 'international' as const, icon: '🌍' },
  { type: 'adult' as const, icon: '💼' },
]

export function EducationTypeStep({ value, onSelect }: EducationTypeStepProps) {
  const { t } = useTranslation()
  // Tracks closed on this server (registration_track_* flags) are not offered; the backend answers 404 for them.
  const open = {
    general: useFlag('registration_track_school'),
    international: useFlag('registration_track_ig'),
    adult: useFlag('registration_track_adult'),
  }
  const options = OPTIONS.filter(({ type }) => open[type])
  return (
    <div className="space-y-4">
      <h3 className="text-lg font-bold text-foreground text-center mb-6">
        {t('register.type.heading')}
      </h3>
      {options.length === 0 && (
        <p className="text-sm text-center text-muted-foreground" role="status">{t('register.type.closed')}</p>
      )}
      {options.map(({ type, icon }) => ({ type, icon, title: t(`register.type.${type}.title`), desc: t(`register.type.${type}.desc`) })).map(({ type, icon, title, desc }) => (
        <Button
          key={type}
          type="button"
          variant="ghost"
          onClick={() => onSelect(type)}
          className={cn(
            'w-full h-auto p-5 rounded-2xl border-2 text-start hover:scale-[1.01] active:scale-[0.99]',
            value === type
              ? 'border-gold bg-gold/10 hover:bg-gold/10'
              : 'border-atlantic/40 hover:border-astral/60 bg-atlantic/10 hover:bg-atlantic/20',
          )}
        >
          <div className="flex items-center gap-4">
            <span className="text-3xl shrink-0">{icon}</span>
            <div>
              <p className="font-bold text-foreground text-base mb-1">{title}</p>
              <p className="text-xs text-maya/55">{desc}</p>
            </div>
          </div>
        </Button>
      ))}
    </div>
  )
}

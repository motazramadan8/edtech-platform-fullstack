import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { UserRole } from '@/types/index'
import { useTranslation } from 'react-i18next'

interface UserTypeTabsProps {
  value: UserRole
  onChange: (type: UserRole) => void
}

export function UserTypeTabs({ value, onChange }: UserTypeTabsProps) {
  const { t } = useTranslation()
  return (
    <div className="flex rounded-xl overflow-hidden border border-border dark:border-atlantic/50 mb-6 p-1 bg-foreground/5 dark:bg-chosen-blue/60 gap-1">
      {(['student', 'parent'] as const).map((type) => (
        <Button
          key={type}
          type="button"
          variant="ghost"
          onClick={() => onChange(type)}
          className={cn(
            'flex-1 py-2 rounded-lg text-sm gap-2',
            value === type
              ? 'bg-linear-to-r from-gold to-gold-light text-chosen-blue shadow-lg hover:brightness-105'
              : 'text-maya/70 hover:text-maya'
          )}
        >
          <span>{type === 'student' ? '🎓' : '👨‍👩‍👧'}</span>
          <span>{type === 'student' ? t('auth.student') : t('auth.parent')}</span>
        </Button>
      ))}
    </div>
  )
}

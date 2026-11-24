import { Languages } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { baseApi } from '@/services/baseApi'
import { useAppDispatch } from '@/store/hooks'

/** Switches Arabic ⇄ English. Cached API data is refetched so server messages follow the language. */
export function LanguageToggle({ className = '' }: { className?: string }) {
  const { t, i18n } = useTranslation()
  const dispatch = useAppDispatch()
  const next = i18n.language === 'ar' ? 'en' : 'ar'

  async function toggle() {
    await i18n.changeLanguage(next)
    dispatch(baseApi.util.resetApiState())
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={toggle}
      aria-label={t('common.switchLanguage')}
      title={t('common.switchLanguage')}
      className={`h-9 gap-1.5 px-2.5 rounded-lg border border-border hover:border-gold/50 cursor-pointer transition-colors ${className}`}
    >
      <Languages className="h-4 w-4 text-astral" />
      <span className="text-xs font-bold" lang={next}>{next === 'en' ? 'EN' : 'ع'}</span>
    </Button>
  )
}

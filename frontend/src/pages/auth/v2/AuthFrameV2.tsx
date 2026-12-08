/**
 * The frame of the redesigned screens outside the signed-in shell (ui_v2): sign-in, register, pending approval
 * and 404. A card on the tinted page (docs/design/redesign.md §3.1), the client's own mark and name from its
 * brand file, and the language and theme toggles the current screens have. Tokens only.
 *
 * Kept free of `transform`, `filter`, `backdrop-filter` and `contain`, like ShellV2: nothing here may ever
 * become the containing block of a fixed overlay (the protection overlays included).
 */
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff, Moon, Sun } from 'lucide-react'
import { BRAND } from '@client/brand'
import { LanguageToggle } from '@/components/LanguageToggle'
import { iconButtonClass } from '@/components/kit'
import { useTheme } from '@/context/ThemeContext'
import { cn } from '@/lib/utils'
import { inputClassV2 } from './styles'

function ThemeToggleV2() {
  const { t } = useTranslation()
  const { theme, toggleTheme } = useTheme()
  return (
    <button type="button" onClick={toggleTheme} className={iconButtonClass()}
      aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}>
      {theme === 'dark' ? <Sun aria-hidden="true" className="h-5 w-5" /> : <Moon aria-hidden="true" className="h-5 w-5" />}
    </button>
  )
}

/** The client's mark and name, linking home: the same content as AuthLogo. */
export function BrandMarkV2() {
  return (
    <Link to="/" className="flex min-w-0 items-center gap-3 rounded-2xl focus-visible:outline-2 focus-visible:outline-ui-primary-ink">
      <img src={BRAND.assets.iconmark} alt={`${BRAND.name.primary} ${BRAND.name.accent}`}
        className="h-11 w-11 flex-none rounded-xl bg-ui-card shadow-ui-card object-contain p-1" />
      <span className="truncate font-ui-display text-lg font-bold text-ui-ink">
        {BRAND.name.primary} <span className="text-ui-accent-ink">{BRAND.name.accent}</span>
      </span>
    </Link>
  )
}

/** The client's mark on the start side; language and theme toggles on the end side. */
export function PublicTopBarV2() {
  return (
    <header className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-3 p-4 lg:p-6">
      <BrandMarkV2 />
      <div className="flex flex-none items-center gap-2">
        <LanguageToggle className="h-12 rounded-2xl border-0 bg-ui-card px-3 text-ui-ink-soft hover:bg-ui-tint-primary" />
        <ThemeToggleV2 />
      </div>
    </header>
  )
}

export function AuthFrameV2({ screen, width = 'md', children, footer }: {
  /** data-screen value: the screenshot run waits for it */
  screen: string
  width?: 'md' | 'lg'
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div data-ui="v2" data-screen={screen} className="flex min-h-screen flex-col bg-ui-page font-ui-body text-ui-ink">
      <PublicTopBarV2 />
      <main className="flex flex-1 items-start justify-center px-4 pb-12 pt-4 sm:items-center">
        <div className={cn('w-full', width === 'lg' ? 'max-w-xl' : 'max-w-md')}>
          {children}
          {footer && <div className="mt-6 flex flex-col items-center gap-3 text-center text-sm text-ui-ink-soft">{footer}</div>}
        </div>
      </main>
    </div>
  )
}

/** Card title and one line under it. */
export function AuthHeadingV2({ title, subtitle }: { title: ReactNode; subtitle?: ReactNode }) {
  return (
    <div className="mb-6 text-center">
      <h1 className="m-0 font-ui-display text-2xl font-bold leading-snug text-ui-ink">{title}</h1>
      {subtitle && <p className="mt-1.5 text-[15px] text-ui-ink-soft">{subtitle}</p>}
    </div>
  )
}


export function FieldV2({ label, htmlFor, required, children }: { label: string; htmlFor: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-semibold text-ui-ink">
        {label}{required && <span aria-hidden="true" className="text-ui-accent-ink"> *</span>}
      </label>
      {children}
    </div>
  )
}

/** Password input with show/hide, like PasswordField: same type switch, same labels. */
export function PasswordInputV2({ id, value, onChange, disabled, placeholder = '••••••••' }: {
  id: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  placeholder?: string
}) {
  const { t } = useTranslation()
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <input id={id} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder} disabled={disabled} className={cn(inputClassV2, 'pe-24')} />
      <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show}
        className="absolute end-2 top-1/2 flex h-9 -translate-y-1/2 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-ui-ink-soft hover:bg-ui-tint-primary hover:text-ui-primary-ink">
        {show ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
        {show ? t('common.hide') : t('common.show')}
      </button>
    </div>
  )
}

/** A notice inside a card: info, warning or error, in the kit tones. */
export function NoticeV2({ tone, role, className, children }: {
  tone: 'info' | 'warn' | 'bad'
  role?: 'alert' | 'status' | 'timer'
  className?: string
  children: ReactNode
}) {
  const color = { info: 'bg-ui-tint-primary text-ui-primary-ink', warn: 'bg-ui-warn-bg text-ui-warn', bad: 'bg-ui-bad-bg text-ui-bad' }[tone]
  return (
    <div role={role} aria-live={role === 'timer' ? 'polite' : undefined}
      className={cn('rounded-2xl px-4 py-3 text-center text-sm leading-relaxed', color, className)}>
      {children}
    </div>
  )
}

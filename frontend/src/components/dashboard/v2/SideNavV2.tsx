import { Link, useLocation } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen, ClipboardCheck, FileText, LayoutGrid, LifeBuoy, LineChart, LogOut, Moon, Receipt, Sun, User } from 'lucide-react'
import { BRAND } from '@client/brand'
import { SITE_CONFIG } from '@/constants/siteConfig'
import { useTheme } from '@/context/ThemeContext'
import { clearCredentials, selectCurrentToken } from '@/features/auth/authSlice'
import { logout } from '@/lib/session'
import { cn } from '@/lib/utils'
import type { AppDispatch } from '@/store'

// The same destinations as the current sidebar (DashboardSidebar.tsx), plus the exams entry of the board (it opens a
// part of /results, an existing route). The redesign changes the look only.
const EXAMS_HASH = '#results-all'

const STUDENT_NAV = [
  { icon: LayoutGrid, key: 'nav.home', to: '/dashboard' },
  { icon: BookOpen, key: 'nav.courses', to: '/courses' },
  // There is no exams list page: the exams entry opens the results page at its list of every exam taken
  // (owner's decision, 2026-12-07; ResultsPageV2 scrolls to #results-all).
  { icon: FileText, key: 'nav.exams', to: `/results${EXAMS_HASH}` },
  { icon: ClipboardCheck, key: 'nav.results', to: '/results' },
  { icon: Receipt, key: 'nav.orders', to: '/orders' },
  { icon: User, key: 'nav.account', to: '/account' },
]
const PARENT_NAV = [
  { icon: LineChart, key: 'nav.parent', to: '/parent-dashboard' },
  { icon: User, key: 'nav.account', to: '/account' },
]

const rowClass = 'flex min-h-11 items-center gap-3.5 rounded-2xl px-4 py-3 text-[15px] transition-colors cursor-pointer'

export function SideNavV2({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation()
  const { pathname, hash } = useLocation()
  const { theme, toggleTheme } = useTheme()
  const dispatch = useDispatch<AppDispatch>()
  const token = useSelector(selectCurrentToken)
  const [loggingOut, setLoggingOut] = useState(false)
  const isParent = localStorage.getItem('userType') === 'PARENT'
  const nav = isParent ? PARENT_NAV : STUDENT_NAV
  const supportUrl = SITE_CONFIG.supportUrl ?? SITE_CONFIG.whatsappUrl

  // the exams entry and the results entry share /results: the hash tells them apart
  const isActive = (to: string) => {
    if (to === '/dashboard') return pathname === '/dashboard'
    if (to.includes('#')) return pathname === to.split('#')[0] && hash === EXAMS_HASH
    return pathname.startsWith(to) && !(to === '/results' && hash === EXAMS_HASH)
  }

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    dispatch(clearCredentials())
    await logout(token) // revokes the token, clears the session and reloads into /login
  }

  return (
    <nav aria-label={t('shell.mainNav')} className="flex h-full flex-col gap-7 rounded-[28px] bg-ui-card shadow-ui-card px-4 py-6">
      <div className="flex items-center gap-3 px-2">
        <span className="h-12 w-12 flex-none overflow-hidden rounded-[14px] bg-ui-primary">
          <img src={BRAND.assets.logoDark} alt="" className="h-full w-full object-cover" style={{ objectPosition: '50% 30%' }} />
        </span>
        <span className="flex min-w-0 flex-col font-ui-display text-[17px] font-bold leading-tight">
          <span className="truncate text-ui-ink">{BRAND.name.primary}</span>
          <span className="truncate text-ui-accent-ink">{BRAND.name.accent}</span>
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        {nav.map(({ icon: Icon, key, to }) => {
          const active = isActive(to)
          return (
            <Link key={to} to={to} onClick={onNavigate} aria-current={active ? 'page' : undefined}
              className={cn(rowClass, active
                ? 'bg-ui-tint-primary font-semibold text-ui-primary-ink'
                : 'font-medium text-ui-ink-soft hover:bg-ui-sunken hover:text-ui-ink')}>
              <Icon aria-hidden="true" className="h-[22px] w-[22px] flex-none" />
              {t(key)}
            </Link>
          )
        })}
      </div>

      <div className="mt-auto flex flex-col gap-1.5 border-t border-ui-line pt-4">
        {supportUrl && (
          <a href={supportUrl} className={cn(rowClass, 'text-ui-ink-soft hover:bg-ui-sunken hover:text-ui-ink')}>
            <LifeBuoy aria-hidden="true" className="h-5 w-5 flex-none" />
            {t('contactLinks.support')}
          </a>
        )}
        <button type="button" onClick={toggleTheme} className={cn(rowClass, 'text-start text-ui-ink-soft hover:bg-ui-sunken hover:text-ui-ink')}>
          {theme === 'dark' ? <Sun aria-hidden="true" className="h-5 w-5 flex-none" /> : <Moon aria-hidden="true" className="h-5 w-5 flex-none" />}
          {theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
        </button>
        <button type="button" onClick={handleLogout} disabled={loggingOut}
          className={cn(rowClass, 'text-start text-ui-ink-soft hover:bg-ui-bad-bg hover:text-ui-bad disabled:opacity-60')}>
          <LogOut aria-hidden="true" className="h-5 w-5 flex-none ltr:rotate-180" />
          {t('common.logout')}
        </button>
        <p className="px-4 pt-2 text-[11px] text-ui-ink-muted">© {BRAND.copy.rightsYear} {BRAND.name.primary} {BRAND.name.accent}</p>
      </div>
    </nav>
  )
}

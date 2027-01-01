import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LayoutGrid, BookOpen, User, LineChart, Receipt, ChevronLeft, ChevronRight, ClipboardCheck } from 'lucide-react'
import { SITE_CONFIG } from '@/constants/siteConfig'
import { useContact } from '@/lib/contact'
import { BRAND } from '@client/brand'
import { useTranslation } from 'react-i18next'
import { SupportedByKhatwa } from '@/components/common/SupportedByKhatwa'
import { useFeatureOff, type FeatureKey } from '@/lib/features'

type NavItem = { icon: typeof Receipt; key: string; to: string; feature?: FeatureKey }

const STUDENT_NAV: NavItem[] = [
  { icon: LayoutGrid, key: 'nav.home', to: '/dashboard' },
  { icon: BookOpen, key: 'nav.courses', to: '/courses' },
  { icon: ClipboardCheck, key: 'nav.results', to: '/results' },
  { icon: Receipt, key: 'nav.orders', to: '/orders', feature: 'online_sales' },
  { icon: User, key: 'nav.account', to: '/account' },
]

const PARENT_NAV: NavItem[] = [
  { icon: LineChart, key: 'nav.parent', to: '/parent-dashboard' },
  { icon: User, key: 'nav.account', to: '/account' },
]

interface Props {
  /** The phone drawer (DashboardLayout, below md): full height, never collapsed, no collapse toggle; a link
   *  closes the drawer (onClose). */
  drawer?: boolean
  onClose?: () => void
}

export function DashboardSidebar({ drawer = false, onClose }: Props = {}) {
  const { t } = useTranslation()
  const { whatsappUrl } = useContact()
  const supportUrl = SITE_CONFIG.supportUrl ?? whatsappUrl
  const location = useLocation()
  const [collapsedState, setCollapsed] = useState(false)
  const collapsed = !drawer && collapsedState
  const isParent = localStorage.getItem('userType') === 'PARENT'
  const isOff = useFeatureOff()
  const NAV = (isParent ? PARENT_NAV : STUDENT_NAV)
    .filter((n) => !isOff(n.feature)).map((n) => ({ ...n, label: t(n.key) }))

  function isActive(to: string) {
    if (to === '/dashboard') return location.pathname === '/dashboard'
    return location.pathname.startsWith(to)
  }

  return (
    <aside
      className={`
        relative flex-shrink-0 flex flex-col ${drawer ? 'h-full overflow-y-auto' : ''}
        bg-sidebar border-e border-white/5
        transition-[width] duration-300 ease-in-out overflow-hidden
        ${collapsed ? 'w-[72px]' : 'w-60'}
      `}
    >
      {/* Subtle top accent line */}
      <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-gold/40 to-transparent" />

      {/* Collapse toggle */}
      {!drawer && <button
        onClick={() => setCollapsed((v) => !v)}
        aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
        className="absolute -end-3 top-6 z-20 w-6 h-6 rounded-full border border-white/10 bg-atlantic flex items-center justify-center shadow-lg hover:bg-astral/50 transition-colors duration-200 cursor-pointer"
      >
        {collapsed
          ? <ChevronLeft className="w-3 h-3 text-concrete-white/60 ltr:rotate-180" />
          : <ChevronRight className="w-3 h-3 text-concrete-white/60 ltr:rotate-180" />
        }
      </button>}

      {/* Logo area */}
      <div
        className={`flex items-center gap-3 border-b border-white/5 flex-shrink-0 ${
          collapsed ? 'justify-center px-3 py-5' : 'px-5 py-5'
        }`}
      >
        {/* Badge icon — always visible */}
        <div className="flex-shrink-0 w-9 h-9 rounded-xl overflow-hidden ring-2 ring-gold/20 shadow-md">
          <img
            src={BRAND.assets.logoDark}
            alt={`${BRAND.name.primary} ${BRAND.name.accent}`}
            className="w-full h-full object-cover"
            style={{ objectPosition: '50% 30%' }}
          />
        </div>

        {/* Brand name — hidden when collapsed */}
        {!collapsed && (
          <div className="min-w-0">
            <p className="text-sm font-bold text-concrete-white leading-tight tracking-wide">
              {BRAND.name.primary}
            </p>
            <p className="text-sm font-bold text-gold leading-tight tracking-wide">
              {BRAND.name.accent}
            </p>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex flex-col gap-1 p-3 flex-1 mt-2">
        {collapsed && (
          <div className="w-full h-px bg-white/5 mb-2" />
        )}

        {NAV.map(({ icon: Icon, label, to }) => {
          const active = isActive(to)
          return (
            <Link
              key={to}
              to={to}
              onClick={drawer ? onClose : undefined}
              title={collapsed ? label : undefined}
              className={`
                flex items-center gap-3 rounded-xl text-sm font-medium
                transition-all duration-200 cursor-pointer group
                ${collapsed ? 'justify-center px-2 py-3' : 'px-4 py-3'}
                ${active
                  ? 'bg-gold text-chosen-blue shadow-md'
                  : 'text-concrete-white/50 hover:bg-white/5 hover:text-concrete-white'
                }
              `}
            >
              <Icon
                className={`flex-shrink-0 transition-transform duration-200 ${active ? '' : 'group-hover:scale-110'}`}
                style={{ width: 18, height: 18 }}
              />
              {!collapsed && (
                <span className="whitespace-nowrap">{label}</span>
              )}
              {/* Active indicator dot when collapsed */}
              {collapsed && active && (
                <span className="sr-only">{label}</span>
              )}
            </Link>
          )
        })}
      </nav>

      {/* Footer */}
      {!collapsed && (
        <div className="p-4 border-t border-white/5">
          {supportUrl && (
            <a href={supportUrl} className="block mb-2 text-center text-xs text-gold">
              {t('contactLinks.support')}
            </a>
          )}
          <p className="text-[10px] text-concrete-white/20 text-center tracking-widest uppercase">
            © {BRAND.copy.rightsYear} {BRAND.name.primary} {BRAND.name.accent}
          </p>
          {/* the signature (owner decision 24 Dec: landing AND dashboards); hidden by the signed powered_by_khatwa switch */}
          <SupportedByKhatwa className="mt-2 justify-center text-white/40" />
        </div>
      )}
    </aside>
  )
}

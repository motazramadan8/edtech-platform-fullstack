import { useDispatch, useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { LogOut, Menu, ShoppingCart, UserRound } from 'lucide-react'
import { useState } from 'react'
import { clearCredentials, selectCurrentToken, selectCurrentUser } from '@/features/auth/authSlice'
import { logout } from '@/lib/session'
import { ThemeToggle } from '@/components/ThemeToggle'
import { LanguageToggle } from '@/components/LanguageToggle'
import { useGetCartQuery } from '@/services/paymentsApi'
import { useFlag } from '@/lib/flags'
import { useFeature } from '@/lib/features'
import type { AppDispatch } from '@/store'
import { BRAND } from '@client/brand'
import { useTranslation } from 'react-i18next'

interface Props {
  /** Opens the phone drawer (DashboardLayout); the menu button shows below md only. */
  onMenu?: () => void
}

export function DashboardHeader({ onMenu }: Props = {}) {
  const { t } = useTranslation()
  const dispatch = useDispatch<AppDispatch>()
  const user = useSelector(selectCurrentUser)
  const isParent = localStorage.getItem('userType') === 'PARENT'
  // `cart` is a sub-switch of the online_sales module: the icon needs both (all-modules-behind-flags.md §2.3)
  const salesOn = useFeature('online_sales')
  const cartOn = useFlag('cart') && salesOn
  const { data: cart } = useGetCartQuery(undefined, { skip: isParent || !cartOn })
  const cartCount = cart?.item_count ?? 0

  const token = useSelector(selectCurrentToken)
  const [loggingOut, setLoggingOut] = useState(false)

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    dispatch(clearCredentials())
    await logout(token) // revokes the token, clears the session and reloads into /login
  }

  const phone = user?.phone_number ?? ''
  // Avatar: last two phone digits, else the first letter of the user's name, else a neutral icon.
  // Never a brand name or brand initials (the header is shared by every client).
  const nameInitial = Array.from(user?.display_name?.trim() ?? '')[0] ?? ''
  const initials = phone ? phone.slice(-2) : nameInitial

  return (
    <header className="h-16 flex items-center justify-between gap-2 px-4 md:px-6 border-b border-border bg-card/80 backdrop-blur-sm flex-shrink-0 z-10">
      {/* Phones (below md): the menu button opens the sidebar as a drawer */}
      {onMenu && (
        <button
          type="button"
          data-shell-menu
          onClick={onMenu}
          aria-label={t('shell.openMenu')}
          className="md:hidden w-9 h-9 flex-shrink-0 rounded-xl flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground transition-colors duration-200 cursor-pointer"
        >
          <Menu style={{ width: 20, height: 20 }} />
        </button>
      )}

      {/* Right: greeting (from sm up; a phone row has no room for it beside the actions) */}
      <p className="hidden sm:block text-sm text-muted-foreground">
        {t('header.welcome')}{' '}
        <span className="font-bold text-gold">{BRAND.name.primary} {BRAND.name.accent}</span>
      </p>

      {/* Left: actions */}
      <div className="flex items-center gap-1.5">
        {!isParent && cartOn && (
          <Link
            to="/cart"
            aria-label={t('header.cart')}
            className="relative w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground transition-colors duration-200 cursor-pointer"
          >
            <ShoppingCart style={{ width: 18, height: 18 }} />
            {cartCount > 0 && (
              <span className="absolute -top-0.5 -start-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-gold text-chosen-blue text-[10px] font-bold flex items-center justify-center ring-2 ring-card tabular-nums">
                {cartCount}
              </span>
            )}
          </Link>
        )}

        <LanguageToggle />
        <ThemeToggle />

        {/* Notifications */}
        {/* <button
          aria-label="الإشعارات"
          className="relative w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground transition-colors duration-200 cursor-pointer"
        >
          <Bell style={{ width: 18, height: 18 }} />
          <span className="absolute top-1.5 start-1.5 w-2 h-2 rounded-full bg-gold ring-2 ring-card" />
        </button> */}

        {/* Divider */}
        <div className="w-px h-6 bg-border mx-1" />

        {/* User */}
        <div className="flex items-center gap-2.5 pe-1">
          <div className="w-8 h-8 rounded-full bg-atlantic flex items-center justify-center text-concrete-white text-xs font-bold select-none ring-2 ring-gold/30">
            {initials || <UserRound aria-hidden="true" style={{ width: 16, height: 16 }} />}
          </div>
          {phone && (
            <span className="hidden md:block text-sm text-foreground font-medium tabular-nums" dir="ltr">
              {phone}
            </span>
          )}
        </div>

        {/* Logout */}
        <button
          onClick={handleLogout}
          title={t('common.logout')}
          aria-label={t('common.logout')}
          className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors duration-200 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span className="hidden sm:inline text-xs font-medium">{t('header.logoutShort')}</span>
        </button>
      </div>
    </header>
  )
}

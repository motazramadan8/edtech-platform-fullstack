import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { Menu, ShoppingCart, UserRound } from 'lucide-react'
import { LanguageToggle } from '@/components/LanguageToggle'
import { iconButtonClass } from '@/components/kit'
import { selectCurrentUser } from '@/features/auth/authSlice'
import { useFlag } from '@/lib/flags'
import { useMeQuery } from '@/services/authApi'
import { useGetCartQuery } from '@/services/paymentsApi'

/**
 * Top bar of the redesign. Same data and the same checks as the current header (DashboardHeader.tsx): the cart
 * icon only when the `cart` flag is on and the user is not a parent, with the same cart query. No search (it
 * would need data this bar does not load) and no notifications bell (none exist): §5.
 */
export function TopBarV2({ onMenu }: { onMenu: () => void }) {
  const { t } = useTranslation()
  // /api/auth/me/ is the query AuthGuard already holds: reading it here adds no request.
  const { data: me } = useMeQuery()
  const stored = useSelector(selectCurrentUser)
  const user = me ?? stored
  const isParent = localStorage.getItem('userType') === 'PARENT'
  const cartOn = useFlag('cart')
  const { data: cart } = useGetCartQuery(undefined, { skip: isParent || !cartOn })
  const cartCount = cart?.item_count ?? 0
  const phone = user?.phone_number ?? ''
  const name = user?.display_name?.trim() ?? ''
  const initial = Array.from(name)[0] ?? (phone ? phone.slice(-2) : '')

  return (
    <header className="flex items-center gap-3">
      <button type="button" onClick={onMenu} aria-label={t('shell.openMenu')} className={iconButtonClass('lg:hidden')}>
        <Menu aria-hidden="true" className="h-[22px] w-[22px]" />
      </button>
      <div className="flex-1" />
      {!isParent && cartOn && (
        <Link to="/cart" aria-label={t('header.cart')} className={iconButtonClass('relative')}>
          <ShoppingCart aria-hidden="true" className="h-[22px] w-[22px]" />
          {cartCount > 0 && (
            <span className="absolute -top-1 -start-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-ui-accent px-1 text-[11px] font-bold text-ui-on-accent tabular-nums">
              {cartCount}
            </span>
          )}
        </Link>
      )}
      <LanguageToggle />
      <div className="flex items-center gap-3 rounded-[18px] bg-ui-card py-1.5 ps-1.5 pe-4">
        <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-xl bg-ui-tint-accent font-semibold text-ui-ink">
          {initial || <UserRound className="h-4 w-4" />}
        </span>
        <span className="hidden min-w-0 flex-col leading-tight sm:flex">
          {name && <span className="truncate text-[15px] font-semibold text-ui-ink">{name}</span>}
          {phone && <span className="text-[13px] text-ui-ink-muted tabular-nums" dir="ltr">{phone}</span>}
        </span>
      </div>
    </header>
  )
}

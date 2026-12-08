import { useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { Menu, Search, ShoppingCart, UserRound } from 'lucide-react'
import { LanguageToggle } from '@/components/LanguageToggle'
import { iconButtonClass } from '@/components/kit'
import { selectCurrentUser } from '@/features/auth/authSlice'
import { useFlag } from '@/lib/flags'
import { useFeature } from '@/lib/features'
import { useMeQuery } from '@/services/authApi'
import { useGetCartQuery } from '@/services/paymentsApi'

/**
 * Top bar of the redesign: search on the start side, actions (cart, language, account) on the end side, aligned
 * with the page content. Same data and the same checks as the current header (DashboardHeader.tsx): the cart
 * icon only when the `cart` flag is on and the user is not a parent, with the same cart query.
 *
 * Search needs no new data (§5, decision 9): it opens /courses?search=…, where the courses page filters the list
 * it already loads. On /courses this field IS the page's search: it edits ?search= as you type (the page has no
 * second field). Parents have no courses page, so they get no search. No notifications bell (none exist).
 */
export function TopBarV2({ onMenu }: { onMenu: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [params, setParams] = useSearchParams()
  // /api/auth/me/ is the query AuthGuard already holds: reading it here adds no request.
  const { data: me } = useMeQuery()
  const stored = useSelector(selectCurrentUser)
  const user = me ?? stored
  const isParent = localStorage.getItem('userType') === 'PARENT'
  // `cart` is a sub-switch of the online_sales module: the icon needs both (all-modules-behind-flags.md §2.3)
  const salesOn = useFeature('online_sales')
  const cartOn = useFlag('cart') && salesOn
  const { data: cart } = useGetCartQuery(undefined, { skip: isParent || !cartOn })
  const cartCount = cart?.item_count ?? 0
  const phone = user?.phone_number ?? ''
  const name = user?.display_name?.trim() ?? ''
  const grade = me?.grade_label?.trim() ?? ''
  const initial = Array.from(name)[0] ?? (phone ? phone.slice(-2) : '')
  // On /courses the field edits the page's ?search= directly; elsewhere it holds its text until submitted.
  const onCourses = pathname === '/courses'
  const [draft, setDraft] = useState('')
  const query = onCourses ? params.get('search') ?? '' : draft
  const setQuery = (value: string) => {
    if (!onCourses) return setDraft(value)
    const next = new URLSearchParams(params)
    if (value) next.set('search', value)
    else next.delete('search')
    setParams(next, { replace: true })
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (onCourses) return
    const q = draft.trim()
    setDraft('')
    navigate(q ? `/courses?search=${encodeURIComponent(q)}` : '/courses')
  }

  return (
    <header className="flex items-center gap-3">
      <button type="button" onClick={onMenu} aria-label={t('shell.openMenu')} className={iconButtonClass('flex-none lg:hidden')}>
        <Menu aria-hidden="true" className="h-[22px] w-[22px]" />
      </button>
      {isParent ? (
        <div className="flex-1" />
      ) : (
        <form role="search" onSubmit={submit} className="flex min-w-0 flex-1">
          <label className="flex h-12 w-full min-w-0 items-center gap-2.5 rounded-full bg-ui-card shadow-ui-card px-4 text-ui-ink-muted focus-within:outline-2 focus-within:outline-ui-primary-ink md:max-w-[420px] md:px-5">
            <Search aria-hidden="true" className="h-5 w-5 flex-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('courses.search')}
              aria-label={t('courses.search')}
              className="min-w-0 flex-1 border-0 bg-transparent text-[15px] text-ui-ink outline-none placeholder:text-ui-ink-muted"
            />
          </label>
        </form>
      )}
      <div className="flex flex-none items-center gap-2 sm:gap-3">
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
        <LanguageToggle className="h-12 rounded-2xl border-0 bg-ui-card px-3 text-ui-ink-soft hover:bg-ui-tint-primary" />
        {/* identity card (board "Main"): avatar always; name and grade (or the phone when there is no grade) from
            the small breakpoint up. From the account query AuthGuard holds (/api/auth/me/ grade_label). */}
        <div data-identity className="flex items-center gap-3 rounded-[18px] bg-ui-card shadow-ui-card p-1 sm:py-1.5 sm:ps-1.5 sm:pe-4"
          title={[name, grade || phone].filter(Boolean).join(' · ') || undefined}>
          <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-ui-tint-accent font-semibold text-ui-ink">
            {initial || <UserRound className="h-4 w-4" />}
          </span>
          <span className="hidden min-w-0 max-w-[180px] flex-col leading-tight sm:flex">
            {name && <span className="truncate text-[15px] font-semibold text-ui-ink">{name}</span>}
            {grade
              ? <span className="truncate text-[13px] text-ui-ink-muted">{grade}</span>
              : phone && <span className="text-[13px] text-ui-ink-muted tabular-nums" dir="ltr">{phone}</span>}
          </span>
        </div>
      </div>
    </header>
  )
}

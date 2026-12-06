import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { iconButtonClass } from '@/components/kit'
import { SideNavV2 } from './SideNavV2'
import { TopBarV2 } from './TopBarV2'

/**
 * The redesigned shell (ui_v2). Rules that keep the exam watermark intact (docs/design/redesign.md §4.1):
 * no `transform`, `filter`, `backdrop-filter` or `contain` on any ancestor of <main>, and the phone drawer sits
 * at z-20, under the watermark (z-30).
 */
export function ShellV2({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  // The drawer belongs to the route it was opened on: any navigation closes it.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null)

  return (
    <div data-ui="v2" className="min-h-screen bg-ui-page font-ui-body text-ui-ink">
      <div className="mx-auto flex max-w-[1600px] gap-6 p-4 lg:p-6">
        <aside className="hidden w-[248px] flex-none lg:block">
          <div className="sticky top-6 h-[calc(100vh-3rem)]"><SideNavV2 /></div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <TopBarV2 onMenu={() => setOpen(true)} />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
      {open && (
        <div className="fixed inset-0 z-20 lg:hidden" role="dialog" aria-modal="true" aria-label={t('shell.mainNav')}>
          <button type="button" aria-label={t('shell.closeMenu')} onClick={() => setOpen(false)}
            className="absolute inset-0 bg-ui-ink/40" />
          <div className="absolute inset-y-0 start-0 flex w-[280px] max-w-[85vw] flex-col gap-3 p-3">
            <button type="button" onClick={() => setOpen(false)} aria-label={t('shell.closeMenu')} className={iconButtonClass('self-end')}>
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
            <div className="min-h-0 flex-1"><SideNavV2 onNavigate={() => setOpen(false)} /></div>
          </div>
        </div>
      )}
    </div>
  )
}

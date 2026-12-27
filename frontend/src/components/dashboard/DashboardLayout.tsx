import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Loader2, X } from 'lucide-react'
import { DashboardSidebar } from './DashboardSidebar'
import { DashboardHeader } from './DashboardHeader'
import { ShellV2 } from './v2/ShellV2'
import { UnsentExams } from './UnsentExams'
import { useUiVersion } from '@/lib/uiVersion'

interface Props {
  children: React.ReactNode
}

export function DashboardLayout({ children }: Props) {
  const version = useUiVersion()
  const { t } = useTranslation()
  const { pathname } = useLocation()
  // v1 phone drawer (below md the sidebar is not in the row): closed on every load, and it belongs to the route it
  // was opened on, so any navigation closes it.
  const [menuOn, setMenuOn] = useState<string | null>(null)
  const menuOpen = menuOn === pathname
  // Until the server config answers, the same spinner AuthGuard shows: never the old shell first and then
  // the new one (docs/design/redesign.md §6.2). A failed config request settles on 'v1'.
  if (version === 'loading') {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center" aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin text-astral" />
      </div>
    )
  }
  if (version === 'v2') return <ShellV2><UnsentExams />{children}</ShellV2>
  return (
    <div className="flex min-h-screen bg-background">
      {/* md and up: the sidebar beside the page, as before. Below md (phones) it would take 240 px of the row
          and squeeze the page into the rest, so it opens as a drawer from the header's menu button instead. */}
      <div data-shell-sidebar className="hidden md:flex">
        <DashboardSidebar />
      </div>
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader onMenu={() => setMenuOn(pathname)} />
        <main className="flex-1 overflow-auto p-6">
          <UnsentExams />
          {children}
        </main>
      </div>
      {/* z-20: under the lecture / exam watermark (z-30), like the redesign's drawer */}
      {menuOpen && (
        <div data-shell-drawer className="fixed inset-0 z-20 md:hidden" role="dialog" aria-modal="true" aria-label={t('shell.mainNav')}>
          <button type="button" aria-label={t('shell.closeMenu')} onClick={() => setMenuOn(null)}
            className="absolute inset-0 bg-black/50" />
          <div className="absolute inset-y-0 start-0 flex max-w-[85vw]">
            <DashboardSidebar drawer onClose={() => setMenuOn(null)} />
          </div>
          <button type="button" aria-label={t('shell.closeMenu')} onClick={() => setMenuOn(null)}
            className="absolute top-4 end-4 w-10 h-10 rounded-xl flex items-center justify-center bg-card text-foreground border border-border shadow-md cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  )
}

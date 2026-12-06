import { Loader2 } from 'lucide-react'
import { DashboardSidebar } from './DashboardSidebar'
import { DashboardHeader } from './DashboardHeader'
import { ShellV2 } from './v2/ShellV2'
import { useUiVersion } from '@/lib/uiVersion'

interface Props {
  children: React.ReactNode
}

export function DashboardLayout({ children }: Props) {
  const version = useUiVersion()
  // Until the server config answers, the same spinner AuthGuard shows: never the old shell first and then
  // the new one (docs/design/redesign.md §6.2). A failed config request settles on 'v1'.
  if (version === 'loading') {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center" aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin text-astral" />
      </div>
    )
  }
  if (version === 'v2') return <ShellV2>{children}</ShellV2>
  return (
    <div className="flex min-h-screen bg-background">
      <DashboardSidebar />
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-6">
          {children}
        </main>
      </div>
    </div>
  )
}

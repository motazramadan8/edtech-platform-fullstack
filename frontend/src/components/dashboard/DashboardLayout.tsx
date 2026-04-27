import { DashboardSidebar } from './DashboardSidebar'
import { DashboardHeader } from './DashboardHeader'

interface Props {
  children: React.ReactNode
}

export function DashboardLayout({ children }: Props) {
  return (
    <div className="flex min-h-screen bg-background" dir="rtl">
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

import { useDispatch, useSelector } from 'react-redux'
import { LogOut } from 'lucide-react'
import { clearCredentials, selectCurrentUser } from '@/features/auth/authSlice'
import { ThemeToggle } from '@/components/ThemeToggle'
import type { AppDispatch } from '@/store'

export function DashboardHeader() {
  const dispatch = useDispatch<AppDispatch>()
  const user = useSelector(selectCurrentUser)

  function handleLogout() {
    dispatch(clearCredentials())
    localStorage.removeItem('refreshToken')
    localStorage.removeItem('pendingApproval')
    localStorage.removeItem('userType')
  }

  const phone = user?.phone_number ?? ''
  const initials = phone ? phone.slice(-2) : 'CE'

  return (
    <header className="h-16 flex items-center justify-between px-6 border-b border-border bg-card/80 backdrop-blur-sm flex-shrink-0 z-10">
      {/* Right: greeting */}
      <p className="text-sm text-muted-foreground">
        أهلاً بك في{' '}
        <span className="font-bold text-gold">Captain English</span>
      </p>

      {/* Left: actions */}
      <div className="flex items-center gap-1.5">
        <ThemeToggle />

        {/* Notifications */}
        {/* <button
          aria-label="الإشعارات"
          className="relative w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground transition-colors duration-200 cursor-pointer"
        >
          <Bell style={{ width: 18, height: 18 }} />
          <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-gold ring-2 ring-card" />
        </button> */}

        {/* Divider */}
        <div className="w-px h-6 bg-border mx-1" />

        {/* User */}
        <div className="flex items-center gap-2.5 pl-1">
          <div className="w-8 h-8 rounded-full bg-atlantic flex items-center justify-center text-concrete-white text-xs font-bold select-none ring-2 ring-gold/30">
            {initials}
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
          title="تسجيل الخروج"
          aria-label="تسجيل الخروج"
          className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors duration-200 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span className="hidden sm:inline text-xs font-medium">خروج</span>
        </button>
      </div>
    </header>
  )
}

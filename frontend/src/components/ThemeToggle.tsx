import { Sun, Moon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTheme } from '@/context/ThemeContext'

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme()

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggleTheme}
      aria-label={theme === 'dark' ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'}
      className="w-9 h-9 rounded-lg border border-border hover:border-gold/50 cursor-pointer transition-colors"
    >
      {theme === 'dark' ? (
        <Sun className="h-4 w-4 text-gold-light" />
      ) : (
        <Moon className="h-4 w-4 text-astral" />
      )}
    </Button>
  )
}

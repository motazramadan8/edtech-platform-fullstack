import { useTheme as useAppTheme } from '@/context/ThemeContext'

/**
 * Landing / legal pages theme. Delegates to the single app-wide ThemeContext so the
 * choice is shared everywhere (it used to keep its own "lp-theme" key and strip the
 * `dark` class on unmount, which flipped the dashboard to light mode on navigation).
 */
export function useTheme() {
  const { theme, toggleTheme } = useAppTheme()
  return { isDark: theme === 'dark', theme, toggle: toggleTheme }
}

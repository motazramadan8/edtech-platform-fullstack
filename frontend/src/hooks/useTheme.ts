import { useEffect, useState } from 'react';

type Theme = 'dark' | 'light';

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem('lp-theme') as Theme) ?? 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    localStorage.setItem('lp-theme', theme);
    // Toggle on <html> so CSS custom properties in .dark {} cascade to all descendants
    // (CSS vars defined on a class selector only apply when that selector is in the cascade chain)
    const html = document.documentElement;
    if (theme === 'dark') {
      html.classList.add('dark');
    } else {
      html.classList.remove('dark');
    }
    return () => html.classList.remove('dark');
  }, [theme]);

  const toggle = () => setTheme(t => (t === 'dark' ? 'light' : 'dark'));

  return { isDark: theme === 'dark', theme, toggle };
}

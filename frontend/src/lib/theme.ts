/** The student app's theme rule (ThemeContext; index.html repeats it before React loads). */
export type Theme = 'light' | 'dark'

/** localStorage keys. `theme` is the current screens' value (kept as before); `themeChosen` = the student picked one
 *  with the toggle; `uiLast` = the screen set this browser last settled on (lets index.html paint the right theme
 *  before the config answers). */
export const THEME_KEY = 'theme'
export const THEME_CHOSEN_KEY = 'themeChosen'
export const UI_LAST_KEY = 'uiLast'

export function read(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}

/**
 * The theme a screen shows (pure; index.html repeats this rule before React loads):
 * - the redesign (ui_v2) is light by default (owner's decision, 2026-12-07); only the student's own choice with the
 *   toggle makes it dark;
 * - the current screens keep their rule exactly: the saved theme, dark when none.
 */
export function effectiveTheme(saved: Theme | null, chosen: boolean, redesign: boolean): Theme {
  if (redesign && !chosen) return 'light'
  return saved ?? 'dark'
}

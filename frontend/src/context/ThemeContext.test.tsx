/**
 * Student default theme (owner's decision, 2026-12-07; design fix plan PR 9): the redesign (ui_v2) is light unless the
 * student chose a theme with the toggle; the current screens keep their rule exactly (saved theme, dark when none).
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ThemeProvider, useTheme } from './ThemeContext'
import { THEME_CHOSEN_KEY, UI_LAST_KEY, effectiveTheme } from '@/lib/theme'

// Vitest serves index.html like any file: read the inline pre-paint script from disk (no Node types here).
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync: (p: string, enc: string) => string }
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd()
const PREPAINT = /<script>([\s\S]*?)<\/script>/.exec(fs.readFileSync(`${cwd}/index.html`, 'utf8'))![1]

const box = {} as { api: ReturnType<typeof useTheme> }
function Probe() {
  const value = useTheme()
  useEffect(() => { box.api = value })
  return <output data-testid="theme">{value.theme}</output>
}
const mount = () => render(<ThemeProvider><Probe /></ThemeProvider>)
const dark = () => document.documentElement.classList.contains('dark')

beforeEach(() => { localStorage.clear(); document.documentElement.className = '' })
afterEach(cleanup)

describe('effectiveTheme', () => {
  it.each([
    // saved, chosen, redesign → theme
    [null, false, false, 'dark'], ['light', false, false, 'light'], ['dark', false, false, 'dark'],
    [null, false, true, 'light'], ['dark', false, true, 'light'], ['dark', true, true, 'dark'], ['light', true, true, 'light'],
  ] as const)('saved %s, chosen %s, redesign %s → %s', (saved, chosen, redesign, want) => {
    expect(effectiveTheme(saved, chosen, redesign)).toBe(want)
  })
})

describe('ThemeProvider', () => {
  it('current screens: dark when nothing is saved, and the saved value is written as before', () => {
    mount()
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
    expect(dark()).toBe(true)
    expect(localStorage.getItem('theme')).toBe('dark')
  })

  it('the redesign: light by default even with the old auto-saved "dark"; the saved value is left alone', () => {
    localStorage.setItem('theme', 'dark')
    mount()
    act(() => box.api.setRedesign(true))
    expect(screen.getByTestId('theme')).toHaveTextContent('light')
    expect(dark()).toBe(false)
    expect(localStorage.getItem('theme')).toBe('dark')
    act(() => box.api.setRedesign(false)) // back on the current screens: exactly what they had
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
  })

  it("the student's own choice wins on the redesign and is remembered", () => {
    mount()
    act(() => box.api.setRedesign(true))
    act(() => box.api.toggleTheme())
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
    expect(localStorage.getItem(THEME_CHOSEN_KEY)).toBe('1')
    cleanup()
    mount()
    act(() => box.api.setRedesign(true))
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
  })

  it('before the version settles it follows the last settled set (no flash on the redesign)', () => {
    localStorage.setItem(UI_LAST_KEY, 'v2')
    localStorage.setItem('theme', 'dark')
    mount()
    expect(screen.getByTestId('theme')).toHaveTextContent('light')
  })
})

describe('index.html pre-paint script: the same rule before React loads', () => {
  it.each([
    // theme, themeChosen, uiLast → dark?
    [null, null, null, true], ['light', null, null, false], ['dark', null, null, true], ['light', null, 'v1', false],
    ['dark', null, 'v2', false], [null, null, 'v2', false], ['dark', '1', 'v2', true], ['light', '1', 'v2', false],
  ])('theme %s, chosen %s, uiLast %s → dark %s', (theme, chosen, last, want) => {
    if (theme) localStorage.setItem('theme', theme)
    if (chosen) localStorage.setItem(THEME_CHOSEN_KEY, chosen)
    if (last) localStorage.setItem(UI_LAST_KEY, last)
    new Function(PREPAINT)()
    expect(dark()).toBe(want)
    expect(effectiveTheme(theme as 'light' | 'dark' | null, chosen === '1', last === 'v2') === 'dark').toBe(want)
  })
})

// The screenshot harness (scripts/ui-shots) puts each shot in its mode with these keys. Before, a student "dark" shot
// set only theme=dark, which the redesign ignores (light unless chosen): every v2 dark shot was the light one.
const { themeStorage } = (await import(
  // @ts-expect-error plain JS harness module, no types
  '../../../scripts/ui-shots/fixtures.mjs'
)) as {
  themeStorage: (app: string, mode: string, lang: string) => Record<string, string>
}

describe('ui-shots harness: a student shot is in the mode it is named for', () => {
  it.each([
    ['dark', true, true], ['light', true, false], ['dark', false, true], ['light', false, false],
  ] as const)('%s shot, redesign %s → dark %s (React and the pre-paint script)', (mode, redesign, want) => {
    for (const [k, v] of Object.entries(themeStorage('student', mode, 'ar'))) localStorage.setItem(k, v)
    if (redesign) localStorage.setItem(UI_LAST_KEY, 'v2')
    new Function(PREPAINT)()
    expect(dark()).toBe(want)
    document.documentElement.className = ''
    mount()
    act(() => box.api.setRedesign(redesign))
    expect(screen.getByTestId('theme')).toHaveTextContent(mode)
    expect(dark()).toBe(want)
  })
})

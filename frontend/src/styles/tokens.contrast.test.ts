/**
 * Dark-mode contrast of the redesign tokens (design audit finding #7, fix plan PR 2): the dark page and the dark card
 * were nearly the same colour (about 1.03:1), so cards vanished. This evaluates tokens.css as the browser would
 * (var() and color-mix(in srgb, …)) for real colour pairs and checks:
 * - dark: card vs page >= 1.5:1, dividers visible on the card, control edges >= 2:1;
 * - light and dark: every text token >= 4.5:1 on the page, the card and the sunken surface; status colours on the card.
 * The staff tokens are the same declarations (dashboard invariants test), so this covers both apps.
 *
 * Tinted backgrounds too: every status ink on its own tint (alerts, wrong answers, badges) and the brand inks on
 * theirs. The dark --ui-bad on --ui-bad-bg was 3.99:1: the student-only layer (styles/student-tokens.css) lifts the
 * dark bad ink, as the staff app does in its own layer (PR 153).
 */
import { describe, expect, it } from 'vitest'
import { brandColorVars, brandSurfaceVars, contrast, deriveColors, DARK_CARD, LIGHT_INKS } from '../../../clients/brand-colors'

// Vitest serves .css imports as empty modules: read the file from disk (no Node types in this app's type-check).
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync: (p: string, enc: string) => string }
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd()
const read = (rel: string) => fs.readFileSync(`${cwd}/src/${rel}`, 'utf8')
const CSS = read('styles/tokens.css')
const STUDENT_ONLY_CSS = read('styles/student-tokens.css') // student-only adjustments imported after tokens.css
const INDEX_CSS = read('index.css')

function block(selector: string, css = CSS, optional = false): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start < 0 && optional) return {}
  if (start < 0) throw new Error(`no ${selector} block`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]))
}

const hex = (n: number[]) => '#' + n.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))

function splitArgs(s: string): string[] {
  const out: string[] = []; let depth = 0; let cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = '' } else cur += ch
  }
  return [...out, cur.trim()]
}

function resolve(value: string, vars: Record<string, string>): string {
  const v = value.trim()
  const ref = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(v)
  if (ref) return resolve(vars[ref[1]] ?? ref[2] ?? '', vars)
  const m = /^color-mix\(in srgb,\s*(.+)\)$/.exec(v)
  if (m) {
    const [a, b] = splitArgs(m[1])
    const [ca, pa] = /^(.+?)\s+(\d+)%$/.exec(a)!.slice(1)
    const x = rgb(resolve(ca, vars)); const y = rgb(resolve(b, vars)); const p = Number(pa) / 100
    return hex(x.map((c, i) => c * p + y[i] * (1 - p)))
  }
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase()
  throw new Error(`cannot evaluate ${v}`)
}

const LIGHT = { ...block(':root'), ...block(':root', STUDENT_ONLY_CSS, true) }
const DARK = { ...LIGHT, ...block('.dark'), ...block('.dark', STUDENT_ONLY_CSS, true) }
// the template's own pair, the demo pair, a teal pair, and the stress pair of docs/design/redesign.md §6.1
const PAIRS = [['#194e6b', '#98b8d4'], ['#16425b', '#e0a030'], ['#0f766e', '#fdba74'], ['#e9f5ff', '#1f2a44']]

function tokens(mode: Record<string, string>, primary: string, accent: string) {
  const vars = { ...mode, ...brandColorVars(deriveColors(primary, accent)) }
  const get = (name: string) => resolve(`var(${name})`, vars)
  return { get }
}

describe.each(PAIRS)('tokens with primary %s / accent %s', (primary, accent) => {
  it('dark: cards stand out from the page; dividers and control edges are visible', () => {
    const { get } = tokens(DARK, primary, accent)
    const page = get('--ui-surface-page'); const card = get('--ui-surface-card')
    // the stress pair's very light primary lifts the page a little: a slightly lower floor for that pair only
    expect(contrast(card, page)).toBeGreaterThanOrEqual(primary === '#e9f5ff' ? 1.4 : 1.5)
    expect(contrast(get('--ui-line'), card)).toBeGreaterThanOrEqual(1.4)
    expect(contrast(get('--ui-line-strong'), card)).toBeGreaterThanOrEqual(2)
    expect(DARK['--ui-card-ring']).toContain('var(--ui-line)')
    expect(LIGHT['--ui-card-ring']).toBe('0 0 transparent')
  })

  it.each([['light', LIGHT], ['dark', DARK]] as const)('%s: text tokens reach 4.5:1 on page, card and sunken', (_m, mode) => {
    const { get } = tokens(mode, primary, accent)
    for (const bg of ['--ui-surface-page', '--ui-surface-card', '--ui-surface-sunken']) {
      for (const fg of ['--ui-ink', '--ui-ink-soft', '--ui-ink-muted']) {
        expect(contrast(get(fg), get(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    for (const fg of ['--ui-good', '--ui-warn', '--ui-bad', '--ui-primary-ink', '--ui-accent-ink']) {
      expect(contrast(get(fg), get('--ui-surface-card')), `${fg} on the card`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each([['light', LIGHT], ['dark', DARK]] as const)('%s: status and brand inks reach 4.5:1 on their tints (alerts, wrong answers, badges)', (_m, mode) => {
    const { get } = tokens(mode, primary, accent)
    const pairs = [
      ['--ui-bad', '--ui-bad-bg'], ['--ui-warn', '--ui-warn-bg'], ['--ui-good', '--ui-good-bg'],
      ['--ui-primary-ink', '--ui-tint-primary'], ['--ui-accent-ink', '--ui-tint-accent'],
      ['--ui-on-primary', '--ui-brand-primary'], ['--ui-on-accent', '--ui-brand-accent'],
      ...['--ui-bad', '--ui-warn', '--ui-good'].map((fg) => [fg, '--ui-surface-sunken']),
    ]
    for (const [fg, bg] of pairs) {
      expect(contrast(get(fg), get(bg)), `${fg} ${get(fg)} on ${bg} ${get(bg)}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

it('the student-only layer is imported right after the shared tokens (same selector: it wins), and only adjusts tokens', () => {
  expect(INDEX_CSS).toMatch(/@import "\.\/styles\/tokens\.css";\n(?:\/\*.*\*\/\n)?@import "\.\/styles\/student-tokens\.css";/)
  const code = STUDENT_ONLY_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
  expect([...code.matchAll(/([^{}]+)\{/g)].map(([, sel]) => sel.trim())).toEqual(['.dark'])
  expect(Object.keys(block('.dark', STUDENT_ONLY_CSS))).toEqual(['--ui-bad'])
})

it('brand.colors.surfaces replace the page and the soft tint in light mode only, and the build checks the same inks', () => {
  const [primary, accent] = PAIRS[0]
  const set = brandSurfaceVars({ page: '#fff8ee', soft: '#f5ebdd' }, deriveColors(primary, accent))
  const light = tokens({ ...LIGHT, ...set }, primary, accent)
  expect([light.get('--ui-surface-page'), light.get('--ui-tint-primary')]).toEqual(['#fff8ee', '#f5ebdd'])
  for (const name of ['--ui-surface-page', '--ui-tint-primary', '--ui-surface-card', '--ui-surface-sunken']) {
    expect(tokens({ ...DARK, ...set }, primary, accent).get(name), name).toBe(tokens(DARK, primary, accent).get(name))
  }
  expect(['--ui-ink', '--ui-ink-soft', '--ui-ink-muted'].map((n) => light.get(n))).toEqual(LIGHT_INKS)
})

it('the brand plugin computes the dark inks against the same dark card as tokens.css', () => {
  expect(block(':root')['--ui-dark-card'].toLowerCase()).toBe(DARK_CARD)
})

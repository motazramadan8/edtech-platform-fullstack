import { describe, expect, it } from 'vitest'
import { assertBrandHex, brandColorVars, brandSurfaceVars, contrast, deriveColors, onColor, LIGHT_CARD, DARK_CARD, mix } from '../../../clients/brand-colors'
import { brandHtml } from '../../../clients/vite-brand-plugin'
import type { BrandConfig } from '../../../clients/brand.types'

// Test colour pairs only: the template's colours and a deliberately hard "stress" pair. Never a client's.
const PAIRS: [string, string][] = [['#194e6b', '#98b8d4'], ['#f4d35e', '#1b2a41'], ['#ffffff', '#000000'], ['#777777', '#888888']]

describe('derived brand colours (docs/design/redesign.md §1.3)', () => {
  it.each(PAIRS)('text on and in %s / %s always reaches 4.5:1', (primary, accent) => {
    const d = deriveColors(primary, accent)
    expect(contrast(d.onPrimary, d.primary)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(d.onAccent, d.accent)).toBeGreaterThanOrEqual(4.5)
    for (const [ink, card, tint, pct] of [
      [d.primaryInk, LIGHT_CARD, d.primary, 0.1], [d.accentInk, LIGHT_CARD, d.accent, 0.22],
      [d.primaryInkDark, DARK_CARD, d.primary, 0.18], [d.accentInkDark, DARK_CARD, d.accent, 0.28],
    ] as const) {
      expect(contrast(ink, card)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(ink, mix(card, tint, pct))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a dark primary is left unchanged; a too-light one is darkened only as text, with a warning', () => {
    expect(deriveColors('#194e6b', '#98b8d4').primaryInk).toBe('#194e6b')
    const light = deriveColors('#f4d35e', '#1b2a41')
    expect(light.primary).toBe('#f4d35e') // fills keep the true colour
    expect(light.primaryInk).not.toBe('#f4d35e')
    expect(light.adjusted.join('\n')).toContain('primary #f4d35e is too light')
  })

  it('the better of white or near-black always reaches 4.5:1', () => {
    for (let v = 0; v <= 255; v += 5) {
      const hex = '#' + v.toString(16).padStart(2, '0').repeat(3)
      expect(contrast(onColor(hex), hex)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('refuses anything but #rgb / #rrggbb, so a style tag can never be broken out of', () => {
    for (const bad of ['red', 'rgb(1,2,3)', '#12', '#1234567', '#194e6b;}</style>']) expect(() => deriveColors(bad, '#000')).toThrow()
  })

  it('writes only the new variable names', () => {
    expect(Object.keys(brandColorVars(deriveColors('#194e6b', '#98b8d4')))).toEqual([
      '--brand-primary', '--brand-accent', '--on-primary', '--on-accent',
      '--primary-ink-light', '--accent-ink-light', '--primary-ink-dark', '--accent-ink-dark',
    ])
  })
})

describe('optional page and soft backgrounds (brand.colors.surfaces)', () => {
  const d = deriveColors('#194e6b', '#98b8d4')

  it('writes nothing when unset, and only what is set', () => {
    expect(brandSurfaceVars(undefined, d)).toEqual({})
    expect(brandSurfaceVars({}, d)).toEqual({})
    expect(brandSurfaceVars({ page: '#FFF8EE' }, d)).toEqual({ '--brand-surface-page': '#fff8ee' })
    expect(brandSurfaceVars({ page: '#fff8ee', soft: '#f5ebdd' }, d)).toEqual({ '--brand-surface-page': '#fff8ee', '--brand-surface-soft': '#f5ebdd' })
  })

  it('stops the build on a colour text cannot be read on, and on anything but hex', () => {
    expect(() => brandSurfaceVars({ page: '#c9b79c' }, d)).toThrow(/surfaces\.page #c9b79c: text .*needs 4\.5:1/)
    expect(() => brandSurfaceVars({ soft: 'beige' }, d)).toThrow('brand.colors.surfaces.soft must be a hex colour')
  })
})

describe('client colours must be hex (build error)', () => {
  it('accepts #rgb and #rrggbb', () => {
    for (const v of ['#194e6b', '#ABC', ' #98b8d4 ']) expect(() => assertBrandHex('primary', v)).not.toThrow()
  })

  it.each(['rgb(25, 78, 107)', 'hsl(200 60% 26%)', 'teal', 'var(--x)', '#12345', '#1234567', '', undefined])(
    'rejects %j with a message naming the field',
    (v) => {
      expect(() => assertBrandHex('accent', v)).toThrow(/^brand\.colors\.accent must be a hex colour, #rgb or #rrggbb/)
    },
  )

  it('the brand plugin stops the build on a non-hex primary, secondary or accent', () => {
    const base = { fonts: {}, social: {}, contact: {}, meta: { description: '' },
      colors: { primary: '#194e6b', secondary: '#377ea3', accent: '#98b8d4' } }
    expect(() => brandHtml(base as unknown as BrandConfig, 'student')).not.toThrow()
    for (const field of ['primary', 'secondary', 'accent'] as const) {
      const brand = { ...base, colors: { ...base.colors, [field]: 'rgb(1, 2, 3)' } }
      expect(() => brandHtml(brand as unknown as BrandConfig, 'student')).toThrow(`brand.colors.${field} must be a hex colour`)
    }
  })
})

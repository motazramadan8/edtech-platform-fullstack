import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { KHATWA_SIGNATURE_ENABLED, KHATWA_SITE_URL } from '@/constants/khatwa'
import i18n from '@/i18n'
import { SupportedByKhatwa } from './SupportedByKhatwa'

const site = vi.hoisted(() => ({ live: false, enabled: true }))
vi.mock('@/constants/khatwa', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/constants/khatwa')>(),
  get KHATWA_SITE_LIVE() { return site.live },
  get KHATWA_SIGNATURE_ENABLED() { return site.enabled },
}))

// the server's answer for GET /api/client-config/: no data and no error = not answered yet
const config = vi.hoisted(() => ({ data: { powered_by_khatwa: true } as { powered_by_khatwa?: boolean } | undefined, isError: false }))
vi.mock('@/services/configApi', () => ({ useClientConfigQuery: () => ({ data: config.data, isError: config.isError }) }))

beforeAll(() => i18n.changeLanguage('ar'))
afterEach(() => {
  cleanup()
  config.data = { powered_by_khatwa: true }
  config.isError = false
  site.live = false
  site.enabled = true
  vi.unstubAllEnvs()
  window.history.replaceState(null, '', '/')
})

describe('SupportedByKhatwa (the dashboards\' signature)', () => {
  it('shows by default: the server says true, or says nothing about it (an older server)', () => {
    const { container, rerender } = render(<SupportedByKhatwa />)
    expect(container.querySelector('[data-khatwa-supported]')?.textContent).toBe('بدعم من')
    expect(screen.getByRole('img', { name: 'khatwa' })).toBeTruthy()
    config.data = {}
    rerender(<SupportedByKhatwa />)
    expect(container.querySelector('[data-khatwa-supported]')).not.toBeNull()
  })

  it('speaks Egyptian Arabic and English from the v2 keys', async () => {
    await i18n.changeLanguage('en')
    expect(render(<SupportedByKhatwa />).container.textContent).toBe('Powered by')
    await i18n.changeLanguage('ar')
  })

  it('is hidden when the server says powered_by_khatwa is false', () => {
    config.data = { powered_by_khatwa: false }
    const { container } = render(<SupportedByKhatwa />)
    expect(container.firstChild).toBeNull()
  })

  it('draws nothing while the config has not answered (no flash), and shows after a failed request', () => {
    config.data = undefined
    const { container, rerender } = render(<SupportedByKhatwa />)
    expect(container.firstChild).toBeNull()
    config.isError = true
    rerender(<SupportedByKhatwa />)
    expect(container.querySelector('[data-khatwa-supported]')).not.toBeNull()
  })

  it('is plain text before the site is live, a noopener link after', () => {
    const { container, rerender } = render(<SupportedByKhatwa />)
    expect(container.querySelector('[href]')).toBeNull()
    site.live = true
    rerender(<SupportedByKhatwa />)
    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe(KHATWA_SITE_URL)
    expect(link?.getAttribute('rel')).toBe('noopener')
  })

  it('the global kill switch hides it, the dev preview still shows it', () => {
    site.enabled = false
    const { container } = render(<SupportedByKhatwa />)
    expect(container.firstChild).toBeNull()
    cleanup()
    vi.stubEnv('DEV', true)
    window.history.replaceState(null, '', '/?khatwaSig=mono-pill')
    config.data = { powered_by_khatwa: false }
    expect(render(<SupportedByKhatwa />).container.querySelector('[data-khatwa-supported]')).not.toBeNull()
  })

  it('takes the caller\'s colours and draws the mark in the text colour (no colour of its own)', () => {
    const { container } = render(<SupportedByKhatwa className="text-ui-ink-muted" markClassName="text-ui-ink" />)
    expect(container.querySelector('p')?.className).toContain('text-ui-ink-muted')
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('fill')).toBe('currentColor')
    expect(svg?.getAttribute('class')).toContain('text-ui-ink')
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

it('the signature is on by default in the build (owner decision: shows unless the client switches it off)', async () => {
  const real = await vi.importActual<typeof import('@/constants/khatwa')>('@/constants/khatwa')
  expect(real.KHATWA_SIGNATURE_ENABLED).toBe(true)
  expect(KHATWA_SIGNATURE_ENABLED).toBe(true)
})

/**
 * Signed per-client features in the student app (backend/core/features.py): fail closed, only listed catalog keys,
 * and every catalog key hides its route and component while off.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { FEATURE_KEYS } from './features.gen'
import { enabledFeatures, useFeature } from './features'
import { FeatureRoute } from '@/components/FeatureRoute'
import { FeatureGate } from '@/components/FeatureGate'

const h = vi.hoisted(() => ({ query: { data: undefined as unknown, isLoading: false } }))
vi.mock('@/services/featuresApi', () => ({ useFeaturesQuery: () => h.query }))
vi.mock('@/pages/layout/PageNotFound', () => ({ default: () => <p>not found</p> }))

afterEach(() => { cleanup(); h.query = { data: undefined, isLoading: false } })

function Probe({ k }: { k: (typeof FEATURE_KEYS)[number] }) {
  return <p>{useFeature(k) ? 'on' : 'off'}</p>
}

const page = (feature: (typeof FEATURE_KEYS)[number]) =>
  render(
    <MemoryRouter initialEntries={['/x']}>
      <Routes>
        <Route path="/x" element={<FeatureRoute feature={feature}><p>feature page</p></FeatureRoute>} />
      </Routes>
      <FeatureGate feature={feature} fallback={<p>fallback</p>}><p>menu item</p></FeatureGate>
    </MemoryRouter>,
  )

describe('enabledFeatures', () => {
  it('is empty for anything but a list', () => {
    for (const bad of [undefined, null, {}, 'lecture_chapters', { enabled: ['lecture_chapters'] }, 1]) {
      expect(enabledFeatures(bad).size).toBe(0)
    }
  })
  it('keeps only catalog keys', () => {
    expect([...enabledFeatures(['lecture_chapters', 'teleport', 3, 'ai_speaking'])].sort())
      .toEqual(['ai_speaking', 'lecture_chapters'])
  })
})

describe('fail closed', () => {
  it('is off while loading, on error and with no answer', () => {
    for (const q of [{ data: undefined, isLoading: true }, { data: undefined, isLoading: false }]) {
      h.query = q
      render(<Probe k="lecture_chapters" />)
      expect(screen.getByText('off')).toBeTruthy()
      cleanup()
    }
  })
  it('renders neither the page nor the 404 page while loading', () => {
    h.query = { data: undefined, isLoading: true }
    page('lecture_chapters')
    expect(screen.queryByText('feature page')).toBeNull()
    expect(screen.queryByText('not found')).toBeNull()
    expect(screen.queryByText('menu item')).toBeNull()
  })
})

describe.each(FEATURE_KEYS)('%s', (key) => {
  it.each([true, false])('route and menu item when on = %s', (on) => {
    const others = FEATURE_KEYS.filter((k) => k !== key)
    h.query = { data: on ? [key] : others, isLoading: false }
    page(key)
    expect(screen.queryByText('feature page') !== null).toBe(on)
    expect(screen.queryByText('not found') !== null).toBe(!on)
    expect(screen.queryByText('menu item') !== null).toBe(on)
    expect(screen.queryByText('fallback') !== null).toBe(!on)
  })
})

describe('module keys (catalog only, nothing gated yet)', () => {
  const modules = ['exams', 'online_sales', 'parent_portal', 'student_tracking', 'student_notes', 'reports']
  it('are catalog keys', () => {
    for (const k of modules) expect((FEATURE_KEYS as readonly string[]).includes(k)).toBe(true)
  })
  it('leave the three keys of the version-1 file exactly as before and every module key off', () => {
    const v1 = ['interactive_questions', 'lecture_chapters', 'lecture_studio']
    expect([...enabledFeatures(v1)].sort()).toEqual(v1)
    for (const k of modules) expect(enabledFeatures(v1).has(k as (typeof FEATURE_KEYS)[number])).toBe(false)
  })
})

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ features: [] as string[], usage: { isSuccess: false }, calls: 0 }))
vi.mock('@/services/featuresApi', () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }))
vi.mock('@/services/speakingApi', () => ({ useGetSpeakingUsageQuery: () => { h.calls += 1; return h.usage } }))

import { SpeakingNavEntry } from './SpeakingNavEntry'

afterEach(() => { cleanup(); h.features = []; h.usage = { isSuccess: false }; h.calls = 0 })

const entry = () => render(<SpeakingNavEntry><a href="/my-usage">My usage</a></SpeakingNavEntry>)

describe('My usage menu entry', () => {
  it('feature off: no entry and no usage request', () => {
    h.usage = { isSuccess: true }
    entry()
    expect(screen.queryByText('My usage')).toBeNull()
    expect(h.calls).toBe(0)
  })
  it('feature on but the endpoint answers 404 (page hidden): no entry', () => {
    h.features = ['ai_speaking']
    entry()
    expect(screen.queryByText('My usage')).toBeNull()
  })
  it('feature on and the endpoint answers: the entry shows', () => {
    h.features = ['ai_speaking']
    h.usage = { isSuccess: true }
    entry()
    expect(screen.getByText('My usage')).toBeTruthy()
  })
})

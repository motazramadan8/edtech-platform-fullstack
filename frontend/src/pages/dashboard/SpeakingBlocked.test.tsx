import { act, cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const config = vi.hoisted(() => ({ isError: false, refetch: vi.fn() }))
vi.mock('@/services/configApi', () => ({ useClientConfigQuery: () => config }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

import { SpeakingBlocked } from './SpeakingBlocked'

const show = () => render(<MemoryRouter><SpeakingBlocked courseId={3} /></MemoryRouter>)
beforeEach(() => { vi.useFakeTimers(); config.refetch.mockClear() })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('asks for the config again by itself after a failure, and stops when it is left', () => {
  config.isError = true
  const view = show()
  act(() => { vi.advanceTimersByTime(4999) })
  expect(config.refetch).not.toHaveBeenCalled()
  act(() => { vi.advanceTimersByTime(5001) })
  expect(config.refetch).toHaveBeenCalledTimes(1)
  view.unmount()
  vi.advanceTimersByTime(20000)
  expect(config.refetch).toHaveBeenCalledTimes(1)
})

it('asks nothing when the server itself chose the current screens', () => {
  config.isError = false
  show()
  act(() => { vi.advanceTimersByTime(20000) })
  expect(config.refetch).not.toHaveBeenCalled()
})

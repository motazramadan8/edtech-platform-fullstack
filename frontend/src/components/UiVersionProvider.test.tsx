import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUiVersion } from '@/lib/uiVersion'

const config = vi.hoisted(() => ({ value: { data: undefined as unknown, isError: false, isSuccess: false } }))
vi.mock('@/services/configApi', () => ({ useClientConfigQuery: () => config.value }))

import { UiVersionProvider } from './UiVersionProvider'

function Probe() {
  const navigate = useNavigate()
  return <><p>version:{useUiVersion()}</p><button onClick={() => navigate('/results')}>leave</button></>
}
const setConfig = (v: typeof config.value) => { config.value = v }
const app = (path: string) => (
  <MemoryRouter initialEntries={[path]}><UiVersionProvider><Probe /></UiVersionProvider></MemoryRouter>
)

beforeEach(() => {
  setConfig({ data: undefined, isError: false, isSuccess: false })
  document.getElementById('ui-v2-fonts')?.remove()
})

afterEach(cleanup)

describe('UiVersionProvider', () => {
  it('stays v1 when the flag is off and loads no fonts', () => {
    setConfig({ data: { flags: {} }, isError: false, isSuccess: true })
    render(app('/dashboard'))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
    expect(document.getElementById('ui-v2-fonts')).toBeNull()
  })

  it('loads the platform fonts only when v2 is on', () => {
    setConfig({ data: { flags: { ui_v2: true } }, isError: false, isSuccess: true })
    render(app('/dashboard'))
    expect(screen.getByText('version:v2')).toBeInTheDocument()
    expect(document.getElementById('ui-v2-fonts')?.getAttribute('href')).toContain('Alexandria')
  })

  it('holds its value while an exam is open, and applies the change on the next other route', () => {
    setConfig({ data: { flags: { ui_v2: true } }, isError: false, isSuccess: true })
    const view = render(app('/courses/1/assessments/2'))
    expect(screen.getByText('version:v2')).toBeInTheDocument()
    setConfig({ data: { flags: { ui_v2: false } }, isError: false, isSuccess: true })
    view.rerender(app('/courses/1/assessments/2'))
    expect(screen.getByText('version:v2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'leave' }))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
  })

  // The config query gives up after its timeout and one retry (services/configApi.ts) and then errors.
  it('falls back to v1 when the config fails (both tries), instead of loading forever', () => {
    const view = render(app('/dashboard'))
    expect(screen.getByText('version:loading')).toBeInTheDocument()
    setConfig({ data: undefined, isError: true, isSuccess: false })
    view.rerender(app('/dashboard'))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
  })

  it('no fallback while a lecture or an exam is open: a settled v2 stays until the student leaves', () => {
    setConfig({ data: { flags: { ui_v2: true } }, isError: false, isSuccess: true })
    const view = render(app('/courses/1/lectures/2'))
    expect(screen.getByText('version:v2')).toBeInTheDocument()
    // a later fetch of the config fails, and then is fetched again (pending)
    setConfig({ data: undefined, isError: true, isSuccess: false })
    view.rerender(app('/courses/1/lectures/2'))
    expect(screen.getByText('version:v2')).toBeInTheDocument()
    setConfig({ data: undefined, isError: false, isSuccess: false })
    view.rerender(app('/courses/1/lectures/2'))
    expect(screen.getByText('version:v2')).toBeInTheDocument()
  })

  it('a settled value never turns back into the loading line while the config is fetched again', () => {
    setConfig({ data: undefined, isError: true, isSuccess: false })
    const view = render(app('/dashboard'))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
    setConfig({ data: undefined, isError: false, isSuccess: false })
    view.rerender(app('/dashboard'))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
  })
})

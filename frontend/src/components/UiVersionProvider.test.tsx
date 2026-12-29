import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useExamRunning, useUiVersion } from '@/lib/uiVersion'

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

  // The config query gives up after three tries (services/configApi.ts) and then errors.
  it('falls back to v1 when the config fails (all tries), instead of loading forever', () => {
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

  function Exam({ running }: { running: boolean }) { useExamRunning(running); return <Probe /> }
  const exam = (running: boolean) => (
    <MemoryRouter initialEntries={['/courses/1/assessments/2']}><UiVersionProvider><Exam running={running} /></UiVersionProvider></MemoryRouter>
  )
  const FAILED = { data: undefined, isError: true, isSuccess: false }
  const V2 = { data: { flags: { ui_v2: true } }, isError: false, isSuccess: true }

  it('a v1 that stands in for a failed config gives way to a late answer before the exam starts', () => {
    setConfig(FAILED)
    const view = render(exam(false))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
    setConfig(V2)
    view.rerender(exam(false))
    expect(screen.getByText('version:v2')).toBeInTheDocument()
  })

  it('but never once the exam is running', () => {
    setConfig(FAILED)
    const view = render(exam(true))
    setConfig(V2)
    view.rerender(exam(true))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
  })

  it('and a v1 the server chose is still held on an exam page', () => {
    setConfig({ data: { flags: {} }, isError: false, isSuccess: true })
    const view = render(exam(false))
    setConfig(V2)
    view.rerender(exam(false))
    expect(screen.getByText('version:v1')).toBeInTheDocument()
  })
})

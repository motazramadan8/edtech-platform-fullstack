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
})

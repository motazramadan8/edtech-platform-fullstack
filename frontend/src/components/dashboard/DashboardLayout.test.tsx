import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const version = vi.hoisted(() => ({ value: 'v1' as 'loading' | 'v1' | 'v2' }))
vi.mock('@/lib/uiVersion', () => ({ useUiVersion: () => version.value }))
vi.mock('./DashboardSidebar', () => ({
  DashboardSidebar: ({ drawer, onClose }: { drawer?: boolean; onClose?: () => void }) => (
    <aside data-drawer={drawer ? 'yes' : 'no'}>old-sidebar{onClose && <button type="button" onClick={onClose}>link</button>}</aside>
  ),
}))
vi.mock('./DashboardHeader', () => ({
  DashboardHeader: ({ onMenu }: { onMenu?: () => void }) => (
    <header>old-header<button type="button" onClick={onMenu}>menu</button></header>
  ),
}))
vi.mock('./v2/ShellV2', () => ({ ShellV2: ({ children }: { children: React.ReactNode }) => <div>new-shell{children}</div> }))

import i18n from '@/i18n'
import { DashboardLayout } from './DashboardLayout'

beforeEach(() => { version.value = 'v1' })

afterEach(cleanup)

function GoTo({ to }: { to: string }) {
  const navigate = useNavigate()
  return <button type="button" onClick={() => navigate(to)}>go</button>
}

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/account']}>
      <DashboardLayout><p>page</p><GoTo to="/courses" /></DashboardLayout>
    </MemoryRouter>,
  )
}

describe('DashboardLayout picks the shell from the switch', () => {
  it('v1 (ui_v2 off, the default): the current shell, unchanged', () => {
    renderLayout()
    expect(screen.getByText('old-sidebar')).toBeInTheDocument()
    expect(screen.getByText('old-header')).toBeInTheDocument()
    expect(screen.queryByText(/new-shell/)).toBeNull()
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('v2: the redesigned shell around the same page', () => {
    version.value = 'v2'
    renderLayout()
    expect(screen.getByText(/new-shell/)).toBeInTheDocument()
    expect(screen.queryByText('old-sidebar')).toBeNull()
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('loading: the AuthGuard spinner and no page yet (never the old shell first)', () => {
    version.value = 'loading'
    const { container } = render(<MemoryRouter><DashboardLayout><p>page</p></DashboardLayout></MemoryRouter>)
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByText('page')).toBeNull()
    expect(screen.queryByText('old-sidebar')).toBeNull()
  })
})

describe('v1 phone shell: the sidebar never squeezes the page', () => {
  it('the in-row sidebar is hidden below md (a phone), shown from md up', () => {
    const { container } = renderLayout()
    const slot = container.querySelector('[data-shell-sidebar]')!
    expect(slot.className.split(' ')).toEqual(expect.arrayContaining(['hidden', 'md:flex']))
    expect(slot.querySelector('aside')?.dataset.drawer).toBe('no')
  })

  it('first load: the drawer is closed (not in the page)', () => {
    const { container } = renderLayout()
    expect(container.querySelector('[data-shell-drawer]')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getAllByText('old-sidebar')).toHaveLength(1)
  })

  it('the header menu opens the drawer (phones only, under the watermark); close and navigation shut it', () => {
    const { container } = renderLayout()
    fireEvent.click(screen.getByText('menu'))
    const drawer = container.querySelector('[data-shell-drawer]')!
    expect(drawer).not.toBeNull()
    expect(drawer.getAttribute('role')).toBe('dialog')
    expect(drawer.className.split(' ')).toEqual(expect.arrayContaining(['fixed', 'z-20', 'md:hidden']))
    expect(drawer.querySelector('aside')?.dataset.drawer).toBe('yes')

    fireEvent.click(screen.getByText('link')) // a nav link in the drawer
    expect(container.querySelector('[data-shell-drawer]')).toBeNull()

    fireEvent.click(screen.getByText('menu'))
    const closers = screen.getAllByRole('button', { name: i18n.t('shell.closeMenu') })
    expect(closers).toHaveLength(2) // the backdrop and the X
    fireEvent.click(closers[1])
    expect(container.querySelector('[data-shell-drawer]')).toBeNull()

    fireEvent.click(screen.getByText('menu'))
    expect(container.querySelector('[data-shell-drawer]')).not.toBeNull()
    fireEvent.click(screen.getByText('go'))
    expect(container.querySelector('[data-shell-drawer]')).toBeNull()
  })
})

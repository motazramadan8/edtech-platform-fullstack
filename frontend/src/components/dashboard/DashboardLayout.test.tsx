import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const version = vi.hoisted(() => ({ value: 'v1' as 'loading' | 'v1' | 'v2' }))
vi.mock('@/lib/uiVersion', () => ({ useUiVersion: () => version.value }))
vi.mock('./DashboardSidebar', () => ({ DashboardSidebar: () => <aside>old-sidebar</aside> }))
vi.mock('./DashboardHeader', () => ({ DashboardHeader: () => <header>old-header</header> }))
vi.mock('./v2/ShellV2', () => ({ ShellV2: ({ children }: { children: React.ReactNode }) => <div>new-shell{children}</div> }))

import { DashboardLayout } from './DashboardLayout'

beforeEach(() => { version.value = 'v1' })

afterEach(cleanup)

describe('DashboardLayout picks the shell from the switch', () => {
  it('v1 (ui_v2 off, the default): the current shell, unchanged', () => {
    render(<DashboardLayout><p>page</p></DashboardLayout>)
    expect(screen.getByText('old-sidebar')).toBeInTheDocument()
    expect(screen.getByText('old-header')).toBeInTheDocument()
    expect(screen.queryByText(/new-shell/)).toBeNull()
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('v2: the redesigned shell around the same page', () => {
    version.value = 'v2'
    render(<DashboardLayout><p>page</p></DashboardLayout>)
    expect(screen.getByText(/new-shell/)).toBeInTheDocument()
    expect(screen.queryByText('old-sidebar')).toBeNull()
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('loading: the AuthGuard spinner and no page yet (never the old shell first)', () => {
    version.value = 'loading'
    const { container } = render(<DashboardLayout><p>page</p></DashboardLayout>)
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByText('page')).toBeNull()
    expect(screen.queryByText('old-sidebar')).toBeNull()
  })
})

import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

const config = vi.hoisted(() => ({ data: undefined as undefined | { contact?: Record<string, string> } }))
vi.mock('@/services/configApi', () => ({ useClientConfigQuery: () => config }))
const { resolveContact } = await import('./contact')
const { ContactList } = await import('@/pages/legal/LegalSection')
const { default: Footer } = await import('@/components/landing/Footer')

const REAL = { phone: '+20 111 222 3334', email: 'office@school.test', address: 'القاهرة', addressEn: 'Cairo', whatsapp: '+20 111 222 3335' }
const PLACEHOLDER = { phone: '+20 100 000 0000', email: 'contact@example.com', address: 'القاهرة' }

describe('resolveContact', () => {
  it('shows what is built in when the server sets nothing', () => {
    expect(resolveContact(undefined, false, REAL)).toEqual({ phone: REAL.phone, email: REAL.email, address: 'القاهرة',
      whatsapp: REAL.whatsapp, whatsappUrl: 'https://wa.me/201112223335' })
    expect(resolveContact({}, true, REAL).address).toBe('Cairo')
  })

  it('changes nothing by itself: a built-in value is shown as it is, a placeholder too', () => {
    expect(resolveContact(undefined, false, PLACEHOLDER)).toMatchObject(PLACEHOLDER)
    expect(resolveContact({}, false, PLACEHOLDER)).toMatchObject(PLACEHOLDER)
  })

  it('what the server sets wins, line by line; an empty value hides the line', () => {
    const got = resolveContact({ phone: '01012345678', email: '' }, false, PLACEHOLDER)
    expect(got).toMatchObject({ phone: '01012345678', email: undefined, address: 'القاهرة' })
  })

  it('an address set on the server never stands beside the old English one', () => {
    expect(resolveContact({ address: 'الجيزة' }, true, REAL).address).toBe('الجيزة')
    expect(resolveContact({ address: 'الجيزة', address_en: 'Giza' }, true, REAL).address).toBe('Giza')
    expect(resolveContact({ address: 'الجيزة', address_en: 'Giza' }, false, REAL).address).toBe('الجيزة')
  })
})

describe('where they are shown', () => {
  afterEach(() => { cleanup(); config.data = undefined })
  const labels = { phone: 'Phone:', email: 'Email:', address: 'Address:' }

  it('the legal pages leave a missing line out, label included', () => {
    render(<ContactList contact={{ address: 'Cairo' }} labels={labels} />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toContain('Address: Cairo')
    expect(document.body.textContent).not.toMatch(/Phone:|Email:/)
  })

  it('the footer shows what the server sets, with links that work', () => {
    config.data = { contact: { phone: '010 1234 5678', email: 'office@school.test', address: 'Giza' } }
    render(<MemoryRouter><Footer /></MemoryRouter>)
    expect(screen.getByText('010 1234 5678').getAttribute('href')).toBe('tel:01012345678')
    expect(screen.getByText('office@school.test').getAttribute('href')).toBe('mailto:office@school.test')
    expect(document.body.textContent).toContain('Giza')
    expect(document.querySelectorAll('a[href^="tel:"]')).toHaveLength(1)
  })

  it('an empty value set on the server hides the line', () => {
    config.data = { contact: { phone: '', email: '', address: '' } }
    render(<MemoryRouter><Footer /></MemoryRouter>)
    expect(document.querySelector('a[href^="tel:"], a[href^="mailto:"]')).toBeNull()
  })
})

// The panel wizard's landing preview has no server and no store (preview/main.tsx): whatever asks for one leaves it blank.
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'

const read = (name: string) => JSON.parse(readFileSync(join(process.cwd(), '..', 'scripts', 'tests', 'brand', 'example', name), 'utf8'))
vi.hoisted(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null,
  })) as unknown as typeof window.matchMedia
})
const { StandardLandingView } = await import('../../../clients/_standard-landing/StandardLandingView')
const { parseLanding } = await import('../../../clients/_standard-landing/types')
const { Signature } = await import('@/components/common/PoweredByKhatwa')

it('renders without a store, with the contact details as they are typed and the signature', () => {
  const brand = { ...read('brand.json'), contact: { phone: '+20 100 000 0000', email: 'typed@school.test', address: 'x', whatsapp: '+20 101 234 5678' } }
  const { container } = render(
    <MemoryRouter>
      <StandardLandingView brand={brand} content={parseLanding(read('landing.json'))} dark={false} signature={<Signature variant="text" />} />
    </MemoryRouter>)
  expect(container.querySelector('footer')).not.toBeNull()
  expect(screen.getByText('typed@school.test')).toBeTruthy()
  expect(container.querySelector('a[href="https://wa.me/201012345678"]')).not.toBeNull()
  expect(container.querySelector('[class*="khatwa-signature"]')).not.toBeNull()
})

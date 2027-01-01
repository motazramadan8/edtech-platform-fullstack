import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { NumbersInOrder } from './NumbersInOrder'

afterEach(cleanup)
const kept = (text: string) => {
  const { container } = render(<p><NumbersInOrder>{text}</NumbersInOrder></p>)
  expect(container.textContent).toBe(text)   // never a changed, lost or added character
  return [...container.querySelectorAll('bdo[dir="ltr"]')].map((b) => b.textContent)
}

describe('NumbersInOrder', () => {
  it.each([
    ['حوّل على 0100 123 4567 ثم أرسل الصورة', ['0100 123 4567']],
    ['واتساب +20 101 234 5678\nأو 0101-234-5678.', ['+20 101 234 5678', '0101-234-5678']],
    ['محفظة ٠١٠٠ ١٢٣ ٤٥٦٧', ['٠١٠٠ ١٢٣ ٤٥٦٧']],
    ['واتساب +201012345678', ['+201012345678']],
    ['0100 123 4567/0111 222 3333', ['0100 123 4567', '0111 222 3333']],
    ['كاش:0100 123 4567.WhatsApp', ['0100 123 4567']],
    ['InstaPay:٠١٠٠ ١٢٣ ٤٥٦٧', ['٠١٠٠ ١٢٣ ٤٥٦٧']],
    ['InstaPay ٠١٠٠ ١٢٣ ٤٥٦٧', ['٠١٠٠ ١٢٣ ٤٥٦٧']],
  ])('keeps the groups together: %s', (text, want) => expect(kept(text)).toEqual(want))

  it.each(['', 'Fixture instructions', 'حوّل على 01001234567', 'محفظة ٠١٠٠١٢٣٤٥٦٧', 'قبل 2026-12-31 الساعة 10', 'من 100 - 200 جنيه', '1. حوّل 500\n2. أرسل',
    'حساب EG38 0019 0005 0000 0000 2631 8000 2 باسم', 'حساب EG38-0019-0005-0000-0000-2631-8000-2 باسم', 'حساب GB29 NWBK 6016 1331 9268 19 باسم', 'كود REF-2026-000123-4567'])(
    'leaves everything else as it is: %s', (text) => {
      expect(kept(text)).toEqual([])
    })
})

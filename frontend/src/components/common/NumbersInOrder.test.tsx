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
    ['واتساب +20 1012345678', ['+20 1012345678']],
    ['حساب EG38 0019 0005 0000 0000 2631 8000 2 باسم', ['EG38 0019 0005 0000 0000 2631 8000 2']],   // EG stays with it
    ['حساب GB29 NWBK 6016 1331 9268 19 باسم', ['GB29 NWBK 6016 1331 9268 19']],
    ['اتصل +20 (101) 234 5678 الآن', ['+20 (101) 234 5678']],
    ['رقمنا 0100 123 4567 01112345678 واتساب', ['0100 123 4567']],   // two numbers: each in its own order
    ['رقمنا 01112345678 0100 123 4567 واتساب', ['0100 123 4567']],
    ['حوّل 500 0100 123 4567', ['500 0100 123 4567']],
    ['دولي 0020 1012345678 أو 002 01001234567', ['0020 1012345678', '002 01001234567']],
    ['٠١٠٠ ١٢٣ ٤٥٦٧ (أحمد محمد)', ['٠١٠٠ ١٢٣ ٤٥٦٧']],   // a name is never inside: it would show backwards
    ['(واتساب 0100 123 4567)', ['0100 123 4567']],   // a bracket of the sentence stays outside
    ['محفظة 0100.123.4567 أو 0100–123–4567 أو 0100  123  4567.', ['0100.123.4567', '0100–123–4567', '0100  123  4567']],
  ])('keeps the groups together: %s', (text, want) => expect(kept(text)).toEqual(want))

  it.each(['', 'Fixture instructions', 'حوّل على 01001234567', 'محفظة ٠١٠٠١٢٣٤٥٦٧', 'قبل 2026-12-31 الساعة 10', 'قبل 2026-12-31 10:30', 'قبل ٣١-١٢-٢٠٢٦ ١٠:٣٠', 'قبل 31.12.2026 10:30', 'من 100 - 200 جنيه', 'حوّل 500 01001234567', 'حوّل ٥٠٠ ٠١٠٠١٢٣٤٥٦٧', 'على 01001234567 500 جنيه', 'على ٠١٠٠١٢٣٤٥٦٧ ٥٠٠ جنيه', '01001234567 (أحمد محمد)', 'فودافون كاش: 01001234567', 'fixture@instapay', '1. حوّل 500\n2. أرسل'])(
    'leaves everything else as it is: %s', (text) => {
      expect(kept(text)).toEqual([])
    })
})

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Order } from '@/types/api'
import { PaymentProofV2 } from '@/pages/dashboard/v2/shop/PaymentProofV2'
import { PaymentProof } from './PaymentProof'

vi.mock('@/services/paymentsApi', async (orig) => ({
  ...(await orig<object>()), useUploadOrderProofMutation: () => [vi.fn(), { isLoading: false }],
}))
afterEach(cleanup)

it.each([['current', PaymentProof], ['redesigned', PaymentProofV2]])(
  'the %s screen shows each payment number in the order it was written, Arabic digits with spaces too', (_name, Proof) => {
    const order = { id: 1, proof_status: 'NONE', payment_details: { instapay: 'fixture@instapay', wallet: '٠١٠٠ ١٢٣ ٤٥٦٧', instructions: '' } }
    render(<Proof order={order as unknown as Order} />)
    for (const value of ['٠١٠٠ ١٢٣ ٤٥٦٧', 'fixture@instapay']) {
      const el = screen.getByText(value)
      expect([el.tagName, el.getAttribute('dir'), el.textContent]).toEqual(['BDO', 'ltr', value])
    }
  })

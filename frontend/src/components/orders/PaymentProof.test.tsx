import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Order } from '@/types/api'
import { PaymentProofV2 } from '@/pages/dashboard/v2/shop/PaymentProofV2'
import { PaymentProof } from './PaymentProof'

vi.mock('@/services/paymentsApi', async (orig) => ({
  ...(await orig<object>()), useUploadOrderProofMutation: () => [vi.fn(), { isLoading: false }],
}))
afterEach(cleanup)

it.each([['current', PaymentProof], ['redesigned', PaymentProofV2]])(
  'the %s screen keeps each payment number in order, Arabic digits with spaces too, and never turns a name round', (_name, Proof) => {
    const order = {
      id: 1, proof_status: 'REJECTED', proof_rejection_reason: 'حوّل على ٠١١١ ٢٢٢ ٣٣٣٣',
      payment_details: { instapay: 'fixture@instapay', wallet: '٠١٠٠ ١٢٣ ٤٥٦٧ (أحمد محمد)', instructions: '' },
    }
    const { container } = render(<Proof order={order as unknown as Order} />)
    expect([...container.querySelectorAll('bdo[dir="ltr"]')].map((b) => b.textContent).sort()).toEqual(['٠١٠٠ ١٢٣ ٤٥٦٧', '٠١١١ ٢٢٢ ٣٣٣٣'])
    for (const value of ['fixture@instapay', '٠١٠٠ ١٢٣ ٤٥٦٧ (أحمد محمد)'])
      expect([...container.querySelectorAll('p[dir="ltr"]')].map((p) => p.textContent)).toContain(value)
  })

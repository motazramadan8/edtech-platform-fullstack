import { useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, Copy, FileImage, Loader2, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { NumbersInOrder } from '@/components/common/NumbersInOrder'
import { Button } from '@/components/kit'
import { currencyLabel } from '@/lib/format'
import { useUploadOrderProofMutation } from '@/services/paymentsApi'
import type { Order } from '@/types/api'

// The same limits as components/orders/PaymentProof.tsx (the server checks them again).
const MAX_MB = 8
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'

function CopyValue({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl bg-ui-sunken px-4 py-2.5">
      <div className="min-w-0">
        <p className="m-0 text-xs text-ui-ink-muted">{label}</p>
        <p className="m-0 truncate text-[15px] font-bold text-ui-ink" dir="ltr"><NumbersInOrder>{value}</NumbersInOrder></p>
      </div>
      <button type="button" className="flex min-h-11 flex-none cursor-pointer items-center gap-1 px-2 text-sm font-semibold text-ui-primary-ink"
        onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true) } catch { /* blocked */ } }}>
        <Copy aria-hidden="true" className="h-4 w-4" /> {copied ? t('payment.copied') : t('payment.copy')}
      </button>
    </div>
  )
}

/**
 * Unpaid order: where to pay, and the upload of a transfer screenshot or receipt for staff to review (ui_v2).
 * Behaviour is PaymentProof's, line for line: the same accepted types and size limit, the same upload call with
 * the same fields, the same error text, and the same states (none, submitted, rejected, replacing).
 */
export function PaymentProofV2({ order }: { order: Order }) {
  const { t } = useTranslation()
  const [upload, { isLoading }] = useUploadOrderProofMutation()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(order.proof_status === 'NONE' || order.proof_status === 'REJECTED')
  const input = useRef<HTMLInputElement>(null)
  const pay = order.payment_details

  function pick(f: File | undefined) {
    setError(null)
    if (!f) return
    if (!ACCEPT.split(',').includes(f.type)) { setError(t('payment.badType')); return }
    if (f.size > MAX_MB * 1024 * 1024) { setError(t('payment.tooBig', { mb: MAX_MB })); return }
    setFile(f)
    setPreview(f.type.startsWith('image/') ? URL.createObjectURL(f) : null)
  }

  async function submit() {
    if (!file) { setError(t('payment.chooseFile')); return }
    setError(null)
    try {
      await upload({ id: order.id, proof: file, payment_reference: reference.trim() || undefined }).unwrap()
      setFile(null); setPreview(null); setReference(''); setEditing(false)
    } catch (err) {
      const data = (err as { data?: Record<string, unknown> })?.data
      const first = data && Object.values(data)[0]
      setError((Array.isArray(first) ? String(first[0]) : typeof first === 'string' ? first : null) ?? t('payment.uploadFailed'))
    }
  }

  return (
    <div data-payment-proof="" className="flex flex-col gap-3 border-t border-ui-line p-5">
      {order.proof_status === 'SUBMITTED' && !editing && (
        <div className="flex items-start gap-3 rounded-2xl bg-ui-warn-bg p-4 text-sm">
          <Clock aria-hidden="true" className="mt-0.5 h-5 w-5 flex-none text-ui-warn" />
          <div className="flex-1">
            <p className="m-0 font-bold text-ui-ink">{t('payment.underReview')}</p>
            <p className="m-0 mt-0.5 text-[13px] text-ui-ink-soft">{t('payment.underReviewHint')}</p>
            <div className="mt-2 flex gap-4 text-[13px]">
              {order.proof_url && <a href={order.proof_url} target="_blank" rel="noreferrer" className="font-semibold text-ui-primary-ink hover:underline">{t('payment.viewProof')}</a>}
              <button type="button" className="cursor-pointer font-semibold text-ui-ink-soft hover:text-ui-ink" onClick={() => setEditing(true)}>{t('payment.replace')}</button>
            </div>
          </div>
        </div>
      )}

      {order.proof_status === 'REJECTED' && (
        <div role="status" className="flex items-start gap-3 rounded-2xl bg-ui-bad-bg p-4 text-sm">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 flex-none text-ui-bad" />
          <div>
            <p className="m-0 font-bold text-ui-ink">{t('payment.rejected')}</p>
            {order.proof_rejection_reason && <p className="m-0 mt-0.5 text-[13px] text-ui-ink-soft" dir="auto"><NumbersInOrder>{order.proof_rejection_reason}</NumbersInOrder></p>}
          </div>
        </div>
      )}

      {editing && (
        <>
          <div>
            <p className="m-0 text-[15px] font-bold text-ui-ink">{t('payment.howToPay', { amount: order.total_amount, currency: currencyLabel() })}</p>
            <p className="m-0 mt-0.5 text-[13px] text-ui-ink-soft">{t('payment.howToPayHint')}</p>
          </div>
          {pay && (pay.instapay || pay.wallet || pay.instructions) && (
            <div className="grid gap-2 sm:grid-cols-2">
              {pay.instapay && <CopyValue label="InstaPay" value={pay.instapay} />}
              {pay.wallet && <CopyValue label={t('payment.wallet')} value={pay.wallet} />}
              {pay.instructions && <p className="m-0 whitespace-pre-wrap text-[13px] text-ui-ink-soft sm:col-span-2" dir="auto"><NumbersInOrder>{pay.instructions}</NumbersInOrder></p>}
            </div>
          )}

          <button type="button" onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]) }}
            className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed border-ui-line-strong bg-ui-card p-4 text-start transition-colors hover:border-ui-primary-ink">
            {preview ? <img src={preview} alt="" className="h-16 w-16 rounded-xl object-cover" /> : <FileImage aria-hidden="true" className="h-8 w-8 text-ui-ink-muted" />}
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-semibold text-ui-ink">{file ? file.name : t('payment.choose')}</span>
              <span className="text-xs text-ui-ink-muted">{t('payment.formats', { mb: MAX_MB })}</span>
            </span>
          </button>
          <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100}
            placeholder={t('payment.referencePlaceholder')} aria-label={t('payment.reference')} dir="ltr"
            className="h-12 w-full rounded-2xl border border-ui-line-strong bg-ui-card px-4 text-sm text-ui-ink outline-none placeholder:text-ui-ink-muted focus-visible:outline-2 focus-visible:outline-ui-primary-ink" />
          {error && <p role="alert" className="m-0 text-[13px] text-ui-bad">{error}</p>}
          <div className="flex gap-2">
            <Button className="flex-1" disabled={isLoading || !file} onClick={submit}>
              {isLoading ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <><Upload aria-hidden="true" className="h-4 w-4" /> {t('payment.send')}</>}
            </Button>
            {order.proof_status === 'SUBMITTED' && <Button variant="outline" onClick={() => setEditing(false)}>{t('payment.cancel')}</Button>}
          </div>
        </>
      )}
    </div>
  )
}

export function ProofAcceptedV2() {
  const { t } = useTranslation()
  return (
    <p className="m-0 flex items-center gap-1.5 px-5 pb-4 text-[13px] font-semibold text-ui-good">
      <CheckCircle2 aria-hidden="true" className="h-4 w-4" /> {t('payment.accepted')}
    </p>
  )
}

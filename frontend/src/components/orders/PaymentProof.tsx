import { useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, Copy, FileImage, Loader2, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { NumbersInOrder } from '@/components/common/NumbersInOrder'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useUploadOrderProofMutation } from '@/services/paymentsApi'
import { currencyLabel } from '@/lib/format'
import type { Order } from '@/types/api'

const MAX_MB = 8
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'

function CopyValue({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-accent/50 px-3 py-2">
      <div className="min-w-0">
        <p className="text-[10px] text-muted-foreground">{label}</p>
        <p className="text-sm font-bold text-foreground truncate" dir="ltr"><NumbersInOrder>{value}</NumbersInOrder></p>
      </div>
      <button type="button" className="text-xs text-gold flex items-center gap-1 flex-shrink-0 cursor-pointer"
        onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true) } catch { /* blocked */ } }}>
        <Copy className="w-3.5 h-3.5" /> {copied ? t('payment.copied') : t('payment.copy')}
      </button>
    </div>
  )
}

/** Unpaid order → where to pay + upload a transfer screenshot / receipt for staff to review. */
export function PaymentProof({ order }: { order: Order }) {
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
    <div className="border-t border-border p-4 space-y-3 bg-background/40">
      {order.proof_status === 'SUBMITTED' && !editing && (
        <div className="flex items-start gap-2 rounded-xl border border-gold/30 bg-gold/10 p-3 text-sm">
          <Clock className="w-4 h-4 text-gold mt-0.5 flex-shrink-0" />
          <div className="flex-1">
            <p className="font-bold text-foreground">{t('payment.underReview')}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{t('payment.underReviewHint')}</p>
            <div className="flex gap-3 mt-2 text-xs">
              {order.proof_url && <a href={order.proof_url} target="_blank" rel="noreferrer" className="text-gold hover:underline">{t('payment.viewProof')}</a>}
              <button type="button" className="text-muted-foreground hover:text-foreground cursor-pointer" onClick={() => setEditing(true)}>{t('payment.replace')}</button>
            </div>
          </div>
        </div>
      )}

      {order.proof_status === 'REJECTED' && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm">
          <AlertTriangle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-bold text-foreground">{t('payment.rejected')}</p>
            {order.proof_rejection_reason && <p className="text-xs text-foreground/80 mt-0.5" dir="auto"><NumbersInOrder>{order.proof_rejection_reason}</NumbersInOrder></p>}
          </div>
        </div>
      )}

      {editing && (
        <>
          <div>
            <p className="text-sm font-bold text-foreground">{t('payment.howToPay', { amount: order.total_amount, currency: currencyLabel() })}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{t('payment.howToPayHint')}</p>
          </div>
          {pay && (pay.instapay || pay.wallet || pay.instructions) && (
            <div className="grid gap-2 sm:grid-cols-2">
              {pay.instapay && <CopyValue label="InstaPay" value={pay.instapay} />}
              {pay.wallet && <CopyValue label={t('payment.wallet')} value={pay.wallet} />}
              {pay.instructions && <p className="sm:col-span-2 text-xs text-muted-foreground whitespace-pre-wrap" dir="auto"><NumbersInOrder>{pay.instructions}</NumbersInOrder></p>}
            </div>
          )}

          <button type="button" onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]) }}
            className="w-full rounded-xl border-2 border-dashed border-border hover:border-gold/60 p-4 flex items-center gap-3 text-start cursor-pointer transition-colors">
            {preview ? <img src={preview} alt="" className="w-16 h-16 rounded-lg object-cover" /> : <FileImage className="w-8 h-8 text-muted-foreground" />}
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground truncate">{file ? file.name : t('payment.choose')}</p>
              <p className="text-[11px] text-muted-foreground">{t('payment.formats', { mb: MAX_MB })}</p>
            </div>
          </button>
          <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100}
            placeholder={t('payment.referencePlaceholder')} aria-label={t('payment.reference')} dir="ltr" />
          {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
          <div className="flex gap-2">
            <Button className="flex-1" disabled={isLoading || !file} onClick={submit}>
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Upload className="w-4 h-4" /> {t('payment.send')}</>}
            </Button>
            {order.proof_status === 'SUBMITTED' && <Button variant="outline" onClick={() => setEditing(false)}>{t('payment.cancel')}</Button>}
          </div>
        </>
      )}
    </div>
  )
}

export function ProofAccepted() {
  const { t } = useTranslation()
  return <p className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 px-4 pb-3"><CheckCircle2 className="w-3.5 h-3.5" /> {t('payment.accepted')}</p>
}

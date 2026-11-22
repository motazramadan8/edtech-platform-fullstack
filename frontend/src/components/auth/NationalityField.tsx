import { Check } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/auth/FormField'
import { cn } from '@/lib/utils'
import { isLocalNationality } from '@/lib/registerValidation'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'

interface Props {
  form: Pick<RegisterFormData, 'nationalityId' | 'nationalityKind'>
  upd: FormUpdater
  choices?: RegistrationChoices
}

/**
 * Explicit "Egyptian / non-Egyptian" choice (drives the required documents),
 * then — for non-Egyptians — the specific nationality.
 */
export function NationalityField({ form, upd, choices }: Props) {
  const all = choices?.nationalities ?? []
  const local = all.find(isLocalNationality)
  const foreign = all.filter((n) => !isLocalNationality(n))
  const selected = all.find((n) => n.id.toString() === form.nationalityId)
  const kind = form.nationalityKind || (selected ? (isLocalNationality(selected) ? 'local' : 'foreign') : '')

  function choose(next: 'local' | 'foreign') {
    upd('nationalityKind', next)
    if (next === 'local') upd('nationalityId', local ? local.id.toString() : '')
    else if (!selected || isLocalNationality(selected)) upd('nationalityId', foreign.length === 1 ? foreign[0].id.toString() : '')
  }

  const option = (value: 'local' | 'foreign', label: string, sub: string) => {
    const active = kind === value
    return (
      <button
        type="button"
        role="radio"
        aria-checked={active}
        onClick={() => choose(value)}
        className={cn(
          'flex-1 flex items-start gap-3 rounded-xl border px-4 py-3 text-right transition-colors cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          active
            ? 'border-gold bg-gold/10 ring-1 ring-gold text-foreground'
            : 'border-border bg-card text-foreground hover:border-astral/60 dark:border-atlantic/60 dark:bg-input',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2',
            active ? 'border-gold bg-gold text-chosen-blue' : 'border-maya/50',
          )}
        >
          {active && <Check className="h-2.5 w-2.5" strokeWidth={4} />}
        </span>
        <span>
          <span className="block text-sm font-bold">{label}</span>
          <span className="block text-[11px] text-muted-foreground mt-0.5">{sub}</span>
        </span>
      </button>
    )
  }

  return (
    <FormField label="الجنسية" name="nationalityId" required>
      <div role="radiogroup" aria-label="الجنسية" className="flex gap-3">
        {option('local', 'مصري', 'بطاقة الرقم القومي')}
        {option('foreign', 'غير مصري', 'جواز السفر والإقامة')}
      </div>
      {kind === 'foreign' && foreign.length > 1 && (
        <div className="mt-3">
          <Select value={selected && !isLocalNationality(selected) ? form.nationalityId : undefined}
            onValueChange={(v) => upd('nationalityId', v)}>
            <SelectTrigger><SelectValue placeholder="اختر جنسيتك..." /></SelectTrigger>
            <SelectContent>
              {foreign.map((n) => (
                <SelectItem key={n.id} value={n.id.toString()}>{n.name_ar}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </FormField>
  )
}

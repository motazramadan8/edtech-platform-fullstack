import { useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { FormField } from '@/components/auth/FormField'
import { cn } from '@/lib/utils'
import { localName } from '@/lib/format'
import { isLocalNationality } from '@/lib/registerValidation'
import type { RegisterFormData, FormUpdater } from '@/types/register'
import type { RegistrationChoices } from '@/types/api'
import { useTranslation } from 'react-i18next'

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
  const { t } = useTranslation()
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
          'flex-1 flex items-start gap-3 rounded-xl border px-4 py-3 text-start transition-colors cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          active
            ? 'border-gold bg-gold/10 ring-1 ring-gold text-foreground'
            : 'border-border bg-card text-foreground hover:border-astral/60 dark:border-input-border dark:bg-input',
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
    <FormField label={t('register.fields.nationalityId')} name="nationalityId" required>
      <div role="radiogroup" aria-label={t('register.fields.nationalityId')} className="flex gap-3">
        {option('local', t('register.nationality.local'), t('register.nationality.localDoc'))}
        {option('foreign', t('register.nationality.foreign'), t('register.nationality.foreignDoc'))}
      </div>
      {kind === 'foreign' && foreign.length > 0 && (
        <ForeignNationalityPicker
          options={foreign}
          value={selected && !isLocalNationality(selected) ? form.nationalityId : ''}
          onChange={(v) => upd('nationalityId', v)}
        />
      )}
    </FormField>
  )
}

type Nat = RegistrationChoices['nationalities'][number]

/** Searchable list of every non-Egyptian nationality (matches Arabic or English name). */
function ForeignNationalityPicker({ options, value, onChange }: {
  options: Nat[]
  value: string
  onChange: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const { t, i18n } = useTranslation()
  const q = query.trim().toLowerCase()
  const filtered = useMemo(
    () => (q ? options.filter((n) => n.name_ar.includes(q) || n.name_en.toLowerCase().includes(q)) : options),
    [options, q],
  )
  const current = options.find((n) => n.id.toString() === value)

  return (
    <div className="mt-3 rounded-xl border border-border bg-card dark:border-input-border dark:bg-input">
      <div className="flex items-center gap-2 border-b border-border px-3 dark:border-atlantic/60">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={current ? t('register.nationality.selected', { name: localName(current) }) : t('register.nationality.search')}
          aria-label={t('register.nationality.searchLabel')}
          className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      <ul role="listbox" aria-label={t('register.nationality.list')} className="max-h-56 overflow-y-auto p-1">
        {filtered.length === 0 && (
          <li className="px-3 py-2 text-sm text-muted-foreground">{t('register.nationality.noResults')}</li>
        )}
        {filtered.map((n) => {
          const active = n.id.toString() === value
          return (
            <li key={n.id} role="option" aria-selected={active}>
              <button
                type="button"
                onClick={() => onChange(n.id.toString())}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-start text-sm transition-colors cursor-pointer',
                  active ? 'bg-gold/15 font-bold text-foreground' : 'hover:bg-muted',
                )}
              >
                <span>{localName(n)}</span>
                <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  {active && <Check className="h-3.5 w-3.5 text-gold" strokeWidth={3} />}
                  {i18n.language === 'en' ? n.name_ar : n.name_en}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

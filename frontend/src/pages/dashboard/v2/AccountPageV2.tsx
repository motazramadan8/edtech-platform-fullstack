import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, CheckCircle2, Clock, Eye, EyeOff, KeyRound, Loader2, Phone, UserRound, Users } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Button, Card, Chip, EmptyState, IconBox, PageHeader, Skeleton } from '@/components/kit'
import { useChangePasswordForm, type PwErrors } from '@/hooks/useChangePasswordForm'
import { uiLocale } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useMeQuery, useProfileQuery } from '@/services/authApi'
import { NAME_KEYS, detailLabel } from '../accountDetails'

/**
 * /account in the redesign (ui_v2). The same call as the current AccountPage (the profile query), the same
 * details (names left out the same way), and the same change-password form through the shared
 * useChangePasswordForm hook: same local checks, request, token swap and error messages.
 */
export function AccountPageV2() {
  const { t } = useTranslation()
  const { data: profile, isLoading, isError, refetch } = useProfileQuery()
  const { data: me } = useMeQuery()
  // the profile's name, else the account's own name (a parent, or a profile with no names), else the phone
  const name = (profile?.full_name || me?.display_name || '').trim()
  const isParent = profile?.user_type === 'PARENT'

  return (
    <DashboardLayout>
      <div data-screen="account-v2" className="flex flex-col gap-8">
        <PageHeader title={t('nav.account')} />

        {isLoading && (
          <div aria-busy="true" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Skeleton className="h-72 rounded-3xl" />
            <Skeleton className="h-72 rounded-3xl" />
          </div>
        )}

        {isError && (
          <EmptyState icon={<UserRound className="h-7 w-7" />} title={t('account.loadError')}
            action={<Button variant="outline" onClick={() => refetch()}>{t('common.retry')}</Button>} />
        )}

        {profile && (
          // the two columns are the same height on wide screens (audit #6: "equal cards")
          <div data-account-grid className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Section className="h-full" icon={<UserRound className="h-5 w-5" />} title={t('register.sections.personal')}>
              <div className="mb-4 flex items-center gap-3">
                <span aria-hidden="true" className="flex h-14 w-14 flex-none items-center justify-center rounded-2xl bg-ui-tint-accent font-ui-display text-xl font-bold text-ui-ink">
                  {(name || profile.phone_number).trim().charAt(0)}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  {/* no name anywhere: the phone (the account's username), never the role word (audit #6) */}
                  {name
                    ? <p data-account-name className="m-0 truncate text-[17px] font-bold text-ui-ink">{name}</p>
                    : <p data-account-name className="m-0 truncate text-[17px] font-bold text-ui-ink tabular-nums" dir="ltr">{profile.phone_number}</p>}
                  {profile.is_approved !== null && (
                    profile.is_approved
                      ? <Chip tone="good" className="self-start"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />{t('account.active')}</Chip>
                      : <Chip tone="warn" className="self-start"><Clock aria-hidden="true" className="h-3.5 w-3.5" />{t('account.pending')}</Chip>
                  )}
                </div>
              </div>
              <dl className="m-0">
                <Row label={t('account.phoneUsername')} value={profile.phone_number} ltr />
                <Row label={t('account.joined')} value={new Date(profile.date_joined).toLocaleDateString(uiLocale(), { year: 'numeric', month: 'long', day: 'numeric' })} />
                {profile.details
                  .filter((d) => !NAME_KEYS.includes(d.key))
                  .map((d) => (
                    <Row key={d.key} label={detailLabel(t, d)} value={d.value} ltr={d.key.endsWith('phone') || d.key.endsWith('number') || d.key === 'email'} />
                  ))}
              </dl>
              {!isParent && <Hint icon={<Phone className="h-3.5 w-3.5" />}>{t('account.editHint')}</Hint>}
            </Section>

            <div className="flex flex-col gap-4">
              <Section className="flex-1" icon={<KeyRound className="h-5 w-5" />} title={t('account.pw.title')}>
                {me?.must_change_password && (
                  <p data-must-change role="alert" className="m-0 mb-4 rounded-2xl bg-ui-warn-bg px-4 py-3 text-sm leading-relaxed text-ui-warn">
                    {t('account.pw.mustChange')}
                  </p>
                )}
                <ChangePasswordFormV2 phone={profile.phone_number} />
              </Section>

              {isParent && (
                <Section icon={<Users className="h-5 w-5" />} title={t('account.children')}>
                  {profile.children.length === 0 ? (
                    <p className="m-0 text-sm text-ui-ink-soft">{t('account.noChildren')}</p>
                  ) : (
                    <dl className="m-0">
                      {profile.children.map((c, i) => (
                        <Row key={i} label={`${c.name} (${c.relation})`} value={[c.grade, c.school].filter(Boolean).join(' — ')} />
                      ))}
                    </dl>
                  )}
                  <Hint icon={<CalendarDays className="h-3.5 w-3.5" />}>{t('account.linkHint')}</Hint>
                </Section>
              )}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}

function Section({ icon, title, children, className }: { icon: React.ReactNode; title: string; children: React.ReactNode; className?: string }) {
  return (
    <Card data-account-card className={cn('p-6', className)}>
      <h2 className="m-0 mb-5 flex items-center gap-3 text-base font-bold text-ui-ink">
        <IconBox size="sm">{icon}</IconBox>{title}
      </h2>
      {children}
    </Card>
  )
}

function Row({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-ui-line py-3 text-sm last:border-0">
      <dt className="flex-none text-ui-ink-muted">{label}</dt>
      <dd className="m-0 break-words text-end font-medium text-ui-ink" dir={ltr ? 'ltr' : undefined}>{value}</dd>
    </div>
  )
}

function Hint({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return <p className="m-0 mt-4 flex items-center gap-1.5 text-xs text-ui-ink-muted"><span aria-hidden="true">{icon}</span>{children}</p>
}

function PasswordInput({ label, value, onChange, error }: { label: string; value: string; onChange: (v: string) => void; error?: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [show, setShow] = useState(false)
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-ui-ink">
        {label}<span aria-hidden="true" className="text-ui-accent-ink"> *</span>
      </label>
      <div className="relative">
        <input id={id} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder="••••••••"
          aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
          className={cn(
            'block h-12 w-full rounded-2xl border bg-ui-sunken px-4 pe-24 text-[15px] text-ui-ink outline-none placeholder:text-ui-ink-muted',
            'focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ui-primary-ink',
            error ? 'border-ui-bad' : 'border-ui-line-strong',
          )} />
        <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show}
          className="absolute end-2 top-1/2 flex h-9 -translate-y-1/2 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-ui-ink-soft hover:bg-ui-tint-primary hover:text-ui-primary-ink">
          {show ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
          {show ? t('common.hide') : t('common.show')}
        </button>
      </div>
      {error && <p id={`${id}-error`} role="alert" className="m-0 text-xs leading-relaxed text-ui-bad">{error}</p>}
    </div>
  )
}

function ChangePasswordFormV2({ phone }: { phone: string }) {
  const { t } = useTranslation()
  const { current, setCurrent, next, setNext, confirm, setConfirm, errors, message, isLoading, clear, submit } =
    useChangePasswordForm(phone)
  const field = (key: keyof PwErrors, label: string, value: string, set: (v: string) => void) => (
    <PasswordInput label={label} value={value} onChange={(v) => { set(v); clear(key) }} error={errors[key]} />
  )
  return (
    <form onSubmit={submit} noValidate className="flex w-full flex-col gap-4">
      {field('current_password', t('account.pw.current'), current, setCurrent)}
      {field('new_password', t('account.pw.new'), next, setNext)}
      {field('confirm_password', t('account.pw.confirm'), confirm, setConfirm)}
      <p className="m-0 text-xs text-ui-ink-muted">{t('account.pw.rules')}</p>
      {message && (
        <div role="status" className={cn('rounded-2xl px-4 py-3 text-sm', message.ok ? 'bg-ui-good-bg text-ui-good' : 'bg-ui-bad-bg text-ui-bad')}>
          {message.text}
        </div>
      )}
      <Button type="submit" disabled={isLoading} className="self-start">
        {isLoading ? <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />{t('common.saving')}</> : t('account.pw.title')}
      </Button>
    </form>
  )
}

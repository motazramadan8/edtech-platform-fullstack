import { UserRound, KeyRound, Phone, CalendarDays, CheckCircle2, Clock, Users, Loader2 } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { PasswordField } from '@/components/auth/PasswordField'
import { FieldErrorText } from '@/components/auth/RegisterErrors'
import { useMeQuery, useProfileQuery } from '@/services/authApi'
import { useChangePasswordForm } from '@/hooks/useChangePasswordForm'
import { useUiVersion } from '@/lib/uiVersion'
import { AccountPageV2 } from './v2/AccountPageV2'
import { NAME_KEYS, detailLabel } from './accountDetails'
import { uiLocale } from '@/lib/format'
import { useTranslation } from 'react-i18next'

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(uiLocale(), { year: 'numeric', month: 'long', day: 'numeric' })
}

function Card({ icon: Icon, title, children }: { icon: typeof UserRound; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-border bg-accent/30">
        <Icon className="w-4 h-4 text-gold" />
        <h2 className="text-sm font-bold text-foreground">{title}</h2>
      </div>
      <div className="p-5">{children}</div>
    </section>
  )
}

function Row({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-border/60 last:border-0 text-sm">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="text-foreground font-medium text-end break-words" dir={ltr ? 'ltr' : undefined}>{value}</span>
    </div>
  )
}

function ChangePasswordForm({ phone }: { phone: string }) {
  const { t } = useTranslation()
  const { current, setCurrent, next, setNext, confirm, setConfirm, errors, message, isLoading, clear, submit } =
    useChangePasswordForm(phone)

  return (
    <form onSubmit={submit} noValidate className="w-full space-y-4">
      <div>
        <PasswordField label={t('account.pw.current')} value={current} onChange={(v) => { setCurrent(v); clear('current_password') }} />
        <FieldErrorText message={errors.current_password} />
      </div>
      <div>
        <PasswordField label={t('account.pw.new')} value={next} onChange={(v) => { setNext(v); clear('new_password') }} />
        <FieldErrorText message={errors.new_password} />
      </div>
      <div>
        <PasswordField label={t('account.pw.confirm')} value={confirm} onChange={(v) => { setConfirm(v); clear('confirm_password') }} />
        <FieldErrorText message={errors.confirm_password} />
      </div>
      <p className="text-xs text-muted-foreground">
        {t('account.pw.rules')}
      </p>
      {message && (
        <Alert variant={message.ok ? 'default' : 'destructive'} role="status" className="text-sm">
          {message.text}
        </Alert>
      )}
      <Button type="submit" disabled={isLoading} className="rounded-xl">
        {isLoading ? <><Loader2 className="w-4 h-4 animate-spin" /> {t('common.saving')}</> : t('account.pw.title')}
      </Button>
    </form>
  )
}

function AccountPageV1() {
  const { t } = useTranslation()
  const { data: profile, isLoading, isError, refetch } = useProfileQuery()
  const { data: me } = useMeQuery()
  const isParent = profile?.user_type === 'PARENT'

  return (
    <DashboardLayout>
      <div className="gold-adaptive">
      <div className="flex items-center gap-2 mb-6">
        <UserRound className="w-5 h-5 text-gold" />
        <h1 className="text-xl font-bold text-foreground">{t('nav.account')}</h1>
      </div>

      {isLoading && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-pulse">
          <div className="h-72 rounded-2xl bg-accent" />
          <div className="h-72 rounded-2xl bg-accent" />
        </div>
      )}

      {isError && (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
          <p>{t('account.loadError')}</p>
          <button onClick={() => refetch()} className="mt-3 text-sm text-gold hover:underline cursor-pointer">{t('common.retry')}</button>
        </div>
      )}

      {profile && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          <Card icon={UserRound} title={t('register.sections.personal')}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-xl bg-gold/15 text-gold flex items-center justify-center text-lg font-black">
                {(profile.full_name || profile.phone_number).trim().charAt(0)}
              </div>
              <div className="min-w-0">
                <p className="font-bold text-foreground truncate">{profile.full_name || (isParent ? t('auth.parent') : t('auth.student'))}</p>
                {profile.is_approved !== null && (
                  <span className={`inline-flex items-center gap-1 text-xs mt-1 ${profile.is_approved ? 'text-emerald-600 dark:text-emerald-500' : 'text-amber-600 dark:text-amber-500'}`}>
                    {profile.is_approved ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                    {profile.is_approved ? t('account.active') : t('account.pending')}
                  </span>
                )}
              </div>
            </div>
            <Row label={t('account.phoneUsername')} value={profile.phone_number} ltr />
            <Row label={t('account.joined')} value={formatDate(profile.date_joined)} />
            {profile.details
              .filter((d) => !NAME_KEYS.includes(d.key))
              .map((d) => (
                <Row key={d.key} label={detailLabel(t, d)} value={d.value} ltr={d.key.endsWith('phone') || d.key.endsWith('number') || d.key === 'email'} />
              ))}
            {!isParent && (
              <p className="text-xs text-muted-foreground mt-4 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5" /> {t('account.editHint')}
              </p>
            )}
          </Card>

          <div className="space-y-4">
            <Card icon={KeyRound} title={t('account.pw.title')}>
              {me?.must_change_password && (
                <Alert data-must-change role="alert" className="mb-4 text-sm">{t('account.pw.mustChange')}</Alert>
              )}
              <ChangePasswordForm phone={profile.phone_number} />
            </Card>

            {isParent && (
              <Card icon={Users} title={t('account.children')}>
                {profile.children.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('account.noChildren')}</p>
                ) : (
                  profile.children.map((c, i) => (
                    <Row key={i} label={`${c.name} (${c.relation})`} value={[c.grade, c.school].filter(Boolean).join(' — ')} />
                  ))
                )}
                <p className="text-xs text-muted-foreground mt-4 flex items-center gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5" /> {t('account.linkHint')}
                </p>
              </Card>
            )}
          </div>
        </div>
      )}
      </div>
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function AccountPage() {
  return useUiVersion() === 'v2' ? <AccountPageV2 /> : <AccountPageV1 />
}

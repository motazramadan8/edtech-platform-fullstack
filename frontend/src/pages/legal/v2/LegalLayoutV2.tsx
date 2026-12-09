/**
 * The redesigned frame of the legal pages (ui_v2): the same title, date line, "back home" link and text (the
 * pages and their sections are unchanged). The sections colour their text with the landing variables
 * (--lp-text-*); inside this frame those variables point at the redesign's ink tokens, so the same section
 * components read as the new look without being touched.
 */
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { Card } from '@/components/kit'
import { PublicTopBarV2 } from '@/pages/auth/v2/AuthFrameV2'
import { LegalLinks } from '@/components/common/LegalLinks'

export function LegalLayoutV2({ title, updatedAt, children }: { title: string; updatedAt: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div data-ui="v2" data-screen="legal-v2" className="flex min-h-screen flex-col bg-ui-page font-ui-body text-ui-ink">
      <PublicTopBarV2 />
      <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-2">
        <Link to="/" className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ui-ink-soft hover:text-ui-primary-ink">
          <ChevronRight aria-hidden="true" className="h-4 w-4 ltr:rotate-180" />
          {t('common.backHome')}
        </Link>
        <Card className="p-6 shadow-[var(--ui-shadow)] sm:p-10">
          <h1 className="m-0 font-ui-display text-3xl font-bold leading-snug text-ui-ink sm:text-4xl">{title}</h1>
          <p className="mb-8 mt-2 text-sm text-ui-ink-muted">{t('legal.lastUpdated', { date: updatedAt })}</p>
          <div className="space-y-8 text-sm leading-relaxed sm:text-base [--lp-text-body:var(--ui-ink-soft)] [--lp-text-h:var(--ui-ink)] [--lp-text-muted:var(--ui-ink-muted)] [&_a]:text-ui-primary-ink [&_a]:underline [&_h2]:!font-ui-display"
            style={{ color: 'var(--lp-text-body)' }}>
            {children}
          </div>
        </Card>
        <LegalLinks className="mt-6 text-sm font-semibold text-ui-ink-soft" linkClassName="inline-flex min-h-11 items-center hover:text-ui-primary-ink" />
      </main>
    </div>
  )
}

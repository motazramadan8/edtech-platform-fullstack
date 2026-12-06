import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export interface Crumb { label: string; to?: string }

/** Back button, breadcrumb (from the route, never hard-coded), title, meta row and actions. */
export function PageHeader({ title, crumbs = [], back, meta, actions }: {
  title: ReactNode
  crumbs?: Crumb[]
  back?: string
  meta?: ReactNode
  actions?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <header className="flex flex-col gap-3">
      {(back || crumbs.length > 0) && (
        <div className="flex flex-wrap items-center gap-3">
          {back && (
            <Link to={back} aria-label={t('kit.back')}
              className="flex h-11 w-11 items-center justify-center rounded-2xl border border-ui-line-strong bg-ui-card text-ui-ink-soft hover:text-ui-primary-ink">
              <ChevronRight aria-hidden="true" className="h-5 w-5 ltr:rotate-180" />
            </Link>
          )}
          {crumbs.length > 0 && (
            <nav aria-label={t('kit.breadcrumb')} className="flex flex-wrap items-center gap-2 text-sm text-ui-ink-muted">
              {crumbs.map((c, i) => (
                <span key={i} className="flex items-center gap-2">
                  {i > 0 && <span aria-hidden="true">/</span>}
                  {c.to && i < crumbs.length - 1
                    ? <Link to={c.to} className="hover:text-ui-primary-ink">{c.label}</Link>
                    : <span className={i === crumbs.length - 1 ? 'font-semibold text-ui-ink' : undefined}
                        aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>}
                </span>
              ))}
            </nav>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 font-ui-display text-[26px] font-bold leading-snug text-ui-ink md:text-[28px]">{title}</h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {meta && <div className="flex flex-wrap gap-4 text-sm text-ui-ink-soft">{meta}</div>}
    </header>
  )
}

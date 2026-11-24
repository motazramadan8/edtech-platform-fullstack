import { useTranslation } from 'react-i18next'

/** Translate inside JSX that is built outside a component (module-level arrays). */
export function T({ k, values }: { k: string; values?: Record<string, unknown> }) {
  const { t } = useTranslation()
  return <>{t(k, (values ?? {}) as never)}</>
}

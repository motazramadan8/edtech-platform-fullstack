import type { ReactNode } from 'react'
import { useFlag, type FlagName } from '@/lib/flags'
import PageNotFound from '@/pages/layout/PageNotFound'

/** Renders the route only while `flag` is on for this server; otherwise the normal 404 page. */
export function FlagRoute({ flag, children }: { flag: FlagName; children: ReactNode }) {
  return useFlag(flag) ? <>{children}</> : <PageNotFound />
}

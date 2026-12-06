/**
 * The switch for the screens outside the signed-in shell (sign-in, register, pending approval, legal pages, 404):
 * true draws the redesign (ui_v2). It reads useUiVersion() (lib/uiVersion.ts), never the flag itself.
 *
 * These screens render at once today, before /api/client-config/ answers, so they never wait for it:
 * - while the version is 'loading' and nothing has settled yet, they keep the current screens (with ui_v2 off
 *   nothing a visitor sees changes, not even a loading spinner);
 * - once a version has settled, a later 'loading' (the language toggle and sign-in reset the API cache, which
 *   reloads the config) keeps the settled value, so the screen is never swapped or remounted mid-form.
 */
import { useState } from 'react'
import { useUiVersion, type UiVersion } from './uiVersion'

/** Pure: the value to use now, given the value held so far and the live version. */
export function nextPublicV2(held: boolean, live: UiVersion): boolean {
  return live === 'loading' ? held : live === 'v2'
}

export function usePublicUiV2(): boolean {
  const live = useUiVersion()
  const [held, setHeld] = useState(live === 'v2')
  const next = nextPublicV2(held, live)
  if (next !== held) setHeld(next) // adjust during render: no frame shows the stale value
  return next
}

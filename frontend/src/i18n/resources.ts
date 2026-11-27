/**
 * Translations = shared strings (./locales) + the selected client's own strings (clients/<slug>/i18n/),
 * merged at build time. `@client` points at clients/<VITE_CLIENT> (vite.config.ts), so a build only ever
 * holds its own client's text. Client files hold client-only text (e.g. Captain English's `landing.*`).
 *
 * A client may add keys but never replace a shared string: that is an error, so a shared string can't
 * silently diverge per client. Shared strings never name a brand; they read it from brand.ts
 * (BRAND / displayName) via interpolation.
 */
import ar from './locales/ar.json'
import en from './locales/en.json'
import clientAr from '@client/i18n/ar.json'
import clientEn from '@client/i18n/en.json'

export type Tree = { [k: string]: string | Tree }

export function mergeLocale(shared: Tree, client: Tree, path = ''): Tree {
  const out: Tree = { ...shared }
  for (const [k, v] of Object.entries(client)) {
    const key = path ? `${path}.${k}` : k
    const cur = out[k]
    if (cur === undefined) out[k] = v
    else if (typeof cur === 'object' && typeof v === 'object') out[k] = mergeLocale(cur, v, key)
    else throw new Error(`clients i18n: "${key}" is already a shared string (frontend/src/i18n/locales)`)
  }
  return out
}

export const resources = {
  ar: { translation: mergeLocale(ar as Tree, clientAr as Tree) },
  en: { translation: mergeLocale(en as Tree, clientEn as Tree) },
}

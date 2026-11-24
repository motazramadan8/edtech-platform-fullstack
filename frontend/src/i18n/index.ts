/**
 * Arabic / English for the student site.
 *
 * - Arabic is the default; the choice is remembered per browser (localStorage "lang").
 * - <html lang/dir> follow the language, so the whole layout flips between RTL and LTR.
 *   Components use logical Tailwind classes (ms-/me-/ps-/pe-/start-/end-/text-start).
 * - The API receives Accept-Language (see services/baseApi) and answers in the same language.
 */
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import ar from './locales/ar.json'
import en from './locales/en.json'

export const LANGUAGES = ['ar', 'en'] as const
export type Language = (typeof LANGUAGES)[number]
const STORAGE_KEY = 'lang'

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'ar' || saved === 'en') return saved
  } catch { /* storage unavailable */ }
  return 'ar'
}

export function dirFor(lang: string): 'rtl' | 'ltr' {
  return lang.startsWith('ar') ? 'rtl' : 'ltr'
}

function applyToDocument(lang: string) {
  document.documentElement.lang = lang
  document.documentElement.dir = dirFor(lang)
}

i18n.use(initReactI18next).init({
  resources: { ar: { translation: ar }, en: { translation: en } },
  lng: initialLanguage(),
  fallbackLng: 'ar',
  interpolation: { escapeValue: false }, // React already escapes
  returnNull: false,
  initAsync: false, // resources are bundled: be usable synchronously (module-level t() calls, tests)
})

applyToDocument(i18n.language)
i18n.on('languageChanged', (lang) => {
  applyToDocument(lang)
  try { localStorage.setItem(STORAGE_KEY, lang) } catch { /* storage unavailable */ }
})

export function currentLanguage(): Language {
  return i18n.language === 'en' ? 'en' : 'ar'
}

export default i18n

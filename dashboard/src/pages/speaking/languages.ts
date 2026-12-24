/** Question languages: native names are data (a language is written in itself), not UI strings. */
export const FALLBACK_LANGUAGES = [
  { code: "en-US", native_name: "English (US)" }, { code: "en-GB", native_name: "English (UK)" }, { code: "fr-FR", native_name: "Français" },
  { code: "de-DE", native_name: "Deutsch" }, { code: "es-ES", native_name: "Español" },
];

export const isRtlLanguage = (code: string) => /^(ar|he|fa|ur)\b/i.test(code);

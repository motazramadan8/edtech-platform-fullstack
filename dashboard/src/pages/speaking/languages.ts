/** Question languages: direction of the reference text. The list itself comes from the backend. */
export const isRtlLanguage = (code: string) => /^(ar|he|fa|ur)\b/i.test(code);

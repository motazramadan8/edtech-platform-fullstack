import type { ReactNode } from 'react'

const AR = '٠-٩۰-۹'
const D = `[\\d${AR}]`
const SEP = '(?: {2}|[ \\u00a0.–-])'   // between the groups of one number: a space, two, a dot, a dash, a hyphen
const DATE_OR_TIME = [
  ...['-', '\\.', '/'].flatMap((s) => [`${D}{4}${s}${D}{1,2}${s}${D}{1,2}(?!${D})`, `${D}{1,2}${s}${D}{1,2}${s}${D}{4}(?!${D})`]),
  `${D}{1,2}:${D}{2}`].join('|')
const GROUP = `(?!${DATE_OR_TIME})(?:\\(${D}+\\)|${D}+)`
/** Groups of digits, with a + or (before Arabic digits only) the two letters of an IBAN. Never a part of a word, an e-mail, a link or a code. */
const NUMBER = new RegExp(`(?<![A-Za-z_@/+]|${D}|[A-Za-z]${SEP}?[.:–-]|${D}[.:–-])`
  + `(?:[A-Za-z]{2}(?=[${AR}]))?\\+?${GROUP}(?:${SEP}${GROUP})*`
  + `(?!${D}|[A-Za-z_@/]|[.:–-](?:[A-Za-z]|${D}))`, 'g')
const SPLIT = new RegExp(`((?<=${D}{10})${SEP}|${SEP}(?=${D}{10}))`)
// An Egyptian mobile number in groups with an amount before or after it
const MOBILE = `[0٠۰][1١۱][0125٠١٢٥۰۱۲۵](?:[ \\u00a0.–-]?${D}){8}`
const AMOUNT = `[1-9١-٩۱-۹]${D}{0,5}(?:[.,٫٬]${D}{1,2})?`
const WITH_AMOUNT = new RegExp(`^(?:(${AMOUNT})(${SEP}))?(${MOBILE})(?:(${SEP})(${AMOUNT}))?$`)
const INTERNATIONAL = /^(?:[A-Za-z]|\+|00|٠٠|۰۰)/

const parts = (run: string) =>
  INTERNATIONAL.test(run) ? [run] : WITH_AMOUNT.exec(run)?.slice(1).filter(Boolean) ?? run.split(SPLIT)

/**
 * Free text with every phone or account number kept in the order it was written. Inside Arabic text a browser shows the groups of
 * "0100 123 4567" the other way round, and dir="ltr" alone does not help with Arabic digits; <bdo> does.
 *
 * Only digits go into the <bdo>: a word inside it would show backwards (Arabic), or no longer count for dir="auto" (Latin). Where
 * the browser is right by itself nothing is touched: after Latin letters (an IBAN, a code, "InstaPay 0100 ..."), in dates, times
 * and prices. A full number beside something else is two things (an amount and a number, two numbers), unless a
 * country code stands before it. The text itself does not change, so copying gives what was written.
 */
export function NumbersInOrder({ children: text }: { children: string }): ReactNode {
  const out: ReactNode[] = []
  let done = 0
  const keep = (part: string, at: number) => {
    const arabic = /[٠-٩۰-۹]/.test(part)
    if (part.replace(/[^\d٠-٩۰-۹]/g, '').length < 10 || !(/[ \u00a0.–()-]/.test(part) || part.startsWith('+'))) return
    const before = text.slice(text.lastIndexOf('\n', at - 1) + 1, at).match(/\p{L}(?=\P{L}*$)/u)?.[0]
    if (!arabic && before && /\p{Script=Latin}/u.test(before)) return   // the browser keeps these in order by itself
    out.push(text.slice(done, at), <bdo key={at} dir="ltr">{part}</bdo>)
    done = at + part.length
  }
  for (const { 0: run, index } of text.matchAll(NUMBER)) {
    let at = index
    for (const part of parts(run)) { keep(part, at); at += part.length }
  }
  return [...out, text.slice(done)]
}

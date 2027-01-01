import type { ReactNode } from 'react'

const DIGIT = '[\\d٠-٩۰-۹]'
const GROUP = '(?:\\([A-Za-z\\d٠-٩۰-۹]+\\)|[A-Za-z\\d٠-٩۰-۹]+)'
/** Groups of digits (0-9 or Arabic) or Latin letters with a space, two spaces, a hyphen, a dash or a dot between, an optional + before. */
const MORE = `(?:(?: {2}|[ \u00a0.–-])${GROUP})`
const GROUPED = new RegExp(`(\\+${GROUP}${MORE}*|${GROUP}${MORE}+)`)
const DATE_OR_TIME = new RegExp(`(?<!${DIGIT}|[-./])(?:${DIGIT}{4}([-./])${DIGIT}{1,2}\\1${DIGIT}{1,2}|${DIGIT}{1,2}([-./])${DIGIT}{1,2}\\2${DIGIT}{4})(?!${DIGIT}|[-./]${DIGIT})`)
const digits = (s: string) => s.replace(/[^\d٠-٩۰-۹]/g, '').length

/**
 * A run with a full number (ten digits or more in one group) beside something else is two things: an amount and a number, or two
 * numbers. Each keeps its own order. Only after a country code (+20, 0020, 002) does such a group belong to what stands before it.
 */
const apart = (run: string) =>
  /^(?:\+|00|٠٠|۰۰)/.test(run) ? [run] : run.split(/((?<=[\d٠-٩۰-۹]{10})(?: {2}|[ \u00a0.–-])|(?: {2}|[ \u00a0.–-])(?=[\d٠-٩۰-۹]{10}))/)

/**
 * Free text with every phone or account number kept in the order it was written. Inside Arabic text a browser shows the groups
 * of "0100 123 4567" the other way round, and dir="ltr" alone does not help with Arabic digits; <bdo> does. Latin letters are
 * part of the run ("EG38 0019 ..."), or they would be torn off the number; Arabic words never are, or they would show backwards.
 * Ten digits or more only, and no date, so a date, a price or a range is left as it is. The text itself does not change, so
 * copying gives what was written.
 */
export function NumbersInOrder({ children }: { children: string }): ReactNode {
  // split() with one capturing group: the odd parts are the matches
  return children.split(GROUPED).map((run, i) => i % 2 === 0 ? run : apart(run).map((part, j) =>
    digits(part) >= 10 && /^\+|[ \u00a0.–-]/.test(part) && !DATE_OR_TIME.test(part) ? <bdo key={`${i}-${j}`} dir="ltr">{part}</bdo> : part))
}

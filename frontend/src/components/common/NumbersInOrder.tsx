import type { ReactNode } from 'react'

/** A phone or account number written in groups: digits (0-9 or Arabic) with single spaces or hyphens between, an optional + before. */
const GROUPED = /(\+?[\d٠-٩۰-۹](?:[ \u00a0-]?[\d٠-٩۰-۹])+)/
const digits = (s: string) => s.replace(/[^\d٠-٩۰-۹]/g, '').length

const oneNumber = (part: string) => part.startsWith('+') || !part.split(/[ \u00a0-]/).slice(1).some((group) => group.length >= 10)

/**
 * Free text with every such number kept in the order it was written. Inside Arabic text a browser shows the groups of
 * "0100 123 4567" the other way round, and dir="ltr" alone does not help with Arabic digits; <bdo> does. Ten digits or more
 * only, so a date, a price or a range is left as it is; and "500 01001234567" is an amount and a number, not one number in
 * groups, unless a + says that it starts with a country code. The text itself does not change, so copying gives what was written.
 */
export function NumbersInOrder({ children }: { children: string }): ReactNode {
  // split() with a capturing group: the odd parts are the matches
  return children.split(GROUPED).map((part, i) =>
    i % 2 === 1 && digits(part) >= 10 && oneNumber(part) && /\D/.test(part.replace(/[٠-٩۰-۹]/g, '')) ? <bdo key={i} dir="ltr">{part}</bdo> : part)
}

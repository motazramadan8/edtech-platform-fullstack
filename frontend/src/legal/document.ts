/**
 * Legal pages as data: each page (/terms, /privacy, /return-policy) is a small Markdown file per language.
 *
 * - The core ships generic texts in ./templates/<doc>.<lang>.md. They never name a client: the brand name, legal
 *   name, governing law, contact details and date come from the client's brand file (clients/<slug>/brand.ts).
 * - A client may ship its own text as clients/<slug>/legal/<doc>.<lang>.md; it replaces the generic one for that
 *   page and language only (docs/WHITE_LABEL_CONFIGURATION.md, "Legal pages").
 *
 * The Markdown is a deliberately small subset, rendered as React elements (never as HTML):
 *   # Title                 the page title (first line)
 *   ## Heading              a section
 *   - item                  a bullet list
 *   [text](/path)           a link: a site path, https:, mailto: or tel:
 *   {{name}}                a value from LEGAL_VARS
 *   {{contact}}             alone on a line: the client's contact list
 * Blank lines separate paragraphs.
 */
import { BRAND } from '@client/brand'
import type { Contact } from '@/lib/contact'

export const LEGAL_DOCS = ['terms', 'privacy', 'return-policy'] as const
export type LegalDoc = (typeof LEGAL_DOCS)[number]
export type LegalLang = 'ar' | 'en'

const core = import.meta.glob<string>('./templates/*.md', { query: '?raw', import: 'default', eager: true })
const client = import.meta.glob<string>('@client/legal/*.md', { query: '?raw', import: 'default', eager: true })

const fileName = (doc: LegalDoc, lang: LegalLang) => `${doc}.${lang}.md`
const byName = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([p, text]) => [p.slice(p.lastIndexOf('/') + 1), text]))
const CORE = byName(core)
const CLIENT = byName(client)

/** The text of one page: the client's own file when it has one, else the core's generic template. */
export function legalSource(doc: LegalDoc, lang: LegalLang, files = { client: CLIENT, core: CORE }): string {
  const name = fileName(doc, lang)
  const text = files.client[name] ?? files.core[name]
  if (text === undefined) throw new Error(`legal page ${name} is missing from frontend/src/legal/templates/`)
  return text
}

/** Placeholder names a text may use (besides {{contact}}). */
export const LEGAL_VARS = ['brandName', 'legalName', 'jurisdiction', 'email', 'phone', 'address'] as const
export type LegalVars = Record<(typeof LEGAL_VARS)[number], string>

export function legalVars(lang: LegalLang, contact: Contact, brand = BRAND): LegalVars {
  const en = lang === 'en'
  return {
    brandName: `${brand.name.primary} ${brand.name.accent}`.trim(),
    legalName: en ? brand.legalNameEn ?? brand.legalName : brand.legalName,
    jurisdiction: en ? brand.legal.jurisdictionEn ?? brand.legal.jurisdiction : brand.legal.jurisdiction,
    email: contact.email ?? '',
    phone: contact.phone ?? '',
    address: contact.address ?? '',
  }
}

/** "2026-07" as "July 2026" / "يوليو 2026" (Latin digits in Arabic too, as on the staff dates, PR 170). */
export function formatEffectiveDate(value: string, lang: LegalLang): string {
  const [year, month] = value.split('-').map(Number)
  if (!year || !month) return value
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1)))
}

// ── Parsing ──────────────────────────────────────────────────────────────────

export type Inline = { text: string } | { text: string; href: string }
export type Block = { kind: 'p'; content: Inline[] } | { kind: 'ul'; items: Inline[][] } | { kind: 'contact' }
export interface LegalSection { title: string; blocks: Block[] }
export interface ParsedLegal { title: string; sections: LegalSection[] }

const SAFE_HREF = /^(\/(?![/\\])|https:\/\/|mailto:|tel:)/  // '/\host' is protocol-relative in browsers
const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g

function fill(text: string, vars: LegalVars): string {
  return text.replace(/{{\s*(\w+)\s*}}/g, (all, name: string) => (name in vars ? vars[name as keyof LegalVars] : all))
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of text.matchAll(LINK)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: text.slice(last, at) })
    out.push(SAFE_HREF.test(m[2]) ? { text: m[1], href: m[2] } : { text: m[1] })
    last = at + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

export function parseLegal(source: string, vars: LegalVars): ParsedLegal {
  let title = ''
  const sections: LegalSection[] = []
  let para: string[] = []
  let list: Inline[][] | null = null
  const current = () => {
    if (!sections.length) sections.push({ title: '', blocks: [] })
    return sections[sections.length - 1]
  }
  const flush = () => {
    if (para.length) current().blocks.push({ kind: 'p', content: parseInline(fill(para.join(' '), vars)) })
    if (list) current().blocks.push({ kind: 'ul', items: list })
    para = []
    list = null
  }

  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    if (!line) { flush(); continue }
    if (line.startsWith('## ')) { flush(); sections.push({ title: fill(line.slice(3).trim(), vars), blocks: [] }); continue }
    if (line.startsWith('# ')) { flush(); title = fill(line.slice(2).trim(), vars); continue }
    if (/^{{\s*contact\s*}}$/.test(line)) { flush(); current().blocks.push({ kind: 'contact' }); continue }
    if (line.startsWith('- ')) {
      if (para.length) flush()
      ;(list ??= []).push(parseInline(fill(line.slice(2).trim(), vars)))
      continue
    }
    if (list) flush()
    para.push(line)
  }
  flush()
  return { title, sections }
}

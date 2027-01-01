/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND } from '@client/brand'
import {
  LEGAL_DOCS, LEGAL_VARS, formatEffectiveDate, legalSource, legalVars, parseInline, parseLegal, type LegalVars,
} from './document'

const TEMPLATES = path.join(__dirname, 'templates')
const CLIENTS = path.resolve(__dirname, '../../../clients')
const VARS: LegalVars = {
  brandName: 'Brand', legalName: 'Legal', jurisdiction: 'Somewhere', email: 'e@example.com', phone: '1', address: 'A',
}

describe('legal templates (core)', () => {
  const files = readdirSync(TEMPLATES)

  it('the core has every page in Arabic and English, and nothing else', () => {
    expect(files.sort()).toEqual(LEGAL_DOCS.flatMap((d) => [`${d}.ar.md`, `${d}.en.md`]).sort())
  })

  it('every placeholder is a known one', () => {
    for (const name of files) {
      const used = [...readFileSync(path.join(TEMPLATES, name), 'utf8').matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1])
      expect(used.filter((v) => v !== 'contact' && !(LEGAL_VARS as readonly string[]).includes(v)), name).toEqual([])
    }
  })

  it('Arabic and English have the same sections, a title and the contact list', () => {
    for (const doc of LEGAL_DOCS) {
      const ar = parseLegal(legalSource(doc, 'ar'), VARS)
      const en = parseLegal(legalSource(doc, 'en'), VARS)
      expect(ar.title && en.title, doc).toBeTruthy()
      expect(ar.sections.length, doc).toBe(en.sections.length)
      expect(ar.sections.at(-1)?.blocks.some((b) => b.kind === 'contact'), doc).toBe(true)
    }
  })

  it('core never names a client: no client name, legal name or email in the generic texts', () => {
    const text = files.map((f) => readFileSync(path.join(TEMPLATES, f), 'utf8')).join('\n').toLowerCase()
    for (const slug of readdirSync(CLIENTS).filter((d) => !d.startsWith('_') && !d.includes('.'))) {
      const brand = readFileSync(path.join(CLIENTS, slug, 'brand.ts'), 'utf8')
      const words = [slug, ...[...brand.matchAll(/\b(?:legalName|legalNameEn|teamName|email)\s*:\s*"([^"]+)"/g)].map((m) => m[1])]
      for (const word of words) expect(text.includes(word.toLowerCase()), `${slug}: ${word}`).toBe(false)
    }
  })
})

describe('client texts', () => {
  it("a client's own file replaces the template for that page and language only", () => {
    const files = { client: { 'terms.ar.md': '# Own' }, core: { 'terms.ar.md': '# Core', 'terms.en.md': '# Core en' } }
    expect(legalSource('terms', 'ar', files)).toBe('# Own')
    expect(legalSource('terms', 'en', files)).toBe('# Core en')
  })

  it('values come from the brand file, in the UI language', () => {
    const contact = { phone: '0100', email: 'a@b.test' }
    const ar = legalVars('ar', contact)
    expect(ar.brandName).toBe(`${BRAND.name.primary} ${BRAND.name.accent}`.trim())
    expect(ar.jurisdiction).toBe(BRAND.legal.jurisdiction)
    expect(legalVars('en', contact).jurisdiction).toBe(BRAND.legal.jurisdictionEn ?? BRAND.legal.jurisdiction)
    expect(legalVars('en', contact).legalName).toBe(BRAND.legalNameEn ?? BRAND.legalName)
  })

  it('the effective date reads as a month and year', () => {
    expect(formatEffectiveDate('2026-07', 'en')).toBe('July 2026')
    expect(formatEffectiveDate('2026-07', 'ar')).toBe('يوليو 2026')
    expect(formatEffectiveDate('soon', 'en')).toBe('soon')
  })

  it('the Arabic legal texts use Latin digits (as the staff dates, PR 170)', () => {
    for (const doc of LEGAL_DOCS) expect(legalSource(doc, 'ar')).not.toMatch(/[\u0660-\u0669]/)
  })
})

describe('the Markdown subset', () => {
  it('reads the title, sections, paragraphs, lists and the contact list, and fills values', () => {
    const doc = parseLegal(
      '# Title {{brandName}}\n\nIntro\n\n## One\n\nline a\nline b\n\n- x {{legalName}}\n- y\n\n## Two\n\n{{contact}}\n{{unknown}}\n',
      VARS,
    )
    expect(doc.title).toBe('Title Brand')
    expect(doc.sections.map((s) => s.title)).toEqual(['', 'One', 'Two'])
    expect(doc.sections[1].blocks).toEqual([
      { kind: 'p', content: [{ text: 'line a line b' }] },
      { kind: 'ul', items: [[{ text: 'x Legal' }], [{ text: 'y' }]] },
    ])
    expect(doc.sections[2].blocks).toEqual([{ kind: 'contact' }, { kind: 'p', content: [{ text: '{{unknown}}' }] }])
  })

  it('keeps safe links only (site paths, https, mailto, tel)', () => {
    expect(parseInline('see [terms](/terms) now')).toEqual([{ text: 'see ' }, { text: 'terms', href: '/terms' }, { text: ' now' }])
    expect(parseInline('[a](https://x.example)')).toEqual([{ text: 'a', href: 'https://x.example' }])
    expect(parseInline('[a](javascript:alert(1))')[0]).toEqual({ text: 'a' })
    expect(parseInline('[a](/\\evil.com)')[0]).toEqual({ text: 'a' })  // '/\host' is protocol-relative
    expect(parseInline('[a](//evil.example)')).toEqual([{ text: 'a' }])
  })
})

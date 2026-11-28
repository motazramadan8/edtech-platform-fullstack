/// <reference types="node" />
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mergeLocale, resources, type Tree } from './resources'
import sharedAr from './locales/ar.json'
import sharedEn from './locales/en.json'

const PLURAL = /_(zero|one|two|few|many|other)$/

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((acc, [k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k
    return typeof v === 'string' ? { ...acc, [key]: v } : { ...acc, ...flatten(v, key) }
  }, {})
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return name === 'i18n' ? [] : sourceFiles(p)
    return /\.(tsx?|jsx?)$/.test(name) && !/\.test\./.test(name) ? [p] : []
  })
}

// What the app actually loads: shared strings + this build's client (vitest uses the default client).
const AR = flatten(resources.ar.translation)
const EN = flatten(resources.en.translation)

describe('locales', () => {
  it('Arabic and English define exactly the same keys', () => {
    expect(Object.keys(EN).sort()).toEqual(Object.keys(AR).sort())
  })

  it('every literal t("key") / k="key" used in the code exists', () => {
    const base = new Set(Object.keys(AR).map((k) => k.replace(PLURAL, '')))
    const missing: string[] = []
    const root = join(__dirname, '..')
    for (const file of sourceFiles(root)) {
      const src = readFileSync(file, 'utf8')
      const re = /(?:\bt\(|i18n\.t\(|\bk=)\s*["'`]([a-zA-Z][\w]*(?:\.[\w]+)+)["'`]/g
      for (const m of src.matchAll(re)) if (!base.has(m[1])) missing.push(`${file.replace(root, 'src')}: ${m[1]}`)
    }
    expect(missing).toEqual([])
  })

  it('shared strings name no brand (they read it from brand.ts)', () => {
    const brand = /captain|كابتن|awaad|mahmoud|محمود|السعيد/i
    const hits = Object.entries({ ...flatten(sharedAr as Tree), ...flatten(sharedEn as Tree) }).filter(([, v]) => brand.test(v))
    expect(hits).toEqual([])
  })

  it('a client can add keys but not replace a shared string', () => {
    expect(mergeLocale({ a: { b: 'x' } }, { a: { c: 'y' }, d: 'z' })).toEqual({ a: { b: 'x', c: 'y' }, d: 'z' })
    expect(() => mergeLocale({ a: { b: 'x' } }, { a: { b: 'y' } })).toThrow('"a.b" is already a shared string')
  })

  it('interpolation placeholders match between languages', () => {
    const vars = (s: string) => [...s.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]).sort()
    const bad = Object.keys(AR).filter((k) => !PLURAL.test(k) && JSON.stringify(vars(AR[k])) !== JSON.stringify(vars(EN[k] ?? '')))
    expect(bad).toEqual([])
  })
})

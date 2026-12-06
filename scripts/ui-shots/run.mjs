#!/usr/bin/env node
/**
 * Screenshot set for redesign PRs (docs/design/redesign.md §6.1). No dependencies: Node 24 (built-in WebSocket,
 * TypeScript stripping) and a local Chrome or Chromium.
 *
 *   node scripts/ui-shots/run.mjs --app student --out /tmp/shots [--screens home,courses] [--build]
 *
 * --build     builds the app first into <out>/dist-<pair> (VITE_CLIENT=_template, the API pointing at this script)
 * --dist DIR  use an existing build instead (must have been built with VITE_API_URL=http://127.0.0.1:<port>)
 * --port N    local port (default 4791); the build's VITE_API_URL must match it
 *
 * Matrix per screen: light/dark × Arabic RTL/English LTR × phone 390 px/desktop 1440 px (staff: tablet 1024 px)
 * × two colour pairs that belong to no client: the template's own colours, and a "stress" pair (a very light
 * primary, a dark accent) injected over the template build, with the contrast values computed by the same code
 * the brand plugin uses. The API is answered from fixtures.mjs (made-up data); nothing leaves the machine except
 * the font request. Screens with a `watermark` kind also run the position checks of checks.mjs; any failure
 * makes the run exit 1.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { brandColorVars, deriveColors } from '../../clients/brand-colors.ts'
import { WATERMARK_CHECK } from './checks.mjs'
import { DASHBOARD, SCREENS, SESSION, STUDENT } from './fixtures.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true])
    return acc
  }, []),
)
const app = args.app ?? 'student'
if (!['student', 'dashboard'].includes(app)) throw new Error('--app student|dashboard')
const out = path.resolve(args.out ?? path.join(os.tmpdir(), 'ui-shots'))
const port = Number(args.port ?? 4791)
const screens = Object.entries(SCREENS[app]).filter(([name]) => !args.screens || String(args.screens).split(',').includes(name))
const fixtures = app === 'student' ? STUDENT : DASHBOARD
const appDir = path.join(ROOT, app === 'student' ? 'frontend' : 'dashboard')

// Test pairs only (never a client's colours): "template" is the build's own; "stress" is injected.
const STRESS = deriveColors('#f4d35e', '#1b2a41')
const MODES = ['light', 'dark']
const LANGS = ['ar', 'en']
const WIDTHS = app === 'student' ? [390, 1440] : [1024, 1440]

mkdirSync(out, { recursive: true })

// ── build ────────────────────────────────────────────────────────────────────────────────────────────────────
let dist = args.dist ? path.resolve(args.dist) : path.join(out, `dist-${app}`)
if (args.build) {
  console.log(`building ${app} (template client, API on 127.0.0.1:${port}) …`)
  const r = spawnSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir'], {
    cwd: appDir, stdio: 'inherit', env: { ...process.env, VITE_CLIENT: '_template', VITE_API_URL: `http://127.0.0.1:${port}` },
  })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
if (!existsSync(path.join(dist, 'index.html'))) throw new Error(`no build at ${dist}: pass --build or --dist`)

// ── local server: the build, plus the fixture API on the same origin (no CORS) ──────────────────────────────
const missing = new Set()
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg' }
const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`)
  if (url.pathname.startsWith('/api/')) {
    const hit = fixtures.find(([m, re]) => m === req.method && re.test(url.pathname))
    if (!hit) {
      missing.add(`${req.method} ${url.pathname}`)
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"detail":"no fixture"}')
      return
    }
    const [, re, body, status = 200] = hit
    const value = typeof body === 'function' ? body(url.pathname.match(re), url) : body
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    return
  }
  let file = path.join(dist, decodeURIComponent(url.pathname))
  if (!file.startsWith(dist) || !existsSync(file) || url.pathname === '/') file = path.join(dist, 'index.html')
  try {
    const body = readFileSync(file)
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    res.writeHead(200, { 'content-type': 'text/html' }).end(readFileSync(path.join(dist, 'index.html')))
  }
})
await new Promise((r) => server.listen(port, '127.0.0.1', r))

// ── Chrome over the DevTools protocol ────────────────────────────────────────────────────────────────────────
const chromePath = [
  process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => p && existsSync(p))
if (!chromePath) throw new Error('no Chrome found: set CHROME_PATH')
const profile = mkdtempSync(path.join(os.tmpdir(), 'ui-shots-chrome-'))
const chrome = spawn(chromePath, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', '--force-color-profile=srgb', '--disable-extensions', 'about:blank',
], { stdio: 'ignore' })
let devtoolsPort
for (let i = 0; i < 100 && !devtoolsPort; i++) {
  const f = path.join(profile, 'DevToolsActivePort')
  if (existsSync(f)) devtoolsPort = readFileSync(f, 'utf8').split('\n')[0]
  else await new Promise((r) => setTimeout(r, 100))
}
if (!devtoolsPort) throw new Error('Chrome did not start')

async function openTab() {
  const target = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  let id = 0
  const pending = new Map()
  const errors = []
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) }
    else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description?.split('\n')[0] ?? 'exception')
  }
  await new Promise((r) => { ws.onopen = r })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id
    pending.set(i, (d) => (d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result)))
    ws.send(JSON.stringify({ id: i, method, params }))
  })
  const close = async () => { ws.close(); await fetch(`http://127.0.0.1:${devtoolsPort}/json/close/${target.id}`).catch(() => {}) }
  return { send, close, errors }
}

const evaluate = async (tab, expression) => (await tab.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value

function bootScript({ mode, lang, pair }) {
  const storage = { ...SESSION[app], theme: mode, lang, ...(app === 'dashboard' ? { staffTheme: mode, dashboard_lang: lang } : {}) }
  const stress = pair === 'stress'
    ? Object.entries({
      ...brandColorVars(STRESS), '--color-atlantic': STRESS.primary, '--color-gold': STRESS.accent,
    }).map(([k, v]) => `${k}:${v};`).join('')
    : ''
  return `(() => {
    try { localStorage.clear(); ${Object.entries(storage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(' ')} } catch {}
    ${stress ? `const add = () => { const s = document.createElement('style'); s.id = 'ui-shots-stress'; s.textContent = 'html:root{${stress}}'; document.head.appendChild(s) };
    if (document.head) add(); else document.addEventListener('DOMContentLoaded', add);` : ''}
  })()`
}

const results = []
let failed = false
try {
  for (const [name, screen] of screens) {
    for (const pair of ['template', 'stress']) for (const mode of MODES) for (const lang of LANGS) for (const width of WIDTHS) {
      const tab = await openTab()
      const height = width < 600 ? 844 : 900
      await tab.send('Page.enable')
      await tab.send('Runtime.enable')
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
      await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: bootScript({ mode, lang, pair }) })
      await tab.send('Page.navigate', { url: `http://127.0.0.1:${port}${screen.path}` })
      let ready = false
      for (let i = 0; i < 80 && !ready; i++) {
        ready = await evaluate(tab, `!!document.querySelector(${JSON.stringify(screen.ready)})`).catch(() => false)
        if (!ready) await new Promise((r) => setTimeout(r, 250))
      }
      if (ready && screen.click) {
        const clicked = await evaluate(tab, `(() => { const el = document.querySelector(${JSON.stringify(screen.click)}); el?.click(); return !!el })()`).catch(() => false)
        if (!clicked) tab.errors.push(`click target not found: ${screen.click}`)
      }
      await evaluate(tab, 'document.fonts.ready.then(() => true)').catch(() => {})
      await new Promise((r) => setTimeout(r, 600))
      const file = `${name}__${pair}__${mode}__${lang}__${width}.png`
      const row = { screen: name, pair, mode, lang, width, file, ready, errors: [...tab.errors], failures: [] }
      if (ready) {
        const { contentSize } = await tab.send('Page.getLayoutMetrics')
        const full = Math.min(Math.ceil(contentSize.height), 6000)
        await tab.send('Emulation.setDeviceMetricsOverride', { width, height: Math.max(height, full), deviceScaleFactor: 1, mobile: width < 600 })
        await new Promise((r) => setTimeout(r, 200))
        const shot = await tab.send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(path.join(out, file), Buffer.from(shot.data, 'base64'))
        if (screen.watermark) {
          await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
          const r = await evaluate(tab, `(${WATERMARK_CHECK})(${JSON.stringify(screen.watermark)})`)
          row.failures = r?.failures ?? ['the check did not run']
        }
      } else {
        row.failures = [`not ready: ${screen.ready} never appeared`]
      }
      if (row.failures.length || row.errors.length) failed = true
      results.push(row)
      console.log(`${row.failures.length || row.errors.length ? 'FAIL' : 'ok  '} ${file}${row.failures.length ? ' — ' + row.failures.join('; ') : ''}${row.errors.length ? ' — page errors: ' + row.errors.join('; ') : ''}`)
      await tab.close()
    }
  }
} finally {
  const exited = new Promise((r) => chrome.once('exit', r))
  chrome.kill()
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
  server.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

writeFileSync(path.join(out, 'report.json'), JSON.stringify({ app, screens: screens.map(([n]) => n), missingFixtures: [...missing], results }, null, 2))
if (missing.size) console.log(`API paths with no fixture (answered 404):\n  ${[...missing].join('\n  ')}`)
console.log(`${results.length} screenshots in ${out}`)
process.exit(failed ? 1 : 0)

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
 * --height N  viewport height of a desktop/tablet shot (default 900); a staff page that scrolls inside its shell is
 *             shot at this height, so a tall screen needs it (e.g. 1340)
 * --widths  comma-separated widths instead of the app's defaults (e.g. 390,1440) and of a screen's own `widths`
 * --real URL  answer /api/ from a REAL backend at URL (a local demo: docs/LOCAL_DEMO_DATA.md) instead of fixtures.mjs, and
 *             shoot the screens of real-screens.mjs (their ids are looked up in the backend). The client config (brand,
 *             the two redesign flags) stays the fixtures'; the sign-in is a real login. The password comes from the
 *             file --real-login (JSON {"password": "..."}), never from the command line. --pairs template|stress limits
 *             the colour pairs. Screen names: --screens as usual.
 * --ui v1|v2  v2 (default): the redesign, `ui_v2` and `staff_ui_v2` on, the screens of SCREENS. v1: the flags OFF,
 *             as every existing client runs today: the current screens of SCREENS_V1, one colour pair (the
 *             template's), the clock pinned to the fixtures' date so two runs on different days match
 *             (README.md, "Flags-off shots").
 *
 * Matrix per screen: light/dark × Arabic RTL/English LTR × phone 390 px/desktop 1440 px (staff: tablet 1024 px)
 * × two colour pairs that belong to no client: the template's own colours, and a "stress" pair (a very light
 * primary, a dark accent) injected over the template build, with the contrast values computed by the same code
 * the brand plugin uses. The API is answered from fixtures.mjs (made-up data); nothing leaves the machine except
 * the font request. Screens with a `watermark` kind also run the position checks of checks.mjs; any failure
 * makes the run exit 1.
 *
 * Every page is served with the app's ENFORCING Content-Security-Policy, read from its nginx site template
 * (deploy/nginx/frontend.conf or dashboard.conf; $csp_api = this script's server, $csp_media, $csp_errors and the VStream slots empty,
 * as with MEDIA_BACKEND=local and no error reporting). Any CSP violation Chrome logs is a page error: the screen fails.
 * The errors are read again after the screenshot and the checks, so a late one (the final paint, the full-height
 * resize, a check) fails the screen too.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { brandColorVars, deriveColors } from '../../clients/brand-colors.ts'
import { FULLSCREEN_MODES, TAMPER_CHECK, WATERMARK_CHECK } from './checks.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true])
    return acc
  }, []),
)
const app = args.app ?? 'student'
if (!['student', 'dashboard'].includes(app)) throw new Error('--app student|dashboard')
const ui = String(args.ui ?? 'v2')
if (!['v1', 'v2'].includes(ui)) throw new Error('--ui v1|v2')
// v1: one clock for the fixtures (read when fixtures.mjs loads) and the page (bootScript), pinned to the fixtures' NOW
if (ui === 'v1') process.env.UI_SHOTS_PIN_CLOCK = '1'
const { PINNED_NOW, DASHBOARD, FLAGS_V1, MEDIA, SCREENS, SCREENS_V1, SESSION, STUDENT, clientConfigWith, themeStorage } = await import('./fixtures.mjs')
const real = args.real ? String(args.real).replace(/\/$/, '') : null
if (real && ui !== 'v2') throw new Error('--real needs --ui v2')
const realPassword = real ? JSON.parse(readFileSync(String(args['real-login']), 'utf8')).password : null
const out = path.resolve(args.out ?? path.join(os.tmpdir(), 'ui-shots'))
const port = Number(args.port ?? 4791)
const realScreens = real ? (await import('./real-screens.mjs')).realScreens(real, realPassword, app) : null
const screens = Object.entries(real ? await realScreens : (ui === 'v1' ? SCREENS_V1 : SCREENS)[app])
  .filter(([name]) => !args.screens || String(args.screens).split(',').includes(name))
// v1: the same fixtures, with the client config answering the two redesign flags OFF (first match wins)
const fixtures = [
  ...(ui === 'v1' ? [['GET', /^\/api\/client-config\/$/, clientConfigWith(FLAGS_V1)]] : []),
  ...(app === 'student' ? STUDENT : DASHBOARD),
]
const appDir = path.join(ROOT, app === 'student' ? 'frontend' : 'dashboard')

// The enforcing policy the app's nginx template sends (docs/CONTENT_SECURITY_POLICY.md), with this server as the API.
const CSP = (() => {
  const conf = path.join(ROOT, 'deploy/nginx', app === 'student' ? 'frontend.conf' : 'dashboard.conf')
  const found = [...readFileSync(conf, 'utf8').matchAll(/add_header\s+Content-Security-Policy\s+"([^"]+)"\s+always;/g)]
  if (found.length !== 1) throw new Error(`${conf}: expected one enforcing Content-Security-Policy, found ${found.length}`)
  return found[0][1].replace(/\$csp_api\b/g, `http://127.0.0.1:${port}`).replace(/\$csp_media\b/g, '').replace(/\$csp_(errors|player|upload)\b/g, '').replace(/ {2,}/g, ' ').replace(/ ;/g, ';')
})()

// Test pairs only (never a client's colours): "template" is the build's own; "stress" is injected.
const STRESS = deriveColors('#f4d35e', '#1b2a41')
// v1 (flags off): the template pair only, the colours existing clients' screens are built on; the stress pair
// exercises the redesign's contrast fallback. The current staff app has one theme (staffTheme is v2 only).
const PAIRS = ui === 'v1' ? ['template'] : args.pairs ? String(args.pairs).split(',') : ['template', 'stress']
const MODES = ui === 'v1' && app === 'dashboard' ? ['light'] : ['light', 'dark']
const LANGS = ['ar', 'en']
// --widths 390,1440 overrides the app's default widths (a staff screen's phone layout, for example)
const asked = args.widths ? String(args.widths).split(',').map(Number).filter((w) => Number.isInteger(w) && w > 0) : []
const WIDTHS = asked.length ? asked : app === 'student' ? [390, 1440] : [1024, 1440]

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
const media = new Map()
// Per-screen fixtures (SCREENS[app][name].fixtures), checked before the shared list; screens are shot one at a time.
let screenFixtures = []
// --real: a real login per screen (the refresh token rotates and is blacklisted after one use, so a session is never reused)
let realSession = {}
let realPatch = []
async function realLogin(phone) {
  const r = await fetch(`${real}/api/auth/login/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone_number: phone, password: realPassword }) })
  if (!r.ok) throw new Error(`real login failed for ${phone}: ${r.status}`)
  return r.json()
}
async function proxyReal(req, res, url) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'accept-encoding'].includes(k)))
  const r = await fetch(`${real}${url.pathname}${url.search}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: 'manual' })
  let body = Buffer.from(await r.arrayBuffer())
  // absolute URLs the backend builds (the signed audio url) point at its own origin: here that is this server, as the API host is in production
  if ((r.headers.get('content-type') ?? '').includes('json')) body = Buffer.from(body.toString().replaceAll(real, `http://127.0.0.1:${port}`))
  // a screen's `patch`: [[path regex, (json) => json]] for a state the demo cannot be in at shot time (named in the Differences table)
  for (const [re, fix] of realPatch) if (re.test(url.pathname) && r.ok && (r.headers.get('content-type') ?? '').includes('json')) body = Buffer.from(JSON.stringify(fix(JSON.parse(body.toString()))))
  const out = { 'content-type': r.headers.get('content-type') ?? 'application/json', 'content-length': body.length }
  for (const h of ['content-range', 'accept-ranges']) if (r.headers.get(h)) out[h] = r.headers.get(h)
  res.writeHead(r.status, out).end(body)
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`)
  if (real && url.pathname.startsWith('/api/') && !/^\/api\/client-config\/$/.test(url.pathname)) {
    try {
      if (/^\/api\/auth\/(token\/)?refresh\/$/.test(url.pathname)) {
        const fresh = await realLogin(realSession.phone)
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access: fresh.access, refresh: fresh.refresh }))
      } else await proxyReal(req, res, url)
    } catch (e) { res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ detail: String(e) })) }
    return
  }
  if (MEDIA[url.pathname]) {
    const [type, make] = MEDIA[url.pathname]
    if (!media.has(url.pathname)) media.set(url.pathname, make())
    const body = media.get(url.pathname)
    // byte ranges, as real media storage serves them: without them Chrome cannot seek the fixture media
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1
      if (start > end || start >= body.length) {
        res.writeHead(416, { 'content-range': `bytes */${body.length}` }).end()
        return
      }
      res.writeHead(206, {
        'content-type': type, 'accept-ranges': 'bytes', 'content-length': end - start + 1,
        'content-range': `bytes ${start}-${end}/${body.length}`,
      }).end(body.subarray(start, end + 1))
      return
    }
    res.writeHead(200, { 'content-type': type, 'content-length': body.length, 'accept-ranges': 'bytes' }).end(body)
    return
  }
  if (url.pathname.startsWith('/api/')) {
    const hit = [...screenFixtures, ...fixtures].find(([m, re]) => m === req.method && re.test(url.pathname))
    if (!hit) {
      missing.add(`${req.method} ${url.pathname}`)
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"detail":"no fixture"}')
      return
    }
    const [, re, body, status = 200] = hit
    const value = typeof body === 'function' ? body(url.pathname.match(re), url, req) : body
    // a status may depend on the request (a screen that shows a refused upload: the multipart PATCH is refused)
    res.writeHead(typeof status === 'function' ? status(req) : status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    return
  }
  let file = path.join(dist, decodeURIComponent(url.pathname))
  if (!file.startsWith(dist) || !existsSync(file) || url.pathname === '/') file = path.join(dist, 'index.html')
  try {
    const body = readFileSync(file)
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP }).end(body)
  } catch {
    res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': CSP }).end(readFileSync(path.join(dist, 'index.html')))
  }
})
await new Promise((r) => server.listen(port, '127.0.0.1', r))

// ── Chrome over the DevTools protocol ────────────────────────────────────────────────────────────────────────
const chromePath = [
  process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => p && existsSync(p))
if (!chromePath) throw new Error('no Chrome found: set CHROME_PATH')
/**
 * One headless Chrome. The origin is granted fullscreen: headless Chrome otherwise refuses element fullscreen
 * ("Permissions check failed"). Headless Chrome also allows only ONE element fullscreen per browser process (a
 * second request after leaving is refused), so each native fullscreen check runs in a Chrome of its own.
 */
async function launchChrome(attempt = 1) {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'ui-shots-chrome-'))
  const proc = spawn(chromePath, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--force-color-profile=srgb', '--disable-extensions', 'about:blank',
  ], { stdio: 'ignore' })
  let devtoolsPort
  for (let i = 0; i < 300 && !devtoolsPort; i++) {
    const f = path.join(profile, 'DevToolsActivePort')
    if (existsSync(f)) devtoolsPort = readFileSync(f, 'utf8').split('\n')[0]
    else await new Promise((r) => setTimeout(r, 100))
  }
  const stop = async () => {
    const exited = new Promise((r) => proc.once('exit', r))
    proc.kill()
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  if (!devtoolsPort) {
    await stop()
    if (attempt < 3) return launchChrome(attempt + 1) // a busy machine can be slow to start Chrome
    throw new Error('Chrome did not start')
  }
  const version = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`)).json()
  const browser = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((r) => { browser.onopen = r })
  const granted = new Promise((r) => { browser.onmessage = (m) => { if (JSON.parse(m.data).id === 1) r() } })
  browser.send(JSON.stringify({ id: 1, method: 'Browser.setPermission', params: {
    permission: { name: 'fullscreen', allowWithoutGesture: true }, setting: 'granted', origin: `http://127.0.0.1:${port}`,
  } }))
  await granted
  // the grant lasts as long as this connection: it is closed only when the browser stops
  const stopBrowser = async () => { browser.close(); await stop() }
  return { devtoolsPort, stop: stopBrowser }
}
const chrome = await launchChrome()

async function openTab(browser = chrome) {
  const { devtoolsPort } = browser
  const target = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  let id = 0
  const pending = new Map()
  const errors = []
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) }
    else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description?.split('\n')[0] ?? 'exception')
    // a CSP violation (blocked script, style, font, image, frame, request, worker…) is logged, not thrown
    else if (d.method === 'Log.entryAdded' && /Content Security Policy/i.test(d.params.entry.text)) errors.push(`CSP violation: ${d.params.entry.text.slice(0, 300)}`)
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

const evaluate = async (tab, expression, userGesture = false) =>
  (await tab.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture })).result.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** `selector` is present and, when `text` is given, the page shows that text (a v1 screen's fixture data loaded). */
async function waitFor(tab, selector, text, config = false) {
  // v1: also wait until the client config (the flags) has answered, so the shot and the redesign-markup check see
  // the screen the flags chose, not the one shown while the config loads
  const configured = config ? ` && performance.getEntriesByType('resource').some((e) => e.name.endsWith('/api/client-config/') && e.responseEnd > 0)` : ''
  const probe = `!!document.querySelector(${JSON.stringify(selector)})${text ? ` && document.body.innerText.includes(${JSON.stringify(text)})` : ''}${configured}`
  for (let i = 0; i < 80; i++) {
    if (await evaluate(tab, probe).catch(() => false)) return true
    await sleep(250)
  }
  return false
}
// player.tampered in both languages: the text of the overlay the tamper check raises
const TAMPER_TEXTS = app === 'student'
  ? ['ar', 'en'].map((l) => JSON.parse(readFileSync(path.join(appDir, 'src/i18n/locales', `${l}.json`), 'utf8')).player.tampered)
  : []

/**
 * v1 only: the watermark's moving copy jumps to a random place every few seconds, so two runs would never match
 * on the lecture and exam screens. For the shots it is held at its starting place (12 %, 14 %), still shown; the
 * layer, the tiled copy, the tamper check and the position checks are untouched.
 */
const PIN_WATERMARK = 'div[aria-hidden][dir="ltr"].pointer-events-none > div:not(.grid-cols-3){left:12%!important;top:14%!important;transition:none!important}'

function bootScript({ mode, lang, pair, signedOut = false, storage: extra = {} }) {
  const storage = { ...(signedOut ? {} : real ? realSession.storage : SESSION[app]), ...extra, ...themeStorage(app, mode, lang) }
  const stress = pair === 'stress'
    ? Object.entries({
      ...brandColorVars(STRESS), '--color-atlantic': STRESS.primary, '--color-gold': STRESS.accent,
    }).map(([k, v]) => `${k}:${v};`).join('')
    : ''
  // v1: the page's clock starts at the fixtures' pinned NOW when the page loads, then runs: dates and "x ago" texts
  // read the same on every run. Date only (timers keep real time); new Date(x) and Date.parse are unchanged.
  const clock = ui === 'v1' && PINNED_NOW ? `const D = Date, s = ${PINNED_NOW} - D.now();
    function P(...a) { if (!new.target) return new D(D.now() + s).toString(); return a.length ? new D(...a) : new D(D.now() + s) }
    P.prototype = D.prototype; P.now = () => D.now() + s; P.UTC = D.UTC; P.parse = D.parse; globalThis.Date = P;` : ''
  return `(() => {
    ${clock}
    try { localStorage.clear(); ${Object.entries(storage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(' ')} } catch {}
    ${stress ? `const add = () => { const s = document.createElement('style'); s.id = 'ui-shots-stress'; s.textContent = 'html:root{${stress}}'; document.head.appendChild(s) };
    if (document.head) add(); else document.addEventListener('DOMContentLoaded', add);` : ''}
    ${ui === 'v1' ? `const pin = () => { const s = document.createElement('style'); s.id = 'ui-shots-pin'; s.textContent = ${JSON.stringify(PIN_WATERMARK)}; document.head.appendChild(s) };
    if (document.head) pin(); else document.addEventListener('DOMContentLoaded', pin);` : ''}
  })()`
}

/** Opens one screen in a new tab of `browser` and brings it to the state to shoot. */
async function openScreen(browser, screen, { pair, mode, lang, width, height }) {
  if (real) {
    // the screen's own account (a student with a recording, a student out of minutes, a teacher)
    const phone = screen.realUser
    const tokens = await realLogin(phone)
    realSession = { phone, storage: app === 'dashboard' ? { dashboard_access: tokens.access, dashboard_refresh: tokens.refresh } : { refreshToken: tokens.refresh, userType: 'STUDENT', sessionUserId: String(JSON.parse(Buffer.from(tokens.access.split('.')[1], 'base64url').toString()).user_id ?? 1) } }
  }
  const tab = await openTab(browser)
  await tab.send('Page.enable')
  await tab.send('Runtime.enable')
  await tab.send('Log.enable')
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: bootScript({ mode, lang, pair, signedOut: screen.signedOut === true, storage: screen.storage }) })
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${port}${screen.path}` })
  let [readySelector, readyText] = [screen.ready, screen.text]
  // v1: wait for the flags too, unless the screen never asks for them (`config: false`)
  const config = ui === 'v1' && screen.config !== false
  let ready = await waitFor(tab, readySelector, readyText, config)
  if (ready && screen.before) {
    // a script that throws (its target not on the page yet) is reported as such, not as "never appeared" 20 s later
    const r = await tab.send('Runtime.evaluate', { expression: `(${screen.before.script})()`, returnByValue: true, awaitPromise: true, userGesture: true })
    if (r.exceptionDetails) tab.errors.push(`before script threw: ${r.exceptionDetails.exception?.description?.split('\n')[0] ?? r.exceptionDetails.text}`)
    ;[readySelector, readyText] = [screen.before.ready, screen.before.text]
    ready = await waitFor(tab, readySelector, readyText, config)
  }
  if (!ready && readyText) readySelector += ` with the text "${readyText}"`
  if (ready && screen.click) {
    const clicked = await evaluate(tab, `(() => { const el = document.querySelector(${JSON.stringify(screen.click)}); el?.click(); return !!el })()`).catch(() => false)
    if (!clicked) tab.errors.push(`click target not found: ${screen.click}`)
  }
  await evaluate(tab, 'document.fonts.ready.then(() => true)').catch(() => {})
  await sleep(600)
  // v1: endless animations (spinners, pulses) held at their first frame, so two runs match; finite ones (a
  // screen fading in) are left to finish
  if (ui === 'v1') {
    await evaluate(tab, `(() => { for (const a of document.getAnimations()) if (a.effect?.getTiming?.().iterations === Infinity) { a.pause(); a.currentTime = 0 } return true })()`).catch(() => {})
  }
  return { tab, ready, readySelector }
}

// the roots the redesign draws (student shell and screens, staff surfaces); never present with the flags off
const V2_MARKUP = '[data-ui="v2"], [data-staff-ui="v2"], [data-screen$="-v2"]'

const FIND_WM = `[...document.querySelectorAll('div[aria-hidden][dir="ltr"]')].find((el) => el.querySelector('.grid-cols-3'))`

/**
 * §4.1 on a lecture: the position checks in one fullscreen path, then leave it. The layer must be the same node
 * before and after (no remount), and entering / leaving must never trigger the tamper check.
 */
async function fullscreenChecks(tab, fs, shotFile) {
  const failures = []
  await evaluate(tab, `(() => { window.__uiShotsWm = ${FIND_WM}; return true })()`)
  const step = (src) => evaluate(tab, `(${src})()`).catch((e) => `failed: ${e.message}`)
  const pressF = async () => {
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'f', code: 'KeyF', text: 'f', windowsVirtualKeyCode: 70 })
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 })
  }
  const setup = await step(fs.setup)
  if (setup !== true) return [`${fs.name}: ${setup}`]
  await pressF()
  const entered = await step(fs.entered)
  await sleep(500)
  if (entered !== true) failures.push(`${fs.name}: ${entered || 'did not enter'}`)
  else {
    const fr = await evaluate(tab, `(${WATERMARK_CHECK})('lecture', '${ui}')`)
    for (const f of fr?.failures ?? ['the check did not run']) failures.push(`${fs.name}: ${f}`)
    const shot = await tab.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(shotFile, Buffer.from(shot.data, 'base64'))
  }
  await evaluate(tab, `(() => { const p = ${FIND_WM}?.parentElement; p && p.focus(); return true })()`)
  await pressF()
  const left = await step(fs.left)
  await sleep(500)
  if (left !== true) failures.push(`${fs.name}: ${left || 'did not leave'}`)
  if (!(await evaluate(tab, `${FIND_WM} === window.__uiShotsWm`))) failures.push(`${fs.name}: the watermark layer was remounted`)
  await sleep(1200) // the tamper check runs every second
  const tr = await evaluate(tab, `(${TAMPER_CHECK})(${JSON.stringify(TAMPER_TEXTS)})`)
  for (const f of tr?.failures ?? ['the tamper check did not run']) failures.push(`${fs.name}: ${f}`)
  return failures
}

const results = []
let failed = false
try {
  for (const [name, screen] of screens) {
    screenFixtures = screen.fixtures ?? []
    realPatch = screen.patch ?? []
    // a screen may ask for its own widths (`widths`, e.g. a staff dialog at phone and desktop); --widths wins
    const widths = asked.length ? WIDTHS : screen.widths ?? WIDTHS
    for (const pair of PAIRS) for (const mode of MODES) for (const lang of LANGS) for (const width of widths) {
      const combo = { pair, mode, lang, width, height: width < 600 ? 844 : Number(args.height) || 900 }
      const { height } = combo
      const { tab, ready, readySelector } = await openScreen(chrome, screen, combo)
      const file = `${name}__${pair}__${mode}__${lang}__${width}.png`
      const row = { screen: name, pair, mode, lang, width, file, ready, errors: [...tab.errors], failures: [] }
      const seen = tab.errors.length
      if (ready && ui === 'v1') {
        // flags off must draw the current screens: any redesign root in the page is a failure
        const v2 = await evaluate(tab, `(() => { const el = document.querySelector(${JSON.stringify(V2_MARKUP)}); return el ? el.outerHTML.slice(0, 80) : '' })()`)
        if (v2) row.failures.push(`redesign markup with the flags off: ${v2}`)
      }
      if (ready) {
        const { contentSize } = await tab.send('Page.getLayoutMetrics')
        const full = Math.min(Math.ceil(contentSize.height), 6000)
        await tab.send('Emulation.setDeviceMetricsOverride', { width, height: Math.max(height, full), deviceScaleFactor: 1, mobile: width < 600 })
        await sleep(200)
        const shot = await tab.send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(path.join(out, file), Buffer.from(shot.data, 'base64'))
        if (screen.watermark) {
          await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
          const r = await evaluate(tab, `(${WATERMARK_CHECK})(${JSON.stringify(screen.watermark)}, '${ui}')`)
          row.failures.push(...(r?.failures ?? ['the check did not run']))
          if (screen.watermark === 'lecture') {
            // §4.1: native fullscreen, the older Safari path (emulated) and pseudo-fullscreen. A native path gets a
            // Chrome of its own (headless Chrome allows one element fullscreen per process).
            for (const fs of FULLSCREEN_MODES) {
              const shotFile = path.join(out, `${name}-${fs.name}__${pair}__${mode}__${lang}__${width}.png`)
              if (!fs.native) { row.failures.push(...await fullscreenChecks(tab, fs, shotFile)); continue }
              const own = await launchChrome()
              try {
                const opened = await openScreen(own, screen, combo)
                if (!opened.ready) row.failures.push(`${fs.name}: not ready: ${opened.readySelector} never appeared`)
                else row.failures.push(...await fullscreenChecks(opened.tab, fs, shotFile))
                row.errors.push(...opened.tab.errors)
                await opened.tab.close()
              } finally {
                await own.stop()
              }
            }
          }
        }
      } else {
        row.failures.push(`not ready: ${readySelector} never appeared`)
      }
      // final read, after the shot and the checks: a CSP violation or exception logged during the final paint is a
      // page error too. A round trip on the tab's socket first: Chrome sends the events it logged before the reply.
      await sleep(300)
      await evaluate(tab, 'true').catch(() => {})
      row.errors.push(...tab.errors.slice(seen))
      if (row.failures.length || row.errors.length) failed = true
      results.push(row)
      console.log(`${row.failures.length || row.errors.length ? 'FAIL' : 'ok  '} ${file}${row.failures.length ? ' — ' + row.failures.join('; ') : ''}${row.errors.length ? ' — page errors: ' + row.errors.join('; ') : ''}`)
      await tab.close()
    }
  }
} finally {
  await chrome.stop()
  server.close()
}

writeFileSync(path.join(out, 'report.json'), JSON.stringify({ app, ui, screens: screens.map(([n]) => n), missingFixtures: [...missing], results }, null, 2))
if (missing.size) console.log(`API paths with no fixture (answered 404):\n  ${[...missing].join('\n  ')}`)
console.log(`${results.length} screenshots in ${out}`)
process.exit(failed ? 1 : 0)

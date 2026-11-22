/**
 * DevTools deterrent for platform users (students / parents).
 *
 * IMPORTANT: a web page cannot truly stop someone from opening the browser's
 * developer tools (browser menu, undocked DevTools, other browsers, a proxy…).
 * This raises the bar for casual users only. Real protection of paid content is
 * server-side: short-lived signed media URLs and approval/enrollment checks.
 *
 *  1. Blocks the keyboard shortcuts (F12, Ctrl/Cmd+Shift+I/J/C, Cmd+Opt+I/J/C/U,
 *     Ctrl/Cmd+U view-source, Ctrl/Cmd+S save page) and the right-click menu.
 *  2. Detects DOCKED DevTools by the viewport shrinking relative to the window,
 *     against a baseline that is re-taken whenever the zoom level changes (so
 *     zooming never trips it). On detection: pauses all media and calls onChange(true).
 */

const BLOCKED_WITH_SHIFT = new Set(['KeyI', 'KeyJ', 'KeyC', 'KeyK'])
const BLOCKED_WITH_MAC_OPT = new Set(['KeyI', 'KeyJ', 'KeyC', 'KeyU'])
const THRESHOLD_PX = 160

function isBlockedShortcut(e: KeyboardEvent): boolean {
  if (e.key === 'F12' || e.code === 'F12') return true
  const mod = e.ctrlKey || e.metaKey
  if (mod && e.shiftKey && BLOCKED_WITH_SHIFT.has(e.code)) return true
  if (e.metaKey && e.altKey && BLOCKED_WITH_MAC_OPT.has(e.code)) return true
  if (mod && !e.shiftKey && !e.altKey && (e.code === 'KeyU' || e.code === 'KeyS')) return true
  return false
}

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

export function installDevtoolsGuard(onChange: (open: boolean) => void): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (isBlockedShortcut(e)) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  // Keep the native menu in text fields (paste etc.); block it everywhere else.
  const onContext = (e: MouseEvent) => {
    if (!isEditable(e.target)) e.preventDefault()
  }

  let baseW = 0
  let baseH = 0
  let baseDpr = window.devicePixelRatio
  let open = false
  const gaps = () => [window.outerWidth - window.innerWidth, window.outerHeight - window.innerHeight]
  const rebase = () => {
    ;[baseW, baseH] = gaps()
    baseDpr = window.devicePixelRatio
  }
  rebase()

  const check = () => {
    // Zoom changes devicePixelRatio and the CSS-pixel viewport: take a new baseline instead of flagging.
    if (window.devicePixelRatio !== baseDpr) {
      rebase()
      return
    }
    const [w, h] = gaps()
    const nowOpen = w - baseW > THRESHOLD_PX || h - baseH > THRESHOLD_PX
    if (nowOpen !== open) {
      open = nowOpen
      if (open) document.querySelectorAll('video, audio').forEach((m) => (m as HTMLMediaElement).pause())
      onChange(open)
    }
    // Shrinking gap (e.g. window resized): follow it so later openings are measured from there.
    if (!open && (w < baseW || h < baseH)) rebase()
  }

  window.addEventListener('keydown', onKey, true)
  window.addEventListener('contextmenu', onContext, true)
  window.addEventListener('resize', check)
  const timer = window.setInterval(check, 1000)

  return () => {
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('contextmenu', onContext, true)
    window.removeEventListener('resize', check)
    window.clearInterval(timer)
  }
}

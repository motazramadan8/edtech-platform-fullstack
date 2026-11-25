/**
 * Client-side content protection for signed-in students (see components/ContentProtectionGuard.tsx).
 *
 *  - Ad blocker: a bait element styled like an ad + a request to a well-known ad script. Blockers
 *    hide the first and/or cancel the second.
 *  - Blur shield: content is blurred (and videos paused) whenever the page is hidden or the window
 *    loses focus (switching apps, screen-recording / snipping tools taking focus), and briefly
 *    when a screenshot shortcut is pressed.
 *  - Download managers (IDM…) are detected SERVER-side (backend tracking/protection.py): the browser
 *    can't see IDM, but the server sees its non-browser requests for the video key.
 *
 * None of this is DRM — it raises the bar and makes violations visible to staff.
 */

const AD_SCRIPT = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'
const BAIT_CLASSES = 'adsbox ad-banner ad-placement adsbygoogle pub_300x250 textads banner_ad sponsored-ad'

async function baitElementHidden(): Promise<boolean> {
  const bait = document.createElement('div')
  bait.className = BAIT_CLASSES
  bait.setAttribute('aria-hidden', 'true')
  bait.innerHTML = '&nbsp;'
  bait.style.cssText = 'position:absolute;left:-10000px;top:-10000px;width:2px;height:2px;pointer-events:none;'
  document.body.appendChild(bait)
  await new Promise((r) => setTimeout(r, 150)) // cosmetic filters apply asynchronously
  const cs = window.getComputedStyle(bait)
  const hidden = bait.offsetHeight === 0 || cs.display === 'none' || cs.visibility === 'hidden'
  bait.remove()
  return hidden
}

async function adScriptBlocked(): Promise<boolean> {
  if (!navigator.onLine) return false // can't tell while offline — don't accuse
  try {
    await fetch(AD_SCRIPT, { method: 'HEAD', mode: 'no-cors', cache: 'no-store' })
    return false
  } catch {
    return true
  }
}

/** True when an ad / content blocker is active. */
export async function detectAdBlock(): Promise<boolean> {
  if (await baitElementHidden()) return true
  return adScriptBlocked()
}

export type ShieldReason = 'hidden' | 'blur' | 'screenshot'

export interface BlurShield {
  uninstall: () => void
  /** The student clicked "Continue" after a capture shortcut (the only way to clear that state). */
  acknowledge: () => void
}

/** Capture / recording shortcuts the page can see before the OS takes over:
 *  macOS Cmd+Shift+3/4/5/6 (screenshot toolbar & screen recording), Windows PrintScreen,
 *  Win+Shift+S (Snipping Tool), Win+Alt+R / Win+Alt+PrtScn and Win+G (Xbox Game Bar recording). */
function isCaptureShortcut(e: KeyboardEvent): boolean {
  if (e.key === 'PrintScreen') return true
  if (e.metaKey && e.shiftKey) return true
  if (e.metaKey && e.altKey) return true
  if (e.metaKey && e.key.toLowerCase() === 'g') return true
  return false
}

/**
 * Calls `onChange(reason | null)` whenever content must be hidden / may be shown again.
 *
 * After a capture shortcut the content stays hidden until `acknowledge()` (a click on the
 * overlay's "Continue" button). There is deliberately NO timer: while the macOS capture toolbar
 * or a region selection is open the page receives no clicks, so the content can't reappear
 * underneath it (waiting a few seconds used to defeat the shield).
 */
export function installBlurShield(onChange: (reason: ShieldReason | null) => void,
  onScreenshot: () => void): BlurShield {
  const ac = new AbortController()
  const { signal } = ac
  let capturePending = false

  const pauseVideos = () => document.querySelectorAll('video').forEach((v) => { if (!v.paused) v.pause() })
  const show = (reason: ShieldReason) => { pauseVideos(); onChange(reason) }
  const restoreIfVisible = () => {
    if (capturePending) return
    if (!document.hidden && document.hasFocus()) onChange(null)
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) show(capturePending ? 'screenshot' : 'hidden')
    else restoreIfVisible()
  }, { signal })

  window.addEventListener('blur', () => {
    // Clicking into an embedded player (YouTube / Vimeo iframe) also blurs the window: allow it.
    if (document.activeElement?.tagName === 'IFRAME') return
    show(capturePending ? 'screenshot' : 'blur')
  }, { signal })
  window.addEventListener('focus', restoreIfVisible, { signal })

  const capture = () => {
    if (!capturePending) onScreenshot()
    capturePending = true
    show('screenshot')
  }
  window.addEventListener('keydown', (e) => { if (isCaptureShortcut(e)) capture() }, { signal, capture: true })
  window.addEventListener('keyup', (e) => {
    if (e.key !== 'PrintScreen') return
    capture()
    // PrintScreen copies the screen to the clipboard: overwrite it (best effort, needs focus).
    navigator.clipboard?.writeText(' ').catch(() => { /* not permitted */ })
  }, { signal, capture: true })

  return {
    uninstall: () => ac.abort(),
    acknowledge: () => { capturePending = false; restoreIfVisible() },
  }
}

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { AuthGuard } from '@/components/auth/AuthGuard'
import { baseApi } from '@/services/baseApi'
import { store } from '@/store'
import { UiVersionContext } from '@/lib/uiVersion'
import LecturePage from '@/pages/dashboard/LecturePage'
import { LanguageToggle } from './LanguageToggle'

/* The real page, guard, store and switch; only the server is a stand-in. A switch must bring the server's words in the
   new language and leave a running player alone, for every source. */

vi.mock('@/components/dashboard/DashboardLayout', () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock('@/lib/authSession', async (original) => ({ ...(await original<object>()), hasSession: () => true }))

// The YouTube player is a stand-in that counts: a player rebuilt inside the same box must not pass.
const youtube = vi.hoisted(() => ({ made: 0, destroyed: 0 }))
vi.mock('@/components/video/engines', async (original) => ({
  ...(await original<object>()),
  youtubeEngine: (host: HTMLElement) => {
    youtube.made += 1
    const frame = host.appendChild(document.createElement('iframe'))
    const nothing = () => {}
    return { play: nothing, pause: nothing, seek: nothing, setVolume: nothing, setMuted: nothing, setRate: nothing, setLevel: nothing,
      destroy: () => { youtube.destroyed += 1; frame.remove() } }
  },
}))

let asked: string[] = []
let revoked = false
function server(video: () => object, features: string[]) {
  asked = []
  revoked = false
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname
    const lang = request.headers.get('Accept-Language')
    asked.push(`${lang} ${path}`)
    if (revoked && path.endsWith('/lectures/7/')) return new Response(JSON.stringify({ detail: 'x' }), { status: 403, headers: { 'content-type': 'application/json' } })
    const body: unknown = path === '/api/auth/me/' ? { id: 1, user_type: 'STUDENT', is_approved: true, full_name: 'Fixture', phone_number: '01000000001' }
      : path === '/api/features/' ? features
      : path.endsWith('/vstream/') ? { status: 'READY', embed_url: 'https://player.test/player/v1?token=a', expires_in: 900 }
      : path.endsWith('/lectures/7/') ? { id: 7, title: `Lecture ${lang}`, description: '', duration: 1, video: video() }
      : /chapters|checkpoints/.test(path) ? [] : { id: 3, title: 'Course', modules: [], items: [] }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
}

describe('a language switch on the lecture page', () => {
  afterEach(async () => { cleanup(); vi.unstubAllGlobals(); store.dispatch(baseApi.util.resetApiState()); await i18n.changeLanguage('ar') })

  let n = 0
  const base = { provider: 'OTHER', external_id: '', url: null, hls: null }
  const sources = {
    VSTREAM: () => ({ ...base, source: 'VSTREAM', provider: 'VSTREAM' }),
    UPLOAD: () => ({ ...base, source: 'UPLOAD', url: `https://media.test/a.mp4?token=${(n += 1)}` }),
    EXTERNAL: () => ({ ...base, source: 'EXTERNAL', provider: 'YOUTUBE', external_id: 'abcdefghijk' }),
  }
  it.each(['VSTREAM', 'UPLOAD', 'EXTERNAL'].flatMap((s) => [[s, 'v1'], [s, 'v2']]) as [keyof typeof sources, 'v1' | 'v2'][])(
    '%s, %s: the same player, the new words', async (source, version) => {
      vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
      const load = vi.mocked(HTMLMediaElement.prototype.load)
      server(sources[source], ['vstream_video', 'lecture_chapters'])
      Object.assign(youtube, { made: 0, destroyed: 0 })
      await i18n.changeLanguage('ar')
      const { container } = render(
        <Provider store={store}>
          <UiVersionContext.Provider value={version}>
            <LanguageToggle />
            <MemoryRouter initialEntries={['/courses/3/lectures/7']}>
              <Routes><Route path="/courses/:courseId/lectures/:lectureId" element={<AuthGuard><LecturePage /></AuthGuard>} /></Routes>
            </MemoryRouter>
          </UiVersionContext.Provider>
        </Provider>,
      )
      await screen.findByRole('heading', { level: 1, name: 'Lecture ar' })
      const player = () => container.querySelector(source === 'UPLOAD' ? 'video' : 'iframe')
      await waitFor(() => expect(player()).not.toBeNull())
      const before = player()
      const src = before!.getAttribute('src')
      const loads = load.mock.calls.length
      await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: i18n.t('common.switchLanguage') })[0]) })
      await screen.findByRole('heading', { level: 1, name: 'Lecture en' })
      expect(player()).toBe(before)
      expect(player()!.getAttribute('src')).toBe(src)
      expect(load.mock.calls.length).toBe(loads)
      expect(asked.filter((a) => a.endsWith('/vstream/')).length).toBeLessThanOrEqual(1)
      expect(asked).toContain('en /api/auth/me/')
      expect(youtube).toEqual({ made: source === 'EXTERNAL' ? 1 : 0, destroyed: 0 })
    })

  it.each(['v1', 'v2'] as const)('%s: a lecture that is refused by then leaves no player behind', async (version) => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    server(sources.UPLOAD, ['lecture_chapters'])
    await i18n.changeLanguage('ar')
    const { container } = render(
      <Provider store={store}>
        <UiVersionContext.Provider value={version}>
          <LanguageToggle />
          <MemoryRouter initialEntries={['/courses/3/lectures/7']}>
            <Routes><Route path="/courses/:courseId/lectures/:lectureId" element={<AuthGuard><LecturePage /></AuthGuard>} /></Routes>
          </MemoryRouter>
        </UiVersionContext.Provider>
      </Provider>,
    )
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull())
    revoked = true
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: i18n.t('common.switchLanguage') })[0]) })
    await waitFor(() => expect(container.querySelector('video')).toBeNull())
    await waitFor(() => expect(asked.filter((a) => a === 'en /api/courses/3/lectures/7/').length).toBeGreaterThan(1))
    expect(container.querySelector('video')).toBeNull()
  })
})

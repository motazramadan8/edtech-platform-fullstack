import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { AuthGuard } from '@/components/auth/AuthGuard'
import { baseApi } from '@/services/baseApi'
import { coursesApi } from '@/services/coursesApi'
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
let failing: number | null = null   // the status every repeated request gets (0: no network)
let hold: Promise<void> | null = null  // the first lecture answer waits for this
function server(video: () => object, features: string[]) {
  asked = []
  revoked = false
  failing = null
  hold = null
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname
    const lang = request.headers.get('Accept-Language')
    asked.push(`${lang} ${path}`)
    if (failing === 0) throw new TypeError('Failed to fetch')
    if (failing) return new Response('{}', { status: failing, headers: { 'content-type': 'application/json' } })
    if (hold && lang === 'ar' && path.endsWith('/lectures/7/')) await hold
    if (revoked && lang === 'en' && path.endsWith('/lectures/7/')) return new Response(JSON.stringify({ detail: 'x' }), { status: 403, headers: { 'content-type': 'application/json' } })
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

  function page(version: 'v1' | 'v2') {
    return render(
      <Provider store={store}>
        <UiVersionContext.Provider value={version}>
          <LanguageToggle />
          <MemoryRouter initialEntries={['/courses/3/lectures/7']}>
            <Routes><Route path="/courses/:courseId/lectures/:lectureId" element={<AuthGuard><LecturePage /></AuthGuard>} /></Routes>
          </MemoryRouter>
        </UiVersionContext.Provider>
      </Provider>,
    ).container
  }
  const press = () => act(async () => { fireEvent.click(screen.getAllByRole('button', { name: i18n.t('common.switchLanguage') })[0]) })

  it.each([['v1', 500], ['v2', 500], ['v1', 429], ['v2', 429], ['v1', 0], ['v2', 0]] as const)(
    '%s: a repeated request that fails (%i) leaves the page as it was', async (version, status) => {
      vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
      server(sources.UPLOAD, ['lecture_chapters'])
      await i18n.changeLanguage('ar')
      const container = page(version)
      await waitFor(() => expect(container.querySelector('video')).not.toBeNull())
      const before = container.querySelector('video')
      failing = status
      await press()
      await waitFor(() => expect(asked).toContain('en /api/courses/3/lectures/7/'))
      await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
      expect(screen.queryByText(i18n.t('lecture.notFound'))).toBeNull()
      expect(container.querySelector('video')).toBe(before)
      expect(screen.getByRole('heading', { level: 1, name: 'Lecture ar' })).toBeTruthy()
    })

  it.each(['v1', 'v2'] as const)('%s: refused on the repeat of a first request that was still running: no player stays', async (version) => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    server(sources.UPLOAD, ['lecture_chapters'])
    let release = () => {}
    hold = new Promise((r) => { release = r })
    revoked = true
    await i18n.changeLanguage('ar')
    const container = page(version)
    await waitFor(() => expect(asked).toContain('ar /api/courses/3/lectures/7/'))
    await press()
    await act(async () => { release() })
    await waitFor(() => expect(asked.filter((a) => a === 'en /api/courses/3/lectures/7/').length).toBeGreaterThan(1))
    await waitFor(() => expect(container.querySelector('video')).toBeNull())
  })

  it.each([['v1', 500], ['v2', 500], ['v1', 0], ['v2', 0]] as const)(
    '%s: a refusal that is already shown is not taken back by a repeat that fails (%i)', async (version, status) => {
      vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
      server(sources.UPLOAD, ['lecture_chapters'])
      await i18n.changeLanguage('en')
      const container = page(version)
      await waitFor(() => expect(container.querySelector('video')).not.toBeNull())
      revoked = true
      const lecture = () => Object.values(store.getState().api.queries).find((q) => q?.endpointName === 'getLecture')
      await act(async () => { await store.dispatch(coursesApi.endpoints.getLecture.initiate({ courseId: 3, lectureId: 7 }, { forceRefetch: true, subscribe: false })) })
      expect(lecture()!.status).toBe('rejected')
      failing = status
      await press()
      await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
      expect(lecture()!.status).toBe('rejected')
    })

  it('two quick switches: the second one asks too, and its refusal counts, also as an HTML page', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    server(sources.UPLOAD, ['lecture_chapters'])
    await i18n.changeLanguage('ar')
    const container = page('v1')
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull())
    const answer = globalThis.fetch as unknown as (r: Request) => Promise<Response>
    let repeats = 0
    vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
      if (!new URL(request.url).pathname.endsWith('/lectures/7/')) return answer(request)
      repeats += 1
      return repeats === 1 ? new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } })
        : new Response('<html>no</html>', { status: 403, headers: { 'content-type': 'text/html' } })
    }))
    await press()
    await press()
    await waitFor(() => expect(container.querySelector('video')).toBeNull())
    expect(repeats).toBeGreaterThan(1)
  })

  it('what the page wrote while a repeat was running stays when that repeat fails', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    server(sources.UPLOAD, ['lecture_chapters'])
    await i18n.changeLanguage('ar')
    const container = page('v1')
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull())
    const answer = globalThis.fetch as unknown as (r: Request) => Promise<Response>
    let fail = () => {}
    const failed = new Promise<void>((r) => { fail = r })
    vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
      if (!new URL(request.url).pathname.endsWith('/lectures/7/')) return answer(request)
      await failed
      return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } })
    }))
    await press()
    act(() => { store.dispatch(coursesApi.util.updateQueryData('getLecture', { courseId: 3, lectureId: 7 }, (draft) => { draft.title = 'Written meanwhile' })) })
    await act(async () => { fail(); await new Promise((r) => setTimeout(r, 50)) })
    expect(screen.getByRole('heading', { level: 1, name: 'Written meanwhile' })).toBeTruthy()
    expect(screen.queryByText(i18n.t('lecture.notFound'))).toBeNull()
  })
})

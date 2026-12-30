/**
 * Redesign invariants (docs/design/redesign.md §4.6): what the redesign may never change, locked as explicit
 * lists. A redesign PR that changes one of these lists must say so in its description (§4.6); only additions
 * are allowed, except in the cleanup PR.
 *   1. every route: path and its guards, in order
 *   2. every feature / flag check, as (file, check, key): a new screen that drops a check fails even while the
 *      old screen still has it
 *   3. the watermark: content, density, behaviour, and where lectures and exams render it
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '..')
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8')
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name)
    return statSync(p).isDirectory() ? files(p) : [p]
  })
}

/** Every route of router/index.tsx as "path: Wrapper prop=value > … > Page". */
function routes(source: string): string[] {
  return source.split(/<Route(?=\s)/).slice(1).map((chunk) => {
    const body = chunk.split(/\/>\s*(?=<Route|<\/Routes>)/)[0]
    const pathMatch = /path="([^"]+)"/.exec(body)
    const element = /element=\{([\s\S]*)\}/.exec(body)?.[1] ?? ''
    const tags = [...element.matchAll(/<([A-Z][A-Za-z]*)((?:\s+[a-z]+="[^"]*")*)\s*\/?>/g)].map(
      ([, tag, props]) => (tag + props.replace(/\s+/g, ' ')).trim(),
    )
    return `${pathMatch?.[1] ?? '?'}: ${tags.join(' > ')}`
  })
}

describe('routes and guards (router/index.tsx)', () => {
  const source = read('router/index.tsx')

  it('every route keeps its path and guards', () => {
    expect(routes(source)).toEqual([
      '/: LandingPage',
      '/login: PendingGuard > Login',
      '/register: PendingGuard > Register',
      '/pending-approval: PendingApproval',
      '/terms: TermsAndConditions',
      '/return-policy: ReturnPolicy',
      '/privacy: PrivacyPolicy',
      '/dashboard: AuthGuard > Dashboard',
      '/results: AuthGuard > ResultsPage',
      '/courses: AuthGuard > CoursesPage',
      '/courses/:courseId: AuthGuard > CourseDetail',
      '/courses/:courseId/modules/:moduleId: AuthGuard > ModuleDetail',
      '/courses/:courseId/lectures/:lectureId: AuthGuard > LecturePage',
      '/courses/:courseId/documents/:documentId: AuthGuard > DocumentPage',
      '/courses/:courseId/assessments/:assessmentId: AuthGuard > FeatureRoute feature="exams" > AssessmentPage',
      '/cart: FlagRoute flag="cart" > AuthGuard > FeatureRoute feature="online_sales" > CartPage',
      '/checkout: AuthGuard > FeatureRoute feature="online_sales" > CheckoutPage',
      '/orders: AuthGuard > FeatureRoute feature="online_sales" > OrdersPage',
      // AI Speaking Reviewer: the student's My usage page (v2 only; the endpoint answers 404 when the teacher hides it)
      '/my-usage: AuthGuard > FeatureRoute feature="ai_speaking" > MyUsagePage',
      '/account: AuthGuard > AccountPage',
      '/parent-dashboard: FlagRoute flag="parent_dashboard" > ParentGuard > ParentDashboard',
      '*: PageNotFound',
    ])
  })

  it('the app-wide guards stay mounted above every route, unconditionally', () => {
    // Comments (including JSX {/* … */}) are removed first, and each guard must stand alone on its line: a
    // commented-out guard or a conditional one ({cond && <Guard />}) fails.
    const code = stripComments(source)
    const top = code.slice(code.indexOf('<BrowserRouter>'), code.indexOf('<Routes>'))
    // SuspensionGate (service paused, P2-3): every route but the legal pages shows the paused page while paused
    for (const guard of ['<DevtoolsGuard />', '<ContentProtectionGuard />', '<TrackerBridge />', '<UiVersionProvider>', '<SuspensionGate>']) {
      expect(top).toMatch(new RegExp(`^\\s*${guard.replace(/[/]/g, '\\/')}\\s*$`, 'm'))
    }
  })
})

describe('feature and flag checks, per file', () => {
  // menu entries count too: a nav item's feature field (flags PR 5)
  const CHECK = /\b(useFlag|useFeature|useFeatureState|useModuleState|useModuleOn|isFeatureEnabled)\(\s*['"]([a-z_0-9]+)['"]|<(FeatureGate|FeatureRoute|FlagRoute)\s+(?:feature|flag)=["']([a-z_0-9]+)["']|\bfeature:\s*['"]([a-z_0-9]+)['"]/g

  it('every check keeps its key, its place and its count (" ×N" when a file has it N > 1 times)', () => {
    const found = new Map<string, number>()
    for (const file of files(SRC)) {
      if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file) || /\.gen\.ts$/.test(file)) continue
      const code = stripComments(readFileSync(file, 'utf8'))
      for (const m of code.matchAll(CHECK)) {
        const [kind, key] = m[1] ? [m[1], m[2]] : m[3] ? [m[3], m[4]] : ['menu', m[5]]
        const id = `${path.relative(SRC, file)} ${kind} ${key}`
        found.set(id, (found.get(id) ?? 0) + 1)
      }
    }
    expect([...found].map(([id, n]) => (n > 1 ? `${id} ×${n}` : id)).sort()).toEqual([
      'components/ContentProtectionGuard.tsx useFlag content_protection',
      'components/DevtoolsGuard.tsx useFlag block_devtools',
      // flags PR 7: the tracker starts only with the student_tracking module: its key and its behavior_tracking
      // sub-switch flag (§2.3, useModuleOn)
      'components/TrackerBridge.tsx useModuleOn student_tracking',
      'components/auth/steps/EducationTypeStep.tsx useFlag registration_track_adult',
      'components/auth/steps/EducationTypeStep.tsx useFlag registration_track_ig',
      'components/auth/steps/EducationTypeStep.tsx useFlag registration_track_school',
      // flags PR 6: buying (course card, purchase panel), the header cart icon and the Orders menu entry follow
      // online_sales; the `cart` flag stays a sub-switch beside it
      'components/dashboard/CourseCard.tsx useFeature online_sales',
      'components/dashboard/DashboardHeader.tsx useFeature online_sales',
      'components/dashboard/DashboardHeader.tsx useFlag cart',
      'components/dashboard/DashboardSidebar.tsx menu online_sales',
      'components/dashboard/PurchasePanel.tsx useFeature online_sales',
      'components/dashboard/PurchasePanel.tsx useFlag cart',
      'components/dashboard/UnsentExams.tsx useModuleOn exams',
      // flags PR 5 + the board's exams entry (main, #113): it opens the exam list of /results, hidden while exams is OFF
      'components/dashboard/v2/SideNavV2.tsx menu exams',
      'components/dashboard/v2/SideNavV2.tsx menu online_sales',
      'components/dashboard/v2/SpeakingNavEntry.tsx useFeature ai_speaking',
      'components/dashboard/v2/TopBarV2.tsx useFeature online_sales',
      // ui_v2 top bar: the same cart check as DashboardHeader (added with the redesign foundation)
      'components/dashboard/v2/TopBarV2.tsx useFlag cart',
      // AI Speaking Reviewer (student): the menu entry's gate and the Speaking question card; nothing renders and no
      // request is made while the feature is off
      'pages/auth/Login.tsx useFlag parent_dashboard',
      // ui_v2 auth screens: the same parent-portal check as Login and the same three track checks as
      // EducationTypeStep (added with the auth redesign)
      'pages/auth/v2/EducationTypeStepV2.tsx useFlag registration_track_adult',
      'pages/auth/v2/EducationTypeStepV2.tsx useFlag registration_track_ig',
      'pages/auth/v2/EducationTypeStepV2.tsx useFlag registration_track_school',
      'pages/auth/v2/LoginV2.tsx useFlag parent_dashboard',
      'pages/dashboard/CheckoutPage.tsx useFlag cart',
      'pages/dashboard/LecturePage.tsx useFeature interactive_questions',
      'pages/dashboard/LecturePage.tsx useFeature lecture_chapters',
      'pages/dashboard/ResultsPage.tsx FeatureGate interactive_questions',
      // flags PR 5: only the exam part of /results follows the exams key
      'pages/dashboard/ResultsPage.tsx useFeatureState exams',
      'pages/dashboard/v2/CourseCardV2.tsx useFeature online_sales',
      // ui_v2 lecture page: the same two feature checks as LecturePage (added with the lecture redesign)
      'pages/dashboard/v2/LecturePageV2.tsx useFeature interactive_questions',
      'pages/dashboard/v2/LecturePageV2.tsx useFeature lecture_chapters',
      // ui_v2 course page: the same cart check as PurchasePanel (added with the redesigned course page)
      'pages/dashboard/v2/PurchasePanelV2.tsx useFeature online_sales',
      'pages/dashboard/v2/PurchasePanelV2.tsx useFlag cart',
      // ui_v2 results page: the same interactive-questions gate as ResultsPage (added with the results redesign)
      'pages/dashboard/v2/ResultsPageV2.tsx FeatureGate interactive_questions',
      'pages/dashboard/v2/ResultsPageV2.tsx useFeatureState exams',
      // ui_v2 checkout: the same cart check as CheckoutPage (added with the shop redesign)
      'pages/dashboard/v2/shop/CheckoutPageV2.tsx useFlag cart',
      'pages/dashboard/v2/speaking/SpeakingQuestionV2.tsx useFeature ai_speaking',
      'pages/landing/LandingPage.tsx useFlag landing_new_year_promo',
      'router/index.tsx FeatureRoute ai_speaking',
      // flags PR 5: the assessment page
      'router/index.tsx FeatureRoute exams',
      // flags PR 6: /cart, /checkout and /orders
      'router/index.tsx FeatureRoute online_sales ×3',
      'router/index.tsx FlagRoute cart',
      'router/index.tsx FlagRoute parent_dashboard',
    ])
  })

  it('ui_v2 is read in exactly one place (the switch above the shell)', () => {
    const readers = files(SRC)
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !/\.gen\.ts$/.test(f))
      .filter((f) => /['"]ui_v2['"]/.test(stripComments(readFileSync(f, 'utf8'))))
      .map((f) => path.relative(SRC, f))
    expect(readers).toEqual(['lib/uiVersion.ts'])
  })

  it('the redesigned lecture page reads exactly the same feature and flag keys as the current one', () => {
    const keys = (rel: string) =>
      [...stripComments(read(rel)).matchAll(CHECK)].map((m) => `${m[1] ?? m[3]} ${m[2] ?? m[4]}`).sort()
    expect(keys('pages/dashboard/v2/LecturePageV2.tsx')).toEqual(keys('pages/dashboard/LecturePage.tsx'))
    expect(keys('pages/dashboard/v2/LecturePageV2.tsx')).toEqual(['useFeature interactive_questions', 'useFeature lecture_chapters'])
  })

  it('the redesigned results page reads exactly the same feature and flag keys as the current one', () => {
    const keys = (...rels: string[]) =>
      rels.flatMap((rel) => [...stripComments(read(rel)).matchAll(CHECK)].map((m) => `${m[1] ?? m[3]} ${m[2] ?? m[4]}`)).sort()
    expect(keys('pages/dashboard/v2/ResultsPageV2.tsx', 'pages/dashboard/v2/ResultsPartsV2.tsx', 'pages/dashboard/v2/InteractiveResultsV2.tsx'))
      .toEqual(keys('pages/dashboard/ResultsPage.tsx', 'components/results/ResultsShared.tsx', 'components/interactive/InteractiveResultsSection.tsx'))
    expect(keys('pages/dashboard/v2/ResultsPageV2.tsx')).toEqual(['FeatureGate interactive_questions', 'useFeatureState exams'])
  })

  it('the redesigned account and parent home read exactly the same feature and flag keys as the current ones (none)', () => {
    const keys = (...rels: string[]) =>
      rels.flatMap((rel) => [...stripComments(read(rel)).matchAll(CHECK)].map((m) => `${m[1] ?? m[3]} ${m[2] ?? m[4]}`)).sort()
    expect(keys('pages/dashboard/v2/AccountPageV2.tsx', 'hooks/useChangePasswordForm.ts')).toEqual(keys('pages/dashboard/AccountPage.tsx'))
    expect(keys('pages/dashboard/v2/ParentDashboardV2.tsx', 'pages/dashboard/v2/ResultsPartsV2.tsx'))
      .toEqual(keys('pages/dashboard/ParentDashboard.tsx', 'components/results/ResultsShared.tsx'))
    expect(keys('pages/dashboard/v2/ParentDashboardV2.tsx')).toEqual([])
  })

  it('the redesigned cart, checkout and orders read exactly the same feature and flag keys as the current ones', () => {
    const keys = (rel: string) =>
      [...stripComments(read(rel)).matchAll(CHECK)].map((m) => `${m[1] ?? m[3]} ${m[2] ?? m[4]}`).sort()
    for (const [v2, v1] of [
      ['pages/dashboard/v2/shop/CartPageV2.tsx', 'pages/dashboard/CartPage.tsx'],
      ['pages/dashboard/v2/shop/CheckoutPageV2.tsx', 'pages/dashboard/CheckoutPage.tsx'],
      ['pages/dashboard/v2/shop/OrdersPageV2.tsx', 'pages/dashboard/OrdersPage.tsx'],
      ['pages/dashboard/v2/shop/PaymentProofV2.tsx', 'components/orders/PaymentProof.tsx'],
    ]) expect(keys(v2)).toEqual(keys(v1))
    expect(keys('pages/dashboard/v2/shop/CheckoutPageV2.tsx')).toEqual(['useFlag cart'])
  })
})

describe('ui_v2 screens outside the signed-in shell read the same keys as the screens they replace', () => {
  const CHECK = /\b(useFlag|useFeature|useFeatureState|isFeatureEnabled)\(\s*['"]([a-z_0-9]+)['"]|<(FeatureGate|FeatureRoute|FlagRoute)\s+(?:feature|flag)=["']([a-z_0-9]+)["']/g
  const keys = (...rels: string[]) =>
    rels.flatMap((rel) => [...stripComments(read(rel)).matchAll(CHECK)].map((m) => `${m[1] ?? m[3]} ${m[2] ?? m[4]}`)).sort()

  it('sign-in: the parent-portal flag', () => {
    expect(keys('pages/auth/v2/LoginV2.tsx', 'pages/auth/v2/AuthFrameV2.tsx')).toEqual(keys('pages/auth/Login.tsx'))
    expect(keys('pages/auth/v2/LoginV2.tsx')).toEqual(['useFlag parent_dashboard'])
  })

  it('register: the three registration tracks, and every form step is the current component', () => {
    expect(keys('pages/auth/v2/RegisterV2.tsx', 'pages/auth/v2/EducationTypeStepV2.tsx'))
      .toEqual(keys('pages/auth/Register.tsx', 'components/auth/steps/EducationTypeStep.tsx'))
    expect(keys('pages/auth/v2/EducationTypeStepV2.tsx'))
      .toEqual(['useFlag registration_track_adult', 'useFlag registration_track_ig', 'useFlag registration_track_school'])
    const steps = (rel: string) => [...read(rel).matchAll(/<([A-Z]\w*Step)\b/g)].map((m) => m[1]).filter((s) => s !== 'EducationTypeStep')
    expect(steps('pages/auth/v2/RegisterV2.tsx').filter((s) => s !== 'EducationTypeStepV2')).toEqual(steps('pages/auth/Register.tsx'))
  })

  it('pending approval, 404 and the legal pages: no checks, as today', () => {
    expect(keys('pages/auth/v2/PendingApprovalV2.tsx', 'hooks/usePendingApproval.ts')).toEqual(keys('pages/auth/PendingApproval.tsx'))
    expect(keys('pages/layout/v2/PageNotFoundV2.tsx')).toEqual(keys('pages/layout/PageNotFound.tsx'))
    expect(keys('pages/legal/v2/LegalLayoutV2.tsx')).toEqual(keys('pages/legal/LegalLayout.tsx'))
  })
})

describe('watermark (docs/design/redesign.md §4.1)', () => {
  it('the text: student name · phone · date', () => {
    const lib = read('lib/watermark.ts')
    expect(lib).toContain("if (!me?.phone_number) return ''")
    expect(lib).toContain("return [me.display_name, me.phone_number, date].filter(Boolean).join(' · ')")
  })

  it('density, look and tamper check are unchanged', () => {
    const wm = stripComments(read('components/video/Watermark.tsx'))
    for (const s of [
      'intervalMs = 3500',
      'Array.from({ length: fixed ? 36 : 24 })',
      // the current layer (ui_v2 off): the same class string as before; only its `className={` prefix moved,
      // because the ui_v2 variant now sits beside it
      ": `${fixed ? 'fixed' : 'absolute'} inset-0 z-30 overflow-hidden pointer-events-none select-none`}",
      // the ui_v2 layering (§4.1): the same layer, only the z-index differs; the exam layer goes into body
      "? `${fixed ? 'fixed' : 'absolute'} inset-0 ${fixed ? RAISED_EXAM_Z : RAISED_LECTURE_Z} overflow-hidden pointer-events-none select-none`",
      "const RAISED_LECTURE_Z = 'z-50'",
      "const RAISED_EXAM_Z = 'z-[9000]'",
      'return raised && fixed ? createPortal(layer, document.body) : layer',
      'dir="ltr"',
      'aria-hidden',
      'onCopy={(e) => e.preventDefault()}',
      'absolute -inset-1/4 grid grid-cols-3 content-around -rotate-[18deg] opacity-[0.16]',
      "text-center text-xs md:text-sm font-bold text-white whitespace-nowrap py-5",
      "textShadow: '0 0 2px rgba(0,0,0,0.9)'",
      'absolute rounded-md px-2 py-1 text-sm md:text-base font-bold tracking-wider text-white/60 whitespace-nowrap',
      'opacity: 0.75',
      "textShadow: '0 0 3px rgba(0,0,0,0.85), 0 0 1px rgba(0,0,0,0.9)'",
      "background: 'rgba(0,0,0,0.12)'",
      // the same random draw; only an exam on a phone moves it off the title and timer (watermarkPlacement.ts)
      'const x = 4 + Math.random() * 72',
      'const y = 6 + Math.random() * 80',
      'y: fixed ? clearTop(y, markRef.current?.offsetHeight ?? 0, window.innerHeight, clearZones()) : y',
      "if (!el || !el.isConnected) return tamperRef.current?.()",
      "if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.15) {",
      '}, 1000)',
    ]) expect(wm).toContain(s)
  })

  it('the lecture page plays its video only through ProtectedPlayer, with the student watermark', () => {
    const page = stripComments(read('pages/dashboard/LecturePage.tsx'))
    expect(page).toContain("import { ProtectedPlayer } from '@/components/video/ProtectedPlayer'")
    expect(page).toContain('<ProtectedPlayer key={lecture.id} video={lecture.video} watermark={watermarkText(me)} />')
    expect(page).not.toMatch(/<(video|iframe)\b/)
  })

  it('exams: nothing starts before the server config answers', () => {
    const exam = stripComments(read('pages/dashboard/AssessmentPage.tsx'))
    expect(exam).toContain('const configReady = useUiVersion() !== "loading";')
    expect(exam).toContain('if (!configReady) return;')
    expect(exam).toContain('phase === "active" && configReady,')
  })

  it('lectures: inside the player wrapper, the element every fullscreen path uses; tamper pauses', () => {
    const player = stripComments(read('components/video/ProtectedPlayer.tsx'))
    expect(player).toContain('<MovingWatermark text={watermark} onTamper={onTamper} />')
    expect(player).toContain('if (el.requestFullscreen) await el.requestFullscreen().catch(() => setPseudoFull(true))')
    expect(player).toContain('else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen()')
    expect(player).toContain("pseudoFull ? 'fixed left-0 top-0 z-[100] h-[100dvh] w-screen rounded-none'")
  })

  it('exams: fixed over the viewport, 4.5 s interval', () => {
    const exam = stripComments(read('pages/dashboard/AssessmentPage.tsx'))
    expect(exam).toContain('<MovingWatermark fixed text={watermarkText(me)} intervalMs={4500} />')
    // ui_v2: the same layer, rendered at the top level of the page (§4.1)
    expect(exam).toContain('<MovingWatermark fixed raised text={watermarkText(me)} intervalMs={4500} />')
  })

  it('ui_v2 lectures: the redesigned page plays only through ProtectedPlayer, watermark raised inside the player', () => {
    const page = stripComments(read('pages/dashboard/v2/LecturePageV2.tsx'))
    expect(page).toContain("import { ProtectedPlayer } from '@/components/video/ProtectedPlayer'")
    expect(page).toContain('<ProtectedPlayer key={lecture.id} video={lecture.video} watermark={watermarkText(me)} raisedWatermark />')
    expect(page).toMatch(/<InteractiveLecturePlayer[^>]*watermark=\{watermarkText\(me\)\}[^>]*\bv2\s*\/>/)
    expect(page).not.toMatch(/<(video|iframe)\b/)
    const player = stripComments(read('components/video/ProtectedPlayer.tsx'))
    expect(player).toContain('<MovingWatermark raised text={watermark} onTamper={onTamper} />')
    expect(stripComments(read('components/interactive/InteractiveLecturePlayer.tsx'))).toContain('raisedWatermark={v2}')
    // the switch: the current page for v1 and while loading, the redesign only for v2
    expect(stripComments(read('pages/dashboard/LecturePage.tsx')))
      .toContain("return useUiVersion() === 'v2' ? <LecturePageV2 /> : <LecturePageV1 />")
  })
})

// The student journey end to end, on a throwaway local stack started by run.sh (README.md):
// register -> staff approve -> buy the course (manual payment + proof) -> staff accepts -> HLS lecture plays ->
// in-video question answered -> exam taken -> the parent sees the result.
// Student and parent steps go through the student app in Chrome. Registration goes through the same public API the
// form posts to (the form's own steps are unit-tested in frontend/), and the two staff steps through the staff API.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const API = process.env.E2E_API!
type Seed = {
  course_id: number; lecture_id: number; exam_id: number
  checkpoint: { id: number; at_seconds: number; prompt: string; correct: string }
  exam: { prompt: string; correct: string }[]
}
const seed: Seed = JSON.parse(readFileSync(process.env.E2E_SEED!, 'utf8'))
const staffPassword = readFileSync(process.env.DEMO_PASSWORD_FILE!, 'utf8').trim()
const OWNER = '01000005001' // seed_demo's Owner

// The app's own Arabic strings, so a copy change cannot silently pass or break the smoke.
const ar = JSON.parse(readFileSync(new URL('../frontend/src/i18n/locales/ar.json', import.meta.url), 'utf8'))
function t(key: string, vars: Record<string, string> = {}): string {
  const s = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], ar)
  if (typeof s !== 'string') throw new Error(`no string ${key}`)
  return s.replace(/\{\{(\w+)\}\}/g, (_, v: string) => vars[v] ?? '')
}
const prefix = (key: string) => t(key).split('{{')[0].trim()

const n = String(Date.now()).slice(-6)
const student = { phone: `0100${n}1`.slice(0, 11), password: `E2e-smoke-${n}!Kx` }
const father = `0101${n}2`.slice(0, 11)
const mother = `0102${n}3`.slice(0, 11)
// 1x1 PNG for the two registration documents
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

async function staffToken(api: APIRequestContext): Promise<string> {
  const r = await api.post(`${API}/api/auth/login/`, { data: { phone_number: OWNER, password: staffPassword } })
  expect(r.ok(), await r.text()).toBeTruthy()
  return (await r.json()).access
}

async function login(page: Page, phone: string, password: string) {
  // a fresh sign-in: a session left from an earlier step would send /login straight on
  await page.context().clearCookies()
  await page.goto('/login')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto('/login')
  await page.locator('input[type=tel]').fill(phone)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: t('auth.login.submit') }).click()
}

test.describe.configure({ mode: 'serial' })

test('student journey: register, buy, lecture + in-video question, exam; parent sees the result', async ({ page, browser, request }) => {
  let profileId = 0
  let orderId = 0

  await test.step('register (public API, as the form posts it)', async () => {
    const first = async (path: string, pick: (r: Record<string, unknown>) => boolean = () => true) => {
      const r = await request.get(`${API}/api/settings/${path}/`)
      expect(r.ok(), path).toBeTruthy()
      const body = await r.json(); const rows = (Array.isArray(body) ? body : body.results) as Record<string, unknown>[]
      return (rows.find(pick) ?? rows[0]).id as number
    }
    const r = await request.post(`${API}/api/students/general/register/`, {
      multipart: {
        first_name: 'Smoke', second_name: 'E', third_name: 'To', last_name: 'End', age: '16', gender: 'F',
        nationality: String(await first('nationalities', (x) => x.is_local === true)),
        governorate: String(await first('governorates')), academic_grade: '2',
        education_system: String(await first('education-systems')), school_name: 'E2E school',
        personal_phone: student.phone, father_phone: father, mother_phone: mother, guardian_occupation: 'x',
        preferred_contact_day: 'sun', preferred_contact_time: String(await first('contact-time-slots')),
        password: student.password, confirm_password: student.password, accept_terms: 'true',
        birth_certificate: { name: 'b.png', mimeType: 'image/png', buffer: PNG },
        national_id_card: { name: 'n.png', mimeType: 'image/png', buffer: PNG },
      },
    })
    expect(r.status(), await r.text()).toBe(201)
    profileId = (await r.json()).id
  })

  await test.step('before approval, login lands on pending approval', async () => {
    await login(page, student.phone, student.password)
    await expect(page).toHaveURL(/\/pending-approval/)
  })

  await test.step('staff approves the student (staff API)', async () => {
    const token = await staffToken(request)
    const r = await request.post(`${API}/api/dashboard/students/${profileId}/approve/`, { headers: { Authorization: `Bearer ${token}` } })
    expect(r.ok(), await r.text()).toBeTruthy()
  })

  await test.step('buy the course: buy now, manual payment, proof uploaded', async () => {
    await login(page, student.phone, student.password)
    await expect(page).toHaveURL(/\/dashboard/)
    await page.goto(`/courses/${seed.course_id}`)
    await page.getByRole('button', { name: t('purchase.buyNow') }).click()
    await expect(page).toHaveURL(/\/checkout/)
    await page.locator('input[type=radio][value=INSTAPAY]').check({ force: true })
    const placed = page.waitForResponse((res) => res.url().includes('/api/payments/checkout/') && res.request().method() === 'POST')
    await page.getByRole('button', { name: new RegExp(prefix('checkout.confirm')) }).click()
    const order = await (await placed).json()
    orderId = order.id
    await expect(page.getByText(t('checkout.placed.title'))).toBeVisible()
    await page.locator('input[type=file]').first().setInputFiles({ name: 'proof.png', mimeType: 'image/png', buffer: PNG })
    const proof = page.waitForResponse((res) => res.url().includes(`/orders/${orderId}/proof/`))
    await page.getByRole('button', { name: t('payment.send') }).click()
    expect((await proof).ok()).toBeTruthy()
    await expect(page.getByText(t('payment.underReview'))).toBeVisible()
  })

  await test.step('staff accepts the payment (staff API): the course opens', async () => {
    const token = await staffToken(request)
    const r = await request.post(`${API}/api/dashboard/orders/${orderId}/approve/`, { headers: { Authorization: `Bearer ${token}` } })
    expect(r.ok(), await r.text()).toBeTruthy()
  })

  await test.step('HLS lecture plays; the in-video question is answered correctly', async () => {
    const hls: string[] = []
    page.on('response', (res) => { if (res.url().includes('/api/courses/hls/') && res.ok()) hls.push(res.url()) })
    await page.goto(`/courses/${seed.course_id}/lectures/${seed.lecture_id}`)
    const video = page.locator('video').first()
    await expect(video).toBeVisible()
    await video.evaluate((v: HTMLVideoElement) => { v.muted = true; return v.play() }).catch(() => {})
    const dialog = page.getByRole('dialog').filter({ hasText: seed.checkpoint.prompt })
    await expect(dialog).toBeVisible({ timeout: 60_000 })
    expect(hls.some((u) => u.includes('master.m3u8'))).toBeTruthy()
    expect(hls.some((u) => /\/key$/.test(u))).toBeTruthy() // AES-128 key fetched: encrypted segments played
    await dialog.getByRole('radio', { name: seed.checkpoint.correct }).click()
    await dialog.getByRole('button', { name: t('interactive.submit') }).click()
    await expect(dialog.getByRole('status')).toContainText(t('interactive.correct'))
  })

  await test.step('exam: start, answer every question, submit, full marks', async () => {
    await page.goto(`/courses/${seed.course_id}/assessments/${seed.exam_id}`)
    await page.getByRole('button', { name: new RegExp(prefix('quiz.start')) }).click()
    for (const [i, q] of seed.exam.entries()) {
      await expect(page.getByText(q.prompt)).toBeVisible()
      await page.getByText(q.correct, { exact: true }).click()
      if (i < seed.exam.length - 1) await page.getByRole('button', { name: new RegExp(prefix('quiz.next')) }).click()
    }
    // on the last question the button is "submit" (quiz.submitShort); with every question answered it submits at once
    const submitted = page.waitForResponse((res) => res.url().includes(`/assessments/${seed.exam_id}/submit/`))
    await page.getByRole('button', { name: t('quiz.submitShort'), exact: true }).click()
    const res = await submitted
    expect(res.ok(), await res.text()).toBeTruthy()
    const result = await res.json()
    expect(Number(result.gradable_marks)).toBeGreaterThan(0)
    expect(Number(result.marks_awarded)).toBe(Number(result.gradable_marks))
    await expect(page.getByText(t('quiz.score', { awarded: String(Number(result.marks_awarded)), total: String(Number(result.gradable_marks)) }))).toBeVisible()
  })

  await test.step('the parent (auto-created at registration) sees the exam result', async () => {
    const ctx = await browser.newContext()
    const parent = await ctx.newPage()
    await login(parent, father, father) // business rule: a parent's first password is their phone
    await expect(parent).toHaveURL(/\/parent-dashboard/)
    // the attempt as the parent API reports it, then the same attempt on the page
    const parentLogin = await request.post(`${API}/api/auth/login/`, { data: { phone_number: father, password: father } })
    const token = (await parentLogin.json()).access
    const dash = await (await request.get(`${API}/api/parent/dashboard/`, { headers: { Authorization: `Bearer ${token}` } })).json()
    const attempts: Record<string, unknown>[] = []
    const walk = (o: unknown) => {
      if (Array.isArray(o)) o.forEach(walk)
      else if (o && typeof o === 'object') {
        const r = o as Record<string, unknown>
        if ((r.assessment_id ?? r.assessment) === seed.exam_id && 'title' in r) attempts.push(r)
        Object.values(r).forEach(walk)
      }
    }
    walk(dash)
    expect(attempts.length, JSON.stringify(dash).slice(0, 600)).toBeGreaterThan(0)
    expect(Number(attempts[0].grade_pct ?? attempts[0].score_pct)).toBe(100)
    await expect(parent.getByText(String(attempts[0].title)).first()).toBeVisible()
    await ctx.close()
  })
})

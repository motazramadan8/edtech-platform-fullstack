import { defineConfig } from '@playwright/test'

// One serial journey (smoke.spec.ts); the stack is started by run.sh, never by Playwright.
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 5 * 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  outputDir: process.env.E2E_ARTIFACTS ?? 'test-results',
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_WEB,
    // system Chrome: Playwright's own Chromium has no H.264, and the lecture is H.264 HLS
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    // the lecture is started by script: no autoplay block may turn into a silent 60 s wait for the question
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'], ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) },
    locale: 'ar-EG',
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off', // recording needs Playwright's own ffmpeg download; the trace has the screencast
    actionTimeout: 20_000,
  },
})

import { defineConfig } from '@playwright/test'

// The browser part of the isolation run (tests/standalone/isolation/run.sh),
// which starts both apps itself: customer A on :3201 and B on :3202.
export default defineConfig({
  testDir: '.',
  testMatch: 'scan.spec.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  outputDir: '../../../test-results/isolation',
  use: { channel: 'chrome', locale: 'es-MX', timezoneId: 'America/Mexico_City', trace: 'retain-on-failure' },
})

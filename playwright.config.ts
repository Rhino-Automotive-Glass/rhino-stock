import { defineConfig } from '@playwright/test'

// Browser tests against the app on localhost and the local test database.
// `npm run test:e2e` loads the database first (tests/db/run.sh).
export default defineConfig({
  testDir: 'tests/e2e',
  // One database for every test, so one test at a time.
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3100',
    // The Chrome already installed on this computer: nothing to download.
    channel: 'chrome',
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'bash tests/serve.sh',
    url: 'http://localhost:3100/login',
    // Never reuse one: a server that is already running may be using production.
    reuseExistingServer: false,
    timeout: 60_000,
  },
})

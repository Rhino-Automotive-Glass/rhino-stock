import { defineConfig } from '@playwright/test'
import { testInstance } from './tests/app/instance.ts'

// Browser tests against the app on localhost and a local test database. The
// instance (tests/app/instance.ts) gives the origin and the build settings:
// STOCK_STACK_DIR (default tests/stack, http://localhost:3100) or a verified
// STOCK_TEST_TARGET. `npm run test:e2e` loads the Rhino replay first
// (tests/db/run.sh); tests/standalone/env.sh test-e2e loads a customer's.
const instance = testInstance()

export default defineConfig({
  testDir: 'tests/e2e',
  // A target runs only the read-only specs; the others rewrite the database.
  testMatch: instance.mode === 'target' ? '**/*.readonly.spec.ts' : '**/*.spec.ts',
  // One database for every test, so one test at a time.
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  outputDir: `test-results/${instance.name}`,
  use: {
    baseURL: instance.appOrigin,
    // The Chrome already installed on this computer: nothing to download.
    channel: 'chrome',
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'bash tests/serve.sh',
    url: `${instance.appOrigin}/login`,
    // Never reuse one: a server that is already running may be using production.
    reuseExistingServer: false,
    timeout: 90_000,
  },
})

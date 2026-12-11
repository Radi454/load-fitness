import { defineConfig } from '@playwright/test';

/* Run against any build: a local preview server, a Pages preview branch, or the
 * published site. LOAD_BASE_URL must end with a slash.
 *   LOAD_BASE_URL=http://localhost:8080/ npx playwright test
 * Uses the Chrome already installed on the machine (channel: 'chrome') so no
 * browser download is needed.
 */
/* The two-device sync run needs a Postgres and the sync API in front of it, which
 * only scripts/e2e-sync.mjs starts. Every other run leaves that spec out, so the
 * acceptance job can never pick up a spec it cannot run. */
const syncSpecs = process.env.LOAD_SYNC_SPECS === '1';

export default defineConfig({
  testDir: './tests',
  /* Only the Playwright specs. The unit tests next to them (npm test) are run by
     node, and loading them here made the acceptance job fail on its own suite. */
  testMatch: ['**/*.spec.ts'],
  testIgnore: syncSpecs ? [] : ['**/sync-two-device.spec.ts', '**/sync-two-device-food.spec.ts'],
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env.LOAD_BASE_URL || 'https://radi454.github.io/load-fitness/',
    channel: 'chrome',
    headless: true,
    viewport: { width: 390, height: 844 },
    /* The container this runs in cannot use Chrome's sandbox. */
    launchOptions: { args: ['--no-sandbox', '--disable-dev-shm-usage'] },
  },
});

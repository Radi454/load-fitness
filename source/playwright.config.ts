import { defineConfig } from '@playwright/test';

/* Run against any build: a local preview server, a Pages preview branch, or the
 * published site. LOAD_BASE_URL must end with a slash.
 *   LOAD_BASE_URL=http://localhost:8080/ npx playwright test
 * Uses the Chrome already installed on the machine (channel: 'chrome') so no
 * browser download is needed.
 */
export default defineConfig({
  testDir: './tests',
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

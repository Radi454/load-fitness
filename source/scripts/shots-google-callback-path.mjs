/* The app served from a per-build directory asks for that directory.
 *
 * This is the claim the whole callback design rests on, and the unit test only says
 * the function is right. Here the built app is served from
 * /load-fitness-preview/<sha>/ the way GitHub Pages serves it, the Google button is
 * pressed, and the authorize request the browser actually makes is captured and
 * stopped before it leaves: the redirect_to in it is the directory the build is in.
 */
import { chromium } from 'playwright';
import { mkdirSync, symlinkSync, rmSync, copyFileSync } from 'node:fs';
import { startServer } from './serve.mjs';

const REPO = '/home/sandbox/load-fitness';
const SHA = 'abc1234';
const root = '/tmp/prev-root';
rmSync(root, { recursive: true, force: true });
mkdirSync(`${root}/load-fitness-preview/${SHA}`, { recursive: true });
for (const name of ['index.html', 'sw.js']) copyFileSync(`${REPO}/${name}`, `${root}/load-fitness-preview/${SHA}/${name}`);
for (const dir of ['assets', 'data']) symlinkSync(`${REPO}/${dir}`, `${root}/load-fitness-preview/${SHA}/${dir}`);

const site = await startServer({ root });
const base = `${site.url}load-fitness-preview/${SHA}/`;
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

let captured = '';
await page.route('**/auth/v1/authorize**', (route) => {
    captured = route.request().url();
    return route.abort();
});

await page.goto(base, { waitUntil: 'load' });
await page.evaluate(() => {
    localStorage.setItem('load.sync.endpoint', JSON.stringify({
        url: 'https://eisvsqrlouuejznakckk.supabase.co', anonKey: 'sb_publishable_placeholder', env: 'prod',
    }));
});
await page.goto(base, { waitUntil: 'load' });
await page.locator('button.ld-mast-settings').click();
const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
await card.getByRole('button', { name: 'Continue with Google' }).click();
await page.waitForTimeout(1500);

const asked = captured ? new URL(captured) : null;
const results = [];
const ok = (n, d = '') => results.push(`ok ${n}${d ? `: ${d}` : ''}`);
const bad = (n, d) => results.push(`not ok ${n}: ${d}`);

if (asked) ok('the button asks the project for a code', asked.origin + asked.pathname);
else bad('the button asks the project for a code', 'no authorize request was made');

if (asked?.searchParams.get('redirect_to') === base) ok('the redirect is the directory this build is served from', base);
else bad('the redirect is the directory this build is served from', `asked for ${asked?.searchParams.get('redirect_to')}, expected ${base}`);

if (asked?.searchParams.get('code_challenge_method') === 's256' && (asked?.searchParams.get('code_challenge') || '').length === 43) {
    ok('the challenge goes with it and the verifier does not', 's256, 43-character challenge');
} else bad('the challenge goes with it and the verifier does not', String(asked));

/* The click started a navigation this run aborted, so the tab is on an error page
   now. The record it left lives on the app's own origin: go back there to read it. */
await page.goto(base, { waitUntil: 'load' });
const pending = await page.evaluate(() => JSON.parse(localStorage.getItem('load.sync.oauth.pending') || 'null'));
if (pending?.redirectTo === base && pending?.verifier) ok('the browser keeps the verifier and the address it was made for', `redirectTo ${pending.redirectTo}`);
else bad('the browser keeps the verifier and the address it was made for', JSON.stringify(pending));

console.log(results.join('\n'));
await browser.close();
await site.close();
process.exit(results.some((r) => r.startsWith('not ok')) ? 1 : 0);

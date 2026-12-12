/* The signedInAs helper can only pass on a signed-in card.
 *
 * It names the row by its own label ("Signed in as") and requires exactly one match.
 * This opens the same card on a device that is set up but NOT signed in, and shows
 * that the locator the helper uses finds nothing there: a card that merely renders
 * cannot answer for an account.
 */
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:8099/';
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

await page.goto(BASE, { waitUntil: 'load' });
await page.evaluate(() => {
    localStorage.setItem('load.sync.endpoint', JSON.stringify({
        url: 'https://eisvsqrlouuejznakckk.supabase.co', anonKey: 'sb_publishable_placeholder', env: 'prod',
    }));
});
await page.goto(BASE, { waitUntil: 'load' });
await page.locator('button.ld-mast-settings').click();
const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
await card.getByRole('button', { name: 'Continue with Google' }).waitFor({ state: 'visible' });

const who = card
    .locator('.ld-kv > div', { has: page.locator('span', { hasText: 'Signed in as' }) })
    .locator('b');
const count = await who.count();
const signedInText = await card.getByText('Signed in as').count();
const hasSession = await page.evaluate(() => localStorage.getItem('load.sync.session') !== null);

const results = [];
const ok = (n, d = '') => results.push(`ok ${n}${d ? `: ${d}` : ''}`);
const bad = (n, d) => results.push(`not ok ${n}: ${d}`);

if (!hasSession) ok('the device is set up and signed out', 'no session in storage');
else bad('the device is set up and signed out', 'a session was found');

if (signedInText === 0) ok('the card does not claim anyone is signed in', 'no "Signed in as"');
else bad('the card does not claim anyone is signed in', `${signedInText} matches`);

if (count === 0) ok('the helper\'s row finds nothing here, so it cannot pass on this card', '0 matches, and the helper requires 1');
else bad('the helper\'s row finds nothing here', `${count} matches`);

console.log(results.join('\n'));
await browser.close();
process.exit(results.some((r) => r.startsWith('not ok')) ? 1 : 0);

/* The deployed preview at the Google head, checked where he will actually press it.
 *
 * Four things, all against https://radi454.github.io/load-fitness-preview/<sha>/:
 *   1. the build renders at its own directory, and its worker runs there;
 *   2. a ?code= on that address is still on the address after the page loads;
 *   3. the button asks for a code to come back to THAT directory (the authorize
 *      request is captured and stopped before it leaves), so no allow-list entry is
 *      needed per build;
 *   4. the card in Arabic and English at 360 and 390, from the deployed bundle.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const SHA = process.env.SHA || 'dceedc1';
const BASE = `https://radi454.github.io/load-fitness-preview/${SHA}/`;
const OUT = '/downloads';
const PROJECT = 'https://eisvsqrlouuejznakckk.supabase.co';
mkdirSync(OUT, { recursive: true });

const results = [];
const ok = (n, d = '') => results.push(`ok ${n}${d ? `: ${d}` : ''}`);
const bad = (n, d) => results.push(`not ok ${n}: ${d}`);

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });

/* 0. a device that has never been set up, before anything is written to it: the
 *    button is there with nothing typed, there is no field to paste into, the
 *    scope of the press is on the card, and the page writes no endpoint record. */
for (const lang of ['en', 'ar']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForTimeout(2000);
    const written = await page.evaluate(() => Object.keys(localStorage).map((k) => [k, String(localStorage.getItem(k) ?? '')]));
    const leaks = written.filter(([, v]) => v.includes('supabase.co'));
    if (lang === 'en') {
        if (leaks.length === 0) ok('a fresh device writes no endpoint record', written.length ? `${written.length} key(s), none naming the project` : 'no keys at all');
        else bad('a fresh device writes no endpoint record', JSON.stringify(leaks));
    }
    await page.locator('button.ld-mast-settings').click();
    if (lang === 'ar') {
        const seg = page.locator('.ld-seg', { has: page.getByText('العربية', { exact: true }) });
        await seg.getByRole('button', { name: 'العربية' }).click();
    }
    const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: lang === 'ar' ? 'المزامنة' : 'Sync' }) });
    const google = card.getByRole('button', { name: lang === 'ar' ? 'الدخول بحساب جوجل' : 'Continue with Google' });
    await google.waitFor({ state: 'visible', timeout: 20_000 });
    if (await google.isVisible()) ok(`a fresh device shows the Google button (${lang})`, 'visible with nothing typed');
    else bad(`a fresh device shows the Google button (${lang})`, 'not visible');
    const setupFields = await card.locator('input[placeholder*="supabase.co"], input[placeholder*="eyJhbGciOi"]').count();
    if (setupFields === 0) ok(`a fresh device has no setup form to paste into (${lang})`, 'no project URL or key field');
    else bad(`a fresh device has no setup form to paste into (${lang})`, `${setupFields} setup field(s)`);
    const text = await card.innerText();
    if (!text.includes('supabase.co')) ok(`the card prints no project address (${lang})`, 'none');
    else bad(`the card prints no project address (${lang})`, text.replace(/\n/g, ' | '));
    const scope = lang === 'ar' ? text.includes('بيحوّل الجهاز') : text.includes('switches this device to your account');
    if (scope) ok(`the card says what the press does (${lang})`, 'scope line present');
    else bad(`the card says what the press does (${lang})`, text.replace(/\n/g, ' | '));
    await card.screenshot({ path: `${OUT}/deployed-fresh-${lang}-390.png` });
    await context.close();
}

/* 1-2. the build and its worker, and a code on the address. */
{
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'load' });
    const root = await page.evaluate(() => ({
        path: location.pathname,
        text: (document.getElementById('root')?.innerText || '').slice(0, 40).replace(/\n/g, ' '),
    }));
    if (root.path === new URL(BASE).pathname && root.text) ok('the deployed build renders at its own directory', root.path);
    else bad('the deployed build renders at its own directory', JSON.stringify(root));

    await page.waitForTimeout(2000);
    const sw = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => ({
        scope: new URL(r.scope).pathname,
        state: r.active ? 'active' : r.installing ? 'installing' : r.waiting ? 'waiting' : 'none',
    })));
    if (sw.some((r) => r.state !== 'none' && new URL(BASE).pathname.startsWith(r.scope))) ok('its worker is registered on that directory', JSON.stringify(sw));
    else bad('its worker is registered on that directory', JSON.stringify(sw));

    /* The code is spent on the way in, so the address must NOT still carry it: a page
       that keeps it invites a second attempt that can only fail. What has to hold is
       that the app read it and went on to render. */
    await page.goto(`${BASE}?code=deadbeef&state=probe`, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const landed = await page.evaluate(() => ({ search: location.search, text: (document.getElementById('root')?.innerText || '').slice(0, 40) }));
    if (!landed.search.includes('code=deadbeef')) ok('the code is taken off the address on the way in', landed.search === '' ? 'no query left' : landed.search);
    else bad('the code is taken off the address on the way in', JSON.stringify(landed));
    if (landed.text) ok('the app still renders with a code on the address', landed.text.replace(/\n/g, ' '));
    else bad('the app still renders with a code on the address', JSON.stringify(landed));
    await context.close();
}

/* 3. the button asks for a code to come back to this build's directory. */
{
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    let captured = '';
    await page.route('**/auth/v1/authorize**', (route) => { captured = route.request().url(); return route.abort(); });
    await page.goto(BASE, { waitUntil: 'load' });
    await page.evaluate((url) => {
        localStorage.setItem('load.sync.endpoint', JSON.stringify({ url, anonKey: 'sb_publishable_placeholder', env: 'prod' }));
    }, PROJECT);
    await page.goto(BASE, { waitUntil: 'load' });
    await page.locator('button.ld-mast-settings').click();
    const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
    await card.getByRole('button', { name: 'Continue with Google' }).click();
    await page.waitForTimeout(1500);

    const asked = captured ? new URL(captured) : null;
    if (asked) ok('the deployed button asks the project for a code', asked.origin + asked.pathname);
    else bad('the deployed button asks the project for a code', 'no authorize request');
    if (asked?.searchParams.get('redirect_to') === BASE) ok('it asks for this build directory, so no per-build allow-list entry', BASE);
    else bad('it asks for this build directory', `asked for ${asked?.searchParams.get('redirect_to')}, expected ${BASE}`);
    if (asked?.searchParams.get('code_challenge_method') === 's256') ok('with a PKCE challenge', 's256');
    else bad('with a PKCE challenge', String(asked));
    await context.close();
}

/* 4. the card in both languages, both widths, from the deployed bundle. */
const shots = [];
for (const width of [360, 390]) {
    for (const lang of ['ar', 'en']) {
        const context = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
        const page = await context.newPage();
        await page.goto(BASE, { waitUntil: 'load' });
        await page.evaluate((url) => {
            localStorage.setItem('load.sync.endpoint', JSON.stringify({ url, anonKey: 'sb_publishable_placeholder', env: 'prod' }));
        }, PROJECT);
        await page.goto(BASE, { waitUntil: 'load' });
        await page.locator('button.ld-mast-settings').click();
        const seg = page.locator('.ld-seg', { has: page.getByText(lang === 'ar' ? 'العربية' : 'English', { exact: true }) });
        await seg.getByRole('button', { name: lang === 'ar' ? 'العربية' : 'English' }).click();
        const card = page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: lang === 'ar' ? 'المزامنة' : 'Sync' }) });
        const google = card.getByRole('button', { name: lang === 'ar' ? 'الدخول بحساب جوجل' : 'Continue with Google' });
        await google.waitFor({ state: 'visible', timeout: 20_000 });
        const file = `${OUT}/deployed-google-${lang}-${width}.png`;
        await card.screenshot({ path: file });
        shots.push({ lang, width, file, text: (await card.innerText()).replace(/\n/g, ' | ').slice(0, 120) });
        await context.close();
    }
}

/* 5. a device that already holds records, pressing Google: the records are still
 *    there afterwards, on the same database, and nothing was written to the project.
 *    (Whether the account then shows them needs a real session; that is the stub
 *    suite's case, not this one.) */
const deviceState = (page) => page.evaluate(async () => {
    const list = indexedDB.databases ? await indexedDB.databases() : [];
    const names = list.map((d) => d.name || '').filter((n) => n.indexOf('load-db') === 0).sort((a, b) => a.length - b.length);
    const name = names[0] ?? null;
    if (!name) return { name: null, finished: 0, open: 0, sets: 0 };
    const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(name, 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    const store = db.objectStoreNames.contains('meta') ? 'meta' : 'state';
    const snap = await new Promise((resolve) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get('snapshot');
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
    });
    db.close();
    const finished = (snap?.sessions ?? []).length;
    const open = snap?.active?.session ? 1 : 0;
    const all = [...(snap?.sessions ?? []), ...(snap?.active?.session ? [snap.active.session] : [])];
    const sets = all.flatMap((s) => (s.entries ?? []).flatMap((e) => (e.sets ?? []).length ? e.sets : [])).length;
    return { name, finished, open, sets };
});
{
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const writes = [];
    await page.route('**/rest/v1/**', (route) => {
        const m = route.request().method();
        if (!['GET', 'HEAD', 'OPTIONS'].includes(m)) writes.push(`${m} ${route.request().url()}`);
        return route.continue();
    });
    await page.route('**/auth/v1/authorize**', (route) => route.abort());
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    if (await skip.count()) await skip.first().click();
    await page.getByRole('button', { name: 'Quick start' }).click();
    await page.getByRole('button', { name: 'Log set' }).click();
    await page.waitForTimeout(1500);

    /* Ending a session in this tree is two presses, and the middle one is not
       optional: the session screen's ⋯ opens a sheet whose "Finish session" opens the
       summary, and the summary's own "Finish session" is the one that writes the
       record. The path is the release owner's, from the fix that turned the eleven
       sync specs green on the merged tree. */
    await page.getByRole('button', { name: /^(more|المزيد)$/i }).first().click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /^finish session$/i }).last().click();
    await page.waitForTimeout(1200);
    await page.getByRole('button', { name: /^(finish session|finish workout|إنهاء الحصة)$/i }).last().click();
    await page.waitForTimeout(1800);

    const before = await deviceState(page);
    if (before.finished === 1 && before.sets >= 1) ok('a device can hold its own finished records before any sign-in', `${before.name}: ${before.finished} finished session, ${before.sets} set(s)`);
    else bad('a device can hold its own finished records before any sign-in', JSON.stringify(before));

    await page.locator('button.ld-mast-settings').click();
    await page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) }).getByRole('button', { name: 'Continue with Google' }).click();
    await page.waitForTimeout(2000);
    /* The press leaves this origin for Google; the route stops it there, so the tab
       is on an error page with no storage. Come back to the build and read what the
       device kept. */
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForTimeout(2500);
    const after = await deviceState(page);
    if (after.name === before.name && after.finished === before.finished && after.open === before.open && after.sets === before.sets) ok('pressing Google leaves those records exactly as they were', JSON.stringify(after));
    else bad('pressing Google leaves those records exactly as they were', `before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);
    if (writes.length === 0) ok('nothing on that device was written to the project', 'no write requests');
    else bad('nothing on that device was written to the project', JSON.stringify(writes.slice(0, 3)));
    await context.close();
}

console.log(results.join('\n'));
console.log(JSON.stringify(shots, null, 1));
await browser.close();
process.exit(results.some((r) => r.startsWith('not ok')) ? 1 : 0);

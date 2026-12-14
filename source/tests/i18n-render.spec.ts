/* No screen may render a translation key as if it were text.

   The unit gate in tests/i18n-keys.test.ts reads literal keys out of the source.
   It cannot see a key that reaches t() through a variable, which is how Today
   asked for greetMorning, and that is exactly how the keys got to the user's
   screen in the Preview: the row was missing, tr() returned the key, and nothing
   failed. This spec is the runtime half: walk the routes in both languages and
   fail if any dictionary key name is on the screen as visible text. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/* Any camelCase word on screen is either a key that did not resolve or a word
   this app does not use. Reading the dictionary for candidates would be circular:
   when the row is missing, the name is missing from the dictionary too, which is
   how a removed greetMorning passed a scan of T's own keys. So the rule is the
   shape of the word, not a list. */
const CAMEL = /(^|[^A-Za-z])([a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*)([^A-Za-z]|$)/g;

/* Words this app shows that are not translation keys: e1RM is the domain's own
   abbreviation and is printed as-is in both languages. Anything added here is a
   word the user is meant to read. */
const ALLOWED = new Set(['e1RM']);
const ROUTES = ['today', 'plans', 'library', 'progress', 'nutrition', 'settings', 'build', 'cardio'];

/* The gate drives the app the way a person does, not through development URL
   parameters. A production build compiles those parameters out, so the version of
   this spec that used ?dev=1&onboarded=1&seed=1&lang=ar opened the setup sheet on
   the artefact we ship, Today drew no text, and the guard below failed the gate for
   a reason that had nothing to do with translation keys. What the gate has to prove
   is that the built app shows no key, so it sets the language in Settings and walks
   the routes like a user. */
async function setLanguage(page: Page, lang: 'ar' | 'en') {
    await page.goto('#settings', { waitUntil: 'load' });
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: lang === 'ar' ? 'العربية' : 'English' }).first().click();
    await page.waitForTimeout(400);
}

/* A fresh profile opens the quick-setup sheet over Today. It is part of the app, but
   it is not a route, so it is dismissed once before the walk. */
async function dismissSetup(page: Page) {
    const skip = page.locator('.ld-sheet').getByRole('button', { name: /^(skip|تخطي)$/i }).first();
    if (await skip.count() > 0) await skip.click().catch(() => undefined);
    await page.waitForTimeout(200);
}

for (const lang of ['ar', 'en'] as const) {
    test(`${lang}: no route shows a translation key as text`, async ({ page }) => {
        const found: string[] = [];
        await page.goto('', { waitUntil: 'load' });
        await page.waitForTimeout(600);
        await dismissSetup(page);
        await setLanguage(page, lang);
        for (const route of ROUTES) {
            await page.goto(`#${route}`, { waitUntil: 'load' });
            await page.waitForTimeout(600);
            /* One text node at a time, joined with a separator that cannot be part
               of a word. innerText concatenates adjacent inline nodes, so "20" and
               "kg" and a following label read as one token and the gate reported a
               key that does not exist anywhere. A key that reaches the screen is
               always one node of its own, so only a node can trip this. */
            const nodes = await page.evaluate(() => {
                const out: string[] = [];
                const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                    const s = (n.nodeValue || '').trim();
                    if (!s) continue;
                    const el = n.parentElement;
                    if (!el || el.getClientRects().length === 0) continue;
                    out.push(s);
                }
                return out;
            });
            /* A page that rendered nothing would pass a scan of its own text, so
               each route has to have drawn the screen before its text is trusted. */
            const drawn = nodes.join(' ').replace(/\s+/g, ' ').length;
            expect(drawn, `${route} rendered almost no text, so this route proved nothing`).toBeGreaterThan(120);
            for (const s of nodes) for (const m of s.matchAll(CAMEL)) if (!ALLOWED.has(m[2])) found.push(`${route}: ${m[2]}`);
        }
        expect(found, `keys rendered as text:\n${found.join('\n')}`).toEqual([]);
    });
}

/* No screen may render a translation key as if it were text.

   The unit gate in tests/i18n-keys.test.ts reads literal keys out of the source.
   It cannot see a key that reaches t() through a variable, which is how Today
   asked for greetMorning, and that is exactly how the keys got to the user's
   screen in the Preview: the row was missing, tr() returned the key, and nothing
   failed. This spec is the runtime half: walk the routes in both languages and
   fail if any dictionary key name is on the screen as visible text. */
import { test, expect } from '@playwright/test';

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

for (const lang of ['ar', 'en'] as const) {
    test(`${lang}: no route shows a translation key as text`, async ({ page }) => {
        const found: string[] = [];
        for (const route of ROUTES) {
            await page.goto(`/?dev=1&onboarded=1&seed=1&lang=${lang}#${route}`, { waitUntil: 'load' });
            await page.waitForTimeout(400);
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

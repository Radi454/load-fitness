/* Deploy-time verification against the DEPLOYED preview build. Run by hand, not by
   the suite.
   It was written in the RC worktree, run once and never meant to be committed, and it
   was committed by accident. It lives in scripts/ rather than tests/ for one reason:
   its language step waits on a control that a local build does not render, so inside
   tests/ it hung for 30s in every acceptance run that was not pointed at the deployed
   site and read as a red. The guard below refuses to run it anywhere else, so the file
   can be kept as the manual check it is without lying to the suite.
   Run it as: LOAD_BASE_URL=https://radi454.github.io/load-fitness-preview/<sha>/ \
              npx playwright test scripts/deploy-check.spec.ts */
import { test, expect } from '@playwright/test';

const DEPLOYED = /^https?:\/\/radi454\.github\.io\/load-fitness-preview\/[0-9a-f]{7}\/?$/;
test.skip(!DEPLOYED.test(process.env.LOAD_BASE_URL || ''), 'the deploy check runs against a deployed preview build only');

/* Two jobs:
   1. the runtime half of the raw-key gate, walked through the real UI because the
      shipped gate relies on ?dev= params that the production build compiles out;
   2. a screenshot of the gym session screen in both languages with the primary
      action visible and pressable, since the store change touches that path. */
const CAMEL = /(^|[^A-Za-z])([a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*)([^A-Za-z]|$)/g;
const ALLOWED = new Set(['e1RM']);
const ROUTES = ['today', 'plans', 'library', 'progress', 'nutrition', 'settings', 'build', 'cardio'];

async function setLang(page: any, lang: 'ar' | 'en') {
    await page.goto('#settings', { waitUntil: 'load' });
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: lang === 'ar' ? 'العربية' : 'English' }).first().click();
    await page.waitForTimeout(400);
}

async function dismissSetup(page: any) {
    const sheet = page.locator('.ld-sheet');
    if (await sheet.count() > 0) {
        const skip = sheet.getByRole('button', { name: /^(skip|تخطي)$/i }).first();
        if (await skip.count() > 0) { await skip.click().catch(() => {}); }
        await page.waitForTimeout(300);
    }
}

async function scanRoute(page: any, route: string, hits: string[]) {
    await page.goto(`#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(600);
    const texts: string[] = await page.evaluate(() => {
        const out: string[] = [];
        const walk = (n: Node) => {
            if (n.nodeType === 3) { const s = (n.textContent || '').trim(); if (s) out.push(s); return; }
            if (n.nodeType !== 1) return;
            const el = n as HTMLElement;
            if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;
            el.childNodes.forEach(walk);
        };
        walk(document.body);
        return out;
    });
    for (const t of texts) {
        if (ALLOWED.has(t.trim())) continue;
        const m = t.match(CAMEL);
        if (m) for (const hit of m) hits.push(`${route}: ${hit.trim()}`);
    }
}

for (const lang of ['en', 'ar'] as const) {
    test(`${lang}: no route shows a raw key, and the session primary is pressable`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto('', { waitUntil: 'load' });
        await page.waitForTimeout(700);
        await dismissSetup(page);
        await setLang(page, lang);

        const hits: string[] = [];
        for (const route of ROUTES) await scanRoute(page, route, hits);
        expect(hits, `raw key shaped text: ${hits.join(' | ')}`).toEqual([]);

        /* start a session from Today and read the primary */
        await page.goto('#today', { waitUntil: 'load' });
        await page.waitForTimeout(600);
        await dismissSetup(page);
        const hero = page.getByRole('button', { name: lang === 'ar' ? 'ابدأ التمرين' : 'Start workout' }).first();
        await hero.click();
        await page.waitForTimeout(900);
        /* a running session may be announced by a sheet first */
        const cont = page.getByRole('button', { name: lang === 'ar' ? 'كمّل الحصة' : 'Continue' }).first();
        if (await cont.count() > 0) { await cont.click().catch(() => {}); await page.waitForTimeout(600); }

        await page.waitForSelector('[data-gym="set"]', { timeout: 15000 });
        const primary = page.locator('button.ld-gm-primary').first();
        await expect(primary).toBeVisible({ timeout: 15000 });
        await expect(primary).toBeEnabled();
        const label = (await primary.innerText()).trim();
        const hook = await primary.getAttribute('data-gym');
        console.log(`[${lang}] primary="${label}" data-gym="${hook}"`);
        /* A screenshot is evidence for a person, not part of the check: the runner has
           no /downloads, and writing there failed the test on a path rather than on
           the app. Only take it when a directory is named. */
        const shots = process.env.LOAD_SHOT_DIR;
        if (shots) await page.screenshot({ path: `${shots}/load-session-primary-${lang}.png`, fullPage: false });
        expect(label.length).toBeGreaterThan(0);
    });
}

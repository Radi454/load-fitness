/* Diagnostic only, throwaway branch. Two cases, same sequence, one difference:
 * whether the card is opened in the same tick as the target was saved, or after
 * the device has settled. If the first has no target and the second does, the
 * card reads the nutrition record once, at mount, and never again, and a save
 * that lands a few milliseconds later leaves the card empty for good.
 */
import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';

const readMeta = (page: import('@playwright/test').Page) => page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name || '').filter((n) => n.startsWith('load-nutrition'));
    const out: Record<string, unknown> = {};
    for (const name of names) {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
            const req = indexedDB.open(name);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        out[name] = await new Promise((resolve) => {
            try {
                const tx = db.transaction('meta', 'readonly');
                const req = tx.objectStore('meta').getAll();
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve('err');
            } catch (err) {
                resolve(`threw ${String(err)}`);
            }
        });
        db.close();
    }
    return out;
});

async function saveTarget(page: import('@playwright/test').Page, value: number) {
    await page.goto('#settings');
    await appReady(page);
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: 'Set a target' }).click();
    await page.getByPlaceholder('For example 2000').fill(String(value));
    await page.getByRole('button', { name: 'Save', exact: true }).first().click();
}

async function targetOnToday(page: import('@playwright/test').Page) {
    const started = Date.now();
    while (Date.now() - started < 15_000) {
        if (await page.locator('.ld-nt-card-target').count()) {
            return { appearedAfterMs: Date.now() - started, text: (await page.locator('.ld-nt-card-target').first().innerText()).replace(/\s+/g, ' ').trim() };
        }
        await page.waitForTimeout(100);
    }
    return { appearedAfterMs: null, text: null };
}

test('diag A: the card is opened in the same tick as the save', async ({ page }) => {
    await seed(page, emptySnapshot());
    await saveTarget(page, 2000);
    /* no waiting for the "Change" control, no settling: straight to Today */
    await page.goto('#today');
    await appReady(page);
    const result = await targetOnToday(page);
    const meta = await readMeta(page);
    console.log('DIAG A result ' + JSON.stringify(result));
    console.log('DIAG A meta at that moment ' + JSON.stringify(meta));
    const card = await page.locator('.ld-nt-card').first().innerHTML().catch(() => '<none>');
    console.log('DIAG A card ' + card.slice(0, 700));
    await expect(page.locator('.ld-nt-card-target').first(), 'DIAG A: the card carries the target').toHaveText(/2.?000/);
});

test('diag B: the card is opened after the device has settled', async ({ page }) => {
    await seed(page, emptySnapshot());
    await saveTarget(page, 2000);
    await expect(page.getByRole('button', { name: 'Change' }).first()).toBeVisible();
    await page.waitForTimeout(1200);
    await page.goto('#today');
    await appReady(page);
    const result = await targetOnToday(page);
    console.log('DIAG B result ' + JSON.stringify(result));
    console.log('DIAG B meta at that moment ' + JSON.stringify(await readMeta(page)));
    await expect(page.locator('.ld-nt-card-target').first(), 'DIAG B: the card carries the target').toHaveText(/2.?000/);
});

/* Diagnostic only, on a throwaway branch. Not part of the suite.
 *
 * It reproduces the failing sequence of nutrition.spec.ts:37 exactly, and when the
 * Today card's target never appears it captures what the page and the device
 * actually held at that moment: whether the card exists at all, whether the target
 * element is absent or present-but-hidden, the card's outerHTML, the nutrition
 * database's meta and targets records, the storage keys, the console, and the
 * requests that failed. Then it fails on the same assertion the real spec fails on,
 * so a green here means the failure did not happen rather than that it was skipped.
 */
import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';
import { addFromLabel, nutritionCounts } from './nutrition-helpers';

async function capture(page: import('@playwright/test').Page) {
    return page.evaluate(async () => {
        const names = (await indexedDB.databases()).map((d) => d.name || '');
        const nutrition = names.filter((n) => n.startsWith('load-nutrition')).sort((a, b) => b.length - a.length);
        const dbs: Record<string, unknown> = {};
        for (const name of nutrition) {
            const db: IDBDatabase = await new Promise((resolve, reject) => {
                const req = indexedDB.open(name);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            const rows: Record<string, unknown> = {};
            for (const store of [...db.objectStoreNames]) {
                rows[store] = await new Promise((resolve) => {
                    try {
                        const tx = db.transaction(store, 'readonly');
                        const req = tx.objectStore(store).getAll();
                        req.onsuccess = () => resolve(req.result);
                        req.onerror = () => resolve(`error: ${String(req.error)}`);
                    } catch (err) {
                        resolve(`threw: ${String(err)}`);
                    }
                });
            }
            db.close();
            dbs[name] = rows;
        }
        const card = document.querySelector('.ld-nt-card');
        const target = document.querySelector('.ld-nt-card-target');
        const style = target ? getComputedStyle(target) : null;
        const rect = target ? target.getBoundingClientRect() : null;
        return {
            path: location.pathname + location.hash,
            databases: names,
            cardPresent: !!card,
            cardHtml: card ? card.outerHTML.slice(0, 1500) : null,
            targetPresent: !!target,
            targetText: target ? target.textContent : null,
            targetDisplay: style ? `${style.display}/${style.visibility}/${style.opacity}` : null,
            targetRect: rect ? { w: rect.width, h: rect.height, x: rect.x, y: rect.y } : null,
            nutritionDbCount: nutrition.length,
            nutrition: dbs,
            storageKeys: Object.keys(localStorage),
            todayText: (document.body.innerText || '').replace(/\n+/g, ' | ').slice(0, 600),
        };
    });
}

test('diag: the calorie target set in settings is the one the card compares against', async ({ page }) => {
    const consoleLines: string[] = [];
    const failedRequests: string[] = [];
    page.on('console', (msg) => consoleLines.push(`${msg.type()}: ${msg.text()}`.slice(0, 300)));
    page.on('pageerror', (err) => consoleLines.push(`pageerror: ${String(err).slice(0, 300)}`));
    page.on('requestfailed', (req) => failedRequests.push(`${req.url().slice(0, 140)} ${req.failure()?.errorText}`));

    await seed(page, emptySnapshot());
    await addFromLabel(page, { name: 'Test yogurt', amount: '200', kcal: '629' });
    console.log('DIAG after the food:', JSON.stringify(await nutritionCounts(page)));

    await page.goto('#settings');
    await appReady(page);
    await page.getByRole('button', { name: 'Set a target' }).click();
    await page.getByPlaceholder('For example 2000').fill('2000');
    await page.getByRole('button', { name: 'Save', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Change' }).first()).toBeVisible();
    console.log('DIAG after the target was saved:', JSON.stringify(await nutritionCounts(page)));

    await page.goto('#today');
    await appReady(page);

    /* Wait the same 15s the real assertion allows, and say when the element showed
       up. A number here means the card was late; null means it never came. */
    let appearedAfterMs: number | null = null;
    const started = Date.now();
    while (Date.now() - started < 15_000) {
        if (await page.locator('.ld-nt-card-target').count()) { appearedAfterMs = Date.now() - started; break; }
        await page.waitForTimeout(250);
    }
    console.log(`DIAG .ld-nt-card-target appeared after: ${appearedAfterMs === null ? 'never (15s)' : appearedAfterMs + 'ms'}`);

    if (appearedAfterMs === null) {
        const state = await capture(page);
        console.log('DIAG STATE ' + JSON.stringify(state, null, 1));
        console.log('DIAG CONSOLE ' + JSON.stringify(consoleLines.slice(-60), null, 1));
        console.log('DIAG FAILED REQUESTS ' + JSON.stringify(failedRequests.slice(0, 25), null, 1));
    }

    /* The real assertion, untouched. */
    await expect(page.locator('.ld-nt-card-target').first()).toHaveText(/2.?000/);
    await page.reload();
    await appReady(page);
    await expect(page.locator('.ld-nt-card-target').first()).toHaveText(/2.?000/);
    expect((await nutritionCounts(page))?.meta).toBeGreaterThan(0);
});

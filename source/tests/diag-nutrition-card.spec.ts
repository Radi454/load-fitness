/* Diagnostic only, throwaway branch. Not part of the suite.
 *
 * Reproduces the failing sequence of nutrition.spec.ts:37 and prints, from inside
 * whichever job runs it, the IndexedDB databases the app opens, whether the Today
 * card carries its target, and on failure the card's outerHTML, the nutrition
 * records, the console and the failed requests.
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
                if (!['meta', 'targets', 'entries'].includes(store)) continue;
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
        return {
            path: location.pathname + location.hash,
            databases: names,
            cardPresent: !!card,
            cardHtml: card ? card.outerHTML.slice(0, 1200) : null,
            targetPresent: !!target,
            targetText: target ? target.textContent : null,
            nutrition,
            records: dbs,
        };
    });
}

test('diag: the calorie target set in settings is the one the card compares against', async ({ page }) => {
    const consoleLines: string[] = [];
    const failedRequests: string[] = [];
    page.on('console', (msg) => consoleLines.push(`${msg.type()}: ${msg.text()}`.slice(0, 300)));
    page.on('pageerror', (err) => consoleLines.push(`pageerror: ${String(err).slice(0, 300)}`));
    page.on('requestfailed', (req) => failedRequests.push(`${req.url().slice(0, 140)} ${req.failure()?.errorText}`));
    const dbNames = () => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).filter(Boolean));

    await seed(page, emptySnapshot());
    console.log('DIAG databases after the seed: ' + JSON.stringify(await dbNames()));
    await addFromLabel(page, { name: 'Test yogurt', amount: '200', kcal: '629' });
    console.log('DIAG after the food: ' + JSON.stringify(await nutritionCounts(page)));
    console.log('DIAG databases after the food: ' + JSON.stringify(await dbNames()));

    await page.goto('#settings');
    await appReady(page);
    await page.getByRole('button', { name: 'Set a target' }).click();
    await page.getByPlaceholder('For example 2000').fill('2000');
    await page.getByRole('button', { name: 'Save', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Change' }).first()).toBeVisible();
    console.log('DIAG after the target was saved: ' + JSON.stringify(await nutritionCounts(page)));
    console.log('DIAG databases after the target: ' + JSON.stringify(await dbNames()));

    await page.goto('#today');
    await appReady(page);

    let appearedAfterMs: number | null = null;
    const started = Date.now();
    while (Date.now() - started < 15_000) {
        if (await page.locator('.ld-nt-card-target').count()) { appearedAfterMs = Date.now() - started; break; }
        await page.waitForTimeout(250);
    }
    console.log(`DIAG .ld-nt-card-target appeared after: ${appearedAfterMs === null ? 'never (15s)' : appearedAfterMs + 'ms'}`);

    if (appearedAfterMs === null) {
        console.log('DIAG STATE ' + JSON.stringify(await capture(page), null, 1));
        console.log('DIAG CONSOLE ' + JSON.stringify(consoleLines.slice(-40), null, 1));
        console.log('DIAG FAILED REQUESTS ' + JSON.stringify(failedRequests.slice(0, 20), null, 1));
    }

    await expect(page.locator('.ld-nt-card-target').first()).toHaveText(/2.?000/);
});

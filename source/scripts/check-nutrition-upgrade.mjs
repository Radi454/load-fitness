/* Run with public, legacy v2 and candidate build directories, in that order.
 * Legacy source 80a8991 uses -preview. To prepare it, build an isolated checkout
 * with only DB_SUFFIX set to '' so its UI writes to the production database name.
 * The public artifact at bb6888c has no Nutrition UI or database.
 */
import { chromium, expect } from '@playwright/test';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './serve.mjs';

const dirs = process.argv.slice(2).map((dir) => path.resolve(dir));
if (dirs.length !== 3) {
    throw new Error('Usage: node scripts/check-nutrition-upgrade.mjs PUBLIC_DIR LEGACY_V2_DIR CANDIDATE_DIR');
}
const [publicDir, legacyDir, candidateDir] = dirs;
const name = 'load-nutrition';
const oldStores = ['entries', 'foods', 'meta', 'savedMeals'];
const currentStores = [...oldStores, 'outbox', 'revisions', 'targets'].sort();
const food = 'Upgrade test yogurt';
const meal = 'Upgrade test breakfast';

async function deploy(from, served) {
    const html = await readFile(path.join(from, 'index.html'), 'utf8');
    const bundle = html.match(/assets\/(app\.[0-9a-f]+\.js)/)?.[1];
    if (!bundle) throw new Error(`No hashed JavaScript bundle in ${from}`);
    await rm(served, { recursive: true, force: true });
    await mkdir(served, { recursive: true });
    await cp(path.join(from, 'index.html'), path.join(served, 'index.html'));
    for (const entry of ['assets', 'data', 'icons', 'site.webmanifest', 'sw.js']) {
        await cp(path.join(from, entry), path.join(served, entry), { recursive: true }).catch((error) => {
            if (entry === 'assets' || error.code !== 'ENOENT') throw error;
        });
    }
    return bundle;
}

async function boot(page, base, bundle) {
    const response = page.waitForResponse((res) => res.url() === `${base}assets/${bundle}` && res.ok());
    if (page.url().startsWith(base)) await page.reload();
    else await page.goto(base);
    await response;
    await page.locator('.ld-app').waitFor();
    await page.locator('.ld-boot').waitFor({ state: 'hidden' });
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    if (await skip.isVisible()) await skip.click();
}

async function readDb(page) {
    return page.evaluate(async (dbName) => {
        const databases = (await indexedDB.databases()).filter((db) => db.name.startsWith(dbName));
        if (databases.length !== 1 || databases[0].name !== dbName) return { databases };
        const read = (request) => new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        // Opening only a database already observed leaves creation to the app.
        const db = await read(indexedDB.open(dbName));
        try {
            const stores = Array.from(db.objectStoreNames);
            const tx = db.transaction(stores, 'readonly');
            const records = Object.fromEntries(await Promise.all(stores.map(async (store) => {
                const objectStore = tx.objectStore(store);
                return [store, await read(objectStore.getAll())];
            })));
            return { databases, stores, records };
        } finally {
            db.close();
        }
    }, name);
}

async function openNutrition(page, base) {
    await page.goto(`${base}#nutrition`);
    await expect(page.getByText('Food log', { exact: true }).first()).toBeVisible();
}

function openFoodSheet(page) {
    return page.getByRole('button', { name: /^(Add food|Add your first meal)$/ }).first().click();
}

async function logFood(page, foodName, calories) {
    await openFoodSheet(page);
    await page.getByRole('button', { name: 'Add from a label' }).click();
    await page.getByLabel(/Food name/).fill(foodName);
    await page.getByLabel(/The amount the label is for/).fill('200');
    await page.getByLabel(/^Calories/).fill(calories);
    await page.getByRole('button', { name: 'Save and add' }).click();
    await expect(page.getByText(foodName, { exact: true }).first()).toBeVisible();
}

const publishedVersion = (version) => [{ name, version }];
const scratch = await mkdtemp(path.join(tmpdir(), 'nutrition-artifact-upgrade-'));
const served = path.join(scratch, 'load-fitness');
let server;
let browser;
try {
    server = await startServer({ root: scratch });
    const origin = new URL(server.url).origin;
    const base = `${server.url}load-fitness/`;
    browser = await chromium.launch({ channel: 'chrome' });
    const cases = [{ dir: publicDir, legacy: false }, { dir: legacyDir, legacy: true }];
    for (const { dir, legacy } of cases) {
        // Each case has its own clean profile. Use the same origin within a case
        // and block service workers and external requests to isolate storage.
        const context = await browser.newContext({ locale: 'en-US', timezoneId: 'UTC', serviceWorkers: 'block' });
        await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const errors = [];
        context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.message)));
        const page = await context.newPage();
        const oldBundle = await deploy(dir, served);
        await boot(page, base, oldBundle);
        let before;
        if (legacy) {
            await openNutrition(page, base);
            await logFood(page, food, '629');
            await page.getByRole('button', { name: 'Save this meal' }).first().click();
            await page.getByLabel('Meal name').fill(meal);
            await page.locator('.ld-sheet').getByRole('button', { name: 'Save', exact: true }).click();
            await expect.poll(async () => (await readDb(page)).records?.savedMeals).toHaveLength(1);
            await page.goto(`${base}#settings`);
            await page.getByRole('button', { name: 'Set a target' }).click();
            await page.getByPlaceholder('For example 2000').fill('2000');
            await page.getByRole('button', { name: 'Save', exact: true }).first().click();
            await expect.poll(async () => (await readDb(page)).records?.meta).toContainEqual({ showCard: true, targetKcal: 2000 });
            before = await readDb(page);
            expect(before.databases).toEqual(publishedVersion(2));
            expect(before.stores).toEqual(oldStores);
            expect(before.records.entries).toHaveLength(1);
            expect(before.records.foods).toHaveLength(1);
            expect(before.records.savedMeals).toHaveLength(1);
        } else {
            expect((await readDb(page)).databases).toEqual([]);
        }

        const candidateBundle = await deploy(candidateDir, served);
        expect(candidateBundle).not.toBe(oldBundle);
        await boot(page, base, candidateBundle);
        await openNutrition(page, base);
        await expect.poll(async () => (await readDb(page)).databases).toEqual(publishedVersion(3));
        const after = await readDb(page);
        expect(after.stores).toEqual(currentStores);
        if (legacy) {
            for (const store of oldStores) expect(after.records[store]).toEqual(before.records[store]);
            await expect(page.getByText(food, { exact: true }).first()).toBeVisible();
            await expect(page.locator('.ld-nt-card-target').first()).toHaveText(/2.?000/);
            await openFoodSheet(page);
            await page.getByRole('button', { name: 'Saved meals' }).click();
            await expect(page.getByRole('button', { name: new RegExp(meal) })).toBeVisible();
            await page.reload();
        } else {
            expect(after.records.entries).toEqual([]);
        }
        const newFood = 'Upgrade test oats';
        await logFood(page, newFood, '375');
        await expect.poll(async () => (await readDb(page)).records?.entries).toHaveLength(legacy ? 2 : 1);
        await page.close();
        const reopened = await context.newPage();
        await openNutrition(reopened, base);
        await expect(reopened.getByText(newFood, { exact: true }).first()).toBeVisible();
        if (legacy) await expect(reopened.getByText(food, { exact: true }).first()).toBeVisible();
        expect((await readDb(reopened)).databases).toEqual(publishedVersion(3));
        expect(errors).toEqual([]);
        await context.close();
        console.log(`PASS ${legacy ? 'legacy nutrition v2 preservation' : 'public first nutrition enablement'}: ${oldBundle} -> ${candidateBundle}`);
    }
} finally {
    await browser?.close();
    await server?.close();
    await rm(scratch, { recursive: true, force: true });
}

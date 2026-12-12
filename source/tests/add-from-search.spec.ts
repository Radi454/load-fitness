import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';
import { NUTRITION_DB_VERSION } from '../src/features/nutrition/storage/db';

/* The plan's «الأصناف الشخصية» acceptance row, driven through the real screens.
 *
 * What this protects, in the order the plan states it:
 *   1. a search for a food the catalog does not have offers «أضف صنف جديد», and
 *      the form opens with the searched name, editable, on the day and meal the
 *      person started from;
 *   2. the label's own portion and what was eaten are two amounts: a 40 g label
 *      with 20 g eaten shows and logs half the values;
 *   3. «احفظ وأضف للوجبة» writes the food into «أصنافي» and the amount into the
 *      meal once, even when the button is pressed twice, and both are still there
 *      after the app is reopened with the catalog unreachable;
 *   4. the same flow accepts Arabic digits on the Arabic screen;
 *   5. a second account's storage scope never sees the first account's personal
 *      food or its log.
 *
 * The refusal-and-retry case is measured in tests/nutrition-add-from-search.test.ts,
 * against the real store and an injected write failure: one transaction, so a
 * refused write leaves neither the food nor the entry, and the retry lands once. */

const MISSING = 'Halawa sesame home';

async function openAddFood(page: Page, lang: 'en' | 'ar' = 'en'): Promise<void> {
  await page.goto('#nutrition');
  await appReady(page);
  const label = lang === 'ar' ? /^(أضف أكل|أضف أول أكلة)$/ : /^(Add food|Add your first meal)$/;
  await page.getByRole('button', { name: label }).first().click();
}

test.describe('nutrition: adding a food from the search screen', () => {
  test('a missing food opens the label form with the searched name, and 40 g of label with 20 g eaten is half', async ({ page }) => {
    await seed(page, emptySnapshot());
    await openAddFood(page);

    /* 1. The search finds nothing, and the way out is on the screen. */
    await page.getByLabel(/Search foods/).fill(MISSING);
    await expect(page.getByText('No food matches that.')).toBeVisible();
    const cta = page.getByRole('button', { name: /Can.t find it\? Add a new food/ });
    await expect(cta).toBeVisible();
    await cta.click();

    /* 2. The form opens with the searched name, and the name stays editable. */
    const name = page.getByLabel(/Food name/);
    await expect(name).toHaveValue(MISSING);
    await name.fill(`${MISSING} 2`);
    await expect(name).toHaveValue(`${MISSING} 2`);

    /* 3. The label's portion is one thing, what was eaten is another. */
    await expect(page.getByRole('button', { name: 'One portion on the label' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel(/The amount the label is for/).fill('40');
    await page.getByLabel(/^Calories/).fill('200');
    await page.getByLabel(/Protein \(g\)/).fill('8');
    await page.getByLabel(/How much you ate/).fill('20');

    /* Half of 200 kcal, and the screen says which share it took. */
    await expect(page.locator('.ld-nt-preview').getByText('100', { exact: false })).toBeVisible();
    await expect(page.getByText(/Your entry is 20 g of the 40 g on the label/)).toBeVisible();

    /* 4. Two taps: the attempt id is fixed when the form opens, so this logs once. */
    await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('button'))
        .find((b) => (b.textContent || '').trim() === 'Save and add to the meal');
      if (!button) throw new Error('the save button is not on the screen');
      button.click();
      button.click();
    });

    await expect.poll(async () => (await counts(page)).entries, { timeout: 15_000 }).toBe(1);
    await expect.poll(async () => (await counts(page)).foods, { timeout: 15_000 }).toBe(1);

    /* The log carries the food once, at the eaten amount. */
    await expect(page.locator('.ld-nt-entry-name', { hasText: `${MISSING} 2` })).toHaveCount(1);
    await expect(page.locator('.ld-nt-entry-qty').first()).toHaveText(/20/);
    await expect(page.locator('.ld-nt-card-kcal .ld-nt-num').first()).toHaveText(/^100$/);

    /* 5. Reopened with the catalog unreachable: the food and the entry are still
          there, once each, and «أصنافي» lists the food. */
    await page.route('**/data/nutrition/**', (route) => route.abort());
    await page.reload();
    await appReady(page);
    await expect(page.locator('.ld-nt-entry-name', { hasText: `${MISSING} 2` })).toHaveCount(1);
    await expect(page.locator('.ld-nt-card-kcal .ld-nt-num').first()).toHaveText(/^100$/);
    expect((await counts(page)).entries).toBe(1);
    expect((await counts(page)).foods).toBe(1);

    await page.getByRole('button', { name: /^(Add food)$/ }).first().click();
    const mine = page.locator('.ld-nt-block', { hasText: 'My foods' });
    await expect(mine.locator('.ld-nt-result-name', { hasText: `${MISSING} 2` })).toHaveCount(1);
  });

  test('the Arabic screen takes Arabic digits and logs the same half', async ({ page }) => {
    await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, lang: 'ar' } }));
    await openAddFood(page, 'ar');

    await page.getByLabel('ابحث في الأكل').fill('حلاوة سمسم بيتي');
    await expect(page.getByText('مفيش صنف مطابق.')).toBeVisible();
    await page.getByRole('button', { name: 'مش لاقي الصنف؟ أضف صنف جديد' }).click();

    await expect(page.getByLabel(/اسم الصنف/)).toHaveValue('حلاوة سمسم بيتي');
    await page.getByLabel(/الكمية اللي الملصق ليها/).fill('٤٠');
    await page.getByLabel(/^السعرات/).fill('٢٠٠');
    await page.getByLabel(/بروتين/).fill('٨');
    await page.getByLabel(/أكلت قد إيه/).fill('٢٠');

    await expect(page.locator('.ld-nt-preview').getByText('100', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'احفظ وأضف للوجبة' }).click();

    await expect.poll(async () => (await counts(page)).entries, { timeout: 15_000 }).toBe(1);
    expect((await counts(page)).foods).toBe(1);
    await expect(page.locator('.ld-nt-entry-name', { hasText: 'حلاوة سمسم بيتي' })).toHaveCount(1);
    await expect(page.locator('.ld-nt-entry-qty').first()).toHaveText(/20/);
  });

  test("a second account in one profile sees none of the first account's personal food or log", async ({ page }) => {
    /* Account A is the production-scope database, `load-nutrition`; the build
       under test runs in its own scope, `load-nutrition-preview`. The rows in A
       are written by this app itself, then moved: no hand-built fixture. */
    await seed(page, emptySnapshot());
    await openAddFood(page);
    await page.getByLabel(/Search foods/).fill(MISSING);
    await page.getByRole('button', { name: /Can.t find it\? Add a new food/ }).click();
    await page.getByLabel(/The amount the label is for/).fill('40');
    await page.getByLabel(/^Calories/).fill('200');
    await page.getByLabel(/How much you ate/).fill('20');
    await page.getByRole('button', { name: 'Save and add to the meal' }).click();
    await expect.poll(async () => (await counts(page)).entries, { timeout: 15_000 }).toBe(1);

    /* Copy this account's rows into the other scope, then empty this one, so the
       only copy of the food and the entry is the other account's. */
    /* The version comes from the store, not from a number typed here: a spec
       that opens the database at a stale version dies with VersionError before it
       asserts anything, which reads as coverage and is not. */
    const moved = await page.evaluate(async (dbVersion) => {
      const openDb = (name: string, version?: number) => new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name, version);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('entries')) {
            db.createObjectStore('entries', { keyPath: 'id' }).createIndex('by_date', 'date', { unique: false });
          }
          if (!db.objectStoreNames.contains('savedMeals')) db.createObjectStore('savedMeals', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
          if (!db.objectStoreNames.contains('foods')) {
            db.createObjectStore('foods', { keyPath: 'id' }).createIndex('by_foodId', 'foodId', { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const readAll = (db: IDBDatabase, store: string) => new Promise<unknown[]>((resolve, reject) => {
        const request = db.transaction(store, 'readonly').objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result as unknown[]);
        request.onerror = () => reject(request.error);
      });
      const putAll = (db: IDBDatabase, store: string, rows: unknown[]) => new Promise<void>((resolve, reject) => {
        if (!rows.length) { resolve(); return; }
        const tx = db.transaction(store, 'readwrite');
        for (const row of rows) tx.objectStore(store).put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      const names = (indexedDB.databases ? await indexedDB.databases() : []).map((d) => d.name || '');
      const source = names.filter((n) => n.indexOf('load-nutrition') === 0).sort((a, b) => b.length - a.length)[0];
      if (!source) throw new Error('the build has no nutrition database');

      const from = await openDb(source);
      const rows = {
        entries: await readAll(from, 'entries'),
        foods: await readAll(from, 'foods'),
        savedMeals: await readAll(from, 'savedMeals'),
        meta: await readAll(from, 'meta'),
      };
      from.close();

      const to = await openDb('load-nutrition', dbVersion);
      await putAll(to, 'entries', rows.entries);
      await putAll(to, 'foods', rows.foods);
      await putAll(to, 'savedMeals', rows.savedMeals);
      await putAll(to, 'meta', rows.meta);
      to.close();

      /* Empty the scope under test. Its connection closes on versionchange. */
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(source);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        request.onblocked = () => resolve();
      });
      return { source, entries: rows.entries.length, foods: rows.foods.length };
    }, NUTRITION_DB_VERSION);
    expect(moved.entries).toBe(1);
    expect(moved.foods).toBe(1);

    /* This test proves isolation between the build's own scope and the production
       scope. A build that IS the production scope has only one database, so the
       move above lands in the scope it then deletes and the spec would report an
       isolation defect that does not exist. Say that out loud instead: the
       assertion below would be the spec arguing with itself. */
    if (moved.source === 'load-nutrition') {
        test.skip(true, 'this build runs in the production scope: there is no second scope to isolate from, so run this spec against a preview build (LOAD_DB_SUFFIX=-preview)');
        return;
    }

    /* Back in the app's own (now empty) scope: nothing of the other account. */
    await page.goto('#nutrition');
    await page.reload();
    await appReady(page);
    await expect(page.getByText('Nothing logged on this day.')).toBeVisible();
    expect((await counts(page, moved.source)).entries).toBe(0);
    expect((await counts(page, moved.source)).foods).toBe(0);

    await page.getByRole('button', { name: /^(Add food|Add your first meal)$/ }).first().click();
    await page.getByLabel(/Search foods/).fill(MISSING);
    await expect(page.getByText('No food matches that.')).toBeVisible();
    await expect(page.locator('.ld-nt-block', { hasText: 'My foods' })).toHaveCount(0);

    /* And the other account's copy is exactly as it was left. */
    const other = await counts(page, 'load-nutrition');
    expect(other.entries).toBe(1);
    expect(other.foods).toBe(1);
  });
});

/** Row counts in one named nutrition database, or in the build's own. */
async function counts(page: Page, dbName?: string): Promise<{ entries: number; foods: number }> {
  return page.evaluate(async (name) => {
    const list = (indexedDB.databases ? await indexedDB.databases() : []).map((d) => d.name || '');
    const target = name
      ?? list.filter((n) => n.indexOf('load-nutrition') === 0).sort((a, b) => b.length - a.length)[0];
    if (!target || list.indexOf(target) === -1) return { entries: 0, foods: 0 };
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const request = indexedDB.open(target);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const count = (store: string) => new Promise<number>((resolve) => {
      try {
        const request = db.transaction(store, 'readonly').objectStore(store).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(-1);
      } catch {
        resolve(-1);
      }
    });
    const out = { entries: await count('entries'), foods: await count('foods') };
    db.close();
    return out;
  }, dbName);
}

import { test, expect } from '@playwright/test';
import { emptySnapshot, seed } from './load-helpers';
import { addFromLabel, nutritionCountsIn, nutritionDbNames } from './nutrition-helpers';
import { BASE_URL, SKIP, account, apiRows, deviceDbFor, emptyAccount, serverMeals, signIn, signInHere, signOut, withDb } from './sync-helpers';

/* A meal logged before anyone signs in, as a person hits it.
 *
 * A fresh install has no session, so the meal is written into the signed-out scope
 * and queues nothing. Signing in as A uploads nothing and leaves the meal where it
 * is; A signing out and B signing in shows B none of it and claims it for nobody.
 * The signed-out scope is its own database, so this is a check that the scopes stay
 * apart, not that a filter hides a row. */

test.skip(SKIP, 'needs the local stack');
test.describe.configure({ mode: 'serial' });

async function baseline(): Promise<void> {
    await emptyAccount();
    await withDb((client) => client.query('truncate public.nutrition_entries, public.nutrition_targets, public.op_ids'));
}

async function freshSignedOut(page: Parameters<typeof seed>[0]): Promise<void> {
    await seed(page, emptySnapshot());
    await page.goto('#today');
}

function signedOutName(names: string[], aId: string, bId: string): string | null {
    return names.find((n) => !n.endsWith(`-${aId}`) && !n.endsWith(`-${bId}`)) ?? null;
}

function ownName(names: string[], userId: string): string | null {
    return names.find((n) => n.endsWith(`-${userId}`)) ?? null;
}

test('a meal logged before the first sign-in never uploads, and stays in the signed-out scope', async ({ browser }) => {
    await baseline();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
        await freshSignedOut(page);
        await addFromLabel(page, { name: 'Signed-out yogurt', amount: '200', kcal: '629' });

        const names = await nutritionDbNames(page);
        const anon = signedOutName(names, account('a').userId, account('b').userId);
        const before = anon ? await nutritionCountsIn(page, anon) : null;
        const serverBefore = (await serverMeals()).length;
        console.log(`SIGNED OUT: databases=${JSON.stringify(names)} anon=${anon} anonEntries=${before?.entries} serverMeals=${serverBefore}`);

        await signIn(page, 'a');
        await page.waitForTimeout(7000);

        const afterNames = await nutritionDbNames(page);
        const anonAfter = signedOutName(afterNames, account('a').userId, account('b').userId);
        const anonCounts = anonAfter ? await nutritionCountsIn(page, anonAfter) : null;
        const aName = ownName(afterNames, account('a').userId);
        const aCounts = aName ? await nutritionCountsIn(page, aName) : null;
        const serverAfter = (await serverMeals()).length;
        const api = await apiRows(page, '/rest/v1/nutrition_entries?select=*&sync_xid=gte.0');
        await page.goto('#nutrition');
        await page.waitForTimeout(2500);
        const aSeesIt = await page.getByText('Signed-out yogurt').count();
        const aDevice = await deviceDbFor(page, account('a').userId);
        console.log(`AFTER A SIGNS IN: serverMeals=${serverAfter} api=${JSON.stringify(api)} anonEntries=${anonCounts?.entries} aDb=${aName} aEntries=${aCounts?.entries ?? 'none'} aSeesMeal=${aSeesIt} aDeviceDb=${aDevice}`);

        expect(serverAfter).toBe(0);
        expect(api).toEqual({ status: 200, rows: 0 });
        expect(anonCounts?.entries).toBe(1);
        expect(aCounts?.entries ?? 0).toBe(0);
        expect(aSeesIt).toBe(0);
    } finally {
        await context.close();
    }
});

test('after A signs out and B signs in the signed-out meal is still there and is still not B\'s', async ({ browser }) => {
    await baseline();
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
        await freshSignedOut(page);
        await addFromLabel(page, { name: 'Signed-out yogurt', amount: '200', kcal: '629' });
        await signIn(page, 'a');
        await page.waitForTimeout(5000);

        await signOut(page);
        await page.goto('#nutrition');
        await page.waitForTimeout(2500);
        const backOnScreen = await page.getByText('Signed-out yogurt').count();

        await signInHere(page, 'b');
        await page.waitForTimeout(7000);

        const names = await nutritionDbNames(page);
        const anon = signedOutName(names, account('a').userId, account('b').userId);
        const anonCounts = anon ? await nutritionCountsIn(page, anon) : null;
        const bName = ownName(names, account('b').userId);
        const bCounts = bName ? await nutritionCountsIn(page, bName) : null;
        const server = (await serverMeals()).length;
        const api = await apiRows(page, '/rest/v1/nutrition_entries?select=*&sync_xid=gte.0');
        await page.goto('#nutrition');
        await page.waitForTimeout(2500);
        const bSeesIt = await page.getByText('Signed-out yogurt').count();
        console.log(`AFTER A OUT / B IN: visibleAgainWhenSignedOut=${backOnScreen} anonEntries=${anonCounts?.entries} bDb=${bName} bEntries=${bCounts?.entries ?? 'none'} serverMeals=${server} api=${JSON.stringify(api)} bSeesMeal=${bSeesIt}`);

        expect(backOnScreen).toBeGreaterThan(0);
        expect(anonCounts?.entries).toBe(1);
        expect(bCounts?.entries ?? 0).toBe(0);
        expect(server).toBe(0);
        expect(api).toEqual({ status: 200, rows: 0 });
        expect(bSeesIt).toBe(0);
    } finally {
        await context.close();
    }
});

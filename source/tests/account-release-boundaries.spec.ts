import { test, expect } from '@playwright/test';
import { appReady, DB_SUFFIX, DEFAULT_SETTINGS, emptySnapshot, finishedSession, readSnapshot, settle, writeSnapshot } from './load-helpers';

const session = {
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'account@example.test',
    accessToken: 'local-test-access',
    refreshToken: 'local-test-refresh',
    expiresAt: Date.now() + 600_000,
};
const endpoint = { url: 'https://sync.example.test', anonKey: 'local-test-key', env: 'local' };

test.beforeEach(async ({ page, baseURL }) => {
    const site = new URL(baseURL!).origin;
    await page.route('**/*', (route) => {
        if (new URL(route.request().url()).origin === site) return route.continue();
        return route.abort();
    });
});

test('a fresh preview ignores production auth storage and starts without a sync server', async ({ page }) => {
    test.skip(!DB_SUFFIX, 'preview build only');
    await page.goto('./');
    await appReady(page);
    await settle(page);
    await writeSnapshot(page, emptySnapshot());
    await page.evaluate(({ endpoint, session }) => {
        localStorage.setItem('load.sync.endpoint', JSON.stringify(endpoint));
        localStorage.setItem('load.sync.session', JSON.stringify(session));
    }, { endpoint, session });
    await page.reload();
    await appReady(page);
    await page.locator('button.ld-mast-settings').click();
    await expect(page.getByText(/Everything on this device stays on it/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('load.sync.session') ?? 'null'))).toEqual(session);
});

test('production migrates guest history only inside the guest profile', async ({ page }) => {
    test.skip(Boolean(DB_SUFFIX), 'production build only');
    await page.goto('./');
    await appReady(page);
    await page.evaluate(({ settings, guestSession, endpoint, session }) => {
        localStorage.setItem('load.v1.settings', JSON.stringify(settings));
        localStorage.setItem('load.v1.s0', JSON.stringify([guestSession]));
        localStorage.setItem('load.sync.endpoint', JSON.stringify(endpoint));
        localStorage.setItem('load.sync.session', JSON.stringify(session));
    }, { settings: DEFAULT_SETTINGS, guestSession: finishedSession('legacy-guest'), endpoint, session });
    await page.reload();
    await appReady(page);
    await settle(page);
    expect((await readSnapshot(page))?.sessions ?? []).toEqual([]);

    await page.evaluate(() => localStorage.removeItem('load.sync.session'));
    await page.reload();
    await appReady(page);
    await expect.poll(() => page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('load-db');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        try {
            return await new Promise<string[]>((resolve, reject) => {
                const request = db.transaction('state').objectStore('state').get('snapshot');
                request.onsuccess = () => resolve(request.result?.sessions.map((item: { id: string }) => item.id) ?? []);
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    })).toEqual(['legacy-guest']);
});

test('changing the project in Settings requires signing out', async ({ page }) => {
    test.skip(Boolean(DB_SUFFIX), 'production build only');
    await page.goto('./');
    await appReady(page);
    await page.evaluate(({ endpoint, session }) => {
        localStorage.setItem('load.sync.endpoint', JSON.stringify(endpoint));
        localStorage.setItem('load.sync.session', JSON.stringify(session));
    }, { endpoint, session });
    await page.reload();
    await appReady(page);
    await settle(page);
    await writeSnapshot(page, emptySnapshot());
    await page.reload();
    await appReady(page);

    await page.locator('button.ld-mast-settings').click();
    await expect(page.getByText(session.email)).toBeVisible();
    await page.getByRole('button', { name: 'Advanced sync settings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Advanced sync settings' });
    await expect(sheet.getByText('Sign out to change the sync server.')).toBeVisible();
    await expect(sheet.getByRole('textbox', { name: 'Project URL' })).toBeDisabled();
    await expect(sheet.getByRole('button', { name: 'Use this server' })).toBeDisabled();
});

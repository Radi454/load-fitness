import { test, expect, type Page } from '@playwright/test';
import { emptySnapshot, readSnapshot, seed, settle } from './load-helpers';
import { installWriteProbe, refuseNextWrite, writesSettled } from './write-probe';
import { action, doneCount, enterSession, gymSnapshot, openGym, setsOn } from './gym-helpers';

/* The independent reviewer's acceptance matrix for the focus session (PR A).
 * Written against the preview flavour, where __FOCUS_MODE__ is on. */

const FOCUS_ENTRY = '[data-focus-entry="1"]';
const screen = (page: Page, phase: string) => page.locator(`.lf-screen[data-phase="${phase}"]`);

async function openFocus(page: Page): Promise<void> {
    if (await page.locator('.lf-screen').isVisible().catch(() => false)) return;
    await page.locator(FOCUS_ENTRY).click();
    await expect(page.locator('.lf-screen')).toBeVisible();
}

async function clockSeconds(page: Page): Promise<number> {
    const text = (await page.locator('.lf-clock-number').first().innerText()).trim();
    const parts = text.split(':').map((n) => Number(n));
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return parts[0] * 60 + parts[1];
}

test('ready: a weighted movement asks for weight and reps', async ({ page }) => {
    await openGym(page, { exercise: 'bench-press' });
    await openFocus(page);
    await expect(screen(page, 'ready')).toBeVisible();
    const labels = await page.locator('.lf-input-card .lf-field label').allInnerTexts();
    expect(labels.map((l) => l.trim())).toEqual(['Weight', 'Reps']);
});

test('the set number on the focus screen is 1-based', async ({ page }) => {
    await openGym(page, { exercise: 'bench-press' });
    await openFocus(page);
    await expect(page.locator('.lf-set-meta')).toContainText('Set 1 of 4');
});

test('ready: a bodyweight movement asks for reps only', async ({ page }) => {
    await openGym(page, { exercise: 'push-up' });
    await openFocus(page);
    const labels = await page.locator('.lf-input-card .lf-field label').allInnerTexts();
    expect(labels.map((l) => l.trim())).toEqual(['Reps']);
});

test('ready: a hold asks for a duration, not reps', async ({ page }) => {
    await openGym(page, { exercise: 'side-plank' });
    await openFocus(page);
    const labels = await page.locator('.lf-input-card .lf-field label').allInnerTexts();
    expect(labels.map((l) => l.trim())).toEqual(['Duration']);
});

test('a weighted set: start, elapsed clock, log, receipt, undo', async ({ page }) => {
    await openGym(page, { measureSetTime: true, rest: 60 });
    await openFocus(page);
    await page.locator('.lf-primary').click();
    await expect(screen(page, 'work')).toBeVisible();
    await page.waitForTimeout(2_500);
    expect(await clockSeconds(page), 'the work clock runs').toBeGreaterThan(1);
    await page.locator('.lf-primary').click();
    await expect(screen(page, 'rest')).toBeVisible();
    await expect(page.locator('.lf-receipt')).toContainText('Set saved');
    await settle(page);
    expect(await doneCount(page)).toBe(1);
    const [set] = (await setsOn(page)).filter((s) => s.done);
    expect(typeof set.startedAt, 'the set carries a start stamp').toBe('number');
    expect(typeof set.finishedAt, 'the set carries a finish stamp').toBe('number');
    expect(set.finishedAt! - set.startedAt!, 'the duration is the work').toBeGreaterThan(1_000);
    await page.locator('.lf-receipt button').click();
    await expect(screen(page, 'ready')).toBeVisible();
    await settle(page);
    expect(await doneCount(page), 'undo takes the set back out').toBe(0);
});

test('a double tap on the one primary action logs one set', async ({ page }) => {
    await openGym(page, { rest: 30 });
    await openFocus(page);
    const primary = page.locator('.lf-primary');
    await primary.click();
    await primary.click({ force: true }).catch(() => undefined);
    await settle(page);
    await page.waitForTimeout(1_200);
    expect(await doneCount(page)).toBe(1);
});

test('a refused write leaves no set, and the retry logs it once', async ({ page }) => {
    await installWriteProbe(page);
    await openGym(page, { rest: 30 });
    await openFocus(page);
    await refuseNextWrite(page, 1);
    await page.locator('.lf-primary').click();
    await writesSettled(page);
    expect(await doneCount(page), 'a refused write is not a set').toBe(0);
    await expect(page.locator('.lf-error')).toContainText(/not saved/i);
    await page.locator('.lf-primary').click();
    await settle(page);
    expect(await doneCount(page), 'the retry writes it once').toBe(1);
});

test('a reload during the work stage keeps the same set and the elapsed time', async ({ page }) => {
    await openGym(page, { measureSetTime: true, rest: 30 });
    await openFocus(page);
    await page.locator('.lf-primary').click();
    await expect(screen(page, 'work')).toBeVisible();
    await page.waitForTimeout(3_000);
    const before = await clockSeconds(page);
    await page.reload();
    await page.waitForFunction(() => !!document.querySelector('.ld-app') && !document.querySelector('.ld-boot'));
    await openFocus(page);
    await expect(screen(page, 'work')).toBeVisible();
    const after = await clockSeconds(page);
    expect(after, 'the clock continued from its stamp').toBeGreaterThanOrEqual(before - 1);
    expect(await doneCount(page)).toBe(0);
});

test('a reload during the rest keeps the rest that is left', async ({ page }) => {
    await openGym(page, { rest: 120 });
    await openFocus(page);
    await page.locator('.lf-primary').click();
    await expect(screen(page, 'rest')).toBeVisible();
    await page.waitForTimeout(3_000);
    const before = await clockSeconds(page);
    await page.reload();
    await page.waitForFunction(() => !!document.querySelector('.ld-app') && !document.querySelector('.ld-boot'));
    await openFocus(page);
    await expect(screen(page, 'rest')).toBeVisible();
    const after = await clockSeconds(page);
    expect(after, 'the rest did not restart').toBeLessThanOrEqual(before);
    expect(after, 'and did not run away').toBeGreaterThan(0);
    expect(await doneCount(page), 'the set stays logged once').toBe(1);
});

test('offline through work and rest: nothing is lost or doubled', async ({ page, context }) => {
    await openGym(page, { rest: 60 });
    await openFocus(page);
    await context.setOffline(true);
    await page.locator('.lf-primary').click();
    await expect(screen(page, 'rest')).toBeVisible();
    await page.waitForTimeout(1_000);
    await page.locator('.lf-primary').click();
    await expect(screen(page, 'ready')).toBeVisible();
    await page.locator('.lf-primary').click();
    await settle(page);
    await context.setOffline(false);
    expect(await doneCount(page)).toBe(2);
});

test('advance and shorten never touch what was logged', async ({ page }) => {
    await openGym(page, { secondExercise: true, rest: 30, sets: 6 });
    await openFocus(page);
    await page.locator('.lf-primary').click();
    await settle(page);
    expect(await doneCount(page)).toBe(1);

    await page.getByRole('button', { name: 'Session list' }).click();
    await expect(page.locator('.lf-plan')).toBeVisible();
    await page.getByRole('button', { name: 'Shorten session' }).click();
    await page.locator('.lf-dialog select').selectOption('5');
    await page.getByRole('button', { name: 'Review changes' }).click();
    await expect(page.locator('.lf-changes li').first(), 'the plan offers changes to review').toBeVisible();
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await settle(page);
    expect(await doneCount(page), 'the logged set is still there').toBe(1);
    const snap = await readSnapshot(page);
    expect(snap?.active?.shortened, 'the plan records that it was shortened').toBeTruthy();
});

test('exit asks first when sets are logged, and the wake lock is released', async ({ page }) => {
    await page.addInitScript(() => {
        const w = window as unknown as { __wake: { requests: number; releases: number } };
        w.__wake = { requests: 0, releases: 0 };
        Object.defineProperty(navigator, 'wakeLock', {
            configurable: true,
            value: {
                request: async () => {
                    w.__wake.requests += 1;
                    return { release: async () => { w.__wake.releases += 1; } };
                },
            },
        });
    });
    const snap = gymSnapshot({ rest: 30 });
    snap.settings.keepAwake = true;
    await seed(page, snap);
    await page.reload();
    await page.waitForFunction(() => !!document.querySelector('.ld-app') && !document.querySelector('.ld-boot'));
    await enterSession(page);
    await openFocus(page);
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __wake: { requests: number } }).__wake.requests)).toBeGreaterThan(0);
    await page.locator('.lf-primary').click();
    await settle(page);
    await page.getByRole('button', { name: 'Exit focus mode' }).click();
    await expect(page.getByText('Exit focus mode?'), 'leaving with a set logged is a decision').toBeVisible();
    await page.locator('.lf-dialog').getByRole('button', { name: 'Exit focus mode' }).click();
    /* One confirmation, not two: the press after the answer leaves. */
    await expect(page.locator('.lf-screen'), 'one press after the answer leaves').toHaveCount(0);
    await expect(page.getByText('Leave focus mode?'), 'and nothing asks a second time').toHaveCount(0);
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __wake: { releases: number } }).__wake.releases)).toBeGreaterThan(0);
    expect(await doneCount(page), 'leaving never drops a set').toBe(1);
});

test('a rest of zero has no rest stage', async ({ page }) => {
    await openGym(page, { rest: 0 });
    await openFocus(page);
    await page.locator('.lf-primary').click();
    await settle(page);
    await expect(screen(page, 'ready')).toBeVisible();
    await expect(page.locator('.lf-receipt'), 'the receipt shows outside a rest too').toBeVisible();
    expect(await doneCount(page)).toBe(1);
    await page.locator('.lf-receipt button').click();
    await settle(page);
    expect(await doneCount(page), 'undo works without a rest').toBe(0);
});

test('arabic: the focus screen is RTL with Arabic words', async ({ page }) => {
    await openGym(page, { lang: 'ar', measureSetTime: true });
    await openFocus(page);
    const section = page.locator('.lf-screen');
    await expect(section).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('.lf-primary')).toContainText('ابدأ المجموعة');
});

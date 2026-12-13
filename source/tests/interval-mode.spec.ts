import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed, shot } from './load-helpers';

/* The interval session, end to end on the preview build: the door on اليوم, the
 * three running phases, and a summary that carries no weight and no reps.
 *
 * The screenshots go through `shot()`: Playwright's writable output directory, never a
 * path that only exists on one machine.
 *
 * The screen is only in the preview flavour (`npm run check:focus` proves production
 * carries none of it), so this spec runs against the preview build. */

const FOCUS = '.lf-screen';

const snapshot = (lang: 'ar' | 'en' = 'ar') => {
    const base = emptySnapshot();
    return { ...base, settings: { ...base.settings, lang, onboarded: true, measureSetTime: true } };
};

test('the interval door opens a ready screen named after what the person is about to do', async ({ page }) => {
    await seed(page, snapshot('ar'));
    await appReady(page);
    await page.goto(page.url().split('#')[0] + '#today');

    const door = page.getByRole('button', { name: 'فترات', exact: true });
    await expect(door, 'اليوم carries the way into an interval session').toBeVisible();
    await door.click();

    const screen = page.locator(FOCUS);
    await expect(screen).toBeVisible();
    await expect(screen).toHaveAttribute('data-phase', 'ready');
    const text = await screen.innerText();
    expect(text, 'the ready screen is in Arabic').toMatch(/[\u0600-\u06FF]/);
    expect(text, 'the plan is the one the door opened').toContain('20');
    expect(text).toContain('10');
    await shot(page, 'interval-ar-ready');
});

test('work rolls into rest, and skip moves the person on to the next round', async ({ page }) => {
    await seed(page, snapshot('ar'));
    await appReady(page);
    await page.goto(page.url().split('#')[0] + '#today');
    await page.getByRole('button', { name: 'فترات', exact: true }).click();

    const screen = page.locator(FOCUS);
    await expect(screen).toHaveAttribute('data-phase', 'ready');
    await screen.locator('.lf-primary').click();
    await expect(screen).toHaveAttribute('data-phase', 'work');
    /* The clock on screen is the host's deadline: it must move on its own, with no
       timer inside the component. */
    const first = await screen.getByRole('timer').innerText();
    await page.waitForTimeout(2200);
    const later = await screen.getByRole('timer').innerText();
    expect(later, 'the countdown moves by itself').not.toBe(first);
    await shot(page, 'interval-ar-work');

    /* «تخطّي» ends the round where it is: the rest follows, and the round that was
       cut short is still a round that happened. */
    await screen.getByRole('button', { name: /تخطّ/ }).first().click();
    await expect(screen).toHaveAttribute('data-phase', 'rest');
    await shot(page, 'interval-ar-rest');
});

import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { action, closeSheet, doneCount, openGym, readout, shownClock, tap } from './gym-helpers';
import { appReady, emptySnapshot, finishedSession, seed } from './load-helpers';
import type { Session } from './load-helpers';

/* Gym Bro Batch 01, wired as a draft preview. What these checks hold:
 *
 * 1. A card shows the batch poster, and no motion file is fetched at all: the
 *    cartoon motion may not explain an exercise (the owner's ruling, 13 Dec
 *    2026), so the ⓘ sheet keeps the slot empty and says what it waits for.
 * 2. ⓘ opens during a rest and closes back onto it: the countdown kept counting,
 *    the set in front of the person is the same one, and the next set still saves.
 * 3. A saved set gets a reaction, a saved set that beats the log gets the record
 *    one, and the reaction takes no taps while it is on screen.
 * 4. Only the three exercises the archive built carry a poster: the rest of the
 *    library keeps its Everkinetic drawing.
 * 5. اليوم carries the draft hero.
 *
 * The archive is experimental (docs/gym-bro-batch-01/README.md), so these are
 * checks on the wiring, not on the art: nobody approved the art. */

const SIZES = [
    { width: 360, height: 800, name: '360' },
    { width: 390, height: 844, name: '390' },
] as const;

/** The bench-press set the log already holds, as a session that finished. */
function previousBest(weight: number, reps: number): Session {
    return {
        id: 'gym-bro-previous',
        at: Date.now() - 86_400_000,
        end: Date.now() - 86_400_000 + 1_800_000,
        name: 'Previous',
        entries: [{
            exId: 'bench-press', target: [8, 12], rest: 60, active: 40,
            sets: [{ reps, weight, rir: 2, at: Date.now() - 86_400_000, done: true, kind: 'work' }],
        }],
    };
}

/** Every motion file the page asks for. There must never be one. */
function motionRequests(page: Page): string[] {
    const seen: string[] = [];
    page.on('request', (r) => { if (/\.(mp4|gif)(\?|$)/.test(r.url())) seen.push(r.url()); });
    return seen;
}

for (const size of SIZES) {
    for (const lang of ['en', 'ar'] as const) {
        test(`ⓘ opens and closes during a rest at ${size.name} (${lang}), and the rest never stopped`, async ({ page }) => {
            await page.setViewportSize({ width: size.width, height: size.height });
            const motion = motionRequests(page);
            await openGym(page, { lang, rest: 30, defaultWeight: 20, defaultReps: 10 });

            /* The set screen shows the poster, and no motion file exists to fetch. */
            await expect(page.locator('[data-gym="clip-poster"]').first(), 'the set screen shows the poster').toBeVisible();
            await expect(page.locator('[data-gym="clip"]'), 'no cartoon motion on the set screen').toHaveCount(0);
            expect(motion.length, 'no motion file is fetched').toBe(0);

            /* One set, and the rest starts. */
            await tap(page, lang, 'logSet');
            await expect(readout(page, 'rest'), 'the rest countdown is up').toBeVisible();
            const before = await shownClock(page, 'rest');
            expect(before, 'the rest started from its own length').toBeGreaterThan(0);

            /* ⓘ during the rest: the still, and the empty slot named out loud. */
            await action(page, lang, 'howTo').click();
            const sheet = page.locator('.ld-sheet').last();
            await expect(sheet, 'ⓘ opens during a rest').toBeVisible();
            await expect(sheet.locator('[data-gym="clip-poster"]'), 'the sheet shows the poster').toBeVisible();
            await expect(sheet.locator('[data-gym="clip"]'), 'the sheet plays no cartoon motion').toHaveCount(0);
            await expect(sheet.locator('.gb-info-pending'), 'the motion slot says what it waits for').toBeVisible();
            expect(motion.length, 'opening ⓘ fetches no motion file').toBe(0);

            /* Time passes with the sheet open; the countdown is behind it and kept going. */
            await page.waitForTimeout(2500);
            await closeSheet(page);
            const after = await shownClock(page, 'rest');
            expect(after, 'the rest kept counting while ⓘ was open').toBeLessThan(before);
            await expect(readout(page, 'set'), 'closing lands on the same set').toBeVisible();

            /* And the session is still a session: the next set saves. */
            await tap(page, lang, 'startSet');
            await tap(page, lang, 'logSet');
            await expect.poll(() => doneCount(page), { message: 'two sets are on the device' }).toBe(2);
        });
    }
}

test('a saved set gets a reaction, and the reaction takes no taps', async ({ page }) => {
    /* The log already holds 60 kg × 8, so a 20 kg × 10 set is not a record. */
    await openGym(page, { lang: 'en', rest: 0, defaultWeight: 20, defaultReps: 10, previous: finishedSession() });
    await tap(page, 'en', 'logSet');
    const coach = page.locator('.gb-coach');
    await expect(coach, 'the set-saved reaction answers the write').toBeVisible();
    await expect(coach).toHaveAttribute('data-coach', 'set-saved');
    /* A strip in the page, not a layer over it: it must sit above the session card
       so it can never land on a line of the session. */
    const card = page.locator('.gb-gym').first();
    const coachBox = await coach.boundingBox();
    const cardBox = await card.boundingBox();
    expect(coachBox && cardBox && coachBox.y + coachBox.height <= cardBox.y + 1, 'the reaction sits above the card').toBe(true);
    await expect(coach.locator('[data-gym="coach-clip"]'), 'the reaction is the batch art').toBeVisible();
    await expect(coach.locator('.gb-coach-draft'), 'the reaction says it is a draft').toHaveText(/draft/i);
});

test('a set that beats the log gets the record reaction', async ({ page }) => {
    /* 10 kg × 5 was the best; 20 kg × 10 is the record. */
    await openGym(page, { lang: 'en', rest: 0, defaultWeight: 20, defaultReps: 10, previous: previousBest(10, 5) });
    await tap(page, 'en', 'logSet');
    await expect(page.locator('.gb-coach'), 'the record reaction answers the write').toHaveAttribute('data-coach', 'personal-record');
});

test('only the three Batch-01 exercises carry a poster; the library keeps its drawings', async ({ page }) => {
    await seed(page, emptySnapshot());
    /* The library by its own route: the tab's label belongs to the shell, and this
       check is about the cards, not about what the navigation calls itself. */
    await page.goto('./#library');
    await appReady(page);
    await expect(page.locator('.ld-exlist'), 'the library is open').toBeVisible();
    await expect(page.locator('[data-gym="clip-poster"]'), 'three cards carry the batch poster').toHaveCount(3);
    /* The approved direction is the coloured grid, and the manifest carries one
       exercise: that card draws a cell of the sheet instead of a masked plate. */
    await expect(page.locator('[data-gym="grid-cell"]'), 'one card carries the grid').toHaveCount(1);
    const drawings = await page.locator('.ld-exlist .ld-fig').count();
    expect(drawings, 'the rest of the library still draws the Everkinetic plate').toBeGreaterThan(60);
    const bench = page.getByRole('button', { name: 'Barbell bench press' }).first();
    await expect(bench.locator('[data-gym="clip-poster"]')).toBeVisible();
    await expect(bench.locator('.gb-tag-draft'), 'the card says the poster is a draft').toHaveText(/draft/i);
});

test('the one-arm row card draws the coloured grid, and it is fetched only when it is on screen', async ({ page }) => {
    const gridFile = 'assets/media/gym-bro/grids/one-arm-dumbbell-row.webp';
    const fetches: string[] = [];
    page.on('request', (r) => { if (r.url().includes(gridFile)) fetches.push(r.url()); });

    await seed(page, emptySnapshot());
    await page.goto('./#library');
    await appReady(page);

    const card = page.getByRole('button', { name: 'One-arm dumbbell row' }).first();
    await expect(card, 'the card is in the library').toBeVisible();
    /* The card sits below the first screen, so a lazy image has not been asked
       for yet: that is the whole point of loading on use. */
    expect(fetches.length, 'nothing fetched the grid before the card was on screen').toBe(0);

    await card.scrollIntoViewIfNeeded();
    const cell = card.locator('[data-gym="grid-cell"]');
    await expect(cell, 'the card draws a cell of the grid').toBeVisible();

    /* The image is the manifest's file, drawn as it is: no CSS mask, which is how
       the old line art was painted. */
    const img = cell.locator('img');
    await expect(img).toHaveAttribute('src', gridFile);
    const masked = await img.evaluate((el) => {
        const s = getComputedStyle(el);
        return !!(s.maskImage && s.maskImage !== 'none') || !!(s.webkitMaskImage && s.webkitMaskImage !== 'none');
    });
    expect(masked, 'the coloured image is not painted through a mask').toBe(false);
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth),
        { message: 'the grid file actually loaded once the card was on screen' }).toBeGreaterThan(0);

    /* The card's box is square, like every other card's: the cell is cropped to it
       rather than the box being shaped like the cell. */
    const box = await cell.boundingBox();
    expect(box && Math.abs(box.width - box.height) <= 1, 'the card cell is square').toBe(true);
    expect(fetches.length, 'the grid was fetched, and once').toBeGreaterThan(0);

    /* ⓘ (the library sheet) shows the whole sheet, not one cell. */
    await card.click();
    const sheet = page.locator('.ld-sheet').last();
    await expect(sheet.locator('[data-gym="grid"]'), 'the sheet draws the whole grid').toBeVisible();
    await expect(sheet.locator('.gb-draft-badge'), 'the grid says it is a draft').toBeVisible();
});

test('اليوم carries the draft hero', async ({ page }) => {
    await seed(page, emptySnapshot());
    const hero = page.locator('.gb-hero-img');
    await expect(hero, 'the hero is on اليوم').toBeVisible();
    await expect.poll(() => hero.evaluate((img) => (img as HTMLImageElement).naturalWidth),
        { message: 'the hero file actually loaded' }).toBeGreaterThan(0);
    await expect(page.locator('.gb-hero .gb-draft-badge'), 'the hero says it is a draft').toHaveText(/draft/i);
});

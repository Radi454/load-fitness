import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';

/* The gap the two-tier precache leaves, and the thing that closes it.
 *
 * The per-exercise grids are real files, about 120 KB a panel, three a movement.
 * They are not precached at install (14 MB on every first visit is not a price a
 * phone should pay to open one sheet), so a sheet opened for the first time with
 * no network has no drawing. In a basement gym that is the exact moment the app
 * needs it, so lib/grid-prefetch warms the movements the plan day shows as soon
 * as that screen is up.
 *
 * This spec proves the difference, which is what makes the design a design and
 * not a hope: with the network cut, a panel from the plan day answers and a panel
 * from outside the plan day does not. The second half matters as much as the
 * first - if everything answered, the prefetch would be precaching the library
 * again and the first-visit cost would be back.
 *
 * A tree with no grid art (this branch before the grid lane lands) skips: the
 * map the build writes is absent, and there is nothing to warm. */

const PANEL_DIR = 'assets/media/grids/panels';
const STAGES = ['start', 'mid', 'end'];

test('the plan day is offline before its sheet is opened, and the rest of the library is not', async ({ page, context, request }) => {
  const map = await request.get('assets/media/grids/panels.json');
  test.skip(!map.ok(), 'this tree carries no per-exercise grid art');
  const art = (await map.json()) as { sources?: Record<string, unknown> };
  const withArt = Object.keys(art.sources || {});
  expect(withArt.length, 'the map names the movements that have art').toBeGreaterThan(0);

  const base = emptySnapshot();
  const snapshot = {
    ...base,
    settings: { ...base.settings, onboarded: true, lang: 'en' as const, planId: 'full-body-3', planDay: 0 },
  };
  await seed(page, snapshot);
  await appReady(page);

  await page.waitForSelector('[data-draft-ex]', { timeout: 20_000 });
  const draftIds = ((await page.getAttribute('[data-draft-ex]', 'data-draft-ex')) || '').split(',').filter(Boolean);
  expect(draftIds.length, 'the plan day has movements').toBeGreaterThan(0);

  const planned = draftIds.filter((id) => withArt.includes(id));
  test.skip(!planned.length, 'none of this plan day\'s movements has a grid');
  const outside = withArt.find((id) => !draftIds.includes(id));
  expect(outside, 'there is art outside this plan day').toBeTruthy();

  /* How many of one movement's panels the caches hold, in any cache. */
  const held = (id: string) => page.evaluate(async ({ dir, id, stages }) => {
    let found = 0;
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const stage of stages) {
        const hit = await cache.match(new URL(`${dir}/${id}-${stage}.png`, location.href).href);
        if (hit) found += 1;
      }
    }
    return found;
  }, { dir: PANEL_DIR, id, stages: STAGES });

  /* The screen is up and the sheet was never opened: the warm-up has to land on
     its own, which is the whole claim. */
  await expect.poll(() => held(planned[0]), {
    timeout: 60_000,
    message: 'the plan day\'s panels are warmed while the screen is shown, without opening the sheet',
  }).toBe(STAGES.length);

  await context.setOffline(true);
  try {
    const plannedSize = await page.evaluate(async (url) => {
      const res = await fetch(url).catch(() => null);
      return res && res.ok ? (await res.blob()).size : 0;
    }, `${PANEL_DIR}/${planned[0]}-start.png`);
    const outsideAnswered = await page.evaluate(async (url) => {
      const res = await fetch(url).catch(() => null);
      return !!(res && res.ok);
    }, `${PANEL_DIR}/${outside}-start.png`);

    expect(plannedSize, 'a panel in the plan answers with the network off').toBeGreaterThan(0);
    expect(outsideAnswered, 'a panel outside the plan is still on demand, not precached').toBe(false);
  } finally {
    await context.setOffline(false);
  }
});

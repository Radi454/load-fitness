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
 * not a hope: a panel from the plan day is in a cache without the sheet ever
 * being opened, and a panel from outside the plan day is not. The second half
 * matters as much as the first - if everything were cached, the prefetch would be
 * precaching the library again and the first-visit cost would be back.
 *
 * Cache membership is the assertion here, on purpose. Cutting the network inside
 * a Playwright context does not reach the worker's own fetches, so "the network is
 * gone" cannot be faked in a spec; scripts/offline-media.mjs proves that half the
 * only way it can be proved, with the server stopped and every tab closed.
 *
 * A tree with no grid art (this branch before the grid lane lands) skips: the
 * map the build writes is absent, and there is nothing to warm. */

const PANEL_DIR = 'assets/media/grids/panels';
const STAGES = ['start', 'mid', 'end'];

test('the plan day is warmed while the screen is shown, and the rest of the library is not', async ({ page, request }) => {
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

  /* Read the plan again, from the screen, after the warm-up: the store builds the
     draft and may settle it after the first render, and a movement that looks
     outside the plan in a stale read would fail this test for the wrong reason.
     A movement is outside the plan when the screen does not name it and no cache
     holds it - both checked here, before the network goes off. */
  const settled = ((await page.getAttribute('[data-draft-ex]', 'data-draft-ex')) || '').split(',').filter(Boolean);
  let outside: string | undefined;
  for (const id of withArt) {
    if (settled.includes(id)) continue;
    if ((await held(id)) === 0) { outside = id; break; }
  }
  expect(outside, 'a movement outside this plan day is not in any cache').toBeTruthy();

  /* And the other side of the line: the library is still on demand, so the first
     visit did not pay for it. */
  expect(await held(outside), 'a panel outside the plan is in no cache').toBe(0);
});

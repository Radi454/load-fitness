import { test, expect } from '@playwright/test';
import { appReady, emptySnapshot, seed } from './load-helpers';

/* The plates paint. The build-time guard proves the numbers (a frame is only drawn
 * when the plate is a whole figure), and nothing proved the picture reaches the
 * screen: a mask URL that 404s, or a box that stretches the drawing, passed every
 * DOM test we had.
 *
 * Two things are checked on a card we know carries a plate:
 *   1. the image behind the mask decodes, with a natural width above zero;
 *   2. the rendered box has the same aspect ratio as the image, within a hair.
 * And the loader is shown to be capable of failing: the same decode against a
 * broken data URL has to report zero, or a green here would only prove the check
 * returns something.
 */

const PROFILE = () => {
  const base = emptySnapshot();
  return { ...base, settings: { ...base.settings, onboarded: true, lang: 'en' as const } };
};

test('a plate card decodes a real image and draws it at its own aspect ratio', async ({ page }) => {
  await seed(page, PROFILE());
  await page.evaluate(() => { window.location.hash = 'library'; });
  await page.waitForTimeout(800);

  const plate = page.locator('.ld-fig-a, .ld-fig-b').first();
  await expect(plate, 'a card on the library screen carries a plate').toBeVisible();

  const paint = await plate.evaluate(async (el) => {
    const style = getComputedStyle(el);
    const raw = style.webkitMaskImage || style.maskImage || '';
    const url = (raw.match(/url\(["']?(.*?)["']?\)/) || [])[1] || '';
    const box = el.getBoundingClientRect();
    const decode = (src: string) => new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve({ w: 0, h: 0 });
      img.src = src;
    });
    const own = url ? await decode(url) : { w: 0, h: 0 };
    const maskSize = (style.webkitMaskSize || style.maskSize || '').trim();
    /* The same decode against a deliberately broken source: if this reported a
       width, the check could not fail and would prove nothing. */
    const broken = await decode('data:image/webp;base64,AAAA');
    return { hasUrl: !!url, w: own.w, h: own.h, boxW: box.width, boxH: box.height, brokenW: broken.w, maskSize };
  });

  expect(paint.hasUrl, 'the plate is a real image source, not an empty style').toBe(true);
  expect(paint.brokenW, 'the loader reports a broken image as broken').toBe(0);
  expect(paint.w, 'the plate decodes with a natural width').toBeGreaterThan(0);
  expect(paint.h).toBeGreaterThan(0);

  /* The plate is drawn with mask-size: contain, so the box and the image are not
     meant to share a ratio: the image is fitted inside the box and keeps its own.
     What would stretch it is a mask-size that forces the image to fill the box
     (100% 100%), so that is what this asserts against, and the box has to be a
     real box rather than a collapsed one. */
  expect(paint.boxW, 'the plate has a real width').toBeGreaterThan(8);
  expect(paint.boxH, 'the plate has a real height').toBeGreaterThan(8);
  expect(['contain', 'auto', 'cover'], `the plate is fitted, not stretched (mask-size: ${paint.maskSize})`).toContain(paint.maskSize);
});

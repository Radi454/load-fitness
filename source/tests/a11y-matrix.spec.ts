/* The review's matrix: عربي/إنجليزي × فاتح/داكن × 320 و390 (Ibrahim, 14 Dec 2026).
 *
 * Three things are checked on every combination, on the built app the CI is
 * pointed at, not on a fixture:
 *   1. the document says which language it is in, and lays out the right way
 *      round (lang and dir on <html>, which is what a screen reader reads);
 *   2. nothing spills sideways at 320 px — no horizontal scroll on any route;
 *   3. every piece of small text that sits on a flat, opaque surface reaches
 *      4.5:1 against it, measured from the computed colours.
 *
 * Text on a gradient, on an image, or over a translucent panel is not measured:
 * there is no single background colour to measure it against, and guessing one
 * would report a failure the screen does not have. Large text (24 px, or 18.66 px
 * bold) is held to the 3:1 the WCAG AA row asks for instead.
 *
 * The unit gate in tests/a11y-contrast.test.ts checks the same 4.5:1 rule on the
 * palette itself. This spec is the runtime half: it proves the palette reaches
 * the screen, and that a class did not paint its own colour outside the tokens.
 *
 * A screenshot of every combination goes to the run's output directory (or
 * LOAD_SHOTS_DIR), so the review has the pictures as well as the numbers.
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { emptySnapshot, seed, settle, shot } from './load-helpers';

const LANGS = ['ar', 'en'] as const;
const THEMES = ['light', 'dark'] as const;
const WIDTHS = [320, 390] as const;
const ROUTES = ['today', 'nutrition', 'progress', 'settings'] as const;

type Flat = { ratio: number; threshold: number; text: string; color: string; bg: string; size: number; where: string };

/** Every visible piece of text drawn on a flat opaque background, with its ratio. */
async function flatTextContrast(page: Page): Promise<Flat[]> {
    return page.evaluate(() => {
        type Rgba = { r: number; g: number; b: number; a: number };
        const parse = (value: string): Rgba | null => {
            const m = /^rgba?\(([^)]+)\)$/.exec(value.trim());
            if (!m) return null;
            const parts = m[1].split(/[,/]/).map((p) => parseFloat(p.trim()));
            if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
            return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
        };
        const linear = (c: number) => {
            const x = c / 255;
            return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        };
        const lum = (c: Rgba) => 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b);
        const ratio = (a: Rgba, b: Rgba) => {
            const la = lum(a);
            const lb = lum(b);
            const hi = Math.max(la, lb);
            const lo = Math.min(la, lb);
            return (hi + 0.05) / (lo + 0.05);
        };
        const flatBackground = (el: Element): Rgba | null => {
            let node: Element | null = el;
            while (node) {
                const style = getComputedStyle(node);
                if (style.backgroundImage !== 'none') return null;
                const bg = parse(style.backgroundColor);
                if (bg && bg.a >= 0.99) return bg;
                if (bg && bg.a > 0) return null;
                node = node.parentElement;
            }
            return { r: 255, g: 255, b: 255, a: 1 };
        };
        const out: Flat[] = [];
        for (const el of Array.from(document.querySelectorAll('body *'))) {
            if (el.closest('[aria-hidden="true"]')) continue;
            /* WCAG 1.4.3 exempts inactive components: a disabled button's label is
               not held to 4.5:1, and two disabled pairs in this app are under it by
               design. Measuring them would report a defect that is not one. */
            if (el.closest('button[disabled], [aria-disabled="true"], fieldset[disabled]')) continue;
            const own = Array.from(el.childNodes)
                .filter((n) => n.nodeType === Node.TEXT_NODE)
                .map((n) => (n.textContent || '').trim())
                .join(' ')
                .trim();
            if (!own) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width < 1 || rect.height < 1) continue;
            const style = getComputedStyle(el);
            if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
            const fg = parse(style.color);
            if (!fg || fg.a < 0.99) continue;
            const bg = flatBackground(el);
            if (!bg) continue;
            const size = parseFloat(style.fontSize);
            const weight = Number(style.fontWeight) || 400;
            const large = size >= 24 || (size >= 18.66 && weight >= 700);
            out.push({
                ratio: ratio(fg, bg),
                threshold: large ? 3 : 4.5,
                text: own.slice(0, 60),
                where: `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`,
                color: style.color,
                bg: `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
                size,
            });
        }
        return out;
    });
}

for (const lang of LANGS) {
    for (const theme of THEMES) {
        for (const width of WIDTHS) {
            test(`${lang} · ${theme} · ${width}px`, async ({ page }) => {
                await page.setViewportSize({ width, height: 844 });
                await seed(page, emptySnapshot({ settings: { ...emptySnapshot().settings, lang, theme } }));
                await settle(page);

                await expect(page.locator('html')).toHaveAttribute('lang', lang);
                await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
                await expect(page.locator('html')).toHaveAttribute('data-ld-theme', theme);

                for (const route of ROUTES) {
                    await page.goto(`#${route}`, { waitUntil: 'load' });
                    /* The webfont changes the width of every label, and scrollWidth
                       is measured: settle the fonts before reading the layout, or a
                       run on a cold cache measures the fallback face. */
                    await page.evaluate(() => document.fonts.ready.then(() => undefined));
                    await settle(page);
                    await shot(page, `matrix-${lang}-${theme}-${width}-${route}`);

                    const overflow = await page.evaluate(() => ({
                        scroll: document.documentElement.scrollWidth,
                        view: window.innerWidth,
                    }));
                    expect(overflow.scroll, `${route} spills sideways at ${width}px`).toBeLessThanOrEqual(overflow.view + 1);

                    const measured = await flatTextContrast(page);
                    const under = measured
                        .filter((item) => item.ratio + 0.005 < item.threshold)
                        .map((item) => `${item.ratio.toFixed(2)}:1 (needs ${item.threshold}) ${item.where} ${item.size}px ${item.color} on ${item.bg} — «${item.text}»`);
                    expect(under.slice(0, 10), `text under its contrast floor on ${route}`).toEqual([]);
                }

                await page.goto('#today', { waitUntil: 'load' });
                await settle(page);
                const add = page.getByRole('button', { name: lang === 'ar' ? /أضف أكل|أضف أول أكلة/ : /Add food|Add your first meal/ }).first();
                await expect(add).toBeVisible();
                const box = await add.boundingBox();
                expect(box, 'the add-food button has no box').not.toBeNull();
                expect(box!.y + box!.height, 'the add-food button is below the first screen').toBeLessThanOrEqual(844);
            });
        }
    }
}

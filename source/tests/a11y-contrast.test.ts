/* Light-theme text contrast (review batch 2, 14 Dec 2026: «حسّن تباين النصوص
 * الفاتحة لـ4.5:1»).
 *
 * The palette lives in src/theme.css as custom properties, and every screen
 * reads it through those names, so the check reads the file rather than a
 * screenshot: the same tokens the app renders with are the ones measured here.
 *
 * What is measured: every ink role used for text, against every surface role it
 * can sit on, in both themes. WCAG 2.2 AA asks 4.5:1 for normal text. The dark
 * theme already passed; the light theme did not, and the numbers that failed
 * are named in the test's own output.
 *
 * What is not measured: fills and icons that carry no text (the accent as a
 * button background, the logo mark). Those answer to the 3:1 non-text rule, not
 * to this one. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const sourceDir = process.cwd();
const themePath = path.join(sourceDir, 'src/theme.css');

type Tokens = Map<string, string>;

/** Every `--name: value` declaration in one block of the file, in order. */
function blockDeclarations(css: string, selector: string): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    let at = css.indexOf(selector);
    while (at >= 0) {
        const open = css.indexOf('{', at);
        const close = css.indexOf('}', open);
        const body = css.slice(open + 1, close);
        for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.push([match[1], match[2].trim()]);
        at = css.indexOf(selector, close);
    }
    return out;
}

/** The file's palette, resolved: a role that points at another role (`var(--gb-navy)`)
 *  is followed to the hex, so the pair measured is the pair painted. */
function palette(css: string): { light: Tokens; dark: Tokens } {
    const light: Tokens = new Map();
    const dark: Tokens = new Map();
    const raw = new Map<string, string>();
    for (const [name, value] of blockDeclarations(css, ':root')) {
        raw.set(name, value);
        light.set(name, value);
    }
    const resolve = (value: string, seen = 0): string | null => {
        const hex = /^#[0-9A-Fa-f]{6}$/.exec(value);
        if (hex) return value.toUpperCase();
        const ref = /^var\((--[a-z0-9-]+)\)$/.exec(value);
        if (!ref || seen > 5) return null;
        const next = raw.get(ref[1]) ?? dark.get(ref[1]);
        return next ? resolve(next, seen + 1) : null;
    };
    for (const [name, value] of blockDeclarations(css, '[data-ld-theme=dark]')) dark.set(name, value);
    const merge = (into: Tokens) => {
        for (const [name, value] of [...into]) {
            const hex = resolve(value);
            if (hex) into.set(name, hex);
            else into.delete(name);
        }
    };
    merge(light);
    for (const [name, value] of light) if (!dark.has(name)) dark.set(name, value);
    merge(dark);
    return { light, dark };
}

function linear(channel: number): number {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function ratio(a: string, b: string): number {
    const la = luminance(a);
    const lb = luminance(b);
    const hi = Math.max(la, lb);
    const lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
}

async function themes(): Promise<{ light: Tokens; dark: Tokens }> {
    const css = await readFile(themePath, 'utf8');
    assert.ok(css.includes(':root') && css.includes('[data-ld-theme=dark]'), 'theme.css must carry a :root and a dark block');
    return palette(css);
}

/* The roles that carry text. A surface the app does not paint is not listed:
   a pair nobody renders cannot fail. */
const TEXT_ROLES = ['--ld-ink', '--ld-ink-2', '--ld-ink-3', '--ld-accent-ink', '--ld-good', '--ld-warn', '--ld-danger'];
const SURFACE_ROLES = [
    '--ld-bg', '--ld-surface', '--ld-surface-2', '--ld-surface-3', '--ld-calm-2',
    '--ld-accent-soft', '--ld-good-soft', '--ld-warn-soft', '--ld-danger-soft',
];

for (const theme of ['light', 'dark'] as const) {
    test(`every text role in the ${theme} theme is 4.5:1 or better on every surface`, async (t) => {
        const tokens = (await themes())[theme];
        const failures: string[] = [];
        const worst: string[] = [];
        const unmeasured: string[] = [];
        for (const ink of TEXT_ROLES) {
            const inkValue = tokens.get(ink);
            assert.ok(inkValue, `${ink} is not a hex token in ${theme}`);
            let lowest = { ratio: Infinity, surface: '' };
            for (const surface of SURFACE_ROLES) {
                const surfaceValue = tokens.get(surface);
                /* A surface painted with rgba (the dark accent-soft) is composited
                   at runtime, so there is no single hex to measure. It is reported,
                   never guessed. */
                if (!surfaceValue) { if (!unmeasured.includes(surface)) unmeasured.push(surface); continue; }
                const r = ratio(inkValue, surfaceValue);
                if (r < lowest.ratio) lowest = { ratio: r, surface };
                if (r < 4.5) failures.push(`${ink} ${inkValue} on ${surface} ${surfaceValue}: ${r.toFixed(2)}:1`);
            }
            worst.push(`${ink} ${inkValue} worst ${lowest.ratio.toFixed(2)}:1 on ${lowest.surface}`);
        }
        t.diagnostic(worst.join('\n'));
        if (unmeasured.length) t.diagnostic(`not measurable in this theme: ${unmeasured.join(', ')}`);
        assert.deepEqual(failures, [], `under 4.5:1 in the ${theme} theme:\n${failures.join('\n')}`);
    });
}

/* The active state of a tab, a filter chip, a value tag and the «meal add» chip
 * draws its text on the accent-soft surface. It was --ld-accent (#087BFF), which
 * is 3.48:1 on that surface: the review found it on the active tab of the Today
 * screen, and the Chrome matrix failed on it in all four light combinations.
 * It is --ld-accent-ink now (#0560CE, 5.15:1).
 *
 * The dark theme's accent-soft is rgba, so this one composites it over the card
 * surface the chip sits on before measuring, which is what the screen does. */

type Rgba = { r: number; g: number; b: number; a: number };

function toRgba(value: string, lookup: (name: string) => string | undefined, seen = 0): Rgba | null {
    const text = value.trim();
    const hex = /^#([0-9A-Fa-f]{6})$/.exec(text);
    if (hex) {
        const h = hex[1];
        return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
    }
    const fn = /^rgba?\(([^)]+)\)$/.exec(text);
    if (fn) {
        const parts = fn[1].split(',').map((part) => Number(part.trim()));
        if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
            return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
        }
        return null;
    }
    const ref = /^var\((--[a-z0-9-]+)\)$/.exec(text);
    if (ref && seen < 5) {
        const next = lookup(ref[1]);
        return next ? toRgba(next, lookup, seen + 1) : null;
    }
    return null;
}

const hexOf = (c: Rgba) => `#${[c.r, c.g, c.b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;

/** What the eye sees: the translucent layer laid over what is behind it. */
function composite(front: Rgba, back: Rgba): Rgba {
    return {
        r: front.r * front.a + back.r * (1 - front.a),
        g: front.g * front.a + back.g * (1 - front.a),
        b: front.b * front.a + back.b * (1 - front.a),
        a: 1,
    };
}

for (const theme of ['light', 'dark'] as const) {
    test(`the active-state text on the accent-soft chip is 4.5:1 in the ${theme} theme`, async () => {
        const css = await readFile(themePath, 'utf8');
        const raw = new Map<string, string>();
        for (const [name, value] of blockDeclarations(css, ':root')) raw.set(name, value);
        if (theme === 'dark') {
            for (const [name, value] of blockDeclarations(css, '[data-ld-theme=dark]')) raw.set(name, value);
        }
        const lookup = (name: string) => raw.get(name);

        const ink = toRgba('var(--ld-accent-ink)', lookup);
        const soft = toRgba('var(--ld-accent-soft)', lookup);
        const surface = toRgba('var(--ld-surface)', lookup);
        assert.ok(ink && soft && surface, 'accent-ink, accent-soft and surface must resolve');

        const chip = soft.a >= 1 ? soft : composite(soft, surface);
        const measured = ratio(hexOf(ink), hexOf(chip));
        assert.ok(
            measured >= 4.5,
            `the active-state text is ${measured.toFixed(2)}:1 on the accent-soft chip in the ${theme} theme`,
        );
    });
}

/* ---- the active tab's own label ------------------------------------------
 * The matrix failed on `span.ld-tab-l` at 3.48:1 while `.ld-tab.is-on` had
 * already been changed to the accent ink: a later, more specific rule
 * (`.ld-bottomnav .ld-tab.is-on .ld-tab-l`) put the fill colour back on the
 * label. Measuring the parent element was not enough, so these two tests read
 * the rules themselves: the first checks every rule that colours a tab label,
 * the second refuses the fill colour as a text colour anywhere at all. */

type Rule = { selector: string; body: string };

function rulesOf(css: string): Rule[] {
    const out: Rule[] = [];
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        out.push({ selector: match[1].trim(), body: match[2] });
    }
    return out;
}

function colourOf(rule: Rule, lookup: (name: string) => string | undefined): Rgba | null {
    const decl = /(?:^|;)\s*color\s*:\s*([^;]+)/.exec(rule.body);
    if (!decl) return null;
    return toRgba(decl[1].trim(), lookup);
}

/** Every stylesheet the app ships, so a rule in the gym, focus or interval sheet
 *  is held to the same rule as the ones in style.css. */
async function allCss(): Promise<string> {
    const { readdir } = await import('node:fs/promises');
    const root = path.join(sourceDir, 'src');
    const files: string[] = [];
    const walk = async (dir: string) => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) await walk(full);
            else if (entry.name.endsWith('.css')) files.push(full);
        }
    };
    await walk(root);
    files.sort();
    const parts: string[] = [];
    for (const file of files) parts.push(await readFile(file, 'utf8'));
    return parts.join('\n');
}

async function lightLookup(): Promise<(name: string) => string | undefined> {
    const css = await readFile(themePath, 'utf8');
    const raw = new Map<string, string>();
    for (const [name, value] of blockDeclarations(css, ':root')) raw.set(name, value);
    return (name: string) => raw.get(name);
}

test('every rule that colours an active tab label reaches 4.5:1 on the chip', async (t) => {
    const lookup = await lightLookup();
    const soft = toRgba('var(--ld-accent-soft)', lookup);
    assert.ok(soft, 'accent-soft must resolve');
    const chip = hexOf(soft);
    const css = await allCss();
    const measured: string[] = [];
    const under: string[] = [];
    for (const rule of rulesOf(css)) {
        if (!/\.ld-tab-l\b/.test(rule.selector)) continue;
        if (!/\.is-on\b|\.is-active\b|aria-pressed/.test(rule.selector)) continue;
        const colour = colourOf(rule, lookup);
        if (!colour) continue;
        const measuredRatio = ratio(hexOf(colour), chip);
        measured.push(`${rule.selector}: ${measuredRatio.toFixed(2)}:1`);
        if (measuredRatio < 4.5) under.push(`${rule.selector}: ${measuredRatio.toFixed(2)}:1 (${hexOf(colour)} on ${chip})`);
    }
    t.diagnostic(measured.join('\n'));
    assert.deepEqual(under, []);
});

/* The fill colour is for fills, borders and icons. A rule that paints text with
 * it is either a mistake or needs the large-text exemption, and both have to be
 * said here rather than discovered in a review:
 *   .ld-logo              the brand mark, an SVG icon (currentColor), not text
 *   .ld-stat-v.is-accent  a 29 px bold number: 3.97:1 on the card, which clears the
 *                         3:1 row because large text starts at 24 px, or at 18.66 px
 *                         when it is bold. 29 px bold is large text. */
const ACCENT_AS_TEXT_ALLOWED = new Set(['.ld-logo', '.ld-stat-v.is-accent']);

test('no rule paints text with the accent fill colour', async () => {
    const css = await allCss();
    const found = new Set<string>();
    for (const rule of rulesOf(css)) {
        if (!/(?:^|;)\s*color\s*:\s*var\(--ld-accent\)/.test(rule.body)) continue;
        found.add(rule.selector);
    }
    assert.deepEqual([...found].sort(), [...ACCENT_AS_TEXT_ALLOWED].sort());
});

/* The other direction: text drawn in the on-accent colour on a flat accent fill.
 * White on --ld-accent (#087BFF) is 3.97:1, so any rule that fills with the
 * accent and writes on it in white is under the floor unless the fill is the
 * darker accent ink (white on #0560CE is 5.88:1).
 *
 * `.ld-btn-primary` is the one exception and it is not really one: the rule in
 * the base sheet is superseded later in the same file by
 * `background: var(--ld-grad-primary)`, so the button's real background is the
 * brand gradient and has no single colour to measure. The matrix skips gradient
 * backgrounds for the same reason. */
const ON_ACCENT_ON_FLAT_ACCENT_ALLOWED = new Set(['.ld-btn-primary']);

test('no rule writes on-accent text on a flat accent fill', async () => {
    const css = await allCss();
    const found = new Set<string>();
    for (const rule of rulesOf(css)) {
        const colour = /(?:^|;)\s*color\s*:\s*var\(--ld-on-accent\)/.test(rule.body);
        const fill = /(?:^|;)\s*background(?:-color)?\s*:\s*var\(--ld-accent\)\s*(?:;|$)/.test(rule.body);
        if (colour && fill) found.add(rule.selector);
    }
    assert.deepEqual([...found].sort(), [...ON_ACCENT_ON_FLAT_ACCENT_ALLOWED].sort());
});

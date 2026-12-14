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

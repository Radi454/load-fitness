import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { EX_GRID, GRID_PANEL, GRID_SOURCE } from '../src/data/grids';
import { EX_BY_ID } from '../src/data/exercises';
import { gt } from '../src/features/workout/ui/i18n';

/* Every exercise with an approved grid shows three panels cut from one approved
 * strip, with the stage names as interface text (the strip's own captions are
 * 6 px tall at the size the sheet shows them).
 *
 * The strip is the art: it lives in source-art/grids, which is not published and
 * not precached. The panels are derived and are what the app serves. Both are
 * held to their hashes here, because the failure this prevents is silent - a
 * re-exported or re-rendered page, or a panel from a different version of the
 * strip, would still render and still look plausible.
 *
 * sources: source-art/grids/<id>-v<N>.png, 1728x517, the approved strip
 * panels:  assets/media/grids/panels/<id>-<stage>.png, 576x440
 * faces:   the head of a strip that is expected to be re-rendered, where one is
 *          on record; a strip without a baseline is held by its hashes alone.
 */
const repoDir = path.resolve(process.cwd(), '..');
const gridsDir = path.join(repoDir, 'assets/media/grids');

type Panel = { exercise: string; stage: string; file: string; width: number; height: number; sha256: string };
type Source = { file: string; version: number; width: number; height: number; background: number; sha256: string; faceSha256?: string };
type Manifest = { crop: { panelWidth: number; height: number }; sources: Record<string, Source>; panels: Panel[] };
type Features = { headTop: number; eyeX: number; eyeY: number; headWidth: number; lowerDark: number };

const manifest: Manifest = JSON.parse(readFileSync(path.join(gridsDir, 'panels.json'), 'utf8'));
const faces: Record<string, { mode: string; boxes: number[][]; sha256: string; features: Features[] }> = JSON.parse(
    readFileSync(path.join(gridsDir, 'faces.json'), 'utf8'),
);
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

function pngSize(file: string) {
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG', `${file} is a PNG`);
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('every approved grid is wired to a real exercise, in reading order', () => {
    const wired = Object.keys(EX_GRID).sort();
    assert.deepEqual(wired, Object.keys(manifest.sources).sort(), 'the app maps exactly the strips on record');
    assert.ok(wired.length > 0, 'there is at least one approved grid');
    for (const id of wired) {
        assert.ok(EX_BY_ID[id], `${id} is an exercise in the library`);
        /* Reading order, not file order: the start comes first and the row is
           laid out by the page's direction. */
        assert.deepEqual(EX_GRID[id].panels.map((p) => p.stage), ['start', 'mid', 'end'], `${id} reads start, mid-point, end`);
        assert.equal(new Set(EX_GRID[id].panels.map((p) => p.src)).size, 3, `${id} uses three different files`);
        for (const panel of EX_GRID[id].panels) {
            assert.match(panel.src, /^\.\/assets\/media\/grids\/panels\/[a-z0-9-]+\.png$/, `${id} ${panel.stage} is a static file`);
        }
        assert.equal(EX_GRID[id].panels[0].src, `./assets/media/grids/panels/${id}-start.png`, `${id} follows the panel naming`);
        assert.equal(GRID_SOURCE[id].version, manifest.sources[id].version, `${id} reports the strip version it was cut at`);
    }
});

test('each panel is the approved strip cut to one panel, caption off, nothing resampled', () => {
    assert.equal(manifest.crop.panelWidth, GRID_PANEL.width);
    assert.equal(manifest.crop.height, GRID_PANEL.height);
    assert.equal(GRID_PANEL.width, 1728 / 3, 'three panels of the approved strip');
    assert.equal(manifest.panels.length, Object.keys(EX_GRID).length * 3, 'three panels per grid, no more');
    for (const id of Object.keys(EX_GRID)) {
        for (const panel of EX_GRID[id].panels) {
            const entry = manifest.panels.find((p) => p.exercise === id && p.stage === panel.stage);
            assert.ok(entry, `${id} ${panel.stage} has a manifest entry`);
            assert.equal(`./${entry.file}`, panel.src, `${id} ${panel.stage} points at the file the script cut`);
            const file = path.join(repoDir, entry.file);
            assert.deepEqual(pngSize(file), { width: GRID_PANEL.width, height: GRID_PANEL.height }, `${id} ${panel.stage} is one panel`);
            assert.equal(sha256(file), entry.sha256, `${id} ${panel.stage} is the file the script wrote`);
        }
    }
});

test('the approved strips are untouched, and they live where the site does not publish', () => {
    for (const [id, source] of Object.entries(manifest.sources)) {
        assert.ok(EX_GRID[id], `${id} is wired`);
        assert.ok(source.file.startsWith('source-art/grids/'), `${id}'s master is outside the published tree`);
        assert.equal(source.file, `source-art/grids/${id}-v${source.version}.png`, `${id}'s master follows the naming`);
        const file = path.join(repoDir, source.file);
        assert.deepEqual(pngSize(file), { width: 1728, height: 517 }, `${id}'s approved strip is 1728x517`);
        assert.equal(sha256(file), source.sha256, `${id}'s approved strip is the one that was approved`);
        /* The master must not also sit in the tree Pages serves: that was a real
           leak - 761 KB of unapproved-to-publish source art in the artifact. */
        assert.equal(existsSync(path.join(repoDir, 'assets/media/grids', `${id}-v${source.version}.png`)), false,
            `${id}'s master is not in assets/`);
    }
});

test('a face baseline, where one exists, is the face of the strip that was cut', () => {
    for (const [id, face] of Object.entries(faces)) {
        assert.ok(EX_GRID[id], `${id} has a grid`);
        assert.ok(face.mode === 'pixels' || face.mode === 'features', `${id} face is held to a known mode`);
        assert.equal(face.boxes.length, 3, `${id} has one face box per panel`);
        for (const box of face.boxes) {
            assert.equal(box.length, 4, `${id} face box is a rectangle`);
            assert.ok(box[0] >= 0 && box[1] >= 0 && box[2] <= 1728 && box[3] <= 517 && box[0] < box[2] && box[1] < box[3],
                `${id} face box ${box.join(',')} sits inside the strip`);
        }
        assert.match(face.sha256, /^[0-9a-f]{64}$/, `${id} face hash is a sha256`);
        assert.equal(manifest.sources[id].faceSha256, face.sha256, `${id}: the strip cut and the face on record agree`);
        if (face.mode === 'features') {
            /* A re-rendered strip cannot be held to the pixel, so it is held to
               the measurements: a missing entry would silently pass the gate. */
            assert.equal(face.features.length, 3, `${id} records the features of every panel`);
            for (const f of face.features) {
                for (const key of ['headTop', 'eyeX', 'eyeY', 'headWidth', 'lowerDark'] as const) {
                    assert.equal(typeof f[key], 'number', `${id} records ${key}`);
                }
                assert.ok(f.headWidth > 0 && f.lowerDark > 0, `${id} feature measurements are real`);
            }
        }
    }
});

test('every stage has a name in both languages', () => {
    for (const stage of ['start', 'mid', 'end'] as const) {
        const key = `grid${stage[0].toUpperCase()}${stage.slice(1)}`;
        for (const lang of ['en', 'ar'] as const) {
            const label = gt(lang, key);
            assert.ok(label && label !== key, `${key} resolves in ${lang}`);
        }
    }
    assert.equal(gt('ar', 'gridStart'), 'البداية');
    assert.equal(gt('ar', 'gridEnd'), 'النهاية');
});

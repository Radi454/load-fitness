import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { EX_GRID, GRID_PANEL } from '../src/data/grids';
import { EX_BY_ID } from '../src/data/exercises';
import { gt } from '../src/features/workout/ui/i18n';

/* Two exercises show an approved full-colour grid instead of the tinted drawing.
 * The approved files are 1728x517 strips with the stage name baked in; the sheet
 * shows one file per panel with the stage as interface text, so the panels are
 * cut out of those strips by source/scripts/grid-panels.py. The guard here is
 * that the wiring still points at those exact files, that the files are still
 * the ones the script cut (hash and pixel size), and that the approved strips
 * they came from are unchanged. A crop that was quietly resampled, a strip that
 * was re-exported, or a typo in an id would all show the reviewer something he
 * did not approve, and none of them would fail anything else. */
const repoDir = path.resolve(process.cwd(), '..');

type Panel = { exercise: string; stage: string; file: string; width: number; height: number; sha256: string };
type Manifest = {
    crop: { panelWidth: number; height: number };
    sources: Record<string, { file: string; width: number; height: number; sha256: string; faceSha256: string }>;
    panels: Panel[];
};

const manifest: Manifest = JSON.parse(readFileSync(path.join(repoDir, 'assets/media/grids/panels.json'), 'utf8'));
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

function pngSize(file: string) {
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG', `${file} is a PNG`);
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('both approved grids are wired to their exercises, in reading order', () => {
    assert.deepEqual(Object.keys(EX_GRID).sort(), ['bench-press', 't-bar-row']);
    for (const [id, grid] of Object.entries(EX_GRID)) {
        assert.ok(EX_BY_ID[id], `${id} is an exercise in the library`);
        /* Reading order, not file order: the start comes first and the row is
           laid out by the page's direction. */
        assert.deepEqual(grid.panels.map((p) => p.stage), ['start', 'mid', 'end'], `${id} reads start, mid-point, end`);
        for (const panel of grid.panels) {
            assert.match(panel.src, /^\.\/assets\/media\/grids\/panels\/[a-z0-9-]+\.png$/, `${id} ${panel.stage} is a static file`);
        }
        assert.equal(new Set(grid.panels.map((p) => p.src)).size, 3, `${id} uses three different files`);
    }
});

test('each panel is the approved strip cut to one panel, caption off, nothing resampled', () => {
    assert.equal(manifest.crop.panelWidth, GRID_PANEL.width);
    assert.equal(manifest.crop.height, GRID_PANEL.height);
    assert.equal(GRID_PANEL.width, 1728 / 3, 'three panels of the approved strip');
    for (const [id, grid] of Object.entries(EX_GRID)) {
        for (const panel of grid.panels) {
            const entry = manifest.panels.find((p) => p.exercise === id && p.stage === panel.stage);
            assert.ok(entry, `${id} ${panel.stage} has a manifest entry`);
            assert.equal(`./${entry.file}`, panel.src, `${id} ${panel.stage} points at the file the script cut`);
            const file = path.join(repoDir, entry.file);
            assert.deepEqual(pngSize(file), { width: GRID_PANEL.width, height: GRID_PANEL.height }, `${id} ${panel.stage} is one panel`);
            assert.equal(sha256(file), entry.sha256, `${id} ${panel.stage} is the file the script wrote`);
        }
    }
});

test('the face is the approved character\'s, and the manifest says so', () => {
    /* A strip once came back with the grip fixed and a moustache added: a whole
       re-rendered character, caught by eye and only by eye. The face boxes are
       measured once on the approved strips; the script refuses a strip whose
       face pixels moved, and this holds the two records of that hash together so
       a strip cannot be swapped in without the manifest following it. */
    const faces: Record<string, { boxes: number[][]; sha256: string }> = JSON.parse(
        readFileSync(path.join(repoDir, 'assets/media/grids/faces.json'), 'utf8'),
    );
    for (const id of Object.keys(EX_GRID)) {
        const face = faces[id];
        assert.ok(face, `${id} has an approved face on record`);
        assert.equal(face.boxes.length, 3, `${id} has one face box per panel`);
        for (const box of face.boxes) {
            assert.equal(box.length, 4, `${id} face box is a rectangle`);
            assert.ok(box[0] >= 0 && box[1] >= 0 && box[2] <= 1728 && box[3] <= 517 && box[0] < box[2] && box[1] < box[3],
                `${id} face box ${box.join(',')} sits inside the strip`);
        }
        assert.match(face.sha256, /^[0-9a-f]{64}$/, `${id} face hash is a sha256`);
        assert.equal(manifest.sources[id].faceSha256, face.sha256, `${id}: the strip cut and the face on record agree`);
    }
});

test('the approved strips themselves are untouched', () => {
    for (const [id, source] of Object.entries(manifest.sources)) {
        assert.ok(EX_GRID[id], `${id} is wired`);
        const file = path.join(repoDir, source.file);
        assert.deepEqual(pngSize(file), { width: 1728, height: 517 }, `${id}'s approved strip is 1728x517`);
        assert.equal(sha256(file), source.sha256, `${id}'s approved strip is the one he accepted`);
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

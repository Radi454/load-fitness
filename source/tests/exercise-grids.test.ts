import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EX_GRID } from '../src/data/grids';
import { EX_BY_ID } from '../src/data/exercises';

/* Two exercises show an approved full-colour grid instead of the tinted drawing.
 * The grid is the file the reviewer accepted, so the guard is that the path
 * resolves, that the pixels are the approved ones (1728x517), and that every id
 * in the map is a real exercise - a typo would otherwise leave the sheet quietly
 * showing the old art. */
const repoDir = path.resolve(process.cwd(), '..');
const APPROVED = { width: 1728, height: 517 };

function pngSize(file: string) {
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG', `${file} is a PNG`);
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('the two approved grids are wired to their exercises, at their own size', () => {
    assert.deepEqual(Object.keys(EX_GRID).sort(), ['bench-press', 't-bar-row']);
    for (const [id, url] of Object.entries(EX_GRID)) {
        assert.ok(EX_BY_ID[id], `${id} is an exercise in the library`);
        assert.match(url, /^\.\/assets\/media\/grids\/[a-z0-9-]+\.png$/, `${id} points at a static file, not a bundled import`);
        const file = path.join(repoDir, url.replace('./', ''));
        assert.deepEqual(pngSize(file), APPROVED, `${id}'s grid is the approved 1728x517 file`);
    }
});

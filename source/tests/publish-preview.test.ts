import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

/* The publish step writes into a directory; it must never clear one. `--out` used
 * to remove its target recursively before staging, so a mistyped path deleted
 * whatever was there. The refusal is the point of this test, and so is the file
 * that is still on disk afterwards. */
/* The runner compiles these tests into .tmp/tests, so the script is found from
   the package root rather than from this file's own directory. */
const script = path.resolve(process.cwd(), 'scripts', 'publish-preview.mjs');

test('publishing into a directory that already holds something is refused, and nothing is removed', async () => {
    assert.ok(existsSync(script), `the publish script is where the test looks for it: ${script}`);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'load-publish-'));
    const target = path.join(dir, '241dcaa');
    await mkdir(target, { recursive: true });
    const kept = path.join(target, 'notes.txt');
    await writeFile(kept, 'this file is not the publish step\'s to delete\n');

    const run = spawnSync(process.execPath, [script, '--out', target], { encoding: 'utf8' });

    assert.notEqual(run.status, 0, 'the run has to fail rather than write over a full directory');
    assert.match(`${run.stdout}${run.stderr}`, /already holds 1 entry/);
    assert.ok(existsSync(kept), 'the file that was there is still there');
    assert.equal(await readFile(kept, 'utf8'), 'this file is not the publish step\'s to delete\n');
});

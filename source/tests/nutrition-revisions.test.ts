import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/* A food's revision is the version of its numbers.
 *
 * A logged entry freezes its own snapshot and asks the catalog for
 * `get(foodId, revision)`. If a release changes a food's numbers and keeps the
 * revision, that lookup answers with the new numbers under the old name, and the
 * entry's snapshot stops meaning anything: nothing on the device can tell the two
 * apart. This walks every release still on disk, in order, and fails when a food's
 * values changed while its revision stayed the same.
 *
 * Measured on the tree before the fix: 14 foods changed between 2026.12.2 and
 * 2026.12.3 under revision 1 (usda-171890, usda-168820, usda-171017, usda-171413,
 * usda-748608, usda-169098, usda-746782, eg-roz-bel-laban, usda-172237,
 * usda-169640, usda-171267, usda-2710606, usda-174852, usda-173227). They carry
 * revision 2 from 2026.12.9 on. */

/* The catalog lives at the repository root, and the suite bundles every test into
   .tmp/tests first, so the file's own location says nothing about where it is. */
function findCatalogDir(): string {
    let dir = import.meta.dirname;
    for (let i = 0; i < 6; i += 1) {
        const candidate = path.join(dir, 'data', 'nutrition', 'manifest.json');
        if (existsSync(candidate)) return path.join(dir, 'data', 'nutrition');
        dir = path.resolve(dir, '..');
    }
    throw new Error('data/nutrition/manifest.json is not above this test file');
}

const DATA = findCatalogDir();
const RELEASE = /^\d{4}\.\d{1,2}\.\d+$/;

/** What a revision is about: the numbers, and the basis they are per. A name, a
 *  synonym or a value status can change without moving it. */
function values(record: Record<string, any>): string {
    return JSON.stringify({
        nutrients: record.nutrients,
        basis: record.basis,
        density: record.density ?? null,
        portions: (record.portions ?? []).map((p: any) => [p.id, p.amount, p.unit]),
    });
}

async function releaseRecords(release: string): Promise<Map<string, Record<string, any>>> {
    const dir = path.join(DATA, release, 'foods');
    const out = new Map<string, Record<string, any>>();
    for (const file of await readdir(dir)) {
        const shard = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
        for (const [foodId, record] of Object.entries(shard.foods)) out.set(foodId, record as Record<string, any>);
    }
    return out;
}

const order = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/* The pair the rule was introduced to repair. Those two releases are on disk and
   immutable: the rule is applied from 2026.12.3 onwards, and the repair itself is
   asserted below, by name. */
const HISTORICAL = ['2026.12.2', '2026.12.3'];

const REPAIRED = [
    'usda-171890', 'usda-168820', 'usda-171017', 'usda-171413', 'usda-748608', 'usda-169098', 'usda-746782',
    'eg-roz-bel-laban', 'usda-172237', 'usda-169640', 'usda-171267', 'usda-2710606', 'usda-174852', 'usda-173227',
];

test('a food whose numbers changed carries a new revision', async () => {
    const releases = (await readdir(DATA)).filter((name) => RELEASE.test(name)).sort(order);
    assert.ok(releases.length >= 2, `at least two releases on disk to compare, found ${releases.length}`);

    const failures: string[] = [];
    for (let i = 1; i < releases.length; i += 1) {
        if (releases[i - 1] === HISTORICAL[0] && releases[i] === HISTORICAL[1]) continue;
        const before = await releaseRecords(releases[i - 1]);
        const after = await releaseRecords(releases[i]);
        for (const [foodId, old] of before) {
            const now = after.get(foodId);
            if (!now) continue;
            if (values(old) === values(now)) continue;
            if (old.revision !== now.revision) continue;
            failures.push(`${foodId}: values changed ${releases[i - 1]} -> ${releases[i]} at revision ${now.revision}`);
        }
    }
    assert.deepEqual(failures, [], `these foods changed without a new revision:\n  ${failures.join('\n  ')}`);
});

test('the 14 foods repaired from the 2026.12.3 release carry a revision above 1', async () => {
    const releases = (await readdir(DATA)).filter((name) => RELEASE.test(name)).sort(order);
    const current = await releaseRecords(releases[releases.length - 1]);
    const wrong = REPAIRED.filter((foodId) => {
        const record = current.get(foodId);
        return !record || !(record.revision > 1);
    });
    assert.deepEqual(wrong, [], 'these foods still claim revision 1 for numbers that changed');

    const before = await releaseRecords(HISTORICAL[0]);
    const after = await releaseRecords(HISTORICAL[1]);
    for (const foodId of REPAIRED) {
        assert.equal(values(current.get(foodId) as Record<string, any>), values(after.get(foodId) as Record<string, any>), `${foodId} carries the numbers the fix was made for`);
        assert.notEqual(values(before.get(foodId) as Record<string, any>), values(after.get(foodId) as Record<string, any>), `${foodId} is one of the foods whose numbers changed`);
    }
});

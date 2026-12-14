/* The Egyptian coverage sample as an acceptance test (plan §1 and §5).
 *
 * The sample is not in the repository yet: the project owner approves the
 * classification first, so it lives outside the tree until then. This file reads
 * it from `LOAD_EGYPTIAN_SAMPLE`, or from `<repo>/../egyptian-sample.json`, and
 * skips when it is not there. CI stays green, and the day he approves it is a
 * copy and a commit rather than a build.
 *
 * What it asserts, for each of the 100 queries: the record the query means is the
 * first result. Where this release carries no such food, the query must return
 * nothing at all rather than a plausible neighbour, which is the plan's «مفيش
 * صنف مطابق» case. It also reports, per coverage group, how many queries reach
 * their record and how many of those have a documented portion to log by piece.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { FoodSummary } from '../src/features/nutrition/contracts/foods';
import { searchIndex } from '../src/features/nutrition/catalog/search';

const sourceDir = process.cwd();
const repoDir = path.resolve(sourceDir, '..');
const outRoot = path.join(repoDir, 'data/nutrition');

type SampleQuery = { q: string; means: string; expect: string | null; class?: string; note?: string };
type Sample = { version: number; groups: Array<{ id: string; ar: string; queries: SampleQuery[] }> };

/* The sample is in the tree now (data/egyptian-sample.json): the owner asked for
   it back on 14 Dec 2026, so these tests run instead of skipping.
   LOAD_EGYPTIAN_SAMPLE still points at another file, for measuring a different
   release. */
const samplePath = process.env.LOAD_EGYPTIAN_SAMPLE ?? path.join(repoDir, 'data/egyptian-sample.json');
const absent = !existsSync(samplePath)
    ? `the Egyptian sample is missing: put it at ${samplePath} or set LOAD_EGYPTIAN_SAMPLE`
    : false;

async function load(): Promise<{ sample: Sample; index: { foods: FoodSummary[] }; records: Map<string, any> }> {
    const manifest = JSON.parse(await readFile(path.join(outRoot, 'manifest.json'), 'utf8'));
    const releaseDir = path.join(outRoot, manifest.releaseId);
    const index = JSON.parse(await readFile(path.join(releaseDir, 'index.json'), 'utf8'));
    const records = new Map<string, any>();
    for (const file of manifest.files.filter((entry: { path: string }) => entry.path.startsWith('foods/'))) {
        const shard = JSON.parse(await readFile(path.join(releaseDir, file.path), 'utf8'));
        for (const [id, record] of Object.entries(shard.foods)) records.set(id, record);
    }
    const sample: Sample = JSON.parse(await readFile(samplePath, 'utf8'));
    return { sample, index, records };
}

test('the Egyptian sample is 100 queries in the four coverage groups', { skip: absent }, async () => {
    const { sample } = await load();
    assert.equal(sample.groups.length, 4, 'the sample should have the plan\'s four coverage groups');
    const total = sample.groups.reduce((sum, group) => sum + group.queries.length, 0);
    assert.equal(total, 100, `the sample has ${total} queries, the plan\'s target is 100`);
    for (const group of sample.groups) {
        for (const item of group.queries) {
            assert.ok(item.q && item.q.length > 0, `${group.ar}: a query has no text`);
            assert.ok(item.expect === null || typeof item.expect === 'string', `${item.q}: expect must be an id or null`);
        }
    }
});

test('every reference answer names a record this release carries', { skip: absent }, async () => {
    const { sample, index } = await load();
    const known = new Set(index.foods.map((row) => row.foodId));
    for (const group of sample.groups) {
        for (const item of group.queries) {
            if (item.expect === null) continue;
            assert.ok(known.has(item.expect), `«${item.q}» expects ${item.expect}, which is not in the release`);
        }
    }
});

test('each query reaches the record it means, or returns no match at all', { skip: absent }, async (t) => {
    const { sample, index, records } = await load();
    const byGroup: string[] = [];
    for (const group of sample.groups) {
        let resolves = 0;
        let withPortion = 0;
        const misses: string[] = [];
        for (const item of group.queries) {
            const hits = searchIndex(index.foods, item.q, 5).map((hit) => hit.row.foodId);
            if (item.expect === null) {
                /* The plan's no-match case: no record for this food, so nothing
                   may answer as if there were one. */
                assert.deepEqual(hits, [], `«${item.q}» has no record in this release and must return no match`);
                misses.push(item.q);
                continue;
            }
            assert.equal(hits[0] ?? null, item.expect, `«${item.q}» should lead with ${item.expect}, got ${hits[0] ?? 'nothing'}`);
            resolves += 1;
            const record = records.get(item.expect);
            if (record?.portions?.length) withPortion += 1;
        }
        byGroup.push(`${group.ar}: ${resolves}/${group.queries.length} reach their record, ${withPortion} of them with a documented portion, ${misses.length} still a named miss`);
    }
    t.diagnostic(byGroup.join('\n'));
});

test('the Egyptian sample has no wrong result', { skip: absent }, async (t) => {
    const { sample, index, records } = await load();
    /* A query that means food A must never lead with food B. The reference answer
       is the guard: anything else that ranks first is a wrong result, and this is
       the class the plan puts first because it logs a different food. */
    const wrong: string[] = [];
    for (const group of sample.groups) {
        for (const item of group.queries) {
            if (item.expect === null) continue;
            const first = searchIndex(index.foods, item.q, 1)[0]?.row.foodId ?? null;
            if (first !== null && first !== item.expect) {
                const name = records.get(first)?.names?.ar ?? first;
                wrong.push(`«${item.q}» leads with ${name} (${first}), means ${item.expect}`);
            }
        }
    }
    t.diagnostic(`${wrong.length} wrong result(s)`);
    assert.deepEqual(wrong, []);
});

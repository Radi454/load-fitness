/* The nutrition catalog path's tests (plan §5, sub-agent A).
 *
 * A thin wrapper: the checks themselves are scripts/nutrition/lib/checks.mjs, the
 * same function `node scripts/nutrition/verify.mjs` runs. Nothing is asserted
 * twice and nothing is re-implemented here, so a check added for the build is a
 * check CI runs.
 *
 * The catalog is generated data, so these tests fail if it was not built. That is
 * the point: the data is committed, and a commit that changes the build without
 * rebuilding shows up here. */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { runChecks } from '../scripts/nutrition/lib/checks.mjs';
import { NUTRIENTS, NUTRIENT_IDS, scaleNutrients } from '../src/features/nutrition/contracts/nutrients';
import { basisUnit, convertMeasure } from '../src/features/nutrition/contracts/foods';
import { resolveQuantity } from '../src/features/nutrition/contracts/log';
import { normalizeText, tokenize } from '../src/features/nutrition/catalog/normalize';
import { buildSearchText, scoreRow, searchIndex } from '../src/features/nutrition/catalog/search';
import { allShards, shardOf } from '../src/features/nutrition/catalog/shard';
import { assertCatalogManifest, MANIFEST_SCHEMA_VERSION, CatalogError } from '../src/features/nutrition/catalog/manifest';
import { createCatalog } from '../src/features/nutrition/catalog/catalog';

const bridge = {
    NUTRIENTS,
    NUTRIENT_IDS,
    normalizeText,
    tokenize,
    buildSearchText,
    scoreRow,
    searchIndex,
    allShards,
    shardOf,
    assertCatalogManifest,
    scaleNutrients,
    basisUnit,
    convertMeasure,
    resolveQuantity,
    MANIFEST_SCHEMA_VERSION,
    CatalogError,
    createCatalog,
};

/* `npm test` runs from source/. */
const outRoot = path.resolve(process.cwd(), '..', 'data/nutrition');

test('the built catalog passes every contract and reader check', async () => {
    const failures = await runChecks({ outRoot, bridge });
    assert.deepEqual(failures, [], `catalog checks failed:\n${failures.join('\n')}`);
});

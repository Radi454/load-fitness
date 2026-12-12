/* The one place the scripts import the app's TypeScript from.
 *
 * The nutrient crosswalk, the search ranking, the shard function and the Arabic
 * normalisation all live in the app source, next to the contracts they serve.
 * The build must use exactly those, not a copy, so this file re-exports them and
 * lib/bridge.mjs bundles it for Node with esbuild. A copy of the crosswalk in a
 * script would be a second source of truth, which is how catalogs drift. */

export { NUTRIENTS, NUTRIENT_IDS, toCanonical, scaleNutrients } from '../../../src/features/nutrition/contracts/nutrients';
export { basisUnit, convertMeasure } from '../../../src/features/nutrition/contracts/foods';
export { resolveQuantity } from '../../../src/features/nutrition/contracts/log';
export { normalizeText, tokenize } from '../../../src/features/nutrition/catalog/normalize';
export { buildSearchText, searchIndex, scoreRow } from '../../../src/features/nutrition/catalog/search';
export { shardOf, SHARD_COUNT, allShards } from '../../../src/features/nutrition/catalog/shard';
export { assertCatalogManifest, MANIFEST_SCHEMA_VERSION } from '../../../src/features/nutrition/catalog/manifest';
export { createCatalog } from '../../../src/features/nutrition/catalog/catalog';

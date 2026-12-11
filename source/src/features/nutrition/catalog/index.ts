/* The catalog path's public surface (plan §5, sub-agent A).
 *
 * Path C imports from here and from the frozen contracts. Nothing in this
 * folder touches React, IndexedDB or the app shell: it fetches static JSON and
 * ranks names. See README.md for the data layout and how a release is built. */

export { createCatalog } from './catalog';
export type { Catalog, CatalogIndex, CatalogOptions, CatalogStorage, FetchLike } from './catalog';
export { CatalogError, assertCatalogManifest, MANIFEST_SCHEMA_VERSION } from './manifest';
export type { CatalogManifest, CatalogSource, CoverageReport, NutrientField, RecipeBook } from './manifest';
export { buildSearchText, scoreRow, searchIndex } from './search';
export type { ScoredHit, SearchOptions } from './search';
export { COOKED_WORDS, RAW_WORDS, isArabicScript, normalizeText, toAsciiDigits, tokenize } from './normalize';
export { SHARD_COUNT, allShards, shardOf } from './shard';

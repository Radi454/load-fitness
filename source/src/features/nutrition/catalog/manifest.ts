/* The source manifest for one catalog release (plan §3).
 *
 * One file per release, written by scripts/nutrition/build.mjs and fetched by
 * the reader before anything else. It answers, for every number the catalog
 * shows: which dataset, which download version, which licence, which nutrient
 * fields were mapped, when a human last reviewed it, and the checksum of the
 * file it was built from.
 *
 * The reader refuses a manifest it does not understand rather than guessing. */

import type { FoodProvider, Preparation, ValueStatus } from '../contracts/foods';

export const MANIFEST_SCHEMA_VERSION = 1;

/** One nutrient, as the source names it and as we map it. */
export type NutrientField = {
    nutrientId: string;
    usdaNumber: string;
    usdaFdcId: number;
    usdaName: string;
    unit: string;
};

export type CatalogSource = {
    provider: FoodProvider;
    title: string;
    /** The release the download carries, e.g. '2026-10-29'. */
    datasetVersion: string;
    releasedAt: string;
    url: string;
    downloadFile: string;
    format: 'csv' | 'json';
    /** SHA-256 of the downloaded archive, so the build is reproducible. */
    sha256: string;
    bytes: number;
    license: string;
    licenseUrl: string;
    attribution: string;
    nutrientFields: NutrientField[];
    /** How many records from this source are in the catalog. */
    foodCount: number;
    /** Date a person last reviewed this source's selection and names. */
    reviewedAt: string;
};

export type RecipeBook = {
    id: string;
    version: string;
    reviewedAt: string;
    license: string;
    count: number;
    /** How the per-100 g numbers were computed, in the user's words. */
    basis: string;
};

export type CatalogCounts = {
    foods: number;
    byProvider: Record<string, number>;
    byPreparation: Record<string, number>;
    byValueStatus: Record<string, number>;
    /** How many records state their numbers per 100 g and how many per 100 ml. */
    byBasis: Record<string, number>;
    /** Foods that carry a documented density, so g and ml can both be logged. */
    withDensity: number;
    /** Foods that carry at least one documented portion with a weight. */
    withPortionWeight: number;
    /** Foods that are grams only, because no weight is documented anywhere. */
    gramsOnly: number;
};

/** One density in the release, with the source row it came from. Published so a
 *  reviewer can check the conversion without re-running the build. */
export type DensityEvidence = { foodId: string; gramsPerMl: number; source: string };

/** A nutrient the contract maps that this release simply does not carry.
 *  Not an error: the value is stored as null and the food card says so. */
export type AbsentNutrient = { nutrientId: string; provider: FoodProvider; usdaNumber: string };

export type CoverageReport = {
    sampleSize: number;
    /** Share of the sample whose answer is in the first five results. */
    top5HitRate: number;
    /** Share of the sample with any match at all. */
    anyHitRate: number;
    missing: string[];
};

export type CatalogManifest = {
    schemaVersion: typeof MANIFEST_SCHEMA_VERSION;
    releaseId: string;
    catalogVersion: number;
    builtAt: string;
    builder: { name: string; node: string; command: string };
    sources: CatalogSource[];
    recipeBook: RecipeBook | null;
    counts: CatalogCounts;
    /** Every documented density in the release. */
    densities: DensityEvidence[];
    reconciliation: { checked: number; absent: AbsentNutrient[]; conflicts: string[] };
    coverage: CoverageReport;
    files: { path: string; sha256: string; bytes: number }[];
};

export class CatalogError extends Error {}

const PREPARATIONS: Preparation[] = ['raw', 'cooked', 'unspecified'];
const VALUE_STATUSES: ValueStatus[] = ['analyzed', 'label', 'recipe_estimate', 'manual'];

function requireString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.length === 0) throw new CatalogError(`manifest: ${field} must be a non-empty string`);
    return value;
}

/** Validates the manifest the server returned. Throws CatalogError on anything
 *  the reader would otherwise have to guess about. */
export function assertCatalogManifest(value: unknown): CatalogManifest {
    if (!value || typeof value !== 'object') throw new CatalogError('manifest: not an object');
    const m = value as Record<string, unknown>;
    if (m.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
        throw new CatalogError(`manifest: unsupported schemaVersion ${String(m.schemaVersion)}`);
    }
    requireString(m.releaseId, 'releaseId');
    if (typeof m.catalogVersion !== 'number') throw new CatalogError('manifest: catalogVersion must be a number');
    requireString(m.builtAt, 'builtAt');
    if (!Array.isArray(m.sources) || m.sources.length === 0) throw new CatalogError('manifest: sources must be a non-empty array');
    for (const source of m.sources as Record<string, unknown>[]) {
        requireString(source.provider, 'sources[].provider');
        requireString(source.datasetVersion, 'sources[].datasetVersion');
        requireString(source.license, 'sources[].license');
        requireString(source.sha256, 'sources[].sha256');
        requireString(source.reviewedAt, 'sources[].reviewedAt');
        if (!Array.isArray(source.nutrientFields)) throw new CatalogError('manifest: sources[].nutrientFields must be an array');
    }
    const counts = m.counts as Record<string, unknown> | undefined;
    if (!counts || typeof counts.foods !== 'number') throw new CatalogError('manifest: counts.foods must be a number');
    for (const key of ['byPreparation', 'byValueStatus']) {
        const map = counts[key] as Record<string, unknown> | undefined;
        if (!map) continue;
        for (const name of Object.keys(map)) {
            if (key === 'byPreparation' && !PREPARATIONS.includes(name as Preparation)) {
                throw new CatalogError(`manifest: unknown preparation ${name}`);
            }
            if (key === 'byValueStatus' && !VALUE_STATUSES.includes(name as ValueStatus)) {
                throw new CatalogError(`manifest: unknown value status ${name}`);
            }
        }
    }
    if (!Array.isArray(m.files)) throw new CatalogError('manifest: files must be an array');
    const byBasis = counts.byBasis as Record<string, unknown> | undefined;
    for (const name of Object.keys(byBasis ?? {})) {
        if (name !== 'per_100_g' && name !== 'per_100_ml') throw new CatalogError(`manifest: unknown basis ${name}`);
    }
    if (m.densities !== undefined) {
        if (!Array.isArray(m.densities)) throw new CatalogError('manifest: densities must be an array');
        for (const row of m.densities as Record<string, unknown>[]) {
            requireString(row.foodId, 'densities[].foodId');
            requireString(row.source, 'densities[].source');
            if (typeof row.gramsPerMl !== 'number' || !(row.gramsPerMl > 0)) {
                throw new CatalogError(`manifest: densities[] for ${String(row.foodId)} needs a positive gramsPerMl`);
            }
        }
    }
    return value as CatalogManifest;
}

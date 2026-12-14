/* The pinned USDA downloads this catalog is built from.
 *
 * Every entry is a fixed archive at a fixed URL with the SHA-256 of the bytes we
 * built from. The build verifies the hash before it reads a row, so a silent
 * dataset change upstream cannot change the catalog: it fails instead. Bumping a
 * version means editing this file, re-running the build and reviewing the diff
 * of data/nutrition/<release>/.
 *
 * Licences: FoodData Central data is published under CC0 1.0 (public domain
 * dedication) with a request for attribution. We carry the attribution in every
 * record's manifest entry and in the app's about line.
 *
 * Which dataset for what (plan §3):
 *   Foundation  staples with a modern lab analysis
 *   SR Legacy   the long tail of single foods, to fill gaps
 *   FNDDS       prepared dishes and documented portion weights
 *
 * Format note, learned from the files themselves: in the SR Legacy CSV the
 * food_nutrient table keys nutrients by FDC nutrient id (1008), and in the FNDDS
 * CSV it keys them by nutrient number (208). The importer handles each dataset's
 * own key and the contract crosswalk carries both, which is why it carries both. */

export const SOURCES = [
    {
        provider: 'usda_foundation',
        title: 'USDA FoodData Central - Foundation Foods',
        datasetVersion: '2026-10-29',
        releasedAt: '2026-10-29',
        url: 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip',
        downloadFile: 'FoodData_Central_foundation_food_json_2026-10-29.zip',
        archiveMember: 'FoodData_Central_foundation_food_json_2026-10-29.json',
        format: 'json',
        nutrientKey: 'fdcId',
        sha256: 'dd414cc9f1a132626bad354ef6655972c78b44aff14f16114dc899708663c579',
        bytes: 696866,
        license: 'CC0-1.0',
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        attribution: 'U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, Foundation Foods, 2026-10-29. https://fdc.nal.usda.gov/',
        reviewedAt: '2026-12-10',
    },
    {
        provider: 'usda_sr_legacy',
        title: 'USDA FoodData Central - SR Legacy',
        datasetVersion: '2018-04',
        releasedAt: '2018-04-01',
        url: 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip',
        downloadFile: 'FoodData_Central_sr_legacy_food_csv_2018-04.zip',
        archiveDir: 'FoodData_Central_sr_legacy_food_csv_2018-04',
        format: 'csv',
        nutrientKey: 'fdcId',
        sha256: 'b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0',
        bytes: 6074592,
        license: 'CC0-1.0',
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        attribution: 'U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, SR Legacy, 2018-04. https://fdc.nal.usda.gov/',
        reviewedAt: '2026-12-10',
    },
    {
        provider: 'usda_fndds',
        title: 'USDA FoodData Central - FNDDS (survey foods)',
        datasetVersion: '2024-10-31',
        releasedAt: '2024-10-31',
        url: 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_csv_2024-10-31.zip',
        downloadFile: 'FoodData_Central_survey_food_csv_2024-10-31.zip',
        archiveDir: 'FoodData_Central_survey_food_csv_2024-10-31',
        format: 'csv',
        nutrientKey: 'nutrientNumber',
        sha256: '5ccc25ec2777a8982fbb61378a42f415316173eb11e48c9a8ba4cb19f5a4f29c',
        bytes: 3325692,
        license: 'CC0-1.0',
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        attribution: 'U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, FNDDS 2021-2023, 2024-10-31. https://fdc.nal.usda.gov/',
        reviewedAt: '2026-12-10',
    },
];

export const SOURCE_BY_PROVIDER = Object.fromEntries(SOURCES.map((source) => [source.provider, source]));

/* The release this build writes. Bump releaseId when any data file changes, so
   the reader's cache key changes with it. builtAt is a constant, never a clock
   reading: two runs must produce byte-identical files. */
export const RELEASE = {
    releaseId: '2026.12.10',
    catalogVersion: 1,
    builtAt: '2026-12-13T00:00:00.000Z',
    reviewedAt: '2026-12-13',
    recipeBook: {
        id: 'eg-recipes',
        version: '3',
        reviewedAt: '2026-12-11',
        license: 'CC0-1.0',
        basis:
            'Every Egyptian dish and bread is computed from the USDA foods listed in its recipe, by weight. '
            + 'The per-100 g numbers are the sum of each ingredient\'s contribution divided by the sum of the listed weights, '
            + 'so they describe that one recipe and not every version of the dish. A bread is weighed as dough: baking drives '
            + 'water off, so the baked loaf is lighter than the same dough and its per-100 g numbers run higher than this record. '
            + 'A nutrient that none of the ingredients reports is stored as unknown; a nutrient that only some ingredients '
            + 'report is a lower bound, and the manifest lists which nutrients are incomplete for each recipe.',
    },
};

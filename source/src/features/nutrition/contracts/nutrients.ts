/* NutrientId contract (plan §4).
 *
 * One internal id per nutrient, independent of any provider. The canonical unit
 * is fixed here, so stored numbers never carry an ambiguous unit. USDA's ids live
 * in one explicit crosswalk table: the importer maps them once, and everything
 * downstream speaks NutrientId.
 *
 * Rules this file exists to enforce:
 * - A missing value is `null`; a measured zero is `0`. They are different facts.
 * - Units convert only inside one dimension (g/mg/µg). IU has no general factor
 *   and is refused rather than guessed.
 * - Vitamin A is RAE, folate is DFE, and the ids say so. Nothing adds unequal
 *   expressions together. */

export type NutrientUnit = 'kcal' | 'g' | 'mg' | 'µg';
export type NutrientGroup = 'energy' | 'macro' | 'vitamin' | 'mineral';

export type NutrientId =
    | 'energy_kcal'
    | 'protein_g'
    | 'carb_g'
    | 'fat_g'
    | 'fiber_g'
    | 'sugar_g'
    | 'satfat_g'
    | 'vitamin_a_rae'
    | 'vitamin_c'
    | 'vitamin_d'
    | 'vitamin_e'
    | 'vitamin_k'
    | 'thiamin_b1'
    | 'riboflavin_b2'
    | 'niacin_b3'
    | 'vitamin_b6'
    | 'folate_dfe'
    | 'vitamin_b12'
    | 'calcium'
    | 'iron'
    | 'magnesium'
    | 'potassium'
    | 'sodium'
    | 'zinc'
    | 'phosphorus'
    | 'selenium';

/* USDA FoodData Central mapping. `nutrientNumber` is the SR Legacy / FNDDS
   number ("203"), `fdcId` is the FDC nutrient id (1003). Both are recorded
   because the downloads carry the number and the API carries the id.
   Path A must reconcile this table against the pinned dataset on every import
   and fail the import if a mapped number is missing or means something else. */
export type UsdaMapping = { nutrientNumber: string; fdcId: number; name: string };

export type NutrientDef = {
    id: NutrientId;
    unit: NutrientUnit;
    group: NutrientGroup;
    label: { en: string; ar: string };
    usda: UsdaMapping[];
};

export const NUTRIENTS: Record<NutrientId, NutrientDef> = {
    energy_kcal: { id: 'energy_kcal', unit: 'kcal', group: 'energy', label: { en: 'Energy', ar: 'السعرات' }, usda: [{ nutrientNumber: '208', fdcId: 1008, name: 'Energy' }] },
    protein_g: { id: 'protein_g', unit: 'g', group: 'macro', label: { en: 'Protein', ar: 'البروتين' }, usda: [{ nutrientNumber: '203', fdcId: 1003, name: 'Protein' }] },
    carb_g: { id: 'carb_g', unit: 'g', group: 'macro', label: { en: 'Carbohydrate', ar: 'الكارب' }, usda: [{ nutrientNumber: '205', fdcId: 1005, name: 'Carbohydrate, by difference' }] },
    fat_g: { id: 'fat_g', unit: 'g', group: 'macro', label: { en: 'Fat', ar: 'الدهون' }, usda: [{ nutrientNumber: '204', fdcId: 1004, name: 'Total lipid (fat)' }] },
    fiber_g: { id: 'fiber_g', unit: 'g', group: 'macro', label: { en: 'Fibre', ar: 'الألياف' }, usda: [{ nutrientNumber: '291', fdcId: 1079, name: 'Fiber, total dietary' }] },
    sugar_g: { id: 'sugar_g', unit: 'g', group: 'macro', label: { en: 'Sugars', ar: 'السكريات' }, usda: [{ nutrientNumber: '269', fdcId: 2000, name: 'Sugars, total including NLEA' }] },
    satfat_g: { id: 'satfat_g', unit: 'g', group: 'macro', label: { en: 'Saturated fat', ar: 'الدهون المشبعة' }, usda: [{ nutrientNumber: '606', fdcId: 1258, name: 'Fatty acids, total saturated' }] },
    vitamin_a_rae: { id: 'vitamin_a_rae', unit: 'µg', group: 'vitamin', label: { en: 'Vitamin A (RAE)', ar: 'فيتامين أ (RAE)' }, usda: [{ nutrientNumber: '320', fdcId: 1106, name: 'Vitamin A, RAE' }] },
    vitamin_c: { id: 'vitamin_c', unit: 'mg', group: 'vitamin', label: { en: 'Vitamin C', ar: 'فيتامين ج' }, usda: [{ nutrientNumber: '401', fdcId: 1162, name: 'Vitamin C, total ascorbic acid' }] },
    vitamin_d: { id: 'vitamin_d', unit: 'µg', group: 'vitamin', label: { en: 'Vitamin D', ar: 'فيتامين د' }, usda: [{ nutrientNumber: '328', fdcId: 1114, name: 'Vitamin D (D2 + D3)' }] },
    vitamin_e: { id: 'vitamin_e', unit: 'mg', group: 'vitamin', label: { en: 'Vitamin E', ar: 'فيتامين هـ' }, usda: [{ nutrientNumber: '323', fdcId: 1109, name: 'Vitamin E (alpha-tocopherol)' }] },
    vitamin_k: { id: 'vitamin_k', unit: 'µg', group: 'vitamin', label: { en: 'Vitamin K', ar: 'فيتامين ك' }, usda: [{ nutrientNumber: '430', fdcId: 1185, name: 'Vitamin K (phylloquinone)' }] },
    thiamin_b1: { id: 'thiamin_b1', unit: 'mg', group: 'vitamin', label: { en: 'Thiamin (B1)', ar: 'ثيامين (ب1)' }, usda: [{ nutrientNumber: '404', fdcId: 1165, name: 'Thiamin' }] },
    riboflavin_b2: { id: 'riboflavin_b2', unit: 'mg', group: 'vitamin', label: { en: 'Riboflavin (B2)', ar: 'ريبوفلافين (ب2)' }, usda: [{ nutrientNumber: '405', fdcId: 1166, name: 'Riboflavin' }] },
    niacin_b3: { id: 'niacin_b3', unit: 'mg', group: 'vitamin', label: { en: 'Niacin (B3)', ar: 'نياسين (ب3)' }, usda: [{ nutrientNumber: '406', fdcId: 1167, name: 'Niacin' }] },
    vitamin_b6: { id: 'vitamin_b6', unit: 'mg', group: 'vitamin', label: { en: 'Vitamin B6', ar: 'فيتامين ب6' }, usda: [{ nutrientNumber: '415', fdcId: 1175, name: 'Vitamin B-6' }] },
    folate_dfe: { id: 'folate_dfe', unit: 'µg', group: 'vitamin', label: { en: 'Folate (DFE)', ar: 'الفولات (DFE)' }, usda: [{ nutrientNumber: '435', fdcId: 1190, name: 'Folate, DFE' }] },
    vitamin_b12: { id: 'vitamin_b12', unit: 'µg', group: 'vitamin', label: { en: 'Vitamin B12', ar: 'فيتامين ب12' }, usda: [{ nutrientNumber: '418', fdcId: 1178, name: 'Vitamin B-12' }] },
    calcium: { id: 'calcium', unit: 'mg', group: 'mineral', label: { en: 'Calcium', ar: 'الكالسيوم' }, usda: [{ nutrientNumber: '301', fdcId: 1087, name: 'Calcium, Ca' }] },
    iron: { id: 'iron', unit: 'mg', group: 'mineral', label: { en: 'Iron', ar: 'الحديد' }, usda: [{ nutrientNumber: '303', fdcId: 1089, name: 'Iron, Fe' }] },
    magnesium: { id: 'magnesium', unit: 'mg', group: 'mineral', label: { en: 'Magnesium', ar: 'الماغنيسيوم' }, usda: [{ nutrientNumber: '304', fdcId: 1090, name: 'Magnesium, Mg' }] },
    potassium: { id: 'potassium', unit: 'mg', group: 'mineral', label: { en: 'Potassium', ar: 'البوتاسيوم' }, usda: [{ nutrientNumber: '306', fdcId: 1092, name: 'Potassium, K' }] },
    sodium: { id: 'sodium', unit: 'mg', group: 'mineral', label: { en: 'Sodium', ar: 'الصوديوم' }, usda: [{ nutrientNumber: '307', fdcId: 1093, name: 'Sodium, Na' }] },
    zinc: { id: 'zinc', unit: 'mg', group: 'mineral', label: { en: 'Zinc', ar: 'الزنك' }, usda: [{ nutrientNumber: '309', fdcId: 1095, name: 'Zinc, Zn' }] },
    phosphorus: { id: 'phosphorus', unit: 'mg', group: 'mineral', label: { en: 'Phosphorus', ar: 'الفوسفور' }, usda: [{ nutrientNumber: '305', fdcId: 1091, name: 'Phosphorus, P' }] },
    selenium: { id: 'selenium', unit: 'µg', group: 'mineral', label: { en: 'Selenium', ar: 'السيلينيوم' }, usda: [{ nutrientNumber: '317', fdcId: 1103, name: 'Selenium, Se' }] },
};

export const NUTRIENT_IDS = Object.keys(NUTRIENTS) as NutrientId[];

/** The three macros the 4/4/9 energy estimate needs, and their factors. */
export const MACRO_IDS = ['protein_g', 'carb_g', 'fat_g'] as const;
export const KCAL_PER_GRAM: Record<(typeof MACRO_IDS)[number], number> = { protein_g: 4, carb_g: 4, fat_g: 9 };

export const MICRO_IDS: NutrientId[] = NUTRIENT_IDS.filter((id) => {
    const g = NUTRIENTS[id].group;
    return g === 'vitamin' || g === 'mineral';
});

/** Amounts keyed by NutrientId, on a known basis. `null` = unknown, `0` = measured zero. */
export type NutrientAmounts = Partial<Record<NutrientId, number | null>>;

export type MassUnit = 'g' | 'mg' | 'µg';

const MASS_IN_MG: Record<MassUnit, number> = { g: 1000, mg: 1, µg: 0.001 };

export class UnitError extends Error {}

/** Converts between mass units. Any other unit pair throws instead of guessing. */
export function convertMass(value: number, from: MassUnit, to: MassUnit): number {
    if (!Number.isFinite(value)) throw new UnitError(`not a finite number: ${value}`);
    if (!(from in MASS_IN_MG) || !(to in MASS_IN_MG)) throw new UnitError(`not a mass unit: ${from} -> ${to}`);
    return (value * MASS_IN_MG[from]) / MASS_IN_MG[to];
}

/** Converts a provider value into the nutrient's canonical unit. IU is refused:
 *  it needs a nutrient-specific factor and the plan forbids a general one. */
export function toCanonical(id: NutrientId, value: number, unit: string): number {
    const def = NUTRIENTS[id];
    if (!def) throw new UnitError(`unknown nutrient: ${id}`);
    if (unit === def.unit) return value;
    if (unit === 'IU') throw new UnitError(`IU cannot be converted for ${id}: use the source's own µg value`);
    if (def.unit === 'kcal') throw new UnitError(`${id} is energy; it has no mass conversion`);
    return convertMass(value, unit as MassUnit, def.unit as MassUnit);
}

/** Scales amounts from a known basis (per 100 g or per 100 ml) to a quantity.
 *  This is the primitive: path B's calculatePortion wraps it with portion and
 *  label handling, and nobody re-implements the division. */
export function scaleNutrients(amounts: NutrientAmounts, basisAmount: 100, quantity: number): NutrientAmounts {
    if (!Number.isFinite(quantity) || quantity < 0) throw new UnitError(`quantity must be a finite number >= 0, got ${quantity}`);
    if (basisAmount !== 100) throw new UnitError('basis must be 100 (per 100 g / per 100 ml)');
    const out: NutrientAmounts = {};
    for (const id of NUTRIENT_IDS) {
        const value = amounts[id];
        out[id] = value === null || value === undefined ? null : (value * quantity) / basisAmount;
    }
    return out;
}

/** A known value is a number (zero included). `null` and `undefined` are unknown. */
export function isKnown(value: number | null | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

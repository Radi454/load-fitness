/* SAMPLE DATA FOR THE SCREENSHOT HARNESS ONLY.
 *
 * Path A owns the real catalog; these records exist so the UI can be rendered
 * and reviewed before the catalog branch lands. The numbers are plausible
 * placeholders, not verified values, and nothing here is imported by the app. */
import type { FoodRevision, Portion } from '../../contracts';

const p = (id: string, en: string, ar: string | null, amount: number | null, unit: 'g' | 'ml' = 'g', source: Portion['source'] = 'usda'): Portion =>
    ({ id, label: { en, ar }, amount, unit, source });

const sample = (provider: FoodRevision['source']['provider'] = 'usda_sr_legacy'): FoodRevision['source'] =>
    ({ provider, datasetVersion: 'sample-harness', recordId: 'sample', license: provider === 'manual' ? 'n/a' : 'CC0-1.0' });

export const SAMPLE_FOODS: FoodRevision[] = [
    {
        foodId: 'sample-foul', revision: 1,
        names: { en: 'Foul medames, cooked', ar: 'فول مدمس', aliases: ['فول', 'foul', 'medames', 'beans'] },
        preparation: 'cooked', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: {
            energy_kcal: 110, protein_g: 7.6, carb_g: 19, fat_g: 0.9, fiber_g: 5.5, sugar_g: 1.5, satfat_g: 0.2,
            sodium: 240, iron: 2.4, calcium: 45, potassium: 350, magnesium: 40, zinc: 1, folate_dfe: 60, thiamin_b1: 0.1,
        },
        portions: [p('foul-cup', 'one cup', 'كوب', 170)],
        reviewedAt: '2026-12-10T00:00:00.000Z',
    },
    {
        foodId: 'sample-taameya', revision: 1,
        names: { en: 'Taameya (fried)', ar: 'طعمية', aliases: ['فلافل', 'falafel', 'taamia'] },
        preparation: 'cooked', source: sample(), valueStatus: 'recipe_estimate', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 300, protein_g: 13, carb_g: 22, fat_g: 18, fiber_g: 5, satfat_g: 2.5, sodium: 350, iron: 3.4 },
        portions: [p('taameya-piece', 'one piece', 'قرص', 25, 'g', 'recipe')],
    },
    {
        foodId: 'sample-baladi-bread', revision: 1,
        names: { en: 'Baladi bread', ar: 'عيش بلدي', aliases: ['خبز', 'عيش', 'bread', 'aish', 'baladi'] },
        preparation: 'cooked', source: sample('egypt_nni'), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 270, protein_g: 8.5, carb_g: 54, fat_g: 1.5, fiber_g: 6, satfat_g: 0.3, sodium: 480, iron: 2.2 },
        /* No documented weight for one loaf: the picker must not offer it. */
        portions: [p('baladi-loaf', 'one loaf', 'رغيف', null, 'g', 'user')],
    },
    {
        foodId: 'sample-koshari', revision: 1,
        names: { en: 'Koshari', ar: 'كشري', aliases: ['koshary', 'كشرى'] },
        preparation: 'cooked', source: sample('recipe_estimate'), valueStatus: 'recipe_estimate', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 150, protein_g: 5, carb_g: 27, fat_g: 3, fiber_g: 3.5, satfat_g: 0.6, sodium: 300, iron: 1.6 },
        portions: [p('koshari-bowl', 'one bowl', 'طبق', 350, 'g', 'recipe')],
    },
    {
        foodId: 'sample-rice', revision: 1,
        names: { en: 'White rice, cooked', ar: 'رز مطبوخ', aliases: ['أرز', 'rice', 'roz'] },
        preparation: 'cooked', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 130, protein_g: 2.7, carb_g: 28, fat_g: 0.3, fiber_g: 0.4, sodium: 1 },
        portions: [p('rice-cup', 'one cup', 'كوب', 158)],
    },
    {
        foodId: 'sample-chicken', revision: 1,
        names: { en: 'Grilled chicken breast', ar: 'فراخ مشوية', aliases: ['دجاج', 'chicken', 'فرخة'] },
        preparation: 'cooked', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 165, protein_g: 31, carb_g: 0, fat_g: 3.6, satfat_g: 1, sodium: 74, iron: 1, zinc: 1.2, potassium: 256 },
        portions: [p('chicken-fillet', 'one fillet', 'فيليه', 120)],
    },
    {
        foodId: 'sample-yoghurt', revision: 1,
        names: { en: 'Baladi yoghurt', ar: 'زبادي بلدي', aliases: ['زبادي', 'yogurt', 'laban'] },
        preparation: 'unspecified', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 61, protein_g: 3.5, carb_g: 4.7, fat_g: 3.3, satfat_g: 2.1, calcium: 121, sodium: 46 },
        portions: [p('yoghurt-cup', 'one cup', 'علبة', 105)],
    },
    {
        foodId: 'sample-laban', revision: 1,
        names: { en: 'Laban rayeb', ar: 'لبن رايب', aliases: ['لبن', 'milk', 'laban rayeb'] },
        preparation: 'unspecified', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_ml' },
        nutrients: { energy_kcal: 52, protein_g: 3.3, carb_g: 4.8, fat_g: 2.1, satfat_g: 1.4, calcium: 120, sodium: 50 },
        density: { gramsPerMl: 1.03, source: 'sample harness' },
        portions: [p('laban-glass', 'one glass', 'كوب', 250, 'ml')],
    },
    {
        foodId: 'sample-mango', revision: 1,
        names: { en: 'Mango juice', ar: 'عصير مانجا', aliases: ['مانجا', 'mango', 'juice'] },
        preparation: 'unspecified', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_ml' },
        nutrients: { energy_kcal: 54, protein_g: 0.3, carb_g: 13, fat_g: 0.1, sugar_g: 12, vitamin_c: 15, potassium: 130 },
        portions: [p('mango-glass', 'one glass', 'كوب', 250, 'ml')],
    },
    {
        foodId: 'sample-tea', revision: 1,
        names: { en: 'Tea with milk', ar: 'شاي بلبن', aliases: ['شاي', 'tea'] },
        preparation: 'unspecified', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_ml' },
        nutrients: { energy_kcal: 45, protein_g: 1.5, carb_g: 6, fat_g: 1.4, sugar_g: 5.5 },
        portions: [p('tea-glass', 'one tea glass', 'كوباية شاي', 200, 'ml')],
    },
    {
        foodId: 'sample-egg', revision: 1,
        names: { en: 'Boiled egg', ar: 'بيض مسلوق', aliases: ['بيض', 'egg'] },
        preparation: 'cooked', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 155, protein_g: 13, carb_g: 1.1, fat_g: 11, satfat_g: 3.3, sodium: 124, vitamin_b12: 1.1, selenium: 30, vitamin_d: 2 },
        portions: [p('egg-one', 'one egg', 'بيضة', 50)],
    },
    {
        foodId: 'sample-cheese', revision: 1,
        names: { en: 'White cheese', ar: 'جبنة بيضاء', aliases: ['جبنة', 'cheese', 'gebna'] },
        preparation: 'unspecified', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 250, protein_g: 14, carb_g: 2, fat_g: 21, satfat_g: 13, sodium: 800, calcium: 400 },
        portions: [p('cheese-piece', 'one piece', 'قطعة', 30)],
    },
    {
        foodId: 'sample-oats', revision: 1,
        names: { en: 'Rolled oats, dry', ar: 'شوفان نيّ', aliases: ['شوفان', 'oats'] },
        preparation: 'raw', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 389, protein_g: 16.9, carb_g: 66, fat_g: 6.9, fiber_g: 10.6, iron: 4.7, magnesium: 177, zinc: 4 },
        portions: [p('oats-half-cup', 'half a cup', 'نصف كوب', 40)],
    },
    {
        foodId: 'sample-banana', revision: 1,
        names: { en: 'Banana', ar: 'موز', aliases: ['banana', 'moz'] },
        preparation: 'raw', source: sample(), valueStatus: 'analyzed', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 89, protein_g: 1.1, carb_g: 23, fat_g: 0.3, fiber_g: 2.6, sugar_g: 12, potassium: 358, vitamin_b6: 0.4, vitamin_c: 8.7 },
        portions: [p('banana-one', 'one medium', 'واحدة وسط', 118)],
    },
    {
        foodId: 'sample-greek-yoghurt', revision: 3,
        names: { en: 'Greek yoghurt, plain', ar: 'زبادي يوناني سادة', aliases: ['زبادي يوناني', 'greek'] },
        preparation: 'unspecified', source: sample('usda_branded'), valueStatus: 'label', basis: { kind: 'per_100_g' },
        nutrients: { energy_kcal: 97, protein_g: 9, carb_g: 3.6, fat_g: 5, satfat_g: 3.2, calcium: 100, sodium: 36 },
        portions: [p('greek-pot', 'one pot', 'علبة', 150, 'g', 'label')],
    },
];

/** Brand shown on a result row; the contract carries no brand field yet. */
export const SAMPLE_BRANDS: Record<string, string> = {
    'sample-greek-yoghurt': 'المراعي',
};

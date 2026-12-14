/* Text normalisation for the bilingual food search (plan §3).
 *
 * Search runs on a normalised copy of every name, alias and query. The stored
 * name is never normalised: the UI shows the original text. What is folded:
 *
 *   tashkeel and Quranic marks   بَيْض  -> بيض
 *   tatweel                      بيـــض  -> بيض
 *   alef forms                   أ إ آ ٱ  -> ا
 *   alef maqsura and hamza seats ى ئ -> ي ,  ؤ -> و ,  ة -> ه
 *   Arabic-Indic digits          ١٢٣ and ۱۲۳ -> 123
 *   case, punctuation, spacing   KOSHHARI, koshari -> koshari
 *
 * Folding ة to ه and ى to ي is what makes «طعميه» and «طعمية» the same query;
 * folding the hamza seats is what makes «شاى» and «شاي» the same drink.
 * Nothing here is lossy for display, because display reads the original. */

const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const TATWEEL = /\u0640/g;
/* Harakat, tanwin, shadda, sukun, superscript alef, and the Quranic marks that
   share the block. */
const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g;
const ALEF_FORMS = /[\u0622\u0623\u0625\u0627\u0671\u0672\u0673\u0675]/g;
const ALEF_MAQSURA_AND_YEH_HAMZA = /[\u0649\u0626]/g;
const WAW_HAMZA = /\u0624/g;
const TEH_MARBUTA = /\u0629/g;
/* Anything that is not a letter or a digit becomes a space: Arabic and Latin
   punctuation, the tatweel that survived, slashes, parentheses, percentages. */
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]+/gu;

const ARABIC_INDIC = /[\u0660-\u0669\u06F0-\u06F9]/g;

/** ٠-٩ and ۰-۹ to 0-9, so «١٠٠ جرام» and «100 جرام» are one query. */
export function toAsciiDigits(input: string): string {
    return input.replace(ARABIC_INDIC, (digit) => {
        const code = digit.charCodeAt(0);
        const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
        return String(code - base);
    });
}

/** The canonical search form. Never used for display. */
export function normalizeText(input: string): string {
    if (typeof input !== 'string' || input.length === 0) return '';
    return input
        .normalize('NFC')
        .replace(ZERO_WIDTH, '')
        .replace(TATWEEL, '')
        .replace(DIACRITICS, '')
        .replace(ALEF_FORMS, 'ا')
        .replace(ALEF_MAQSURA_AND_YEH_HAMZA, 'ي')
        .replace(WAW_HAMZA, 'و')
        .replace(TEH_MARBUTA, 'ه')
        .replace(ARABIC_INDIC, (digit) => {
            const code = digit.charCodeAt(0);
            return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
        })
        .toLowerCase()
        .replace(NOT_LETTER_OR_DIGIT, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Normalised words. The unit of matching is a word, never a raw substring. */
export function tokenize(input: string): string[] {
    const normalised = normalizeText(input);
    return normalised ? normalised.split(' ') : [];
}

/** Preparation words a person types instead of a filter. Returned normalised. */
export const RAW_WORDS = ['نيء', 'ني', 'نيي', 'خام', 'خامه', 'raw', 'uncooked'];
export const COOKED_WORDS = ['مطبوخ', 'مطبوخه', 'مسلوق', 'مشوي', 'مقلي', 'cooked', 'boiled', 'grilled', 'fried', 'roasted'];

/** Words that carry a quantity, not a food. A person types «١٠٠ جرام رز»; the
 *  quantity belongs to the log entry, not to the name index, so the search drops
 *  these words and matches on what is left. Numbers are dropped the same way,
 *  unless the whole query is numbers. */
export const QUANTITY_WORDS = [
    'جرام', 'جرامات', 'جم', 'كيلو', 'كجم', 'كوب', 'اكواب', 'كوبان', 'نص', 'ربع',
    'ملعقه', 'ملعقة', 'معالق', 'ملعقتين', 'حبه', 'حبة', 'قطع', 'قطعه', 'قطعة', 'شريحه', 'شريحة',
    'علبه', 'علبة', 'عبوه', 'عبوة', 'رغيف', 'ارغفه', 'أرغفة',
    'g', 'gr', 'gram', 'grams', 'kg', 'ml', 'l', 'cup', 'cups', 'tbsp', 'tsp', 'oz', 'serving', 'piece', 'slice',
];

/** True when the query is written in Arabic script, which orders tie-breaks. */
export function isArabicScript(input: string): boolean {
    return /[\u0600-\u06FF]/.test(input);
}

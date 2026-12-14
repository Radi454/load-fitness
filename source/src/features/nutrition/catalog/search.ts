/* Ranked search over the loaded name index (plan §3).
 *
 * The index is a flat array of FoodSummary rows: names, aliases folded into one
 * `searchText`, plus preparation and value status. This file is pure: no fetch,
 * no storage, no React. The browser reader and the coverage script both call it,
 * so the number the coverage report prints is the number the app will produce.
 *
 * Ranking, highest first:
 *   the whole query equals a name or an alias
 *   the whole query is a prefix of a name or an alias
 *   every query word matches a word in the row, at a word boundary
 *   every query word appears inside a word (substring)
 * A row that does not match every query word is not returned at all: «رز مطبوخ»
 * must not return a raw rice just because it contains «رز».
 *
 * A preparation word in the query («نيء», «مطبوخ», «raw») is a filter the person
 * typed: it is scored against the row's preparation and removed from the words
 * that must match. */

import type { FoodSummary, Preparation } from '../contracts/foods';
import { COOKED_WORDS, QUANTITY_WORDS, RAW_WORDS, normalizeText, tokenize } from './normalize';

export type ScoredHit = { row: FoodSummary; score: number };

const PREPARATION_WORDS: Record<string, Preparation> = {};
for (const word of RAW_WORDS) PREPARATION_WORDS[normalizeText(word)] = 'raw';
for (const word of COOKED_WORDS) PREPARATION_WORDS[normalizeText(word)] = 'cooked';

const QUANTITY = new Set(QUANTITY_WORDS.map((word) => normalizeText(word)));
const isNumberWord = (word: string) => /^\d+([.,]\d+)?$/.test(word);

/** Fields a row can match on, with the weight a hit in each field earns. */
const NAME_EN = 10;
const NAME_AR = 12;
const ALIAS = 8;

/* A word this short is a whole word or nothing: «مش» (the aged cheese) must not
   match inside «مشوي» (grilled), «رز» must not match inside «أرز», and «بيض»
   (eggs) must not reach «بيضة» or «بيضاء» (a white cheese) by its first three
   letters. Four letters is the shortest word whose inflection is still the same
   food: «مسلوق» reaches «مسلوقة», «مقلي» reaches «مقليه». */
const MIN_PARTIAL_WORD = 4;

/* A query word may reach a longer field word only through an inflection, never
   through a different word that happens to start with the same letters. «مسلوق»
   reaching «مسلوقة» is the same food; «بيض» (eggs) reaching «بيضاء» (white) or
   «أبيض» (white) is another food, and that is the wrong-result class the coverage
   review puts first: «بيض مسلوق» used to return white beans, white rice and white
   pita after the egg, because «بيضاء» and «أبيض» both carry «بيض» inside them. */
const INFLECTION_TAILS = new Set(['ة', 'ه', 'ات', 'ين', 'ون', 'ي', 'ها', 'هم', 'هن', 'يه']);

function isInflection(tail: string): boolean {
    return tail.length > 0 && tail.length <= 2 && INFLECTION_TAILS.has(tail);
}

function fieldScore(field: string, phrase: string, words: string[]): number {
    if (!field) return 0;
    const fieldWords = field.split(' ');
    if (field === phrase) return 4;
    if (field.startsWith(phrase) && fieldWords.length > 1) return 2.6;
    if (fieldWords.includes(phrase)) return 2.2;
    let total = 0;
    for (const word of words) {
        const partial = word.length >= MIN_PARTIAL_WORD;
        if (fieldWords.includes(word)) total += 1;
        else if (partial && fieldWords.some((candidate) => candidate.startsWith(word) && isInflection(candidate.slice(word.length)))) total += 0.7;
        else return 0; // one unmatched word disqualifies the field
    }
    return total / words.length;
}

/** Best score this row earns from one field, over the name and every alias.
 *
 *  Plan §1: «ترتيب النتائج للصنف المحدد يكون الاسم الكامل والمرادف المعتمد أولًا».
 *  An approved synonym is a name for that food, so a query that equals one scores
 *  in the top tier, exactly as a query that equals the name. Without that, a word
 *  that only appears inside a longer name wins: «بلدي» inside «سلطة بلدي» beat the
 *  baladi loaf, and «لبن» inside «لبن خض (مخيض)» beat whole milk. */
function rowFieldScore(row: FoodSummary, phrase: string, words: string[]): number {
    let best = 0;
    const en = normalizeText(row.name.en);
    const ar = row.name.ar ? normalizeText(row.name.ar) : '';
    best = Math.max(best, fieldScore(en, phrase, words) * NAME_EN);
    best = Math.max(best, fieldScore(ar, phrase, words) * NAME_AR);
    /* The folded text is the row's own name plus every alias, so a query whose
       words are spread across them still matches («عيش بيتا»: «عيش» is an alias,
       «بيتا» is in the name). It is worth the alias weight, never the name's. */
    const folded = row.searchText;
    if (folded) best = Math.max(best, fieldScore(folded, phrase, words) * ALIAS);
    /* An exact synonym is a name for this food, so it scores in the top tier. */
    for (const alias of row.aliases ?? []) {
        const foldedAlias = normalizeText(alias);
        if (!foldedAlias) continue;
        if (fieldScore(foldedAlias, phrase, words) === 4) best = Math.max(best, 4 * NAME_AR);
    }
    return best;
}

export type SearchOptions = {
    /** Optional hard filter; 'unspecified' rows are kept by 'any'. */
    preparation?: Preparation | 'any';
};

export function scoreRow(row: FoodSummary, query: string, options: SearchOptions = {}): number {
    const phrase = normalizeText(query);
    if (!phrase) return 0;
    const spoken = phrase.split(' ');
    /* «١٠٠ جرام رز» is a quantity plus a food: the quantity is the log entry's,
       not the index's. Drop it, unless the query is nothing but quantity words. */
    const meaningful = spoken.filter((word) => !isNumberWord(word) && !QUANTITY.has(word));
    const allWords = meaningful.length ? meaningful : spoken;
    const typedPreparation = allWords.map((word) => PREPARATION_WORDS[word]).find((value) => value !== undefined);
    const words = allWords.filter((word) => PREPARATION_WORDS[word] === undefined);
    const wanted = options.preparation && options.preparation !== 'any' ? options.preparation : typedPreparation;

    if (options.preparation && options.preparation !== 'any' && row.preparation !== options.preparation) return 0;

    /* Only the preparation word was typed: every row of that preparation matches,
       ordered by how specific the name is. */
    if (words.length === 0 && !wanted) return 0;
    if (words.length === 0) {
        const named = rowFieldScore(row, phrase, allWords);
        if (named > 0) return named + 25;
        return row.preparation === wanted ? 1 : 0;
    }

    /* Two readings of a query like «رز مطبوخ». Either the row's own name carries
       the preparation word (رز أبيض مطبوخ) and it is exactly what was asked for,
       or the row is that preparation and carries the rest of the words. The first
       reading must win, otherwise a short recipe name outranks the plain food. */
    const literal = rowFieldScore(row, phrase, allWords);
    let score = literal > 0 ? literal + 25 : rowFieldScore(row, words.join(' '), words);
    if (score <= 0) return 0;
    if (wanted) {
        if (row.preparation === wanted) score += 40;
        else if (row.preparation !== 'unspecified') return 0; // explicitly the other state: not a match
    }
    /* Nobody types «مطبوخ» when they log the dish they ate: with no preparation
       word in the query, the cooked record wins over the raw one at equal match
       («رز أبيض» is the rice on the plate, not the bag). */
    if (!wanted && row.preparation === 'cooked') score += 3;
    /* Shorter names are more specific answers to the same words. */
    score -= Math.min(6, row.searchText.length / 24);
    return score;
}

/** Ranked matches, best first. Ties break on the row id so the order is stable
 *  between the build machine and the phone. */
export function searchIndex(rows: readonly FoodSummary[], query: string, limit = 20, options: SearchOptions = {}): ScoredHit[] {
    if (limit <= 0) return [];
    const hits: ScoredHit[] = [];
    for (const row of rows) {
        const score = scoreRow(row, query, options);
        if (score > 0) hits.push({ row, score });
    }
    hits.sort((a, b) => (b.score - a.score) || (a.row.foodId < b.row.foodId ? -1 : a.row.foodId > b.row.foodId ? 1 : 0));
    return hits.slice(0, limit);
}

/** The text a row is indexed under: both names and every alias, folded. */
export function buildSearchText(names: { en: string; ar: string | null; aliases: string[] }): string {
    const parts = [names.en, names.ar ?? '', ...names.aliases];
    return tokenize(parts.join(' ')).join(' ');
}

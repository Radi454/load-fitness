import type { Exercise, Lang } from './types';
import { metaOf } from '../data/extra';

const AR_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * Search normalization: strips Arabic diacritics and tatweel, folds alef/hamza,
 * ta marbuta and alef maqsura, converts Arabic-Indic digits, lowercases Latin
 * and collapses spaces, so "بِنش" and "بنش" match and "BENCH PRESS" matches "bench press".
 */
export function normalize(input: string): string {
    let s = (input || '').toString();
    s = s.replace(AR_DIACRITICS, '');
    s = s.replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
    s = s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
    s = s.toLowerCase();
    s = s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return s;
}

function tokens(q: string): string[] {
    return normalize(q).split(' ').filter(Boolean);
}

export type Hit = { ex: Exercise; score: number };

/**
 * Ranked bilingual search: an exact name or synonym comes first, then a prefix,
 * then a substring or a match on every typed word. One record per exercise even
 * when several synonyms match.
 */
export function searchExercises(list: Exercise[], query: string): Exercise[] {
    const q = normalize(query);
    if (!q) return list;
    const parts = tokens(query);
    const hits: Hit[] = [];
    list.forEach((ex) => {
        const names = [normalize(ex.name.en), normalize(ex.name.ar)];
        const syns = metaOf(ex).syn.map(normalize);
        const hay = [...names, ...syns];
        let score = 0;
        if (hay.some((h) => h === q)) score = 100;
        else if (hay.some((h) => h.startsWith(q))) score = 80;
        else if (hay.some((h) => h.includes(q))) score = 60;
        else if (parts.length > 1 && parts.every((p) => hay.some((h) => h.includes(p)))) score = 50;
        else if (parts.every((p) => hay.some((h) => h.includes(p)))) score = 40;
        if (score) hits.push({ ex, score });
    });
    hits.sort((a, b) => b.score - a.score || a.ex.tier - b.ex.tier || a.ex.name.en.localeCompare(b.ex.name.en));
    return hits.map((h) => h.ex);
}

export function matches(ex: Exercise, query: string): boolean {
    return searchExercises([ex], query).length > 0;
}

export function groupNameOf(ex: Exercise, lang: Lang): string {
    return lang === 'ar' ? ex.name.ar : ex.name.en;
}

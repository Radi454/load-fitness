/* The one session: Home and Gym at 20, 30, 45 and 60 minutes.
 *
 * Ibrahim's item 3 on 14 December 2026: «Home + Beginner + 20 دقيقة بيطلع 41،
 * Shorten بيقف عند 28 بسبب حد تمرينين في trimToMinutes، وToday بيرجع 41. وحّد
 * المسودة بين Plans وToday وQuick start وبعد reload. احترم الوقت أو وضّح أقل مدة
 * ممكنة قبل البدء من غير إلغاء الراحة والإحماء. اختبر Home/Gym × 20/30/45/60.»
 *
 * So this file tests the three promises the fix makes:
 *   1. one draft, built by one function, the same for the same inputs every time
 *      (which is what makes Plans, Today, Quick start and a reload agree);
 *   2. the time is respected when the rule can reach it, and when it cannot the
 *      draft says what the shortest session really takes instead of a smaller lie;
 *   3. rest and warm-up sets are never what the fitting takes away.
 *
 * The numbers are pinned, not recomputed: a test that derives its expectation from
 * the code under test passes on any code. They come from the library's own rest
 * times, the 5-minute overhead `estimateMinutes` adds, and the floors below.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DRAFT_FOCUS, FIT_MIN_EXERCISES, FIT_MIN_SETS,
    buildDraft, buildSession, draftSignature, estimateMinutes, fitToMinutes, nextDraft, prepareDay,
} from '../src/lib/plan';
import type { DraftInputs } from '../src/lib/plan';
import type { EquipId, TemplateEntry } from '../src/lib/types';

const GYM: EquipId[] = ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup-bar', 'kettlebell', 'band', 'bodyweight'];
const HOME: EquipId[] = ['dumbbell', 'bench', 'pullup-bar', 'band', 'kettlebell', 'bodyweight'];

const inputs = (owned: EquipId[], minutes: number, over: Partial<DraftInputs> = {}): DraftInputs => ({
    owned, level: 'beginner', minutes, activeSet: 40, planId: null, planDay: 0, ...over,
});

/** The exercise list as the person sees it: which movements, how many sets each. */
const shape = (entries: TemplateEntry[]) => entries.map((e) => `${e.exId}:${e.sets}`);

test('the draft is one answer: the same inputs build the same session every time', () => {
    const one = buildDraft(inputs(HOME, 20), { seed: 'focus', focus: DRAFT_FOCUS });
    const two = buildDraft(inputs(HOME, 20), { seed: 'focus', focus: DRAFT_FOCUS });
    assert.deepEqual(shape(one.entries), shape(two.entries));
    assert.equal(one.minutes, two.minutes);
    assert.equal(one.minutes, estimateMinutes(one.entries));
});

test('a held draft is handed back untouched while its inputs are the same', () => {
    const first = nextDraft(inputs(HOME, 20), null);
    const again = nextDraft(inputs(HOME, 20), first);
    assert.equal(again, first, 'the same object: nothing rebuilt, so nothing can drift');
});

test('the signature follows the equipment, the level, the time, the set clock and the plan day', () => {
    const base = draftSignature(inputs(HOME, 20));
    assert.equal(draftSignature(inputs([...HOME].reverse(), 20)), base, 'the order of the equipment is not an input');
    assert.notEqual(draftSignature(inputs(HOME, 30)), base);
    assert.notEqual(draftSignature(inputs(GYM, 20)), base);
    assert.notEqual(draftSignature(inputs(HOME, 20, { level: 'intermediate' })), base);
    assert.notEqual(draftSignature(inputs(HOME, 20, { activeSet: 60 })), base);
    assert.notEqual(draftSignature(inputs(HOME, 20, { planId: 'full-body-3' })), base);
    assert.notEqual(draftSignature(inputs(HOME, 20, { planDay: 1 })), base);
});

test('a stale draft is rebuilt from the new inputs, and keeps the muscle groups it was composed from', () => {
    const backOnly = buildDraft(inputs(HOME, 20), { seed: 'focus', focus: ['back'] });
    const afterTimeChange = nextDraft(inputs(HOME, 45), backOnly);
    assert.notEqual(afterTimeChange, backOnly, 'the time changed, so the draft is not the one held');
    assert.equal(afterTimeChange.seed, 'focus');
    assert.deepEqual(afterTimeChange.focus, ['back'], 'the person picked back, and a time change does not undo that');
    assert.equal(afterTimeChange.budget, 45);
    assert.ok(afterTimeChange.entries.length >= backOnly.entries.length, 'more time is more session');
});

test('Home · 20 minutes: the 41-minute session and the 28-minute floor are both gone', () => {
    // The old quick start: buildSession for a 20-minute budget, which is where 41 came from.
    const old = buildSession({ owned: HOME, minutes: 20, level: 'beginner', focus: DRAFT_FOCUS, activeSet: 40 });
    assert.equal(estimateMinutes(old.entries), 41, 'the session the card used to offer');

    const draft = buildDraft(inputs(HOME, 20), { seed: 'focus', focus: DRAFT_FOCUS });
    assert.ok(draft.minutes < 41, `the draft is not the 41-minute session (it is ${draft.minutes})`);
    assert.equal(draft.fits, false, '20 minutes cannot be met without dropping a rest or a warm-up set');
    assert.equal(draft.minutes, 23, 'the shortest session the rule builds for these inputs');
    assert.equal(draft.entries.length, FIT_MIN_EXERCISES);
    assert.ok(draft.entries.every((e) => e.sets === FIT_MIN_SETS), 'the floor is two sets, and it is reached');
});

test('the plan day at Home and 20 minutes is 22 minutes, and the card says so', () => {
    const draft = buildDraft(inputs(HOME, 20, { planId: 'full-body-3' }), { seed: 'plan', focus: DRAFT_FOCUS });
    assert.equal(draft.seed, 'plan');
    assert.deepEqual(draft.plan, { id: 'full-body-3', day: 0 });
    assert.equal(draft.minutes, 22);
    assert.equal(draft.fits, false);
    assert.deepEqual(shape(draft.entries), ['goblet-squat:2', 'incline-dumbbell-press:2']);
});

test('Home and Gym at 20, 30, 45 and 60: the time is met, or the shortest is said out loud', () => {
    const expected: Record<string, { minutes: number; fits: boolean; exercises: number }> = {
        'home-20': { minutes: 23, fits: false, exercises: 2 },
        'home-30': { minutes: 28, fits: true, exercises: 2 },
        'home-45': { minutes: 41, fits: true, exercises: 3 },
        'home-60': { minutes: 54, fits: true, exercises: 5 },
        'gym-20': { minutes: 24, fits: false, exercises: 2 },
        'gym-30': { minutes: 30, fits: true, exercises: 2 },
        'gym-45': { minutes: 41, fits: true, exercises: 3 },
        'gym-60': { minutes: 54, fits: true, exercises: 4 },
    };
    for (const [place, owned] of [['home', HOME], ['gym', GYM]] as const) {
        for (const minutes of [20, 30, 45, 60]) {
            const key = `${place}-${minutes}`;
            const draft = buildDraft(inputs(owned, minutes), { seed: 'focus', focus: DRAFT_FOCUS });
            const want = expected[key];
            assert.equal(draft.budget, minutes, key);
            assert.equal(draft.minutes, want.minutes, `${key}: the estimate on the card`);
            assert.equal(draft.fits, want.fits, `${key}: whether the time is met`);
            assert.equal(draft.entries.length, want.exercises, key);
            assert.equal(draft.minutes, estimateMinutes(draft.entries), `${key}: the number is the session`);
            if (draft.fits) {
                assert.ok(draft.minutes <= minutes, `${key}: a session that says it fits does fit`);
            } else {
                assert.equal(draft.entries.length, FIT_MIN_EXERCISES, `${key}: nothing left to drop`);
                assert.ok(draft.entries.every((e) => e.sets === FIT_MIN_SETS), `${key}: nothing left to take out of the sets`);
                assert.ok(draft.minutes > minutes, `${key}: it is over the budget, which is why the screen says so`);
            }
        }
    }
});

test('fitting takes exercises and working sets, never a rest and never a warm-up set', () => {
    for (const owned of [HOME, GYM]) {
        for (const minutes of [20, 30, 45, 60]) {
            const source = buildSession({ owned, minutes, level: 'beginner', focus: DRAFT_FOCUS, activeSet: 40 }).entries;
            const fitted = fitToMinutes(source, minutes);
            assert.ok(fitted.entries.length <= source.length);
            for (const entry of fitted.entries) {
                const before = source.find((e) => e.exId === entry.exId);
                assert.ok(before, `${entry.exId} came from the session`);
                assert.equal(entry.warmup, before!.warmup, `${entry.exId}: the warm-up sets are kept`);
                assert.equal(entry.rest, before!.rest, `${entry.exId}: the rest is kept`);
                assert.equal(entry.active, before!.active, `${entry.exId}: the work time is kept`);
                assert.deepEqual(entry.reps, before!.reps, `${entry.exId}: the rep range is kept`);
                assert.ok(entry.sets >= FIT_MIN_SETS && entry.sets <= before!.sets, `${entry.exId}: sets only ever go down, to the floor`);
            }
            const trimmed = fitted.entries.length < source.length;
            assert.equal(fitted.trimmed, trimmed);
        }
    }
});

test('the plan day uses the same fit, so خططي and اليوم cannot disagree about the plan either', () => {
    for (const minutes of [20, 30, 45, 60]) {
        const prepared = prepareDay({ programId: 'full-body-3', dayIndex: 0, owned: HOME, level: 'beginner', minutes });
        const draft = buildDraft(inputs(HOME, minutes, { planId: 'full-body-3' }), { seed: 'plan', focus: DRAFT_FOCUS });
        assert.deepEqual(shape(prepared.entries), shape(draft.entries), `${minutes}: one fit, one answer`);
        assert.equal(prepared.minutes, draft.minutes);
        assert.equal(prepared.fits, draft.fits);
    }
});

test('a budget nothing can be built for still answers with a session, not an empty card', () => {
    // 10 minutes is below the floor for every profile: the draft is the shortest
    // session, and it says it is over rather than handing back nothing to start.
    const draft = buildDraft(inputs(HOME, 10), { seed: 'focus', focus: DRAFT_FOCUS });
    assert.ok(draft.entries.length >= FIT_MIN_EXERCISES);
    assert.equal(draft.fits, false);
    assert.ok(draft.minutes > 10);
});

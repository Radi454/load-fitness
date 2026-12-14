/* The session's own plan: the exercise list the person can still change while
 * the session is running.
 *
 * Everything here is pure. Each operation returns the next `Active` and says
 * whether it changed anything, so the store writes one snapshot and the screen
 * can refuse a tap that would do nothing.
 *
 * The rule every operation follows, without exception: the running session
 * points at its set with positions (`ex`, `set`, `restingEx`, `restingSet`), so
 * any operation that moves, replaces or removes an entry remaps all of them
 * together. A reorder that left the rest pointing at an old index would write
 * the rest onto another exercise's set, and an undo would take a set off an
 * exercise the person is not on. The logged sets travel inside their entry, so
 * a logged set always stays on its own exercise.
 */
import { EX_BY_ID } from '../../../data/exercises';
import type { Active, SessionEntry, SetLog } from '../../../lib/types';
import { settleRestAt } from '../../../lib/session-state';

export type OpResult = { active: Active; changed: boolean; reason?: string };

export function entryHasDone(entry: SessionEntry): boolean {
    return entry.sets.some((s) => s.done);
}

/** The first set of an entry that is not recorded, or its last set when every
 *  set is done. */
export function firstOpenSet(entry: SessionEntry): number {
    const i = entry.sets.findIndex((s) => !s.done);
    return i < 0 ? Math.max(0, entry.sets.length - 1) : i;
}

/** The same entries in a new order, with every position the session holds
 *  remapped: which exercise is current and which entry a running rest belongs
 *  to. `order[i]` is the old index of the entry that ends up at `i`. */
export function reorder(a: Active, order: number[]): Active {
    const entries = order.map((old) => a.session.entries[old]);
    const at = new Map<number, number>();
    order.forEach((old, next) => at.set(old, next));
    const ex = at.get(a.ex) ?? 0;
    const restingEx = a.restingEx === null || a.restingEx === undefined ? a.restingEx ?? null : at.get(a.restingEx) ?? null;
    return { ...a, session: { ...a.session, entries }, ex, restingEx };
}

/** «قدّم التمرين»: one place earlier. The exercise keeps its own sets, so a
 *  logged set moves with it, and the pointer follows the exercise it was on. */
export function moveUp(a: Active, index: number): OpResult {
    if (a.phase === 'confirm') return { active: a, changed: false, reason: 'confirming' };
    if (index <= 0 || index >= a.session.entries.length) return { active: a, changed: false, reason: 'out-of-range' };
    const order = a.session.entries.map((_, i) => i);
    const tmp = order[index - 1];
    order[index - 1] = order[index];
    order[index] = tmp;
    return { active: reorder(a, order), changed: true };
}

/** A fresh, untouched set for a movement that was just put in the session. */
function freshSet(exId: string, kind: 'warmup' | 'work'): SetLog {
    const ex = EX_BY_ID[exId];
    return { reps: ex ? ex.reps[0] : 10, weight: 0, rir: 2, at: 0, done: false, kind };
}

/** «بدّل حسب المعدات»: replace an exercise with one the equipment allows.
 *
 *  A set that was already logged is never thrown away. When the exercise has
 *  logged sets, they stay on the kept entry and the new movement is added right
 *  after it with the sets that were still to come, so the log says what was
 *  actually done and the plan says what is left. */
export function swap(a: Active, index: number, exId: string): OpResult {
    const entry = a.session.entries[index];
    const ex = EX_BY_ID[exId];
    if (!entry || !ex) return { active: a, changed: false, reason: 'unknown' };
    if (a.phase === 'confirm') return { active: a, changed: false, reason: 'confirming' };
    if (entry.exId === exId) return { active: a, changed: false, reason: 'same' };

    if (entryHasDone(entry)) {
        const done = entry.sets.filter((s) => s.done);
        const remaining = entry.sets.filter((s) => !s.done);
        const kinds = remaining.length ? remaining.map((s) => s.kind) : (['work'] as const);
        const kept: SessionEntry = { ...entry, sets: done };
        const added: SessionEntry = {
            exId,
            target: ex.reps,
            rest: ex.rest,
            active: entry.active,
            sets: kinds.map((kind) => freshSet(exId, kind)),
            swappedFrom: entry.exId,
        };
        const entries = [...a.session.entries.slice(0, index), kept, added, ...a.session.entries.slice(index + 1)];
        /* Everything after the insertion point moves one place down. The rest
           that is running belongs to the kept entry, which did not move. */
        const shift = (i: number) => (i < index ? i : i === index ? index : i + 1);
        const wasCurrent = a.ex === index;
        const ex2 = wasCurrent ? index + 1 : shift(a.ex);
        const restingEx = a.restingEx === null || a.restingEx === undefined
            ? a.restingEx ?? null
            : a.restingEx === index ? index : shift(a.restingEx);
        return {
            active: {
                ...a,
                session: { ...a.session, entries },
                ex: ex2,
                set: wasCurrent ? 0 : a.set,
                restingEx,
                draft: wasCurrent ? null : a.draft ?? null,
                setStartedAt: wasCurrent ? null : a.setStartedAt ?? null,
                setFinishedAt: wasCurrent ? null : a.setFinishedAt ?? null,
                setPausedAt: wasCurrent ? null : a.setPausedAt ?? null,
                setEndsAt: wasCurrent ? null : a.setEndsAt ?? null,
            },
            changed: true,
        };
    }

    const sets = entry.sets.map((s) => ({ ...s, reps: ex.reps[0], weight: 0, done: false, at: 0 }));
    const replaced: SessionEntry = { ...entry, exId, target: ex.reps, rest: ex.rest, sets, swappedFrom: entry.exId };
    const entries = a.session.entries.map((e, i) => (i === index ? replaced : e));
    const wasCurrent = a.ex === index;
    return {
        active: {
            ...a,
            session: { ...a.session, entries },
            draft: wasCurrent ? null : a.draft ?? null,
            setStartedAt: wasCurrent ? null : a.setStartedAt ?? null,
            setFinishedAt: wasCurrent ? null : a.setFinishedAt ?? null,
            setPausedAt: wasCurrent ? null : a.setPausedAt ?? null,
            setEndsAt: wasCurrent ? null : a.setEndsAt ?? null,
        },
        changed: true,
    };
}

/** The next exercise with work left in it, searching forward and then back. */
export function nextOpenEntry(entries: SessionEntry[], from: number): number | null {
    for (let i = from + 1; i < entries.length; i += 1) {
        if (entries[i].sets.some((s) => !s.done)) return i;
    }
    for (let i = from - 1; i >= 0; i -= 1) {
        if (entries[i].sets.some((s) => !s.done)) return i;
    }
    return null;
}

/** «تخطّي»: move past an exercise without finishing it. What was already logged
 *  on it stays logged; the entry is marked as skipped so the summary says so. */
export function skip(a: Active, index: number, now: number): OpResult {
    const entry = a.session.entries[index];
    if (!entry) return { active: a, changed: false, reason: 'out-of-range' };
    if (a.phase === 'confirm') return { active: a, changed: false, reason: 'confirming' };

    if (index !== a.ex) {
        const entries = a.session.entries.map((e, i) => (i === index ? { ...e, skippedAt: now } : e));
        return { active: { ...a, session: { ...a.session, entries } }, changed: true };
    }

    /* The rest that is running belongs to the set it followed, so it is settled
       onto that set before the pointer moves. */
    const settled = settleRestAt(a, now);
    const entries = settled.session.entries.map((e, i) => (i === index ? { ...e, skippedAt: now } : e));
    const next = nextOpenEntry(entries, index);
    const base: Active = {
        ...settled,
        session: { ...settled.session, entries },
        endsAt: null,
        restStartedAt: null,
        restingEx: null,
        restingSet: null,
        restTotalMs: null,
        setStartedAt: null,
        setFinishedAt: null,
        setPausedAt: null,
        setEndsAt: null,
        pausedLeft: null,
        draft: null,
        phase: 'ready',
    };
    if (next === null) return { active: { ...base, summaryAt: now }, changed: true };
    return { active: { ...base, ex: next, set: firstOpenSet(entries[next]) }, changed: true };
}

/** How long the sets that have not started are still going to take, from the
 *  plan's own numbers: each set's work time plus the rest after it, plus the
 *  rest that is on the clock right now. */
export function remainingMs(a: Active, now: number): number {
    return estimateFor(a, a.session.entries, now);
}

function estimateFor(a: Active, entries: SessionEntry[], now: number): number {
    let total = 0;
    if (a.endsAt !== null && a.endsAt !== undefined && a.endsAt > now) total += a.endsAt - now;
    let lastOpen = -1;
    entries.forEach((e, i) => e.sets.forEach((s, k) => {
        const from = i < a.ex ? e.sets.length : i > a.ex ? 0 : a.set;
        if (i < a.ex || k < from || s.done) return;
        lastOpen = i * 1000 + k;
    }));
    entries.forEach((e, i) => {
        if (i < a.ex) return;
        const from = i === a.ex ? a.set : 0;
        e.sets.forEach((s, k) => {
            if (k < from || s.done) return;
            total += Math.max(0, e.active || 40) * 1000;
            if (!(i * 1000 + k === lastOpen)) total += Math.max(0, e.rest || 0) * 1000;
        });
    });
    return total;
}

export type ShortenDrop = { entry: number; sets: number };

export type ShortenProposal = {
    budgetMs: number;
    beforeMs: number;
    afterMs: number;
    /** Sets taken off the end of an entry that keeps the rest of its sets. */
    drop: ShortenDrop[];
    /** Entries with nothing started in them, taken out of the plan. */
    dropEntries: number[];
    sets: number;
    entries: number;
    /** The session this proposal was computed from (see `shortenRevision`). */
    revision: string;
};

/** What a proposal is bound to: the session it was drawn from, the sets that are in
 *  it, how many of them are recorded, and where the person is.
 *
 *  A proposal counts sets from the end of an entry, so the counts it carries are only
 *  true of the session it was computed on. A set logged, undone, skipped or swapped
 *  in between changes this string, and the proposal is then a description of a
 *  session that no longer exists. */
export function shortenRevision(a: Active): string {
    let sets = 0;
    let recorded = 0;
    a.session.entries.forEach((e) => {
        sets += e.sets.length;
        recorded += e.sets.filter((s) => s.done).length;
    });
    return `${a.session.id}:${a.session.entries.length}:${sets}:${recorded}:${a.ex}:${a.set}`;
}

/** «اختصر الحصة»: fit what has not started into the time that is left.
 *
 *  Only sets nobody has started are touched, and only from the end of the plan
 *  backwards, so the exercise the person is on keeps at least the set in front of
 *  them and every logged set stays exactly where it is. The proposal is what the
 *  screen shows before the person agrees to it; nothing is changed until
 *  `applyShorten`. */
export function proposeShorten(a: Active, now: number, budgetMs: number): ShortenProposal {
    const before = remainingMs(a, now);
    const budget = Math.max(0, Math.round(budgetMs));
    const drop = new Map<number, number>();
    const dropEntries: number[] = [];
    let entries = a.session.entries.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s })) }));

    const estimate = () => estimateFor(a, entries, now);
    let guard = 0;
    while (estimate() > budget && guard < 400) {
        guard += 1;

        /* First the whole exercises that were never started, from the end: a
           movement nobody began is the cleanest thing to take out. */
        let removed = -1;
        for (let i = entries.length - 1; i > a.ex; i -= 1) {
            const e = entries[i];
            if (e.sets.length === 0) continue;
            if (e.sets.some((s) => s.done)) continue;
            removed = i;
            break;
        }
        if (removed >= 0) {
            dropEntries.push(removed);
            entries[removed] = { ...entries[removed], sets: [] };
            continue;
        }

        /* Then single sets off the end of what is left, keeping one set on every
           exercise and never touching the set in front of the person. */
        let took = false;
        for (let i = entries.length - 1; i >= a.ex && !took; i -= 1) {
            const e = entries[i];
            const floor = i === a.ex ? a.set + 1 : 1;
            if (e.sets.length <= floor) continue;
            if (e.sets[e.sets.length - 1].done) continue;
            e.sets.pop();
            drop.set(i, (drop.get(i) ?? 0) + 1);
            took = true;
        }
        if (!took) break;
    }

    const sets = [...drop.values()].reduce((n, x) => n + x, 0);
    return {
        budgetMs: budget,
        beforeMs: before,
        afterMs: estimate(),
        drop: [...drop.entries()].map(([entry, n]) => ({ entry, sets: n })),
        dropEntries,
        sets,
        entries: dropEntries.length,
        revision: shortenRevision(a),
    };
}

/** Applies a proposal the person agreed to. The logged sets are untouched, the
 *  pointer stays on the set it was on, and what was taken out is counted on the
 *  session so the summary and the history can say the plan was shortened.
 *
 *  An exercise the person never started leaves the session instead of staying
 *  behind as an entry with no sets: an empty entry is a row in the remaining
 *  list and a line in the history that says nothing was done, and every later
 *  read would have to know to skip it. Removing it remaps every position the
 *  session holds, the same as a move or a swap. */
export function applyShorten(a: Active, proposal: ShortenProposal): Active {
    if (!proposal.sets && !proposal.entries) return a;
    /* A proposal is bound to the session it was computed from. A set recorded since
       the screen drew it makes the counts it carries a description of a session that
       is not this one, and the sets it drops are counted from the end of an entry:
       applied anyway, it would take a set the person just logged off the plan and out
       of the session. It is refused, and the screen asks again with the new numbers. */
    if (proposal.revision !== shortenRevision(a)) return a;
    const dropped = new Map(proposal.drop.map((d) => [d.entry, d.sets]));
    const whole = new Set(proposal.dropEntries);
    const entries: SessionEntry[] = [];
    const at = new Map<number, number>();
    a.session.entries.forEach((e, i) => {
        if (whole.has(i)) return;
        at.set(i, entries.length);
        const n = dropped.get(i) ?? 0;
        entries.push(n > 0 ? { ...e, sets: e.sets.slice(0, Math.max(0, e.sets.length - n)) } : e);
    });
    /* The current exercise is never in the proposal (it is the one in front of
       the person), so it survives; if it somehow did not, the pointer takes the
       entry that slid into its place. */
    const ex = at.get(a.ex) ?? Math.min(a.ex, Math.max(0, entries.length - 1));
    const current = entries[ex];
    const set = current ? Math.min(a.set, Math.max(0, current.sets.length - 1)) : a.set;
    const restingOld = a.restingEx ?? null;
    const restingEx = restingOld === null ? null : at.get(restingOld) ?? null;
    const lostRest = restingOld !== null && restingEx === null;
    return {
        ...a,
        session: { ...a.session, entries },
        ex,
        set,
        restingEx,
        restingSet: lostRest ? null : a.restingSet ?? null,
        /* The rest belonged to an exercise that is no longer in the session: it
           ends with it rather than counting down for a set nobody will do. */
        ...(lostRest ? { phase: 'work' as const, endsAt: null, pausedLeft: null, restStartedAt: null, restTotalMs: null } : {}),
        shortened: {
            sets: (a.shortened?.sets ?? 0) + proposal.sets,
            entries: (a.shortened?.entries ?? 0) + proposal.entries,
        },
    };
}

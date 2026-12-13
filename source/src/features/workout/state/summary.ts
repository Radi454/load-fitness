/* The session's own numbers: what was planned, what was done, what was skipped,
 * and the three times the summary shows.
 *
 * All of it is derived from the log and the stamps. A set that was never started
 * is not counted as work, a set nobody measured contributes no time (it reads as
 * «غير مقاس», never 0:00), and a warmup is counted on its own line so it can
 * never pass for a work set.
 */
import type { Active, Session, SessionEntry } from '../../../lib/types';
import { restTakenMs } from '../../../lib/session-state';
import type { EntryStatus, RowView, SummaryView } from './types';

export function entryStatus(entry: SessionEntry, opts: { interval?: boolean } = {}): EntryStatus {
    if (!entry.sets.length) return opts.interval ? 'pending' : 'dropped';
    const done = entry.sets.filter((s) => s.done).length;
    if (entry.skippedAt) return done > 0 ? 'partial' : 'skipped';
    if (done === entry.sets.length) return 'done';
    return done > 0 ? 'partial' : 'pending';
}

export function rowOf(entry: SessionEntry, index: number, current: number, opts: { interval?: boolean } = {}): RowView {
    const done = entry.sets.filter((s) => s.done);
    const work = entry.sets.filter((s) => s.kind !== 'warmup');
    return {
        index,
        exId: entry.exId,
        current: index === current,
        status: entryStatus(entry, opts),
        setsDone: done.length,
        setsTotal: entry.sets.length,
        workDone: done.filter((s) => s.kind !== 'warmup').length,
        workTotal: work.length,
        warmupDone: done.filter((s) => s.kind === 'warmup').length,
        warmupTotal: entry.sets.length - work.length,
        volume: Math.round(done.reduce((n, s) => n + Math.max(0, s.reps) * Math.max(0, s.weight), 0)),
        skippedAt: entry.skippedAt ?? null,
        swappedFrom: entry.swappedFrom ?? null,
    };
}

export function rowsOf(session: Session, current: number): RowView[] {
    return session.entries.map((e, i) => rowOf(e, i, current, { interval: session.mode === 'interval' }));
}

export function summaryViewOf(
    session: Session,
    now: number,
    opts: { end?: number; active?: Active | null } = {},
): SummaryView {
    const interval = session.mode === 'interval';
    const rows = session.entries.map((e, i) => rowOf(e, i, opts.active ? opts.active.ex : -1, { interval }));

    let setsDone = 0;
    let setsTotal = 0;
    let workSets = 0;
    let warmupSets = 0;
    let volume = 0;
    let workMs = 0;
    let restMs = 0;
    let measuredSets = 0;
    let unmeasuredSets = 0;

    for (const entry of session.entries) {
        for (const set of entry.sets) {
            setsTotal += 1;
            if (!set.done) continue;
            setsDone += 1;
            if (set.kind === 'warmup') warmupSets += 1;
            else workSets += 1;
            volume += Math.max(0, set.reps) * Math.max(0, set.weight);
            if (typeof set.startedAt === 'number' && typeof set.finishedAt === 'number') {
                workMs += Math.max(0, set.finishedAt - set.startedAt);
                measuredSets += 1;
            } else {
                unmeasuredSets += 1;
            }
            if (typeof set.restMs === 'number' && set.restMs > 0) restMs += set.restMs;
        }
    }

    /* A rest that is running has not been written onto its set yet: it is counted
       up to its deadline, the same way it will be counted when it settles. */
    const active = opts.active;
    if (active) {
        const running = restTakenMs(active.restStartedAt, active.endsAt, now);
        const alreadyWritten = active.restingEx !== null && active.restingEx !== undefined && active.restingSet !== null && active.restingSet !== undefined
            ? session.entries[active.restingEx]?.sets[active.restingSet]?.restMs ?? 0
            : 0;
        if (running > alreadyWritten) restMs += running - alreadyWritten;
    }

    const statuses = rows.map((r) => r.status);
    /* The three numbers on the summary add up, by construction: the total is the
       work that was measured plus the rest that was actually taken, and nothing
       else. A pause, a set nobody started and the time the session sat open in
       «جاهز» are not training and are not counted as any of the three; the
       session's own length (its start and its end) stays on the session record.
       Two numbers next to each other that do not add up to the one below them
       read as a mistake, and this one is arithmetic, not rounding. */
    const work = Math.round(workMs);
    const rest = Math.round(restMs);
    return {
        rows,
        exercisesPlanned: session.entries.length,
        exercisesDone: statuses.filter((s) => s === 'done' || s === 'partial').length,
        exercisesSkipped: statuses.filter((s) => s === 'skipped').length,
        exercisesDropped: statuses.filter((s) => s === 'dropped').length,
        setsDone,
        setsTotal,
        workSets,
        warmupSets,
        volume: Math.round(volume),
        totalMs: work + rest,
        workMs: work,
        restMs: rest,
        measuredSets,
        unmeasuredSets,
        shortened: session.shortened ?? null,
    };
}

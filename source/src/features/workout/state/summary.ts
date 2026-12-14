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
    /* The total is the session's own length: from its first stamp to its end, or to
       the newest stamp it holds while it is still open. The measured work and the
       rest actually taken are the two parts under it and do not have to add up to
       it, because a pause, a set nobody started and the time the session sat open
       in «جاهز» are none of the three. The difference is not shown anywhere. */
    const work = Math.round(workMs);
    const rest = Math.round(restMs);
    const end = opts.end ?? session.end ?? lastStamp(session) ?? now;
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
        totalMs: Math.max(0, end - session.at),
        workMs: work,
        restMs: rest,
        measuredSets,
        unmeasuredSets,
        shortened: session.shortened ?? null,
    };
}

/** The newest stamp the session holds, for one that has not been closed yet. */
function lastStamp(session: Session): number | null {
    let at: number | null = null;
    for (const entry of session.entries) {
        for (const set of entry.sets) {
            if (typeof set.at === 'number' && set.at > 0 && (at === null || set.at > at)) at = set.at;
        }
    }
    return at;
}

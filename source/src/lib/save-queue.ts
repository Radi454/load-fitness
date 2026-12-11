/* One path for every write of the device snapshot.

   The rules, in the order they matter:

   1. The state lives here. `change` and `commit` apply their edit to the newest
      state synchronously, so an edit React has not rendered yet is still in the
      next write. Nothing reads an older copy to build a newer one.
   2. Writes run one at a time. A write that has already started finishes before
      the next one begins, so an older write can never land after a newer one.
   3. A write never carries a snapshot captured earlier. It reads the newest state
      when it starts, so a queued write is always at least as new as every edit
      made before it ran.
   4. `commit` writes now and resolves true only after the bytes are on disk. It
      drops the pending debounced write, because its own write covers it.
   5. An edit whose write is refused never happened. The state is rebuilt from
      the last durable snapshot plus every edit that has not been refused, so a
      failed set cannot reach the disk through a later save, and a second
      operation that started while the first was in flight is judged on its own
      result: if its write lands, it stays; if that fails too, it goes as well.
      A refused edit is only ever dropped by its own write's result.
   6. A write only speaks for the state it was started in. `replace` starts a new
      generation, and a write that was carrying the previous one has nothing to
      say about the new one: it does not write back what is on disk, and its
      snapshot is never folded into a later state. Without this, a write that
      started before a replace and finished after it put the previous state back
      as the durable one, and the next refused write rebuilt from it.
*/

export type SaveQueueOptions<T> = {
    initial: T | null;
    /** Writes one snapshot. Resolves when it is durable, rejects when it is not. */
    write: (state: T) => Promise<void>;
    delayMs?: number;
    /** Timer hooks, so tests can run the debounce without waiting for it. */
    setTimer?: (run: () => void, ms: number) => unknown;
    clearTimer?: (id: unknown) => void;
    /** Called after every write attempt that actually ran. */
    onSettled?: (ok: boolean) => void;
};

export type CommitResult<T> = { ok: boolean; state: T };

export type SaveQueue<T> = {
    /** The newest state, including the edits of a write still in flight. */
    current(): T | null;
    /** The newest state without the edits of a write still in flight: what the
     *  screens may show and act on while a critical write is unresolved. */
    settled(): T | null;
    /** How many critical writes (commits) are unresolved. */
    busy(): number;
    /** Resolves once every write already queued has settled. */
    idle(): Promise<void>;
    /** Write what is waiting now, without waiting for the debounce, and resolve once
     *  it is on disk: true when it landed, false when the write was refused. The one
     *  way to be sure nothing composed under the current database is still going to
     *  be written after it changes, and the way a caller that must not lose an edit
     *  finds out whether it did. A refused flush keeps the edit. */
    flush(): Promise<boolean>;
    /** Stop taking new edits: a switch is in progress, and an edit composed now would
     *  be discarded by the replace that follows. Reads, flush and replace still work,
     *  because those are what the switch itself needs. */
    seal(): void;
    /** Take edits again, after a switch that did not happen. */
    unseal(): void;
    /** Take a state from storage (boot) and write it after the debounce. */
    replace(state: T): T;
    /** Apply an edit now and write it after the debounce. */
    change(edit: (cur: T | null) => T): T;
    /** Apply an edit now, write it now, resolve once it is on disk. */
    commit(edit: (cur: T | null) => T): Promise<CommitResult<T>>;
};

type Entry<T> = { seq: number; gen: number; edit: (cur: T | null) => T; refused: boolean; inflight: boolean };

export function createSaveQueue<T>(options: SaveQueueOptions<T>): SaveQueue<T> {
    const delay = options.delayMs ?? 250;
    const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
    const clearTimer = options.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));

    /** What is on disk, as far as this queue knows. */
    let durable: T | null = options.initial;
    /** The newest state: the durable one with every edit that still counts. */
    let state: T | null = options.initial;
    /** Edits applied since `durable`, in order. */
    let log: Entry<T>[] = [];
    let seq = 0;
    /* Which state the queue is on. `replace` starts a new one; an edit and a write
       remember the generation they were made under. */
    let generation = 0;
    let version = 0;
    let writtenVersion = -1;
    let sealed = false;
    let timer: unknown = null;
    let tail: Promise<unknown> = Promise.resolve();
    let inflight = 0;

    const disarm = () => {
        if (timer !== null) { clearTimer(timer); timer = null; }
    };

    const arm = () => {
        disarm();
        timer = setTimer(() => { timer = null; void enqueue(); }, delay);
    };

    /** The newest state, rebuilt from the durable one. An edit made under a state
     *  this queue has since replaced is not part of this state at all. */
    const rebuild = (): T | null =>
        log.reduce((cur, e) => (e.gen !== generation || e.refused ? cur : e.edit(cur)), durable);

    /** The newest state with every edit that counts and none that is unresolved. */
    const settled = (): T | null =>
        log.reduce((cur, e) => (e.gen !== generation || e.refused || e.inflight ? cur : e.edit(cur)), durable);

    const apply = (edit: (cur: T | null) => T, critical = false): Entry<T> => {
        seq += 1;
        version += 1;
        const entry: Entry<T> = { seq, gen: generation, edit, refused: false, inflight: critical };
        log.push(entry);
        state = edit(state);
        return entry;
    };

    /** One write, behind every write already queued. */
    const enqueue = (onRefused?: () => void): Promise<boolean> => {
        const job = tail.then(async () => {
            if (state === null) return true;
            if (writtenVersion === version) return true;
            const carrying = state;
            const gen = generation;
            const at = version;
            /* Which edits this snapshot carries: everything up to this seq. `version`
               also moves on a refusal, so it cannot say what is in the snapshot. */
            const cut = seq;
            try {
                await options.write(carrying);
            } catch {
                onRefused?.();
                /* The notice is a statement to the person about the account whose
                   screens are up. A write that belonged to the previous state has no
                   business raising it: its failure is that account's, and it is not
                   on screen any more. */
                if (gen === generation) options.onSettled?.(false);
                return false;
            }
            /* The queue moved to another state while this write was running: what
               it carried is the previous state, so it says nothing about what is on
               disk now and must not be recorded as if it did. */
            if (gen !== generation) {
                /* Nothing to record, and nothing to tell the screens: a routine
                   notice that belongs to this state is cleared by the write that
                   carries this state, not by one that carried the previous one. */
                return true;
            }
            writtenVersion = Math.max(writtenVersion, at);
            durable = carrying;
            /* Everything up to this snapshot is on disk; only later edits matter. */
            log = log.filter((e) => e.seq > cut);
            options.onSettled?.(true);
            return true;
        });
        tail = job.then(() => undefined, () => undefined);
        return job;
    };

    return {
        current: () => state,
        settled,
        busy: () => inflight,
        idle: () => tail.then(() => undefined),
        flush: () => { disarm(); return enqueue(); },

        replace(next) {
            generation += 1;
            durable = next;
            state = next;
            log = [];
            seq += 1;
            version += 1;
            arm();
            return next;
        },

        seal() { sealed = true; },
        unseal() { sealed = false; },

        change(edit) {
            if (sealed) return state as T;
            apply(edit);
            arm();
            return state as T;
        },

        async commit(edit) {
            /* A set tapped while the account is leaving is not recorded: the write it
               would need belongs to a state that is about to be replaced. The caller
               says so on screen, which is also what blocks the sign-out. */
            if (sealed) return { ok: false, state: state as T };
            const hadPending = timer !== null;
            const entry = apply(edit, true);
            inflight += 1;
            disarm();
            const ok = await enqueue(() => {
                /* This edit never happened. Keep every edit that has not been
                   refused, including ones made while this write was in flight. */
                entry.refused = true;
                state = rebuild();
                version += 1;
                if (hadPending || log.some((e) => !e.refused && e.seq > entry.seq)) arm();
            });
            entry.inflight = false;
            inflight -= 1;
            return { ok, state: state as T };
        },
    };
}

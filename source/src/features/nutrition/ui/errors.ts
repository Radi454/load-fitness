/* Turning a rejected port call into something the person can act on.
 *
 * Path B refuses to pretend: with no IndexedDB it reports `no_indexeddb` and
 * there is no preview store behind it, so the screen has to say that nothing
 * was saved. Everything else is a plain failure with a retry. */

export type FailureKind = 'storage_unavailable' | 'failed';

export function failureKind(error: unknown): FailureKind {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && code === 'no_indexeddb') return 'storage_unavailable';
    const message = String((error as Error)?.message ?? error ?? '');
    if (/no_indexeddb|indexeddb/i.test(message) && /unavail|blocked|denied|no_indexeddb/i.test(message)) return 'storage_unavailable';
    return 'failed';
}

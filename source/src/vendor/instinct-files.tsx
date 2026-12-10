/* Build shim for the `@instinct/files` package used by the hosted-File preview.

   The published site renders the app directly and stores everything in IndexedDB,
   so these two pieces only need to behave sanely outside the hosted viewer:
   - FileRouter passes its children through.
   - useLocalState keeps the same [value, setValue, status] shape as the viewer
     hook, backed by localStorage, for the fallback path when IndexedDB is
     unavailable. The published build hydrates from IndexedDB, not from here. */
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';

export function FileRouter({ children }: { children?: ReactNode }) {
    return <>{children}</>;
}

export type LocalStateStatus = { ready: boolean };

export function useLocalState<T>(key: string, initial: T): [T, (value: T) => void, LocalStateStatus] {
    const [value, setValue] = useState<T>(() => {
        try {
            const raw = window.localStorage.getItem(key);
            if (raw == null) return initial;
            const parsed = JSON.parse(raw) as T;
            return parsed === null ? initial : parsed;
        } catch {
            return initial;
        }
    });
    const set = useCallback((next: T) => {
        setValue(next);
        try {
            window.localStorage.setItem(key, JSON.stringify(next));
        } catch {
            /* storage blocked: the caller shows its own "not saved" state */
        }
    }, [key]);
    return [value, set, { ready: true }];
}

/* Gym Bro Assets — Batch 01. A preview only, and it says so in its own file.
 *
 * The archive this comes from (docs/gym-bro-batch-01/) carries three procedural
 * 2D motion prototypes and thirteen draft UI images. Its README is explicit:
 * no asset in it is production-approved, the joints are schematic rather than
 * anatomically validated, and no human exercise-technique review has happened.
 * The owner knows this and called them drafts, so they are wired here as drafts:
 * every place one of these files is drawn also says «مسودة» / Draft next to it.
 *
 * What the owner ruled on 13 Dec 2026, in two messages:
 *
 * - The posters may stand in the exercise card. They are stills from the batch,
 *   and a still is what a card needs.
 * - The cartoon motion may NOT explain an exercise, in the preview or anywhere
 *   else. So the exercise files in the repo are posters only: the three
 *   demo.mp4 / demo.gif clips were built and then dropped, and `demo` below stays
 *   empty. The ⓘ sheet keeps the slot for a motion clip and says it is waiting
 *   for approved footage. Nothing else is put in its place.
 * - The avatar, the five reactions and the hero are fine and stay tied to the
 *   session's events (features/workout/ui/Coach.tsx, screens/Today.tsx).
 *
 * What the owner approved on 13 Dec 2026, later the same day: exercise media are
 * coloured grids of the character, not the masked line art the app draws. The
 * grid path below is that display. It is data, not code: one manifest keyed by
 * exerciseId (assets/media/gym-bro/grids/manifest.json), one image per exercise,
 * and a new exercise is an entry plus its file. The manifest is read at build
 * time so a card never flashes the old drawing while a fetch lands; the images
 * are URLs and load when a screen draws them. Only the approved sample is in it
 * today, and every id that is not listed keeps the drawing.
 *
 * Two rules this module keeps:
 *
 * 1. The mapping is by exerciseId, and only the three ids the archive actually
 *    built. `bodyweight-squat` and `goblet-squat` both drew Everkinetic plate
 *    0130 (a rejected drawing, per the exercise CSV) and `bench-press` drew a
 *    good 0042; those are the three the batch replaces. Nothing else in the
 *    library changes: `clipOf` returns nothing and the app keeps its drawing.
 *
 * 2. Files are referenced as URLs, never imported, so the build does not inline
 *    them. esbuild inlines every imported .webp into the bundle; a 512px poster
 *    per exercise inlined would put megabytes in front of the first paint. The
 *    paths are relative to the page, the same way the anatomy plates are, so a
 *    preview under /load-fitness-preview/<sha>/ finds its own copies.
 *
 * 3. This is the preview's exercise display, not the app's. The posters are
 *    temporary, the library's own drawing stays the fallback, and the approved
 *    display is swapped in later. That swap is one edit: `GYM_BRO_CLIPS` names
 *    the three ids and their files, `clipOf` is the only reader, and the switch
 *    above it turns the whole thing off without touching a screen. */

import manifest from '../../../assets/media/gym-bro/grids/manifest.json';

export type Clip = {
    /** The still the card shows. */
    poster: string;
    /** The loop for the ⓘ sheet, once approved footage exists. Empty on purpose:
     *  the batch's cartoon motion is not allowed to explain an exercise, and a
     *  replacement has to come from the owner, not from this file. */
    demo?: string;
};

const BASE = 'assets/media/gym-bro';

/** The one switch. Off, `clipOf` answers nothing for every id and every screen
    falls back to the Everkinetic drawing it already had: no screen changes, no
    dead reference, and the files stay on disk unread. */
export const GYM_BRO_DRAFT_MEDIA = true;

/** Exercises with a Batch-01 poster. Keyed by the app's own exerciseId. */
export const GYM_BRO_CLIPS: Record<string, Clip> = {
    'bench-press': { poster: `${BASE}/exercises/bench-press/poster.webp` },
    'goblet-squat': { poster: `${BASE}/exercises/goblet-squat/poster.webp` },
    'bodyweight-squat': { poster: `${BASE}/exercises/bodyweight-squat/poster.webp` },
};

/** The clip for an exercise, or undefined: undefined means keep the drawing. */
export function clipOf(exId: string): Clip | undefined {
    if (!GYM_BRO_DRAFT_MEDIA) return undefined;
    return GYM_BRO_CLIPS[exId];
}

/** A grid of frames for one exercise: the coloured sheet the new display draws.
 *
 *  One image per exercise, laid out `cols` x `rows`, read left to right and top
 *  row first. `cell` is the frame a card shows (the starting position); the info
 *  sheet draws the whole grid, because the sequence is the explanation.
 *
 *  The entry carries its own width and height, so the aspect a screen draws is
 *  the file's aspect rather than a number in a component. That is also what the
 *  exercise CSV describes per exercise, and it is why nothing here hard-codes a
 *  size: adding an exercise is an entry in the manifest and its image. */
export type Grid = {
    file: string;
    width: number;
    height: number;
    cols: number;
    rows: number;
    cell: [number, number];
};

/* The manifest is JSON, so its arrays arrive as number[]; the cast is where the
   shape is pinned once instead of at every read. */
type GridEntry = {
    file: string;
    width: number;
    height: number;
    cols?: number;
    rows?: number;
    cell?: number[];
};

const GRID_MANIFEST = manifest as unknown as {
    defaults?: { cols: number; rows: number; cell: number[] };
    exercises: Record<string, GridEntry>;
};

/** The grid for an exercise, or undefined: undefined means keep the drawing. */
export function gridOf(exId: string): Grid | undefined {
    if (!GYM_BRO_DRAFT_MEDIA) return undefined;
    const entry = GRID_MANIFEST.exercises[exId];
    if (!entry) return undefined;
    const fallback = GRID_MANIFEST.defaults ?? { cols: 3, rows: 2, cell: [0, 0] };
    const cell = entry.cell ?? fallback.cell;
    return {
        file: entry.file,
        width: entry.width,
        height: entry.height,
        cols: entry.cols ?? fallback.cols,
        rows: entry.rows ?? fallback.rows,
        cell: [cell[0] ?? 0, cell[1] ?? 0] as [number, number],
    };
}

/** How many exercises the manifest carries. One, until the owner approves a batch. */
export function gridCount(): number {
    return Object.keys(GRID_MANIFEST.exercises).length;
}

/** The five reactions the batch rendered, named after the session event each
    one answers. `demo` is a 13-frame animated WebP (~1.3 s); `poster` is the
    frame it starts on, for the moment before the animation is decoded. */
export type CoachEvent = 'hello' | 'rest' | 'set-saved' | 'personal-record' | 'session-complete';

export const COACH: Record<CoachEvent, { poster: string; demo: string }> = {
    hello: { poster: `${BASE}/coach/hello/poster.webp`, demo: `${BASE}/coach/hello/demo.webp` },
    rest: { poster: `${BASE}/coach/rest/poster.webp`, demo: `${BASE}/coach/rest/demo.webp` },
    'set-saved': { poster: `${BASE}/coach/set-saved/poster.webp`, demo: `${BASE}/coach/set-saved/demo.webp` },
    'personal-record': { poster: `${BASE}/coach/personal-record/poster.webp`, demo: `${BASE}/coach/personal-record/demo.webp` },
    'session-complete': { poster: `${BASE}/coach/session-complete/poster.webp`, demo: `${BASE}/coach/session-complete/demo.webp` },
};

export const COACH_AVATAR = `${BASE}/ui/avatar-circle.webp`;

/** The hero the batch shipped. It is a draft: the archive's own note says the
    character has no dumbbell, so the composition is not the final one. */
export const TODAY_HERO = `${BASE}/ui/today-hero.webp`;

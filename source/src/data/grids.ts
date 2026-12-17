/* The two exercises whose ⓘ art is an approved full-colour grid.
 *
 * The library's figure is a two-frame mask the app tints with the interface
 * colour. These two are the approved three-panel drawings, shipped as one file
 * per panel: the approved strips carried the stage name baked into the artwork,
 * and at the size the sheet shows them that caption lands at about six CSS
 * pixels. So the panels are cut out of the approved strip with the caption left
 * behind (source/scripts/grid-panels.py), and the stage names are interface
 * text under each drawing.
 *
 * The paths are strings, not imports: a PNG inlined into the bundle would be
 * paid for by every first load, and the grid is only wanted when the sheet
 * opens, so the fetch belongs to that moment.
 *
 * `panels` is reading order - start, mid-point, end - and it is the only order
 * the app knows. Which side the start sits on comes from the page's own
 * direction: the row is a flex row, so rtl puts the first panel on the right and
 * ltr puts it on the left. No drawing is ever mirrored, and no locale gets its
 * own list. */
export type GridStage = 'start' | 'mid' | 'end';

export type ExerciseGrid = {
    panels: { stage: GridStage; src: string }[];
};

/** One panel of an approved strip: 1728 / 3 by the cropped height. */
export const GRID_PANEL = { width: 576, height: 440 };

export const EX_GRID: Record<string, ExerciseGrid> = {
    'bench-press': {
        panels: [
            { stage: 'start', src: './assets/media/grids/panels/bench-press-start.png' },
            { stage: 'mid', src: './assets/media/grids/panels/bench-press-mid.png' },
            { stage: 'end', src: './assets/media/grids/panels/bench-press-end.png' },
        ],
    },
    't-bar-row': {
        panels: [
            { stage: 'start', src: './assets/media/grids/panels/t-bar-row-start.png' },
            { stage: 'mid', src: './assets/media/grids/panels/t-bar-row-mid.png' },
            { stage: 'end', src: './assets/media/grids/panels/t-bar-row-end.png' },
        ],
    },
};

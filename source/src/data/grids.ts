/* The exercise grids that are photographs of a drawing, not masks.
 *
 * The library's figure is a two-frame mask the app tints with the interface
 * colour. These two are approved full-colour three-panel grids at 1728x517, and
 * they are the file the reviewer accepted: the browser is given the exact file
 * and scales it to the sheet, so nothing is resized or re-encoded on the way in.
 *
 * The paths are strings, not imports, for two reasons: a 340KB PNG inlined into
 * the bundle would be paid for by every first load, and the grid is only needed
 * when the sheet opens, so the fetch belongs to that moment.
 */
export const EX_GRID: Record<string, string> = {
    'bench-press': './assets/media/grids/bench-press-v15.png',
    't-bar-row': './assets/media/grids/t-bar-row-v14.png',
};

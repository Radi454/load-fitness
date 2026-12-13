/* The focus screen's contract lives with the screen: `../focus/types.ts` owns it.
 *
 * This file is only the lane's door to it, so the state lane and the screen can
 * never drift into two copies of the same union. Anything the screen adds to the
 * contract arrives here without a second edit.
 */
export type {
    FocusCommand,
    FocusPlanRow,
    FocusPrefs,
    FocusSet,
    FocusShortening,
    FocusSummary,
    FocusTarget,
    FocusTechnique,
    FocusView,
} from '../focus/types';

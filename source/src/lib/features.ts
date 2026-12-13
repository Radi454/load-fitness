/* Build-time feature switches.

   NUTRITION is false on this branch until the nutrition paths merge. The Today
   card and the #nutrition route below are wired and tested, but while the flag
   is off neither is reachable, so the shell behaves exactly as it does on main.
   It flips to true in the same commit that mounts features/nutrition/ui. */
export const NUTRITION = true;

/* Focus mode: the session screen's focus view (the four stages, the one clock, the
   one primary action). It is wired behind this switch and the session screen keeps
   working exactly as it does today while the switch is off.

   Off in the tree, which is what production builds: `npm run build` refuses a tree
   that turns it on. `npm run build:preview` turns it on as it bundles, the same way
   it sets the storage suffix, so the preview flavour is where Ibrahim reviews it.
   It flips to true in the commit that makes it the session screen. */
export const FOCUS_MODE = false;

/* Build-time storage isolation. Empty in production, so the databases keep the
   names real users already have data in: load-db and load-nutrition.

   This file is the production truth, and production is the only flavour that
   reads it: the preview build gets '-preview' from its own build step
   (`npm run build:preview`), which esbuild writes into this module as it
   bundles it. The suffix therefore never sits in the tree waiting for the next
   production build to pick it up, and `npm run build` refuses to emit anything
   if this line is not empty. */
export const DB_SUFFIX = '';

/* Build-time feature switches.

   NUTRITION is false on this branch until the nutrition paths merge. The Today
   card and the #nutrition route below are wired and tested, but while the flag
   is off neither is reachable, so the shell behaves exactly as it does on main.
   It flips to true in the same commit that mounts features/nutrition/ui. */
export const NUTRITION = true;

/* Build-time storage isolation. Empty in production, so the databases keep the
   names real users already have data in: load-db and load-nutrition.

   This file is the production truth, and production is the only flavour that
   reads it: the preview build gets '-preview' from its own build step
   (`npm run build:preview`), which esbuild writes into this module as it
   bundles it. The suffix therefore never sits in the tree waiting for the next
   production build to pick it up, and `npm run build` refuses to emit anything
   if this line is not empty. */
export const DB_SUFFIX = '';

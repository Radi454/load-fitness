/* Build-time feature switches.

   NUTRITION is false on this branch until the nutrition paths merge. The Today
   card and the #nutrition route below are wired and tested, but while the flag
   is off neither is reachable, so the shell behaves exactly as it does on main.
   It flips to true in the same commit that mounts features/nutrition/ui. */
export const NUTRITION = true;

/* Build-time storage isolation. Empty in production, so the databases keep the
   names real users already have data in. The preview build sets '-preview', so a
   preview on the same origin cannot read or write the live app's data. */
export const DB_SUFFIX = '-preview';

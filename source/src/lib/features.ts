/* Build-time feature switches.

   NUTRITION is false on this branch until the nutrition paths merge. The Today
   card and the #nutrition route below are wired and tested, but while the flag
   is off neither is reachable, so the shell behaves exactly as it does on main.
   It flips to true in the same commit that mounts features/nutrition/ui. */
export const NUTRITION = false;

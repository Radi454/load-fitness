/* Switches the build-time flags to the preview flavour: nutrition on, storage
   names suffixed. CI runs the acceptance suite on this flavour, because that
   is the build the reviewer tests. Production flags stay untouched in git. */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const file = path.resolve(import.meta.dirname, '..', 'src/lib/features.ts');
let text = await readFile(file, 'utf8');
text = text.replace(/export const NUTRITION = (true|false);/, 'export const NUTRITION = true;')
    .replace(/export const DB_SUFFIX = '[^']*';/, "export const DB_SUFFIX = '-preview';");
await writeFile(file, text);
console.log('features.ts: NUTRITION = true, DB_SUFFIX = -preview');

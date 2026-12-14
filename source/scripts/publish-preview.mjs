/* Puts a preview where the reviewer opens it, and refuses a tree that cannot
 * answer its own page.
 *
 *   node scripts/publish-preview.mjs --check              # stage and verify, copy nothing
 *   node scripts/publish-preview.mjs --out <dir>          # copy the staged site into <dir> and verify
 *   node scripts/publish-preview.mjs --url <base>         # fetch every referenced file from a published
 *                                                         # base and compare it byte for byte
 *
 * The staging is the one the acceptance run uses (scripts/serve-preview.mjs), not a
 * second list kept here: a preview that went up by hand once shipped without
 * icons/ and site.webmanifest while the page referenced both, and every hosted
 * request for the manifest, the favicon and the launcher icons answered 404. The
 * verify step is what makes that a failed publish instead of a broken preview.
 */
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ENTRIES, referencedPaths, verifySite } from './serve-preview.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(here, '..');
const repoDir = path.resolve(sourceDir, '..');

const arg = (name) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? null : (process.argv[index + 1] ?? '');
};
const check = process.argv.includes('--check');
const out = arg('--out');
const url = arg('--url');

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function stageInto(dir) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    for (const entry of SITE_ENTRIES) {
        if (!existsSync(path.join(repoDir, entry))) {
            throw new Error(`the build has no ${entry}: run npm run build:preview first`);
        }
        await cp(path.join(repoDir, entry), path.join(dir, entry), { recursive: true });
    }
    return verifySite(dir);
}

async function hosted(base) {
    const page = await fetch(new URL('index.html', base));
    if (!page.ok) throw new Error(`${new URL('index.html', base)} answered ${page.status}`);
    const pageText = await page.text();
    const manifest = await fetch(new URL('site.webmanifest', base));
    if (!manifest.ok) throw new Error(`${new URL('site.webmanifest', base)} answered ${manifest.status}`);
    const manifestText = await manifest.text();
    const referenced = referencedPaths(pageText, manifestText);
    const failures = [];
    const lines = [];
    for (const relative of referenced) {
        const target = new URL(relative, base);
        const response = await fetch(target);
        if (!response.ok) {
            failures.push(`${relative} -> ${response.status}`);
            continue;
        }
        const hostedBytes = Buffer.from(await response.arrayBuffer());
        const local = path.join(out ?? path.join(sourceDir, '.tmp', 'preview-site'), relative);
        if (existsSync(local)) {
            const localBytes = await readFile(local);
            if (sha256(hostedBytes) !== sha256(localBytes)) failures.push(`${relative} -> served bytes differ from the build`);
        }
        lines.push(`  ${response.status}  ${relative}  ${sha256(hostedBytes).slice(0, 16)}`);
    }
    for (const line of lines) console.log(line);
    if (failures.length) throw new Error(`the published preview is missing or wrong:\n  ${failures.join('\n  ')}`);
    return referenced;
}

const scratch = path.join(sourceDir, '.tmp', 'preview-site');

/* A publish target is written into, never cleared. `--out` used to remove its
   directory recursively first, which turns one mistyped path into deleted work;
   a path that already holds anything is refused, and the staging happens in the
   scratch directory either way. */
if (out && existsSync(out)) {
    const present = await readdir(out);
    if (present.length) {
        throw new Error(`--out ${out} already holds ${present.length} entr${present.length === 1 ? 'y' : 'ies'}; publish to a new directory, or remove that one yourself`);
    }
}

const referenced = await stageInto(scratch);

if (check) {
    console.log(`check:preview: the staged site answers all ${referenced.length} files the page references`);
    for (const relative of referenced) console.log(`  ${relative}`);
}

if (out) {
    await mkdir(out, { recursive: true });
    for (const entry of SITE_ENTRIES) {
        await cp(path.join(scratch, entry), path.join(out, entry), { recursive: true });
    }
    console.log(`publish:preview: ${out} carries ${referenced.length} referenced file(s) and every one of them is there`);
}

if (url) {
    const base = url.endsWith('/') ? url : `${url}/`;
    const hostedFiles = await hosted(base);
    console.log(`publish:preview: ${base} answers all ${hostedFiles.length} files the page references, byte for byte`);
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildIdOf, catalogFiles, catalogRelease, classifyRequest, isApiPath, mayStore,
    parseShellAssets, shardOf, SHARD_COUNT,
} from '../src/lib/sw/policy';

/* The rule the app is built on: the app's files and the nutrition catalog may be
   cached; account requests and API calls never may. These tests hold the worker
   to it, including the paths that only become dangerous when someone changes a
   line by accident. */

const SCOPE = 'https://radi454.github.io/load-fitness/';
const LOCAL = 'http://127.0.0.1:8080/';

const facts = (url: string, extra: Partial<Parameters<typeof classifyRequest>[0]> = {}) => ({
    url,
    method: 'GET',
    mode: 'no-cors',
    destination: '',
    ...extra,
});

test('a navigation inside the app is the shell', () => {
    assert.equal(classifyRequest(facts(SCOPE, { mode: 'navigate', destination: 'document' }), SCOPE).kind, 'shell');
    assert.equal(classifyRequest(facts(`${SCOPE}#today`, { mode: 'navigate' }), SCOPE).kind, 'shell');
    assert.equal(classifyRequest(facts(`${SCOPE}index.html`, { destination: 'document' }), SCOPE).kind, 'shell');
});

test("the app's own hashed files are cached", () => {
    assert.equal(classifyRequest(facts(`${SCOPE}assets/app.9d2aafb441e0.js`), SCOPE).kind, 'asset');
    assert.equal(classifyRequest(facts(`${SCOPE}assets/app.9e7511b1ff7e.css`), SCOPE).kind, 'asset');
});

test('the catalog is cached, and its manifest is kept apart from the release files', () => {
    assert.equal(classifyRequest(facts(`${SCOPE}data/nutrition/manifest.json`), SCOPE).kind, 'catalog-manifest');
    assert.equal(classifyRequest(facts(`${SCOPE}data/nutrition/2026.12.3/index.json`), SCOPE).kind, 'catalog');
    assert.equal(classifyRequest(facts(`${SCOPE}data/nutrition/2026.12.3/foods/0e.json`), SCOPE).kind, 'catalog');
});

test('a Supabase project on another origin is never intercepted, read or write', () => {
    const project = 'https://abcdefghijklmnop.supabase.co';
    for (const path of ['/auth/v1/token?grant_type=password', '/rest/v1/workout_sessions?select=*', '/rest/v1/rpc/apply_session_op', '/realtime/v1/websocket']) {
        assert.equal(classifyRequest(facts(`${project}${path}`), SCOPE).kind, 'pass', path);
        assert.equal(classifyRequest(facts(`${project}${path}`, { method: 'POST' }), SCOPE).kind, 'pass', path);
    }
});

test('a Supabase stack mounted on the same origin is refused by path as well', () => {
    for (const path of ['rest/v1/workout_sessions', 'auth/v1/token', 'rest/v1/rpc/apply_session_op', 'rpc/pull_watermark']) {
        assert.equal(classifyRequest(facts(`${LOCAL}${path}`), LOCAL).kind, 'pass', path);
        assert.equal(classifyRequest(facts(`${LOCAL}load-fitness/${path}`), `${LOCAL}load-fitness/`).kind, 'pass', path);
    }
    assert.equal(isApiPath('/functions/v1/anything'), true);
    assert.equal(isApiPath('/assets/app.9d2aafb441e0.js'), false);
});

test('a request that carries a session header is never stored, whatever it asks for', () => {
    const shell = facts(`${SCOPE}assets/app.9d2aafb441e0.js`, { credentialsHeader: true });
    assert.equal(classifyRequest(shell, SCOPE).kind, 'pass');
    const page = facts(SCOPE, { mode: 'navigate', credentialsHeader: true });
    assert.equal(classifyRequest(page, SCOPE).kind, 'pass');
});

test('a write is never answered from the cache', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        assert.equal(classifyRequest(facts(`${SCOPE}data/nutrition/manifest.json`, { method }), SCOPE).kind, 'pass');
    }
});

test('the worker does not cache itself, so an update can always be seen', () => {
    assert.equal(classifyRequest(facts(`${SCOPE}sw.js`), SCOPE).kind, 'pass');
});

test('a file the app does not ask for, and another site on the same host, are left alone', () => {
    assert.equal(classifyRequest(facts(`${SCOPE}robots.txt`), SCOPE).kind, 'pass');
    assert.equal(classifyRequest(facts('https://radi454.github.io/other-app/assets/app.9d2aafb441e0.js'), SCOPE).kind, 'pass');
    assert.equal(classifyRequest(facts('chrome-extension://abc/assets/app.9d2aafb441e0.js'), SCOPE).kind, 'pass');
    assert.equal(classifyRequest(facts('not a url'), SCOPE).kind, 'pass');
});

test('only a complete, first-party answer is stored', () => {
    const headers = (values: Record<string, string> = {}) => ({ get: (name: string) => values[name.toLowerCase()] ?? null });
    assert.equal(mayStore({ ok: true, type: 'basic', headers: headers() }), true);
    assert.equal(mayStore({ ok: false, type: 'basic', headers: headers() }), false);
    assert.equal(mayStore({ ok: true, type: 'opaque', headers: headers() }), false);
    assert.equal(mayStore({ ok: true, type: 'basic', headers: headers({ 'set-cookie': 'sb=token; Path=/' }) }), false);
});

test('the shell is read from the page that names its own files', () => {
    const html = '<!doctype html><html><head>'
        + '<link rel="stylesheet" href="./assets/app.9e7511b1ff7e.css" />'
        + '</head><body><script src="./assets/app.9d2aafb441e0.js"></script></body></html>';
    const assets = parseShellAssets(html);
    assert.equal(assets.js, 'assets/app.9d2aafb441e0.js');
    assert.equal(assets.css, 'assets/app.9e7511b1ff7e.css');
    assert.equal(buildIdOf(assets), '9d2aafb441e0-9e7511b1ff7e');
    /* A page that names no hashed files still yields a name, never a crash. */
    assert.deepEqual(parseShellAssets('<html></html>'), { js: null, css: null });
    assert.equal(buildIdOf({ js: null, css: null }), 'none-none');
});

test('the catalog shard of a food matches the one the catalog build writes', () => {
    /* Values checked against data/nutrition/2026.12.3 in the catalog lane: every
       one of its 150 food ids lands in the shard file that holds it. */
    const expected: Record<string, string> = {
        'eg-fatta': '00',
        'eg-fasolia-beda': '04',
        'eg-basbousa': '08',
        'eg-feteer-meshaltet': '0d',
        'eg-bamia': '0e',
    };
    for (const [id, shard] of Object.entries(expected)) assert.equal(shardOf(id), shard, id);
    for (const id of Object.keys(expected)) {
        const index = Number.parseInt(shardOf(id), 16);
        assert.ok(index >= 0 && index < SHARD_COUNT);
    }
});

test('the files kept for a release are its index and the shards its foods live in', () => {
    const index = { releaseId: '2026.12.3', foods: [{ foodId: 'eg-fatta' }, { foodId: 'eg-bamia' }, { foodId: 'eg-fatta' }] };
    assert.deepEqual(catalogFiles('2026.12.3', index), [
        'data/nutrition/2026.12.3/index.json',
        'data/nutrition/2026.12.3/foods/00.json',
        'data/nutrition/2026.12.3/foods/0e.json',
    ]);
    assert.deepEqual(catalogFiles('2026.12.3', null), ['data/nutrition/2026.12.3/index.json']);
});

test('a manifest names a release, and anything else names nothing', () => {
    assert.equal(catalogRelease({ schemaVersion: 1, releaseId: '2026.12.3' }), '2026.12.3');
    assert.equal(catalogRelease({ releaseId: '' }), null);
    assert.equal(catalogRelease({}), null);
    assert.equal(catalogRelease(null), null);
    assert.equal(catalogRelease('2026.12.3'), null);
});

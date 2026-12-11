/* Which device database the screens read.
 *
 * The app's own data lives in one IndexedDB database per scope: the anonymous one
 * when nobody is signed in, and one named for the account when someone is. This is
 * what stops a second account on the same browser from being shown the first
 * account's rows, and what stops a signed-in account from being shown work recorded
 * before anyone signed in. The proof in a browser is in the report; this pins the
 * naming rule the rest of it rests on.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { deviceDbName, emptySnapshot, idbLoad, idbSave, setDeviceScope } from '../src/lib/storage';

test('the device database is named for the account signed in on it, and for nobody when nobody is', () => {
    const anonymous = deviceDbName(null);
    assert.equal(deviceDbName('11111111-1111-1111-1111-111111111111'), `${anonymous}-11111111-1111-1111-1111-111111111111`);
    assert.notEqual(deviceDbName('a'), deviceDbName('b'), 'two accounts never share a database');

    setDeviceScope(null);
    assert.equal(setDeviceScope(null), false, 'already anonymous');
    assert.equal(setDeviceScope('a'), true, 'signing in moves the scope');
    assert.equal(setDeviceScope('a'), false, 'and only once');
    assert.equal(setDeviceScope(null), true, 'signing out moves it back');
});

test('what the app actually opens follows the scope, not a copy of the rule', async () => {
    /* This one goes through idbSave and idbLoad, which open the database the app
       opens. A name built anywhere other than deviceDbName would leave this green
       and the app wrong, which is the failure the first test alone cannot catch. */
    const w = globalThis as unknown as { window?: { indexedDB?: IDBFactory } };
    w.window = { indexedDB: new IDBFactory() };

    const seeded = () => ({ ...emptySnapshot(), settings: { ...emptySnapshot().settings, onboarded: true } });

    setDeviceScope(null);
    await idbSave(seeded());

    setDeviceScope('aaaaaaaa-0000-4000-8000-000000000001');
    assert.equal(await idbLoad(), null, "an account does not read the device's anonymous data");
    await idbSave(seeded());

    setDeviceScope('bbbbbbbb-0000-4000-8000-000000000002');
    assert.equal(await idbLoad(), null, 'a second account reads neither of them');

    setDeviceScope('aaaaaaaa-0000-4000-8000-000000000001');
    assert.notEqual(await idbLoad(), null, 'the first account still has its own');

    setDeviceScope(null);
    assert.notEqual(await idbLoad(), null, "and the device's own data is back on sign-out");
});

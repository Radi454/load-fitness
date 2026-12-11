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
import { deviceDbName, setDeviceScope } from '../src/lib/storage';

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

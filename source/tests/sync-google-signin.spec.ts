import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readSnapshot } from './load-helpers';
import {
    BASE_URL,
    SKIP,
    STACK_ANON_KEY,
    STACK_URL,
    account,
    deviceDbFor,
    emptyAccount,
    outboxOf,
    serverSessions,
    signOut,
    snapshotIn,
} from './sync-helpers';

/* Signing in with Google, on the app the person actually uses.
 *
 * The identity provider is a stand-in (scripts/oauth-idp-stub.mjs): Google's page is
 * Google's, and the Auth server's Google provider has Google's endpoints compiled in.
 * Everything else is real: the Auth server mints the code, the app keeps the PKCE
 * verifier and spends the code, and the session it gets reaches the same database
 * through the same policies. See scripts/e2e-oauth.mjs, which starts all of it.
 *
 * The suite is named in that script and skipped everywhere else, so the ordinary
 * Playwright job stays green without a stack.
 */

const OAUTH = process.env.LOAD_STACK_OAUTH_URL;
const SKIP_OAUTH = SKIP || !OAUTH
    ? 'needs the local stack and a stand-in provider: npm run test:e2e:google'
    : false;

const GOOGLE_A = 'load-google-a@example.test';
const GOOGLE_B = 'load-google-b@example.test';

test.skip(SKIP_OAUTH, 'needs the local stack and a stand-in provider: npm run test:e2e:google');
test.describe.configure({ mode: 'serial' });

/** What the provider will do on the next consent page: approve as this person, or
 *  refuse the way a person closing the window does. */
async function provider(behavior: 'approve' | 'deny', email = GOOGLE_A): Promise<void> {
    const res = await fetch(`${OAUTH}/__control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ behavior, email, name: email.split('@')[0] }),
    });
    if (!res.ok) throw new Error(`the stand-in provider refused the control call: ${res.status}`);
}

/** The project this device points at, with the provider id the local stack names.
 *  These are the two public settings a person types into Settings, plus the provider
 *  id, which is the stack's and not a choice the screen offers. Config only: no
 *  session is written here, and the sign-in below is the app's own. */
async function pointAtStack(page: Page): Promise<void> {
    await page.goto(BASE_URL);
    await page.evaluate(({ url, key }) => {
        localStorage.setItem('load.sync.endpoint', JSON.stringify({ url, anonKey: key, env: 'local', provider: 'keycloak' }));
    }, { url: STACK_URL as string, key: STACK_ANON_KEY as string });
    await page.reload();
}

function syncCard(page: Page) {
    return page.locator('.ld-card', { has: page.locator('.ld-card-h', { hasText: 'Sync' }) });
}

async function openSettings(page: Page) {
    await page.locator('button.ld-mast-settings').click();
    await expect(syncCard(page)).toBeVisible();
}

/** One finished session, logged the way the screen in this tree offers.
 *
 *  Two session screens live in this repository: the older one ends from a «Finish»
 *  control and a confirmation, the gym screen from its summary. Whichever is on
 *  screen, the session is ended by pressing what a person presses, and the check is
 *  the same: one finished session on the device. */
async function logOneWorkoutHere(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Quick start' }).click();
    await expect(page.locator('.ld-session-main')).toBeVisible();
    await page.getByRole('button', { name: 'Log set' }).click();
    await expect(page.getByText('Set saved.')).toBeVisible();
    const summary = page.getByRole('button', { name: 'Session summary' });
    if (await summary.count()) {
        await summary.first().click();
        await page.getByRole('button', { name: 'Finish session' }).last().click();
    } else {
        await page.getByRole('button', { name: 'Finish', exact: true }).first().click();
        await page.getByRole('button', { name: 'Finish workout' }).click();
    }
    await expect.poll(async () => (await readSnapshot(page))?.sessions.length ?? 0, { timeout: 15_000 }).toBe(1);
}

/** The database the device keeps its own records in: the one with no account suffix.
 *  readSnapshot() picks the longest name it finds, which after a sign-out is the
 *  account's database and not this one, so this names the device's own by rule. */
async function deviceOwnDb(page: Page): Promise<string | null> {
    return page.evaluate(async () => {
        const list = indexedDB.databases ? await indexedDB.databases() : [];
        const names = list.map((d) => d.name || '').filter((n) => n.indexOf('load-db') === 0).sort((a, b) => a.length - b.length);
        return names[0] ?? null;
    });
}

async function deviceOwnSessions(page: Page): Promise<number> {
    const name = await deviceOwnDb(page);
    if (!name) return 0;
    return (await snapshotIn(page, name))?.sessions.length ?? 0;
}

/** A brand new account opens on the first-run card. It is not what this suite is
 *  about, and it sits over the controls the suite presses. */
async function skipOnboarding(page: Page): Promise<void> {
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    if (await skip.count()) {
        await skip.first().click();
        await expect(page.getByRole('button', { name: 'Quick start' })).toBeVisible({ timeout: 20_000 });
    }
}

/** Signing out is a network round trip and a flush; the card goes back to the
 *  signed-in branch until it finishes. A sign-in starts from a device that really
 *  has no session, so this waits for the storage key rather than for a screen that
 *  may still be painting. */
async function signedOutDevice(page: Page): Promise<void> {
    await signOut(page);
    await expect.poll(async () => page.evaluate(() => localStorage.getItem('load.sync.session')), { timeout: 20_000 }).toBeNull();
}

/** One press on the Google button. */
async function pressGoogle(page: Page): Promise<void> {
    const card = syncCard(page);
    await card.getByRole('button', { name: 'Continue with Google' }).click();
}

/** The wait for the way back: either a session is in storage, or the attempt ended
 *  (cancelled, stale) and the record it left is gone. No timer decides this. */
async function backFromGoogle(page: Page): Promise<void> {
    await page.waitForFunction(() => {
        const session = localStorage.getItem('load.sync.session');
        const pending = localStorage.getItem('load.sync.oauth.pending');
        return !!session || !pending;
    }, null, { timeout: 45_000 });
    const settings = page.locator('button.ld-mast-settings');
    const there = await settings.first().waitFor({ timeout: 8_000 }).then(() => true).catch(() => false);
    if (!there) {
        console.log('DIAG url', page.url());
        console.log('DIAG body', (await page.locator('body').innerText().catch(() => '?')).slice(0, 400).replace(/\n/g, ' | '));
        console.log('DIAG keys', await page.evaluate(() => JSON.stringify(Object.keys(localStorage))));
        console.log('DIAG session', await page.evaluate(() => (localStorage.getItem('load.sync.session') ?? 'none').slice(0, 120)));
    }
    /* A tab that deliberately signed in must never be shown the "this tab is on
       another account now" door: that notice is for a tab that was left behind by a
       different one, and it would send the person to a reload after their own press. */
    await expect(page.locator('.ld-lock')).toHaveCount(0);
    await settings.first().click();
    await expect(syncCard(page)).toBeVisible();
}

async function signedInAs(page: Page): Promise<string> {
    const card = syncCard(page);
    await expect(card.getByText('Signed in as')).toBeVisible({ timeout: 45_000 });
    /* The row that says who, named by its own label rather than by position. The
       card's other row is the sync state, so reading `.ld-kv b` first would answer
       with whatever happened to be on top: it used to be the project URL, and it is
       the state line once that went. A helper that reads by position can pass on a
       card it does not describe. */
    const who = card
        .locator('.ld-kv > div', { has: page.locator('span', { hasText: 'Signed in as' }) })
        .locator('b');
    await expect(who).toHaveCount(1);
    return (await who.innerText()).trim();
}

async function storedSession(page: Page): Promise<{ userId?: string; email?: string | null } | null> {
    return page.evaluate(() => {
        const raw = localStorage.getItem('load.sync.session');
        return raw ? JSON.parse(raw) : null;
    });
}

/* 1. A successful sign-in. */
test('1. one press on Google signs the device in, and the session syncs like any other', async ({ page }) => {
    await emptyAccount();
    await provider('approve', GOOGLE_A);
    await pointAtStack(page);
    await openSettings(page);
    await pressGoogle(page);
    await backFromGoogle(page);

    expect(await signedInAs(page)).toBe(GOOGLE_A);
    const session = await storedSession(page);
    expect(session?.email).toBe(GOOGLE_A);
    expect(session?.userId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    /* The code is spent and the URL it came back on is clean: a reload cannot replay it. */
    expect(new URL(page.url()).searchParams.get('code')).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('load.sync.oauth.pending'))).toBeNull();

    /* Not just a session in storage: the same outbox, the same pull, the same rows.
       A workout logged now reaches the account's table through the account's token. */
    await page.locator('.ld-tab').first().click();
    await skipOnboarding(page);
    await logOneWorkoutHere(page);
    await expect.poll(async () => (await serverSessions()).length, { timeout: 30_000 }).toBe(1);
});

/* 2. The person cancels at Google. */
test('2. cancelling at Google changes nothing and says so', async ({ page }) => {
    await provider('deny');
    await pointAtStack(page);
    await openSettings(page);
    await pressGoogle(page);
    await backFromGoogle(page);

    const card = syncCard(page);
    await expect(card.getByText('Google sign-in was cancelled')).toBeVisible({ timeout: 45_000 });
    expect(await storedSession(page)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('load.sync.oauth.pending'))).toBeNull();
    await expect(card.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
});

/* 3. A code that cannot be spent. Two ways: one this browser never asked for, and one
 *    the server has already spent. */
test('3. a stale code is refused as expired, and never signs anyone in', async ({ page }) => {
    await provider('approve', GOOGLE_A);
    await pointAtStack(page);

    /* The code this run really gets, taken from the navigation that carries it. */
    let spent = '';
    page.on('framenavigated', (frame) => {
        if (frame !== page.mainFrame()) return;
        const code = new URL(frame.url()).searchParams.get('code');
        if (code) spent = code;
    });
    await openSettings(page);
    await pressGoogle(page);
    await backFromGoogle(page);
    await signedInAs(page);
    expect(spent).not.toBe('');

    /* Back to signed out, and a fresh attempt of the app's own making: a verifier in
       storage and the address it was made for. The code is the spent one. */
    await signOut(page);
    await openSettings(page);
    const redirectTo = await page.evaluate(() => `${location.origin}${location.pathname}`);
    await page.evaluate((url) => {
        localStorage.setItem('load.sync.oauth.pending', JSON.stringify({
            verifier: 'a-verifier-this-browser-made-up-for-the-test',
            provider: 'keycloak',
            redirectTo: url,
            startedAt: Date.now(),
        }));
    }, redirectTo);
    await page.goto(`${BASE_URL}?code=${spent}`);

    const card = syncCard(page);
    await page.locator('button.ld-mast-settings').click();
    await expect(card.getByText('That sign-in link has expired')).toBeVisible({ timeout: 45_000 });
    expect(await storedSession(page)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('load.sync.oauth.pending'))).toBeNull();
});

/* 4. The callback address with no code in it: an ordinary load. */
test('4. a callback address with no code is an ordinary load, and changes nothing', async ({ page }) => {
    await pointAtStack(page);
    await openSettings(page);
    const redirectTo = await page.evaluate(() => `${location.origin}${location.pathname}`);
    await page.evaluate((url) => {
        localStorage.setItem('load.sync.oauth.pending', JSON.stringify({
            verifier: 'a-verifier-for-a-sign-in-that-never-came-back',
            provider: 'keycloak',
            redirectTo: url,
            startedAt: Date.now(),
        }));
    }, redirectTo);

    /* The address the code would have come back on, with nothing on it. */
    await page.goto(`${BASE_URL}?state=no-code-here`);

    await page.locator('button.ld-mast-settings').click();
    const card = syncCard(page);
    await expect(card.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    expect(await storedSession(page)).toBeNull();
    await expect(card.getByText('expired')).toHaveCount(0);
    /* The waiting record is left alone: it belongs to an attempt that may still be in
       the air in another tab, and this page has no code to spend with it. */
    expect(await page.evaluate(() => localStorage.getItem('load.sync.oauth.pending'))).not.toBeNull();
});

/* 5. A reload after the callback. */
test('5. a reload after the callback keeps the session and does not spend anything again', async ({ page }) => {
    await provider('approve', GOOGLE_A);
    await pointAtStack(page);
    await openSettings(page);
    await pressGoogle(page);
    await backFromGoogle(page);
    const first = await storedSession(page);
    expect(first?.email).toBe(GOOGLE_A);

    const authorizeCalls: string[] = [];
    page.on('request', (req) => {
        if (req.url().includes('/auth/v1/authorize')) authorizeCalls.push(req.url());
    });
    await page.reload();

    await page.locator('button.ld-mast-settings').click();
    expect(await signedInAs(page)).toBe(GOOGLE_A);
    const after = await storedSession(page);
    expect(after?.userId).toBe(first?.userId);
    expect(authorizeCalls).toHaveLength(0);
});

/* 6. Two accounts, and the work of the first one coming back with it. */
test('6. a workout logged offline under A survives a Google sign-in, a switch to B, and the return to A', async ({ page, context }) => {
    await emptyAccount();
    await provider('approve', GOOGLE_A);
    await pointAtStack(page);
    await openSettings(page);
    await pressGoogle(page);
    await backFromGoogle(page);
    await signedInAs(page);
    const aId = (await storedSession(page))?.userId as string;

    /* Logged with the network off: the only copy is in A's own database. */
    await page.locator('.ld-tab').first().click();
    await skipOnboarding(page);
    await context.setOffline(true);
    await logOneWorkoutHere(page);

    /* Nothing reached the server, and the work is waiting rather than refused: the
       difference matters, because a refused operation is the one that never goes up. */
    expect(await serverSessions()).toHaveLength(0);
    await expect.poll(async () => (await outboxOf(page, aId)).pending, { timeout: 20_000 }).toBe(1);
    expect((await outboxOf(page, aId)).failed).toBe(0);

    /* Reconnect: the queue drains on its own, no reload. Sixty seconds, as the
       two-device suite gives it: a client that failed while offline retries on its
       own schedule, and a shorter window measures the schedule rather than the fix. */
    await context.setOffline(false);
    await expect.poll(async () => (await serverSessions()).length, { timeout: 60_000 }).toBe(1);
    expect((await outboxOf(page, aId)).pending).toBe(0);

    await signedOutDevice(page);
    await openSettings(page);
    await provider('approve', GOOGLE_B);
    await pressGoogle(page);
    await backFromGoogle(page);
    expect(await signedInAs(page)).toBe(GOOGLE_B);
    const bId = (await storedSession(page))?.userId as string;
    expect(bId).not.toBe(aId);

    /* B is a different account on the same device: not A's sessions on screen, and
       not A's rows in B's own database. */
    const bDb = await deviceDbFor(page, bId);
    expect(bDb).not.toBeNull();
    expect((await snapshotIn(page, bDb as string))?.sessions.length ?? 0).toBe(0);
    const aDb = await deviceDbFor(page, aId);
    expect(aDb).not.toBeNull();
    expect((await snapshotIn(page, aDb as string))?.sessions.length ?? 0).toBe(1);

    await signedOutDevice(page);
    await openSettings(page);
    await provider('approve', GOOGLE_A);
    await pressGoogle(page);
    await backFromGoogle(page);
    expect(await signedInAs(page)).toBe(GOOGLE_A);
    expect((await storedSession(page))?.userId).toBe(aId);
    const back = await deviceDbFor(page, aId);
    expect((await snapshotIn(page, back as string))?.sessions.length ?? 0).toBe(1);

    /* And the account's rows are the account's rows: one session, still there. */
    const rows = await serverSessions();
    expect(rows).toHaveLength(1);
    expect(account('a').userId).not.toBe(aId);
});

/* 7. A device that has never been set up. The distribution carries the LOAD project,
 *    so the button is there without anyone pasting a URL or a key, and it asks that
 *    project for a code. The request is captured and stopped before it leaves: what
 *    is being proved is what the button does, not a sign-in, which is his to make
 *    with his own Google account. */
test('7. a brand-new device has the LOAD project already and shows the button with no pasting', async ({ page }) => {
    await page.goto(BASE_URL);
    /* Nothing set up: no endpoint record on this device. */
    expect(await page.evaluate(() => localStorage.getItem('load.sync.endpoint'))).toBeNull();

    let asked: URL | null = null;
    await page.route('**/auth/v1/authorize**', (route) => {
        asked = new URL(route.request().url());
        return route.abort();
    });

    await page.locator('button.ld-mast-settings').click();
    const card = syncCard(page);
    const google = card.getByRole('button', { name: 'Continue with Google' });
    await expect(google).toBeVisible({ timeout: 20_000 });
    /* No setup form, so nothing to paste. */
    await expect(card.getByRole('button', { name: 'Use this server' })).toHaveCount(0);
    await expect(card.locator('input[placeholder="https://project.supabase.co"]')).toHaveCount(0);

    /* Read before the press: the press starts a navigation this run stops, and the
       document that would answer afterwards is the aborted one. */
    const expectedRedirect = await page.evaluate(() => `${location.origin}${location.pathname}`);
    await google.click();
    await expect.poll(() => (asked ? asked.origin : ''), { timeout: 20_000 }).toBe('https://eisvsqrlouuejznakckk.supabase.co');
    /* The code is asked to come back to the directory this build is served from. */
    expect(asked!.searchParams.get('redirect_to')).toBe(expectedRedirect);
    expect(asked!.searchParams.get('code_challenge_method')).toBe('s256');
    expect(asked!.searchParams.get('code_challenge')).toHaveLength(43);
    /* And the default was read, not stored: back on the app's own address, the device
       still has no record of its own, so nothing was written on the way to the button. */
    await page.goto(BASE_URL);
    expect(await page.evaluate(() => localStorage.getItem('load.sync.endpoint'))).toBeNull();
});

/* 8. A device that was already set up. Its configuration and its records are its own,
 *    and signing in does not move them: the account starts empty, the device keeps
 *    everything, and doing it twice does not duplicate a thing. */
test('8. a set-up device keeps its own configuration and records, and signing in twice moves nothing twice', async ({ page }) => {
    await emptyAccount();
    await provider('approve', GOOGLE_A);
    await pointAtStack(page);
    const stored = await page.evaluate(() => localStorage.getItem('load.sync.endpoint'));

    /* Records that belong to the device, made before any account exists. */
    await page.locator('.ld-tab').first().click();
    await skipOnboarding(page);
    await logOneWorkoutHere(page);

    await openSettings(page);
    await pressGoogle(page);
    await backFromGoogle(page);
    expect(await signedInAs(page)).toBe(GOOGLE_A);
    const aId = (await storedSession(page))?.userId as string;

    /* The device's own setting is untouched, byte for byte. */
    expect(await page.evaluate(() => localStorage.getItem('load.sync.endpoint'))).toBe(stored);
    /* The account starts with nothing of the device's, and nothing was uploaded. */
    const aDb = await deviceDbFor(page, aId);
    expect((await snapshotIn(page, aDb as string))?.sessions.length ?? 0).toBe(0);
    await page.waitForTimeout(2_000);
    expect(await serverSessions()).toHaveLength(0);

    /* Sign out: the device's own record is on screen again, untouched. */
    await signedOutDevice(page);
    await expect.poll(async () => deviceOwnSessions(page), { timeout: 20_000 }).toBe(1);

    /* Sign in again, same account: still nothing moved, still nothing duplicated. */
    await openSettings(page);
    await pressGoogle(page);
    await backFromGoogle(page);
    expect(await signedInAs(page)).toBe(GOOGLE_A);
    expect((await storedSession(page))?.userId).toBe(aId);
    expect((await snapshotIn(page, (await deviceDbFor(page, aId)) as string))?.sessions.length ?? 0).toBe(0);
    await page.waitForTimeout(2_000);
    expect(await serverSessions()).toHaveLength(0);

    /* And the device's own data is still one session, not two. */
    await signedOutDevice(page);
    await expect.poll(async () => deviceOwnSessions(page), { timeout: 20_000 }).toBe(1);
});

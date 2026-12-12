/* The sync suite, named once.
 *
 * These eleven files are what the two-device job runs, what the hosted job runs, and
 * what the hosted job's collection step counts. They used to be written out twice, in
 * the two runners, while the collection step globbed tests/sync-*.spec.ts: a new spec
 * that matched the glob was counted as collected and never run, and the guard sat at
 * "collected 24" with 23 running. One list is what stops that: the number collected
 * and the number run cannot disagree when they come from the same place.
 *
 * A spec belongs here only if both jobs can run it on a plain stack. One that needs
 * its own harness (the Google sign-in suite needs a stand-in identity provider) has
 * its own job, and is named there.
 */
export const SYNC_SPECS = [
    'tests/sync-two-device.spec.ts',
    'tests/sync-outbox-reopen.spec.ts',
    'tests/sync-two-device-food.spec.ts',
    'tests/sync-open-workout-screen.spec.ts',
    'tests/sync-account-switch-isolation.spec.ts',
    'tests/sync-account-switch-signed-out-meal.spec.ts',
    'tests/sync-account-switch-sessions-pull.spec.ts',
    'tests/sync-account-switch-signout-flush.spec.ts',
    'tests/sync-two-tabs-one-profile.spec.ts',
    'tests/sync-hydration-account-switch.spec.ts',
    'tests/sync-restore-account-switch.spec.ts',
];

/** How many test cases that list yields. The guard in CI refuses a run below it. */
export const SYNC_TEST_FLOOR = 23;

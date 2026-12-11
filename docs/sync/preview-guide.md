# Preview guide: limits you should know before you test

This is the single place a known limit is written down. Every line below is something
a person can run into on this preview, said in terms of what they will see and what to
do about it. If a limit is not here, it has not been verified; do not assume it is not
there.

## A database that ran the earlier food migrations keeps the old food function

The food write function, `apply_food_op`, gained a rule that an insert cannot revive a
meal that was deleted at a later revision. That rule was written into the earlier
migration file in place, and the reconciled file that ships is the gated definition a
fresh database gets. A database that already ran the earlier files keeps the ungated
function until it is reset or the function is re-created by hand.

What you will see: on such a database, logging a meal again under the id of a meal you
deleted brings the meal back even when the app should have refused it.
What to do: reset the database, or re-create `apply_food_op` from
`supabase/migrations/20261211030000_food_op_reconciled.sql`.

## An undo from a device that deleted the meal before this change is refused

A device records a meal's revision when it deletes it, and an undo carries that
revision. A device that deleted a meal before this change never learned it, so its undo
arrives with no revision and is refused.

What you will see: the meal stays deleted, and the undo appears not to work.
What to do: log the meal again as a new meal. Undo works normally for meals deleted
after this change.

## The browser suites still sign in through the old key

The two-device browser suites on this branch still set the old `load.sync.config` key
instead of signing in through the interface. They prove the sync and the isolation
behaviour, and they do not prove a real sign-in.

What you will see: nothing in the app. This matters for what the test results mean.
What to do: read the sync suites as evidence of the queue and the row rules, and treat
a real sign-in as unproven until the harness signs in against a real project.

## The queue order does not yet survive a clock that goes backwards

The queue sorts operations by the time the device stamped them. A device whose clock
moves backwards can stamp a delete earlier than the insert it followed, and the queue
then sends the delete first.

What you will see: a meal or a set that was logged and then removed could arrive in the
wrong order, and the server can answer with a conflict that looks unrelated to the
clock.
What to do: this is being fixed by ordering stamped operations by their sequence
number first. Until that lands, do not change a device's clock backwards while the app
has unsent work.

## Records made before anyone signs in are not uploaded

Signing in gives the device an account, and the account names the local database. Work
recorded before any sign-in is not carried into the first account that signs in.

What you will see: after signing in for the first time on a device that already had
work on it, that earlier work is not on the account.
What to do: nothing yet; this is a decision, not a defect. Keep a device signed in if
you need its work on the account.

## Leaving the account is a durable intent, not one transaction

Signing out records the intent to finish what is queued, and it is not a single atomic
step with the queue itself.

What you will see: if the app dies between those steps, the device may hold a queue
that no longer has an account to send it under, and the queue waits until the next
sign-in.
What to do: let a sign-out finish before closing the app, and sign back in as the same
account if you are not sure it did.

## Per-row ordering inside one write is not covered by the queue fix

One write can carry several operations for the same row, and those are ordered by the
device's timestamp first, separately from the queue's own ordering.

What you will see: nothing on a device whose clock moves forward. On a device whose
clock moves backwards, two pending operations for the same row could be applied in the
other order.
What to do: treat it as the same limit as the clock above, and wait for the queue fix
before trusting a backwards clock with unsent work.

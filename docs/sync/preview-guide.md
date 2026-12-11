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

## Work recorded before you sign in stays on this device

Workouts and meals you record before you sign in stay on this device. They are not
uploaded to any account, no account can see them, and they come back on screen when you
sign out. There is no one-tap way to move them into an account in this preview.

## An account sees only its own history

An account sees only its own history, on the server and on the device. Anything
recorded before you signed in, or under a different account, is not shown while you are
signed in. Signing in to an account on a device starts that account's own copy, with the
app's default units and language.

## An open workout belongs to the screen it was started on

A workout that is still open belongs to the screen it was started on: if you sign in
while a workout is open, it leaves the screen and comes back when you sign out.

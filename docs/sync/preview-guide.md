# Preview guide: limits you should know before you test

This is the single place a known limit is written down. Every line below is something
a person can run into on this preview, said in terms of what they will see and what to
do about it. If a limit is not here, it has not been verified; do not assume it is not
there.

## The food write rule lives in its own migration now

`apply_food_op` refuses an insert that would revive a meal deleted at a later revision.
The rule was first written into an earlier migration file in place, which meant a
database that had already run that file kept the ungated function. It is now stated
again in `20261211040000_op_revive_guard.sql`, later than every other food migration, so
a database that applies the migrations in order converges on the guarded function.

What you will see: nothing, once that migration has been applied.
What to do: apply the migrations, including the new one. A database that stops before
it still answers the old way, and a meal you deleted can come back when you log it again.

## An undo from a device that deleted the meal before this change is refused

A device records a meal's revision when it deletes it, and an undo carries that
revision. A device that deleted a meal before this change never learned it, so its undo
arrives with no revision and is refused.

What you will see: the meal stays deleted, and the undo appears not to work.
What to do: log the meal again as a new meal. Undo works normally for meals deleted
after this change.

## The browser suites sign in for real, and that is all they prove about it

The two-device suites create an account and sign in through Settings, waiting for the
"Signed in as" line before they touch anything. What they prove is that a sign-in
against the hosted project lands, and that the sync and isolation behaviour holds once
it has.

What they do not prove: a wrong password, an expired session, and a sign-in that is
refused are all untested here. Nothing in this preview has been through any of them.
What to do: read a green sync run as evidence about the queue and the row rules, and
treat every failure path at sign-in as unproven until a suite exercises it.

## An old tab can keep the previous build's cache on the device

The app removes the files of the build before it once no open tab is still running
that build. A tab that was already open when this change shipped cannot answer the
question the app asks, so it counts as an old build and nothing is removed while it
stays open.

What you will see: nothing. The device keeps one extra copy of the previous build
until that tab is reloaded or closed.
What to do: reload or close old tabs if you are looking at storage use. The next
release, or a reload, clears it.

## The queue is ordered by a counter, not by the clock

The queue is ordered by a counter stamped when each change is written, not by the device
clock, so a clock that jumps backwards can no longer send a delete before the insert it
depends on. Changes that were already waiting on a device when it upgrades go out before
the new ones. The one case not covered: if an older version of the app is installed over
a newer one, the order of what it has waiting is no longer guaranteed.

## Work recorded before you sign in stays on this device

Workouts and meals you record before you sign in stay on this device. They are not
uploaded to any account, no account can see them, and they come back on screen when you
sign out. There is no one-tap way to move them into an account in this preview.

## Signing out waits for the last change, and says so when it cannot save it

Signing out sends whatever is still waiting to the account first. If that write is
refused, the app does not sign out: it says the last change is not saved to this
account yet, and offers to retry. Signing out anyway loses that change.

What you will see: the sign-out does not happen, and a line at the top says why.
What to do: retry when the connection is back. Use "Sign out anyway" only when you
mean to drop the change.

## An account sees only its own history

An account sees only its own history, on the server and on the device. Anything
recorded before you signed in, or under a different account, is not shown while you are
signed in. Signing in to an account on a device starts that account's own copy, with the
app's default units and language.

## An open workout belongs to the screen it was started on

A workout that is still open belongs to the screen it was started on: if you sign in
while a workout is open, it leaves the screen and comes back when you sign out.

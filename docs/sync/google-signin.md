# Signing in with Google

The Google button signs a device in the same way a password does: the Auth server
issues a session, and the app puts that session through the one adoption path it
already had. Nothing about the account changes because of how it signed in: same
outbox, same pull cursor, same per-account database, same flush on sign-out.

This note records the one decision that was not obvious, the two settings the
project owner has to add, and what has and has not been proven.

## The callback: the directory the build is served from

GitHub Pages gives every build its own address:

    https://radi454.github.io/load-fitness-preview/<sha>/     a preview build
    https://radi454.github.io/load-fitness/                   the release

The app asks for the code to come back to the directory the person is standing in
(`src/lib/sync/oauth.ts`, `callbackUrl`). The project approves that shape with one
entry, so no build ever needs an allow-list edit:

    https://radi454.github.io/load-fitness-preview/**
    https://radi454.github.io/load-fitness/

Supabase Auth's redirect allow list supports wildcards, with `*` matching any run
of characters except the separators `.` and `/`, and `**` matching any run
including them (Supabase docs, "Redirect URLs", updated 10 December 2026). A
preview directory such as `/load-fitness-preview/17aa4d4/` is one segment and a
trailing slash, so `**` covers it; the release directory is named exactly.

### Why not one stable callback page

The alternative is a fixed page (say `/load-fitness-preview/callback/`) that takes
the code and hands the session to the build that started the sign-in. It needs two
exact allow-list entries and no wildcard, which reads as the tighter option. The
cost is real and it is paid on every deploy: a second page has to exist at a path
outside any build, carry its own copy of the exchange, and stay in step with the
storage keys the app uses. The preview site is a static deployment whose only
content is the build; adding a page beside it means a second artifact that can
drift, and a session written by a page the app does not own.

The wildcard entry is scoped to the two directories the app is ever served from.
Anything else on `radi454.github.io` (`/other-repo/`, another project's Pages
site) is not covered, and the Auth server was checked to confirm it: a code asked
to land there is sent to the Site URL instead.

### What the code carries, and why a leak is not a sign-in

The app keeps a secret (the PKCE verifier, 32 random bytes) in local storage and
sends only its SHA-256 to the Auth server. The code that comes back is worth
nothing without that secret, which never leaves the browser. A code that arrives
with no verifier waiting for it, or at an address the verifier was not made for, or
older than ten minutes, is refused without being offered to the server. A code the
server has already spent is refused by the server, and the app says "expired, press
the button again".

The callback is stripped from the URL with `history.replaceState` before anything
else runs, so a reload cannot replay it.

## Settings the project owner adds

In the hosted project (Authentication → URL Configuration):

| Setting | Value |
| --- | --- |
| Site URL | `https://radi454.github.io/load-fitness/` |
| Redirect URLs | `https://radi454.github.io/load-fitness/` |
| Redirect URLs | `https://radi454.github.io/load-fitness-preview/**` |

In Authentication → Providers → Google: the client id and the client secret from
Google Cloud. The secret belongs there and nowhere else: not in the repository, not
in the bundle, not in a message.

The provider id the app asks for is `google`. A device pointed at a stack that
names its provider something else records that name with the endpoint
(`load.sync.endpoint.provider`); the Settings screen never sets it.

## What was proven, and how

`npm run test:e2e:google` starts the real Auth server, PostgREST and PostgreSQL
(the harness `scripts/auth-stack-test.mjs` already used for the isolation run), a
stand-in identity provider (`scripts/oauth-idp-stub.mjs`), and the built site, then
runs the suite. The stand-in is the one piece that is not real: Google's consent
page belongs to Google, and the Auth server's Google provider has Google's
endpoints compiled in. The Auth server's own half, flow state, PKCE challenge,
code, allow list and token grant, is real and is the same for every provider.

Against the Auth server, with the two entries above configured:

| Check | Result |
| --- | --- |
| A code asked to land at `https://radi454.github.io/load-fitness-preview/17aa4d4/` lands there and buys a session | pass |
| A code asked to land at `https://radi454.github.io/load-fitness/` lands there and buys a session | pass |
| `https://radi454.github.io/other-repo/` is not accepted: the code goes to the Site URL | pass |
| `https://evil.example/steal` is not accepted: the code goes to the Site URL | pass |
| A code is spent once: the second offer is refused `flow_state_not_found` | pass |

In the browser, six cases:

| Case | Result |
| --- | --- |
| 1. One press on Google signs the device in, and a workout logged afterwards reaches the account's table | pass |
| 2. Cancelling at Google changes nothing, says so, and leaves no session or waiting record | pass |
| 3. A spent code is refused as expired and signs nobody in | pass |
| 4. A callback address with no code is an ordinary load | pass |
| 5. A reload after the callback keeps the session and spends nothing again | pass |
| 6. A workout logged offline under A survives a Google sign-in, a switch to B, and the return to A | pass |

The suite bites: with the code exchange disabled in `oauth.ts` and the bundle
rebuilt, case 1 fails on the wait for a session. Unit coverage is in
`tests/sync-oauth.test.ts`, including the challenge vector from RFC 7636 Appendix B.

## What is not proven here

- Google's own consent page, and the client id and secret in the provider
  configuration. Both belong to the project owner.
- The hosted project's TLS, CORS and Auth version. The allow-list behaviour above
  was checked on the Auth server build the harness runs (2.199.0); the rule the
  hosted project applies is the one its documentation states.
- One thing was checked against the hosted project itself, because it decides
  whether a browser can even reach the authorize endpoint: a GET of
  `/auth/v1/authorize` with no `apikey` header is answered by the Auth server
  (`400 Unsupported provider: provider is not enabled` while the provider is off),
  not by the gateway's `401 No API key found in request`. So the navigation the
  button makes is allowed there, and the app does not have to put the publishable
  key in the URL.

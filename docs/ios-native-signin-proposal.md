# Native iPhone sign-in · proposal for review

This is a proposal only. No native auth route has been added. The event application contract still assumes the current Express session cookie.

## What exists today

Web login accepts a Firebase ID token, verifies it with revocation checks, regenerates the Express session, and sets an `httpOnly` `connect.sid` cookie. The cookie lasts seven days, uses `SameSite=Lax`, and is scoped to `.pholio.studio` in production.

`POST /api/login` is a session-lifecycle path. It requires `X-Pholio-Request: same-origin`. A present `Origin` or `Referer` must be an allowed app or marketing origin. A missing Origin is tolerated on login only.

Dashboard writes under `/api/talent` and `/api/agency` require both that custom header and a recognized app Origin or Referer. Production enables this guard. A native request with no Origin currently fails `SAME_ORIGIN_REQUIRED`.

`POST /api/logout` destroys the Express session, clears the cookie, and asks Firebase to revoke that person's refresh tokens. Talent settings can list devices and end one session or every other session. Those device rows are keyed by `sess.userId`, which for an agency login is the organization ID.

Firebase ID tokens expire after about an hour. The web client refreshes them and posts a new token to `/api/login` when the Express session is gone.

## Recommended contract

Keep the web cookie path unchanged. Add a separate native session that is not a cookie.

1. **Exchange.** The iPhone signs in with Firebase, then `POST /api/auth/native/session` with the ID token. Express verifies the token with the existing revocation check, applies the same account matching, launch, legal and onboarding gates, and creates a server session marked as native. The response returns an opaque session secret once. Store that secret in the Keychain. Do not put it in logs, URLs or analytics.
2. **Use.** Native requests send `Authorization: Bearer <session-secret>`. They do not send the web cookie. Existing `requireAuth`, role, membership, legal and ownership checks stay in place.
3. **Renewal.** When a request returns 401, the app refreshes the Firebase ID token and exchanges it again for a new native session. Rotate the opaque secret on each successful exchange. Do not silently reuse a revoked session.
4. **Revocation.** Ending one device deletes that native session. Ending every session, a ban, or a missing user row deletes every native and web session for that person. A 401 clears private client state.
5. **Sign-out.** Native sign-out deletes only the current native session and signs out of Firebase on the device. It does not call the current web logout, because that logout revokes Firebase refresh tokens for every surface. A separate "sign out everywhere" action can keep the current global revoke.

## Writes and the same-origin guard

Do not add the iPhone to the Origin allowlist, and do not accept a forged `Origin: https://app.pholio.studio` as proof. Any client can send that header.

Keep the current cookie guard exactly as it is: cookie-authenticated writes still need the custom header and a recognized app Origin or Referer.

Skip that cookie CSRF check only when the request authenticates with a native bearer secret and presents no session cookie. A request that sends both a cookie and a bearer token is rejected. CSRF depends on the browser attaching cookies automatically. A Keychain secret is not attached by a third-party page.

Public open-call reads stay public. Arrival still mints a claim only after the applicant is signed in.

## Decisions needed before coding

1. Confirm the opaque native session rather than trying to reuse the `.pholio.studio` cookie on iOS.
2. Confirm that iPhone sign-out ends only that device, and that "sign out everywhere" remains a separate action.
3. Confirm that agency and team native sessions stay out of the first native auth slice. The first iPhone journey is an adult applicant.
4. Confirm Sign in with Apple is a later Firebase provider question, not a second Express session system.

## Tests for the later slice

Use local SQLite fixtures only. Cover token exchange, expired and revoked Firebase tokens, session rotation, 401 after device revocation, cookie-guard writes still failing without Origin, native writes succeeding without Origin, mixed cookie-plus-bearer rejection, and web login remaining unchanged.

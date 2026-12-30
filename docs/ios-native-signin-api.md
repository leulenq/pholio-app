# Native applicant sessions

This first release supports existing adult applicants with a linked Firebase UID, verified email, completed onboarding and current legal acceptance. It does not register users, link by email, join teams or create profiles. Keep the [event application contract](ios-event-application-api.md) for the rest of the journey.

## Exchange

Use a cookie-free HTTPS client. Send JSON to `POST /api/auth/native/session` with no Authorization header on first sign-in.

```json
{ "idToken": "<Firebase ID token>" }
```

Firebase Admin verifies the ID token and checks revocation on every exchange. An initial sign-in requires a Firebase authentication within five minutes. Refreshing an ID token alone does not update the authentication time. See [Firebase session management](https://firebase.google.com/docs/auth/admin/manage-sessions) and [recent sign-in checks](https://firebase.google.com/docs/auth/admin/manage-cookies).

A successful response has HTTP 200 and private, no-store caching.

```json
{
  "success": true,
  "data": {
    "accessToken": "<opaque device credential>",
    "expiresAt": "2026-12-30T13:00:00.000Z",
    "renewUntil": "2027-01-06T12:00:00.000Z"
  }
}
```

Store the credential in the device Keychain. Keep it out of logs, URLs, analytics and backups. The registry stores a verifier and a separate public device ID. Each initial exchange creates a device row. Web settings can end it like any other session.

## Use and renewal

Send `Authorization: Bearer <accessToken>` without cookies. Do not fabricate an Origin or send a Firebase token as the native bearer. Only the server's verified native request can skip the cookie write guard. The browser keeps its existing guard and login flow.

The allowed requests cover account context, [saving professions](ios-professions-api.md), reading a public call and recording its arrival, reading the applicant profile and media sets, the talent applications routes, thread and unread reads, and deleting sessions through talent settings. Team operations and other APIs are outside this credential's scope.

- Access lasts one hour. After expiration only renewal and device sign-out remain available for the device's seven-day renewal window.
- Renew through the same POST, with the current bearer and a refreshed Firebase ID token for the same user. Serialize renewals. A successful exchange rotates the secret, resets both deadlines and keeps the device ID. Replace the Keychain entry immediately. Losing the response can require interactive sign-in.
- On 401, stop showing private data. Try renewal once if within the window. On failure clear the credential and require interactive sign-in. Never drop the bearer to turn a failed renewal into a new device. Retry submissions with the exact original body and idempotency key. Check for an existing message before retrying a reply.
- Local session removal takes effect on the next request. Firebase-only revocation is checked at exchange, so access can continue until expiry. Web logout retains its existing behavior. Use the explicit global action for immediate server-wide sign-out.

## Sign-out

| Request | Effect |
| --- | --- |
| `DELETE /api/auth/native/session` | Ends this device only. Clear Keychain, cached account data and Firebase state on this phone. |
| `DELETE /api/auth/native/sessions` | Requires a current access token. Revokes Firebase refresh tokens and ends this person's live Pholio sessions, including browser sessions. |
| `DELETE /api/talent/settings/sessions/:sid` | Ends another device belonging to the same user. |
| `DELETE /api/talent/settings/sessions` | Ends other devices and preserves this one. |

Both native DELETE routes return 204 on success. Global sign-out returns 503 with `FIREBASE_REVOCATION_INCOMPLETE` if the provider could not confirm revocation. Local sessions have still been removed. Tell the person that provider sign-out is incomplete. A failed network request alone cannot guarantee server sign-out.

Invalid credentials and unsupported identities return 401. `RECENT_SIGN_IN_REQUIRED` needs interactive Firebase authentication. Mixed cookies and native credentials return 400. Account restrictions, onboarding, legal and launch gates can return 403. Respect rate limiting on 429.

# Professions API for the iPhone client

A person can choose one to three professions in order. The first one leads. The list belongs to the signed-in person and is private to them. This implements the [approved proposal](ios-professions-proposal.md).

Choosing a profession grants nothing. It does not change the login role, team membership, representation, verified credits, photo display rights, the legacy profile discipline or the requirements of any event call. Do not use it to decide access. Keep using the [event application contract](ios-event-application-api.md) for intake.

## Keys

| Key | English label |
| --- | --- |
| `model` | Model |
| `photographer` | Photographer |
| `stylist` | Stylist |
| `makeup` | Makeup |
| `hair` | Hair |
| `creative_direction` | Creative direction |

Keys are exact, lowercase and stable. The server returns no labels, so localize them in the app. Tolerate an unrecognized key when reading in case a later release adds one.

## Authentication

- **iPhone:** send `Authorization: Bearer <accessToken>` from the [native session API](ios-native-signin-api.md). Send no cookies and no Origin. Use the exact path `/api/account/professions`. A trailing slash, different casing or another method returns 401 `NATIVE_SESSION_INVALID`.
- **Web:** send the session cookie, `X-Pholio-Request: same-origin` and the browser's Origin or Referer from the Pholio app. The existing web API client already adds the header. Do not send an Authorization header or a Firebase token on the write.

All responses are `Cache-Control: private, no-store`. Cache by `person.id` and clear on sign-out.

## Read

`GET /api/account/context` keeps its [existing fields](unified-account-model.md) and adds three.

```json
{
  "success": true,
  "data": {
    "person": { "id": "person-uuid", "displayName": "Ren Lane" },
    "profile": { "id": "profile-uuid", "displayName": "Ren Lane" },
    "organizations": [],
    "legacyDashboardPath": "/dashboard/talent",
    "professions": [],
    "professionsRevision": 0,
    "suggestedProfession": "model"
  }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `professions` | `[String]` | Saved keys, lead first. Empty means the person has not chosen. |
| `professionsRevision` | `Int` | `0` before the first save. Increases by one on every successful save. |
| `suggestedProfession` | `String?` | Optional hint from the legacy profile. Currently `"model"` or `null`. |

Every account starts empty, including accounts that existed before this release. `suggestedProfession` is present only for a personal session that has not chosen and whose legacy discipline is `model`. That discipline is often a default, so show the hint as an offer. Never save it without the person's confirmation.

There is no `GET /api/account/professions`.

## Save

`PUT /api/account/professions` replaces the whole list. Send `Content-Type: application/json` and no query parameters.

```json
{ "professions": ["photographer", "model"], "expectedRevision": 0 }
```

| Field | Rule |
| --- | --- |
| `professions` | Required. Array of 1 to 3 distinct keys, lead first. |
| `expectedRevision` | Required. The `professionsRevision` the edit started from, as a JSON integer from 0 to 2147483646. |

Both fields are required and any other field is rejected. The server always writes for the signed-in person. Once saved, the list cannot be cleared.

Success is HTTP 200. Update the cached context with `data` and set `suggestedProfession` to `null`.

```json
{ "success": true, "data": { "professions": ["photographer", "model"], "professionsRevision": 1 } }
```

Saving an unchanged list also succeeds and increases the revision. Skip the request when nothing changed.

## Conflicts and retries

The server checks the revision and saves the list in one transaction. When two saves start from the same revision, one succeeds and the other gets HTTP 409 with the current state.

```json
{
  "success": false,
  "error": "PROFESSIONS_REVISION_CONFLICT",
  "data": { "professions": ["stylist"], "professionsRevision": 2 }
}
```

- Replace the cached list and revision with `data`.
- If `data.professions` equals what was sent, treat the save as done. This happens when a response was lost and the request was retried.
- Otherwise show the current list and let the person decide. Do not resend automatically.
- Send one save at a time.

## Errors

Errors from this API use `{ "success": false, "error": "<CODE>" }`. Some shared gates omit `success` or add `message`, and the web guard and unexpected failures return `error` as an object. Branch on the HTTP status first and decode `error` leniently.

| Status | `error` | What to do |
| --- | --- | --- |
| 400 | `INVALID_PROFESSIONS_REQUEST` | Fix the request: JSON object with exactly the two fields, no query string. |
| 400 | `INVALID_PROFESSIONS_REVISION` | Send the revision as a non-negative integer. |
| 400 | `INVALID_PROFESSIONS_COUNT` | Send an array of one to three keys. |
| 400 | `UNKNOWN_PROFESSION` | Send only the keys above. |
| 400 | `DUPLICATE_PROFESSION` | Remove the repeated key. |
| 400 | `MIXED_CREDENTIALS` | Remove cookies from the native request. |
| 401 | `NATIVE_SESSION_INVALID` | Follow native renewal. On web, remove any Authorization header or Firebase token. |
| 401 | `Authentication required` | Web only. Sign in again. |
| 403 | `PERSONAL_SESSION_REQUIRED` | Team sessions cannot edit professions. Hide the editor when `legacyDashboardPath` is `/dashboard/agency`. |
| 403 | `ACCOUNT_CONTEXT_UNAVAILABLE` | The account changed during the request. Reload context. |
| 403 | `EMAIL_VERIFICATION_REQUIRED`, `ONBOARDING_REQUIRED`, `LEGAL_ACCEPTANCE_REQUIRED` | Finish the required account step. |
| 403 | `ADULTS_ONLY_LAUNCH`, `Account restricted` | Stop. The account cannot save. |
| 403 | `error.code` = `SAME_ORIGIN_REQUIRED` | Web only. Send the request from the Pholio app with its guard header. |
| 409 | `PROFESSIONS_REVISION_CONFLICT` | See above. |
| 503 | `PROFESSIONS_UNAVAILABLE` | Storage is not ready. Let the person continue and try later. |
| 500 | object | Retry the same body. A 409 on retry shows whether the first save landed. |

Malformed JSON returns 400 from the shared error handler with an object `error`. Invalid input is rejected before the revision is checked.

## Limits of this release

- Only personal (`TALENT`) sessions that have finished onboarding can save. A new person cannot choose professions before or during onboarding.
- A team session reads its own member's list, which is empty in practice, and gets no suggestion.
- Outside account context, professions appear only in the person's own data export. The profile, public portfolio, agency views and submissions do not include them.
- No profession-specific fields or tools exist yet. Saving needs no measurements, but the existing profile completeness and onboarding essentials still apply the same modeling checks to everyone.

## Server notes

The [migration](../migrations/20261230090000_create_person_professions.js) adds `person_profession_revisions` (one row per person) and `person_professions` (unique position and unique key per person). It backfills nothing. Both tables cascade on account deletion and appear in the person's data export. Adding a key or raising the limit needs a new migration and a change in [the service](../src/domains/account/professions.js). Run the migration before relying on saves. Until then context reports an empty list and saves return 503.

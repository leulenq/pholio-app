# Event application API for the iPhone client

This is the contract for one adult applicant opening an event link, reviewing a fixed package, sending it, and continuing the conversation by application ID. Express remains the source of eligibility, consent, quota and authorization. The native client must not recompute those rules.

Native sign-in is still an open contract. Until that is agreed, these routes keep the current Express session cookie. Writes to `/api/talent` also require the existing same-origin guard: `X-Pholio-Request: same-origin` and a recognized app `Origin` or `Referer`. Do not weaken that guard for iOS.

All authenticated talent and account responses are `Cache-Control: private, no-store`.

## Journey

1. `GET /api/public/open-call/:code` — read the brief. Unknown codes return `{ success: true, data: { valid: false } }`.
2. `POST /api/public/open-call/:code/arrival` — a signed-in applicant receives a claim. A successful event arrival includes `openCallLinkId`. That ID selects the matching claim. It does not grant eligibility by itself.
3. `GET /api/talent/applications/quota` — list `activeClaims`. Match the arrival with `openCallLinkId`, not the organizer ID. One organizer can have two live calls.
4. `POST /api/talent/applications/event-preview` — compute the package, terms and fingerprint. This records no application, consent, claim spend or funnel event.
5. `POST /api/talent/applications` — send the reviewed package with the three confirmations and the preview fingerprint.
6. Use the returned application `id` for the receipt, conversation and later offer response.

A request that omits `submissionPackage.openCallLinkId` keeps the existing web behavior: the most recently refreshed claim for that organizer is used.

## Request rules

Talent routes require a `TALENT` session. Agency sessions cannot apply. The applicant must be 18 or over with a date of birth on file, have accepted current legal terms, finished onboarding, and acknowledged the submission program.

IDs are UUIDs. Image IDs come from `GET /api/talent/profile` (`data.images[].id`). A book set ID comes from `GET /api/talent/media/sets`, or `"current"`.

`submissionPackage.schemaVersion` is currently `2`.

## Read the call

`GET /api/public/open-call/:code`

```json
{
  "success": true,
  "data": {
    "valid": true,
    "agency": { "id": "…", "name": "Test Organizer", "location": null, "logo": null, "website": null, "openBoards": [] },
    "brief": { "who": "…", "what": "…", "eligibility": null, "nextSteps": "…", "deadline": "2027-01-10", "ongoing": false },
    "callKind": "event_casting",
    "event": { "name": "Day shoot", "startsOn": "2027-01-23", "endsOn": "2027-01-23", "location": "Los Angeles" },
    "compensation": { "type": "paid", "details": "Flat day rate" },
    "intake": { "walkVideo": false, "availability": false, "measurements": false },
    "reviewWindowDays": null,
    "offerResponseWindowHours": 72,
    "consentRevision": "64-hex-chars",
    "closed": false,
    "alreadyApplied": false,
    "authenticated": true
  }
}
```

`consentRevision` is computed from the displayed call. Send it back as `eventTermsRevision`. If the organizer later changes pay, dates, location or intake, submission returns `consent_package_changed`.

## Record arrival

`POST /api/public/open-call/:code/arrival`

Signed-in event success:

```json
{
  "success": true,
  "data": {
    "valid": true,
    "claimed": true,
    "openCallLinkId": "call-uuid",
    "claimExpiresAt": "2027-01-20T12:00:00.000Z",
    "agency": { "id": "organizer-uuid", "name": "Test Organizer" }
  }
}
```

A closed call returns `valid: true`, `closed: true`, `claimed: false`. An anonymous visit stores a pending claim in the session and returns `pendingSignup: true`.

## List invitations

`GET /api/talent/applications/quota`

```json
{
  "success": true,
  "data": {
    "used": 0,
    "limit": 5,
    "remaining": 5,
    "exemptUsed": 0,
    "periodStart": "2026-12-01T00:00:00.000Z",
    "periodEnd": "2027-01-01T00:00:00.000Z",
    "activeClaims": [
      {
        "agencyId": "organizer-uuid",
        "agencyName": "Test Organizer",
        "agencyLocation": null,
        "agencyLogo": null,
        "expiresAt": "2027-01-20T12:00:00.000Z",
        "openCallLinkId": "call-uuid",
        "call": {
          "callKind": "event_casting",
          "event": { "name": "Day shoot", "startsOn": "2027-01-23", "endsOn": "2027-01-23", "location": "Los Angeles" },
          "compensation": { "type": "paid", "details": "Flat day rate" },
          "intake": { "walkVideo": false, "availability": false, "measurements": false },
          "reviewWindowDays": null,
          "offerResponseWindowHours": 72,
          "consentRevision": "64-hex-chars"
        }
      }
    ]
  }
}
```

Event submissions through a live claim do not spend the monthly discovery allowance.

## Review the package

`POST /api/talent/applications/event-preview`

This route never submits. Sending confirmations or a fingerprint here still only previews.

Request:

```json
{
  "agencyId": "organizer-uuid",
  "note": "Happy to travel",
  "submissionPackage": {
    "schemaVersion": 2,
    "openCallLinkId": "call-uuid",
    "imageIds": ["headshot-uuid", "full-length-uuid"],
    "mediaSetId": "current",
    "digitalSlotPicks": { "headshot": "headshot-uuid" },
    "availability": { "from": "2027-01-23", "to": "2027-01-23" },
    "walkVideoUrl": "https://example.test/walk",
    "measurementsConfirmed": true
  }
}
```

`imageIds` must be a non-empty list of distinct UUIDs owned by the applicant. Preview refuses an unusable availability range or walk-video link instead of dropping it. A chosen digital that is missing from `imageIds` returns `submission_references_changed`.

Success:

```json
{
  "success": true,
  "data": {
    "agencyId": "organizer-uuid",
    "openCallLinkId": "call-uuid",
    "call": { "callKind": "event_casting", "consentRevision": "64-hex-chars", "event": { "name": "Day shoot" } },
    "imageIds": ["headshot-uuid", "full-length-uuid"],
    "submissionPackage": {
      "schemaVersion": 2,
      "openCallLinkId": "call-uuid",
      "eventTermsRevision": "64-hex-chars",
      "imageIds": ["headshot-uuid", "full-length-uuid"],
      "boards": [],
      "mediaSetId": "current",
      "digitalSlotPicks": { "headshot": "headshot-uuid" },
      "compCardPresetId": null,
      "specRegistryRevisionId": null,
      "availability": { "from": "2027-01-23", "to": "2027-01-23" },
      "walkVideoUrl": "https://example.test/walk",
      "measurementsConfirmed": true
    },
    "note": "Happy to travel",
    "consentPackageFingerprint": "64-hex-chars",
    "disclosure": {
      "purpose": "event_casting",
      "termsLabel": "Event Casting Terms",
      "handling": "Your package is delivered to Test Organizer for casting consideration for Day shoot.",
      "dataCategories": "Shared with the organizer: your name, age, city, contact details, measurements, digitals and selected images, comp card, stated availability, walk video link, and note included in the package.",
      "thirdPartyAccess": "Designers see your name, digitals, height, measurements, availability and walk video through a read-only link. They cannot see your email, phone, socials or date of birth, and they have no Pholio account.",
      "compensation": "Test Organizer states this is PAID. Flat day rate",
      "compensationDisclosure": { "type": "paid", "details": "Flat day rate", "statement": "Test Organizer states this is PAID. Flat day rate" },
      "event": { "name": "Day shoot", "startsOn": "2027-01-23", "endsOn": "2027-01-23", "location": "Los Angeles" },
      "retentionAndWithdrawal": "Pholio retains this event package until 2027-04-23 — 90 days after Day shoot ends — and then deletes it. Withdrawal revokes access in Pholio, redacts the platform snapshot, and deletes the platform message thread, but cannot recall copies already downloaded or recorded by the organizer or a designer.",
      "acknowledgements": [
        "Your statistics and digitals are accurate, current, and unretouched.",
        "You are 18 or older. This call does not accept applicants under 18.",
        "A submission is a request for review and does not guarantee selection, a booking, or payment."
      ],
      "consentMethod": "talent_checkbox",
      "consentStatement": "I have reviewed this package and consent to submitting it to Test Organizer for Day shoot through Pholio.",
      "openCall": {
        "invited": true,
        "purpose": "event_casting",
        "statement": "This is an invited submission to Test Organizer's casting for Day shoot."
      }
    },
    "confirmations": [
      { "field": "accuracyConfirmed", "statement": "Your statistics and digitals are accurate, current, and unretouched." },
      { "field": "adultAuthorityConfirmed", "statement": "You are 18 or older. This call does not accept applicants under 18." },
      { "field": "consentConfirmed", "statement": "I have reviewed this package and consent to submitting it to Test Organizer for Day shoot through Pholio." }
    ]
  }
}
```

Show the disclosure and confirmation statements as returned. Do not invent shorter consent copy. The preview omits `attestations` because consent has not been given yet. It also omits contact details, file paths and email addresses.

Send `data.submissionPackage` back unchanged, plus the three confirmation fields set to `true` and `consentPackageFingerprint` from the preview. If the person changes images, dates, video, note or the call, preview again.

## Submit

`POST /api/talent/applications`

```json
{
  "agencyId": "organizer-uuid",
  "note": "Happy to travel",
  "idempotencyKey": "client-generated-key",
  "draftVersion": 0,
  "draftGeneration": 0,
  "submissionPackage": {
    "schemaVersion": 2,
    "openCallLinkId": "call-uuid",
    "eventTermsRevision": "64-hex-chars",
    "imageIds": ["headshot-uuid", "full-length-uuid"],
    "mediaSetId": "current",
    "digitalSlotPicks": { "headshot": "headshot-uuid" },
    "availability": { "from": "2027-01-23", "to": "2027-01-23" },
    "walkVideoUrl": "https://example.test/walk",
    "measurementsConfirmed": true,
    "consentConfirmed": true,
    "accuracyConfirmed": true,
    "adultAuthorityConfirmed": true,
    "consentPackageFingerprint": "64-hex-chars"
  }
}
```

`idempotencyKey` may also be sent as the `Idempotency-Key` header. Use 8–128 characters from `A–Z a–z 0–9 : _ -`. Retry the same key and body after a network failure. A completed retry returns `{ "success": true, "id": "application-uuid", "idempotent": true }`. Reusing the key with a different body returns `idempotency_conflict`.

If no draft exists, send `draftVersion: 0` and `draftGeneration: 0`. If a draft exists, send its current `version` and `generation`.

Success is `{ "success": true, "id": "application-uuid" }`. The application starts as `pending`. A cover note, when present, becomes the first talent message. An empty note creates no message.

The server rechecks the selected claim, call status, deadline and terms inside the transaction. A lost or mismatched invitation returns `open_call_claim_conflict` and does not spend discovery quota or another call's claim.

## Drafts

There is one draft per applicant and organizer, not per call. `PUT /api/talent/applications/drafts/:agencyId` stores `payload.openCallLinkId`. Saving a draft for one call after applying to a sibling call is allowed. Submitting a different call while that draft is saved returns `draft_conflict` and leaves the sibling draft in place.

Read drafts with `GET /api/talent/applications/drafts/:agencyId`. Use the returned `version` and `generation` on the next save and on submit.

## After sending

| Action | Route |
| --- | --- |
| List applications | `GET /api/talent/applications` |
| Receipt | `GET /api/talent/applications/:id/record` |
| Open conversation | `GET /api/talent/applications/:id/messages` — marks organizer messages read |
| Reply | `POST /api/talent/applications/:id/messages` with `{ "message": "Available" }` |
| Inbox | `GET /api/talent/messages/threads` |
| Unread total | `GET /api/talent/messages/unread-count` |
| Confirm an offered slot | `POST /api/talent/applications/:id/confirm` |
| Decline an offered slot | `POST /api/talent/applications/:id/decline-slot` |
| Withdraw | `POST /api/talent/applications/:id/withdraw` |

Thread rows use the application ID as `id` and include `openCallLinkId` for event applications. Opening the inbox does not mark messages read. Only opening that application's thread does.

An organizer offer moves the application to `accepted`. Only the applicant can then write `confirmed` or `declined_by_talent`. A chat reply or availability note never confirms a booking.

Withdrawal revokes organizer access in Pholio, redacts the platform snapshot and deletes the platform thread. It cannot recall copies already downloaded.

Another person's application returns 404 for record, messages and replies.

## Recoverable errors

| Status | `error` | What to do |
| --- | --- | --- |
| 400 | `invalid_event_selection` | Choose an event and at least one owned image. |
| 400 | `invalid_open_call_link_id` | Send a UUID, or omit the field for the legacy web path. |
| 400 | `submission_package_incomplete` | Show `errors[].message`. Event intake codes include `event_walk_video_required`, `event_availability_required`, `event_measurements_required`, `availability_invalid` and `walk_video_url_invalid`. |
| 400 | `submission_consent_required` / `submission_accuracy_attestation_required` / `submission_adult_authority_required` | Collect the matching confirmation from the preview. |
| 403 | `ADULTS_ONLY_LAUNCH` | Stop. This launch accepts adults 18 and over. |
| 403 | `SUBMISSION_PROGRAM_ACKNOWLEDGMENT_REQUIRED` | Complete `GET /api/talent/applications/submission-program-status` and `POST /api/talent/applications/submission-program-acknowledgment`. |
| 403 | `EMAIL_VERIFICATION_REQUIRED` / `ONBOARDING_REQUIRED` / `LEGAL_ACCEPTANCE_REQUIRED` | Finish the required account step. |
| 403 | `SAME_ORIGIN_REQUIRED` | The write did not pass the current web guard. Native write validation is still undecided. |
| 409 | `open_call_claim_conflict` | Reopen the call. Do not fall back to another invitation. |
| 409 | `consent_package_changed` | Preview again and collect consent again. |
| 409 | `submission_references_changed` | Preview again with the remaining images. |
| 409 | `draft_conflict` | Reload the draft. A sibling call's draft is not this submission. |
| 409 | `application_already_submitted` | Open the existing application for that call. |
| 409 | `idempotency_conflict` | Start a new key only after confirming the first send did not complete. |
| 409 | `slot_offer_not_open` | Reload the application. The offer was already answered or is not open. |
| 428 | `draft_precondition_required` | Send `draftVersion` and `draftGeneration`. |

## Out of scope

This contract does not add native credential exchange, team actions, profession editing, peer-posted calls, private sends, or a general opportunity feed. Account identity remains `GET /api/account/context`.

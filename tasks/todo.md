# Multiple professions · 2026-12-30

- [x] Add person-owned storage for one to three ordered professions and a revision, with no backfill.
- [x] Add `professions`, `professionsRevision` and `suggestedProfession` to `GET /api/account/context`.
- [x] Add `PUT /api/account/professions` for personal sessions, with an atomic revision check.
- [x] Allowlist the exact native write and apply the web same-origin guard, including path aliases.
- [x] Include the new tables in the person's data export.
- [x] Test selection, conflicts, races, isolation, eligibility, transport security and unchanged event intake.
- [x] Document the [professions contract](../docs/ios-professions-api.md).

## Review

The approved defaults are implemented on the server. Existing accounts stay empty until the person saves. The legacy `model` discipline is offered only as a separate suggestion. Team sessions cannot write, and saving changes no other table.

Through the isolated npm runner, 307 of 309 tests passed across 17 targeted suites, including all 54 professions tests. The two failures are outside this change: an expired 2026-09 date fixture in `pick-share-token` and an external comp-card erasure case in `account-deletion`.

Limits: saves require completed onboarding. Legacy profile completeness still applies modeling checks to everyone. SQLite serializes transactions, so PostgreSQL race behavior rests on the conditional update and was not run. The migration must run before saves work. The professions implementation is in local commit `2c445a7`. Both account handlers now forward rejected database operations to Express error middleware. The final isolated run passed all 114 tests in eight suites covering accounts, error handling, native sessions, applications, origin checks and export.

# Native applicant sign-in · 2026-12-30

- [x] Exchange a verified Firebase identity for an opaque device credential. Reuse the session registry and existing eligibility gates.
- [x] Scope bearer requests to the applicant journey, rotate on renewal and support device and global sign-out.
- [x] Verify with local SQLite, mocked Firebase and the existing web and event regression suites.
- [x] Document the contract, commit locally and propose professions for review.

## Review

The [native applicant contract](../docs/ios-native-signin-api.md) supports an existing linked account with current eligibility. The device registry holds a verifier. Renewal swaps that verifier atomically. The native device secret stays separate from the browser cookie. No Firebase project, private account, PostgreSQL instance or real device was used.

All 226 tests in 19 targeted suites passed through the isolated npm runner, including 18 native session tests and a cookie-free event application through reply. The earlier repository-wide run had 29 failing suites. This pass covered the touched paths only.

The [professions proposal](../docs/ios-professions-proposal.md) is ready for review. No professions code, iOS edits, website changes, push or deployment.

# iOS backend · event applications and conversations · 2026-12-29

## Plan

- [x] Check and recover the saved account context patch on the clean backend worktree.
- [x] Verify account identity, active memberships, policy gates and cache behavior through the isolated npm test runner.
- [x] Trace discovery, application, conversation and booking behavior through Express and compare it with the read-only iOS prototype and marketing integration.
- [x] Propose the smallest compatible backend change and its test cases for owner review.
- [x] Check the current prototype. The owner waived the review step for backend implementation.
- [x] Restore the Express entry and align the affected fixtures with production guards and consent. All 49 tests in the three affected suites passed before the new call selection work.
- [x] Bind a selected event to a verified claim at preflight and commit. Test through the linked conversation.
- [x] Expose the existing validation and consent calculation for native review without recording an application or consent.
- [x] Publish the API contract in this worktree and verify the isolated regression suites and final diff.

## Review

The saved patch applied cleanly to `24c1e8f7` and passed a reverse check. No existing login destination changed. The worktree has the recovered server files, tests and account plan. iOS, web UI and marketing remain untouched.

### Current Express behavior

| Journey | Existing contract |
| --- | --- |
| Identify the person | [GET /api/account/context](../src/domains/account/routes.js) returns the person, optional profile, active organizations and web compatibility path under `data`. It is private and non-cacheable. A team session identifies the human by `memberUserId` and must match the exact active membership. Setup, policy and account restrictions still apply. |
| Find an opportunity | [GET /api/talent/agencies](../src/domains/talent/routes/agencies.js) lists representation destinations. Event organizers are excluded. [GET /api/public/open-call/:code and POST /arrival](../src/routes/api/public.js) resolve an individual brief and record a claim for a signed-in applicant. The anonymous intake and claim flow is separate. No general feed of peer-posted jobs exists here. |
| Apply personally | [GET /api/talent/applications/quota and POST /api/talent/applications](../src/domains/talent/routes/applications.js) expose active claims and submit a fixed package. The server checks eligibility, media, consent, draft version, quota and idempotency. The POST returns a top-level `id`. `GET /api/talent/applications/:id/record` summarizes the frozen send. |
| Open the conversation | The application ID addresses `GET` and `POST /api/talent/applications/:id/messages`. A cover note can be the first message. [GET /api/talent/messages/threads](../src/domains/talent/routes/messages.js) lists non-withdrawn applications with messages. Only opening the actual thread should mark inbound messages read. The prototype's contact ID alone cannot distinguish two calls by one organizer. |
| Answer an offer | Only the applicant can confirm or decline an offered event slot through `/:id/confirm` or `/:id/decline-slot`. [Application status](../src/shared/constants/application-status.js), representation and client booking commitments have distinct meanings. An availability reply or chat message never confirms a booking. |

One account should support multiple professions. Today's single profile discipline and legacy login roles do not yet implement this. Professions and representation grant no team access. Team actions must name the organization explicitly, record the person and recheck current membership, policy, action permission and target ownership. Never switch to another team implicitly. Credits and display rights stay separate.

### Isolated baseline

`npm test -- tests/account/context.test.js` passed all 10 account API checks. The remaining test expects `/app` in the [Express SPA route list](../src/app.js), absent from the filtered patch.

The combined eight-suite check passed 68 of 85 tests. In addition to that route test, two open-call management tests use an agency session missing the exact member and membership. Fourteen event tests failed. The fixture omits the event terms revision bound by the server, causing consent conflicts and missing records in dependent tests. The minor assertion expects the older event error before the current adults-only launch gate. Receipt, note provenance, agency message read state, event intake and quota suites passed. All used local SQLite fixtures through the repository runner.

### Implementation scope

1. Restore the exact Express `/app` entry without changing redirects after login. Align the affected fixtures with the existing guards and consent revision. Keep enforcement intact.
2. Start from an adult applicant opening an event link. Return `openCallLinkId` on a successful signed-in event arrival so the client can select the matching claim from `data.activeClaims`. The web submission payload already carries `submissionPackage.openCallLinkId`. Use it only to select a server-verified claim for this person and organizer. Today [preflight](../src/domains/talent/routes/applications.js) starts from the most recently refreshed claim for the organizer.
3. Recheck the exact claim and terms in the submission transaction. Reject a stale selection without spending another claim or discovery quota. Preserve existing behavior for omitted IDs, fixed receipts, retry responses and web protections. Reuse the returned application ID for the conversation.
4. Verify two calls from one organizer in reverse visit order, changed terms, lost or foreign claims, retries, a note-free send, unread state, and access isolation. Document request and response examples for the native client. No parallel submission or messaging service.

Native credential exchange, renewal, revocation, sign-out and request validation remain open. Defer new team actions, profession editing, website generation and any navigation changes. No deployment or push.

### Slice verification

Focused isolated suites for this journey passed: 15 suites, 216 tests. That includes account context, event preview and submission, two calls from one organizer, drafts, receipts, messages, quota and same-origin protection.

The full `npm test` run finished with 29 failed suites and 170 failed tests. The same representative failures also occur on clean `24c1e8f`: expired spec-registry review dates, adults-only launch assertions, date-bound fixtures, and the existing `dispatchSubmission` source check. This slice did not change those files. The contract for Claude is [docs/ios-event-application-api.md](../docs/ios-event-application-api.md).

---

# Photo rights gate — friction removal — 2026-09-08

Audit: `docs/audits/2026-09-08-photo-rights-friction-audit.md`. Two unrelated systems share
"rights" — `image_rights` (per-photo, gates comp card + applications, being changed here) vs
`talent_likeness_consents` (per-profile opt-in ledger for Pholio's own marketing/AI-replica use,
untouched). Change: "block unless explicitly cleared with full metadata" → "block only if
explicitly denied" (a real reactive hold, e.g. after a dispute, stays enforceable; the
default-blocks-every-upload behavior goes away). No migration, no data change — read-semantics
only, fully reversible.

Decisions made while implementing (flagged by the planning pass, resolved here):
- `pending` status: left non-blocking by default (resolves the audit's noted inconsistency where
  it blocked applications but not comp-card export).
- Dashboard preflight (`profileGating.js`) now includes the rights blocker (fixes "dashboard says
  ready, Apply then blocks"); Apply's own check stays package-scoped via
  `includeDistributionRights: false` at its `checkGatingStatus` call site, so it keeps parity with
  the server's package-scoped check rather than going book-wide.

## Plan
- [x] **Cluster A (Strong/Opus) — compliance logic, one unit:** `src/domains/pdf/guardrails.js`
  (`checkRightsMetadata` — drop the missing-metadata branch, keep denial-only), `src/shared/lib/image-rights.js`
  (`imageHasDistributionRights`/`validateImagesForDistribution` — denial-only, drop license-basis/
  credit/date/model-release/guardian-release requirements), `client/src/shared/utils/imageRights.js`
  (identical mirror), `src/domains/talent/services/send-readiness.js` (drop `requireGuardianRelease`
  option; leave the two independent minor guardian-consent blockers untouched), `client/src/shared/utils/sendReadiness.js`
  (logic + `SEND_BLOCKER_TARGETS.distribution_rights` label). Update the 4 Jest suites
  (`guardrails.test.js`, `tests/shared/image-rights.test.js`, `tests/talent/send-readiness.test.js`,
  `tests/talent/validate-submission-package.test.js`) and add a new client Vitest mirror
  (`client/src/shared/utils/__tests__/imageRights.test.js`). New cases: no-metadata passes both
  gates; explicit denial (all 5 tokens × 3 carriers) still fails both; minor guardian blockers fire
  independently of image-level rights with zero rights metadata present.
- [x] **Cluster B (Standard) — UI copy, disjoint files, lands after A merges:**
  `client/src/domains/talent/components/CompCard.jsx` (blocked-download tooltip cascade + rights
  blocking copy), `client/src/domains/talent/components/FrameEditor.jsx` (reword rights section as
  optional metadata; drop the false "expired-rights... blocked from export" line),
  `client/src/domains/talent/pages/ApplyPage/ApplyExperience.jsx` (reword the distribution_rights
  check item + set `includeDistributionRights: false` on its `checkGatingStatus` call),
  `client/src/shared/utils/profileGating.js` (drop `includeDistributionRights: false` so the
  dashboard preflight shows the blocker), `client/src/domains/talent/components/MediaWorkspace.jsx`
  (add one non-blocking microcopy line near upload confirming rights to use the photos uploaded).
- [x] Run `npm test`, `cd client && npm run lint`, `cd client && npm test` — all green.
- [x] Append an "Implemented" note to the audit doc recording denial-only (not full removal) as
  what shipped, and why.
- [x] Review section below.

## Review — Cluster A (compliance logic)

- `guardrails.js` `checkRightsMetadata`: dropped the missing-metadata branch entirely; only the
  `RIGHTS_DENIED_VALUES` (explicit-denial) branch remains, same check id (`rights-permitted`, kept
  for the client's `/rights/i` copy match).
- `image-rights.js` `imageHasDistributionRights`: rewritten to `return
  !RIGHTS_DENIED_STATUSES.has(status)`, preserving the exact multi-source token-resolution chain
  (rights row → image columns → JSON metadata). License-basis, ownership-credit, date-range,
  model-release, and `requireGuardianRelease` requirements deleted. `hasCompleteModelRelease`,
  `loadImageRightsMap`, and the three status Sets kept exported (other code imports them).
- `client/src/shared/utils/imageRights.js`: identical mirror; `hasCompleteModelRelease` exported
  there too (was module-private, would have failed client lint as unused once its only caller was
  removed).
- `send-readiness.js` / client `sendReadiness.js`: dropped `requireGuardianRelease:
  isMinorProfile(profile)` from the `validateImagesForDistribution` call. The two independent
  minor guardian-consent blockers (`minor_guardian_consent_required`,
  `guardian_agency_consent_required` — driven by account-level `hasGuardianConsent`/
  `agencyConsentGranted`, not image rights) are untouched. Client `SEND_BLOCKER_TARGETS.
  distribution_rights.label` → `'Image on hold'`.
- Tests: `guardrails.test.js` split into a no-metadata pass case and a denial-fail case;
  `tests/shared/image-rights.test.js` inverted the two strictness tests, added a 5-token × 3-carrier
  denial sweep, deleted the guardian-release test (option no longer exists, pointer comment added);
  `send-readiness.test.js` and `validate-submission-package.test.js` inverted their rights tests and
  added cases proving a minor with zero image-level rights metadata is still correctly gated (or
  not) purely by the guardian-consent state — proving the two systems are decoupled. New
  `client/src/shared/utils/__tests__/imageRights.test.js` mirrors the server cases (no client test
  for this existed before).
- Verification: targeted 4 suites 31/31 passed; full `npm test` 283/284 suites, 3786/3797 tests (1
  pre-existing, unrelated failure — `tests/wallet/face-locator.test.js`'s wasm cascade detector;
  confirmed pre-existing by stashing these files and re-running, still fails identically); `cd
  client && npm run lint` 0 errors; `cd client && npm test` 89 files/932 tests passed.

## Review — Cluster B (UI copy + wiring)

Copy landed (before → after):

- `CompCard.jsx` `BLOCKING_COPY` rights entry — label `'Rights check'` → `'Photo on hold'`; note
  `'Confirm usage rights on your photos — the card can only carry photos cleared for distribution.'`
  → `'A photo on this card is marked as not available for use. Swap it out, or clear the hold in
  your book.'` (matches guardrails.js's `"is marked as not available for use"` and
  send-readiness.js's `"Swap it out, or clear the hold in your book."`).
- `CompCard.jsx` blocked-download tooltip — was a static `'Add photos to generate your card'` for
  every blocker. Now a `downloadBlockedTooltip` derived value (same priority order as the adjacent
  `statusLabel`): minor-gated → `'Guardian consent is required to generate your card'`; no
  slug/images → `'Add photos to generate your card'`; a guardrail block → `blocking.note` (so a
  rights hold shows the rights copy above, a crop/placement/contact block shows its own note);
  otherwise `'Resolve the note above to unlock'`.
- `FrameEditor.jsx` Rights section intro — `'Required for comp card export and agency
  distribution.'` → `'Optional metadata: useful if an agency later needs a photographer credit, or
  to track a paid usage license.'`
- `FrameEditor.jsx` expiry line — dropped the false trailing clause `' — expired-rights frames are
  blocked from packages and export.'`; the neutral fact (`'Rights expire in N days'` /
  `'Rights expired N days ago'`) is unchanged and still renders.
- `ApplyExperience.jsx` `distribution_rights` check-item — label `'Distribution rights'` →
  `'Image on hold'` (now matches `SEND_BLOCKER_TARGETS.distribution_rights.label`); notes for
  0/1/many gapped package images went from `'... missing distribution rights — open it/them in
  your book and add license details'` to `'A/One/N photo(s) in this package is/are on hold. Swap
  it/them out, or clear the hold in your book.'` (nothing needs adding; the fix is swap or clear).

Wiring (both `includeDistributionRights` sites, and why each is set the way it is):

- `ApplyExperience.jsx`'s `checkGatingStatus(profile, authImages, {...})` call (used for the
  `gating` object feeding `ProfileGateBanner`) now passes `includeDistributionRights: false`. This
  call scores the talent's whole book; the dossier's own local `checks` array already runs
  `validateImagesForDistribution` scoped to just the selected submission package (matching the
  server's package-scoped check in `applications.js`). Without the flag, a denied photo sitting
  anywhere in the book — even outside the current application's package — would double-count and
  incorrectly block Submit here.
- `profileGating.js`'s `checkGatingStatus` no longer forces `includeDistributionRights: false`
  into `evaluateSendReadiness` — the default (include the blocker) now applies. This is what
  surfaces the rights hold in the Market/Applications dashboard preflight panel ("Clear this
  before you send") via `ApplicationsView.jsx`'s `checkGatingStatus(profile, images)` call (no
  override there), closing the "dashboard says ready, Apply then blocks" gap. Confirmed
  `ApplicationsView.jsx` renders it sensibly: `sendBlockerTarget(blocker)` resolves to
  `{ label: 'Image on hold', href: '/dashboard/talent/media', actionLabel: 'Open the book' }` and
  `sendBlockerLabel(blocker)` renders the send-readiness message
  (`'A package image is marked as not available for distribution. Swap it out, or clear the hold
  in your book.'`) as the row's task line — no changes needed there.
  `MediaWorkspace.jsx`'s and `DashboardLayoutShell.jsx`'s `checkGatingStatus` calls only read
  `isBlocked` (core-profile readiness), which is unaffected by this flag, so nothing else changed
  behavior.

Microcopy added (`MediaWorkspace.jsx`, both the populated-grid and empty-state upload areas, same
`mw-helper` style as the existing file-spec line, factored into one `UPLOAD_RIGHTS_NOTE` constant
rather than duplicating the string): "By uploading, you confirm you have the right to use these
photos: your own, a test or TFP shoot, or with the photographer's permission."

Verification: `cd client && npm run lint` clean (one pre-existing unrelated warning in
`ProfilePage/index.jsx`, no errors); `cd client && npm test` — 89 files / 932 tests passed, no
regressions and no test asserted the old copy strings (checked `ApplicationsViewLedger.test.jsx`,
`CompCardImport*` tests, and grepped for the old strings — no hits, so no test literals needed
updating); root `npm test -- tests/talent/ tests/shared/` — 71 suites / 671 tests passed
(server-side Cluster A regression check).

## Review — final Strong pass (`/code-review high` on the full diff)

Ran an independent Opus-level review over the complete uncommitted diff before calling this done.
One finding was real and in-scope, fixed directly (not delegated, small and well-understood):

- **`guardrails.js`'s `resolveRightsToken` used `??` instead of an empty-string-aware chain**,
  unlike `image-rights.js`'s `firstNonEmpty`. An image with e.g. `usage_rights: ""` and
  `rights_status: "denied"` would have its denial masked at comp-card composition time (`??` only
  skips `null`/`undefined`, not `""`) while still correctly failing at submission time — exactly
  the kind of client/server-style drift this whole redesign was meant to eliminate, except server
  vs. server. **Fix:** extracted the token-resolution chain into one exported function,
  `resolveRightsStatusToken(imageRow, rightsRow)`, in `image-rights.js`; `imageHasDistributionRights`
  and `guardrails.js`'s `resolveRightsToken` both now call it — single source of truth, bug fixed by
  construction, duplication (the review's flagged root cause) eliminated. Removed the now-dead local
  `normalizeToken` in `guardrails.js`. Added a regression test reproducing the exact scenario
  (`"does not let an empty-string field mask a denied status in a lower-priority field"`).
  Re-verified: targeted suites and full `npm test` green (283/284, same 1 pre-existing unrelated
  failure, +1 new passing test).
- Everything else the review flagged as CONFIRMED/PLAUSIBLE was either (a) about files this task
  never touched — `BioWriter.jsx`, `App.jsx`, `MessagePage.test.jsx`, `ApplyExperience.css` — which
  were already modified in the working tree before this task started and belong to unrelated,
  separate work, left alone; or (b) a pre-existing convention in `ApplyExperience.jsx` (every
  check-item `label` in that file is a hand-duplicated copy of `SEND_BLOCKER_TARGETS`, not something
  this change introduced) — not worth a partial, inconsistent fix under this task's scope; or (c) an
  intentionally-accepted tradeoff already named during planning (`hasCompleteModelRelease` becoming
  unused dead code, kept exported on purpose); or (d) a refuted concern (`ApplicationsView.jsx`
  double-counting rights against `ApplyExperience.jsx` — confirmed false, that dashboard call is the
  single intended book-wide preflight banner).

Not committed — implementation only, per instruction to proceed with implementation; commit is the
user's call.

---

# Remove is_public gating from comp cards — 2026-09-08

- [x] Remove `is_public` gating in `loadProfile` (`src/domains/pdf/generator.js`) so comp card generation/viewing is not blocked by public portfolio setting.
- [x] Update `tests/security/private-profile-pdf.test.js` to assert that private profiles can generate/view comp cards without being gated by `is_public`.
- [x] Verify test suite passes (`npm test -- tests/security/private-profile-pdf.test.js` & `npm test -- tests/security/`).
- [x] Verify live database loading for private profile slugs (`natan`, `mia-voss`).

## Review

- Uncoupled comp card rendering from `is_public`: `loadProfile` in `src/domains/pdf/generator.js` no longer blocks profiles whose `is_public` flag is `false`.
- Public portfolio gating (`/p/:slug` in `src/routes/portfolio.js`) and minor protection (`minorPublicExposureAllowed` in `src/domains/pdf/routes/pdf.js`) remain strictly enforced.
- Verification: 19/19 security test suites (183 tests) passed; `loadProfile` verified on live database for previously refused slugs (`natan`, `mia-voss`).





# Independent prelaunch audit — 2026-09-08

## Remediation implementation — 2026-09-09

- [ ] Finish standalone unified audit and preserve the original pre-fix findings.
- [ ] Wave 1: authorization/session/message boundaries; media approval/AI/deletion; Stripe idempotency/order/checkout. Parallel workers own disjoint files and tests; lead owns shared mounts/configuration/dependencies.
- [ ] Wave 2: consent/event binding, atomic auto-close, minor-safe durable webhook delivery, bounded resources and supplemental findings.
- [ ] Patch affected dependencies, remove tracked credential material safely, enforce CI/runtime gates; document required credential rotation and live operational checks without executing them.
- [ ] Independently review patches, run focused and complete guarded tests, reconcile every finding as fixed/mitigated/pending verification/blocked on authority.
- [ ] Update unified document with remediation status and report remaining launch blockers. No deployment, live DB, payment/email/provider mutations or commits without separate direction.

User delegated the minors decision: choose adults-only launch, preserve existing minor data, restrict access/sharing while keeping withdrawal/deletion available. Mailbox links must not be represented as verified guardian authority. Live storage edge controls, credential rotation, production runtime/provider/incident/restore evidence remain external release gates.

Initial audit baseline: `dc30c46fbea5ef66aeb92da71cb97b63c18efe10`; final app source/proof recheck: `cafa0e2ed4fdd873f58c68c68612d11740465787`. Concurrent user edits/commits were preserved. This audit made no product-code changes.

- [x] Map actual runtime, routes, data stores, integrations, deployment, and strategy assumptions.
- [x] Independently review auth/tenant access, privacy/media, payments/infrastructure, and Spec Registry/workflow trust boundaries in disjoint read-only lanes.
- [x] Reproduce suspected defects using isolated fixtures; run guarded tests and dependency checks without accessing production data or sending communications.
- [x] Challenge findings, verify primary sources where needed, and distinguish evidence from unknowns.
- [x] Deliver threat model, prioritized concrete findings, coverage/limitations, and explicit launch/no-launch criteria in `docs/audits/2026-09-08-independent-prelaunch-audit.md`.
- [x] Consolidate every finding, supplemental observation, supporting lane analysis and verification result into one standalone unified document; verify coverage against the source reports.

Remediation checkpoint: the unified document now contains a current F01–F23/O01–O06 status matrix while preserving the original pre-fix evidence. Launch remains **NO-GO**. Focused auth, Stripe, Spec/auto-close and webhook/outbox groups are green; media remains 30 passed/2 failed, and there is no clean complete post-fix run. Credential rotation, private-CDN/history cleanup, provider/PostgreSQL/deployment evidence, global cost bounds, mutable artifact binding, adult-only UX/regressions, client dependency work, O05 logo-fetch tracing and enforced CSP remain release gates.

Review: complete as a code-based audit, not a production certification. Verdict **NO-GO**; 23 prioritized findings with explicit exploit prerequisites, evidence, limits and acceptance criteria. Five isolated proof scripts passed. Full guarded backend run: 283/284 suites, 3,787 passed / 1 failed / 10 skipped; failing OAuth-avatar test passed alone, so full-suite isolation/failure remains unresolved. Client: 89 files / 932 tests passed. Final advisory counts: root 32, client 18, current `pholio-site` 4; native Sharp/Next exposure independently checked against maintainer advisories and harmless AVIF reachability. No live DB, provider transaction, deployment or malicious image tests. Report includes gaps for live configuration, PostgreSQL/browser/load testing, legal/safety operations and accessibility. Internal industry material supplied questions only; Strong reviewers handled high-risk reasoning and `gpt-5.6-luna` handled mechanical inventory/client verification. No fixes or commits were made by this audit.

# Submission Review redesign — "The Review Room", rebuilt from first principles

Surface: the individual-submission review experience inside `/dashboard/agency/submissions`
(the full-screen room opened from the queue). The TalentFullView dossier is out of scope.

## Research verdicts driving the design

1. **Review is two-tempo.** First pass = 4–30 seconds on digitals + stats (agency scouts, casting
   CDs, photo culling all converge here); deep look = minutes on the record. No product ships both
   modes; the current room is a middling compromise (data-sheet with small images).
2. **Media + stats are consumed together, first.** The screen should lead with a full-height
   digitals stage and an identity/figures column, not a document.
3. **The verdict set must match the industry lifecycle** — pass (with structured reason),
   kept on file (soft yes, the "maybe drawer"), request digitals, invite to meet, development
   offer, offer representation, shortlist. All statuses already exist server-side.
4. **One keystroke per verdict, auto-advance** (Photo Mechanic / Lightroom Caps-Lock; Ashby
   preset-reject). Friction on "pass" is why queues rot; friction on "maybe" is why deferral wins.
5. **Decisions must leave institutional memory** — structured pass reasons, notes that persist
   (today the pass note is silently discarded — bug), tags, activity timeline.
6. **Psychology mitigations:** session tally (fights quota illusion), auto-advance (fights
   deferral), undo (fights mis-key anxiety that causes deferral), standardized slot order
   (fights first-photo anchoring), provenance/freshness at the decision point.
7. **Trust signals at the decision moment:** identity verified/disputed, duplicate hint,
   measurement staleness, digitals freshness, minor handling.

## Anchors (owner-set)

- Keep the persistent bottom decision bar; refine its execution.
- Header adopts the talent /apply workspace header system (`.apply-workspace-top` vocabulary:
  3-col grid, wordmark-exit left, tracked-caps context center, mono ledger right, gold gradient
  hairline). The room already speaks the /apply register (`Noto Serif Display` + `JetBrains Mono`
  + cream/ink/gold) — this formalizes it. Agency bans still apply (no badges/chips/eyebrows).

## The design — a two-tempo screening room

Vertical composition, portal full-screen (kept), now URL-synced (`?review=<id>`):

1. **Top chrome** — /apply workspace header adaptation (~64–84px): PHOLIO wordmark (exit) ·
   center scope ("Reviewing" + Submissions/event name) · right mono queue ledger
   (position/undecided + session decided), pager chevrons, close.
2. **The stage** (fills first viewport): left = five-slot digitals filmstrip at maximum size
   (slot-ordered, missing slots as labeled empty frames, unplaced strip below, freshness line);
   right = identity column (serif name, fact line incl. Minor, figures block with dual-unit
   height + measurements, provenance ledger, quick links, "The record ↓" cue).
3. **The record** (below the fold, scrolls): full frame set incl. extras · full measurements
   ledger · fit & provenance · house record (tags editable, notes read/compose, activity
   timeline) · bio.
4. **The verdict bar** (persistent footer, ink-deep, gold hairline): three states —
   - resting: soft verbs (Keep on file · F, Request digitals · D, Invite to meet · M) +
     primary verbs (Pass · X, Shortlist · S, Offer · A gold);
   - arming (inline, no modal): pass → reason presets (last-used default, localStorage) +
     optional note + Enter confirms / X-X fast-confirm; offer → representation (default) or
     development offer, Enter confirms;
   - decided: outcome + Reopen (U) + "arrows to keep moving".
5. **Note composer** (N): slide-up above the bar; Enter saves via POST notes; Esc closes.
6. **Undo:** every decisive toast carries Undo (PATCH back to prior status). Reopen for
   decided rows revisited later.

Escape unwinds: lightbox → note composer → arming → room.
Instant verbs (no arming): shortlist, keep on file, request digitals, meeting. Board filing
after shortlist stays available in the bar ("File to board" appears once shortlisted).

## Implementation checklist

- [x] Server: `/api/agency/applications/:id/details` adds `digitalsFreshness`
      (mirror dossier: live image rows when profile exists, identity images otherwise).
- [ ] ApplicantsPage wiring: meeting/development/reopen mutations, decline note persisted via
      `createNote`, session tally, URL sync (`useSearchParams`, back closes), undo toasts,
      `actionLabels` passed through.
- [ ] Rebuild `ReviewRoom.jsx` + rewrite `ReviewRoom.css` (stage/record/verdict architecture,
      /apply header, inline arming, note composer, tags editor, notes, timeline).
- [ ] Retire `DecisionConfirmation` (inline arming replaces it); keep `DeclineReasonFields`
      for the list-side modal.
- [ ] Update `ShortcutHelp` with the new key map.
- [ ] Update review tests; run `npm test -- <review tests>` + client eslint + build.
- [ ] Browser verification (Puppeteer, AUTH_PASSTHROUGH): states = adult default, minor,
      missing digitals, decided, long name, event call; viewports 1440/1180/900/600/390.
      Iterate on what is actually seen.

## Deferred (named, deliberate)

- Board-overlap strip / roster context (real capability; needs board composition UX — separate cycle).
- Sealed second opinions (team parallel review) — capability exists in RBAC but the workflow is a cycle of its own.
- Kept-on-file auto-resurfacing (needs scheduler); video assets in review (no data path in image DTOs yet).

---

# Spec Pack coverage — the six selected agencies that had no series

Closed 2026-08-29. `docs/pholio-strategic-analysis-2026-08.md` §7 wants 40-60
hand-verified agencies; the pack shipped with six routes while the 2026-08-19
rebuild (`docs/spec-registry-rebuild-2026-08/`) had already researched eleven
entries from the live forms. Six of them had no registry series at all, so the
export and preflight machinery had nothing to point at for the agencies the
launch cohort was selected around.

- [x] Author six revisions from the rebuild research, into the live v1 schema:
      `state:online`, `q-management:online`, `one-management:online`,
      `jag:online`, `curv:online`, `bicoastal:online`. Pack is 6 -> 12 series.
- [x] Series ids match the ones `agencyBriefs.js` already predicted
      (`<entry id>:online`), so wiring the authored copy was a one-line change
      per entry rather than a rewrite. Ten of the eleven entries now resolve.
- [x] `shot.frame` gains `three_quarter_length` — Q and State both publish a
      3/4 slot and the vocabulary had no word for it.
- [x] Six NY DOL verifications added, each byte-checked against the in-repo
      registry snapshot by the trust validator. `agencyId` stays null: these are
      reference entries, and hand-inserting `agencies` rows is the operation
      that produced the eight duplicates scoped below.
- [x] Tests: 223 spec-registry, 14 trust-registry, 738 client, lint clean. Two
      tests that pinned the pack's size or its single observation date now
      assert the invariant instead.

What was left out, deliberately:

- **State's Snapcast channel.** A real second channel with different formats, a
  3MB cap, an account step and the platform's own perpetual likeness licence.
  v1 holds one channel per revision, and a second series would inherit a brief
  written for the first. The authored brief already sets the two side by side.
- **Fashion Week Brooklyn.** Event casting, not representation; its series is
  still prospective.
- **Ford's r2 — done 2026-08-29.** `ford-models:selected-city-online@2` moves
  the series off the Snapcast form, which fordmodels.com mounts for Paris only:
  the canonical route for New York, Chicago, LA, Miami and Barcelona is one
  shared selectroom.app form. Two required slots and two not, JPEG and PNG, and
  no published size cap — the 3MB the series carried was Paris's. The authored
  brief had already been written from this research, so the correction closed a
  gap between the copy and the registry rather than opening one; one sentence of
  that copy listed a shoe-size field the form does not have, and is fixed.
  Paris is not published: its accept string was never captured.
  Elite, Wilhelmina and Muse are still on 2026-08-09 revisions and superseded by
  the same research, without a wrong-channel defect. Three r2s remain.
- **Slot labels are what exported files are named after.** State's read
  "UPLOAD CLOSE-UP *" and CURV's was a whole instruction sentence; both now
  carry the shot name, and required-marker asterisks are out of slot labels
  since `modality` states requiredness. Two older entries still have this —
  IMG ("Upload Head Shot") and The Society ("Please submit a close-up").
- **IMG and The Society** stay published though `SELECTION.md` dropped them from
  the launch ten. Delisting is a product call; nothing was removed.
- Facts the v1 schema cannot hold (ONE's video-link fields, per-channel legal
  regimes, conditional visibility, honeypots, Bicoastal's gender-selector
  defect, ethnicity/website fields) are written into each revision's
  `review.notes` so they survive into the `MODEL.md` schema when it lands.

---

# Product language audit — pholio-app (2026-08-29)

Full findings: `docs/audits/product-language-audit-2026-08.md`

## Plan
- [x] Load `.claude/skills/pholio-app-language` as the authority (SKILL + 8 references)
- [x] Map the full user-facing string surface (client SPA, EJS, backend, emails, PDF, export bundle)
- [x] Run 7 disjoint read-only review lanes with an independent lead sweep
- [x] Trace every Level 6 claim into server code before accepting it
- [x] Reject claims that did not survive verification
- [x] Deliver the audit

## Review

Read-only audit. No product code changed; the only files added are the audit
record and this entry.

**Deepest level found:** Level 6 (product truth), in every lane.
**Compliance findings:** 8. Two lead — guardian consent has no refusal control
(`views/guardian-consent.ejs:106-115`), and a paying talent's public portfolio
renders a `Studio+` badge and a different layout, so payment visibly changes
what a booker sees (`src/routes/portfolio.js:473`).

**The owner's standing priority (knows vs infers)** was the most productive
lens. Largest cluster: `Under Review` asserting agency activity that the
product's own constants define as *not yet acted on*; a page view relabelled
`showed repeat interest`; field completeness sold as `"matches what bookers
look for when shortlisting"`; every applicant labelled `Editorial` from a
column that was dropped; `Top matches today` over an unranked list.

**Three system-wide decisions** (no per-instance fix exists): seven error
registers rather than the two on record; six names for the book plus five
further naming families; 396 em-dashes in user-facing strings.

**Verification mattered.** One lane reported the mock social-OAuth route as a
production exposure. It is not: the mount is wrapped in `isDevelopmentRuntime()`,
a fail-closed allowlist. Reported as a correction rather than a finding.

**The skill's own inventory has drifted** and should be updated: §6.9 (event
consent copy is now reachable and parity-tested, defect resolved), §6.4 (two
error registers recorded, seven found), §6.1 (four names recorded, six found).
The `industry` glossary lists "getting scouted" as a correct term while
`banned-language` §2 forbids it; that row needs a compliance pointer.

**Preserved and named** so a cleanup pass does not sand them off:
`decline-reasons.js`, `DigitalsFreshness.jsx`, the off-Pholio `HandoffScene`,
Intel's `Withheld`/`NotYet`, the magic-link family, and the submission-decision
email register.

---

# Industry alignment audit — pholio-app (2026-08-29)

Full findings: `docs/audits/industry-alignment-audit-2026-08.md`

## Plan
- [x] Load `.claude/skills/industry` as the authority; read as the Booker
- [x] Inventory 228 migrations and ~110 tables, then re-check for drops
- [x] Four domain lanes: representation/roster; booking/casting/calendar; materials/stats; minors/rights/money
- [x] Verify every absence against migrations and routers before calling it a gap
- [x] Verify every P0 by hand; record claims that failed verification
- [x] Deliver

## Review

Read-only. No product code changed.

**Verdict:** the industry model is unusually good and much of it is not connected
to anything. Failures are almost all one shape: a correct model with no write
path, or a correct model the surface a user reads never consults.

**Four P0s, all small diffs:**
1. Every comp card prints "Direct Bookings" over the model's phone.
   `partner_agency_id` is never written; `talent_representations` is never read
   by the PDF path.
2. A talent who declares "unavailable" is shown to agencies as "Available"
   (`statusConfig.js:103` falls back to the most optimistic state).
3. Two independent paths print a minor's bust/waist/hips (stale `profiles.age`
   beating DOB; the digitals sheet having no kids branch, on an unauthenticated
   route).
4. The talent-facing shoe converter computes EU as `US x 2 + 31`, so US 9 shows
   as EU 49 while the comp card correctly shows EU 40.

**Structural:** the booking desk's removal is half-done. The product plan
excludes options and calendars by design; August dropped `casting_briefs` and
left `talent_commitments` plus its read path, view model and UI vocabulary. Fix
is to finish the removal, not to build.

**Two corrections to my own findings** (both recorded in the audit): I reported
`commissions` as a vestigial table when it had already been dropped in July (my
table inventory came from `createTable` greps and over-reports), and I first
framed the booking desk as forgotten rather than deliberately removed, which
would have produced exactly the wrong recommendation.

**Four governing-document conflicts** need one owner decision each, including
"Go-See Requested" — the trade word used backwards, which the language skill
records as canon and which only this lens catches.


# Pholio ID — Apple Wallet pass redesign (2026-09-03)

Surface: `GET /api/talent/wallet/pass` and the `.pkpass` it issues. Ground truth:
Apple HIG "Wallet" (rev. June 8 2026), WalletPasses docs, WWDC26 session 209.

## Verdicts that drive the design
1. Two faces in one bundle. iOS 27+ renders `posterGeneric` (full-bleed
   358×448pt artwork, 30pt primary logo, header, title, one footer field, QR);
   iOS 26 and earlier fall back to `generic` (flat field, 160×50 logo, square
   90pt thumbnail, header, primary, ≤4 secondary+auxiliary, QR).
2. The photograph is the pass. Everything else is the minimum a booker needs
   at a glance: name, height (stack-visible header), who books them, the QR
   to the live book. Stats live on the details sheet in dual units.
3. Two themes, one material: Ink (default) and Paper. Both pass WCAG AA on
   labels; the veils baked into the artwork guarantee text contrast whatever
   the photo.
4. Reuse, never reimplement: comp-card stats block (order, units, kids rules),
   photo-intelligence hero ranking, forensics focal crop, short portfolio URL,
   minor/guardian gating.
5. passkit-generator strips unknown keys (`stripUnknown: true`) so it cannot
   emit `posterGeneric`; the bundle (manifest, PKCS#7, zip) is owned in-repo.

## Checklist
- [x] Research Apple constraints (HIG June 2026, WalletPasses, WWDC26)
- [x] `pass-content.js`: pure profile → pass.json content model (both styles, themes, edge cases)
- [x] `pass-artwork.js`: artwork / thumbnail / icon / logo / primaryLogo renderers from brand assets
- [x] `pass-bundle.js`: manifest + detached PKCS#7 + zip
- [x] `pass-builder.js` + `face-locator.js` + route: hero selection, face location, theme param, guardian gating
- [x] Tests: content, artwork, bundle (self-signed round trip), builder, face locator, route
- [x] Preview rig: realistic fixtures × themes × styles → PNG review sheet
- [x] Spec doc rewrite (`docs/wallet/apple-wallet-spec.md`), stale prototype removed
- [x] Review section below

## Review
- First composition (full-bleed portrait, name over it, QR in a footer) was
  rejected by the owner as "profile data on a card". Restarted from the
  reference's structure: ink / paper / ink fields with a portrait medallion
  straddling the upper boundary, the name in the lower field, the QR alone on
  the strip. Lesson recorded in `tasks/lessons.md`.
- Shipped: both Wallet faces (`posterGeneric` for iOS 27+, `generic` for iOS 26
  and earlier) in one signed bundle; Ink and Paper themes as one composition
  with the materials exchanged; disc, icon, logo and primary logo rendered
  from the brand lockup and the hero photo; details sheet carrying the
  comp-card stats block.
- Found and fixed on the way: libvips reports attention coordinates in its
  shrink-on-load space for JPEG input, so `computeFocalPoint` (crop engine)
  and the forensics focal clamped to (1, 1) on real photos. Both now probe a
  re-encoded PNG. Existing crop-engine/forensics suites unchanged and green.
- Dependency change: `passkit-generator` removed (strips `posterGeneric`);
  `node-forge` + `do-not-zip` added as direct dependencies.
- Not built (named in the spec): Apple update web service, dashboard preview
  module, share links, on-device verification of the poster strip geometry.
- Validation: 75 tests across wallet + touched pdf suites; 10 preview cases
  (5 fixtures × 2 themes) in `docs/wallet/previews/`.

---

# Signing Board rebuild — expanded board (2026-09-01)

Spec: `docs/superpowers/specs/2026-09-01-signing-board-design.md`

## Plan
- [x] Research: industry skill, language skill, agency DESIGN.md, review-room precedent, code inventory, outside sources (BFC best-practice guide, scout interviews)
- [x] Product decision: wall of standings + ledger + lineup + verdict bar; no Kanban (decisions notify talent, must be armed/undoable)
- [x] Spec written with pinned interfaces and file ownership
- [x] Lane B (Sonnet): enrich `GET /boards/:id/candidates` + test (15 jest tests)
- [x] Lane W (Opus): page, model, masthead, wall, ledger, shelves, route swap
- [x] Lane V (Opus): selection hook, decisions hook, verdict bar
- [x] Integrate: delete CastingDetailPage + `.rr-*`, lint, build, vitest, jest
- [x] Opus code review → 21-item fix pass (done; 93 signing vitest, 17 jest)
- [x] Browser verification on scratch SQLite (:3100 + Vite :5175), screenshots at 1280/1680
- [x] Review section below

## Review (2026-09-01)

- Structure shipped: masthead (identity plate kept) → Wall in ruled standing
  sections → Ledger toggle → Lineup (existing ComparisonOverlay) → ink verdict
  bar with inline arming and Undo → record in the Review Room with the board as
  the queue. No Kanban, no drag.
- Verified in a real browser on a scratch SQLite: range/toggle selection, bulk
  pass with reason strip, single represent + Undo toast, keep on file + Undo,
  ledger sort/selection, lineup, deep-linked review, minors withheld
  (server-side), long names in 168px tiles, no backdrop-filter, no gradients.
- Fixed from review: armed pass surviving the note field, ledger digitals
  column, undo to unwritable statuses, shelved record opening, Enter/Escape
  double-handling, DOB-unknown fail-open, review-room legality gate, lineup
  param validation, bulk permissions, token drift, "today" label, name-as-open.
- Left as recorded limits: package boards still write `represented`;
  lineup shows "Unknown applicant" for candidates without a frozen submission
  package; interviews are a status only (tables are dead).
- Verification stack lesson recorded in `tasks/lessons.md` (APP_URL must match
  the verification Vite origin; toasts after HMR need a fresh load).

# Talent card metadata — Submissions + Signing (2026-09-01)

Spec: `docs/superpowers/specs/2026-09-01-talent-card-metadata.md`

- [x] First-principles pass: what gates a first look vs a signing decision; per-surface content table
- [x] `CardMeta` grammar in `components/meta` (figures → context → stage → notations, ink levels only)
- [x] Submissions: removed invented `EDITORIAL` lead; height+imperial, age, city, board applied for, digitals read, received
- [x] Signing wall/shelves/ledger: figures, city, standing, notes count, tags column
- [x] Backend: list rows carry `digitalsFreshness` + `ageUnknown` (5 new jest tests)
- [x] Verified: eslint clean, vitest 255, jest agency 406, browser pass on scratch stack
- [x] Restraint revision (owner: "too much"): cards now name · one facts line · standing (wall) · notation only when true; spec §7; feedback memory recorded
- [x] Universal application (owner): Overview strip, Scout cards + detail, talent drawer header + vitals, event pick-list and lineup rows now print through CardMeta; invented archetype/'available'/'—' fallbacks removed; pool/lineup/recent-applicants payloads carry heightCm/age/city; MetaLine wrap keeps the dot with its value
- [x] Submissions coherence (owner): StatusCell replaced by the CardMeta standing line on every tab and the ledger; click-select + shared `components/verdict/VerdictBar` with an inbox verb set (File to board strip, bulk Shortlist, no bulk offer); standing/legal-actions lifted to `lib/standing.js`, selection hook to `hooks/useTalentSelection.js`; list rows carry `statusChangedAt`; verified in browser (file to Women → toast + Undo, Shortlisted tab, ledger)

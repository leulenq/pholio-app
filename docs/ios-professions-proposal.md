# Multiple professions on one account

Historical proposal. The owner approved its defaults. See the [implemented contract](ios-professions-api.md).

The current iPhone entry prototype asks for one to three professions and leads with the first. Start with Model, Photographer, Stylist, Makeup, Hair and Creative direction. Use stable keys `model`, `photographer`, `stylist`, `makeup`, `hair` and `creative_direction`. The app can localize labels.

## Proposed API

- Add an ordered `professions` array and `professionsRevision` to the private `GET /api/account/context` response. An empty array means the person has yet to choose. Keep the existing optional profile and active organization summaries.
- Replace the caller's list with `PUT /api/account/professions`. Accept only the ordered keys and expected revision. One database transaction checks the revision and saves the complete order. A stale revision returns 409 with the current list. Reject duplicates, unknown keys and lists outside one to three.
- Store the list against the person with unique positions and profession keys per person. Never take a target user or organization from the request. Require the existing web write guard or an authenticated native session on this exact route. Start with personal sessions only.

## Compatibility

Preserve legacy profile discipline and login roles. The existing discipline can default to model without a deliberate choice. Offer it as a suggestion where appropriate and avoid automatic enrollment. Keep professions private in this slice. They grant no staff permissions, representation, verified credits or rights to display a photograph. Existing event intake requirements remain server-owned.

## Acceptance checks

Use local SQLite to verify first selection, reordering, conflict recovery, invalid input, account isolation, unchanged team membership and web write protection. Verify that adding photography does not add modeling requirements or remove an existing modeling application.

Decide whether to keep the prototype's three-profession limit and six choices for the first release. The recommended default is to keep both and leave legacy accounts unselected until the person confirms.

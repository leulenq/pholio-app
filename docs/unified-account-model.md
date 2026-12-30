# One Pholio account

## First slice · implemented on the server

A person can have a professional profile and belong to several teams. A scout needs no public book to sign in. A represented model has no access to agency records by virtue of representation. Profession describes someone’s work. It grants no operational permissions.

The opt-in entry point is `/app`. Keep existing logins, public portfolios and dashboard URLs working. Website generation is deferred. The earlier website-first roadmap is historical context for this work.

### What the app can read

`GET /api/account/context` uses the current authenticated session. Responses are private and non-cacheable. No actor or organization ID is accepted from the browser. A successful response for an illustrative team member looks like this.

```json
{
  "success": true,
  "data": {
    "person": { "id": "person-id", "displayName": "Jo" },
    "profile": null,
    "organizations": [
      { "id": "east-id", "name": "East", "membershipRole": "MEMBER" },
      { "id": "west-id", "name": "West", "membershipRole": "OWNER" }
    ],
    "legacyDashboardPath": "/dashboard/agency",
    "professions": [],
    "professionsRevision": 0,
    "suggestedProfession": null
  }
}
```

The [professions contract](ios-professions-api.md) defines the three profession fields. Only personal sessions can save them.

Person and profile names may be null. A profile, when present, contains only its ID and display name. Its presence says nothing about public visibility. Use a neutral fallback when names are missing. Do not show email addresses as display names. Clear account data on logout and before displaying another person's session.

The team list describes active memberships. No item authorizes access to an inbox, application, applicant data, or settings. The legacy link opens the existing session's dashboard. It cannot target an arbitrary organization. Show it once outside the list. An empty list is normal. Signed-out requests receive 401. A missing or invalid membership, incomplete setup or restricted account can return 403. Preserve existing onboarding and policy requirements.

### Existing data reused

| Concept | Source and rule |
|---|---|
| Person | The authenticated users row. In an agency login, memberUserId identifies the person and userId holds the agency ID. Never infer that the owner is the actor. |
| Personal profile | profiles.user_id matches the actor. Never select by the organization ID. |
| Organization | An active agency for this first slice. No new organization type has been provisioned. |
| Membership | An active agency_memberships row matching the actor and agency. The current agency session must still match its exact membership. Another active membership cannot rescue a revoked login. |
| Representation | talent_representations links the professional to a representative by market and scope. It is deliberately excluded from membership resolution. |

The [read model](../src/domains/account/context.js) and [route](../src/domains/account/routes.js) are additive. The [existing login code](../src/domains/auth/routes/auth.js) still assigns a legacy role. The [existing agency guard](../src/domains/agency/routes/agency-api-guard.js) still governs operational access. The original read required no table migration or permission expansion. Professions later added person-owned storage and still grant no permissions.

## Decisions for the next slice · proposed only

1. **Personal work stays personal.** A photographer working for a studio can retain a personal book. Studio colleagues gain no access to private photos. Adding a profession changes the relevant fields and tools. It never changes credentials.
2. **Choose the sender on the action.** A personal project defaults to the person. An invitation from a studio must identify the studio, require its current permission and record the individual who sent it. Opening a different team in another tab must never change that sender.
3. **Work belongs to its originating context.** When a member leaves, the organization retains its submissions and notes. The member keeps their personal projects. Crediting a person on a studio shoot requires separate display permission for the images.
4. **Review at the point of consequence.** Recheck membership, action permission, policy acceptance and target ownership on the server for every organization action. Deny stale or mismatched requests. Partition client caches by actor and organization. Never transfer notes, applications or drafts between teams.
5. **Keep the old paths until parity.** Before changing the default login destination, audit role checks, owner-ID assumptions, invitation acceptance and cross-site session routing. The [public session endpoint](../src/routes/api/public.js) and pholio-site fallback currently use legacy dashboard paths. Coordinate the cutover in both repos. Do not merge accounts by email.

### Review scenarios

| Scenario | First slice | Future behavior to validate |
|---|---|---|
| Ren is represented in LA | Ren sees a personal profile and no staff affiliation from that relationship. | Ren can route modeling inquiries through a representative without granting editing rights. |
| Jo works on two teams | Jo sees both active team names and their actual membership roles. | Opening a team's resource verifies access to that specific organization. |
| Jo loses access to West | A West session fails closed even if East is active. | Recover into the personal app after reauthentication without silently acting for East. |
| Alex models and photographs | Alex can save both professions privately under one person. | Each profession gets relevant fields and tools. Never require model measurements for photography. |

**Next review decision** — Test one person managing personal work and opening a team-owned resource from the same home. Keep the sender and owner visible in both contexts. Validate that journey before replacing the old dashboards.

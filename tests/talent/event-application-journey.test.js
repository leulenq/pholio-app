"use strict";

const { useIsolatedDatabase, migrate, dropIsolatedDatabase } = require("../setup/isolated-db");
const file = useIsolatedDatabase("event-application-journey");
process.env.CSRF_ENFORCE = "1";
process.env.AGENCY_RBAC_ENFORCE = "true";
process.env.AGENCY_LEGAL_ENFORCE = "1";

jest.mock("../../src/shared/lib/email", () => ({
  ...jest.requireActual("../../src/shared/lib/email"),
  sendNewMessageEmail: jest.fn().mockResolvedValue(null),
}));

const request = require("supertest");
const { sign } = require("cookie-signature");
const { randomUUID: id } = require("node:crypto");
const app = require("../../src/app");
const db = require("../../src/shared/db/knex");
const config = require("../../src/config");
const { recordLegalAcceptance } = require("../../src/shared/lib/legal-acceptance");
const { recordSubmissionProgramAcknowledgment } = require("../../src/shared/lib/submission-program");
const {
  AGENCY_POLICY_MANIFEST, AGENCY_POLICY_MANIFEST_VERSION, recordAgencyLegalAcceptance,
} = require("../../src/domains/agency/services/legal-acceptance");
const { DRAFT_SCHEMA_VERSION } = require("../../src/domains/talent/services/application-drafts");
const { buildSubmissionPackageFingerprint } = require("../../src/domains/talent/services/submission-disclosure-consent");
const { mintClaim } = require("../../src/domains/talent/services/open-call-claims");
const { eventCallDTO } = require("../../src/domains/agency/services/open-call-brief");

const person = id();
const stranger = id();
const profile = id();
const otherProfile = id();
const organization = id();
const member = id();
const membership = id();
const imageIds = [id(), id()];
let applicant, other, team;

async function session(fields) {
  const sid = id();
  await db("sessions").insert({
    sid, sess: { cookie: { path: "/" }, ...fields },
    expired: new Date(Date.now() + 86400000).toISOString(),
  });
  const cookie = "connect.sid=s:" + sign(sid, config.sessionSecret);
  return (req) => req.set("Cookie", cookie).set("Accept", "application/json")
    .set("Origin", "http://localhost:5173").set("X-Pholio-Request", "same-origin");
}

beforeAll(async () => {
  await migrate(db);
  for (const user of [person, stranger, member]) {
    await db("users").insert({
      id: user, role: user === member ? "AGENCY" : "TALENT", email: user + "@example.test",
      password_hash: "x", email_verified: true,
    });
    if (user === member) continue;
    await db("profiles").insert({
      id: user === person ? profile : otherProfile, user_id: user, slug: user, first_name: "Ren",
      last_name: "Lane", city: "LA", date_of_birth: "1995-01-01", gender: "Female",
      height_cm: 172, bust_cm: 85, waist_cm: 62, hips_cm: 90, phone: "555-0123",
      bio_raw: "", bio_curated: "", onboarding_completed_at: db.fn.now(),
    });
    await recordLegalAcceptance(db, user, { terms: true, privacy: true });
    await recordSubmissionProgramAcknowledgment(db, user);
  }
  const setId = id();
  await db("image_sets").insert({
    id: setId, profile_id: profile, kind: "portfolio_test", name: "Test set", is_current: true,
  });
  await db("images").insert(imageIds.map((imageId, sort) => ({
    id: imageId, profile_id: profile, set_id: setId, path: "/uploads/" + imageId + ".jpg",
    image_type: "digital", shot_type: sort ? "full_length" : "headshot",
    status: "active", captured_at: new Date().toISOString(), sort,
  })));
  await db("agencies").insert({
    id: organization, name: "Test Organizer", status: "ACTIVE", org_kind: "event_organizer",
  });
  await db("agency_memberships").insert({
    id: membership, user_id: member, agency_id: organization, membership_role: "OWNER", status: "ACTIVE",
  });
  const teamLogin = {
    userId: organization, agencyId: organization, memberUserId: member, role: "AGENCY",
    agencyMembershipId: membership, agencyMembershipRole: "OWNER",
    agencyOnboardingCompletedAt: new Date().toISOString(),
  };
  await recordAgencyLegalAcceptance(teamLogin, {
    manifestVersion: AGENCY_POLICY_MANIFEST_VERSION,
    acceptances: AGENCY_POLICY_MANIFEST.map(({ key, version, contentDigest }) => ({
      policyKey: key, version, contentDigest, accepted: true,
    })),
  });
  applicant = await session({ userId: person, role: "TALENT" });
  other = await session({ userId: stranger, role: "TALENT" });
  team = await session(teamLogin);
}, 60000);

afterAll(async () => {
  await db.destroy();
  dropIsolatedDatabase(file);
});

async function createCall(name) {
  const linkId = id();
  const code = linkId.slice(0, 12);
  const link = {
    id: linkId, agency_id: organization, code, label: name, status: "active",
    created_by_user_id: member, call_kind: "event_casting", event_name: name,
    compensation_type: "paid", compensation_details: "Flat day rate",
  };
  await db("agency_open_call_links").insert(link);
  return link;
}

async function visit(name) {
  const { id: linkId, code } = await createCall(name);
  const url = "/api/public/open-call/" + code;
  const brief = await applicant(request(app).get(url)).expect(200);
  expect(brief.body.data).toMatchObject({ valid: true, event: { name }, alreadyApplied: false });
  const arrival = await applicant(request(app).post(url + "/arrival")).expect(200);
  expect(arrival.body.data).toMatchObject({ claimed: true, openCallLinkId: linkId });
  return { openCallLinkId: arrival.body.data.openCallLinkId, eventTermsRevision: brief.body.data.consentRevision };
}

async function invitation(name, profileId = profile) {
  const link = await createCall(name);
  await mintClaim(db, { agencyId: organization, profileId, linkId: link.id, arrivalId: null });
  return { openCallLinkId: link.id, eventTermsRevision: eventCallDTO(link).consentRevision };
}

function submission(call, note = "") {
  const fields = { ...call, imageIds, mediaSetId: "current" };
  return {
    agencyId: organization, draftVersion: 0, draftGeneration: 0, idempotencyKey: id(), note,
    submissionPackage: {
      ...fields, schemaVersion: DRAFT_SCHEMA_VERSION, consentConfirmed: true,
      accuracyConfirmed: true, adultAuthorityConfirmed: true,
      consentPackageFingerprint: buildSubmissionPackageFingerprint({ ...fields, agencyId: organization, note }),
    },
  };
}

const submit = (body) => applicant(request(app).post("/api/talent/applications").send(body));
const previewUrl = "/api/talent/applications/event-preview";
const preview = (body) => applicant(request(app).post(previewUrl).send(body));
const threads = () => applicant(request(app).get("/api/talent/messages/threads")).expect(200);
const claimFor = (call) => db("agency_open_call_claims").where({ link_id: call.openCallLinkId });

test("two calls by one organizer keep separate applications, receipts, messages and unread state", async () => {
  const first = await visit("Day shoot");
  const second = await visit("Evening shoot");
  // SQLite defaults to second precision. Make the other visit unambiguously newer.
  await claimFor(first).update({ updated_at: "2025-01-01 00:00:00" });
  const quota = await applicant(request(app).get("/api/talent/applications/quota")).expect(200);
  expect(quota.body.data.activeClaims).toEqual(expect.arrayContaining([first, second].map(call =>
    expect.objectContaining({
      openCallLinkId: call.openCallLinkId, call: expect.objectContaining({ consentRevision: call.eventTermsRevision }),
    }),
  )));

  const body = submission(first);
  const selection = {
    agencyId: organization,
    submissionPackage: {
      schemaVersion: DRAFT_SCHEMA_VERSION, openCallLinkId: first.openCallLinkId,
      imageIds, mediaSetId: "current",
    },
  };
  const reviewed = await preview(selection).expect(200);
  expect(reviewed.headers["cache-control"]).toContain("no-store");
  const review = reviewed.body.data;
  expect(review).toMatchObject({
    agencyId: organization, openCallLinkId: first.openCallLinkId, imageIds,
    call: { consentRevision: first.eventTermsRevision, event: { name: "Day shoot" } },
    consentPackageFingerprint: body.submissionPackage.consentPackageFingerprint,
    disclosure: { purpose: "event_casting", compensation: expect.stringContaining("Flat day rate") },
  });
  expect(review.disclosure).not.toHaveProperty("attestations");
  expect(JSON.stringify(review)).not.toMatch(/@example\.test|\/uploads\/|555-0123/);
  expect((await claimFor(first).first()).status).toBe("active");
  for (const table of ["applications", "application_submission_requests", "application_submission_consent_events", "talent_submission_packages"]) {
    expect(await db(table).where({ profile_id: profile })).toHaveLength(0);
  }
  body.submissionPackage.consentPackageFingerprint = review.consentPackageFingerprint;
  const sent = await submit(body).expect(200);
  const applicationId = sent.body.id;
  expect((await submit(body).expect(200)).body).toEqual({ success: true, id: applicationId, idempotent: true });
  const retry = await submit({ ...submission(second), idempotencyKey: body.idempotencyKey }).expect(409);
  expect(retry.body.error).toBe("idempotency_conflict");
  expect(await claimFor(first).first()).toMatchObject({ status: "consumed", consumed_application_id: applicationId });
  const consent = await db("application_submission_consent_events").where({ application_id: applicationId }).first();
  expect(JSON.parse(consent.disclosure_snapshot)).toMatchObject(review.disclosure);
  expect((await claimFor(second).first()).status).toBe("active");
  const prompt = await applicant(request(app).get("/api/talent/applications/prompt-context")).expect(200);
  expect(prompt.body.data.openCallLinkId).toBe(second.openCallLinkId);
  const base = "/api/talent/applications/" + applicationId;
  const receipt = await applicant(request(app).get(base + "/record")).expect(200);
  expect(receipt.body.data.sent).toMatchObject({ available: true, frameCount: 2 });
  expect((await applicant(request(app).get(base + "/messages")).expect(200)).body.data).toEqual([]);
  expect((await threads()).body.data.threads).toEqual([]);

  const draftUrl = "/api/talent/applications/drafts/" + organization;
  const draft = await applicant(request(app).put(draftUrl).send({
    expectedVersion: 0, expectedGeneration: 0, currentStepId: "review",
    payload: {
      openCallLinkId: second.openCallLinkId, mediaSetId: "current", note: "Evening only",
      consent: true, accuracyConfirmed: true, adultAuthorityConfirmed: true,
    },
  })).expect(200);
  const preconditions = { draftVersion: draft.body.data.version, draftGeneration: draft.body.data.generation };
  const sibling = await invitation("Third shoot");
  const conflict = await submit({ ...submission(sibling), ...preconditions }).expect(409);
  expect(conflict.body.error).toBe("draft_conflict");
  expect(conflict.body.latest.payload.openCallLinkId).toBe(second.openCallLinkId);
  expect((await claimFor(sibling).first()).status).toBe("active");
  const secondId = (await submit({ ...submission(second, "Evening only"), ...preconditions }).expect(200)).body.id;
  const list = await applicant(request(app).get("/api/talent/applications")).expect(200);
  expect(list.body.data).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: applicationId, open_call_link_id: first.openCallLinkId, note: null }),
    expect.objectContaining({ id: secondId, open_call_link_id: second.openCallLinkId, note: "Evening only" }),
  ]));
  for (const target of [applicationId, secondId]) {
    const reply = await team(request(app).post("/api/agency/applications/" + target + "/messages")
      .send({ message: "Please confirm availability" })).expect(200);
    expect(reply.body.data).toMatchObject({ application_id: target, sender_id: member });
  }
  // Force the note and the reply to tie even when a run crosses a second.
  await db("messages").where({ application_id: secondId }).update({ created_at: db.fn.now() });
  const teamInbox = await team(request(app).get("/api/agency/messages/threads")).expect(200);
  expect(teamInbox.body.data.map(t => t.id).sort()).toEqual([applicationId, secondId].sort());
  await other(request(app).get(base + "/record")).expect(404);
  await other(request(app).get(base + "/messages")).expect(404);
  await other(request(app).post(base + "/messages").send({ message: "Wrong person" })).expect(404);
  const inbox = (await threads()).body.data;
  expect(inbox.unreadCount).toBe(2);
  expect(inbox.threads.map(t => t.id).sort()).toEqual([applicationId, secondId].sort());
  expect(inbox.threads.find(t => t.id === applicationId).openCallLinkId).toBe(first.openCallLinkId);
  expect(inbox.threads.find(t => t.id === secondId).openCallLinkId).toBe(second.openCallLinkId);
  const opened = await applicant(request(app).get(base + "/messages")).expect(200);
  expect(opened.body.data).toMatchObject([{ sender_type: "AGENCY", message: "Please confirm availability" }]);
  await applicant(request(app).post(base + "/messages").send({ message: "Available" })).expect(200);
  const after = (await threads()).body.data;
  expect(after.unreadCount).toBe(1);
  expect(after.threads.filter(t => t.unread).map(t => t.id)).toEqual([secondId]);
  expect((await db("applications").where({ id: applicationId }).first()).status).toBe("pending");
  await db("agency_memberships").where({ id: membership }).update({ status: "INACTIVE" });
  await team(request(app).post("/api/agency/applications/" + applicationId + "/messages")
    .send({ message: "No longer authorized" })).expect(403);
  expect(await db("messages").where({ application_id: applicationId })).toHaveLength(2);
});

test("preview is protected and cannot silently add, drop or expose materials", async () => {
  const call = await invitation("Private selection");
  const body = submission(call);
  await request(app).post(previewUrl).send(body).expect(403);
  await other(request(app).post(previewUrl).send(body)).expect(409);
  const invalid = { ...body.submissionPackage, imageIds: [] };
  const empty = await preview({ ...body, submissionPackage: invalid }).expect(400);
  expect(empty.body.error).toBe("invalid_event_selection");
  const missing = await preview({ ...body, submissionPackage: { ...invalid, imageIds: [...imageIds, id()] } }).expect(409);
  expect(missing.body.error).toBe("submission_references_changed");
  const withoutSlot = await preview({ ...body, submissionPackage: { ...invalid, imageIds: [imageIds[0]] } }).expect(400);
  expect(withoutSlot.body.errors).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: "missing_digital_full_length" }),
  ]));
  // Even a payload containing all attestations may only preview on this route.
  await preview(body).expect(200);
  expect((await claimFor(call).first()).status).toBe("active");
  expect(await db("applications").where({ open_call_link_id: call.openCallLinkId })).toHaveLength(0);
});

test("the reviewed package can be sent back unchanged with its confirmations", async () => {
  const call = await invitation("Round trip");
  const funnel = () => db("event_casting_funnel_events").where({ open_call_link_id: call.openCallLinkId });
  const selection = {
    agencyId: organization, note: "  Happy to travel  ",
    submissionPackage: {
      schemaVersion: DRAFT_SCHEMA_VERSION, openCallLinkId: call.openCallLinkId, imageIds,
      digitalSlotPicks: { headshot: imageIds[0] },
      availability: { from: "2030-05-01", to: "2030-05-03" },
      walkVideoUrl: "https://example.test/walk", measurementsConfirmed: true,
    },
  };
  const review = (await preview(selection).expect(200)).body.data;
  expect(review.note).toBe("Happy to travel");
  expect(review.submissionPackage).toMatchObject({
    openCallLinkId: call.openCallLinkId, eventTermsRevision: call.eventTermsRevision, mediaSetId: "current",
    digitalSlotPicks: { headshot: imageIds[0] }, availability: selection.submissionPackage.availability,
    walkVideoUrl: "https://example.test/walk", measurementsConfirmed: true,
  });
  expect(review.confirmations).toEqual([
    { field: "accuracyConfirmed", statement: review.disclosure.acknowledgements[0] },
    { field: "adultAuthorityConfirmed", statement: review.disclosure.acknowledgements[1] },
    { field: "consentConfirmed", statement: review.disclosure.consentStatement },
  ]);

  for (const [patch, code] of [
    [{ availability: { from: "2030-05-03", to: "2030-05-01" } }, "availability_invalid"],
    [{ walkVideoUrl: "my walk" }, "walk_video_url_invalid"],
    [{ imageIds: [imageIds[0]] }, "missing_digital_full_length"],
  ]) {
    const refused = await preview({ ...selection, submissionPackage: { ...selection.submissionPackage, ...patch } }).expect(400);
    expect(refused.body.errors.map((error) => error.code)).toContain(code);
  }
  const badSet = await preview({ ...selection, submissionPackage: { ...selection.submissionPackage, mediaSetId: "nope" } }).expect(400);
  expect(badSet.body.error).toBe("invalid_event_selection");
  expect(await funnel()).toHaveLength(0);

  const confirmed = Object.fromEntries(review.confirmations.map(({ field }) => [field, true]));
  const sent = await submit({
    agencyId: review.agencyId, note: review.note, draftVersion: 0, draftGeneration: 0, idempotencyKey: id(),
    submissionPackage: { ...review.submissionPackage, ...confirmed, consentPackageFingerprint: review.consentPackageFingerprint },
  }).expect(200);
  const consent = await db("application_submission_consent_events").where({ application_id: sent.body.id }).first();
  expect(consent.open_call_link_id).toBe(call.openCallLinkId);
});

test("a claim minted before its link became an event call remains usable", async () => {
  const link = await createCall("Converted");
  await db("agency_open_call_links").where({ id: link.id }).update({ call_kind: "representation" });
  const { claim } = await mintClaim(db, { agencyId: organization, profileId: profile, linkId: link.id, arrivalId: null });
  expect(claim.call_purpose).toBe("representation");
  await db("agency_open_call_links").where({ id: link.id }).update({ call_kind: "event_casting" });
  const call = { openCallLinkId: link.id, eventTermsRevision: eventCallDTO(link).consentRevision };
  const sent = await submit(submission(call)).expect(200);
  expect(await db("applications").where({ id: sent.body.id }).first()).toMatchObject({
    call_purpose: "event_casting", open_call_link_id: link.id,
  });
});

test.each(["revoked", "expired", "closed", "foreign", "wrong organizer", "changed terms"])(
  "rejects a stale or mismatched selection without using quota or a different claim (%s)", async (reason) => {
    const selected = await invitation("Selected", reason === "foreign" ? otherProfile : profile);
    const otherCall = await invitation("Another edition");
    if (reason === "revoked") await claimFor(selected).update({ status: "revoked" });
    if (reason === "expired") await claimFor(selected).update({ expires_at: "2001-01-01T00:00:00Z" });
    const link = db("agency_open_call_links").where({ id: selected.openCallLinkId });
    if (reason === "closed") await link.update({ brief_deadline: "2001-01-01" });
    if (reason === "changed terms") await link.update({ compensation_details: "Updated rate" });
    const body = submission(selected);
    if (reason === "wrong organizer") body.agencyId = id();
    const response = await submit(body).expect(409);
    expect(response.body.error).toBe(reason === "changed terms" ? "consent_package_changed" : "open_call_claim_conflict");
    expect(await db("application_submission_requests").where({ idempotency_key: body.idempotencyKey }).first()).toBeUndefined();
    expect((await claimFor(otherCall).first()).status).toBe("active");
    expect(await db("applications").where({ open_call_link_id: selected.openCallLinkId }).first()).toBeUndefined();
  },
);

test("an invalid link cannot fall back to the latest invitation", async () => {
  const selected = await invitation("Valid edition");
  const body = submission(selected);
  body.submissionPackage.openCallLinkId = [];
  const response = await submit(body).expect(400);
  expect(response.body.error).toBe("invalid_open_call_link_id");
  expect((await claimFor(selected).first()).status).toBe("active");
});

test("losing the claim between review and the transaction never spends discovery quota", async () => {
  const call = await invitation("Final checks");
  const body = submission(call);
  // Simulate a concurrent revocation after preflight. Run the real transaction.
  const transaction = db.context.transaction.bind(db.context);
  const hook = jest.spyOn(db.context, "transaction").mockImplementationOnce(async (...args) => {
    await claimFor(call).update({ status: "revoked" });
    return transaction(...args);
  });
  try {
    const response = await submit(body).expect(409);
    expect(response.body.error).toBe("open_call_claim_conflict");
    expect(hook).toHaveBeenCalled();
    expect((await claimFor(call).first()).status).toBe("revoked");
    expect(await db("application_submission_requests").where({ idempotency_key: body.idempotencyKey })).toHaveLength(0);
    expect(await db("applications").where({ open_call_link_id: call.openCallLinkId })).toHaveLength(0);
  } finally {
    hook.mockRestore();
  }
});

test("native applicant opens a call, reviews, submits and replies without a web cookie", async () => {
  const { issue } = require("../../src/domains/auth/services/native-session");
  const uid = id();
  await db("users").where({ id: person }).update({ firebase_uid: uid });
  const { accessToken } = await issue({ id: person, firebase_uid: uid });
  const phone = req => req.set("Authorization", "Bearer " + accessToken).expect(res => {
    expect(res.headers["set-cookie"]).toBeUndefined();
  });
  const call = await createCall("Native application");
  const url = "/api/public/open-call/" + call.code;
  const brief = await phone(request(app).get(url)).expect(200);
  expect(brief.body.data.authenticated).toBe(true);
  const arrival = await phone(request(app).post(url + "/arrival")).expect(200);
  expect(arrival.body.data.openCallLinkId).toBe(call.id);
  const base = "/api/talent/applications";
  const review = (await phone(request(app).post(previewUrl).send({
    agencyId: organization,
    submissionPackage: { schemaVersion: DRAFT_SCHEMA_VERSION, openCallLinkId: call.id, imageIds },
  })).expect(200)).body.data;
  const sent = await phone(request(app).post(base).send({
    agencyId: organization, draftVersion: 0, draftGeneration: 0, idempotencyKey: id(),
    submissionPackage: {
      ...review.submissionPackage, consentPackageFingerprint: review.consentPackageFingerprint,
      consentConfirmed: true, accuracyConfirmed: true, adultAuthorityConfirmed: true,
    },
  })).expect(200);
  const messages = base + "/" + sent.body.id + "/messages";
  await phone(request(app).post(messages).send({ message: "Thanks" })).expect(200);
  const thread = await phone(request(app).get(messages)).expect(200);
  expect(thread.body.data).toMatchObject([{ message: "Thanks" }]);
});

test("choosing professions leaves event intake and existing applications unchanged", async () => {
  const choose = (professions, expectedRevision) =>
    applicant(request(app).put("/api/account/professions").send({ professions, expectedRevision })).expect(200);
  const sent = await submit(submission(await invitation("Before professions"))).expect(200);
  const link = await createCall("Measured call");
  await db("agency_open_call_links").where({ id: link.id }).update({ requires_measurements: true });
  await mintClaim(db, { agencyId: organization, profileId: profile, linkId: link.id, arrivalId: null });
  const selection = { agencyId: organization, submissionPackage: {
    schemaVersion: DRAFT_SCHEMA_VERSION, openCallLinkId: link.id, imageIds,
  } };
  const ready = { ...selection, submissionPackage: { ...selection.submissionPackage, measurementsConfirmed: true } };
  const observe = async () => ({
    application: await db("applications").where({ id: sent.body.id }).first(),
    receipt: (await applicant(request(app).get("/api/talent/applications/" + sent.body.id + "/record")).expect(200)).body,
    refused: (await preview(selection).expect(400)).body,
    review: (await preview(ready).expect(200)).body,
  });
  const before = await observe();
  expect(before.refused.errors.map(error => error.code)).toContain("event_measurements_required");
  await choose(["photographer"], 0);
  expect(await observe()).toEqual(before);
  await choose(["photographer", "model"], 1);
  expect(await observe()).toEqual(before);
});

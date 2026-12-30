"use strict";

const { useIsolatedDatabase, migrate, dropIsolatedDatabase } = require("../setup/isolated-db");
process.env.AGENCY_LEGAL_ENFORCE = "1";
const file = useIsolatedDatabase("account-context");
const request = require("supertest");
const { sign } = require("cookie-signature");
const { randomUUID: id } = require("node:crypto");
const db = require("../../src/shared/db/knex");
const app = require("../../src/app");
const {
  AGENCY_POLICY_MANIFEST, AGENCY_POLICY_MANIFEST_VERSION, recordAgencyLegalAcceptance,
} = require("../../src/domains/agency/services/legal-acceptance");
const config = require("../../src/config");
const { recordLegalAcceptance } = require("../../src/shared/lib/legal-acceptance");

const person = id();
const member = id();
const profile = id();
const agency = id();
const second = id();
const inactive = id();
const other = id();
const membership = id();
const talentLogin = { userId: person, role: "TALENT" };
const teamLogin = {
  userId: agency, agencyId: agency, memberUserId: member, role: "AGENCY",
  agencyMembershipId: membership, agencyMembershipRole: "OWNER",
  agencyOnboardingCompletedAt: new Date().toISOString(),
};

beforeAll(async () => {
  await migrate(db);
  for (const [userId, role, name] of [
    [person, "TALENT", "Ren"], [member, "AGENCY", "Jo"], [agency, "AGENCY", "Owner"],
  ]) {
    await db("users").insert({
      id: userId, role, first_name: name, email: userId + "@example.com",
      password_hash: "x", email_verified: true,
    });
  }
  await db("profiles").insert({
    id: profile, user_id: person, slug: "ren", first_name: "Ren", last_name: "Lane",
    city: "LA", date_of_birth: "1995-01-01", gender: "Female", height_cm: 172,
    phone: "555-0123", bio_raw: "", bio_curated: "", onboarding_completed_at: new Date().toISOString(),
  });
  await recordLegalAcceptance(db, person, { terms: true, privacy: true });
  await db("agencies").insert([
    { id: agency, name: "West", status: "ACTIVE" },
    { id: second, name: "East", status: "ACTIVE" },
    { id: inactive, name: "Former", status: "INACTIVE" },
    { id: other, name: "Other", status: "ACTIVE" },
  ]);
  for (const [key, org, user, status] of [
    [membership, agency, member, "ACTIVE"], [id(), second, member, "ACTIVE"],
    [id(), inactive, member, "ACTIVE"], [id(), other, member, "INACTIVE"],
    [id(), other, agency, "ACTIVE"],
  ]) {
    await db("agency_memberships").insert({
      id: key, agency_id: org, user_id: user, membership_role: "MEMBER", status,
    });
  }
  await db("talent_representations").insert({
    id: id(), profile_id: profile, agency_id: agency, relationship_type: "placement",
  });
  await recordAgencyLegalAcceptance(teamLogin, {
    manifestVersion: AGENCY_POLICY_MANIFEST_VERSION,
    acceptances: AGENCY_POLICY_MANIFEST.map(({ key, version, contentDigest }) => ({
      policyKey: key, version, contentDigest, accepted: true,
    })),
  });
}, 60000);

afterAll(async () => {
  await db.destroy();
  dropIsolatedDatabase(file);
});

async function context(session) {
  const req = request(app).get("/api/account/context").set("Accept", "application/json");
  if (!session) return req;
  const sid = id();
  await db("sessions").insert({
    sid, sess: { cookie: { path: "/" }, ...session },
    expired: new Date(Date.now() + 86400000).toISOString(),
  });
  return req.set("Cookie", "connect.sid=s:" + sign(sid, config.sessionSecret));
}

test("direct app entry serves the development SPA without changing the login destination", async () => {
  const res = await request(app).get("/app");
  expect(res.headers.location).toBe("http://localhost:5173/app");
});

test("requires authentication", async () => {
  expect((await context()).status).toBe(401);
});

test("representation does not grant team membership or reveal private profile fields", async () => {
  const res = await context(talentLogin);
  expect(res.status).toBe(200);
  expect(res.headers["cache-control"]).toContain("no-store");
  expect(res.body).toEqual({ success: true, data: {
    person: { id: person, displayName: "Ren" },
    profile: { id: profile, displayName: "Ren Lane" },
    organizations: [], legacyDashboardPath: "/dashboard/talent",
    professions: [], professionsRevision: 0, suggestedProfession: "model",
  } });
});

test("an agency login resolves the member, with only their active memberships and current roles", async () => {
  const res = await context(teamLogin);
  expect(res.status).toBe(200);
  expect(res.body.data).toEqual({
    person: { id: member, displayName: "Jo" }, profile: null,
    organizations: [
      { id: second, name: "East", membershipRole: "MEMBER" },
      { id: agency, name: "West", membershipRole: "MEMBER" },
    ],
    legacyDashboardPath: "/dashboard/agency",
    professions: [], professionsRevision: 0, suggestedProfession: null,
  });
});

test.each([
  { memberUserId: null }, { agencyMembershipId: id() },
  { agencyId: second }, { agencyOnboardingCompletedAt: null },
])("denies invalid or incomplete agency sessions %j", async change => {
  expect((await context({ ...teamLogin, ...change })).status).toBe(403);
});

test("acceptance applies to the member and organization together", async () => {
  const row = await db("agency_memberships").where({ user_id: member, agency_id: second }).first();
  const res = await context({ ...teamLogin, userId: second, agencyId: second, agencyMembershipId: row.id });
  expect(res.status).toBe(403);
  expect(res.body.error).toBe("AGENCY_LEGAL_ACCEPTANCE_REQUIRED");
});

test("does not fall back to the other team after revocation", async () => {
  await db("agency_memberships").where({ id: membership }).update({ status: "INACTIVE" });
  expect((await context(teamLogin)).status).toBe(403);
});

test("retains talent onboarding and suspension gates", async () => {
  await db("profiles").where({ id: profile }).update({ onboarding_completed_at: null });
  expect((await context(talentLogin)).body.error).toBe("ONBOARDING_REQUIRED");
  await db("users").where({ id: person }).update({ account_status: "suspended" });
  expect((await context(talentLogin)).body.accountStatus).toBe("suspended");
});

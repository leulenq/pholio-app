"use strict";

const { useIsolatedDatabase, migrate, dropIsolatedDatabase } = require("../setup/isolated-db");
const file = useIsolatedDatabase("account-professions");
process.env.CSRF_ENFORCE = "1";
jest.mock("../../src/domains/auth/services/firebase-admin", () => ({
  initializeFirebaseAdmin: jest.fn(),
  getAuth: jest.fn(),
  verifyIdToken: jest.fn(),
  revokeRefreshTokens: jest.fn(),
  createUser: jest.fn(),
  deleteUser: jest.fn(),
  getUser: jest.fn(),
  getUserByEmail: jest.fn(),
  generateEmailVerificationLink: jest.fn(),
  generatePasswordResetLink: jest.fn(),
  createCustomToken: jest.fn(),
}));

const { randomUUID: id } = require("node:crypto");
const request = require("supertest");
const { sign } = require("cookie-signature");
const app = require("../../src/app");
const db = require("../../src/shared/db/knex");
const config = require("../../src/config");
const { verifyIdToken } = require("../../src/domains/auth/services/firebase-admin");
const { issue } = require("../../src/domains/auth/services/native-session");
const { recordLegalAcceptance } = require("../../src/shared/lib/legal-acceptance");
const { buildTalentDataExport } = require("../../src/shared/lib/data-export");
const { PROFESSION_KEYS, replaceProfessions } = require("../../src/domains/account/professions");
const migration = require("../../migrations/20261230090000_create_person_professions");

const CONTEXT = "/api/account/context";
const WRITE = "/api/account/professions";
const NONE = { professions: [], professionsRevision: 0 };
let me, cookie;

async function createPerson(profile = {}) {
  const person = { id: id(), uid: id(), profile: id() };
  await db("users").insert({
    id: person.id, role: "TALENT", email: person.id + "@example.test", email_verified: true,
    password_hash: "x", firebase_uid: person.uid,
  });
  await db("profiles").insert({
    id: person.profile, user_id: person.id, slug: person.id, first_name: "Ren", last_name: "Lane",
    city: "LA", date_of_birth: "1995-01-01", gender: "Female", height_cm: 172,
    phone: "555-0123", bio_raw: "", bio_curated: "", onboarding_completed_at: db.fn.now(), ...profile,
  });
  await recordLegalAcceptance(db, person.id, { terms: true, privacy: true });
  return person;
}

async function web(fields = { userId: me.id, role: "TALENT" }) {
  const sid = id();
  await db("sessions").insert({
    sid, sess: { cookie: { path: "/" }, ...fields },
    expired: new Date(Date.now() + 86400000).toISOString(),
  });
  return "connect.sid=s:" + sign(sid, config.sessionSecret);
}

async function phone(person = me) {
  return (await issue({ id: person.id, firebase_uid: person.uid })).accessToken;
}

const sameOrigin = req => req.set("Origin", "http://localhost:5173").set("X-Pholio-Request", "same-origin");
const bearer = (req, token) => req.set("Authorization", "Bearer " + token);
const put = (professions, expectedRevision, as = cookie) =>
  sameOrigin(request(app).put(WRITE)).set("Cookie", as).send({ professions, expectedRevision });
const nativePut = (token, professions, expectedRevision, path = WRITE) =>
  bearer(request(app).put(path), token).send({ professions, expectedRevision });
const context = async (as = cookie) => (await request(app).get(CONTEXT).set("Cookie", as).expect(200)).body.data;
const stored = async (person = me) => ({
  professions: (await db("person_professions").where({ user_id: person.id }).orderBy("position")).map(r => r.profession),
  professionsRevision: (await db("person_profession_revisions").where({ user_id: person.id }).first())?.revision || 0,
});

async function createTeam(userId) {
  const agency = id(), membership = id();
  await db("agencies").insert({ id: agency, name: "West", status: "ACTIVE" });
  await db("agency_memberships").insert({
    id: membership, agency_id: agency, user_id: userId, membership_role: "OWNER", status: "ACTIVE",
  });
  return { agency, membership };
}

beforeAll(async () => { await migrate(db); }, 60000);
beforeEach(async () => {
  jest.clearAllMocks();
  me = await createPerson();
  cookie = await web();
  verifyIdToken.mockResolvedValue({ uid: me.uid, email_verified: true, auth_time: Math.floor(Date.now() / 1000) });
});
afterAll(async () => { await db.destroy(); dropIsolatedDatabase(file); });

describe("selection", () => {
  test("an existing account stays unselected and only receives a suggestion", async () => {
    expect(await context()).toMatchObject({ ...NONE, suggestedProfession: "model" });
    expect(await db("person_profession_revisions").where({ user_id: me.id })).toEqual([]);
    for (const discipline of ["performer", "creator"]) {
      await db("profiles").where({ id: me.profile }).update({ discipline });
      expect(await context()).toMatchObject({ ...NONE, suggestedProfession: null });
    }
  });

  test("saves, reorders and replaces the complete list", async () => {
    const first = { professions: ["photographer", "model", "hair"], professionsRevision: 1 };
    const saved = await put(first.professions, 0).expect(200);
    expect(saved.body).toEqual({ success: true, data: first });
    expect(saved.headers["cache-control"]).toContain("no-store");
    expect(await context()).toMatchObject({ ...first, suggestedProfession: null });

    const reordered = { professions: ["hair", "photographer", "model"], professionsRevision: 2 };
    expect((await put(reordered.professions, 1).expect(200)).body.data).toEqual(reordered);
    expect(await context()).toMatchObject(reordered);

    await put(["stylist"], 2).expect(200);
    expect(await stored()).toEqual({ professions: ["stylist"], professionsRevision: 3 });
  });

  test.each(PROFESSION_KEYS)("accepts %s", async key => {
    await put([key], 0).expect(200);
    expect((await context()).professions).toEqual([key]);
  });

  test("a stale revision returns the current list and can be retried", async () => {
    const current = { professions: ["makeup"], professionsRevision: 1 };
    await put(["makeup"], 0).expect(200);
    for (const revision of [0, 2]) {
      const conflict = await put(["hair"], revision).expect(409);
      expect(conflict.body).toEqual({ success: false, error: "PROFESSIONS_REVISION_CONFLICT", data: current });
      expect(conflict.headers["cache-control"]).toContain("no-store");
    }
    await put(["hair"], 1).expect(200);
  });

  test("a future revision on an unselected account writes nothing", async () => {
    expect((await put(["hair"], 4).expect(409)).body.data).toEqual(NONE);
    expect(await db("person_profession_revisions").where({ user_id: me.id })).toEqual([]);
  });

  test.each([
    [[], "INVALID_PROFESSIONS_REQUEST"],
    [{}, "INVALID_PROFESSIONS_REQUEST"],
    [{ professions: ["hair"] }, "INVALID_PROFESSIONS_REQUEST"],
    [{ professions: ["hair"], expectedRevision: 0, userId: "other" }, "INVALID_PROFESSIONS_REQUEST"],
    [{ professions: ["hair"], expectedRevision: 0, organizationId: "org" }, "INVALID_PROFESSIONS_REQUEST"],
    [{ professions: [], expectedRevision: 0 }, "INVALID_PROFESSIONS_COUNT"],
    [{ professions: "hair", expectedRevision: 0 }, "INVALID_PROFESSIONS_COUNT"],
    [{ professions: ["model", "hair", "makeup", "stylist"], expectedRevision: 0 }, "INVALID_PROFESSIONS_COUNT"],
    [{ professions: ["performer"], expectedRevision: 0 }, "UNKNOWN_PROFESSION"],
    [{ professions: ["Model"], expectedRevision: 0 }, "UNKNOWN_PROFESSION"],
    [{ professions: [["model"]], expectedRevision: 0 }, "UNKNOWN_PROFESSION"],
    [{ professions: ["hair", "hair"], expectedRevision: 0 }, "DUPLICATE_PROFESSION"],
    [{ professions: ["hair"], expectedRevision: -1 }, "INVALID_PROFESSIONS_REVISION"],
    [{ professions: ["hair"], expectedRevision: 0.5 }, "INVALID_PROFESSIONS_REVISION"],
    [{ professions: ["hair"], expectedRevision: "0" }, "INVALID_PROFESSIONS_REVISION"],
    [{ professions: ["hair"], expectedRevision: 2 ** 31 }, "INVALID_PROFESSIONS_REVISION"],
  ])("rejects %j", async (body, error) => {
    const res = await sameOrigin(request(app).put(WRITE)).set("Cookie", cookie).send(body).expect(400);
    expect(res.body).toEqual({ success: false, error });
    expect(await stored()).toEqual(NONE);
  });

  test("rejects query parameters and non-JSON bodies", async () => {
    const send = path => sameOrigin(request(app).put(path)).set("Cookie", cookie);
    await send(WRITE + "?userId=" + id()).send({ professions: ["hair"], expectedRevision: 0 }).expect(400);
    await send(WRITE).type("form").send("professions=hair&expectedRevision=0").expect(400);
    await send(WRITE).expect(400);
    expect(await stored()).toEqual(NONE);
  });
});

describe("concurrency and storage", () => {
  test.each([0, 1])("only one of several racing writes at revision %i wins", async revision => {
    if (revision) await put(["makeup"], 0).expect(200);
    const token = await phone();
    const lists = [["model", "hair"], ["stylist"], ["photographer", "creative_direction", "model"], ["hair"]];
    const results = await Promise.all(lists.map((list, i) =>
      i % 2 ? nativePut(token, list, revision) : put(list, revision)));
    expect(results.map(r => r.status).sort()).toEqual([200, 409, 409, 409]);
    const winner = results.find(r => r.status === 200).body.data;
    expect(winner.professionsRevision).toBe(revision + 1);
    for (const result of results) expect(result.body.data).toEqual(winner);
    expect(await stored()).toEqual(winner);
  });

  test("a failure while saving the order rolls back the revision", async () => {
    await put(["model", "hair"], 0).expect(200);
    await expect(replaceProfessions(db, me.id, { professions: ["stylist", "stylist"], expectedRevision: 1 }))
      .rejects.toThrow();
    expect(await stored()).toEqual({ professions: ["model", "hair"], professionsRevision: 1 });
    const fresh = await createPerson();
    await expect(replaceProfessions(db, fresh.id, { professions: ["nope"], expectedRevision: 0 })).rejects.toThrow();
    expect(await db("person_profession_revisions").where({ user_id: fresh.id })).toEqual([]);
  });

  test("the schema enforces unique positions and keys within range", async () => {
    await put(["model"], 0).expect(200);
    const insert = (position, profession) => db("person_professions").insert({ user_id: me.id, position, profession });
    await expect(insert(0, "hair")).rejects.toThrow();
    await expect(insert(1, "model")).rejects.toThrow();
    await expect(insert(3, "hair")).rejects.toThrow();
    await expect(insert(1, "performer")).rejects.toThrow();
  });

  test("the person's data export includes only their own choices", async () => {
    const other = await createPerson();
    await replaceProfessions(db, other.id, { professions: ["stylist"], expectedRevision: 0 });
    await put(["hair"], 0).expect(200);
    const data = await buildTalentDataExport(db, me.id);
    expect(data.person_professions).toEqual([{ user_id: me.id, position: 0, profession: "hair" }]);
    expect(data.person_profession_revisions).toMatchObject({ user_id: me.id, revision: 1 });
  });
});

describe("isolation", () => {
  test("each account reads and writes only its own list", async () => {
    const other = await createPerson();
    const otherCookie = await web({ userId: other.id, role: "TALENT" });
    await put(["model", "hair"], 0).expect(200);
    expect(await context(otherCookie)).toMatchObject(NONE);
    const probe = await request(app).get(CONTEXT + "?userId=" + me.id).set("Cookie", otherCookie).expect(200);
    expect(probe.body.data).toMatchObject({ ...NONE, person: { id: other.id } });
    expect((await put(["stylist"], 1, otherCookie).expect(409)).body.data).toEqual(NONE);
    await nativePut(await phone(other), ["stylist"], 0).expect(200);
    expect((await stored()).professions).toEqual(["model", "hair"]);
    expect((await stored(other)).professions).toEqual(["stylist"]);
  });

  test("choosing professions changes no other stored data", async () => {
    const { agency } = await createTeam(me.id);
    const image = id();
    await db("images").insert({ id: image, profile_id: me.profile, path: "/uploads/fixture.jpg" });
    await db("image_rights").insert({ id: id(), image_id: image, rights_status: "pending", photographer_name: "Someone" });
    await db("talent_representations").insert({
      id: id(), profile_id: me.profile, agency_id: agency, relationship_type: "placement",
    });
    await db("applications").insert({ id: id(), profile_id: me.profile, agency_id: agency, status: "pending" });

    const tables = (await db("sqlite_master").where({ type: "table" }).pluck("name"))
      .filter(name => !["sessions", "person_professions", "person_profession_revisions"].includes(name));
    const snapshot = async () => {
      const all = {};
      for (const table of tables) all[table] = await db(table).select();
      return all;
    };
    const before = await snapshot();
    const { organizations } = await context();
    await put(["photographer"], 0).expect(200);
    await nativePut(await phone(), ["photographer", "model"], 1).expect(200);
    await put(["creative_direction"], 2).expect(200);
    expect(await snapshot()).toEqual(before);
    expect((await context()).organizations).toEqual(organizations);
  });

  test("a photographer without measurements can save and professions stay out of the profile", async () => {
    const person = await createPerson({ height_cm: 0, discipline: "creator" });
    const as = await web({ userId: person.id, role: "TALENT" });
    const read = async () => (await request(app).get("/api/talent/profile").set("Cookie", as).expect(200)).body.data;
    const before = await read();
    await put(["photographer"], 0, as).expect(200);
    const after = await read();
    expect(before.completeness).toBeTruthy();
    expect(after.completeness).toEqual(before.completeness);
    expect(after.onboarding.essentials).toEqual(before.onboarding.essentials);
    expect((await db("profiles").where({ id: person.profile }).first()).discipline).toBe("creator");
    expect(JSON.stringify(after)).not.toMatch(/professions|suggestedProfession|"photographer"/);
  });
});

describe("eligibility", () => {
  test("team and malformed sessions cannot write", async () => {
    const member = id();
    await db("users").insert({
      id: member, role: "AGENCY", email: member + "@example.test", password_hash: "x", email_verified: true,
    });
    const { agency, membership } = await createTeam(member);
    const team = {
      userId: agency, agencyId: agency, memberUserId: member, role: "AGENCY",
      agencyMembershipId: membership, agencyMembershipRole: "OWNER",
      agencyOnboardingCompletedAt: new Date().toISOString(),
    };
    const memberships = await db("agency_memberships").where({ user_id: member });
    for (const session of [
      team,
      { userId: member, role: "AGENCY" },
      { userId: me.id, role: "ADMIN" },
      { userId: me.id, role: "TALENT", agencyId: agency },
      { userId: me.id, role: "TALENT", memberUserId: member },
    ]) {
      const res = await put(["model"], 0, await web(session)).expect(403);
      expect(res.body).toEqual({ success: false, error: "PERSONAL_SESSION_REQUIRED" });
    }
    expect(await context(await web(team))).toMatchObject({ ...NONE, suggestedProfession: null });
    expect(await db("agency_memberships").where({ user_id: member })).toEqual(memberships);
    expect(await db("person_profession_revisions").whereIn("user_id", [member, agency, me.id])).toEqual([]);
  });

  test("a personal session whose account is no longer personal cannot write", async () => {
    await db("users").where({ id: me.id }).update({ role: "AGENCY" });
    const res = await put(["model"], 0).expect(403);
    expect(res.body.error).toBe("ACCOUNT_CONTEXT_UNAVAILABLE");
    expect(await stored()).toEqual(NONE);
  });

  test.each([
    ["users", { account_status: "suspended" }, "Account restricted"],
    ["users", { email_verified: false }, "EMAIL_VERIFICATION_REQUIRED"],
    ["users", { terms_accepted_at: null }, "LEGAL_ACCEPTANCE_REQUIRED"],
    ["profiles", { onboarding_completed_at: null }, "ONBOARDING_REQUIRED"],
    ["profiles", { date_of_birth: "2020-01-01" }, "ADULTS_ONLY_LAUNCH"],
  ])("enforces the %s gate %j on web and native", async (table, changes, error) => {
    const token = await phone();
    await db(table).where({ id: table === "users" ? me.id : me.profile }).update(changes);
    expect((await put(["model"], 0).expect(403)).body.error).toBe(error);
    expect((await nativePut(token, ["model"], 0).expect(403)).body.error).toBe(error);
    expect(await stored()).toEqual(NONE);
  });

  test("a banned account cannot write", async () => {
    const token = await phone();
    await db("users").where({ id: me.id }).update({ account_status: "banned" });
    await put(["model"], 0).expect(403);
    await nativePut(token, ["model"], 0).expect(401);
    expect(await stored()).toEqual(NONE);
  });
});

describe("transport security", () => {
  test("signed-out writes are refused", async () => {
    await sameOrigin(request(app).put(WRITE)).send({ professions: ["model"], expectedRevision: 0 }).expect(401);
  });

  test.each([
    [{}, "missing_request_header"],
    [{ Origin: "http://localhost:5173" }, "missing_request_header"],
    [{ "X-Pholio-Request": "same-origin" }, "untrusted_origin"],
    [{ "X-Pholio-Request": "same-origin", Origin: "https://evil.example" }, "untrusted_origin"],
    [{ "X-Pholio-Request": "same-origin", Origin: "https://www.pholio.studio" }, "untrusted_origin"],
  ])("web writes need the same-origin guard %j", async (headers, reason) => {
    for (const path of [WRITE, "/API/Account/professions", WRITE + "/"]) {
      const res = await request(app).put(path).set(headers).set("Cookie", cookie)
        .send({ professions: ["model"], expectedRevision: 0 }).expect(403);
      expect(res.body.error).toMatchObject({ code: "SAME_ORIGIN_REQUIRED", reason });
    }
    expect(await stored()).toEqual(NONE);
  });

  test("a raw Firebase credential cannot stand in for a native session", async () => {
    const body = { professions: ["model"], expectedRevision: 0 };
    await bearer(request(app).put(WRITE), "firebase-id-token").send(body).expect(403);
    const attempts = [
      bearer(sameOrigin(request(app).put(WRITE)), "firebase-id-token").send(body),
      sameOrigin(request(app).put(WRITE)).set("Cookie", "firebase_token=fixture").send(body),
      sameOrigin(request(app).put(WRITE)).send({ ...body, firebase_token: "fixture" }),
    ];
    for (const attempt of attempts) {
      expect((await attempt.expect(401)).body.error).toBe("NATIVE_SESSION_INVALID");
    }
    expect(await stored()).toEqual(NONE);
  });

  test("a native session shares the list with the web and sets no cookie", async () => {
    const login = await request(app).post("/api/auth/native/session").send({ idToken: "fixture" }).expect(200);
    const token = login.body.data.accessToken;
    const saved = await nativePut(token, ["stylist", "model"], 0).expect(200);
    expect(saved.headers["set-cookie"]).toBeUndefined();
    expect(saved.headers["cache-control"]).toContain("no-store");
    expect(await context()).toMatchObject(saved.body.data);
    await put(["model"], 1).expect(200);
    const read = await bearer(request(app).get(CONTEXT), token).expect(200);
    expect(read.body.data).toMatchObject({ professions: ["model"], professionsRevision: 2 });
  });

  test("native access covers only the exact write", async () => {
    const token = await phone();
    for (const path of [WRITE + "/", WRITE + "/extra", "/API/account/professions", CONTEXT, "/api/talent/profile"]) {
      const res = await nativePut(token, ["model"], 0, path).expect(401);
      expect(res.body.error).toBe("NATIVE_SESSION_INVALID");
    }
    for (const method of ["get", "post", "patch", "delete"]) {
      await bearer(request(app)[method](WRITE), token).expect(401);
    }
    await nativePut(token, ["model"], 0).set("Cookie", cookie).expect(400);
    await nativePut(token.slice(0, -43) + "x".repeat(43), ["model"], 0).expect(401);
    await bearer(request(app).delete("/api/auth/native/session"), token).expect(204);
    await nativePut(token, ["model"], 0).expect(401);
    expect(await stored()).toEqual(NONE);
  });

  test("an expired native session cannot write", async () => {
    const token = await phone();
    const row = await db("sessions").where({ sid: token.slice(5, 41) }).first();
    const sess = JSON.parse(row.sess);
    sess.native.expiresAt = "2001-01-01T00:00:00Z";
    await db("sessions").where({ sid: row.sid }).update({ sess: JSON.stringify(sess) });
    await nativePut(token, ["model"], 0).expect(401);
    expect(await stored()).toEqual(NONE);
  });
});

test("before the migration runs, context still loads and writes are unavailable", async () => {
  await migration.down(db);
  try {
    expect(await context()).toMatchObject(NONE);
    expect((await put(["model"], 0).expect(503)).body.error).toBe("PROFESSIONS_UNAVAILABLE");
  } finally {
    await migration.up(db);
  }
  expect(await context()).toMatchObject(NONE);
  await put(["model"], 0).expect(200);
});

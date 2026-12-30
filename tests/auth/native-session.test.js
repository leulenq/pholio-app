"use strict";

const { useIsolatedDatabase, migrate, dropIsolatedDatabase } = require("../setup/isolated-db");
const file = useIsolatedDatabase("native-session");
process.env.CSRF_ENFORCE = "1";
jest.mock("../../src/domains/auth/services/firebase-admin", () => ({
  ...jest.requireActual("../../src/domains/auth/services/firebase-admin"),
  initializeFirebaseAdmin: jest.fn(),
  verifyIdToken: jest.fn(),
  revokeRefreshTokens: jest.fn(),
}));

const { randomUUID: id } = require("node:crypto");
const request = require("supertest");
const { sign } = require("cookie-signature");
const app = require("../../src/app");
const db = require("../../src/shared/db/knex");
const config = require("../../src/config");
const { verifyIdToken, revokeRefreshTokens } = require("../../src/domains/auth/services/firebase-admin");
const { listUserDevices, revokeSession } = require("../../src/shared/lib/session-registry");
const { recordLegalAcceptance } = require("../../src/shared/lib/legal-acceptance");
const path = "/api/auth/native/session";
const write = "/api/talent/applications/submission-program-acknowledgment";
let person, uid, address = 0;
const auth = (req, token) => req.set("Authorization", "Bearer " + token);
const context = token => auth(request(app).get("/api/account/context"), token);
function exchange(token) {
  const req = request(app).post(path).set("X-Forwarded-For", "192.0.2." + (++address));
  return (token ? auth(req, token) : req).send({ idToken: "fixture" });
}
async function login() {
  const response = await exchange().expect(200);
  expect(response.headers["set-cookie"]).toBeUndefined();
  expect(response.headers["cache-control"]).toContain("no-store");
  return response.body.data.accessToken;
}
async function web() {
  const sid = id();
  await db("sessions").insert({
    sid, sess: { cookie: { path: "/" }, userId: person, role: "TALENT" },
    expired: new Date(Date.now() + 86400000).toISOString(),
  });
  return "connect.sid=s:" + sign(sid, config.sessionSecret);
}

beforeAll(async () => { await migrate(db); }, 60000);
beforeEach(async () => {
  jest.clearAllMocks();
  person = id();
  uid = id();
  await db("users").insert({
    id: person, role: "TALENT", email: person + "@example.test", email_verified: true,
    password_hash: "x", firebase_uid: uid,
  });
  await db("profiles").insert({
    id: id(), user_id: person, slug: person, first_name: "Ren", last_name: "Lane",
    city: "LA", date_of_birth: "1995-01-01", gender: "Female", height_cm: 172,
    phone: "555-0123", bio_raw: "", bio_curated: "", onboarding_completed_at: db.fn.now(),
  });
  await recordLegalAcceptance(db, person, { terms: true, privacy: true });
  verifyIdToken.mockResolvedValue({ uid, email_verified: true, auth_time: Math.floor(Date.now() / 1000) });
  revokeRefreshTokens.mockResolvedValue(true);
});
afterAll(async () => { await db.destroy(); dropIsolatedDatabase(file); });

test("only verified native credentials reach applicant writes without a web origin", async () => {
  const token = await login();
  expect(verifyIdToken).toHaveBeenCalledWith("fixture", { checkRevoked: true });
  const result = await context(token).expect(200);
  expect(result.body.data.person.id).toBe(person);
  expect(result.headers["set-cookie"]).toBeUndefined();
  const cookie = await web();
  await request(app).post(write).set("Cookie", cookie).set("X-Pholio-Request", "same-origin")
    .send({ acknowledged: true }).expect(403);
  await auth(request(app).post(write), token).set("Cookie", cookie).send({ acknowledged: true }).expect(400);
  await request(app).post(path).set("Cookie", cookie).send({ idToken: "fixture" }).expect(400);
  await auth(request(app).post(write), token.slice(0, -2) + "!!").send({ acknowledged: true }).expect(401);
  await auth(request(app).post("/api/agency/team"), token).expect(401);
  const sent = await auth(request(app).post(write), token).send({ acknowledged: true }).expect(200);
  expect(sent.headers["set-cookie"]).toBeUndefined();
  expect(verifyIdToken).toHaveBeenCalledTimes(1);
});

test("rotation requires both factors, invalidates the old secret and respects device removal", async () => {
  const first = await login();
  const [device] = await listUserDevices(db, person);
  const row = await db("sessions").where({ sid: device.id }).first();
  const sess = typeof row.sess === "string" ? JSON.parse(row.sess) : row.sess;
  expect(JSON.stringify(row)).not.toContain(first.slice(-43));
  expect(JSON.stringify(device)).not.toContain(sess.native.digest);
  await context(first.slice(0, -43) + "x".repeat(43)).expect(401);
  sess.native.expiresAt = "2001-01-01T00:00:00Z";
  await db("sessions").where({ sid: device.id }).update({ sess: JSON.stringify(sess) });
  await context(first).expect(401);
  verifyIdToken.mockResolvedValue({ uid, email_verified: true, auth_time: 1 });
  await exchange().expect(401);
  const next = (await exchange(first).expect(200)).body.data.accessToken;
  expect(next).not.toEqual(first);
  await context(first).expect(401);
  await exchange(first).expect(401);
  await context(next).expect(200);
  await revokeSession(db, person, device.id);
  await context(next).expect(401);
  await exchange(next).expect(401);
});

test("device logout preserves a second phone and browser, global logout clears both", async () => {
  const cookie = await web();
  const first = await login();
  const second = await login();
  await auth(request(app).delete(path), first).expect(204);
  expect(revokeRefreshTokens).not.toHaveBeenCalled();
  await context(first).expect(401);
  await context(second).expect(200);
  await request(app).get("/api/account/context").set("Cookie", cookie).expect(200);
  await auth(request(app).delete(path + "s"), second).expect(204);
  expect(revokeRefreshTokens).toHaveBeenCalledWith(uid);
  await context(second).expect(401);
  await request(app).get("/api/account/context").set("Cookie", cookie).expect(401);
});

test("a ban invalidates every session for this person", async () => {
  const token = await login();
  await web();
  await db("users").where({ id: person }).update({ account_status: "banned" });
  await context(token).expect(401);
  expect(await listUserDevices(db, person)).toEqual([]);
});

test.each(["expired", "revoked"])("rejects %s Firebase tokens", async reason => {
  verifyIdToken.mockRejectedValueOnce(new Error(reason));
  await exchange().expect(401);
  expect(await listUserDevices(db, person)).toEqual([]);
});

test("does not link by email or issue team credentials", async () => {
  verifyIdToken.mockResolvedValueOnce({ uid: id(), email: person + "@example.test",
    email_verified: true, auth_time: Math.floor(Date.now() / 1000) });
  await exchange().expect(401);
  await db("users").where({ id: person }).update({ role: "AGENCY" });
  await exchange().expect(401);
  expect(await listUserDevices(db, person)).toEqual([]);
});

test.each([
  ["users", { account_status: "suspended" }],
  ["users", { email_verified: false }],
  ["users", { terms_accepted_at: null }],
  ["profiles", { onboarding_completed_at: null }],
  ["profiles", { date_of_birth: "2020-01-01" }],
])("enforces %s gates for %j", async (table, changes) => {
  await db(table).where(table === "users" ? { id: person } : { user_id: person }).update(changes);
  await exchange().expect(403);
  expect(await listUserDevices(db, person)).toEqual([]);
});

test("a refresh cannot move a session to another person or revive an expired device", async () => {
  const token = await login();
  const [device] = await listUserDevices(db, person);
  const otherUid = id();
  await db("users").insert({
    id: id(), email: otherUid + "@example.test", password_hash: "x",
    firebase_uid: otherUid, role: "TALENT", email_verified: true,
  });
  const old = await db("users").where({ firebase_uid: otherUid }).first();
  await recordLegalAcceptance(db, old.id, { terms: true, privacy: true });
  const profile = await db("profiles").where({ user_id: person }).first();
  await db("profiles").insert({ ...profile, id: id(), slug: id(), user_id: old.id });
  verifyIdToken.mockResolvedValueOnce({ uid: otherUid, email_verified: true, auth_time: 1 });
  await exchange(token).expect(401);
  await context(token).expect(200);
  await db("sessions").where({ sid: device.id }).update({ expired: "2001-01-01T00:00:00Z" });
  await context(token).expect(401);
  await exchange(token).expect(401);
});

test("global sign-out reports provider failure and still invalidates server sessions", async () => {
  const token = await login();
  revokeRefreshTokens.mockResolvedValueOnce(false);
  await auth(request(app).delete(path + "s"), token).expect(503);
  await context(token).expect(401);
});

test("cookie-only requests cannot reach native sign-out through Express path aliases", async () => {
  const cookie = await web();
  await request(app).delete("/API/Auth/Native/sessions").set("Cookie", cookie).expect(401);
  await request(app).get("/api/account/context").set("Cookie", cookie).expect(200);
  expect(revokeRefreshTokens).not.toHaveBeenCalled();
});

test("an unverified Firebase email cannot start a session", async () => {
  verifyIdToken.mockResolvedValueOnce({ uid, email_verified: false, auth_time: Math.floor(Date.now() / 1000) });
  await exchange().expect(401);
  expect(await listUserDevices(db, person)).toEqual([]);
});

test("a suspended account cannot record another arrival and can still end the device", async () => {
  const token = await login();
  await db("users").where({ id: person }).update({ account_status: "suspended" });
  await auth(request(app).post("/api/public/open-call/example/arrival"), token).expect(403);
  await auth(request(app).delete(path), token).expect(204);
});

test("a missing account cannot retain its native or web sessions", async () => {
  const token = await login();
  await web();
  await db("profiles").where({ user_id: person }).del();
  await db("users").where({ id: person }).del();
  await context(token).expect(401);
  expect(await listUserDevices(db, person)).toEqual([]);
});

"use strict";

const { randomBytes, randomUUID, createHash, timingSafeEqual } = require("node:crypto");
const db = require("../../../shared/db/knex");
const { revokeAllSessions, purgeExpiredSessions } = require("../../../shared/lib/session-registry");

// The device registry exposes sid to the account owner. Only the independent
// random secret authorizes a request. Neither credential is a signed cookie.
const ACCESS_MS = 60 * 60 * 1000;
const RENEW_MS = 7 * 24 * ACCESS_MS;
const hash = secret => createHash("sha256").update(secret).digest();

async function lookup(conn, authorization, lock = false) {
  const match = /^Bearer phn1_([a-f0-9-]{36})_([A-Za-z0-9_-]{43})$/.exec(authorization || "");
  if (!match) return null;
  const [, sid, secret] = match;
  const query = conn("sessions").where({ sid });
  if (lock && conn.client.config.client === "pg") query.forUpdate();
  const row = await query.first();
  if (!row || !(Date.parse(row.expired) > Date.now())) return null;
  const session = typeof row.sess === "string" ? JSON.parse(row.sess) : row.sess;
  if (!session?.native || session.role !== "TALENT" || !session.userId) return null;
  const digest = Buffer.from(session.native.digest, "hex");
  if (digest.length !== 32 || !timingSafeEqual(digest, hash(secret))) return null;
  return { sid, session };
}

async function issue(user, authorization) {
  return db.transaction(async trx => {
    const old = authorization ? await lookup(trx, authorization, true) : null;
    if (authorization && (old?.session.userId !== user.id ||
        old.session.native.uid !== user.firebase_uid)) return null;

    const sid = old?.sid || randomUUID();
    const secret = randomBytes(32).toString("base64url");
    const now = Date.now();
    const expiresAt = new Date(now + ACCESS_MS).toISOString();
    const renewUntil = new Date(now + RENEW_MS).toISOString();
    const sess = {
      role: "TALENT", userId: user.id,
      native: { digest: hash(secret).toString("hex"), uid: user.firebase_uid, expiresAt },
      device: old?.session.device || {
        type: "mobile", label: "Pholio for iPhone", os: "iOS",
        signedInAt: new Date(now).toISOString(),
      },
    };
    if (old) {
      const changed = await trx("sessions").where({ sid }).update({ sess: JSON.stringify(sess), expired: renewUntil });
      if (!changed) return null;
    } else {
      await purgeExpiredSessions(trx, user.id);
      await trx("sessions").insert({ sid, sess: JSON.stringify(sess), expired: renewUntil });
    }
    return { accessToken: "phn1_" + sid + "_" + secret, expiresAt, renewUntil };
  });
}

async function authenticate(authorization, signingOut) {
  const record = await lookup(db, authorization);
  if (!record) return null;
  const { userId, native } = record.session;
  if (!signingOut && !(Date.parse(native.expiresAt) > Date.now())) return null;
  const user = await db("users").where({ id: userId }).first("id", "role", "firebase_uid", "account_status");
  if (!user || user.account_status === "banned") {
    await revokeAllSessions(db, userId);
    return null;
  }
  if (user.role !== "TALENT" || user.firebase_uid !== native.uid) {
    await db("sessions").where({ sid: record.sid }).del();
    return null;
  }
  return { sid: record.sid, user };
}

module.exports = { authenticate, issue };

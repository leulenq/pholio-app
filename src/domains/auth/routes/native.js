"use strict";

const express = require("express");
const asyncHandler = require("express-async-handler");
const db = require("../../../shared/db/knex");
const { revokeAllSessions } = require("../../../shared/lib/session-registry");
const { minorPublicExposureAllowed } = require("../../../shared/lib/talent-age");
const { requireTalentLegalAcceptance } = require("../../../shared/middleware/require-legal-acceptance");
const { requireActiveAccount, requireTalentDashboardEligibility } = require("../middleware/require-auth");
const { verifyIdToken, revokeRefreshTokens } = require("../services/firebase-admin");
const { findUserByFirebaseIdentity } = require("../services/account-matching");
const { authenticate, issue } = require("../services/native-session");

const router = express.Router();
const verified = new WeakSet();
const exchanges = new WeakSet();
const activeAccount = requireActiveAccount();
const lifecycle = "/api/auth/native";
const denied = res => res.status(401).json({ success: false, error: "NATIVE_SESSION_INVALID" });
function applicantPath(req) {
  const path = req.path;
  if (/^\/api\/talent\/applications(?:\/|$)/.test(path)) return true;
  if (req.method === "GET") {
    return /^\/api\/(?:account\/context|public\/open-call\/[^/]+|talent\/(?:profile|media\/sets|messages\/(?:threads|unread-count)))$/.test(path);
  }
  if (req.method === "PUT") return path === "/api/account/professions";
  if (req.method === "POST") return /^\/api\/public\/open-call\/[^/]+\/arrival$/.test(path);
  return req.method === "DELETE" && /^\/api\/talent\/settings\/sessions(?:\/[^/]+)?$/.test(path);
}

// Run before express-session and the Firebase-to-cookie fallback. A native
// credential must never establish a second, independently usable web session.
function usesNativeTransport(req) {
  return req.path.startsWith(lifecycle + "/") || /^Bearer\s+phn1_/i.test(req.get("authorization") || "");
}

const prepare = asyncHandler(async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (req.get("cookie") || req.body?.firebase_token) {
    return res.status(400).json({ success: false, error: "MIXED_CREDENTIALS" });
  }
  const auth = req.get("authorization");
  if (req.path === lifecycle + "/session" && req.method === "POST") {
    if (auth !== undefined && !auth.startsWith("Bearer phn1_")) return denied(res);
    exchanges.add(req);
    return next();
  }
  const logout = req.path === lifecycle + "/session" && req.method === "DELETE";
  const globalLogout = req.path === lifecycle + "/sessions" && req.method === "DELETE";
  if (!logout && !globalLogout && !applicantPath(req)) return denied(res);
  const record = await authenticate(auth, logout);
  if (!record) return denied(res);
  req.sessionID = record.sid;
  req.session = {
    userId: record.user.id, role: "TALENT",
    destroy: (cb = () => {}) => db("sessions").where({ sid: record.sid }).del().then(() => cb(), cb),
  };
  verified.add(req);
  // Public open-call handlers normally run before the dashboard gates.
  if (req.path.startsWith("/api/public/open-call/")) return activeAccount(req, res, next);
  return next();
});

// Require the exact lifecycle request admitted by prepare, even when Express
// accepts alternate spellings or a trailing slash.
router.use((req, res, next) => {
  if (exchanges.has(req) || verified.has(req)) return next();
  return denied(res);
});

const verifyExchange = asyncHandler(async (req, res, next) => {
  const token = req.body?.idToken;
  if (!req.is("application/json") || typeof token !== "string" || !token || token.length > 16384) {
    return res.status(400).json({ success: false, error: "ID_TOKEN_REQUIRED" });
  }
  let identity;
  try {
    identity = await verifyIdToken(token, { checkRevoked: true });
  } catch {
    return denied(res);
  }
  if (!identity?.uid || identity.email_verified !== true) return denied(res);
  // A background refresh must prove possession of a still-registered device.
  const age = Date.now() / 1000 - identity.auth_time;
  if (!req.get("authorization") && !(age >= -60 && age <= 300)) {
    return res.status(401).json({ success: false, error: "RECENT_SIGN_IN_REQUIRED" });
  }
  const user = await findUserByFirebaseIdentity(db, { firebaseUid: identity.uid });
  if (!user || user.role !== "TALENT") return denied(res);
  req.session = { userId: user.id, role: user.role, destroy: cb => cb() };
  res.locals.applicant = { id: user.id, firebase_uid: user.firebase_uid };
  next();
});

const createSession = asyncHandler(async (req, res) => {
  const user = res.locals.applicant;
  const profile = await db("profiles").where({ user_id: user.id }).first("date_of_birth");
  if (!minorPublicExposureAllowed(profile)) {
    return res.status(403).json({ success: false, error: "ADULTS_ONLY_LAUNCH" });
  }
  const data = await issue(user, req.get("authorization"));
  if (!data) return denied(res);
  return res.json({ success: true, data });
});

router.post(
  "/session",
  verifyExchange,
  activeAccount,
  requireTalentDashboardEligibility(),
  requireTalentLegalAcceptance(),
  createSession,
);

router.delete("/session", asyncHandler(async (req, res) => {
  await db("sessions").where({ sid: req.sessionID }).del();
  res.status(204).end();
}));

router.delete("/sessions", asyncHandler(async (req, res) => {
  const user = await db("users").where({ id: req.session.userId }).first("firebase_uid");
  const revoked = await revokeRefreshTokens(user?.firebase_uid);
  await revokeAllSessions(db, req.session.userId);
  if (!revoked) return res.status(503).json({ success: false, error: "FIREBASE_REVOCATION_INCOMPLETE" });
  res.status(204).end();
}));

module.exports = { usesNativeTransport, prepare, router, isVerified: req => verified.has(req) };

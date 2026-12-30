"use strict";

const router = require("express").Router();
const asyncHandler = require("express-async-handler");
const db = require("../../shared/db/knex");
const config = require("../../config");
const {
  requireAuth, requireActiveAccount, requireTalentDashboardEligibility,
  requireAgencyOnboardingComplete, requireAgencyLegalAcceptance,
} = require("../auth/middleware/require-auth");
const { requireTalentLegalAcceptance } = require("../../shared/middleware/require-legal-acceptance");
const { sameOriginMutationGuard } = require("../../shared/middleware/same-origin-mutation");
const { extractIdToken } = require("../auth/middleware/firebase-auth");
const native = require("../auth/routes/native");
const { readAccountContext } = require("./context");
const { personalActor, parseProfessionsUpdate, replaceProfessions } = require("./professions");

const fail = (res, status, error, extra) => res.status(status).json({ success: false, error, ...extra });

// Repeated here so a path alias that slips past the global prefix check is still guarded.
const webWriteGuard = sameOriginMutationGuard({ enabled: config.csrfProtectionEnabled, alwaysProtect: true });

function requireGuardedWrite(req, res, next) {
  if (native.isVerified(req)) return next();
  return webWriteGuard(req, res, () => {
    // The only bearer accepted for this write is a verified native session.
    if (req.get("authorization") !== undefined || extractIdToken(req)) {
      return fail(res, 401, "NATIVE_SESSION_INVALID");
    }
    return next();
  });
}

function requirePersonalSession(req, res, next) {
  if (!personalActor(req.session)) return fail(res, 403, "PERSONAL_SESSION_REQUIRED");
  return next();
}

router.get(
  "/context",
  requireActiveAccount(),
  requireAuth,
  requireTalentDashboardEligibility(),
  requireTalentLegalAcceptance(),
  requireAgencyOnboardingComplete(),
  requireAgencyLegalAcceptance(),
  asyncHandler(async (req, res) => {
    const data = await readAccountContext(db, req.session);
    if (!data) return res.status(403).json({ success: false, error: "ACCOUNT_CONTEXT_UNAVAILABLE" });
    return res.json({ success: true, data });
  }),
);

router.put(
  "/professions",
  requireGuardedWrite,
  requireActiveAccount(),
  requireAuth,
  requirePersonalSession,
  requireTalentDashboardEligibility(),
  requireTalentLegalAcceptance(),
  asyncHandler(async (req, res) => {
    if (!req.is("application/json") || Object.keys(req.query || {}).length) {
      return fail(res, 400, "INVALID_PROFESSIONS_REQUEST");
    }
    const { value, error } = parseProfessionsUpdate(req.body);
    if (error) return fail(res, 400, error);

    const result = await replaceProfessions(db, personalActor(req.session), value);
    if (result.status === "saved") return res.json({ success: true, data: result.data });
    if (result.status === "conflict") return fail(res, 409, "PROFESSIONS_REVISION_CONFLICT", { data: result.data });
    if (result.status === "forbidden") return fail(res, 403, "ACCOUNT_CONTEXT_UNAVAILABLE");
    return fail(res, 503, "PROFESSIONS_UNAVAILABLE");
  }),
);

module.exports = router;

"use strict";

const router = require("express").Router();
const db = require("../../shared/db/knex");
const {
  requireAuth, requireActiveAccount, requireTalentDashboardEligibility,
  requireAgencyOnboardingComplete, requireAgencyLegalAcceptance,
} = require("../auth/middleware/require-auth");
const { requireTalentLegalAcceptance } = require("../../shared/middleware/require-legal-acceptance");
const { readAccountContext } = require("./context");

router.get(
  "/context",
  requireActiveAccount(),
  requireAuth,
  requireTalentDashboardEligibility(),
  requireTalentLegalAcceptance(),
  requireAgencyOnboardingComplete(),
  requireAgencyLegalAcceptance(),
  async (req, res) => {
    const data = await readAccountContext(db, req.session);
    if (!data) return res.status(403).json({ success: false, error: "ACCOUNT_CONTEXT_UNAVAILABLE" });
    return res.json({ success: true, data });
  },
);

module.exports = router;

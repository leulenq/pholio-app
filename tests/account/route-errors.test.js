"use strict";

// Guards and the database are mocked so each rejection comes from the final handler.
jest.mock("../../src/shared/db/knex", () => Object.assign(jest.fn(), {
  schema: { hasTable: jest.fn() },
  transaction: jest.fn(),
}));
jest.mock("../../src/config", () => ({ csrfProtectionEnabled: true }));
jest.mock("../../src/domains/auth/middleware/require-auth", () => {
  const pass = (req, res, next) => next();
  const gate = () => pass;
  return {
    requireAuth: pass, requireActiveAccount: gate, requireTalentDashboardEligibility: gate,
    requireAgencyOnboardingComplete: gate, requireAgencyLegalAcceptance: gate,
  };
});
jest.mock("../../src/shared/middleware/require-legal-acceptance", () => ({
  requireTalentLegalAcceptance: () => (req, res, next) => next(),
}));
jest.mock("../../src/domains/auth/middleware/firebase-auth", () => ({ extractIdToken: () => null }));
jest.mock("../../src/domains/auth/routes/native", () => ({ isVerified: () => false }));

const express = require("express");
const request = require("supertest");
const db = require("../../src/shared/db/knex");
const routes = require("../../src/domains/account/routes");

const failure = new Error("database unavailable");
const onError = jest.fn();
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.session = { userId: "person", role: "TALENT" };
  next();
});
app.use("/api/account", routes);
app.use((err, req, res, next) => {
  onError(err);
  res.status(500).json({ handled: true });
});

// An unhandled rejection would otherwise leave the request open until Jest times out.
const send = req => req.timeout(2000);
const readContext = () => send(request(app).get("/api/account/context"));
const writeProfessions = () => send(request(app).put("/api/account/professions")
  .set("Origin", "http://localhost:5173").set("X-Pholio-Request", "same-origin")
  .send({ professions: ["model"], expectedRevision: 0 }));

beforeEach(() => {
  jest.resetAllMocks();
  db.mockImplementation(() => ({ where: () => ({ first: () => Promise.reject(failure) }) }));
  db.schema.hasTable.mockResolvedValue(true);
  db.transaction.mockRejectedValue(failure);
});

test.each([
  ["GET /context", readContext, () => db],
  ["PUT /professions", writeProfessions, () => db.transaction],
])("%s passes a database rejection to the error middleware", async (_, call, source) => {
  const res = await call();
  expect(source()).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError.mock.calls[0][0]).toBe(failure);
  expect(res.status).toBe(500);
  expect(res.body).toEqual({ handled: true });
});

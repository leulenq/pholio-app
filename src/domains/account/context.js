"use strict";

const { personalActor, readProfessions, suggestProfession } = require("./professions");

function displayName(row) {
  return [row.first_name, row.last_name].filter(Boolean).join(" ").trim() || null;
}

// The actor is always a person. Only the legacy session adapter knows about
// the agency login convention where userId identifies an organization.
function sessionActor(session) {
  if (session.role === "TALENT") return session.userId;
  if (session.role === "AGENCY" && session.userId === session.agencyId &&
      session.agencyMembershipId) return session.memberUserId;
  return null;
}

// Read model only. A membership summary never authorizes an organization action.
async function readAccountContext(db, session) {
  const actorId = sessionActor(session);
  if (!actorId) return null;

  const user = await db("users")
    .where({ id: actorId, role: session.role })
    .first("id", "first_name", "last_name");
  if (!user) return null;

  const [profile, memberships, chosen] = await Promise.all([
    db("profiles").where({ user_id: actorId }).first("id", "first_name", "last_name", "discipline"),
    db("agency_memberships as m")
      .join("agencies as a", "a.id", "m.agency_id")
      .where({ "m.user_id": actorId, "m.status": "ACTIVE", "a.status": "ACTIVE" })
      .select("m.id as membership_id", "a.id", "a.name", "m.membership_role")
      .orderBy("a.name").orderBy("a.id"),
    readProfessions(db, actorId),
  ]);

  // A revoked login must not silently fall through to another active membership.
  if (session.role === "AGENCY" && !memberships.some(m =>
    m.id === session.agencyId && m.membership_id === session.agencyMembershipId
  )) return null;

  return {
    person: { id: user.id, displayName: displayName(user) },
    profile: profile ? { id: profile.id, displayName: displayName(profile) } : null,
    organizations: memberships.map(m => ({
      id: m.id, name: m.name, membershipRole: m.membership_role,
    })),
    legacyDashboardPath: session.role === "AGENCY" ? "/dashboard/agency" : "/dashboard/talent",
    ...chosen,
    // Suggest only where this session is allowed to confirm the choice.
    suggestedProfession: personalActor(session) ? suggestProfession(profile?.discipline, chosen) : null,
  };
}

module.exports = { readAccountContext };

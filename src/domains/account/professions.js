"use strict";

// A profession describes someone's work. Nothing here reads or writes team
// membership, representation, image rights, profile discipline or intake rules,
// and no authorization decision may depend on these rows.

const PROFESSION_KEYS = Object.freeze([
  "model", "photographer", "stylist", "makeup", "hair", "creative_direction",
]);
const MAX_PROFESSIONS = 3;
// Leaves room for one increment inside a PostgreSQL integer.
const MAX_EXPECTED_REVISION = 2147483646;
const REVISIONS = "person_profession_revisions";
const PROFESSIONS = "person_professions";
const BODY_FIELDS = ["professions", "expectedRevision"];

const empty = () => ({ professions: [], professionsRevision: 0 });

// Deploys can land before migrations run.
async function hasProfessionsSchema(db) {
  return (await db.schema.hasTable(REVISIONS)) && (await db.schema.hasTable(PROFESSIONS));
}

// Only a personal login may write. A team login's userId is an organization.
function personalActor(session) {
  if (!session || session.role !== "TALENT" || !session.userId) return null;
  if (session.agencyId || session.memberUserId || session.agencyMembershipId) return null;
  return session.userId;
}

function parseProfessionsUpdate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "INVALID_PROFESSIONS_REQUEST" };
  const fields = Object.keys(body);
  if (fields.length !== BODY_FIELDS.length || !BODY_FIELDS.every(f => fields.includes(f))) {
    return { error: "INVALID_PROFESSIONS_REQUEST" };
  }
  const { professions, expectedRevision } = body;
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0 || expectedRevision > MAX_EXPECTED_REVISION) {
    return { error: "INVALID_PROFESSIONS_REVISION" };
  }
  if (!Array.isArray(professions) || professions.length < 1 || professions.length > MAX_PROFESSIONS) {
    return { error: "INVALID_PROFESSIONS_COUNT" };
  }
  if (!professions.every(key => PROFESSION_KEYS.includes(key))) return { error: "UNKNOWN_PROFESSION" };
  if (new Set(professions).size !== professions.length) return { error: "DUPLICATE_PROFESSION" };
  return { value: { professions: [...professions], expectedRevision } };
}

// One statement, so the list and its revision always come from the same write.
async function selectProfessions(conn, userId) {
  const rows = await conn(REVISIONS + " as r")
    .leftJoin(PROFESSIONS + " as p", "p.user_id", "r.user_id")
    .where("r.user_id", userId)
    .orderBy("p.position")
    .select("r.revision", "p.profession");
  if (!rows.length) return empty();
  return {
    professions: rows.map(row => row.profession).filter(Boolean),
    professionsRevision: Number(rows[0].revision),
  };
}

async function readProfessions(db, userId) {
  return (await hasProfessionsSchema(db)) ? selectProfessions(db, userId) : empty();
}

// Legacy discipline is only ever a hint. "performer" and "creator" have no match.
function suggestProfession(discipline, { professionsRevision }) {
  return professionsRevision === 0 && PROFESSION_KEYS.includes(discipline) ? discipline : null;
}

async function replaceProfessions(db, userId, { professions, expectedRevision }) {
  if (!(await hasProfessionsSchema(db))) return { status: "unavailable" };

  return db.transaction(async trx => {
    const user = await trx("users").where({ id: userId }).first("role", "account_status");
    if (!user || user.role !== "TALENT" || ["suspended", "banned"].includes(user.account_status)) {
      return { status: "forbidden" };
    }

    // Seed the counter so first and later writes share one conditional update.
    // A concurrent writer waits on this row, then fails the revision match.
    if (expectedRevision === 0) {
      await trx(REVISIONS).insert({ user_id: userId, revision: 0 }).onConflict("user_id").ignore();
    }
    const professionsRevision = expectedRevision + 1;
    const claimed = await trx(REVISIONS)
      .where({ user_id: userId, revision: expectedRevision })
      .update({ revision: professionsRevision, updated_at: trx.fn.now() });
    if (!claimed) return { status: "conflict", data: await selectProfessions(trx, userId) };

    await trx(PROFESSIONS).where({ user_id: userId }).del();
    await trx(PROFESSIONS).insert(professions.map((profession, position) => ({
      user_id: userId, position, profession,
    })));
    return { status: "saved", data: { professions, professionsRevision } };
  });
}

module.exports = {
  PROFESSION_KEYS, MAX_PROFESSIONS, personalActor, parseProfessionsUpdate,
  readProfessions, suggestProfession, replaceProfessions,
};

"use strict";

/**
 * Private, ordered professions chosen by a person (docs/ios-professions-api.md).
 *
 * Owned by the `users` row, never by a profile or an organization. No backfill:
 * `profiles.discipline` defaults to "model" without a deliberate choice, so an
 * existing account stays unselected until the person confirms.
 *
 * `person_profession_revisions` holds one compare-and-swap counter per person.
 * `person_professions` holds the order; position 0 leads.
 *
 * @param {import("knex").Knex} knex
 */
exports.up = async function up(knex) {
  if (!(await knex.schema.hasTable("person_profession_revisions"))) {
    await knex.schema.createTable("person_profession_revisions", (table) => {
      table.uuid("user_id").primary().references("id").inTable("users").onDelete("CASCADE");
      table.integer("revision").notNullable();
      table.timestamp("created_at").notNullable().defaultTo(knex.fn.now());
      table.timestamp("updated_at").notNullable().defaultTo(knex.fn.now());
      table.check("revision >= 0", [], "person_profession_revisions_revision_check");
    });
  }

  if (!(await knex.schema.hasTable("person_professions"))) {
    await knex.schema.createTable("person_professions", (table) => {
      table.uuid("user_id").notNullable()
        .references("user_id").inTable("person_profession_revisions").onDelete("CASCADE");
      table.integer("position").notNullable();
      table.string("profession", 32).notNullable();
      table.primary(["user_id", "position"]);
      table.unique(["user_id", "profession"], { indexName: "person_professions_user_profession_unique" });
      table.check("position >= 0 and position <= 2", [], "person_professions_position_check");
      table.check(
        "profession in ('model', 'photographer', 'stylist', 'makeup', 'hair', 'creative_direction')",
        [],
        "person_professions_profession_check",
      );
    });
  }
};

/**
 * @param {import("knex").Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists("person_professions");
  await knex.schema.dropTableIfExists("person_profession_revisions");
};

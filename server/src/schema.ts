// Drizzle schema for the planet simulator.
//
// Two tables: `worlds` (one row per created star system + planet, with the
// planet's physical parameters and simulation clock) and `species` (one row
// per species the user seeded or that evolved, with its full genome stored
// as JSON so the 3D model and biology panel can be rebuilt from it).

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const worlds = sqliteTable("worlds", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  starType: text("star_type").notNull(),
  waterPct: integer("water_pct").notNull(),
  atmosphere: text("atmosphere").notNull(), // none | thin | medium | dense
  rotationHours: real("rotation_hours").notNull(), // 0 = tidally locked
  tempC: integer("temp_c").notNull(),
  moons: integer("moons").notNull(),
  seed: integer("seed").notNull(),
  ageYears: real("age_years").notNull().default(0),
  seeded: integer("seeded", { mode: "boolean" }).notNull().default(false),
  mutationsEnabled: integer("mutations_enabled", { mode: "boolean" }).notNull().default(true),
  // "Apenas espécies criadas pelo player": when on, no new species ever
  // arises on its own (no speciation, no cell->multicellular leap, no
  // hybrid species, no union) — only species the player created in the
  // editor, cells the player seeded, and evolved species the player
  // explicitly permitted may live in this world.
  playerSpeciesOnly: integer("player_species_only", { mode: "boolean" }).notNull().default(false),
  // "Reprodução entre espécies semelhantes": activatable world option.
  // On, similar/family species may cross (hybrid filhotes on the
  // surface; a new hybrid species or a union in geological time) —
  // even with playerSpeciesOnly on, but then ONLY between species
  // already present that the player created or permitted. With
  // playerSpeciesOnly off, it may happen between any compatible
  // species. Off, no cross-species reproduction at all. Defaults on,
  // which is how the game behaved before the option existed.
  crossbreedingEnabled: integer("crossbreeding_enabled", { mode: "boolean" }).notNull().default(true),
  terrainEdits: text("terrain_edits").notNull().default("[]"), // JSON TerrainEdit[]
  // Mapa 2D estilo WorldBox pintado pelo player (JSON TerrainMap):
  // células de terra/areia/águas por nível + plantas espalhadas,
  // transcrito para o mundo 3D (globo orbital e superfície).
  terrainMap: text("terrain_map").notNull().default('{"w":144,"h":72,"cells":"","plants":[]}'),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Player-edited families: which species belong together. Cross-species
// reproduction only happens inside one family, so the player controls
// who can cross with whom by adding/removing species from families.
export const families = sqliteTable("families", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  worldId: integer("world_id").notNull(),
  name: text("name").notNull(),
  colorHue: real("color_hue").notNull().default(0.45),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const species = sqliteTable("species", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  worldId: integer("world_id").notNull(),
  name: text("name").notNull(),
  stage: text("stage").notNull(), // microbe | multi
  genome: text("genome").notNull(), // JSON genome
  population: integer("population").notNull(),
  extinct: integer("extinct", { mode: "boolean" }).notNull().default(false),
  bornYear: real("born_year").notNull().default(0),
  parentId: integer("parent_id"),
  // Where this species came from: "player" = created by the player in
  // the creature editor, "seeded" = cell lineage the player seeded,
  // "evolution" = arose on its own (multicellular leap, speciation,
  // hybrid, spontaneous cells). With the world's playerSpeciesOnly
  // option on, an "evolution" species may only live if playerAllowed.
  origin: text("origin", { enum: ["player", "seeded", "evolution"] }).notNull().default("evolution"),
  // Family this species belongs to (families.id), or null for none.
  // Only species of the same family can reproduce with each other.
  familyId: integer("family_id"),
  playerAllowed: integer("player_allowed", { mode: "boolean" }).notNull().default(false),
  mutation: text("mutation"), // JSON MutationState | null — gradual mutation in progress
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

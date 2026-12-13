// Actions for the planet simulator. Worlds and species are user-created
// records persisted so progress survives closing and reopening the page.
// The simulation itself runs on the client; these actions only store and
// return the state.

import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const genomeSchema = z.object({
  bodyLen: z.number(),
  bodyWid: z.number(),
  bodyHgt: z.number(),
  neckLen: z.number(),
  headSize: z.number(),
  snoutLen: z.number(),
  tailLen: z.number(),
  tailSegments: z.number().int(),
  legs: z.number().int(),
  legLen: z.number(),
  fins: z.number().int(),
  wings: z.boolean(),
  horns: z.number().int(),
  spikes: z.number().int(),
  // Newer parts: defaulted so genomes saved before they existed still parse.
  dorsalPlates: z.number().int().default(0),
  sailHeight: z.number().default(0),
  crest: z.enum(["none", "crest", "frill"]).default("none"),
  tusks: z.boolean().default(false),
  tailClub: z.boolean().default(false),
  // Skeleton / posture system (Spore-style): defaulted so genomes saved
  // before they existed still parse — old animals open horizontal, with
  // thick legs, no arms and a standard spine.
  legThickness: z.number().default(1.4),
  arms: z.number().int().default(0),
  armLen: z.number().default(0.55),
  posture: z.enum(["horizontal", "biped", "theropod"]).default("horizontal"),
  spineSegments: z.number().int().default(7),
  spineCurve: z.number().default(0),
  // Per-vertebra moulded offsets from the skeleton editor; defaulted so
  // genomes saved before skeleton moulding existed still parse (flat
  // back). Values are deliberately unbounded: raising the spine has no
  // ceiling, in the editor or in the save.
  spineOffsets: z.array(z.number()).max(12).default([]),
  // Every other bone repositioned by dragging it (skull, neck, shoulder,
  // elbow, wrist, per-leg-pair hip/knee/ankle, tail vertebrae) as
  // [up, forward] offsets — position only, never a size. Defaulted to
  // all-zero so genomes saved before bone moulding existed still parse.
  boneOffsets: z.object({
    skull: z.tuple([z.number(), z.number()]).default([0, 0]),
    neck: z.tuple([z.number(), z.number()]).default([0, 0]),
    shoulder: z.tuple([z.number(), z.number()]).default([0, 0]),
    elbow: z.tuple([z.number(), z.number()]).default([0, 0]),
    wrist: z.tuple([z.number(), z.number()]).default([0, 0]),
    legs: z.array(z.object({
      hip: z.tuple([z.number(), z.number()]).default([0, 0]),
      knee: z.tuple([z.number(), z.number()]).default([0, 0]),
      ankle: z.tuple([z.number(), z.number()]).default([0, 0]),
    })).max(4).default([]),
    tail: z.array(z.number()).max(11).default([0]),
  }).default({
    skull: [0, 0], neck: [0, 0], shoulder: [0, 0], elbow: [0, 0], wrist: [0, 0],
    legs: [], tail: [0],
  }),
  ears: z.number(),
  // Asset catalogue picks + kingdom (animal/planta): defaulted so genomes
  // saved before the asset system existed still parse — the client
  // re-rolls a deterministic varied face for all-default legacy genomes.
  kingdom: z.enum(["animal", "planta"]).default("animal"),
  headShape: z.enum(["alongada", "redonda", "triangular", "achatada", "quadrada", "cabeca-inseto", "cabeca-aracnideo", "cabeca-ave", "cabeca-peixe", "cabeca-martelo", "cabeca-coruja"]).default("alongada"),
  eyeStyle: z.enum(["redondos", "verticais", "grandes", "pequenos", "pedunculados", "multiplos", "laterais", "compostos", "ocelos", "olhos-aranha", "olhos-camaleao", "olhos-telescopio", "pupila-horizontal", "olhos-anel"]).default("redondos"),
  mouthStyle: z.enum(["focinho", "bico", "mandibula", "tromba", "boca-larga", "sem-focinho", "bico-curvo", "bico-achatado", "bico-gancho", "queliceras", "mandibulas-inseto", "proboscide", "lingua-bifurcada", "dentes-serra", "boca-sugadora"]).default("focinho"),
  noseStyle: z.enum(["discreto", "focinho-escuro", "narinas-grandes", "chifre-nasal", "focinho-umido", "focinho-porco", "narinas-tubo", "placa-nasal", "chifres-nariz"]).default("focinho-escuro"),
  earStyle: z.enum(["pontudas", "redondas", "longas", "antenas", "barbatanas", "nenhumas", "orelhas-morcego", "orelhas-tufo", "penas-ouvido", "antenas-pluma", "antenas-clava", "antenas-longas", "guelras"]).default("pontudas"),
  tailStyle: z.enum(["fina", "grossa", "fofa", "segmentada", "ponta-de-lanca", "leme", "cauda-penas-leque", "cauda-penas-longa", "cauda-preensil", "cauda-anelada", "abdomen-aracnideo", "ferrao-escorpiao", "nadadeira-vertical", "nadadeira-horizontal", "cauda-cerdas"]).default("fina"),
  footStyle: z.enum(["patas", "garras", "cascos", "pes-chatos", "patas-ave", "patas-membrana", "patas-inseto", "patas-aranha", "patas-ventosa", "cascos-fendidos"]).default("patas"),
  skinStyle: z.enum(["lisa", "escamosa", "peluda", "couraca", "penas", "escamas-peixe", "carapaca-inseto", "pelo-longo", "placas-reptil", "casco", "pele-anelada"]).default("lisa"),
  trunkStyle: z.enum(["reto", "torto", "oco", "grosso", "fino", "ramificado", "caule-arbusto", "caule-alga", "tronco-coral", "tronco-cacto", "caule-bambu", "tronco-anelado", "caule-samambaia", "caule-carnivora", "cipo-rasteiro", "tronco-musgo"]).default("reto"),
  canopyStyle: z.enum(["redonda", "conica", "guarda-chuva", "pendente", "espiral", "palmeira", "cogumelo", "copa-arbusto", "copa-espinhosa", "copa-samambaia", "copa-cacto", "leque-coral", "ramos-coral", "laminas-alga", "copa-kelp", "copa-carnivora", "copa-musgo", "flor-gigante", "copa-cipo"]).default("redonda"),
  leafStyle: z.enum(["largas", "agulhas", "serrilhadas", "redondas", "lanceta", "folhas-leque", "folhas-samambaia", "espinhos-cacto", "folhas-carnivoras", "laminas-onduladas", "folhas-coral", "folhas-musgo", "folhas-coracao", "folhas-agulha-longa", "folhas-fita"]).default("largas"),
  fruitStyle: z.enum(["nenhum", "frutos", "flores", "pinhas", "esporos", "bagas", "vagens", "flores-trombeta", "flores-estrela", "cogumelos", "sementes-aladas", "frutos-espinhosos", "polipos-coral", "esporos-pendentes", "frutos-cacho"]).default("nenhum"),
  rootStyle: z.enum(["normais", "expostas", "tabulares", "aereas", "raizes-arbusto", "rizoma", "base-coral", "fixador-alga", "raizes-cacto", "raizes-rasteiras", "raizes-tuberosas", "tapete-musgo"]).default("normais"),
  cellStyle: z.enum(["redonda", "alongada", "ameba", "estrela", "filamentosa"]).default("redonda"),
  // Bioluminescent structures (editor, categoria Brilho): defaulted to
  // none so genomes saved before they existed still parse and nobody's
  // species starts glowing on its own.
  bioluminescence: z.object({
    style: z.enum(["nenhuma", "pontos", "faixas", "lanternas", "antenas", "dorsal", "barriga", "cauda", "rosto"]).default("nenhuma"),
    hue: z.number().min(0).max(1).default(0.48),
    intensity: z.number().min(0).max(1).default(0.75),
    density: z.number().min(0).max(1).default(0.55),
    size: z.number().min(0).max(1).default(0.55),
    mode: z.enum(["noite", "sempre", "pulsante", "piscante", "alarme"]).default("noite"),
    purpose: z.enum(["comunicacao", "reproducao", "atrair", "defesa", "camuflagem"]).default("comunicacao"),
  }).default({
    style: "nenhuma", hue: 0.48, intensity: 0.75, density: 0.55, size: 0.55,
    mode: "noite", purpose: "comunicacao",
  }),
  hue: z.number(),
  sat: z.number(),
  light: z.number(),
  bellyLight: z.number(),
  pattern: z.enum(["plain", "stripes", "spots"]),
  body: z.string().max(12),
  habitat: z.enum(["water", "land", "amphibious", "air"]),
  // Nível de água da espécie aquática: rasa (peixe de rio), média
  // (mar/rio fundo), profunda (abissal). "auto" = genoma salvo antes
  // de o nível existir; o cliente deriva um nível coerente no load.
  waterLevel: z.enum(["auto", "rasa", "media", "profunda"]).default("auto"),
  diet: z.enum(["herbivore", "carnivore", "omnivore", "filter", "photosynth"]),
  size: z.number(),
  speed: z.number(),
  aggression: z.number(),
  social: z.number(),
  intelligence: z.number(),
  nightVision: z.number(),
  coldResist: z.number(),
  // Vital functions, reasoning, migration route and prey menu: defaulted
  // (sentinel -1 = derive from the existing body) so genomes saved
  // before they existed still parse and keep their personality.
  reasoning: z.number().min(-1).max(2).default(-1),
  // Rotina / relógio biológico: diurno, noturno, crepuscular ou dia e
  // noite, com as horas em que fica ativo. Defaulted with startHour -1
  // (sentinel) so genomes saved before the routine existed still parse
  // — the client derives their rhythm from nightVision on load.
  activity: z.object({
    pattern: z.enum(["diurno", "noturno", "crepuscular", "catemeral"]).default("diurno"),
    startHour: z.number().int().min(-1).max(23).default(-1),
    endHour: z.number().int().min(-1).max(23).default(-1),
  }).default({ pattern: "diurno", startHour: -1, endHour: -1 }),
  life: z.object({
    metabolism: z.number().min(-1).max(1).default(-1),
    fertility: z.number().min(-1).max(1).default(-1),
    lifespan: z.number().min(-1).max(1).default(-1),
    parentalCare: z.number().min(-1).max(1).default(-1),
    immunity: z.number().min(-1).max(1).default(-1),
    senses: z.number().min(-1).max(1).default(-1),
    thermoregulation: z.number().min(-1).max(1).default(-1),
  }).default({
    metabolism: -1, fertility: -1, lifespan: -1, parentalCare: -1,
    immunity: -1, senses: -1, thermoregulation: -1,
  }),
  // Migration routes drawn on the orbital globe: origin = the area
  // where the species' specimens concentrate most, routes = up to 4
  // lines of player-placed points (unit directions on the sphere),
  // each ida e volta or só ida. Defaulted so genomes saved with only
  // the old zone-stop route still parse.
  migration: z.object({
    enabled: z.boolean().default(false),
    mode: z.enum(["ida-volta", "circular", "sazonal"]).default("ida-volta"),
    stops: z.array(z.enum(["quente", "meio", "fria"])).max(12).default([]),
    origin: z.object({
      x: z.number().min(-1).max(1), y: z.number().min(-1).max(1), z: z.number().min(-1).max(1),
      zone: z.enum(["quente", "meio", "fria"]),
    }).nullable().default(null),
    routes: z.array(z.object({
      id: z.string().min(1).max(24),
      name: z.string().min(1).max(30),
      roundTrip: z.boolean().default(true),
      points: z.array(z.object({
        x: z.number().min(-1).max(1), y: z.number().min(-1).max(1), z: z.number().min(-1).max(1),
        zone: z.enum(["quente", "meio", "fria"]),
      })).max(24).default([]),
    })).max(4).default([]),
    trigger: z.enum(["estacao", "clima", "fome", "sede", "reproducao"]).default("estacao"),
    restStops: z.boolean().default(true),
    group: z.boolean().default(true),
  }).default({
    enabled: false, mode: "ida-volta", stops: [], origin: null, routes: [],
    trigger: "estacao", restStops: true, group: true,
  }),
  preyMenu: z.array(z.number().int().positive()).max(8).default([]),
  preyFamiliarity: z.array(z.object({
    speciesId: z.number().int().positive(),
    level: z.number().min(0).max(1),
  })).max(12).default([]),
  // Programmed diet (editor, categoria Dieta): exact plant part of exact
  // plant species, generic parts/prey kinds/plankton, and strictness.
  // Defaulted so genomes saved before it existed still parse.
  dietPlan: z.object({
    mode: z.enum(["livre", "preferencia", "restrita"]).default("preferencia"),
    plantFoods: z.array(z.object({
      speciesId: z.number().int().positive(),
      part: z.enum(["qualquer", "frutos", "flores", "folhas", "brotos", "sementes", "pinhas", "esporos", "raizes", "casca", "seiva", "capim", "algas"]),
    })).max(24).default([]),
    plantParts: z.array(z.enum(["frutos", "flores", "folhas", "brotos", "sementes", "pinhas", "esporos", "raizes", "casca", "seiva", "capim", "algas"])).max(12).default([]),
    preyKinds: z.array(z.enum(["terrestres", "aquaticos", "voadores", "anfibios", "carcacas"])).max(5).default([]),
    filterFoods: z.array(z.enum(["fitoplancton", "zooplancton", "algas-microscopicas", "detritos"])).max(4).default([]),
  }).default({
    mode: "preferencia", plantFoods: [], plantParts: [], preyKinds: [], filterFoods: [],
  }),
  // Cross-breeding ancestry: both parent species of a hybrid, and the
  // species absorbed when two species united into one. Defaulted so
  // genomes saved before cross-breeding existed still parse.
  hybridParents: z.array(z.number().int().positive()).max(2).default([]),
  mergedFrom: z.array(z.number().int().positive()).max(12).default([]),
});

const mutationSchema = z.object({
  defId: z.string().max(40),
  kind: z.enum(["terreno", "rotina", "costumes", "migracao", "acaso"]),
  label: z.string().max(160),
  progress: z.number().min(0).max(1),
  startedYear: z.number(),
});

const terrainEditSchema = z.object({
  id: z.number(),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  radius: z.number().min(0.05).max(1.2),
  delta: z.number().min(-1).max(1),
  biome: z.string().max(24).nullable(),
});

const terrainMapSchema = z.object({
  w: z.number().int().min(1).max(288),
  h: z.number().int().min(1).max(144),
  cells: z.string().max(288 * 144),
  plants: z.array(z.object({
    i: z.number().int().min(0).max(288 * 144),
    speciesId: z.number().int().positive(),
  })).max(288 * 144),
});

const worldShape = z.object({
  id: z.number(),
  name: z.string(),
  starType: z.string(),
  waterPct: z.number(),
  atmosphere: z.string(),
  rotationHours: z.number(),
  tempC: z.number(),
  moons: z.number(),
  seed: z.number(),
  ageYears: z.number(),
  seeded: z.boolean(),
  mutationsEnabled: z.boolean(),
  playerSpeciesOnly: z.boolean(),
  crossbreedingEnabled: z.boolean(),
  terrainEdits: z.array(terrainEditSchema),
  terrainMap: terrainMapSchema,
});

const speciesShape = z.object({
  id: z.number(),
  worldId: z.number(),
  name: z.string(),
  stage: z.string(),
  genome: genomeSchema,
  population: z.number(),
  extinct: z.boolean(),
  bornYear: z.number(),
  parentId: z.number().nullable(),
  familyId: z.number().nullable(),
  origin: z.enum(["player", "seeded", "evolution"]),
  playerAllowed: z.boolean(),
  mutation: mutationSchema.nullable(),
});

const familyShape = z.object({
  id: z.number(),
  worldId: z.number(),
  name: z.string(),
  colorHue: z.number(),
});

type SpeciesRow = typeof schema.species.$inferSelect;
type WorldRow = typeof schema.worlds.$inferSelect;
type FamilyRow = typeof schema.families.$inferSelect;

function toFamily(row: FamilyRow): z.infer<typeof familyShape> {
  return { id: row.id, worldId: row.worldId, name: row.name, colorHue: row.colorHue };
}

function toSpecies(row: SpeciesRow): z.infer<typeof speciesShape> {
  return {
    id: row.id,
    worldId: row.worldId,
    name: row.name,
    stage: row.stage,
    genome: genomeSchema.parse(JSON.parse(row.genome)),
    population: row.population,
    extinct: row.extinct,
    bornYear: row.bornYear,
    parentId: row.parentId ?? null,
    familyId: row.familyId ?? null,
    origin: row.origin,
    playerAllowed: row.playerAllowed,
    mutation: row.mutation ? mutationSchema.parse(JSON.parse(row.mutation)) : null,
  };
}

function toWorld(row: WorldRow): z.infer<typeof worldShape> {
  return {
    id: row.id,
    name: row.name,
    starType: row.starType,
    waterPct: row.waterPct,
    atmosphere: row.atmosphere,
    rotationHours: row.rotationHours,
    tempC: row.tempC,
    moons: row.moons,
    seed: row.seed,
    ageYears: row.ageYears,
    seeded: row.seeded,
    mutationsEnabled: row.mutationsEnabled,
    playerSpeciesOnly: row.playerSpeciesOnly,
    crossbreedingEnabled: row.crossbreedingEnabled,
    terrainEdits: z.array(terrainEditSchema).parse(JSON.parse(row.terrainEdits || "[]")),
    terrainMap: terrainMapSchema.parse(JSON.parse(row.terrainMap || '{"w":144,"h":72,"cells":"","plants":[]}')),
  };
}

export const Actions = {
  listWorlds: defineAction({
    description: "Lists every saved planet with its star and physical parameters.",
    request: z.object({}),
    response: z.object({ worlds: z.array(worldShape) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.worlds).orderBy(desc(schema.worlds.id));
      return { worlds: rows.map(toWorld) };
    },
  }),

  createWorld: defineAction({
    description: "Creates and saves a new world: star type, water coverage, atmosphere, rotation, temperature and moons.",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      starType: z.string().min(1).max(40),
      waterPct: z.number().int().min(0).max(100),
      atmosphere: z.enum(["none", "thin", "medium", "dense"]),
      rotationHours: z.number().min(0).max(1000),
      tempC: z.number().int().min(-120).max(150),
      moons: z.number().int().min(0).max(4),
      seed: z.number().int(),
      playerSpeciesOnly: z.boolean().default(false),
      crossbreedingEnabled: z.boolean().default(true),
    }),
    response: z.object({ world: worldShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.worlds)
        .values({
          name: args.name,
          starType: args.starType,
          waterPct: args.waterPct,
          atmosphere: args.atmosphere,
          rotationHours: args.rotationHours,
          tempC: args.tempC,
          moons: args.moons,
          seed: args.seed,
          ageYears: 0,
          seeded: false,
          playerSpeciesOnly: args.playerSpeciesOnly,
          crossbreedingEnabled: args.crossbreedingEnabled,
        })
        .returning();
      if (!row) throw new Error("createWorld: insert returned no rows");
      ctx.invalidateQueries();
      return { world: toWorld(row) };
    },
  }),

  updateWorld: defineAction({
    description: "Updates a saved world's parameters and simulation clock (age, seeded flag).",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(60).optional(),
      waterPct: z.number().int().min(0).max(100).optional(),
      atmosphere: z.enum(["none", "thin", "medium", "dense"]).optional(),
      rotationHours: z.number().min(0).max(1000).optional(),
      tempC: z.number().int().min(-120).max(150).optional(),
      moons: z.number().int().min(0).max(4).optional(),
      ageYears: z.number().min(0).optional(),
      seeded: z.boolean().optional(),
      mutationsEnabled: z.boolean().optional(),
      playerSpeciesOnly: z.boolean().optional(),
      crossbreedingEnabled: z.boolean().optional(),
      terrainEdits: z.array(terrainEditSchema).max(60).optional(),
      terrainMap: terrainMapSchema.optional(),
    }),
    response: z.object({ world: worldShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { id, terrainEdits, terrainMap, ...rest } = args;
      const patch: Partial<WorldRow> = { ...rest };
      if (terrainEdits) patch.terrainEdits = JSON.stringify(terrainEdits);
      if (terrainMap) patch.terrainMap = JSON.stringify(terrainMap);
      const [row] = await db
        .update(schema.worlds)
        .set(patch)
        .where(eq(schema.worlds.id, id))
        .returning();
      if (!row) throw new Error("updateWorld: world not found");
      ctx.invalidateQueries();
      return { world: toWorld(row) };
    },
  }),

  enablePlayerSpeciesOnly: defineAction({
    description: "Turns on a world's 'apenas espécies criadas pelo player' option, either permitting every living evolved species or extinguishing the ones the player has not permitted.",
    request: z.object({
      worldId: z.number().int().positive(),
      existing: z.enum(["permit", "extinguish"]),
    }),
    response: z.object({
      world: worldShape,
      permittedIds: z.array(z.number()),
      extinguishedIds: z.array(z.number()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.species)
        .where(eq(schema.species.worldId, args.worldId));
      // Living species that arose on their own and were never permitted
      // by the player: the only ones this choice is about. Species the
      // player created or seeded always may live.
      const unpermitted = rows.filter(
        (r) => !r.extinct && r.origin === "evolution" && !r.playerAllowed,
      );
      const permittedIds: number[] = [];
      const extinguishedIds: number[] = [];
      for (const r of unpermitted) {
        if (args.existing === "permit") {
          await db.update(schema.species).set({ playerAllowed: true })
            .where(eq(schema.species.id, r.id));
          permittedIds.push(r.id);
        } else {
          await db.update(schema.species)
            .set({ population: 0, extinct: true, mutation: null })
            .where(eq(schema.species.id, r.id));
          extinguishedIds.push(r.id);
        }
      }
      const [row] = await db
        .update(schema.worlds)
        .set({ playerSpeciesOnly: true })
        .where(eq(schema.worlds.id, args.worldId))
        .returning();
      if (!row) throw new Error("enablePlayerSpeciesOnly: world not found");
      ctx.invalidateQueries();
      return { world: toWorld(row), permittedIds, extinguishedIds };
    },
  }),

  deleteWorld: defineAction({
    description: "Deletes a saved world and all of its species.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.species).where(eq(schema.species.worldId, args.id)),
        db.delete(schema.families).where(eq(schema.families.worldId, args.id)),
        db.delete(schema.worlds).where(eq(schema.worlds.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listSpecies: defineAction({
    description: "Lists every species (alive and extinct) belonging to one world, oldest first.",
    request: z.object({ worldId: z.number().int().positive() }),
    response: z.object({ species: z.array(speciesShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.species)
        .where(eq(schema.species.worldId, args.worldId))
        .orderBy(asc(schema.species.id));
      return { species: rows.map(toSpecies) };
    },
  }),

  createSpecies: defineAction({
    description: "Creates a species in a world from a full genome (used for seeding microbes and the species editor).",
    request: z.object({
      worldId: z.number().int().positive(),
      name: z.string().trim().min(1).max(60),
      stage: z.enum(["microbe", "multi"]),
      genome: genomeSchema,
      population: z.number().int().min(0).max(2_000_000_000),
      bornYear: z.number().min(0),
      parentId: z.number().int().positive().nullable(),
      // Who brought this species into the world: the player in the
      // editor, the player seeding cells, or evolution on its own.
      origin: z.enum(["player", "seeded", "evolution"]).default("evolution"),
      playerAllowed: z.boolean().default(false),
      // Family the new species belongs to (inherited from its parent
      // species, or chosen by the player in the editor).
      familyId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({ species: speciesShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.species)
        .values({
          worldId: args.worldId,
          name: args.name,
          stage: args.stage,
          genome: JSON.stringify(args.genome),
          population: args.population,
          extinct: false,
          bornYear: args.bornYear,
          parentId: args.parentId,
          origin: args.origin,
          playerAllowed: args.playerAllowed,
          familyId: args.familyId,
        })
        .returning();
      if (!row) throw new Error("createSpecies: insert returned no rows");
      ctx.invalidateQueries();
      return { species: toSpecies(row) };
    },
  }),

  updateSpecies: defineAction({
    description: "Updates a species: name, genome (editor), population, extinction flag.",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(60).optional(),
      genome: genomeSchema.optional(),
      population: z.number().int().min(0).max(2_000_000_000).optional(),
      extinct: z.boolean().optional(),
      playerAllowed: z.boolean().optional(),
      familyId: z.number().int().positive().nullable().optional(),
      mutation: mutationSchema.nullable().optional(),
    }),
    response: z.object({ species: speciesShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { id, genome, mutation, ...rest } = args;
      const patch: Partial<SpeciesRow> = { ...rest };
      if (genome) patch.genome = JSON.stringify(genome);
      if (mutation !== undefined) patch.mutation = mutation === null ? null : JSON.stringify(mutation);
      const [row] = await db
        .update(schema.species)
        .set(patch)
        .where(eq(schema.species.id, id))
        .returning();
      if (!row) throw new Error("updateSpecies: species not found");
      ctx.invalidateQueries();
      return { species: toSpecies(row) };
    },
  }),

  deleteSpecies: defineAction({
    description: "Deletes one species record from a world.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.species).where(eq(schema.species.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listFamilies: defineAction({
    description: "Lists the player-edited families of one world (cross-species reproduction only happens inside a family).",
    request: z.object({ worldId: z.number().int().positive() }),
    response: z.object({ families: z.array(familyShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.families)
        .where(eq(schema.families.worldId, args.worldId))
        .orderBy(asc(schema.families.id));
      return { families: rows.map(toFamily) };
    },
  }),

  createFamily: defineAction({
    description: "Creates an empty family in a world; the player then adds species to it.",
    request: z.object({
      worldId: z.number().int().positive(),
      name: z.string().trim().min(1).max(60),
      colorHue: z.number().min(0).max(1).default(0.45),
    }),
    response: z.object({ family: familyShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.families)
        .values({ worldId: args.worldId, name: args.name, colorHue: args.colorHue })
        .returning();
      if (!row) throw new Error("createFamily: insert returned no rows");
      ctx.invalidateQueries();
      return { family: toFamily(row) };
    },
  }),

  updateFamily: defineAction({
    description: "Renames a family or changes its colour.",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(60).optional(),
      colorHue: z.number().min(0).max(1).optional(),
    }),
    response: z.object({ family: familyShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { id, ...patch } = args;
      const [row] = await db
        .update(schema.families)
        .set(patch)
        .where(eq(schema.families.id, id))
        .returning();
      if (!row) throw new Error("updateFamily: family not found");
      ctx.invalidateQueries();
      return { family: toFamily(row) };
    },
  }),

  deleteFamily: defineAction({
    description: "Deletes a family; its species are left without a family (they stop crossing with other species).",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true), orphanedIds: z.array(z.number()) }),
    async handler(ctx, args): Promise<{ ok: true; orphanedIds: number[] }> {
      const db = ctx.db<typeof schema>();
      const members = await db
        .select({ id: schema.species.id })
        .from(schema.species)
        .where(eq(schema.species.familyId, args.id));
      await db.batch([
        db.update(schema.species).set({ familyId: null }).where(eq(schema.species.familyId, args.id)),
        db.delete(schema.families).where(eq(schema.families.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true, orphanedIds: members.map((m) => m.id) };
    },
  }),

  organizeFamilies: defineAction({
    description: "Creates the suggested families for a world and assigns each listed species to its family, replacing previous assignments for those species.",
    request: z.object({
      worldId: z.number().int().positive(),
      groups: z.array(z.object({
        name: z.string().trim().min(1).max(60),
        colorHue: z.number().min(0).max(1),
        speciesIds: z.array(z.number().int().positive()).max(400),
      })).max(200),
    }),
    response: z.object({
      families: z.array(familyShape),
      assignments: z.array(z.object({ speciesId: z.number(), familyId: z.number() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // Organizing replaces the world's families wholesale, so running
      // it again never piles up duplicate empty families.
      await db.delete(schema.families).where(eq(schema.families.worldId, args.worldId));
      const families: z.infer<typeof familyShape>[] = [];
      const assignments: { speciesId: number; familyId: number }[] = [];
      for (const group of args.groups) {
        if (group.speciesIds.length === 0) continue;
        const [row] = await db
          .insert(schema.families)
          .values({ worldId: args.worldId, name: group.name, colorHue: group.colorHue })
          .returning();
        if (!row) continue;
        families.push(toFamily(row));
        for (const speciesId of group.speciesIds) {
          await db.update(schema.species).set({ familyId: row.id })
            .where(eq(schema.species.id, speciesId));
          assignments.push({ speciesId, familyId: row.id });
        }
      }
      ctx.invalidateQueries();
      return { families, assignments };
    },
  }),
} satisfies ActionsModule;

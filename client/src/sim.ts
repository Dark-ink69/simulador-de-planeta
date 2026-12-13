// Core simulation logic for the planet simulator: seeded RNG, value noise,
// star catalog, the 13 biomes, genomes, procedural species names, and the
// evolution engine (population dynamics, mutation, speciation, extinction).

export type Atmosphere = "none" | "thin" | "medium" | "dense";
export type Habitat = "water" | "land" | "amphibious" | "air";
export type Diet = "herbivore" | "carnivore" | "omnivore" | "filter" | "photosynth";
export type Kingdom = "animal" | "planta";
// Divisão das águas por nível (pedido do João): água rasa é dos peixes
// de rio, água média dos peixes de mar ou de rios fundos, água
// profunda dos peixes abissais. "auto" é só o marcador de genomas
// salvos antes de o nível existir — sanitizeForHabitat troca por um
// nível coerente com o corpo (visão noturna, brilho, tamanho).
export type WaterLevel = "rasa" | "media" | "profunda";
export const WATER_LEVEL_LABEL: Record<WaterLevel, string> = {
  rasa: "Águas rasas — peixe de rio",
  media: "Águas médias — peixe de mar ou de rio fundo",
  profunda: "Águas profundas — peixe abissal",
};
export const WATER_LEVEL_SHORT: Record<WaterLevel, string> = {
  rasa: "água rasa (rio)",
  media: "água média (mar/rio fundo)",
  profunda: "água profunda (abissal)",
};

// ---------------------------------------------------------------- vital functions
// Every living being in the simulator carries the full set of vital
// functions, adapted to the experience: nutrition (eat/drink or
// photosynthesise), respiration, circulation, excretion, movement,
// sensitivity to stimuli, homeostasis/thermoregulation, immunity,
// growth, ageing, reproduction with parental care, sleep, communication
// and learning. `life` holds the species-level tuning of those systems
// (all 0..1); the surface view runs them individual by individual and
// the population engine uses them for births, deaths and carrying
// capacity. Plants reinterpret the same fields: metabolism =
// photosynthesis efficiency, fertility = seeds/pollen, senses = response
// to light/gravity, thermoregulation = tolerance of heat/cold swings.
export interface LifeFunctions {
  metabolism: number;      // how fast it burns food/energy (hunger, growth, breath, heart)
  fertility: number;       // offspring per breeding / seed output
  lifespan: number;        // 0 short-lived .. 1 very long-lived
  parentalCare: number;    // how much parents feed/protect/teach the young
  immunity: number;        // resistance to disease and parasites
  senses: number;          // sight/smell/hearing (plants: light & gravity response)
  thermoregulation: number;// body-temperature control (plants: climate tolerance)
}

export function defaultLifeFunctions(): LifeFunctions {
  return { metabolism: 0.5, fertility: 0.5, lifespan: 0.5, parentalCare: 0.4, immunity: 0.5, senses: 0.5, thermoregulation: 0.5 };
}

// Reasoning is its own scale, wider than the old 0..1 intelligence:
// 0 = purely irrational/instinctive, ~0.7 = the threshold of RATIONAL
// (plans, remembers places, cooperates, teaches), 2 = sapient (tools,
// shelters, stored food, complex communication). `intelligence` stays as
// min(1, reasoning) for the older formulas.
export function reasoningTier(reasoning: number): string {
  if (reasoning < 0.2) return "Irracional — só instinto";
  if (reasoning < 0.45) return "Irracional, mas esperto";
  if (reasoning < 0.7) return "Quase racional — aprende por tentativa";
  if (reasoning < 1.15) return "Racional — planeja e lembra";
  if (reasoning < 1.6) return "Muito racional — coopera e ensina";
  return "Sapiente — ferramentas, abrigos e cultura";
}
export function isRational(g: { reasoning: number }): boolean { return g.reasoning >= 0.7; }

// ---------------------------------------------------------------- rotina / relógio biológico
// WHEN the animal is active and when it sleeps — its daily routine, in
// local solar hours (6h = amanhecer, 12h = meio-dia, 18h = entardecer,
// 0h = meia-noite). Diurno lives by day and sleeps at night; noturno
// wakes at dusk and sleeps through the day; crepuscular is active in
// the two twilights (amanhecer e entardecer) and rests in between;
// catemeral alternates activity and rest in blocks day and night, like
// many real animals. The player programmes pattern + hours in the
// editor (categoria Rotina); the surface runs it for real — a nocturnal
// species sleeps (deitado, olhos fechados) all day and only hunts,
// courts and wanders at night, and vice-versa. Legacy genomes saved
// before the routine existed carry startHour -1 and derive their
// rhythm from the night vision they already had, so a species that was
// already "mais ativa durante a noite" wakes up noturna, not diurna.
export type ActivityPattern = "diurno" | "noturno" | "crepuscular" | "catemeral";
export interface ActivitySchedule {
  pattern: ActivityPattern;
  startHour: number; // 0..23 — hour activity begins (crepuscular: amanhecer)
  endHour: number;   // 0..23 — hour activity ends (crepuscular: entardecer)
}
export const ACTIVITY_LABEL: Record<ActivityPattern, string> = {
  diurno: "Diurno — ativo de dia, dorme à noite",
  noturno: "Noturno — ativo à noite, dorme de dia",
  crepuscular: "Crepuscular — ativo no amanhecer e no entardecer",
  catemeral: "Dia e noite — alterna atividade e descanso em blocos",
};
export const ACTIVITY_PRESET: Record<ActivityPattern, ActivitySchedule> = {
  diurno: { pattern: "diurno", startHour: 6, endHour: 18 },
  noturno: { pattern: "noturno", startHour: 18, endHour: 6 },
  crepuscular: { pattern: "crepuscular", startHour: 6, endHour: 18 },
  catemeral: { pattern: "catemeral", startHour: 6, endHour: 18 },
};
export function defaultActivitySchedule(nightVision = 0.3): ActivitySchedule {
  if (nightVision > 0.65) return { ...ACTIVITY_PRESET.noturno };
  if (nightVision > 0.45) return { ...ACTIVITY_PRESET.crepuscular };
  return { ...ACTIVITY_PRESET.diurno };
}
export function normalizeActivitySchedule(
  src: Partial<ActivitySchedule> | null | undefined, nightVision = 0.3,
): ActivitySchedule {
  const pattern: ActivityPattern =
    src?.pattern === "noturno" || src?.pattern === "crepuscular" || src?.pattern === "catemeral"
      ? src.pattern : "diurno";
  const start = Number(src?.startHour), end = Number(src?.endHour);
  // Sentinel -1 / missing = saved before the routine existed: derive the
  // whole rhythm from night vision instead of forcing everyone diurnal.
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end < 0) {
    return defaultActivitySchedule(nightVision);
  }
  const hour = (v: number) => ((Math.round(v) % 24) + 24) % 24;
  return { pattern, startHour: hour(start), endHour: hour(end) };
}
export function formatHour(h: number): string {
  const hour = ((Math.floor(h) % 24) + 24) % 24;
  const min = Math.floor((((h % 24) + 24) % 24 - hour) * 60);
  return min > 0 ? `${hour}h${String(min).padStart(2, "0")}` : `${hour}h`;
}
// How awake/active the species is at a local solar hour: 1 = fully in
// its active period, 0 = deep in its sleep period, smooth ~1h ramps at
// the edges (waking up / getting sleepy) instead of a hard switch.
export function activityLevelAt(schedule: ActivitySchedule, hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const { pattern, startHour: start, endHour: end } = schedule;
  if (pattern === "catemeral") {
    // Blocks of ~3h awake / ~3h rest, around the clock.
    return 0.55 + 0.45 * Math.sin((h / 6) * Math.PI * 2 + 1.2);
  }
  if (pattern === "crepuscular") {
    // Two twilight peaks, centred just after amanhecer / entardecer.
    const peak = (centre: number) => {
      const d = Math.min(Math.abs(h - centre), 24 - Math.abs(h - centre));
      return Math.exp(-(d * d) / (2 * 1.7 * 1.7));
    };
    return Math.min(1, 0.08 + peak(start + 0.5) + peak(end - 0.5));
  }
  // Diurno/noturno: one active window, possibly wrapping past midnight.
  const span = ((end - start) % 24 + 24) % 24 || 12;
  const since = ((h - start) % 24 + 24) % 24;
  if (since < span) {
    // Ramp up in the first hour, down in the last.
    return Math.min(1, 0.25 + Math.min(since, span - since) * 0.9);
  }
  const sinceEnd = since - span;
  return Math.max(0, 0.3 - Math.min(sinceEnd, 24 - span - sinceEnd) * 0.35);
}
export function activityLabel(schedule: ActivitySchedule): string {
  const { pattern, startHour: start, endHour: end } = schedule;
  switch (pattern) {
    case "diurno": return `diurno — ativo das ${formatHour(start)} às ${formatHour(end)}, dorme à noite`;
    case "noturno": return `noturno — ativo das ${formatHour(start)} às ${formatHour(end)}, dorme de dia`;
    case "crepuscular": return `crepuscular — ativo no amanhecer (perto das ${formatHour(start)}) e no entardecer (perto das ${formatHour(end)}), descansa no meio do dia e da noite`;
    case "catemeral": return "ativo de dia e de noite, alternando blocos de atividade e descanso";
  }
}
// A varied rhythm for a newborn species, biased by its night vision:
// good night eyes usually come with a nocturnal life, poor ones with a
// diurnal life — a tendency, never a uniform.
export function randomActivitySchedule(rng: () => number, nightVision: number): ActivitySchedule {
  const roll = rng();
  const pattern: ActivityPattern = nightVision > 0.65
    ? (roll < 0.62 ? "noturno" : roll < 0.82 ? "crepuscular" : roll < 0.93 ? "catemeral" : "diurno")
    : nightVision > 0.45
      ? (roll < 0.34 ? "crepuscular" : roll < 0.58 ? "noturno" : roll < 0.8 ? "diurno" : "catemeral")
      : (roll < 0.66 ? "diurno" : roll < 0.84 ? "crepuscular" : roll < 0.94 ? "catemeral" : "noturno");
  const base = ACTIVITY_PRESET[pattern];
  const jitter = () => Math.round((rng() - 0.5) * 3);
  return normalizeActivitySchedule({
    pattern,
    startHour: base.startHour + jitter(),
    endHour: base.endHour + jitter(),
  }, nightVision);
}

// ---------------------------------------------------------------- migration routes
// A programmed migration route for animals that FLY (wings) or SWIM
// (fins / aquatic or amphibious habitat). The player programmes it from
// OUTSIDE the planet, on the orbital globe: the route starts at the
// area where the species' specimens concentrate most (its home climate
// region + home longitude sector, in its own medium — see
// speciesConcentration) and the player drops points on the globe, or
// draws a line across it, that the species then follows point by point
// to the destination. A species can have MORE THAN ONE drawn route
// (different groups take different routes), and each route is either
// ida e volta (goes, resides, and returns along the same line) or só
// ida (goes and settles at the destination). The surface view flies /
// swims the drawn line for real, with feeding/resting stops on the
// way, and the population engine lets the species use the food of
// every zone the line crosses. `stops`/`mode` are the older zone-list
// route, kept working for species saved before drawn routes existed;
// once a route is drawn, `stops` is derived from the line's zones.
export type MigrationMode = "ida-volta" | "circular" | "sazonal";
// O motivo/necessidade da rota, escolhido na categoria Rota do editor:
// quando essa necessidade aparece, a espécie parte sozinha, cumpre o
// motivo no destino e só então volta (ida e volta) ou fica (só ida).
export type MigrationTrigger = "estacao" | "clima" | "fome" | "sede" | "reproducao";
// Fase viva de uma migração em andamento, para a ficha/lista/HUD
// mostrarem o estado real: indo, no destino cumprindo o motivo,
// voltando — ou já fixado no destino de uma rota só de ida.
export type MigrationPhase = "ida" | "destino" | "volta" | "fixado";
export interface SpeciesMigrationStatus {
  speciesId: number;
  phase: MigrationPhase;
  purpose: MigrationTrigger;
  label: string; // frase pronta: "Indo pela rota para se reproduzir no destino"
  count: number; // indivíduos no grupo (bando/cardume ou 1 se pouco sociável)
}
export interface RoutePoint {
  x: number; y: number; z: number; // unit direction on the planet sphere
  zone: ClimateZone;               // climate zone of that point, captured when placed
}
export interface MigrationRoute {
  id: string;
  name: string;
  roundTrip: boolean;      // true = ida e volta, false = só ida (settles at the destination)
  points: RoutePoint[];    // player-placed waypoints after the origin; the last is the destination
}
export interface MigrationPlan {
  enabled: boolean;
  mode: MigrationMode;
  stops: ClimateZone[]; // legacy ordered zone route, or zones derived from the drawn lines
  origin: RoutePoint | null; // concentration area the drawn routes depart from
  routes: MigrationRoute[];  // routes drawn on the globe (may include an empty one being edited)
  trigger: MigrationTrigger;
  restStops: boolean;   // pause to eat/drink/rest along the way
  group: boolean;       // travel in flock/school formation
}
export function defaultMigrationPlan(): MigrationPlan {
  return {
    enabled: false, mode: "ida-volta", stops: [], origin: null, routes: [],
    trigger: "estacao", restStops: true, group: true,
  };
}
// Routes that actually exist as a line (an empty route is one the
// player just created and has not placed points on yet).
export function drawnRoutes(plan: MigrationPlan): MigrationRoute[] {
  return (plan.routes ?? []).filter((r) => r.points.length >= 1);
}
export const ROUTE_COLORS = [0x2dd4bf, 0xffb454, 0xf472b6, 0x60a5fa] as const;
export const ROUTE_COLOR_CSS = ["#2dd4bf", "#ffb454", "#f472b6", "#60a5fa"] as const;
export function normalizeRoutePoint(p: unknown): RoutePoint | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Partial<RoutePoint>;
  const x = Number(o.x), y = Number(o.y), z = Number(o.z);
  const len = Math.hypot(x, y, z);
  if (!Number.isFinite(len) || len < 0.5) return null;
  const zone: ClimateZone = o.zone === "quente" || o.zone === "fria" ? o.zone : "meio";
  return { x: x / len, y: y / len, z: z / len, zone };
}
export function routePointAngle(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  return Math.acos(dot);
}
// Sampled unit directions along a drawn route (origin -> ... ->
// destination), following great circles between the placed points, so
// the line hugs the planet. Used to draw the tube on the globe.
export function routeLinePoints(
  origin: RoutePoint, route: MigrationRoute,
): { x: number; y: number; z: number }[] {
  const pts: { x: number; y: number; z: number }[] = [{ x: origin.x, y: origin.y, z: origin.z }];
  let from: { x: number; y: number; z: number } = origin;
  for (const to of route.points) {
    const angle = routePointAngle(from, to);
    const steps = Math.max(2, Math.ceil(angle / 0.045));
    const sin = Math.sin(angle);
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      if (sin < 1e-6) { pts.push({ x: to.x, y: to.y, z: to.z }); continue; }
      const wa = Math.sin((1 - f) * angle) / sin;
      const wb = Math.sin(f * angle) / sin;
      pts.push({
        x: from.x * wa + to.x * wb,
        y: from.y * wa + to.y * wb,
        z: from.z * wa + to.z * wb,
      });
    }
    from = to;
  }
  return pts;
}
// Angular distance from a place on the planet to a drawn route's line
// (origin included): how close that place is to the migration corridor.
// Measured to the great-circle arcs the player actually drew — the old
// chord approximation reported a place ON a long arc as far from the
// line, which also blurred the species' corridor on the surface.
export function distanceToRoute(
  dir: { x: number; y: number; z: number }, origin: RoutePoint, route: MigrationRoute,
): number {
  const chain: { x: number; y: number; z: number }[] = [origin, ...route.points];
  let best = Infinity;
  for (let i = 0; i + 1 < chain.length; i++) {
    const a = chain[i]!, b = chain[i + 1]!;
    const proj = projectOnRouteSegment(dir, a, b);
    const clamped = Math.max(0, Math.min(proj.segmentAngle, proj.progress));
    const onArc = slerpRoutePoint(a, b, proj.segmentAngle > 1e-9 ? clamped / proj.segmentAngle : 0);
    best = Math.min(best, routePointAngle(dir, onArc));
  }
  return best;
}
// ---- Navegação no corredor da rota desenhada -------------------------
// A linha que o player desenha no globo é uma sequência de arcos de
// círculo máximo entre os pontos (routeLinePoints). Para o animal
// andar SOBRE essa linha na superfície, não basta mirar no próximo
// ponto em linha reta no plano de caminhada: esse plano é longitude ×
// latitude, e uma reta nele vira uma curva bem longe do arco desenhado
// (principalmente longe do equador e em trechos longos). A navegação
// certa é perseguição pura no corredor: projeta o animal no arco do
// trecho atual, mira num ponto-guia um pouco à frente da projeção
// sobre o próprio arco, e só avança para o ponto seguinte quando
// chega perto do ponto atual. Longe da linha (depois de uma parada
// para comer/beber/dormir, por exemplo), o ponto-guia encurta e puxa
// o animal de volta para o corredor no mesmo trecho, sem pular ponto.
export interface RouteDir { x: number; y: number; z: number }
export function slerpRoutePoint(a: RouteDir, b: RouteDir, f: number): RouteDir {
  const angle = routePointAngle(a, b);
  const sin = Math.sin(angle);
  if (sin < 1e-9) return { x: b.x, y: b.y, z: b.z };
  const wa = Math.sin((1 - f) * angle) / sin;
  const wb = Math.sin(f * angle) / sin;
  return {
    x: a.x * wa + b.x * wb,
    y: a.y * wa + b.y * wb,
    z: a.z * wa + b.z * wb,
  };
}
// Comprimento acumulado (em radianos) da linha até cada ponto da
// cadeia [origem, ...pontos]: a "quilometragem" da rota.
export function routeChainArcLengths(chain: RouteDir[]): number[] {
  const arcs = [0];
  for (let i = 1; i < chain.length; i++) {
    arcs.push(arcs[i - 1]! + routePointAngle(chain[i - 1]!, chain[i]!));
  }
  return arcs;
}
// O ponto da linha desenhada numa dada quilometragem (radianos desde
// a origem), seguindo os arcos entre os pontos colocados.
export function routePointAtArc(chain: RouteDir[], arc: number): RouteDir {
  if (chain.length === 0) return { x: 1, y: 0, z: 0 };
  if (chain.length === 1) return { ...chain[0]! };
  const arcs = routeChainArcLengths(chain);
  const total = arcs[arcs.length - 1]!;
  const at = Math.max(0, Math.min(total, arc));
  let i = 1;
  while (i < arcs.length - 1 && arcs[i]! < at) i++;
  const segStart = arcs[i - 1]!;
  const segLen = Math.max(1e-9, arcs[i]! - segStart);
  return slerpRoutePoint(chain[i - 1]!, chain[i]!, (at - segStart) / segLen);
}
export interface RouteProjection {
  point: RouteDir;      // projeção do animal sobre o arco do trecho
  progress: number;     // radianos desde o início do trecho (pode passar do fim / ficar negativo)
  segmentAngle: number; // comprimento do trecho em radianos
  crossTrack: number;   // distância angular do animal até a linha do trecho
}
// Projeta uma posição no arco de círculo máximo a->b.
export function projectOnRouteSegment(pos: RouteDir, a: RouteDir, b: RouteDir): RouteProjection {
  const segmentAngle = routePointAngle(a, b);
  if (segmentAngle < 1e-9) {
    return { point: { ...a }, progress: 0, segmentAngle, crossTrack: routePointAngle(pos, a) };
  }
  // Normal do plano do arco; tirar a componente nessa direção projeta
  // a posição sobre o círculo máximo do trecho.
  let nx = a.y * b.z - a.z * b.y;
  let ny = a.z * b.x - a.x * b.z;
  let nz = a.x * b.y - a.y * b.x;
  const nLen = Math.hypot(nx, ny, nz) || 1;
  nx /= nLen; ny /= nLen; nz /= nLen;
  const dn = pos.x * nx + pos.y * ny + pos.z * nz;
  let px = pos.x - nx * dn, py = pos.y - ny * dn, pz = pos.z - nz * dn;
  const pLen = Math.hypot(px, py, pz);
  if (pLen < 1e-9) {
    // Animal exatamente sobre o polo do arco: qualquer ponto serve;
    // usa o início do trecho.
    return { point: { ...a }, progress: 0, segmentAngle, crossTrack: Math.PI / 2 };
  }
  px /= pLen; py /= pLen; pz /= pLen;
  // Ângulo assinado de a até a projeção, girando em volta da normal:
  // negativo = ainda antes do trecho, maior que o trecho = já passou.
  const cx = a.y * pz - a.z * py;
  const cy = a.z * px - a.x * pz;
  const cz = a.x * py - a.y * px;
  const progress = Math.atan2(
    cx * nx + cy * ny + cz * nz,
    a.x * px + a.y * py + a.z * pz,
  );
  const point = { x: px, y: py, z: pz };
  return { point, progress, segmentAngle, crossTrack: routePointAngle(pos, point) };
}
export interface RouteCorridorTarget {
  guide: RouteDir;          // ponto-guia sobre a linha, à frente da projeção
  guideArc: number;         // quilometragem do ponto-guia na linha
  arc: number;              // quilometragem da projeção do animal na linha
  crossTrack: number;       // distância angular até a linha do trecho atual
  distanceToWaypoint: number; // distância angular até o ponto-alvo atual
  progress: number;         // avanço no trecho atual (radianos desde o ponto anterior)
  segmentAngle: number;     // comprimento do trecho atual
  waypoint: number;         // índice do ponto-alvo na cadeia
}
// Ponto-guia do corredor para quem está indo ao ponto `waypoint` da
// cadeia na direção `direction` (1 = ida, -1 = volta pela mesma
// linha). O guia fica sobre o arco desenhado, um pouco à frente de
// onde o animal está projetado nele — mirar nele mantém o animal
// sobre a linha em vez de cortar caminho reto para o destino. Quanto
// mais longe da linha, mais curto o guia, para ele voltar ao corredor
// em vez de correr em paralelo a ele.
export function routeCorridorTarget(
  chain: RouteDir[], waypoint: number, direction: 1 | -1,
  pos: RouteDir, lookaheadAngle: number,
): RouteCorridorTarget {
  const wp = Math.max(0, Math.min(chain.length - 1, waypoint));
  const target = chain[wp]!;
  const arcs = routeChainArcLengths(chain);
  const prevIdx = wp - direction;
  if (prevIdx < 0 || prevIdx >= chain.length) {
    // Ponto-alvo é o começo da linha na ida (a origem): ainda é a
    // aproximação para entrar na linha, mira direto nela.
    return {
      guide: { ...target }, guideArc: arcs[wp] ?? 0, arc: arcs[wp] ?? 0,
      crossTrack: routePointAngle(pos, target),
      distanceToWaypoint: routePointAngle(pos, target),
      progress: 0, segmentAngle: 0, waypoint: wp,
    };
  }
  const from = chain[prevIdx]!;
  const proj = projectOnRouteSegment(pos, from, target);
  const seg = Math.max(1e-9, proj.segmentAngle);
  const clampedProgress = Math.max(0, Math.min(seg, proj.progress));
  const lookahead = Math.max(0.016, Math.min(lookaheadAngle, lookaheadAngle - proj.crossTrack * 0.65));
  const guideProgress = Math.max(0, Math.min(seg, proj.progress + lookahead));
  const guide = slerpRoutePoint(from, target, guideProgress / seg);
  // Quilometragem na linha (desde a origem), valha a ida ou a volta.
  const segArcStart = arcs[Math.min(prevIdx, wp)]!;
  const arc = direction === 1
    ? segArcStart + clampedProgress
    : segArcStart + (seg - clampedProgress);
  const guideArc = direction === 1
    ? segArcStart + guideProgress
    : segArcStart + (seg - guideProgress);
  return {
    guide, guideArc, arc,
    crossTrack: proj.crossTrack,
    distanceToWaypoint: routePointAngle(pos, target),
    progress: proj.progress, segmentAngle: proj.segmentAngle, waypoint: wp,
  };
}
export function migrationEligible(g: Pick<Genome, "kingdom" | "wings" | "fins" | "habitat">): boolean {
  return g.kingdom !== "planta" && (g.wings || g.habitat === "air" || g.habitat === "water" || (g.habitat === "amphibious" && g.fins > 0));
}
export const MIGRATION_MODE_LABEL: Record<MigrationMode, string> = {
  "ida-volta": "Ida e volta (vai até o fim da rota e retorna)",
  circular: "Circular (volta ao início e recomeça)",
  sazonal: "Sazonal (alterna entre a primeira e a última parada)",
};
export const MIGRATION_TRIGGER_LABEL: Record<MigrationTrigger, string> = {
  reproducao: "Se reproduzir no destino",
  fome: "Comer no destino",
  sede: "Beber no destino",
  clima: "Fugir do clima ruim da região",
  estacao: "Passar a estação no destino",
};
// O motivo em forma de ação, para as frases de estado da migração.
export const MIGRATION_PURPOSE_ACTION: Record<MigrationTrigger, string> = {
  reproducao: "se reproduzir",
  fome: "comer",
  sede: "beber",
  clima: "ficar no clima melhor",
  estacao: "passar a estação",
};
export function hasMigrationRoute(plan: MigrationPlan): boolean {
  return plan.enabled && (drawnRoutes(plan).length > 0 || plan.stops.length >= 2);
}
export const ZONE_LABEL: Record<ClimateZone, string> = {
  quente: "Zona quente", meio: "Zona do meio", fria: "Zona fria",
};
export function migrationRouteLabel(plan: MigrationPlan): string {
  const routes = drawnRoutes(plan);
  if (plan.enabled && routes.length > 0) {
    const parts = routes.map((r) => {
      const dest = r.points[r.points.length - 1]!;
      return `${r.name} (${r.roundTrip ? "ida e volta" : "só ida"}, destino na ${ZONE_LABEL[dest.zone].toLowerCase()})`;
    });
    return routes.length === 1
      ? `rota desenhada no globo: ${parts[0]}`
      : `${routes.length} rotas desenhadas no globo: ${parts.join("; ")}`;
  }
  if (!plan.enabled || plan.stops.length < 2) return "Sem rota de migração";
  return plan.stops.map((z) => ZONE_LABEL[z].replace("Zona ", "")).join(" → ");
}

// ---------------------------------------------------------------- prey menu
// The player can put specific living species on an animal's menu
// ("cardápio"): prey animals for a carnivore/omnivore, plant species for
// a herbivore. The species then specialises: it preferentially seeks,
// hunts and eats those beings — wherever they live or migrate to — and
// its familiarity with each one grows the more it succeeds (faster
// capture, better digestion), generation after generation. Menu prey
// that lives outside the predator's home zone only becomes reachable if
// the predator's migration route (or the prey's) brings them together.
export interface PreyFamiliarity { speciesId: number; level: number } // level 0..1
export function preyFamiliarityFor(g: Pick<Genome, "preyFamiliarity">, speciesId: number): number {
  return g.preyFamiliarity.find((f) => f.speciesId === speciesId)?.level ?? 0;
}

// ---------------------------------------------------------------- assets
// The asset catalogue every living model is assembled from. A species is
// NOT one fixed face/body recolored: its genome picks one asset from each
// list below (head shape, eyes, mouth, nose, ears, tail, feet, skin for
// animals; trunk, canopy, leaves, fruit, roots for plants; cell shape for
// microbes), evolution mutates those picks over time, and speciation
// deliberately changes several of them at once — so no two species end up
// with the same face or the same tree.
// 106 assets added on top of the original 69: 56 animal parts split by
// body plan (insetos, aracnídeos, mamíferos, répteis, aves, peixes) and
// 50 plant parts (arbustos, algas, corais, cactos, samambaias, musgos,
// cipós, fungos, carnívoras...). Every id below is a real 3D part in
// creature.ts, a tile in the editor, and a pick evolution can make.
export type HeadShape = "alongada" | "redonda" | "triangular" | "achatada" | "quadrada"
  | "cabeca-inseto" | "cabeca-aracnideo" | "cabeca-ave" | "cabeca-peixe" | "cabeca-martelo" | "cabeca-coruja";
export type EyeStyle = "redondos" | "verticais" | "grandes" | "pequenos" | "pedunculados" | "multiplos" | "laterais"
  | "compostos" | "ocelos" | "olhos-aranha" | "olhos-camaleao" | "olhos-telescopio" | "pupila-horizontal" | "olhos-anel";
export type MouthStyle = "focinho" | "bico" | "mandibula" | "tromba" | "boca-larga" | "sem-focinho"
  | "bico-curvo" | "bico-achatado" | "bico-gancho" | "queliceras" | "mandibulas-inseto" | "proboscide"
  | "lingua-bifurcada" | "dentes-serra" | "boca-sugadora";
export type NoseStyle = "discreto" | "focinho-escuro" | "narinas-grandes" | "chifre-nasal"
  | "focinho-umido" | "focinho-porco" | "narinas-tubo" | "placa-nasal" | "chifres-nariz";
export type EarStyle = "pontudas" | "redondas" | "longas" | "antenas" | "barbatanas" | "nenhumas"
  | "orelhas-morcego" | "orelhas-tufo" | "penas-ouvido" | "antenas-pluma" | "antenas-clava" | "antenas-longas" | "guelras";
export type TailStyle = "fina" | "grossa" | "fofa" | "segmentada" | "ponta-de-lanca" | "leme"
  | "cauda-penas-leque" | "cauda-penas-longa" | "cauda-preensil" | "cauda-anelada" | "abdomen-aracnideo"
  | "ferrao-escorpiao" | "nadadeira-vertical" | "nadadeira-horizontal" | "cauda-cerdas";
export type FootStyle = "patas" | "garras" | "cascos" | "pes-chatos"
  | "patas-ave" | "patas-membrana" | "patas-inseto" | "patas-aranha" | "patas-ventosa" | "cascos-fendidos";
export type SkinStyle = "lisa" | "escamosa" | "peluda" | "couraca"
  | "penas" | "escamas-peixe" | "carapaca-inseto" | "pelo-longo" | "placas-reptil" | "casco" | "pele-anelada";
export type TrunkStyle = "reto" | "torto" | "oco" | "grosso" | "fino" | "ramificado"
  | "caule-arbusto" | "caule-alga" | "tronco-coral" | "tronco-cacto" | "caule-bambu" | "tronco-anelado"
  | "caule-samambaia" | "caule-carnivora" | "cipo-rasteiro" | "tronco-musgo";
export type CanopyStyle = "redonda" | "conica" | "guarda-chuva" | "pendente" | "espiral" | "palmeira" | "cogumelo"
  | "copa-arbusto" | "copa-espinhosa" | "copa-samambaia" | "copa-cacto" | "leque-coral" | "ramos-coral"
  | "laminas-alga" | "copa-kelp" | "copa-carnivora" | "copa-musgo" | "flor-gigante" | "copa-cipo";
export type LeafStyle = "largas" | "agulhas" | "serrilhadas" | "redondas" | "lanceta"
  | "folhas-leque" | "folhas-samambaia" | "espinhos-cacto" | "folhas-carnivoras" | "laminas-onduladas"
  | "folhas-coral" | "folhas-musgo" | "folhas-coracao" | "folhas-agulha-longa" | "folhas-fita";
export type FruitStyle = "nenhum" | "frutos" | "flores" | "pinhas" | "esporos"
  | "bagas" | "vagens" | "flores-trombeta" | "flores-estrela" | "cogumelos" | "sementes-aladas"
  | "frutos-espinhosos" | "polipos-coral" | "esporos-pendentes" | "frutos-cacho";
export type RootStyle = "normais" | "expostas" | "tabulares" | "aereas"
  | "raizes-arbusto" | "rizoma" | "base-coral" | "fixador-alga" | "raizes-cacto" | "raizes-rasteiras"
  | "raizes-tuberosas" | "tapete-musgo";
export type CellStyle = "redonda" | "alongada" | "ameba" | "estrela" | "filamentosa";

export interface AssetDef<T extends string> { id: T; label: string }
export const HEAD_SHAPES: AssetDef<HeadShape>[] = [
  { id: "alongada", label: "Cabeça alongada" }, { id: "redonda", label: "Cabeça redonda" },
  { id: "triangular", label: "Cabeça triangular" }, { id: "achatada", label: "Cabeça achatada" },
  { id: "quadrada", label: "Cabeça quadrada" },
  { id: "cabeca-inseto", label: "Cabeça de inseto" }, { id: "cabeca-aracnideo", label: "Cabeça de aracnídeo" },
  { id: "cabeca-ave", label: "Cabeça de ave" }, { id: "cabeca-peixe", label: "Cabeça de peixe" },
  { id: "cabeca-martelo", label: "Cabeça martelo" }, { id: "cabeca-coruja", label: "Cabeça de coruja" },
];
export const EYE_STYLES: AssetDef<EyeStyle>[] = [
  { id: "redondos", label: "Olhos redondos" }, { id: "verticais", label: "Olhos de pupila vertical" },
  { id: "grandes", label: "Olhos enormes" }, { id: "pequenos", label: "Olhinhos pequenos" },
  { id: "pedunculados", label: "Olhos em pedúnculos" }, { id: "multiplos", label: "Vários olhos" },
  { id: "laterais", label: "Olhos laterais de presa" },
  { id: "compostos", label: "Olhos compostos de inseto" }, { id: "ocelos", label: "Ocelos (olhinhos no topo)" },
  { id: "olhos-aranha", label: "Oito olhos de aranha" }, { id: "olhos-camaleao", label: "Olhos de camaleão" },
  { id: "olhos-telescopio", label: "Olhos telescópicos" }, { id: "pupila-horizontal", label: "Pupila horizontal" },
  { id: "olhos-anel", label: "Olhos com anel dourado" },
];
export const MOUTH_STYLES: AssetDef<MouthStyle>[] = [
  { id: "focinho", label: "Focinho" }, { id: "bico", label: "Bico" },
  { id: "mandibula", label: "Mandíbula com dentes" }, { id: "tromba", label: "Tromba" },
  { id: "boca-larga", label: "Boca larga" }, { id: "sem-focinho", label: "Cara achatada, sem focinho" },
  { id: "bico-curvo", label: "Bico curvo" }, { id: "bico-achatado", label: "Bico achatado de pato" },
  { id: "bico-gancho", label: "Bico em gancho" }, { id: "queliceras", label: "Quelíceras de aranha" },
  { id: "mandibulas-inseto", label: "Mandíbulas de inseto" }, { id: "proboscide", label: "Probóscide enrolada" },
  { id: "lingua-bifurcada", label: "Língua bifurcada" }, { id: "dentes-serra", label: "Dentes em serra" },
  { id: "boca-sugadora", label: "Boca sugadora" },
];
export const NOSE_STYLES: AssetDef<NoseStyle>[] = [
  { id: "discreto", label: "Nariz discreto" }, { id: "focinho-escuro", label: "Ponta do focinho escura" },
  { id: "narinas-grandes", label: "Narinas grandes" }, { id: "chifre-nasal", label: "Chifre no nariz" },
  { id: "focinho-umido", label: "Focinho úmido de mamífero" }, { id: "focinho-porco", label: "Focinho de porco" },
  { id: "narinas-tubo", label: "Narinas em tubo" }, { id: "placa-nasal", label: "Placa nasal" },
  { id: "chifres-nariz", label: "Dois chifres no nariz" },
];
export const EAR_STYLES: AssetDef<EarStyle>[] = [
  { id: "pontudas", label: "Orelhas pontudas" }, { id: "redondas", label: "Orelhas redondas" },
  { id: "longas", label: "Orelhas longas caídas" }, { id: "antenas", label: "Antenas" },
  { id: "barbatanas", label: "Barbatanas na cabeça" }, { id: "nenhumas", label: "Sem orelhas" },
  { id: "orelhas-morcego", label: "Orelhas de morcego" }, { id: "orelhas-tufo", label: "Orelhas com tufo" },
  { id: "penas-ouvido", label: "Penas no ouvido" }, { id: "antenas-pluma", label: "Antenas em pluma" },
  { id: "antenas-clava", label: "Antenas com clava" }, { id: "antenas-longas", label: "Antenas bem longas" },
  { id: "guelras", label: "Guelras" },
];
export const TAIL_STYLES: AssetDef<TailStyle>[] = [
  { id: "fina", label: "Cauda fina" }, { id: "grossa", label: "Cauda grossa" },
  { id: "fofa", label: "Cauda fofa" }, { id: "segmentada", label: "Cauda segmentada" },
  { id: "ponta-de-lanca", label: "Cauda com ponta de lança" }, { id: "leme", label: "Cauda-leme de nadador" },
  { id: "cauda-penas-leque", label: "Cauda de penas em leque" }, { id: "cauda-penas-longa", label: "Cauda de penas longa" },
  { id: "cauda-preensil", label: "Cauda preênsil" }, { id: "cauda-anelada", label: "Cauda anelada" },
  { id: "abdomen-aracnideo", label: "Abdômen de aracnídeo" }, { id: "ferrao-escorpiao", label: "Ferrão de escorpião" },
  { id: "nadadeira-vertical", label: "Nadadeira caudal vertical" }, { id: "nadadeira-horizontal", label: "Nadadeira caudal horizontal" },
  { id: "cauda-cerdas", label: "Cauda com cerdas" },
];
export const FOOT_STYLES: AssetDef<FootStyle>[] = [
  { id: "patas", label: "Patas" }, { id: "garras", label: "Garras" },
  { id: "cascos", label: "Cascos" }, { id: "pes-chatos", label: "Pés chatos" },
  { id: "patas-ave", label: "Patas de ave" }, { id: "patas-membrana", label: "Patas com membrana" },
  { id: "patas-inseto", label: "Patas de inseto" }, { id: "patas-aranha", label: "Patas de aranha" },
  { id: "patas-ventosa", label: "Patas com ventosa" }, { id: "cascos-fendidos", label: "Cascos fendidos" },
];
export const SKIN_STYLES: AssetDef<SkinStyle>[] = [
  { id: "lisa", label: "Pele lisa" }, { id: "escamosa", label: "Pele escamosa" },
  { id: "peluda", label: "Pelagem" }, { id: "couraca", label: "Couraça nas costas" },
  { id: "penas", label: "Penas" }, { id: "escamas-peixe", label: "Escamas de peixe" },
  { id: "carapaca-inseto", label: "Carapaça de inseto" }, { id: "pelo-longo", label: "Pelo bem longo" },
  { id: "placas-reptil", label: "Placas de réptil" }, { id: "casco", label: "Casco" },
  { id: "pele-anelada", label: "Pele anelada" },
];
export const TRUNK_STYLES: AssetDef<TrunkStyle>[] = [
  { id: "reto", label: "Tronco reto" }, { id: "torto", label: "Tronco torto" },
  { id: "oco", label: "Tronco oco" }, { id: "grosso", label: "Tronco grosso (baobá)" },
  { id: "fino", label: "Tronco fino e alto" }, { id: "ramificado", label: "Tronco ramificado" },
  { id: "caule-arbusto", label: "Caules de arbusto" }, { id: "caule-alga", label: "Caule de alga" },
  { id: "tronco-coral", label: "Tronco de coral" }, { id: "tronco-cacto", label: "Tronco de cacto" },
  { id: "caule-bambu", label: "Caule de bambu" }, { id: "tronco-anelado", label: "Tronco anelado de palmeira" },
  { id: "caule-samambaia", label: "Caule de samambaia" }, { id: "caule-carnivora", label: "Caule de planta carnívora" },
  { id: "cipo-rasteiro", label: "Cipó rasteiro" }, { id: "tronco-musgo", label: "Tronco coberto de musgo" },
];
export const CANOPY_STYLES: AssetDef<CanopyStyle>[] = [
  { id: "redonda", label: "Copa redonda" }, { id: "conica", label: "Copa cônica (pinheiro)" },
  { id: "guarda-chuva", label: "Copa guarda-chuva (savana)" }, { id: "pendente", label: "Copa pendente (salgueiro)" },
  { id: "espiral", label: "Copa em espiral" }, { id: "palmeira", label: "Copa de palmeira" },
  { id: "cogumelo", label: "Copa de cogumelo" },
  { id: "copa-arbusto", label: "Copa de arbusto" }, { id: "copa-espinhosa", label: "Copa espinhosa" },
  { id: "copa-samambaia", label: "Copa de samambaia" }, { id: "copa-cacto", label: "Copa de cacto" },
  { id: "leque-coral", label: "Leque de coral" }, { id: "ramos-coral", label: "Ramos de coral" },
  { id: "laminas-alga", label: "Lâminas de alga" }, { id: "copa-kelp", label: "Copa de kelp" },
  { id: "copa-carnivora", label: "Copa de planta carnívora" }, { id: "copa-musgo", label: "Copa de musgo" },
  { id: "flor-gigante", label: "Flor gigante" }, { id: "copa-cipo", label: "Copa de cipós" },
];
export const LEAF_STYLES: AssetDef<LeafStyle>[] = [
  { id: "largas", label: "Folhas largas" }, { id: "agulhas", label: "Folhas em agulha" },
  { id: "serrilhadas", label: "Folhas serrilhadas" }, { id: "redondas", label: "Folhas redondas" },
  { id: "lanceta", label: "Folhas em lanceta" },
  { id: "folhas-leque", label: "Folhas em leque" }, { id: "folhas-samambaia", label: "Folhas de samambaia" },
  { id: "espinhos-cacto", label: "Espinhos de cacto" }, { id: "folhas-carnivoras", label: "Folhas carnívoras" },
  { id: "laminas-onduladas", label: "Lâminas onduladas de alga" }, { id: "folhas-coral", label: "Folhas de coral" },
  { id: "folhas-musgo", label: "Folhas de musgo" }, { id: "folhas-coracao", label: "Folhas em coração" },
  { id: "folhas-agulha-longa", label: "Agulhas bem longas" }, { id: "folhas-fita", label: "Folhas em fita" },
];
export const FRUIT_STYLES: AssetDef<FruitStyle>[] = [
  { id: "nenhum", label: "Sem frutos" }, { id: "frutos", label: "Frutos coloridos" },
  { id: "flores", label: "Flores" }, { id: "pinhas", label: "Pinhas" },
  { id: "esporos", label: "Bolsas de esporos" },
  { id: "bagas", label: "Bagas" }, { id: "vagens", label: "Vagens" },
  { id: "flores-trombeta", label: "Flores em trombeta" }, { id: "flores-estrela", label: "Flores em estrela" },
  { id: "cogumelos", label: "Cogumelos" }, { id: "sementes-aladas", label: "Sementes aladas" },
  { id: "frutos-espinhosos", label: "Frutos espinhosos" }, { id: "polipos-coral", label: "Pólipos de coral" },
  { id: "esporos-pendentes", label: "Esporos pendentes" }, { id: "frutos-cacho", label: "Frutos em cacho" },
];
export const ROOT_STYLES: AssetDef<RootStyle>[] = [
  { id: "normais", label: "Raízes normais" }, { id: "expostas", label: "Raízes expostas" },
  { id: "tabulares", label: "Raízes tabulares" }, { id: "aereas", label: "Raízes aéreas" },
  { id: "raizes-arbusto", label: "Raízes de arbusto" }, { id: "rizoma", label: "Rizoma" },
  { id: "base-coral", label: "Base de coral" }, { id: "fixador-alga", label: "Fixador de alga" },
  { id: "raizes-cacto", label: "Raízes de cacto" }, { id: "raizes-rasteiras", label: "Raízes rasteiras" },
  { id: "raizes-tuberosas", label: "Raízes tuberosas" }, { id: "tapete-musgo", label: "Tapete de musgo" },
];
export const CELL_STYLES: AssetDef<CellStyle>[] = [
  { id: "redonda", label: "Célula redonda" }, { id: "alongada", label: "Célula alongada" },
  { id: "ameba", label: "Célula ameba" }, { id: "estrela", label: "Célula em estrela" },
  { id: "filamentosa", label: "Célula filamentosa" },
];
export function assetLabel<T extends string>(list: AssetDef<T>[], id: T): string {
  return list.find((a) => a.id === id)?.label ?? id;
}

// Habitat-locked plant parts: coral and algae only grow in water;
// cactus/shrub/fern/moss/carnivore parts only on land or margins.
// sanitizeForHabitat enforces this, and the evolution pools below only
// offer parts that fit where the lineage already lives, so a mutation
// never teleports a cactus into the sea (or a coral onto dry land).
export const AQUATIC_PLANT_PARTS = new Set<string>([
  "caule-alga", "tronco-coral", "leque-coral", "ramos-coral", "laminas-alga", "copa-kelp",
  "laminas-onduladas", "folhas-coral", "polipos-coral", "base-coral", "fixador-alga",
]);
export const TERRESTRIAL_PLANT_PARTS = new Set<string>([
  "caule-arbusto", "tronco-cacto", "caule-bambu", "caule-samambaia", "caule-carnivora",
  "cipo-rasteiro", "tronco-musgo", "copa-arbusto", "copa-espinhosa", "copa-samambaia",
  "copa-cacto", "copa-carnivora", "copa-musgo", "copa-cipo", "espinhos-cacto",
  "folhas-carnivoras", "folhas-musgo", "cogumelos", "raizes-cacto", "tapete-musgo",
]);
export function plantPartsFitHabitat(g: Genome, habitat: Habitat): boolean {
  const parts = [g.trunkStyle, g.canopyStyle, g.leafStyle, g.fruitStyle, g.rootStyle];
  if (habitat === "water") return !parts.some((p) => TERRESTRIAL_PLANT_PARTS.has(p));
  return !parts.some((p) => AQUATIC_PLANT_PARTS.has(p));
}
function plantPool<T extends string>(list: AssetDef<T>[], habitat: Habitat): AssetDef<T>[] {
  const pool = list.filter((a) => habitat === "water"
    ? !TERRESTRIAL_PLANT_PARTS.has(a.id)
    : !AQUATIC_PLANT_PARTS.has(a.id));
  return pool.length > 0 ? pool : list;
}
export function pickPlantAsset<T extends string>(rng: () => number, list: AssetDef<T>[], habitat: Habitat): T {
  const pool = plantPool(list, habitat);
  return pool[Math.floor(rng() * pool.length)]!.id;
}

// ---------------------------------------------------------------- bioluminescence
// Light-producing organs the player can put on a species in the editor's
// Brilho category. The same genome field works for animals and plants;
// only the anatomy changes (photophores along a flank vs. glowing dots
// through a canopy, a lure on the head vs. lanterns hanging from the
// branches). Colour, strength, how many organs and how big they are are
// all editable, together with WHEN the light is on (only in darkness,
// always, pulsing, flashing, or as an alarm/courtship flare) and WHAT it
// is for. It is inherited, blends in hybrids, drifts with mutation and
// can appear in a nocturnal/aquatic lineage through evolution.
export type BioluminescenceStyle =
  | "nenhuma" | "pontos" | "faixas" | "lanternas" | "antenas"
  | "dorsal" | "barriga" | "cauda" | "rosto";
export type BioluminescenceMode = "noite" | "sempre" | "pulsante" | "piscante" | "alarme";
export type BioluminescenceFunction =
  | "comunicacao" | "reproducao" | "atrair" | "defesa" | "camuflagem";

export interface Bioluminescence {
  style: BioluminescenceStyle;
  hue: number; // 0..1 around the colour wheel
  intensity: number; // 0..1 — how strongly it shines in the dark
  density: number; // 0..1 — how many light organs
  size: number; // 0..1 — how big each organ is
  mode: BioluminescenceMode;
  purpose: BioluminescenceFunction;
}

export const BIOLUMINESCENCE_STYLES: {
  id: BioluminescenceStyle; label: string; plantLabel: string; hint: string; plantHint: string;
}[] = [
  { id: "nenhuma", label: "Sem brilho", plantLabel: "Sem brilho", hint: "Nenhuma estrutura luminosa: no escuro, ele some.", plantHint: "Nenhuma estrutura luminosa: no escuro, ela some." },
  { id: "pontos", label: "Pontos de luz (fotóforos)", plantLabel: "Pontos de luz na copa", hint: "Fileiras de pontinhos brilhantes pelos flancos e pelas costas, como um peixe das profundezas.", plantHint: "Pontinhos brilhantes espalhados pela copa e pelo tronco, como vagalumes presos nas folhas." },
  { id: "faixas", label: "Faixas luminosas", plantLabel: "Anéis luminosos no tronco", hint: "Linhas de luz contornando o corpo e correndo pelos lados.", plantHint: "Anéis de luz subindo pelo tronco (ou pela alga), um sobre o outro." },
  { id: "lanternas", label: "Lanternas penduradas", plantLabel: "Lanternas penduradas", hint: "Órgãos de luz pendurados em hastes, balançando ao redor do corpo e na frente da cabeça.", plantHint: "Lanterninhas penduradas nos galhos, balançando sobre quem passa embaixo." },
  { id: "antenas", label: "Antenas luminosas", plantLabel: "Gavinhas luminosas", hint: "Duas antenas com a ponta acesa, como um vaga-lume de desenho animado.", plantHint: "Gavinhas finas subindo da copa com a ponta acesa." },
  { id: "dorsal", label: "Costas luminosas", plantLabel: "Borda da copa luminosa", hint: "A fileira das costas acende: placas, espinhas, vela ou nós de luz ao longo da coluna.", plantHint: "A borda e o topo da copa acendem, desenhando a silhueta da árvore no escuro." },
  { id: "barriga", label: "Barriga luminosa", plantLabel: "Embaixo da copa luminoso", hint: "Contra-iluminação: a barriga brilha e apaga a silhueta vista de baixo, como lulas e peixes-lanterna.", plantHint: "A parte de baixo da copa brilha e ilumina o chão ao redor do tronco." },
  { id: "cauda", label: "Cauda luminosa", plantLabel: "Raízes luminosas", hint: "Anéis e uma ponta de luz na cauda — ótimo para distrair um caçador.", plantHint: "As raízes e a base do tronco brilham, marcando o caminho no escuro." },
  { id: "rosto", label: "Rosto luminoso", plantLabel: "Flores luminosas", hint: "Marcações acesas no rosto: testa, bochechas e contorno dos olhos.", plantHint: "Flores grandes que acendem na copa, chamando quem passa à noite." },
];

export const BIOLUMINESCENCE_MODES: { id: BioluminescenceMode; label: string; hint: string }[] = [
  { id: "noite", label: "Só no escuro", hint: "Apagado de dia; acende conforme a luz some, até brilhar forte na noite." },
  { id: "sempre", label: "Sempre aceso", hint: "Brilha de dia e de noite, sem apagar nunca." },
  { id: "pulsante", label: "Pulsante", hint: "O brilho sobe e desce devagar, como uma respiração de luz." },
  { id: "piscante", label: "Piscante", hint: "Pisca em sinais curtos, como um vaga-lume chamando outro." },
  { id: "alarme", label: "Alarme e cortejo", hint: "Fraquinho em repouso; dispara um clarão ao fugir, brigar ou cortejar." },
];

export const BIOLUMINESCENCE_FUNCTIONS: { id: BioluminescenceFunction; label: string; plantLabel: string; hint: string }[] = [
  { id: "comunicacao", label: "Comunicação", plantLabel: "Sinalizar presença", hint: "Conversar com os da mesma espécie no escuro, sem fazer barulho." },
  { id: "reproducao", label: "Atrair parceiro", plantLabel: "Atrair polinizadores", hint: "Brilhar mais forte no cortejo para chamar um parceiro." },
  { id: "atrair", label: "Atrair presa", plantLabel: "Atrair animais", hint: "A luz chama a presa para perto — uma isca viva." },
  { id: "defesa", label: "Assustar predador", plantLabel: "Assustar herbívoro", hint: "Um clarão de repente para espantar quem quer comer ele." },
  { id: "camuflagem", label: "Camuflagem", plantLabel: "Confundir no escuro", hint: "Apagar a própria silhueta contra a luz fraca do céu ou da água." },
];

export function defaultBioluminescence(): Bioluminescence {
  return {
    style: "nenhuma", hue: 0.48, intensity: 0.75, density: 0.55, size: 0.55,
    mode: "noite", purpose: "comunicacao",
  };
}

export function normalizeBioluminescence(
  input: Partial<Bioluminescence> | undefined | null,
): Bioluminescence {
  const src = input ?? {};
  const clamp01 = (v: unknown, fallback: number) =>
    Math.min(1, Math.max(0, typeof v === "number" && Number.isFinite(v) ? v : fallback));
  const styles: BioluminescenceStyle[] = ["nenhuma", "pontos", "faixas", "lanternas", "antenas", "dorsal", "barriga", "cauda", "rosto"];
  const modes: BioluminescenceMode[] = ["noite", "sempre", "pulsante", "piscante", "alarme"];
  const purposes: BioluminescenceFunction[] = ["comunicacao", "reproducao", "atrair", "defesa", "camuflagem"];
  return {
    style: styles.includes(src.style as BioluminescenceStyle) ? src.style as BioluminescenceStyle : "nenhuma",
    hue: ((typeof src.hue === "number" && Number.isFinite(src.hue) ? src.hue : 0.48) % 1 + 1) % 1,
    intensity: clamp01(src.intensity, 0.75),
    density: clamp01(src.density, 0.55),
    size: clamp01(src.size, 0.55),
    mode: modes.includes(src.mode as BioluminescenceMode) ? src.mode as BioluminescenceMode : "noite",
    purpose: purposes.includes(src.purpose as BioluminescenceFunction) ? src.purpose as BioluminescenceFunction : "comunicacao",
  };
}

export function hasBioluminescence(g: Pick<Genome, "bioluminescence">): boolean {
  return normalizeBioluminescence(g.bioluminescence).style !== "nenhuma";
}

export function bioluminescenceStyleLabel(g: Genome): string {
  const bio = normalizeBioluminescence(g.bioluminescence);
  const def = BIOLUMINESCENCE_STYLES.find((s) => s.id === bio.style);
  if (!def) return bio.style;
  return g.kingdom === "planta" ? def.plantLabel : def.label;
}

export function bioluminescenceLabel(g: Genome): string {
  const bio = normalizeBioluminescence(g.bioluminescence);
  if (bio.style === "nenhuma") return "sem estruturas bioluminescentes";
  const mode = BIOLUMINESCENCE_MODES.find((m) => m.id === bio.mode)?.label.toLowerCase() ?? bio.mode;
  const purposeDef = BIOLUMINESCENCE_FUNCTIONS.find((f) => f.id === bio.purpose);
  const purpose = (g.kingdom === "planta" ? purposeDef?.plantLabel : purposeDef?.label)?.toLowerCase() ?? bio.purpose;
  return `${bioluminescenceStyleLabel(g)} — brilho ${mode}, para ${purpose}`;
}

// How bright the organs are right now, 0 (apagado) .. ~1.4 (clarão).
// `darkness` is 0 in full day and 1 in full night (deep water counts as
// dark even at noon); `excitement` is 0 at rest and 1 while fleeing,
// fighting or courting. The editor's night preview, the surface animals
// and the glowing plants all read this same curve, so what the player
// tunes in the editor is what shines on the planet.
export function bioluminescenceLevel(
  g: Pick<Genome, "bioluminescence">,
  darkness: number,
  time: number,
  excitement = 0,
  seed = 0,
): number {
  const bio = normalizeBioluminescence(g.bioluminescence);
  if (bio.style === "nenhuma" || bio.intensity <= 0.01) return 0;
  const dark = Math.min(1, Math.max(0, darkness));
  const excite = Math.min(1, Math.max(0, excitement));
  const nightGate = 0.06 + Math.pow(dark, 1.35) * 0.94;
  let level: number;
  switch (bio.mode) {
    case "sempre":
      level = 0.42 + dark * 0.58;
      break;
    case "pulsante": {
      const pulse = 0.55 + 0.45 * Math.sin(time * 2.1 + seed * 6.28);
      level = nightGate * pulse;
      break;
    }
    case "piscante": {
      const phase = (time * 0.55 + seed) % 1;
      const flash = phase < 0.14 ? Math.sin((phase / 0.14) * Math.PI) : 0.04;
      level = nightGate * (0.12 + flash * 1.15);
      break;
    }
    case "alarme": {
      const flare = excite > 0.05
        ? excite * (0.75 + 0.45 * Math.sin(time * 9 + seed * 6.28))
        : 0;
      level = nightGate * (0.14 + flare);
      break;
    }
    default: // noite
      level = nightGate;
  }
  // Courtship, alarm and luring all burn brighter when the animal is
  // actually doing the thing the light evolved for.
  if (bio.purpose === "reproducao" || bio.purpose === "defesa" || bio.purpose === "atrair") {
    level *= 1 + excite * 0.45;
  }
  return Math.min(1.5, level * (0.25 + bio.intensity * 1.05));
}

// A wild species' light organs, when it has any: deep-water and nocturnal
// lineages glow far more often than diurnal land ones, and the style
// follows the medium (lanterns and belly-light in the water, dorsal
// rows and tail tips on land, hanging lanterns in a canopy).
export function randomBioluminescence(
  rng: () => number,
  habitat: Habitat,
  kingdom: Kingdom,
  nightVision = 0.3,
): Bioluminescence {
  const chance = kingdom === "planta"
    ? habitat === "water" ? 0.42 : habitat === "amphibious" ? 0.26 : 0.16
    : habitat === "water" ? 0.5
      : habitat === "amphibious" ? 0.3
        : habitat === "air" ? 0.18
          : 0.14 + nightVision * 0.2;
  if (rng() >= chance) return defaultBioluminescence();
  const pool: BioluminescenceStyle[] = kingdom === "planta"
    ? ["pontos", "lanternas", "faixas", "rosto", "barriga", "antenas"]
    : habitat === "water"
      ? ["lanternas", "faixas", "pontos", "barriga", "antenas", "cauda"]
      : habitat === "air"
        ? ["pontos", "faixas", "dorsal", "cauda"]
        : ["pontos", "dorsal", "cauda", "antenas", "rosto", "lanternas"];
  const modes: BioluminescenceMode[] = ["noite", "noite", "pulsante", "piscante", "alarme", "sempre"];
  const purposes: BioluminescenceFunction[] = kingdom === "planta"
    ? ["atrair", "reproducao", "comunicacao", "defesa"]
    : ["comunicacao", "reproducao", "defesa", "atrair", "camuflagem"];
  return {
    style: pool[Math.floor(rng() * pool.length)]!,
    // Real bioluminescence lives in the blue-green; alien worlds get the
    // occasional violet, pink or amber lineage too.
    hue: rng() < 0.72 ? 0.38 + rng() * 0.22 : rng(),
    intensity: 0.45 + rng() * 0.55,
    density: 0.3 + rng() * 0.7,
    size: 0.3 + rng() * 0.7,
    mode: modes[Math.floor(rng() * modes.length)]!,
    purpose: purposes[Math.floor(rng() * purposes.length)]!,
  };
}

// ---------------------------------------------------------------- diet plan
// The PROGRAMMED diet, decided by the player in the editor's Dieta
// category — not just "herbivore/carnivore", but exactly WHAT it eats:
// which animal species it hunts (preyMenu, above), which plant species
// and WHICH PART of that plant (the fruit of that tree, its leaves, its
// roots…), which generic plant parts it looks for when no exact species
// is chosen, which kinds of prey, and which plankton a filter feeder
// filters. `mode` says how strictly it follows the menu: "livre" eats
// what the region offers, "preferencia" seeks the menu first and only
// takes something else when the menu is not around, "restrita" ONLY
// eats what is programmed (and goes hungry if it cannot find it).
export type DietMode = "livre" | "preferencia" | "restrita";
export type PlantFoodPart =
  | "qualquer" | "frutos" | "flores" | "folhas" | "brotos" | "sementes"
  | "pinhas" | "esporos" | "raizes" | "casca" | "seiva" | "capim" | "algas";
export type GenericPlantFoodPart = Exclude<PlantFoodPart, "qualquer">;
export interface PlantFoodChoice { speciesId: number; part: PlantFoodPart }
export type PreyKind = "terrestres" | "aquaticos" | "voadores" | "anfibios" | "carcacas";
export type FilterFood = "fitoplancton" | "zooplancton" | "algas-microscopicas" | "detritos";
export interface DietPlan {
  mode: DietMode;
  plantFoods: PlantFoodChoice[]; // exact: this part of this plant species
  plantParts: GenericPlantFoodPart[]; // generic: these parts of any plant
  preyKinds: PreyKind[]; // generic prey kinds (exact prey lives in preyMenu)
  filterFoods: FilterFood[]; // what a filter feeder filters
}
export const DIET_MODE_LABEL: Record<DietMode, string> = {
  livre: "Come o que encontrar",
  preferencia: "Prefere o cardápio",
  restrita: "Só come o cardápio",
};
export const PLANT_FOOD_PARTS: { id: GenericPlantFoodPart; label: string; hint: string }[] = [
  { id: "frutos", label: "Frutos", hint: "os frutos das árvores" },
  { id: "flores", label: "Flores", hint: "flores e néctar" },
  { id: "folhas", label: "Folhas", hint: "folhas da copa" },
  { id: "brotos", label: "Brotos", hint: "brotos novos e pontas tenras" },
  { id: "sementes", label: "Sementes", hint: "sementes caídas e nozes" },
  { id: "pinhas", label: "Pinhas", hint: "pinhas das coníferas" },
  { id: "esporos", label: "Esporos", hint: "bolsas de esporos" },
  { id: "raizes", label: "Raízes", hint: "raízes e tubérculos que ele cava" },
  { id: "casca", label: "Casca", hint: "casca do tronco" },
  { id: "seiva", label: "Seiva", hint: "seiva que ele lambe do tronco" },
  { id: "capim", label: "Capim", hint: "capim e pasto do chão" },
  { id: "algas", label: "Algas", hint: "algas e plantas da água" },
];
export const PREY_KINDS: { id: PreyKind; label: string }[] = [
  { id: "terrestres", label: "Animais terrestres" },
  { id: "aquaticos", label: "Animais aquáticos" },
  { id: "voadores", label: "Animais voadores" },
  { id: "anfibios", label: "Anfíbios" },
  { id: "carcacas", label: "Carcaças (necrófago)" },
];
export const FILTER_FOODS: { id: FilterFood; label: string }[] = [
  { id: "fitoplancton", label: "Fitoplâncton (plâncton vegetal)" },
  { id: "zooplancton", label: "Zooplâncton (plâncton animal)" },
  { id: "algas-microscopicas", label: "Algas microscópicas" },
  { id: "detritos", label: "Detritos e partículas orgânicas" },
];
export function defaultDietPlan(): DietPlan {
  return { mode: "preferencia", plantFoods: [], plantParts: [], preyKinds: [], filterFoods: [] };
}
export function cloneDietPlan(plan: DietPlan | undefined | null): DietPlan {
  const p = normalizeDietPlan(plan);
  return {
    mode: p.mode,
    plantFoods: p.plantFoods.map((f) => ({ ...f })),
    plantParts: [...p.plantParts],
    preyKinds: [...p.preyKinds],
    filterFoods: [...p.filterFoods],
  };
}
export function normalizeDietPlan(input: Partial<DietPlan> | undefined | null): DietPlan {
  const src = input ?? {};
  const validParts = new Set<string>(["qualquer", ...PLANT_FOOD_PARTS.map((p) => p.id)]);
  const seen = new Set<string>();
  const plantFoods = (Array.isArray(src.plantFoods) ? src.plantFoods : [])
    .filter((f) => f && Number.isInteger(f.speciesId) && f.speciesId > 0 && validParts.has(f.part))
    .filter((f) => {
      const key = `${f.speciesId}:${f.part}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 24)
    .map((f) => ({ speciesId: f.speciesId, part: f.part }));
  const pickList = <T extends string>(value: unknown, valid: readonly T[], max: number): T[] =>
    [...new Set((Array.isArray(value) ? value : []).filter((v): v is T => valid.includes(v as T)))].slice(0, max);
  return {
    mode: src.mode === "livre" || src.mode === "restrita" ? src.mode : "preferencia",
    plantFoods,
    plantParts: pickList(src.plantParts, PLANT_FOOD_PARTS.map((p) => p.id), 12),
    preyKinds: pickList(src.preyKinds, PREY_KINDS.map((p) => p.id), 5),
    filterFoods: pickList(src.filterFoods, FILTER_FOODS.map((p) => p.id), 4),
  };
}
// Which edible parts a given plant species actually offers, from its own
// body: a fruiting tree offers its fruit, a flowering one its flowers, a
// conifer its cones — plus leaves, shoots, seeds, roots, bark and sap.
export function plantFoodPartsFor(g: Pick<Genome, "fruitStyle" | "habitat">): PlantFoodPart[] {
  if (g.habitat === "water") return ["algas", "folhas", "brotos", "esporos", "raizes"];
  const parts: PlantFoodPart[] = [];
  if (["frutos", "bagas", "frutos-cacho", "frutos-espinhosos"].includes(g.fruitStyle)) parts.push("frutos");
  if (["flores", "flores-trombeta", "flores-estrela"].includes(g.fruitStyle)) parts.push("flores");
  if (g.fruitStyle === "pinhas") parts.push("pinhas");
  if (["esporos", "esporos-pendentes", "cogumelos"].includes(g.fruitStyle)) parts.push("esporos");
  if (["vagens", "sementes-aladas"].includes(g.fruitStyle)) parts.push("sementes");
  parts.push("folhas", "brotos", "sementes", "raizes", "casca", "seiva");
  return parts;
}
export function plantFoodPartLabel(part: PlantFoodPart): string {
  if (part === "qualquer") return "qualquer parte";
  return PLANT_FOOD_PARTS.find((p) => p.id === part)?.label.toLowerCase() ?? part;
}
// "frutos de X" / "folhas de X" — the exact meal, for labels everywhere.
export function plantFoodLabel(part: PlantFoodPart, speciesName?: string | null): string {
  const what = part === "qualquer" ? "a planta" : plantFoodPartLabel(part);
  return speciesName ? `${what} de ${speciesName}` : what;
}
// Every programmed choice of this genome as readable lines (exact animal
// prey, exact plant part of exact plant, generic parts/kinds/plankton),
// for the editor summary and the biology sheet.
export function programmedDietLines(
  g: Pick<Genome, "diet" | "dietPlan" | "preyMenu">,
  allSpecies: SpeciesData[] = [],
): string[] {
  const plan = normalizeDietPlan(g.dietPlan);
  const byId = new Map(allSpecies.map((s) => [s.id, s]));
  const lines: string[] = [];
  const plantIdsWithParts = new Set(plan.plantFoods.map((f) => f.speciesId));
  if (g.diet === "carnivore" || g.diet === "omnivore") {
    for (const id of g.preyMenu) {
      const sp = byId.get(id);
      if (sp && sp.genome.kingdom === "planta") continue;
      if (!sp && plantIdsWithParts.has(id)) continue;
      lines.push(sp ? `caça e come ${sp.name}` : "caça e come uma espécie do cardápio");
    }
    for (const kind of plan.preyKinds) {
      lines.push(PREY_KINDS.find((p) => p.id === kind)?.label.toLowerCase() ?? kind);
    }
  }
  if (g.diet === "herbivore" || g.diet === "omnivore") {
    for (const choice of plan.plantFoods) {
      const sp = byId.get(choice.speciesId);
      lines.push(`come ${plantFoodLabel(choice.part, sp?.name ?? "uma planta do cardápio")}`);
    }
    // Legacy menu plants (chosen before parts existed): whole plant.
    for (const id of g.preyMenu) {
      const sp = byId.get(id);
      if (sp?.genome.kingdom === "planta" && !plantIdsWithParts.has(id)) {
        lines.push(`come qualquer parte de ${sp.name}`);
      }
    }
    for (const part of plan.plantParts) {
      lines.push(`come ${PLANT_FOOD_PARTS.find((p) => p.id === part)?.hint ?? part}`);
    }
  }
  if (g.diet === "filter") {
    for (const food of plan.filterFoods) {
      lines.push(`filtra ${FILTER_FOODS.find((p) => p.id === food)?.label.toLowerCase() ?? food}`);
    }
  }
  return lines;
}
// Does this animal have anything programmed for the diet it actually has?
export function hasProgrammedDiet(g: Pick<Genome, "diet" | "dietPlan" | "preyMenu">): boolean {
  const plan = normalizeDietPlan(g.dietPlan);
  if (g.diet === "filter") return plan.filterFoods.length > 0;
  if (g.diet === "herbivore") {
    return plan.plantFoods.length > 0 || plan.plantParts.length > 0 || g.preyMenu.length > 0;
  }
  if (g.diet === "carnivore") return g.preyMenu.length > 0 || plan.preyKinds.length > 0;
  if (g.diet === "omnivore") {
    return g.preyMenu.length > 0 || plan.plantFoods.length > 0
      || plan.plantParts.length > 0 || plan.preyKinds.length > 0;
  }
  return false;
}

// --- Spine moulding (Spore-style skeleton editor) -------------------------
// The spine is a chain of vertebrae; each one carries its own vertical
// offset. There is NO ceiling on it: dragging a vertebra up keeps
// raising it for as long as the player keeps dragging (the offsets used
// to be clamped to -1..1, so the front of the spine hit an invisible
// roof and the animal could never stand fully up — that clamp is gone
// from the drag, the 2D strip, the tilt, the genome and the save).
// Dragging a vertebra moves it (and, with falloff, its neighbours), so
// two creatures with the same posture can still have completely
// different backs: humped, sagging, S-curved, high-shouldered, or
// reared up past vertical. The offsets live in the genome, are saved
// with the species, and drift a little with mutation/speciation.
//
// The spine is the backbone EVERYTHING hangs from (see creature.ts): ribs,
// dorsal plates/spikes/sail, skin, wings and fins sit on it, the hips and
// shoulders attach to it, and the neck, head and tail continue from its
// two ends. Sculpting is therefore never decoration. And the ramp of the
// sculpt itself is a posture: raise the front vertebrae (and drop the
// rear ones) and the whole torso rears up around the hips — a little is a
// high-shouldered quadruped, more is a theropod lean, more still is a
// biped standing on its hind legs with the front legs lifted off the
// ground as arms, and past that it keeps leaning back as far as the
// player sculpted. Lower the front again and it comes back down on all
// fours. The posture buttons are just shortcuts for the same tilt.
function resampleOffsets(offsets: number[] | undefined, n: number): number[] {
  const src = Array.isArray(offsets) ? offsets : [];
  const clean = (v: number) => (Number.isFinite(v) ? v : 0);
  if (src.length === n) return src.map(clean);
  // Resample the old moulded shape onto the new count, so adding or
  // removing a vertebra keeps the back the player sculpted.
  return Array.from({ length: n }, (_, i) => {
    if (src.length === 0) return 0;
    const pos = n === 1 ? 0 : (i / (n - 1)) * (src.length - 1);
    const lo = Math.floor(pos), hi = Math.min(src.length - 1, lo + 1);
    return clean((src[lo] ?? 0) + ((src[hi] ?? 0) - (src[lo] ?? 0)) * (pos - lo));
  });
}

export function normalizeSpineOffsets(offsets: number[] | undefined, segments: number): number[] {
  const n = Math.max(3, Math.min(12, Math.round(segments || 7)));
  return resampleOffsets(offsets, n); // values themselves: unclamped, no ceiling
}

export function spineOffsetAt(g: Genome, i: number, rings: number): number {
  const offs = normalizeSpineOffsets(g.spineOffsets, rings);
  return offs[Math.max(0, Math.min(rings - 1, i))] ?? 0;
}

// A smooth random moulding: a couple of sine humps, so wild species do
// not all share the same straight back.
export function randomSpineOffsets(rng: () => number, segments: number): number[] {
  const n = Math.max(3, Math.min(12, Math.round(segments)));
  const a1 = (rng() - 0.5) * 1.35, a2 = (rng() - 0.5) * 0.8;
  const p1 = rng() * Math.PI * 2, p2 = rng() * Math.PI * 2;
  return Array.from({ length: n }, (_, i) => {
    const t = n === 1 ? 0 : i / (n - 1);
    return Math.sin(t * Math.PI) * a1 + Math.sin(t * Math.PI * 2 + p2) * a2 * Math.sin(t * Math.PI) + Math.sin(p1) * 0.05;
  });
}

// How far the sculpted ramp of the spine rears the torso up, in radians
// around the hips: front vertebrae high + rear vertebrae low = standing
// up. Only land/amphibious animals rear up this way (a swimmer's or
// flier's spine moulding shapes its back, it does not stand it up).
// The first stretch matches the old mapping (so saved species keep
// their stance); past the point where it used to saturate, the tilt
// keeps growing with the ramp instead of stopping — raise the spine
// more, stand up more, without a cap.
export function spineLiftTilt(g: Genome): number {
  if (g.kingdom === "planta" || g.habitat === "water" || g.habitat === "air") return 0;
  const offs = normalizeSpineOffsets(g.spineOffsets, g.spineSegments);
  const rear = ((offs[0] ?? 0) + (offs[1] ?? offs[0] ?? 0)) / 2;
  const front = ((offs[offs.length - 1] ?? 0) + (offs[offs.length - 2] ?? offs[offs.length - 1] ?? 0)) / 2;
  const ramp = front - rear;
  if (ramp <= 0.18) return 0;
  const t = (ramp - 0.18) / 0.85;
  return t <= 1 ? t * 1.05 : 1.05 + (t - 1) * 0.47;
}

// The torso tilt the model is actually built with: whichever stands the
// animal up more, the posture pick or the spine the player sculpted.
export function effectiveTilt(g: Genome): number {
  const base = g.posture === "biped" ? 1.0 : g.posture === "theropod" ? 0.52 : 0;
  return Math.max(base, spineLiftTilt(g));
}

// The posture the animal visibly has, sculpted spine included — this is
// what the editor tiles and the biology sheet report, so a quadruped
// whose spine was lifted into a biped reads as a biped everywhere.
export function effectivePosture(g: Genome): Genome["posture"] {
  const tilt = effectiveTilt(g);
  return tilt > 0.68 ? "biped" : tilt > 0.32 ? "theropod" : "horizontal";
}

export function spineShapeLabel(g: Genome): string {
  const offs = normalizeSpineOffsets(g.spineOffsets, g.spineSegments);
  const mid = offs[Math.floor(offs.length / 2)] ?? 0;
  const front = offs[offs.length - 1] ?? 0;
  const rear = offs[0] ?? 0;
  const spread = Math.max(...offs) - Math.min(...offs);
  const lift = spineLiftTilt(g);
  if (lift > 1.62 && g.posture === "horizontal") return "coluna levantada além da vertical, corpo inclinado para trás na escultura";
  if (lift > 0.68 && g.posture === "horizontal") return "coluna levantada na escultura, corpo ereto sobre as pernas traseiras";
  if (lift > 0.32 && g.posture === "horizontal") return "coluna levantada na escultura, corpo inclinado sobre as pernas traseiras";
  if (mid > 0.32 && spread < 1.05) return "costas arqueadas, com corcova no meio da coluna";
  if (mid < -0.32 && spread < 1.05) return "coluna caída no meio, barriga baixa";
  if (spread > 0.85) return "coluna bem ondulada, moldada vértebra a vértebra";
  if (front - rear > 0.35) return "ombros altos, coluna subindo até a cabeça";
  if (rear - front > 0.35) return "quadril alto, coluna descendo até os ombros";
  if (g.spineCurve > 0.25) return "coluna arqueada para cima";
  if (g.spineCurve < -0.25) return "coluna caída";
  return "coluna quase reta";
}

// --- The rest of the bones ------------------------------------------------
// Every other bone gets the SAME treatment as a vertebra: drag it and it
// MOVES to a new position, with the flesh following — it does not grow
// or shrink anything. (Dragging the skull/knee/elbow used to change
// neckLen/legLen/armLen, i.e. resize the part; that is exactly what the
// player said not to do. Size lives in the sliders of the other
// categories; skeleton mode only repositions joints.)
//
// Each joint carries a [up, forward] offset in the same unbounded units
// as the spine offsets, mirrored left/right (a species is symmetric),
// with leg joints kept per leg pair (rear pair first) so the front
// knees can sit somewhere different from the hind knees. The tail is a
// chain of vertebrae like the spine, one vertical offset per segment
// (index 0 is the base, anchored to the rear vertebra). Ribs have no
// offset of their own: a rib hangs on its vertebra, so dragging the
// vertebra carries the rib — and the flesh around it — with it.
export type BonePair = [number, number]; // [up, forward]
export interface LegBoneOffsets { hip: BonePair; knee: BonePair; ankle: BonePair }
export interface BoneOffsets {
  skull: BonePair;
  neck: BonePair;
  shoulder: BonePair;
  elbow: BonePair;
  wrist: BonePair;
  legs: LegBoneOffsets[]; // per leg pair, rear -> front, always 4 entries
  tail: number[]; // vertical offset per tail vertebra, [0] = base (anchored)
}

const zeroPair = (): BonePair => [0, 0];
export function defaultBoneOffsets(): BoneOffsets {
  return {
    skull: zeroPair(), neck: zeroPair(), shoulder: zeroPair(), elbow: zeroPair(), wrist: zeroPair(),
    legs: Array.from({ length: 4 }, () => ({ hip: zeroPair(), knee: zeroPair(), ankle: zeroPair() })),
    tail: [0],
  };
}

function cleanPair(v: unknown): BonePair {
  if (!Array.isArray(v)) return [0, 0];
  const a = Number(v[0]), b = Number(v[1]);
  return [Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0];
}

// Fill in whatever a saved genome is missing (genomes saved before bone
// moulding existed have no boneOffsets at all) — values unclamped.
export function normalizeBoneOffsets(input: Partial<BoneOffsets> | undefined | null, tailSegments = 0): BoneOffsets {
  const src = input ?? {};
  const legsIn = Array.isArray(src.legs) ? src.legs : [];
  const tail = resampleOffsets(Array.isArray(src.tail) ? src.tail : [], Math.max(1, Math.round(tailSegments || 0) + 1));
  tail[0] = 0; // the tail base stays welded to the rear vertebra
  return {
    skull: cleanPair(src.skull), neck: cleanPair(src.neck),
    shoulder: cleanPair(src.shoulder), elbow: cleanPair(src.elbow), wrist: cleanPair(src.wrist),
    legs: Array.from({ length: 4 }, (_, i) => {
      const leg = legsIn[i] as Partial<LegBoneOffsets> | undefined;
      return { hip: cleanPair(leg?.hip), knee: cleanPair(leg?.knee), ankle: cleanPair(leg?.ankle) };
    }),
    tail,
  };
}

// How many joints the player has moved away from their natural place —
// for the editor summary ("ossos moldados: N juntas fora do lugar").
export function movedBoneCount(b: BoneOffsets | undefined): number {
  if (!b) return 0;
  const moved = (p: BonePair) => Math.abs(p[0]) > 0.02 || Math.abs(p[1]) > 0.02;
  let n = [b.skull, b.neck, b.shoulder, b.elbow, b.wrist].filter(moved).length;
  for (const leg of b.legs ?? []) n += [leg.hip, leg.knee, leg.ankle].filter(moved).length;
  n += (b.tail ?? []).filter((v) => Math.abs(v) > 0.02).length;
  return n;
}

export interface Genome {
  bodyLen: number;
  bodyWid: number;
  bodyHgt: number;
  neckLen: number;
  headSize: number;
  snoutLen: number;
  tailLen: number;
  tailSegments: number;
  legs: number;
  legLen: number;
  fins: number;
  wings: boolean;
  horns: number;
  spikes: number;
  dorsalPlates: number; // 0..10 — Godzilla-style back plates
  sailHeight: number; // 0..1 — Spinosaurus-style dorsal sail (0 = none)
  crest: "none" | "crest" | "frill"; // head crest or triceratops frill
  tusks: boolean;
  tailClub: boolean; // ankylosaurus-style club at the tail tip
  legThickness: number; // 0.6..2.2 — how thick/muscled the legs are
  arms: number; // 0 | 2 — forelimbs separate from the walking legs
  armLen: number; // 0.15..1.1 — arm length (T-Rex tiny .. Godzilla long)
  posture: "horizontal" | "biped" | "theropod"; // skeleton: quadruped back, upright (Godzilla), or tilted hunter (T-Rex)
  spineSegments: number; // 3..12 — vertebrae count of the spine
  spineCurve: number; // overall spine arch: negative sags, positive arches up (unbounded)
  spineOffsets: number[]; // one vertical offset PER VERTEBRA, moulded by dragging them in skeleton mode, NO ceiling — this is what makes each skeleton different
  boneOffsets: BoneOffsets; // every other joint repositioned by dragging its bone (never a size change)
  ears: number;
  // Asset picks (see the catalogue above). Old saved genomes get defaults
  // from the server schema; sanitizeForHabitat re-rolls a deterministic
  // varied face for any legacy genome still carrying every default.
  kingdom: Kingdom; // animal | planta — plants are species too, evolved from plant cells
  headShape: HeadShape;
  eyeStyle: EyeStyle;
  mouthStyle: MouthStyle;
  noseStyle: NoseStyle;
  earStyle: EarStyle;
  tailStyle: TailStyle;
  footStyle: FootStyle;
  skinStyle: SkinStyle;
  trunkStyle: TrunkStyle;
  canopyStyle: CanopyStyle;
  leafStyle: LeafStyle;
  fruitStyle: FruitStyle;
  rootStyle: RootStyle;
  cellStyle: CellStyle;
  bioluminescence: Bioluminescence; // light organs: style, colour, strength, count, size, when they shine and what for
  hue: number;
  sat: number;
  light: number;
  bellyLight: number;
  pattern: "plain" | "stripes" | "spots";
  habitat: Habitat;
  waterLevel: WaterLevel | "auto"; // nível de água da espécie aquática (rasa/média/profunda)
  diet: Diet;
  body: string; // "planeta" | "lua1" | "lua2" | ...
  size: number;
  speed: number;
  aggression: number;
  social: number;
  intelligence: number;
  nightVision: number;
  coldResist: number;
  reasoning: number; // 0 irrational .. 0.7 rational threshold .. 2 sapient (see reasoningTier)
  activity: ActivitySchedule; // rotina: diurno/noturno/crepuscular/dia-e-noite + active hours
  life: LifeFunctions; // vital-function tuning (metabolism, fertility, lifespan, care, immunity, senses, thermoregulation)
  migration: MigrationPlan; // programmed route for winged/swimming animals
  preyMenu: number[]; // species ids on this animal's menu (prey, or plant species for herbivores)
  preyFamiliarity: PreyFamiliarity[]; // how used it is to hunting/eating each menu species, 0..1
  dietPlan: DietPlan; // programmed diet: exact plant parts, generic parts/prey kinds/plankton, strictness
  // Cross-breeding ancestry: a hybrid species carries BOTH parent species
  // here (its parentId is just the first of them), and a species formed by
  // two species uniting carries the absorbed species in mergedFrom. The
  // family/kinship calculation walks these alongside parentId, so hybrid
  // and merged lineages stay related to both sides. Empty for ordinary
  // species (and defaulted on load for genomes saved before this existed).
  hybridParents: number[]; // [speciesId, speciesId] when born of a cross between two species
  mergedFrom: number[]; // species ids absorbed when two species united into this one
}

// ---------------------------------------------------------------- mutations
// Gradual, within-species change, modelled the way real heredity works:
// every newborn carries mini mutations of its own. The engine tracks the
// one variant that appeared in a few pups and now has a chance to spread:
// if those carriers reproduce and pass it to their children, generation
// after generation the share of carriers grows (logistically — slow while
// rare, fast in the middle) until it can become the species' COMMON trait.
// While carriers are still rare the variant can also simply be LOST, when
// they fail to pass it on. How fast it spreads depends on WHY it helps —
// the terrain/climate it lives in, the species' daily routine, its social
// customs, or the pressure to migrate. Neutral quirks (drift) spread more
// slowly. It is always the SAME species — never a new species or
// subspecies — and it keeps happening while the player walks the surface.

export type MutationKind = "terreno" | "rotina" | "costumes" | "migracao" | "acaso";

export interface MutationState {
  defId: string;
  kind: MutationKind;
  label: string;
  progress: number; // 0..1 — share of the species carrying the inherited variant
  startedYear: number;
}

export const MUTATION_KIND_LABEL: Record<MutationKind, string> = {
  terreno: "Pressão do terreno e do clima",
  rotina: "Rotina da espécie",
  costumes: "Costumes e vida em grupo",
  migracao: "Migração",
  acaso: "Deriva aleatória",
};

export interface WorldData {
  id: number;
  name: string;
  starType: string;
  waterPct: number;
  atmosphere: Atmosphere;
  rotationHours: number;
  tempC: number;
  moons: number;
  seed: number;
  ageYears: number;
  seeded: boolean;
  mutationsEnabled: boolean;
  // "Apenas espécies criadas pelo player": when on, only species the
  // player created, cells the player seeded, and evolved species the
  // player permitted may live — nothing new arises on its own.
  playerSpeciesOnly: boolean;
  // "Reprodução entre espécies semelhantes": activatable world option.
  // On, similar/family species may cross — even with playerSpeciesOnly
  // on, but then ONLY between species already present that the player
  // created or permitted; with playerSpeciesOnly off, between any
  // compatible species. Off, no cross-species reproduction at all.
  crossbreedingEnabled: boolean;
  terrainEdits: TerrainEdit[];
  terrainMap: TerrainMap; // mapa 2D pintado pelo player, transcrito pro mundo 3D
}

// Where a species came from: created by the player in the editor, a
// cell lineage the player seeded, or arisen on its own through
// evolution (multicellular leap, speciation, hybrid species, union,
// spontaneous cells).
export type SpeciesOrigin = "player" | "seeded" | "evolution";

// A family the player edits by hand: which species belong to it.
// Cross-species reproduction only ever happens INSIDE one family, so a
// rat never crosses with an elephant just because both live on land —
// the player decides who is family, adding and removing species.
export interface FamilyData {
  id: number;
  worldId: number;
  name: string;
  colorHue: number; // 0..1, the family's colour chip
}

export interface SpeciesData {
  id: number;
  worldId: number;
  name: string;
  stage: "microbe" | "multi";
  genome: Genome;
  population: number;
  extinct: boolean;
  bornYear: number;
  parentId: number | null;
  // The family this species belongs to (null = no family yet, so it
  // cannot cross with any other species). Descendants and hybrids
  // inherit it; the player can move species between families.
  familyId: number | null;
  origin: SpeciesOrigin;
  // An evolved species the player explicitly permitted to exist. Only
  // matters while the world's playerSpeciesOnly option is on; species
  // the player created or seeded may always live.
  playerAllowed: boolean;
  mutation: MutationState | null;
}

// May this species live under "apenas espécies criadas pelo player"?
export function speciesAllowedByPlayer(s: SpeciesData): boolean {
  return s.origin !== "evolution" || s.playerAllowed;
}

// May these two DIFFERENT species reproduce with each other under the
// world's options? The "reprodução entre espécies semelhantes" option
// must be on; and while "apenas espécies criadas pelo player" is also
// on, the cross only happens between species already present that the
// player created or permitted — an unpermitted evolved species never
// takes part. With playerSpeciesOnly off, any two compatible species
// may cross (compatibility itself is crossCompatibility's job).
export function crossbreedingAllowed(
  world: Pick<WorldData, "crossbreedingEnabled" | "playerSpeciesOnly">,
  a: SpeciesData,
  b: SpeciesData,
): boolean {
  if (!world.crossbreedingEnabled) return false;
  if (!world.playerSpeciesOnly) return true;
  return speciesAllowedByPlayer(a) && speciesAllowedByPlayer(b);
}

export function speciesOriginLabel(s: SpeciesData): string {
  if (s.origin === "player") return "Criada por você";
  if (s.origin === "seeded") return "Células semeadas por você";
  return s.playerAllowed
    ? "Surgiu pela evolução · permitida por você"
    : "Surgiu pela evolução · não permitida";
}

// ---------------------------------------------------------------- RNG / noise

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = seed | 0;
  h = Math.imul(h ^ Math.imul(x | 0, 374761393), 668265263);
  h = Math.imul(h ^ Math.imul(y | 0, 2246822519), 3266489917);
  h = Math.imul(h ^ Math.imul(z | 0, 3266489917), 668265263);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

export function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = smooth(xf), v = smooth(yf), w = smooth(zf);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz, seed);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}

export function fbm3(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm; // 0..1
}

// ---------------------------------------------------------------- stars

export interface StarDef {
  id: string;
  name: string;
  color: number;
  glow: number;
  size: number;
  tempLabel: string;
}

export const STARS: StarDef[] = [
  { id: "ana-vermelha", name: "Anã vermelha", color: 0xff5a3c, glow: 0xff8a5c, size: 2.6, tempLabel: "≈3.000 K · fria e calma" },
  { id: "ana-laranja", name: "Anã laranja", color: 0xffa03c, glow: 0xffc37a, size: 3.4, tempLabel: "≈4.200 K" },
  { id: "ana-amarela", name: "Anã amarela (tipo Sol)", color: 0xffd76a, glow: 0xffe9a8, size: 4.2, tempLabel: "≈5.800 K" },
  { id: "ana-branca", name: "Anã branca-azulada", color: 0xcfe4ff, glow: 0xeaf4ff, size: 5.2, tempLabel: "≈8.500 K" },
  { id: "gigante-azul", name: "Gigante azul", color: 0x7ab8ff, glow: 0xb9d9ff, size: 7.5, tempLabel: "≈20.000 K · intensa" },
  { id: "ana-marrom", name: "Anã marrom", color: 0xb06a4a, glow: 0xd99a72, size: 1.8, tempLabel: "≈1.200 K · quase uma estrela" },
];

export function starDef(id: string): StarDef {
  return STARS.find((s) => s.id === id) ?? STARS[2]!;
}

// ---------------------------------------------------------------- biomes

export interface BiomeDef {
  id: string;
  name: string;
  color: number;
  ground: number;
  water: boolean;
}

export const BIOMES: BiomeDef[] = [
  { id: "oceano-profundo", name: "Oceano profundo", color: 0x0b3d91, ground: 0x0a2c66, water: true },
  { id: "oceano-raso", name: "Oceano raso", color: 0x1d7fb8, ground: 0x9db98a, water: true },
  { id: "praia", name: "Praia", color: 0xe6d29a, ground: 0xe6d29a, water: false },
  { id: "planicie", name: "Planície", color: 0x7fbf5a, ground: 0x74b354, water: false },
  { id: "floresta", name: "Floresta", color: 0x2e7d32, ground: 0x2a7030, water: false },
  { id: "floresta-tropical", name: "Floresta tropical", color: 0x1b9e57, ground: 0x1a8f4f, water: false },
  { id: "savana", name: "Savana", color: 0xc9b458, ground: 0xc2ad52, water: false },
  { id: "deserto", name: "Deserto", color: 0xe0aa54, ground: 0xdda24e, water: false },
  { id: "tundra", name: "Tundra", color: 0xb9c4bb, ground: 0xaebbb1, water: false },
  { id: "taiga", name: "Taiga", color: 0x3f6b4f, ground: 0x3a6349, water: false },
  { id: "montanha", name: "Montanha", color: 0x8d8578, ground: 0x847c6e, water: false },
  { id: "pico-nevado", name: "Pico nevado", color: 0xf4f7f7, ground: 0xeef3f3, water: false },
  { id: "pantano", name: "Pântano", color: 0x5c7a3d, ground: 0x546f38, water: false },
  // Elementos do mapa 2D estilo WorldBox (pintáveis com o pincel):
  { id: "terra-plantacao", name: "Terra de plantação", color: 0x8a6a3b, ground: 0x7d5f33, water: false },
  { id: "terra-floresta", name: "Terra de floresta", color: 0x2f6b2e, ground: 0x2a5f29, water: false },
  { id: "areia", name: "Areia", color: 0xeed9a3, ground: 0xe8d096, water: false },
  { id: "agua-rasa", name: "Águas rasas", color: 0x4fc3d9, ground: 0xa8c69a, water: true },
  { id: "agua-media", name: "Águas médias", color: 0x1d7fb8, ground: 0x7d9a86, water: true },
  { id: "agua-profunda", name: "Águas profundas", color: 0x0a2e6e, ground: 0x14263f, water: true },
];

export const biomeById = (id: string): BiomeDef | undefined => BIOMES.find((b) => b.id === id);

// O nível de água de um ponto pela profundidade abaixo do nível do mar:
// rasa (rio), média (mar/rio fundo) ou profunda (abissal).
export function waterLevelAtDepth(depth: number): WaterLevel {
  return depth < 0.045 ? "rasa" : depth < 0.16 ? "media" : "profunda";
}
export function waterBiomeForLevel(level: WaterLevel): BiomeDef {
  return biomeById(level === "rasa" ? "agua-rasa" : level === "media" ? "agua-media" : "agua-profunda")!;
}

// Below 0°C the planet FREEZES: ocean surface turns to sea ice and snow
// covers the land, more completely the colder it gets (a full snowball
// around -9°C and below). Views blend their colours by this amount, so
// dropping the temperature under zero is immediately visible — the old
// code returned open-ocean blue at any temperature, so a -40°C world
// still looked like a warm blue marble.
export function iceCover(tempC: number): number {
  if (tempC > 0) return 0;
  return Math.min(1, 0.55 + (-tempC) / 20);
}

export const FROZEN_OCEAN: BiomeDef = {
  id: "oceano-congelado", name: "Oceano congelado", color: 0xd9eef7, ground: 0xcfe6f2, water: true,
};

export function biomeAt(elev: number, moisture: number, tempC: number, seaLevel: number): BiomeDef {
  if (elev < seaLevel) {
    if (tempC <= 0) return FROZEN_OCEAN;
    return waterBiomeForLevel(waterLevelAtDepth(seaLevel - elev));
  }
  const t = tempC + (0.5 - elev) * 26; // altitude cools
  const above = elev - seaLevel;
  if (above > 0.34) return t < 2 ? BIOMES[11]! : BIOMES[10]!;
  if (tempC <= -9) return BIOMES[11]!; // snowball: snow-covered land everywhere
  if (above < 0.03 && moisture > 0.25 && tempC > 0) return BIOMES[2]!;
  if (t < -6) return BIOMES[8]!;
  if (t < 4) return moisture > 0.45 ? BIOMES[9]! : BIOMES[8]!;
  if (moisture < 0.22 && t > 16) return BIOMES[6]!; // savana
  if (moisture < 0.38 && t > 22) return BIOMES[7]!; // deserto
  if (moisture > 0.72 && above < 0.1) return BIOMES[12]!;
  if (t > 24 && moisture > 0.55) return BIOMES[5]!;
  if (moisture > 0.5) return BIOMES[4]!;
  return BIOMES[3]!;
}

// ---------------------------------------------------------------- climate regions
// The planet is ONE continuous world with genuinely different regions,
// and the player can walk from one into the next. On a tidally locked
// world the regions are the three permanent zones along the star axis:
// the hot zone facing the star, the terminator (zona do meio) and the
// cold night side. On a rotating world they are climate bands by
// latitude: hot equator, temperate middle latitudes, cold poles.
// Temperature is a function of WHERE you are on the sphere, never a
// single number for the whole planet — that is what makes the terrain,
// the plants and the fauna change as you walk.

export type ClimateZone = "quente" | "meio" | "fria";

// How much the star-facing side heats up (and the night side cools)
// on a locked world. Air carries heat around the planet, so a dense
// atmosphere softens the contrast; with no air it is brutal, like the
// real tidally locked exoplanets.
const LOCKED_AMP: Record<Atmosphere, number> = { none: 75, thin: 60, medium: 45, dense: 28 };

// Local temperature (°C) at a point on the planet. `world.tempC` is the
// reference temperature: the terminator on a locked world, the mean
// surface temperature on a rotating one.
export function localTempAt(
  world: { tempC: number; atmosphere: Atmosphere; rotationHours: number },
  dir: { x: number; y: number; z: number },
): number {
  if (world.rotationHours === 0) {
    const facing = -dir.x; // 1 = substellar point, 0 = terminator, -1 = night side centre
    const amp = LOCKED_AMP[world.atmosphere];
    // The night side drops further than the day side rises: no starlight
    // at all, only whatever heat the air drags over.
    return Math.round(world.tempC + facing * amp - Math.max(0, -facing) * amp * 0.7);
  }
  // Rotating world: hot equator, temperate middle latitudes, cold
  // poles (nonlinear, like Earth: the drop steepens toward the poles).
  return Math.round(world.tempC + 12 - Math.pow(Math.abs(dir.y), 1.6) * 48);
}

export function climateZoneAt(
  world: { rotationHours: number },
  dir: { x: number; y: number; z: number },
): ClimateZone {
  if (world.rotationHours === 0) {
    const facing = -dir.x;
    return facing > 0.38 ? "quente" : facing < -0.38 ? "fria" : "meio";
  }
  const lat = Math.abs(dir.y);
  return lat < 0.38 ? "quente" : lat > 0.72 ? "fria" : "meio";
}

// Which region a species LIVES in. A species is adapted to one climate:
// heat-loving species (low cold resistance) belong to the hot zone,
// cold-hardy and night-adapted ones to the cold zone, generalists to
// the middle. Each species has exactly one home region, so different
// areas of the planet have different creatures — the same animal does
// not show up everywhere. When a world has at least three multicellular
// species on a body, every region gets at least one species of its own
// (the closest-adapted one moves), so no zone is ever empty of fauna
// just because every species happened to score alike.
export function speciesClimateScore(g: Pick<Genome, "coldResist" | "nightVision">): number {
  return g.coldResist * 0.75 + g.nightVision * 0.25;
}

export function assignHomeZones(species: SpeciesData[]): Map<number, ClimateZone> {
  const zones = new Map<number, ClimateZone>();
  const byBody = new Map<string, SpeciesData[]>();
  for (const s of species) {
    if (s.stage !== "multi") continue;
    const list = byBody.get(s.genome.body) ?? [];
    list.push(s);
    byBody.set(s.genome.body, list);
  }
  const centre: Record<ClimateZone, number> = { quente: 0.18, meio: 0.5, fria: 0.82 };
  for (const list of byBody.values()) {
    for (const s of list) {
      const score = speciesClimateScore(s.genome);
      zones.set(s.id, score < 0.36 ? "quente" : score > 0.64 ? "fria" : "meio");
    }
    if (list.length < 3) continue;
    for (const zone of ["quente", "meio", "fria"] as ClimateZone[]) {
      if (list.some((s) => zones.get(s.id) === zone)) continue;
      // Move the species whose adaptation is closest to this region,
      // taken from a region that still keeps at least one species.
      const counts = { quente: 0, meio: 0, fria: 0 } as Record<ClimateZone, number>;
      for (const s of list) counts[zones.get(s.id)!]++;
      const candidates = list
        .filter((s) => counts[zones.get(s.id)!] > 1)
        .sort((a, b) =>
          Math.abs(speciesClimateScore(a.genome) - centre[zone]) -
          Math.abs(speciesClimateScore(b.genome) - centre[zone]));
      if (candidates[0]) zones.set(candidates[0].id, zone);
    }
  }
  return zones;
}

// Every climate zone a species actually uses: its home zone, plus every
// zone its programmed migration crosses — the legacy zone stops, and
// the origin + every placed point of each route drawn on the globe.
// The surface pool, the food web and the prey menu all read this, so a
// migratory flier/swimmer is met along its whole route — and can hunt
// menu prey that lives at any stop — instead of being locked to one
// region.
export function speciesZones(s: SpeciesData, homeZones: Map<number, ClimateZone>): ClimateZone[] {
  const zones = new Set<ClimateZone>();
  const home = homeZones.get(s.id);
  if (home) zones.add(home);
  const plan = s.genome.migration;
  if (plan?.enabled) {
    for (const z of plan.stops) zones.add(z);
    if (plan.origin) zones.add(plan.origin.zone);
    for (const route of drawnRoutes(plan)) for (const p of route.points) zones.add(p.zone);
  }
  if (zones.size === 0) zones.add("meio");
  return [...zones];
}

// The longitude sector where a species is commonest within its region
// (the surface pool weights specimens by distance to it, so walking
// east/west through one climate band still changes the fauna).
export function speciesHomeTheta(worldSeed: number, speciesId: number): number {
  return mulberry32((worldSeed ^ Math.imul(speciesId, 2654435761)) >>> 0)() * Math.PI * 2;
}

// Where the species' specimens concentrate most: the centre of its
// distribution — its home climate region, around its home longitude
// sector, in the medium it lives in (open water for a swimmer, dry
// land for a walker, shoreline for an amphibian, anywhere for a
// flier). This is the departure point of every route drawn on the
// globe, so the line starts where the animals actually are, not at an
// arbitrary zone name. Deterministic for a given world + species.
export function speciesConcentration(
  world: Pick<WorldData, "seed" | "waterPct" | "rotationHours" | "terrainEdits" | "terrainMap">,
  speciesId: number,
  genome: Pick<Genome, "habitat" | "coldResist" | "nightVision" | "waterLevel" | "bioluminescence" | "size">,
  homeZone?: ClimateZone,
): RoutePoint {
  const zone: ClimateZone = homeZone
    ?? (speciesClimateScore(genome) < 0.36 ? "quente"
      : speciesClimateScore(genome) > 0.64 ? "fria" : "meio");
  const sea = seaLevelFor(world.waterPct);
  const homeTheta = speciesHomeTheta(world.seed, speciesId);
  const locked = world.rotationHours === 0;
  // Climate-coordinate centre of the home region (locked: x along the
  // star axis; rotating: |latitude|).
  const centre = locked
    ? (zone === "quente" ? -0.72 : zone === "fria" ? 0.72 : 0)
    : (zone === "quente" ? 0.14 : zone === "fria" ? 0.88 : 0.55);
  let best: { x: number; y: number; z: number } | null = null;
  let bestScore = -Infinity;
  const N = 1600;
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = ga * i;
    const dir = { x: Math.cos(th) * r, y, z: Math.sin(th) * r };
    if (climateZoneAt(world, dir) !== zone) continue;
    // Sector proximity, same falloff the surface pool uses.
    let dTheta = Math.abs(Math.atan2(dir.z, dir.x) - homeTheta) % (Math.PI * 2);
    if (dTheta > Math.PI) dTheta = Math.PI * 2 - dTheta;
    let score = Math.exp(-((dTheta / 1.15) ** 2)) * 2;
    const coord = locked ? dir.x : Math.abs(dir.y);
    score -= Math.abs(coord - centre) * 1.1;
    // The medium the specimens actually live in.
    const h = editedTerrainHeight(dir, world.seed, world.terrainEdits, world.terrainMap, sea);
    if (genome.habitat === "water") {
      const lvl = waterLevelOf(genome as Genome);
      score += h < sea - 0.02
        ? 1.6 + (waterLevelAtDepth(sea - h) === lvl ? 1.1 : -0.7)
        : -4;
    }
    else if (genome.habitat === "amphibious") score += 1.6 - Math.min(1.6, Math.abs(h - sea) * 6);
    else if (genome.habitat === "air") score += h > sea ? 0.7 : 0.35;
    else score += h > sea + 0.02 ? 1.6 : -4;
    if (score > bestScore) { bestScore = score; best = dir; }
  }
  const dir = best ?? { x: locked ? centre : 0.6, y: locked ? 0 : centre, z: 0.6 };
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  return { x: dir.x / len, y: dir.y / len, z: dir.z / len, zone };
}

// Terrain height (0..1) for a unit-sphere direction.
export function terrainHeight(dir: { x: number; y: number; z: number }, seed: number): number {
  const continent = fbm3(dir.x * 1.6 + 10, dir.y * 1.6, dir.z * 1.6, seed, 4);
  const detail = fbm3(dir.x * 5.5, dir.y * 5.5 + 40, dir.z * 5.5, seed + 7, 3);
  return Math.min(1, Math.max(0, continent * 0.78 + detail * 0.3 - 0.06));
}

// The terrain heightfield is NOT uniformly distributed — fbm heights
// cluster around ~0.45 — so the old linear map from waterPct to a height
// threshold left low-water worlds with essentially no ocean at all: a
// "9% water" planet had ~0.02% of its surface underwater, so its aquatic
// species (all early life starts in water) had no medium to live in and
// ended up dumped on land. The sea level is now the EMPIRICAL QUANTILE
// of the height distribution — the level that actually leaves waterPct%
// of the surface underwater — measured once over a reference terrain
// (the distribution is stable across world seeds).
const SEA_TABLE: number[] = (() => {
  const hs: number[] = [];
  const N = 3000;
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = ga * i;
    hs.push(terrainHeight({ x: Math.cos(th) * r, y, z: Math.sin(th) * r }, 1234567));
  }
  hs.sort((a, b) => a - b);
  return hs;
})();

export function seaLevelFor(waterPct: number): number {
  if (waterPct <= 0) return SEA_TABLE[0]! - 0.02; // no water anywhere
  if (waterPct >= 100) return SEA_TABLE[SEA_TABLE.length - 1]! + 0.02; // only ocean
  const idx = Math.min(SEA_TABLE.length - 1, Math.floor((waterPct / 100) * SEA_TABLE.length));
  return SEA_TABLE[idx]!;
}

// ---------------------------------------------------------------- terrain edits
// User-sculpted terrain: each edit is a soft brush stamp on the globe —
// raise/lower the heightfield (delta -1..1) and/or paint a biome — stored
// on the world and applied everywhere the terrain is sampled (orbital
// globe and first-person surface alike).

export interface TerrainEdit {
  id: number;
  x: number; // unit-sphere direction of the stamp centre
  y: number;
  z: number;
  radius: number; // angular radius, radians
  delta: number; // height change at the centre, -1..1 (0 = paint only)
  biome: string | null; // biome id painted by this stamp, or null
}

function editFalloff(dir: { x: number; y: number; z: number }, e: TerrainEdit): number {
  const dot = Math.min(1, Math.max(-1, dir.x * e.x + dir.y * e.y + dir.z * e.z));
  const dist = Math.acos(dot);
  if (dist >= e.radius) return 0;
  const t = 1 - dist / e.radius;
  return t * t * (3 - 2 * t); // smoothstep falloff
}

// ---------------------------------------------------------------- mapa 2D
// Edição de terreno em mapa 2D estilo WorldBox: o planeta desenrolado
// num mapa plano (longitude x latitude, equirretangular) onde o player
// pinta com pincel — terra de plantação, terra de floresta, areia,
// águas rasas/médias/profundas e os demais biomas — e espalha espécies
// de plantas. O que é pintado aqui é TRANSCRITO para o mundo 3D: a
// altura do terreno passa a mirar o nível daquele elemento (água rasa
// logo abaixo do mar, profunda bem no fundo, areia na beirinha…), o
// bioma pintado manda na cor/vegetação, e as plantas pintadas crescem
// naqueles lugares na superfície. Vale no globo orbital, na exploração
// e fica salvo no mundo.
export const TERRAIN_MAP_W = 144;
export const TERRAIN_MAP_H = 72;

export interface TerrainKindDef {
  id: string;       // biome id
  label: string;
  code: string;     // 1 char stored per cell
  color: string;    // css colour for the 2D map / palette
  elevOffset: number; // target height relative to sea level
  waterLevel: WaterLevel | null;
  main: boolean;    // os elementos principais pedidos (palette grande)
}
export const TERRAIN_KINDS: TerrainKindDef[] = [
  { id: "terra-plantacao", label: "Terra de plantação", code: "P", color: "#9a743f", elevOffset: 0.055, waterLevel: null, main: true },
  { id: "terra-floresta", label: "Terra de floresta", code: "F", color: "#2f7d32", elevOffset: 0.075, waterLevel: null, main: true },
  { id: "areia", label: "Areia", code: "A", color: "#eed9a3", elevOffset: 0.016, waterLevel: null, main: true },
  { id: "agua-rasa", label: "Águas rasas", code: "1", color: "#4fc3d9", elevOffset: -0.028, waterLevel: "rasa", main: true },
  { id: "agua-media", label: "Águas médias", code: "2", color: "#1d7fb8", elevOffset: -0.11, waterLevel: "media", main: true },
  { id: "agua-profunda", label: "Águas profundas", code: "3", color: "#0a2e6e", elevOffset: -0.24, waterLevel: "profunda", main: true },
  { id: "planicie", label: "Planície", code: "p", color: "#7fbf5a", elevOffset: 0.06, waterLevel: null, main: false },
  { id: "floresta", label: "Floresta", code: "f", color: "#2e7d32", elevOffset: 0.085, waterLevel: null, main: false },
  { id: "floresta-tropical", label: "Floresta tropical", code: "t", color: "#1b9e57", elevOffset: 0.07, waterLevel: null, main: false },
  { id: "savana", label: "Savana", code: "s", color: "#c9b458", elevOffset: 0.06, waterLevel: null, main: false },
  { id: "deserto", label: "Deserto", code: "d", color: "#e0aa54", elevOffset: 0.065, waterLevel: null, main: false },
  { id: "pantano", label: "Pântano", code: "w", color: "#5c7a3d", elevOffset: 0.012, waterLevel: null, main: false },
  { id: "tundra", label: "Tundra", code: "u", color: "#b9c4bb", elevOffset: 0.07, waterLevel: null, main: false },
  { id: "taiga", label: "Taiga", code: "g", color: "#3f6b4f", elevOffset: 0.09, waterLevel: null, main: false },
  { id: "montanha", label: "Montanha", code: "m", color: "#8d8578", elevOffset: 0.3, waterLevel: null, main: false },
  { id: "pico-nevado", label: "Pico nevado", code: "n", color: "#f4f7f7", elevOffset: 0.42, waterLevel: null, main: false },
  { id: "praia", label: "Praia", code: "b", color: "#e6d29a", elevOffset: 0.02, waterLevel: null, main: false },
];
const KIND_BY_CODE = new Map(TERRAIN_KINDS.map((k) => [k.code, k]));
export const terrainKindById = (id: string): TerrainKindDef | undefined =>
  TERRAIN_KINDS.find((k) => k.id === id);

export interface TerrainMap {
  w: number;
  h: number;
  cells: string; // w*h chars, "." = natural (não pintado)
  plants: { i: number; speciesId: number }[]; // planta espalhada por célula
}
export function emptyTerrainMap(): TerrainMap {
  return { w: TERRAIN_MAP_W, h: TERRAIN_MAP_H, cells: ".".repeat(TERRAIN_MAP_W * TERRAIN_MAP_H), plants: [] };
}
export function normalizeTerrainMap(src: Partial<TerrainMap> | null | undefined): TerrainMap {
  const w = TERRAIN_MAP_W, h = TERRAIN_MAP_H;
  let cells = typeof src?.cells === "string" ? src.cells : "";
  if (cells.length !== w * h) cells = (cells + ".".repeat(w * h)).slice(0, w * h);
  cells = cells.replace(/[^.PF A123pftsdwugmnb]/g, ".").replace(/ /g, ".");
  const seen = new Set<number>();
  const plants: TerrainMap["plants"] = [];
  for (const pl of Array.isArray(src?.plants) ? src.plants : []) {
    const i = Math.floor(Number(pl?.i)), speciesId = Math.floor(Number(pl?.speciesId));
    if (!Number.isFinite(i) || i < 0 || i >= w * h || !(speciesId > 0) || seen.has(i)) continue;
    seen.add(i);
    plants.push({ i, speciesId });
    if (plants.length >= w * h) break;
  }
  return { w, h, cells, plants };
}
export function terrainMapPaintedCount(map: TerrainMap | null | undefined): number {
  if (!map) return 0;
  let n = 0;
  for (let i = 0; i < map.cells.length; i++) if (map.cells[i] !== ".") n++;
  return n;
}

// Coordenadas do mapa: x = longitude (-pi..pi), y = latitude (pi/2..-pi/2).
export function dirToMapCell(dir: { x: number; y: number; z: number }, map: TerrainMap): number {
  const theta = Math.atan2(dir.z, dir.x);
  const phi = Math.asin(Math.min(1, Math.max(-1, dir.y)));
  const cx = Math.min(map.w - 1, Math.max(0, Math.floor(((theta + Math.PI) / (Math.PI * 2)) * map.w)));
  const cy = Math.min(map.h - 1, Math.max(0, Math.floor(((Math.PI / 2 - phi) / Math.PI) * map.h)));
  return cy * map.w + cx;
}
export function mapCellCenterDir(i: number, map: TerrainMap): { x: number; y: number; z: number } {
  const cx = i % map.w, cy = Math.floor(i / map.w);
  const theta = ((cx + 0.5) / map.w) * Math.PI * 2 - Math.PI;
  const phi = Math.PI / 2 - ((cy + 0.5) / map.h) * Math.PI;
  const c = Math.cos(phi);
  return { x: Math.cos(theta) * c, y: Math.sin(phi), z: Math.sin(theta) * c };
}
export function paintedKindAtDir(
  dir: { x: number; y: number; z: number }, map: TerrainMap | null | undefined,
): TerrainKindDef | null {
  if (!map || terrainMapStats(map).painted === 0) return null;
  return KIND_BY_CODE.get(map.cells[dirToMapCell(dir, map)] ?? ".") ?? null;
}
const plantCellCache = new WeakMap<TerrainMap, Map<number, number>>();
export function plantSpeciesIdAtDir(
  dir: { x: number; y: number; z: number }, map: TerrainMap | null | undefined,
): number | null {
  if (!map || map.plants.length === 0) return null;
  let table = plantCellCache.get(map);
  if (!table) {
    table = new Map(map.plants.map((pl) => [pl.i, pl.speciesId]));
    plantCellCache.set(map, table);
  }
  return table.get(dirToMapCell(dir, map)) ?? null;
}

// Altura-alvo pintada, interpolada entre as células vizinhas para a
// beira da pintura virar uma encosta/praia suave no 3D em vez de um
// degrau. Célula não pintada não puxa a altura (peso 0).
function paintedHeightBlend(
  dir: { x: number; y: number; z: number }, map: TerrainMap, sea: number,
): { target: number; weight: number } | null {
  const theta = Math.atan2(dir.z, dir.x);
  const phi = Math.asin(Math.min(1, Math.max(-1, dir.y)));
  const fx = ((theta + Math.PI) / (Math.PI * 2)) * map.w - 0.5;
  const fy = ((Math.PI / 2 - phi) / Math.PI) * map.h - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  let sum = 0, wsum = 0;
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const cx = ((x0 + dx) % map.w + map.w) % map.w;
      const cy = Math.min(map.h - 1, Math.max(0, y0 + dy));
      const kind = KIND_BY_CODE.get(map.cells[cy * map.w + cx] ?? ".");
      if (!kind) continue;
      const wgt = (dx === 0 ? 1 - tx : tx) * (dy === 0 ? 1 - ty : ty);
      sum += (sea + kind.elevOffset) * wgt;
      wsum += wgt;
    }
  }
  if (wsum <= 0.001) return null;
  return { target: sum / wsum, weight: Math.min(1, wsum * 1.25) };
}

export function editedTerrainHeight(
  dir: { x: number; y: number; z: number },
  seed: number,
  edits: TerrainEdit[],
  map?: TerrainMap | null,
  sea?: number,
): number {
  let h = terrainHeight(dir, seed);
  for (const e of edits) {
    if (e.delta === 0) continue;
    h += e.delta * 0.38 * editFalloff(dir, e);
  }
  // O mapa 2D pintado manda na altura: é a transcrição pro 3D.
  if (map && sea != null && terrainMapStats(map).painted > 0) {
    const blend = paintedHeightBlend(dir, map, sea);
    if (blend) h = h + (blend.target - h) * blend.weight;
  }
  return Math.min(1, Math.max(0, h));
}

// The biome painted over a direction: the 2D map first (what the player
// painted last, tile by tile), then the old globe brush stamps. Returns
// null when the natural biome rules apply.
export function biomeOverrideAt(
  dir: { x: number; y: number; z: number },
  edits: TerrainEdit[],
  map?: TerrainMap | null,
): BiomeDef | null {
  const kind = paintedKindAtDir(dir, map);
  if (kind) return biomeById(kind.id) ?? null;
  let best: { b: BiomeDef; w: number } | null = null;
  for (const e of edits) {
    if (!e.biome) continue;
    const w = editFalloff(dir, e);
    if (w > 0.35) {
      const b = BIOMES.find((x) => x.id === e.biome);
      if (b && (!best || w > best.w)) best = { b, w };
    }
  }
  return best?.b ?? null;
}

// Estatísticas do mapa pintado (cacheadas por objeto): quantas células
// de cada nível de água e quantas células com planta espalhada — a
// evolução usa para o habitat pintado valer na população também.
export interface TerrainMapStats {
  painted: number;
  water: Record<WaterLevel, number>;
  plantCells: number;
  plantSpecies: Set<number>;
}
const statsCache = new WeakMap<TerrainMap, TerrainMapStats>();
export function terrainMapStats(map: TerrainMap | null | undefined): TerrainMapStats {
  const empty: TerrainMapStats = {
    painted: 0, water: { rasa: 0, media: 0, profunda: 0 }, plantCells: 0, plantSpecies: new Set(),
  };
  if (!map) return empty;
  const hit = statsCache.get(map);
  if (hit) return hit;
  const stats: TerrainMapStats = {
    painted: 0, water: { rasa: 0, media: 0, profunda: 0 },
    plantCells: map.plants.length,
    plantSpecies: new Set(map.plants.map((pl) => pl.speciesId)),
  };
  for (let i = 0; i < map.cells.length; i++) {
    const kind = KIND_BY_CODE.get(map.cells[i] ?? ".");
    if (!kind) continue;
    stats.painted++;
    if (kind.waterLevel) stats.water[kind.waterLevel]++;
  }
  statsCache.set(map, stats);
  return stats;
}

// O nível de água de uma espécie: o escolhido no editor/evolução, ou —
// para genomas salvos antes de o nível existir ("auto") — um nível
// coerente com o corpo: quem brilha no escuro e enxerga na noite é
// abissal, quem é pequeno e diurno é de rio raso, o resto é do mar.
export function deriveWaterLevel(
  g: Pick<Genome, "nightVision" | "bioluminescence" | "size" | "coldResist" | "kingdom">,
): WaterLevel {
  const glow = g.bioluminescence && g.bioluminescence.style !== "nenhuma";
  const score = g.nightVision * 0.55 + (glow ? 0.38 : 0) + g.coldResist * 0.12
    + Math.min(0.18, Math.max(0, g.size - 1.2) * 0.06)
    - (g.size < 0.55 ? 0.22 : 0);
  if (g.kingdom === "planta") return score > 0.62 ? "media" : "rasa"; // planta precisa de luz
  return score > 0.66 ? "profunda" : score < 0.3 ? "rasa" : "media";
}
export function waterLevelOf(g: Genome): WaterLevel {
  return g.waterLevel === "rasa" || g.waterLevel === "media" || g.waterLevel === "profunda"
    ? g.waterLevel : deriveWaterLevel(g);
}
export function randomWaterLevel(rng: () => number): WaterLevel {
  const r = rng();
  return r < 0.34 ? "rasa" : r < 0.8 ? "media" : "profunda";
}
// Faixa de profundidade (altura do fundo na superfície, mar = 0) onde
// cada nível vive — com sobreposição nas bordas, como na natureza.
export const WATER_LEVEL_FLOOR: Record<WaterLevel, [number, number]> = {
  rasa: [-2.9, -0.5],
  media: [-6.8, -1.7],
  profunda: [-30, -4.6],
};
export function floorFitsWaterLevel(level: WaterLevel, floor: number): boolean {
  const [lo, hi] = WATER_LEVEL_FLOOR[level];
  return floor >= lo && floor <= hi;
}

// ---------------------------------------------------------------- catastrophes
// Modelled on Earth's real mass extinctions (the "Big Five" + Toba + K/Pg).
// Each catastrophe kills selectively: who dies depends on the genome, just
// like in the fossil record — big animals, specialists and surface dwellers
// suffer most; small, generalist, burrowing / aquatic / cold-hardy life
// tends to survive, and microbes almost always pull through.

export type CatastropheId =
  | "asteroide"
  | "supervulcao"
  | "era-glacial"
  | "grande-morte"
  | "anoxia-oceanica"
  | "tempestade-solar"
  | "pandemia"
  | "megasseca"
  | "extincao-total";

export interface CatastropheDef {
  id: CatastropheId;
  name: string;
  realExample: string;
  whenReal: string;
  description: string;
  severity: number; // 0..1 — share of a fully vulnerable population lost
  tempDelta: number; // °C applied to the world when it strikes
  waterDelta: number; // percentage points applied to water coverage
  color: string;
}

export const CATASTROPHES: CatastropheDef[] = [
  {
    id: "asteroide",
    name: "Impacto de asteroide",
    realExample: "Chicxulub — fim dos dinossauros",
    whenReal: "Terra, há 66 milhões de anos (extinção K–Pg, ~75% das espécies)",
    description: "Um asteroide de ~10 km abre uma cratera, incendeia florestas e lança poeira que bloqueia a estrela por anos: inverno de impacto, fotossíntese colapsa e quem é grande e precisa de muita comida morre primeiro — como os dinossauros não-avianos.",
    severity: 0.92,
    tempDelta: -12,
    waterDelta: 0,
    color: "#ff7a59",
  },
  {
    id: "supervulcao",
    name: "Supervulcão",
    realExample: "Toba e Yellowstone",
    whenReal: "Toba, há ~74 mil anos, quase extinguiu os humanos; Yellowstone teve erupções 1.000× maiores que vulcões comuns",
    description: "Uma erupção colossal cobre o céu de cinzas e enxofre por uma década. O planeta esfria, as colheitas da natureza falham e só espécies pequenas, resistentes ao frio ou que vivem na água atravessam o inverno vulcânico.",
    severity: 0.86,
    tempDelta: -9,
    waterDelta: 0,
    color: "#c084fc",
  },
  {
    id: "grande-morte",
    name: "Vulcanismo extremo — a Grande Morte",
    realExample: "Armadilhas Siberianas (Siberian Traps)",
    whenReal: "Permiano, há 252 milhões de anos — a maior extinção da Terra: ~96% das espécies marinhas e ~70% das terrestres",
    description: "Províncias inteiras de lava por milhões de anos liberam CO₂ e metano: o planeta esquenta brutalmente, os oceanos perdem oxigênio e acidificam. É o cenário da Grande Morte do Permiano — quase toda a vida complexa some.",
    severity: 0.98,
    tempDelta: 14,
    waterDelta: 0,
    color: "#f43f5e",
  },
  {
    id: "era-glacial",
    name: "Era glacial / Terra Bola de Neve",
    realExample: "Glaciações do Ordoviciano e Snowball Earth",
    whenReal: "Há ~444 milhões de anos (Ordoviciano, ~85% das espécies) e há ~700 milhões de anos o gelo quase cobriu o planeta inteiro",
    description: "As calotas de gelo avançam até perto do equador, o nível do mar cai e habitats quentes desaparecem. Quem não tem resistência ao frio, é grande demais ou depende de águas rasas quentes fica sem onde viver.",
    severity: 0.82,
    tempDelta: -18,
    waterDelta: -6,
    color: "#7dd3fc",
  },
  {
    id: "anoxia-oceanica",
    name: "Oceanos sem oxigênio",
    realExample: "Evento anóxico do Devoniano",
    whenReal: "Devoniano tardio, há ~375 milhões de anos (~75% das espécies, quase todas marinhas)",
    description: "Oceanos quentes e parados perdem o oxigênio dissolvido: zonas mortas se espalham e a vida marinha sufoca em massa, como no Devoniano. A vida em terra firme e no ar quase não sente.",
    severity: 0.84,
    tempDelta: 4,
    waterDelta: 0,
    color: "#38bdf8",
  },
  {
    id: "tempestade-solar",
    name: "Tempestade solar / explosão de radiação",
    realExample: "Evento Carrington e explosões de raios gama",
    whenReal: "Em 1859 o Evento Carrington queimou telégrafos; uma explosão de raios gama próxima é uma hipótese para a extinção do Ordoviciano",
    description: "Uma onda de radiação da estrela (ou de uma supernova vizinha) destrói a camada protetora da atmosfera: UV intenso queima a superfície por anos. Quem vive fundo na água ou é ativo de noite sofre bem menos.",
    severity: 0.72,
    tempDelta: 0,
    waterDelta: 0,
    color: "#facc15",
  },
  {
    id: "pandemia",
    name: "Pandemia global",
    realExample: "Peste, varíola e pandemias reais",
    whenReal: "Na Terra, patógenos já dizimaram populações inteiras — anfíbios modernos estão sumindo por um fungo global (quitridiomicose)",
    description: "Um patógeno novo se espalha pelo planeta. Espécies muito sociais, que vivem em bandos densos, transmitem a doença entre si e desabam; espécies solitárias e isoladas na água profunda têm mais chance.",
    severity: 0.76,
    tempDelta: 0,
    waterDelta: 0,
    color: "#4ade80",
  },
  {
    id: "megasseca",
    name: "Megasseca e desertificação",
    realExample: "Secas do fim do Permiano e colapso de florestas",
    whenReal: "Mudanças climáticas reais já transformaram florestas em deserto em poucos milhares de anos e secaram mares interiores inteiros",
    description: "As chuvas falham por milênios: rios e lagos secam, florestas viram deserto e o mar recua. Vida aquática e anfíbia fica presa em poças que somem; quem é pequeno e econômico sobrevive no seco.",
    severity: 0.8,
    tempDelta: 7,
    waterDelta: -14,
    color: "#fbbf24",
  },
];

// Not a random event: the player's own "kill everything" button. It is
// deliberately absolute — every living species in the world (planet and
// moons, microbes included) goes extinct, no survival roll.
export const TOTAL_EXTINCTION: CatastropheDef = {
  id: "extincao-total",
  name: "Extinção total",
  realExample: "Esterilização completa do planeta",
  whenReal: "Nunca aconteceu na Terra — nem a Grande Morte apagou tudo",
  description: "Toda a vida do mundo é apagada de uma vez: animais, plantas e micróbios, no planeta e nas luas. Depois disso só resta semear vida de novo do zero.",
  severity: 1,
  tempDelta: 0,
  waterDelta: 0,
  color: "#e5484d",
};

export function catastropheDef(id: CatastropheId): CatastropheDef {
  return CATASTROPHES.find((c) => c.id === id) ?? CATASTROPHES[0]!;
}

// How exposed one genome is to one catastrophe: 0 (almost immune) .. ~1.2.
export function catastropheVulnerability(g: Genome, stage: "microbe" | "multi", id: CatastropheId): number {
  const clampV = (v: number) => Math.min(1.35, Math.max(0.02, v));
  const big = Math.min(1, g.size / 4); // 0 small .. 1 huge
  let v = 0.6;
  switch (id) {
    case "asteroide":
      v = 0.68 + big * 0.45 - g.coldResist * 0.18 - g.intelligence * 0.12;
      if (g.diet === "photosynth") v += 0.32;
      if (g.diet === "filter") v += 0.16;
      if (g.diet === "carnivore") v += 0.12; // top of a collapsed food chain
      if (g.habitat === "water") v -= 0.12;
      break;
    case "supervulcao":
      v = 0.72 + big * 0.3 - g.coldResist * 0.3;
      if (g.habitat === "air") v += 0.2;
      if (g.habitat === "water") v -= 0.15;
      if (g.diet === "photosynth") v += 0.25;
      break;
    case "grande-morte":
      v = 0.7 + big * 0.25 + g.coldResist * 0.22;
      if (g.habitat === "water") v += 0.18; // anoxia + acidification
      if (g.diet === "filter") v += 0.15;
      break;
    case "era-glacial":
      // Cold resistance is life or death here: a species with ZERO cold
      // resistance is almost certainly wiped out by a snowball Earth,
      // while a fully cold-hardy one mostly rides it out. The old curve
      // (0.25 + 0.75) capped the kill at ~68% of the population, so a
      // cold-0 species with a big population always survived.
      v = 0.12 + Math.pow(1 - g.coldResist, 1.25) * 1.08 + big * 0.15;
      if (g.habitat === "water") v -= 0.1; // life under the ice is buffered a little
      if (g.habitat === "amphibious") v += 0.1; // shores and shallows freeze solid
      if (g.diet === "photosynth") v += 0.15; // ice blocks the light
      break;
    case "anoxia-oceanica":
      v = g.habitat === "water" ? 1.1 : g.habitat === "amphibious" ? 0.78 : g.habitat === "air" ? 0.34 : 0.44;
      if (g.diet === "filter") v += 0.15;
      break;
    case "tempestade-solar":
      v = g.habitat === "water" ? 0.4 : g.habitat === "amphibious" ? 0.74 : 1.0;
      v -= g.nightVision * 0.22; // nocturnal life hides from UV
      break;
    case "pandemia":
      v = 0.44 + g.social * 0.62 - g.intelligence * 0.1;
      if (g.habitat === "water") v -= 0.08;
      break;
    case "megasseca":
      v = g.habitat === "water" ? 1.08 : g.habitat === "amphibious" ? 0.9 : g.habitat === "air" ? 0.58 : 0.68;
      v += big * 0.18 - g.speed * 0.08; // big bodies need more water; fast ones migrate
      break;
  }
  if (stage === "microbe") v *= id === "grande-morte" ? 0.7 : 0.5; // microbes survive most mass extinctions on Earth — but not all, and not the Grande Morte
  return clampV(v);
}

export interface CatastropheOutcome {
  def: CatastropheDef;
  updates: { id: number; population: number; extinct: boolean }[];
  extinctNames: string[];
  extinctIds: number[]; // exactly the species THIS event killed — the UI shows only these, never the whole extinct list
  hitNames: string[]; // badly hit but survived
  aliveBefore: number;
  aliveAfter: number;
  text: string;
}

// Applies one catastrophe to a species list. Pure: returns population
// updates, it does not mutate the input.
// Chance (0..1) that ONE species is wiped out entirely by a catastrophe,
// before the random roll. This is the fix for "almost nothing ever dies":
// the old model only killed a FRACTION of each population and declared
// extinction only if fewer than ~90 individuals remained, so any species
// with a population in the thousands mathematically could not go extinct
// — even a zero-cold-resistance species in an ice age. Real mass
// extinctions erase whole species (75–96% of them), so extinction is now
// rolled per species from severity × vulnerability, and survivors still
// suffer the population crash.
export function catastropheExtinctionChance(
  def: CatastropheDef,
  g: Genome,
  stage: "microbe" | "multi",
): number {
  if (def.id === "extincao-total") return 1;
  const kill = Math.min(0.995, def.severity * catastropheVulnerability(g, stage, def.id));
  return Math.min(0.98, Math.max(0, (kill - 0.22) / 0.68));
}

export function applyCatastrophe(
  species: SpeciesData[],
  def: CatastropheDef,
  rng: () => number,
): CatastropheOutcome {
  const updates: CatastropheOutcome["updates"] = [];
  const extinctNames: string[] = [];
  const extinctIds: number[] = [];
  const hitNames: string[] = [];
  const alive = species.filter((s) => !s.extinct);
  for (const s of alive) {
    if (def.id === "extincao-total") {
      updates.push({ id: s.id, population: 0, extinct: true });
      extinctNames.push(s.name);
      extinctIds.push(s.id);
      continue;
    }
    const vuln = catastropheVulnerability(s.genome, s.stage, def.id);
    const kill = Math.min(0.995, def.severity * vuln * (0.88 + rng() * 0.28));
    const newPop = Math.floor(s.population * (1 - kill));
    const extinctionChance = Math.min(0.98, Math.max(0, (kill - 0.22) / 0.68));
    // A species dies if the extinction roll hits, or if the crash leaves
    // too few individuals to recover (minimum viable population).
    if (rng() < extinctionChance || newPop < 250 || (kill > 0.92 && newPop < 6000)) {
      updates.push({ id: s.id, population: 0, extinct: true });
      extinctNames.push(s.name);
      extinctIds.push(s.id);
    } else {
      if (newPop !== s.population) updates.push({ id: s.id, population: newPop, extinct: false });
      if (kill > 0.5) hitNames.push(s.name);
    }
  }
  const aliveAfter = alive.length - extinctNames.length;
  const pct = alive.length > 0 ? Math.round((extinctNames.length / alive.length) * 100) : 0;
  const text =
    def.id === "extincao-total"
      ? `${alive.length === 1 ? "Extinção total: a única espécie viva foi apagada." : `Extinção total: todas as ${alive.length} espécies vivas foram apagadas.`} O mundo está sem vida — semeie de novo na aba Vida para recomeçar.`
      : extinctNames.length > 0
        ? `${def.name}: ${extinctNames.length} de ${alive.length} espécies foram extintas (${pct}% da vida)${hitNames.length ? `; ${hitNames.slice(0, 3).join(", ")}${hitNames.length > 3 ? "…" : ""} sobreviveram por pouco` : ""}.`
        : `${def.name}: nenhuma espécie foi extinta desta vez, mas as populações desabaram.`;
  return { def, updates, extinctNames, extinctIds, hitNames, aliveBefore: alive.length, aliveAfter, text };
}

// Early evolution is sheltered from natural disasters — completely.
// A cell that has just become a multicellular being must not be wiped
// out seconds later: natural catastrophes stay OFF while the planet has
// fewer than DISASTER_MIN_SPECIES (10) multicellular species alive in
// the same era, animals and plants together. Only once that variety
// exists — a real biosphere, tens of millions of years in — do natural
// disasters switch on at the normal Earth-like cadence (one event per
// ~70 Myr). This governs disasters that fall BY THEMSELVES; a
// catastrophe the player provokes by hand in the panel always strikes,
// because that is the player's own choice.
export const DISASTER_MIN_SPECIES = 10;
// A newborn species also gets an establishment grace period: for its
// first ~12 million years population dynamics alone cannot extinguish
// it (see evolveStep), so a fresh multicellular lineage always has time
// to take hold before extinction is even possible.
export const ESTABLISHMENT_YEARS = 12_000_000;

export function isLocomotingMulticellular(s: SpeciesData): boolean {
  return s.stage === "multi" && !s.extinct && s.genome.kingdom !== "planta"
    && (s.genome.legs > 0 || s.genome.fins > 0 || s.genome.wings);
}

export function locomotingMulticellularCount(species: SpeciesData[]): number {
  return species.filter(isLocomotingMulticellular).length;
}

export function multicellularAliveCount(species: SpeciesData[]): number {
  return species.filter((s) => s.stage === "multi" && !s.extinct).length;
}

export function naturalDisastersUnlocked(species: SpeciesData[]): boolean {
  return multicellularAliveCount(species) >= DISASTER_MIN_SPECIES;
}

// Multiplier on the natural catastrophe rate: zero — off — until at
// least 10 multicellular species share the era, then the full cadence.
export function catastropheRateFactor(species: SpeciesData[]): number {
  return naturalDisastersUnlocked(species) ? 1 : 0;
}

export function naturalCatastrophePool(species: SpeciesData[]): CatastropheDef[] {
  return naturalDisastersUnlocked(species) ? CATASTROPHES : [];
}

// The Earth's five great mass extinctions, for the catastrophes panel.
export const BIG_FIVE: { name: string; when: string; loss: string; cause: string }[] = [
  { name: "Ordoviciano–Siluriano", when: "há ~444 milhões de anos", loss: "~85% das espécies", cause: "Glaciação rápida e queda do nível do mar" },
  { name: "Devoniano tardio", when: "há ~375 milhões de anos", loss: "~75% das espécies", cause: "Oceanos sem oxigênio (anoxia)" },
  { name: "Permiano — a Grande Morte", when: "há ~252 milhões de anos", loss: "~96% das espécies marinhas", cause: "Vulcanismo das Armadilhas Siberianas e aquecimento extremo" },
  { name: "Triássico–Jurássico", when: "há ~201 milhões de anos", loss: "~80% das espécies", cause: "Vulcanismo e abertura do Atlântico" },
  { name: "Cretáceo–Paleógeno (K–Pg)", when: "há ~66 milhões de anos", loss: "~75% das espécies", cause: "Asteroide de Chicxulub — fim dos dinossauros" },
];

// ---------------------------------------------------------------- genomes

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function pickAsset<T extends string>(rng: () => number, list: AssetDef<T>[]): T {
  return list[Math.floor(rng() * list.length)]!.id;
}

// A varied asset combination for a new animal, biased by how it lives:
// predators get forward/vertical eyes and jaws, prey get lateral eyes,
// swimmers get head fins and a steering tail, fliers get beaks. The bias
// is a tendency, never a uniform — two predators still differ.
export function randomAnimalAssets(rng: () => number, habitat: Habitat, diet: Diet, legs = -1): Partial<Genome> {
  // Body-plan archetypes: a new species is born reading as one kind of
  // animal — inseto (6 patas, antenas, olhos compostos, carapaça),
  // aracnídeo (8 patas, quelíceras, abdômen/ferrão), mamífero (pelo,
  // orelhas, focinho), réptil (placas/escamas, língua bifurcada), ave
  // (bico, penas, patas de ave) or peixe (guelras, escamas, nadadeira
  // caudal) — with a generic-mix minority so alien combos still appear.
  // Evolution then drifts single parts, so lineages wander between plans.
  const pick = <T extends string>(pool: T[]): T => pool[Math.floor(rng() * pool.length)]!;
  let plan: "inseto" | "aracnideo" | "mamifero" | "reptil" | "ave" | "peixe" | "generico";
  const roll = rng();
  if (habitat === "water") plan = roll < 0.82 ? "peixe" : "generico";
  else if (habitat === "air") plan = roll < 0.5 ? "ave" : roll < 0.85 ? "inseto" : "mamifero";
  else if (legs === 6) plan = roll < 0.85 ? "inseto" : "generico";
  else if (legs === 8) plan = roll < 0.85 ? "aracnideo" : "generico";
  else if (legs === 2) plan = roll < 0.55 ? "ave" : roll < 0.85 ? "reptil" : "mamifero";
  else plan = roll < 0.38 ? "mamifero" : roll < 0.68 ? "reptil" : roll < 0.8 ? "inseto" : roll < 0.9 ? "ave" : "generico";
  const base: Partial<Genome> = {
    kingdom: "animal",
    trunkStyle: "reto", canopyStyle: "redonda", leafStyle: "largas",
    fruitStyle: "nenhum", rootStyle: "normais",
    cellStyle: pickAsset(rng, CELL_STYLES),
  };
  switch (plan) {
    case "inseto":
      return { ...base,
        headShape: pick(["cabeca-inseto", "cabeca-inseto", "triangular"] as HeadShape[]),
        eyeStyle: pick(["compostos", "compostos", "ocelos", "multiplos"] as EyeStyle[]),
        mouthStyle: pick(["mandibulas-inseto", "mandibulas-inseto", "proboscide"] as MouthStyle[]),
        noseStyle: "discreto",
        earStyle: pick(["antenas-pluma", "antenas-clava", "antenas-longas", "antenas"] as EarStyle[]),
        tailStyle: pick(["segmentada", "cauda-cerdas", "fina", "ponta-de-lanca"] as TailStyle[]),
        footStyle: "patas-inseto",
        skinStyle: pick(["carapaca-inseto", "carapaca-inseto", "pele-anelada"] as SkinStyle[]),
      };
    case "aracnideo":
      return { ...base,
        headShape: pick(["cabeca-aracnideo", "cabeca-aracnideo", "redonda"] as HeadShape[]),
        eyeStyle: pick(["olhos-aranha", "olhos-aranha", "multiplos"] as EyeStyle[]),
        mouthStyle: "queliceras",
        noseStyle: "discreto",
        earStyle: pick(["nenhumas", "antenas-longas"] as EarStyle[]),
        tailStyle: pick(["abdomen-aracnideo", "abdomen-aracnideo", "ferrao-escorpiao"] as TailStyle[]),
        footStyle: "patas-aranha",
        skinStyle: pick(["carapaca-inseto", "pele-anelada", "lisa"] as SkinStyle[]),
      };
    case "mamifero":
      return { ...base,
        headShape: pick(["alongada", "redonda", "quadrada"] as HeadShape[]),
        eyeStyle: pick(diet === "carnivore"
          ? ["verticais", "redondos", "olhos-anel"] as EyeStyle[]
          : ["laterais", "pupila-horizontal", "grandes", "redondos"] as EyeStyle[]),
        mouthStyle: pick(["focinho", "focinho", "boca-larga", "tromba"] as MouthStyle[]),
        noseStyle: pick(["focinho-umido", "focinho-umido", "focinho-porco", "narinas-grandes"] as NoseStyle[]),
        earStyle: pick(["pontudas", "redondas", "longas", "orelhas-morcego", "orelhas-tufo"] as EarStyle[]),
        tailStyle: pick(["fofa", "fina", "cauda-preensil", "cauda-anelada", "grossa"] as TailStyle[]),
        footStyle: pick(["patas", "garras", "cascos", "cascos-fendidos", "pes-chatos"] as FootStyle[]),
        skinStyle: pick(["peluda", "pelo-longo", "peluda", "lisa"] as SkinStyle[]),
      };
    case "reptil":
      return { ...base,
        headShape: pick(["triangular", "achatada", "alongada"] as HeadShape[]),
        eyeStyle: pick(["verticais", "pupila-horizontal", "olhos-camaleao", "laterais"] as EyeStyle[]),
        mouthStyle: pick(["lingua-bifurcada", "mandibula", "dentes-serra", "boca-larga"] as MouthStyle[]),
        noseStyle: pick(["discreto", "narinas-grandes", "placa-nasal", "chifres-nariz"] as NoseStyle[]),
        earStyle: pick(["nenhumas", "barbatanas", "redondas"] as EarStyle[]),
        tailStyle: pick(["grossa", "cauda-anelada", "segmentada", "ponta-de-lanca"] as TailStyle[]),
        footStyle: pick(["garras", "patas-ventosa", "pes-chatos", "patas"] as FootStyle[]),
        skinStyle: pick(["placas-reptil", "escamosa", "casco", "couraca"] as SkinStyle[]),
      };
    case "ave":
      return { ...base,
        headShape: pick(["cabeca-ave", "cabeca-ave", "cabeca-coruja"] as HeadShape[]),
        eyeStyle: pick(["grandes", "redondos", "laterais", "olhos-anel"] as EyeStyle[]),
        mouthStyle: pick(diet === "carnivore"
          ? ["bico-gancho", "bico-curvo", "bico"] as MouthStyle[]
          : ["bico", "bico-curvo", "bico-achatado"] as MouthStyle[]),
        noseStyle: "narinas-tubo",
        earStyle: pick(["penas-ouvido", "orelhas-tufo", "nenhumas"] as EarStyle[]),
        tailStyle: pick(["cauda-penas-leque", "cauda-penas-longa", "fina"] as TailStyle[]),
        footStyle: pick(["patas-ave", "patas-ave", "patas-membrana"] as FootStyle[]),
        skinStyle: "penas",
      };
    case "peixe":
      return { ...base,
        headShape: pick(["cabeca-peixe", "cabeca-peixe", "cabeca-martelo", "achatada"] as HeadShape[]),
        eyeStyle: pick(["laterais", "olhos-anel", "olhos-telescopio", "redondos"] as EyeStyle[]),
        mouthStyle: pick(diet === "filter"
          ? ["boca-larga", "boca-sugadora"] as MouthStyle[]
          : ["boca-sugadora", "dentes-serra", "boca-larga", "focinho"] as MouthStyle[]),
        noseStyle: pick(["discreto", "narinas-tubo", "placa-nasal"] as NoseStyle[]),
        earStyle: pick(["guelras", "guelras", "barbatanas"] as EarStyle[]),
        tailStyle: pick(["nadadeira-vertical", "nadadeira-vertical", "nadadeira-horizontal", "leme"] as TailStyle[]),
        footStyle: "patas",
        skinStyle: pick(["escamas-peixe", "escamas-peixe", "lisa", "pele-anelada"] as SkinStyle[]),
      };
    default: {
      const eyePool: EyeStyle[] = diet === "carnivore"
        ? ["verticais", "redondos", "grandes", "multiplos", "compostos"]
        : diet === "herbivore"
          ? ["laterais", "grandes", "pupila-horizontal", "pedunculados"]
          : ["redondos", "grandes", "pequenos", "multiplos", "laterais", "olhos-anel"];
      const mouthPool: MouthStyle[] = habitat === "air"
        ? ["bico", "bico-curvo", "focinho", "sem-focinho"]
        : diet === "carnivore"
          ? ["mandibula", "dentes-serra", "focinho", "boca-larga", "bico-gancho"]
          : diet === "filter"
            ? ["boca-larga", "boca-sugadora", "sem-focinho"]
            : ["focinho", "boca-larga", "sem-focinho", "tromba", "bico-achatado"];
      const earPool: EarStyle[] = habitat === "water"
        ? ["guelras", "barbatanas", "antenas", "nenhumas"]
        : habitat === "air"
          ? ["penas-ouvido", "antenas-pluma", "pontudas", "nenhumas"]
          : ["pontudas", "redondas", "longas", "antenas-longas", "orelhas-tufo", "nenhumas"];
      return { ...base,
        headShape: pickAsset(rng, HEAD_SHAPES),
        eyeStyle: pick(eyePool),
        mouthStyle: pick(mouthPool),
        noseStyle: pickAsset(rng, NOSE_STYLES),
        earStyle: pick(earPool),
        tailStyle: habitat === "water"
          ? pick(["nadadeira-vertical", "leme", "grossa", "segmentada"] as TailStyle[])
          : pick(["fina", "grossa", "fofa", "cauda-anelada", "cauda-preensil"] as TailStyle[]),
        footStyle: pickAsset(rng, FOOT_STYLES),
        skinStyle: habitat === "water"
          ? pick(["escamas-peixe", "lisa", "escamosa", "casco"] as SkinStyle[])
          : pickAsset(rng, SKIN_STYLES),
      };
    }
  }
}

export function randomPlantAssets(rng: () => number, habitat: Habitat = "land"): Partial<Genome> {
  // Plant archetypes, like the animal body plans: in water a lineage is
  // born as coral, alga or kelp; on land as árvore, arbusto, cacto,
  // samambaia, musgo, cipó, bambu, palmeira, conífera, cogumelo ou
  // carnívora — coherent parts first, evolution drifts them after.
  const pick = <T extends string>(pool: T[]): T => pool[Math.floor(rng() * pool.length)]!;
  const base: Partial<Genome> = {
    kingdom: "planta",
    headShape: "redonda", eyeStyle: "redondos", mouthStyle: "sem-focinho",
    noseStyle: "discreto", earStyle: "nenhumas", tailStyle: "fina",
    footStyle: "patas", skinStyle: "lisa",
    cellStyle: pickAsset(rng, CELL_STYLES),
  };
  if (habitat === "water") {
    const roll = rng();
    if (roll < 0.38) return { ...base, // coral
      trunkStyle: "tronco-coral",
      canopyStyle: pick(["ramos-coral", "leque-coral"] as CanopyStyle[]),
      leafStyle: "folhas-coral",
      fruitStyle: pick(["polipos-coral", "polipos-coral", "esporos"] as FruitStyle[]),
      rootStyle: "base-coral",
    };
    if (roll < 0.72) return { ...base, // alga
      trunkStyle: "caule-alga",
      canopyStyle: pick(["laminas-alga", "espiral"] as CanopyStyle[]),
      leafStyle: pick(["laminas-onduladas", "folhas-fita"] as LeafStyle[]),
      fruitStyle: pick(["esporos", "esporos-pendentes", "nenhum"] as FruitStyle[]),
      rootStyle: "fixador-alga",
    };
    return { ...base, // kelp / alga gigante
      trunkStyle: pick(["caule-alga", "fino"] as TrunkStyle[]),
      canopyStyle: pick(["copa-kelp", "laminas-alga"] as CanopyStyle[]),
      leafStyle: pick(["laminas-onduladas", "largas", "folhas-fita"] as LeafStyle[]),
      fruitStyle: pick(["esporos-pendentes", "esporos"] as FruitStyle[]),
      rootStyle: pick(["fixador-alga", "expostas"] as RootStyle[]),
    };
  }
  const roll = rng();
  if (roll < 0.16) return { ...base, // arbusto
    trunkStyle: "caule-arbusto",
    canopyStyle: pick(["copa-arbusto", "copa-espinhosa"] as CanopyStyle[]),
    leafStyle: pick(["redondas", "serrilhadas", "folhas-coracao"] as LeafStyle[]),
    fruitStyle: pick(["bagas", "flores", "frutos", "frutos-espinhosos"] as FruitStyle[]),
    rootStyle: pick(["raizes-arbusto", "raizes-rasteiras"] as RootStyle[]),
  };
  if (roll < 0.26) return { ...base, // cacto
    trunkStyle: "tronco-cacto", canopyStyle: "copa-cacto", leafStyle: "espinhos-cacto",
    fruitStyle: pick(["flores", "frutos", "bagas"] as FruitStyle[]), rootStyle: "raizes-cacto",
  };
  if (roll < 0.36) return { ...base, // samambaia
    trunkStyle: "caule-samambaia", canopyStyle: "copa-samambaia", leafStyle: "folhas-samambaia",
    fruitStyle: pick(["esporos", "esporos-pendentes", "nenhum"] as FruitStyle[]),
    rootStyle: pick(["rizoma", "raizes-rasteiras"] as RootStyle[]),
  };
  if (roll < 0.44) return { ...base, // musgo / fungo
    trunkStyle: "tronco-musgo",
    canopyStyle: pick(["copa-musgo", "cogumelo"] as CanopyStyle[]),
    leafStyle: "folhas-musgo",
    fruitStyle: pick(["cogumelos", "esporos"] as FruitStyle[]),
    rootStyle: "tapete-musgo",
  };
  if (roll < 0.52) return { ...base, // carnívora
    trunkStyle: "caule-carnivora", canopyStyle: "copa-carnivora", leafStyle: "folhas-carnivoras",
    fruitStyle: pick(["flores-trombeta", "flores-estrela", "nenhum"] as FruitStyle[]),
    rootStyle: pick(["raizes-tuberosas", "rizoma"] as RootStyle[]),
  };
  if (roll < 0.6) return { ...base, // cipó
    trunkStyle: "cipo-rasteiro", canopyStyle: "copa-cipo",
    leafStyle: pick(["folhas-coracao", "largas"] as LeafStyle[]),
    fruitStyle: pick(["vagens", "flores-trombeta", "bagas"] as FruitStyle[]),
    rootStyle: "raizes-rasteiras",
  };
  if (roll < 0.68) return { ...base, // bambu
    trunkStyle: "caule-bambu",
    canopyStyle: pick(["pendente", "redonda"] as CanopyStyle[]),
    leafStyle: pick(["folhas-fita", "lanceta"] as LeafStyle[]),
    fruitStyle: pick(["sementes-aladas", "nenhum"] as FruitStyle[]),
    rootStyle: "rizoma",
  };
  if (roll < 0.78) return { ...base, // palmeira
    trunkStyle: pick(["tronco-anelado", "torto"] as TrunkStyle[]), canopyStyle: "palmeira",
    leafStyle: pick(["folhas-leque", "lanceta"] as LeafStyle[]),
    fruitStyle: pick(["frutos-cacho", "frutos"] as FruitStyle[]),
    rootStyle: pick(["expostas", "aereas"] as RootStyle[]),
  };
  if (roll < 0.88) return { ...base, // conífera
    trunkStyle: pick(["reto", "fino"] as TrunkStyle[]), canopyStyle: "conica",
    leafStyle: pick(["agulhas", "folhas-agulha-longa"] as LeafStyle[]),
    fruitStyle: "pinhas", rootStyle: "normais",
  };
  return { ...base, // árvore clássica, peças sorteadas do catálogo terrestre
    trunkStyle: pickPlantAsset(rng, TRUNK_STYLES, habitat),
    canopyStyle: pickPlantAsset(rng, CANOPY_STYLES, habitat),
    leafStyle: pickPlantAsset(rng, LEAF_STYLES, habitat),
    fruitStyle: pickPlantAsset(rng, FRUIT_STYLES, habitat),
    rootStyle: pickPlantAsset(rng, ROOT_STYLES, habitat),
  };
}

// Genomes saved before the asset system carry every default pick, which is
// exactly why every animal had the same face. On load they get a
// deterministic varied combination derived from the species id, so each
// saved species keeps its own face from then on (the corrected genome is
// written back by the repair pass in App).
export function isLegacyAssetGenome(g: Genome): boolean {
  return g.kingdom === "animal" && g.headShape === "alongada" && g.eyeStyle === "redondos"
    && g.mouthStyle === "focinho" && g.noseStyle === "focinho-escuro" && g.earStyle === "pontudas"
    && g.tailStyle === "fina" && g.footStyle === "patas" && g.skinStyle === "lisa";
}

export function legacyAssetGenome(g: Genome, speciesId: number): Genome {
  const rng = mulberry32((speciesId * 2654435761) >>> 0);
  return sanitizeForHabitat({ ...g, ...randomAnimalAssets(rng, g.habitat, g.diet) });
}

export function microbeGenome(rng: () => number, kingdom: Kingdom = "animal"): Genome {
  const plant = kingdom === "planta";
  return {
    bodyLen: 1, bodyWid: 1, bodyHgt: 1, neckLen: 0, headSize: 0.6, snoutLen: 0,
    tailLen: 0.4, tailSegments: 3, legs: 0, legLen: 0, fins: 0, wings: false,
    horns: 0, spikes: 0, dorsalPlates: 0, sailHeight: 0, crest: "none", tusks: false,
    tailClub: false, legThickness: 1.4, arms: 0, armLen: 0.55, posture: "horizontal",
    spineSegments: 7, spineCurve: 0, spineOffsets: [0, 0, 0, 0, 0, 0, 0], boneOffsets: defaultBoneOffsets(),
    ears: 0,
    kingdom,
    headShape: "redonda", eyeStyle: "redondos", mouthStyle: "sem-focinho",
    noseStyle: "discreto", earStyle: "nenhumas", tailStyle: "fina",
    footStyle: "patas", skinStyle: "lisa",
    trunkStyle: "reto", canopyStyle: "redonda", leafStyle: "largas",
    fruitStyle: "nenhum", rootStyle: "normais",
    cellStyle: pickAsset(rng, CELL_STYLES),
    bioluminescence: defaultBioluminescence(),
    // Plant cells are photosynthetic greens/teals; animal cells wander the
    // whole colour wheel. Both lineages are seeded together (see seedLife)
    // so trees evolve from their own cells, in the cell phase, alongside
    // the animals — they no longer just appear as decoration.
    hue: plant ? 0.24 + rng() * 0.22 : rng(),
    sat: 0.55, light: 0.55, bellyLight: 0.7,
    pattern: "plain", habitat: "water", waterLevel: "rasa", diet: "photosynth", body: "planeta", size: 0.02,
    speed: 0.2, aggression: 0, social: 0.3, intelligence: 0, nightVision: 0.2, coldResist: 0.3,
    reasoning: 0, activity: defaultActivitySchedule(0.2), life: { metabolism: 0.7, fertility: 0.9, lifespan: 0.1, parentalCare: 0, immunity: 0.4, senses: 0.2, thermoregulation: 0.1 },
    migration: defaultMigrationPlan(), preyMenu: [], preyFamiliarity: [], dietPlan: defaultDietPlan(), hybridParents: [], mergedFrom: [],
  };
}

// Anatomy must match the medium the animal lives in: fins and flukes are
// aquatic equipment. A land animal never grows fins, a fully aquatic one
// has no legs, and wings belong to fliers. Every genome that evolution,
// the editor or a fixing mutation produces passes through here, so a
// terrestrial species can never show up with fins or a tail fluke.
// Fill/clamp the vital-function, reasoning, migration and prey-menu
// fields whatever their source (old saves carry sentinel -1 / missing
// objects; the editor and evolution write real values). Legacy species
// derive sensible vitals from the body they already have instead of all
// becoming identical: big animals live longer and reproduce slower,
// social/intelligent ones care for their young, cold-hardy ones
// thermoregulate better.
export function normalizeLifeFunctions(g: Genome): LifeFunctions {
  const src = (g.life ?? {}) as Partial<LifeFunctions>;
  const pick = (v: number | undefined, derived: number) =>
    clamp(typeof v === "number" && v >= 0 ? v : derived, 0, 1);
  const plant = g.kingdom === "planta";
  return {
    metabolism: pick(src.metabolism, plant ? 0.45 : clamp(0.75 - g.size * 0.09 + g.speed * 0.12, 0.15, 0.95)),
    fertility: pick(src.fertility, plant ? 0.65 : clamp(0.85 - g.size * 0.14, 0.1, 0.95)),
    lifespan: pick(src.lifespan, plant ? 0.7 : clamp(0.25 + g.size * 0.13 + g.intelligence * 0.2, 0.05, 0.95)),
    parentalCare: pick(src.parentalCare, plant ? 0.15 : clamp(g.social * 0.45 + g.intelligence * 0.4, 0, 0.9)),
    immunity: pick(src.immunity, 0.5),
    senses: pick(src.senses, plant ? 0.4 : clamp(0.35 + g.nightVision * 0.4 + g.ears * 0.25, 0.1, 0.95)),
    thermoregulation: pick(src.thermoregulation, clamp(0.3 + g.coldResist * 0.5 + (g.skinStyle === "peluda" ? 0.15 : 0), 0.05, 0.95)),
  };
}

export function normalizeMigrationPlan(g: Genome): MigrationPlan {
  const src = (g.migration ?? defaultMigrationPlan()) as Partial<MigrationPlan>;
  const validZones: ClimateZone[] = ["quente", "meio", "fria"];
  const origin = normalizeRoutePoint(src.origin);
  // Drawn routes: up to 4, up to 24 placed points each. An empty route
  // survives normalization — it is the one the player just created on
  // the globe and has not placed points on yet.
  const routes: MigrationRoute[] = (Array.isArray(src.routes) ? src.routes : [])
    .slice(0, 4)
    .map((r, i) => {
      const raw = (r ?? {}) as Partial<MigrationRoute>;
      const points: RoutePoint[] = [];
      for (const p of Array.isArray(raw.points) ? raw.points : []) {
        const point = normalizeRoutePoint(p);
        if (!point) continue;
        const prev = points[points.length - 1];
        if (prev && routePointAngle(prev, point) < 0.02) continue;
        points.push(point);
        if (points.length >= 24) break;
      }
      return {
        id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 24) : `rota-${i + 1}`,
        name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 30) : `Rota ${i + 1}`,
        roundTrip: raw.roundTrip !== false,
        points,
      };
    });
  const drawn = routes.filter((r) => r.points.length >= 1);
  // Once a route is drawn on the globe, the zone stops are DERIVED from
  // the line (origin zone, then each point's zone in order) so the
  // population engine and food web keep reading the zones it crosses.
  // With no drawn route, the legacy zone-list route stands as saved.
  const stops = drawn.length > 0
    ? [origin?.zone, ...drawn.flatMap((r) => r.points.map((p) => p.zone))]
      .filter((z): z is ClimateZone => !!z)
      // One route: keep the zone sequence along the line. Several
      // routes: just the set of zones they cross, in first-seen order.
      .filter((z, i, arr) => drawn.length > 1 ? arr.indexOf(z) === i : i === 0 || z !== arr[i - 1])
      .slice(0, 12)
    : (Array.isArray(src.stops) ? src.stops : [])
      .filter((z): z is ClimateZone => validZones.includes(z as ClimateZone))
      .filter((z, i, arr) => i === 0 || z !== arr[i - 1])
      .slice(0, 6);
  const plan: MigrationPlan = {
    enabled: !!src.enabled && (drawn.length >= 1 || stops.length >= 2),
    mode: src.mode === "circular" || src.mode === "sazonal" ? src.mode : "ida-volta",
    stops,
    origin,
    routes,
    trigger: src.trigger === "clima" || src.trigger === "fome" || src.trigger === "sede" || src.trigger === "reproducao" ? src.trigger : "estacao",
    restStops: src.restStops !== false,
    group: src.group !== false,
  };
  // Only winged or swimming animals migrate this way: if the body loses
  // its wings/fins (editor, habitat transition), the route pauses
  // instead of a land walker suddenly flying the route.
  if (!migrationEligible(g)) plan.enabled = false;
  return plan;
}

export function sanitizeForHabitat(g: Genome): Genome {
  const out = { ...g };
  // Skeleton fields are clamped to their editor ranges whatever the source.
  out.legThickness = clamp(out.legThickness || 1.4, 0.6, 2.2);
  out.arms = out.arms >= 2 ? 2 : 0;
  out.armLen = clamp(out.armLen || 0.55, 0.15, 1.1);
  out.spineSegments = Math.round(clamp(out.spineSegments || 7, 3, 12));
  out.spineCurve = Number.isFinite(out.spineCurve) ? out.spineCurve : 0; // unclamped: raising the spine has no ceiling
  out.spineOffsets = normalizeSpineOffsets(out.spineOffsets, out.spineSegments);
  out.boneOffsets = normalizeBoneOffsets(out.boneOffsets, out.tailSegments);
  // Reasoning: legacy genomes (sentinel -1 / missing) derive it from the
  // old intelligence so nobody's species changes personality on load.
  out.reasoning = clamp(
    typeof out.reasoning === "number" && out.reasoning >= 0 ? out.reasoning : (out.intelligence || 0) * 1.15,
    0, 2);
  out.intelligence = clamp(Math.min(1, out.reasoning), 0, 1);
  // Rotina: legacy genomes (startHour sentinel -1) derive diurno /
  // noturno / crepuscular from the night vision they already had.
  out.activity = normalizeActivitySchedule(out.activity, out.nightVision);
  out.life = normalizeLifeFunctions(out);
  out.preyMenu = [...new Set((Array.isArray(out.preyMenu) ? out.preyMenu : [])
    .filter((id) => Number.isInteger(id) && id > 0))].slice(0, 8);
  out.preyFamiliarity = (Array.isArray(out.preyFamiliarity) ? out.preyFamiliarity : [])
    .filter((f) => f && Number.isInteger(f.speciesId) && f.speciesId > 0)
    .map((f) => ({ speciesId: f.speciesId, level: clamp(f.level || 0, 0, 1) }))
    .slice(0, 12);
  out.dietPlan = normalizeDietPlan(out.dietPlan);
  // Light organs: genomes saved before bioluminescence existed open with
  // none — nobody's species starts glowing just because the game updated.
  out.bioluminescence = normalizeBioluminescence(out.bioluminescence);
  // Nível de água: genoma antigo ("auto") ganha um nível coerente com o
  // corpo; espécie de terra/ar guarda o nível para se um dia virar
  // aquática, mas quem manda é o habitat.
  if (out.waterLevel !== "rasa" && out.waterLevel !== "media" && out.waterLevel !== "profunda") {
    out.waterLevel = deriveWaterLevel(out);
  }
  const cleanIds = (v: unknown, cap: number): number[] => [...new Set((Array.isArray(v) ? v : [])
    .filter((id): id is number => Number.isInteger(id) && (id as number) > 0))].slice(0, cap);
  out.hybridParents = cleanIds(out.hybridParents, 2);
  out.mergedFrom = cleanIds(out.mergedFrom, 12);
  // An exact plant choice is also a menu species (familiarity, food web
  // and reachability all key off preyMenu), so keep the two in sync.
  for (const choice of out.dietPlan.plantFoods) {
    if (!out.preyMenu.includes(choice.speciesId) && out.preyMenu.length < 8) {
      out.preyMenu.push(choice.speciesId);
    }
  }
  if (out.kingdom === "planta") {
    // A plant is rooted: no legs, fins, wings or arms, whatever the
    // habitat — an aquatic plant is kelp/algae, a land one a tree.
    out.legs = 0;
    out.fins = 0;
    out.wings = false;
    out.arms = 0;
    out.posture = "horizontal";
    out.diet = "photosynth";
    if (out.habitat === "air") out.habitat = "land";
    // The parts decide the medium for the locked ones: picking coral or
    // algae parts in the editor puts the plant in the water; picking
    // cactus/shrub/fern/moss/carnivore parts takes it out of the water.
    const plantParts = [out.trunkStyle, out.canopyStyle, out.leafStyle, out.fruitStyle, out.rootStyle];
    if (plantParts.some((p) => AQUATIC_PLANT_PARTS.has(p))) out.habitat = "water";
    else if (out.habitat === "water" && plantParts.some((p) => TERRESTRIAL_PLANT_PARTS.has(p))) out.habitat = "land";
    out.reasoning = 0; // plants respond to stimuli, they do not reason
    out.intelligence = 0;
    out.preyMenu = [];
    out.dietPlan = defaultDietPlan(); // plants live off light, not a menu
    out.migration = { ...defaultMigrationPlan(), stops: out.migration?.stops ?? [] };
    return out;
  }
  if (out.habitat === "water") {
    out.legs = 0;
    out.wings = false;
    out.arms = 0; // swimmers paddle with fins, not arms
    out.posture = "horizontal";
    if (out.fins < 2) out.fins = 2;
  } else if (out.habitat === "land") {
    out.fins = 0;
    out.wings = false;
    if (out.legs === 0) out.legs = 4;
  } else if (out.habitat === "air") {
    out.fins = 0;
    out.wings = true;
    out.arms = 0; // the forelimbs ARE the wings
    out.posture = "horizontal";
    if (out.legs === 0) out.legs = 2;
  } else {
    // amphibious: small paddling fins are fine, never a full fin set
    out.fins = Math.min(out.fins, 2);
    out.wings = false;
    if (out.legs === 0) out.legs = 4;
  }
  // Asset picks obey the medium too: head fins and a steering tail are
  // aquatic equipment; a trunk (tromba) needs land to forage on.
  if (out.earStyle === "barbatanas" && out.habitat !== "water" && out.habitat !== "amphibious") out.earStyle = "pontudas";
  if (out.tailStyle === "leme" && out.habitat !== "water") out.tailStyle = "grossa";
  if (out.mouthStyle === "tromba" && (out.habitat === "water" || out.habitat === "air")) out.mouthStyle = "focinho";
  // New body-plan parts obey the medium too: a fish tail fin and gills
  // are aquatic equipment, feather tails and feathers never go fully
  // aquatic, beaks/quelíceras/stings belong to land and air, and an
  // amphibious animal keeps at most its 2 small fins (never a full
  // fish tail). The editor presets set habitat+parts together.
  const wet = out.habitat === "water" || out.habitat === "amphibious";
  if ((out.tailStyle === "nadadeira-vertical" || out.tailStyle === "nadadeira-horizontal") && out.habitat !== "water") out.tailStyle = "grossa";
  if (out.earStyle === "guelras" && !wet) out.earStyle = "nenhumas";
  if (out.skinStyle === "escamas-peixe" && !wet) out.skinStyle = "escamosa";
  if (out.mouthStyle === "boca-sugadora" && !wet) out.mouthStyle = "boca-larga";
  if (out.headShape === "cabeca-peixe" && !wet) out.headShape = "alongada";
  if (out.headShape === "cabeca-martelo" && out.habitat !== "water") out.headShape = "achatada";
  if ((out.tailStyle === "cauda-penas-leque" || out.tailStyle === "cauda-penas-longa") && out.habitat === "water") out.tailStyle = "leme";
  if (out.skinStyle === "penas" && out.habitat === "water") out.skinStyle = "lisa";
  if (out.skinStyle === "pelo-longo" && out.habitat === "water") out.skinStyle = "lisa";
  if (out.skinStyle === "casco" && out.habitat === "air") out.skinStyle = "couraca";
  if (["bico-curvo", "bico-achatado", "bico-gancho", "queliceras", "mandibulas-inseto", "proboscide"].includes(out.mouthStyle)
    && out.habitat === "water") out.mouthStyle = "focinho";
  if ((out.tailStyle === "abdomen-aracnideo" || out.tailStyle === "ferrao-escorpiao")
    && (out.habitat === "water" || out.habitat === "air")) out.tailStyle = "segmentada";
  if (out.footStyle === "patas-membrana" && out.habitat === "air") out.footStyle = "patas-ave";
  if ((out.footStyle === "patas-inseto" || out.footStyle === "patas-aranha") && out.habitat === "water") out.footStyle = "patas";
  // An upright or theropod skeleton stands on exactly two hind legs.
  if (out.posture !== "horizontal" && out.legs > 0) out.legs = 2;
  out.migration = normalizeMigrationPlan(out);
  return out;
}

// Editor patches: the option the player just tapped ALWAYS wins.
// sanitizeForHabitat alone silently undid explicit picks — a plant
// whose parts were terrestrial (arbusto, cacto…) could never be moved
// to Água, because the parts forced the habitat back to Terra, and a
// land animal tapping "Guelras" watched "Sem orelhas" light up instead.
// Here the conflict is resolved in favour of the tapped option: a new
// habitat converts incompatible parts to their equivalent in the new
// medium, and a new part pulls the habitat to a medium where it fits.
export function applyEditorPatch(current: Genome, patch: Partial<Genome>): Genome {
  const out: Genome = { ...current, ...patch };
  const habitatPicked = patch.habitat !== undefined && patch.habitat !== current.habitat;

  if (out.kingdom === "planta") {
    if (patch.habitat !== undefined) {
      if (out.habitat === "water") {
        // Terrestrial parts become their aquatic equivalents, so Água
        // sticks instead of bouncing back to Terra.
        const trunk: Partial<Record<TrunkStyle, TrunkStyle>> = {
          "caule-arbusto": "caule-alga", "tronco-cacto": "tronco-coral",
          "caule-bambu": "caule-alga", "caule-samambaia": "caule-alga",
          "caule-carnivora": "tronco-coral", "cipo-rasteiro": "caule-alga",
          "tronco-musgo": "tronco-coral",
        };
        const canopy: Partial<Record<CanopyStyle, CanopyStyle>> = {
          "copa-arbusto": "laminas-alga", "copa-espinhosa": "ramos-coral",
          "copa-samambaia": "laminas-alga", "copa-cacto": "ramos-coral",
          "copa-carnivora": "leque-coral", "copa-musgo": "copa-kelp",
          "copa-cipo": "copa-kelp",
        };
        const leaf: Partial<Record<LeafStyle, LeafStyle>> = {
          "espinhos-cacto": "folhas-coral", "folhas-carnivoras": "folhas-coral",
          "folhas-musgo": "laminas-onduladas",
        };
        out.trunkStyle = trunk[out.trunkStyle] ?? out.trunkStyle;
        out.canopyStyle = canopy[out.canopyStyle] ?? out.canopyStyle;
        out.leafStyle = leaf[out.leafStyle] ?? out.leafStyle;
        if (out.fruitStyle === "cogumelos") out.fruitStyle = "polipos-coral";
        if (out.rootStyle === "raizes-cacto") out.rootStyle = "fixador-alga";
        if (out.rootStyle === "tapete-musgo") out.rootStyle = "base-coral";
      } else {
        // Terra/Margens: aquatic parts become land equivalents.
        if (out.trunkStyle === "caule-alga") out.trunkStyle = "fino";
        if (out.trunkStyle === "tronco-coral") out.trunkStyle = "ramificado";
        if (out.canopyStyle === "leque-coral" || out.canopyStyle === "ramos-coral") out.canopyStyle = "redonda";
        if (out.canopyStyle === "laminas-alga" || out.canopyStyle === "copa-kelp") out.canopyStyle = "pendente";
        if (out.leafStyle === "laminas-onduladas") out.leafStyle = "folhas-fita";
        if (out.leafStyle === "folhas-coral") out.leafStyle = "largas";
        if (out.fruitStyle === "polipos-coral") out.fruitStyle = "flores";
        if (out.rootStyle === "base-coral") out.rootStyle = "normais";
        if (out.rootStyle === "fixador-alga") out.rootStyle = "expostas";
      }
    }
    return sanitizeForHabitat(out);
  }

  if (habitatPicked || patch.habitat !== undefined) {
    // The habitat was tapped: keep it, and convert the parts that only
    // exist in another medium to their closest equivalent here.
    if (out.habitat === "water") {
      if (out.skinStyle === "penas" || out.skinStyle === "pelo-longo") out.skinStyle = "escamas-peixe";
      if (out.tailStyle === "cauda-penas-leque" || out.tailStyle === "cauda-penas-longa") out.tailStyle = "leme";
      if (["bico-curvo", "bico-achatado", "bico-gancho", "queliceras", "mandibulas-inseto", "proboscide"].includes(out.mouthStyle)) out.mouthStyle = "focinho";
      if (out.mouthStyle === "tromba") out.mouthStyle = "focinho";
      if (out.tailStyle === "abdomen-aracnideo" || out.tailStyle === "ferrao-escorpiao") out.tailStyle = "segmentada";
      if (out.footStyle === "patas-inseto" || out.footStyle === "patas-aranha") out.footStyle = "patas-ventosa";
    } else {
      const wet = out.habitat === "amphibious";
      if (out.earStyle === "barbatanas" && !wet) out.earStyle = "pontudas";
      if (out.earStyle === "guelras" && !wet) out.earStyle = "nenhumas";
      if (out.tailStyle === "leme" || out.tailStyle === "nadadeira-vertical" || out.tailStyle === "nadadeira-horizontal") out.tailStyle = "grossa";
      if (out.skinStyle === "escamas-peixe" && !wet) out.skinStyle = "escamosa";
      if (out.mouthStyle === "boca-sugadora" && !wet) out.mouthStyle = "boca-larga";
      if (out.headShape === "cabeca-peixe" && !wet) out.headShape = "alongada";
      if (out.headShape === "cabeca-martelo") out.headShape = "achatada";
      if (out.mouthStyle === "tromba" && out.habitat === "air") out.mouthStyle = "focinho";
      if (out.skinStyle === "casco" && out.habitat === "air") out.skinStyle = "couraca";
      if ((out.tailStyle === "abdomen-aracnideo" || out.tailStyle === "ferrao-escorpiao") && out.habitat === "air") out.tailStyle = "segmentada";
      if (out.footStyle === "patas-membrana" && out.habitat === "air") out.footStyle = "patas-ave";
    }
    return sanitizeForHabitat(out);
  }

  // A part was tapped: if it only fits another medium, the habitat
  // follows the part (the same deal the Asas tile already made), so the
  // tapped tile is the one that lights up.
  const dry = out.habitat === "land" || out.habitat === "air";
  if (patch.earStyle === "barbatanas" && dry) out.habitat = "amphibious";
  if (patch.earStyle === "guelras" && dry) out.habitat = "amphibious";
  if (patch.tailStyle === "leme" && out.habitat !== "water") out.habitat = "water";
  if ((patch.tailStyle === "nadadeira-vertical" || patch.tailStyle === "nadadeira-horizontal") && out.habitat !== "water") out.habitat = "water";
  if (patch.mouthStyle === "tromba" && (out.habitat === "water" || out.habitat === "air")) out.habitat = "amphibious";
  if (patch.skinStyle === "escamas-peixe" && dry) out.habitat = "amphibious";
  if (patch.mouthStyle === "boca-sugadora" && dry) out.habitat = "amphibious";
  if (patch.headShape === "cabeca-peixe" && dry) out.habitat = "amphibious";
  if (patch.headShape === "cabeca-martelo" && out.habitat !== "water") out.habitat = "water";
  if ((patch.tailStyle === "cauda-penas-leque" || patch.tailStyle === "cauda-penas-longa") && out.habitat === "water") out.habitat = "land";
  if ((patch.skinStyle === "penas" || patch.skinStyle === "pelo-longo") && out.habitat === "water") out.habitat = "land";
  if (patch.skinStyle === "casco" && out.habitat === "air") out.habitat = "land";
  if (patch.mouthStyle && ["bico-curvo", "bico-gancho", "queliceras", "mandibulas-inseto", "proboscide"].includes(patch.mouthStyle) && out.habitat === "water") out.habitat = "land";
  if (patch.mouthStyle === "bico-achatado" && out.habitat === "water") out.habitat = "amphibious";
  if ((patch.tailStyle === "abdomen-aracnideo" || patch.tailStyle === "ferrao-escorpiao") && (out.habitat === "water" || out.habitat === "air")) out.habitat = "land";
  if (patch.footStyle === "patas-membrana" && out.habitat === "air") out.habitat = "amphibious";
  if ((patch.footStyle === "patas-inseto" || patch.footStyle === "patas-aranha") && out.habitat === "water") out.habitat = "land";
  // Fin count: a full fin set is a swimmer; no fins at all is not.
  if (patch.fins !== undefined) {
    if (patch.fins > 2 && out.habitat !== "water") out.habitat = "water";
    else if (patch.fins > 0 && dry) out.habitat = "amphibious";
    else if (patch.fins === 0 && out.habitat === "water") out.habitat = "amphibious";
  }
  if (patch.legs !== undefined && patch.legs > 0 && out.habitat === "water") out.habitat = "amphibious";
  if (patch.arms !== undefined && patch.arms > 0 && (out.habitat === "water" || out.habitat === "air")) out.habitat = "land";
  if (patch.posture !== undefined && patch.posture !== "horizontal" && (out.habitat === "water" || out.habitat === "air")) out.habitat = "land";
  return sanitizeForHabitat(out);
}

export function randomMultiGenome(rng: () => number, habitat: Habitat): Genome {
  const aquatic = habitat === "water";
  // Skeleton first: some land lineages stand up. Theropods (T-Rex style)
  // tilt forward on two thick hind legs with tiny arms; bipeds (Godzilla
  // style) stand upright with usable arms. The rest keep the classic
  // horizontal quadruped/multi-leg back.
  const postureRoll = rng();
  const posture: Genome["posture"] = !aquatic && habitat !== "air" && postureRoll < 0.16
    ? "theropod"
    : !aquatic && habitat !== "air" && postureRoll < 0.26
      ? "biped"
      : "horizontal";
  const upright = posture !== "horizontal";
  const diet = (["herbivore", "carnivore", "omnivore", "filter"] as const)[Math.floor(rng() * 4)]!;
  const nightVision = rng();
  const legCount = aquatic ? 0 : upright ? 2 : [2, 4, 4, 6, 8][Math.floor(rng() * 5)]!;
  return sanitizeForHabitat({
    bodyLen: 0.8 + rng() * 1.6,
    bodyWid: 0.5 + rng() * 0.7,
    bodyHgt: 0.5 + rng() * 0.7,
    neckLen: rng() * 0.7,
    headSize: 0.35 + rng() * 0.45,
    snoutLen: rng() * 0.7,
    tailLen: upright ? 1.2 + rng() * 1.4 : 0.3 + rng() * 1.6, // upright bodies balance on a heavy tail
    tailSegments: 3 + Math.floor(rng() * 6),
    legs: legCount,
    legLen: 0.3 + rng() * 0.8,
    legThickness: upright ? 1.5 + rng() * 0.6 : 1.1 + rng() * 0.7,
    arms: upright ? 2 : rng() < 0.15 ? 2 : 0,
    armLen: posture === "theropod" ? 0.2 + rng() * 0.25 : 0.4 + rng() * 0.5,
    posture,
    spineSegments: 5 + Math.floor(rng() * 6),
    spineCurve: (rng() - 0.5) * 1.1,
    spineOffsets: randomSpineOffsets(rng, 7), // resampled to spineSegments by sanitize
    boneOffsets: defaultBoneOffsets(),
    fins: aquatic ? 2 + Math.floor(rng() * 4) : habitat === "amphibious" ? Math.floor(rng() * 3) : 0,
    wings: habitat === "air",
    horns: rng() < 0.3 ? 1 + Math.floor(rng() * 2) : 0,
    spikes: rng() < 0.35 ? 2 + Math.floor(rng() * 6) : 0,
    dorsalPlates: rng() < 0.3 ? 3 + Math.floor(rng() * 7) : 0,
    sailHeight: rng() < 0.12 ? 0.45 + rng() * 0.55 : 0,
    crest: rng() < 0.18 ? (rng() < 0.5 ? "crest" : "frill") : "none",
    tusks: rng() < 0.3,
    tailClub: rng() < 0.2,
    ears: rng() * 0.6,
    ...randomAnimalAssets(rng, habitat, diet, legCount),
    bioluminescence: randomBioluminescence(rng, habitat, "animal", nightVision),
    hue: rng(),
    sat: 0.35 + rng() * 0.5,
    light: 0.3 + rng() * 0.35,
    bellyLight: 0.55 + rng() * 0.35,
    pattern: (["plain", "stripes", "spots"] as const)[Math.floor(rng() * 3)]!,
    habitat,
    waterLevel: aquatic ? randomWaterLevel(rng) : habitat === "amphibious" ? "rasa" as WaterLevel : "media" as WaterLevel,
    diet,
    body: "planeta",    size: 0.3 + rng() * 2.2,
    speed: 0.3 + rng() * 0.7,
    aggression: rng(),
    social: rng(),
    intelligence: rng() * 0.5,
    nightVision,
    coldResist: rng(),
    reasoning: Math.pow(rng(), 1.6) * 0.85, // most wild species irrational; a few near-rational
    activity: randomActivitySchedule(rng, nightVision),
    life: {
      metabolism: 0.3 + rng() * 0.55, fertility: 0.25 + rng() * 0.65,
      lifespan: 0.2 + rng() * 0.65, parentalCare: rng() * 0.75,
      immunity: 0.3 + rng() * 0.55, senses: 0.3 + rng() * 0.6,
      thermoregulation: 0.25 + rng() * 0.65,
    },
    // Some fliers/swimmers are born migratory, with a simple seasonal
    // route the player can reprogramme in the editor.
    migration: (habitat === "air" || habitat === "water") && rng() < 0.45
      ? {
          enabled: true, mode: "ida-volta" as const,
          stops: (rng() < 0.5 ? ["quente", "meio", "fria"] : ["fria", "meio", "quente"]) as ClimateZone[],
          origin: null, routes: [],
          trigger: "estacao" as const, restStops: true, group: true,
        }
      : defaultMigrationPlan(),
    preyMenu: [], preyFamiliarity: [], dietPlan: defaultDietPlan(), hybridParents: [], mergedFrom: [],
  } as Genome);
}

// A multicellular plant: a tree (or kelp, in water) assembled from the
// plant asset lists. bodyLen/bodyHgt double as trunk height / canopy
// spread so the editor sliders and mutations have something to push.
export function randomPlantGenome(rng: () => number, habitat: Habitat): Genome {
  const aquatic = habitat === "water";
  return sanitizeForHabitat({
    bodyLen: 1 + rng() * 1.6, // trunk height
    bodyWid: 0.5 + rng() * 0.9, // canopy spread
    bodyHgt: 0.6 + rng() * 0.9,
    neckLen: 0, headSize: 0.6, snoutLen: 0,
    tailLen: 0, tailSegments: 0,
    legs: 0, legLen: 0, fins: 0, wings: false,
    horns: 0, spikes: 0, dorsalPlates: 0, sailHeight: 0, crest: "none", tusks: false,
    tailClub: false, legThickness: 1.2, arms: 0, armLen: 0.55, posture: "horizontal",
    spineSegments: 7, spineCurve: (rng() - 0.5) * 0.8, spineOffsets: [0, 0, 0, 0, 0, 0, 0], boneOffsets: defaultBoneOffsets(),
    ears: 0,
    ...randomPlantAssets(rng, aquatic ? "water" : habitat === "air" ? "land" : habitat),
    bioluminescence: randomBioluminescence(rng, aquatic ? "water" : habitat === "air" ? "land" : habitat, "planta"),
    // Mostly greens and teals, sometimes an alien purple/red canopy.
    hue: rng() < 0.78 ? 0.22 + rng() * 0.24 : rng(),
    sat: 0.4 + rng() * 0.45,
    light: 0.3 + rng() * 0.3,
    bellyLight: 0.55 + rng() * 0.3,
    pattern: (["plain", "spots", "stripes"] as const)[Math.floor(rng() * 3)]!,
    habitat: aquatic ? "water" : habitat === "air" ? "land" : habitat,
    waterLevel: aquatic ? (rng() < 0.62 ? "rasa" as WaterLevel : "media" as WaterLevel) : "rasa" as WaterLevel,
    diet: "photosynth",
    body: "planeta",
    size: 0.7 + rng() * 2.1,
    speed: 0.05,
    aggression: 0,
    social: 0.4 + rng() * 0.5,
    intelligence: 0,
    nightVision: rng() * 0.4,
    coldResist: rng(),
    reasoning: 0,
    // Plants live by the light; a few open their flowers at dusk/night.
    activity: rng() < 0.78 ? { ...ACTIVITY_PRESET.diurno }
      : rng() < 0.6 ? { ...ACTIVITY_PRESET.crepuscular } : { ...ACTIVITY_PRESET.noturno },
    life: {
      metabolism: 0.3 + rng() * 0.5, fertility: 0.35 + rng() * 0.6,
      lifespan: 0.4 + rng() * 0.55, parentalCare: rng() * 0.3,
      immunity: 0.3 + rng() * 0.55, senses: 0.25 + rng() * 0.5,
      thermoregulation: 0.3 + rng() * 0.6,
    },
    migration: defaultMigrationPlan(), preyMenu: [], preyFamiliarity: [], dietPlan: defaultDietPlan(), hybridParents: [], mergedFrom: [],
  } as Genome);
}

export function mutateGenome(g: Genome, rng: () => number): Genome {
  const m = (v: number, amt: number, lo: number, hi: number) => clamp(v + (rng() - 0.5) * 2 * amt, lo, hi);
  const out: Genome = { ...g };
  out.bodyLen = m(g.bodyLen, 0.35, 0.5, 3.2);
  out.bodyWid = m(g.bodyWid, 0.2, 0.3, 1.6);
  out.bodyHgt = m(g.bodyHgt, 0.2, 0.3, 1.6);
  out.neckLen = m(g.neckLen, 0.25, 0, 1.4);
  out.headSize = m(g.headSize, 0.15, 0.2, 1.1);
  out.snoutLen = m(g.snoutLen, 0.25, 0, 1.3);
  out.tailLen = m(g.tailLen, 0.4, 0, 2.6);
  out.tailSegments = clamp(g.tailSegments + (rng() < 0.3 ? (rng() < 0.5 ? -1 : 1) : 0), 0, 10);
  out.legLen = m(g.legLen, 0.25, 0.1, 1.6);
  out.legThickness = m(g.legThickness, 0.25, 0.6, 2.2);
  out.armLen = m(g.armLen, 0.2, 0.15, 1.1);
  out.spineSegments = Math.round(clamp(g.spineSegments + (rng() < 0.22 ? (rng() < 0.5 ? -1 : 1) : 0), 3, 12));
  out.spineCurve = g.spineCurve + (rng() - 0.5) * 0.6; // drift, never snap a sculpted spine back to a cap
  // The moulded spine drifts too: a couple of vertebrae shift a little,
  // so descendants' backs slowly diverge from the parent's shape.
  out.spineOffsets = normalizeSpineOffsets(g.spineOffsets, out.spineSegments).map((v) =>
    v + (rng() < 0.4 ? (rng() - 0.5) * 0.35 : 0));
  // Moulded joints are inherited too, drifting a little like the spine.
  out.boneOffsets = normalizeBoneOffsets(g.boneOffsets, out.tailSegments);
  const driftPair = (p: BonePair): BonePair => [
    p[0] + (rng() < 0.3 ? (rng() - 0.5) * 0.16 : 0),
    p[1] + (rng() < 0.3 ? (rng() - 0.5) * 0.16 : 0),
  ];
  out.boneOffsets.skull = driftPair(out.boneOffsets.skull);
  out.boneOffsets.legs = out.boneOffsets.legs.map((leg) => ({
    hip: driftPair(leg.hip), knee: driftPair(leg.knee), ankle: driftPair(leg.ankle),
  }));
  out.boneOffsets.elbow = driftPair(out.boneOffsets.elbow);
  out.boneOffsets.tail = out.boneOffsets.tail.map((v, i) => (i === 0 ? 0 : v + (rng() < 0.3 ? (rng() - 0.5) * 0.16 : 0)));
  // Rare skeleton shifts: arms appear, or a horizontal back starts to
  // rise — one step at a time (horizontal -> theropod -> biped), never a
  // jump straight from quadruped to fully upright.
  if (rng() < 0.05 && (g.habitat === "land" || g.habitat === "amphibious")) out.arms = g.arms >= 2 ? 0 : 2;
  if (rng() < 0.045 && (g.habitat === "land" || g.habitat === "amphibious")) {
    const order: Genome["posture"][] = ["horizontal", "theropod", "biped"];
    const i = order.indexOf(g.posture);
    out.posture = order[clamp(i + (rng() < 0.6 ? 1 : -1), 0, 2)]!;
    if (out.posture !== "horizontal" && out.tailLen < 0.9) out.tailLen = 0.9; // balance tail grows in
  }
  out.ears = m(g.ears, 0.2, 0, 1);
  out.hue = (g.hue + (rng() - 0.5) * 0.25 + 1) % 1;
  out.sat = m(g.sat, 0.2, 0.1, 1);
  out.light = m(g.light, 0.12, 0.15, 0.8);
  out.bellyLight = clamp(out.light + 0.15 + rng() * 0.2, 0.2, 0.95);
  out.size = m(g.size, 0.5, 0.15, 4);
  out.speed = m(g.speed, 0.25, 0.1, 1.4);
  out.aggression = m(g.aggression, 0.3, 0, 1);
  out.social = m(g.social, 0.3, 0, 1);
  out.intelligence = m(g.intelligence, 0.2, 0, 1);
  // Reasoning drifts slowly — crossing into rational takes many
  // generations of selection, it never jumps in one mutation.
  out.reasoning = clamp((g.reasoning ?? g.intelligence) + (rng() - 0.47) * 0.14, 0, 2);
  out.intelligence = Math.min(1, out.reasoning);
  // Vital functions drift too: metabolism, fertility, lifespan, care,
  // immunity, senses and thermoregulation all evolve.
  out.life = { ...normalizeLifeFunctions(g) };
  for (const k of Object.keys(out.life) as (keyof LifeFunctions)[]) {
    out.life[k] = m(out.life[k], 0.14, 0, 1);
  }
  out.migration = normalizeMigrationPlan(g);
  out.preyMenu = [...(g.preyMenu ?? [])];
  out.preyFamiliarity = (g.preyFamiliarity ?? []).map((f) => ({ ...f }));
  out.dietPlan = cloneDietPlan(g.dietPlan); // the programmed diet is inherited
  // Light organs drift like everything else: colour and strength wander,
  // the style rarely swaps, a glowing lineage can lose the light, and a
  // dark-water / nocturnal lineage can gain it from scratch.
  {
    const bio = normalizeBioluminescence(g.bioluminescence);
    out.bioluminescence = {
      ...bio,
      hue: (bio.hue + (rng() - 0.5) * 0.12 + 1) % 1,
      intensity: m(bio.intensity, 0.16, 0.05, 1),
      density: m(bio.density, 0.18, 0.05, 1),
      size: m(bio.size, 0.18, 0.05, 1),
    };
    if (bio.style === "nenhuma") {
      const gainChance = g.habitat === "water" ? 0.055
        : g.nightVision > 0.6 ? 0.04
          : g.kingdom === "planta" ? 0.018 : 0.022;
      if (rng() < gainChance) {
        const gained = randomBioluminescence(() => 0, g.habitat, g.kingdom, g.nightVision);
        out.bioluminescence = gained.style === "nenhuma"
          ? { ...out.bioluminescence, style: g.habitat === "water" ? "lanternas" : "pontos" }
          : { ...gained, hue: out.bioluminescence.hue };
      }
    } else if (rng() < 0.018) {
      out.bioluminescence = { ...out.bioluminescence, style: "nenhuma" };
    } else if (rng() < 0.05) {
      const styles: BioluminescenceStyle[] = ["pontos", "faixas", "lanternas", "antenas", "dorsal", "barriga", "cauda", "rosto"];
      out.bioluminescence = { ...out.bioluminescence, style: styles[Math.floor(rng() * styles.length)]! };
    }
    if (rng() < 0.04) {
      const modes: BioluminescenceMode[] = ["noite", "sempre", "pulsante", "piscante", "alarme"];
      out.bioluminescence = { ...out.bioluminescence, mode: modes[Math.floor(rng() * modes.length)]! };
    }
  }
  out.hybridParents = [...(g.hybridParents ?? [])]; // ancestry is inherited as-is
  out.mergedFrom = [...(g.mergedFrom ?? [])];
  out.nightVision = m(g.nightVision, 0.3, 0, 1);
  out.coldResist = m(g.coldResist, 0.3, 0, 1);
  // The routine drifts too: active hours slide a little each
  // generation, and rarely the whole rhythm steps diurno ->
  // crepuscular -> noturno (or back), night vision following it.
  out.activity = normalizeActivitySchedule(g.activity, g.nightVision);
  if (rng() < 0.35) {
    out.activity = normalizeActivitySchedule({
      ...out.activity,
      startHour: out.activity.startHour + (rng() < 0.5 ? -1 : 1),
      endHour: out.activity.endHour + (rng() < 0.5 ? -1 : 1),
    }, out.nightVision);
  }
  if (g.kingdom !== "planta" && rng() < 0.045) {
    const order: ActivityPattern[] = ["diurno", "crepuscular", "noturno"];
    const i = order.indexOf(out.activity.pattern);
    if (i >= 0) {
      const next = order[clamp(i + (rng() < 0.55 ? 1 : -1), 0, 2)]!;
      out.activity = { ...ACTIVITY_PRESET[next] };
      out.nightVision = clamp(out.nightVision + (next === "noturno" ? 0.18 : next === "diurno" ? -0.14 : 0.05), 0, 1);
    }
  }
  if (rng() < 0.18) out.pattern = (["plain", "stripes", "spots"] as const)[Math.floor(rng() * 3)]!;
  if (rng() < 0.12) out.horns = clamp(g.horns + (rng() < 0.5 ? -1 : 1), 0, 3);
  if (rng() < 0.12) out.spikes = clamp(g.spikes + Math.floor((rng() - 0.4) * 5), 0, 8);
  if (rng() < 0.1) out.fins = clamp(g.fins + (rng() < 0.5 ? -1 : 1), 0, 6);
  if (rng() < 0.1) out.dorsalPlates = Math.round(clamp(g.dorsalPlates + Math.floor((rng() - 0.4) * 6), 0, 10));
  if (rng() < 0.07) out.sailHeight = rng() < 0.3 ? 0 : clamp(g.sailHeight + 0.3 + rng() * 0.5, 0, 1);
  else if (g.sailHeight > 0) out.sailHeight = m(g.sailHeight, 0.12, 0, 1);
  if (rng() < 0.05) out.crest = (["none", "crest", "frill"] as const)[Math.floor(rng() * 3)]!;
  if (rng() < 0.06) out.tusks = !g.tusks;
  if (rng() < 0.06) out.tailClub = !g.tailClub;
  // Habitat shifts are rare but are how life colonizes new mediums. They
  // move ONE step at a time (water <-> amphibious <-> land -> air): like
  // the whales' ancestors, a lineage first frequents the new medium and
  // only later lives fully in it — never a jump straight from land to sea.
  if (rng() < 0.07) {
    const order: Habitat[] = ["water", "amphibious", "land", "air"];
    const i = order.indexOf(g.habitat);
    const ni = clamp(i + (rng() < 0.5 ? -1 : 1), 0, 3);
    out.habitat = order[ni]!;
  }
  // O nível de água também evolui um degrau por vez (rasa <-> média
  // <-> profunda): uma linhagem de rio pode virar de mar, e a de mar
  // pode descer para o abismo — com a visão noturna acompanhando.
  if (out.habitat === "water" && rng() < 0.09) {
    const order: WaterLevel[] = ["rasa", "media", "profunda"];
    const i = order.indexOf(waterLevelOf(g));
    const ni = Math.min(2, Math.max(0, i + (rng() < 0.5 ? -1 : 1)));
    out.waterLevel = order[ni]!;
    if (ni === 2) out.nightVision = Math.min(1, out.nightVision + 0.16);
    if (ni === 0) out.nightVision = Math.max(0, out.nightVision - 0.08);
  }
  if (rng() < 0.1 && g.kingdom !== "planta") out.diet = (["herbivore", "carnivore", "omnivore", "filter"] as const)[Math.floor(rng() * 4)]!;
  // Asset drift: the face and body parts themselves evolve. Each asset
  // list has a small chance to swap to a different pick, so over millions
  // of years a lineage's eyes, mouth, ears, tail, feet and skin — or a
  // plant's trunk, canopy, leaves, fruit and roots — visibly change
  // instead of every species keeping the same face forever.
  if (g.kingdom === "planta") {
    if (rng() < 0.16) out.trunkStyle = pickPlantAsset(rng, TRUNK_STYLES, out.habitat);
    if (rng() < 0.16) out.canopyStyle = pickPlantAsset(rng, CANOPY_STYLES, out.habitat);
    if (rng() < 0.14) out.leafStyle = pickPlantAsset(rng, LEAF_STYLES, out.habitat);
    if (rng() < 0.14) out.fruitStyle = pickPlantAsset(rng, FRUIT_STYLES, out.habitat);
    if (rng() < 0.12) out.rootStyle = pickPlantAsset(rng, ROOT_STYLES, out.habitat);
    out.horns = 0; out.spikes = 0; out.dorsalPlates = 0; out.sailHeight = 0;
    out.crest = "none"; out.tusks = false; out.tailClub = false; out.tailLen = 0;
    out.speed = 0.05; out.aggression = 0; out.intelligence = 0; out.reasoning = 0;
    if (out.habitat === "air") out.habitat = "land";
  } else {
    if (rng() < 0.13) out.headShape = pickAsset(rng, HEAD_SHAPES);
    if (rng() < 0.13) out.eyeStyle = pickAsset(rng, EYE_STYLES);
    if (rng() < 0.11) out.mouthStyle = pickAsset(rng, MOUTH_STYLES);
    if (rng() < 0.1) out.noseStyle = pickAsset(rng, NOSE_STYLES);
    if (rng() < 0.12) out.earStyle = pickAsset(rng, EAR_STYLES);
    if (rng() < 0.12) out.tailStyle = pickAsset(rng, TAIL_STYLES);
    if (rng() < 0.1) out.footStyle = pickAsset(rng, FOOT_STYLES);
    if (rng() < 0.1) out.skinStyle = pickAsset(rng, SKIN_STYLES);
  }
  if (rng() < 0.08) out.cellStyle = pickAsset(rng, CELL_STYLES);
  return sanitizeForHabitat(out);
}

// ---------------------------------------------------------------- divergence
// Speciation is RARE and, when it happens, the daughter lineage has spent
// millions of years isolated in a different niche — so it must LOOK
// different, not like a clone with a new name. divergeGenome takes the
// parent's genome, adds ordinary background variation, then pushes it
// hard along ONE ecological direction (gigantism, dwarfism, predator,
// armoured grazer, runner, display, nocturnal intelligence, a habitat
// step, an upright skeleton...) with several coordinated, visible
// changes at once. But the family's signature — posture, leg plan, coat
// pattern, hue family and the parent's most distinctive ornament — is
// inherited, so the two still read as species of the same family. It returns the
// list of main differences so the event log can say what actually changed.

export function divergeGenome(
  world: WorldData,
  parent: Genome,
  rng: () => number,
): { genome: Genome; differences: string[]; familyTrait: string } {
  const g = mutateGenome(parent, rng);
  const diffs: string[] = [];
  if (parent.kingdom === "planta") {
    // Plant speciation: a new tree form — trunk, canopy, leaves, fruit and
    // roots reshuffled hard, size pushed one way, keeping the family's
    // leaf style and colour family so the kinship still reads.
    const roll = rng();
    if (roll < 0.3) {
      g.size = clamp(parent.size * 1.8, 0.15, 4);
      g.bodyLen = clamp(g.bodyLen + 0.7, 0.5, 3.2);
      g.trunkStyle = rng() < 0.5 ? "grosso" : "fino";
      diffs.push("árvore bem mais alta e imponente");
    } else if (roll < 0.55) {
      g.size = clamp(parent.size * 0.45, 0.15, 4);
      g.canopyStyle = rng() < 0.5 ? "pendente" : "espiral";
      diffs.push("arbusto baixo de copa espalhada");
    } else if (roll < 0.8) {
      g.fruitStyle = parent.fruitStyle === "frutos" ? "flores" : "frutos";
      g.canopyStyle = pickPlantAsset(rng, CANOPY_STYLES, g.habitat);
      diffs.push("copa nova, cheia de " + (g.fruitStyle === "frutos" ? "frutos coloridos" : "flores"));
    } else if (parent.habitat === "land" && world.waterPct > 15) {
      g.habitat = rng() < 0.5 ? "amphibious" : "water";
      if (g.habitat === "water") {
        const aqua = randomPlantAssets(rng, "water");
        g.trunkStyle = aqua.trunkStyle!; g.canopyStyle = aqua.canopyStyle!;
        g.leafStyle = aqua.leafStyle!; g.fruitStyle = aqua.fruitStyle!; g.rootStyle = aqua.rootStyle!;
      } else {
        g.trunkStyle = "fino"; g.canopyStyle = "pendente"; g.rootStyle = "aereas";
      }
      diffs.push(g.habitat === "water" ? "virou planta aquática, tipo alga gigante" : "passou a viver nas margens, com raízes aéreas");
    } else if (parent.habitat !== "land") {
      g.habitat = "land";
      const terra = randomPlantAssets(rng, "land");
      g.trunkStyle = terra.trunkStyle!; g.canopyStyle = terra.canopyStyle!;
      g.leafStyle = terra.leafStyle!; g.fruitStyle = terra.fruitStyle!; g.rootStyle = terra.rootStyle!;
      diffs.push("saiu da água e virou árvore de terra firme");
    } else {
      g.canopyStyle = parent.canopyStyle === "conica" ? "guarda-chuva" : "conica";
      g.coldResist = clamp(g.coldResist + 0.35, 0, 1);
      diffs.push("copa em outro formato, adaptada a outro clima");
    }
    if (rng() < 0.7) g.trunkStyle = pickPlantAsset(rng, TRUNK_STYLES, g.habitat);
    if (rng() < 0.6) g.rootStyle = pickPlantAsset(rng, ROOT_STYLES, g.habitat);
    if (rng() < 0.5) g.fruitStyle = pickPlantAsset(rng, FRUIT_STYLES, g.habitat);
    // Leaf style is the family signature — usually. Sometimes the
    // daughter's leaves change too, or a whole kingdom would share one
    // leaf shape forever.
    if (rng() < 0.45) g.leafStyle = pickPlantAsset(rng, LEAF_STYLES, g.habitat);
    else g.leafStyle = parent.leafStyle;
    const hueShiftP = 0.05 + rng() * 0.08;
    g.hue = (parent.hue + (rng() < 0.5 ? -hueShiftP : hueShiftP) + 1) % 1;
    diffs.push("outro tom de verde, da mesma família de cores");
    // A daughter tree can also take up glowing at night — lanterns in
    // the canopy to call pollinators after dark — or lose the light.
    if (normalizeBioluminescence(parent.bioluminescence).style === "nenhuma" && rng() < 0.22) {
      g.bioluminescence = {
        style: (["lanternas", "pontos", "rosto", "faixas"] as BioluminescenceStyle[])[Math.floor(rng() * 4)]!,
        hue: 0.38 + rng() * 0.3, intensity: 0.55 + rng() * 0.45,
        density: 0.4 + rng() * 0.6, size: 0.4 + rng() * 0.6,
        mode: rng() < 0.5 ? "noite" : "pulsante", purpose: "atrair",
      };
      diffs.push("estruturas bioluminescentes: acende no escuro e chama animais à noite");
    } else if (normalizeBioluminescence(parent.bioluminescence).style !== "nenhuma" && rng() < 0.12) {
      g.bioluminescence = { ...normalizeBioluminescence(g.bioluminescence), style: "nenhuma" };
      diffs.push("perdeu o brilho noturno da mãe");
    }
    return {
      genome: sanitizeForHabitat(g),
      differences: diffs,
      familyTrait: g.leafStyle === parent.leafStyle
        ? assetLabel(LEAF_STYLES, parent.leafStyle).toLowerCase() + " da família"
        : "a família de cores e o jeito de crescer",
    };
  }
  const landish = parent.habitat === "land" || parent.habitat === "amphibious";

  interface Direction {
    eligible: boolean;
    apply: () => void;
  }
  const directions: Direction[] = [
    {
      eligible: parent.size < 2.6,
      apply: () => {
        g.size = clamp(parent.size * 1.85, 0.15, 4);
        g.bodyWid = clamp(g.bodyWid + 0.38, 0.3, 1.6);
        g.bodyHgt = clamp(g.bodyHgt + 0.3, 0.3, 1.6);
        g.legThickness = clamp(g.legThickness + 0.4, 0.6, 2.2);
        g.speed = clamp(g.speed - 0.18, 0.1, 1.4);
        diffs.push("bem maior e mais robusta");
      },
    },
    {
      eligible: parent.size > 0.55,
      apply: () => {
        g.size = clamp(parent.size * 0.42, 0.15, 4);
        g.bodyLen = clamp(g.bodyLen * 0.78, 0.5, 3.2);
        g.speed = clamp(g.speed + 0.3, 0.1, 1.4);
        g.intelligence = clamp(g.intelligence + 0.12, 0, 1);
        diffs.push("bem menor, leve e ágil");
      },
    },
    {
      eligible: parent.diet !== "filter" && parent.diet !== "photosynth",
      apply: () => {
        g.diet = "carnivore";
        g.snoutLen = clamp(g.snoutLen + 0.58, 0, 1.3);
        g.headSize = clamp(g.headSize + 0.14, 0.2, 1.1);
        g.aggression = clamp(g.aggression + 0.4, 0, 1);
        g.speed = clamp(g.speed + 0.28, 0.1, 1.4);
        if (g.horns === 0) g.horns = 1;
        diffs.push("focinho longo de predadora, mais agressiva e veloz");
      },
    },
    {
      eligible: true,
      apply: () => {
        if (parent.habitat !== "water") g.diet = "herbivore";
        g.dorsalPlates = Math.round(clamp(Math.max(g.dorsalPlates, 4) + 3, 0, 10));
        g.spikes = Math.round(clamp(g.spikes + 3, 0, 8));
        g.size = clamp(g.size * 1.28, 0.15, 4);
        g.speed = clamp(g.speed - 0.15, 0.1, 1.4);
        g.crest = g.crest === "none" ? "frill" : g.crest;
        diffs.push("placas e espinhos de blindagem nas costas");
      },
    },
    {
      eligible: landish && parent.legs > 0,
      apply: () => {
        g.legLen = clamp(g.legLen + 0.68, 0.1, 1.6);
        g.bodyWid = clamp(g.bodyWid - 0.22, 0.3, 1.6);
        g.tailLen = clamp(g.tailLen + 0.75, 0, 2.6);
        g.neckLen = clamp(g.neckLen + 0.25, 0, 1.4);
        g.speed = clamp(g.speed + 0.38, 0.1, 1.4);
        diffs.push("pernas longas de corredora, corpo esguio e cauda de equilíbrio");
      },
    },
    {
      eligible: landish,
      apply: () => {
        g.neckLen = clamp(g.neckLen + 0.85, 0, 1.4);
        g.headSize = clamp(g.headSize - 0.1, 0.2, 1.1);
        g.legLen = clamp(g.legLen + 0.3, 0.1, 1.6);
        g.size = clamp(g.size * 1.22, 0.15, 4);
        g.diet = "herbivore";
        diffs.push("pescoço muito mais longo para pastar no alto");
      },
    },
    {
      eligible: true,
      apply: () => {
        if (rng() < 0.55) g.sailHeight = clamp(Math.max(g.sailHeight, 0.7) + 0.25, 0, 1);
        else g.crest = parent.crest === "frill" ? "crest" : "frill";
        g.ears = clamp(g.ears + 0.45, 0, 1);
        g.sat = clamp(g.sat + 0.3, 0.1, 1);
        diffs.push("vela/crista de exibição bem visível e cores chamativas");
      },
    },
    {
      eligible: true,
      apply: () => {
        g.nightVision = clamp(g.nightVision + 0.5, 0, 1);
        g.intelligence = clamp(g.intelligence + 0.32, 0, 1);
        g.ears = clamp(g.ears + 0.4, 0, 1);
        g.light = clamp(g.light - 0.2, 0.15, 0.8);
        g.social = g.social > 0.5 ? clamp(g.social - 0.45, 0, 1) : clamp(g.social + 0.45, 0, 1);
        // The nocturnal daughter often carries her own light: photophores
        // to talk, lure or startle in the dark she now lives in.
        if (normalizeBioluminescence(g.bioluminescence).style === "nenhuma" && rng() < 0.72) {
          const glowStyles: BioluminescenceStyle[] = parent.habitat === "water"
            ? ["lanternas", "faixas", "barriga", "antenas"]
            : ["pontos", "dorsal", "cauda", "rosto", "antenas"];
          g.bioluminescence = {
            style: glowStyles[Math.floor(rng() * glowStyles.length)]!,
            hue: 0.38 + rng() * 0.3, intensity: 0.6 + rng() * 0.4,
            density: 0.45 + rng() * 0.55, size: 0.4 + rng() * 0.6,
            mode: rng() < 0.45 ? "piscante" : rng() < 0.5 ? "pulsante" : "noite",
            purpose: rng() < 0.5 ? "comunicacao" : "reproducao",
          };
          diffs.push("estruturas bioluminescentes que brilham no escuro");
        }
        diffs.push("noturna, de orelhas grandes e bem mais inteligente");
      },
    },
    {
      eligible: parent.habitat === "water",
      apply: () => {
        g.tailLen = clamp(g.tailLen + 0.95, 0, 2.6);
        g.bodyLen = clamp(g.bodyLen + 0.75, 0.5, 3.2);
        g.fins = Math.round(clamp(g.fins + 2, 0, 6));
        g.speed = clamp(g.speed + 0.32, 0.1, 1.4);
        diffs.push("corpo e cauda de nadadora de longas distâncias");
      },
    },
    {
      eligible: parent.habitat === "water" && parent.diet !== "filter",
      apply: () => {
        g.diet = "filter";
        g.headSize = clamp(g.headSize + 0.32, 0.2, 1.1);
        g.snoutLen = clamp(g.snoutLen + 0.3, 0, 1.3);
        g.size = clamp(g.size * 1.9, 0.15, 4);
        g.aggression = clamp(g.aggression - 0.4, 0, 1);
        diffs.push("filtradora gigante de boca enorme e temperamento manso");
      },
    },
    {
      // One habitat step, whale-style — never a jump across mediums.
      eligible:
        (parent.habitat === "land" && world.waterPct > 8) ||
        (parent.habitat === "amphibious" && world.waterPct > 15) ||
        (parent.habitat === "water" && world.waterPct < 90),
      apply: () => {
        if (parent.habitat === "land") {
          g.habitat = "amphibious";
          g.fins = Math.max(1, g.fins);
          g.legLen = clamp(g.legLen - 0.15, 0.1, 1.6);
          g.tailLen = clamp(g.tailLen + 0.35, 0, 2.6);
          diffs.push("passou a viver entre a terra e a água, com patas em forma de remo");
        } else if (parent.habitat === "amphibious" && rng() < 0.6) {
          g.habitat = "water";
          g.legs = 0;
          g.fins = Math.round(clamp(g.fins + 3, 0, 6));
          g.tailLen = clamp(g.tailLen + 0.45, 0, 2.6);
          diffs.push("virou totalmente aquática, sem pernas e com nadadeiras");
        } else if (parent.habitat === "water") {
          g.habitat = "amphibious";
          g.legs = 4;
          g.legLen = 0.4;
          g.fins = Math.min(g.fins, 2);
          diffs.push("passou a frequentar as margens, com patas curtas");
        } else {
          g.habitat = "land";
          g.fins = 0;
          g.legLen = clamp(g.legLen + 0.3, 0.1, 1.6);
          diffs.push("virou totalmente terrestre, sem nadadeiras");
        }
      },
    },
    {
      eligible: landish && parent.arms < 2,
      apply: () => {
        g.arms = 2;
        g.armLen = clamp(0.65 + rng() * 0.35, 0.15, 1.1);
        g.intelligence = clamp(g.intelligence + 0.3, 0, 1);
        g.size = clamp(g.size * 1.18, 0.15, 4);
        diffs.push("braços longos e livres para agarrar e cavar, bem mais inteligente");
      },
    },
    {
      // The reasoning leap: a lineage that starts planning, remembering
      // places and teaching its young — irrational becomes rational.
      eligible: parent.reasoning < 1.7,
      apply: () => {
        g.reasoning = clamp(parent.reasoning + 0.45 + rng() * 0.3, 0, 2);
        g.intelligence = Math.min(1, g.reasoning);
        g.headSize = clamp(g.headSize + 0.16, 0.2, 1.1);
        g.life.parentalCare = clamp(g.life.parentalCare + 0.3, 0, 1);
        g.life.lifespan = clamp(g.life.lifespan + 0.18, 0, 1);
        g.social = clamp(g.social + 0.2, 0, 1);
        diffs.push(g.reasoning >= 0.7 && parent.reasoning < 0.7
          ? "cérebro maior: virou RACIONAL — planeja, lembra lugares e ensina os filhotes"
          : "bem mais inteligente, com cuidado parental longo");
      },
    },
    {
      // A migratory lineage: winged/swimming daughter that programmes a
      // seasonal route between climate zones.
      eligible: migrationEligible(parent) && !parent.migration.enabled,
      apply: () => {
        g.migration = {
          enabled: true, mode: "ida-volta",
          stops: rng() < 0.5 ? ["quente", "meio", "fria"] : ["fria", "meio", "quente"],
          origin: null, routes: [],
          trigger: "estacao", restStops: true, group: true,
        };
        g.speed = clamp(g.speed + 0.22, 0.1, 1.4);
        g.life.metabolism = clamp(g.life.metabolism + 0.15, 0, 1);
        g.life.senses = clamp(g.life.senses + 0.2, 0, 1);
        diffs.push(parent.wings
          ? "migratória: voa em bando entre a zona quente e a fria, seguindo a estação"
          : "migratória: nada em cardume entre as zonas do planeta, seguindo a estação");
      },
    },
    {
      eligible: parent.tailLen > 0.5,
      apply: () => {
        g.tailClub = true;
        g.tailLen = clamp(g.tailLen + 0.55, 0, 2.6);
        g.spikes = Math.round(clamp(g.spikes + 3, 0, 8));
        g.size = clamp(g.size * 1.2, 0.15, 4);
        diffs.push("maça óssea na ponta da cauda para se defender");
      },
    },
  ];

  const pool = directions.filter((d) => d.eligible);
  pool[Math.floor(rng() * pool.length)]!.apply();

  // The FACE diverges too: a daughter species never keeps the mother's
  // exact face. At least the eyes and one more head asset change, plus
  // tail/feet/skin — while the family ornament below is kept.
  const reroll = <T extends string>(list: AssetDef<T>[], current: T): T => {
    for (let i = 0; i < 6; i++) {
      const v = pickAsset(rng, list);
      if (v !== current) return v;
    }
    return current;
  };
  g.eyeStyle = reroll(EYE_STYLES, parent.eyeStyle);
  if (rng() < 0.75) g.mouthStyle = reroll(MOUTH_STYLES, parent.mouthStyle);
  if (rng() < 0.6) g.headShape = reroll(HEAD_SHAPES, parent.headShape);
  if (rng() < 0.55) g.earStyle = reroll(EAR_STYLES, parent.earStyle);
  if (rng() < 0.5) g.noseStyle = reroll(NOSE_STYLES, parent.noseStyle);
  if (rng() < 0.65) g.tailStyle = reroll(TAIL_STYLES, parent.tailStyle);
  if (rng() < 0.5) g.footStyle = reroll(FOOT_STYLES, parent.footStyle);
  if (rng() < 0.45) g.skinStyle = reroll(SKIN_STYLES, parent.skinStyle);
  diffs.push(
    "cara nova: " + assetLabel(EYE_STYLES, g.eyeStyle).toLowerCase()
    + ", " + assetLabel(MOUTH_STYLES, g.mouthStyle).toLowerCase()
    + " e " + assetLabel(TAIL_STYLES, g.tailStyle).toLowerCase(),
  );

  // Colour shifts clearly, but stays in the family's hue range, and the
  // coat PATTERN is inherited — a striped family stays striped, like real
  // related species. Saturation/lightness move more than the hue itself.
  const hueShift = 0.09 + rng() * 0.09;
  g.hue = (parent.hue + (rng() < 0.5 ? -hueShift : hueShift) + 1) % 1;
  g.sat = clamp(parent.sat + (rng() < 0.5 ? -0.28 : 0.28), 0.1, 1);
  g.light = clamp(parent.light + (rng() < 0.5 ? -0.16 : 0.16), 0.15, 0.8);
  g.pattern = parent.pattern;
  diffs.push("outro tom de cor, da mesma família de cores");

  // Family signature: the daughter diverges HARD in size, proportions,
  // diet or medium — but the family's anatomy stays recognisable. The
  // posture and leg plan are inherited (unless the habitat itself
  // changed), the tail keeps its segment count, and the parent's most
  // distinctive ornament is kept — even amplified — so anyone looking
  // sees two very different species of the same family.
  if (g.habitat === parent.habitat) g.legs = parent.legs;
  g.posture = parent.posture;
  g.tailSegments = parent.tailSegments;
  let familyTrait: string;
  if (parent.dorsalPlates > 0) {
    g.dorsalPlates = Math.round(clamp(Math.max(g.dorsalPlates, parent.dorsalPlates), 0, 10));
    familyTrait = "as placas dorsais";
  } else if (parent.sailHeight > 0.15) {
    g.sailHeight = clamp(Math.max(g.sailHeight, parent.sailHeight), 0, 1);
    familyTrait = "a vela dorsal";
  } else if (parent.crest !== "none") {
    g.crest = parent.crest;
    familyTrait = parent.crest === "frill" ? "a gola óssea" : "a crista na cabeça";
  } else if (parent.horns > 0) {
    g.horns = Math.max(g.horns, parent.horns);
    familyTrait = "os chifres";
  } else if (parent.tusks) {
    g.tusks = true;
    familyTrait = "as presas";
  } else if (parent.tailClub) {
    g.tailClub = true;
    familyTrait = "a maça na cauda";
  } else if (parent.spikes >= 3) {
    g.spikes = Math.round(clamp(Math.max(g.spikes, parent.spikes), 0, 8));
    familyTrait = "a fileira de espinhos nas costas";
  } else if (parent.ears > 0.35) {
    g.ears = clamp(Math.max(g.ears, parent.ears), 0, 1);
    familyTrait = "as orelhas grandes";
  } else {
    g.ears = clamp(parent.ears + (rng() - 0.5) * 0.15, 0, 1);
    familyTrait =
      parent.pattern === "stripes"
        ? "o padrão listrado da pele"
        : parent.pattern === "spots"
          ? "o padrão manchado da pele"
          : "o formato do corpo e da cabeça";
  }
  // The prey menu is inherited as a family habit, but the daughter is
  // less practised at it than the mother was.
  g.preyMenu = [...(parent.preyMenu ?? [])];
  g.preyFamiliarity = (parent.preyFamiliarity ?? []).map((f) => ({ speciesId: f.speciesId, level: f.level * 0.6 }));
  g.dietPlan = cloneDietPlan(parent.dietPlan);
  if ((g.habitat === "land" || g.habitat === "air") && (g.diet === "filter" || g.diet === "photosynth")) {
    g.diet = rng() < 0.5 ? "herbivore" : "omnivore";
  }
  if (parent.pattern !== "plain" && !familyTrait.includes("padrão")) {
    familyTrait += parent.pattern === "stripes" ? " e o padrão listrado" : " e o padrão manchado";
  }

  return { genome: sanitizeForHabitat(g), differences: diffs, familyTrait };
}

// ---------------------------------------------------------------- cross-breeding
// Reproduction BETWEEN species of the same family. Two different species
// can cross when they are actually related — they share a common
// multicellular ancestor (parent/child, sisters, cousins...) — OR when
// they are alike enough and live in the same environment: same climate
// region (or a migration route that brings them together), compatible
// medium, similar body plan, size, diet and characteristics. Unrelated
// species from different regions/media never cross.
//
// What repeated crossing does over geological time depends on how alike
// the two are:
//  - very alike (nearly the same species in all but name): the crosses
//    are so frequent that the two gene pools UNITE into a single species
//    carrying characteristics of both ("uniao");
//  - related/similar but clearly distinct: the fertile hybrid offspring
//    establish themselves as a NEW hybrid species ("hibrida"), while both
//    parent species keep existing.
// On the surface the player sees the individual side of it: adults of
// compatible species court and mate, and the hybrid filhote is born with
// a blended body. The population outcome (new hybrid species or union)
// is decided by evolveStep, in orbit time, like speciation.

export type CrossOutcome = "hibrida" | "uniao";

export interface CrossCompatibility {
  compatible: boolean;
  score: number; // 0..1 overall cross-compatibility
  kinship: number; // 0..1 shared-ancestry closeness
  similarity: number; // 0..1 body/diet/characteristics similarity
  environment: number; // 0..1 same region/medium overlap
  relation: string; // "espécies irmãs (mesmo ancestral direto)", ...
  reasons: string[]; // why they can cross, in player language
  blockers: string[]; // why they cannot (when incompatible)
  outcome: CrossOutcome | null; // what repeated crossing leads to
}

export function crossOutcomeLabel(outcome: CrossOutcome): string {
  return outcome === "uniao"
    ? "de tanto cruzarem, as duas podem se unir numa só espécie"
    : "os filhotes híbridos podem virar uma nova espécie híbrida";
}

const clampCross = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

// Ancestor depths of a species (itself = 0, parents = 1, ...), walking
// parentId AND the cross-breeding ancestry (both hybrid parents, and the
// species absorbed in a union), so a hybrid stays family of both sides.
function ancestorDepths(byId: Map<number, SpeciesData>, start: SpeciesData): Map<number, number> {
  const depths = new Map<number, number>([[start.id, 0]]);
  let frontier = [start];
  for (let depth = 1; depth <= 12 && frontier.length > 0; depth++) {
    const next: SpeciesData[] = [];
    for (const node of frontier) {
      const parentIds = [
        node.parentId,
        ...(node.genome.hybridParents ?? []),
        ...(node.genome.mergedFrom ?? []),
      ];
      for (const pid of parentIds) {
        if (pid == null || depths.has(pid)) continue;
        const parent = byId.get(pid);
        if (!parent) continue;
        depths.set(pid, depth);
        next.push(parent);
      }
    }
    frontier = next;
  }
  return depths;
}

function habitatCrossScore(a: Habitat, b: Habitat): number {
  if (a === b) return 1;
  const pair = [a, b].sort().join(":");
  if (pair === "amphibious:land" || pair === "amphibious:water") return 0.68;
  if (pair === "air:land") return 0.45; // fliers land among walkers
  if (pair === "air:amphibious") return 0.3;
  return 0; // water x land/air: they never meet to mate
}

function dietCrossScore(a: Diet, b: Diet): number {
  if (a === b) return 1;
  const pair = [a, b].sort().join(":");
  if (pair.includes("omnivore")) return 0.68;
  if (pair === "filter:herbivore") return 0.4;
  if (pair === "carnivore:filter") return 0.25;
  if (pair === "carnivore:herbivore") return 0.18;
  return 0.3;
}

// How alike two genomes are: body plan, proportions, size, diet, face/body
// assets, ornaments, colour and behaviour. 1 = practically identical.
function genomeSimilarity(ga: Genome, gb: Genome): number {
  const plant = ga.kingdom === "planta";
  const close = (x: number, y: number, scale: number) => clampCross(1 - Math.abs(x - y) / scale);
  const parts: [number, number][] = []; // [score, weight]
  const add = (score: number, weight: number) => parts.push([clampCross(score), weight]);

  add(habitatCrossScore(ga.habitat, gb.habitat), 3);
  add(dietCrossScore(ga.diet, gb.diet), 2.4);
  const sizeRatio = Math.max(ga.size, gb.size) / Math.max(0.05, Math.min(ga.size, gb.size));
  add(1 - Math.min(1, Math.log2(sizeRatio) / 2), 2.6); // same size 1, double 0.5, 4x 0
  // Proportions of the body itself.
  add((close(ga.bodyLen, gb.bodyLen, 2.4) + close(ga.bodyWid, gb.bodyWid, 1.2)
    + close(ga.bodyHgt, gb.bodyHgt, 1.2) + close(ga.neckLen, gb.neckLen, 1.2)
    + close(ga.headSize, gb.headSize, 0.8) + close(ga.snoutLen, gb.snoutLen, 1.2)
    + close(ga.tailLen, gb.tailLen, 2.2)) / 7, 2.2);
  if (!plant) {
    // Body plan: legs, fins, wings, arms, posture.
    const postureOrder: Genome["posture"][] = ["horizontal", "theropod", "biped"];
    const postureDist = Math.abs(postureOrder.indexOf(effectivePosture(ga)) - postureOrder.indexOf(effectivePosture(gb)));
    add((close(ga.legs, gb.legs, 6) + close(ga.fins, gb.fins, 5)
      + (ga.wings === gb.wings ? 1 : 0.15) + (ga.arms === gb.arms ? 1 : 0.4)
      + (postureDist === 0 ? 1 : postureDist === 1 ? 0.55 : 0.2)) / 5, 2.6);
    // The face/body assets — the visible signature of the species.
    const assets: [string, string][] = [
      [ga.headShape, gb.headShape], [ga.eyeStyle, gb.eyeStyle], [ga.mouthStyle, gb.mouthStyle],
      [ga.noseStyle, gb.noseStyle], [ga.earStyle, gb.earStyle], [ga.tailStyle, gb.tailStyle],
      [ga.footStyle, gb.footStyle], [ga.skinStyle, gb.skinStyle],
    ];
    add(assets.filter(([x, y]) => x === y).length / assets.length, 2.2);
    // Ornaments: plates, sail, crest/frill, horns, spikes, tusks, tail club.
    const ornaments: [boolean, boolean][] = [
      [ga.dorsalPlates > 0, gb.dorsalPlates > 0], [ga.sailHeight > 0.15, gb.sailHeight > 0.15],
      [ga.crest !== "none", gb.crest !== "none"], [ga.horns > 0, gb.horns > 0],
      [ga.spikes >= 3, gb.spikes >= 3], [ga.tusks, gb.tusks], [ga.tailClub, gb.tailClub],
    ];
    add(ornaments.filter(([x, y]) => x === y).length / ornaments.length, 1.2);
  } else {
    const assets: [string, string][] = [
      [ga.trunkStyle, gb.trunkStyle], [ga.canopyStyle, gb.canopyStyle],
      [ga.leafStyle, gb.leafStyle], [ga.fruitStyle, gb.fruitStyle], [ga.rootStyle, gb.rootStyle],
    ];
    add(assets.filter(([x, y]) => x === y).length / assets.length, 3.4);
  }
  // Colour family + coat pattern.
  let hueDist = Math.abs(ga.hue - gb.hue) % 1;
  if (hueDist > 0.5) hueDist = 1 - hueDist;
  add((clampCross(1 - hueDist / 0.5) + (ga.pattern === gb.pattern ? 1 : 0.35)
    + close(ga.sat, gb.sat, 0.8) + close(ga.light, gb.light, 0.6)) / 4, 1.4);
  // Climate adaptation and temperament.
  add((close(ga.coldResist, gb.coldResist, 0.9) + close(ga.nightVision, gb.nightVision, 0.9)
    + close(ga.speed, gb.speed, 1.1) + close(ga.aggression, gb.aggression, 0.9)
    + close(ga.social, gb.social, 0.9)
    + close(Math.min(1.4, ga.reasoning ?? 0), Math.min(1.4, gb.reasoning ?? 0), 1.2)) / 6, 1.6);

  let total = 0, weight = 0;
  for (const [score, w] of parts) { total += score * w; weight += w; }
  return weight > 0 ? total / weight : 0;
}

function crossCompatibilityInternal(
  a: SpeciesData,
  b: SpeciesData,
  allSpecies: SpeciesData[],
  homeZones: Map<number, ClimateZone>,
  depthsA?: Map<number, number>,
  depthsB?: Map<number, number>,
): CrossCompatibility {
  const ga = a.genome, gb = b.genome;
  const blockers: string[] = [];
  const reasons: string[] = [];
  if (a.id === b.id) blockers.push("é a mesma espécie");
  if (a.stage !== "multi" || b.stage !== "multi") blockers.push("vida unicelular não cruza assim");
  if (a.extinct || b.extinct || a.population <= 0 || b.population <= 0) blockers.push("uma das espécies está extinta");
  if ((ga.kingdom ?? "animal") !== (gb.kingdom ?? "animal")) blockers.push("animal não cruza com planta");
  if (ga.body !== gb.body) blockers.push("vivem em corpos diferentes (planeta/lua)");
  const habitatScore = habitatCrossScore(ga.habitat, gb.habitat);
  if (habitatScore === 0) blockers.push("vivem em meios que nunca se encontram");
  const sizeRatio = Math.max(ga.size, gb.size) / Math.max(0.05, Math.min(ga.size, gb.size));
  if (sizeRatio > 3.6) blockers.push("diferença de tamanho grande demais");
  if ((ga.preyMenu ?? []).includes(b.id) || (gb.preyMenu ?? []).includes(a.id)) {
    blockers.push("uma está no cardápio programado da outra — é comida, não parceira");
  }
  // The family system is the gate: different species only reproduce
  // inside the SAME player-edited family. No family, no cross; two
  // different families, no cross — however similar they look. That is
  // what stops a rat crossing with an elephant just because both are
  // land mammals in the same region.
  const sameFamily = a.familyId != null && a.familyId === b.familyId;
  if (a.stage === "multi" && b.stage === "multi" && a.id !== b.id) {
    if (a.familyId == null || b.familyId == null) {
      blockers.push("sem família definida — adicione as duas à mesma família para poderem cruzar");
    } else if (!sameFamily) {
      blockers.push("famílias diferentes — só cruza dentro da mesma família");
    } else {
      reasons.push("mesma família");
    }
  }

  // Kinship: closest shared MULTICELLULAR ancestor. The original microbe
  // lineage does not count — everything alive shares that, and it would
  // make the whole planet one family.
  const byId = new Map(allSpecies.map((s) => [s.id, s]));
  if (!byId.has(a.id)) byId.set(a.id, a);
  if (!byId.has(b.id)) byId.set(b.id, b);
  const da = depthsA ?? ancestorDepths(byId, a);
  const db = depthsB ?? ancestorDepths(byId, b);
  let kinship = 0;
  let relation = "sem ancestral comum conhecido";
  let bestSum = Infinity;
  for (const [id, depthA] of da) {
    const depthB = db.get(id);
    if (depthB == null) continue;
    const ancestor = byId.get(id);
    if (!ancestor || ancestor.stage !== "multi") continue;
    const sum = depthA + depthB;
    if (sum === 0 || sum >= bestSum) continue;
    bestSum = sum;
    kinship = Math.pow(0.78, sum - 1); // parent/child 1, sisters .78, cousins .47, distant fades
    relation = depthA === 0 || depthB === 0
      ? "uma descende diretamente da outra"
      : depthA === 1 && depthB === 1
        ? "espécies irmãs, do mesmo ancestral direto"
        : sum <= 4
          ? "primas próximas, com ancestral comum"
          : "mesma família distante, com ancestral comum";
    if (ancestor.id !== a.id && ancestor.id !== b.id) relation += ` (${ancestor.name})`;
  }
  if (kinship >= 0.26) reasons.push(relation);

  // Environment: do they actually meet? Same home region is best; a
  // migration route crossing the other's region also brings them
  // together; neighbouring regions meet only at the border fringe.
  const zonesA = speciesZones(a, homeZones);
  const zonesB = speciesZones(b, homeZones);
  const sharedZones = zonesA.filter((z) => zonesB.includes(z));
  const adjacent = (x: ClimateZone, y: ClimateZone) =>
    (x === "meio" && y !== "meio") || (y === "meio" && x !== "meio");
  const zoneScore = sharedZones.length > 0 ? 1
    : zonesA.some((x) => zonesB.some((y) => adjacent(x, y))) ? 0.38 : 0;
  const environment = clampCross(zoneScore * 0.68 + habitatScore * 0.32);
  if (sharedZones.length > 0) {
    reasons.push(sharedZones.length >= 3
      ? "se encontram em todo o planeta (as rotas de migração se cruzam)"
      : `vivem no mesmo ambiente (${sharedZones.map((z) => ZONE_LABEL[z].toLowerCase()).join(", ")})`);
  } else if (zoneScore > 0) {
    reasons.push("se encontram na fronteira entre as regiões delas");
  } else {
    blockers.push("vivem em regiões diferentes e nunca se encontram");
  }
  if (ga.habitat === gb.habitat) reasons.push(`mesmo meio de vida (${habitatShort(ga.habitat)})`);

  const similarity = genomeSimilarity(ga, gb);
  if (similarity >= 0.66) reasons.push("características bem semelhantes");
  else if (similarity >= 0.5) reasons.push("características parecidas");
  if (ga.diet === gb.diet) reasons.push("mesma dieta");

  // Two ways in: family (shared ancestor + they meet + not too diverged)
  // or look-alikes (very similar + same environment), even with no known
  // common ancestor — like two species the player created alike.
  const familyPath = kinship >= 0.3
    && similarity >= (kinship >= 0.78 ? 0.4 : 0.55)
    && (environment >= 0.68 || kinship >= 0.78);
  const similarPath = similarity >= 0.74 && environment >= 0.68
    && dietCrossScore(ga.diet, gb.diet) >= 0.6 && sizeRatio <= 2.4;
  let score = clampCross(kinship * 0.36 + similarity * 0.38 + environment * 0.26);
  if (familyPath) score = Math.max(score, clampCross(0.56 + kinship * 0.24 + similarity * 0.12));
  if (similarPath) score = Math.max(score, clampCross(0.58 + (similarity - 0.74) * 1.1 + environment * 0.12));
  const compatible = blockers.length === 0 && (familyPath || similarPath);

  // Union needs near-identity: same diet, same medium, close size and
  // very high similarity, so crossing is constant and the two gene pools
  // melt into one. Anything more distinct keeps its identity and the
  // hybrids become a species of their own.
  const outcome: CrossOutcome | null = !compatible ? null
    : similarity >= 0.87 && environment >= 0.8 && ga.diet === gb.diet
      && ga.habitat === gb.habitat && sizeRatio <= 1.65
      && (kinship >= 0.6 || similarity >= 0.92)
      ? "uniao" : "hibrida";

  return {
    compatible, score, kinship, similarity, environment,
    relation, reasons, blockers, outcome,
  };
}

export function crossCompatibility(
  a: SpeciesData,
  b: SpeciesData,
  allSpecies: SpeciesData[] = [],
  homeZones?: Map<number, ClimateZone>,
): CrossCompatibility {
  const all = allSpecies.length > 0 ? allSpecies : [a, b];
  return crossCompatibilityInternal(a, b, all, homeZones ?? assignHomeZones(all));
}

// Every living species this one can cross with, best matches first.
export function compatibleCrossPartners(
  s: SpeciesData,
  allSpecies: SpeciesData[],
  homeZones?: Map<number, ClimateZone>,
  world?: Pick<WorldData, "crossbreedingEnabled" | "playerSpeciesOnly">,
): { species: SpeciesData; compat: CrossCompatibility }[] {
  if (s.stage !== "multi" || s.extinct) return [];
  // With the crossbreeding option off, nobody is a partner; with
  // playerSpeciesOnly on, only created/permitted species already
  // present can be partners (see crossbreedingAllowed).
  if (world && !world.crossbreedingEnabled) return [];
  const zones = homeZones ?? assignHomeZones(allSpecies);
  const byId = new Map(allSpecies.map((x) => [x.id, x]));
  const depthsS = ancestorDepths(byId, s);
  const out: { species: SpeciesData; compat: CrossCompatibility }[] = [];
  for (const other of allSpecies) {
    if (other.id === s.id || other.stage !== "multi" || other.extinct) continue;
    if (world && !crossbreedingAllowed(world, s, other)) continue;
    const compat = crossCompatibilityInternal(s, other, allSpecies, zones, depthsS);
    if (compat.compatible) out.push({ species: other, compat });
  }
  return out.sort((x, y) => y.compat.score - x.compat.score);
}

export interface FamilySuggestion {
  name: string;
  colorHue: number;
  speciesIds: number[];
}

// Suggested families for the living multicellular species, used by the
// "Organizar famílias" button: species are grouped when they share a
// multicellular ancestor and have not diverged too far, or when they
// are near-look-alikes (same kingdom and body, similar size, diet and
// body plan). A small land animal and a huge one never land in the
// same suggestion. It is only a starting point — the player then adds
// and removes species by hand.
export function suggestFamilies(allSpecies: SpeciesData[]): FamilySuggestion[] {
  const living = allSpecies.filter((s) => s.stage === "multi" && !s.extinct && s.population > 0);
  const parent = new Map<number, number>(living.map((s) => [s.id, s.id]));
  const find = (id: number): number => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = id;
    while (parent.get(cur) !== root) { const next = parent.get(cur)!; parent.set(cur, root); cur = next; }
    return root;
  };
  const union = (x: number, y: number) => { parent.set(find(x), find(y)); };
  const zones = assignHomeZones(allSpecies);
  const byId = new Map(allSpecies.map((s) => [s.id, s]));
  const depths = new Map(living.map((s) => [s.id, ancestorDepths(byId, s)]));
  for (let i = 0; i < living.length; i++) {
    for (let j = i + 1; j < living.length; j++) {
      const a = living[i]!, b = living[j]!;
      const ga = a.genome, gb = b.genome;
      if ((ga.kingdom ?? "animal") !== (gb.kingdom ?? "animal")) continue;
      if (ga.body !== gb.body) continue;
      const sizeRatio = Math.max(ga.size, gb.size) / Math.max(0.05, Math.min(ga.size, gb.size));
      if (sizeRatio > 3.6) continue; // rato x elefante: nunca na mesma família sugerida
      const compat = crossCompatibilityInternal(a, b, allSpecies, zones, depths.get(a.id), depths.get(b.id));
      const kin = compat.kinship >= 0.3 && compat.similarity >= 0.5;
      const alike = compat.similarity >= 0.74 && sizeRatio <= 2.4
        && dietCrossScore(ga.diet, gb.diet) >= 0.6 && habitatCrossScore(ga.habitat, gb.habitat) > 0;
      if (kin || alike) union(a.id, b.id);
    }
  }
  const groups = new Map<number, SpeciesData[]>();
  for (const s of living) {
    const root = find(s.id);
    const list = groups.get(root) ?? [];
    list.push(s);
    groups.set(root, list);
  }
  return [...groups.values()]
    .sort((x, y) => y.length - x.length || x[0]!.name.localeCompare(y[0]!.name))
    .map((members, i) => {
      const oldest = [...members].sort((x, y) => x.bornYear - y.bornYear || x.id - y.id)[0]!;
      return {
        name: `Família de ${oldest.name}`,
        colorHue: (oldest.genome.hue + i * 0.13) % 1,
        speciesIds: members.map((s) => s.id),
      };
    });
}

// The blended genome of a cross: intermediate proportions/size/colour,
// a mosaic of the two parents' assets and ornaments (head from one, eyes
// from the other...), diet/habitat reconciled, ancestry left for the
// caller to stamp (hybridParents / mergedFrom).
export function blendGenomes(a: Genome, b: Genome, rng: () => number, weightA = 0.5): Genome {
  const w = clampCross(weightA, 0.05, 0.95);
  const lerp = (x: number, y: number) => x * w + y * (1 - w);
  const noisy = (x: number, y: number, lo: number, hi: number) =>
    clamp(lerp(x, y) + (rng() - 0.5) * (hi - lo) * 0.035, lo, hi);
  const pick = <T,>(x: T, y: T): T => (rng() < w ? x : y);
  const either = (x: boolean, y: boolean) => (x && y ? true : x || y ? rng() < 0.65 : false);
  const plant = a.kingdom === "planta";

  const habitat: Habitat = a.habitat === b.habitat ? a.habitat
    : a.habitat === "amphibious" || b.habitat === "amphibious"
      ? (rng() < 0.65 ? "amphibious" : pick(a.habitat, b.habitat))
      : [a.habitat, b.habitat].sort().join(":") === "land:water" ? "amphibious"
        : pick(a.habitat, b.habitat);
  const diet: Diet = plant ? "photosynth"
    : a.diet === b.diet ? a.diet
      : a.diet === "omnivore" || b.diet === "omnivore" ? (rng() < 0.72 ? "omnivore" : pick(a.diet, b.diet))
        : [a.diet, b.diet].sort().join(":") === "carnivore:herbivore" ? "omnivore"
          : pick(a.diet, b.diet);

  // Hue blends along the short way around the colour wheel.
  let hueDelta = ((b.hue - a.hue) % 1 + 1) % 1;
  if (hueDelta > 0.5) hueDelta -= 1;
  const lifeA = normalizeLifeFunctions(a), lifeB = normalizeLifeFunctions(b);
  const life = { ...lifeA };
  for (const k of Object.keys(life) as (keyof LifeFunctions)[]) {
    life[k] = clamp(lerp(lifeA[k], lifeB[k]), 0, 1);
  }
  const spineSegments = Math.round(clamp(lerp(a.spineSegments, b.spineSegments), 3, 12));
  const spineA = normalizeSpineOffsets(a.spineOffsets, spineSegments);
  const spineB = normalizeSpineOffsets(b.spineOffsets, spineSegments);
  const tailSegments = Math.round(clamp(lerp(a.tailSegments, b.tailSegments), 0, 10));
  const bonesA = normalizeBoneOffsets(a.boneOffsets, tailSegments);
  const bonesB = normalizeBoneOffsets(b.boneOffsets, tailSegments);
  const blendPair = (x: BonePair, y: BonePair): BonePair => [lerp(x[0], y[0]), lerp(x[1], y[1])];

  const preyMenu = [...new Set([...(a.preyMenu ?? []), ...(b.preyMenu ?? [])])].slice(0, 8);
  const dietA = normalizeDietPlan(a.dietPlan), dietB = normalizeDietPlan(b.dietPlan);
  const plantFoods = [...dietA.plantFoods];
  for (const f of dietB.plantFoods) {
    if (!plantFoods.some((x) => x.speciesId === f.speciesId && x.part === f.part)) plantFoods.push(f);
  }

  const out: Genome = {
    ...a,
    bodyLen: noisy(a.bodyLen, b.bodyLen, 0.5, 3.2),
    bodyWid: noisy(a.bodyWid, b.bodyWid, 0.3, 1.6),
    bodyHgt: noisy(a.bodyHgt, b.bodyHgt, 0.3, 1.6),
    neckLen: noisy(a.neckLen, b.neckLen, 0, 1.4),
    headSize: noisy(a.headSize, b.headSize, 0.2, 1.1),
    snoutLen: noisy(a.snoutLen, b.snoutLen, 0, 1.3),
    tailLen: plant ? 0 : noisy(a.tailLen, b.tailLen, 0, 2.6),
    tailSegments: plant ? 0 : tailSegments,
    legs: Math.round(lerp(a.legs, b.legs)),
    legLen: noisy(a.legLen, b.legLen, 0.1, 1.6),
    fins: Math.round(lerp(a.fins, b.fins)),
    wings: either(a.wings, b.wings),
    horns: Math.round(lerp(a.horns, b.horns)),
    spikes: Math.round(lerp(a.spikes, b.spikes)),
    dorsalPlates: Math.round(lerp(a.dorsalPlates, b.dorsalPlates)),
    sailHeight: clamp(lerp(a.sailHeight, b.sailHeight), 0, 1),
    crest: pick(a.crest, b.crest),
    tusks: either(a.tusks, b.tusks),
    tailClub: either(a.tailClub, b.tailClub),
    legThickness: noisy(a.legThickness, b.legThickness, 0.6, 2.2),
    arms: either(a.arms >= 2, b.arms >= 2) ? 2 : 0,
    armLen: noisy(a.armLen, b.armLen, 0.15, 1.1),
    posture: pick(a.posture, b.posture),
    spineSegments,
    spineCurve: lerp(a.spineCurve, b.spineCurve),
    spineOffsets: spineA.map((v, i) => lerp(v, spineB[i] ?? v)),
    boneOffsets: {
      skull: blendPair(bonesA.skull, bonesB.skull),
      neck: blendPair(bonesA.neck, bonesB.neck),
      shoulder: blendPair(bonesA.shoulder, bonesB.shoulder),
      elbow: blendPair(bonesA.elbow, bonesB.elbow),
      wrist: blendPair(bonesA.wrist, bonesB.wrist),
      legs: bonesA.legs.map((leg, i) => ({
        hip: blendPair(leg.hip, bonesB.legs[i]?.hip ?? leg.hip),
        knee: blendPair(leg.knee, bonesB.legs[i]?.knee ?? leg.knee),
        ankle: blendPair(leg.ankle, bonesB.legs[i]?.ankle ?? leg.ankle),
      })),
      tail: bonesA.tail.map((v, i) => (i === 0 ? 0 : lerp(v, bonesB.tail[i] ?? v))),
    },
    ears: noisy(a.ears, b.ears, 0, 1),
    kingdom: a.kingdom,
    headShape: pick(a.headShape, b.headShape),
    eyeStyle: pick(a.eyeStyle, b.eyeStyle),
    mouthStyle: pick(a.mouthStyle, b.mouthStyle),
    noseStyle: pick(a.noseStyle, b.noseStyle),
    earStyle: pick(a.earStyle, b.earStyle),
    tailStyle: pick(a.tailStyle, b.tailStyle),
    footStyle: pick(a.footStyle, b.footStyle),
    skinStyle: pick(a.skinStyle, b.skinStyle),
    trunkStyle: pick(a.trunkStyle, b.trunkStyle),
    canopyStyle: pick(a.canopyStyle, b.canopyStyle),
    leafStyle: pick(a.leafStyle, b.leafStyle),
    fruitStyle: pick(a.fruitStyle, b.fruitStyle),
    rootStyle: pick(a.rootStyle, b.rootStyle),
    cellStyle: pick(a.cellStyle, b.cellStyle),
    // Light organs blend like the rest of the body: if only one parent
    // glows the hybrid usually keeps a dimmer version of that parent's
    // organs; if both glow, style/mode come from one and the colour and
    // strength land between the two.
    bioluminescence: (() => {
      const bioA = normalizeBioluminescence(a.bioluminescence);
      const bioB = normalizeBioluminescence(b.bioluminescence);
      if (bioA.style === "nenhuma" && bioB.style === "nenhuma") return bioA;
      if (bioA.style === "nenhuma" || bioB.style === "nenhuma") {
        const lit = bioA.style === "nenhuma" ? bioB : bioA;
        return rng() < 0.78
          ? { ...lit, intensity: clamp(lit.intensity * (0.55 + rng() * 0.4), 0.05, 1) }
          : { ...lit, style: "nenhuma" as BioluminescenceStyle };
      }
      let glowHueDelta = ((bioB.hue - bioA.hue) % 1 + 1) % 1;
      if (glowHueDelta > 0.5) glowHueDelta -= 1;
      const base = pick(bioA, bioB);
      return {
        ...base,
        hue: (bioA.hue + glowHueDelta * (1 - w) + 1) % 1,
        intensity: clamp(lerp(bioA.intensity, bioB.intensity), 0.05, 1),
        density: clamp(lerp(bioA.density, bioB.density), 0.05, 1),
        size: clamp(lerp(bioA.size, bioB.size), 0.05, 1),
      };
    })(),
    hue: (a.hue + hueDelta * (1 - w) + 1) % 1,
    sat: noisy(a.sat, b.sat, 0.1, 1),
    light: noisy(a.light, b.light, 0.15, 0.8),
    bellyLight: noisy(a.bellyLight, b.bellyLight, 0.2, 0.95),
    pattern: pick(a.pattern, b.pattern),
    habitat,
    waterLevel: pick(waterLevelOf(a), waterLevelOf(b)),
    diet,
    body: a.body,
    size: clamp(Math.exp(lerp(Math.log(Math.max(0.05, a.size)), Math.log(Math.max(0.05, b.size)))), 0.15, 4),
    speed: noisy(a.speed, b.speed, 0.05, 1.4),
    aggression: noisy(a.aggression, b.aggression, 0, 1),
    social: noisy(a.social, b.social, 0, 1),
    intelligence: 0, // set from reasoning by sanitize
    nightVision: noisy(a.nightVision, b.nightVision, 0, 1),
    coldResist: noisy(a.coldResist, b.coldResist, 0, 1),
    reasoning: plant ? 0 : clamp(lerp(a.reasoning ?? 0, b.reasoning ?? 0), 0, 2),
    // Routine: the hybrid takes one parent's rhythm (weighted), with
    // active hours between the two — a diurno x noturno cross often
    // ends up crepuscular, awake in both twilights.
    activity: (() => {
      const actA = normalizeActivitySchedule(a.activity, a.nightVision);
      const actB = normalizeActivitySchedule(b.activity, b.nightVision);
      if (actA.pattern !== actB.pattern
        && [actA.pattern, actB.pattern].sort().join(":") === "diurno:noturno"
        && rng() < 0.55) return { ...ACTIVITY_PRESET.crepuscular };
      const base = pick(actA, actB);
      const hourLerp = (x: number, y: number) => {
        let d = ((y - x) % 24 + 24) % 24;
        if (d > 12) d -= 24;
        return Math.round(x + d * (1 - w));
      };
      return normalizeActivitySchedule({
        pattern: base.pattern,
        startHour: hourLerp(actA.startHour, actB.startHour),
        endHour: hourLerp(actA.endHour, actB.endHour),
      }, lerp(a.nightVision, b.nightVision));
    })(),
    life,
    // A hybrid of a migratory parent may keep the route (the line on the
    // globe still exists); of two migratory parents it follows one of them.
    migration: a.migration?.enabled && b.migration?.enabled
      ? pick(a.migration, b.migration)
      : a.migration?.enabled ? a.migration
        : b.migration?.enabled ? b.migration
          : defaultMigrationPlan(),
    preyMenu,
    preyFamiliarity: preyMenu.map((id) => ({
      speciesId: id,
      level: clamp(lerp(preyFamiliarityFor(a, id), preyFamiliarityFor(b, id)), 0, 1),
    })),
    dietPlan: {
      mode: dietA.mode === "restrita" && dietB.mode === "restrita" ? "restrita"
        : dietA.mode === "livre" && dietB.mode === "livre" ? "livre" : "preferencia",
      plantFoods: plantFoods.slice(0, 24),
      plantParts: [...new Set([...dietA.plantParts, ...dietB.plantParts])].slice(0, 12),
      preyKinds: [...new Set([...dietA.preyKinds, ...dietB.preyKinds])].slice(0, 5),
      filterFoods: [...new Set([...dietA.filterFoods, ...dietB.filterFoods])].slice(0, 4),
    },
    hybridParents: [],
    mergedFrom: [],
  };
  return sanitizeForHabitat(out);
}

// Probability that an event with a per-million-year rate happens inside a
// step of `years` simulated years. No floors: a slow clock really is slow
// (the old Math.max(1, years / X) factors made even the slowest speed
// evolve at full pace, which is why species churned every few seconds).
const probPerMyr = (lambdaPerMyr: number, years: number) =>
  1 - Math.exp(-lambdaPerMyr * (years / 1_000_000));

// ---------------------------------------------------------------- mutation pool
// Every gradual mutation the engine can start in a species. `pressure`
// (0..1) is how strongly the species' situation favours the variant — it
// sets how fast the variant spreads. `apply` makes ONE small permanent
// step in the genome when the variant reaches 100% of the species.

interface MutationDef {
  id: string;
  kind: MutationKind;
  label: string;
  multi?: boolean; // only for multicellular species
  kingdom?: Kingdom | "ambos"; // default animal; planta = trees only, ambos = either
  eligible: (world: WorldData, g: Genome) => boolean;
  pressure: (world: WorldData, g: Genome) => number;
  apply: (g: Genome, rng: () => number) => Genome;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export const MUTATIONS: MutationDef[] = [
  // --- Pressão do terreno e do clima -------------------------------------
  {
    id: "frio-pelagem", kind: "terreno", label: "pelagem e gordura mais espessas contra o frio",
    eligible: (w) => w.tempC < 8,
    pressure: (w) => clamp01((10 - w.tempC) / 45),
    apply: (g) => ({ ...g, coldResist: clamp(g.coldResist + 0.14, 0, 1), size: clamp(g.size * 1.04, 0.15, 4) }),
  },
  {
    id: "calor-corpo-menor", kind: "terreno", label: "corpo menor e mais esguio para perder calor",
    eligible: (w) => w.tempC > 26,
    pressure: (w) => clamp01((w.tempC - 24) / 35),
    apply: (g) => ({ ...g, size: clamp(g.size * 0.92, 0.15, 4), coldResist: clamp(g.coldResist - 0.08, 0, 1) }),
  },
  {
    id: "seco-pernas", kind: "terreno", multi: true, label: "pernas mais longas para percorrer o terreno seco atrás de água e comida",
    eligible: (w, g) => w.waterPct < 35 && (g.habitat === "land" || g.habitat === "amphibious") && g.legs > 0,
    pressure: (w) => clamp01((38 - w.waterPct) / 38),
    apply: (g) => ({ ...g, legLen: clamp(g.legLen + 0.22, 0.1, 1.6) }),
  },
  {
    id: "oceano-nadadeiras", kind: "terreno", label: "nadadeiras maiores para as correntes do oceano aberto",
    eligible: (w, g) => g.habitat === "water" && w.waterPct > 25,
    pressure: (w) => clamp01(w.waterPct / 110),
    apply: (g) => (g.fins < 6 ? { ...g, fins: g.fins + 1 } : { ...g, speed: clamp(g.speed + 0.08, 0.1, 1.4) }),
  },
  {
    id: "escuro-olhos", kind: "terreno", label: "olhos maiores para enxergar no lado escuro do planeta",
    eligible: (w) => w.rotationHours === 0,
    pressure: () => 0.8,
    apply: (g) => ({ ...g, nightVision: clamp(g.nightVision + 0.14, 0, 1) }),
  },
  {
    id: "escuro-bioluminescencia", kind: "terreno", kingdom: "ambos", multi: true,
    label: "estruturas bioluminescentes novas, que acendem no escuro para se comunicar, atrair e assustar",
    eligible: (w, g) => normalizeBioluminescence(g.bioluminescence).style === "nenhuma"
      && (g.habitat === "water" || g.nightVision > 0.45 || w.rotationHours === 0 || g.kingdom === "planta"),
    pressure: (w, g) => clamp01(0.3 + (g.habitat === "water" ? 0.35 : 0) + g.nightVision * 0.3 + (w.rotationHours === 0 ? 0.25 : 0)),
    apply: (g, rng) => ({
      ...g,
      bioluminescence: {
        style: (() => {
          const styles: BioluminescenceStyle[] = g.kingdom === "planta"
            ? ["lanternas", "pontos", "rosto", "faixas"]
            : g.habitat === "water"
              ? ["lanternas", "faixas", "barriga", "antenas"]
              : ["pontos", "dorsal", "cauda", "rosto"];
          return styles[Math.floor(rng() * styles.length)]!;
        })(),
        hue: 0.38 + rng() * 0.3, intensity: 0.5 + rng() * 0.4,
        density: 0.4 + rng() * 0.5, size: 0.4 + rng() * 0.5,
        mode: rng() < 0.5 ? "noite" as const : "pulsante" as const,
        purpose: g.kingdom === "planta" ? "atrair" as const : "comunicacao" as const,
      },
    }),
  },
  {
    id: "brilho-mais-forte", kind: "costumes", kingdom: "ambos", multi: true,
    label: "brilho bioluminescente mais forte e com mais órgãos de luz, visível de mais longe no escuro",
    eligible: (_w, g) => normalizeBioluminescence(g.bioluminescence).style !== "nenhuma"
      && normalizeBioluminescence(g.bioluminescence).intensity < 0.95,
    pressure: (_w, g) => clamp01(0.3 + g.social * 0.4 + g.nightVision * 0.25),
    apply: (g) => {
      const bio = normalizeBioluminescence(g.bioluminescence);
      return {
        ...g,
        bioluminescence: {
          ...bio,
          intensity: clamp(bio.intensity + 0.2, 0.05, 1),
          density: clamp(bio.density + 0.16, 0.05, 1),
        },
      };
    },
  },
  {
    id: "montanha-patas", kind: "terreno", multi: true, label: "patas mais firmes e corpo mais baixo para o terreno íngreme",
    eligible: (_w, g) => (g.habitat === "land" || g.habitat === "amphibious") && g.legs > 0,
    pressure: () => 0.4,
    apply: (g) => ({ ...g, legLen: clamp(g.legLen - 0.06, 0.1, 1.6), bodyHgt: clamp(g.bodyHgt - 0.06, 0.3, 1.6), aggression: clamp(g.aggression + 0.04, 0, 1) }),
  },
  // --- Rotina -------------------------------------------------------------
  {
    id: "rotina-pescoco", kind: "rotina", multi: true, label: "pescoço mais longo para alcançar as folhas altas ao pastar",
    eligible: (_w, g) => g.diet === "herbivore" || g.diet === "omnivore",
    pressure: () => 0.55,
    apply: (g) => ({ ...g, neckLen: clamp(g.neckLen + 0.22, 0, 1.4) }),
  },
  {
    id: "rotina-mandibula", kind: "rotina", multi: true, label: "focinho e mandíbula mais fortes para caçar e despedaçar presas",
    eligible: (_w, g) => g.diet === "carnivore",
    pressure: () => 0.55,
    apply: (g) => ({ ...g, snoutLen: clamp(g.snoutLen + 0.2, 0, 1.3), aggression: clamp(g.aggression + 0.06, 0, 1) }),
  },
  {
    id: "rotina-fuga", kind: "rotina", multi: true, label: "pernas mais ágeis para fugir de predadores ao pastar",
    eligible: (_w, g) => g.diet === "herbivore" || g.diet === "filter",
    pressure: () => 0.6,
    apply: (g) => ({ ...g, speed: clamp(g.speed + 0.09, 0.1, 1.4) }),
  },
  {
    id: "rotina-filtro", kind: "rotina", label: "cabeça maior para filtrar mais alimento da água",
    eligible: (_w, g) => g.diet === "filter",
    pressure: () => 0.45,
    apply: (g) => ({ ...g, headSize: clamp(g.headSize + 0.15, 0.2, 1.1) }),
  },
  {
    id: "rotina-pigmento", kind: "rotina", kingdom: "ambos", label: "pigmento mais eficiente para captar a luz da estrela",
    eligible: (_w, g) => g.diet === "photosynth",
    pressure: () => 0.5,
    apply: (g) => ({ ...g, light: clamp(g.light + 0.06, 0.15, 0.8), sat: clamp(g.sat + 0.08, 0.1, 1) }),
  },
  {
    id: "rotina-noturna", kind: "rotina", multi: true,
    label: "rotina cada vez mais noturna: acorda no entardecer e dorme de dia, fugindo do calor e dos caçadores do dia",
    eligible: (_w, g) => g.kingdom !== "planta"
      && normalizeActivitySchedule(g.activity, g.nightVision).pattern !== "noturno",
    pressure: (w, g) => clamp01(0.3 + g.nightVision * 0.45 + (w.tempC > 26 ? 0.25 : 0) + (w.rotationHours === 0 ? 0.2 : 0)),
    apply: (g) => {
      const cur = normalizeActivitySchedule(g.activity, g.nightVision).pattern;
      const next: ActivityPattern = cur === "diurno" ? "crepuscular" : "noturno";
      return {
        ...g,
        activity: { ...ACTIVITY_PRESET[next] },
        nightVision: clamp(g.nightVision + 0.14, 0, 1),
      };
    },
  },
  {
    id: "rotina-diurna", kind: "rotina", multi: true,
    label: "rotina cada vez mais diurna: ativo com a luz do dia e dormindo à noite",
    eligible: (_w, g) => g.kingdom !== "planta"
      && normalizeActivitySchedule(g.activity, g.nightVision).pattern !== "diurno",
    pressure: (w, g) => clamp01(0.55 - g.nightVision * 0.3 + (w.tempC < 12 ? 0.2 : 0)),
    apply: (g) => {
      const cur = normalizeActivitySchedule(g.activity, g.nightVision).pattern;
      const next: ActivityPattern = cur === "noturno" ? "crepuscular" : "diurno";
      return {
        ...g,
        activity: { ...ACTIVITY_PRESET[next] },
        nightVision: clamp(g.nightVision - 0.08, 0, 1),
      };
    },
  },
  // --- Costumes -----------------------------------------------------------
  {
    id: "costume-bando", kind: "costumes", label: "bandos maiores e mais unidos",
    eligible: (_w, g) => g.social > 0.45,
    pressure: (_w, g) => clamp01(g.social),
    apply: (g) => ({ ...g, social: clamp(g.social + 0.1, 0, 1) }),
  },
  {
    id: "costume-comunicacao", kind: "costumes", label: "sons e sinais mais complexos para se comunicar no grupo",
    eligible: (_w, g) => g.social > 0.55,
    pressure: (_w, g) => clamp01(g.social * 0.9),
    apply: (g) => ({ ...g, intelligence: clamp(g.intelligence + 0.09, 0, 1) }),
  },
  {
    id: "costume-territorio", kind: "costumes", label: "mais territorial e agressiva com estranhos",
    eligible: (_w, g) => g.social < 0.35,
    pressure: (_w, g) => clamp01(0.4 - g.social),
    apply: (g) => ({ ...g, aggression: clamp(g.aggression + 0.1, 0, 1) }),
  },
  // --- Migração -----------------------------------------------------------
  {
    id: "migracao-pernas", kind: "migracao", multi: true, label: "pernas mais longas e fôlego para as longas migrações",
    eligible: (_w, g) => (g.habitat === "land" || g.habitat === "amphibious") && g.legs > 0,
    pressure: (_w, g) => clamp01(0.45 + g.speed * 0.45),
    apply: (g) => ({ ...g, legLen: clamp(g.legLen + 0.18, 0.1, 1.6), speed: clamp(g.speed + 0.05, 0.1, 1.4) }),
  },
  {
    id: "migracao-cauda", kind: "migracao", label: "cauda mais forte para nadar distâncias enormes",
    eligible: (_w, g) => g.habitat === "water",
    pressure: (_w, g) => clamp01(0.4 + g.speed * 0.5),
    apply: (g) => ({ ...g, tailLen: clamp(g.tailLen + 0.28, 0, 2.6), speed: clamp(g.speed + 0.05, 0.1, 1.4) }),
  },
  {
    id: "migracao-asas", kind: "migracao", label: "asas mais largas para voar mais longe nas migrações",
    eligible: (_w, g) => g.wings,
    pressure: () => 0.6,
    apply: (g) => ({ ...g, speed: clamp(g.speed + 0.1, 0.1, 1.4), bodyWid: clamp(g.bodyWid - 0.05, 0.3, 1.6) }),
  },
  // --- Transições de habitat: o caminho das baleias -----------------------
  // Habitat NEVER flips in one jump. First the species starts FREQUENTING
  // the new medium more and more (land -> amphibious), and only a later,
  // separate inherited mutation completes the move (amphibious -> water),
  // with the anatomy following step by step: legs shrink into paddles and
  // then vanish, fins grow in, the tail becomes a steering fluke — exactly
  // how the whales' terrestrial ancestors became fully aquatic. The
  // reverse path (water -> amphibious -> land) works the same way.
  {
    id: "transicao-frequenta-agua", kind: "migracao", multi: true, label: "frequenta cada vez mais a água para caçar e se refrescar — as patas viram remos curtos",
    eligible: (_w, g) => g.habitat === "land",
    pressure: (w, g) => clamp01(0.25 + w.waterPct / 160 + (g.diet === "carnivore" ? 0.15 : 0)),
    apply: (g) => ({ ...g, habitat: "amphibious" as Habitat, fins: Math.max(1, g.fins), legLen: clamp(g.legLen - 0.12, 0.1, 1.6), tailLen: clamp(g.tailLen + 0.15, 0, 2.6) }),
  },
  {
    id: "transicao-vida-aquatica", kind: "migracao", multi: true, label: "vive quase só na água: as pernas somem, o corpo afina e a cauda vira leme — o caminho dos ancestrais das baleias",
    eligible: (w, g) => g.habitat === "amphibious" && w.waterPct > 10,
    pressure: (w) => clamp01(0.3 + w.waterPct / 140),
    apply: (g) => ({ ...g, habitat: "water" as Habitat, legs: 0, fins: Math.min(6, g.fins + 2), tailLen: clamp(g.tailLen + 0.3, 0, 2.6), bodyWid: clamp(g.bodyWid - 0.06, 0.3, 1.6) }),
  },
  {
    id: "transicao-frequenta-margem", kind: "migracao", multi: true, label: "frequenta cada vez mais as margens e águas rasas — brotam patas curtas entre as nadadeiras",
    eligible: (_w, g) => g.habitat === "water",
    pressure: (w) => clamp01(0.55 - w.waterPct / 220),
    apply: (g) => ({ ...g, habitat: "amphibious" as Habitat, legs: 4, legLen: 0.35, fins: Math.min(g.fins, 2) }),
  },
  {
    id: "transicao-vida-em-terra", kind: "migracao", multi: true, label: "vive quase só em terra firme — as nadadeiras somem e as pernas ficam fortes",
    eligible: (w, g) => g.habitat === "amphibious" && w.waterPct < 85,
    pressure: (w) => clamp01(0.6 - w.waterPct / 200),
    apply: (g) => ({ ...g, habitat: "land" as Habitat, fins: 0, legLen: clamp(g.legLen + 0.12, 0.1, 1.6) }),
  },
  // --- Esqueleto: pernas, braços e coluna --------------------------------
  {
    id: "esqueleto-pernas-grossas", kind: "rotina", multi: true, label: "pernas traseiras cada vez mais grossas e musculosas para sustentar o peso e correr atrás de presas",
    eligible: (_w, g) => (g.habitat === "land" || g.habitat === "amphibious") && g.legs > 0 && g.legThickness < 2.1,
    pressure: (_w, g) => clamp01(0.3 + g.size / 6 + (g.posture !== "horizontal" ? 0.3 : 0)),
    apply: (g) => ({ ...g, legThickness: clamp(g.legThickness + 0.32, 0.6, 2.2) }),
  },
  {
    id: "esqueleto-bracos", kind: "rotina", multi: true, label: "membros da frente viram braços livres: não andam mais, servem para agarrar, cavar e lutar",
    eligible: (_w, g) => (g.habitat === "land" || g.habitat === "amphibious") && g.arms < 2 && g.legs >= 2,
    pressure: (_w, g) => clamp01(0.25 + g.intelligence * 0.5 + (g.diet === "carnivore" ? 0.15 : 0)),
    apply: (g) => ({ ...g, arms: 2, armLen: clamp(Math.max(g.armLen, 0.4), 0.15, 1.1) }),
  },
  {
    id: "esqueleto-postura", kind: "migracao", multi: true, label: "a coluna se ergue: o corpo sai do chão e a espécie passa a andar inclinada sobre as duas pernas traseiras, equilibrada pela cauda — o caminho dos terópodes",
    eligible: (_w, g) => g.posture === "horizontal" && (g.habitat === "land" || g.habitat === "amphibious") && g.legs >= 2,
    pressure: (_w, g) => clamp01(0.2 + g.speed * 0.4 + (g.diet === "carnivore" ? 0.2 : 0)),
    apply: (g) => ({ ...g, posture: "theropod" as Genome["posture"], legs: 2, arms: 2, armLen: clamp(Math.min(g.armLen, 0.45), 0.15, 1.1), legThickness: clamp(g.legThickness + 0.25, 0.6, 2.2), tailLen: clamp(Math.max(g.tailLen, 1.1), 0, 2.6) }),
  },
  {
    id: "esqueleto-ereto", kind: "migracao", multi: true, label: "a coluna endireita de vez: a espécie fica bípede ereta, com os braços livres e a cabeça no alto — o caminho do Godzilla",
    eligible: (_w, g) => g.posture === "theropod",
    pressure: (_w, g) => clamp01(0.25 + g.intelligence * 0.45),
    apply: (g) => ({ ...g, posture: "biped" as Genome["posture"], armLen: clamp(Math.max(g.armLen, 0.5), 0.15, 1.1), legThickness: clamp(g.legThickness + 0.15, 0.6, 2.2) }),
  },
  {
    id: "esqueleto-coluna", kind: "terreno", multi: true, label: "coluna mais longa e flexível, com mais vértebras, para torcer o corpo ao correr e ao nadar nas margens",
    eligible: (_w, g) => g.spineSegments < 12,
    pressure: () => 0.35,
    apply: (g) => ({ ...g, spineSegments: Math.round(clamp(g.spineSegments + 1, 3, 12)), spineCurve: g.spineCurve + 0.12 }),
  },
  // --- Funções vitais, raciocínio, migração e cardápio -------------------
  {
    id: "vital-raciocinio", kind: "costumes", multi: true, label: "cérebro maior e mais raciocínio: planeja, lembra onde ficam comida e água e ensina os filhotes",
    eligible: (_w, g) => g.reasoning < 1.9,
    pressure: (_w, g) => clamp01(0.25 + g.social * 0.4 + g.life.parentalCare * 0.35),
    apply: (g) => ({ ...g, reasoning: clamp(g.reasoning + 0.16, 0, 2), headSize: clamp(g.headSize + 0.05, 0.2, 1.1) }),
  },
  {
    id: "vital-imunidade", kind: "rotina", kingdom: "ambos", label: "sistema imunológico mais forte contra doenças e parasitas",
    eligible: (_w, g) => g.life.immunity < 0.95,
    pressure: (_w, g) => clamp01(0.3 + g.social * 0.45),
    apply: (g) => ({ ...g, life: { ...g.life, immunity: clamp(g.life.immunity + 0.16, 0, 1) } }),
  },
  {
    id: "vital-termorregulacao", kind: "terreno", kingdom: "ambos", label: "controle de temperatura do corpo mais eficiente — aguenta calor e frio sem gastar tanta energia",
    eligible: (w, g) => (w.tempC < 5 || w.tempC > 30) && g.life.thermoregulation < 0.95,
    pressure: (w) => clamp01(Math.abs(w.tempC - 18) / 45),
    apply: (g) => ({ ...g, life: { ...g.life, thermoregulation: clamp(g.life.thermoregulation + 0.16, 0, 1) } }),
  },
  {
    id: "vital-sentidos", kind: "rotina", multi: true, label: "sentidos mais apurados — enxerga, ouve e fareja perigo e comida de mais longe",
    eligible: (_w, g) => g.life.senses < 0.95,
    pressure: (_w, g) => clamp01(0.3 + (g.diet === "carnivore" ? 0.3 : 0.15)),
    apply: (g) => ({ ...g, life: { ...g.life, senses: clamp(g.life.senses + 0.16, 0, 1) }, ears: clamp(g.ears + 0.08, 0, 1) }),
  },
  {
    id: "vital-cuidado-parental", kind: "costumes", multi: true, label: "cuidado parental mais longo: alimenta, protege e ensina os filhotes por mais tempo",
    eligible: (_w, g) => g.life.parentalCare < 0.95,
    pressure: (_w, g) => clamp01(0.25 + g.reasoning * 0.35 + g.social * 0.25),
    apply: (g) => ({ ...g, life: { ...g.life, parentalCare: clamp(g.life.parentalCare + 0.16, 0, 1) } }),
  },
  {
    id: "vital-longevidade", kind: "rotina", kingdom: "ambos", label: "vida mais longa e envelhecimento mais lento",
    eligible: (_w, g) => g.life.lifespan < 0.95,
    pressure: (_w, g) => clamp01(0.2 + g.size * 0.1 + g.reasoning * 0.2),
    apply: (g) => ({ ...g, life: { ...g.life, lifespan: clamp(g.life.lifespan + 0.14, 0, 1) } }),
  },
  {
    id: "vital-fertilidade", kind: "costumes", kingdom: "ambos", label: "mais filhotes (ou mais sementes) a cada reprodução",
    eligible: (_w, g) => g.life.fertility < 0.95,
    pressure: () => 0.45,
    apply: (g) => ({ ...g, life: { ...g.life, fertility: clamp(g.life.fertility + 0.14, 0, 1) } }),
  },
  {
    id: "vital-metabolismo", kind: "rotina", kingdom: "ambos", label: "metabolismo mais eficiente: tira mais energia de cada refeição e passa mais tempo sem comer",
    eligible: (_w, g) => g.life.metabolism > 0.12,
    pressure: (w) => clamp01(0.3 + (w.waterPct < 30 ? 0.3 : 0)),
    apply: (g) => ({ ...g, life: { ...g.life, metabolism: clamp(g.life.metabolism - 0.12, 0, 1) } }),
  },
  {
    id: "migracao-rota", kind: "migracao", multi: true, label: "memória de rota: passa a migrar entre as zonas do planeta seguindo a estação, em bando ou cardume",
    eligible: (_w, g) => migrationEligible(g) && !g.migration.enabled,
    pressure: (_w, g) => clamp01(0.35 + g.life.senses * 0.3 + g.speed * 0.25),
    apply: (g, rng) => ({
      ...g,
      migration: {
        enabled: true, mode: "ida-volta" as const,
        stops: (rng() < 0.5 ? ["quente", "meio", "fria"] : ["fria", "meio", "quente"]) as ClimateZone[],
        origin: null, routes: [],
        trigger: "estacao" as const, restStops: true, group: true,
      },
    }),
  },
  {
    id: "cardapio-especializacao", kind: "rotina", multi: true, label: "especialização no cardápio: ficou craque em caçar e comer as presas que costuma perseguir",
    eligible: (_w, g) => g.preyMenu.length > 0,
    pressure: () => 0.65,
    apply: (g) => ({
      ...g,
      preyFamiliarity: g.preyMenu.map((id) => ({
        speciesId: id,
        level: clamp(preyFamiliarityFor(g, id) + 0.22, 0, 1),
      })),
    }),
  },
  // --- Deriva aleatória (neutra: espalha devagar) --------------------------
  {
    id: "acaso-cor", kind: "acaso", kingdom: "ambos", label: "uma nova tonalidade de cor",
    eligible: () => true,
    pressure: () => 0.15,
    apply: (g, rng) => ({ ...g, hue: (g.hue + (rng() < 0.5 ? -0.13 : 0.13) + 1) % 1 }),
  },
  {
    id: "acaso-orelhas", kind: "acaso", multi: true, label: "orelhas um pouco maiores",
    eligible: () => true,
    pressure: () => 0.15,
    apply: (g) => ({ ...g, ears: clamp(g.ears + 0.22, 0, 1) }),
  },
  {
    id: "acaso-espinhas", kind: "acaso", multi: true, label: "uma fileira de espinhas novas nas costas",
    eligible: (_w, g) => g.spikes < 8,
    pressure: () => 0.15,
    apply: (g) => ({ ...g, spikes: clamp(g.spikes + 2, 0, 8) }),
  },
  {
    id: "acaso-padrao", kind: "acaso", kingdom: "ambos", label: "um padrão de cor diferente",
    eligible: () => true,
    pressure: () => 0.15,
    apply: (g, rng) => ({ ...g, pattern: (["plain", "stripes", "spots"] as const)[Math.floor(rng() * 3)]! }),
  },
  // --- Assets: a cara e o corpo mudam de verdade --------------------------
  {
    id: "asset-olhos", kind: "rotina", multi: true, label: "olhos de outro formato, adaptados ao jeito de caçar e fugir da espécie",
    eligible: () => true,
    pressure: (_w, g) => clamp01(0.3 + g.nightVision * 0.4),
    apply: (g, rng) => ({ ...g, eyeStyle: pickAsset(rng, EYE_STYLES) }),
  },
  {
    id: "asset-boca", kind: "rotina", multi: true, label: "boca de outro formato — bico, mandíbula, tromba ou boca larga — para o alimento da rotina dela",
    eligible: () => true,
    pressure: () => 0.45,
    apply: (g, rng) => ({ ...g, mouthStyle: pickAsset(rng, MOUTH_STYLES) }),
  },
  {
    id: "asset-orelhas", kind: "acaso", multi: true, label: "orelhas (ou antenas) de outro formato",
    eligible: () => true,
    pressure: () => 0.2,
    apply: (g, rng) => ({ ...g, earStyle: pickAsset(rng, EAR_STYLES), ears: clamp(g.ears + 0.15, 0, 1) }),
  },
  {
    id: "asset-cabeca", kind: "acaso", multi: true, label: "formato de cabeça diferente do dos ancestrais",
    eligible: () => true,
    pressure: () => 0.2,
    apply: (g, rng) => ({ ...g, headShape: pickAsset(rng, HEAD_SHAPES) }),
  },
  {
    id: "asset-cauda", kind: "migracao", multi: true, label: "cauda de outro formato para o equilíbrio e a natação nas migrações",
    eligible: (_w, g) => g.tailLen > 0.2,
    pressure: (_w, g) => clamp01(0.3 + g.speed * 0.4),
    apply: (g, rng) => ({ ...g, tailStyle: pickAsset(rng, TAIL_STYLES) }),
  },
  {
    id: "asset-patas", kind: "terreno", multi: true, label: "patas de outro formato para o chão onde a espécie vive — garras, cascos ou pés chatos",
    eligible: (_w, g) => g.legs > 0,
    pressure: () => 0.4,
    apply: (g, rng) => ({ ...g, footStyle: pickAsset(rng, FOOT_STYLES) }),
  },
  {
    id: "asset-pele", kind: "terreno", multi: true, label: "pele de outro tipo — escamas, pelagem ou couraça — contra o clima do lugar",
    eligible: () => true,
    pressure: (w) => clamp01(Math.abs(w.tempC - 18) / 50),
    apply: (g, rng) => ({ ...g, skinStyle: pickAsset(rng, SKIN_STYLES) }),
  },
  // --- Plantas: a árvore também evolui ------------------------------------
  {
    id: "planta-copa", kind: "terreno", kingdom: "planta", multi: true, label: "copa de outro formato para captar a luz sem fazer sombra nas próprias folhas",
    eligible: () => true,
    pressure: () => 0.55,
    apply: (g, rng) => ({ ...g, canopyStyle: pickPlantAsset(rng, CANOPY_STYLES, g.habitat) }),
  },
  {
    id: "planta-tronco", kind: "terreno", kingdom: "planta", multi: true, label: "tronco de outro formato, mais resistente ao vento e à seca do lugar",
    eligible: () => true,
    pressure: () => 0.45,
    apply: (g, rng) => ({ ...g, trunkStyle: pickPlantAsset(rng, TRUNK_STYLES, g.habitat), bodyLen: clamp(g.bodyLen + 0.25, 0.5, 3.2) }),
  },
  {
    id: "planta-folhas", kind: "rotina", kingdom: "planta", multi: true, label: "folhas de outro formato para perder menos água e captar mais luz",
    eligible: () => true,
    pressure: (w) => clamp01(0.3 + Math.max(0, w.tempC - 15) / 60),
    apply: (g, rng) => ({ ...g, leafStyle: pickPlantAsset(rng, LEAF_STYLES, g.habitat) }),
  },
  {
    id: "planta-frutos", kind: "costumes", kingdom: "planta", multi: true, label: "frutos e flores novos que atraem os animais que espalham as sementes dela",
    eligible: () => true,
    pressure: () => 0.5,
    apply: (g, rng) => ({ ...g, fruitStyle: pickPlantAsset(rng, FRUIT_STYLES, g.habitat) }),
  },
  {
    id: "planta-raizes", kind: "migracao", kingdom: "planta", multi: true, label: "raízes de outro formato, espalhando a espécie para solos novos",
    eligible: () => true,
    pressure: () => 0.4,
    apply: (g, rng) => ({ ...g, rootStyle: pickPlantAsset(rng, ROOT_STYLES, g.habitat) }),
  },
  {
    id: "planta-alta", kind: "rotina", kingdom: "planta", multi: true, label: "cresce mais alta que as vizinhas para ficar com a luz do topo",
    eligible: (_w, g) => g.size < 3.6,
    pressure: () => 0.55,
    apply: (g) => ({ ...g, size: clamp(g.size * 1.15, 0.15, 4), bodyLen: clamp(g.bodyLen + 0.3, 0.5, 3.2) }),
  },
  {
    id: "planta-frio", kind: "terreno", kingdom: "planta", multi: true, label: "folhas em agulha e casca grossa contra o frio",
    eligible: (w) => w.tempC < 10,
    pressure: (w) => clamp01((12 - w.tempC) / 45),
    apply: (g) => ({ ...g, leafStyle: "agulhas" as LeafStyle, canopyStyle: "conica" as CanopyStyle, coldResist: clamp(g.coldResist + 0.16, 0, 1) }),
  },
  {
    id: "planta-agua", kind: "migracao", kingdom: "planta", multi: true, label: "frequenta cada vez mais as margens e águas rasas, com raízes aéreas",
    eligible: (w, g) => g.habitat === "land" && w.waterPct > 12,
    pressure: (w) => clamp01(0.25 + w.waterPct / 180),
    apply: (g) => ({ ...g, habitat: "amphibious" as Habitat, rootStyle: "aereas" as RootStyle }),
  },
];

export function mutationDef(id: string): MutationDef | undefined {
  return MUTATIONS.find((m) => m.id === id);
}

// ---------------------------------------------------------------- naming

const SYL_A = ["ka", "zor", "mi", "ta", "lu", "vex", "or", "an", "shi", "dra", "kel", "nu", "pha", "gor", "ix", "ul", "bra", "sen", "tho", "qui"];
const SYL_B = ["ra", "tos", "mia", "rex", "lon", "vus", "kar", "dis", "na", "phor", "tus", "lia", "gon", "ris", "ax", "um", "eth", "or", "is", "uk"];
const EPITHET = ["das profundezas", "da floresta", "veloz", "antigo", "das planícies", "noturno", "das marés", "colossal", "silencioso", "das montanhas", "do pântano", "alado", "das areias", "primitivo", "das águas frias"];

export function speciesName(rng: () => number, used: Set<string>): string {
  for (let tries = 0; tries < 40; tries++) {
    const a = SYL_A[Math.floor(rng() * SYL_A.length)]!;
    const b = SYL_B[Math.floor(rng() * SYL_B.length)]!;
    let name = (a + b).replace(/^./, (c) => c.toUpperCase());
    if (rng() < 0.45) name += " " + EPITHET[Math.floor(rng() * EPITHET.length)]!;
    if (!used.has(name)) { used.add(name); return name; }
  }
  const fallback = `Espécie ${Math.floor(rng() * 9000 + 1000)}`;
  used.add(fallback);
  return fallback;
}

// ---------------------------------------------------------------- evolution

export interface EvoEvent {
  kind: "speciation" | "extinction" | "multicellular" | "colonization" | "catastrophe" | "mutation" | "mutation-start" | "mutation-lost" | "hybridization" | "merge";
  text: string;
  speciesName: string;
  genome?: Genome;
  parentId?: number | null;
  habitat?: Habitat;
  kingdom?: Kingdom;
  stage?: "microbe" | "multi"; // implicit recovery events seed cells first
  catastrophe?: CatastropheOutcome;
  // Cross-breeding events: both parent species of a hybrid, or the
  // survivor/absorbed pair of a union (so the UI can name them and move
  // the selection off a species that just united into another).
  crossParentNames?: [string, string];
  otherParentId?: number;
  survivorId?: number;
  absorbedId?: number;
}

export interface EvoUpdate {
  id: number;
  population: number;
  extinct: boolean;
  genome?: Genome; // set when a gradual mutation fixed in the species
  mutation?: MutationState | null; // set when mutationChanged
  mutationChanged?: boolean;
}

export interface EvoResult {
  updates: EvoUpdate[];
  events: EvoEvent[];
  catastrophe?: CatastropheOutcome;
}

// Fitness of a species in a world: does the planet still suit it?
export function fitness(world: WorldData, g: Genome): number {
  let f = 1;
  if (world.atmosphere === "none" && g.habitat !== "water") f *= 0.15;
  if (world.waterPct === 0 && (g.habitat === "water" || g.habitat === "amphibious")) f *= 0.05;
  if (world.waterPct === 100 && g.habitat === "land") f *= 0.05;
  if (world.waterPct === 100 && g.habitat === "air") f *= 0.7;
  if (world.tempC < 0) {
    // A frozen planet is hostile in proportion to how little cold
    // resistance the species has: at -20°C a cold-0 species is in
    // steep decline, a fully cold-hardy one barely notices.
    const cold = Math.min(1, -world.tempC / 45);
    f *= Math.max(0.04, 1 - cold * (1 - g.coldResist * 0.88));
  }
  if (world.tempC > 45) f *= 0.5;
  if (world.rotationHours === 0 && g.habitat !== "water") {
    f *= g.kingdom === "planta" ? 0.6 + g.coldResist * 0.4 : 0.55 + g.intelligence * 0.45; // dark side is for the very evolved
  }
  // Vital functions and reasoning are fitness too: a rational species
  // plans around scarcity, strong immunity/thermoregulation ride out
  // disease and climate swings, and a migratory species can leave a
  // region that turned hostile instead of dying in it.
  const life = normalizeLifeFunctions(g);
  f *= 0.82 + life.immunity * 0.14 + life.thermoregulation * 0.12 + Math.min(1, g.reasoning ?? 0) * 0.14;
  if (g.migration?.enabled) f *= 1.08;
  // Divisão das águas: cada nível precisa existir no planeta. Sem mar
  // fundo não há abissal; planeta quase todo oceano tem pouca margem
  // para peixe de rio. E o que o player pintou no mapa 2D conta de
  // verdade: pintar águas profundas cria habitat abissal, espalhar uma
  // planta pelo mapa faz ela prosperar onde foi plantada.
  if (g.habitat === "water") {
    const lvl = waterLevelOf(g);
    if (lvl === "profunda" && world.waterPct < 12) f *= 0.55;
    if (lvl === "rasa" && world.waterPct > 96) f *= 0.7;
    const stats = terrainMapStats(world.terrainMap);
    if (stats.painted > 0) {
      const cells = stats.water[lvl];
      f *= cells >= 24 ? 1.12 : cells > 0 ? 1.05 : 0.92;
    }
  }
  return f;
}

const CARRYING = 900_000;

export interface EvoOptions {
  // Multiplier on how fast a gradual mutation starts and spreads.
  mutationSpeed?: number;
  // When true, this step produces NO new species/subspecies and no
  // microbe->multicellular leap: evolution happens only inside the
  // existing species (used while the player explores the surface, so
  // the animals they are watching change in place).
  suppressSpeciation?: boolean;
}

// ---------------------------------------------------------- cell phase
// How long a seeded cell lineage takes to organise into a multicellular
// being. Deterministic per lineage (2.5–7 million years for the first
// animal and the first plant lineages), so the 2D cell phase can SHOW
// the cells multiplying, joining into a colony and specialising with a
// real progress bar — and the leap then actually happens when the bar
// fills, instead of a hidden dice roll after 100 million years.
export function multicellularThresholdYears(parent: SpeciesData): number {
  const h = mulberry32((parent.id * 2246822519) >>> 0)();
  return 2_500_000 + h * 4_500_000;
}

export interface CellProgress {
  progress: number; // 0..1 toward multicellular
  thresholdYears: number;
  lineageAgeYears: number;
  stageLabel: string;
  done: boolean; // this lineage already produced a multicellular descendant
}

export function cellProgress(parent: SpeciesData, species: SpeciesData[], ageYears: number): CellProgress {
  const thresholdYears = multicellularThresholdYears(parent);
  const lineageAgeYears = Math.max(0, ageYears - parent.bornYear);
  // Done only while a multicellular descendant is ALIVE: if a catastrophe
  // wipes the descendants out, the surviving cells organise again instead
  // of the world staying dead forever.
  const done = species.some((s) => s.stage === "multi" && !s.extinct && s.parentId === parent.id);
  const progress = done ? 1 : Math.min(1, lineageAgeYears / thresholdYears);
  const plant = parent.genome.kingdom === "planta";
  const stageLabel = done
    ? (plant ? "já virou planta multicelular" : "já virou animal multicelular")
    : progress < 0.3
      ? "células se multiplicando"
      : progress < 0.6
        ? "células se juntando em colônia"
        : progress < 0.88
          ? "células se especializando"
          : (plant ? "quase uma planta — brotando" : "quase um ser multicelular");
  return { progress, thresholdYears, lineageAgeYears, stageLabel, done };
}

export function evolveStep(
  world: WorldData,
  species: SpeciesData[],
  years: number,
  rng: () => number,
  options?: EvoOptions,
): EvoResult {
  const mutationSpeed = Math.max(0.25, Math.min(6, options?.mutationSpeed ?? 1));
  // "Apenas espécies criadas pelo player": the world itself suppresses
  // every spontaneous birth — no cell->multicellular leap, no
  // spontaneous cells, no speciation. Populations, gradual
  // within-species mutations and catastrophes keep running under
  // their own rules; only NEW species stop arising on their own, so
  // the species alive are the ones the player created, seeded as
  // cells, or permitted. The ONE exception is the separate
  // "reprodução entre espécies semelhantes" option: with it on,
  // cross-breeding (hybrid species / union, below) may still happen
  // even under playerSpeciesOnly — but only between species already
  // present that the player created or permitted. With
  // playerSpeciesOnly off it may happen between any compatible
  // species; with the crossbreeding option off it never happens.
  const suppressSpeciation = (options?.suppressSpeciation ?? false) || world.playerSpeciesOnly;
  const updates: EvoResult["updates"] = [];
  const events: EvoEvent[] = [];
  const alive = species.filter((s) => !s.extinct);
  const multis = alive.filter((s) => s.stage === "multi");
  const predatorPressure = multis.filter((s) => s.genome.diet === "carnivore").length;
  const herbivorePressure = multis.filter((s) => s.genome.diet === "herbivore").length;
  // The food web, by region: a carnivore can only thrive where prey lives
  // in ITS climate region, and a herbivore where plant species of its
  // region actually grow. Diet is not a label — it ties each species to
  // what its own part of the planet offers to eat (and to drink).
  const homeZones = assignHomeZones(species);
  const foodWeb = new Map<string, { prey: number; plants: number; predators: number }>();
  for (const m of multis) {
    // A migratory species is present (as prey, predator or plant food)
    // at every stop on its route, not only at home.
    for (const zone of speciesZones(m, homeZones)) {
      const key = `${m.genome.body}:${zone}`;
      const cell = foodWeb.get(key) ?? { prey: 0, plants: 0, predators: 0 };
      if (m.genome.kingdom === "planta") cell.plants++;
      else if (m.genome.diet === "carnivore") cell.predators++;
      else cell.prey++;
      foodWeb.set(key, cell);
    }
  }
  const speciesById = new Map(species.map((x) => [x.id, x]));
  // The early biosphere is sheltered: while fewer than 10 multicellular
  // species share the era, NOTHING goes extinct on its own — no natural
  // disaster (below) and no population crash either. A cell that just
  // became a living being gets tens of millions of years to establish
  // itself and diversify before extinction enters the game.
  const shelteredEra = multis.length < DISASTER_MIN_SPECIES;

  for (const s of alive) {
    const speciesAge = Math.max(0, world.ageYears - s.bornYear);
    const establishing = speciesAge < ESTABLISHMENT_YEARS;
    let fit = fitness(world, s.genome);
    // A young lineage is not crushed by a harsh planet on day one: its
    // effective fitness is floored while it establishes itself.
    if (establishing) fit = Math.max(fit, 0.62);
    else if (shelteredEra) fit = Math.max(fit, 0.4);
    const base = s.stage === "microbe" ? 0.9 : s.genome.kingdom === "planta" ? 0.72 : 0.55;
    let growth = base * fit;
    // Births, deaths and care: fertility makes more young, parental care
    // and lifespan keep them (and the adults) alive, immunity holds off
    // disease, a fast metabolism burns food faster, and rational
    // species provision and teach — all of it moves the population.
    const life = normalizeLifeFunctions(s.genome);
    if (s.stage === "multi") {
      growth += (life.fertility - 0.5) * 0.13 + life.parentalCare * 0.055
        + life.lifespan * 0.045 + life.immunity * 0.035
        - (life.metabolism - 0.5) * 0.07 + Math.min(1.4, s.genome.reasoning ?? 0) * 0.028;
    }
    if (s.genome.diet === "herbivore" || s.genome.diet === "filter") growth -= Math.min(0.18, predatorPressure * 0.03);
    if (s.genome.diet === "carnivore") growth -= 0.12; // predators are rarer
    if (s.genome.kingdom === "planta") growth -= Math.min(0.15, herbivorePressure * 0.02); // grazers prune, never erase
    // Planta espalhada pelo player no mapa 2D prospera onde foi plantada.
    if (s.genome.kingdom === "planta" && terrainMapStats(world.terrainMap).plantSpecies.has(s.id)) growth += 0.09;
    if (s.stage === "multi" && s.genome.kingdom !== "planta") {
      const myZones = speciesZones(s, homeZones);
      {
        // Food across every zone this species uses (home + migration
        // route), neighbouring regions at half weight (border fringe).
        let prey = 0;
        let plants = 0;
        const counted = new Set<ClimateZone>();
        for (const zone of myZones) {
          const cell = foodWeb.get(`${s.genome.body}:${zone}`);
          if (cell) { prey += cell.prey; plants += cell.plants; counted.add(zone); }
        }
        for (const zone of ["quente", "meio", "fria"] as ClimateZone[]) {
          if (counted.has(zone)) continue;
          const cell = foodWeb.get(`${s.genome.body}:${zone}`);
          if (cell) { prey += cell.prey * 0.35; plants += cell.plants * 0.35; }
        }
        if (s.genome.diet === "carnivore") {
          growth += prey === 0 ? -0.16 : Math.min(0.1, prey * 0.035);
        } else if (s.genome.diet === "herbivore" || s.genome.diet === "omnivore") {
          growth += plants === 0 ? -0.1 : Math.min(0.09, plants * 0.03);
        } else if (s.genome.diet === "filter") {
          growth += world.waterPct >= 20 ? 0.05 : -0.12;
        }
        // The programmed diet: specialising pays when the exact menu
        // species is actually reachable (same zone, or brought together
        // by either side's migration route), the exact plant PART is
        // still offered by that plant, and familiarity is high. A
        // strict specialist ("só come o cardápio") whose programmed
        // food lives somewhere it never goes — or stopped fruiting —
        // goes properly hungry; a preference eater just does worse.
        const dietPlan = normalizeDietPlan(s.genome.dietPlan);
        if (s.genome.preyMenu.length > 0) {
          let reachable = 0;
          let familiarity = 0;
          for (const preyId of s.genome.preyMenu) {
            const menuSpecies = speciesById.get(preyId);
            if (!menuSpecies || menuSpecies.extinct || menuSpecies.genome.body !== s.genome.body) continue;
            const preyZones = speciesZones(menuSpecies, homeZones);
            if (!preyZones.some((z) => myZones.includes(z))) continue;
            if (menuSpecies.genome.kingdom === "planta") {
              const choices = dietPlan.plantFoods.filter((f) => f.speciesId === preyId);
              const offered = plantFoodPartsFor(menuSpecies.genome);
              if (choices.length > 0 && !choices.some((f) => f.part === "qualquer" || offered.includes(f.part))) {
                continue; // it only eats that part, and the plant no longer offers it
              }
            }
            reachable++;
            familiarity += preyFamiliarityFor(s.genome, preyId);
          }
          if (reachable > 0) {
            growth += 0.035 + Math.min(0.09, (familiarity / reachable) * 0.09);
          } else if (dietPlan.mode === "restrita") {
            growth -= 0.16; // refuses everything else, and its food is not here
          } else if (dietPlan.mode === "preferencia") {
            growth -= 0.07; // menu food exists, but never where this animal goes
          }
        } else if (dietPlan.mode === "restrita" && hasProgrammedDiet(s.genome)) {
          // Strict on generic choices only (a plant part, a prey kind,
          // a plankton): fine where that food exists, hungry where not.
          const genericOk =
            (s.genome.diet === "filter" && world.waterPct >= 20)
            || ((s.genome.diet === "herbivore" || s.genome.diet === "omnivore") && (plants > 0 || dietPlan.plantParts.includes("capim")))
            || ((s.genome.diet === "carnivore" || s.genome.diet === "omnivore") && prey > 0);
          growth += genericOk ? 0.02 : -0.12;
        }
      }
      // Thirst is real at population scale too: land animals on a nearly
      // waterless world struggle to find anywhere to drink.
      if ((s.genome.habitat === "land" || s.genome.habitat === "air") && s.genome.body === "planeta" && world.waterPct < 5) {
        growth -= 0.07;
      }
    }
    // Founder boost: a small young population grows toward safety instead
    // of spiralling to zero (the old model multiplied a founder pop of
    // 3,000 by a negative rate every step, so a brand-new multicellular
    // species was extinct within seconds of appearing).
    if (establishing && s.population < 80_000) growth += 0.38;
    const steps = Math.max(1, Math.round(years / 500_000));
    let pop = s.population;
    for (let i = 0; i < steps; i++) {
      let r = (growth - 0.45) * 0.9 + (rng() - 0.5) * 0.25;
      // Decline is capped per step: even a badly suited established
      // species fades over millions of years, not in one tick.
      r = Math.max(establishing || shelteredEra ? -0.08 : -0.32, r);
      pop = pop * (1 + r);
      pop = Math.min(pop, CARRYING * (0.4 + fit) * (0.85 + life.lifespan * 0.25 + Math.min(1.4, s.genome.reasoning ?? 0) * 0.12));
      if (pop < 60) { pop = 0; break; }
    }
    pop = Math.max(0, Math.round(pop));
    if (pop < 1_500) {
      if (establishing || shelteredEra || s.stage === "microbe") {
        // Sheltered: the population bottoms out at a refuge instead of
        // going extinct. Extinction by population dynamics only becomes
        // possible once the era has its 10+ species AND this species is
        // past its establishment grace period.
        pop = Math.max(pop, s.stage === "microbe" ? 20_000 : 1_500);
      } else if (pop < 60) {
        pop = 0;
      }
    }
    if (pop === 0) {
      updates.push({ id: s.id, population: 0, extinct: true });
      events.push({ kind: "extinction", text: `${s.name} foi extinta.`, speciesName: s.name });
    } else if (pop !== s.population) {
      updates.push({ id: s.id, population: pop, extinct: false });
    }
  }

  // The microbe -> multicellular leap, for BOTH lineages: animal cells
  // become animals and plant cells become plants/trees, each on its own
  // deterministic schedule (see cellProgress) that the 2D cell phase
  // shows filling up. A lineage leaps once; seeding life again starts a
  // new lineage that can leap again. (Suppressed in surface-exploration
  // steps: there, evolution is within-species only.)
  const microbes = alive.filter((s) => s.stage === "microbe" && s.population > 0);
  if (!suppressSpeciation) {
    for (const kingdom of ["animal", "planta"] as Kingdom[]) {
      const parent = microbes.find((m) => m.genome.kingdom === kingdom
        && !species.some((x) => x.stage === "multi" && !x.extinct && x.parentId === m.id)
        && world.ageYears - m.bornYear >= multicellularThresholdYears(m));
      if (parent) {
        const plant = kingdom === "planta";
        const habitat: Habitat = plant
          ? (world.waterPct >= 100 ? "water" : "land")
          : (world.waterPct > 0 ? "water" : "land");
        const genome = plant ? randomPlantGenome(rng, habitat) : randomMultiGenome(rng, habitat);
        genome.body = parent.genome.body;
        genome.hue = (parent.genome.hue + (rng() - 0.5) * 0.12 + 1) % 1;
        genome.cellStyle = parent.genome.cellStyle;
        events.push({
          kind: "multicellular",
          text: plant
            ? `Vida multicelular vegetal! As células de ${parent.name} se juntaram, se especializaram e viraram as primeiras plantas — daqui nascem as árvores, que também vão evoluir.`
            : `Vida multicelular! As células de ${parent.name} se juntaram, se especializaram e se organizaram em um animal complexo.`,
          speciesName: "",
          genome,
          parentId: parent.id,
          habitat,
          kingdom,
        });
        continue;
      }
      // Legacy worlds seeded before plant cells existed (or a kingdom
      // wiped out long ago): if life exists but no living lineage of this
      // kingdom does, hidden algae / surviving cells eventually organise
      // again, so trees return instead of the planet staying bare forever.
      const hasKingdomLife = alive.some((s) => s.genome.kingdom === kingdom
        && (s.stage === "multi" || s.stage === "microbe"));
      if (!hasKingdomLife && alive.length > 0 && rng() < probPerMyr(0.5, years)) {
        // Recovery goes through the CELL PHASE too: hidden algae /
        // surviving cells appear first and are shown multiplying and
        // joining in 2D, and only then become plants/animals — trees
        // never just pop into existence.
        const plant = kingdom === "planta";
        const genome = microbeGenome(rng, kingdom);
        events.push({
          kind: "colonization",
          text: plant
            ? "Células vegetais apareceram nas águas: algas fotossintetizantes escondidas começaram a se multiplicar. Veja na fase das células — daqui nascem as plantas e árvores deste mundo."
            : "Células animais sobreviventes voltaram a se multiplicar. Veja na fase das células — daqui a vida animal se reorganiza.",
          speciesName: "",
          genome,
          parentId: null,
          habitat: "water",
          kingdom,
          stage: "microbe",
        });
      }
    }
  }

  // Natural catastrophes: OFF until at least 10 multicellular species
  // live in the same era (animals + plants). Before that, no asteroid,
  // ice age or pandemic falls on its own and erases the young biosphere;
  // afterwards the Earth-like cadence (~one per 70 Myr) switches on.
  let catastrophe: CatastropheOutcome | undefined;
  const aliveNow = species.filter((s) => !s.extinct && (updates.find((u) => u.id === s.id)?.population ?? s.population) > 0);
  if (naturalDisastersUnlocked(aliveNow)) {
    const pCat = probPerMyr(1 / 70, years);
    if (rng() < pCat) {
      const pool = naturalCatastrophePool(aliveNow);
      const def = pool[Math.floor(rng() * pool.length)]!;
      // Apply on top of this step's growth: rebuild current populations.
      const current = species.map((s) => {
        const u = updates.find((x) => x.id === s.id);
        return u ? { ...s, population: u.population, extinct: u.extinct } : s;
      });
      catastrophe = applyCatastrophe(current, def, rng);
      for (const cu of catastrophe.updates) {
        const i = updates.findIndex((x) => x.id === cu.id);
        if (i >= 0) updates[i] = cu;
        else updates.push(cu);
        if (cu.extinct) {
          events.push({ kind: "extinction", text: `${current.find((s) => s.id === cu.id)?.name ?? "Uma espécie"} foi extinta por: ${def.name.toLowerCase()}.`, speciesName: current.find((s) => s.id === cu.id)?.name ?? "" });
        }
      }
      events.push({ kind: "catastrophe", text: catastrophe.text, speciesName: "", catastrophe });
    }
  }

  // Gradual mutations — the hereditary model: every newborn is born with
  // mini mutations of its own. The engine tracks ONE variant per species:
  // the one that appeared in a few pups and now may be passed on. It starts
  // RARE (a handful of carriers). If the carriers reproduce and their
  // children inherit it, the share of carriers grows logistically over the
  // generations — slow while rare, fast in the middle. Timescale is
  // geological, not arcade: a favoured variant takes on the order of
  // 20–40 MILLION years to become the species' common trait, a neutral one
  // longer, and a new tracked variant only starts every few tens of
  // millions of years per species — with only a few species mutating at
  // once, so the world does not churn every few seconds. While it is still
  // rare it can also be LOST. When it reaches ~everyone it becomes a
  // visible permanent genome change IN THE SAME SPECIES — no new species
  // or subspecies is created. Skipped entirely when the world has
  // mutations turned off, and in a catastrophe step.
  const curGenome = new Map<number, Genome>(species.map((s) => [s.id, s.genome]));
  const curMutation = new Map<number, MutationState | null>(species.map((s) => [s.id, s.mutation]));
  // Getting used to the menu: a species that keeps meeting (and eating)
  // its menu prey grows familiar with it over the generations — faster
  // when rational parents teach the young — while familiarity with prey
  // it never meets anymore slowly fades. Persisted in the genome.
  for (const s of alive) {
    if (s.stage !== "multi" || s.genome.preyMenu.length === 0) continue;
    const myZones = speciesZones(s, homeZones);
    let changed = false;
    const nextFamiliarity = s.genome.preyMenu.map((preyId) => {
      const menuSpecies = speciesById.get(preyId);
      const reachable = !!menuSpecies && !menuSpecies.extinct
        && menuSpecies.genome.body === s.genome.body
        && speciesZones(menuSpecies, homeZones).some((z) => myZones.includes(z));
      const before = preyFamiliarityFor(s.genome, preyId);
      const rate = (0.012 + Math.min(1.4, s.genome.reasoning ?? 0) * 0.014 + s.genome.life.parentalCare * 0.008)
        * (years / 1_000_000);
      const after = reachable
        ? Math.min(1, before + rate * (1 - before))
        : Math.max(0, before - 0.008 * (years / 1_000_000));
      if (Math.abs(after - before) > 0.02) changed = true;
      return { speciesId: preyId, level: after };
    });
    if (changed) {
      const newGenome = { ...s.genome, preyFamiliarity: nextFamiliarity };
      curGenome.set(s.id, newGenome);
      const entry = updates.find((u) => u.id === s.id);
      if (entry && !entry.extinct) entry.genome = newGenome;
      else if (!entry) updates.push({ id: s.id, population: s.population, extinct: false, genome: newGenome });
    }
  }
  if (world.mutationsEnabled && !catastrophe) {
    const maxConcurrent = Math.max(2, Math.min(4, Math.round(alive.length / 6)));
    let concurrent = alive.filter((s) => s.mutation).length;
    let fixedThisStep = 0;
    // Shuffled so the concurrency cap does not always favour the oldest.
    const order = [...alive];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    for (const s of order) {
      const up = updates.find((u) => u.id === s.id);
      const popNow = up ? up.population : s.population;
      if ((up && up.extinct) || popNow <= 200) continue;
      const g = curGenome.get(s.id)!;
      let mut = curMutation.get(s.id) ?? null;
      let changed = false;
      let justStarted = false;
      if (!mut && concurrent < maxConcurrent) {
        const startChance = probPerMyr(0.015 * mutationSpeed, years);
        if (rng() < startChance) {
          const pool = MUTATIONS.filter((d) => (!d.multi || s.stage === "multi")
            && (d.kingdom === "ambos" || (d.kingdom ?? "animal") === g.kingdom)
            && d.eligible(world, g));
          if (pool.length > 0) {
            // Weighted pick: the situation's strongest pressures surface first.
            let total = 0;
            for (const d of pool) total += 0.25 + d.pressure(world, g);
            let roll = rng() * total;
            let picked = pool[pool.length - 1]!;
            for (const d of pool) {
              roll -= 0.25 + d.pressure(world, g);
              if (roll <= 0) { picked = d; break; }
            }
            // Born in just a few pups: the first carriers are a tiny
            // fraction of the whole population.
            const carriers = 1 + Math.floor(rng() * 4);
            mut = {
              defId: picked.id, kind: picked.kind, label: picked.label,
              progress: Math.min(0.03, Math.max(0.004, carriers / Math.max(1, popNow))),
              startedYear: world.ageYears,
            };
            changed = true;
            justStarted = true;
            concurrent++;
            events.push({
              kind: "mutation-start",
              text: `Um filhote de ${s.name} nasceu com uma mini mutação: ${picked.label} (${MUTATION_KIND_LABEL[picked.kind].toLowerCase()}). Por enquanto só uns poucos a carregam — se eles se reproduzirem e passarem ela aos filhos, geração após geração, ao longo de dezenas de milhões de anos, ela pode virar o traço comum da espécie.`,
              speciesName: s.name,
            });
          }
        }
      }
      // A variant that just appeared does not also spread across the whole
      // step that created it — spreading starts on the next steps.
      if (mut && !justStarted) {
        const def = mutationDef(mut.defId);
        if (!def) {
          mut = null;
          changed = true;
          concurrent--;
        } else {
          const pressure = def.pressure(world, g);
          // Hereditary spread, integrated exactly: carriers reproduce and
          // each child may inherit the variant, so the carriers' share
          // follows a logistic curve in simulated years — slow while
          // rare, fast in the middle, slow again near everyone. The rate
          // k (per million years) is set by WHY it helps: strong terrain/
          // routine/custom/migration pressure fixes in ~20–40 Myr, neutral
          // drift takes far longer.
          const k = (0.06 + pressure * 0.26) * mutationSpeed;
          const odds = (mut.progress / (1 - mut.progress)) * Math.exp(k * (years / 1_000_000));
          const next = odds / (1 + odds);
          // While carriers are still rare, the variant can simply be
          // lost: if the few who carry it don't pass it on, it vanishes.
          const lostChance = next < 0.08
            ? Math.min(0.25, probPerMyr(0.01 * (1.15 - pressure), years))
            : 0;
          if (lostChance > 0 && rng() < lostChance) {
            events.push({
              kind: "mutation-lost",
              text: `A mini mutação de ${s.name} (${def.label}) se perdeu: os poucos portadores não a passaram adiante.`,
              speciesName: s.name,
            });
            mut = null;
            changed = true;
            concurrent--;
          } else if (next >= 0.97 && fixedThisStep < 1) {
            const newGenome = sanitizeForHabitat(def.apply(g, rng));
            curGenome.set(s.id, newGenome);
            events.push({
              kind: "mutation",
              text: `A mutação virou o comum de ${s.name}: ${def.label} — passou de pais para filhos por gerações, ao longo de ${formatYears(Math.max(0, world.ageYears - mut.startedYear))}, até quase toda a espécie carregar (${MUTATION_KIND_LABEL[def.kind].toLowerCase()}).`,
              speciesName: s.name,
            });
            mut = null;
            changed = true;
            concurrent--;
            fixedThisStep++;
            const entry = updates.find((u) => u.id === s.id);
            if (entry) entry.genome = newGenome;
            else updates.push({ id: s.id, population: popNow, extinct: false, genome: newGenome });
          } else {
            // Hold just below fixation when another species already fixed
            // this step, so changes land one at a time, not in a burst.
            const held = Math.min(next, 0.965);
            if (held !== mut.progress) {
              mut = { ...mut, progress: held };
              changed = true;
            }
          }
        }
      }
      if (changed) {
        curMutation.set(s.id, mut);
        const entry = updates.find((u) => u.id === s.id);
        if (entry) { entry.mutation = mut; entry.mutationChanged = true; }
        else updates.push({ id: s.id, population: popNow, extinct: false, mutation: mut, mutationChanged: true });
      }
    }
  }

  // Speciation: GLOBAL and at most ONE per step — not a per-species dice
  // roll (that made 27 species produce a new one every few seconds).
  // While the era is still filling up toward its first 10 species, an
  // adaptive radiation runs a little faster (empty niches everywhere, as
  // after the Cambrian explosion) so real variety — animals AND trees,
  // each daughter with a new face/body from the asset catalogue — exists
  // before natural disasters unlock. From 10 species on it slows right
  // down to roughly one speciation per ~20+ million years, slower as
  // niches fill. The parent must be established (millions of years old,
  // big population), and the daughter diverges hard while keeping the
  // family signature (see divergeGenome). Skipped in surface steps and
  // right after a catastrophe.
  if (!suppressSpeciation && !catastrophe && multis.length > 0 && multis.length < 60) {
    const emptyNiches = Math.max(0, 1 - multis.length / 60);
    const lambda = multis.length < 5 ? 0.22
      : multis.length < DISASTER_MIN_SPECIES ? 0.14
        : 0.004 + 0.045 * emptyNiches * emptyNiches;
    if (rng() < probPerMyr(lambda, years)) {
      const candidates = multis.filter((s) => {
        const up = updates.find((u) => u.id === s.id);
        const popNow = up ? up.population : s.population;
        return popNow > 5000 && world.ageYears - s.bornYear >= (multis.length < DISASTER_MIN_SPECIES ? 2_000_000 : 4_000_000);
      });
      if (candidates.length > 0) {
        // Weighted by population and intelligence: big, widespread
        // lineages are the ones that split.
        let total = 0;
        for (const s of candidates) total += Math.sqrt(s.population) * (0.6 + s.genome.intelligence);
        let roll = rng() * total;
        let parent = candidates[candidates.length - 1]!;
        for (const s of candidates) {
          roll -= Math.sqrt(s.population) * (0.6 + s.genome.intelligence);
          if (roll <= 0) { parent = s; break; }
        }
        const parentGenome = curGenome.get(parent.id) ?? parent.genome;
        const { genome: child, differences, familyTrait } = divergeGenome(world, parentGenome, rng);
        events.push({
          kind: child.habitat !== parentGenome.habitat ? "colonization" : "speciation",
          text:
            child.habitat !== parentGenome.habitat
              ? `Especiação: uma linhagem de ${parent.name}, isolada por milhões de anos, conquistou ${habitatLabel(child.habitat)} e virou outra espécie — ${differences.join(", ")}. Mas mantém ${familyTrait} da família.`
              : `Especiação: uma linhagem de ${parent.name}, isolada por milhões de anos, divergiu em uma nova espécie — ${differences.join(", ")}. Mas mantém ${familyTrait} da família.`,
          speciesName: "",
          genome: child,
          parentId: parent.id,
          habitat: child.habitat,
          kingdom: child.kingdom,
        });
      }
    }
  }
  // Cross-breeding between species of the same family: related species
  // (shared ancestor) or look-alikes living in the same environment court
  // and mate — on the surface the player watches it happen individual by
  // individual. In geological time, repeated crossing has one of two
  // outcomes (see crossCompatibility): the fertile hybrids establish a
  // NEW hybrid species, or two near-identical species cross so often
  // that they UNITE into a single species with characteristics of both.
  // Global and rare, like speciation — at most one per step, never in
  // surface steps (no species is born or united under the player's feet)
  // and never right after a catastrophe.
  // Geological cross outcome: governed by the crossbreeding option,
  // NOT by playerSpeciesOnly (which only narrows WHO may cross, via
  // crossbreedingAllowed on each pair). Surface steps still suppress
  // it — no species is born or united under the player's feet; there,
  // only the individual mating/hybrid filhote happens.
  if (world.crossbreedingEnabled && !(options?.suppressSpeciation ?? false)
    && !catastrophe && multis.length >= 2) {
    const popNowOf = (s: SpeciesData) => updates.find((u) => u.id === s.id)?.population ?? s.population;
    const established = multis.filter((s) =>
      popNowOf(s) >= 400 && world.ageYears - s.bornYear >= 500_000);
    // Pairs that already produced a living hybrid species do not keep
    // producing more of them; their story already happened.
    const hybridPairs = new Set<string>();
    for (const s of multis) {
      const hp = s.genome.hybridParents ?? [];
      if (hp.length === 2) hybridPairs.add([...hp].sort((x, y) => x - y).join(":"));
    }
    interface CrossPair { a: SpeciesData; b: SpeciesData; compat: CrossCompatibility }
    const pairs: CrossPair[] = [];
    if (established.length >= 2) {
      const depths = new Map(established.map((s) => [s.id, ancestorDepths(speciesById, s)]));
      for (let i = 0; i < established.length; i++) {
        for (let j = i + 1; j < established.length; j++) {
          const a = established[i]!, b = established[j]!;
          if (!crossbreedingAllowed(world, a, b)) continue;
          if (hybridPairs.has([a.id, b.id].sort((x, y) => x - y).join(":"))) continue;
          // A new hybrid species needs a free niche, like speciation; a
          // union frees one, so it is allowed even in a full world.
          const compat = crossCompatibilityInternal(
            a, b, species, homeZones, depths.get(a.id), depths.get(b.id));
          if (!compat.compatible || !compat.outcome) continue;
          if (compat.outcome === "hibrida" && multis.length >= 60) continue;
          pairs.push({ a, b, compat });
        }
      }
    }
    if (pairs.length > 0) {
      // Rarer than ordinary speciation, and more likely the more
      // compatible the best pair is: roughly one cross outcome per
      // 60–150 million years of orbit time.
      const bestScore = Math.max(...pairs.map((p) => p.compat.score));
      const lambda = 0.003 + 0.011 * bestScore;
      if (rng() < probPerMyr(lambda, years)) {
        let total = 0;
        for (const p of pairs) {
          total += Math.pow(p.compat.score, 3)
            * Math.sqrt(Math.min(popNowOf(p.a), popNowOf(p.b)));
        }
        let roll = rng() * total;
        let chosen = pairs[pairs.length - 1]!;
        for (const p of pairs) {
          roll -= Math.pow(p.compat.score, 3)
            * Math.sqrt(Math.min(popNowOf(p.a), popNowOf(p.b)));
          if (roll <= 0) { chosen = p; break; }
        }
        const { a, b, compat } = chosen;
        const genomeA = curGenome.get(a.id) ?? a.genome;
        const genomeB = curGenome.get(b.id) ?? b.genome;
        const why = compat.reasons.slice(0, 3).join(", ");
        if (compat.outcome === "uniao") {
          // The two unite: the more numerous lineage keeps the name, its
          // genome becomes a population-weighted blend of both, the
          // populations add up, and the other species ceases to exist as
          // a separate species — not by disaster, by union.
          const survivor = popNowOf(a) >= popNowOf(b) ? a : b;
          const absorbed = survivor === a ? b : a;
          const survivorGenome = survivor === a ? genomeA : genomeB;
          const absorbedGenome = survivor === a ? genomeB : genomeA;
          const share = popNowOf(survivor) / Math.max(1, popNowOf(a) + popNowOf(b));
          const blended = blendGenomes(survivorGenome, absorbedGenome, rng, 0.5 + share * 0.35);
          blended.hybridParents = [...(survivorGenome.hybridParents ?? [])];
          blended.mergedFrom = [...new Set([
            absorbed.id,
            ...(absorbedGenome.mergedFrom ?? []),
            ...(survivorGenome.mergedFrom ?? []),
          ])].slice(0, 12);
          const unitedPop = popNowOf(a) + popNowOf(b);
          const survEntry = updates.find((u) => u.id === survivor.id);
          if (survEntry) {
            survEntry.population = unitedPop;
            survEntry.extinct = false;
            survEntry.genome = blended;
          } else {
            updates.push({ id: survivor.id, population: unitedPop, extinct: false, genome: blended });
          }
          curGenome.set(survivor.id, blended);
          const absEntry = updates.find((u) => u.id === absorbed.id);
          if (absEntry) {
            absEntry.population = 0;
            absEntry.extinct = true;
            absEntry.mutation = null;
            absEntry.mutationChanged = true;
          } else {
            updates.push({
              id: absorbed.id, population: 0, extinct: true,
              mutation: null, mutationChanged: true,
            });
          }
          events.push({
            kind: "merge",
            text: `União de espécies: ${a.name} e ${b.name} são da mesma família (${why}) e cruzaram tanto, geração após geração, que as duas se uniram numa só espécie — ${survivor.name}, agora com características das duas. ${absorbed.name} não foi extinta por desastre: ela se uniu a ${survivor.name}.`,
            speciesName: survivor.name,
            crossParentNames: [a.name, b.name],
            survivorId: survivor.id,
            absorbedId: absorbed.id,
          });
        } else {
          // A new hybrid species: blended body, both parents recorded in
          // its ancestry, parents keep existing.
          const blended = blendGenomes(genomeA, genomeB, rng, 0.5);
          blended.hybridParents = [a.id, b.id];
          blended.mergedFrom = [...new Set([
            ...(genomeA.mergedFrom ?? []), ...(genomeB.mergedFrom ?? []),
          ])].slice(0, 12);
          const primary = popNowOf(a) >= popNowOf(b) ? a : b;
          events.push({
            kind: "hybridization",
            text: `Reprodução entre espécies da mesma família: ${a.name} × ${b.name} (${why}) gerou filhotes híbridos férteis que se estabeleceram como uma nova espécie, misturando características das duas. ${a.name} e ${b.name} continuam existindo.`,
            speciesName: "",
            genome: blended,
            parentId: primary.id,
            otherParentId: primary === a ? b.id : a.id,
            crossParentNames: [a.name, b.name],
            habitat: blended.habitat,
            kingdom: blended.kingdom,
          });
        }
      }
    }
  }
  return { updates, events, catastrophe };
}

export function habitatLabel(h: Habitat): string {
  return { water: "as águas", land: "a terra firme", amphibious: "as margens (anfíbio)", air: "os céus" }[h];
}

export function habitatShort(h: Habitat): string {
  return { water: "Aquático", land: "Terrestre", amphibious: "Anfíbio", air: "Voador" }[h];
}

export function postureLabel(p: Genome["posture"]): string {
  return {
    horizontal: "Quadrúpede — costas horizontais",
    biped: "Bípede ereto — tipo Godzilla",
    theropod: "Terópode inclinado — tipo T-Rex",
  }[p];
}

// Posture as the animal actually stands, sculpted spine included.
export function effectivePostureLabel(g: Genome): string {
  const eff = effectivePosture(g);
  if (eff !== g.posture) {
    return eff === "biped"
      ? "Bípede ereto — coluna levantada na escultura"
      : "Inclinado sobre as pernas traseiras — coluna levantada na escultura";
  }
  return postureLabel(g.posture);
}

export function dietLabel(d: Diet): string {
  return {
    herbivore: "Herbívoro — se alimenta de plantas",
    carnivore: "Carnívoro — caça outras criaturas",
    omnivore: "Onívoro — come plantas e animais",
    filter: "Filtrador — filtra partículas da água",
    photosynth: "Fotossintetizante — vive da luz da estrela",
  }[d];
}

// ---------------------------------------------------------------- diet & behaviour
// An animal is not a model wandering around: it feels hunger and thirst,
// eats the typical food of the region it lives in, and only hunts when it
// is actually hungry. The surface view runs that behaviour individual by
// individual; this is the shared definition of WHAT each diet eats in
// each climate region (the "cardápio da região"), used by the biology
// sheet and to label meals on the surface.

export interface RegionalDiet {
  title: string;
  foods: string[];
  note: string;
}

const ZONE_NAME: Record<ClimateZone, string> = {
  quente: "zona quente",
  meio: "zona do meio",
  fria: "zona fria",
};

export function regionalDietFor(g: Genome, zone: ClimateZone | null, allSpecies: SpeciesData[] = []): RegionalDiet {
  const z = zone ?? "meio";
  const zn = ZONE_NAME[z];
  if (g.kingdom === "planta" || g.diet === "photosynth") {
    return {
      title: `Vive da luz da estrela (${zn})`,
      foods: ["luz da estrela", "água do solo e da chuva"],
      note: "Não sente fome nem sede como os animais: capta luz e água onde está enraizado.",
    };
  }
  // The programmed diet (editor, categoria Dieta) comes FIRST: the exact
  // animal it hunts, the exact fruit/leaf/root of the exact plant.
  const plan = normalizeDietPlan(g.dietPlan);
  const programmed = programmedDietLines(g, allSpecies);
  const modeNote = programmed.length === 0
    ? "Sem dieta programada: come o que a região oferece. Dá para programar exatamente o que ele come no editor, categoria Dieta."
    : plan.mode === "restrita"
      ? "Dieta programada restrita: ele SÓ come o que está no cardápio acima — se não encontrar, passa fome procurando."
      : plan.mode === "preferencia"
        ? "Dieta programada: ele procura o cardápio acima primeiro e só come outra coisa se não encontrar."
        : "Dieta programada como preferência leve: come o que encontrar, com um gosto especial pelo cardápio acima.";
  const withProgrammed = (regional: string[]): string[] =>
    programmed.length > 0 && plan.mode === "restrita"
      ? programmed
      : [...programmed, ...regional];
  if (g.diet === "filter") {
    return {
      title: programmed.length > 0 ? `Dieta programada (${zn})` : `Cardápio da ${zn}: plâncton`,
      foods: withProgrammed(z === "quente"
        ? ["plâncton das águas rasas e quentes", "partículas orgânicas em suspensão"]
        : z === "fria"
          ? ["plâncton sob o gelo", "partículas orgânicas das águas frias"]
          : ["plâncton das águas temperadas", "partículas orgânicas em suspensão"]),
      note: `${modeNote} Nada de boca aberta filtrando a água; como vive na água, não sente sede.`,
    };
  }
  if (g.diet === "carnivore") {
    const prey = g.habitat === "water"
      ? "animais aquáticos menores da mesma região"
      : g.habitat === "air"
        ? "animais terrestres e voadores menores que consegue alcançar"
        : "herbívoros e onívoros da mesma região, de preferência menores, fracos ou isolados do bando";
    return {
      title: programmed.length > 0 ? `Dieta programada (${zn})` : `Cardápio da ${zn}: caça`,
      foods: withProgrammed([prey, "carcaças que encontra pelo caminho"]),
      note: `${modeNote} Só caça quando está com fome: de barriga cheia, ignora as presas e descansa. Também sente sede e procura a margem da água para beber.`,
    };
  }
  if (g.habitat === "water") {
    return {
      title: programmed.length > 0 ? `Dieta programada (${zn})` : `Cardápio da ${zn}: plantas aquáticas`,
      foods: withProgrammed(z === "quente"
        ? ["algas das águas rasas e quentes", "folhas das plantas aquáticas"]
        : z === "fria"
          ? ["algas sob o gelo", "plantas aquáticas das águas frias"]
          : ["algas e plantas aquáticas", "brotos submersos"]),
      note: `${modeNote} Pasta nas algas e nas plantas do fundo; como vive na água, não sente sede.`,
    };
  }
  const plantFoods: Record<ClimateZone, string[]> = {
    quente: ["folhas largas e frutos das árvores da zona quente", "brotos novos e flores", "capim alto da savana"],
    meio: ["folhas das árvores da zona do meio", "capim e raízes", "frutos da estação"],
    fria: ["agulhas de coníferas", "musgo e líquens da tundra", "cascas e brotos baixos"],
  };
  if (g.diet === "omnivore") {
    return {
      title: programmed.length > 0 ? `Dieta programada (${zn})` : `Cardápio da ${zn}: de tudo um pouco`,
      foods: withProgrammed([...plantFoods[z], "pequenos animais e carcaças, quando a fome aperta"]),
      note: `${modeNote} Come plantas no dia a dia e só caça animal menor quando está com muita fome. Sente sede e procura água para beber.`,
    };
  }
  return {
    title: programmed.length > 0 ? `Dieta programada (${zn})` : `Cardápio da ${zn}: plantas da região`,
    foods: withProgrammed(plantFoods[z]),
    note: `${modeNote} Procura as árvores e plantas da própria região para comer — de barriga cheia, pasta sem pressa ou descansa. Sente sede e vai até a margem da água para beber.`,
  };
}

// What a plant-eater is actually eating in a given biome, for meal labels
// on the surface ("comendo musgo da tundra", "comendo frutos da floresta"…).
export function biomeFoodLabel(biomeId: string, fruit: boolean): string {
  if (fruit) return "frutos das árvores";
  switch (biomeId) {
    case "floresta-tropical": return "folhas largas e brotos da floresta tropical";
    case "floresta": return "folhas das árvores da floresta";
    case "savana": return "capim alto e folhas das árvores da savana";
    case "planicie": return "capim e brotos da planície";
    case "pantano": return "plantas do pântano";
    case "deserto": return "arbustos secos do deserto";
    case "tundra": return "musgo e líquens da tundra";
    case "taiga": return "agulhas e brotos das coníferas";
    case "montanha": return "arbustos baixos da montanha";
    case "pico-nevado": return "líquens entre a neve";
    case "praia": return "plantas da beira da praia";
    case "terra-plantacao": return "plantas da terra de plantação";
    case "terra-floresta": return "folhas e brotos da terra de floresta";
    case "areia": return "plantas da areia";
    case "agua-rasa": return "algas das águas rasas";
    case "agua-media": return "algas das águas médias";
    case "agua-profunda": return "restos que caem nas águas profundas";
    case "oceano-raso": return "algas das águas rasas";
    case "oceano-profundo": return "algas das águas profundas";
    case "oceano-congelado": return "algas sob o gelo";
    default: return "plantas da região";
  }
}

// Live state of one individual on the surface, shown in the biology sheet
// when the player taps that creature: what it is doing right now and how
// hungry/thirsty it is.
export interface IndividualStatus {
  label: string;
  hunger: number; // 0 saciado .. 1 faminto
  thirst: number; // 0 saciado .. 1 morrendo de sede
  health: number; // 0 morto .. 1 saudável
  // The rest of the vital functions of THIS individual, when tapped.
  energy?: number;        // stamina / sleep pressure
  bodyTemp?: number;      // -1 freezing .. 0 comfortable .. 1 overheating
  waste?: number;         // gut/bladder fullness (excretion need)
  hygiene?: number;       // 0 filthy/parasites .. 1 clean
  sex?: string;           // macho / fêmea
  ageStage?: string;      // filhote / jovem / adulto / velho
  sick?: boolean;
  heartRate?: number;     // circulation, beats per minute (adapted scale)
  breathRate?: number;    // respiration, breaths per minute (adapted scale)
  migratingTo?: string | null; // destination zone label while on the route
  localHour?: number;     // local solar hour where it was tapped (6 amanhecer, 18 entardecer)
  activityNow?: string;   // "acordado, no horário ativo dele" / "dormindo, fora do horário ativo"
  weather?: string;       // weather at the tap site (chuva, tornado, tsunami...)
  bioluminescence?: string; // light organs of this individual, when it has any
}

// Acompanhar / jogar com um indivíduo: the player taps one animal on the
// surface and either follows its whole routine with the camera glued to
// it ("acompanhar" — the animal keeps living on its own) or takes
// control of it ("jogar" — joystick moves the animal, action buttons
// eat/hunt/drink/court/sleep, and its hunger, thirst, sleep, ageing,
// pregnancy and death all keep running for real).
export type IndividualMode = "acompanhar" | "jogar";
export type IndividualAction =
  | "comer" | "cacar" | "beber" | "reproduzir" | "dormir" | "acordar"
  | "brigar" | "chamar" | "descansar";

// Live HUD of the followed/controlled individual, streamed from the
// surface a few times per second while a mode is active.
export interface IndividualHud {
  mode: IndividualMode;
  speciesName: string; // hybrid name when born of a cross
  sex: string;         // macho / fêmea
  ageStage: string;    // filhote / jovem / adulto / velho
  label: string;       // what it is doing right now
  state: string;       // raw state (dormir, cacar, cortejar…)
  hunger: number;      // 0 saciado .. 1 faminto
  thirst: number;
  health: number;
  energy: number;      // stamina
  sleepNeed: number;
  reproductiveUrge: number;
  pregnant: boolean;   // this female is gestating
  partnerPregnant: boolean; // this male's partner is gestating his young
  dead: boolean;
  diet: string;
  habitat: string;
  localHour: number;
  outsideActiveHours: boolean; // fora do horário ativo da rotina dele
  speedKaometros: number; // velocidade agora, em kaometros por segundo
  speedLabel: string; // parado / andando / correndo / voando / voo rápido…
}

export function formatYears(y: number): string {
  if (y < 1000) return `${Math.floor(y)} anos`;
  if (y < 1_000_000) return `${(y / 1000).toFixed(1).replace(".", ",")} mil anos`;
  if (y < 1_000_000_000) return `${(y / 1_000_000).toFixed(2).replace(".", ",")} milhões de anos`;
  return `${(y / 1_000_000_000).toFixed(2).replace(".", ",")} bilhões de anos`;
}

export function routineFor(g: Genome): string {
  const parts: string[] = [];
  if (g.diet === "herbivore") parts.push("Sente fome e procura as árvores e plantas da própria região para comer; de barriga cheia descansa, e foge quando um predador faminto se aproxima");
  if (g.diet === "carnivore") parts.push("Só caça quando está com fome — aproxima-se devagar da presa e ataca em corrida curta; saciado, ignora os herbívoros e descansa");
  if (g.diet === "omnivore") parts.push("Forrageia entre frutos, folhas e raízes, e só caça animal menor quando a fome aperta");
  if (g.diet === "filter") parts.push("Nada lentamente de boca aberta, filtrando o plâncton da água, e procura águas ricas em plâncton quando sente fome");
  if (g.diet === "photosynth") parts.push("Fica imóvel sob a luz, convertendo energia da estrela");
  if (g.kingdom !== "planta" && g.diet !== "photosynth" && g.habitat !== "water") {
    parts.push("sente sede e vai até a margem da água para beber (no frio, lambe a neve e o gelo)");
  }
  if (g.social > 0.75) parts.push("vive em bandos grandes e coesos e raramente é visto sozinho");
  else if (g.social >= 0.35) parts.push("anda em bando com os da mesma espécie");
  else if (g.kingdom !== "planta") parts.push("é pouco sociável: anda sozinho e espaçado dos da mesma espécie");
  if (g.kingdom !== "planta") {
    parts.push(`rotina ${activityLabel(normalizeActivitySchedule(g.activity, g.nightVision))}`);
  }
  if (g.habitat === "water") parts.push("nunca sai da água");
  if (g.habitat === "amphibious") parts.push("alterna entre a água e a margem ao longo do dia");
  if (g.habitat === "air") parts.push("passa a maior parte do tempo planando nas correntes de ar");
  if (effectivePosture(g) === "biped") parts.push("anda ereto sobre as duas pernas traseiras, com os braços livres");
  if (effectivePosture(g) === "theropod") parts.push("corre inclinado sobre as pernas traseiras, equilibrado pela cauda pesada, com bracinhos curtos junto ao peito");
  else if (g.arms >= 2) parts.push("usa os braços da frente para agarrar e cavar, não para andar");
  if (g.kingdom !== "planta") {
    parts.push("respira, mantém a temperatura do corpo, faz as necessidades longe de onde come e se limpa para tirar parasitas");
    parts.push(g.life.parentalCare > 0.55
      ? "cuida dos filhotes por muito tempo, alimentando e ensinando"
      : "os filhotes se viram cedo, com pouco cuidado dos pais");
    if (g.migration?.enabled) {
      parts.push(`migra ${g.social < 0.35 || !g.migration.group ? "sozinho" : `em ${g.habitat === "water" ? "cardume" : "bando"}`} — ${migrationRouteLabel(g.migration)} — e em rota só para quando todos precisam beber, todos precisam comer, um morre ou está perto da morte, ou para dormir; depois retoma a rota de onde parou`);
    }
    if (hasProgrammedDiet(g)) {
      const plan = normalizeDietPlan(g.dietPlan);
      parts.push(plan.mode === "restrita"
        ? "só come a dieta programada dela (categoria Dieta do editor): o animal exato, ou a fruta/folha/raiz exata da planta exata — sem isso, passa fome procurando"
        : "tem dieta programada (categoria Dieta do editor): procura primeiro o animal exato, ou a fruta/folha/raiz exata da planta exata que foi escolhida para ela, onde quer que encontre na região ou na rota");
    }
    parts.push(g.reasoning >= 1.6
      ? "é sapiente: usa ferramentas, constrói abrigos, guarda comida e se comunica de forma complexa"
      : g.reasoning >= 0.7
        ? "é racional: planeja a caça, lembra onde ficam água e comida, coopera com o grupo e ensina os filhotes"
        : g.reasoning >= 0.45
          ? "é esperto mas irracional: aprende por tentativa e erro, sem planejar"
          : "é irracional: vive só de instinto, sem planejar nem lembrar lugares");
  } else {
    parts.push("faz fotossíntese, respira, absorve água e sais pelas raízes, perde água pelas folhas e se reproduz por sementes/pólen que o vento e os animais espalham");
  }
  if (hasBioluminescence(g)) {
    parts.push(`tem estruturas bioluminescentes (${bioluminescenceLabel(g)}) que brilham no escuro`);
  }
  return parts.join("; ").replace(/^./, (c) => c.toUpperCase()) + ".";
}

// Spectator mode on the surface: ONE CONTINUOUS OPEN WORLD the player
// can walk without end — and walking actually takes you somewhere.
// The flat walking coordinates (x = longitude, z = latitude) wrap
// around the real sphere, so the ground under your feet is sampled
// from the same seeded terrain, moisture and terrain edits as the
// orbital globe, at your actual position on the planet. Climate is a
// function of position too: on a tidally locked world you can start
// in the hot zone, walk through the terminator (zona do meio) and
// arrive in the cold night zone — sun setting ahead of you, temperature
// falling, terrain and plants changing — and on a rotating world
// walking north/south crosses climate bands from the hot equator to
// the cold poles while walking east/west crosses continents. Each
// region has its OWN fauna: every species lives in the climate region
// it is adapted to (see assignHomeZones in sim.ts), so the creatures
// around you are replaced by that region's species as you cross into
// it, mixing only in the fringe near a border. To keep it light on a
// phone, terrain loads PROCEDURALLY in chunks around the player and
// chunks left behind are disposed; creatures live in a small pool
// recycled to new ground ahead instead of populating the whole planet
// at once.

import { useEffect, useRef } from "react";
import * as THREE from "three";
import {
activityLabel, activityLevelAt, assignHomeZones, biomeAt, biomeFoodLabel, biomeOverrideAt, bioluminescenceLabel, blendGenomes, climateZoneAt, crossbreedingAllowed, crossCompatibility, distanceToRoute, drawnRoutes, editedTerrainHeight, fbm3, formatHour, hasBioluminescence, hasMigrationRoute, hasProgrammedDiet, iceCover, localTempAt, MIGRATION_PURPOSE_ACTION, mulberry32, normalizeActivitySchedule, normalizeBioluminescence, normalizeDietPlan, plantFoodLabel, plantFoodPartsFor, plantSpeciesIdAtDir, preyFamiliarityFor, programmedDietLines, ROUTE_COLORS, routeChainArcLengths, routeCorridorTarget, routePointAngle, routePointAtArc, seaLevelFor, speciesHomeTheta, speciesZones, starDef, terrainHeight, terrainMapStats, waterLevelOf, floorFitsWaterLevel, ZONE_LABEL,
type BiomeDef, type ClimateZone, type IndividualAction, type IndividualHud, type IndividualMode, type IndividualStatus, type MigrationPhase, type MigrationTrigger, type PlantFoodPart, type SpeciesData, type SpeciesMigrationStatus, type WorldData,
} from "./sim";
import { contentPoint, contentX, contentY } from "./rotation";
import {
  buildCreature, buildMicrobe, buildPlantSpecies, poseCreature, updateBioluminescence,
  type CreatureAnimKind, type GlowRig,
} from "./creature";
import {
  KAOMETRO_WORLD_UNITS, kaometroMediumSpeed, kaometroPhaseAdvance,
  worldUnitsToKaometros, type KaometroMedium,
} from "./kaometro";

export type Zone = ClimateZone;

// Qualidade da exploração/controle: "automatica" (padrão) mede o FPS e
// desce/sobe de nível sozinha — pensado para celular fraco, onde
// resolução cheia + vegetação densa + muitas luzes travavam o jogo.
// "leve" trava num nível leve e "bonita" no máximo, sem adaptação.
export type SurfaceQuality = "automatica" | "leve" | "bonita";
interface QualityTier {
  label: string;
  pixelRatio: number; // teto de resolução interna
  viewRadius: number; // chunks em cada direção
  plantsPerChunk: number;
  chunkSeg: number; // segmentos do terreno por chunk
  rain: number; snow: number; particles: number; clouds: number;
  fogMul: number; // névoa mais densa esconde a borda dos chunks
  far: number;
  chunkBudgetMs: number; // trabalho de chunk permitido por frame
}
const QUALITY_TIERS: QualityTier[] = [
  { label: "Bonita", pixelRatio: 1.75, viewRadius: 2, plantsPerChunk: 13, chunkSeg: 20, rain: 750, snow: 550, particles: 160, clouds: 18, fogMul: 1, far: 900, chunkBudgetMs: 9 },
  { label: "Equilibrada", pixelRatio: 1.25, viewRadius: 2, plantsPerChunk: 11, chunkSeg: 16, rain: 450, snow: 330, particles: 90, clouds: 14, fogMul: 1.1, far: 700, chunkBudgetMs: 6 },
  { label: "Leve", pixelRatio: 1, viewRadius: 1, plantsPerChunk: 11, chunkSeg: 14, rain: 260, snow: 190, particles: 48, clouds: 10, fogMul: 1.4, far: 460, chunkBudgetMs: 5 },
  { label: "Muito leve", pixelRatio: 0.75, viewRadius: 1, plantsPerChunk: 8, chunkSeg: 12, rain: 140, snow: 100, particles: 24, clouds: 7, fogMul: 1.65, far: 360, chunkBudgetMs: 4 },
];

interface Props {
  world: WorldData;
  species: SpeciesData[];
  body: string; // "planeta" | "lua1"...
  zone: Zone | null;
  getAge: () => number;
  onSelectSpecies: (s: SpeciesData, status?: IndividualStatus) => void;
  onSiteInfo: (biome: string, detail: string) => void;
  onWeatherEvent?: (text: string) => void; // tornado/tsunami/tempestade chegando (aviso no HUD)
  // Acompanhar/jogar com um indivíduo: live HUD of that animal while a
  // mode is active (null when it ends), and life events worth a notice
  // (nasceram filhotes, ele morreu, nenhum parceiro por perto…).
  onIndividualHud?: (hud: IndividualHud | null) => void;
  onLifeEvent?: (text: string) => void;
  quality?: SurfaceQuality;
  onQualityInfo?: (text: string) => void;
  // Estado vivo das migrações (indo / no destino / voltando), para a
  // ficha de biologia, a lista de espécies e o HUD mostrarem a fase.
  onMigrationStatus?: (statuses: SpeciesMigrationStatus[]) => void;
  // Botão "Forçar migração agora" (ficha/lista/editor): o pedido chega
  // com um nonce novo a cada toque e a superfície parte a espécie na hora.
  forceMigrationRequest?: { speciesId: number; nonce: number } | null;
}

const CHUNK_SIZE = 60; // world units per terrain chunk (25 kaometros)
const RECYCLE_DIST = 150; // creatures farther than this move ahead of the player
// Walking units around the whole planet: 1800 units = 750 kaometros
// (1 kaometro = 2,4 units = 2 cabeças alongadas padrões). Hot-zone
// centre to cold-zone centre on a locked world is half of this
// (375 kaometros) — a real journey, but one you can actually make:
// quente -> meio at a quarter turn, fria at half.
const PLANET_CIRC = 1800;

export function SurfaceView({ world, species, body, zone, getAge, onSelectSpecies, onSiteInfo, onWeatherEvent, onIndividualHud, onLifeEvent, quality = "automatica", onQualityInfo, onMigrationStatus, forceMigrationRequest = null }: Props) {
  const speciesRef = useRef(species);
  speciesRef.current = species;
  // Live world values (temperature can change mid-walk when a
  // catastrophe strikes): read through a ref so the climate updates
  // around the player instead of remounting the surface and
  // teleporting them back to the landing site mid-journey.
  const worldRef = useRef(world);
  worldRef.current = world;
  const mountRef = useRef<HTMLDivElement>(null);
  const cbRef = useRef({ onSelectSpecies, onSiteInfo, getAge, onWeatherEvent, onIndividualHud, onLifeEvent, onQualityInfo, onMigrationStatus });
  cbRef.current = { onSelectSpecies, onSiteInfo, getAge, onWeatherEvent, onIndividualHud, onLifeEvent, onQualityInfo, onMigrationStatus };
  // Forçar migração: espera a cena montar (indivíduos criados) e então
  // dispara o comando que o loop da superfície escuta.
  const forceNonceRef = useRef(0);
  useEffect(() => {
    if (!forceMigrationRequest || forceMigrationRequest.nonce === forceNonceRef.current) return;
    forceNonceRef.current = forceMigrationRequest.nonce;
    const { speciesId } = forceMigrationRequest;
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("surface-force-migration", { detail: { speciesId } }));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [forceMigrationRequest]);
  // Lido pelo loop de animação: trocar a qualidade no menu aplica na
  // hora, sem remontar a superfície nem teleportar o jogador.
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const moveRef = useRef({ x: 0, y: 0, vert: 0 }); // joystick: x strafe, y forward, vert up/down
  const editsKey = JSON.stringify(world.terrainEdits) + "|" + world.terrainMap.cells + "|" + JSON.stringify(world.terrainMap.plants);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const isMoon = body !== "planeta";
    const moonIndex = isMoon ? Number(body.replace("lua", "")) - 1 : 0;
    const star = starDef(world.starType);
    const seed = world.seed + (isMoon ? 500 + moonIndex * 77 : 0);
    const sea = isMoon ? 0 : seaLevelFor(world.waterPct);
    const rng = mulberry32(seed * 31 + 7);

    // ---- Qualidade adaptativa --------------------------------------
    // O nível automático aprendido fica salvo: se o aparelho precisou
    // descer para "Leve", a próxima entrada já começa leve em vez de
    // travar de novo até readaptar.
    const storedAutoTier = (): number => {
      try {
        const v = Number(window.localStorage.getItem("simulador-qualidade-tier"));
        return v >= 1 && v <= 3 ? Math.floor(v) : 1;
      } catch { return 1; }
    };
    let appliedQualityMode: SurfaceQuality = qualityRef.current;
    let qualityTier = appliedQualityMode === "bonita" ? 0
      : appliedQualityMode === "leve" ? 2 : storedAutoTier();
    const tier = (): QualityTier => QUALITY_TIERS[qualityTier]!;
    const reportQuality = () => {
      const modeLabel = appliedQualityMode === "automatica" ? "Automática"
        : appliedQualityMode === "leve" ? "Leve" : "Bonita";
      cbRef.current.onQualityInfo?.(
        appliedQualityMode === "automatica"
          ? `${modeLabel} · agora em ${tier().label.toLowerCase()}`
          : modeLabel);
    };

    // ---- Pick a site on the globe: prefer land with life, fall back to ocean.
    const siteDir = new THREE.Vector3(0, 0, 1);
    let siteElev = 0.5;
    if (isMoon) {
      siteDir.set(0.3, 0.4, 0.85).normalize();
      siteElev = terrainHeight(siteDir, seed);
    } else {
      const srng = mulberry32(seed * 101 + 3);
      let best: { dir: THREE.Vector3; h: number } | null = null;
      for (let i = 0; i < 400; i++) {
        const d = new THREE.Vector3(srng() * 2 - 1, srng() * 2 - 1, srng() * 2 - 1);
        if (d.lengthSq() > 1 || d.lengthSq() < 0.04) continue;
        d.normalize();
        if (zone) {
          // The chosen zone is only the LANDING region of the one
          // continuous world — from there the player walks into the
          // others. Locked: zone = angle to the star direction (-X).
          // Rotating: zone = latitude band (equator / middle / poles).
          if (world.rotationHours === 0) {
            const cosang = -d.x;
            if (zone === "quente" && cosang < 0.55) continue;
            if (zone === "meio" && (cosang < -0.35 || cosang > 0.35)) continue;
            if (zone === "fria" && cosang > -0.55) continue;
          } else {
            const lat = Math.abs(d.y);
            if (zone === "quente" && lat > 0.35) continue;
            if (zone === "meio" && (lat < 0.38 || lat > 0.7)) continue;
            if (zone === "fria" && lat < 0.74) continue;
          }
        }
        const h = editedTerrainHeight(d, world.seed, world.terrainEdits, world.terrainMap, sea);
        const hasLand = world.waterPct < 100;
        if (hasLand && h > sea + 0.02) { best = { dir: d.clone(), h }; break; }
        if (!best) best = { dir: d.clone(), h };
      }
      if (best) { siteDir.copy(best.dir); siteElev = best.h; }
    }

    const lunarBiome: BiomeDef = { id: "lunar", name: "Superfície lunar", color: 0x9aa0a8, ground: 0x8b9096, water: false };
    const underwaterSite = !isMoon && siteElev < sea;

    // ---- The continuous planet mapping --------------------------------
    // Walking coordinates wrap around the sphere: x is longitude, z is
    // latitude, both measured from the landing site. dirAt() is the
    // actual point on the globe under any walking position, so terrain
    // height, moisture, painted biomes, temperature and climate zone
    // are all sampled at the player's real place on the planet — walk
    // far enough east and you cross the terminator into the night
    // side; walk north and you reach the poles. After a full
    // PLANET_CIRC the world wraps seamlessly back to where you started.
    const theta0 = Math.atan2(siteDir.z, siteDir.x);
    const phi0 = Math.asin(THREE.MathUtils.clamp(siteDir.y, -1, 1));
    const dirAtInto = (x: number, z: number, out: THREE.Vector3): THREE.Vector3 => {
      const theta = theta0 + (x / PLANET_CIRC) * Math.PI * 2;
      const phi = phi0 + (z / PLANET_CIRC) * Math.PI * 2;
      const cosPhi = Math.cos(phi);
      return out.set(Math.cos(theta) * cosPhi, Math.sin(phi), Math.sin(theta) * cosPhi);
    };
    const dirAt = (x: number, z: number): THREE.Vector3 => dirAtInto(x, z, new THREE.Vector3());
    const scratchDir = new THREE.Vector3();
    const HEIGHT_SCALE = 26;
    // Altura do terreno é ruído fractal (7 oitavas) e era recalculada
    // dezenas de vezes por frame (cada animal, cada direção de fuga,
    // cada vértice de chunk). Cache por posição quantizada a 0,5
    // unidade: o relevo não muda durante a visita (edições de terreno
    // remontam a vista), então o valor guardado continua exato para
    // aquela grade. `exact` fura o cache onde a posição precisa casar
    // com o modelo (base das árvores).
    const groundCache = new Map<string, number>();
    function groundH(x: number, z: number, exact = false): number {
      if (!exact) {
        const key = `${Math.round(x * 2)},${Math.round(z * 2)}`;
        const hit = groundCache.get(key);
        if (hit !== undefined) return hit;
        const qx = Math.round(x * 2) / 2, qz = Math.round(z * 2) / 2;
        const d = dirAtInto(qx, qz, scratchDir);
        const h = isMoon ? terrainHeight(d, seed) : editedTerrainHeight(d, world.seed, world.terrainEdits, world.terrainMap, sea);
        const value = (h - (isMoon ? 0.45 : sea)) * HEIGHT_SCALE;
        if (groundCache.size > 7000) groundCache.clear();
        groundCache.set(key, value);
        return value;
      }
      const d = dirAtInto(x, z, scratchDir);
      const h = isMoon ? terrainHeight(d, seed) : editedTerrainHeight(d, world.seed, world.terrainEdits, world.terrainMap, sea);
      return (h - (isMoon ? 0.45 : sea)) * HEIGHT_SCALE;
    }
    // Climate at a walking position — the heart of the regions. This
    // used to be one fixed temperature for the whole visit (set by the
    // zone picked in a menu), which is why every area looked and felt
    // the same and the zones could never be walked between.
    const tempAt = (x: number, z: number): number =>
      isMoon ? -20 : localTempAt(
        { tempC: worldRef.current.tempC, atmosphere: worldRef.current.atmosphere, rotationHours: world.rotationHours },
        dirAtInto(x, z, scratchDir),
      );
    const zoneAt = (x: number, z: number): ClimateZone =>
      climateZoneAt(world, dirAtInto(x, z, scratchDir));
    // Umidade também é fractal e entra em cada vértice de chunk e em
    // cada busca de comida: cache quantizado a 2 unidades (o campo é
    // suave nessa escala, o bioma não muda).
    const moistureCache = new Map<string, number>();
    const moistureAt = (x: number, z: number): number => {
      const key = `${Math.round(x / 2)},${Math.round(z / 2)}`;
      const hit = moistureCache.get(key);
      if (hit !== undefined) return hit;
      const d = dirAtInto(Math.round(x / 2) * 2, Math.round(z / 2) * 2, scratchDir);
      // Same moisture field as the orbital globe, plus a finer detail
      // octave so neighbouring valleys can differ.
      const value = THREE.MathUtils.clamp(
        fbm3(d.x * 3 + 60, d.y * 3, d.z * 3, world.seed + 31, 3) * 0.78 +
        fbm3(d.x * 11, d.y * 11 + 20, d.z * 11, world.seed + 47, 2) * 0.34 - 0.06,
        0, 1,
      );
      if (moistureCache.size > 5000) moistureCache.clear();
      moistureCache.set(key, value);
      return value;
    };
    const biomeCache = new Map<string, BiomeDef>();
    const biomeAtWorld = (wx: number, wz: number, h: number): BiomeDef => {
      if (isMoon) return lunarBiome;
      const elevN = h / HEIGHT_SCALE + sea;
      // Com biomas pintados pelo jogador, confere a pintura sempre
      // (a borda do pincel importa); sem pintura, cache por região.
      if (world.terrainEdits.length > 0 || terrainMapStats(world.terrainMap).painted > 0) {
        return biomeOverrideAt(dirAtInto(wx, wz, scratchDir), world.terrainEdits, world.terrainMap)
          ?? biomeAt(elevN, moistureAt(wx, wz), tempAt(wx, wz), sea);
      }
      const temp = tempAt(wx, wz);
      const key = `${Math.round(wx / 3)},${Math.round(wz / 3)},${Math.round(elevN * 24)},${Math.round(temp / 6)}`;
      const hit = biomeCache.get(key);
      if (hit) return hit;
      const value = biomeAt(elevN, moistureAt(wx, wz), temp, sea);
      if (biomeCache.size > 5000) biomeCache.clear();
      biomeCache.set(key, value);
      return value;
    };
    // Live HUD readout: biome, region and temperature WHERE THE PLAYER
    // IS NOW, refreshed as they walk (see the animate loop).
    const locked = world.rotationHours === 0;
    // Live weather + local solar hour, written by the animate loop and
    // read by the HUD readout (hora local e clima onde o player está).
    const weatherHud = { label: "", hour: 12 };
    let lastSiteInfo = "";
    const reportSiteInfo = (x: number, z: number) => {
      const temp = tempAt(x, z);
      const b = biomeAtWorld(x, z, groundH(x, z));
      const zn = zoneAt(x, z);
      const region = isMoon
        ? "Lua"
        : locked
          ? zn === "quente" ? "Zona quente" : zn === "meio" ? "Zona do meio (terminador)" : "Zona fria (noite eterna)"
          : zn === "quente" ? "Região quente (equador)" : zn === "meio" ? "Região temperada" : "Região fria (polar)";
      const detail = `${region} · ${temp}°C${!isMoon && temp <= 0 ? " · congelado" : ""} · ${formatHour(weatherHud.hour)}${weatherHud.label ? ` · ${weatherHud.label}` : ""}`;
      const key = `${b.name}|${detail}`;
      if (key === lastSiteInfo) return;
      lastSiteInfo = key;
      cbRef.current.onSiteInfo(b.name, detail);
    };
    reportSiteInfo(0, 0);

    // Sem MSAA fora do modo Bonita e com teto de resolução por nível:
    // num Galaxy A21s, renderizar a 2x com antialias era o maior custo
    // de GPU da exploração. stencil desligado (não usamos).
    const renderer = new THREE.WebGLRenderer({
      antialias: appliedQualityMode === "bonita",
      stencil: false,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, tier().pixelRatio));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(68, 1, 0.1, tier().far);
    camera.position.set(0, Math.max(2, groundH(0, 0) + 3), 14);

    // ---- Sky, fog, lights — all driven by atmosphere + sun position.
    const hasAtmo = !isMoon && world.atmosphere !== "none";
    const daySky = new THREE.Color(star.glow).lerp(new THREE.Color(0x77b7e8), hasAtmo ? 0.62 : 0);
    if (world.atmosphere === "thin") daySky.lerp(new THREE.Color(0xd8dde2), 0.55); // washed out
    if (world.atmosphere === "dense") daySky.lerp(new THREE.Color(0xcfd8ce), 0.35);
    const nightSky = new THREE.Color(0x04060f);
    const sun = new THREE.DirectionalLight(star.glow, 3);
    scene.add(sun);
    scene.add(sun.target);
    const hemi = new THREE.HemisphereLight(0xbcd3ff, 0x3a4a3a, 0.7);
    scene.add(hemi);
    // Pooled point lights for bioluminescence: every glowing being has
    // emissive organs + halos, but only the nearest few get a real light
    // that spills onto the ground and neighbours — a light per creature
    // would melt a phone GPU.
    // Cada luz pontual entra no shader de TODOS os materiais, mesmo
    // apagada: 6 delas pesavam em cada pixel. O número é fixo por
    // modo (mudar em tempo real recompila os shaders e dá um tranco).
    const glowLights = Array.from(
      { length: appliedQualityMode === "bonita" ? 6 : appliedQualityMode === "leve" ? 2 : 3 },
      () => {
        const light = new THREE.PointLight(0x2dd4bf, 0, 18, 1.7);
        scene.add(light);
        return light;
      });

    // Stars (visible at night / without atmosphere).
    const starPts = (() => {
      const n = 900;
      const pos = new Float32Array(n * 3);
      const srng = mulberry32(99);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3(srng() * 2 - 1, srng() * 2 - 1, srng() * 2 - 1).normalize().multiplyScalar(780);
        pos.set([v.x, Math.abs(v.y) * (srng() > 0.5 ? 1 : -1), v.z], i * 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const c = document.createElement("canvas");
      c.width = c.height = 32;
      const cx = c.getContext("2d")!;
      const grad = cx.createRadialGradient(16, 16, 1, 16, 16, 15);
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      cx.fillStyle = grad;
      cx.fillRect(0, 0, 32, 32);
      const mat = new THREE.PointsMaterial({ size: 2.4, map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, sizeAttenuation: false, color: 0xdde6ff });
      const pts = new THREE.Points(geo, mat);
      scene.add(pts);
      return pts;
    })();

    // The star itself in the sky.
    const starBall = new THREE.Mesh(new THREE.SphereGeometry(18, 16, 16), new THREE.MeshBasicMaterial({ color: star.color, fog: false }));
    scene.add(starBall);

    // ---- Procedural chunk loading (open world, no lag) ----------------
    // Shared materials/geometries are created once; each chunk builds
    // only its own terrain geometry + a handful of plants, and disposes
    // them when the player leaves it behind.
    // Lambert no cenário inteiro (terreno, pedras, vegetação, nuvens):
    // o visual low-poly achatado é o mesmo, sem o custo por pixel do
    // material Standard. As criaturas mantêm Standard (são o foco).
    const groundMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x7d7a72, flatShading: true });
    const coralMat = new THREE.MeshLambertMaterial({ color: 0xff7e67, flatShading: true });
    const iceMat = new THREE.MeshLambertMaterial({ color: 0xe4f2f9, flatShading: true });
    const leafMatCache = new Map<string, THREE.MeshLambertMaterial>();
    const leafMatFor = (b: BiomeDef) => {
      let m = leafMatCache.get(b.id);
      if (!m) {
        m = new THREE.MeshLambertMaterial({ color: new THREE.Color(b.color).offsetHSL(0, 0.05, 0.02), flatShading: true });
        leafMatCache.set(b.id, m);
      }
      return m;
    };
    // Índices das espécies recalculados só quando a lista muda (a
    // evolução troca o array): antes, cada árvore plantada e cada
    // busca de comida varria a lista inteira e recalculava as zonas
    // de todas as espécies.
    let speciesCacheRef: SpeciesData[] | null = null;
    let speciesByIdCache = new Map<number, SpeciesData>();
    let plantSpeciesCache: SpeciesData[] = [];
    let hasPlantCellsCache = false;
    let homeZonesCacheAll = new Map<number, ClimateZone>();
    const refreshSpeciesCache = () => {
      if (speciesCacheRef === speciesRef.current) return;
      speciesCacheRef = speciesRef.current;
      speciesByIdCache = new Map(speciesRef.current.map((sp) => [sp.id, sp]));
      plantSpeciesCache = speciesRef.current.filter((sp) => !sp.extinct && sp.stage === "multi"
        && sp.genome.kingdom === "planta" && sp.genome.body === body);
      hasPlantCellsCache = speciesRef.current.some((sp) => !sp.extinct && sp.stage === "microbe"
        && sp.genome.kingdom === "planta" && sp.genome.body === body);
      homeZonesCacheAll = assignHomeZones(speciesRef.current);
    };
    const speciesById = (id: number): SpeciesData | undefined => {
      refreshSpeciesCache();
      return speciesByIdCache.get(id);
    };
    const homeZonesCached = (): Map<number, ClimateZone> => {
      refreshSpeciesCache();
      return homeZonesCacheAll;
    };
    // Vegetation is made of the world's actual PLANT SPECIES — the trees
    // that evolved from the plant cells — each assembled from its own
    // asset combination (trunk/canopy/leaves/fruit/roots), living in the
    // climate region it is adapted to. Before any plant species exists,
    // there are no magic trees: only sprouts and algae colonies from the
    // plant cells of the cell phase, plus rocks and ice.
    const plantSpeciesNow = (): SpeciesData[] => {
      refreshSpeciesCache();
      return plantSpeciesCache;
    };
    const hasPlantCells = (): boolean => {
      refreshSpeciesCache();
      return hasPlantCellsCache;
    };
    // Assinatura barata: id + identidade do objeto genoma (a evolução
    // cria um genoma novo quando ele muda). Antes era JSON.stringify
    // de todos os genomas de planta a cada segundo.
    const genomeSeq = new WeakMap<object, number>();
    let genomeSeqNext = 1;
    const plantSignature = (): string =>
      plantSpeciesNow().map((sp) => {
        let seq = genomeSeq.get(sp.genome);
        if (!seq) { seq = genomeSeqNext++; genomeSeq.set(sp.genome, seq); }
        return `${sp.id}:${seq}`;
      }).join(",") + (hasPlantCells() ? "|cells" : "");
    let lastPlantSig = plantSignature();
    const pickPlantSpecies = (prng: () => number, wx: number, wz: number, h: number): SpeciesData | null => {
      const plants = plantSpeciesNow();
      if (plants.length === 0) return null;
      // Planta espalhada com o pincel no mapa 2D: é ELA que cresce aqui
      // (se o meio ainda combina — alga/coral na água, árvore na terra).
      if (!isMoon && world.terrainMap.plants.length > 0) {
        const paintedId = plantSpeciesIdAtDir(dirAtInto(wx, wz, scratchDir), world.terrainMap);
        if (paintedId != null) {
          const painted = plants.find((sp) => sp.id === paintedId);
          if (painted) {
            const hab = painted.genome.habitat;
            const ok = hab === "water" ? h < -0.35 : hab === "amphibious" ? h > -1.4 : h > -0.2;
            if (ok) return painted;
          }
          return null; // célula pintada com outra planta/meio: não nasce planta aleatória por cima
        }
      }
      const homeZones = homeZonesCached();
      const zoneHere = zoneAt(wx, wz);
      const fits = plants.filter((sp) => {
        const hab = sp.genome.habitat;
        const mediumOk = hab === "water" ? h < -0.4 : hab === "amphibious" ? h > -1.2 : h > -0.15;
        if (!mediumOk) return false;
        const home = homeZones.get(sp.id);
        // Mostly its own region, occasionally the neighbouring fringe.
        return !home || home === zoneHere || prng() < 0.16;
      });
      if (fits.length === 0) return null;
      return fits[Math.floor(prng() * fits.length)]!;
    };
    // ---- Food registry --------------------------------------------------
    // Every tree, sprout patch and algae colony placed in a chunk is also
    // registered here as FOOD, with an amount that depletes as herbivores
    // eat from it and regrows over time. This is what hungry animals
    // actually walk to and eat — the typical plants of the region they
    // are in — instead of grazing on empty air wherever they happen to be.
    interface FoodSpot {
      x: number; z: number; y: number;
      chunkKey: string;
      kind: "arvore" | "broto" | "alga";
      speciesId: number | null;
      fruit: boolean;
      amount: number; // 0 eaten bare .. 1 untouched
      biomeId: string;
      zone: ClimateZone;
    }
    const foodSpots: FoodSpot[] = [];
    // Glowing plants placed in chunks, so their light organs can be
    // driven by the local darkness every frame (and pooled lights can
    // find the nearest ones).
    interface GlowingPlant {
      chunkKey: string;
      genome: SpeciesData["genome"];
      glow: GlowRig;
      x: number; y: number; z: number;
      seed: number;
      underwater: boolean;
    }
    const glowingPlants: GlowingPlant[] = [];
    const registerFood = (spot: Omit<FoodSpot, "amount" | "zone">) => {
      foodSpots.push({ ...spot, amount: 0.55 + rng() * 0.45, zone: zoneAt(spot.x, spot.z) });
    };
    // Modelo de cada espécie de planta construído uma vez e clonado
    // (clone compartilha geometria/material): plantar 300 árvores não
    // reconstrói 300 modelos. Plantas que brilham são construídas
    // frescas, porque cada uma tem seus órgãos de luz próprios.
    const plantTemplates = new Map<number, { genome: SpeciesData["genome"]; group: THREE.Group }>();
    const plantTemplate = (sp: SpeciesData): THREE.Group => {
      const hit = plantTemplates.get(sp.id);
      if (hit && hit.genome === sp.genome) return hit.group;
      const group = buildPlantSpecies(sp.genome);
      plantTemplates.set(sp.id, { genome: sp.genome, group });
      return group;
    };
    const buildPlant = (prng: () => number, wx: number, wz: number, key: string): THREE.Group => {
      const h = groundH(wx, wz, true);
      const b = biomeAtWorld(wx, wz, h);
      const leafMat = leafMatFor(b);
      const plantTemp = tempAt(wx, wz);
      const g = new THREE.Group();
      g.position.set(wx, h, wz);
      const rock = () => {
        const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.4 + prng() * 1.2, 0), rockMat);
        r.position.y = 0.25;
        r.rotation.set(prng() * 3, prng() * 3, prng() * 3);
        g.add(r);
      };
      const sprout = () => {
        // Cell-phase vegetation: a colony of plant cells / first sprouts,
        // not a tree yet.
        for (let k = 0; k < 5; k++) {
          const blob = new THREE.Mesh(new THREE.SphereGeometry(0.13 + prng() * 0.12, 6, 5), leafMat);
          blob.position.set((prng() - 0.5) * 0.7, 0.1 + prng() * 0.14, (prng() - 0.5) * 0.7);
          blob.scale.y = 0.65;
          g.add(blob);
        }
        for (let k = 0; k < 3; k++) {
          const blade = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.45 + prng() * 0.35, 4), leafMat);
          blade.position.set((prng() - 0.5) * 0.5, 0.24, (prng() - 0.5) * 0.5);
          blade.rotation.z = (prng() - 0.5) * 0.6;
          g.add(blade);
        }
        // Sprouts/algae colonies are food too (ground cover for grazers,
        // algae beds for aquatic herbivores).
        registerFood({
          x: wx, z: wz, y: h, chunkKey: key,
          kind: h < -0.4 ? "alga" : "broto",
          speciesId: null, fruit: false, biomeId: b.id,
        });
      };
      if (isMoon) {
        rock();
        return g;
      }
      if (h < -0.4 && plantTemp <= 0) {
        const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.5 + prng() * 1.2, 0), iceMat);
        chunk.position.y = 0.15;
        chunk.rotation.set(prng() * 3, prng() * 3, prng() * 3);
        chunk.scale.y = 0.55;
        g.add(chunk);
        return g;
      }
      // Density by biome: forests thick, deserts and snow sparse.
      const paintedHere = !isMoon && world.terrainMap.plants.length > 0
        && plantSpeciesIdAtDir(dirAtInto(wx, wz, scratchDir), world.terrainMap) != null;
      const density = paintedHere ? 1
        : b.id === "terra-floresta" || b.id === "terra-plantacao" ? 0.97
        : b.id === "floresta" || b.id === "floresta-tropical" || b.id === "pantano" ? 0.96
        : b.id === "areia" ? 0.22
        : b.id === "agua-profunda" ? 0.35
        : b.id === "deserto" || b.id === "pico-nevado" ? 0.3
          : b.id === "tundra" || b.id === "montanha" ? 0.45
            : 0.78;
      const sp = prng() < density ? pickPlantSpecies(prng, wx, wz, h) : null;
      if (sp) {
        const tree = hasBioluminescence(sp.genome)
          ? buildPlantSpecies(sp.genome)
          : plantTemplate(sp).clone(true);
        const scale = 0.5 + prng() * 0.45;
        tree.scale.setScalar(scale);
        tree.rotation.y = prng() * Math.PI * 2;
        tree.userData.speciesId = sp.id;
        g.add(tree);
        if (hasBioluminescence(sp.genome)) {
          const glow = tree.userData.glow as GlowRig | undefined;
          if (glow) {
            glowingPlants.push({
              chunkKey: key,
              genome: sp.genome,
              glow,
              x: wx,
              y: h + Math.max(0.7, sp.genome.size * scale * 1.35),
              z: wz,
              seed: ((Math.sin(wx * 12.9898 + wz * 78.233) * 43758.5453) % 1 + 1) % 1,
              underwater: h < -0.4,
            });
          }
        }
        // A real plant species of this region, registered as food with
        // its own fruit/leaves — herbivores here eat THIS tree.
        registerFood({
          x: wx, z: wz, y: h, chunkKey: key,
          kind: h < -0.4 ? "alga" : "arvore",
          speciesId: sp.id,
          fruit: sp.genome.fruitStyle === "frutos" || sp.genome.fruitStyle === "flores",
          biomeId: b.id,
        });
        // Ground cover under established plants.
        if (h > -0.15 && prng() < 0.5) sprout();
        return g;
      }
      if (h < -0.4) {
        // Underwater without aquatic plants: coral and rocks.
        if (prng() < 0.5) {
          for (let k = 0; k < 3; k++) {
            const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.07, 0.7 + prng() * 0.7, 5), coralMat);
            branch.position.set((prng() - 0.5) * 0.4, 0.4, (prng() - 0.5) * 0.4);
            branch.rotation.z = (prng() - 0.5) * 0.9;
            g.add(branch);
          }
        } else if (hasPlantCells()) {
          sprout();
        } else {
          rock();
        }
        return g;
      }
      if (b.id === "pico-nevado" || b.id === "montanha" || prng() < 0.16) {
        rock();
      } else if (hasPlantCells() || plantSpeciesNow().length > 0) {
        sprout();
      } else {
        rock();
      }
      return g;
    };

    const chunks = new Map<string, THREE.Group>();
    let plantPickables: THREE.Object3D[] = [];
    const chunkPickables = new Map<string, THREE.Object3D[]>();
    const chunkKey = (cx: number, cz: number) => `${cx},${cz}`;

    // ---- Vegetação fundida -----------------------------------------
    // Era o maior custo da exploração: cada árvore eram 10-40 meshes,
    // 25 chunks x 13 árvores = milhares de draw calls por frame num
    // celular fraco. Agora a vegetação estática de um chunk é fundida
    // por (espécie, material) num mesh só — os materiais de planta são
    // compartilhados por cor (creature.ts), então um chunk inteiro
    // vira ~15-30 meshes. Plantas que brilham ficam separadas (cada
    // uma anima seus órgãos de luz) e continuam tocáveis; as fundidas
    // guardam o speciesId para o toque continuar achando a espécie.
    interface MergeBucket {
      material: THREE.Material;
      speciesId: number | null;
      items: { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }[];
    }
    const mergeBucket = (bucket: MergeBucket): THREE.Mesh => {
      let vertCount = 0, indexCount = 0;
      for (const { geo } of bucket.items) {
        const pos = geo.getAttribute("position");
        vertCount += pos.count;
        indexCount += geo.index ? geo.index.count : pos.count;
      }
      const positions = new Float32Array(vertCount * 3);
      const normals = new Float32Array(vertCount * 3);
      const indices = new Uint32Array(indexCount);
      const v = new THREE.Vector3();
      const normalMatrix = new THREE.Matrix3();
      let vOff = 0, iOff = 0;
      for (const { geo, matrix } of bucket.items) {
        const pos = geo.getAttribute("position");
        const nor = geo.getAttribute("normal");
        normalMatrix.getNormalMatrix(matrix);
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
          positions[(vOff + i) * 3] = v.x;
          positions[(vOff + i) * 3 + 1] = v.y;
          positions[(vOff + i) * 3 + 2] = v.z;
          if (nor) {
            v.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
            normals[(vOff + i) * 3] = v.x;
            normals[(vOff + i) * 3 + 1] = v.y;
            normals[(vOff + i) * 3 + 2] = v.z;
          }
        }
        if (geo.index) {
          for (let i = 0; i < geo.index.count; i++) indices[iOff + i] = geo.index.getX(i) + vOff;
          iOff += geo.index.count;
        } else {
          for (let i = 0; i < pos.count; i++) indices[iOff + i] = i + vOff;
          iOff += pos.count;
        }
        vOff += pos.count;
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      merged.setIndex(new THREE.BufferAttribute(indices, 1));
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, bucket.material);
      if (bucket.speciesId != null) mesh.userData.speciesId = bucket.speciesId;
      return mesh;
    };
    const collectForMerge = (
      root: THREE.Object3D,
      inheritedSpecies: number | null,
      buckets: Map<string, MergeBucket>,
    ) => {
      const speciesId = typeof root.userData.speciesId === "number"
        ? root.userData.speciesId as number : inheritedSpecies;
      const mesh = root as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry && !Array.isArray(mesh.material)) {
        const material = mesh.material as THREE.Material;
        const key = `${speciesId ?? 0}|${material.uuid}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = { material, speciesId, items: [] };
          buckets.set(key, bucket);
        }
        bucket.items.push({ geo: mesh.geometry, matrix: mesh.matrixWorld.clone() });
      }
      for (const child of root.children) collectForMerge(child, speciesId, buckets);
    };
    const hasGlowMesh = (root: THREE.Object3D): boolean => {
      let found = false;
      root.traverse((o) => {
        if (o.name === "bioluminescence" || o.userData.glow) found = true;
      });
      return found;
    };

    const colDeep = new THREE.Color(0x51683c);
    const colIceWater = new THREE.Color(0xcfe6f2);
    const colIceLand = new THREE.Color(0xf2f6f8);
    const buildChunk = (cx: number, cz: number) => {
      const key = chunkKey(cx, cz);
      if (chunks.has(key)) return;
      const group = new THREE.Group();
      const seg = tier().chunkSeg;
      const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, seg, seg);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.getAttribute("position");
      const colors = new Float32Array(pos.count * 3);
      const col = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const wx = cx * CHUNK_SIZE + pos.getX(i);
        const wz = cz * CHUNK_SIZE + pos.getZ(i);
        const h = groundH(wx, wz);
        pos.setY(i, h);
        if (isMoon) {
          col.setHex(lunarBiome.ground).offsetHSL(0, 0, (fbm3(wx * 0.1, 0, wz * 0.1, seed, 2) - 0.5) * 0.08);
        } else {
          const b = biomeAtWorld(wx, wz, h);
          col.setHex(h < 0 ? 0x9db98a : b.ground);
          if (h < 0) col.lerp(colDeep, Math.min(1, -h / 8) * 0.6);
          // Frozen surface, by LOCAL temperature: walking into the
          // cold zone (or toward the poles) the ground itself turns
          // white under your feet, chunk by chunk.
          const ice = iceCover(tempAt(wx, wz));
          if (ice > 0) col.lerp(h < 0 ? colIceWater : colIceLand, ice);
        }
        colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, groundMat);
      mesh.position.set(cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE);
      group.add(mesh);
      // Deterministic vegetation for this chunk (same chunk = same plants,
      // every visit), seeded from the chunk coordinates.
      const prng = mulberry32((seed * 73856093) ^ ((cx + 4096) * 19349663) ^ ((cz + 4096) * 83492791));
      const plantCount = isMoon ? 4 : tier().plantsPerChunk;
      const buckets = new Map<string, MergeBucket>();
      const pickablesHere: THREE.Object3D[] = [];
      for (let i = 0; i < plantCount; i++) {
        const wx = cx * CHUNK_SIZE + (prng() - 0.5) * (CHUNK_SIZE - 6);
        const wz = cz * CHUNK_SIZE + (prng() - 0.5) * (CHUNK_SIZE - 6);
        const plant = buildPlant(prng, wx, wz, key);
        if (hasGlowMesh(plant)) {
          group.add(plant);
          plant.traverse((o) => {
            if (typeof o.userData.speciesId === "number") pickablesHere.push(o);
          });
        } else {
          plant.updateMatrixWorld(true);
          collectForMerge(plant, null, buckets);
        }
      }
      for (const bucket of buckets.values()) {
        const mergedMesh = mergeBucket(bucket);
        group.add(mergedMesh);
        if (bucket.speciesId != null) pickablesHere.push(mergedMesh);
      }
      chunkPickables.set(key, pickablesHere);
      plantPickables.push(...pickablesHere);
      scene.add(group);
      chunks.set(key, group);
    };
    const disposeChunk = (key: string) => {
      const group = chunks.get(key);
      if (!group) return;
      chunks.delete(key);
      scene.remove(group);
      const pickablesHere = chunkPickables.get(key);
      if (pickablesHere && pickablesHere.length > 0) {
        const gone = new Set(pickablesHere);
        plantPickables = plantPickables.filter((o) => !gone.has(o));
        chunkPickables.delete(key);
      }
      // Its food goes with it — animals never walk to a tree that is
      // no longer loaded.
      for (let i = foodSpots.length - 1; i >= 0; i--) {
        if (foodSpots[i]!.chunkKey === key) foodSpots.splice(i, 1);
      }
      for (let i = glowingPlants.length - 1; i >= 0; i--) {
        if (glowingPlants[i]!.chunkKey === key) glowingPlants.splice(i, 1);
      }
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
    };
    // ---- Fila de chunks com orçamento por frame --------------------
    // Antes, cruzar a borda de um chunk construía 5 chunks de uma vez
    // (e entrar na superfície, 25) num frame só: era o "travou" ao
    // andar e ao entrar. Agora os chunks entram numa fila do mais
    // perto para o mais longe e cada frame constrói só o que cabe no
    // orçamento do nível de qualidade — o mundo aparece em volta sem
    // congelar o jogo. Reconstruções (planta evoluiu) usam a mesma
    // fila, um chunk por vez, em vez de refazer tudo de uma vez.
    interface ChunkJob { cx: number; cz: number; rebuild: boolean }
    const chunkQueue: ChunkJob[] = [];
    const queuedChunks = new Set<string>();
    let lastChunkX = Number.NaN, lastChunkZ = Number.NaN;
    const enqueueChunk = (cx: number, cz: number, rebuild = false) => {
      const key = chunkKey(cx, cz);
      if (queuedChunks.has(key)) {
        if (rebuild) {
          const job = chunkQueue.find((j) => j.cx === cx && j.cz === cz);
          if (job) job.rebuild = true;
        }
        return;
      }
      queuedChunks.add(key);
      chunkQueue.push({ cx, cz, rebuild });
    };
    const sortChunkQueue = () => {
      chunkQueue.sort((a, b) =>
        (Math.max(Math.abs(a.cx - lastChunkX), Math.abs(a.cz - lastChunkZ))
          - Math.max(Math.abs(b.cx - lastChunkX), Math.abs(b.cz - lastChunkZ)))
        || (Number(a.rebuild) - Number(b.rebuild)));
    };
    const updateChunks = (force = false) => {
      const pcx = Math.round(camera.position.x / CHUNK_SIZE);
      const pcz = Math.round(camera.position.z / CHUNK_SIZE);
      if (!force && pcx === lastChunkX && pcz === lastChunkZ) return;
      lastChunkX = pcx; lastChunkZ = pcz;
      const radius = tier().viewRadius;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          if (!chunks.has(chunkKey(pcx + dx, pcz + dz))) enqueueChunk(pcx + dx, pcz + dz);
        }
      }
      for (const key of [...chunks.keys()]) {
        const [cx = 0, cz = 0] = key.split(",").map(Number);
        if (Math.abs(cx - pcx) > radius + 1 || Math.abs(cz - pcz) > radius + 1) disposeChunk(key);
      }
      sortChunkQueue();
    };
    const processChunkQueue = () => {
      if (chunkQueue.length === 0) return;
      const budgetMs = tier().chunkBudgetMs;
      const radius = tier().viewRadius;
      const startedAt = performance.now();
      let built = 0;
      while (chunkQueue.length > 0) {
        const job = chunkQueue[0]!;
        const dist = Math.max(Math.abs(job.cx - lastChunkX), Math.abs(job.cz - lastChunkZ));
        if (dist > radius + 1) {
          chunkQueue.shift();
          queuedChunks.delete(chunkKey(job.cx, job.cz));
          continue;
        }
        // Sempre constrói pelo menos um (progresso garantido), depois
        // respeita o orçamento para não estourar o frame.
        if (built > 0 && performance.now() - startedAt > budgetMs) break;
        chunkQueue.shift();
        queuedChunks.delete(chunkKey(job.cx, job.cz));
        if (job.rebuild) disposeChunk(chunkKey(job.cx, job.cz));
        buildChunk(job.cx, job.cz);
        built++;
      }
    };
    const markChunksStale = () => {
      for (const key of chunks.keys()) {
        const [cx = 0, cz = 0] = key.split(",").map(Number);
        enqueueChunk(cx, cz, true);
      }
      sortChunkQueue();
    };
    updateChunks(true);
    // Só o chunk de pouso nasce na hora; o resto entra pela fila nos
    // primeiros frames, do mais perto para o mais longe.
    buildChunk(lastChunkX, lastChunkZ);
    queuedChunks.delete(chunkKey(lastChunkX, lastChunkZ));
    for (let i = chunkQueue.length - 1; i >= 0; i--) {
      const job = chunkQueue[i]!;
      if (job.cx === lastChunkX && job.cz === lastChunkZ) chunkQueue.splice(i, 1);
    }

    // Water surface: one sheet that follows the player (snapped under the
    // camera), sized to cover the loaded chunks — the ocean is endless
    // because the sheet and the underwater terrain chunks move with you.
    let waterMesh: THREE.Mesh | null = null;
    let waterMat: THREE.MeshStandardMaterial | null = null;
    if (!isMoon && world.waterPct > 0) {
      // The sheet follows the player, so its state follows the LOCAL
      // climate (updated in the animate loop): open blue water in the
      // hot zone, a solid pale ice sheet in the cold zone.
      // Standard (não Physical): o Physical custava muito por pixel
      // numa folha de água que cobre metade da tela.
      waterMat = new THREE.MeshStandardMaterial({
        color: 0x1a6fc4,
        transparent: true,
        opacity: 0.66,
        roughness: 0.15,
      });
      waterMesh = new THREE.Mesh(
        // Segmented so real waves can displace the surface (ondas calmas
        // no tempo bom, mar agitado na tempestade, parede no tsunami).
        new THREE.PlaneGeometry(CHUNK_SIZE * 7, CHUNK_SIZE * 7, tier().chunkSeg + 14, tier().chunkSeg + 14),
        waterMat,
      );
      waterMesh.rotation.x = -Math.PI / 2;
      waterMesh.position.y = 0;
      scene.add(waterMesh);
    }



    // ---- Eventos climáticos -------------------------------------------
    // Real weather over the player's region: céu limpo, nublado, chuva,
    // tempestade com raios, neve no frio, vento forte, ondas/mar
    // agitado, tornado e tsunami. The system picks weather from the
    // local conditions (umidade do bioma, temperatura, atmosfera, água
    // por perto) and ramps intensity in/out; the player can also force
    // an event from the Clima menu in the HUD (surface-weather event),
    // which is how you test a tornado without waiting for one. Weather
    // is not decoration: rain wets and cools the animals and makes the
    // plants regrow, wind pushes fliers and raises waves, a tornado
    // lifts and throws whoever it catches, and a tsunami floods the
    // low coast and sends land animals running uphill.
    type WeatherKind = "limpo" | "nublado" | "chuva" | "tempestade" | "neve" | "vento" | "ondas" | "tornado" | "tsunami";
    const WEATHER_LABEL: Record<WeatherKind, string> = {
      limpo: "céu limpo", nublado: "nublado", chuva: "chuva", tempestade: "tempestade",
      neve: "neve", vento: "vento forte", ondas: "ondas fortes no mar",
      tornado: "TORNADO", tsunami: "TSUNAMI",
    };
    const weather = {
      kind: "limpo" as WeatherKind,
      intensity: 0,      // 0..1, ramped toward target
      target: 0,
      until: 26,         // next natural change (clock seconds)
      windAngle: rng() * Math.PI * 2,
      label: "céu limpo",
    };
    const tornado = {
      active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
      until: 0, strength: 1,
    };
    const tsunami = {
      active: false, dirX: 1, dirZ: 0, // travel direction (sea -> land)
      dist: 0,        // signed distance of the wave front from the player along dir
      surge: 0,       // flood water level above normal sea level
      phase: "aproximando" as "aproximando" | "inundando" | "recuando",
      until: 0,
    };
    let weatherClock = 0; // animate clock, for HUD weather commands
    let surgeY = 0; // current flood level (tsunami), 0 = normal sea
    const canWeather = () => !isMoon && worldRef.current.atmosphere !== "none";
    const hasWater = () => !isMoon && worldRef.current.waterPct > 0;

    // Clouds: a deck of flattened blobs overhead that darkens with the
    // weather and drifts with the wind, following the player.
    const cloudMat = new THREE.MeshLambertMaterial({
      color: 0xffffff, transparent: true, opacity: 0, flatShading: true, depthWrite: false,
    });
    const cloudGroup = new THREE.Group();
    {
      const crng = mulberry32(seed * 17 + 5);
      for (let i = 0; i < 18; i++) {
        const blob = new THREE.Mesh(new THREE.SphereGeometry(9 + crng() * 14, 7, 5), cloudMat);
        blob.position.set((crng() - 0.5) * 190, (crng() - 0.5) * 7, (crng() - 0.5) * 190);
        blob.scale.y = 0.28 + crng() * 0.18;
        cloudGroup.add(blob);
      }
    }
    cloudGroup.visible = false;
    scene.add(cloudGroup);

    // Rain: falling streaks in a box around the camera, slanted by wind.
    const RAIN_N = 750;
    const rainPos = new Float32Array(RAIN_N * 2 * 3);
    const rainDrops = Array.from({ length: RAIN_N }, () => ({
      x: (rng() - 0.5) * 95, y: rng() * 46, z: (rng() - 0.5) * 95, v: 26 + rng() * 14,
    }));
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
    const rainMat = new THREE.LineBasicMaterial({ color: 0xa8cdea, transparent: true, opacity: 0 });
    const rainLines = new THREE.LineSegments(rainGeo, rainMat);
    rainLines.visible = false;
    rainLines.frustumCulled = false;
    scene.add(rainLines);

    // Snow: slow drifting flakes when the rain falls below freezing.
    const SNOW_N = 550;
    const snowPos = new Float32Array(SNOW_N * 3);
    const snowFlakes = Array.from({ length: SNOW_N }, () => ({
      x: (rng() - 0.5) * 85, y: rng() * 42, z: (rng() - 0.5) * 85, v: 2.2 + rng() * 2.4, ph: rng() * 9,
    }));
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute("position", new THREE.BufferAttribute(snowPos, 3));
    const snowMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.32, transparent: true, opacity: 0, depthWrite: false });
    const snowPts = new THREE.Points(snowGeo, snowMat);
    snowPts.visible = false;
    snowPts.frustumCulled = false;
    scene.add(snowPts);

    // Lightning: a jagged bolt + a flash of the ambient lights,
    // tempestade only. (Era uma luz pontual a mais no shader de tudo;
    // o clarão nas luzes que já existem lê igual e custa zero.)
    const boltPos = new Float32Array(9 * 3);
    const boltGeo = new THREE.BufferGeometry();
    boltGeo.setAttribute("position", new THREE.BufferAttribute(boltPos, 3));
    const bolt = new THREE.Line(boltGeo, new THREE.LineBasicMaterial({ color: 0xeaf4ff, transparent: true, opacity: 0 }));
    bolt.visible = false;
    bolt.frustumCulled = false;
    scene.add(bolt);
    let nextBoltAt = 0;
    let boltUntil = 0;
    let lightningFlash = 0;

    // Tornado funnel: nested translucent cones spinning opposite ways,
    // a dust skirt at the base and debris orbiting inside.
    const tornadoGroup = new THREE.Group();
    {
      const funnelMat = new THREE.MeshLambertMaterial({
        color: 0x5d6b7a, transparent: true, opacity: 0.66,
        flatShading: true, side: THREE.DoubleSide, depthWrite: false,
      });
      const outer = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 1.3, 44, 22, 7, true), funnelMat);
      outer.position.y = 22;
      outer.name = "funil-fora";
      const inner = new THREE.Mesh(
        new THREE.CylinderGeometry(6.8, 0.8, 42, 18, 6, true),
        new THREE.MeshLambertMaterial({
          color: 0x3f4c5c, transparent: true, opacity: 0.72,
          flatShading: true, side: THREE.DoubleSide, depthWrite: false,
        }),
      );
      inner.position.y = 21;
      inner.name = "funil-dentro";
      const skirt = new THREE.Mesh(
        new THREE.CylinderGeometry(4.6, 6.4, 2.6, 20, 1, true),
        new THREE.MeshLambertMaterial({
          color: 0xb09a72, transparent: true, opacity: 0.55,
          flatShading: true, side: THREE.DoubleSide, depthWrite: false,
        }),
      );
      skirt.position.y = 1.3;
      tornadoGroup.add(outer, inner, skirt);
      const drng = mulberry32(4242);
      const debrisMat = new THREE.MeshLambertMaterial({ color: 0x7a6a4f, flatShading: true });
      for (let i = 0; i < 26; i++) {
        const bit = new THREE.Mesh(new THREE.TetrahedronGeometry(0.22 + drng() * 0.4), debrisMat);
        bit.name = `detrito-${i}`;
        bit.userData = { ang: drng() * Math.PI * 2, h: drng(), spin: 2.4 + drng() * 2.6 };
        tornadoGroup.add(bit);
      }
    }
    tornadoGroup.visible = false;
    scene.add(tornadoGroup);

    // Tsunami wave: a long curved wall of water with a white foam
    // crest, travelling from the sea toward the land.
    const tsunamiGroup = new THREE.Group();
    {
      const wallGeo = new THREE.PlaneGeometry(230, 11, 36, 5);
      const posAttr = wallGeo.getAttribute("position");
      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i), y = posAttr.getY(i);
        // Curl the crest forward and bow the wall, like a breaking wave.
        posAttr.setZ(i, Math.pow((y + 5.5) / 11, 2) * 4.2 - Math.pow(Math.abs(x) / 115, 2) * 7);
      }
      wallGeo.computeVertexNormals();
      const wall = new THREE.Mesh(wallGeo, new THREE.MeshLambertMaterial({
        color: 0x14649e, transparent: true, opacity: 0.88, side: THREE.DoubleSide,
        emissive: 0x0a2c44,
      }));
      wall.position.y = 4.4;
      tsunamiGroup.add(wall);
      const foamMat = new THREE.MeshLambertMaterial({ color: 0xf4fbff, flatShading: true });
      const frng = mulberry32(777);
      for (let i = 0; i < 34; i++) {
        const x = -112 + (i / 33) * 224;
        const foam = new THREE.Mesh(new THREE.SphereGeometry(1.1 + frng() * 1.7, 6, 5), foamMat);
        foam.position.set(x, 9.6 + frng() * 1.1, 4.2 - Math.pow(Math.abs(x) / 115, 2) * 7);
        foam.scale.y = 0.55;
        tsunamiGroup.add(foam);
      }
    }
    tsunamiGroup.visible = false;
    scene.add(tsunamiGroup);

    const weatherNotify = (text: string) => cbRef.current.onWeatherEvent?.(text);

    // Direction from the player toward the nearest open water (for the
    // tsunami to come FROM), and toward higher ground (flee direction).
    const nearestWaterDir = (x: number, z: number): { dx: number; dz: number; dist: number } | null => {
      let best: { dx: number; dz: number; dist: number } | null = null;
      for (let ring = 1; ring <= 7; ring++) {
        const r = ring * 16;
        for (let i = 0; i < 16; i++) {
          const ang = (i / 16) * Math.PI * 2;
          const sx = x + Math.sin(ang) * r, sz = z + Math.cos(ang) * r;
          if (groundH(sx, sz) < -1.6) {
            if (!best || r < best.dist) best = { dx: Math.sin(ang), dz: Math.cos(ang), dist: r };
          }
        }
        if (best) break;
      }
      return best;
    };

    const startTornado = (t: number) => {
      // Touch down within sight of the player, on land if there is any,
      // and wander across the region — close enough to watch and flee.
      const cx = camera.position.x, cz = camera.position.z;
      // Touch down IN FRONT of the player, inside the view, so the
      // funnel is seen forming instead of spawning behind a tree.
      const view = new THREE.Vector3();
      camera.getWorldDirection(view);
      const viewAng = Math.atan2(view.x, view.z);
      let px = cx + Math.sin(viewAng) * 52, pz = cz + Math.cos(viewAng) * 52;
      for (let i = 0; i < 24; i++) {
        const ang = viewAng + (rng() - 0.5) * 0.42, r = 32 + rng() * 16;
        const sx = cx + Math.sin(ang) * r, sz = cz + Math.cos(ang) * r;
        if (groundH(sx, sz) > -0.4) { px = sx; pz = sz; break; }
        px = sx; pz = sz;
      }
      tornado.pos.set(px, groundH(px, pz), pz);
      const heading = Math.atan2(cx - px, cz - pz) + (rng() - 0.5) * 1.1;
      tornado.vel.set(Math.sin(heading) * 4.6, 0, Math.cos(heading) * 4.6);
      tornado.active = true;
      tornado.until = t + 42 + rng() * 26;
      tornado.strength = 0.8 + rng() * 0.55;
      tornadoGroup.visible = true;
      weatherNotify("Um tornado tocou o chão perto de você — os animais estão fugindo dele!");
    };

    const startTsunami = (t: number, manual = false) => {
      const cx = camera.position.x, cz = camera.position.z;
      const sea = nearestWaterDir(cx, cz);
      // The wave travels from the sea toward the player/land. Deep
      // inland with no sea in reach, it still comes as a flood surge
      // from the lowest direction — the player asked for it. A manually
      // forced tsunami comes from where the player is looking when the
      // sea is behind them, so the wall is seen approaching instead of
      // arriving unseen from behind the camera.
      let fromX = sea ? sea.dx : Math.sin(weather.windAngle);
      let fromZ = sea ? sea.dz : Math.cos(weather.windAngle);
      if (manual) {
        const view = new THREE.Vector3();
        camera.getWorldDirection(view);
        const vl = Math.hypot(view.x, view.z) || 1;
        if ((fromX * view.x + fromZ * view.z) / vl < 0.25) {
          fromX = view.x / vl;
          fromZ = view.z / vl;
        }
      }
      tsunami.dirX = -fromX;
      tsunami.dirZ = -fromZ;
      tsunami.dist = manual ? -105 : -150; // front starts seaward of the player
      tsunami.surge = 0;
      tsunami.phase = "aproximando";
      tsunami.active = true;
      tsunami.until = t + 75;
      tsunamiGroup.visible = true;
      weatherNotify(sea
        ? "O mar recuou de repente... um tsunami está vindo da costa em sua direção!"
        : "Uma onda gigante de inundação está vindo em sua direção!");
    };

    const setWeather = (kind: WeatherKind, t: number, manual = false) => {
      // Physical limits: no atmosphere = no rain/tornado; no water =
      // no rain/tsunami/ondas. Manual requests explain themselves.
      if (kind !== "limpo" && !canWeather()) {
        if (manual) weatherNotify(isMoon
          ? "Na lua não há atmosfera: sem chuva, sem tornado, sem clima."
          : "Este planeta não tem atmosfera: sem chuva nem tornado por aqui.");
        kind = "limpo";
      }
      if ((kind === "chuva" || kind === "tempestade" || kind === "neve" || kind === "tsunami" || kind === "ondas") && !hasWater()) {
        if (manual) weatherNotify("Este planeta não tem água: sem chuva, sem ondas e sem tsunami.");
        kind = kind === "tsunami" || kind === "ondas" ? "vento" : "nublado";
      }
      const temp = tempAt(camera.position.x, camera.position.z);
      if ((kind === "chuva" || kind === "tempestade") && temp <= 0.5) kind = "neve";
      if (kind === "neve" && temp > 3) kind = "chuva";
      weather.kind = kind;
      weather.label = WEATHER_LABEL[kind];
      weatherHud.label = weather.label;
      weather.target = kind === "limpo" ? 0
        : kind === "nublado" ? 0.45
        : kind === "chuva" ? 0.55 + rng() * 0.3
        : kind === "neve" ? 0.6
        : kind === "vento" ? 0.65
        : kind === "ondas" ? 0.7
        : 1;
      weather.until = t + (manual ? 70 : 42 + rng() * 55);
      weather.windAngle += (rng() - 0.5) * 1.6;
      if (kind === "tornado") startTornado(t);
      if (kind === "tsunami") startTsunami(t, manual);
      if (manual && kind === "chuva") weatherNotify("Começou a chover na região.");
      if (manual && kind === "tempestade") weatherNotify("Tempestade chegando: chuva forte, vento e raios!");
      if (manual && kind === "ondas") weatherNotify("O mar ficou agitado: ondas fortes na costa.");
      if (manual && kind === "limpo") weatherNotify("O céu limpou.");
    };

    // Natural weather choice from local conditions.
    const pickNaturalWeather = (t: number) => {
      if (!canWeather()) { setWeather("limpo", t); return; }
      const cx = camera.position.x, cz = camera.position.z;
      const temp = tempAt(cx, cz);
      const moisture = moistureAt(cx, cz);
      const nearWater = hasWater() && (groundH(cx, cz) < 2.2 || nearestWaterDir(cx, cz) != null);
      const onLand = groundH(cx, cz) > -0.3;
      const roll = rng();
      // Rare catastrophes first: tornado needs warm moist air over
      // land; tsunami needs a sea. Both stay rare on their own — the
      // Clima menu forces them when the player wants to see one.
      if (onLand && temp > 17 && moisture > 0.42 && roll < 0.022) { setWeather("tornado", t); return; }
      if (nearWater && roll < 0.03) { setWeather("tsunami", t); return; }
      const rainChance = hasWater() ? 0.1 + moisture * 0.42 : 0;
      if (roll < rainChance) {
        setWeather(temp <= 0.5 ? "neve" : rng() < 0.34 ? "tempestade" : "chuva", t);
        return;
      }
      if (nearWater && roll < rainChance + 0.13) { setWeather("ondas", t); return; }
      if (roll < rainChance + 0.26) { setWeather("vento", t); return; }
      if (roll < rainChance + 0.52) { setWeather("nublado", t); return; }
      setWeather("limpo", t);
    };

    // Player-forced weather from the HUD Clima menu.
    const onWeatherCommand = (e: Event) => {
      const kind = (e as CustomEvent<{ kind: WeatherKind }>).detail?.kind;
      if (!kind) return;
      setWeather(kind, weatherClock, true);
    };
    window.addEventListener("surface-weather", onWeatherCommand);


    // ---- Creatures living their routines.
    // Behaviour, not decoration: every individual feels HUNGER and THIRST
    // that grow over time (faster in heat, faster sprinting), and acts on
    // them — herbivores walk to the actual trees/plants of their region
    // and eat from them, carnivores stalk and chase prey ONLY when hungry
    // (saciado, a predator ignores the herd and rests), prey flees a
    // hunting predator, and everyone on land seeks the water's edge to
    // drink (or licks snow in the cold). Starving/dehydrated individuals
    // weaken and can die, becoming a carcass others scavenge.
    //
    // A need only ever goes DOWN at the food/water itself: the animal
    // must actually arrive (head within reach of the plant, carcass,
    // grazing patch or water's edge, facing it) before hunger/thirst
    // drops, and the need icon stays up the whole way there and while
    // eating/drinking, only clearing once it is actually satiated.
    // Ground grazing and plankton are VISIBLE patches the animal walks
    // to — never an invisible point where it mysteriously fills up in
    // an empty field while the nearest tree is far away.
    type AgentState =
      | "vagar" | "parado" | "buscar-comida" | "comer" | "cacar"
      | "buscar-agua" | "beber" | "fugir" | "descansar" | "dormir" | "morto"
      | "migrar" | "aguardar-bando" | "cortejar" | "acasalar" | "brigar" | "defender"
      | "cuidar" | "brincar" | "limpar"
      | "evacuar" | "regular" | "explorar";
    // The ONLY four reasons a migrating party may stop, decided by the
    // whole group — never by one individual's whim mid-route:
    //   agua  = TODOS precisam beber
    //   comida = TODOS precisam comer
    //   morte = um deles morreu ou está perto da morte
    //   sono  = chegou o horário de dormir da rotina da espécie
    type MigrationStopReason = "agua" | "comida" | "morte" | "sono";
    interface Agent {
      sp: SpeciesData;
      rig: ReturnType<typeof buildCreature>;
      pos: THREE.Vector3;
      heading: number;
      target: THREE.Vector3;
      phase: number;
      walkPhase: number; // gait cycle, advanced by ground covered
      walkAmount: number; // 0 standing .. 1 full stride (eased)
      speedMul: number;
      parked: boolean; // hidden: no spot in its own medium found near the player yet
      retryAt: number;
      // Needs & body state (0..1).
      hunger: number; // 0 saciado .. 1 faminto
      thirst: number; // 0 saciado .. 1 morrendo de sede
      stamina: number; // drained by sprinting (hunt/flee), recovered resting
      health: number; // drained by starvation/dehydration, recovered fed+hydrated
      state: AgentState;
      stateUntil: number;
      thinkAt: number;
      speedNow: number; // world units/s (kaometros/s × KAOMETRO_WORLD_UNITS)
      medium: KaometroMedium; // meio atual: terra, água ou ar (velocidade/animação)
      mealLabel: string; // what it is eating / seeking ("frutos de X"…)
      mealPart: PlantFoodPart | null; // exact plant part it is eating (programmed diet)
      food: FoodSpot | null; // plant it is heading to / eating from
      foodPoint: { x: number; z: number; kind: "pasto" | "plancton" | "carcaca" } | null;
      waterPoint: { x: number; z: number; wx: number; wz: number; frozen: boolean } | null;
      prey: Agent | null; // animal it is hunting
      fleeFrom: Agent | null; // predator it is fleeing
      opponent: Agent | null; // rival in a same-species fight / hunter it is fighting off
      fightCooldownUntil: number;
      rigAge: number; // age the current model was built at (0 filhote .. 1 adulto)
      bank: number; // smoothed roll while turning (flight/swim)
      lastHeading: number;
      carcass: Agent | null; // dead animal it is scavenging
      chaseUntil: number;
      huntCooldownUntil: number;
      attackAt: number; // next capture attempt time
      fails: number; // failed capture attempts in this hunt
      deadUntil: number; // carcass decomposition / respawn time
      carcassAmount: number; // meat left on the carcass
      indicator: THREE.Sprite;
      indicatorKind: string;
      // ---- The rest of the vital functions, per individual.
      sex: "macho" | "fêmea";
      ageSec: number; // visual age; lifespan from genome.life.lifespan
      mother: Agent | null;
      mate: Agent | null;
      pregnantUntil: number; // 0 = not pregnant
      pregnantFather: SpeciesData | null; // father's species (may be a compatible family species)
      pregnantFatherAgent: Agent | null; // the father himself (so a player-controlled male learns of the birth)
      hybridOf: [string, string] | null; // born of a cross between two species: [mother, father] names
      reproCooldownUntil: number;
      reproductiveUrge: number;
      waste: number; // excretion need 0..1
      hygiene: number; // 0 filthy .. 1 clean
      bodyTemp: number; // -1 freezing .. 0 comfortable .. 1 overheating
      sleepNeed: number;
      socialNeed: number;
      curiosity: number;
      sickness: number; // 0 healthy .. 1 very sick
      breathRate: number;
      heartRate: number;
      learnedPrey: Map<number, number>; // individual experience with menu prey
      memoryFood: { x: number; z: number } | null; // rational memory
      memoryWater: { x: number; z: number } | null;
      migrationLeg: number;
      migrationDir: 1 | -1;
      migrationTarget: ClimateZone | null;
      migrationPending: boolean;
      nextMigrationAt: number;
      // Drawn-route execution: which of the species' globe routes this
      // individual follows, which point of the line it is heading to
      // (0 = concentration origin, 1..n = placed points), and whether
      // a só-ida route has already settled it at the destination.
      migrationRouteIdx: number;
      migrationWaypoint: number;
      migrationSettled: boolean;
      // ---- Bando / vida social (atributo Social da espécie).
      // herdId 0 = solitário (pouco sociável: anda sozinho, espaçado
      // dos da mesma espécie). herdId > 0 = membro de um bando coeso
      // da própria espécie; herdSlot é o lugar dele na formação
      // (0 = quem vai na frente e escolhe o rumo do bando).
      herdId: number;
      herdSlot: number;
      // ---- Grupo de migração: quem está viajando JUNTO nesta rota.
      // A decisão de parar/retomar é do grupo inteiro (partyId), não
      // de cada um: os campos abaixo são replicados em todos os
      // membros enquanto a parada dura, para a ficha/HUD/ícone de
      // qualquer um deles mostrar o mesmo motivo.
      migrationPartyId: number; // 0 = não está numa viagem em grupo
      // Fase do ciclo da rota: "livre" (em casa, esperando a
      // necessidade), "ida" (seguindo a rota até o destino), "destino"
      // (chegou e está cumprindo o motivo — só volta quando terminar),
      // "volta" (retornando pela mesma rota) ou "fixado" (só ida:
      // ficou no destino de vez). O grupo (partyId) dura o ciclo
      // inteiro, ida + destino + volta.
      migrationPhase: "livre" | MigrationPhase;
      migrationPurpose: MigrationTrigger; // motivo desta viagem (o da rota)
      migrationPurposeDone: boolean; // este indivíduo já cumpriu o motivo no destino
      migrationForced: boolean; // partida forçada pelo player
      migrationPhaseSince: number; // quando entrou na fase atual
      migrationPurposeRetryAt: number; // próxima tentativa de cumprir o motivo
      migrationStopReason: MigrationStopReason | null;
      migrationStopFocus: Agent | null; // quem morreu / está perto da morte
      migrationStopPoint: { x: number; z: number } | null; // onde o grupo parou
      migrationStopUntil: number; // luto junto ao morto até este instante
      migrationStopStartedAt: number;
      // Já saciou de verdade NESTA parada (comeu/bebeu até perto de
      // zero): espera junto dos outros sem voltar a buscar comida só
      // porque a fome subiu um pouco enquanto o bando terminava.
      migrationStopSatisfied: boolean;
      // Kaometros realmente percorridos desde a última atualização das
      // necessidades: é a distância andada (não só o relógio) que faz
      // a fome e a sede voltarem depois de comer/beber.
      travelledKao: number;
      liftY: number; // tornado/tsunami lift above the normal pose height
      panicFrom: { x: number; z: number; label: string } | null; // fugindo do clima (tornado/tsunami)
      panicUntil: number;
      nest: { x: number; z: number } | null;
      nestMesh: THREE.Group;
      callUntil: number;
      // Visible grazing/plankton patch for foodPoint meals: the tufts
      // the animal is walking to and eating, so the meal is somewhere
      // the player can see.
      grazePatch: THREE.Group;
      patchMat: THREE.MeshLambertMaterial;
      biomeId: string; // cached at think time (thirst rate by dryness)
      glowLevel: number; // bioluminescence brightness this frame (pooled lights)
      updateAcc: number; // tempo acumulado p/ atualizar longe com menos frequência
      detailMeshes: THREE.Mesh[]; // partes miúdas escondidas de longe
      detailsHidden: boolean;
    }

    // Need indicators floating over each animal (drawn icons, no emoji):
    // leaf = hungry herbivore, meat = hungry predator, droplet = thirsty,
    // "!" = hunting/fleeing, "Z" = resting. Only shown while the need is
    // actually driving the animal, so the player can read the ecosystem.
    const indicatorTextures = new Map<string, THREE.CanvasTexture>();
    const indicatorTexture = (kind: string): THREE.CanvasTexture => {
      let tex = indicatorTextures.get(kind);
      if (tex) return tex;
      const c = document.createElement("canvas");
      c.width = c.height = 96;
      const x = c.getContext("2d")!;
      x.fillStyle = "rgba(6,12,24,0.62)";
      x.beginPath(); x.arc(48, 48, 42, 0, Math.PI * 2); x.fill();
      x.lineWidth = 4; x.strokeStyle = "rgba(255,255,255,0.75)"; x.stroke();
      if (kind === "folha") {
        x.fillStyle = "#5fd35f";
        x.beginPath();
        x.moveTo(30, 68); x.quadraticCurveTo(28, 34, 66, 28);
        x.quadraticCurveTo(70, 64, 36, 70); x.closePath(); x.fill();
        x.strokeStyle = "#2e7d32"; x.lineWidth = 4;
        x.beginPath(); x.moveTo(32, 66); x.quadraticCurveTo(46, 50, 63, 33); x.stroke();
      } else if (kind === "carne") {
        x.fillStyle = "#e05a4e";
        x.beginPath(); x.ellipse(56, 42, 22, 17, -0.6, 0, Math.PI * 2); x.fill();
        x.strokeStyle = "#f3e9d2"; x.lineWidth = 9; x.lineCap = "round";
        x.beginPath(); x.moveTo(44, 54); x.lineTo(30, 68); x.stroke();
        x.fillStyle = "#f3e9d2";
        x.beginPath(); x.arc(27, 64, 7, 0, Math.PI * 2); x.arc(34, 72, 7, 0, Math.PI * 2); x.fill();
      } else if (kind === "agua") {
        x.fillStyle = "#4db2ff";
        x.beginPath();
        x.moveTo(48, 20); x.quadraticCurveTo(70, 52, 70, 62);
        x.arc(48, 62, 22, 0, Math.PI, false);
        x.quadraticCurveTo(26, 52, 48, 20); x.fill();
        x.fillStyle = "rgba(255,255,255,0.65)";
        x.beginPath(); x.ellipse(40, 58, 5, 9, 0.4, 0, Math.PI * 2); x.fill();
      } else if (kind === "alerta") {
        x.fillStyle = "#ffb454";
        x.font = "bold 58px system-ui, sans-serif";
        x.textAlign = "center"; x.textBaseline = "middle";
        x.fillText("!", 48, 50);
      } else if (kind === "coracao") {
        x.fillStyle = "#ff6b9d";
        x.beginPath();
        x.moveTo(48, 78); x.bezierCurveTo(18, 56, 22, 26, 40, 26);
        x.bezierCurveTo(46, 26, 48, 32, 48, 36); x.bezierCurveTo(48, 32, 50, 26, 56, 26);
        x.bezierCurveTo(74, 26, 78, 56, 48, 78); x.fill();
      } else if (kind === "rota") {
        x.strokeStyle = "#7ef0dd"; x.lineWidth = 6; x.setLineDash([8, 7]);
        x.beginPath(); x.moveTo(26, 70); x.quadraticCurveTo(58, 66, 44, 46); x.quadraticCurveTo(34, 30, 62, 26); x.stroke();
        x.setLineDash([]); x.fillStyle = "#7ef0dd";
        x.beginPath(); x.arc(26, 70, 7, 0, Math.PI * 2); x.arc(64, 26, 7, 0, Math.PI * 2); x.fill();
      } else if (kind === "termometro") {
        x.fillStyle = "#ffb454";
        x.beginPath(); x.arc(48, 66, 14, 0, Math.PI * 2); x.fill();
        x.fillRect(42, 22, 12, 44);
        x.fillStyle = "#fff3e0"; x.fillRect(46, 30, 4, 34);
      } else if (kind === "banho") {
        x.fillStyle = "#a8e6ff";
        for (const [cx, cy, r] of [[36, 58, 13], [58, 52, 16], [48, 36, 11]] as const) {
          x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
        }
      } else if (kind === "necessidades") {
        x.fillStyle = "#a9744f";
        x.beginPath(); x.ellipse(48, 66, 20, 10, 0, 0, Math.PI * 2); x.fill();
        x.beginPath(); x.ellipse(48, 54, 14, 9, 0, 0, Math.PI * 2); x.fill();
        x.beginPath(); x.ellipse(48, 43, 8, 7, 0, 0, Math.PI * 2); x.fill();
      } else if (kind === "doente") {
        x.fillStyle = "#4ade80";
        x.fillRect(40, 24, 16, 48); x.fillRect(24, 40, 48, 16);
      } else if (kind === "chamada") {
        x.fillStyle = "#facc15";
        x.font = "bold 52px system-ui, sans-serif";
        x.textAlign = "center"; x.textBaseline = "middle";
        x.fillText("♪", 48, 50);
      } else if (kind === "brincar") {
        x.fillStyle = "#f0abfc";
        x.beginPath();
        for (let i = 0; i < 10; i++) {
          const ang = (i / 10) * Math.PI * 2 - Math.PI / 2;
          const r = i % 2 === 0 ? 26 : 12;
          const px = 48 + Math.cos(ang) * r, py = 48 + Math.sin(ang) * r;
          if (i === 0) x.moveTo(px, py); else x.lineTo(px, py);
        }
        x.closePath(); x.fill();
      } else if (kind === "briga") {
        // Crossed claws/horns: fighting, same species or prey vs hunter.
        x.strokeStyle = "#ff7a59"; x.lineWidth = 9; x.lineCap = "round";
        x.beginPath(); x.moveTo(30, 68); x.lineTo(66, 30); x.stroke();
        x.beginPath(); x.moveTo(66, 68); x.lineTo(30, 30); x.stroke();
        x.fillStyle = "#ffd166";
        x.beginPath(); x.arc(48, 48, 8, 0, Math.PI * 2); x.fill();
      } else if (kind === "cerebro") {
        x.fillStyle = "#c084fc";
        x.beginPath(); x.arc(38, 46, 17, 0, Math.PI * 2); x.arc(58, 46, 17, 0, Math.PI * 2); x.fill();
        x.strokeStyle = "#7e22ce"; x.lineWidth = 4;
        x.beginPath(); x.moveTo(48, 30); x.lineTo(48, 64); x.stroke();
      } else {
        x.fillStyle = "#a8c8f0";
        x.font = "bold 44px system-ui, sans-serif";
        x.textAlign = "center"; x.textBaseline = "middle";
        x.fillText("Z", 48, 50);
      }
      tex = new THREE.CanvasTexture(c);
      indicatorTextures.set(kind, tex);
      return tex;
    };

    // Tiny particle pool: leaf bits while eating plants, dark bits on a
    // carcass, droplets while drinking, dust while sprinting. This is
    // what makes eating/drinking/hunting READ as happening.
    interface Particle { mesh: THREE.Mesh; vel: THREE.Vector3; life: number; maxLife: number }
    const particleGeo = new THREE.SphereGeometry(0.07, 5, 4);
    const particleMats = new Map<number, THREE.MeshBasicMaterial>();
    const particles: Particle[] = [];
    const particlePool: THREE.Mesh[] = [];
    const spawnParticles = (at: THREE.Vector3, color: number, n: number, spread = 0.7, up = 0.6) => {
      let mat = particleMats.get(color);
      if (!mat) { mat = new THREE.MeshBasicMaterial({ color, transparent: true }); particleMats.set(color, mat); }
      for (let i = 0; i < n && particles.length < tier().particles; i++) {
        const mesh = particlePool.pop() ?? new THREE.Mesh(particleGeo, mat);
        mesh.material = mat;
        mesh.position.set(
          at.x + (rng() - 0.5) * 0.5,
          at.y + rng() * 0.3,
          at.z + (rng() - 0.5) * 0.5,
        );
        mesh.visible = true;
        scene.add(mesh);
        particles.push({
          mesh,
          vel: new THREE.Vector3((rng() - 0.5) * spread, up * (0.4 + rng()), (rng() - 0.5) * spread),
          life: 0, maxLife: 0.7 + rng() * 0.7,
        });
      }
    };
    // Expanding rings on the water while an animal drinks.
    interface Ripple { mesh: THREE.Mesh; life: number }
    const rippleGeo = new THREE.RingGeometry(0.32, 0.42, 24);
    const ripples: Ripple[] = [];
    const spawnRipple = (x: number, z: number) => {
      if (ripples.length > (qualityTier >= 2 ? 10 : 24)) return;
      const mesh = new THREE.Mesh(rippleGeo, new THREE.MeshBasicMaterial({
        color: 0xbfe4ff, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false,
      }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.06, z);
      scene.add(mesh);
      ripples.push({ mesh, life: 0 });
    };
    const agents: Agent[] = [];
    const pickables: THREE.Object3D[] = [];
    // ---- Acompanhar / jogar com um indivíduo --------------------------
    // tappedAgent: the animal the player last tapped (the biology sheet
    // offers Acompanhar/Jogar for THIS one). lifeAgent + lifeMode: the
    // animal being followed or controlled right now. That individual is
    // never recycled, region-swapped or reused as a newborn slot while
    // the player is living its life — it stays itself until it dies or
    // the player lets go.
    let tappedAgent: Agent | null = null;
    let lifeAgent: Agent | null = null;
    let lifeMode: IndividualMode | null = null;
    let followDist = 10; // camera distance behind the followed animal
    let jumpY = 0;       // player jump height (land/amphibious)
    let jumpVel = 0;
    let vertOffset = 0;  // player altitude (air) / depth (water) offset
    let runHeld = false; // Correr button held (or Shift)
    let lifeDeathAt = 0; // when the followed animal died (auto-release)
    let lifeHudAt = 0;
    const lifeRing = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.045, 8, 40),
      new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    lifeRing.rotation.x = Math.PI / 2;
    lifeRing.visible = false;
    lifeRing.renderOrder = 9;
    scene.add(lifeRing);
    const isPlayerControlled = (a: Agent) => a === lifeAgent && lifeMode === "jogar";
    const microbes: THREE.Group[] = [];
    // Genome snapshot per species, so a mutation that fixes while the
    // player is walking can rebuild that animal IN PLACE (same spot,
    // same heading) instead of remounting the whole surface view.
    const genomeJson = new Map<number, SpeciesData["genome"]>();
    for (const s of speciesRef.current) genomeJson.set(s.id, s.genome);
    const arng = mulberry32(seed * 53 + 11);
    // ---- Sociabilidade: bando ou solidão, pelo atributo Social ----
    // Pouco sociável (< 0,35) anda SOZINHO: sem bando, com espaço
    // próprio e afastando-se dos da mesma espécie. Sociável anda em
    // BANDO de verdade: quanto maior o Social, maior o bando e mais
    // coeso (membros mais perto uns dos outros, seguindo quem vai na
    // frente) — na rotina normal e na migração.
    let nextHerdId = 1;
    let nextMigrationPartyId = 1;
    const SOCIAL_HERD_MIN = 0.35;
    const herdCapacity = (social: number): number =>
      social < SOCIAL_HERD_MIN ? 1 : Math.round(2 + ((social - SOCIAL_HERD_MIN) / (1 - SOCIAL_HERD_MIN)) * 8);
    const herdSpacing = (g: SpeciesData["genome"]): number =>
      Math.max(3.2, 9.5 - g.social * 4.6 + g.size * 1.15);
    const solitarySpace = (g: SpeciesData["genome"]): number =>
      21 + Math.max(0, SOCIAL_HERD_MIN - g.social) * 42 + g.size * 2.2;
    const isHerdSpecies = (g: SpeciesData["genome"]): boolean => g.social >= SOCIAL_HERD_MIN;
    // Na rota, o tamanho do grupo também sai do Social. A opção antiga
    // "viajar em bando/cardume" desligada continua valendo como um
    // pedido explícito daquela rota: viaja sozinho mesmo sendo sociável.
    const migrationPartyCapacity = (g: SpeciesData["genome"]): number =>
      g.migration.group ? herdCapacity(g.social) : 1;
    const herdMembers = (a: Agent): Agent[] =>
      a.herdId <= 0 ? [a] : agents.filter((o) => !o.parked && o.state !== "morto"
        && o.herdId === a.herdId && o.sp.id === a.sp.id);
    const herdLeader = (members: Agent[]): Agent | null =>
      members.length === 0 ? null
        : [...members].sort((p, q) => p.herdSlot - q.herdSlot)[0] ?? null;
    const groupCentroid = (members: Agent[]): { x: number; z: number } => {
      if (members.length === 0) return { x: 0, z: 0 };
      let x = 0, z = 0;
      for (const m of members) { x += m.pos.x; z += m.pos.z; }
      return { x: x / members.length, z: z / members.length };
    };
    // Lugar de cada um na formação: quem vai na frente (slot 0) abre o
    // caminho; os outros vêm atrás e dos lados (V nos voadores,
    // cardume/bando nos outros), sem empilhar todo mundo num ponto só.
    const formationPoint = (
      anchorX: number, anchorZ: number, heading: number, slot: number, spacing: number,
    ): { x: number; z: number } => {
      if (slot <= 0) return { x: anchorX, z: anchorZ };
      const rank = Math.ceil(slot / 2);
      const side = slot % 2 === 0 ? 1 : -1;
      const back = -rank * spacing * 0.88;
      const lateral = side * rank * spacing * 0.74;
      const fx = Math.sin(heading), fz = Math.cos(heading);
      const rx = Math.cos(heading), rz = -Math.sin(heading);
      return {
        x: anchorX + fx * back + rx * lateral,
        z: anchorZ + fz * back + rz * lateral,
      };
    };
    const migrationPartyMembers = (a: Agent, includeDead = false): Agent[] =>
      a.migrationPartyId <= 0 ? [a]
        : agents.filter((o) => !o.parked && o.migrationPartyId === a.migrationPartyId
          && o.sp.id === a.sp.id && (includeDead || o.state !== "morto"));
    // "Precisar" de verdade, nos mesmos limiares que já disparavam a
    // busca individual por água/comida. Na migração, um só com sede ou
    // fome NÃO para o grupo: só quando TODOS precisam.
    const needsDrink = (a: Agent): boolean =>
      a.sp.genome.habitat !== "water" && a.thirst > 0.62;
    const needsFood = (a: Agent): boolean =>
      a.hunger > (a.sp.genome.diet === "carnivore" ? 0.58 : 0.55);
    // Perto da morte por qualquer motivo: saúde no chão, ou saúde baixa
    // combinada com doença grave, fome/sede extremas ou temperatura
    // corporal fora de controle.
    const nearDeath = (a: Agent): boolean =>
      a.state !== "morto" && a.health > 0 && (a.health <= 0.25
        || (a.health <= 0.42 && (a.sickness >= 0.72 || a.hunger >= 0.97
          || a.thirst >= 0.97 || Math.abs(a.bodyTemp) >= 0.92)));
    // Medium discipline: whether a patch of ground can hold an animal of
    // this habitat. Sea level is y = 0 in the surface world: swimmers need
    // real water over the ground, walkers need ground at/above the
    // waterline, amphibians live on shores and shallows, fliers anywhere.
    // This is what keeps a fish-bodied swimmer from ever wandering a dry
    // plain (and a walker from standing on the sea floor).
    const floorFits = (habitat: SpeciesData["genome"]["habitat"], floor: number, sp?: SpeciesData): boolean => {
      if (isMoon) return true;
      // Divisão das águas: peixe de rio só em água rasa, de mar/rio
      // fundo na média, abissal só no fundo profundo.
      if (habitat === "water") return sp ? floorFitsWaterLevel(waterLevelOf(sp.genome), floor) : floor < -0.55;
      if (habitat === "air") return true;
      if (habitat === "amphibious") return floor > -1.1;
      return floor > -0.25;
    };
    // ---- Regional fauna -------------------------------------------------
    // Every species lives in ONE climate region (its home zone, from
    // assignHomeZones) and has a home longitude sector within it. The
    // weight below is how much a species belongs at a walking position:
    // full inside its region near its sector, fading in a fringe across
    // the border (where neighbouring regions' animals mix, like a real
    // ecotone), and effectively zero deep in another region. The old
    // code recycled the SAME first species around the player wherever
    // they went, so every area had the same animals.
    const climateCoord = (x: number, z: number): number => {
      const d = dirAt(x, z);
      // quente at the low end, fria at the high end, meio between.
      return locked ? d.x : (Math.abs(d.y) - 0.55) / 0.17;
    };
    const zoneBounds: [number, number] = locked ? [-0.38, 0.38] : [-1, 1];
    const fringeWidth = locked ? 0.2 : 0.42;
    const speciesWeight = (sp: SpeciesData, x: number, z: number, homeZones: Map<number, ClimateZone>): number => {
      if (isMoon) return 1;
      const zones = speciesZones(sp, homeZones);
      const c = climateCoord(x, z);
      const [b1, b2] = zoneBounds;
      // Migratory species belong to every stop on their route.
      const outside = Math.min(...zones.map((home) => home === "quente" ? Math.max(0, c - b1)
        : home === "fria" ? Math.max(0, b2 - c)
        : Math.max(0, b1 - c, c - b2)));
      const zoneW = Math.exp(-((outside / fringeWidth) ** 2));
      // A drawn route is a corridor across the planet: the species
      // belongs along the whole line the player drew — every point of
      // it and the destination — not only inside its home climate band.
      const plan = sp.genome.migration;
      let corridorW = 0;
      if (plan?.enabled && plan.origin) {
        const dir = dirAt(x, z);
        for (const route of drawnRoutes(plan)) {
          const d = distanceToRoute(dir, plan.origin, route);
          corridorW = Math.max(corridorW, Math.exp(-((d / 0.17) ** 2)));
        }
      }
      if (zoneW < 0.01 && corridorW < 0.01) return 0;
      // Endemism within the region: each species is commonest around
      // its own home sector of the planet and rarer far from it, so
      // walking east/west through the same climate band still changes
      // which creatures you meet.
      const homeTheta = speciesHomeTheta(world.seed, sp.id);
      const theta = theta0 + (x / PLANET_CIRC) * Math.PI * 2;
      let dTheta = Math.abs(theta - homeTheta) % (Math.PI * 2);
      if (dTheta > Math.PI) dTheta = Math.PI * 2 - dTheta;
      const sectorW = 0.3 + 0.7 * Math.exp(-((dTheta / 1.15) ** 2));
      return Math.max(zoneW * sectorW, corridorW * 0.95);
    };
    const eligibleSpecies = (): SpeciesData[] =>
      speciesRef.current.filter((s) => !s.extinct && s.stage === "multi"
        && s.genome.kingdom !== "planta" && s.genome.body === body);
    // Pick which species an individual around (x,z) should be, weighted
    // by regional belonging and penalising species already well
    // represented in the pool, so a region shows its variety.
    const pickSpecies = (x: number, z: number): SpeciesData | null => {
      const pool = eligibleSpecies();
      if (pool.length === 0) return null;
      const homeZones = homeZonesCached();
      const counts = new Map<number, number>();
      for (const a of agents) if (!a.parked) counts.set(a.sp.id, (counts.get(a.sp.id) ?? 0) + 1);
      let total = 0;
      const weights = pool.map((sp) => {
        const count = counts.get(sp.id) ?? 0;
        // Sociabilidade manda em quantos da mesma espécie aparecem
        // juntos: espécie de bando pode encher o bando dela (até 8 no
        // pool, para a região continuar variada); espécie solitária
        // aparece pouco e espaçada, nunca em multidão.
        const cap = pool.length > 1
          ? Math.min(8, Math.max(3, herdCapacity(sp.genome.social)))
          : Infinity;
        const crowdPenalty = isHerdSpecies(sp.genome)
          ? Math.pow(0.8, count)
          : Math.pow(0.3, count);
        const w = speciesWeight(sp, x, z, homeZones) * (count >= cap ? 0 : crowdPenalty);
        total += w;
        return w;
      });
      if (total <= 0.001) return null;
      let roll = arng() * total;
      for (let i = 0; i < pool.length; i++) {
        roll -= weights[i]!;
        if (roll <= 0) return pool[i]!;
      }
      return pool[pool.length - 1]!;
    };

    const findSpot = (
      habitat: SpeciesData["genome"]["habitat"], cx: number, cz: number, rMin: number, rMax: number,
      sp?: SpeciesData,
    ): { x: number; z: number } | null => {
      const homeZones = sp ? homeZonesCached() : null;
      for (let i = 0; i < 30; i++) {
        const ang = arng() * Math.PI * 2;
        const dist = rMin + arng() * (rMax - rMin);
        const x = cx + Math.sin(ang) * dist, z = cz + Math.cos(ang) * dist;
        if (!floorFits(habitat, groundH(x, z), sp)) continue;
        // Never place an animal deep outside its home region.
        if (sp && homeZones && speciesWeight(sp, x, z, homeZones) < 0.02) continue;
        return { x, z };
      }
      return null;
    };

    // Partes miúdas do modelo (olhos, frutinhas, pontas) somem de
    // longe: de perto nada muda, de longe ninguém lê um olho de 5cm —
    // mas cada um era um draw call.
    const collectDetailMeshes = (group: THREE.Group): THREE.Mesh[] => {
      const details: THREE.Mesh[] = [];
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.name === "bioluminescence" || !mesh.geometry) return;
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        const r = mesh.geometry.boundingSphere?.radius ?? 1;
        const scale = Math.max(mesh.scale.x, mesh.scale.y, mesh.scale.z);
        if (r * scale < 0.11) details.push(mesh);
      });
      return details;
    };
    const replaceRig = (a: Agent, sp: SpeciesData, age = 1) => {
      const pi = pickables.indexOf(a.rig.group);
      if (pi >= 0) pickables.splice(pi, 1);
      scene.remove(a.rig.group);
      // Free the old model's GPU resources (growth rebuilds happen a
      // handful of times per youngster; leaks would add up on a phone).
      const oldMats = new Set<THREE.Material>();
      a.rig.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const m of mats) oldMats.add(m as THREE.Material);
      });
      for (const m of oldMats) m.dispose();
      const oldScale = a.rig.group.scale.x;
      const oldHeading = a.rig.group.rotation.y;
      a.sp = sp;
      a.rigAge = age;
      a.rig = buildCreature(sp.genome, { age });
      a.rig.group.rotation.order = "YXZ"; // heading, then pitch/roll in body frame
      a.rig.group.rotation.y = oldHeading;
      a.rig.group.scale.setScalar(oldScale);
      a.rig.group.position.copy(a.pos);
      a.rig.group.visible = !a.parked;
      a.rig.group.userData.speciesId = sp.id;
      a.rig.group.userData.agent = a;
      scene.add(a.rig.group);
      pickables.push(a.rig.group);
      a.pos = a.rig.group.position;
      a.detailMeshes = collectDetailMeshes(a.rig.group);
      a.detailsHidden = false;
      genomeJson.set(sp.id, sp.genome);
    };

    // A recycled pool slot is a NEW individual: fresh needs, staggered so
    // the herd is never all hungry/thirsty at the same moment — some are
    // already looking for food when the player arrives, others rest.
    const resetNeeds = (a: Agent) => {
      a.hunger = 0.15 + arng() * 0.65;
      a.thirst = a.sp.genome.habitat === "water" ? 0 : 0.1 + arng() * 0.6;
      a.stamina = 0.75 + arng() * 0.25;
      a.health = 1;
      a.state = "vagar";
      a.stateUntil = 0;
      a.thinkAt = 0;
      a.speedNow = 0;
      a.mealLabel = "";
      a.food = null;
      a.foodPoint = null;
      a.grazePatch.visible = false;
      a.waterPoint = null;
      a.prey = null;
      a.fleeFrom = null;
      a.opponent = null;
      a.fightCooldownUntil = 0;
      a.bank = 0;
      a.lastHeading = a.heading;
      a.carcass = null;
      a.chaseUntil = 0;
      a.huntCooldownUntil = 0;
      a.attackAt = 0;
      a.fails = 0;
      a.deadUntil = 0;
      a.carcassAmount = 0;
      a.rig.group.rotation.x = 0;
      a.rig.group.rotation.z = 0;
      // A new individual: sex, age (mostly adults, some young/old),
      // vital needs staggered, no memories or sickness yet.
      a.sex = arng() < 0.5 ? "macho" : "fêmea";
      const lifespan = lifespanSec(a);
      const ageRoll = arng();
      a.ageSec = lifespan * (ageRoll < 0.14 ? 0.05 + arng() * 0.1 : ageRoll < 0.85 ? 0.3 + arng() * 0.45 : 0.8 + arng() * 0.15);
      a.mother = null;
      a.mate = null;
      a.pregnantUntil = 0;
      a.pregnantFather = null;
      a.pregnantFatherAgent = null;
      a.hybridOf = null;
      a.reproCooldownUntil = 0;
      a.reproductiveUrge = arng() * 0.5;
      a.waste = arng() * 0.45;
      a.hygiene = 0.55 + arng() * 0.45;
      a.bodyTemp = 0;
      a.sleepNeed = arng() * 0.5;
      a.socialNeed = arng() * 0.5;
      a.curiosity = arng() * 0.6;
      a.sickness = 0;
      a.breathRate = 14;
      a.heartRate = 70;
      a.learnedPrey = new Map();
      a.memoryFood = null;
      a.memoryWater = null;
      a.migrationLeg = 0;
      a.migrationDir = 1;
      a.migrationTarget = null;
      a.migrationPending = false;
      a.migrationRouteIdx = -1;
      a.migrationWaypoint = 0;
      a.migrationSettled = false;
      a.herdId = 0;
      a.herdSlot = 0;
      a.migrationPartyId = 0;
      a.migrationPhase = "livre";
      a.migrationPurpose = a.sp.genome.migration.trigger;
      a.migrationPurposeDone = false;
      a.migrationForced = false;
      a.migrationPhaseSince = 0;
      a.migrationPurposeRetryAt = 0;
      a.migrationStopReason = null;
      a.migrationStopFocus = null;
      a.migrationStopPoint = null;
      a.migrationStopUntil = 0;
      a.migrationStopStartedAt = 0;
      a.migrationStopSatisfied = false;
      a.travelledKao = 0;
      // Quem tem rota por necessidade (comer/beber/reproduzir/clima)
      // parte quando a necessidade aparece — sem espera aleatória.
      // Só a rota de estação tem relógio: a primeira estação chega
      // logo, desencontrada entre os indivíduos.
      a.nextMigrationAt = a.sp.genome.migration.trigger === "estacao"
        ? 14 + arng() * 45 : 0;
      a.nest = null;
      a.nestMesh.visible = false;
      a.callUntil = 0;
      a.liftY = 0;
      a.panicFrom = null;
      a.panicUntil = 0;
    };
    // Compressed visual lifespan: long-lived, big, rational species age
    // slowly; short-lived ones turn over quickly. Ageing is real: young
    // grow, old slow down and eventually die of old age.
    const lifespanSec = (a: Agent): number =>
      260 + a.sp.genome.life.lifespan * 620 + a.sp.genome.size * 45 + Math.min(1.4, a.sp.genome.reasoning) * 90;
    const ageStageOf = (a: Agent): string => {
      const f = a.ageSec / Math.max(1, lifespanSec(a));
      return f < 0.15 ? "filhote" : f < 0.3 ? "jovem" : f < 0.8 ? "adulto" : "velho";
    };
    // The filhote model grows into the adult: rebuild the rig at
    // age steps (newborn proportions -> juvenile -> adult) so the
    // head shrinks relative to the body, legs lengthen, ornaments
    // grow and colours deepen gradually as it ages.
    const syncRigAge = (a: Agent, force = false) => {
      const target = Math.min(1, Math.max(0, (a.ageSec / Math.max(1, lifespanSec(a))) / 0.3));
      if (Math.abs(target - a.rigAge) >= 0.16 || (force && Math.abs(target - a.rigAge) > 0.03)) {
        replaceRig(a, a.sp, target);
      }
    };

    // Onde um indivíduo novo entra na vida social da espécie dele:
    // sociável nasce/aparece JUNTO do bando que já existe (se houver
    // vaga) ou funda um bando novo; pouco sociável aparece longe dos
    // da mesma espécie, no espaço próprio dele.
    const planSpawnSocial = (
      self: Agent, sp: SpeciesData, cx: number, cz: number,
    ): { herdId: number; herdSlot: number; spot: { x: number; z: number } | null } => {
      const g = sp.genome;
      const kin = agents.filter((o) => o !== self && !o.parked && o.state !== "morto" && o.sp.id === sp.id);
      if (!isHerdSpecies(g)) {
        let best: { x: number; z: number } | null = null;
        let bestClearance = -Infinity;
        for (let i = 0; i < 8; i++) {
          const candidate = findSpot(g.habitat, cx, cz, 24, 85, sp);
          if (!candidate) continue;
          const clearance = kin.length === 0 ? Infinity
            : Math.min(...kin.map((o) => Math.hypot(o.pos.x - candidate.x, o.pos.z - candidate.z)));
          if (clearance > bestClearance) { bestClearance = clearance; best = candidate; }
          if (clearance >= solitarySpace(g)) break;
        }
        return { herdId: 0, herdSlot: 0, spot: best };
      }
      const capacity = herdCapacity(g.social);
      const herds = new Map<number, Agent[]>();
      for (const o of kin) {
        if (o.herdId <= 0) continue;
        const members = herds.get(o.herdId) ?? [];
        members.push(o);
        herds.set(o.herdId, members);
      }
      let joinId = 0;
      let joinMembers: Agent[] = [];
      let joinDist = Infinity;
      for (const [id, members] of herds) {
        if (members.length >= capacity) continue;
        const c = groupCentroid(members);
        const d = Math.hypot(c.x - cx, c.z - cz);
        if (d < 125 && d < joinDist) { joinId = id; joinMembers = members; joinDist = d; }
      }
      if (joinId > 0) {
        const leader = herdLeader(joinMembers) ?? joinMembers[0]!;
        const slot = Math.max(...joinMembers.map((o) => o.herdSlot)) + 1;
        const desired = formationPoint(leader.pos.x, leader.pos.z, leader.heading, slot, herdSpacing(g));
        const spot = findSpot(g.habitat, desired.x, desired.z, herdSpacing(g) * 0.35, herdSpacing(g) * 1.7, sp)
          ?? (floorFits(g.habitat, groundH(desired.x, desired.z), sp) ? desired : null);
        return { herdId: joinId, herdSlot: slot, spot };
      }
      return { herdId: nextHerdId++, herdSlot: 0, spot: null };
    };

    // (Re)spawn one pool individual around the player as a species that
    // belongs to THIS region, on ground that fits its medium. If no
    // species belongs here or no fitting ground exists, it parks
    // hidden and retries as the player moves — never dumped in the
    // wrong region or medium just to be visible.
    const respawnAgent = (a: Agent, cx: number, cz: number, rMin = 28, rMax = 75): boolean => {
      const sp = pickSpecies(cx, cz);
      if (!sp) {
        a.parked = true;
        a.rig.group.visible = false;
        a.indicator.visible = false;
        a.pos.set(cx + 400, -80, cz + 400);
        return false;
      }
      const socialPlan = planSpawnSocial(a, sp, cx, cz);
      const spot = socialPlan.spot
        ?? findSpot(sp.genome.habitat, cx, cz, rMin, rMax, sp)
        ?? findSpot(sp.genome.habitat, cx, cz, 4, 130, sp);
      if (!spot) {
        a.sp = sp;
        a.parked = true;
        a.rig.group.visible = false;
        a.indicator.visible = false;
        a.pos.set(cx + 400, -80, cz + 400);
        return false;
      }
      if (sp.id !== a.sp.id) replaceRig(a, sp);
      a.parked = false;
      a.rig.group.visible = true;
      a.pos.x = spot.x;
      a.pos.z = spot.z;
      a.pos.y = sp.genome.habitat === "water"
        ? (waterLevelOf(sp.genome) === "profunda" ? Math.max(groundH(spot.x, spot.z) + 1.4, -8 - arng() * 3)
          : waterLevelOf(sp.genome) === "media" ? -1.8 - arng() * 1.6 : -0.65 - arng() * 0.5)
        : sp.genome.habitat === "air" ? 7 + arng() * 6
        : groundH(spot.x, spot.z);
      a.target.set(spot.x, 0, spot.z);
      a.heading = arng() * Math.PI * 2;
      a.walkAmount = 0; // arrive standing, then ease into the stride
      resetNeeds(a);
      a.herdId = socialPlan.herdId;
      a.herdSlot = socialPlan.herdSlot;
      a.lastHeading = a.heading;
      syncRigAge(a, true); // a respawned filhote gets the filhote model
      return true;
    };

    // Microbes drift in whatever water the player reaches.
    const microbeSpecies = speciesRef.current.filter(
      (s) => !s.extinct && s.stage === "microbe" && s.genome.body === body,
    );
    for (const sp of microbeSpecies.slice(0, 3)) {
      for (let k = 0; k < 4; k++) {
        const m = buildMicrobe(sp.genome);
        const x = (arng() - 0.5) * 60, z = (arng() - 0.5) * 60;
        m.position.set(x, Math.min(-0.5, groundH(x, z) + 1), z);
        m.visible = underwaterSite || isMoon;
        m.userData.speciesId = sp.id;
        scene.add(m);
        pickables.push(m);
        microbes.push(m);
      }
    }

    // The creature pool: a fixed handful of individuals whose species
    // are chosen for the region the player is in, and re-chosen as the
    // player crosses into another region.
    const POOL_SIZE = Math.min(14, Math.max(4, eligibleSpecies().length * 4));
    for (let k = 0; k < POOL_SIZE; k++) {
      const sp = pickSpecies(0, 0) ?? eligibleSpecies()[0];
      if (!sp) break;
      const rig = buildCreature(sp.genome);
      rig.group.rotation.order = "YXZ";
      rig.group.position.set(400, -80, 400);
      rig.group.visible = false;
      rig.group.userData.speciesId = sp.id;
      scene.add(rig.group);
      pickables.push(rig.group);
      const indicator = new THREE.Sprite(new THREE.SpriteMaterial({
        map: indicatorTexture("folha"), transparent: true, depthTest: false,
      }));
      indicator.visible = false;
      indicator.renderOrder = 10;
      scene.add(indicator);
      // The visible patch of ground food (grass tufts / moss / algae)
      // this individual is heading to graze: shown at its foodPoint
      // while seeking/eating, shrinking as it eats. Without it the
      // animal filled up at an invisible point in an empty field.
      const patchMat = new THREE.MeshLambertMaterial({ color: 0x4caf50, flatShading: true });
      const grazePatch = new THREE.Group();
      {
        const prng = mulberry32(1000 + k * 131);
        for (let i = 0; i < 9; i++) {
          const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.22 + prng() * 0.2, 0.7 + prng() * 0.7, 5), patchMat);
          tuft.position.set((prng() - 0.5) * 2.4, 0.32, (prng() - 0.5) * 2.4);
          tuft.rotation.z = (prng() - 0.5) * 0.55;
          grazePatch.add(tuft);
        }
        for (let i = 0; i < 6; i++) {
          const blob = new THREE.Mesh(new THREE.SphereGeometry(0.24 + prng() * 0.22, 6, 5), patchMat);
          blob.position.set((prng() - 0.5) * 2.6, 0.14, (prng() - 0.5) * 2.6);
          blob.scale.y = 0.6;
          grazePatch.add(blob);
        }
      }
      grazePatch.visible = false;
      scene.add(grazePatch);
      // Nest / shelter: a ring of twigs and stones rational, social or
      // parental species build and return to for resting and young.
      const nestMesh = new THREE.Group();
      {
        const twigMat = new THREE.MeshLambertMaterial({ color: 0x8a6a44, flatShading: true });
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.22, 6, 14), twigMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.18;
        nestMesh.add(ring);
        const nrng = mulberry32(7000 + k * 97);
        for (let i = 0; i < 7; i++) {
          const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16 + nrng() * 0.16, 0), rockMat);
          const ang = (i / 7) * Math.PI * 2;
          stone.position.set(Math.cos(ang) * 1.35, 0.12, Math.sin(ang) * 1.35);
          nestMesh.add(stone);
        }
      }
      nestMesh.visible = false;
      scene.add(nestMesh);
      const agent: Agent = {
        sp, rig,
        pos: rig.group.position,
        heading: arng() * Math.PI * 2,
        target: new THREE.Vector3(400, -80, 400),
        phase: arng() * 10,
        walkPhase: arng() * Math.PI * 2,
        walkAmount: 0,
        // Variação individual estreita: um indivíduo da espécie mais
        // rápida nunca nasce 30% mais lento que a ficha promete.
        speedMul: 0.85 + arng() * 0.3,
        parked: true,
        retryAt: 0,
        hunger: 0.4, thirst: 0.3, stamina: 1, health: 1,
        state: "vagar", stateUntil: 0, thinkAt: arng() * 0.4, speedNow: 0, medium: "land",
        mealLabel: "", mealPart: null, food: null, foodPoint: null, waterPoint: null,
        prey: null, fleeFrom: null, opponent: null, fightCooldownUntil: 0,
        rigAge: 1, bank: 0, lastHeading: 0, carcass: null,
        chaseUntil: 0, huntCooldownUntil: 0, attackAt: 0, fails: 0,
        deadUntil: 0, carcassAmount: 0,
        indicator, indicatorKind: "", biomeId: "", glowLevel: 0,
        updateAcc: 0, detailMeshes: collectDetailMeshes(rig.group), detailsHidden: false,
        grazePatch, patchMat,
        sex: "fêmea", ageSec: 100, mother: null, mate: null,
        pregnantUntil: 0, pregnantFather: null, pregnantFatherAgent: null, hybridOf: null,
        reproCooldownUntil: 0, reproductiveUrge: 0,
        waste: 0, hygiene: 1, bodyTemp: 0, sleepNeed: 0, socialNeed: 0,
        curiosity: 0, sickness: 0, breathRate: 14, heartRate: 70,
        learnedPrey: new Map(), memoryFood: null, memoryWater: null,
        migrationLeg: 0, migrationDir: 1, migrationTarget: null,
        migrationPending: false, nextMigrationAt: 30,
        migrationRouteIdx: -1, migrationWaypoint: 0, migrationSettled: false,
        herdId: 0, herdSlot: 0,
        migrationPartyId: 0, migrationPhase: "livre", migrationPurpose: "estacao",
        migrationPurposeDone: false, migrationForced: false, migrationPhaseSince: 0,
        migrationPurposeRetryAt: 0,
        migrationStopReason: null, migrationStopFocus: null,
        migrationStopPoint: null, migrationStopUntil: 0, migrationStopStartedAt: 0,
        migrationStopSatisfied: false, travelledKao: 0,
        liftY: 0, panicFrom: null, panicUntil: 0,
        nest: null, nestMesh, callUntil: 0,
      };
      rig.group.userData.agent = agent;
      agents.push(agent);
      respawnAgent(agent, 0, 0, 8, 55);
    }

    // ---- Behaviour brain -------------------------------------------------
    // Decisions are re-thought a few times per second per animal (staggered),
    // movement/acting runs every frame. Hunger/thirst are the drivers:
    // nothing hunts, grazes or drinks "for no reason".
    const homeZonesNow = (_t: number): Map<number, ClimateZone> => homeZonesCached();
    const dist2D = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
    // How close the animal's body must be for its HEAD to be at the
    // food/water. Eating/drinking only happens inside this distance —
    // never from metres away while still walking toward it.
    const eatDist = (a: Agent) => Math.min(2.6, 0.95 + a.sp.genome.size * 0.55);
    const drinkDist = (a: Agent) => Math.min(2.2, 0.85 + a.sp.genome.size * 0.45);
    // Turn to face the meal/water while consuming it, so the head is
    // visibly at the plant, carcass or water's edge.
    const faceToward = (a: Agent, x: number, z: number, dt: number) => {
      const want = Math.atan2(x - a.pos.x, z - a.pos.z);
      let diff = want - a.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      a.heading += diff * Math.min(1, dt * 3.5);
    };
    const defenseScore = (g: SpeciesData["genome"]): number =>
      (g.horns > 0 ? 0.35 : 0) + (g.spikes > 2 ? 0.3 : 0) + (g.dorsalPlates > 0 ? 0.3 : 0)
      + (g.crest === "frill" ? 0.3 : 0) + (g.tusks ? 0.2 : 0) + (g.tailClub ? 0.35 : 0)
      + (g.skinStyle === "couraca" ? 0.3 : 0) + g.aggression * 0.25;
    const VEG_SCORE: Record<string, number> = {
      "floresta-tropical": 1, floresta: 0.95, pantano: 0.9, planicie: 0.8, savana: 0.65,
      taiga: 0.6, tundra: 0.5, praia: 0.3, montanha: 0.3, deserto: 0.18, "pico-nevado": 0.12,
      "oceano-raso": 0.8, "oceano-profundo": 0.4, "oceano-congelado": 0.3,
      "terra-plantacao": 0.95, "terra-floresta": 0.95, areia: 0.2,
      "agua-rasa": 0.85, "agua-media": 0.6, "agua-profunda": 0.25,
    };

    // Nearest worthwhile plant of this region for a plant-eater: real
    // registered trees/sprouts/algae, chosen by the PROGRAMMED DIET
    // first — the exact part (fruit/leaf/root…) of the exact plant
    // species the player picked in the Dieta category, then generic
    // programmed parts, then whatever the region offers. In strict
    // mode ("só come o cardápio") non-programmed plants are refused
    // outright: it keeps searching instead of eating something else.
    interface PlantMeal { spot: FoodSpot; part: PlantFoodPart; programmed: boolean; label: string }
    const spotParts = (spot: FoodSpot): PlantFoodPart[] => {
      if (spot.kind === "broto") return ["brotos", "capim", "folhas"];
      if (spot.kind === "alga") return ["algas", "folhas", "brotos"];
      const sp = spot.speciesId != null
        ? speciesById(spot.speciesId)
        : undefined;
      return sp ? plantFoodPartsFor(sp.genome) : ["folhas", "brotos", "capim"];
    };
    const findPlantFood = (a: Agent, t: number, forFood = true): PlantMeal | null => {
      const g = a.sp.genome;
      const plan = normalizeDietPlan(g.dietPlan);
      const home = homeZonesNow(t).get(a.sp.id);
      const exactChoices = forFood ? plan.plantFoods : [];
      const genericParts = forFood ? plan.plantParts : [];
      const hasPlantProgram = exactChoices.length > 0 || genericParts.length > 0
        || (forFood && g.preyMenu.some((id) =>
          speciesById(id)?.genome.kingdom === "planta"));
      const strict = forFood && plan.mode === "restrita" && hasPlantProgram;
      let best: PlantMeal | null = null;
      let bestScore = Infinity;
      for (const spot of foodSpots) {
        if (spot.amount < 0.22) continue;
        const mediumOk = g.habitat === "water" ? spot.y < -0.4 && floorFitsWaterLevel(waterLevelOf(g), spot.y)
          : g.habitat === "amphibious" ? spot.y > -1.3
          : spot.y > -0.3;
        if (!mediumOk) continue;
        const d = dist2D(a.pos.x, a.pos.z, spot.x, spot.z);
        if (d > 85) continue;
        const parts = spotParts(spot);
        const plantSpecies = spot.speciesId != null
          ? speciesById(spot.speciesId)
          : undefined;
        // Exact programmed choice for THIS plant species?
        const exactForSpot = spot.speciesId != null
          ? exactChoices.filter((f) => f.speciesId === spot.speciesId)
          : [];
        const exactPart = exactForSpot.find((f) => f.part !== "qualquer" && parts.includes(f.part))?.part
          ?? (exactForSpot.some((f) => f.part === "qualquer")
            ? (parts.find((part) => part === "frutos" || part === "flores") ?? parts[0] ?? "folhas")
            : undefined);
        // Legacy menu plant (chosen before parts existed): whole plant.
        const legacyMenu = forFood && spot.speciesId != null && exactForSpot.length === 0
          && g.preyMenu.includes(spot.speciesId) && plantSpecies?.genome.kingdom === "planta";
        const genericPart = genericParts.find((part) => parts.includes(part));
        const programmed = !!exactPart || legacyMenu || !!genericPart;
        if (strict && !programmed) continue; // refuses anything off-menu
        const part: PlantFoodPart = exactPart ?? genericPart
          ?? (spot.fruit ? (parts.includes("frutos") ? "frutos" : "flores")
            : parts.includes("folhas") ? "folhas" : parts[0] ?? "folhas");
        const familiarity = spot.speciesId != null
          ? preyFamiliarityFor(g, spot.speciesId) + (a.learnedPrey.get(spot.speciesId) ?? 0)
          : 0;
        // Distance matters, but the programmed meal dominates: it will
        // walk past nearer generic plants to reach the fruit of the
        // exact tree it was programmed to eat.
        const score = d * 1.15
          - (spot.fruit ? 8 : 0)
          - spot.amount * 9
          - (spot.kind === "arvore" ? 5 : 0)
          - (home && spot.zone === home ? 10 : 0)
          - (exactPart ? 85 + familiarity * 30 : 0)
          - (legacyMenu ? 55 + familiarity * 25 : 0)
          - (!exactPart && genericPart ? 42 : 0)
          + (forFood && plan.mode === "preferencia" && hasPlantProgram && !programmed ? 58 : 0)
          + rng() * 6;
        if (score < bestScore) {
          bestScore = score;
          best = {
            spot, part, programmed,
            label: programmed
              ? `${plantFoodLabel(part, plantSpecies?.name)} (dieta programada)`
              : plantSpecies
                ? plantFoodLabel(part, plantSpecies.name)
                : biomeFoodLabel(spot.biomeId, spot.fruit),
          };
        }
      }
      return best;
    };

    // Ground vegetation where no registered plant is near: graze the
    // biome itself (capim da planície, musgo da tundra, arbustos do
    // deserto…). Poor biomes score low, so a hungry animal in a desert
    // migrates toward greener, wetter ground instead of eating sand.
    const findGrazePoint = (a: Agent): { x: number; z: number; label: string; score: number } | null => {
      const g = a.sp.genome;
      let best: { x: number; z: number; label: string; score: number } | null = null;
      for (let i = 0; i < 30; i++) {
        const ang = rng() * Math.PI * 2;
        const r = 7 + rng() * 38;
        const x = a.pos.x + Math.sin(ang) * r, z = a.pos.z + Math.cos(ang) * r;
        const h = groundH(x, z);
        const mediumOk = g.habitat === "water" ? floorFitsWaterLevel(waterLevelOf(g), h)
          : g.habitat === "air" ? h > -0.3
          : floorFits(g.habitat, h, a.sp);
        if (!mediumOk) continue;
        const b = biomeAtWorld(x, z, h);
        const score = (VEG_SCORE[b.id] ?? 0.4) + moistureAt(x, z) * 0.35 - r / 220;
        if (!best || score > best.score) {
          best = { x, z, label: biomeFoodLabel(b.id, false), score };
        }
      }
      return best;
    };

    // The water's edge: a stand point on land with open water beside it.
    // Searched in expanding rings; in the cold the same point means
    // licking snow/ice instead of drinking liquid water.
    const findWaterPoint = (a: Agent): Agent["waterPoint"] => {
      if (isMoon || worldRef.current.waterPct <= 0) return null;
      const g = a.sp.genome;
      if (g.habitat === "amphibious" && groundH(a.pos.x, a.pos.z) < -0.3) {
        return { x: a.pos.x, z: a.pos.z, wx: a.pos.x, wz: a.pos.z, frozen: tempAt(a.pos.x, a.pos.z) <= 0 };
      }
      for (const r of [8, 14, 22, 34, 50, 72, 96]) {
        let best: Agent["waterPoint"] = null;
        let bestD = Infinity;
        for (let i = 0; i < 18; i++) {
          const ang = (i / 18) * Math.PI * 2 + rng() * 0.3;
          const x = a.pos.x + Math.sin(ang) * r, z = a.pos.z + Math.cos(ang) * r;
          const h = groundH(x, z);
          if (h < -0.35 || h > 0.9) continue; // stand at the edge, not on a cliff
          for (const [dx, dz] of [[2.4, 0], [-2.4, 0], [0, 2.4], [0, -2.4]] as const) {
            if (groundH(x + dx, z + dz) < -0.4) {
              const d = dist2D(a.pos.x, a.pos.z, x, z);
              if (d < bestD) {
                bestD = d;
                best = { x, z, wx: x + dx, wz: z + dz, frozen: tempAt(x, z) <= 0 };
              }
              break;
            }
          }
        }
        if (best) return best;
      }
      return null;
    };

    // No shoreline in reach: head downhill toward moisture — water
    // collects in low ground, and prey/herds gather near it too.
    const migrationPoint = (a: Agent, towardWater: boolean): { x: number; z: number } | null => {
      const g = a.sp.genome;
      let best: { x: number; z: number } | null = null;
      let bestScore = -Infinity;
      for (let i = 0; i < 18; i++) {
        const ang = (i / 18) * Math.PI * 2 + rng() * 0.4;
        const r = 55 + rng() * 55;
        const x = a.pos.x + Math.sin(ang) * r, z = a.pos.z + Math.cos(ang) * r;
        const h = groundH(x, z);
        if (g.habitat !== "air" && !floorFits(g.habitat, h, a.sp)) continue;
        const b = biomeAtWorld(x, z, h);
        const score = towardWater
          ? -h * 0.8 + moistureAt(x, z) * 2.2
          : (VEG_SCORE[b.id] ?? 0.4) * 2 + moistureAt(x, z);
        if (score > bestScore) { bestScore = score; best = { x, z }; }
      }
      return best;
    };

    const canHunt = (pred: Agent, prey: Agent): boolean => {
      if (pred === prey || prey.parked || prey.state === "morto" || prey.health <= 0) return false;
      const pg = pred.sp.genome, qg = prey.sp.genome;
      const ratio = qg.size / Math.max(0.2, pg.size);
      if (ratio > 1.3) return false; // too big to bring down
      if (pred.sp.id === prey.sp.id && ratio > 0.75) return false; // no cannibalism of equals
      const preyFloor = groundH(prey.pos.x, prey.pos.z);
      if (pg.habitat === "water") {
        if (!((qg.habitat === "water" || qg.habitat === "amphibious") && preyFloor < -0.3)) return false;
        // Peixe de rio não desce caçar no abismo, nem o abissal sobe
        // caçar na rasinha: níveis vizinhos se encontram, extremos não.
        if (qg.habitat === "water") {
          const order = ["rasa", "media", "profunda"];
          if (Math.abs(order.indexOf(waterLevelOf(pg)) - order.indexOf(waterLevelOf(qg))) > 1) return false;
        }
        return true;
      }
      if (pg.habitat === "air") return qg.habitat !== "water";
      if (pg.habitat === "amphibious") return qg.habitat !== "air" || prey.state === "beber" || prey.state === "comer";
      // Land predator: ground prey, or a flier caught low (drinking/eating/resting).
      if (qg.habitat === "air") return prey.state === "beber" || prey.state === "comer" || prey.state === "descansar";
      return qg.habitat === "land" || qg.habitat === "amphibious";
    };

    const findPrey = (a: Agent): Agent | null => {
      let best: Agent | null = null;
      let bestScore = Infinity;
      for (const prey of agents) {
        if (!canHunt(a, prey)) continue;
        const d = dist2D(a.pos.x, a.pos.z, prey.pos.x, prey.pos.z);
        if (d > 145) continue;
        const qg = prey.sp.genome;
        const ratio = qg.size / Math.max(0.2, a.sp.genome.size);
        // Herds protect: prey surrounded by its own kind is harder.
        let herd = 0;
        for (const other of agents) {
          if (other !== prey && !other.parked && other.state !== "morto" && other.sp.id === prey.sp.id
            && dist2D(prey.pos.x, prey.pos.z, other.pos.x, other.pos.z) < 20) herd++;
        }
        const dietPenalty = qg.diet === "carnivore" ? 26 : 0;
        // The PROGRAMMED DIET dominates choice: the exact animal
        // species picked in the Dieta category is hunted first,
        // wherever it is found (home zone or migration stop), then the
        // programmed prey kinds. Strict mode refuses every other
        // animal outright; preference mode only takes off-menu prey
        // when desperate or when no menu prey is anywhere near.
        const plan = normalizeDietPlan(a.sp.genome.dietPlan);
        const onMenu = a.sp.genome.preyMenu.includes(prey.sp.id);
        const kindMatch = plan.preyKinds.some((kind) =>
          (kind === "terrestres" && qg.habitat === "land")
          || (kind === "aquaticos" && qg.habitat === "water")
          || (kind === "voadores" && qg.habitat === "air")
          || (kind === "anfibios" && qg.habitat === "amphibious"));
        const hasAnimalProgram = a.sp.genome.preyMenu.some((id) =>
            speciesById(id)?.genome.kingdom !== "planta")
          || plan.preyKinds.some((kind) => kind !== "carcacas");
        if (plan.mode === "restrita" && hasAnimalProgram && !onMenu && !kindMatch) continue;
        const familiarity = onMenu
          ? preyFamiliarityFor(a.sp.genome, prey.sp.id) + (a.learnedPrey.get(prey.sp.id) ?? 0)
          : 0;
        const menuBonus = onMenu ? 85 + familiarity * 55 : kindMatch ? 38 : 0;
        const offMenuPenalty = !onMenu && !kindMatch && hasAnimalProgram
          ? (plan.mode === "preferencia" ? (a.hunger > 0.92 ? 14 : 65) : 0) : 0;
        // Rational predators plan: they pick the weak, isolated, slow
        // prey; irrational ones charge whatever is closest.
        const planning = Math.min(1.4, a.sp.genome.reasoning);
        const preySleepy = prey.state === "dormir"
          || activityLevelAt(normalizeActivitySchedule(qg.activity, qg.nightVision), weatherHud.hour) < 0.3;
        const score = d + ratio * 24 + defenseScore(qg) * 16 + herd * 8 + dietPenalty
          - (preySleepy ? 26 : 0) // presa dormindo / fora do horário dela
          - (1 - prey.health) * (14 + planning * 22) - prey.hunger * 7
          - a.sp.genome.aggression * 8 - menuBonus + offMenuPenalty + rng() * 8;
        if (score < bestScore) { bestScore = score; best = prey; }
      }
      return best;
    };

    const findCarcass = (a: Agent): Agent | null => {
      const plan = normalizeDietPlan(a.sp.genome.dietPlan);
      const wantsCarcasses = plan.preyKinds.includes("carcacas");
      const hasAnimalProgram = a.sp.genome.preyMenu.some((id) =>
          speciesById(id)?.genome.kingdom !== "planta")
        || plan.preyKinds.length > 0;
      let best: Agent | null = null;
      let bestScore = Infinity;
      for (const other of agents) {
        if (other === a || other.parked || other.state !== "morto" || other.carcassAmount < 0.15) continue;
        const d = dist2D(a.pos.x, a.pos.z, other.pos.x, other.pos.z);
        if (d > 95) continue;
        const exactSpecies = a.sp.genome.preyMenu.includes(other.sp.id);
        // Strict: only a programmed carcass (necrófago) or the carcass
        // of the exact programmed prey — never a random dead animal.
        if (plan.mode === "restrita" && hasAnimalProgram && !wantsCarcasses && !exactSpecies) continue;
        const score = d
          - (exactSpecies ? 45 : 0)
          - (wantsCarcasses ? 30 : 0)
          + (plan.mode === "preferencia" && hasAnimalProgram && !exactSpecies && !wantsCarcasses ? 55 : 0);
        if (score < bestScore) { bestScore = score; best = other; }
      }
      return best;
    };

    const killAgent = (victim: Agent, t: number) => {
      victim.health = 0;
      victim.state = "morto";
      victim.speedNow = 0;
      victim.prey = null;
      victim.fleeFrom = null;
      victim.opponent = null;
      victim.mate = null;
      victim.food = null;
      victim.carcassAmount = 0.7 + victim.sp.genome.size * 0.55;
      victim.deadUntil = t + 45 + victim.sp.genome.size * 18;
      victim.indicator.visible = false;
      // Morreu um do grupo em migração: a viagem PARA junto dele.
      // É um dos únicos 4 motivos de parada da rota — o grupo fica
      // junto ao corpo (luto) e só retoma a rota depois, de onde parou.
      if (victim.migrationPartyId > 0) {
        for (const member of migrationPartyMembers(victim, true)) {
          member.migrationStopReason = "morte";
          member.migrationStopFocus = victim;
          member.migrationStopPoint = { x: victim.pos.x, z: victim.pos.z };
          member.migrationStopStartedAt = t;
          member.migrationStopUntil = t + 18;
          if (member !== victim && member.state !== "morto") {
            member.migrationPending = true;
            member.callUntil = t + 3;
            if (!isPlayerControlled(member)
              && (member.state === "migrar" || member.state === "vagar"
                || member.state === "parado" || member.state === "descansar")) {
              member.state = "aguardar-bando";
              member.stateUntil = t + 30;
            }
          }
        }
      }
      for (const other of agents) {
        if (other.prey === victim && other.state === "cacar") {
          // The killer stays to eat; other hunters lose their target.
          other.state = "vagar";
          other.prey = null;
        }
        if (other.opponent === victim && (other.state === "brigar" || other.state === "defender")) {
          other.opponent = null;
          other.state = "vagar";
          wanderTarget(other);
        }
        if (other.mate === victim && (other.state === "cortejar" || other.state === "acasalar")) {
          other.mate = null;
          other.state = "vagar";
          wanderTarget(other);
        }
      }
    };

    const startHunt = (a: Agent, prey: Agent, t: number) => {
      a.state = "cacar";
      a.prey = prey;
      a.carcass = null;
      a.food = null;
      a.foodPoint = null;
      a.fails = 0;
      a.chaseUntil = t + 26;
      a.mealLabel = prey.sp.name;
      a.callUntil = t + 2.5; // hunting call
      // Cooperative hunting: rational/social kin nearby join the same
      // prey instead of wandering off — planned group hunting.
      if (a.sp.genome.reasoning >= 0.7 || a.sp.genome.social > 0.65) {
        for (const kin of agents) {
          if (kin === a || kin.parked || kin.state === "morto" || kin.sp.id !== a.sp.id) continue;
          if (isPlayerControlled(kin)) continue; // o player caça quando quiser
          if (kin.state === "cacar" || kin.state === "fugir" || kin.state === "brigar"
            || kin.state === "defender" || kin.state === "acasalar" || kin.state === "dormir"
            || kin.hunger < 0.35) continue;
          // Quem está viajando em grupo não abandona a rota para caçar:
          // só caça junto na parada em que TODOS precisavam comer.
          if (kin.migrationPartyId > 0 && kin.migrationStopReason !== "comida") continue;
          if (dist2D(kin.pos.x, kin.pos.z, a.pos.x, a.pos.z) > 42) continue;
          kin.state = "cacar";
          kin.prey = prey;
          kin.fails = 0;
          kin.chaseUntil = t + 26;
          kin.mealLabel = prey.sp.name;
          kin.callUntil = t + 2.5;
        }
      }
    };

    const startSeekFood = (a: Agent, t: number) => {
      const g = a.sp.genome;
      const plan = normalizeDietPlan(g.dietPlan);
      const programmedLines = programmedDietLines(g, speciesRef.current);
      const strictProgrammed = plan.mode === "restrita" && hasProgrammedDiet(g);
      a.food = null; a.foodPoint = null; a.carcass = null; a.prey = null; a.mealPart = null;
      a.stateUntil = t + 45; // unreachable target (island tree…) -> re-seek
      if (g.diet === "photosynth") {
        a.state = "comer";
        a.mealLabel = "luz da estrela";
        a.stateUntil = t + 10;
        return;
      }
      if (g.diet === "filter" && g.habitat === "water") {
        const spot = findSpot("water", a.pos.x, a.pos.z, 14, 62, a.sp);
        a.state = "buscar-comida";
        a.mealLabel = programmedLines.length > 0
          ? `${programmedLines.join(" e ").replace(/^filtra /, "")} (dieta programada)`
          : "plâncton das águas da região";
        if (spot) {
          a.foodPoint = { x: spot.x, z: spot.z, kind: "plancton" };
          a.target.set(spot.x, 0, spot.z);
        }
        return;
      }
      // Omnivores mostly eat plants; meat is for real hunger, or an easy
      // small prey that happens to be close when they are already hungry.
      // An omnivore with a programmed animal on the menu hunts it sooner.
      const hasAnimalProgram = g.preyMenu.some((id) =>
          speciesById(id)?.genome.kingdom !== "planta")
        || plan.preyKinds.length > 0;
      let wantsMeat = g.diet === "carnivore"
        || (g.diet === "omnivore" && a.hunger > (hasAnimalProgram ? 0.55 : 0.72));
      if (!wantsMeat && g.diet === "omnivore" && a.hunger > 0.58 && t >= a.huntCooldownUntil) {
        const near = findPrey(a);
        if (near && dist2D(a.pos.x, a.pos.z, near.pos.x, near.pos.z) < 26
          && near.sp.genome.size < g.size * 0.85) wantsMeat = true;
      }
      if (wantsMeat) {
        const carcass = findCarcass(a);
        if (carcass && dist2D(a.pos.x, a.pos.z, carcass.pos.x, carcass.pos.z) < 70) {
          a.state = "buscar-comida";
          a.carcass = carcass;
          a.mealLabel = `carcaça de ${carcass.sp.name}`;
          a.target.set(carcass.pos.x, 0, carcass.pos.z);
          return;
        }
        if (t >= a.huntCooldownUntil) {
          const prey = findPrey(a);
          if (prey) { startHunt(a, prey, t); return; }
        }
        if (g.diet === "carnivore") {
          // No (programmed) prey in reach: prowl toward where prey
          // gathers — green ground and water edges — still hungry,
          // and in strict mode still refusing anything off-menu.
          const mig = migrationPoint(a, rng() < 0.5);
          a.state = "buscar-comida";
          a.mealLabel = programmedLines.length > 0
            ? programmedLines.join(" / ").replace(/^caça e come /, "")
            : "presas da região";
          if (mig) a.target.set(mig.x, 0, mig.z);
          a.stateUntil = t + 14;
          return;
        }
        // Omnivore with no easy prey: back to plants.
      }
      const meal = findPlantFood(a, t);
      if (meal) {
        a.state = "buscar-comida";
        a.food = meal.spot;
        a.mealPart = meal.part;
        a.mealLabel = meal.label;
        a.target.set(meal.spot.x, 0, meal.spot.z);
        return;
      }
      // Strict programmed diet and the programmed plant is not around:
      // it does NOT graze generic ground cover or eat from memory — it
      // keeps travelling/searching for its exact food, icon up.
      const grazeParts: PlantFoodPart[] = ["capim", "brotos", "folhas"];
      const grazeAllowed = !strictProgrammed
        || plan.plantParts.some((part) => grazeParts.includes(part));
      if (!grazeAllowed) {
        const mig = migrationPoint(a, false);
        a.state = "buscar-comida";
        a.mealLabel = programmedLines.length > 0
          ? programmedLines.join(" / ").replace(/^come /, "")
          : "a comida programada dele";
        if (mig) a.target.set(mig.x, 0, mig.z);
        a.stateUntil = t + 14;
        return;
      }
      // Rational memory: go straight back to the remembered feeding
      // place instead of searching blindly.
      if (g.reasoning >= 0.7 && a.memoryFood && !strictProgrammed) {
        a.state = "buscar-comida";
        a.mealLabel = "comida que ele lembra onde fica";
        a.target.set(a.memoryFood.x, 0, a.memoryFood.z);
        a.stateUntil = t + 30;
        return;
      }
      const graze = findGrazePoint(a);
      a.state = "buscar-comida";
      // Only graze where the ground actually carries food (the patch
      // is drawn there for the player to see). On barren ground the
      // animal migrates toward greener country instead of filling up
      // on empty sand/snow where nothing is visible.
      if (graze && graze.score >= 0.3) {
        const grazePart = plan.plantParts.find((part) => grazeParts.includes(part));
        a.foodPoint = { x: graze.x, z: graze.z, kind: "pasto" };
        a.mealPart = grazePart ?? "capim";
        a.mealLabel = grazePart
          ? `${plantFoodLabel(grazePart)} do chão (dieta programada)`
          : graze.label;
        a.target.set(graze.x, 0, graze.z);
      } else {
        const mig = migrationPoint(a, false);
        a.mealLabel = programmedLines.length > 0
          ? programmedLines.join(" / ").replace(/^come /, "")
          : "plantas da região";
        if (mig) a.target.set(mig.x, 0, mig.z);
        a.stateUntil = t + 14;
      }
    };

    const startSeekWater = (a: Agent, t: number) => {
      const g = a.sp.genome;
      a.food = null; a.foodPoint = null; a.prey = null; a.carcass = null;
      a.stateUntil = t + 45;
      // Frozen ground: snow/ice is drinkable where it lies.
      if (!isMoon && tempAt(a.pos.x, a.pos.z) <= 0 && g.habitat !== "water") {
        a.state = "beber";
        a.waterPoint = { x: a.pos.x, z: a.pos.z, wx: a.pos.x, wz: a.pos.z, frozen: true };
        a.mealLabel = "neve e gelo";
        a.stateUntil = t + 7;
        return;
      }
      const wp = findWaterPoint(a)
        ?? (g.reasoning >= 0.7 && a.memoryWater
          ? { x: a.memoryWater.x, z: a.memoryWater.z, wx: a.memoryWater.x, wz: a.memoryWater.z, frozen: tempAt(a.memoryWater.x, a.memoryWater.z) <= 0 }
          : null);
      if (wp) {
        a.state = "buscar-agua";
        a.waterPoint = wp;
        a.mealLabel = wp.frozen ? "gelo da margem" : "água";
        a.target.set(wp.x, 0, wp.z);
        return;
      }
      if (isMoon || worldRef.current.waterPct <= 0) {
        // Nowhere to drink on this world: moisture comes from food.
        startSeekFood(a, t);
        return;
      }
      const mig = migrationPoint(a, true);
      a.state = "buscar-agua";
      a.waterPoint = null;
      a.mealLabel = "água";
      if (mig) a.target.set(mig.x, 0, mig.z);
      a.stateUntil = t + 14;
    };

    // Mantém a identidade social coerente com o Social atual da
    // espécie (uma mutação pode deixar a espécie mais/menos sociável
    // com o jogador já na superfície): sociável tem bando, pouco
    // sociável não tem — anda sozinho.
    const syncSocialIdentity = (a: Agent) => {
      const g = a.sp.genome;
      if (!isHerdSpecies(g)) {
        a.herdId = 0;
        a.herdSlot = 0;
        return;
      }
      if (a.herdId > 0) return;
      const capacity = herdCapacity(g.social);
      const herds = new Map<number, Agent[]>();
      for (const o of agents) {
        if (o === a || o.parked || o.state === "morto" || o.sp.id !== a.sp.id || o.herdId <= 0) continue;
        const members = herds.get(o.herdId) ?? [];
        members.push(o);
        herds.set(o.herdId, members);
      }
      let bestId = 0;
      let bestMembers: Agent[] = [];
      let bestDist = Infinity;
      for (const [id, members] of herds) {
        if (members.length >= capacity) continue;
        const c = groupCentroid(members);
        const d = dist2D(a.pos.x, a.pos.z, c.x, c.z);
        if (d < 90 && d < bestDist) { bestId = id; bestMembers = members; bestDist = d; }
      }
      if (bestId > 0) {
        a.herdId = bestId;
        a.herdSlot = Math.max(...bestMembers.map((o) => o.herdSlot)) + 1;
      } else {
        a.herdId = nextHerdId++;
        a.herdSlot = 0;
      }
    };

    const wanderTarget = (a: Agent) => {
      const g = a.sp.genome;
      syncSocialIdentity(a);
      if (isHerdSpecies(g)) {
        const members = herdMembers(a);
        const leader = herdLeader(members);
        if (leader && leader !== a) {
          // Seguidor não escolhe rumo próprio: o destino dele é o
          // lugar dele na formação, junto de quem vai na frente (ou
          // junto do bando parado comendo/bebendo/dormindo).
          const anchor = leader.state === "vagar" && !isPlayerControlled(leader)
            ? { x: leader.target.x, z: leader.target.z }
            : { x: leader.pos.x, z: leader.pos.z };
          const desired = formationPoint(anchor.x, anchor.z, leader.heading, a.herdSlot, herdSpacing(g));
          const spot = findSpot(g.habitat, desired.x, desired.z, 1, herdSpacing(g) * 1.4, a.sp);
          if (spot) a.target.set(spot.x, 0, spot.z);
          else a.target.set(desired.x, 0, desired.z);
          return;
        }
        // Quem vai na frente escolhe o rumo do bando inteiro. Se o
        // bando ficou para trás, o rumo novo é curto e para perto do
        // centro do grupo — o bando se reagrupa antes de marchar.
        const centroid = groupCentroid(members);
        const spread = members.length > 1
          ? Math.max(...members.map((o) => dist2D(o.pos.x, o.pos.z, centroid.x, centroid.z)))
          : 0;
        const regrouping = spread > herdSpacing(g) * 3.2;
        const spot = regrouping
          ? findSpot(g.habitat, centroid.x, centroid.z, 4, herdSpacing(g) * 2.2, a.sp)
          : findSpot(g.habitat, a.pos.x, a.pos.z, 16, 48, a.sp);
        if (spot) a.target.set(spot.x, 0, spot.z);
        else a.target.set(centroid.x, 0, centroid.z);
        return;
      }
      // Pouco sociável: destino longe dos da mesma espécie. Entre
      // vários lugares possíveis, fica com o mais espaçado; se todos
      // estiverem perto demais de um parente, anda para longe dele.
      const kin = agents.filter((o) => o !== a && !o.parked && o.state !== "morto" && o.sp.id === a.sp.id);
      let best: { x: number; z: number } | null = null;
      let bestClearance = -Infinity;
      for (let i = 0; i < 9; i++) {
        const candidate = findSpot(g.habitat, a.pos.x, a.pos.z, 14, 54, a.sp);
        if (!candidate) continue;
        const clearance = kin.length === 0 ? Infinity
          : Math.min(...kin.map((o) => dist2D(o.pos.x, o.pos.z, candidate.x, candidate.z)));
        if (clearance > bestClearance) { bestClearance = clearance; best = candidate; }
        if (clearance >= solitarySpace(g)) break;
      }
      if (best && bestClearance >= solitarySpace(g) * 0.72) {
        a.target.set(best.x, 0, best.z);
        return;
      }
      const nearest = kin.sort((p, q) =>
        dist2D(a.pos.x, a.pos.z, p.pos.x, p.pos.z) - dist2D(a.pos.x, a.pos.z, q.pos.x, q.pos.z))[0];
      if (nearest) {
        const dx = a.pos.x - nearest.pos.x, dz = a.pos.z - nearest.pos.z;
        const len = Math.max(0.001, Math.hypot(dx, dz));
        const away = { x: a.pos.x + (dx / len) * solitarySpace(g), z: a.pos.z + (dz / len) * solitarySpace(g) };
        const spot = findSpot(g.habitat, away.x, away.z, 2, 18, a.sp);
        if (spot) { a.target.set(spot.x, 0, spot.z); return; }
        if (floorFits(g.habitat, groundH(away.x, away.z), a.sp)) { a.target.set(away.x, 0, away.z); return; }
      }
      if (best) a.target.set(best.x, 0, best.z);
      else a.target.set(a.pos.x, 0, a.pos.z);
    };


    // ---- Migration route execution -------------------------------------
    // The programmed route, flown/swum for real: departure by trigger,
    // travel toward the next stop's climate zone (gradient of the
    // climate coordinate), herd/school formation by Sociabilidade,
    // arrival, residence, then the next leg — ida-volta ping-pongs,
    // circular cycles, sazonal alternates first/last.
    //
    // REGRA DAS PARADAS (João, 2026-12-12): em rota, o grupo SÓ para
    // quando (1) TODOS precisam beber, (2) TODOS precisam comer,
    // (3) um deles morre ou está perto da morte, ou (4) chegou a hora
    // de dormir da rotina. Um só com fome/sede/sono não para ninguém:
    // a decisão é do grupo, eles satisfazem a necessidade juntos no
    // local (bebendo/comendo de verdade no ponto visível, parados
    // junto de quem morreu/quase morreu, dormindo juntos) e depois
    // retomam a rota de onde pararam — ida e volta inclusive.
    const migrationNextStop = (a: Agent): ClimateZone | null => {
      const plan = a.sp.genome.migration;
      if (!plan.enabled || plan.stops.length < 2) return null;
      const here = zoneAt(a.pos.x, a.pos.z);
      if (plan.mode === "sazonal") {
        const first = plan.stops[0]!, last = plan.stops[plan.stops.length - 1]!;
        return here === last ? first : last;
      }
      // Start from the stop nearest to where it actually is.
      let leg = a.migrationLeg;
      if (plan.stops[leg] !== here && a.migrationTarget == null) {
        const idx = plan.stops.indexOf(here);
        if (idx >= 0) leg = idx;
      }
      let next = leg + a.migrationDir;
      if (plan.mode === "circular") {
        next = ((next % plan.stops.length) + plan.stops.length) % plan.stops.length;
      } else if (next >= plan.stops.length) {
        a.migrationDir = -1;
        next = plan.stops.length - 2;
      } else if (next < 0) {
        a.migrationDir = 1;
        next = 1;
      }
      a.migrationLeg = Math.max(0, Math.min(plan.stops.length - 1, next));
      return plan.stops[a.migrationLeg] ?? null;
    };
    // ---- Drawn routes: following the line from the globe -------------
    // The route the player drew outside the planet, followed point by
    // point on the surface: out of the concentration area, through
    // every placed point in order, to the destination — and, on an
    // ida-e-volta route, back along the same points in reverse next
    // season. With more than one route, different individuals follow
    // different routes (assigned once, kept for life); a só-ida route
    // settles its travellers at the destination for good.
    const walkingPointFor = (
      dir: { x: number; y: number; z: number }, nearX: number, nearZ: number,
    ): { x: number; z: number } => {
      // Inverse of dirAt, choosing the wrap of the walking plane
      // nearest to where the animal actually is.
      const theta = Math.atan2(dir.z, dir.x);
      const phi = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
      let best = { x: nearX, z: nearZ };
      let bestD = Infinity;
      for (const [th, ph] of [[theta, phi], [theta + Math.PI, Math.PI - phi]] as const) {
        const xBase = ((th - theta0) / (Math.PI * 2)) * PLANET_CIRC;
        const zBase = ((ph - phi0) / (Math.PI * 2)) * PLANET_CIRC;
        const x = xBase + Math.round((nearX - xBase) / PLANET_CIRC) * PLANET_CIRC;
        const z = zBase + Math.round((nearZ - zBase) / PLANET_CIRC) * PLANET_CIRC;
        const d = Math.hypot(x - nearX, z - nearZ);
        if (d < bestD) { bestD = d; best = { x, z }; }
      }
      return best;
    };
    const drawnChain = (a: Agent) => {
      const plan = a.sp.genome.migration;
      const routes = drawnRoutes(plan);
      if (!plan.enabled || !plan.origin || routes.length === 0) return null;
      const idx = Math.max(0, Math.min(routes.length - 1, a.migrationRouteIdx));
      const route = routes[idx]!;
      return { plan, routes, route, idx, chain: [plan.origin, ...route.points] };
    };
    const migrationLabel = (a: Agent): string => {
      const ctx = drawnChain(a);
      if (!ctx) return a.mealLabel;
      const dest = ctx.route.points[ctx.route.points.length - 1]!;
      const total = ctx.route.points.length;
      const at = Math.max(0, Math.min(total, a.migrationWaypoint));
      if (a.migrationDir === 1 && a.migrationWaypoint <= 0) {
        return `indo para o início da ${ctx.route.name} (maior concentração) para seguir a linha desenhada ponto a ponto até o destino`;
      }
      return a.migrationDir === 1
        ? `seguindo a linha da ${ctx.route.name} ponto a ponto até o destino (${ZONE_LABEL[dest.zone].toLowerCase()}), ponto ${at} de ${total}`
        : `voltando pela mesma linha da ${ctx.route.name} para a maior concentração, ponto ${at} de ${total}`;
    };

    // ---- Motivo da rota: a necessidade que faz partir, cumprir e voltar
    // A rota tem um motivo (categoria Rota do editor): se reproduzir,
    // comer, beber, fugir do clima ruim ou passar a estação. Quando
    // essa necessidade aparece, a espécie parte sozinha; no destino ela
    // faz de verdade o que foi fazer (acasalando, comendo no ponto de
    // comida, bebendo na margem…) e SÓ volta quando todos do grupo
    // terminaram. Rota só de ida fica no destino depois de cumprir.
    const migrationNeedPresent = (a: Agent, t: number): boolean => {
      switch (a.sp.genome.migration.trigger) {
        case "fome": return a.hunger > 0.38;
        case "sede": return a.sp.genome.habitat === "water"
          ? t >= a.nextMigrationAt // nadador vive na água: parte pelo relógio da rota
          : a.thirst > 0.38;
        case "reproducao":
          return ageStageOf(a) === "adulto" && a.reproductiveUrge > 0.45
            && a.pregnantUntil === 0 && t >= a.reproCooldownUntil;
        case "clima": {
          const temp = tempAt(a.pos.x, a.pos.z);
          return Math.abs(a.bodyTemp) > 0.34 || temp < -2 || temp > 34;
        }
        case "estacao": return t >= a.nextMigrationAt;
      }
    };
    const migrationPurposePhrase = (purpose: MigrationTrigger): string =>
      MIGRATION_PURPOSE_ACTION[purpose];
    // Frase de estado da fase atual, para ficha/HUD/lista.
    const migrationPhaseLabel = (a: Agent): string => {
      const purpose = migrationPurposePhrase(a.migrationPurpose);
      const group = migrationPartyMembers(a).length > 1
        ? `em ${a.sp.genome.habitat === "water" ? "cardume" : "bando"} de ${migrationPartyMembers(a).length}`
        : migrationPartyCapacity(a.sp.genome) > 1
          ? "sozinho por enquanto (espécie de bando)"
          : a.sp.genome.migration.group
            ? "sozinho (pouco sociável)"
            : "sozinho (rota sem bando)";
      switch (a.migrationPhase) {
        case "ida":
          return `Indo ${group} pela rota para ${purpose} no destino${a.migrationForced ? " (migração forçada por você)" : ""} — ${a.mealLabel || "seguindo a rota"}`;
        case "destino":
          return `No destino ${group}, cumprindo o motivo da rota: ${purpose} — só volta quando terminar`;
        case "volta":
          return `Motivo cumprido: voltando ${group} pela rota para casa — ${a.mealLabel || "seguindo a rota de volta"}`;
        case "fixado":
          return `Fixado no destino (rota só de ida), depois de ${purpose} lá`;
        default:
          return `Em casa — parte sozinho quando precisar ${purpose}, como manda a rota`;
      }
    };
    // Um morador do destino entra em cena quando o motivo precisa de
    // alguém que não está representado por perto (parceiro para
    // reproduzir, presa para o caçador comer): reaproveita um
    // indivíduo estacionado/longe, como o nascimento de filhotes faz.
    const ensureDestinationResident = (
      sp: SpeciesData, near: Agent, sex?: "macho" | "fêmea",
    ): Agent | null => {
      const slot = agents.find((o) => o !== near && o !== lifeAgent && o !== tappedAgent
        && o.migrationPartyId <= 0 && !isPlayerControlled(o)
        && o.state !== "brigar" && o.state !== "defender"
        && o.state !== "acasalar" && o.state !== "cortejar" && o.state !== "cacar"
        && (o.parked || (o.state !== "morto"
          && dist2D(o.pos.x, o.pos.z, near.pos.x, near.pos.z) > 130)));
      if (!slot) return null;
      const spot = findSpot(sp.genome.habitat, near.pos.x, near.pos.z, 16, 42, sp)
        ?? findSpot(sp.genome.habitat, near.pos.x, near.pos.z, 4, 70, sp);
      if (!spot) return null;
      if (slot.sp.id !== sp.id || slot.hybridOf) replaceRig(slot, sp);
      slot.parked = false;
      slot.rig.group.visible = true;
      slot.pos.x = spot.x;
      slot.pos.z = spot.z;
      slot.pos.y = sp.genome.habitat === "water"
        ? (waterLevelOf(sp.genome) === "profunda" ? Math.max(groundH(slot.pos.x, slot.pos.z) + 1.4, -8 - arng() * 3)
          : waterLevelOf(sp.genome) === "media" ? -1.8 - arng() * 1.6 : -0.65 - arng() * 0.5)
        : sp.genome.habitat === "air" ? 7 + arng() * 6
        : groundH(spot.x, spot.z);
      slot.target.set(spot.x, 0, spot.z);
      resetNeeds(slot);
      // Morador adulto do destino, pronto para o encontro.
      slot.ageSec = lifespanSec(slot) * (0.35 + arng() * 0.3);
      if (sex) slot.sex = sex;
      slot.reproductiveUrge = Math.max(slot.reproductiveUrge, 0.8);
      slot.hunger = Math.min(slot.hunger, 0.4);
      slot.thirst = Math.min(slot.thirst, 0.4);
      syncRigAge(slot, true);
      return slot;
    };

    // ---- Grupo de migração: quem viaja junto, para junto, retoma junto
    const migrationBusyState = (a: Agent): boolean =>
      a.state === "fugir" || a.state === "cacar" || a.state === "brigar"
      || a.state === "defender" || a.state === "acasalar" || a.state === "cortejar";
    // Sobrevivência imediata segura a parada por instantes (fugir,
    // defender-se, brigar, terminar de acasalar); caçar ou cortejar
    // NÃO segura o grupo: na parada, todos param juntos.
    const migrationSurvivalState = (a: Agent): boolean =>
      a.state === "fugir" || a.state === "defender" || a.state === "brigar"
      || a.state === "acasalar";
    // Quem parte junto: o bando do iniciador (tamanho/coesão pelo
    // Social), completado por parentes próximos se o bando estiver
    // menor que o tamanho que a sociabilidade pede. Pouco sociável
    // parte sozinho — "todos" para ele é ele mesmo.
    const selectMigrationParty = (a: Agent): Agent[] => {
      const capacity = migrationPartyCapacity(a.sp.genome);
      if (capacity <= 1) return [a];
      syncSocialIdentity(a);
      const eligible = (o: Agent): boolean =>
        !o.parked && o.state !== "morto" && o.sp.id === a.sp.id
        && !isPlayerControlled(o) && !o.migrationSettled
        && o.migrationPartyId <= 0 && !migrationBusyState(o);
      const members: Agent[] = [a];
      const herd = herdMembers(a)
        .filter((o) => o !== a && eligible(o) && dist2D(o.pos.x, o.pos.z, a.pos.x, a.pos.z) <= 115)
        .sort((p, q) => p.herdSlot - q.herdSlot);
      for (const o of herd) {
        if (members.length >= capacity) break;
        members.push(o);
      }
      if (members.length < capacity) {
        const nearby = agents
          .filter((o) => o !== a && !members.includes(o) && eligible(o)
            && dist2D(o.pos.x, o.pos.z, a.pos.x, a.pos.z) <= 58)
          .sort((p, q) => dist2D(p.pos.x, p.pos.z, a.pos.x, a.pos.z)
            - dist2D(q.pos.x, q.pos.z, a.pos.x, a.pos.z));
        for (const o of nearby) {
          if (members.length >= capacity) break;
          // Parente que entra na viagem entra também para o bando:
          // a partir daí andam juntos na rotina e na rota.
          o.herdId = a.herdId;
          o.herdSlot = Math.max(0, ...members.map((m) => m.herdSlot)) + 1;
          members.push(o);
        }
      }
      return members;
    };
    // Põe o grupo inteiro na rota com o mesmo destino/ponto/direção.
    const beginMigrationParty = (a: Agent, t: number, stateUntil: number) => {
      const existing = a.migrationPartyId > 0 ? migrationPartyMembers(a) : [];
      const members = existing.length > 0 ? existing : selectMigrationParty(a);
      const partyId = a.migrationPartyId > 0 ? a.migrationPartyId : nextMigrationPartyId++;
      for (const member of members) {
        member.migrationPartyId = partyId;
        member.migrationPhase = a.migrationPhase === "volta" ? "volta" : "ida";
        member.migrationPurpose = a.migrationPurpose;
        member.migrationForced = a.migrationForced;
        if (member.migrationPhase === "ida") member.migrationPurposeDone = false;
        member.migrationPhaseSince = t;
        member.migrationRouteIdx = a.migrationRouteIdx;
        member.migrationWaypoint = a.migrationWaypoint;
        member.migrationDir = a.migrationDir;
        member.migrationLeg = a.migrationLeg;
        member.migrationTarget = a.migrationTarget;
        member.migrationPending = false;
        member.migrationStopReason = null;
        member.migrationStopFocus = null;
        member.migrationStopPoint = null;
        member.migrationStopUntil = 0;
        member.food = null; member.foodPoint = null; member.waterPoint = null;
        member.prey = null; member.carcass = null; member.mate = null;
        member.grazePatch.visible = false;
        if (!isPlayerControlled(member) && !migrationBusyState(member)) {
          member.state = "migrar";
          member.stateUntil = stateUntil;
        } else if (!isPlayerControlled(member)) {
          member.migrationPending = true; // junta-se à rota ao se livrar
        }
        member.callUntil = t + 3;
        member.mealLabel = drawnChain(member) ? migrationLabel(member) : a.mealLabel;
      }
      return members;
    };
    const clearMigrationStop = (member: Agent) => {
      member.migrationStopReason = null;
      member.migrationStopFocus = null;
      member.migrationStopPoint = null;
      member.migrationStopUntil = 0;
      member.migrationStopStartedAt = 0;
      member.migrationStopSatisfied = false;
    };
    // Retomada conjunta: todos voltam para a rota ao mesmo tempo, cada
    // um do ponto da linha onde ele mesmo parou — quem ainda não tinha
    // alcançado a curva continua indo para ela, sem pular trecho nem
    // cortar caminho até onde o líder está. Rota/direção/alvo de zona
    // são do grupo; o ponto atual de cada um é dele.
    const resumeMigrationParty = (members: Agent[], t: number) => {
      const leader = herdLeader(members) ?? members[0];
      for (const member of members) {
        clearMigrationStop(member);
        member.food = null; member.foodPoint = null; member.waterPoint = null;
        member.prey = null; member.carcass = null;
        member.grazePatch.visible = false;
        if (leader && member !== leader) {
          member.migrationRouteIdx = leader.migrationRouteIdx;
          member.migrationDir = leader.migrationDir;
          member.migrationLeg = leader.migrationLeg;
          member.migrationTarget = leader.migrationTarget;
        }
        if (isPlayerControlled(member)) {
          member.migrationPending = false;
          continue; // quem controla decide se acompanha o grupo
        }
        if (migrationBusyState(member)) {
          member.migrationPending = true;
          continue;
        }
        member.migrationPending = false;
        member.state = "migrar";
        member.stateUntil = t + 240;
        member.callUntil = t + 2.5;
        member.mealLabel = drawnChain(member)
          ? migrationLabel(member)
          : member.migrationTarget
            ? `rumo à ${ZONE_LABEL[member.migrationTarget].toLowerCase()}`
            : member.mealLabel;
      }
    };
    // Chegada conjunta. Na IDA, chegar NÃO encerra nada: o grupo entra
    // na fase "destino" e cumpre o motivo da rota lá (se reproduzir,
    // comer, beber…) — só depois disso a volta começa. Na VOLTA,
    // chegar em casa encerra o ciclo e a próxima partida espera a
    // necessidade aparecer de novo (ou a próxima estação).
    const finishMigrationArrival = (members: Agent[], t: number, settled: boolean) => {
      const ordered = [...members].sort((p, q) => p.herdSlot - q.herdSlot);
      const returning = ordered[0]?.migrationPhase === "volta";
      for (const member of ordered) {
        clearMigrationStop(member);
        member.migrationPending = false;
        member.migrationTarget = null;
        member.migrationPhaseSince = t;
        member.migrationPurposeRetryAt = 0;
        if (returning) {
          member.migrationPhase = "livre";
          member.migrationPartyId = 0;
          member.migrationForced = false;
          member.migrationPurposeDone = false;
          // Estação/clima (e sede de nadador) têm relógio de respiro em
          // casa; comer/beber/reproduzir partem quando a necessidade
          // voltar a aparecer, sem temporizador aleatório.
          member.nextMigrationAt = member.migrationPurpose === "estacao"
            || member.migrationPurpose === "clima"
            || (member.migrationPurpose === "sede" && member.sp.genome.habitat === "water")
            ? t + 55 + rng() * 55 : 0;
          if (isPlayerControlled(member)) continue;
          member.state = "vagar";
          wanderTarget(member);
          continue;
        }
        // Destino: a viagem fez a necessidade apertar — é lá que ela
        // vai ser satisfeita de verdade, não no caminho de volta.
        member.migrationPhase = "destino";
        if (settled) member.migrationSettled = true; // rota só de ida
        member.migrationPurposeDone = member.migrationPurpose === "reproducao"
          && ageStageOf(member) !== "adulto";
        // Comer/beber no destino parte da fome/sede REAIS da viagem:
        // quem saciou numa parada perto do destino não ganha fome de
        // volta artificialmente ao chegar — o motivo se cumpre comendo
        // de verdade lá, ou já está cumprido se chegou saciado.
        if (member.migrationPurpose === "reproducao"
          && ageStageOf(member) === "adulto" && member.pregnantUntil === 0) {
          member.reproductiveUrge = Math.max(member.reproductiveUrge, 0.88);
        }
        member.callUntil = t + 3;
        if (isPlayerControlled(member)) continue;
        member.state = "aguardar-bando";
        member.stateUntil = t + 30;
      }
      reportMigrationStatus();
    };
    // Começa uma parada do grupo por um dos 4 motivos. Todos param;
    // cada um satisfaz a necessidade no local, junto dos outros.
    const startMigrationStop = (
      members: Agent[], reason: MigrationStopReason, focus: Agent | null, t: number,
    ) => {
      const centroid = groupCentroid(members);
      const point = focus ? { x: focus.pos.x, z: focus.pos.z } : centroid;
      const ordered = [...members].sort((p, q) => p.herdSlot - q.herdSlot);
      for (const member of ordered) {
        member.migrationStopReason = reason;
        member.migrationStopFocus = focus;
        member.migrationStopPoint = point;
        member.migrationStopStartedAt = t;
        member.migrationStopSatisfied = false;
        member.migrationStopUntil = reason === "morte" && focus?.state === "morto" ? t + 18 : 0;
        member.migrationPending = true;
        member.callUntil = t + 3;
      }
      if (reason === "agua") {
        // Todos bebem no mesmo lugar: quem vai na frente acha a
        // margem e os outros bebem ao lado dele, cada um com a
        // cabeça na água de verdade (ícone só some saciado).
        const leader = ordered.find((m) => !isPlayerControlled(m)) ?? ordered[0]!;
        if (!isPlayerControlled(leader)) startSeekWater(leader, t);
        for (const member of ordered) {
          if (member === leader || isPlayerControlled(member)) continue;
          if (leader.waterPoint && !leader.waterPoint.frozen) {
            const offset = formationPoint(
              leader.waterPoint.x, leader.waterPoint.z, leader.heading,
              member.herdSlot, 1.5 + member.sp.genome.size * 0.55);
            member.state = "buscar-agua";
            member.waterPoint = {
              x: offset.x, z: offset.z,
              wx: leader.waterPoint.wx, wz: leader.waterPoint.wz, frozen: false,
            };
            member.mealLabel = "água";
            member.target.set(offset.x, 0, offset.z);
            member.stateUntil = t + 45;
          } else {
            startSeekWater(member, t);
          }
        }
        return;
      }
      if (reason === "comida") {
        // Todos comem no mesmo lugar: mesma árvore/pasto do líder
        // quando é planta; caçadores caçam juntos (caça cooperativa).
        const leader = ordered.find((m) => !isPlayerControlled(m)) ?? ordered[0]!;
        if (!isPlayerControlled(leader)) startSeekFood(leader, t);
        for (const member of ordered) {
          if (member === leader || isPlayerControlled(member)) continue;
          if (leader.food) {
            const offset = formationPoint(
              leader.food.x, leader.food.z, leader.heading,
              member.herdSlot, 1.6 + member.sp.genome.size * 0.6);
            member.state = "buscar-comida";
            member.food = leader.food;
            member.foodPoint = null; member.carcass = null; member.prey = null;
            member.mealPart = leader.mealPart;
            member.mealLabel = leader.mealLabel;
            member.target.set(offset.x, 0, offset.z);
            member.stateUntil = t + 45;
          } else if (leader.foodPoint) {
            const offset = formationPoint(
              leader.foodPoint.x, leader.foodPoint.z, leader.heading,
              member.herdSlot, 2 + member.sp.genome.size * 0.6);
            member.state = "buscar-comida";
            member.food = null; member.carcass = null; member.prey = null;
            member.foodPoint = { x: offset.x, z: offset.z, kind: leader.foodPoint.kind };
            member.mealPart = leader.mealPart;
            member.mealLabel = leader.mealLabel;
            member.target.set(offset.x, 0, offset.z);
            member.stateUntil = t + 45;
          } else {
            startSeekFood(member, t);
          }
        }
        return;
      }
      if (reason === "sono") {
        for (const member of ordered) {
          if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
          member.state = "dormir";
          member.stateUntil = t + 30;
          member.food = null; member.foodPoint = null; member.waterPoint = null;
          member.prey = null; member.carcass = null;
          member.grazePatch.visible = false;
        }
        return;
      }
      // morte / perto da morte: o grupo para JUNTO do indivíduo. Quem
      // está perto da morte trata a causa (bebe, come, regula a
      // temperatura ou descansa) com o bando ao lado; os outros
      // aguardam junto dele, sem seguir viagem.
      for (const member of ordered) {
        if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
        if (focus && member === focus && focus.state !== "morto") {
          if (needsDrink(member) || member.thirst > 0.55) startSeekWater(member, t);
          else if (needsFood(member) || member.hunger > 0.55) startSeekFood(member, t);
          else if (Math.abs(member.bodyTemp) > 0.64 && member.sp.genome.habitat !== "water") {
            member.state = "regular";
            member.stateUntil = t + 13;
          } else {
            member.state = "descansar";
            member.stateUntil = t + 16;
          }
        } else {
          member.state = "aguardar-bando";
          member.stateUntil = t + 30;
          member.food = null; member.foodPoint = null; member.waterPoint = null;
          member.prey = null; member.carcass = null;
          member.grazePatch.visible = false;
        }
      }
    };
    // Mantém uma parada em andamento e decide a retomada: só retoma
    // quando TODOS satisfizeram a necessidade (ou o luto acabou, ou
    // quem estava perto da morte se recuperou, ou chegou o horário
    // ativo). Quem já saciou aguarda junto dos outros — ninguém
    // retoma a rota sozinho deixando o bando para trás.
    const maintainMigrationStop = (
      members: Agent[], reason: MigrationStopReason, t: number, actLevel: number,
    ): boolean => {
      const focus = members.find((m) => m.migrationStopFocus)?.migrationStopFocus ?? null;
      // Alguém piorou para perto da morte durante outra parada: a
      // parada vira a de morte, junto dele — exceto se ele já está
      // justamente comendo/bebendo com todos, que é o tratamento.
      const dying = members.find((m) => nearDeath(m));
      if (dying && reason !== "morte"
        && !(reason === "comida" && needsFood(dying))
        && !(reason === "agua" && needsDrink(dying))) {
        startMigrationStop(members, "morte", dying, t);
        return true;
      }
      if (reason === "agua" || reason === "comida") {
        // Saciar de verdade: só conta como satisfeito quem comeu/bebeu
        // até perto de zero NESTA parada. Quem saciou primeiro espera
        // junto dos outros — a fome subir um pouco esperando o bando
        // NÃO manda ele comer de novo; só volta a buscar se voltar a
        // precisar de verdade (mesmo limiar que disparou a parada).
        const satisfiedNow = (m: Agent): boolean => reason === "agua"
          ? m.thirst <= 0.05 : m.hunger <= 0.08;
        const needsAgain = (m: Agent): boolean => reason === "agua"
          ? needsDrink(m) : needsFood(m);
        const working = (m: Agent): boolean => reason === "agua"
          ? m.state === "buscar-agua" || m.state === "beber"
          : m.state === "buscar-comida" || m.state === "comer" || m.state === "cacar";
        for (const member of members) {
          if (satisfiedNow(member) && !working(member)) {
            member.migrationStopSatisfied = true;
          } else if (member.migrationStopSatisfied && needsAgain(member)) {
            member.migrationStopSatisfied = false;
          }
        }
        if (!members.some((m) => m.state === "fugir")
          && members.every((m) => m.migrationStopSatisfied && !working(m))) {
          resumeMigrationParty(members, t);
          return false;
        }
        for (const member of members) {
          if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
          if (working(member)) continue;
          if (!member.migrationStopSatisfied) {
            // Ainda precisa e não está buscando (a busca falhou, a
            // comida acabou...): busca de novo, com o ícone de pé.
            if (reason === "agua") startSeekWater(member, t);
            else startSeekFood(member, t);
          } else if (member.state !== "aguardar-bando") {
            member.state = "aguardar-bando";
            member.stateUntil = t + 30;
          }
        }
        return true;
      }
      if (reason === "sono") {
        const startedAt = Math.max(...members.map((m) => m.migrationStopStartedAt));
        if (actLevel > 0.42 && t - startedAt >= 7) {
          resumeMigrationParty(members, t);
          return false;
        }
        for (const member of members) {
          if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
          if (member.state !== "dormir") {
            member.state = "dormir";
            member.stateUntil = t + 30;
          }
        }
        return true;
      }
      // morte / perto da morte
      if (!focus || focus.parked) {
        resumeMigrationParty(members, t);
        return false;
      }
      if (focus.state === "morto") {
        const until = Math.max(...members.map((m) => m.migrationStopUntil));
        const someoneFleeing = members.some((m) => m.state === "fugir");
        if (t >= until && !someoneFleeing) {
          // Luto cumprido junto ao corpo: retoma a rota sem ele.
          focus.migrationPartyId = 0;
          clearMigrationStop(focus);
          resumeMigrationParty(members, t);
          return false;
        }
        for (const member of members) {
          member.migrationStopPoint = { x: focus.pos.x, z: focus.pos.z };
          if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
          if (member.state !== "aguardar-bando") {
            member.state = "aguardar-bando";
            member.stateUntil = t + 30;
          }
        }
        return true;
      }
      if (!nearDeath(focus) && focus.health >= 0.48) {
        resumeMigrationParty(members, t);
        return false;
      }
      // Se durante a espera TODOS passaram a precisar beber/comer, a
      // parada vira a dessa necessidade, com todos juntos — inclusive
      // quem está perto da morte, que é quem mais precisa.
      if (members.every((m) => needsDrink(m))) {
        startMigrationStop(members, "agua", null, t);
        return true;
      }
      if (members.every((m) => needsFood(m))) {
        startMigrationStop(members, "comida", null, t);
        return true;
      }
      for (const member of members) {
        member.migrationStopPoint = { x: focus.pos.x, z: focus.pos.z };
        if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
        if (member === focus) {
          const treating = member.state === "buscar-agua" || member.state === "beber"
            || member.state === "buscar-comida" || member.state === "comer"
            || member.state === "cacar" || member.state === "regular"
            || member.state === "descansar" || member.state === "dormir";
          if (!treating) {
            if (member.thirst > 0.55) startSeekWater(member, t);
            else if (member.hunger > 0.55) startSeekFood(member, t);
            else { member.state = "descansar"; member.stateUntil = t + 16; }
          }
        } else if (member.state !== "aguardar-bando") {
          member.state = "aguardar-bando";
          member.stateUntil = t + 30;
        }
      }
      return true;
    };
    // Estado vivo das migrações para fora da superfície (ficha, lista,
    // HUD): uma entrada por grupo em cada fase, só quando muda.
    let lastMigrationStatusSig = "";
    const reportMigrationStatus = () => {
      const groups = new Map<string, SpeciesMigrationStatus>();
      for (const a of agents) {
        if (a.parked || a.state === "morto") continue;
        if (a.migrationPhase === "livre") continue;
        const key = a.migrationPartyId > 0
          ? `party-${a.migrationPartyId}` : `fixado-${a.sp.id}`;
        const existing = groups.get(key);
        if (existing) { existing.count++; continue; }
        groups.set(key, {
          speciesId: a.sp.id,
          phase: a.migrationPhase,
          purpose: a.migrationPurpose,
          label: migrationPhaseLabel(a),
          count: 1,
        });
      }
      const statuses = [...groups.values()];
      const sig = statuses.map((s) => `${s.speciesId}:${s.phase}:${s.purpose}:${s.count}`).join("|");
      if (sig === lastMigrationStatusSig) return;
      lastMigrationStatusSig = sig;
      cbRef.current.onMigrationStatus?.(statuses);
    };
    // Motivo cumprido por todos: começa a volta pela mesma rota — ou,
    // na rota só de ida, o grupo fica no destino de vez.
    const startMigrationReturn = (members: Agent[], t: number) => {
      const leader = herdLeader(members) ?? members[0]!;
      const drawn = drawnChain(leader);
      const oneWay = leader.migrationSettled || (drawn != null && !drawn.route.roundTrip);
      if (oneWay) {
        for (const member of members) {
          member.migrationPhase = "fixado";
          member.migrationSettled = true;
          member.migrationPartyId = 0;
          member.migrationForced = false;
          member.migrationPhaseSince = t;
          member.nextMigrationAt = t + 3600;
          clearMigrationStop(member);
          if (!isPlayerControlled(member)) {
            member.state = "vagar";
            wanderTarget(member);
          }
        }
        reportMigrationStatus();
        return;
      }
      if (drawn) {
        // Volta pela MESMA linha ao contrário: todos partem do destino
        // mirando no penúltimo ponto, depois o anterior, até a origem.
        for (const member of members) {
          member.migrationDir = -1;
          member.migrationWaypoint = Math.max(0, drawn.chain.length - 2);
          member.migrationTarget = null;
        }
      } else {
        const plan = leader.sp.genome.migration;
        if (plan.mode === "circular") {
          // Circular: cumprido o motivo aqui, a próxima perna do
          // círculo já é a próxima ida, com o motivo de novo no fim.
          const target = migrationNextStop(leader);
          if (!target) { leader.nextMigrationAt = t + 60; return; }
          leader.migrationTarget = target;
          for (const member of members) {
            member.migrationPhase = "ida";
            member.migrationPurposeDone = false;
            member.migrationPhaseSince = t;
          }
          resumeMigrationParty(members, t);
          reportMigrationStatus();
          return;
        }
        leader.migrationDir = -1;
        leader.migrationLeg = 0;
        leader.migrationTarget = plan.stops[0] ?? null;
      }
      for (const member of members) {
        member.migrationPhase = "volta";
        member.migrationPhaseSince = t;
        member.migrationForced = false;
      }
      resumeMigrationParty(members, t);
      reportMigrationStatus();
    };
    // Fase "destino": cumprir o motivo de verdade, juntos, e só voltar
    // quando TODOS terminaram. Quem já cumpriu espera junto dos outros.
    const maintainMigrationDestination = (
      members: Agent[], t: number, actLevel: number,
    ): boolean => {
      const purpose = members[0]!.migrationPurpose;
      // Um deles morreu no destino: luto junto ao corpo antes de
      // continuar cumprindo o motivo (mesma regra da rota).
      const mourningUntil = Math.max(0, ...members.map((m) => m.migrationStopUntil));
      if (members.some((m) => m.migrationStopReason === "morte") && t < mourningUntil) {
        for (const member of members) {
          if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
          if (member.state !== "aguardar-bando") {
            member.state = "aguardar-bando";
            member.stateUntil = t + 30;
          }
        }
        return true;
      }
      if (members.some((m) => m.migrationStopReason === "morte")) {
        for (const member of members) {
          clearMigrationStop(member);
          member.migrationPending = false;
        }
      }
      // Um deles perto da morte no destino: o grupo espera junto e ele
      // trata a causa antes de qualquer volta.
      const dying = members.find((m) => nearDeath(m));
      if (dying) {
        for (const member of members) {
          if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
          if (member === dying) {
            if (needsDrink(member) || member.thirst > 0.55) startSeekWater(member, t);
            else if (needsFood(member) || member.hunger > 0.55) startSeekFood(member, t);
            else { member.state = "descansar"; member.stateUntil = t + 16; }
          } else if (member.state !== "aguardar-bando") {
            member.state = "aguardar-bando";
            member.stateUntil = t + 30;
          }
        }
        return true;
      }
      // Hora de dormir da rotina: dormem juntos no destino e cumprem o
      // motivo ao acordar — a volta não acontece no meio da noite.
      const busyPurpose = members.some((m) => m.state === "comer" || m.state === "beber"
        || m.state === "cortejar" || m.state === "acasalar" || m.state === "cacar");
      if (actLevel < 0.3 && !busyPurpose
        && members.every((m) => m.hunger < 0.88 && m.thirst < 0.88)) {
        for (const member of members) {
          if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
          if (member.state !== "dormir") {
            member.state = "dormir";
            member.stateUntil = t + 30;
          }
        }
        return true;
      }
      const centroid = groupCentroid(members);
      for (const member of members) {
        if (member.migrationPurposeDone) continue;
        switch (purpose) {
          case "fome":
            if ((member.state === "comer" && member.hunger < 0.1)
              || member.hunger <= 0.08) member.migrationPurposeDone = true;
            break;
          case "sede":
            if ((member.state === "beber" && member.thirst < 0.08)
              || (member.sp.genome.habitat === "water" && t - member.migrationPhaseSince > 6)
              || member.thirst <= 0.05) member.migrationPurposeDone = true;
            break;
          case "reproducao":
            if (member.pregnantUntil > 0 || ageStageOf(member) !== "adulto") {
              member.migrationPurposeDone = true;
            }
            break;
          case "clima":
            if (t - member.migrationPhaseSince > 35 && Math.abs(member.bodyTemp) < 0.32) {
              member.migrationPurposeDone = true;
            }
            break;
          case "estacao":
            if (t - member.migrationPhaseSince > 50) member.migrationPurposeDone = true;
            break;
        }
      }
      if (members.every((m) => m.migrationPurposeDone)
        && !members.some((m) => m.state === "fugir")) {
        startMigrationReturn(members, t);
        return true;
      }
      for (const member of members) {
        if (isPlayerControlled(member) || migrationSurvivalState(member)) continue;
        if (member.migrationPurposeDone) {
          // Já cumpriu: espera junto, sem ir embora sozinho.
          if (member.state !== "aguardar-bando" && member.state !== "descansar"
            && member.state !== "dormir") {
            member.state = "aguardar-bando";
            member.stateUntil = t + 30;
          }
          continue;
        }
        // Necessidade urgente diferente do motivo se resolve no destino
        // mesmo (beber enquanto foi reproduzir, etc.), sem abandonar a fase.
        if (purpose !== "sede" && needsDrink(member)
          && member.state !== "buscar-agua" && member.state !== "beber") {
          startSeekWater(member, t);
          continue;
        }
        if (purpose !== "fome" && needsFood(member)
          && member.state !== "buscar-comida" && member.state !== "comer"
          && member.state !== "cacar") {
          startSeekFood(member, t);
          continue;
        }
        if (purpose === "fome") {
          if (member.state === "comer" || member.state === "cacar") continue;
          if (member.state !== "buscar-comida" || t >= member.migrationPurposeRetryAt) {
            member.migrationPurposeRetryAt = t + 22;
            // Caçador sem presa representada no destino: um morador do
            // destino (presa do cardápio, se houver) entra em cena.
            if ((member.sp.genome.diet === "carnivore"
              || member.sp.genome.diet === "omnivore")
              && !findPrey(member) && !findCarcass(member)) {
              const menuPrey = member.sp.genome.preyMenu
                .map((id) => speciesById(id))
                .find((sp) => sp && !sp.extinct && sp.stage === "multi"
                  && sp.genome.kingdom !== "planta" && sp.genome.body === body);
              const preySpecies = menuPrey ?? eligibleSpecies()
                .filter((sp) => sp.id !== member.sp.id
                  && sp.genome.size < member.sp.genome.size * 1.05
                  && sp.genome.diet !== "carnivore")
                .sort((p, q) => q.genome.size - p.genome.size)[0];
              if (preySpecies) ensureDestinationResident(preySpecies, member);
            }
            startSeekFood(member, t);
          }
        } else if (purpose === "sede") {
          if (member.state === "beber") continue;
          if (member.state !== "buscar-agua" || t >= member.migrationPurposeRetryAt) {
            member.migrationPurposeRetryAt = t + 22;
            startSeekWater(member, t);
          }
        } else if (purpose === "reproducao") {
          if (member.state === "cortejar" || member.state === "acasalar") continue;
          member.reproductiveUrge = Math.max(member.reproductiveUrge, 0.88);
          if (t < member.migrationPurposeRetryAt) {
            if (member.state !== "aguardar-bando") {
              member.state = "aguardar-bando";
              member.stateUntil = t + 30;
              member.callUntil = t + 3; // chamando parceiro no destino
            }
            continue;
          }
          member.migrationPurposeRetryAt = t + 6;
          // Parceiro do grupo ou morador do destino: busca longe,
          // porque o destino é o lugar de reprodução da espécie.
          let mate = findMate(member, t, 9999);
          if (!mate) {
            const resident = ensureDestinationResident(
              member.sp, member, member.sex === "macho" ? "fêmea" : "macho");
            if (resident) mate = findMate(member, t, 9999);
          }
          if (mate) {
            member.state = "cortejar";
            member.mate = mate;
            member.stateUntil = t + 14;
            member.callUntil = t + 4;
            mate.state = "cortejar";
            mate.mate = member;
            mate.stateUntil = t + 14;
            mate.callUntil = t + 4;
          } else {
            member.state = "aguardar-bando";
            member.stateUntil = t + 30;
            member.callUntil = t + 3;
          }
        } else {
          // Clima/estação: reside no destino, perto do grupo, até o
          // corpo ficar confortável / a estação passar.
          const dHome = dist2D(member.pos.x, member.pos.z, centroid.x, centroid.z);
          if (Math.abs(member.bodyTemp) > 0.64 && member.sp.genome.habitat !== "water") {
            member.state = "regular";
            member.stateUntil = t + 13;
          } else if (dHome > 38) {
            member.state = "vagar";
            member.target.set(centroid.x, 0, centroid.z);
          } else if (member.state !== "descansar" && member.state !== "parado") {
            member.state = rng() < 0.5 ? "descansar" : "parado";
            member.stateUntil = t + 12;
          }
        }
      }
      return true;
    };
    // A decisão do grupo em rota, chamada no think de qualquer membro:
    // devolve true quando a rota/parada manda no comportamento dele
    // (nada de parar à toa por vontade individual no meio do caminho).
    const evaluateMigrationParty = (a: Agent, t: number, actLevel: number): boolean => {
      if (a.migrationPartyId <= 0) return false;
      const members = migrationPartyMembers(a);
      if (members.length === 0) return false;
      if (a.migrationPhase === "destino") {
        return maintainMigrationDestination(members, t, actLevel);
      }
      const reason = members.find((m) => m.migrationStopReason)?.migrationStopReason ?? null;
      if (reason) return maintainMigrationStop(members, reason, t, actLevel);
      const dying = members.find((m) => nearDeath(m));
      if (dying) { startMigrationStop(members, "morte", dying, t); return true; }
      // Paradas de comer/beber respeitam a opção da rota; morte e sono
      // param sempre. Sem a opção, só param quando a necessidade
      // virar perto da morte — nunca por um só.
      if (a.sp.genome.migration.restStops && members.every((m) => needsDrink(m))) {
        startMigrationStop(members, "agua", null, t);
        return true;
      }
      if (a.sp.genome.migration.restStops && members.every((m) => needsFood(m))) {
        startMigrationStop(members, "comida", null, t);
        return true;
      }
      if (actLevel < 0.3) {
        startMigrationStop(members, "sono", null, t);
        return true;
      }
      // Em rota e sem motivo de parada: continua viajando. Quem se
      // separou do grupo (fugiu, brigou, foi caçado) volta para a rota
      // em vez de vagar sozinho.
      if (!isPlayerControlled(a) && a.state !== "migrar" && !migrationBusyState(a)) {
        a.migrationPending = false;
        a.state = "migrar";
        a.stateUntil = t + 240;
        a.mealLabel = drawnChain(a) ? migrationLabel(a) : a.mealLabel;
      }
      return true;
    };
    const startDrawnMigration = (a: Agent, t: number): boolean => {
      const plan = a.sp.genome.migration;
      const routes = drawnRoutes(plan);
      if (!plan.origin || routes.length === 0) return false;
      if (a.migrationPhase === "fixado") { a.nextMigrationAt = t + 3600; return true; }
      const resuming = a.migrationPending && a.migrationRouteIdx >= 0
        && a.migrationPartyId > 0;
      if (a.migrationRouteIdx < 0 || a.migrationRouteIdx >= routes.length) {
        // Each individual keeps one route for life, so with several
        // routes the species spreads over all of them.
        a.migrationRouteIdx = Math.floor(Math.abs(a.phase * 7.3)) % routes.length;
      }
      const route = routes[a.migrationRouteIdx]!;
      const chain = [plan.origin, ...route.points];
      if (!resuming) {
        // A partida entra na linha pelo INÍCIO dela (a maior
        // concentração) e percorre todos os pontos desenhados, na
        // ordem, até o destino. Antes, quem estava mais perto do
        // destino do que da origem mirava direto no destino e pulava
        // a linha inteira — era isso que parecia "não seguir a rota".
        // Só quem já está colado no destino (a poucos passos dele)
        // cumpre o motivo ali mesmo, sem voltar à toa.
        const here = dirAt(a.pos.x, a.pos.z);
        const dest = route.points[route.points.length - 1]!;
        const dDest = routePointAngle(here, dest);
        a.migrationDir = 1;
        a.migrationPhase = "ida";
        if (dDest < 0.035) {
          a.migrationWaypoint = chain.length - 1;
          a.migrationTarget = null;
          const members = beginMigrationParty(a, t, t + 240);
          finishMigrationArrival(members, t, !route.roundTrip);
          return true;
        }
        a.migrationWaypoint = 0;
      }
      a.migrationTarget = null;
      a.mealLabel = migrationLabel(a);
      // Parte o grupo inteiro na mesma linha/ponto/direção: bando
      // sociável junto, pouco sociável sozinho. Bandos diferentes
      // podem seguir rotas diferentes da espécie.
      beginMigrationParty(a, t, t + 240);
      reportMigrationStatus();
      return true;
    };
    const startMigration = (a: Agent, t: number): boolean => {
      if (!hasMigrationRoute(a.sp.genome.migration)) return false;
      a.migrationPurpose = a.sp.genome.migration.trigger;
      if (a.migrationPhase !== "volta") a.migrationPhase = "ida";
      // A route drawn on the globe takes precedence over the legacy
      // zone-list route.
      if (drawnRoutes(a.sp.genome.migration).length > 0 && a.sp.genome.migration.origin) {
        return startDrawnMigration(a, t);
      }
      // Rota antiga por zonas: o destino é a última zona da lista; a
      // volta, depois do motivo cumprido, é para a primeira.
      const plan = a.sp.genome.migration;
      const destZone = plan.stops[plan.stops.length - 1]!;
      a.migrationDir = 1;
      a.migrationLeg = plan.stops.length - 1;
      a.migrationTarget = destZone;
      a.mealLabel = `rumo à ${ZONE_LABEL[destZone].toLowerCase()} para ${migrationPurposePhrase(a.migrationPurpose)}`;
      const members = beginMigrationParty(a, t, t + 240);
      if (zoneAt(a.pos.x, a.pos.z) === destZone) {
        finishMigrationArrival(members, t, false);
      } else {
        reportMigrationStatus();
      }
      return true;
    };
    const migrationHeadingPoint = (a: Agent): { x: number; z: number } => {
      const target = a.migrationTarget ?? "meio";
      const targetCoord = locked
        ? (target === "quente" ? -0.72 : target === "fria" ? 0.72 : 0)
        : (target === "quente" ? -1.9 : target === "fria" ? 1.9 : 0);
      const here = climateCoord(a.pos.x, a.pos.z);
      const sign = Math.sign(targetCoord - here) || 1;
      // Numeric gradient of the climate coordinate in walking space.
      const e = 6;
      const gx = (climateCoord(a.pos.x + e, a.pos.z) - climateCoord(a.pos.x - e, a.pos.z)) / (2 * e);
      const gz = (climateCoord(a.pos.x, a.pos.z + e) - climateCoord(a.pos.x, a.pos.z - e)) / (2 * e);
      const len = Math.hypot(gx, gz);
      if (len < 0.00001) return { x: a.pos.x + 80, z: a.pos.z };
      const dx = (gx / len) * sign, dz = (gz / len) * sign;
      // O rumo da rota antiga é este gradiente; a formação do bando
      // (quem vai atrás e dos lados de quem vai na frente) é aplicada
      // no movimento, em volta do líder do grupo.
      return { x: a.pos.x + dx * 90, z: a.pos.z + dz * 90 };
    };

    // ---- Reproduction ----------------------------------------------------
    // Adults court a mate of their own species first — but species of the
    // SAME FAMILY can also cross: shared ancestor, or similar
    // characteristics living in the same environment (see
    // crossCompatibility in sim.ts). A compatible family species nearby
    // is sometimes chosen even when an own-species mate exists, and is
    // the mate when none of its own kind is around. The hybrid filhote
    // is born with a blended body; whether repeated crossing eventually
    // creates a new hybrid species or unites the two is decided in
    // geological time by the population engine.
    const crossCompatCache = new Map<string, { at: number; compatible: boolean; score: number }>();
    const crossCompatible = (a: Agent, other: Agent, t: number): { compatible: boolean; score: number } => {
      const key = a.sp.id < other.sp.id ? `${a.sp.id}:${other.sp.id}` : `${other.sp.id}:${a.sp.id}`;
      const cached = crossCompatCache.get(key);
      if (cached && t - cached.at < 20) return cached;
      const compat = crossCompatibility(a.sp, other.sp, speciesRef.current, homeZonesNow(t));
      const entry = { at: t, compatible: compat.compatible, score: compat.score };
      crossCompatCache.set(key, entry);
      return entry;
    };
    const findMate = (a: Agent, t: number, radius = 85): Agent | null => {
      let bestSame: Agent | null = null;
      let bestSameD = radius;
      let bestCross: Agent | null = null;
      let bestCrossD = Math.min(radius, 78 + Math.max(0, radius - 85));
      let bestCrossScore = 0;
      for (const other of agents) {
        if (other === a || other.parked || other.state === "morto") continue;
        // A player-controlled animal is never courted by the AI: when
        // playing as it, reproduction starts from the Reproduzir button.
        if (isPlayerControlled(other)) continue;
        if (other.sex === a.sex || ageStageOf(other) !== "adulto") continue;
        if (other.pregnantUntil > 0 || other.sickness > 0.4) continue;
        // Quem espera junto no destino da migração também pode ser o
        // parceiro — é para isso que o grupo viajou.
        const waitingAtDestination = other.migrationPhase === "destino"
          && other.state === "aguardar-bando";
        if (other.state !== "vagar" && other.state !== "parado"
          && other.state !== "descansar" && !waitingAtDestination) continue;
        if (other.migrationPartyId > 0 && other.migrationPartyId !== a.migrationPartyId
          && other.migrationPhase !== "destino") continue;
        const d = dist2D(a.pos.x, a.pos.z, other.pos.x, other.pos.z);
        if (other.sp.id === a.sp.id && !other.hybridOf) {
          if (d < bestSameD) { bestSameD = d; bestSame = other; }
          continue;
        }
        // Another species: only family/similar species that actually
        // meet in this environment, and never one on the programmed menu.
        // The "reprodução entre espécies semelhantes" option governs
        // this: off, cross-species mating never happens; on, it may
        // happen even with "apenas espécies criadas pelo player" on —
        // but then only between species already present that the
        // player created or permitted. With that option off, any
        // compatible species may cross.
        if (!crossbreedingAllowed(worldRef.current, a.sp, other.sp)) continue;
        if (d >= bestCrossD) continue;
        if (a.sp.genome.preyMenu.includes(other.sp.id)
          || other.sp.genome.preyMenu.includes(a.sp.id)) continue;
        const compat = crossCompatible(a, other, t);
        if (!compat.compatible) continue;
        bestCrossD = d;
        bestCross = other;
        bestCrossScore = compat.score;
      }
      if (bestCross && !bestSame) return bestCross;
      if (bestCross && bestSame) {
        // Own species is preferred, but a compatible relative that is
        // close by sometimes wins — more often the more compatible the
        // two species are. That is how the player actually sees crosses
        // happen while walking the surface.
        const crossChance = Math.min(0.45, Math.max(0.12, (bestCrossScore - 0.45) * 0.85))
          * (bestCrossD < bestSameD ? 1.25 : 0.7);
        if (rng() < crossChance) return bestCross;
      }
      return bestSame;
    };
    const giveBirth = (mother: Agent, t: number): boolean => {
      // The newborn takes over a parked/far pool slot beside its mother
      // and grows up there; litter size is capped by the pool.
      const father = mother.pregnantFather;
      const fatherAgent = mother.pregnantFatherAgent;
      const cross = father != null && father.id !== mother.sp.id;
      const litter = Math.max(1, Math.round(mother.sp.genome.life.fertility * 2.4));
      let born = 0;
      for (let i = 0; i < litter; i++) {
        const slot = agents.find((o) => o !== mother && o !== lifeAgent && o !== tappedAgent
          && o.state !== "brigar" && o.state !== "defender"
          && o.state !== "acasalar" && o.state !== "cortejar"
          && (o.parked || (o.state !== "morto" && o.pos.distanceTo(camera.position) > 118)));
        if (!slot) break;
        if (cross && father) {
          // Hybrid filhote: a blended body — intermediate proportions and
          // colour, a mosaic of both parents' assets. It keeps the
          // mother's species id for tapping/region purposes, but its
          // model and name say what it is: mother × father.
          const hybridSpecies: SpeciesData = {
            ...mother.sp,
            name: `${mother.sp.name} × ${father.name}`,
            genome: blendGenomes(mother.sp.genome, father.genome, rng, 0.5),
          };
          replaceRig(slot, hybridSpecies);
        } else if (slot.sp.id !== mother.sp.id || slot.hybridOf) {
          replaceRig(slot, mother.sp);
        }
        slot.parked = false;
        slot.rig.group.visible = true;
        slot.pos.set(
          mother.pos.x + (rng() - 0.5) * 4,
          mother.pos.y,
          mother.pos.z + (rng() - 0.5) * 4,
        );
        resetNeeds(slot);
        // Filhote de espécie sociável nasce dentro do bando da mãe;
        // de espécie solitária, nasce só com a mãe e depois se espaça.
        if (isHerdSpecies(mother.sp.genome)) {
          if (mother.herdId <= 0) { mother.herdId = nextHerdId++; mother.herdSlot = 0; }
          slot.herdId = mother.herdId;
          slot.herdSlot = Math.max(0, ...agents
            .filter((o) => o !== slot && o.herdId === mother.herdId && o.sp.id === mother.sp.id)
            .map((o) => o.herdSlot)) + 1;
        }
        if (cross && father) slot.hybridOf = [mother.sp.name, father.name];
        slot.ageSec = 0;
        syncRigAge(slot, true); // born with the filhote model, not a shrunken adult
        slot.mother = mother;
        slot.hunger = 0.35;
        slot.thirst = slot.sp.genome.habitat === "water" ? 0 : 0.25;
        slot.state = "cuidar";
        slot.stateUntil = t + 20;
        born++;
      }
      if (born === 0) return false;
      mother.pregnantUntil = 0;
      mother.pregnantFather = null;
      mother.pregnantFatherAgent = null;
      mother.reproductiveUrge = 0;
      mother.reproCooldownUntil = t + 70;
      mother.state = "cuidar";
      mother.stateUntil = t + 18;
      mother.callUntil = t + 3;
      if (!mother.nest) mother.nest = { x: mother.pos.x, z: mother.pos.z };
      spawnParticles(new THREE.Vector3(mother.pos.x, mother.pos.y + 1, mother.pos.z), 0xffb7d5, 8, 1, 0.8);
      if (mother === lifeAgent || fatherAgent === lifeAgent) {
        cbRef.current.onLifeEvent?.(
          `Nasceram ${born} ${born === 1 ? "filhote" : "filhotes"}${cross && father ? ` híbridos de ${mother.sp.name} × ${father.name}` : ` de ${mother.sp.name}`}! ${mother === lifeAgent ? "Cuide deles — eles seguem você." : "Sua parceira deu à luz perto de você."}`,
        );
      }
      return true;
    };

    // Same-species rivalry: two adults of the same sex (or a very
    // aggressive individual) meeting near food/mates/territory square
    // up and fight — display, lunges, kicks — until one submits and
    // flees. Nobody fights hungry, sick, exhausted or a filhote.
    const maybeStartFight = (a: Agent, t: number): boolean => {
      const g = a.sp.genome;
      if (ageStageOf(a) !== "adulto" || t < a.fightCooldownUntil) return false;
      if (a.hunger > 0.62 || a.thirst > 0.62 || a.sickness > 0.3 || a.stamina < 0.35) return false;
      const motivated = a.reproductiveUrge > 0.42 || g.aggression > 0.6 || a.hunger > 0.44;
      if (!motivated) return false;
      let rival: Agent | null = null;
      let bestD = 27;
      for (const other of agents) {
        if (other === a || other.parked || other.sp.id !== a.sp.id) continue;
        if (isPlayerControlled(other)) continue; // the player picks its own fights (Brigar)
        if (ageStageOf(other) !== "adulto" || t < other.fightCooldownUntil) continue;
        if (other.sex !== a.sex && g.aggression < 0.68) continue; // rivals are usually same-sex
        if (other.state !== "vagar" && other.state !== "parado" && other.state !== "descansar"
          && other.state !== "comer") continue;
        if (other.pregnantUntil > 0 || other.sickness > 0.35 || other.stamina < 0.3) continue;
        const d = dist2D(a.pos.x, a.pos.z, other.pos.x, other.pos.z);
        if (d < bestD) { bestD = d; rival = other; }
      }
      if (!rival) return false;
      if (rng() > 0.14 + g.aggression * 0.3 + (a.reproductiveUrge > 0.6 ? 0.12 : 0)) return false;
      const until = t + 7 + rng() * 6;
      for (const [me, foe] of [[a, rival], [rival, a]] as const) {
        me.state = "brigar";
        me.opponent = foe;
        me.stateUntil = until;
        me.attackAt = t + 0.8;
        me.callUntil = t + 2.5;
        me.food = null; me.foodPoint = null; me.waterPoint = null; me.mate = null;
      }
      spawnParticles(new THREE.Vector3(a.pos.x, a.pos.y + 0.3, a.pos.z), 0xcbb98a, 6, 1.1, 0.6);
      return true;
    };

    // The decision step. Order matters: flee > grupo de migração (a
    // rota só para pelos 4 motivos do grupo) > thirst/hunger
    // (whichever is more urgent) > rest > wander. A satiated
    // carnivore NEVER hunts.
    const think = (a: Agent, t: number, localHour: number) => {
      if (a.state === "morto" || a.parked) return;
      // Jogando com ele: the player is the brain. Needs, ageing,
      // pregnancy, sickness and weather still act on the body, but no
      // AI decision overrides the player's — eating, hunting, drinking,
      // courting and sleeping start from the action buttons, and the
      // joystick moves it. (Acompanhar keeps the full routine.)
      if (isPlayerControlled(a)) return;
      const g = a.sp.genome;
      syncSocialIdentity(a);
      a.biomeId = biomeAtWorld(a.pos.x, a.pos.z, groundH(a.pos.x, a.pos.z)).id;
      // Rotina: how awake this species is at this local hour. Diurno
      // sleeps at night, noturno sleeps by day, crepuscular wakes in
      // the twilights — the schedule programmed in the editor.
      const actLevel = activityLevelAt(normalizeActivitySchedule(g.activity, g.nightVision), localHour);
      const sleepyTime = actLevel < 0.3;   // fora do horário ativo: hora de dormir
      const activeTime = actLevel > 0.55;  // dentro do horário ativo
      // Weather panic (tornado/tsunami) overrides everything, even sleep.
      if (t < a.panicUntil && a.state !== "fugir") {
        a.state = "fugir";
        a.fleeFrom = null;
        a.prey = null; a.mate = null; a.opponent = null;
        return;
      }
      // Fleeing ends when the predator is far, dead, or gave up — or
      // when the weather danger has passed.
      if (a.state === "fugir") {
        const p = a.fleeFrom;
        if (t < a.panicUntil) return; // ainda fugindo do clima
        if (!p || p.state === "morto" || p.parked
          || (p.state !== "cacar" && dist2D(a.pos.x, a.pos.z, p.pos.x, p.pos.z) > 30)
          || dist2D(a.pos.x, a.pos.z, p.pos.x, p.pos.z) > 46) {
          a.state = "vagar";
          a.fleeFrom = null;
          a.panicFrom = null;
          if (a.migrationPartyId <= 0) wanderTarget(a);
        } else {
          return; // keep running
        }
      }
      // Em viagem de migração, quem manda é o grupo: só para quando
      // TODOS precisam beber, TODOS precisam comer, um morre/está
      // perto da morte ou chega a hora de dormir. Fome, sede, sono,
      // sujeira, vontade de reproduzir etc. de UM só não param a rota.
      // (Caçador colado em quem dorme continua acordando para fugir.)
      const hunterAtSleeper = a.state === "dormir" && agents.some((o) =>
        o.state === "cacar" && o.prey === a && !o.parked
        && dist2D(a.pos.x, a.pos.z, o.pos.x, o.pos.z) < 24);
      if (!hunterAtSleeper && evaluateMigrationParty(a, t, actLevel)) return;
      if (a.state === "migrar") return; // retomou a rota neste instante
      if (a.state === "dormir") {
        const hunter = agents.find((o) => o.state === "cacar" && o.prey === a && !o.parked);
        if (hunter && dist2D(a.pos.x, a.pos.z, hunter.pos.x, hunter.pos.z) < 24) {
          a.state = "fugir"; a.fleeFrom = hunter; a.thinkAt = 0;
        } else if (activeTime && a.sleepNeed < 0.5) {
          // Chegou o horário ativo dele: acorda (o noturno acorda no
          // entardecer, o diurno no amanhecer).
          a.state = "vagar";
          wanderTarget(a);
        } else if ((t > a.stateUntil && !sleepyTime) || a.sleepNeed < 0.04
          || a.hunger > 0.92 || a.thirst > 0.92) {
          a.state = "vagar";
          wanderTarget(a);
        } else {
          if (sleepyTime) a.stateUntil = Math.max(a.stateUntil, t + 16);
          return; // dormindo profundamente, fora do horário ativo
        }
      }
      const busy = a.state === "comer" || a.state === "beber" || a.state === "cacar"
        || a.state === "cortejar" || a.state === "acasalar" || a.state === "brigar"
        || a.state === "defender" || a.state === "evacuar" || a.state === "limpar"
        || a.state === "regular" || a.state === "brincar" || a.state === "explorar";
      const urgentThirst = g.habitat !== "water" && a.thirst > 0.62;
      const urgentHunger = a.hunger > (g.diet === "carnivore" ? 0.58 : 0.55);
      if (!busy) {
        // Commitment: an animal already walking to water/food finishes
        // that trip. Without it, hunger and thirst trading places
        // mid-walk flipped the icon and the target back and forth and
        // the animal never arrived anywhere — it looked satisfied
        // (icon gone/swapped) halfway to the tree. Only a truly
        // desperate other need interrupts the trip.
        const committedWater = a.state === "buscar-agua" && a.thirst > 0.45
          && !(a.hunger > 0.93 && a.thirst < 0.78);
        const committedFood = a.state === "buscar-comida" && a.hunger > 0.42
          && !(a.thirst > 0.93 && a.hunger < 0.78);
        // Se a busca local é justamente o motivo da rota, quem manda é
        // a rota: ele não resolve em casa o que a rota manda fazer no
        // destino.
        const routePurpose = hasMigrationRoute(g.migration) ? g.migration.trigger : null;
        if ((committedWater && routePurpose !== "sede")
          || (committedFood && routePurpose !== "fome")) return;
        // Fora do horário ativo, ele dorme: só fome/sede desesperadas
        // (ou um caçador/clima) tiram o animal do sono da rotina.
        if (sleepyTime && a.hunger < 0.88 && a.thirst < 0.88
          && ageStageOf(a) !== "filhote") {
          {
            a.state = "dormir";
            a.stateUntil = t + 18 + rng() * 12;
            a.food = null; a.foodPoint = null; a.waterPoint = null;
          }
          return;
        }
        // MIGRAÇÃO NATURAL PELO MOTIVO DA ROTA: apareceu a necessidade
        // programada (se reproduzir, comer, beber, clima, estação), a
        // espécie parte sozinha pela rota — antes de resolver essa
        // mesma necessidade em casa. Só uma necessidade desesperada
        // DIFERENTE do motivo se resolve antes de partir.
        if (routePurpose && a.migrationPhase === "livre"
          && ageStageOf(a) !== "filhote" && actLevel > 0.32
          && a.sickness < 0.35 && migrationNeedPresent(a, t)) {
          const desperateOther = (routePurpose !== "sede" && a.thirst > 0.92)
            || (routePurpose !== "fome" && a.hunger > 0.92);
          if (!desperateOther) {
            // Bando sociável parte junto: espera um pouco quem do bando
            // está caçando/fugindo/brigando/acasalando por perto, mas
            // não para sempre — depois da espera parte com quem está
            // pronto, e os outros seguem a mesma rota.
            let herdBusy = false;
            if (migrationPartyCapacity(g) > 1) {
              herdBusy = herdMembers(a).some((o) => o !== a
                && !isPlayerControlled(o) && o.migrationPartyId <= 0
                && migrationBusyState(o)
                && dist2D(o.pos.x, o.pos.z, a.pos.x, a.pos.z) <= 115);
            }
            if (herdBusy) {
              if (a.migrationPurposeRetryAt <= 0) a.migrationPurposeRetryAt = t;
              if (t - a.migrationPurposeRetryAt < 28) {
                a.state = "aguardar-bando";
                a.stateUntil = t + 8;
                a.callUntil = t + 2.5;
                return;
              }
            }
            a.migrationPurposeRetryAt = 0;
            a.migrationForced = false;
            if (startMigration(a, t)) return;
          }
        }
        if (urgentThirst && routePurpose !== "sede"
          && (a.thirst >= a.hunger - 0.04 || a.thirst > 0.86)) {
          if (a.state !== "buscar-agua") startSeekWater(a, t);
          return;
        }
        if (urgentHunger && routePurpose !== "fome") {
          if (a.state !== "buscar-comida") startSeekFood(a, t);
          return;
        }
        if (a.migrationPending && a.migrationPartyId > 0) {
          // Voltou a ficar livre no meio da viagem (fugiu, brigou):
          // retoma a rota do grupo em vez de vagar.
          a.migrationPending = false;
          a.state = "migrar";
          a.stateUntil = t + 240;
          return;
        }
        // Excretion: full gut/bladder seeks a spot away from food/kin.
        if (a.waste > 0.84 && g.habitat !== "water") {
          a.state = "evacuar";
          a.stateUntil = t + 9;
          const spot = findSpot(g.habitat, a.pos.x, a.pos.z, 7, 18, a.sp);
          if (spot) a.target.set(spot.x, 0, spot.z);
          return;
        }
        // Thermoregulation: overheating/freezing seeks shade, water,
        // sun, shelter or the group's warmth.
        if (Math.abs(a.bodyTemp) > 0.64 && g.habitat !== "water") {
          a.state = "regular";
          a.stateUntil = t + 13;
          return;
        }
        // Hygiene: dirty/parasite-ridden animals groom or bathe.
        if (a.hygiene < 0.3) {
          a.state = "limpar";
          a.stateUntil = t + 10;
          return;
        }
        // Sickness: rest and (if rational/social) isolate from the group.
        if (a.sickness > 0.48) {
          a.state = "descansar";
          a.stateUntil = t + 14;
          return;
        }
        // Parental care: mother stays with the young; young follow her.
        const young = agents.filter((o) => o.mother === a && !o.parked && o.state !== "morto" && ageStageOf(o) === "filhote");
        if (young.length > 0 && g.life.parentalCare > 0.18 && rng() < 0.75) {
          a.state = "cuidar";
          a.stateUntil = t + 12;
          return;
        }
        if (ageStageOf(a) === "filhote" && a.mother && !a.mother.parked && a.mother.state !== "morto") {
          a.state = "cuidar";
          a.stateUntil = t + 10;
          return;
        }
        // Rivalry: same-species adults may fight over territory,
        // food or a mate before anyone courts.
        if (actLevel > 0.35 && maybeStartFight(a, t)) return;
        // Reproduction: fed, healthy adults court a mate — of their own
        // species, or of a compatible species of the same family.
        if (actLevel > 0.35 && ageStageOf(a) === "adulto" && a.reproductiveUrge > 0.74
          && a.hunger < 0.5 && a.thirst < 0.55 && a.sickness < 0.25
          && a.pregnantUntil === 0 && t >= a.reproCooldownUntil
          // Rota de reprodução: acasala no destino, não em casa.
          && !(routePurpose === "reproducao" && a.migrationPhase === "livre")) {
          const mate = findMate(a, t);
          if (mate) {
            a.state = "cortejar";
            a.mate = mate;
            a.stateUntil = t + 11;
            a.callUntil = t + 4;
            mate.state = "cortejar";
            mate.mate = a;
            mate.stateUntil = t + 11;
            mate.callUntil = t + 4;
            return;
          }
          a.reproductiveUrge = 0.62; // no mate around: try again later
        }
        // Sleep pressure: real sleep (deitado, olhos fechados),
        // deeper and longer than a descansar pause.
        if (a.sleepNeed > 0.8 && a.hunger < 0.55 && a.thirst < 0.55) {
          a.state = "dormir";
          a.stateUntil = t + 15 + rng() * 10;
          return;
        }
        // Social need / curiosity / play — strongest in the young,
        // the social and the rational.
        if (a.socialNeed > 0.78 && isHerdSpecies(g)) {
          a.callUntil = t + 3;
          a.socialNeed = 0.35;
          wanderTarget(a); // volta para o lugar dele no bando
          a.state = "vagar";
          return;
        }
        if (actLevel > 0.4 && a.curiosity > 0.82 && (ageStageOf(a) !== "adulto" || g.reasoning >= 0.55)) {
          a.state = rng() < 0.55 ? "brincar" : "explorar";
          a.stateUntil = t + 8;
          const spot = findSpot(g.habitat, a.pos.x, a.pos.z, 6, 24, a.sp);
          if (spot) a.target.set(spot.x, 0, spot.z);
          return;
        }
        // Opportunistic nibble: a somewhat-hungry plant-eater whose
        // head is already AT a good plant just eats. If the plant is
        // merely nearby, it walks to it first (buscar-comida) — eating
        // from several metres away, without moving, is exactly what
        // looked like filling up before reaching the food.
        if ((g.diet === "herbivore" || g.diet === "omnivore") && a.hunger > 0.3 && a.state === "vagar"
          && !(routePurpose === "fome" && a.migrationPhase === "livre")) {
          const meal = findPlantFood(a, t);
          const spot = meal?.spot;
          if (meal && spot && dist2D(a.pos.x, a.pos.z, spot.x, spot.z) < 9) {
            a.food = spot;
            a.mealPart = meal.part;
            a.mealLabel = meal.label;
            if (dist2D(a.pos.x, a.pos.z, spot.x, spot.z) <= eatDist(a)) {
              a.state = "comer";
              a.stateUntil = t + 12;
            } else {
              a.state = "buscar-comida";
              a.stateUntil = t + 45;
              a.target.set(spot.x, 0, spot.z);
            }
            return;
          }
        }
        // Rest: exhausted, sleepy, or outside its active hours.
        const sleepTime = sleepyTime;
        if (a.state !== "descansar"
          && (a.stamina < 0.22 || a.sleepNeed > 0.72 || (sleepTime && a.hunger < 0.45 && a.thirst < 0.45 && rng() < 0.5))) {
          a.state = (a.sleepNeed > 0.6 || sleepTime) && a.stamina >= 0.22 ? "dormir" : "descansar";
          a.stateUntil = t + (a.state === "dormir" ? 14 + rng() * 10 : 9 + rng() * 9);
          return;
        }
        if (a.state === "descansar" && t < a.stateUntil && a.stamina < 0.92) return;
        // Idle pause holds until its time (urgent needs above already
        // had their chance to interrupt it).
        if (a.state === "parado" && t < a.stateUntil) return;
        if (a.state !== "vagar") {
          a.state = "vagar";
          wanderTarget(a);
        }
      }
    };

    // Motivo da parada da migração, em palavras: é o que a ficha e o
    // HUD mostram para o jogador entender por que o grupo parou.
    const migrationStopLabel = (a: Agent): string | null => {
      if (a.migrationPartyId <= 0 || !a.migrationStopReason) return null;
      const group = migrationPartyMembers(a).length > 1 ? "o grupo" : "ele";
      switch (a.migrationStopReason) {
        case "agua":
          return `Parada da migração: todos precisavam beber — ${group} bebe junto e retoma a rota de onde parou`;
        case "comida":
          return `Parada da migração: todos precisavam comer — ${group} come junto e retoma a rota de onde parou`;
        case "morte":
          return a.migrationStopFocus?.state === "morto"
            ? `Parada da migração: um deles morreu — ${group} parou junto dele antes de retomar a rota`
            : `Parada da migração: um deles está perto da morte — ${group} parou junto dele até ele se recuperar`;
        case "sono":
          return `Parada da migração: hora de dormir da rotina — ${group} dorme junto e retoma a rota ao acordar`;
      }
    };
    const agentStatusLabel = (a: Agent): string => {
      const stopLabel = migrationStopLabel(a);
      if (stopLabel && a.state !== "fugir" && a.state !== "defender") return stopLabel;
      switch (a.state) {
        case "buscar-comida":
          return a.sp.genome.diet === "carnivore"
            ? `Com fome, procurando ${a.mealLabel || "presas"} na região`
            : `Com fome, procurando ${a.mealLabel || "comida"} na região`;
        case "comer": return `Comendo ${a.mealLabel || "comida"}`;
        case "cacar": return `Com fome — caçando ${a.prey ? a.prey.sp.name : "uma presa"}`;
        case "buscar-agua": return "Com sede, procurando água para beber";
        case "beber": return a.waterPoint?.frozen ? "Lambendo neve e gelo para matar a sede" : "Bebendo água";
        case "fugir": return a.panicFrom
          ? `Fugindo de ${a.panicFrom.label}!`
          : `Fugindo de ${a.fleeFrom ? a.fleeFrom.sp.name : "um predador"}`;
        case "descansar": return a.sickness > 0.4 ? "Doente, descansando para se recuperar"
          : "Descansando, de barriga cheia, observando a região";
        case "dormir": return `Dormindo — rotina ${activityLabel(normalizeActivitySchedule(a.sp.genome.activity, a.sp.genome.nightVision))}`;
        case "parado": return ageStageOf(a) === "filhote"
          ? "Filhote parado, observando o mundo ao redor"
          : "Parado, observando a região e farejando o ar";
        case "acasalar": return `Acasalando com ${a.mate ? `um${a.mate.sex === "fêmea" ? "a" : ""} ${a.mate.sp.name}${a.mate.sp.id !== a.sp.id ? " (espécie da mesma família)" : ""}` : "o parceiro"}`;
        case "brigar": return `Brigando com outro ${a.opponent ? a.opponent.sp.name : "da mesma espécie"} por território, comida ou parceiro`;
        case "defender": return `Se defendendo de ${a.opponent ? a.opponent.sp.name : "um caçador"} — lutando em vez de fugir`;
        case "migrar": {
          return `${migrationPhaseLabel(a)}; em rota só para se todos precisarem beber, todos precisarem comer, um morrer/estiver perto da morte ou para dormir`;
        }
        case "aguardar-bando":
          return a.migrationPhase === "destino"
            ? `${migrationPhaseLabel(a)}${a.migrationPurposeDone ? " — ele já cumpriu, esperando os outros terminarem" : ""}`
            : "Parado junto do bando, aguardando os outros para retomar a rota juntos";
        case "cortejar": return `Cortejando ${a.mate ? `um${a.mate.sex === "fêmea" ? "a" : ""} ${a.mate.sp.name}${a.mate.sp.id !== a.sp.id ? " (espécie da mesma família)" : ""}` : "um parceiro"} para acasalar`;
        case "cuidar": return ageStageOf(a) === "filhote"
          ? (a.hybridOf
            ? `Filhote híbrido de ${a.hybridOf[0]} × ${a.hybridOf[1]}, seguindo e aprendendo com a mãe`
            : "Filhote seguindo e aprendendo com a mãe")
          : "Cuidando dos filhotes: alimentando, protegendo e ensinando";
        case "brincar": return "Brincando — treina caça, fuga e vida em grupo";
        case "explorar": return a.sp.genome.reasoning >= 0.7
          ? "Explorando e memorizando o lugar (racional)"
          : "Explorando por curiosidade";
        case "limpar": return "Se limpando: tirando sujeira e parasitas do corpo";
        case "evacuar": return "Fazendo as necessidades longe de onde come";
        case "regular": return a.bodyTemp > 0
          ? "Com calor: procurando sombra e água para se refrescar"
          : "Com frio: procurando sol, abrigo e o calor do grupo";
        case "morto": return "Morto — virou carcaça para outros animais";
        default: {
          const herdSize = isHerdSpecies(a.sp.genome) ? herdMembers(a).length : 1;
          const company = herdSize > 1
            ? `em ${a.sp.genome.habitat === "water" ? "cardume" : "bando"} de ${herdSize}`
            : isHerdSpecies(a.sp.genome)
              ? "procurando o bando dele"
              : "sozinho, espaçado dos da mesma espécie (pouco sociável)";
          return a.hunger > 0.45 ? `Vagando ${company} pela região, começando a sentir fome`
            : a.thirst > 0.45 ? `Vagando ${company} pela região, começando a sentir sede`
            : `Vagando ${company} pela região, saciado`;
        }
      }
    };

    // ---- Controls: drag to look, joystick (from React overlay) to move.
    // Land facing the NEXT region, so walking straight ahead is the
    // journey quente -> meio -> fria (or equator -> poles): the player
    // discovers the continuous world by just holding forward.
    let yaw = Math.PI, pitch = -0.05;
    if (!isMoon && locked) {
      const sign = zone === "fria" ? 1 : -1; // toward warmer from fria, toward colder otherwise
      const gx = sign * ((-dirAt(6, 0).x) - (-dirAt(-6, 0).x));
      const gz = sign * ((-dirAt(0, 6).x) - (-dirAt(0, -6).x));
      if (Math.hypot(gx, gz) > 0.0001) yaw = Math.atan2(-gx, -gz);
    } else if (!isMoon) {
      const towardPole = phi0 >= 0 ? 1 : -1;
      const fwdZ = zone === "fria" ? -towardPole : towardPole;
      yaw = fwdZ > 0 ? Math.PI : 0;
    }
    const keys = new Set<string>();

    // ---- Acompanhar / jogar com um indivíduo: commands from the HUD.
    // Acompanhar: camera glued to the animal while its own routine
    // runs (comer, caçar, beber, dormir na hora dele, cortejar, cuidar
    // dos filhotes, envelhecer). Jogar: the player drives it with the
    // joystick and the action buttons, living the same routine by
    // hand — hunger, thirst, sleep, pregnancy and death included.
    const lifeEvent = (text: string) => cbRef.current.onLifeEvent?.(text);
    const buildLifeHud = (): IndividualHud | null => {
      const a = lifeAgent;
      if (!a || !lifeMode) return null;
      const g = a.sp.genome;
      const speedKaometros = worldUnitsToKaometros(a.speedNow);
      const cruiseKao = kaometroMediumSpeed(a.rig.kaometro, a.medium).cruiseKao;
      const speedLabel = speedKaometros < 0.04 ? "parado"
        : a.medium === "fly" ? (speedKaometros > cruiseKao * 1.18 ? "voo rápido" : "voando")
        : a.medium === "swim" ? (speedKaometros > cruiseKao * 1.18 ? "nado rápido" : "nadando")
        : speedKaometros > cruiseKao * 1.18 ? "correndo" : "andando";
      return {
        mode: lifeMode,
        speciesName: a.sp.name,
        sex: a.sex,
        ageStage: ageStageOf(a),
        label: agentStatusLabel(a)
          + (a.pregnantUntil > 0 ? " · grávida, esperando filhotes" : ""),
        state: a.state,
        hunger: a.hunger,
        thirst: a.thirst,
        health: a.health,
        energy: a.stamina,
        sleepNeed: a.sleepNeed,
        reproductiveUrge: a.reproductiveUrge,
        pregnant: a.pregnantUntil > 0,
        partnerPregnant: agents.some((o) => o.pregnantFatherAgent === a && o.pregnantUntil > 0),
        dead: a.state === "morto",
        diet: g.diet,
        habitat: g.habitat,
        localHour: weatherHud.hour,
        outsideActiveHours: activityLevelAt(
          normalizeActivitySchedule(g.activity, g.nightVision), weatherHud.hour) < 0.3,
        speedKaometros,
        speedLabel,
      };
    };
    const pushLifeHud = () => cbRef.current.onIndividualHud?.(buildLifeHud());
    const releaseMate = (a: Agent) => {
      if (a.mate && (a.mate.state === "cortejar" || a.mate.state === "acasalar")) {
        a.mate.mate = null;
        a.mate.state = "vagar";
        wanderTarget(a.mate);
      }
      a.mate = null;
    };
    const enterLifeMode = (mode: IndividualMode) => {
      const a = tappedAgent ?? lifeAgent;
      if (!a || a.parked || a.state === "morto" || a.health <= 0) {
        lifeEvent("Esse indivíduo não está mais aqui — toque em outro animal para acompanhar ou jogar com ele.");
        return;
      }
      const switchingAnimal = a !== lifeAgent;
      lifeAgent = a;
      lifeMode = mode;
      tappedAgent = a;
      lifeDeathAt = 0;
      if (switchingAnimal) { jumpY = 0; jumpVel = 0; vertOffset = 0; runHeld = false; }
      followDist = THREE.MathUtils.clamp(6.5 + a.sp.genome.size * 2.4, 6, 16);
      yaw = a.heading + Math.PI; // camera behind it, looking where it looks
      pitch = -0.24;
      if (mode === "jogar" && a.state === "fugir") {
        a.state = "parado"; // quem decide fugir agora é você
        a.fleeFrom = null;
        a.panicFrom = null;
        a.stateUntil = weatherClock + 2;
      }
      lifeEvent(mode === "acompanhar"
        ? `Acompanhando ${a.sex === "fêmea" ? "uma" : "um"} ${a.sp.name} (${a.sex}, ${ageStageOf(a)}): a câmera segue a rotina dele — comer, beber, dormir no horário dele, cortejar e cuidar dos filhotes. Arraste para orbitar, joystick para aproximar/afastar.`
        : `Você é ${a.sex === "fêmea" ? "uma" : "um"} ${a.sp.name} (${a.sex}, ${ageStageOf(a)})! Joystick move, arrastar gira a câmera, e os botões comem, caçam, bebem, reproduzem e dormem. Cuide da fome, da sede e do sono dele.`);
      pushLifeHud();
    };
    const exitLifeMode = (reason?: string) => {
      if (!lifeAgent) return;
      lifeAgent = null;
      lifeMode = null;
      runHeld = false;
      cbRef.current.onIndividualHud?.(null);
      if (reason) lifeEvent(reason);
    };
    const lifeAction = (action: IndividualAction) => {
      const a = lifeAgent;
      if (!a || lifeMode !== "jogar" || a.state === "morto") return;
      const t = weatherClock;
      const g = a.sp.genome;
      switch (action) {
        case "comer": {
          if (a.hunger < 0.06) { lifeEvent("Ele já está saciado — barriga cheia."); return; }
          releaseMate(a);
          if (g.diet === "carnivore") {
            const carcass = findCarcass(a);
            if (!carcass) { lifeEvent("Nenhuma carcaça por perto para comer — use Caçar para pegar uma presa."); return; }
            a.state = "buscar-comida";
            a.carcass = carcass;
            a.food = null; a.foodPoint = null; a.prey = null;
            a.mealLabel = `carcaça de ${carcass.sp.name}`;
            a.target.set(carcass.pos.x, 0, carcass.pos.z);
            a.stateUntil = t + 45;
          } else {
            startSeekFood(a, t);
          }
          return;
        }
        case "cacar": {
          if (g.diet === "herbivore" || g.diet === "filter" || g.diet === "photosynth") {
            lifeEvent(`${a.sp.name} não caça — a dieta dele é ${g.diet === "herbivore" ? "herbívora" : g.diet === "filter" ? "filtradora" : "fotossíntese"}. Use Comer.`);
            return;
          }
          const prey = findPrey(a);
          if (!prey) { lifeEvent("Nenhuma presa ao alcance por aqui — ande pela região procurando (presas ficam perto de comida e água)."); return; }
          releaseMate(a);
          a.huntCooldownUntil = 0;
          startHunt(a, prey, t);
          lifeEvent(`Caçando ${prey.sp.name}! Corra atrás dela — encostando, ele ataca.`);
          return;
        }
        case "beber": {
          if (g.habitat === "water") { lifeEvent("Ele vive na água — já está sempre hidratado."); return; }
          if (a.thirst < 0.06) { lifeEvent("Ele não está com sede agora."); return; }
          releaseMate(a);
          startSeekWater(a, t);
          return;
        }
        case "reproduzir": {
          if (a.state === "cortejar" || a.state === "acasalar") { lifeEvent("Ele já está cortejando o parceiro…"); return; }
          if (ageStageOf(a) !== "adulto") {
            lifeEvent(ageStageOf(a) === "filhote" || ageStageOf(a) === "jovem"
              ? "Ele ainda é jovem demais para reproduzir — cresça primeiro, comendo e vivendo."
              : "Ele já está velho demais para reproduzir.");
            return;
          }
          if (a.pregnantUntil > 0) { lifeEvent("Ela já está grávida, esperando os filhotes nascerem."); return; }
          if (t < a.reproCooldownUntil) { lifeEvent("Ele ainda está se recuperando do último acasalamento — espere um pouco."); return; }
          const mate = findMate(a, t);
          if (!mate) {
            lifeEvent("Nenhum parceiro compatível por perto. Aproxime-se de outro adulto da mesma espécie — ou de uma espécie da mesma família, se a reprodução entre semelhantes estiver ligada.");
            return;
          }
          a.reproductiveUrge = Math.max(a.reproductiveUrge, 0.85);
          mate.reproductiveUrge = Math.max(mate.reproductiveUrge, 0.8);
          a.state = "cortejar"; a.mate = mate; a.stateUntil = t + 11; a.callUntil = t + 4;
          mate.state = "cortejar"; mate.mate = a; mate.stateUntil = t + 11; mate.callUntil = t + 4;
          a.food = null; a.foodPoint = null; a.waterPoint = null; a.prey = null;
          lifeEvent(`Cortejando ${mate.sex === "fêmea" ? "uma" : "um"} ${mate.sp.name}${mate.sp.id !== a.sp.id ? " (espécie da mesma família — os filhotes serão híbridos)" : ""}…`);
          return;
        }
        case "dormir": {
          releaseMate(a);
          a.state = "dormir";
          a.stateUntil = t + 99999; // dorme até você acordar
          a.food = null; a.foodPoint = null; a.waterPoint = null; a.prey = null;
          return;
        }
        case "acordar": {
          if (a.state === "dormir" || a.state === "descansar") {
            a.state = "parado";
            a.stateUntil = t + 2;
          }
          return;
        }
        case "descansar": {
          releaseMate(a);
          a.state = "descansar";
          a.stateUntil = t + 99999;
          return;
        }
        case "brigar": {
          const hunter = agents
            .filter((o) => o.state === "cacar" && o.prey === a && !o.parked)
            .sort((p, q) => dist2D(p.pos.x, p.pos.z, a.pos.x, a.pos.z) - dist2D(q.pos.x, q.pos.z, a.pos.x, a.pos.z))[0];
          if (hunter) {
            releaseMate(a);
            a.state = "defender";
            a.opponent = hunter;
            a.fleeFrom = hunter;
            a.stateUntil = t + 8;
            a.attackAt = t + 0.4;
            a.callUntil = t + 2.5;
            lifeEvent(`Virando para lutar contra ${hunter.sp.name} em vez de fugir!`);
            return;
          }
          const rival = agents
            .filter((o) => o !== a && !o.parked && o.sp.id === a.sp.id && ageStageOf(o) === "adulto"
              && o.state !== "morto" && o.state !== "acasalar" && o.state !== "cortejar"
              && dist2D(o.pos.x, o.pos.z, a.pos.x, a.pos.z) < 30)
            .sort((p, q) => dist2D(p.pos.x, p.pos.z, a.pos.x, a.pos.z) - dist2D(q.pos.x, q.pos.z, a.pos.x, a.pos.z))[0];
          if (rival && ageStageOf(a) === "adulto") {
            releaseMate(a);
            const until = t + 9;
            for (const [me, foe] of [[a, rival], [rival, a]] as const) {
              me.state = "brigar";
              me.opponent = foe;
              me.stateUntil = until;
              me.attackAt = t + 0.7;
              me.callUntil = t + 2.5;
              me.food = null; me.foodPoint = null; me.waterPoint = null; me.mate = null;
            }
            lifeEvent(`Brigando com outro ${rival.sp.name} por território! Quem cansar primeiro foge.`);
            return;
          }
          lifeEvent("Ninguém para brigar por perto — nem caçador atrás dele, nem rival da mesma espécie.");
          return;
        }
        case "chamar": {
          a.callUntil = t + 3.5;
          a.socialNeed = Math.max(0, a.socialNeed - 0.5);
          spawnParticles(new THREE.Vector3(a.pos.x, a.pos.y + a.rig.bodyHeight, a.pos.z), 0xfacc15, 5, 0.9, 0.8);
          for (const kin of agents) {
            if (kin === a || kin.parked || kin.state === "morto" || kin.sp.id !== a.sp.id) continue;
            if (isPlayerControlled(kin)) continue;
            // Só o bando responde ao chamado: parente pouco sociável
            // continua sozinho, e quem está em rota não abandona o grupo.
            if (!isHerdSpecies(a.sp.genome) || kin.herdId !== a.herdId || a.herdId <= 0) continue;
            if (kin.migrationPartyId > 0) continue;
            if ((kin.state === "vagar" || kin.state === "parado")
              && dist2D(kin.pos.x, kin.pos.z, a.pos.x, a.pos.z) < 48) {
              kin.target.set(a.pos.x, 0, a.pos.z);
              kin.state = "vagar";
              kin.callUntil = t + 2;
            }
          }
          return;
        }
      }
    };
    // Botão do player: forçar a migração de uma espécie AGORA, sem
    // esperar a necessidade aparecer. Parte o grupo (bando sociável
    // junto, pouco sociável sozinho), cumpre o motivo no destino e só
    // volta quando terminar, igual à migração natural.
    const forceSpeciesMigration = (speciesId: number) => {
      const sp = speciesById(speciesId);
      if (!sp) return;
      if (!hasMigrationRoute(sp.genome.migration)) {
        lifeEvent(`${sp.name} não tem rota de migração programada — desenhe uma no editor, categoria Rota, para poder forçar a migração.`);
        return;
      }
      const t = weatherClock;
      const inCycle = agents.filter((o) => o.sp.id === speciesId && !o.parked
        && o.state !== "morto" && o.migrationPartyId > 0);
      let candidates = agents.filter((o) => o.sp.id === speciesId && !o.parked
        && o.state !== "morto" && o.migrationPhase === "livre"
        && !isPlayerControlled(o) && ageStageOf(o) !== "filhote");
      if (candidates.length === 0 && inCycle.length === 0) {
        // Nenhum indivíduo dela representado por perto: um entra em
        // cena perto de você para partir na hora.
        const anchor = [...agents]
          .filter((o) => !o.parked && o.state !== "morto")
          .sort((p, q) => p.pos.distanceTo(camera.position)
            - q.pos.distanceTo(camera.position))[0];
        const resident = anchor ? ensureDestinationResident(sp, anchor) : null;
        if (resident) candidates = [resident];
      }
      if (candidates.length === 0) {
        lifeEvent(inCycle.length > 0
          ? `${sp.name} já está em migração: ${migrationPhaseLabel(inCycle[0]!)}.`
          : `Não consegui reunir ${sp.name} para migrar agora — tente de novo na superfície, perto da região dela.`);
        reportMigrationStatus();
        return;
      }
      let started = 0;
      while (candidates.length > 0) {
        const leader = candidates[0]!;
        // A necessidade do motivo acompanha a partida forçada, para
        // ela cumprir de verdade no destino.
        if (sp.genome.migration.trigger === "fome") {
          leader.hunger = Math.max(leader.hunger, 0.55);
        } else if (sp.genome.migration.trigger === "sede"
          && sp.genome.habitat !== "water") {
          leader.thirst = Math.max(leader.thirst, 0.55);
        } else if (sp.genome.migration.trigger === "reproducao") {
          leader.reproductiveUrge = Math.max(leader.reproductiveUrge, 0.9);
        }
        leader.migrationForced = true;
        leader.migrationPurposeRetryAt = 0;
        if (!startMigration(leader, t)) break;
        started++;
        candidates = agents.filter((o) => o.sp.id === speciesId && !o.parked
          && o.state !== "morto" && o.migrationPhase === "livre"
          && !isPlayerControlled(o) && ageStageOf(o) !== "filhote");
        if (started > 6) break;
      }
      if (started > 0) {
        lifeEvent(`Migração forçada: ${sp.name} partiu pela rota para ${migrationPurposePhrase(sp.genome.migration.trigger)} no destino — só volta quando terminar.`);
      }
      reportMigrationStatus();
    };
    const onForceMigration = (e: Event) => {
      const speciesId = (e as CustomEvent<{ speciesId: number }>).detail?.speciesId;
      if (typeof speciesId === "number") forceSpeciesMigration(speciesId);
    };
    window.addEventListener("surface-force-migration", onForceMigration);
    const onIndividualCommand = (e: Event) => {
      const d = (e as CustomEvent<{
        kind: string; action?: IndividualAction; value?: boolean;
      }>).detail;
      if (!d) return;
      if (d.kind === "acompanhar" || d.kind === "jogar") enterLifeMode(d.kind);
      else if (d.kind === "sair") exitLifeMode("Você soltou o indivíduo — ele continua a vida dele sozinho.");
      else if (d.kind === "acao" && d.action) lifeAction(d.action);
      else if (d.kind === "correr") runHeld = !!d.value;
    };
    window.addEventListener("surface-individual", onIndividualCommand);

    let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0;
    const el = renderer.domElement;
    const onDown = (e: PointerEvent) => { dragging = true; lastX = downX = contentX(e); lastY = downY = contentY(e); el.setPointerCapture(e.pointerId); };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      yaw -= (contentX(e) - lastX) * 0.0042;
      pitch = Math.max(-1.35, Math.min(1.35, pitch - (contentY(e) - lastY) * 0.0042));
      lastX = contentX(e); lastY = contentY(e);
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      if (Math.hypot(contentX(e) - downX, contentY(e) - downY) > 6) return;
      const rect = el.getBoundingClientRect();
      const pt = contentPoint(e.clientX, e.clientY, rect);
      const ndc = new THREE.Vector2((pt.x / pt.w) * 2 - 1, -(pt.y / pt.h) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObjects([...pickables, ...plantPickables], true);
      for (const hit of hits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj) {
          if (typeof obj.userData.speciesId === "number") {
            const sp = speciesById(obj!.userData.speciesId as number);
            if (sp) {
              // Tapping an individual reports ITS live state — what it is
              // doing and how hungry/thirsty it is right now — and marks
              // it as the candidate for Acompanhar/Jogar in its sheet.
              const agent = obj.userData.agent as Agent | undefined;
              if (agent && !agent.parked && agent.state !== "morto") tappedAgent = agent;
              const status: IndividualStatus | undefined = agent
                ? {
                    label: agentStatusLabel(agent)
                      + (agent.hybridOf && ageStageOf(agent) !== "filhote"
                        ? ` · híbrido de ${agent.hybridOf[0]} × ${agent.hybridOf[1]}` : "")
                      + (agent.pregnantUntil > 0
                        ? (agent.pregnantFather && agent.pregnantFather.id !== agent.sp.id
                          ? ` · grávida de um ${agent.pregnantFather.name} (cruzamento entre espécies da mesma família), esperando filhotes híbridos`
                          : " · grávida, esperando filhotes")
                        : ""),
                    hunger: agent.hunger,
                    thirst: agent.thirst,
                    health: agent.health,
                    energy: agent.stamina,
                    bodyTemp: agent.bodyTemp,
                    waste: agent.waste,
                    hygiene: agent.hygiene,
                    sex: agent.sex,
                    ageStage: ageStageOf(agent),
                    sick: agent.sickness > 0.35,
                    heartRate: agent.heartRate,
                    breathRate: agent.breathRate,
                    migratingTo: migrationStopLabel(agent)
                      ?? (agent.migrationPhase !== "livre" ? migrationPhaseLabel(agent) : null),
                    localHour: weatherHud.hour,
                    activityNow: activityLevelAt(
                      normalizeActivitySchedule(agent.sp.genome.activity, agent.sp.genome.nightVision),
                      weatherHud.hour) > 0.5
                      ? "acordado, no horário ativo dele"
                      : activityLevelAt(
                        normalizeActivitySchedule(agent.sp.genome.activity, agent.sp.genome.nightVision),
                        weatherHud.hour) < 0.3
                        ? "fora do horário ativo dele (hora de dormir)"
                        : "acordando / ficando com sono",
                    weather: weather.label,
                    bioluminescence: hasBioluminescence(agent.sp.genome)
                      ? bioluminescenceLabel(agent.sp.genome)
                      : undefined,
                  }
                : undefined;
              cbRef.current.onSelectSpecies(sp, status);
            }
            return;
          }
          obj = obj.parent;
        }
      }
    };
    const onKey = (down: boolean) => (e: KeyboardEvent) => { if (down) keys.add(e.key.toLowerCase()); else keys.delete(e.key.toLowerCase()); };
    const kd = onKey(true), ku = onKey(false);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);

    const resize = () => {
      const w = mount.clientWidth || 1, h = mount.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const clock = new THREE.Clock();
    let raf = 0;
    let genomeTimer = 0;
    let hudTimer = 0;
    let foodRegrowTimer = 0;
    let frameSeq = 0;
    // Objetos reaproveitados do loop (nada de alocar vetor/cor a cada
    // frame: num celular fraco isso vira coleta de lixo e tranco).
    const sunDir = new THREE.Vector3(0, 1, 0);
    const moveDir = new THREE.Vector3();
    const moveRight = new THREE.Vector3();
    const camTarget = new THREE.Vector3();
    const camDesired = new THREE.Vector3();
    const skyColor = new THREE.Color(0x77b7e8);
    const fogObj = new THREE.FogExp2(0x77b7e8, 0.006);
    const cloudWhite = new THREE.Color(0xffffff);
    const cloudDark = new THREE.Color(0x39434f);
    const skyGrey = new THREE.Color(0x5d6a78);
    const skySunset = new THREE.Color(0xff8c4a);
    const waterBlue = new THREE.Color(0x1a6fc4);
    const waterIce = new THREE.Color(0xd9eef7);
    const underWaterColor = new THREE.Color(0x0a4a7a);
    scene.background = skyColor;

    // Aplica um nível de qualidade: resolução interna, distância de
    // chunks e alcance da câmera mudam na hora; densidade de plantas
    // vale para os chunks novos (os já carregados ficam).
    let lastTierChangeAt = -10;
    const applyQualityTier = (next: number, t: number) => {
      qualityTier = Math.max(0, Math.min(QUALITY_TIERS.length - 1, next));
      lastTierChangeAt = t;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, tier().pixelRatio));
      resize();
      camera.far = tier().far;
      camera.updateProjectionMatrix();
      updateChunks(true);
      if (appliedQualityMode === "automatica") {
        try { window.localStorage.setItem("simulador-qualidade-tier", String(qualityTier)); } catch { /* sem storage */ }
      }
      reportQuality();
    };
    reportQuality();
    // Medição de FPS para o modo Automática: janela de ~2,5s, desce
    // rápido se estiver travando, sobe devagar (2 janelas boas) para
    // não ficar oscilando. Os primeiros segundos são ignorados
    // (carregamento inicial dos chunks).
    let fpsWindowTime = 0;
    let fpsWindowFrames = 0;
    let goodWindows = 0;
    const adaptQuality = (rawDt: number, t: number) => {
      if (qualityRef.current !== appliedQualityMode) {
        appliedQualityMode = qualityRef.current;
        goodWindows = 0;
        applyQualityTier(
          appliedQualityMode === "bonita" ? 0
            : appliedQualityMode === "leve" ? 2
            : Math.max(1, Math.min(3, qualityTier === 0 ? storedAutoTier() : qualityTier)),
          t,
        );
        return;
      }
      if (appliedQualityMode !== "automatica" || t < 3.5) return;
      if (rawDt <= 0 || rawDt > 0.25) return; // troca de aba / tranco isolado
      fpsWindowTime += rawDt;
      fpsWindowFrames++;
      if (fpsWindowTime < 2.5) return;
      const fps = fpsWindowFrames / fpsWindowTime;
      fpsWindowTime = 0;
      fpsWindowFrames = 0;
      if (t - lastTierChangeAt < 4) return;
      if (fps < 17 && qualityTier < 3) {
        goodWindows = 0;
        applyQualityTier(qualityTier + 2, t);
      } else if (fps < 27 && qualityTier < 3) {
        goodWindows = 0;
        applyQualityTier(qualityTier + 1, t);
      } else if (fps > 54 && qualityTier > 0) {
        goodWindows++;
        if (goodWindows >= 2) {
          goodWindows = 0;
          applyQualityTier(qualityTier - 1, t);
        }
      } else {
        goodWindows = 0;
      }
    };

    // ---- Linha da rota visível na superfície -------------------------
    // Durante a migração, a linha desenhada no globo aparece no chão
    // (pontos + traço na cor da rota, com um anel no próximo ponto),
    // para o player conferir o grupo andando sobre ela. Só o trecho
    // perto de cada grupo é desenhado e a geometria é refeita poucas
    // vezes por segundo — custo desprezível mesmo no A21s.
    const ROUTE_LINE_MAX_PARTIES = 8;
    const ROUTE_LINE_SAMPLES = 205;
    const routeLinePos = new Float32Array(ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES * 2 * 3);
    const routeLineCol = new Float32Array(ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES * 2 * 3);
    const routeDotPos = new Float32Array(ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES * 3);
    const routeDotCol = new Float32Array(ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES * 3);
    const routeLineGeo = new THREE.BufferGeometry();
    routeLineGeo.setAttribute("position", new THREE.BufferAttribute(routeLinePos, 3));
    routeLineGeo.setAttribute("color", new THREE.BufferAttribute(routeLineCol, 3));
    const routeLine = new THREE.LineSegments(routeLineGeo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.85, depthTest: false, fog: false,
    }));
    routeLine.frustumCulled = false;
    routeLine.renderOrder = 28;
    routeLine.visible = false;
    scene.add(routeLine);
    const routeDotGeo = new THREE.BufferGeometry();
    routeDotGeo.setAttribute("position", new THREE.BufferAttribute(routeDotPos, 3));
    routeDotGeo.setAttribute("color", new THREE.BufferAttribute(routeDotCol, 3));
    const routeDots = new THREE.Points(routeDotGeo, new THREE.PointsMaterial({
      vertexColors: true, size: 5, sizeAttenuation: false,
      transparent: true, opacity: 0.95, depthTest: false, fog: false,
    }));
    routeDots.frustumCulled = false;
    routeDots.renderOrder = 29;
    routeDots.visible = false;
    scene.add(routeDots);
    const routeMarkers = Array.from({ length: ROUTE_LINE_MAX_PARTIES }, () => {
      const marker = new THREE.Mesh(
        new THREE.RingGeometry(1.15, 1.55, 28),
        new THREE.MeshBasicMaterial({
          color: 0x2dd4bf, transparent: true, opacity: 0.95,
          depthTest: false, fog: false, side: THREE.DoubleSide,
        }),
      );
      marker.rotation.x = -Math.PI / 2;
      marker.renderOrder = 30;
      marker.visible = false;
      scene.add(marker);
      return marker;
    });
    let routeLineNextAt = 0;
    const updateMigrationRouteLines = (t: number) => {
      if (t < routeLineNextAt) return;
      routeLineNextAt = t + 0.25;
      // Um líder por grupo em viagem (ida/volta, inclusive parado nos
      // 4 motivos — a linha continua lá para a retomada).
      const leaders = new Map<number, Agent>();
      for (const a of agents) {
        if (a.parked || a.state === "morto" || a.migrationPartyId <= 0) continue;
        if (a.migrationPhase !== "ida" && a.migrationPhase !== "volta") continue;
        if (!drawnChain(a)) continue;
        const current = leaders.get(a.migrationPartyId);
        if (!current || a.herdSlot < current.herdSlot) leaders.set(a.migrationPartyId, a);
      }
      const parties = [...leaders.values()]
        .sort((p, q) => dist2D(p.pos.x, p.pos.z, camera.position.x, camera.position.z)
          - dist2D(q.pos.x, q.pos.z, camera.position.x, camera.position.z))
        .slice(0, ROUTE_LINE_MAX_PARTIES);
      let segCount = 0;
      let dotCount = 0;
      parties.forEach((leader, partyIdx) => {
        const drawn = drawnChain(leader)!;
        const { chain, idx } = drawn;
        const color = new THREE.Color(ROUTE_COLORS[idx % ROUTE_COLORS.length]);
        const dirSign = leader.migrationDir;
        const nav = routeCorridorTarget(
          chain, leader.migrationWaypoint, dirSign,
          dirAt(leader.pos.x, leader.pos.z), 0.05);
        const totalArc = routeChainArcLengths(chain)[chain.length - 1] ?? 0;
        // Janela da linha em volta do grupo: mais para a frente (para
        // onde vão) do que para trás (de onde vieram).
        const arcFrom = Math.max(0, nav.arc - (dirSign === 1 ? 0.5 : 0.85));
        const arcTo = Math.min(totalArc, nav.arc + (dirSign === 1 ? 0.85 : 0.5));
        const step = Math.max(0.004, (arcTo - arcFrom) / ROUTE_LINE_SAMPLES);
        let prev: { x: number; y: number; z: number } | null = null;
        let nearX = leader.pos.x, nearZ = leader.pos.z;
        for (let arc = arcFrom; arc <= arcTo + 1e-9; arc += step) {
          const wp = walkingPointFor(routePointAtArc(chain, arc), nearX, nearZ);
          nearX = wp.x; nearZ = wp.z;
          const y = leader.sp.genome.habitat === "water"
            ? 0.32 : Math.max(groundH(wp.x, wp.z), 0) + 0.45;
          const here = { x: wp.x, y, z: wp.z };
          const nearCamera = dist2D(wp.x, wp.z, camera.position.x, camera.position.z) < 280;
          if (nearCamera && dotCount < ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES) {
            routeDotPos.set([here.x, here.y, here.z], dotCount * 3);
            routeDotCol.set([color.r, color.g, color.b], dotCount * 3);
            dotCount++;
            if (prev && segCount < ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES) {
              routeLinePos.set([prev.x, prev.y, prev.z, here.x, here.y, here.z], segCount * 6);
              routeLineCol.set(
                [color.r, color.g, color.b, color.r, color.g, color.b], segCount * 6);
              segCount++;
            }
          }
          prev = nearCamera ? here : null;
        }
        // Fora da linha (indo para o início dela, ou voltando para
        // ela depois de uma parada): um rastro pontuado liga o grupo
        // ao ponto da linha para onde ele está indo, para dar para
        // conferir a aproximação também.
        if (nav.crossTrack > 0.02) {
          const joinWp = walkingPointFor(
            leader.migrationWaypoint <= 0 && dirSign === 1
              ? chain[0]! : routePointAtArc(chain, nav.arc),
            leader.pos.x, leader.pos.z);
          const steps = 26;
          let prevJoin: { x: number; y: number; z: number } | null = null;
          for (let i = 0; i <= steps; i++) {
            const f = i / steps;
            const x = leader.pos.x + (joinWp.x - leader.pos.x) * f;
            const z = leader.pos.z + (joinWp.z - leader.pos.z) * f;
            if (dist2D(x, z, camera.position.x, camera.position.z) >= 280) { prevJoin = null; continue; }
            const y = leader.sp.genome.habitat === "water"
              ? 0.32 : Math.max(groundH(x, z), 0) + 0.45;
            const here = { x, y, z };
            if (i % 2 === 0 && dotCount < ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES) {
              routeDotPos.set([here.x, here.y, here.z], dotCount * 3);
              routeDotCol.set([color.r, color.g, color.b], dotCount * 3);
              dotCount++;
            }
            if (prevJoin && segCount < ROUTE_LINE_MAX_PARTIES * ROUTE_LINE_SAMPLES) {
              routeLinePos.set([prevJoin.x, prevJoin.y, prevJoin.z, here.x, here.y, here.z], segCount * 6);
              routeLineCol.set(
                [color.r, color.g, color.b, color.r, color.g, color.b], segCount * 6);
              segCount++;
            }
            prevJoin = here;
          }
        }
        // Anel no próximo ponto da linha que o grupo tem que alcançar.
        const marker = routeMarkers[partyIdx]!;
        const targetWp = walkingPointFor(
          chain[Math.max(0, Math.min(chain.length - 1, leader.migrationWaypoint))]!,
          leader.pos.x, leader.pos.z);
        if (dist2D(targetWp.x, targetWp.z, camera.position.x, camera.position.z) < 280) {
          marker.position.set(
            targetWp.x,
            leader.sp.genome.habitat === "water"
              ? 0.36 : Math.max(groundH(targetWp.x, targetWp.z), 0) + 0.5,
            targetWp.z,
          );
          (marker.material as THREE.MeshBasicMaterial).color.copy(color);
          const pulse = 1 + Math.sin(t * 4) * 0.16;
          marker.scale.set(pulse, pulse, 1);
          marker.visible = true;
        } else {
          marker.visible = false;
        }
      });
      for (let i = parties.length; i < routeMarkers.length; i++) {
        routeMarkers[i]!.visible = false;
      }
      routeLineGeo.setDrawRange(0, segCount * 2);
      routeDotGeo.setDrawRange(0, dotCount);
      routeLineGeo.getAttribute("position").needsUpdate = true;
      routeLineGeo.getAttribute("color").needsUpdate = true;
      routeDotGeo.getAttribute("position").needsUpdate = true;
      routeDotGeo.getAttribute("color").needsUpdate = true;
      routeLine.visible = segCount > 0;
      routeDots.visible = dotCount > 0;
    };

    const animate = () => {
      raf = requestAnimationFrame(animate);
      try {
        const rawDt = clock.getDelta();
        const dt = Math.min(0.05, rawDt);
        const t = clock.elapsedTime;
        frameSeq++;
        adaptQuality(rawDt, t);

        // --- Sun position & sky.
        let dayness: number; // 1 = full day, 0 = full night
        let sunsetAmt = 0; // terminator glow on a locked world
        let localHour = 12; // hora solar local: 6 amanhecer, 18 entardecer
        if (isMoon) {
          sunDir.set(-0.5, 0.45, -0.35).normalize();
          dayness = 1;
        } else if (locked) {
          // The sun is fixed over the hot zone; where YOU are decides
          // how high it sits. Walk from quente toward fria and it
          // sinks ahead of the terminator, sets, and leaves you in
          // the cold zone's eternal night — walk back and it rises.
          const cx = camera.position.x, cz = camera.position.z;
          const facing = -dirAtInto(cx, cz, scratchDir).x; // 1 hot centre .. -1 cold centre
          const gx = (-dirAtInto(cx + 6, cz, scratchDir).x) - (-dirAtInto(cx - 6, cz, scratchDir).x);
          const gz = (-dirAtInto(cx, cz + 6, scratchDir).x) - (-dirAtInto(cx, cz - 6, scratchDir).x);
          const glen = Math.hypot(gx, gz);
          const hx = glen > 0.0001 ? gx / glen : 1;
          const hz = glen > 0.0001 ? gz / glen : 0;
          const elevation = Math.asin(THREE.MathUtils.clamp(facing, -1, 1)) * 0.85;
          sunDir.set(
            hx * Math.cos(elevation), Math.sin(elevation), hz * Math.cos(elevation),
          ).normalize();
          dayness = THREE.MathUtils.clamp(facing * 1.6 + 0.5, 0, 1);
          localHour = (12 + (Math.acos(THREE.MathUtils.clamp(facing, -1, 1)) / Math.PI) * 12) % 24;
          sunsetAmt = THREE.MathUtils.clamp(1 - Math.abs(facing) / 0.45, 0, 1);
        } else {
          // Visual day length is decoupled from simulation age so the sun
          // never strobes: a full cycle lasts 8–240 s by rotation period.
          const cycleSecs = THREE.MathUtils.clamp(world.rotationHours * 2.5, 8, 240);
          const ang = (t / cycleSecs) * Math.PI * 2 + 1.1;
          sunDir.set(Math.cos(ang), Math.sin(ang) * 0.9 + 0.08, 0.35).normalize();
          dayness = THREE.MathUtils.clamp(sunDir.y * 2.4 + 0.35, 0, 1);
          localHour = ((6 + (ang / (Math.PI * 2)) * 24) % 24 + 24) % 24;
        }
        // --- Hora local + clima -------------------------------------
        // Local solar hour drives every species' rotina: 6h amanhecer,
        // 12h meio-dia, 18h entardecer, 0h meia-noite. On a locked
        // world the hour is a PLACE (noon in the hot zone, eternal
        // dusk at the terminator, midnight in the cold zone).
        weatherClock = t;
        if (t >= weather.until && !tornado.active && !tsunami.active) pickNaturalWeather(t);
        weather.intensity += (weather.target - weather.intensity) * Math.min(1, dt * 0.35);
        const wk = weather.kind;
        const wi = weather.intensity;
        const cloudCover = !canWeather() ? 0
          : wk === "limpo" ? wi * 0.12
          : wk === "nublado" ? 0.35 + wi * 0.5
          : wk === "vento" || wk === "ondas" ? 0.3 + wi * 0.45
          : 0.55 + wi * 0.45;
        const precip = (wk === "chuva" || wk === "neve") ? wi
          : wk === "tempestade" || wk === "tornado" ? Math.max(wi, 0.75)
          : 0;
        const windSpeed = wk === "tornado" ? 3.2
          : wk === "tempestade" ? 1.6 + wi
          : wk === "vento" ? 0.8 + wi * 1.5
          : wk === "ondas" || wk === "tsunami" ? 0.9 + wi * 0.8
          : wk === "chuva" || wk === "neve" ? 0.35 + wi * 0.5
          : 0.18;
        const waveAmp = tsunami.active ? 0.85
          : wk === "ondas" ? 0.16 + wi * 0.5
          : wk === "tempestade" || wk === "tornado" ? 0.14 + wi * 0.34
          : wk === "vento" ? 0.1 + wi * 0.22
          : 0.055;
        weatherHud.hour = localHour;
        if (!weatherHud.label) weatherHud.label = weather.label;

        // Clouds overhead, drifting with the wind, darkening in storm.
        cloudGroup.visible = cloudCover > 0.04;
        if (cloudGroup.visible) {
          cloudGroup.position.set(
            camera.position.x + Math.sin(t * 0.02 + weather.windAngle) * 12,
            camera.position.y + 52,
            camera.position.z + Math.cos(t * 0.017 + weather.windAngle) * 12,
          );
          cloudGroup.rotation.y = t * 0.004 * windSpeed;
          cloudMat.opacity = Math.min(0.82, cloudCover * 0.78);
          cloudMat.color.copy(cloudWhite)
            .lerp(cloudDark, Math.min(1, cloudCover * (wk === "tempestade" || wk === "tornado" ? 1 : 0.55)))
            .multiplyScalar(0.25 + dayness * 0.75);
          const cloudShown = tier().clouds;
          cloudGroup.children.forEach((blob, i) => { blob.visible = i < cloudShown; });
        }

        // Rain streaks / snowflakes around the camera.
        const snowing = wk === "neve" && precip > 0.03;
        const raining = precip > 0.03 && !snowing;
        rainLines.visible = raining;
        if (raining) {
          rainMat.opacity = 0.16 + precip * 0.42;
          const slantX = Math.sin(weather.windAngle) * windSpeed * 2.6;
          const slantZ = Math.cos(weather.windAngle) * windSpeed * 2.6;
          const shown = Math.floor(Math.min(RAIN_N, tier().rain) * Math.min(1, precip + 0.15));
          rainGeo.setDrawRange(0, shown * 2);
          for (let i = 0; i < shown; i++) {
            const d = rainDrops[i]!;
            d.y -= d.v * dt;
            d.x += slantX * dt;
            d.z += slantZ * dt;
            if (d.y < 0) { d.y = 42 + rng() * 6; d.x = (rng() - 0.5) * 95; d.z = (rng() - 0.5) * 95; }
            if (d.x > 52) d.x -= 104; if (d.x < -52) d.x += 104;
            if (d.z > 52) d.z -= 104; if (d.z < -52) d.z += 104;
            const o = i * 6;
            const len = 1.15;
            rainPos[o] = camera.position.x + d.x;
            rainPos[o + 1] = camera.position.y - 6 + d.y;
            rainPos[o + 2] = camera.position.z + d.z;
            rainPos[o + 3] = rainPos[o]! - slantX * 0.045 * len;
            rainPos[o + 4] = rainPos[o + 1]! + len;
            rainPos[o + 5] = rainPos[o + 2]! - slantZ * 0.045 * len;
          }
          rainGeo.getAttribute("position").needsUpdate = true;
        }
        snowPts.visible = snowing;
        if (snowing) {
          snowMat.opacity = 0.35 + precip * 0.55;
          const snowShown = Math.min(SNOW_N, tier().snow);
          snowGeo.setDrawRange(0, snowShown);
          for (let i = 0; i < snowShown; i++) {
            const f = snowFlakes[i]!;
            f.y -= f.v * dt;
            f.x += (Math.sin(t * 1.3 + f.ph) * 1.1 + Math.sin(weather.windAngle) * windSpeed) * dt;
            f.z += Math.cos(t * 1.1 + f.ph) * dt;
            if (f.y < 0) { f.y = 40 + rng() * 5; f.x = (rng() - 0.5) * 85; f.z = (rng() - 0.5) * 85; }
            if (f.x > 46) f.x -= 92; if (f.x < -46) f.x += 92;
            if (f.z > 46) f.z -= 92; if (f.z < -46) f.z += 92;
            snowPos[i * 3] = camera.position.x + f.x;
            snowPos[i * 3 + 1] = camera.position.y - 5 + f.y;
            snowPos[i * 3 + 2] = camera.position.z + f.z;
          }
          snowGeo.getAttribute("position").needsUpdate = true;
        }

        // Lightning in a tempestade: flash + bolt, animals startle.
        if ((wk === "tempestade" || wk === "tornado") && wi > 0.45 && t >= nextBoltAt) {
          nextBoltAt = t + 2.5 + rng() * 6;
          boltUntil = t + 0.16;
          const bx = camera.position.x + (rng() - 0.5) * 130;
          const bz = camera.position.z + (rng() - 0.5) * 130;
          const topY = camera.position.y + 52;
          const groundY = Math.max(groundH(bx, bz), 0);
          for (let i = 0; i < 9; i++) {
            const f = i / 8;
            boltPos[i * 3] = bx + (i === 0 || i === 8 ? 0 : (rng() - 0.5) * 7);
            boltPos[i * 3 + 1] = topY + (groundY - topY) * f;
            boltPos[i * 3 + 2] = bz + (i === 0 || i === 8 ? 0 : (rng() - 0.5) * 7);
          }
          boltGeo.getAttribute("position").needsUpdate = true;
          lightningFlash = 1;
          for (const a of agents) {
            if (!a.parked && a.state !== "morto" && a.state === "dormir"
              && dist2D(a.pos.x, a.pos.z, bx, bz) < 55 && rng() < 0.5) {
              a.state = "parado"; // acordou com o trovão
              a.stateUntil = t + 2.5;
            }
          }
        }
        const boltOn = t < boltUntil;
        bolt.visible = boltOn;
        (bolt.material as THREE.LineBasicMaterial).opacity = boltOn ? 0.95 : 0;
        lightningFlash = boltOn ? 1 : Math.max(0, lightningFlash - dt * 7);

        // Tornado: funnel wanders, spins, pulls and throws animals.
        if (tornado.active) {
          if (t > tornado.until) {
            tornado.active = false;
            tornadoGroup.visible = false;
            if (weather.kind === "tornado") setWeather("tempestade", t);
            weatherNotify("O tornado se desfez e virou só tempestade.");
          } else {
            tornado.vel.x += (rng() - 0.5) * dt * 2.2;
            tornado.vel.z += (rng() - 0.5) * dt * 2.2;
            const sp = Math.hypot(tornado.vel.x, tornado.vel.z);
            const want = 4.2 * tornado.strength;
            if (sp > 0.01) { tornado.vel.x *= want / sp; tornado.vel.z *= want / sp; }
            // Don't wander away from the player forever: curve back.
            const toCamX = camera.position.x - tornado.pos.x;
            const toCamZ = camera.position.z - tornado.pos.z;
            const camDist = Math.hypot(toCamX, toCamZ);
            if (camDist > 105) {
              tornado.vel.x += (toCamX / camDist) * dt * 3.4;
              tornado.vel.z += (toCamZ / camDist) * dt * 3.4;
            }
            tornado.pos.x += tornado.vel.x * dt;
            tornado.pos.z += tornado.vel.z * dt;
            tornado.pos.y = groundH(tornado.pos.x, tornado.pos.z);
            tornadoGroup.position.copy(tornado.pos);
            tornadoGroup.rotation.z = Math.sin(t * 0.9) * 0.05;
            tornadoGroup.rotation.x = Math.cos(t * 0.7) * 0.04;
            const outer = tornadoGroup.getObjectByName("funil-fora");
            const inner = tornadoGroup.getObjectByName("funil-dentro");
            if (outer) outer.rotation.y = t * 5.2;
            if (inner) inner.rotation.y = -t * 7.4;
            for (const bit of tornadoGroup.children) {
              if (!bit.name.startsWith("detrito-")) continue;
              const u = bit.userData as { ang: number; h: number; spin: number };
              u.ang += dt * u.spin * 2.2;
              u.h += dt * 0.14;
              if (u.h > 1) u.h = 0;
              const r = 1.1 + u.h * 6.4;
              bit.position.set(Math.cos(u.ang) * r, 0.6 + u.h * 30, Math.sin(u.ang) * r);
              bit.rotation.x = t * 6 + u.ang;
              bit.rotation.y = t * 5;
            }
            if (rng() < dt * 22) {
              spawnParticles(
                new THREE.Vector3(tornado.pos.x + (rng() - 0.5) * 7, tornado.pos.y + 0.6, tornado.pos.z + (rng() - 0.5) * 7),
                0xb09a72, 2, 2.4, 2.6,
              );
            }
            // Animals: flee from far, get pulled/thrown when caught.
            for (const a of agents) {
              if (a.parked || a.state === "morto") continue;
              const d = dist2D(a.pos.x, a.pos.z, tornado.pos.x, tornado.pos.z);
              if (d < 34 && a.sp.genome.habitat !== "water") {
                a.panicFrom = { x: tornado.pos.x, z: tornado.pos.z, label: "o tornado" };
                a.panicUntil = t + 4;
                if (a.state !== "fugir" && !isPlayerControlled(a)) {
                  a.state = "fugir";
                  a.fleeFrom = null;
                  a.prey = null; a.mate = null; a.opponent = null;
                }
              }
              if (d < 11 * tornado.strength && a.sp.genome.habitat !== "water") {
                const pull = (1 - d / (11 * tornado.strength)) * tornado.strength;
                const ang = Math.atan2(a.pos.z - tornado.pos.z, a.pos.x - tornado.pos.x) + dt * 5.5 * pull;
                const nr = Math.max(1.6, d - dt * 7 * pull);
                a.pos.x = tornado.pos.x + Math.cos(ang) * nr;
                a.pos.z = tornado.pos.z + Math.sin(ang) * nr;
                a.liftY = Math.min(13, a.liftY + dt * 17 * pull * (1.5 - Math.min(1.2, a.sp.genome.size * 0.32)));
                a.heading += dt * 7 * pull;
                a.health -= dt * 0.045 * pull * (a.sp.genome.size < 0.7 ? 1.7 : 1);
                a.stamina = Math.max(0, a.stamina - dt * 0.25 * pull);
                if (a.health <= 0) killAgent(a, t);
              }
            }
            // The funnel strips food plants it passes over.
            for (const spot of foodSpots) {
              if (dist2D(spot.x, spot.z, tornado.pos.x, tornado.pos.z) < 9) {
                spot.amount = Math.max(0.05, spot.amount - dt * 0.5);
              }
            }
          }
        }

        // Tsunami: wall approaches, coast floods, then water recedes.
        if (tsunami.active) {
          const frontSpeed = tsunami.phase === "aproximando" ? 13.5 : 5;
          if (tsunami.phase === "aproximando") {
            tsunami.dist += frontSpeed * dt;
            tsunami.surge = Math.max(-0.55, tsunami.surge - dt * 0.22); // mar recua antes
            if (tsunami.dist > -16) tsunami.phase = "inundando";
          } else if (tsunami.phase === "inundando") {
            tsunami.dist += frontSpeed * dt;
            tsunami.surge = Math.min(3.4, tsunami.surge + dt * 0.85);
            if (tsunami.dist > 55) tsunami.phase = "recuando";
          } else {
            tsunami.surge = Math.max(0, tsunami.surge - dt * 0.3);
            if (tsunami.surge <= 0.01 && t > tsunami.until - 34) {
              tsunami.active = false;
              tsunamiGroup.visible = false;
              surgeY = 0;
              if (weather.kind === "tsunami") setWeather("ondas", t);
              weatherNotify("O tsunami recuou. O mar continua agitado, com ondas fortes.");
            }
          }
          if (tsunami.active) {
            surgeY = tsunami.surge;
            const fx = camera.position.x + tsunami.dirX * tsunami.dist;
            const fz = camera.position.z + tsunami.dirZ * tsunami.dist;
            tsunamiGroup.position.set(fx, Math.max(0, surgeY) - 0.4, fz);
            tsunamiGroup.rotation.y = Math.atan2(tsunami.dirX, tsunami.dirZ);
            tsunamiGroup.visible = tsunami.phase !== "recuando" || tsunami.dist < 90;
            if (rng() < dt * 26) {
              const side = (rng() - 0.5) * 150;
              spawnParticles(new THREE.Vector3(
                fx - tsunami.dirZ * side, Math.max(0.4, surgeY + 1.2), fz + tsunami.dirX * side,
              ), 0xeaf7ff, 2, 1.6, 1.8);
            }
            // Land animals run from the water toward high ground;
            // whoever the flood catches swims, struggles and tires.
            for (const a of agents) {
              if (a.parked || a.state === "morto") continue;
              const g = a.sp.genome;
              if (g.habitat === "water" || g.habitat === "air") continue;
              const ground = groundH(a.pos.x, a.pos.z);
              const along = (a.pos.x - camera.position.x) * tsunami.dirX
                + (a.pos.z - camera.position.z) * tsunami.dirZ;
              const threatened = tsunami.phase !== "recuando" && along < tsunami.dist + 42 && ground < 4.6;
              if (threatened) {
                a.panicFrom = {
                  x: a.pos.x - tsunami.dirX * 30, z: a.pos.z - tsunami.dirZ * 30,
                  label: "o tsunami",
                };
                a.panicUntil = t + 4;
                if (a.state !== "fugir" && !isPlayerControlled(a)) {
                  a.state = "fugir";
                  a.fleeFrom = null;
                  a.prey = null; a.mate = null; a.opponent = null;
                }
              }
              if (surgeY > 0.35 && ground < surgeY - 0.25 && g.habitat === "land") {
                a.liftY = Math.max(a.liftY, surgeY - ground - 0.35 + Math.sin(t * 2.6 + a.phase) * 0.22);
                a.stamina = Math.max(0, a.stamina - dt * 0.11);
                a.health -= dt * 0.016 * (a.stamina <= 0.02 ? 2.4 : 1);
                a.thirst = Math.max(0, a.thirst - dt * 0.05);
                if (a.health <= 0) killAgent(a, t);
              }
            }
          }
        } else {
          surgeY = Math.max(0, surgeY - dt * 0.4);
        }

        // Light follows the player so the open world stays lit anywhere.
        sun.position.copy(camera.position).addScaledVector(sunDir, 120);
        sun.target.position.copy(camera.position);
        sun.intensity = (0.15 + dayness * 2.9) * (1 - cloudCover * 0.68) + lightningFlash * 2.4;
        // Night (cold zone / polar night) stays dark blue, but with
        // enough ambient starlight/moonlight to actually see the
        // terrain and the creatures that live there.
        hemi.intensity = (0.34 + dayness * 0.42) * (1 - cloudCover * 0.3) + lightningFlash * 1.1;
        starBall.position.copy(camera.position).addScaledVector(sunDir, 700);
        const starMat = starPts.material as THREE.PointsMaterial;

        if (!hasAtmo) {
          skyColor.setHex(0x000208);
          scene.fog = null;
          starMat.opacity = 1;
        } else {
          skyColor.copy(nightSky).lerp(daySky, dayness)
            .lerp(skyGrey, cloudCover * 0.62 * (0.25 + dayness * 0.75));
          // Eternal sunset at the terminator of a locked world.
          if (sunsetAmt > 0) skyColor.lerp(skySunset, sunsetAmt * 0.5);
          const fogDensity = world.atmosphere === "dense" ? 0.016 : world.atmosphere === "medium" ? 0.006 : 0.0022;
          const inWater = camera.position.y < surgeY;
          fogObj.color.copy(inWater ? underWaterColor : skyColor);
          // Nos níveis leves a névoa fecha mais cedo e esconde a borda
          // onde os chunks acabam (distância de visão menor).
          // Profundezas abissais: quanto mais fundo a câmera, mais
          // escuro e fechado — é o mundo do peixe abissal.
          const abyss = inWater ? Math.min(1, Math.max(0, (-camera.position.y - 3.5) / 6)) : 0;
          if (abyss > 0) {
            fogObj.color.lerp(new THREE.Color(0x020814), abyss * 0.9);
            sun.intensity *= 1 - abyss * 0.92;
            hemi.intensity *= 1 - abyss * 0.85;
          }
          fogObj.density = inWater ? 0.028 + abyss * 0.035
            : (fogDensity * (1.2 - dayness * 0.4) + precip * 0.011 + cloudCover * 0.0035) * tier().fogMul;
          scene.fog = fogObj;
          starMat.opacity = (1 - dayness * 0.92) * (1 - cloudCover * 0.92);
          renderer.toneMappingExposure = 1.1;
        }
        if (waterMesh && waterMat) {
          waterMesh.position.y = surgeY + Math.sin(t * 0.7) * 0.04;
          waterMesh.position.x = camera.position.x;
          waterMesh.position.z = camera.position.z;
          // Ondas de verdade: the surface itself rises and falls —
          // gentle swell in good weather, big waves in wind/storm.
          // Nos níveis leves a superfície atualiza em frames alternados
          // (a onda continua a mesma, só o passo é maior).
          if (qualityTier < 2 || frameSeq % (qualityTier === 2 ? 2 : 3) === 0) {
            const posAttr = waterMesh.geometry.getAttribute("position");
            const iceNow = iceCover(tempAt(camera.position.x, camera.position.z));
            const amp = waveAmp * (1 - iceNow * 0.92);
            const wdx = Math.sin(weather.windAngle), wdz = Math.cos(weather.windAngle);
            for (let i = 0; i < posAttr.count; i++) {
              const lx = posAttr.getX(i), ly = posAttr.getY(i);
              const wx = camera.position.x + lx, wz = camera.position.z - ly;
              const along = wx * wdx + wz * wdz;
              const across = wx * wdz - wz * wdx;
              posAttr.setZ(i,
                Math.sin(along * 0.32 - t * (1.5 + windSpeed * 0.9)) * amp
                + Math.sin(across * 0.21 + along * 0.13 - t * 1.1) * amp * 0.55
                + Math.sin((wx + wz) * 0.55 - t * 2.3) * amp * 0.22);
            }
            posAttr.needsUpdate = true;
          }
          // Shore foam where waves break near the player.
          if (waveAmp > 0.2 && rng() < dt * 7) {
            const ang = rng() * Math.PI * 2, r = 9 + rng() * 30;
            const sx = camera.position.x + Math.sin(ang) * r;
            const sz = camera.position.z + Math.cos(ang) * r;
            const gh = groundH(sx, sz);
            if (gh > -1.5 && gh < 0.7) spawnRipple(sx, sz);
          }
          // Open water here, ice sheet there — by local temperature.
          const ice = iceCover(tempAt(camera.position.x, camera.position.z));
          waterMat.color.copy(waterBlue).lerp(waterIce, ice);
          waterMat.opacity = 0.66 + ice * 0.34;
          waterMat.roughness = 0.15 + ice * 0.7;
        }

        // --- Player movement. Spectator: fly, walk, swim — one free
        // camera. Acompanhar: camera glued behind the animal while it
        // lives its routine (joystick zooms/orbits). Jogar: joystick
        // drives the animal itself, camera follows behind it.
        const move = moveRef.current;
        let fwd = move.y, strafe = move.x, vert = move.vert;
        if (keys.has("w") || keys.has("arrowup")) fwd += 1;
        if (keys.has("s") || keys.has("arrowdown")) fwd -= 1;
        if (keys.has("a") || keys.has("arrowleft")) strafe -= 1;
        if (keys.has("d") || keys.has("arrowright")) strafe += 1;
        if (keys.has(" ")) vert += 1;
        if (lifeMode === "jogar") {
          if (keys.has("c")) vert -= 1; // descer (voo/nado); Shift é correr
        } else if (keys.has("shift")) vert -= 1;
        const lifeFwd = THREE.MathUtils.clamp(fwd, -1, 1);
        const lifeStrafe = THREE.MathUtils.clamp(strafe, -1, 1);
        const lifeVert = THREE.MathUtils.clamp(vert, -1, 1);
        const lifeRun = runHeld || keys.has("shift");
        // Vertical life controls: jump on land, altitude in the air,
        // depth in the water, deitar with the down button on land.
        if (lifeAgent && lifeMode === "jogar" && lifeAgent.state !== "morto") {
          const hab = lifeAgent.sp.genome.habitat;
          if (hab === "air") vertOffset = THREE.MathUtils.clamp(vertOffset + lifeVert * dt * 8, -7, 20);
          else if (hab === "water") vertOffset = THREE.MathUtils.clamp(vertOffset + lifeVert * dt * 3.5, -5, 0.35);
          else if (lifeVert > 0.5 && jumpY <= 0.01 && lifeAgent.state !== "dormir") jumpVel = 7.6;
          else if (lifeVert < -0.5 && lifeAgent.state !== "dormir" && lifeAgent.state !== "descansar"
            && lifeAgent.state !== "acasalar") lifeAction("descansar");
        }
        if (jumpY > 0 || jumpVel > 0) {
          jumpY += jumpVel * dt;
          jumpVel -= 24 * dt;
          if (jumpY <= 0) { jumpY = 0; jumpVel = 0; }
        }
        const dir = moveDir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
        if (lifeAgent && lifeMode) {
          if (lifeMode === "acompanhar") {
            followDist = THREE.MathUtils.clamp(followDist - (lifeFwd + lifeVert) * dt * 15, 3.5, 30);
            yaw -= lifeStrafe * dt * 1.7;
          }
          if (keys.has("q")) followDist = THREE.MathUtils.clamp(followDist + dt * 14, 3.5, 30);
          if (keys.has("e")) followDist = THREE.MathUtils.clamp(followDist - dt * 14, 3.5, 30);
          const a = lifeAgent;
          const target = camTarget.set(
            a.pos.x, a.pos.y + a.rig.bodyHeight * 0.72 + jumpY, a.pos.z);
          const desired = camDesired.copy(target).addScaledVector(dir, -followDist);
          desired.y = Math.max(desired.y, groundH(desired.x, desired.z) + 0.55);
          // A câmera acompanha mais firme quanto mais rápido o bicho
          // vai (kaometros/s), senão espécie rápida foge do quadro.
          const followRate = 7 + Math.min(7, worldUnitsToKaometros(a.speedNow) * 1.6);
          const k = camera.position.distanceTo(desired) > 60 ? 1 : 1 - Math.exp(-dt * followRate);
          camera.position.lerp(desired, k);
          camera.lookAt(target);
        } else {
          const speed = (keys.has("control") ? 26 : 11) * dt;
          const right = moveRight.set(Math.cos(yaw), 0, -Math.sin(yaw));
          camera.position.addScaledVector(dir, fwd * speed);
          camera.position.addScaledVector(right, strafe * speed);
          camera.position.y += vert * speed;
          const floorY = groundH(camera.position.x, camera.position.z) + 0.5;
          if (camera.position.y < floorY) camera.position.y = floorY;
          // OPEN WORLD: no edge clamp — the player can walk forever.
          // Chunks load/unload procedurally around the new position.
          camera.position.y = Math.min(camera.position.y, floorY + 140);
          camera.lookAt(camTarget.copy(camera.position).add(dir));
        }
        updateChunks();
        processChunkQueue();

        // Followed/controlled individual: stream its HUD, mark it with
        // a ring, and let go a few seconds after it dies (the carcass
        // stays for scavengers; the player picks another life).
        {
          const marked = lifeAgent ?? tappedAgent;
          if (marked && !marked.parked && marked.state !== "morto") {
            const s = (0.95 + marked.sp.genome.size * 0.8) * (1 + Math.sin(t * 3.2) * 0.06);
            lifeRing.scale.set(s, s, 1);
            lifeRing.position.set(
              marked.pos.x,
              (marked.sp.genome.habitat === "water" ? 0.12 : marked.pos.y + 0.09),
              marked.pos.z,
            );
            (lifeRing.material as THREE.MeshBasicMaterial).color.setHex(
              lifeMode === "jogar" ? 0xffb454 : 0x2dd4bf);
            lifeRing.visible = true;
          } else {
            lifeRing.visible = false;
          }
          if (lifeAgent && lifeMode) {
            if (lifeAgent.parked) {
              exitLifeMode("O indivíduo se perdeu de vista — toque em outro animal para continuar.");
            } else if (lifeAgent.state === "morto") {
              if (!lifeDeathAt) {
                lifeDeathAt = t;
                lifeEvent(`Seu ${lifeAgent.sp.name} morreu. O corpo vira carcaça e alimenta outros animais — toque em outro indivíduo para viver outra vida.`);
                pushLifeHud();
              } else if (t - lifeDeathAt > 7) {
                exitLifeMode();
              }
            } else {
              lifeHudAt += dt;
              if (lifeHudAt > 0.4) { lifeHudAt = 0; pushLifeHud(); }
            }
          }
        }

        // HUD follows the player across regions.
        hudTimer += dt;
        if (hudTimer > 0.8) {
          hudTimer = 0;
          reportSiteInfo(camera.position.x, camera.position.z);
          reportMigrationStatus();
        }

        // --- Live within-species evolution: if a mutation fixed while
        // walking, rebuild that animal in place with its new genome
        // (same position/heading — the same individual, changed).
        genomeTimer += dt;
        if (genomeTimer > 1.5) {
          genomeTimer = 0;
          // A plant species evolved (or mutated) while walking: the
          // vegetation chunks rebuild gradually through the chunk
          // queue (one at a time) so the new trees appear around the
          // player without freezing the game refazendo tudo de uma vez.
          const sig = plantSignature();
          if (sig !== lastPlantSig) {
            lastPlantSig = sig;
            markChunksStale();
            updateChunks(true);
          }
          const homeZones = homeZonesCached();
          let reassignments = 0;
          for (const a of agents) {
            const cur = speciesById(a.sp.id);
            if (cur && !cur.extinct && !a.hybridOf) {
              a.sp = cur;
              if (genomeJson.get(cur.id) !== cur.genome) replaceRig(a, cur, a.rigAge);
            }
            // Regional turnover: an individual whose species does not
            // belong to the region the player has walked into (or that
            // went extinct) is replaced by a species of THIS region,
            // respawning out at the edge of view. A few per second, so
            // crossing a border gradually swaps the fauna instead of
            // popping it all at once — and deep in the cold zone you
            // only meet cold-zone creatures.
            const belongsHere = cur && !cur.extinct
              && speciesWeight(cur, camera.position.x, camera.position.z, homeZones) > 0.04;
            // The followed/controlled (or just tapped) individual is
            // never region-swapped: crossing into another climate with
            // it is the whole point of living its life.
            // Quem está no ciclo da migração (indo, no destino
            // cumprindo o motivo ou voltando) nunca é trocado de
            // região no meio da rota.
            if (!belongsHere && reassignments < 2 && a !== lifeAgent && a !== tappedAgent
              && a.migrationPartyId <= 0) {
              reassignments++;
              respawnAgent(a, camera.position.x, camera.position.z);
            }
          }
          // Microbes left far behind are recycled ahead of the player,
          // and only show where there is actually water.
          for (const m of microbes) {
            if (m.position.distanceTo(camera.position) > RECYCLE_DIST) {
              const nx = camera.position.x + (rng() - 0.5) * 70;
              const nz = camera.position.z + (rng() - 0.5) * 70;
              m.position.set(nx, Math.min(-0.5, groundH(nx, nz) + 1), nz);
            }
            m.visible = isMoon || groundH(m.position.x, m.position.z) < -0.8;
          }
        }

        // --- Creature routines: hunger, thirst, hunting, fleeing, rest.
        foodRegrowTimer += dt;
        if (foodRegrowTimer > 0.5) {
          foodRegrowTimer = 0;
          for (const spot of foodSpots) {
            // Chuva faz a planta rebrotar bem mais rápido.
            if (spot.amount < 1) spot.amount = Math.min(1, spot.amount + 0.004 * (1 + precip * 5));
          }
        }
        for (const a of agents) {
          let g = a.sp.genome;
          // Recycle animals left far behind to new ground ahead of the
          // player, so the open world always has life around without
          // populating it all at once — but ONLY onto a spot that fits
          // the animal's medium and home region, or park hidden.
          if (a.parked) {
            if (t > a.retryAt) {
              a.retryAt = t + 2.5;
              respawnAgent(a, camera.position.x, camera.position.z, 25, 70);
            }
            if (a.parked) continue;
          } else if (a.pos.distanceTo(camera.position) > RECYCLE_DIST && a.state !== "morto"
            && a !== lifeAgent && a !== tappedAgent
            // Em migração, longe do jogador continua a rota de verdade:
            // chega, cumpre o motivo e volta, mesmo sem ninguém olhando.
            && a.migrationPartyId <= 0) {
            if (!respawnAgent(a, camera.position.x, camera.position.z, 30, 75)) {
              a.retryAt = t + 2.5;
              continue;
            }
            g = a.sp.genome; // species may have changed with the region
          }
          // Ritmo por distância: quem está longe atualiza a rotina e a
          // animação em passos acumulados (10-20x/s) em vez de todo
          // frame — a vida dele continua igual, só o passo é maior.
          // O indivíduo acompanhado/controlado e quem está perto
          // atualizam todo frame, lisos.
          const camDistA = Math.hypot(a.pos.x - camera.position.x, a.pos.z - camera.position.z);
          const hideDetails = camDistA > 46 && a !== lifeAgent;
          if (hideDetails !== a.detailsHidden) {
            a.detailsHidden = hideDetails;
            for (const mesh of a.detailMeshes) mesh.visible = !hideDetails;
          }
          const updateInterval = (a === lifeAgent || a === tappedAgent || camDistA < 38)
            ? 0
            : camDistA < 78
              ? (qualityTier >= 2 ? 0.05 : 0.034)
              : (qualityTier >= 2 ? 0.1 : 0.055);
          a.updateAcc += dt;
          if (a.updateAcc < updateInterval) continue;
          const agentDt = Math.min(0.12, a.updateAcc);
          a.updateAcc = 0;
          const ageFracNow = a.ageSec / Math.max(1, lifespanSec(a));
          const actNow = activityLevelAt(normalizeActivitySchedule(g.activity, g.nightVision), localHour);
          // Velocidade em kaometros: o meio atual decide o perfil
          // (andar/correr, nadar, voar) e a ficha da espécie promete
          // exatamente estes kaometros/s. Quem o jogador controla não
          // é freado pelo horário de rotina — a rotina manda no sono,
          // não na perna de quem está jogando.
          let groundHere = groundH(a.pos.x, a.pos.z);
          const mediumNow: KaometroMedium = g.habitat === "water" ? "swim"
            : g.habitat === "air"
              ? (a.state === "descansar" || a.state === "dormir" || a.state === "parado" || a.state === "morto" ? "land" : "fly")
            : g.habitat === "amphibious" && groundHere < -0.62 ? "swim"
            : "land";
          a.medium = mediumNow;
          const mediumSpeed = kaometroMediumSpeed(a.rig.kaometro, mediumNow);
          const sprintMultiplier = mediumSpeed.sprintMultiplier;
          const baseSpeed = mediumSpeed.cruiseKao * KAOMETRO_WORLD_UNITS * a.speedMul
            * (ageFracNow < 0.15 ? 0.72 : ageFracNow > 0.8 ? 0.74 : 1)
            * (1 - a.sickness * 0.38)
            * (isPlayerControlled(a) || a.state === "fugir" || a.state === "cacar" || a.state === "migrar"
              ? 1 : 0.82 + actNow * 0.28)
            * (precip > 0.4 && mediumNow === "land" ? 0.88 : 1);
          const reach = 1.3 + g.size * 0.9;

          // ---- Needs grow with time, heat and effort.
          if (a.state !== "morto") {
            const activity = a.state === "cacar" || a.state === "fugir"
              || a.state === "brigar" || a.state === "defender" ? 1.7
              : a.state === "migrar" ? 1.45
              : a.state === "buscar-comida" || a.state === "buscar-agua" ? 1.15
              : a.state === "cortejar" || a.state === "acasalar" || a.state === "brincar" ? 1.05
              : a.state === "comer" || a.state === "beber" || a.state === "descansar"
                || a.state === "parado" ? 0.45
              : a.state === "dormir" ? 0.28
              : 0.85;
            const life = g.life;
            const metabolismFactor = 0.55 + life.metabolism * 0.95;
            // Ageing & growth: young grow, adults hold, old decline.
            a.ageSec += agentDt;
            const ageFrac = a.ageSec / Math.max(1, lifespanSec(a));
            // Respiration & circulation follow effort, heat, sickness
            // and metabolism — visible in the biology sheet, and panting
            // particles when overheating.
            a.breathRate = (9 + life.metabolism * 12) * (0.65 + activity * 0.55)
              + Math.max(0, a.bodyTemp) * 26 + a.sickness * 14;
            a.heartRate = (48 + life.metabolism * 42) * (0.7 + activity * 0.5)
              + Math.abs(a.bodyTemp) * 30 + a.sickness * 34
              + (a.state === "fugir" || a.state === "cortejar" || a.state === "acasalar"
                || a.state === "brigar" || a.state === "defender" ? 26 : 0);
            // Thermoregulation/homeostasis: body temperature drifts
            // toward the local climate; insulation + thermoregulation
            // resist it. Comfort centre follows cold resistance.
            {
              const temp = tempAt(a.pos.x, a.pos.z);
              const comfort = 6 + (1 - g.coldResist) * 24;
              const drift = THREE.MathUtils.clamp((temp - comfort) / 34, -1, 1);
              const resist = 1 - life.thermoregulation * 0.62;
              const shelter = a.state === "regular" || a.state === "descansar" ? 0.45 : 1;
              a.bodyTemp += (drift * resist * shelter - a.bodyTemp) * Math.min(1, agentDt / 26);
              if (a.bodyTemp > 0.72 && rng() < agentDt * 2.2) {
                spawnParticles(new THREE.Vector3(a.pos.x, a.pos.y + a.rig.bodyHeight * 0.7, a.pos.z), 0xbfe4ff, 1, 0.35, 0.5);
              }
            }
            // Excretion, hygiene, sleep, social and curiosity needs.
            a.waste = Math.min(1, a.waste + agentDt * (0.35 + (1 - a.hunger)) / (g.habitat === "water" ? 55 : 150) * metabolismFactor);
            if (g.habitat === "water") a.waste = Math.max(0, a.waste - agentDt / 30);
            a.hygiene = Math.max(0, a.hygiene - agentDt / (a.state === "limpar" ? -14 : 260));
            if (a.state === "limpar") a.hygiene = Math.min(1, a.hygiene + agentDt / 9);
            // Chuva lava o animal (e esfria o corpo); neve também esfria.
            if (precip > 0.05 && g.habitat !== "water") {
              a.hygiene = Math.min(1, a.hygiene + agentDt * precip / 26);
              a.bodyTemp = Math.max(-1, a.bodyTemp - agentDt * precip / 55);
              a.thirst = Math.max(0, a.thirst - agentDt * precip / 240); // bebe as gotas/poças
            }
            a.sleepNeed = a.state === "dormir"
              ? Math.max(0, a.sleepNeed - agentDt / 11)
              : a.state === "descansar"
              ? Math.max(0, a.sleepNeed - agentDt / 20)
              : Math.min(1, a.sleepNeed + agentDt / (actNow > 0.5 ? 165 : actNow < 0.3 ? 90 : 210));
            a.socialNeed = Math.min(1, a.socialNeed + agentDt / 210);
            a.curiosity = a.state === "brincar" || a.state === "explorar"
              ? Math.max(0, a.curiosity - agentDt / 12)
              : Math.min(1, a.curiosity + agentDt / (ageFrac < 0.3 ? 130 : 260));
            // Reproduction urge in fed healthy adults; pregnancy timer.
            if (ageStageOf(a) === "adulto" && a.pregnantUntil === 0 && t >= a.reproCooldownUntil) {
              a.reproductiveUrge = Math.min(1, a.reproductiveUrge
                + agentDt * (0.25 + life.fertility) / 95 * (a.hunger < 0.55 && a.sickness < 0.3 ? 1 : 0.25));
            }
            if (a.pregnantUntil > 0 && t >= a.pregnantUntil) {
              if (!giveBirth(a, t)) a.pregnantUntil = t + 6; // wait for a free slot
            }
            // Disease: rare onset, contagion by proximity, recovery by
            // immunity + rest. Rational sick animals isolate (think()).
            if (a.sickness <= 0 && rng() < agentDt * 0.00045 * (1.25 - life.immunity)) {
              a.sickness = 0.35 + rng() * 0.3;
            }
            if (a.sickness > 0) {
              a.sickness = Math.max(0, a.sickness
                - agentDt * (0.25 + life.immunity * 0.9 + (a.state === "descansar" ? 0.55 : 0)) / 95);
              if (rng() < agentDt * 0.012 * (1 - life.immunity * 0.5)) {
                for (const other of agents) {
                  if (other === a || other.parked || other.state === "morto" || other.sickness > 0) continue;
                  if (dist2D(other.pos.x, other.pos.z, a.pos.x, a.pos.z) < 9
                    && rng() < 0.35 * (1 - other.sp.genome.life.immunity)) {
                    other.sickness = 0.3 + rng() * 0.25;
                  }
                }
              }
            }
            // Parental feeding: a cared-for youngster near its mother
            // does not starve — she feeds and teaches it.
            if (ageStageOf(a) === "filhote" && a.mother && !a.mother.parked
              && dist2D(a.pos.x, a.pos.z, a.mother.pos.x, a.mother.pos.z) < 14) {
              const care = a.mother.sp.genome.life.parentalCare;
              a.hunger = Math.max(0.08, a.hunger - agentDt * care / 55);
              a.thirst = Math.max(0, a.thirst - agentDt * care / 80);
              a.socialNeed = Math.max(0, a.socialNeed - agentDt / 20);
            }
            // Fome e sede voltam pelo TEMPO (basal, devagar) e pela
            // DISTÂNCIA realmente percorrida em kaometros — não por um
            // relógio rápido. Antes, quem comia até ~0,14 voltava a
            // 0,55 em ~20-40 s de migração, mal tendo andado, e o bando
            // sincronizado parava para comer de novo em loop. Agora,
            // saciado perto de zero, um herbívoro típico anda da ordem
            // de 75-120 kaometros (um trecho bom da rota) antes de
            // todos precisarem comer outra vez; parado, a fome leva
            // muitos minutos para voltar.
            const kaoWalked = a.travelledKao;
            a.travelledKao = 0;
            if (g.diet === "photosynth") {
              // Sun-feeding only while actually stopped basking in the
              // comer state (icon up) — not silently while wandering.
              a.hunger = THREE.MathUtils.clamp(
                a.hunger
                - (a.state === "comer" ? agentDt * dayness / 22 : 0)
                + agentDt * (1 - dayness) / 620, 0, 1);
            } else if (a.state !== "comer") {
              const basalRate = g.diet === "herbivore" ? 1 / 520
                : g.diet === "omnivore" ? 1 / 640
                : g.diet === "carnivore" ? 1 / 900
                : 1 / 700;
              const hungerPerKao = g.diet === "herbivore" ? 0.004
                : g.diet === "omnivore" ? 0.0034
                : g.diet === "carnivore" ? 0.0026
                : 0.003;
              a.hunger = Math.min(1, a.hunger
                + (agentDt * basalRate * activity + kaoWalked * hungerPerKao)
                * metabolismFactor
                * (a.pregnantUntil > 0 ? 1.35 : 1)
                * THREE.MathUtils.clamp(1.15 - g.size * 0.1, 0.65, 1.1));
            }
            if (g.habitat === "water") {
              a.thirst = Math.max(0, a.thirst - agentDt / 20); // lives in its drink
            } else if (a.state !== "beber") {
              const temp = tempAt(a.pos.x, a.pos.z);
              const heat = temp > 32 ? 1.9 : temp > 22 ? 1.35 : temp <= 0 ? 0.5 : 1;
              const dry = a.biomeId === "deserto" ? 1.6 : a.biomeId === "savana" ? 1.25 : 1;
              const habFactor = g.habitat === "amphibious" ? 0.45 : g.habitat === "air" ? 1.1 : 1;
              a.thirst = Math.min(1, a.thirst
                + (agentDt * (1 / 650) * heat * dry * (0.6 + activity * 0.5)
                  + kaoWalked * 0.003 * (0.65 + 0.35 * heat * dry)) * habFactor);
            }
            // Stamina: sprinting (acima do cruzeiro em kaometros/s)
            // drains, everything else recovers.
            if (a.speedNow > baseSpeed * 1.32) a.stamina = Math.max(0, a.stamina - agentDt / 15);
            else a.stamina = Math.min(1, a.stamina + agentDt / (a.state === "dormir" ? 10 : a.state === "descansar" ? 16 : 42));
            // Starvation/dehydration weaken and can kill; fed and
            // hydrated, the animal recovers.
            if (a.hunger > 0.97 || a.thirst > 0.97) a.health -= agentDt / 110;
            if (a.sickness > 0.72) a.health -= agentDt * a.sickness / 150;
            if (Math.abs(a.bodyTemp) > 0.92) a.health -= agentDt / 170;
            else if (a.hunger < 0.75 && a.thirst < 0.75 && a.sickness < 0.4) a.health = Math.min(1, a.health + agentDt / 70);
            // Natural death of old age at the end of the lifespan.
            if (ageFrac > 1 && rng() < agentDt / 22) a.health = 0;
            if (a.health <= 0) killAgent(a, t);
          } else {
            // Carcass: meat is eaten away and what remains decomposes;
            // then the slot rejoins as a new individual elsewhere.
            a.carcassAmount = Math.max(0, a.carcassAmount - agentDt / 260);
            if ((t > a.deadUntil || a.carcassAmount <= 0.02) && a !== lifeAgent) {
              if (!respawnAgent(a, camera.position.x, camera.position.z, 30, 80)) {
                a.retryAt = t + 2.5;
              }
              continue;
            }
          }

          if (t >= a.thinkAt) {
            a.thinkAt = t + 0.35 + rng() * 0.4;
            think(a, t, localHour);
          }

          // ---- Act on the current state.
          let moveX: number | null = null;
          let moveZ: number | null = null;
          let speedFactor = 0;
          let turnRate = 2.2;
          const headPos = () => camTarget.set(
            a.pos.x + Math.sin(a.heading) * (0.8 + g.size * 0.5),
            a.pos.y + a.rig.bodyHeight * 0.55,
            a.pos.z + Math.cos(a.heading) * (0.8 + g.size * 0.5),
          );
          switch (a.state) {
            case "vagar": {
              // Player-controlled: stands still until the joystick
              // moves it (override below) — never wanders off alone.
              if (isPlayerControlled(a)) { speedFactor = 0; break; }
              moveX = a.target.x; moveZ = a.target.z; speedFactor = 0.42;
              if (dist2D(a.pos.x, a.pos.z, a.target.x, a.target.z) < 2.5) {
                // Arrived: often just stop and be idle for a while —
                // looking around, ears flicking — instead of marching
                // forever. Youngsters pause and play more. No bando,
                // quem segue só para junto quando quem vai na frente
                // também parou; senão continua acompanhando o grupo.
                const members = isHerdSpecies(g) ? herdMembers(a) : [a];
                const leader = herdLeader(members);
                const followerOfMovingLeader = leader !== null && leader !== a
                  && (leader.state === "vagar" || leader.state === "migrar"
                    || leader.state === "buscar-comida" || leader.state === "buscar-agua");
                if (!followerOfMovingLeader
                  && rng() < (ageStageOf(a) === "filhote" ? 0.35 : 0.58)) {
                  a.state = "parado";
                  a.stateUntil = t + 3.5 + rng() * 5;
                } else {
                  wanderTarget(a);
                }
              }
              break;
            }
            case "parado": {
              speedFactor = 0;
              if (t > a.stateUntil && !isPlayerControlled(a)) { a.state = "vagar"; wanderTarget(a); }
              break;
            }
            case "aguardar-bando": {
              // Parado junto do grupo na parada da migração: fica no
              // lugar dele em volta do ponto de parada (ou de quem
              // morreu/está perto da morte), sem seguir viagem sozinho.
              const focus = a.migrationStopFocus;
              const anchor = focus && !focus.parked
                ? { x: focus.pos.x, z: focus.pos.z }
                : a.migrationStopReason === "agua" || a.migrationStopReason === "comida"
                  ? groupCentroid(migrationPartyMembers(a))
                  : a.migrationStopPoint ?? { x: a.pos.x, z: a.pos.z };
              const desired = formationPoint(
                anchor.x, anchor.z, focus?.heading ?? a.heading,
                Math.max(1, a.herdSlot), Math.max(2.6, herdSpacing(g) * 0.62));
              moveX = desired.x; moveZ = desired.z;
              speedFactor = dist2D(a.pos.x, a.pos.z, desired.x, desired.z) > 2.2 ? 0.62 : 0;
              turnRate = 2.6;
              if (focus && speedFactor === 0) faceToward(a, focus.pos.x, focus.pos.z, agentDt);
              break;
            }
            case "descansar":
            case "dormir": {
              speedFactor = 0;
              // Player-controlled sleep ends only from Acordar (or a
              // thunderclap) — the routine clock shows in the HUD as
              // sleep pressure, it does not wake the player up.
              if (a.state === "dormir" && t > a.stateUntil && !isPlayerControlled(a)
                && a.migrationStopReason !== "sono"
                && activityLevelAt(normalizeActivitySchedule(g.activity, g.nightVision), localHour) >= 0.3) {
                a.state = "vagar"; wanderTarget(a);
              }
              break;
            }
            case "buscar-comida": {
              speedFactor = 0.82; turnRate = 2.6;
              // A valid target is never abandoned just because the walk
              // is long: the deadline only re-seeks when there is no
              // concrete food (migration) or the target is gone. (The
              // old 45s deadline dropped far targets mid-walk and the
              // animal filled up somewhere invisible instead.)
              const hasTarget = !!(a.carcass || a.food || a.foodPoint);
              if (t > a.stateUntil) {
                if (hasTarget) a.stateUntil = t + 25;
                else { startSeekFood(a, t); break; }
              }
              if (a.carcass) {
                if (a.carcass.state !== "morto" || a.carcass.carcassAmount < 0.05 || a.carcass.parked) {
                  a.carcass = null; startSeekFood(a, t); break;
                }
                moveX = a.carcass.pos.x; moveZ = a.carcass.pos.z;
                if (dist2D(a.pos.x, a.pos.z, moveX, moveZ) <= eatDist(a) + a.carcass.sp.genome.size * 0.4) {
                  a.state = "comer"; a.stateUntil = t + 22;
                }
              } else if (a.food) {
                if (a.food.amount < 0.14 || !foodSpots.includes(a.food)) {
                  a.food = null; startSeekFood(a, t); break;
                }
                moveX = a.food.x; moveZ = a.food.z;
                // Arrive at the plant itself: head within reach of the
                // trunk/sprout, not stopping metres short of it.
                if (dist2D(a.pos.x, a.pos.z, moveX, moveZ) <= eatDist(a)) {
                  a.state = "comer"; a.stateUntil = t + 16;
                }
              } else if (a.foodPoint) {
                moveX = a.foodPoint.x; moveZ = a.foodPoint.z;
                if (dist2D(a.pos.x, a.pos.z, moveX, moveZ) <= eatDist(a)) {
                  a.state = "comer"; a.stateUntil = t + 16;
                }
              } else {
                moveX = a.target.x; moveZ = a.target.z;
                if (dist2D(a.pos.x, a.pos.z, moveX, moveZ) < 4) startSeekFood(a, t);
              }
              break;
            }
            case "comer": {
              speedFactor = 0;
              // Still hungry when this meal runs out / times out? Go
              // straight to the next food with the icon still up —
              // never wander off half-fed looking satiated.
              const afterMeal = () => {
                a.food = null; a.foodPoint = null; a.carcass = null;
                if (a.hunger > 0.12) startSeekFood(a, t);
                else { a.state = "vagar"; wanderTarget(a); }
              };
              if (g.diet === "photosynth") {
                if (a.hunger < 0.04) { a.state = "vagar"; wanderTarget(a); }
                else if (t > a.stateUntil) a.stateUntil = t + 8; // keep basking until fed
              } else if (a.carcass && a.carcass.state !== "morto") {
                afterMeal();
              } else if (a.carcass) {
                if (dist2D(a.pos.x, a.pos.z, a.carcass.pos.x, a.carcass.pos.z) > eatDist(a) + a.carcass.sp.genome.size * 0.4 + 0.8) {
                  a.state = "buscar-comida"; a.stateUntil = t + 30; break; // not there yet: walk, don't eat air
                }
                faceToward(a, a.carcass.pos.x, a.carcass.pos.z, agentDt);
                a.hunger = Math.max(0, a.hunger - agentDt / 11);
                a.thirst = Math.max(0, a.thirst - agentDt / 110); // moisture from the meat
                a.carcass.carcassAmount = Math.max(0, a.carcass.carcassAmount - agentDt / 38);
                if (rng() < agentDt * 2.4) spawnParticles(headPos(), 0x8e2f28, 2, 0.5, 0.25);
                if (a.hunger < 0.03) { a.carcass = null; a.state = "vagar"; wanderTarget(a); }
                else if (a.carcass.carcassAmount < 0.04) afterMeal();
                else if (t > a.stateUntil) a.stateUntil = t + 10;
              } else if (a.food && !foodSpots.includes(a.food)) {
                afterMeal();
              } else if (a.food) {
                if (dist2D(a.pos.x, a.pos.z, a.food.x, a.food.z) > eatDist(a) + 0.8) {
                  a.state = "buscar-comida"; a.stateUntil = t + 30; break;
                }
                faceToward(a, a.food.x, a.food.z, agentDt);
                // The exact part matters: fruit/flowers/sap are rich
                // and juicy, leaves/shoots middling, bark/roots poor.
                const partRichness = a.mealPart === "frutos" || a.mealPart === "flores" ? 7.5
                  : a.mealPart === "seiva" || a.mealPart === "sementes" || a.mealPart === "pinhas" ? 8.5
                  : a.mealPart === "casca" || a.mealPart === "raizes" ? 15
                  : 10.5;
                a.hunger = Math.max(0, a.hunger - agentDt / partRichness);
                a.food.amount = Math.max(0, a.food.amount - agentDt / 34);
                a.thirst = Math.max(0, a.thirst - agentDt / (a.mealPart === "frutos" || a.mealPart === "flores" || a.mealPart === "seiva" ? 50 : 150));
                if (rng() < agentDt * 3) spawnParticles(headPos(),
                  a.mealPart === "frutos" ? 0xe85d75
                    : a.mealPart === "flores" ? 0xf2a7c3
                    : a.food.kind === "alga" ? 0x2e9e6b : 0x4caf50, 2, 0.8, 0.15);
                if (a.hunger < 0.04) {
                  if (g.reasoning >= 0.55) a.memoryFood = { x: a.food.x, z: a.food.z };
                  // Pollination/seed help: fruit-eaters spread the plant.
                  if (a.food.fruit) a.food.amount = Math.min(1, a.food.amount + 0.18);
                  if (a.food.speciesId != null && g.preyMenu.includes(a.food.speciesId)) {
                    a.learnedPrey.set(a.food.speciesId, Math.min(0.6, (a.learnedPrey.get(a.food.speciesId) ?? 0) + 0.08));
                  }
                  a.food = null; a.state = "vagar"; wanderTarget(a);
                }
                else if (a.food.amount < 0.1) afterMeal();
                else if (t > a.stateUntil) a.stateUntil = t + 10;
              } else if (a.foodPoint?.kind === "plancton") {
                // Filter-feeding through the VISIBLE plankton patch:
                // hunger only drops while swimming through it, never
                // on the way to a distant invisible point.
                moveX = a.foodPoint.x; moveZ = a.foodPoint.z; speedFactor = 0.34; turnRate = 1.8;
                const dPatch = dist2D(a.pos.x, a.pos.z, moveX, moveZ);
                if (dPatch < 6) {
                  a.hunger = Math.max(0, a.hunger - agentDt / 12);
                  if (rng() < agentDt * 4) spawnParticles(headPos(), 0x7ee081, 2, 1.1, 0.1);
                }
                if (a.hunger < 0.04) { a.foodPoint = null; a.state = "vagar"; wanderTarget(a); }
                else if (dPatch < 2.5) {
                  const spot = findSpot("water", a.pos.x, a.pos.z, 14, 42, a.sp);
                  if (spot) a.foodPoint = { x: spot.x, z: spot.z, kind: "plancton" };
                }
              } else if (a.foodPoint) {
                if (dist2D(a.pos.x, a.pos.z, a.foodPoint.x, a.foodPoint.z) > eatDist(a) + 0.8) {
                  a.state = "buscar-comida"; a.stateUntil = t + 30; break;
                }
                faceToward(a, a.foodPoint.x, a.foodPoint.z, agentDt);
                a.hunger = Math.max(0, a.hunger - agentDt / 13.5); // ground grazing is poorer fare
                a.thirst = Math.max(0, a.thirst - agentDt / 170);
                if (rng() < agentDt * 2.4) spawnParticles(headPos(), 0x66bb4a, 2, 0.7, 0.12);
                if (a.hunger < 0.05) { a.foodPoint = null; a.state = "vagar"; wanderTarget(a); }
                else if (t > a.stateUntil) afterMeal(); // patch grazed bare: next patch
              } else {
                afterMeal();
              }
              break;
            }
            case "buscar-agua": {
              speedFactor = 0.9; turnRate = 2.6;
              if (t > a.stateUntil) {
                if (a.waterPoint) a.stateUntil = t + 25; // keep walking to the shore
                else { startSeekWater(a, t); break; }
              }
              if (a.waterPoint) {
                moveX = a.waterPoint.x; moveZ = a.waterPoint.z;
                // Arrive AT the water's edge stand point, head over
                // the water — not stopping metres short on dry land.
                if (dist2D(a.pos.x, a.pos.z, moveX, moveZ) <= drinkDist(a)) {
                  a.state = "beber"; a.stateUntil = t + 10;
                  if (a.waterPoint.wx !== a.pos.x || a.waterPoint.wz !== a.pos.z) {
                    a.heading = Math.atan2(a.waterPoint.wx - a.pos.x, a.waterPoint.wz - a.pos.z);
                  }
                }
              } else {
                moveX = a.target.x; moveZ = a.target.z;
                if (dist2D(a.pos.x, a.pos.z, moveX, moveZ) < 4) startSeekWater(a, t);
              }
              break;
            }
            case "beber": {
              speedFactor = 0;
              const frozen = a.waterPoint?.frozen ?? false;
              // Thirst only drops with the head at the water (or on
              // snow/ice where it lies). If it is not there yet, walk.
              if (!a.waterPoint) { startSeekWater(a, t); break; }
              const atWater = (a.waterPoint.wx === a.waterPoint.x && a.waterPoint.wz === a.waterPoint.z) // in the water / on snow
                || dist2D(a.pos.x, a.pos.z, a.waterPoint.x, a.waterPoint.z) <= drinkDist(a) + 0.8;
              if (!atWater) {
                a.state = "buscar-agua"; a.stateUntil = t + 30; break;
              }
              if (a.waterPoint.wx !== a.waterPoint.x || a.waterPoint.wz !== a.waterPoint.z) {
                faceToward(a, a.waterPoint.wx, a.waterPoint.wz, agentDt);
              }
              a.thirst = Math.max(0, a.thirst - agentDt / (frozen ? 9.5 : 6.5));
              if (a.waterPoint && !frozen && rng() < agentDt * 1.6) {
                spawnRipple(a.waterPoint.wx, a.waterPoint.wz);
                spawnParticles(headPos(), 0x4db2ff, 2, 0.4, 0.35);
              }
              if (frozen && rng() < agentDt * 2) spawnParticles(headPos(), 0xeaf6ff, 1, 0.4, 0.2);
              if (a.thirst < 0.02) {
                if (g.reasoning >= 0.55 && a.waterPoint) a.memoryWater = { x: a.waterPoint.x, z: a.waterPoint.z };
                a.waterPoint = null; a.state = "vagar"; wanderTarget(a);
              } else if (t > a.stateUntil) {
                a.stateUntil = t + 8; // keep drinking until actually satiated
              }
              break;
            }
            case "cacar": {
              const prey = a.prey;
              if (!prey || prey.parked || prey.state === "morto" || prey.health <= 0) {
                a.prey = null; a.state = "vagar"; wanderTarget(a); break;
              }
              const d = dist2D(a.pos.x, a.pos.z, prey.pos.x, prey.pos.z);
              const charging = d <= 17;
              // The prey notices a charging (or very close stalking)
              // predator and bolts — herd mates nearby bolt with it.
              const noticeDist = (16 + prey.sp.genome.life.senses * 20 + Math.min(1.4, prey.sp.genome.reasoning) * 9)
                * (prey.state === "dormir" ? 0.5 : 1); // sleeping prey notices late
              if (((charging && d < noticeDist) || d < 10) && prey.state !== "defender") {
                // Some prey turn and FIGHT the hunter instead of
                // fleeing: big, aggressive, cornered, or a mother with
                // young nearby. The fight is real — kicks and bites
                // wound the predator and can drive it off.
                const preyRatio = prey.sp.genome.size / Math.max(0.2, g.size);
                const hasYoung = agents.some((o) => o.mother === prey && !o.parked
                  && o.state !== "morto" && dist2D(o.pos.x, o.pos.z, prey.pos.x, prey.pos.z) < 18);
                const willFight = d < reach + prey.sp.genome.size * 1.6
                  && prey.stamina > 0.22 && ageStageOf(prey) !== "filhote"
                  && (preyRatio > 0.72 || prey.sp.genome.aggression > 0.58 || hasYoung
                    || (prey.health < 0.45 && preyRatio > 0.5));
                if (willFight && !isPlayerControlled(prey)) {
                  prey.state = "defender";
                  prey.opponent = a;
                  prey.fleeFrom = a;
                  prey.stateUntil = t + 6;
                  prey.attackAt = t + 0.5;
                  prey.callUntil = t + 2.5;
                  prey.food = null; prey.foodPoint = null; prey.waterPoint = null;
                  // A brave herd-mate may join the defence.
                  const ally = agents.find((o) => o !== prey && o !== a && !o.parked
                    && o.sp.id === prey.sp.id && o.sp.genome.social > 0.5
                    && ageStageOf(o) === "adulto" && o.state === "fugir"
                    && dist2D(o.pos.x, o.pos.z, prey.pos.x, prey.pos.z) < 16);
                  if (ally && rng() < 0.55) {
                    ally.state = "defender"; ally.opponent = a; ally.fleeFrom = a;
                    ally.stateUntil = t + 6; ally.attackAt = t + 0.9; ally.callUntil = t + 2.5;
                  }
                } else if (!isPlayerControlled(prey) && (prey.state !== "fugir" || prey.fleeFrom !== a)) {
                  prey.state = "fugir"; prey.fleeFrom = a; prey.thinkAt = 0;
                  prey.food = null; prey.foodPoint = null; prey.waterPoint = null;
                }
                for (const mate of agents) {
                  if (mate !== prey && mate !== a && !mate.parked && mate.state !== "morto"
                    && mate.sp.id === prey.sp.id && mate.sp.genome.social > 0.35
                    && dist2D(mate.pos.x, mate.pos.z, prey.pos.x, prey.pos.z) < 22
                    && mate.state !== "fugir" && mate.state !== "defender"
                    && mate.state !== "brigar" && mate.state !== "acasalar") {
                    mate.state = "fugir"; mate.fleeFrom = a; mate.thinkAt = 0;
                  }
                }
              }
              moveX = prey.pos.x; moveZ = prey.pos.z;
              speedFactor = charging ? sprintMultiplier * (a.stamina < 0.15 ? 0.72 : 1) : 0.55;
              turnRate = charging ? 3.4 : 2.6;
              if (charging && g.habitat === "land" && rng() < agentDt * 5) {
                spawnParticles(new THREE.Vector3(a.pos.x, a.pos.y + 0.2, a.pos.z), 0xcbb98a, 1, 0.9, 0.5);
              }
              // Capture attempt on contact.
              if (d < reach + prey.sp.genome.size * 0.75 && t >= a.attackAt) {
                a.attackAt = t + 1.3;
                // Vantagem de velocidade em kaometros/s máximos dos
                // dois, no meio em que a caça está acontecendo.
                const preySprintKao = kaometroMediumSpeed(prey.rig.kaometro, prey.medium).sprintKao * prey.speedMul;
                const hunterSprintKao = mediumSpeed.sprintKao * a.speedMul;
                const ratio = prey.sp.genome.size / Math.max(0.2, g.size);
                const menuFamiliarity = g.preyMenu.includes(prey.sp.id)
                  ? preyFamiliarityFor(g, prey.sp.id) + (a.learnedPrey.get(prey.sp.id) ?? 0) : 0;
                const toolBonus = g.reasoning >= 1.35 && g.arms >= 2 ? 0.14 : 0; // sapient tool use
                const coopBonus = agents.filter((o) => o !== a && o.state === "cacar" && o.prey === prey).length * 0.07;
                const prob = THREE.MathUtils.clamp(
                  0.44 + (hunterSprintKao - preySprintKao) * 0.12 + g.aggression * 0.18
                  - defenseScore(prey.sp.genome) * 0.24 + (1 - prey.health) * 0.28
                  + (0.5 - prey.stamina) * 0.16 - ratio * 0.13
                  + menuFamiliarity * 0.22 + Math.min(1.4, g.reasoning) * 0.07
                  + toolBonus + coopBonus - a.sickness * 0.18
                  - (prey.state === "defender" ? 0.2 : 0), // fighting prey is hard to bring down
                  0.08, 0.92);
                if (rng() < prob) {
                  const preyName = prey.sp.name;
                  // It learns this prey: next time it is even better
                  // at hunting and eating this exact species.
                  a.learnedPrey.set(prey.sp.id, Math.min(0.65, (a.learnedPrey.get(prey.sp.id) ?? 0) + 0.14));
                  if (g.reasoning >= 0.55) a.memoryFood = { x: prey.pos.x, z: prey.pos.z };
                  killAgent(prey, t);
                  a.prey = null;
                  a.carcass = prey;
                  a.state = "comer";
                  a.mealLabel = preyName;
                  a.stateUntil = t + 22;
                  spawnParticles(headPos(), 0x8e2f28, 7, 1.2, 0.7);
                } else {
                  a.fails++;
                  a.speedNow *= 0.4; // lunged and missed
                  prey.stamina = Math.min(1, prey.stamina + 0.22); // adrenaline burst
                  if (a.fails >= 3 || a.stamina < 0.07) {
                    a.prey = null; a.state = "vagar";
                    a.huntCooldownUntil = t + 24 + rng() * 22;
                    a.hunger = Math.min(1, a.hunger + 0.05); // the chase cost energy
                    wanderTarget(a);
                  }
                }
              } else if (t > a.chaseUntil || d > 175) {
                a.prey = null; a.state = "vagar";
                a.huntCooldownUntil = t + 18 + rng() * 18;
                wanderTarget(a);
              }
              break;
            }
            case "fugir": {
              const p = a.fleeFrom;
              const src = p && p.state !== "morto" ? p.pos : a.panicFrom;
              if (!src) {
                a.fleeFrom = null; a.panicFrom = null; a.state = "vagar"; wanderTarget(a); break;
              }
              // Tsunami: flee toward high ground, not just away.
              let awayX = a.pos.x - src.x, awayZ = a.pos.z - src.z;
              if (a.panicFrom?.label === "o tsunami") {
                let bestH = groundH(a.pos.x, a.pos.z);
                for (let i = 0; i < 10; i++) {
                  const ang = (i / 10) * Math.PI * 2;
                  const sx = a.pos.x + Math.sin(ang) * 26, sz = a.pos.z + Math.cos(ang) * 26;
                  const h = groundH(sx, sz);
                  if (h > bestH) { bestH = h; awayX = Math.sin(ang) * 42; awayZ = Math.cos(ang) * 42; }
                }
              }
              const len = Math.max(0.001, Math.hypot(awayX, awayZ));
              moveX = a.pos.x + (awayX / len) * 42;
              moveZ = a.pos.z + (awayZ / len) * 42;
              speedFactor = sprintMultiplier * (a.stamina < 0.12 ? 0.78 : 1);
              turnRate = 3.6;
              if (g.habitat === "land" && rng() < agentDt * 5) {
                spawnParticles(new THREE.Vector3(a.pos.x, a.pos.y + 0.2, a.pos.z), 0xcbb98a, 1, 0.9, 0.5);
              }
              break;
            }

            case "migrar": {
              // A viagem é do grupo e a linha manda: o líder anda SOBRE
              // o arco desenhado (perseguição pura no corredor, ver
              // routeCorridorTarget), ponto a ponto, e o bando vem em
              // fila sobre a mesma linha atrás dele — não em formação
              // aberta dos lados, que jogava quem ia atrás para longe
              // da linha. Cada um avança para o ponto seguinte só ao
              // chegar perto do ponto atual dele, então ninguém corta
              // a curva nem pula trecho, nem depois de uma parada.
              const party = migrationPartyMembers(a);
              const leader = herdLeader(party) ?? a;
              const spacing = herdSpacing(g);
              const centroid = groupCentroid(party);
              const spread = party.length > 1
                ? Math.max(...party.map((o) => dist2D(o.pos.x, o.pos.z, centroid.x, centroid.z)))
                : 0;
              const cruiseFactor = mediumNow === "fly" ? 1.28 : mediumNow === "swim" ? 1.3 : 1.38;
              const formationSpeed = (desired: { x: number; z: number }): number => {
                if (party.length <= 1) return cruiseFactor;
                if (a === leader) {
                  // A fila sobre a linha já espalha o grupo pelo
                  // comprimento dela; o líder só alivia se o bando
                  // ficar para trás além disso.
                  const trailSpread = party.length * spacing * 0.46;
                  return spread > trailSpread + spacing * 3.2 ? cruiseFactor * 0.6
                    : spread > trailSpread + spacing * 1.8 ? cruiseFactor * 0.84 : cruiseFactor;
                }
                const gap = dist2D(a.pos.x, a.pos.z, desired.x, desired.z);
                return gap > spacing * 3 ? sprintMultiplier
                  : gap > spacing * 1.6 ? Math.min(sprintMultiplier, cruiseFactor * 1.18)
                  : gap < spacing * 0.55 ? cruiseFactor * 0.82 : cruiseFactor;
              };
              const drawn = drawnChain(leader);
              if (drawn) {
                const { route, chain } = drawn;
                const dirSign = leader.migrationDir;
                const unitsPerRad = PLANET_CIRC / (Math.PI * 2);
                leader.migrationWaypoint = Math.max(0, Math.min(chain.length - 1, leader.migrationWaypoint));
                for (const member of party) {
                  member.migrationRouteIdx = leader.migrationRouteIdx;
                  member.migrationDir = dirSign;
                  // O ponto atual de cada um é dele (quem ficou para
                  // trás continua mirando na curva dele), mas ninguém
                  // passa do ponto do líder nem volta para trás do
                  // começo da viagem.
                  member.migrationWaypoint = Math.max(0, Math.min(chain.length - 1,
                    member.migrationWaypoint));
                  if (member !== leader) {
                    member.migrationWaypoint = dirSign === 1
                      ? Math.min(member.migrationWaypoint, leader.migrationWaypoint)
                      : Math.max(member.migrationWaypoint, leader.migrationWaypoint);
                  }
                }
                // Ponto-guia sobre o arco desenhado, à frente da
                // projeção do animal nele: é ele que mantém o grupo
                // sobre a linha em vez de cortar reto para o próximo
                // ponto no plano longitude×latitude.
                const lookahead = THREE.MathUtils.clamp(7 + baseSpeed * 1.15, 8, 24) / unitsPerRad;
                const leaderNav = routeCorridorTarget(
                  chain, leader.migrationWaypoint, dirSign,
                  dirAt(leader.pos.x, leader.pos.z), lookahead);
                const ordered = [...party].sort((p, q) => p.herdSlot - q.herdSlot);
                const orderIdx = Math.max(0, ordered.indexOf(a));
                let desired: { x: number; z: number };
                let aheadOfSlot = false;
                if (a === leader) {
                  desired = walkingPointFor(leaderNav.guide, leader.pos.x, leader.pos.z);
                } else {
                  // Lugar na fila: sobre a linha, atrás do líder pelo
                  // comprimento da fila, com um desvio lateral pequeno
                  // (bando, não trem) — e nunca mirando além da curva
                  // que ele mesmo ainda não alcançou.
                  const ownNav = routeCorridorTarget(
                    chain, a.migrationWaypoint, dirSign,
                    dirAt(a.pos.x, a.pos.z), lookahead);
                  const trailAngle = (orderIdx * spacing * 0.92) / unitsPerRad;
                  const trailArc = leaderNav.arc - dirSign * trailAngle;
                  let desiredArc = dirSign === 1
                    ? Math.min(trailArc, ownNav.guideArc)
                    : Math.max(trailArc, ownNav.guideArc);
                  if ((desiredArc - ownNav.arc) * dirSign < -0.003) {
                    // Já passou do lugar dele na fila: segue devagar
                    // sobre a linha em vez de voltar para trás.
                    aheadOfSlot = true;
                    desiredArc = ownNav.guideArc;
                  }
                  const onLine = walkingPointFor(
                    routePointAtArc(chain, desiredArc), a.pos.x, a.pos.z);
                  const side = orderIdx % 2 === 0 ? 1 : -1;
                  const lateral = Math.min(spacing * 0.34, 2.8);
                  desired = {
                    x: onLine.x + Math.cos(leader.heading) * side * lateral,
                    z: onLine.z - Math.sin(leader.heading) * side * lateral,
                  };
                }
                moveX = desired.x; moveZ = desired.z;
                speedFactor = formationSpeed(desired);
                if (aheadOfSlot) speedFactor = Math.min(speedFactor, cruiseFactor * 0.55);
                turnRate = 3.4; // curva fechada da linha se faz virando, não cortando
                if (rng() < agentDt * 0.7) a.callUntil = t + 1.6; // contact calls on the route
                // Chegou perto do ponto atual? Só então avança para o
                // seguinte. O raio é apertado de propósito: com o raio
                // antigo (15 unidades) ele avançava antes de chegar e
                // cortava todas as curvas da linha pontuada.
                const ownNavNow = a === leader ? leaderNav : routeCorridorTarget(
                  chain, a.migrationWaypoint, dirSign,
                  dirAt(a.pos.x, a.pos.z), lookahead);
                const arriveRadius = ownNavNow.segmentAngle > 0
                  ? Math.min(0.02, Math.max(0.008, ownNavNow.segmentAngle * 0.32))
                  : 0.02;
                const arrivedAtOwnPoint = ownNavNow.distanceToWaypoint < arriveRadius
                  || (ownNavNow.segmentAngle > 0
                    && ownNavNow.progress >= ownNavNow.segmentAngle - 0.003
                    && ownNavNow.crossTrack < 0.03);
                const finalWaypoint = dirSign === 1
                  ? chain.length - 1 : 0;
                if (a !== leader) {
                  if (arrivedAtOwnPoint && a.migrationWaypoint !== finalWaypoint
                    && a.migrationWaypoint !== leader.migrationWaypoint) {
                    a.migrationWaypoint += dirSign;
                    a.mealLabel = migrationLabel(a);
                  }
                  if (t > a.stateUntil) a.stateUntil = t + 240;
                } else {
                  // Perto do ponto, alivia para fazer a curva sobre ele.
                  if (leaderNav.distanceToWaypoint < 0.045) {
                    speedFactor *= THREE.MathUtils.clamp(
                      leaderNav.distanceToWaypoint / 0.045, 0.38, 1);
                  }
                  if (arrivedAtOwnPoint && leader.migrationWaypoint === finalWaypoint) {
                    // Fim da linha: só encerra quando o grupo inteiro
                    // chegou à área do destino (a fila vem atrás sobre
                    // a linha); até lá o líder espera no ponto.
                    const targetDir = chain[finalWaypoint]!;
                    const trailTotal = ((party.length - 1) * spacing * 0.92) / unitsPerRad;
                    const groupArrived = party.every((o) =>
                      routePointAngle(dirAt(o.pos.x, o.pos.z), targetDir)
                        < Math.max(0.07, trailTotal + 0.045));
                    if (groupArrived) {
                      finishMigrationArrival(
                        party, t, !route.roundTrip && dirSign === 1);
                    } else {
                      const point = walkingPointFor(targetDir, leader.pos.x, leader.pos.z);
                      moveX = point.x; moveZ = point.z;
                      speedFactor = cruiseFactor * 0.22;
                      if (t > a.stateUntil) {
                        for (const member of party) member.stateUntil = t + 240;
                      }
                    }
                  } else if (arrivedAtOwnPoint) {
                    leader.migrationWaypoint += dirSign;
                    leader.mealLabel = migrationLabel(leader);
                    for (const member of party) member.stateUntil = t + 240;
                  } else if (t > a.stateUntil) {
                    for (const member of party) member.stateUntil = t + 240;
                  }
                }
                break;
              }
              const targetZone = leader.migrationTarget;
              if (!targetZone || !g.migration.enabled) {
                finishMigrationArrival(party, t, false);
                for (const member of party) member.nextMigrationAt = t + 60;
                break;
              }
              const point = migrationHeadingPoint(leader);
              const desired = a === leader
                ? point
                : formationPoint(leader.pos.x, leader.pos.z, leader.heading, a.herdSlot, spacing);
              moveX = desired.x; moveZ = desired.z;
              speedFactor = formationSpeed(desired);
              turnRate = 2.0;
              if (rng() < agentDt * 0.7) a.callUntil = t + 1.6; // contact calls on the route
              if (a === leader) {
                const arrived = zoneAt(a.pos.x, a.pos.z) === targetZone
                  && Math.abs(climateCoord(a.pos.x, a.pos.z)
                    - (locked ? (targetZone === "quente" ? -0.72 : targetZone === "fria" ? 0.72 : 0)
                      : (targetZone === "quente" ? -1.9 : targetZone === "fria" ? 1.9 : 0))) < (locked ? 0.34 : 0.85);
                if ((arrived || t > a.stateUntil) && spread <= spacing * 4.2) {
                  finishMigrationArrival(party, t, false);
                } else if (arrived || t > a.stateUntil) {
                  speedFactor = cruiseFactor * 0.22; // espera o bando alcançar
                  if (t > a.stateUntil) {
                    for (const member of party) member.stateUntil = t + 60;
                  }
                }
              }
              break;
            }
            case "cortejar": {
              const mate = a.mate;
              if (!mate || mate.parked || mate.state !== "cortejar" || mate.mate !== a) {
                a.mate = null; a.state = "vagar"; wanderTarget(a); break;
              }
              // Circle/display around the mate, calling. Parceiro longe
              // (morador do destino da migração): viaja até ele primeiro,
              // e o cortejo só vira acasalamento quando estão juntos.
              const ang = t * 0.9 + a.phase;
              const dMateCourt = dist2D(a.pos.x, a.pos.z, mate.pos.x, mate.pos.z);
              moveX = mate.pos.x + Math.sin(ang) * 3.4;
              moveZ = mate.pos.z + Math.cos(ang) * 3.4;
              speedFactor = dMateCourt > 22 ? 1.35 : 0.55; turnRate = 3;
              if (rng() < agentDt * 2) spawnParticles(headPos(), 0xffb7d5, 1, 0.5, 0.7);
              if (dMateCourt > 22) a.stateUntil = Math.max(a.stateUntil, t + 8);
              if (t > a.stateUntil) {
                // Courtship worked: now they actually mate — close
                // together, swaying and nuzzling (acasalar), and only
                // after that does the female gestate.
                const until = t + 6.5;
                for (const partner of [a, mate]) {
                  partner.state = "acasalar";
                  partner.stateUntil = until;
                  partner.callUntil = t + 3;
                }
                a.mate = mate;
                mate.mate = a;
              }
              break;
            }
            case "acasalar": {
              const mate = a.mate;
              if (!mate || mate.parked || mate.state !== "acasalar"
                || mate.mate !== a) {
                a.mate = null; a.state = "vagar"; wanderTarget(a); break;
              }
              const dMate = dist2D(a.pos.x, a.pos.z, mate.pos.x, mate.pos.z);
              const closeDist = 1.5 + (g.size + mate.sp.genome.size) * 0.55;
              if (dMate > closeDist + 0.6) {
                moveX = mate.pos.x; moveZ = mate.pos.z;
                speedFactor = 0.55; turnRate = 3;
              } else {
                speedFactor = 0;
                faceToward(a, mate.pos.x, mate.pos.z, agentDt);
              }
              if (rng() < agentDt * 3) spawnParticles(headPos(), 0xffb7d5, 1, 0.45, 0.65);
              if (t > a.stateUntil) {
                // Done: the female gestates (eggs/young inside), both
                // rest and lose the urge for a while. Only one partner
                // runs this — it flips both states, so the other
                // partner's turn this frame sees descansar instead.
                const female = a.sex === "fêmea" ? a : mate.sex === "fêmea" ? mate : null;
                if (female && female.pregnantUntil === 0) {
                  female.pregnantUntil = t + 34 + (1 - female.sp.genome.life.fertility) * 30
                    + female.sp.genome.size * 7;
                  // The father's species travels with the pregnancy: if
                  // he is of a compatible family species, the filhotes
                  // are born hybrid, with a blended body.
                  female.pregnantFather = (female === a ? mate : a).sp;
                  female.pregnantFatherAgent = female === a ? mate : a;
                }
                for (const partner of [a, mate]) {
                  partner.reproductiveUrge = 0;
                  partner.reproCooldownUntil = t + 65;
                  partner.mate = null;
                  partner.state = "descansar";
                  partner.stateUntil = t + 6;
                  // Acasalou no destino: motivo da rota cumprido para
                  // ele — o grupo volta quando todos terminarem.
                  if (partner.migrationPhase === "destino"
                    && partner.migrationPurpose === "reproducao") {
                    partner.migrationPurposeDone = true;
                  }
                }
                if (!a.nest) a.nest = { x: a.pos.x, z: a.pos.z };
              }
              break;
            }
            case "brigar":
            case "defender": {
              const foe = a.opponent;
              const foeValid = foe && !foe.parked && foe.state !== "morto"
                && (a.state === "brigar"
                  ? foe.state === "brigar" && foe.opponent === a
                  : foe.state === "cacar" && foe.prey !== null);
              if (!foe || !foeValid) {
                a.opponent = null;
                a.fightCooldownUntil = t + 30 + rng() * 25;
                a.state = a.state === "defender" && foe && foe.state === "cacar" ? "fugir" : "vagar";
                if (a.state === "fugir") a.fleeFrom = foe;
                else wanderTarget(a);
                break;
              }
              const dFoe = dist2D(a.pos.x, a.pos.z, foe.pos.x, foe.pos.z);
              // Lunge in and out, always facing the opponent: advance
              // to striking distance, back off, charge again.
              const strikeDist = 1.7 + (g.size + foe.sp.genome.size) * 0.62;
              const desired = strikeDist + Math.sin(t * 1.15 + a.phase) * 1.1;
              if (dFoe > desired + 0.5) {
                moveX = foe.pos.x; moveZ = foe.pos.z;
                speedFactor = dFoe > strikeDist + 4 ? 1.15 : 0.8;
                turnRate = 3.6;
              } else if (dFoe < desired - 0.9) {
                moveX = a.pos.x + (a.pos.x - foe.pos.x);
                moveZ = a.pos.z + (a.pos.z - foe.pos.z);
                speedFactor = 0.45; turnRate = 3.6;
                faceToward(a, foe.pos.x, foe.pos.z, agentDt * 2.2);
              } else {
                speedFactor = 0;
                faceToward(a, foe.pos.x, foe.pos.z, agentDt * 2.6);
              }
              a.stamina = Math.max(0, a.stamina - agentDt / 26);
              // Blows land on the beat when in range: dust, calls,
              // stamina and a little health off both fighters.
              if (dFoe < strikeDist + 1.4 && t >= a.attackAt) {
                a.attackAt = t + 1.15 + rng() * 0.7;
                const power = 0.35 + g.aggression * 0.5 + g.size * 0.22
                  + defenseScore(g) * 0.3;
                foe.stamina = Math.max(0, foe.stamina - 0.035 * power);
                foe.health -= 0.006 * power * (a.state === "defender" ? 1.7 : 1);
                a.callUntil = t + 1.2;
                spawnParticles(
                  new THREE.Vector3((a.pos.x + foe.pos.x) / 2, a.pos.y + 0.35, (a.pos.z + foe.pos.z) / 2),
                  g.habitat === "water" ? 0xbfe4ff : 0xcbb98a, 4, 1.1, 0.7);
                if (foe.health <= 0) { killAgent(foe, t); break; }
                // A defender can drive the hunter off wounded/tired.
                if (a.state === "defender" && foe.state === "cacar"
                  && (foe.health < 0.52 || foe.stamina < 0.16 || (foe.fails >= 2 && rng() < 0.4))) {
                  foe.prey = null;
                  foe.state = "vagar";
                  foe.huntCooldownUntil = t + 30 + rng() * 25;
                  foe.hunger = Math.min(1, foe.hunger + 0.04);
                  wanderTarget(foe);
                  a.opponent = null;
                  a.fightCooldownUntil = t + 25;
                  a.state = "parado";
                  a.stateUntil = t + 4;
                  a.callUntil = t + 3;
                  break;
                }
              }
              if (a.state === "brigar" && t > a.stateUntil) {
                // Somebody submits: the weaker/tireder rival flees,
                // the winner stands its ground, urge and pride up.
                const score = (x: Agent) => x.health * 1.4 + x.stamina
                  + x.sp.genome.aggression * 0.5 + x.sp.genome.size * 0.25 + rng() * 0.35;
                const winner = score(a) >= score(foe) ? a : foe;
                const loser = winner === a ? foe : a;
                for (const x of [a, foe]) {
                  x.opponent = null;
                  x.fightCooldownUntil = t + 45 + rng() * 40;
                }
                winner.state = "parado";
                winner.stateUntil = t + 4.5;
                winner.callUntil = t + 3;
                winner.reproductiveUrge = Math.min(1, winner.reproductiveUrge + 0.18);
                loser.state = "fugir";
                loser.fleeFrom = winner;
                loser.reproductiveUrge = Math.max(0, loser.reproductiveUrge - 0.25);
                loser.thinkAt = 0;
              } else if (a.state === "defender" && t > a.stateUntil) {
                // Still alive after the stand: bolt while it can.
                a.opponent = null;
                a.state = "fugir";
                a.fleeFrom = foe;
                a.thinkAt = 0;
              }
              break;
            }
            case "cuidar": {
              const young = agents.filter((o) => o.mother === a && !o.parked && o.state !== "morto");
              if (ageStageOf(a) === "filhote" && a.mother && !a.mother.parked && a.mother.state !== "morto") {
                moveX = a.mother.pos.x; moveZ = a.mother.pos.z;
                speedFactor = dist2D(a.pos.x, a.pos.z, moveX, moveZ) > 7 ? 0.95 : 0.3;
                turnRate = 3;
              } else if (young.length > 0) {
                const y0 = young[0]!;
                moveX = y0.pos.x; moveZ = y0.pos.z;
                speedFactor = dist2D(a.pos.x, a.pos.z, moveX, moveZ) > 8 ? 0.8 : 0.15;
                if (rng() < agentDt * 1.4) spawnParticles(headPos(), 0xffd9a8, 1, 0.4, 0.4);
              } else if (a.nest) {
                moveX = a.nest.x; moveZ = a.nest.z; speedFactor = 0.5;
              } else {
                a.state = "vagar"; wanderTarget(a); break;
              }
              if (t > a.stateUntil) { a.state = "vagar"; wanderTarget(a); }
              break;
            }
            case "brincar":
            case "explorar": {
              moveX = a.target.x; moveZ = a.target.z;
              speedFactor = a.state === "brincar" ? 0.95 : 0.6;
              turnRate = 3.4;
              if (dist2D(a.pos.x, a.pos.z, a.target.x, a.target.z) < 3) {
                const spot = findSpot(g.habitat, a.pos.x, a.pos.z, 6, 24, a.sp);
                if (spot) a.target.set(spot.x, 0, spot.z);
              }
              if (a.state === "explorar" && g.reasoning >= 0.7) {
                // Rational exploration memorises useful places.
                const wp = findWaterPoint(a);
                if (wp) a.memoryWater = { x: wp.x, z: wp.z };
              }
              if (t > a.stateUntil) {
                a.curiosity = 0.25;
                a.socialNeed = Math.max(0, a.socialNeed - 0.3);
                a.state = "vagar"; wanderTarget(a);
              }
              break;
            }
            case "limpar": {
              speedFactor = 0;
              if (rng() < agentDt * 3) spawnParticles(headPos(), 0xa8e6ff, 2, 0.7, 0.5);
              // Social grooming: kin nearby get cleaned too.
              for (const kin of agents) {
                if (kin !== a && !kin.parked && kin.sp.id === a.sp.id
                  && dist2D(kin.pos.x, kin.pos.z, a.pos.x, a.pos.z) < 7) {
                  kin.hygiene = Math.min(1, kin.hygiene + agentDt / 16);
                  kin.socialNeed = Math.max(0, kin.socialNeed - agentDt / 14);
                }
              }
              if (t > a.stateUntil || a.hygiene > 0.92) {
                a.hygiene = Math.max(a.hygiene, 0.9);
                a.state = "vagar"; wanderTarget(a);
              }
              break;
            }
            case "evacuar": {
              moveX = a.target.x; moveZ = a.target.z;
              const arrivedWaste = dist2D(a.pos.x, a.pos.z, a.target.x, a.target.z) < 2.2;
              speedFactor = arrivedWaste ? 0 : 0.7;
              if (arrivedWaste) {
                if (rng() < agentDt * 3) {
                  spawnParticles(new THREE.Vector3(a.pos.x, a.pos.y + 0.25, a.pos.z), 0x8a6a44, 2, 0.4, 0.2);
                }
                a.waste = Math.max(0, a.waste - agentDt / 3.2);
                if (a.waste <= 0.03) {
                  // Seeds in the droppings fertilise/spread plants.
                  for (const spot of foodSpots) {
                    if (dist2D(a.pos.x, a.pos.z, spot.x, spot.z) < 16) {
                      spot.amount = Math.min(1, spot.amount + 0.22);
                    }
                  }
                  a.state = "vagar"; wanderTarget(a);
                }
              } else if (t > a.stateUntil) {
                a.waste = 0.25;
                a.state = "vagar"; wanderTarget(a);
              }
              break;
            }
            case "regular": {
              // Hot: shade of a tree / water edge. Cold: sun, nest, kin.
              if (a.bodyTemp > 0) {
                // Shade is not food: any tree will do, diet or no diet.
                const shade = findPlantFood(a, t, false)?.spot;
                const wp = findWaterPoint(a);
                if (wp && (!shade || dist2D(a.pos.x, a.pos.z, wp.x, wp.z) < dist2D(a.pos.x, a.pos.z, shade.x, shade.z))) {
                  moveX = wp.x; moveZ = wp.z;
                } else if (shade) {
                  moveX = shade.x; moveZ = shade.z;
                } else {
                  moveX = a.target.x; moveZ = a.target.z;
                }
              } else {
                const kin = isHerdSpecies(g) && a.herdId > 0
                  ? agents.find((o) => o !== a && !o.parked && o.state !== "morto"
                    && o.sp.id === a.sp.id && o.herdId === a.herdId)
                  : undefined;
                if (a.nest) { moveX = a.nest.x; moveZ = a.nest.z; }
                else if (kin) { moveX = kin.pos.x; moveZ = kin.pos.z; }
                else { moveX = a.target.x; moveZ = a.target.z; }
                if (rng() < agentDt * 2) spawnParticles(headPos(), 0xffd9a8, 1, 0.3, 0.4);
              }
              speedFactor = 0.72; turnRate = 2.8;
              if (t > a.stateUntil || Math.abs(a.bodyTemp) < 0.28) {
                a.state = "vagar"; wanderTarget(a);
              }
              break;
            }
            case "morto": {
              speedFactor = 0;
              break;
            }
          }

          // ---- Vida social no movimento (rotina normal).
          // Sociável: bando coeso se movendo junto — quem segue mantém
          // o lugar na formação em volta de quem vai na frente, alcança
          // se ficar para trás e não sai vagando sozinho; quem vai na
          // frente anda mais devagar se o bando espalhou. Pouco
          // sociável: mantém o espaço próprio, afastando-se de
          // qualquer um da mesma espécie que chegue perto demais.
          // Caça, fuga, comida, água, sono e reprodução mandam no
          // corpo na hora deles; a coesão vale no vagueio/pausa.
          if (!isPlayerControlled(a) && a.state !== "morto"
            && a.migrationPartyId <= 0
            && (a.state === "vagar" || a.state === "parado"
              || a.state === "brincar" || a.state === "explorar")) {
            if (isHerdSpecies(g)) {
              const members = herdMembers(a);
              const leader = herdLeader(members);
              if (leader && members.length > 1) {
                const spacing = herdSpacing(g);
                const centroid = groupCentroid(members);
                const spread = Math.max(...members.map((o) =>
                  dist2D(o.pos.x, o.pos.z, centroid.x, centroid.z)));
                if (a === leader) {
                  if (a.state === "vagar" && spread > spacing * 3.4) {
                    speedFactor = Math.min(speedFactor, 0.24); // espera o bando
                  }
                } else {
                  const anchor = leader.state === "vagar" && !isPlayerControlled(leader)
                    ? { x: leader.target.x, z: leader.target.z }
                    : { x: leader.pos.x, z: leader.pos.z };
                  const desired = formationPoint(
                    anchor.x, anchor.z, leader.heading, a.herdSlot, spacing);
                  const gap = dist2D(a.pos.x, a.pos.z, desired.x, desired.z);
                  const leaderMoving = isPlayerControlled(leader) ? leader.speedNow > 0.25
                    : leader.state === "vagar" || leader.state === "migrar"
                    || leader.state === "buscar-comida" || leader.state === "buscar-agua"
                    || leader.state === "cacar" || leader.state === "fugir";
                  if (gap > spacing * 1.15 || (leaderMoving && a.state === "parado" && gap > spacing * 0.8)) {
                    if (a.state === "parado") a.state = "vagar";
                    moveX = desired.x; moveZ = desired.z;
                    speedFactor = gap > spacing * 3.2 ? Math.min(sprintMultiplier, 1.25)
                      : gap > spacing * 1.8 ? 0.82 : 0.52;
                    turnRate = Math.max(turnRate, 2.8);
                  } else if (a.state === "vagar" && !leaderMoving && gap <= spacing * 0.8) {
                    // Bando parado junto (comendo, bebendo, descansando):
                    // fica junto, sem marchar para longe sozinho.
                    speedFactor = Math.min(speedFactor, 0.18);
                  }
                  // Separação mínima: ninguém fica colado no outro.
                  const nearestMate = members
                    .filter((o) => o !== a)
                    .sort((p, q) => dist2D(a.pos.x, a.pos.z, p.pos.x, p.pos.z)
                      - dist2D(a.pos.x, a.pos.z, q.pos.x, q.pos.z))[0];
                  if (nearestMate) {
                    const dMate = dist2D(a.pos.x, a.pos.z, nearestMate.pos.x, nearestMate.pos.z);
                    if (dMate < spacing * 0.42 && dMate > 0.001) {
                      moveX = a.pos.x + ((a.pos.x - nearestMate.pos.x) / dMate) * spacing;
                      moveZ = a.pos.z + ((a.pos.z - nearestMate.pos.z) / dMate) * spacing;
                      speedFactor = Math.max(speedFactor, 0.34);
                    }
                  }
                }
              }
            } else {
              const nearestKin = agents
                .filter((o) => o !== a && !o.parked && o.state !== "morto" && o.sp.id === a.sp.id)
                .sort((p, q) => dist2D(a.pos.x, a.pos.z, p.pos.x, p.pos.z)
                  - dist2D(a.pos.x, a.pos.z, q.pos.x, q.pos.z))[0];
              if (nearestKin) {
                const dKin = dist2D(a.pos.x, a.pos.z, nearestKin.pos.x, nearestKin.pos.z);
                const space = solitarySpace(g);
                if (dKin < space && dKin > 0.001) {
                  if (a.state === "parado") a.state = "vagar";
                  moveX = a.pos.x + ((a.pos.x - nearestKin.pos.x) / dKin) * space;
                  moveZ = a.pos.z + ((a.pos.z - nearestKin.pos.z) / dKin) * space;
                  speedFactor = Math.max(speedFactor, dKin < space * 0.55 ? 0.78 : 0.5);
                  turnRate = Math.max(turnRate, 2.8);
                }
              }
            }
          }

          // ---- Jogar: the joystick drives THIS animal, camera-relative.
          // Walking away cancels eating/drinking/courting/seeking (the
          // player changed its mind); hunting and fighting keep their
          // state so contact still bites, but steering is the player's.
          // Sleeping and mating are locked until they end / Acordar.
          if (isPlayerControlled(a) && a.state !== "morto" && a.state !== "dormir"
            && a.state !== "acasalar") {
            const inputMag = Math.hypot(lifeFwd, lifeStrafe);
            if (inputMag > 0.12) {
              if (a.state === "comer" || a.state === "beber" || a.state === "buscar-comida"
                || a.state === "buscar-agua" || a.state === "cortejar" || a.state === "descansar"
                || a.state === "parado" || a.state === "cuidar" || a.state === "fugir"
                || a.state === "migrar" || a.state === "aguardar-bando" || a.state === "evacuar" || a.state === "limpar"
                || a.state === "regular" || a.state === "brincar" || a.state === "explorar") {
                if (a.state === "cortejar") releaseMate(a);
                a.state = "vagar";
                a.food = null; a.foodPoint = null; a.waterPoint = null;
                a.carcass = null; a.fleeFrom = null; a.panicFrom = null;
                a.grazePatch.visible = false;
              }
              const fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw);
              const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
              let dx = fwdX * lifeFwd + rightX * lifeStrafe;
              let dz = fwdZ * lifeFwd + rightZ * lifeStrafe;
              const dl = Math.max(0.001, Math.hypot(dx, dz));
              dx /= dl; dz /= dl;
              moveX = a.pos.x + dx * 12;
              moveZ = a.pos.z + dz * 12;
              const tired = a.stamina < 0.12 || a.sleepNeed > 0.94;
              // Joystick cheio = o cruzeiro da ficha (andar/voar/
              // nadar em kaometros/s); Correr = o máximo da ficha.
              speedFactor = Math.min(1, inputMag)
                * (lifeRun && !tired ? sprintMultiplier : 1);
              turnRate = 3.6;
            } else if (a.state === "vagar") {
              speedFactor = 0; // parado, esperando o jogador
              moveX = null; moveZ = null;
            }
          }

          // ---- Move, steering to stay in the animal's own medium
          // (a fleeing herbivore runs along the shore, never into the
          // sea; a swimmer never beaches itself chasing food).
          const healthFactor = a.health < 0.4 ? 0.62 : 1;
          let targetSpeed = 0;
          if (moveX !== null && moveZ !== null && speedFactor > 0) {
            const want = Math.atan2(moveX - a.pos.x, moveZ - a.pos.z);
            let diff = want - a.heading;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            a.heading += diff * Math.min(1, agentDt * turnRate);
            // Em migração, quem voa (asas) ou nada e anda (anfíbio)
            // atravessa o trecho da linha como ele é — desviar dele
            // pela margem era outro jeito de sair da rota desenhada.
            // Nadador puro continua sem encalhar: ele contorna a terra
            // e o corredor puxa ele de volta para a linha depois.
            const routeCrossesMedium = a.state === "migrar"
              && (g.wings || g.habitat === "amphibious");
            if (g.habitat !== "air" && !routeCrossesMedium) {
              // Olha mais longe quanto mais rápido vai (kaometros/s),
              // para não entrar na água/encalhar em velocidade.
              const lookAhead = 4.5 + Math.min(7.5, a.speedNow * 0.55);
              const aheadH = groundH(
                a.pos.x + Math.sin(a.heading) * lookAhead,
                a.pos.z + Math.cos(a.heading) * lookAhead);
              if (!floorFits(g.habitat, aheadH, a.sp)) {
                let steered = false;
                for (const off of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) {
                  const h2 = a.heading + off;
                  const fh = groundH(a.pos.x + Math.sin(h2) * lookAhead, a.pos.z + Math.cos(h2) * lookAhead);
                  if (floorFits(g.habitat, fh, a.sp)) { a.heading = h2; steered = true; break; }
                }
                if (!steered) speedFactor *= 0.25;
              }
            }
            targetSpeed = baseSpeed * speedFactor * healthFactor;
          }
          // Aceleração: quem o jogador controla responde na hora;
          // caça/fuga também arrancam rápido; o resto é suave.
          const accelRate = isPlayerControlled(a) ? 5.2
            : a.state === "cacar" || a.state === "fugir" ? 4.2 : 3.2;
          a.speedNow += (targetSpeed - a.speedNow) * (1 - Math.exp(-agentDt * accelRate));
          const distanceNow = a.speedNow * agentDt;
          if (a.state !== "morto") {
            a.travelledKao += distanceNow / KAOMETRO_WORLD_UNITS;
          }
          if (a.speedNow > 0.01) {
            a.pos.x += Math.sin(a.heading) * distanceNow;
            a.pos.z += Math.cos(a.heading) * distanceNow;
          }

          // ---- Pose: height by habitat/state, then the living
          // animation for what the animal is doing (idle, walk, run,
          // swim, fly, sleep, mate, fight...). poseCreature owns the
          // whole body — legs, torso, head, tail, wings, fins, ears,
          // eyes, breathing — and crossfades between kinds.
          a.rig.group.rotation.y = a.heading;
          const rollTarget = a.state === "morto" ? 1.32 : 0;
          a.rig.group.rotation.z += (rollTarget - a.rig.group.rotation.z) * Math.min(1, agentDt * 3);
          a.rig.group.rotation.x += (0 - a.rig.group.rotation.x) * Math.min(1, agentDt * 3.5);
          groundHere = groundH(a.pos.x, a.pos.z);
          // Which medium is the body in right now? Amphibians swim
          // when the ground drops away under them; fliers are only
          // "flying" once actually off the ground.
          let medium: "land" | "swim" | "fly" = "land";
          if (g.habitat === "water") {
            medium = "swim";
            const lo = groundHere + 0.6, hi = -0.45;
            // Cada peixe nada no nível dele: rio na rasinha, mar no
            // meio, abissal lá embaixo no escuro, perto do fundo.
            const lvl = waterLevelOf(g);
            const levelY = lvl === "profunda"
              ? Math.max(groundHere + 1.3, -7.5 + Math.sin(t * 0.45 + a.phase) * 1.6)
              : lvl === "media" ? -2.3 + Math.sin(t * 0.7 + a.phase) * 0.8
              : -0.72 + Math.sin(t * 0.9 + a.phase) * 0.28;
            const depthTarget = a.state === "morto" ? hi
              : a.state === "dormir" ? levelY + 0.25
              : a.state === "comer" ? levelY
              : a.state === "cortejar" || a.state === "acasalar" ? levelY
              : a.state === "cacar" && a.prey ? a.prey.pos.y
              : a.state === "defender" && a.opponent ? a.opponent.pos.y
              : levelY;
            const y = lo < hi
              ? THREE.MathUtils.clamp(depthTarget + (isPlayerControlled(a) ? vertOffset : 0), lo, hi)
              : hi;
            a.pos.y += (y - a.pos.y) * Math.min(1, agentDt * 2.2);
          } else if (g.habitat === "air") {
            const altTarget = a.state === "morto" ? groundHere + 0.2
              : a.state === "descansar" || a.state === "dormir" || a.state === "parado" ? groundHere + 0.35
              : a.state === "beber" ? 0.75
              : a.state === "comer" && a.food ? a.food.y + 2.4
              : a.state === "comer" ? groundHere + 1.1
              : a.state === "cacar" && a.prey ? a.prey.pos.y + 1.15
              : a.state === "brigar" || a.state === "defender" ? groundHere + 2.7 + Math.sin(t * 3 + a.phase) * 0.5
              : a.state === "fugir" ? 9.5
              : a.state === "migrar" ? 13.5 + Math.sin(t * 0.5 + a.phase) * 1.4
              : a.state === "cortejar" || a.state === "acasalar" ? groundHere + 3.2 + Math.sin(t * 2.2 + a.phase) * 0.8
              : 7.5 + Math.sin(t * 0.6 + a.phase) * 2.1;
            const alt = altTarget + (isPlayerControlled(a)
              && a.state !== "descansar" && a.state !== "dormir" && a.state !== "parado"
              && a.state !== "morto" ? vertOffset : 0);
            a.pos.y += (Math.max(groundHere + 0.3, alt) - a.pos.y) * Math.min(1, agentDt * 1.7);
            medium = a.pos.y > groundHere + 1.15 ? "fly" : "land";
          } else if (g.habitat === "amphibious" && groundHere < -0.62 && a.state !== "morto") {
            medium = "swim";
            a.pos.y += (-0.42 - a.pos.y) * Math.min(1, agentDt * 2.4);
          } else {
            a.pos.y = groundHere + (a.state === "morto" ? 0.12 : 0);
          }
          if (isPlayerControlled(a) && jumpY > 0) a.pos.y += jumpY; // pulo do jogador
          // Weather lift (tornado jogando o animal, tsunami boiando):
          // decays back to the normal pose height when it lets go.
          if (a.liftY > 0) {
            a.pos.y += a.liftY;
            const caught = (tornado.active && dist2D(a.pos.x, a.pos.z, tornado.pos.x, tornado.pos.z) < 12)
              || (tsunami.active && surgeY > 0.35);
            if (!caught) a.liftY = Math.max(0, a.liftY - agentDt * 6.5);
            if (a.liftY > 1.2) a.rig.group.rotation.z += Math.sin(t * 7 + a.phase) * 0.24;
          }
          // Wind pushes fliers sideways in strong weather.
          if (g.habitat === "air" && a.state !== "morto" && windSpeed > 0.7) {
            a.pos.x += Math.sin(weather.windAngle) * windSpeed * agentDt * 0.55;
            a.pos.z += Math.cos(weather.windAngle) * windSpeed * agentDt * 0.55;
          }
          // A fase avança pela distância percorrida em kaometros:
          // cada passo cobre 1/5, 1/3 ou 1/2 kaometro conforme o
          // porte, cada batida de voo 1 kaometro e cada batida de
          // nado 1/4 — sem teto de cadência, sem patinar, andando ou
          // correndo (correr é o mesmo passo, mais passos/s). O
          // filhote tem passo visual menor (escala de crescimento),
          // então a cadência dele acompanha o corpo.
          const speedRatio = a.speedNow / Math.max(0.4, baseSpeed);
          const running = a.rig.animKind === "run" ? speedRatio > 1.02 : speedRatio > 1.18;
          const walkAmt = a.speedNow > 0.08 ? 1 : 0;
          a.walkAmount += (walkAmt - a.walkAmount) * Math.min(1, agentDt * 5);
          if (a.speedNow > 0.05) {
            a.walkPhase += kaometroPhaseAdvance(
              a.rig.kaometro, mediumNow, distanceNow, a.rig.group.scale.x || 1);
          } else if (medium !== "land" && a.state !== "morto" && a.state !== "dormir") {
            a.walkPhase += agentDt * 1.5; // ondulação/batida parada, sem deslocar
          }
          // Banking into turns (flight and swimming).
          {
            let dh = a.heading - a.lastHeading;
            while (dh > Math.PI) dh -= Math.PI * 2;
            while (dh < -Math.PI) dh += Math.PI * 2;
            a.lastHeading = a.heading;
            const bankTarget = THREE.MathUtils.clamp(dh / Math.max(agentDt, 0.001) * 0.16, -0.55, 0.55);
            a.bank += (bankTarget - a.bank) * Math.min(1, agentDt * 3.2);
          }
          // State -> animation kind. Contact turns a hunt into a
          // fight; speed turns a walk into a gallop; the medium
          // turns locomotion into swimming or flight.
          const huntContact = a.state === "cacar" && a.prey !== null
            && dist2D(a.pos.x, a.pos.z, a.prey.pos.x, a.prey.pos.z) < reach + a.prey.sp.genome.size + 2.2;
          let animKind: CreatureAnimKind;
          switch (a.state) {
            case "morto": animKind = "dead"; break;
            case "dormir": animKind = "sleep"; break;
            case "descansar": animKind = "rest"; break;
            case "parado": animKind = "idle"; break;
            case "comer": animKind = a.foodPoint?.kind === "plancton" ? "swim" : "eat"; break;
            case "beber": animKind = "drink"; break;
            case "cacar": animKind = huntContact ? "fight-hunt" : running ? "run" : "walk"; break;
            case "fugir": animKind = "run"; break;
            case "cortejar": animKind = "court"; break;
            case "acasalar": animKind = "mate"; break;
            case "brigar": animKind = "fight-kin"; break;
            case "defender": animKind = "fight-hunt"; break;
            case "cuidar": animKind = running ? "run" : "care"; break;
            case "evacuar": animKind = speedRatio > 0.14 ? "walk" : "rest"; break;
            case "brincar": animKind = "play"; break;
            case "limpar": animKind = "groom"; break;
            case "migrar": animKind = medium === "fly" ? "fly" : medium === "swim" ? "swim" : "run"; break;
            default:
              animKind = speedRatio > 0.14 ? (running ? "run" : "walk") : "idle";
          }
          if (medium === "swim" && (animKind === "walk" || animKind === "run" || animKind === "idle")) {
            animKind = "swim";
          } else if (medium === "fly" && (animKind === "walk" || animKind === "run" || animKind === "idle")) {
            animKind = "fly";
          }
          poseCreature(a.rig, {
            kind: animKind,
            time: t,
            phase: a.walkPhase,
            speed: animKind === "run" ? speedRatio : a.walkAmount,
            seed: a.phase,
            dt: agentDt,
            bank: a.bank,
          });
          // Bioluminescence: darkness is the local night (cold zone,
          // polar night, after sunset) and deep water counts as dark
          // even at noon. Courtship, fights and flight flare the light;
          // sleep dims it and death puts it out.
          if (hasBioluminescence(g)) {
            const darkness = Math.max(
              1 - dayness,
              g.habitat === "water" || a.pos.y < -0.35 ? 0.8 : 0,
              cloudCover * 0.35,
            );
            const excitement = a.state === "morto" ? 0
              : a.state === "cortejar" || a.state === "acasalar" ? 0.8
                : a.state === "brigar" || a.state === "defender" || a.state === "fugir" || a.state === "cacar" ? 1
                  : a.state === "dormir" || a.state === "descansar" ? 0.12
                    : t < a.callUntil ? 0.65 : 0.3;
            a.glowLevel = a.state === "morto"
              ? updateBioluminescence(a.rig.glow, g, 0, t, 0, a.phase)
              : updateBioluminescence(a.rig.glow, g, darkness, t, excitement, a.phase);
          } else {
            a.glowLevel = 0;
          }
          // Growth: the filhote model (big head/eyes, stubby legs,
          // bud ornaments) melts into the adult as it ages, and the
          // whole animal scales up with it.
          if (a.state !== "morto") syncRigAge(a);
          {
            const growth = ageFracNow < 0.15 ? 0.4 + (ageFracNow / 0.15) * 0.34
              : ageFracNow < 0.3 ? 0.74 + ((ageFracNow - 0.15) / 0.15) * 0.26 : 1;
            const pregnantScale = a.pregnantUntil > 0 ? 1.06 : 1;
            a.rig.group.scale.setScalar(growth * pregnantScale);
            if (a.state === "brincar" && medium === "land") {
              a.pos.y += Math.abs(Math.sin(t * 4.6 + a.phase)) * 0.28;
            }
          }

          // Nest/shelter built by rational, social or parental species.
          if (!a.parked && a.state !== "morto"
            && (g.reasoning >= 0.7 || g.life.parentalCare > 0.45)
            && (a.state === "descansar" || a.state === "dormir" || a.state === "cuidar" || a.state === "cortejar")
            && !a.nest) {
            a.nest = { x: a.pos.x, z: a.pos.z };
          }
          if (a.nest && !a.parked && dist2D(a.pos.x, a.pos.z, a.nest.x, a.nest.z) < 70) {
            a.nestMesh.visible = true;
            const nestScale = 0.8 + g.size * 0.55;
            a.nestMesh.scale.setScalar(nestScale);
            a.nestMesh.position.set(a.nest.x, groundH(a.nest.x, a.nest.z) + 0.05, a.nest.z);
          } else {
            a.nestMesh.visible = false;
          }

          // ---- Visible grazing/plankton patch at the food point.
          if (a.foodPoint && (a.state === "buscar-comida" || a.state === "comer") && !a.parked) {
            const fp = a.foodPoint;
            a.grazePatch.visible = true;
            a.grazePatch.position.set(fp.x, groundH(fp.x, fp.z) + (fp.kind === "plancton" ? 0.55 : 0.02), fp.z);
            // Colour of the region's ground food; the patch shrinks as
            // the animal eats it down.
            const b = biomeAtWorld(fp.x, fp.z, groundH(fp.x, fp.z));
            a.patchMat.color.setHex(fp.kind === "plancton" ? 0x2e9e6b : b.color).offsetHSL(0, 0.08, 0.03);
            const eaten = a.state === "comer" ? Math.max(0.35, a.hunger) : 1;
            a.grazePatch.scale.set(1.15, eaten, 1.15);
          } else {
            a.grazePatch.visible = false;
          }

          // ---- Need indicator over the animal. It stays up for the
          // whole trip to the food/water and while eating/drinking,
          // and only clears once the need is actually satiated — a
          // still-hungry animal never loses its icon mid-walk.
          const meatMeal = g.diet === "carnivore" || a.carcass !== null;
          const kind = a.state === "morto" || a.parked || a === lifeAgent ? ""
            : a.state === "brigar" || a.state === "defender" ? "briga"
            : a.state === "cacar" || a.state === "fugir" ? "alerta"
            : a.state === "aguardar-bando"
              ? (a.migrationStopReason === "morte" ? "alerta" : "rota")
            : a.migrationPartyId > 0 && nearDeath(a) ? "doente"
            : a.state === "migrar" ? "rota"
            : a.state === "cortejar" || a.state === "acasalar" || a.state === "cuidar" ? "coracao"
            : a.state === "dormir" ? "sono"
            : a.sickness > 0.42 ? "doente"
            : a.state === "buscar-agua" || a.state === "beber" ? "agua"
            : a.state === "buscar-comida" || a.state === "comer" ? (meatMeal ? "carne" : "folha")
            : a.state === "evacuar" ? "necessidades"
            : a.state === "regular" ? "termometro"
            : a.state === "limpar" ? "banho"
            : a.state === "brincar" ? "brincar"
            : a.state === "explorar" && g.reasoning >= 0.7 ? "cerebro"
            : t < a.callUntil ? "chamada"
            : a.thirst > 0.5 && g.habitat !== "water" ? "agua"
            : a.hunger > 0.42 ? (meatMeal ? "carne" : "folha")
            : a.state === "descansar" ? "sono"
            : "";
          if (kind === "") {
            a.indicator.visible = false;
            a.indicatorKind = "";
          } else {
            if (kind !== a.indicatorKind) {
              a.indicatorKind = kind;
              (a.indicator.material as THREE.SpriteMaterial).map = indicatorTexture(kind);
              (a.indicator.material as THREE.SpriteMaterial).needsUpdate = true;
            }
            a.indicator.visible = true;
            // Grow with distance so the need stays readable across the
            // plain, like a marker — hunger you cannot see is hunger
            // the player cannot verify.
            const camDist = a.pos.distanceTo(camera.position);
            const s = THREE.MathUtils.clamp(camDist * 0.052, 0.85 + g.size * 0.28, 3.4);
            a.indicator.scale.set(s, s, 1);
            a.indicator.position.set(
              a.pos.x,
              a.pos.y + a.rig.bodyHeight + 0.85 + Math.sin(t * 2.4 + a.phase) * 0.08,
              a.pos.z,
            );
          }
        }

        // Glowing plants + pooled bioluminescence lights. Plants shine
        // by the same darkness curve as the animals (underwater algae
        // glow even at noon); the nearest glowing beings — animal or
        // plant — borrow one of the pooled point lights so their light
        // actually spills onto the ground and whoever is near.
        {
          const darkness = Math.max(1 - dayness, cloudCover * 0.35);
          type GlowSource = { x: number; y: number; z: number; level: number; hue: number; dist: number };
          const sources: GlowSource[] = [];
          for (const plant of glowingPlants) {
            const dist = Math.hypot(plant.x - camera.position.x, plant.z - camera.position.z);
            if (dist > (qualityTier >= 2 ? 70 : 105)) continue; // too far to read; refreshes on approach
            if (qualityTier >= 2 && dist > 34 && frameSeq % 2 === 0) continue;
            const level = updateBioluminescence(
              plant.glow, plant.genome,
              plant.underwater ? Math.max(darkness, 0.82) : darkness,
              t, 0.25, plant.seed,
            );
            if (level > 0.04) {
              if (dist < 55) {
                sources.push({
                  x: plant.x, y: plant.y, z: plant.z, level,
                  hue: normalizeBioluminescence(plant.genome.bioluminescence).hue, dist,
                });
              }
            }
          }
          for (const a of agents) {
            if (a.parked || a.glowLevel <= 0.04) continue;
            const dist = Math.hypot(a.pos.x - camera.position.x, a.pos.z - camera.position.z);
            if (dist < 55) {
              sources.push({
                x: a.pos.x,
                y: a.pos.y + Math.max(0.5, a.rig.bodyHeight * 0.55),
                z: a.pos.z,
                level: a.glowLevel,
                hue: normalizeBioluminescence(a.sp.genome.bioluminescence).hue,
                dist,
              });
            }
          }
          sources.sort((p, q) => p.dist - q.dist);
          glowLights.forEach((light, i) => {
            const src = sources[i];
            if (!src) {
              light.intensity = 0;
              return;
            }
            light.position.set(src.x, src.y, src.z);
            light.color.setHSL(src.hue, 0.92, 0.62);
            light.intensity = src.level * Math.max(darkness, 0.35) * 26;
            light.distance = 13 + src.level * 11;
          });
        }

        // Particles & ripples.
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i]!;
          p.life += dt;
          if (p.life >= p.maxLife) {
            scene.remove(p.mesh);
            if (particlePool.length < 160) particlePool.push(p.mesh);
            particles.splice(i, 1);
            continue;
          }
          p.vel.y -= dt * 2.6;
          p.mesh.position.addScaledVector(p.vel, dt);
          const fade = 1 - p.life / p.maxLife;
          p.mesh.scale.setScalar(0.6 + fade * 0.7);
        }
        for (let i = ripples.length - 1; i >= 0; i--) {
          const r = ripples[i]!;
          r.life += dt;
          if (r.life > 1.4) {
            scene.remove(r.mesh);
            (r.mesh.material as THREE.Material).dispose();
            ripples.splice(i, 1);
            continue;
          }
          const s = 1 + r.life * 3.2;
          r.mesh.scale.set(s, s, 1);
          (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - r.life / 1.4);
        }

        updateMigrationRouteLines(t);
        renderer.render(scene, camera);
        if (frameSeq % 30 === 0) {
          (window as unknown as { __surfacePerf?: unknown }).__surfacePerf = {
            tier: qualityTier,
            tierLabel: tier().label,
            mode: appliedQualityMode,
            drawCalls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
            chunks: chunks.size,
            queuedChunks: chunkQueue.length,
            pixelRatio: renderer.getPixelRatio(),
          };
        }
      } catch {
        /* keep the loop alive */
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      for (const a of agents) {
        scene.remove(a.indicator);
        (a.indicator.material as THREE.Material).dispose();
        scene.remove(a.grazePatch);
        a.patchMat.dispose();
        scene.remove(a.nestMesh);
      }
      for (const p of particles) scene.remove(p.mesh);
      for (const r of ripples) {
        scene.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
      }
      for (const key of [...chunks.keys()]) disposeChunk(key);
      scene.remove(routeLine);
      routeLineGeo.dispose();
      (routeLine.material as THREE.Material).dispose();
      scene.remove(routeDots);
      routeDotGeo.dispose();
      (routeDots.material as THREE.Material).dispose();
      for (const marker of routeMarkers) {
        scene.remove(marker);
        marker.geometry.dispose();
        (marker.material as THREE.Material).dispose();
      }
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      window.removeEventListener("surface-weather", onWeatherCommand);
      window.removeEventListener("surface-individual", onIndividualCommand);
      window.removeEventListener("surface-force-migration", onForceMigration);
      cbRef.current.onIndividualHud?.(null);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      renderer.dispose();
      mount.removeChild(el);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // No species/temperature/water dependency: births, extinctions,
    // fixed mutations and catastrophe climate shifts are absorbed in
    // place (regional pool + worldRef), so the player's walk across
    // the planet is never reset by evolution happening around them.
  }, [world.id, world.seed, world.starType, world.rotationHours, body, zone, editsKey]);

  // Touch joystick + vertical buttons write into moveRef via window events
  // dispatched by the overlay in App (keeps this component self-contained).
  useEffect(() => {
    const onMove = (e: Event) => {
      const d = (e as CustomEvent<{ x: number; y: number; vert: number }>).detail;
      moveRef.current = { x: d.x, y: d.y, vert: d.vert };
    };
    window.addEventListener("surface-move", onMove);
    return () => window.removeEventListener("surface-move", onMove);
  }, []);

  return <div ref={mountRef} className="absolute inset-0" aria-label="Superfície do planeta" />;
}

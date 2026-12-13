import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
AlertTriangle, Beef, CloudRain, Crosshair, CloudSun, Droplets, Eye, Gamepad2, Globe, Heart, Leaf, Megaphone,
Gauge, Map as MapIcon, Moon, Pause, Play, RotateCw, Route, Smartphone, Sparkles, Sun, Swords, Tornado, Video, Waves, Wind, X, Zap,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
TOTAL_EXTINCTION, applyCatastrophe, assignHomeZones, cellProgress, evolveStep, formatYears, hasMigrationRoute, iceCover, isLegacyAssetGenome,
legacyAssetGenome, microbeGenome, MIGRATION_PURPOSE_ACTION, mulberry32, normalizeTerrainMap, randomMultiGenome, randomPlantGenome,
sanitizeForHabitat, speciesAllowedByPlayer, speciesName, starDef, suggestFamilies,
type Atmosphere, type CatastropheDef, type CatastropheOutcome, type FamilyData, type Genome, type IndividualAction, type IndividualHud, type IndividualStatus, type SpeciesData, type SpeciesMigrationStatus, type TerrainEdit, type TerrainMap, type WorldData,
} from "./sim";
import { SpaceView } from "./SpaceView";
import { SurfaceView, type SurfaceQuality, type Zone } from "./SurfaceView";
import { formatKaometros } from "./kaometro";
import { viewRotation } from "./rotation";
import { BiologySheet, CreateWorld, Drawer, SpeciesEditor } from "./panels";
import { CellPhase } from "./CellPhase";
import { TerrainMapEditor } from "./TerrainMapEditor";

type WorldRow = ApiResponse<typeof api, "listWorlds">["worlds"][number];
type SpeciesRow = ApiResponse<typeof api, "listSpecies">["species"][number];

const SPEEDS = [
  { label: "10 mil", years: 10_000 },
  { label: "100 mil", years: 100_000 },
  { label: "1 mi", years: 1_000_000 },
  { label: "10 mi", years: 10_000_000 },
  { label: "50 mi", years: 50_000_000 },
];

const toWorld = (w: WorldRow): WorldData => ({ ...w, atmosphere: w.atmosphere as Atmosphere, terrainMap: normalizeTerrainMap(w.terrainMap) });
const toSpecies = (s: SpeciesRow): SpeciesData => ({ ...s, stage: s.stage as "microbe" | "multi", genome: s.genome as Genome });

let noticeSeq = 0;

export function App() {
  const queryClient = useQueryClient();
  const worldsQuery = useQuery({ queryKey: ["worlds"], queryFn: () => api.listWorlds({}) });
  const worlds = (worldsQuery.data?.worlds ?? []).map(toWorld);

  const [worldId, setWorldId] = useState<number | null>(null);
  const world = worlds.find((w) => w.id === worldId) ?? null;

  const speciesQuery = useQuery({
    queryKey: ["species", worldId],
    queryFn: () => api.listSpecies({ worldId: worldId! }),
    enabled: worldId != null,
  });
  const familiesQuery = useQuery({
    queryKey: ["families", worldId],
    queryFn: () => api.listFamilies({ worldId: worldId! }),
    enabled: worldId != null,
  });
  const families: FamilyData[] = familiesQuery.data?.families ?? [];

  // --- Simulation state (client-driven, persisted periodically) ---
  const [localSpecies, setLocalSpecies] = useState<SpeciesData[] | null>(null);
  const localSpeciesRef = useRef<SpeciesData[] | null>(null);
  localSpeciesRef.current = localSpecies;
  const loadedForRef = useRef<number | null>(null);
  const ageRef = useRef(0);
  const [displayAge, setDisplayAge] = useState(0);
  const dirtyRef = useRef<Set<number>>(new Set());
  const genomeDirtyRef = useRef<Set<number>>(new Set());
  const tickBusyRef = useRef(false);

  const [brush, setBrush] = useState<{ radius: number; delta: number; biome: string | null } | null>(null);
  const [terrainMapOpen, setTerrainMapOpen] = useState(false);

  const [mode, setMode] = useState<"space" | "surface">("space");
  const modeRef = useRef<"space" | "surface">("space");
  modeRef.current = mode;
  const [surfaceBody, setSurfaceBody] = useState("planeta");
  const [surfaceZone, setSurfaceZone] = useState<Zone | null>(null);
  const [siteInfo, setSiteInfo] = useState<{ biome: string; detail: string }>({ biome: "", detail: "" });
  const [zoneChooser, setZoneChooser] = useState(false);
  const [moonSheet, setMoonSheet] = useState<number | null>(null);

  const [running, setRunning] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(2);
  const [drawer, setDrawer] = useState<null | "planeta" | "especies" | "vida" | "mundos" | "catastrofes" | "terreno">(null);
  const [catastropheAlert, setCatastropheAlert] = useState<CatastropheOutcome | null>(null);
  // Only the species killed by the MOST RECENT catastrophe are ever shown
  // as extinct — never the world's whole extinct list. `lastDeaths` feeds
  // the species tab section; `deathFilter` is set when the player taps
  // "ver as espécies mortas neste evento" on the catastrophe notification.
  const [lastDeaths, setLastDeaths] = useState<{ label: string; ids: number[] } | null>(null);
  const [deathFilter, setDeathFilter] = useState<{ label: string; ids: number[] } | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // Live state of the individual tapped on the surface (hunger/thirst/what
  // it is doing), shown in the biology sheet. Null when selecting from orbit.
  const [individualStatus, setIndividualStatus] = useState<IndividualStatus | null>(null);
  const [notices, setNotices] = useState<{ id: number; text: string }[]>([]);
  const [eventLog, setEventLog] = useState<{ age: number; text: string }[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [editor, setEditor] = useState<{ speciesId: number | null; name: string; genome: Genome; familyId: number | null } | null>(null);
  const [editorError, setEditorError] = useState("");
  const [cellPhaseOpen, setCellPhaseOpen] = useState(true);
  const [weatherMenuOpen, setWeatherMenuOpen] = useState(false);
  // Qualidade da exploração/controle (Automática por padrão: mede o
  // FPS e alivia resolução/distância sozinha em celular fraco).
  const [surfaceQuality, setSurfaceQuality] = useState<SurfaceQuality>(() => {
    try {
      const v = window.localStorage.getItem("simulador-qualidade");
      return v === "leve" || v === "bonita" ? v : "automatica";
    } catch { return "automatica"; }
  });
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [qualityInfo, setQualityInfo] = useState("");
  const pickQuality = (q: SurfaceQuality) => {
    setSurfaceQuality(q);
    setQualityMenuOpen(false);
    try { window.localStorage.setItem("simulador-qualidade", q); } catch { /* sem storage */ }
  };
  // Acompanhar/jogar com um indivíduo: live HUD streamed from the surface.
  const [individualHud, setIndividualHud] = useState<IndividualHud | null>(null);
  // Migração: estado vivo vindo da superfície (indo / no destino /
  // voltando) e o pedido do botão "Forçar migração agora".
  const [migrationStatuses, setMigrationStatuses] = useState<SpeciesMigrationStatus[]>([]);
  const [forceMigrationRequest, setForceMigrationRequest] = useState<{ speciesId: number; nonce: number } | null>(null);
  const [forcedMigrationSpeciesId, setForcedMigrationSpeciesId] = useState<number | null>(null);
  const [orientationDismissed, setOrientationDismissed] = useState(false);
  // Modo horizontal dentro do jogo: gira a tela do jogo 90° dentro da
  // viewport vertical (o app hospedeiro trava em retrato). Virando o
  // celular de lado, o jogo aparece na horizontal em tela cheia.
  const [rotated, setRotated] = useState(false);
  useEffect(() => { viewRotation.rotated = rotated; }, [rotated]);
  // Tamanho real da área do jogo, medido em pixels. O giro usa esses
  // números, nunca unidades dvh/dvw: num WebView que não conhece essas
  // unidades, largura/altura/transform caíam para automático e a tela
  // colapsava no fundo preto. Também nada de tela cheia nem trava de
  // orientação aqui: dentro do app hospedeiro (que trava em retrato)
  // pedir tela cheia no Android pode apagar a tela — o giro interno
  // sozinho já resolve.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [frameSize, setFrameSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight;
      setFrameSize((s) => (s.w === w && s.h === h ? s : { w, h }));
      // Se a área ficar horizontal de verdade (o aparelho girou
      // livre), o modo girado sai sozinho para não girar duas vezes.
      if (w > h) setRotated(false);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
    // A moldura só existe depois que os mundos carregam (antes disso a
    // tela é o "Carregando…"), então remede quando ela aparece.
  }, [worldsQuery.isPending]);
  const sendIndividual = (detail: { kind: string; action?: IndividualAction; value?: boolean }) => {
    window.dispatchEvent(new CustomEvent("surface-individual", { detail }));
  };

  const selected = localSpecies?.find((s) => s.id === selectedId) ?? null;
  const aliveCount = localSpecies?.filter((s) => !s.extinct).length ?? 0;

  const pushNotice = (text: string) => {
    const id = ++noticeSeq;
    setNotices((n) => [...n.slice(-2), { id, text }]);
    window.setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), 7000);
  };
  const logEvent = (text: string) => setEventLog((l) => [{ age: ageRef.current, text }, ...l].slice(0, 40));

  // Auto-select the first world.
  useEffect(() => {
    if (worldId == null && worlds.length > 0) setWorldId(worlds[0]!.id);
  }, [worlds, worldId]);

  // Load species + age when entering a world.
  useEffect(() => {
    if (worldId == null || !speciesQuery.data) return;
    if (loadedForRef.current === worldId) return;
    loadedForRef.current = worldId;
    const w = worlds.find((x) => x.id === worldId);
    ageRef.current = w?.ageYears ?? 0;
    setDisplayAge(ageRef.current);
    // Repair pass for species saved by older builds: their stored genomes
    // never passed through the habitat anatomy lock, so the saved record
    // itself can carry aquatic parts on a land animal (fins on a
    // terrestrial species, a full fin set on an amphibious one). Re-run
    // the same sanitize the editor and evolution use; whatever actually
    // changes is marked dirty so the corrected genome is written back
    // over the saved one by the periodic persist.
    const loaded = speciesQuery.data.species.map(toSpecies);
    const repairedIds: number[] = [];
    for (const sp of loaded) {
      if (sp.stage !== "multi") continue;
      // Species saved before the asset catalogue all carry the default
      // face — that is why every animal looked the same. Give each one
      // its own deterministic asset combination and write it back.
      const fixed = isLegacyAssetGenome(sp.genome)
        ? legacyAssetGenome(sp.genome, sp.id)
        : sanitizeForHabitat(sp.genome);
      if (JSON.stringify(fixed) !== JSON.stringify(sp.genome)) {
        sp.genome = fixed;
        repairedIds.push(sp.id);
      }
    }
    setLocalSpecies(loaded);
    setSelectedId(null);
    setLastDeaths(null);
    setDeathFilter(null);
    setCatastropheAlert(null);
    setMode("space");
    dirtyRef.current.clear();
    genomeDirtyRef.current.clear();
    for (const id of repairedIds) {
      dirtyRef.current.add(id);
      genomeDirtyRef.current.add(id);
    }
    if (repairedIds.length > 0) {
      pushNotice(`Modelos atualizados em ${repairedIds.length} ${repairedIds.length === 1 ? "espécie salva" : "espécies salvas"}: cada uma ganhou sua própria combinação de assets (cara, olhos, boca, cauda) e a anatomia foi conferida com o habitat.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speciesQuery.data, worldId]);

  // --- Mutations ---
  const fail = (what: string) => () => pushNotice(`Não foi possível ${what}. Tente de novo.`);
  const updateSpeciesMut = useMutation({
    mutationFn: async (args: Parameters<typeof api.updateSpecies>[0]) => await api.updateSpecies(args),
    onError: fail("salvar a espécie"),
  });
  const createSpeciesMut = useMutation({
    mutationFn: async (args: Parameters<typeof api.createSpecies>[0]) => await api.createSpecies(args),
    onError: fail("criar a espécie"),
  });
  const updateWorldMut = useMutation({
    mutationFn: async (args: Parameters<typeof api.updateWorld>[0]) => await api.updateWorld(args),
    onError: fail("salvar o planeta"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["worlds"] }),
  });
  const enablePlayerOnlyMut = useMutation({
    mutationFn: async (args: Parameters<typeof api.enablePlayerSpeciesOnly>[0]) => await api.enablePlayerSpeciesOnly(args),
    onError: fail("ligar a opção de espécies do player"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["worlds"] }),
  });
  const deleteWorldMut = useMutation({
    mutationFn: async (id: number) => await api.deleteWorld({ id }),
    onError: fail("apagar o mundo"),
    onSuccess: (_r, id) => {
      queryClient.invalidateQueries({ queryKey: ["worlds"] });
      if (id === worldId) { setWorldId(null); loadedForRef.current = null; setLocalSpecies(null); }
    },
  });
  const deleteSpeciesMut = useMutation({
    mutationFn: async (id: number) => await api.deleteSpecies({ id }),
    onError: fail("excluir a espécie"),
    onSuccess: (_r, id) => {
      setLocalSpecies((l) => (l ? l.filter((s) => s.id !== id) : l));
      if (selectedId === id) setSelectedId(null);
    },
  });

  const persistBusyRef = useRef(false);
  const persistDirty = () => {
    if (!world || persistBusyRef.current) return;
    persistBusyRef.current = true;
    void (async () => {
      try {
        // Throttled queue: a world can have dozens of dirty species (the
        // legacy face repair touches all of them at once) and firing every
        // save simultaneously gets the actions endpoint to refuse requests.
        // Save in small batches, cap each cycle, keep the rest dirty for
        // the next cycle.
        const ids = [...dirtyRef.current].slice(0, 24);
        for (let i = 0; i < ids.length; i += 3) {
          await Promise.all(ids.slice(i, i + 3).map(async (id) => {
            const sp = localSpeciesRef.current?.find((s) => s.id === id);
            if (!sp) { dirtyRef.current.delete(id); genomeDirtyRef.current.delete(id); return; }
            const withGenome = genomeDirtyRef.current.has(id);
            const ok = await updateSpeciesMut.mutateAsync({
              id: sp.id, population: sp.population, extinct: sp.extinct,
              ...(withGenome ? { genome: sp.genome, mutation: sp.mutation } : {}),
            }).then(() => true).catch(() => false);
            if (ok) { dirtyRef.current.delete(id); genomeDirtyRef.current.delete(id); }
          }));
        }
        updateWorldMut.mutate({ id: world.id, ageYears: Math.floor(ageRef.current), seeded: world.seeded });
      } finally {
        persistBusyRef.current = false;
      }
    })();
  };
  const persistRef = useRef(persistDirty);
  persistRef.current = persistDirty;

  // --- Evolution engine loop ---
  // Runs in BOTH modes now: while the player walks the open surface the
  // species keep evolving too — faster, and only WITHIN each species
  // (gradual mutations spreading and fixing), never branching into a new
  // species/subspecies under the player's feet.
  useEffect(() => {
    if (!world || localSpecies == null) return;
    let ticks = 0;
    const iv = window.setInterval(() => {
      if (!running) return;
      const advance = SPEEDS[speedIdx]!.years * 0.2;
      ageRef.current += advance;
      ticks++;
      // Na superfície, redesenhar a interface 5x/s e rodar a evolução
      // a cada 1,2s competia com o 3D e travava a exploração/controle.
      // O tempo passa na mesma velocidade: a evolução roda em passos
      // maiores e mais espaçados (5s) e o relógio da tela atualiza a
      // cada 2s.
      if (mode !== "surface" || ticks % 10 === 0) setDisplayAge(ageRef.current);
      const every = mode === "surface" ? 25 : 12;
      if (ticks % every === 0 && !tickBusyRef.current) {
        void runEvolution(advance * every);
      }
    }, 200);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world?.id, running, speedIdx, mode, localSpecies == null]);

  useEffect(() => {
    const iv = window.setInterval(() => persistRef.current(), 15000);
    return () => window.clearInterval(iv);
  }, []);

  const applyCatastropheClimate = (outcome: CatastropheOutcome) => {
    if (!world) return;
    const patch: { tempC?: number; waterPct?: number } = {};
    if (outcome.def.tempDelta !== 0) patch.tempC = Math.max(-80, Math.min(120, Math.round(world.tempC + outcome.def.tempDelta)));
    if (outcome.def.waterDelta !== 0) patch.waterPct = Math.max(0, Math.min(100, Math.round(world.waterPct + outcome.def.waterDelta)));
    if (patch.tempC != null || patch.waterPct != null) updateWorldMut.mutate({ id: world.id, ...patch });
  };

  const handleCatastrophe = (outcome: CatastropheOutcome) => {
    setCatastropheAlert(outcome);
    setLastDeaths({ label: outcome.def.name, ids: outcome.extinctIds });
    pushNotice(outcome.text);
    logEvent(outcome.text);
    for (const name of outcome.extinctNames) logEvent(`${name} foi extinta por: ${outcome.def.name.toLowerCase()}.`);
    applyCatastropheClimate(outcome);
  };

  // The player's absolute button: every living species in the world —
  // planet, moons and microbes — goes extinct at once, no survival roll.
  const killAllSpecies = () => {
    const list = localSpeciesRef.current;
    if (!world || !list) return;
    const outcome = applyCatastrophe(list, TOTAL_EXTINCTION, mulberry32(1));
    const next = list.map((sp) => {
      const u = outcome.updates.find((x) => x.id === sp.id);
      return u ? { ...sp, population: 0, extinct: true, mutation: null } : sp;
    });
    for (const u of outcome.updates) { dirtyRef.current.add(u.id); genomeDirtyRef.current.add(u.id); }
    setLocalSpecies(next);
    setSelectedId(null);
    handleCatastrophe(outcome);
    persistRef.current();
    updateWorldMut.mutate({ id: world.id, seeded: false });
  };

  const triggerCatastrophe = (def: CatastropheDef) => {
    const list = localSpeciesRef.current;
    if (!world || !list) return;
    const rng = mulberry32((world.seed ^ Math.floor(ageRef.current) ^ 0xca7a) >>> 0);
    const outcome = applyCatastrophe(list, def, rng);
    const next = list.map((s) => {
      const u = outcome.updates.find((x) => x.id === s.id);
      return u ? { ...s, population: u.population, extinct: u.extinct } : s;
    });
    for (const u of outcome.updates) dirtyRef.current.add(u.id);
    setLocalSpecies(next);
    handleCatastrophe(outcome);
    persistRef.current();
  };

  async function runEvolution(years: number) {
    const list = localSpeciesRef.current;
    if (!world || !list || tickBusyRef.current) return;
    tickBusyRef.current = true;
    try {
      const rng = mulberry32((world.seed ^ Math.floor(ageRef.current / 1000)) >>> 0);
      const onSurface = modeRef.current === "surface";
      const res = evolveStep({ ...world, ageYears: ageRef.current }, list, years, rng, onSurface
        ? { mutationSpeed: 1.5, suppressSpeciation: true }
        : { mutationSpeed: 1 });
      const next = list.map((s) => {
        const u = res.updates.find((x) => x.id === s.id);
        if (!u) return s;
        return {
          ...s,
          population: u.population,
          extinct: u.extinct,
          ...(u.genome ? { genome: u.genome } : {}),
          ...(u.mutationChanged ? { mutation: u.mutation ?? null } : {}),
        };
      });
      for (const u of res.updates) {
        dirtyRef.current.add(u.id);
        if (u.genome || u.mutationChanged) genomeDirtyRef.current.add(u.id);
      }
      setLocalSpecies(next);
      if (res.catastrophe) {
        // Climate shifts and the alert banner; per-species extinction
        // events below are skipped for the catastrophe itself so the
        // log does not repeat the same deaths twice.
        applyCatastropheClimate(res.catastrophe);
        setCatastropheAlert(res.catastrophe);
        setLastDeaths({ label: res.catastrophe.def.name, ids: res.catastrophe.extinctIds });
        pushNotice(res.catastrophe.text);
      }
      const usedNames = new Set(next.map((s) => s.name));
      let creations = 0;
      for (const ev of res.events) {
        if (res.catastrophe && (ev.kind === "catastrophe" || ev.kind === "extinction")) {
          if (ev.kind === "catastrophe") logEvent(ev.text);
          continue;
        }
        logEvent(ev.text);
        if (ev.kind === "extinction" || ev.kind === "mutation"
          || ev.kind === "hybridization" || ev.kind === "merge") pushNotice(ev.text);
        // A species that just united into another: move the open biology
        // sheet to the united species instead of leaving it on the one
        // that ceased to exist separately.
        if (ev.kind === "merge" && ev.absorbedId != null && ev.survivorId != null) {
          const absorbedId = ev.absorbedId, survivorId = ev.survivorId;
          setSelectedId((prev) => (prev === absorbedId ? survivorId : prev));
        }
        if (ev.genome && creations < 3) {
          creations++;
          const name = speciesName(rng, usedNames);
          const created = await createSpeciesMut.mutateAsync({
            worldId: world.id,
            name,
            stage: ev.stage ?? "multi",
            genome: ev.genome,
            population: ev.stage === "microbe" ? 250_000
              : ev.kind === "multicellular" ? 30_000
                : ev.kind === "hybridization" ? 14_000 : 18_000,
            bornYear: Math.floor(ageRef.current),
            parentId: ev.parentId ?? null,
            origin: "evolution",
            // A hybrid born from created/permitted parents while both
            // options are on may live in this world — the player
            // allowed that cross by turning the option on.
            playerAllowed: ev.kind === "hybridization"
              && world.playerSpeciesOnly && world.crossbreedingEnabled,
            // Descendants stay in the parent's family; a hybrid stays
            // in the family both parents shared.
            familyId: (() => {
              const byId = new Map(next.map((s) => [s.id, s]));
              const parent = ev.parentId != null ? byId.get(ev.parentId) : undefined;
              if (parent?.familyId != null) return parent.familyId;
              const hybridParent = (ev.genome.hybridParents ?? [])
                .map((id) => byId.get(id)).find((s) => s?.familyId != null);
              return hybridParent?.familyId ?? null;
            })(),
          }).catch(() => null);
          if (created) {
            const sp = toSpecies(created.species);
            setLocalSpecies((l) => (l ? [...l, sp] : [sp]));
            if (ev.stage === "microbe") setCellPhaseOpen(true);
            pushNotice(ev.stage === "microbe"
              ? (ev.kingdom === "planta" ? `Células vegetais surgiram: ${name}. Veja elas se juntando na fase das células.` : `Células animais surgiram: ${name}. Veja elas se juntando na fase das células.`)
              : ev.kind === "multicellular"
                ? (ev.kingdom === "planta" ? `Primeiras plantas multicelulares: ${name}! As árvores vão evoluir daqui.` : `Vida multicelular surgiu: ${name}!`)
                : ev.kind === "hybridization" && ev.crossParentNames
                  ? `Nova espécie híbrida: ${name} — mistura de ${ev.crossParentNames[0]} × ${ev.crossParentNames[1]}`
                  : `Nova espécie: ${name}`);
            logEvent(`${ev.text} Surgiu ${name}.`);
          }
        }
      }
    } finally {
      tickBusyRef.current = false;
    }
  }

  // --- Terrain editing (brush stamps on the globe, persisted on the world) ---
  const terrainEditsRef = useRef<TerrainEdit[]>([]);
  const editsKey = world ? JSON.stringify(world.terrainEdits) : "";
  useEffect(() => {
    terrainEditsRef.current = world ? world.terrainEdits : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editsKey]);

  const saveTerrainEdits = (edits: TerrainEdit[]) => {
    if (!world) return;
    terrainEditsRef.current = edits;
    updateWorldMut.mutate({ id: world.id, terrainEdits: edits });
  };

  // Mapa 2D estilo WorldBox: salvar a pintura transcreve o terreno
  // para o mundo 3D (globo + superfície remontam com o mapa novo) e
  // fica salvo no mundo.
  const saveTerrainMap = (map: TerrainMap) => {
    if (!world) return;
    updateWorldMut.mutate({ id: world.id, terrainMap: map });
    pushNotice("Mapa salvo: o terreno pintado já vale no globo e andando na superfície — terra, areia, águas por nível e as plantas espalhadas.");
    logEvent("Você editou o terreno no mapa 2D (pincel estilo WorldBox).");
  };

  const applyTerrainTap = (dir: { x: number; y: number; z: number }) => {
    if (!world || !brush) return;
    if (terrainEditsRef.current.length >= 60) {
      pushNotice("Limite de edições de terreno atingido — apague alguma na aba Terreno.");
      return;
    }
    const edit: TerrainEdit = {
      id: Date.now() * 10 + Math.floor(Math.random() * 10),
      x: dir.x, y: dir.y, z: dir.z,
      radius: brush.radius, delta: brush.delta, biome: brush.biome,
    };
    saveTerrainEdits([...terrainEditsRef.current, edit]);
    pushNotice(brush.biome ? "Bioma pintado no terreno." : brush.delta > 0 ? "Terreno elevado." : "Terreno rebaixado.");
  };

  const toggleMutations = (enabled: boolean) => {
    if (!world) return;
    updateWorldMut.mutate({ id: world.id, mutationsEnabled: enabled });
    pushNotice(enabled
      ? "Mutações graduais ligadas: filhotes nascem com mini mutações e, se os portadores se reproduzirem e passarem elas aos filhos, ao longo de dezenas de milhões de anos a mudança pode virar o comum da espécie — sem virar outra espécie. Acontece também enquanto você explora a superfície."
      : "Mutações graduais desligadas: as espécies param de mudar aos poucos.");
  };

  // "Reprodução entre espécies semelhantes": activatable on its own.
  // On, it may happen even with playerSpeciesOnly on — but then only
  // between species already present that the player created or
  // permitted; with playerSpeciesOnly off, between any compatible
  // species. Off, no cross-species mating, hybrid species or union.
  const toggleCrossbreeding = (enabled: boolean) => {
    if (!world) return;
    updateWorldMut.mutate({ id: world.id, crossbreedingEnabled: enabled });
    pushNotice(!enabled
      ? "“Reprodução entre espécies semelhantes” desligada: espécies diferentes não cruzam mais — sem filhote híbrido na superfície, sem espécie híbrida e sem união de espécies."
      : world.playerSpeciesOnly
        ? "“Reprodução entre espécies semelhantes” ligada: mesmo com “apenas espécies criadas pelo player” ligada, as espécies semelhantes já presentes criadas ou permitidas por você podem cruzar entre si — mas só dentro da mesma família (aba Espécies, Famílias). Filhote híbrido, nova espécie híbrida ou a união das duas. Espécie da evolução sem permissão não entra."
        : "“Reprodução entre espécies semelhantes” ligada: espécies da mesma família podem cruzar — filhote híbrido na superfície e, com as gerações, uma nova espécie híbrida ou a união das duas numa só. Famílias diferentes não cruzam: organize e edite as famílias na aba Espécies.");
    logEvent(enabled
      ? (world.playerSpeciesOnly
        ? "Você ligou “reprodução entre espécies semelhantes”: só entre as espécies já presentes criadas ou permitidas por você."
        : "Você ligou “reprodução entre espécies semelhantes” para todas as espécies compatíveis.")
      : "Você desligou “reprodução entre espécies semelhantes”.");
  };

  // "Apenas espécies criadas pelo player": turning it on asks what to
  // do with the living evolved species the player never permitted —
  // permit them all, or extinguish them. From then on nothing new
  // arises on its own (evolveStep suppresses speciation and the cell
  // leap); only species the player creates, cells the player seeds,
  // and species the player permits may live. Cross-breeding is the
  // separate option's call: if it is on, it still happens here, but
  // only between those created/permitted species already present.
  const togglePlayerSpeciesOnly = async (enabled: boolean, existing: "permit" | "extinguish" = "permit") => {
    if (!world) return;
    if (!enabled) {
      updateWorldMut.mutate({ id: world.id, playerSpeciesOnly: false });
      pushNotice(world.crossbreedingEnabled
        ? "“Apenas espécies criadas pelo player” desligada: a evolução volta a criar espécies novas sozinha — especiação e salto das células. E a reprodução entre espécies semelhantes, que está ligada, agora pode acontecer com todas as espécies compatíveis."
        : "“Apenas espécies criadas pelo player” desligada: a evolução volta a criar espécies novas sozinha — especiação e salto das células. A reprodução entre espécies semelhantes continua desligada, do jeito que você deixou.");
      logEvent("Você desligou “apenas espécies criadas pelo player”: espécies novas voltam a surgir pela evolução.");
      return;
    }
    const res = await enablePlayerOnlyMut.mutateAsync({ worldId: world.id, existing }).catch(() => null);
    if (!res) return;
    const permitted = new Set(res.permittedIds);
    const extinguished = new Set(res.extinguishedIds);
    setLocalSpecies((l) => (l ? l.map((s) => {
      if (permitted.has(s.id)) return { ...s, playerAllowed: true };
      if (extinguished.has(s.id)) return { ...s, population: 0, extinct: true, mutation: null };
      return s;
    }) : l));
    if (selectedId != null && extinguished.has(selectedId)) setSelectedId(null);
    if (extinguished.size > 0) {
      setLastDeaths({ label: "Apenas espécies criadas pelo player", ids: res.extinguishedIds });
    }
    const crossNote = world.crossbreedingEnabled
      ? " A reprodução entre espécies semelhantes continua ligada, mas agora só entre as espécies já presentes criadas ou permitidas por você."
      : " A reprodução entre espécies semelhantes está desligada.";
    pushNotice((existing === "permit" && permitted.size > 0
      ? `“Apenas espécies criadas pelo player” ligada: as ${permitted.size} ${permitted.size === 1 ? "espécie que já vivia foi permitida" : "espécies que já viviam foram permitidas"} por você, e nenhuma espécie nova surge mais sozinha — só vivem as que você criar, as células que você semear e as que você permitir.`
      : extinguished.size > 0
        ? `“Apenas espécies criadas pelo player” ligada: ${extinguished.size} ${extinguished.size === 1 ? "espécie não permitida foi extinta" : "espécies não permitidas foram extintas"}, e nenhuma espécie nova surge mais sozinha — só vivem as que você criar, as células que você semear e as que você permitir.`
        : "“Apenas espécies criadas pelo player” ligada: nenhuma espécie nova surge mais sozinha — só vivem as que você criar no editor, as células que você semear e as que você permitir na aba Espécies.") + crossNote);
    logEvent(existing === "permit" && permitted.size > 0
      ? `Você ligou “apenas espécies criadas pelo player” e permitiu as ${permitted.size} espécies da evolução que já viviam.`
      : extinguished.size > 0
        ? `Você ligou “apenas espécies criadas pelo player”: ${extinguished.size} espécies não permitidas foram extintas.`
        : "Você ligou “apenas espécies criadas pelo player”.");
  };

  // Permit (or revoke permission for) one evolved species. Revoking
  // while the option is on means it may no longer live: it goes
  // extinct on the spot. With the option off it is just a flag waiting
  // for the next time the option is turned on.
  const setSpeciesPermission = async (s: SpeciesData, allowed: boolean) => {
    if (!world) return;
    if (allowed) {
      const updated = await updateSpeciesMut.mutateAsync({ id: s.id, playerAllowed: true }).catch(() => null);
      if (!updated) return;
      setLocalSpecies((l) => (l ? l.map((x) => (x.id === s.id ? { ...x, playerAllowed: true } : x)) : l));
      pushNotice(`${s.name} agora é permitida por você: pode viver neste mundo mesmo com “apenas espécies criadas pelo player” ligada.`);
      logEvent(`Você permitiu a espécie ${s.name} de existir.`);
      return;
    }
    if (world.playerSpeciesOnly && !s.extinct) {
      const updated = await updateSpeciesMut.mutateAsync({
        id: s.id, playerAllowed: false, population: 0, extinct: true, mutation: null,
      }).catch(() => null);
      if (!updated) return;
      setLocalSpecies((l) => (l ? l.map((x) => (x.id === s.id
        ? { ...x, playerAllowed: false, population: 0, extinct: true, mutation: null }
        : x)) : l));
      if (selectedId === s.id) setSelectedId(null);
      setLastDeaths({ label: "Permissão revogada", ids: [s.id] });
      pushNotice(`Permissão de ${s.name} revogada: com “apenas espécies criadas pelo player” ligada, ela não pode mais viver neste mundo e foi extinta.`);
      logEvent(`Você revogou a permissão de ${s.name}: extinta.`);
      return;
    }
    const updated = await updateSpeciesMut.mutateAsync({ id: s.id, playerAllowed: false }).catch(() => null);
    if (!updated) return;
    setLocalSpecies((l) => (l ? l.map((x) => (x.id === s.id ? { ...x, playerAllowed: false } : x)) : l));
    pushNotice(`${s.name} não é mais permitida por você. Ela continua viva enquanto a opção estiver desligada; se você ligar “apenas espécies criadas pelo player”, vai precisar permitir ela de novo ou ela será extinta.`);
  };

  // --- Families: who may cross with whom ---
  // Cross-species reproduction only happens inside one family. The
  // player creates families and adds/removes species by hand; the
  // organize button suggests families by ancestry and similarity.
  const refreshFamilies = () => queryClient.invalidateQueries({ queryKey: ["families", worldId] });
  const createFamily = async (name: string) => {
    if (!world) return;
    const colorHue = (families.length * 0.17 + 0.45) % 1;
    const res = await api.createFamily({ worldId: world.id, name: name.trim(), colorHue }).catch(() => null);
    if (!res) { pushNotice("Não foi possível criar a família. Tente de novo."); return; }
    refreshFamilies();
    pushNotice(`Família criada: ${res.family.name}. Adicione espécies a ela para elas poderem cruzar entre si.`);
    logEvent(`Você criou a família ${res.family.name}.`);
  };
  const renameFamily = async (family: FamilyData, name: string) => {
    if (name.trim() === family.name) return;
    const res = await api.updateFamily({ id: family.id, name: name.trim() }).catch(() => null);
    if (!res) { pushNotice("Não foi possível renomear a família. Tente de novo."); return; }
    refreshFamilies();
  };
  const deleteFamily = async (family: FamilyData) => {
    const res = await api.deleteFamily({ id: family.id }).catch(() => null);
    if (!res) { pushNotice("Não foi possível apagar a família. Tente de novo."); return; }
    const orphaned = new Set(res.orphanedIds);
    setLocalSpecies((l) => (l ? l.map((s) => (orphaned.has(s.id) ? { ...s, familyId: null } : s)) : l));
    refreshFamilies();
    pushNotice(`Família ${family.name} apagada: ${res.orphanedIds.length} ${res.orphanedIds.length === 1 ? "espécie ficou" : "espécies ficaram"} sem família e não cruzam mais com outras espécies.`);
    logEvent(`Você apagou a família ${family.name}.`);
  };
  const setSpeciesFamily = async (s: SpeciesData, familyId: number | null) => {
    const updated = await updateSpeciesMut.mutateAsync({ id: s.id, familyId }).catch(() => null);
    if (!updated) return;
    setLocalSpecies((l) => (l ? l.map((x) => (x.id === s.id ? { ...x, familyId } : x)) : l));
    const family = families.find((f) => f.id === familyId);
    pushNotice(family
      ? `${s.name} agora é da família ${family.name}: só cruza com espécies dessa família.`
      : `${s.name} saiu da família: sem família, ela não cruza com nenhuma outra espécie.`);
  };
  const organizeFamilies = async () => {
    if (!world) return;
    const groups = suggestFamilies(localSpeciesRef.current ?? []);
    if (groups.length === 0) {
      pushNotice("Nenhuma espécie multicelular viva para organizar em famílias ainda.");
      return;
    }
    const res = await api.organizeFamilies({ worldId: world.id, groups }).catch(() => null);
    if (!res) { pushNotice("Não foi possível organizar as famílias. Tente de novo."); return; }
    const assignment = new Map(res.assignments.map((a) => [a.speciesId, a.familyId]));
    setLocalSpecies((l) => (l ? l.map((s) => (assignment.has(s.id) ? { ...s, familyId: assignment.get(s.id)! } : s)) : l));
    refreshFamilies();
    pushNotice(`Famílias organizadas: ${res.families.length} ${res.families.length === 1 ? "família criada" : "famílias criadas"} por parentesco e semelhança. Agora cada espécie só cruza dentro da própria família — dá para adicionar ou tirar espécies de cada família aqui na aba Espécies.`);
    logEvent(`Você organizou as espécies em ${res.families.length} famílias.`);
  };

  // --- Actions ---
  const seedLife = async (bodyTarget: string) => {
    if (!world) return;
    // Seeding life starts TWO cell lineages together: animal cells and
    // plant cells. Both show in the 2D cell phase, multiplying and
    // joining into colonies, and each becomes multicellular on its own
    // schedule — animals from one, plants/trees from the other.
    const rng = mulberry32(world.seed ^ Math.floor(ageRef.current) ^ 0x9e37);
    const usedNames = new Set((localSpeciesRef.current ?? []).map((s) => s.name));
    const createdNames: string[] = [];
    for (const kingdom of ["animal", "planta"] as const) {
      const g = microbeGenome(rng, kingdom);
      g.body = bodyTarget;
      const name = speciesName(rng, usedNames);
      const created = await createSpeciesMut.mutateAsync({
        worldId: world.id, name, stage: "microbe", genome: g,
        population: 250_000, bornYear: Math.floor(ageRef.current), parentId: null,
        origin: "seeded",
      }).catch(() => null);
      if (created) {
        const sp = toSpecies(created.species);
        setLocalSpecies((l) => (l ? [...l, sp] : [sp]));
        createdNames.push(name);
      }
    }
    if (createdNames.length > 0) {
      if (!world.seeded) updateWorldMut.mutate({ id: world.id, seeded: true });
      setCellPhaseOpen(true);
      const where = bodyTarget === "planeta" ? "nos oceanos" : `em ${bodyTarget.replace("lua", "Lua ")}`;
      pushNotice(world.playerSpeciesOnly
        ? `Vida unicelular semeada ${where}: células animais (${createdNames[0] ?? ""}) e células vegetais (${createdNames[1] ?? ""}). Como “apenas espécies criadas pelo player” está ligada, elas vivem como células semeadas por você, mas NÃO viram animais nem plantas sozinhas — para ter seres multicelulares, crie as espécies no editor.`
        : `Vida unicelular semeada ${where}: células animais (${createdNames[0] ?? ""}) e células vegetais (${createdNames[1] ?? ""}). Veja elas se multiplicando e se juntando na fase das células — uma linhagem vira animais, a outra vira plantas e árvores.`);
      logEvent(`Vida unicelular semeada (${bodyTarget === "planeta" ? "planeta" : bodyTarget.replace("lua", "Lua ")}): células animais e vegetais — ${createdNames.join(" e ")}.`);
      setMoonSheet(null);
    }
  };

  const enterSurface = (bodyTarget: string, zone: Zone | null) => {
    setIndividualHud(null);
    setSurfaceBody(bodyTarget);
    setSurfaceZone(zone);
    setSiteInfo({ biome: "", detail: "" });
    setMode("surface");
    setDrawer(null);
    setSelectedId(null);
    setZoneChooser(false);
    persistRef.current();
  };

  const onEnterSurfacePressed = () => {
    if (!world) return;
    if (world.rotationHours === 0) setZoneChooser(true);
    else enterSurface("planeta", null);
  };

  // All species go to the surface; SurfaceView itself distributes
  // them by region (each species lives in the climate zone it is
  // adapted to), so walking into another zone meets other creatures.
  const surfaceSpecies = localSpecies ?? [];

  // Botão "Forçar migração agora": leva o jogador para a superfície na
  // região da espécie e manda ela partir pela rota na hora, sem
  // esperar a necessidade do motivo aparecer.
  const forceMigration = (s: SpeciesData) => {
    if (!hasMigrationRoute(s.genome.migration)) {
      pushNotice(`${s.name} não tem rota de migração programada — desenhe uma no editor, categoria Rota, e aí dá para forçar a migração.`);
      return;
    }
    setForcedMigrationSpeciesId(s.id);
    const home = s.genome.body === "planeta"
      ? assignHomeZones(localSpeciesRef.current ?? []).get(s.id) ?? null
      : null;
    if (mode !== "surface" || surfaceBody !== s.genome.body) {
      enterSurface(s.genome.body, home);
    } else {
      setDrawer(null);
      setSelectedId(null);
      setIndividualStatus(null);
    }
    setForceMigrationRequest({ speciesId: s.id, nonce: Date.now() });
    pushNotice(`Forçando a migração de ${s.name}: partindo pela rota para ${MIGRATION_PURPOSE_ACTION[s.genome.migration.trigger]} no destino — só volta quando terminar.`);
    logEvent(`Você forçou a migração de ${s.name} (motivo da rota: ${MIGRATION_PURPOSE_ACTION[s.genome.migration.trigger]} no destino).`);
  };

  const saveEditor = async (): Promise<number | null> => {
    if (!world || !editor) return null;
    if (!editor.name.trim()) { setEditorError("Dê um nome à espécie antes de salvar."); return null; }
    setEditorError("");
    // The body must match the habitat (no fins on a land animal, no legs
    // on a fully aquatic one) — enforced on every save from the editor.
    const genome = sanitizeForHabitat(editor.genome);
    if (editor.speciesId == null) {
      const created = await createSpeciesMut.mutateAsync({
        worldId: world.id, name: editor.name.trim(), stage: "multi", genome,
        population: 12_000, bornYear: Math.floor(ageRef.current), parentId: null,
        origin: "player", familyId: editor.familyId,
      }).catch(() => null);
      if (created) {
        const sp = toSpecies(created.species);
        setLocalSpecies((l) => (l ? [...l, sp] : [sp]));
        localSpeciesRef.current = [...(localSpeciesRef.current ?? []), sp];
        pushNotice(`Espécie criada: ${sp.name}.`);
        logEvent(`Você criou a espécie ${sp.name}.`);
        setEditor(null);
        return sp.id;
      }
    } else {
      // Editing a species in the editor is the player taking charge of
      // it: an evolved species saved here becomes permitted to exist.
      const before = localSpeciesRef.current?.find((s) => s.id === editor.speciesId);
      const newlyPermitted = before != null && !speciesAllowedByPlayer(before);
      const updated = await updateSpeciesMut.mutateAsync({
        id: editor.speciesId, name: editor.name.trim(), genome, playerAllowed: true,
        familyId: editor.familyId,
      }).catch(() => null);
      if (updated) {
        const sp = toSpecies(updated.species);
        setLocalSpecies((l) => (l ? l.map((s) => (s.id === sp.id ? sp : s)) : l));
        localSpeciesRef.current = (localSpeciesRef.current ?? [])
          .map((s) => (s.id === sp.id ? sp : s));
        pushNotice(newlyPermitted
          ? `Espécie atualizada: ${sp.name} — e agora permitida por você, então pode viver mesmo com “apenas espécies criadas pelo player” ligada.`
          : `Espécie atualizada: ${sp.name}.`);
        setEditor(null);
        return sp.id;
      }
    }
    setEditor(null);
    return null;
  };

  // ------------------------------------------------------------ render
  if (worldsQuery.isPending) {
    return <div className="flex min-h-screen items-center justify-center bg-[#04060d] text-[#8fa3c8]">Carregando seus mundos…</div>;
  }

  return (
    <div ref={frameRef} className="fixed inset-0 overflow-hidden bg-[#04060d]">
    <div
      className={`absolute left-0 top-0 overflow-hidden bg-[#04060d] text-[#e8edf7] select-none ${rotated ? "game-rotated" : ""}`}
      style={rotated && frameSize.w > 0 && frameSize.h > 0
        ? {
            // Largura/altura trocadas em pixels medidos e giro de 90°
            // a partir do canto: o conteúdo deitado cobre exatamente
            // a área vertical. Sem dvh/dvw (ver comentário acima).
            width: `${frameSize.h}px`,
            height: `${frameSize.w}px`,
            transform: `translateX(${frameSize.w}px) rotate(90deg)`,
            transformOrigin: "top left",
          }
        : { width: "100%", height: "100%" }}
    >
      {world && mode === "space" && (
        <SpaceView
          world={world}
          species={localSpecies ?? []}
          getAge={() => ageRef.current}
          onSelectSpecies={(s) => { setSelectedId(s.id); setIndividualStatus(null); }}
          onTapMoon={(i) => setMoonSheet(i)}
          brush={brush}
          onTerrainTap={applyTerrainTap}
        />
      )}
      {world && mode === "surface" && (
        <SurfaceView
          key={`${surfaceBody}:${surfaceZone ?? ""}`}
          world={world}
          species={surfaceSpecies}
          body={surfaceBody}
          zone={surfaceZone}
          getAge={() => ageRef.current}
          onSelectSpecies={(s, status) => { setSelectedId(s.id); setIndividualStatus(status ?? null); }}
          onSiteInfo={(biome, detail) => setSiteInfo({ biome, detail })}
          onWeatherEvent={(text) => { pushNotice(text); logEvent(text); }}
          onIndividualHud={setIndividualHud}
          onLifeEvent={(text) => { pushNotice(text); logEvent(text); }}
          quality={surfaceQuality}
          onQualityInfo={setQualityInfo}
          onMigrationStatus={setMigrationStatuses}
          forceMigrationRequest={forceMigrationRequest}
        />
      )}
      {!world && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[radial-gradient(ellipse_at_center,#0b1530_0%,#04060d_70%)] px-6 text-center">
          <Sparkles className="h-10 w-10 text-[#ffb454]" aria-hidden />
          <p className="max-w-sm text-lg">Crie uma estrela, molde um planeta, semeie vida e veja ela evoluir por milhões de anos.</p>
          <button type="button" onClick={() => setShowCreate(true)} className="rounded-full bg-[#ffb454] px-6 py-3 font-semibold text-[#1a1206]">
            Criar meu primeiro mundo
          </button>
        </div>
      )}

      {/* Top-left HUD (some enquanto vive a vida de um indivíduo) */}
      {world && !(mode === "surface" && individualHud) && (
        <div className="pointer-events-none absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] max-w-[62%] rounded-2xl bg-[#0b1120cc] px-4 py-3 landscape:max-w-[38%]">
          <p className="text-base font-semibold leading-tight">{world.name}</p>
          <p className="text-xs text-[#8fa3c8]">
            {starDef(world.starType).name} · {formatYears(displayAge)} · {aliveCount} {aliveCount === 1 ? "espécie viva" : "espécies vivas"}
          </p>
          {world.playerSpeciesOnly && (
            <p className="mt-1 text-xs font-medium text-[#7ef0dd]">Apenas espécies criadas pelo player</p>
          )}
          {(world.playerSpeciesOnly || !world.crossbreedingEnabled) && (
            <p className="mt-1 text-xs font-medium text-[#f0abfc]">
              Reprodução entre espécies semelhantes: {world.crossbreedingEnabled
                ? "ligada — só entre as criadas/permitidas já presentes"
                : "desligada"}
            </p>
          )}
          {mode === "surface" && siteInfo.biome && (
            <p className="mt-1 text-xs text-[#7ee081]">{siteInfo.biome} · {siteInfo.detail}</p>
          )}
          {world.tempC <= 0 && mode === "space" && (
            <p className="mt-1 text-xs text-[#a8d8f0]">Planeta congelado ({world.tempC}°C): oceanos cobertos de gelo{iceCover(world.tempC) >= 1 ? " e neve em tudo — uma bola de neve" : " e neve avançando"}.</p>
          )}
          {world.rotationHours === 0 && mode === "space" && (
            <p className="mt-1 text-xs text-[#ffb454]">Travado por maré: um lado sempre de dia, outro sempre de noite</p>
          )}
        </div>
      )}

      {/* Notices */}
      <div className="pointer-events-none absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] flex max-h-[72%] w-[min(58%,320px)] flex-col gap-2 overflow-hidden">
        {notices.map((n) => (
          <div key={n.id} className="rounded-xl bg-[#0b1120dd] px-3 py-2 text-sm shadow-lg" role="status">{n.text}</div>
        ))}
      </div>

      {/* Terrain brush armed banner */}
      {world && mode === "space" && brush && (
        <div className="absolute left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-30 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#2dd4bf] py-1.5 pl-4 pr-1.5 font-medium text-[#04241f] shadow-lg">
          <span className="text-sm">Pincel de terreno ativo — toque no planeta</span>
          <button type="button" onClick={() => setBrush(null)} aria-label="Desativar pincel de terreno" className="flex h-8 w-8 items-center justify-center rounded-full bg-[#04241f22]">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}

      {/* Space-mode bottom bar: time + actions */}
      {world && mode === "space" && (
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 px-3 pb-safe landscape:flex-row landscape:items-end landscape:justify-between">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button type="button" onClick={onEnterSurfacePressed} className="flex items-center gap-2 rounded-full bg-[#2dd4bf] px-4 py-2.5 font-semibold text-[#04241f] shadow-lg">
              <Eye className="h-4 w-4" aria-hidden /> Explorar superfície
            </button>
            <button type="button" onClick={() => { if (!drawer) setDeathFilter(null); setDrawer(drawer ? null : "planeta"); }} aria-label="Abrir painel do planeta" className="flex items-center gap-2 rounded-full bg-[#0b1120dd] px-4 py-2.5">
              <Globe className="h-4 w-4" aria-hidden /> Painel
            </button>
            <button type="button" onClick={() => setTerrainMapOpen(true)} aria-label="Abrir o mapa 2D de edição de terreno com pincel" className="flex items-center gap-2 rounded-full bg-[#0b1120dd] px-4 py-2.5">
              <MapIcon className="h-4 w-4 text-[#7ee081]" aria-hidden /> Mapa 2D
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1 rounded-full bg-[#0b1120dd] py-1.5 pl-2 pr-3">
            <button type="button" onClick={() => { setRunning((r) => !r); persistRef.current(); }} aria-label={running ? "Pausar o tempo" : "Retomar o tempo"} className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ffb454] text-[#1a1206]">
              {running ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
            </button>
            {SPEEDS.map((s, i) => (
              <button
                key={s.label}
                type="button"
                onClick={() => { setSpeedIdx(i); setRunning(true); }}
                aria-label={`Velocidade do tempo: ${s.label} anos por segundo`}
                className={`rounded-full px-2.5 py-1.5 text-xs font-medium ${i === speedIdx && running ? "bg-[#2dd4bf] text-[#04241f]" : "text-[#c6d2ea]"}`}
              >
                {s.label}/s
              </button>
            ))}
            <span className="pl-1 text-xs tabular-nums text-[#8fa3c8]">{formatYears(displayAge)}</span>
          </div>
        </div>
      )}

      {/* Surface-mode overlay */}
      {world && mode === "surface" && (
        <>
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/70" aria-hidden />
          <button type="button" onClick={() => { setMode("space"); setIndividualHud(null); persistRef.current(); }} className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] flex items-center gap-2 rounded-full bg-[#0b1120dd] px-4 py-2.5">
            <X className="h-4 w-4" aria-hidden /> Sair
          </button>
          {/* Clima: eventos climáticos naturais + forçar um evento */}
          <div className="absolute right-3 top-[max(4.25rem,calc(env(safe-area-inset-top)+3.75rem))] z-20 flex flex-col items-end">
            <button type="button" aria-expanded={weatherMenuOpen}
              aria-label="Abrir o menu de clima: chuva, tempestade, tornado, tsunami e ondas"
              onClick={() => setWeatherMenuOpen((o) => !o)}
              className="flex items-center gap-2 rounded-full bg-[#0b1120dd] px-4 py-2.5 text-sm font-medium">
              <CloudRain className="h-4 w-4 text-[#7ec8f7]" aria-hidden /> Clima
            </button>
            {weatherMenuOpen && (
              <div className="mt-2 w-[min(72%,300px)] rounded-2xl bg-[#0b1120e8] p-3 shadow-2xl" role="group" aria-label="Eventos climáticos">
                <p className="text-xs leading-snug text-[#8fa3c8]">
                  O clima muda sozinho conforme a região (chuva onde é úmido, neve no frio, tornado e tsunami raros).
                  Aqui você força um evento agora, onde você está:
                </p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {([
                    ["chuva", "Chuva", CloudRain],
                    ["tempestade", "Tempestade", Zap],
                    ["tornado", "Tornado", Tornado],
                    ["tsunami", "Tsunami", Waves],
                    ["ondas", "Ondas fortes", Waves],
                    ["limpo", "Céu limpo", CloudSun],
                  ] as const).map(([kind, label, Icon]) => (
                    <button key={kind} type="button"
                      aria-label={`Forçar evento climático: ${label}`}
                      onClick={() => {
                        window.dispatchEvent(new CustomEvent("surface-weather", { detail: { kind } }));
                        setWeatherMenuOpen(false);
                      }}
                      className="flex items-center gap-1.5 rounded-xl bg-[#16213a] px-2.5 py-2.5 text-left text-sm font-medium active:bg-[#1e2c4d]">
                      <Icon className="h-4 w-4 shrink-0 text-[#7ec8f7]" aria-hidden /> {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {/* Qualidade: Automática alivia sozinha se o FPS cair */}
            <button type="button" aria-expanded={qualityMenuOpen}
              aria-label="Abrir o menu de qualidade gráfica da exploração"
              onClick={() => { setQualityMenuOpen((o) => !o); setWeatherMenuOpen(false); }}
              className="mt-2 flex items-center gap-2 rounded-full bg-[#0b1120e8] px-4 py-2.5 text-sm font-medium">
              <Gauge className="h-4 w-4 text-[#2dd4bf]" aria-hidden /> Qualidade
            </button>
            {qualityMenuOpen && (
              <div className="mt-2 w-[min(72%,300px)] rounded-2xl bg-[#0b1120f0] p-3 shadow-2xl" role="group" aria-label="Qualidade gráfica">
                <p className="text-xs leading-snug text-[#8fa3c8]">
                  Se travar, a <strong className="text-[#e8edf7]">Automática</strong> diminui resolução,
                  distância de visão e partículas sozinha até rodar liso.
                  {qualityInfo ? <> Agora: <strong className="text-[#7ef0dd]">{qualityInfo}</strong>.</> : null}
                </p>
                <div className="mt-2 flex flex-col gap-1.5">
                  {([
                    ["automatica", "Automática", "recomendado: ajusta pelo FPS"],
                    ["leve", "Leve", "mais liso em celular fraco"],
                    ["bonita", "Bonita", "máximo de detalhe e distância"],
                  ] as const).map(([value, label, desc]) => (
                    <button key={value} type="button"
                      aria-label={`Qualidade gráfica: ${label} — ${desc}`}
                      aria-pressed={surfaceQuality === value}
                      onClick={() => pickQuality(value)}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium ${surfaceQuality === value ? "bg-[#2dd4bf] text-[#04241f]" : "bg-[#16213a] active:bg-[#1e2c4d]"}`}>
                      <span>{label}</span>
                      <span className={`text-xs ${surfaceQuality === value ? "text-[#04241f99]" : "text-[#8fa3c8]"}`}>{desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {!individualHud && (
            <p className="pointer-events-none absolute bottom-44 left-1/2 w-full -translate-x-1/2 px-4 text-center text-xs text-white/60 landscape:bottom-6">
              {surfaceBody !== "planeta"
                ? "Mundo aberto: ande sem parar · toque num animal para ver a biologia dele e escolher Acompanhar ele ou Jogar com ele"
                : "Um planeta só, contínuo: ande em frente para mudar de clima e de criaturas · toque num animal para Acompanhar a rotina dele ou Jogar com ele, comendo, caçando e reproduzindo"}
            </p>
          )}

          {/* Estado da migração forçada / em andamento */}
          {forcedMigrationSpeciesId != null && (() => {
            const sp = (localSpecies ?? []).find((s) => s.id === forcedMigrationSpeciesId);
            const status = migrationStatuses.find((s) => s.speciesId === forcedMigrationSpeciesId);
            if (!sp) return null;
            return (
              <div className="absolute bottom-44 left-3 z-20 flex max-w-[72%] items-start gap-2 rounded-2xl bg-[#0b1120e0] px-3.5 py-2.5 shadow-2xl landscape:bottom-20 landscape:max-w-[38%]"
                role="status" aria-label={`Migração de ${sp.name}`}>
                <Route className="mt-0.5 h-4 w-4 shrink-0 text-[#2dd4bf]" aria-hidden />
                <p className="min-w-0 text-xs leading-snug">
                  <strong className="text-sm">{sp.name} — migração</strong>
                  <span className="block text-[#c6d2ea]">
                    {status ? status.label : "Reunindo o grupo para partir pela rota…"}
                  </span>
                </p>
                <button type="button" onClick={() => setForcedMigrationSpeciesId(null)}
                  aria-label="Fechar o aviso de migração"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#16213a]">
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            );
          })()}

          {/* Acompanhar / jogar com um indivíduo: painel da vida dele */}
          {individualHud && (
            <div className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 w-[min(74%,330px)] rounded-2xl bg-[#0b1120d9] px-3.5 py-3 shadow-2xl landscape:w-[318px]"
              role="region" aria-label={`Indivíduo: ${individualHud.speciesName}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold leading-tight">
                    {individualHud.speciesName}
                    <span className="ml-1.5 text-xs font-medium text-[#8fa3c8]">{individualHud.sex} · {individualHud.ageStage}</span>
                  </p>
                  <p className={`text-xs font-semibold ${individualHud.mode === "jogar" ? "text-[#ffb454]" : "text-[#2dd4bf]"}`}>
                    {individualHud.mode === "jogar" ? "Você está jogando com ele" : "Acompanhando a rotina dele"}
                    {individualHud.dead ? " · morreu" : ""}
                  </p>
                </div>
                <button type="button" onClick={() => sendIndividual({ kind: "sair" })}
                  aria-label="Soltar o indivíduo e voltar à câmera livre"
                  className="flex shrink-0 items-center gap-1 rounded-full bg-[#16213a] px-2.5 py-1.5 text-xs font-medium">
                  <X className="h-3.5 w-3.5" aria-hidden /> Soltar
                </button>
              </div>
              <p className="mt-1 line-clamp-2 text-xs leading-snug text-[#c6d2ea]">{individualHud.label}</p>
              <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#ffb454]">
                <Gauge className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {formatKaometros(individualHud.speedKaometros)} kaometros/s · {individualHud.speedLabel}
              </p>
              <div className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1.5">
                {([
                  ["Fome", individualHud.hunger, individualHud.hunger > 0.8 ? "#e5484d" : "#ffb454"],
                  ["Sede", individualHud.thirst, individualHud.thirst > 0.8 ? "#e5484d" : "#4db2ff"],
                  ["Energia", individualHud.energy, "#2dd4bf"],
                  ["Saúde", individualHud.health, individualHud.health < 0.4 ? "#e5484d" : "#7ee081"],
                  ["Sono", individualHud.sleepNeed, individualHud.sleepNeed > 0.85 ? "#e5484d" : "#a78bfa"],
                  ["Vontade de reproduzir", individualHud.reproductiveUrge, "#ff6b9d"],
                ] as const).map(([label, v, color]) => (
                  <div key={label}>
                    <div className="flex justify-between text-[10px] leading-tight">
                      <span className="text-[#8fa3c8]">{label}</span><span>{Math.round(v * 100)}%</span>
                    </div>
                    <div className="mt-0.5 h-1.5 rounded-full bg-[#16213a]">
                      <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${Math.round(v * 100)}%`, background: color }} />
                    </div>
                  </div>
                ))}
              </div>
              {(individualHud.pregnant || individualHud.partnerPregnant || individualHud.outsideActiveHours
                || individualHud.hunger > 0.85 || individualHud.thirst > 0.85) && (
                <p className="mt-1.5 text-[11px] font-medium leading-snug text-[#ffd9a8]">
                  {individualHud.pregnant ? "Grávida — os filhotes nascem em breve. " : ""}
                  {individualHud.partnerPregnant ? "Sua parceira está grávida dos seus filhotes. " : ""}
                  {individualHud.hunger > 0.85 ? "Fome perigosa! " : ""}
                  {individualHud.thirst > 0.85 ? "Sede perigosa! " : ""}
                  {individualHud.outsideActiveHours && individualHud.state !== "dormir"
                    ? "Fora do horário ativo dele — o sono aperta." : ""}
                </p>
              )}
              {siteInfo.biome && (
                <p className="mt-1 truncate text-[11px] text-[#7ee081]">{siteInfo.biome} · {siteInfo.detail}</p>
              )}
              <div className="mt-2 flex gap-1.5">
                <button type="button" onClick={() => sendIndividual({ kind: "acompanhar" })}
                  aria-label="Acompanhar este indivíduo: ele vive sozinho e a câmera segue"
                  aria-pressed={individualHud.mode === "acompanhar"}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold ${individualHud.mode === "acompanhar" ? "bg-[#2dd4bf] text-[#04241f]" : "bg-[#16213a]"}`}>
                  <Video className="h-3.5 w-3.5" aria-hidden /> Acompanhar
                </button>
                <button type="button" onClick={() => sendIndividual({ kind: "jogar" })}
                  aria-label="Jogar com este indivíduo: você controla ele"
                  aria-pressed={individualHud.mode === "jogar"}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold ${individualHud.mode === "jogar" ? "bg-[#ffb454] text-[#1a1206]" : "bg-[#16213a]"}`}>
                  <Gamepad2 className="h-3.5 w-3.5" aria-hidden /> Jogar com ele
                </button>
              </div>
            </div>
          )}

          {/* Botões de ação da vida dele (só jogando) */}
          {individualHud?.mode === "jogar" && !individualHud.dead && (
            <div className="absolute bottom-40 left-1/2 z-20 flex w-[min(92%,620px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 pb-safe landscape:bottom-5 landscape:w-auto landscape:max-w-[54%]"
              role="group" aria-label="Ações do indivíduo">
              {([
                ["comer",
                  individualHud.diet === "photosynth" ? "Fotossíntese"
                    : individualHud.diet === "filter" ? "Filtrar plâncton" : "Comer",
                  individualHud.diet === "photosynth" ? Sun
                    : individualHud.diet === "carnivore" ? Beef : Leaf],
                ...(individualHud.diet === "carnivore" || individualHud.diet === "omnivore"
                  ? [["cacar", "Caçar", Crosshair]] as const : []),
                ...(individualHud.habitat !== "water"
                  ? [["beber", "Beber", Droplets]] as const : []),
                ["reproduzir", "Reproduzir", Heart],
                individualHud.state === "dormir" || individualHud.state === "descansar"
                  ? ["acordar", "Acordar", Sun] as const
                  : ["dormir", "Dormir", Moon] as const,
                ["brigar", "Brigar", Swords],
                ["chamar", "Chamar", Megaphone],
              ] as const).map(([action, label, Icon]) => (
                <button key={action} type="button"
                  aria-label={`Ação do indivíduo: ${label}`}
                  onClick={() => sendIndividual({ kind: "acao", action })}
                  className="flex items-center gap-1.5 rounded-full bg-[#0b1120e0] px-3.5 py-2.5 text-sm font-semibold shadow-lg active:bg-[#1e2c4d]">
                  <Icon className="h-4 w-4 text-[#ffb454]" aria-hidden /> {label}
                </button>
              ))}
              <button type="button"
                aria-label="Correr (segure)"
                onPointerDown={(e) => { e.preventDefault(); sendIndividual({ kind: "correr", value: true }); }}
                onPointerUp={() => sendIndividual({ kind: "correr", value: false })}
                onPointerLeave={() => sendIndividual({ kind: "correr", value: false })}
                onPointerCancel={() => sendIndividual({ kind: "correr", value: false })}
                className="flex touch-none items-center gap-1.5 rounded-full bg-[#ffb454] px-3.5 py-2.5 text-sm font-semibold text-[#1a1206] shadow-lg active:bg-[#ffc478]">
                <Wind className="h-4 w-4" aria-hidden /> Correr
              </button>
            </div>
          )}
          {individualHud?.mode === "acompanhar" && (
            <p className="pointer-events-none absolute bottom-40 left-1/2 w-full -translate-x-1/2 px-4 text-center text-xs text-white/70 landscape:bottom-6">
              Ele vive sozinho: arraste para orbitar ao redor dele · joystick aproxima e afasta a câmera
            </p>
          )}

          <SurfaceControls
            lifeMode={individualHud?.mode ?? null}
            habitat={individualHud?.habitat ?? null}
          />

        </>
      )}

      {/* 2D cell phase: cells multiplying and joining into colonies */}
      {world && mode === "space" && !drawer && localSpecies && (() => {
        const microbes = localSpecies.filter((sp) => !sp.extinct && sp.stage === "microbe");
        const pending = microbes.some((sp) => !cellProgress(sp, localSpecies, displayAge).done);
        if (!pending) return null;
        return cellPhaseOpen ? (
          <div className="absolute bottom-40 left-3 z-20 max-h-[calc(100%-11rem)] w-[min(80%,340px)] overflow-y-auto rounded-2xl bg-[#0b1120e6] p-3 shadow-2xl landscape:bottom-24 landscape:max-h-[calc(100%-7.5rem)] landscape:w-[min(44%,320px)]" role="region" aria-label="Fase das células">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">Fase das células</p>
              <button type="button" onClick={() => setCellPhaseOpen(false)} aria-label="Minimizar a fase das células" className="flex h-8 w-8 items-center justify-center rounded-full bg-[#16213a]">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <CellPhase species={localSpecies} ageYears={displayAge} />
            <p className="mt-2 text-[11px] leading-snug text-[#8fa3c8]">
              Enquanto a vida é unicelular e as primeiras espécies se estabelecem, nenhum desastre natural cai e nenhuma espécie nova é extinta: desastres só ligam quando houver pelo menos 10 espécies multicelulares vivas na mesma era.
            </p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setCellPhaseOpen(true)}
            className="absolute bottom-40 left-3 z-20 rounded-full bg-[#0b1120dd] px-4 py-2.5 text-sm font-medium landscape:bottom-24"
            aria-label="Abrir a fase das células"
          >
            Fase das células
          </button>
        );
      })()}

      {/* Catastrophe alert banner */}
      {catastropheAlert && world && (
        <div className="absolute inset-x-3 top-[max(5.5rem,env(safe-area-inset-top))] z-40 mx-auto max-w-lg rounded-2xl border border-[#e5484d66] bg-[#2a0d12f5] p-4 shadow-2xl sm:top-24" role="alert" aria-label={`Catástrofe: ${catastropheAlert.def.name}`}>
          <div className="flex items-start justify-between gap-3">
            <p className="flex items-center gap-2 text-base font-bold text-[#ffb4ab]">
              <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden /> {catastropheAlert.def.name}
            </p>
            <button type="button" onClick={() => setCatastropheAlert(null)} aria-label="Fechar alerta de catástrofe" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#ffffff1a]"><X className="h-4 w-4" aria-hidden /></button>
          </div>
          <p className="mt-1 text-xs font-medium" style={{ color: catastropheAlert.def.color }}>{catastropheAlert.def.realExample} · {catastropheAlert.def.whenReal}</p>
          <p className="mt-2 text-sm text-[#f3d9d7]">{catastropheAlert.text}</p>
          <p className="mt-1.5 text-sm text-[#f3d9d7]">
            {catastropheAlert.aliveAfter} de {catastropheAlert.aliveBefore} espécies sobreviveram.
            {catastropheAlert.def.tempDelta !== 0 && <> Temperatura do planeta: {catastropheAlert.def.tempDelta > 0 ? "+" : ""}{catastropheAlert.def.tempDelta}°C.</>}
            {catastropheAlert.def.waterDelta !== 0 && <> Água: {catastropheAlert.def.waterDelta > 0 ? "+" : ""}{catastropheAlert.def.waterDelta}%.</>}
          </p>
          {catastropheAlert.extinctNames.length > 0 && (
            <p className="mt-2 text-xs text-[#c9a3a0]">
              Mortas neste evento: {catastropheAlert.extinctNames.slice(0, 8).join(", ")}
              {catastropheAlert.extinctNames.length > 8 ? ` e mais ${catastropheAlert.extinctNames.length - 8}` : ""}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              setCatastropheAlert(null);
              // Show ONLY the species this event killed, not every
              // extinct species in the world's history.
              setDeathFilter(catastropheAlert.extinctIds.length > 0
                ? { label: catastropheAlert.def.name, ids: catastropheAlert.extinctIds }
                : null);
              setDrawer("especies");
              setMode("space");
            }}
            className="mt-3 rounded-full bg-[#e5484d] px-4 py-2.5 text-sm font-semibold text-white"
          >
            {catastropheAlert.extinctIds.length > 0 ? "Ver as espécies mortas neste evento" : "Ver quem sobreviveu"}
          </button>
        </div>
      )}

      {/* Zone chooser for tidally locked worlds */}
      {zoneChooser && world && (
        <Sheet onClose={() => setZoneChooser(false)} title="Planeta travado por maré">
          <p className="mb-3 text-sm text-[#8fa3c8] landscape:mb-2 landscape:text-xs">Sem rotação, o planeta tem três zonas permanentes — mas é um mundo só, contínuo: escolha onde pousar e depois ande de uma zona para outra, atravessando o planeta. Cada zona tem terreno, clima e criaturas próprias.</p>
          <div className="flex flex-col gap-2 landscape:grid landscape:grid-cols-3">
            <ZoneButton zone="quente" title="Zona quente" desc="O lado voltado para a estrela: sol a pino, calor forte, desertos e florestas tropicais — e as espécies adaptadas ao calor. Andando em frente você chega na zona do meio e depois na fria." onPick={(z) => enterSurface("planeta", z)} />
            <ZoneButton zone="meio" title="Zona do meio (terminador)" desc="A faixa do entardecer eterno: temperatura amena, florestas e planícies, é onde a vida floresce com facilidade. Dá pra andar daqui tanto pra zona quente quanto pra fria." onPick={(z) => enterSurface("planeta", z)} />
            <ZoneButton zone="fria" title="Zona fria" desc="O lado da noite eterna: escuro, gelado, tundra e gelo — e as espécies resistentes ao frio e à escuridão que vivem lá." onPick={(z) => enterSurface("planeta", z)} />
          </div>
        </Sheet>
      )}

      {/* Moon sheet */}
      {moonSheet != null && world && (
        <Sheet onClose={() => setMoonSheet(null)} title={`Lua ${moonSheet + 1} de ${world.name}`}>
          <p className="mb-3 text-sm text-[#8fa3c8]">Uma lua rochosa, sem atmosfera própria. A vida pode ser semeada e evoluir aqui também.</p>
          <div className="flex flex-col gap-2">
            <button type="button" onClick={() => { const b = `lua${moonSheet + 1}`; setMoonSheet(null); enterSurface(b, null); }} className="rounded-xl bg-[#2dd4bf] px-4 py-3 text-left font-semibold text-[#04241f]">Explorar a superfície da lua</button>
            <button type="button" onClick={() => void seedLife(`lua${moonSheet + 1}`)} className="rounded-xl bg-[#16213a] px-4 py-3 text-left">Semear vida unicelular aqui</button>
          </div>
        </Sheet>
      )}

      {/* Drawer */}
      {world && drawer && mode === "space" && (
        <Drawer
          tab={drawer}
          setTab={setDrawer}
          onClose={() => setDrawer(null)}
          world={world}
          worlds={worlds}
          species={localSpecies ?? []}
          eventLog={eventLog}
          lastDeaths={lastDeaths}
          deathFilter={deathFilter}
          onClearDeathFilter={() => setDeathFilter(null)}
          onSelectWorld={(id) => { persistRef.current(); setWorldId(id); setDrawer(null); }}
          onNewWorld={() => setShowCreate(true)}
          onDeleteWorld={(id) => deleteWorldMut.mutate(id)}
          onSelectSpecies={(s) => setSelectedId(s.id)}
          onForceMigration={forceMigration}
          migrationStatuses={migrationStatuses}
          families={families}
          onCreateFamily={(name) => void createFamily(name)}
          onRenameFamily={(family, name) => void renameFamily(family, name)}
          onDeleteFamily={(family) => void deleteFamily(family)}
          onSetSpeciesFamily={(s, familyId) => void setSpeciesFamily(s, familyId)}
          onOrganizeFamilies={() => void organizeFamilies()}
          onEditSpecies={(s) => { setEditor({ speciesId: s.id, name: s.name, genome: { ...s.genome }, familyId: s.familyId }); setDrawer(null); }}
          onSeedLife={(b) => void seedLife(b)}
          onTriggerCatastrophe={triggerCatastrophe}
          onKillAllSpecies={killAllSpecies}
          brush={brush}
          setBrush={setBrush}
          onDeleteTerrainEdit={(id) => saveTerrainEdits(terrainEditsRef.current.filter((e) => e.id !== id))}
          onClearTerrainEdits={() => saveTerrainEdits([])}
          onOpenTerrainMap={() => { setDrawer(null); setTerrainMapOpen(true); }}
          onToggleMutations={toggleMutations}
          onTogglePlayerSpeciesOnly={(enabled, existing) => void togglePlayerSpeciesOnly(enabled, existing)}
          onToggleCrossbreeding={toggleCrossbreeding}
          onSetSpeciesPermission={(s, allowed) => void setSpeciesPermission(s, allowed)}
          ageYears={displayAge}
          onCreateSpecies={(kind) => setEditor({
            speciesId: null, name: "", familyId: null,
            genome: kind === "planta"
              ? randomPlantGenome(mulberry32(Date.now() % 100000), world.waterPct >= 100 ? "water" : "land")
              : randomMultiGenome(mulberry32(Date.now() % 100000), world.waterPct > 0 ? "water" : "land"),
          })}
          onSavePlanet={(patch) => updateWorldMut.mutate({ id: world.id, ...patch })}
        />
      )}

      {/* Mapa 2D de terreno (estilo WorldBox) */}
      {world && terrainMapOpen && (
        <TerrainMapEditor
          world={world}
          species={localSpecies ?? []}
          onSave={saveTerrainMap}
          onClose={() => setTerrainMapOpen(false)}
        />
      )}

      {/* Biology sheet */}
      {selected && (
        <BiologySheet
          species={selected}
          allSpecies={localSpecies ?? []}
          parentName={localSpecies?.find((s) => s.id === selected.parentId)?.name ?? null}
          worldSeeded={world?.seeded ?? false}
          homeRegion={(() => {
            if (selected.stage !== "multi" || selected.genome.body !== "planeta" || !world) return null;
            const home = assignHomeZones(localSpecies ?? []).get(selected.id);
            if (!home) return null;
            return world.rotationHours === 0
              ? home === "quente" ? "zona quente" : home === "meio" ? "zona do meio (terminador)" : "zona fria (noite eterna)"
              : home === "quente" ? "região quente do equador" : home === "meio" ? "região temperada" : "região fria polar";
          })()}
          homeZone={selected.stage === "multi" && selected.genome.body === "planeta"
            ? assignHomeZones(localSpecies ?? []).get(selected.id) ?? null
            : null}
          individualStatus={individualStatus}
          playerSpeciesOnly={world?.playerSpeciesOnly ?? false}
          crossbreedingEnabled={world?.crossbreedingEnabled ?? true}
          onSetSpeciesPermission={(s, allowed) => void setSpeciesPermission(s, allowed)}
          families={families}
          onSetSpeciesFamily={(s, familyId) => void setSpeciesFamily(s, familyId)}
          onClose={() => { setSelectedId(null); setIndividualStatus(null); }}
          onView={() => {
            // Land in the region this species actually lives in.
            const home = selected.genome.body === "planeta"
              ? assignHomeZones(localSpecies ?? []).get(selected.id) ?? null
              : null;
            enterSurface(selected.genome.body, home);
          }}
          onEdit={() => setEditor({ speciesId: selected.id, name: selected.name, genome: { ...selected.genome }, familyId: selected.familyId })}
          onDelete={() => deleteSpeciesMut.mutate(selected.id)}
          onFollowIndividual={mode === "surface" && individualStatus ? () => {
            sendIndividual({ kind: "acompanhar" });
            setSelectedId(null); setIndividualStatus(null);
          } : undefined}
          onPlayIndividual={mode === "surface" && individualStatus ? () => {
            sendIndividual({ kind: "jogar" });
            setSelectedId(null); setIndividualStatus(null);
          } : undefined}
          onForceMigration={forceMigration}
          migrationStatus={migrationStatuses.find((s) => s.speciesId === selected.id) ?? null}
        />
      )}

      {/* Create world */}
      {showCreate && (
        <CreateWorld
          onClose={() => setShowCreate(false)}
          onCreated={(w) => { setShowCreate(false); loadedForRef.current = null; setWorldId(w.id); queryClient.invalidateQueries({ queryKey: ["worlds"] }); }}
          onError={() => pushNotice("Não foi possível criar o mundo. Tente de novo.")}
        />
      )}

      {/* Species editor */}
      {editor && (
        <SpeciesEditor
          editor={editor}
          world={world}
          families={families}
          allSpecies={localSpecies ?? []}
          setEditor={setEditor}
          error={editorError}
          onSave={() => void saveEditor()}
          onCancel={() => setEditor(null)}
          migrationStatus={editor.speciesId != null
            ? migrationStatuses.find((s) => s.speciesId === editor.speciesId) ?? null
            : null}
          onForceMigration={() => {
            void (async () => {
              const id = await saveEditor();
              if (id == null) return;
              const sp = (localSpeciesRef.current ?? []).find((s) => s.id === id);
              if (sp) forceMigration(sp);
            })();
          }}
        />
      )}

      {/* O jogo roda na horizontal: em retrato no celular, pede para deitar */}
      {!orientationDismissed && !rotated && (
        <div className="rotate-prompt absolute inset-0 z-50 flex-col items-center justify-center gap-4 bg-[#04060df5] px-8 text-center"
          role="alert" aria-label="Vire o celular para a horizontal">
          <div className="flex items-center gap-3 text-[#2dd4bf]">
            <Smartphone className="h-14 w-14 -rotate-90" aria-hidden />
            <RotateCw className="h-8 w-8" aria-hidden />
          </div>
          <p className="text-xl font-semibold">Vire o celular para a horizontal</p>
          <p className="max-w-xs text-sm leading-relaxed text-[#8fa3c8]">
            O jogo roda deitado, na horizontal. Como o app trava em vertical, o modo
            horizontal gira a tela do jogo aqui dentro: toque no botão e vire o
            celular de lado.
          </p>
          <button type="button" onClick={() => setRotated(true)}
            aria-label="Ligar o modo horizontal: girar a tela do jogo e virar o celular de lado"
            className="rounded-full bg-[#2dd4bf] px-6 py-3 font-semibold text-[#04241f]">
            Modo horizontal — girar a tela
          </button>
          <button type="button" onClick={() => setOrientationDismissed(true)}
            aria-label="Continuar jogando na vertical mesmo assim"
            className="rounded-full bg-[#16213a] px-5 py-2.5 text-sm font-medium">
            Continuar assim mesmo
          </button>
        </div>
      )}

      {/* Botão do modo horizontal: sempre visível, liga/desliga o giro */}
      <button type="button"
        onClick={() => setRotated((r) => !r)}
        aria-label={rotated
          ? "Desligar o modo horizontal e voltar para a vertical"
          : "Ligar o modo horizontal: girar a tela do jogo para jogar com o celular de lado"}
        aria-pressed={rotated}
        className="absolute left-1/2 top-[max(0.5rem,env(safe-area-inset-top))] z-[60] flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#0b1120cc] px-3 py-1.5 text-xs font-semibold shadow-lg">
        <RotateCw className="h-3.5 w-3.5 text-[#2dd4bf]" aria-hidden />
        {rotated ? "Vertical" : "Horizontal"}
      </button>
    </div>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/50 sm:items-center landscape:items-center landscape:p-4" role="dialog" aria-label={title}>
      <div className="max-h-[86%] w-full max-w-md overflow-y-auto rounded-t-3xl bg-[#0b1120] p-5 pb-safe sm:rounded-3xl landscape:max-h-[94%] landscape:max-w-2xl landscape:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#16213a]"><X className="h-4 w-4" aria-hidden /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ZoneButton({ zone, title, desc, onPick }: { zone: Zone; title: string; desc: string; onPick: (z: Zone) => void }) {
  return (
    <button type="button" onClick={() => onPick(zone)} className="rounded-xl bg-[#16213a] px-4 py-3 text-left">
      <span className="font-semibold">{title}</span>
      <span className="mt-0.5 block text-sm text-[#8fa3c8]">{desc}</span>
    </button>
  );
}

function SurfaceControls({ lifeMode = null, habitat = null }: { lifeMode?: "acompanhar" | "jogar" | null; habitat?: string | null }) {
  const stateRef = useRef({ x: 0, y: 0, vert: 0 });
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const baseRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(false);
  const dispatch = () => window.dispatchEvent(new CustomEvent("surface-move", { detail: { ...stateRef.current } }));
  useEffect(() => () => { stateRef.current = { x: 0, y: 0, vert: 0 }; dispatch(); }, []);

  const handle = (e: React.PointerEvent) => {
    const base = baseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    // No modo horizontal, o dedo se move na tela física girada:
    // converte para os eixos do conteúdo (x do conteúdo = +clientY,
    // y do conteúdo = -clientX).
    const rawDx = e.clientX - (rect.left + rect.width / 2);
    const rawDy = e.clientY - (rect.top + rect.height / 2);
    let dx = viewRotation.rotated ? rawDy : rawDx;
    let dy = viewRotation.rotated ? -rawDx : rawDy;
    const len = Math.hypot(dx, dy);
    const max = 36;
    if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
    setKnob({ x: dx, y: dy });
    stateRef.current.x = dx / max;
    stateRef.current.y = -dy / max;
    dispatch();
  };
  const release = () => {
    activeRef.current = false;
    setKnob({ x: 0, y: 0 });
    stateRef.current.x = 0;
    stateRef.current.y = 0;
    dispatch();
  };
  const vertBtn = (v: number) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); stateRef.current.vert = v; dispatch(); },
    onPointerUp: () => { stateRef.current.vert = 0; dispatch(); },
    onPointerLeave: () => { if (stateRef.current.vert === v) { stateRef.current.vert = 0; dispatch(); } },
  });

  return (
    <>
      <div
        ref={baseRef}
        role="application"
        aria-label={lifeMode === "jogar" ? "Joystick: mover o animal"
          : lifeMode === "acompanhar" ? "Joystick: aproximar, afastar e orbitar a câmera ao redor do animal"
          : "Joystick de movimento"}
        className="absolute bottom-6 left-5 h-28 w-28 touch-none rounded-full border border-white/25 bg-white/10"
        onPointerDown={(e) => { activeRef.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); handle(e); }}
        onPointerMove={(e) => { if (activeRef.current) handle(e); }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <div className="absolute h-12 w-12 rounded-full bg-white/35" style={{ left: `calc(50% - 24px + ${knob.x}px)`, top: `calc(50% - 24px + ${knob.y}px)` }} aria-hidden />
      </div>
      <div className="absolute bottom-6 right-5 flex flex-col gap-2 pb-safe">
        <button type="button"
          aria-label={lifeMode === "jogar"
            ? habitat === "air" ? "Voar mais alto" : habitat === "water" ? "Nadar para cima" : "Pular"
            : lifeMode === "acompanhar" ? "Aproximar a câmera do animal" : "Subir"}
          {...vertBtn(1)} className="flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-white/10 text-xl">↑</button>
        <button type="button"
          aria-label={lifeMode === "jogar"
            ? habitat === "air" ? "Voar mais baixo" : habitat === "water" ? "Mergulhar mais fundo" : "Deitar e descansar"
            : lifeMode === "acompanhar" ? "Afastar a câmera do animal" : "Descer"}
          {...vertBtn(-1)} className="flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-white/10 text-xl">↓</button>
      </div>
    </>
  );
}

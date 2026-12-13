// Panels for the planet simulator: the discreet slide-in drawer (planet
// editor, species list, life seeding, saved worlds), the biology sheet
// shown when a creature is tapped, the create-world form and the genome
// editor.

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Dna, Eye, Gamepad2, Globe, Lightbulb, ListTree, Mountain, Pencil, Plus, Route, Skull, Sparkles, Trash2, Users, Video, X } from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import {
BIG_FIVE, BIOMES, CANOPY_STYLES, CATASTROPHES, CELL_STYLES, DISASTER_MIN_SPECIES, EAR_STYLES, EYE_STYLES, FOOT_STYLES,
FRUIT_STYLES, HEAD_SHAPES, LEAF_STYLES, MOUTH_STYLES, MUTATION_KIND_LABEL, NOSE_STYLES, ROOT_STYLES, SKIN_STYLES, STARS,
TAIL_STYLES, TRUNK_STYLES, assetLabel, catastropheExtinctionChance, dietLabel, formatYears, habitatShort,
locomotingMulticellularCount, multicellularAliveCount, naturalDisastersUnlocked, effectivePostureLabel,
activityLabel, activityLevelAt, assignHomeZones, BIOLUMINESCENCE_FUNCTIONS, BIOLUMINESCENCE_MODES, bioluminescenceLabel, bioluminescenceStyleLabel, compatibleCrossPartners, formatHour, hasBioluminescence, hasMigrationRoute, MIGRATION_PURPOSE_ACTION, MIGRATION_TRIGGER_LABEL, normalizeActivitySchedule, normalizeBioluminescence, crossOutcomeLabel, DIET_MODE_LABEL, hasProgrammedDiet, isRational, migrationRouteLabel, normalizeDietPlan, preyFamiliarityFor, programmedDietLines, reasoningTier, speciesAllowedByPlayer, speciesOriginLabel,
regionalDietFor, routineFor, speciesZones, spineShapeLabel, starDef, terrainMapStats, WATER_LEVEL_LABEL, waterLevelOf, ZONE_LABEL,
type Atmosphere, type CatastropheDef, type ClimateZone, type FamilyData, type IndividualStatus, type Kingdom, type SpeciesData, type SpeciesMigrationStatus, type TerrainEdit, type WorldData,
} from "./sim";
import { GenomePreview } from "./GenomePreview";
import { CellPhase } from "./CellPhase";
import { KaometroPanel } from "./KaometroPanel";
import { kaometroPrimaryLabel } from "./kaometro";

const FIELDS = actionFields<typeof Actions>();

export function formatPop(p: number): string {
  if (p >= 1_000_000) return `${(p / 1_000_000).toFixed(1).replace(".", ",")} mi`;
  if (p >= 10_000) return `${Math.round(p / 1000)} mil`;
  return `${p}`;
}

const inputCls = "w-full rounded-xl bg-[#16213a] px-3 py-2.5 text-[#e8edf7] outline-none";
const labelCls = "mb-1 block text-xs font-medium text-[#8fa3c8]";

// ------------------------------------------------------------------ Drawer

export type DrawerTab = "planeta" | "especies" | "vida" | "mundos" | "catastrofes" | "terreno";

interface DrawerProps {
  tab: DrawerTab;
  setTab: (t: DrawerTab) => void;
  onClose: () => void;
  world: WorldData;
  worlds: WorldData[];
  species: SpeciesData[];
  eventLog: { age: number; text: string }[];
  // Only the species killed by the most recent catastrophe are shown as
  // extinct — never the whole extinct list. `deathFilter` narrows the
  // species tab to exactly one event's dead (from its notification).
  lastDeaths: { label: string; ids: number[] } | null;
  deathFilter: { label: string; ids: number[] } | null;
  onClearDeathFilter: () => void;
  onSelectWorld: (id: number) => void;
  onNewWorld: () => void;
  onDeleteWorld: (id: number) => void;
  onSelectSpecies: (s: SpeciesData) => void;
  onEditSpecies: (s: SpeciesData) => void;
  onForceMigration: (s: SpeciesData) => void;
  migrationStatuses: SpeciesMigrationStatus[];
  onSeedLife: (body: string) => void;
  onCreateSpecies: (kind: Kingdom) => void;
  ageYears: number;
  onTriggerCatastrophe: (def: CatastropheDef) => void;
  onKillAllSpecies: () => void;
  onSavePlanet: (patch: { waterPct?: number; atmosphere?: Atmosphere; rotationHours?: number; tempC?: number; moons?: number; name?: string }) => void;
  brush: { radius: number; delta: number; biome: string | null } | null;
  setBrush: (b: { radius: number; delta: number; biome: string | null } | null) => void;
  onDeleteTerrainEdit: (id: number) => void;
  onClearTerrainEdits: () => void;
  onOpenTerrainMap: () => void;
  onToggleMutations: (enabled: boolean) => void;
  onTogglePlayerSpeciesOnly: (enabled: boolean, existing: "permit" | "extinguish") => void;
  onToggleCrossbreeding: (enabled: boolean) => void;
  onSetSpeciesPermission: (s: SpeciesData, allowed: boolean) => void;
  families: FamilyData[];
  onCreateFamily: (name: string) => void;
  onRenameFamily: (family: FamilyData, name: string) => void;
  onDeleteFamily: (family: FamilyData) => void;
  onSetSpeciesFamily: (s: SpeciesData, familyId: number | null) => void;
  onOrganizeFamilies: () => void;
}

export function Drawer(p: DrawerProps) {
  const tabs: { id: DrawerTab; label: string; icon: React.ReactNode }[] = [
    { id: "planeta", label: "Planeta", icon: <Globe className="h-4 w-4" aria-hidden /> },
    { id: "especies", label: "Espécies", icon: <Dna className="h-4 w-4" aria-hidden /> },
    { id: "vida", label: "Vida", icon: <Sparkles className="h-4 w-4" aria-hidden /> },
    { id: "catastrofes", label: "Catástrofes", icon: <AlertTriangle className="h-4 w-4" aria-hidden /> },
    { id: "terreno", label: "Terreno", icon: <Mountain className="h-4 w-4" aria-hidden /> },
    { id: "mundos", label: "Mundos", icon: <ListTree className="h-4 w-4" aria-hidden /> },
  ];
  return (
    <div className="absolute bottom-0 right-0 top-0 z-20 flex w-[min(88%,360px)] flex-col bg-[#0b1120f2] shadow-2xl backdrop-blur" role="dialog" aria-label="Painel do simulador">
      <div className="px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-[#8fa3c8]">Painel</span>
          <button type="button" onClick={p.onClose} aria-label="Fechar painel" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#16213a]">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          {tabs.map((t) => (
            <button key={t.id} type="button" onClick={() => p.setTab(t.id)} className={`flex items-center justify-center gap-1 rounded-full px-2.5 py-2 text-xs ${p.tab === t.id ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-4 pb-safe">
        {p.tab === "planeta" && <PlanetTab {...p} />}
        {p.tab === "especies" && <SpeciesTab {...p} />}
        {p.tab === "vida" && <LifeTab {...p} />}
        {p.tab === "catastrofes" && <CatastrophesTab {...p} />}
        {p.tab === "terreno" && <TerrainTab {...p} />}
        {p.tab === "mundos" && <WorldsTab {...p} />}
      </div>
    </div>
  );
}

function PlanetTab(p: DrawerProps) {
  const w = p.world;
  const [name, setName] = useState(w.name);
  const [water, setWater] = useState(w.waterPct);
  const [atmo, setAtmo] = useState<Atmosphere>(w.atmosphere);
  const [rot, setRot] = useState(w.rotationHours);
  const [temp, setTemp] = useState(w.tempC);
  const [moons, setMoons] = useState(w.moons);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmPlayerOnly, setConfirmPlayerOnly] = useState(false);
  const star = starDef(w.starType);
  const aliveSpecies = p.species.filter((s) => !s.extinct);
  const unpermittedAlive = aliveSpecies.filter((s) => !speciesAllowedByPlayer(s));
  const allowedAlive = aliveSpecies.length - unpermittedAlive.length;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <label className={labelCls} htmlFor="planet-name">Nome do planeta</label>
        <input id="planet-name" {...FIELDS.updateWorld.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <p className="rounded-xl bg-[#16213a] px-3 py-2 text-sm">
        Estrela: <strong>{star.name}</strong> <span className="text-[#8fa3c8]">({star.tempLabel})</span>
      </p>
      <Slider label={`Água: ${water}%`} value={water} min={0} max={100} step={1} onChange={setWater} hint={water === 100 ? "100% = planeta-oceano: sem terra, sem deserto." : water === 0 ? "Sem água: sem oceanos nem vida aquática." : undefined} />
      <div>
        <label className={labelCls} htmlFor="atmo">Atmosfera</label>
        <select id="atmo" className={inputCls} value={atmo} onChange={(e) => setAtmo(e.target.value as Atmosphere)}>
          <option value="none">Nenhuma — céu preto, espaço visível</option>
          <option value="thin">Fina — céu desbotado</option>
          <option value="medium">Média — céu vivo</option>
          <option value="dense">Densa — céu nebuloso, muita névoa</option>
        </select>
      </div>
      <Slider label={rot === 0 ? "Rotação: travado por maré" : `Rotação: ${rot} h por dia`} value={rot} min={0} max={240} step={1} onChange={setRot} hint={rot === 0 ? "Sem ciclo dia/noite: zonas quente, do meio e fria." : "Ciclo de dia e noite de verdade na superfície."} />
      <Slider label={`Temperatura média: ${temp}°C`} value={temp} min={-80} max={120} step={1} onChange={setTemp} hint={temp <= 0 ? "Abaixo de 0°C o planeta congela: oceanos viram gelo, a neve cobre a terra e espécies sem resistência ao frio entram em colapso." : undefined} />
      <Slider label={`Luas: ${moons}`} value={moons} min={0} max={4} step={1} onChange={setMoons} hint="Toque numa lua na vista orbital para explorá-la ou semear vida nela." />
      <button
        type="button"
        className="rounded-xl bg-[#ffb454] px-4 py-3 font-semibold text-[#1a1206]"
        onClick={() => p.onSavePlanet({ name: name.trim() || w.name, waterPct: water, atmosphere: atmo, rotationHours: rot, tempC: temp, moons })}
      >
        Salvar alterações do planeta
      </button>
      <div className="rounded-xl bg-[#0e2a2e] px-3 py-3">
        <h3 className="mb-1 font-semibold text-[#7ef0dd]">Configurações de mundo — quem pode viver aqui</h3>
        <label className="flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm font-medium">
          <input
            type="checkbox"
            checked={w.playerSpeciesOnly || confirmPlayerOnly}
            onChange={(e) => {
              if (!e.target.checked) {
                setConfirmPlayerOnly(false);
                if (w.playerSpeciesOnly) p.onTogglePlayerSpeciesOnly(false, "permit");
              } else if (unpermittedAlive.length > 0) {
                // Living evolved species the player never permitted:
                // ask what to do with them before switching on.
                setConfirmPlayerOnly(true);
              } else {
                p.onTogglePlayerSpeciesOnly(true, "permit");
              }
            }}
            className="h-5 w-5 shrink-0 accent-[#2dd4bf]"
          />
          Apenas espécies criadas pelo player {w.playerSpeciesOnly ? "(ligada)" : "(desligada)"}
        </label>
        <p className="mt-2 text-sm leading-relaxed text-[#c6d2ea]">
          Ligada, <strong>só vivem as espécies criadas ou permitidas por você</strong>: as que você criar no
          editor de criaturas, as células que você semear e as espécies da evolução que você permitir na
          aba Espécies. Nenhuma espécie nova surge sozinha — sem especiação e sem as células virarem
          multicelulares. A única exceção é a <strong>reprodução entre espécies semelhantes</strong> aqui
          embaixo, se você ligar ela: aí as espécies criadas ou permitidas já presentes podem cruzar
          entre si. As mutações graduais dentro de cada espécie e as catástrofes continuam valendo pelas
          opções próprias delas.
        </p>
        <p className="mt-1.5 text-xs text-[#8fa3c8]">
          Agora: {allowedAlive} {allowedAlive === 1 ? "espécie viva criada/permitida por você" : "espécies vivas criadas/permitidas por você"}
          {unpermittedAlive.length > 0
            ? ` · ${unpermittedAlive.length} ${unpermittedAlive.length === 1 ? "espécie da evolução viva ainda não permitida" : "espécies da evolução vivas ainda não permitidas"}`
            : " · nenhuma espécie da evolução sem permissão"}.
        </p>
        {confirmPlayerOnly && !w.playerSpeciesOnly && (
          <div className="mt-2 rounded-xl bg-[#3a2a16] px-3 py-3">
            <p className="text-sm text-[#f3e2c7]">
              {unpermittedAlive.length} {unpermittedAlive.length === 1 ? "espécie viva surgiu" : "espécies vivas surgiram"} pela
              evolução e você ainda não permitiu {unpermittedAlive.length === 1 ? "ela" : "elas"} de existir
              ({unpermittedAlive.slice(0, 4).map((s) => s.name).join(", ")}{unpermittedAlive.length > 4 ? ` e mais ${unpermittedAlive.length - 4}` : ""}).
              O que fazer com {unpermittedAlive.length === 1 ? "ela" : "elas"} ao ligar a opção?
            </p>
            <div className="mt-2 flex flex-col gap-2">
              <button
                type="button"
                className="rounded-lg bg-[#2dd4bf] px-3 py-2.5 font-semibold text-[#04241f]"
                onClick={() => { setConfirmPlayerOnly(false); p.onTogglePlayerSpeciesOnly(true, "permit"); }}
              >
                Permitir {unpermittedAlive.length === 1 ? "ela" : "todas"} e ligar
              </button>
              <button
                type="button"
                className="rounded-lg bg-[#e5484d] px-3 py-2.5 font-semibold text-white"
                onClick={() => { setConfirmPlayerOnly(false); p.onTogglePlayerSpeciesOnly(true, "extinguish"); }}
              >
                Extinguir as não permitidas e ligar
              </button>
              <button
                type="button"
                className="rounded-lg bg-[#16213a] px-3 py-2.5"
                onClick={() => setConfirmPlayerOnly(false)}
              >
                Cancelar
              </button>
            </div>
            <p className="mt-2 text-xs text-[#c9b18c]">
              Também dá para permitir uma por uma na aba Espécies, antes de ligar.
            </p>
          </div>
        )}
        {w.playerSpeciesOnly && (
          <p className="mt-2 text-xs text-[#7ef0dd]">
            Valendo agora neste mundo: crie espécies no editor (aba Vida) e permita ou revogue espécies
            uma por uma na aba Espécies — revogar a permissão de uma espécie com a opção ligada extingue ela.
          </p>
        )}
        <label className="mt-3 flex items-center gap-2 rounded-xl bg-[#2a1638] px-3 py-2.5 text-sm font-medium text-[#f0abfc]">
          <input
            type="checkbox"
            checked={w.crossbreedingEnabled}
            onChange={(e) => p.onToggleCrossbreeding(e.target.checked)}
            className="h-5 w-5 shrink-0 accent-[#e879f9]"
          />
          Reprodução entre espécies semelhantes {w.crossbreedingEnabled ? "(ligada)" : "(desligada)"}
        </label>
        <p className="mt-2 text-sm leading-relaxed text-[#c6d2ea]">
          Ligada, espécies parecidas podem se reproduzir entre si — <strong>mas só dentro da mesma
          família</strong>, no sistema de famílias da aba Espécies, onde você adiciona e tira espécies
          de cada família. Nada de rato cruzando com elefante: família diferente, sem cruzamento.
          Dentro da família, ainda precisa ser parecido de verdade (ancestral comum, ou mesmo ambiente
          e características semelhantes) para nascer filhote híbrido na superfície e, com as gerações,
          uma nova espécie híbrida ou a união das duas numa só. Ela pode acontecer <strong>mesmo com
          “apenas espécies criadas pelo player” ligada</strong>, mas nesse caso <strong>só entre as
          espécies já presentes criadas ou permitidas por você</strong>. Desligada, nenhum cruzamento
          entre espécies diferentes acontece.
        </p>
        <p className="mt-1.5 text-xs text-[#f0abfc]">
          Agora neste mundo: {!w.crossbreedingEnabled
            ? "reprodução entre espécies semelhantes desligada — espécies diferentes não cruzam, nem na superfície nem na evolução."
            : w.playerSpeciesOnly
              ? "ligada, só entre as espécies já presentes criadas ou permitidas por você, e só dentro da mesma família."
              : "ligada para espécies compatíveis da mesma família."}
        </p>
      </div>
      {confirmDelete ? (
        <div className="rounded-xl bg-[#3a1620] px-4 py-3">
          <p className="mb-2 text-sm">Apagar {w.name} e todas as suas espécies para sempre?</p>
          <div className="flex gap-2">
            <button type="button" className="flex-1 rounded-lg bg-[#e5484d] px-3 py-2 font-semibold" onClick={() => p.onDeleteWorld(w.id)}>Apagar</button>
            <button type="button" className="flex-1 rounded-lg bg-[#16213a] px-3 py-2" onClick={() => setConfirmDelete(false)}>Cancelar</button>
          </div>
        </div>
      ) : (
        <button type="button" className="flex items-center justify-center gap-2 rounded-xl bg-[#16213a] px-4 py-2.5 text-[#ff9a9e]" onClick={() => setConfirmDelete(true)}>
          <Trash2 className="h-4 w-4" aria-hidden /> Apagar este mundo
        </button>
      )}
    </div>
  );
}

// Families: the player-edited groups that gate cross-species
// reproduction. Only species of the same family can cross, so a rat
// never reproduces with an elephant. Add/remove species by hand, or
// organize by ancestry and similarity as a starting point.
function FamiliesManager(p: DrawerProps) {
  const [newName, setNewName] = useState("");
  const [newNameError, setNewNameError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftNameError, setDraftNameError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmOrganize, setConfirmOrganize] = useState(false);
  const [addChoice, setAddChoice] = useState<Record<number, string>>({});
  const multi = p.species.filter((s) => s.stage === "multi" && !s.extinct);
  const unassigned = multi.filter((s) => s.familyId == null);
  return (
    <div className="rounded-xl bg-[#2a1638] px-3 py-3">
      <h3 className="flex items-center gap-2 font-semibold text-[#f0abfc]">
        <Users className="h-4 w-4" aria-hidden /> Famílias
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-[#e9d5ff]">
        A reprodução entre espécies semelhantes só acontece <strong>dentro da mesma família</strong> —
        nada de rato cruzando com elefante e nascendo um ratofante. Você monta as famílias: crie uma,
        adicione as espécies que são parentes e tire quem não pertence. Espécie sem família não cruza
        com nenhuma outra. Descendentes e híbridos herdam a família dos pais.
      </p>
      {!p.world.crossbreedingEnabled && (
        <p className="mt-1.5 text-xs text-[#d8b4fe]">
          A opção “reprodução entre espécies semelhantes” está desligada neste mundo (aba Planeta) —
          as famílias ficam prontas para quando você ligar.
        </p>
      )}
      {unassigned.length > 0 && (
        <p className="mt-1.5 text-xs font-medium text-[#ffb454]">
          {unassigned.length} {unassigned.length === 1 ? "espécie viva está" : "espécies vivas estão"} sem
          família: {unassigned.map((s) => s.name).join(", ")}.
        </p>
      )}
      <div className="mt-2.5 flex flex-col gap-2">
        {confirmOrganize ? (
          <div className="rounded-xl bg-[#0b1120] px-3 py-2.5">
            <p className="text-sm text-[#e9d5ff]">
              Organizar por parentesco e semelhança substitui as famílias atuais deste mundo. Depois
              você pode adicionar ou tirar espécies de cada uma.
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => { setConfirmOrganize(false); p.onOrganizeFamilies(); }}
                className="flex-1 rounded-lg bg-[#f0abfc] px-3 py-2 text-sm font-semibold text-[#3b0764]">
                Organizar famílias
              </button>
              <button type="button" onClick={() => setConfirmOrganize(false)} className="rounded-lg bg-[#16213a] px-3 py-2 text-sm">
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => (p.families.length > 0 ? setConfirmOrganize(true) : p.onOrganizeFamilies())}
            aria-label="Organizar as famílias automaticamente por parentesco e semelhança"
            className="w-full rounded-xl bg-[#f0abfc] px-4 py-2.5 text-sm font-semibold text-[#3b0764]">
            Organizar famílias por parentesco e semelhança
          </button>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) { setNewNameError("Dê um nome à família antes de criar."); return; }
            setNewNameError("");
            p.onCreateFamily(newName);
            setNewName("");
          }}
        >
          <label className="sr-only" htmlFor="nova-familia">Nome da nova família</label>
          <input id="nova-familia" {...FIELDS.createFamily.name} value={newName}
            onChange={(e) => { setNewName(e.target.value); setNewNameError(""); }}
            placeholder="Nome da nova família"
            className="min-w-0 flex-1 rounded-xl bg-[#0b1120] px-3 py-2.5 text-sm text-[#e8edf7] outline-none" />
          <button type="submit"
            className="flex shrink-0 items-center gap-1 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm font-medium">
            <Plus className="h-4 w-4" aria-hidden /> Criar família
          </button>
        </form>
        {newNameError && <p className="text-xs font-medium text-[#ffb454]">{newNameError}</p>}
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {p.families.map((family) => {
          const members = multi.filter((s) => s.familyId === family.id);
          const candidates = multi.filter((s) => s.familyId !== family.id);
          const choice = addChoice[family.id] ?? "";
          return (
            <div key={family.id} className="rounded-xl bg-[#0b1120] px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: `hsl(${Math.round(family.colorHue * 360)} 80% 68%)` }} />
                {editingId === family.id ? (
                  <form className="flex min-w-0 flex-1 flex-wrap gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!draftName.trim()) { setDraftNameError("A família precisa de um nome."); return; }
                      setDraftNameError("");
                      p.onRenameFamily(family, draftName);
                      setEditingId(null);
                    }}>
                    <label className="sr-only" htmlFor={`familia-${family.id}`}>Novo nome da família {family.name}</label>
                    <input id={`familia-${family.id}`} {...FIELDS.updateFamily.name} value={draftName}
                      onChange={(e) => { setDraftName(e.target.value); setDraftNameError(""); }}
                      autoFocus
                      className="min-w-0 flex-1 rounded-lg bg-[#16213a] px-2.5 py-1.5 text-sm text-[#e8edf7] outline-none" />
                    <button type="submit" className="shrink-0 rounded-lg bg-[#2dd4bf] px-2.5 py-1.5 text-sm font-semibold text-[#04241f]">Salvar</button>
                    <button type="button" onClick={() => { setEditingId(null); setDraftNameError(""); }} className="shrink-0 rounded-lg bg-[#16213a] px-2.5 py-1.5 text-sm">Cancelar</button>
                    {draftNameError && <p className="w-full text-xs font-medium text-[#ffb454]">{draftNameError}</p>}
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate font-medium">{family.name}</span>
                    <span className="shrink-0 text-xs text-[#8fa3c8]">{members.length} {members.length === 1 ? "espécie" : "espécies"}</span>
                    <button type="button" aria-label={`Renomear a família ${family.name}`}
                      onClick={() => { setEditingId(family.id); setDraftName(family.name); }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#16213a] text-[#2dd4bf]">
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button type="button" aria-label={`Apagar a família ${family.name}`}
                      onClick={() => setConfirmDeleteId(family.id)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#16213a] text-[#ff9a9e]">
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </>
                )}
              </div>
              {confirmDeleteId === family.id && (
                <div className="mt-2 rounded-lg bg-[#3a1620] px-2.5 py-2">
                  <p className="text-xs text-[#ffd7d9]">
                    Apagar {family.name}? As espécies dela ficam sem família e param de cruzar com outras espécies.
                  </p>
                  <div className="mt-1.5 flex gap-1.5">
                    <button type="button" onClick={() => { setConfirmDeleteId(null); p.onDeleteFamily(family); }}
                      className="rounded-lg bg-[#e5484d] px-3 py-1.5 text-xs font-semibold text-white">Apagar família</button>
                    <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-lg bg-[#16213a] px-3 py-1.5 text-xs">Cancelar</button>
                  </div>
                </div>
              )}
              {members.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {members.map((s) => (
                    <li key={s.id} className="flex items-center gap-1 rounded-full bg-[#16213a] py-1 pl-2.5 pr-1 text-xs">
                      <button type="button" onClick={() => p.onSelectSpecies(s)} aria-label={`Ver biologia de ${s.name}`} className="font-medium">
                        {s.name}
                      </button>
                      <button type="button" onClick={() => p.onSetSpeciesFamily(s, null)}
                        aria-label={`Tirar ${s.name} da família ${family.name}`}
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0b1120] text-[#ff9a9e]">
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-xs text-[#8fa3c8]">Nenhuma espécie viva nesta família ainda — adicione aqui embaixo.</p>
              )}
              {candidates.length > 0 && (
                <div className="mt-2 flex gap-1.5">
                  <label className="sr-only" htmlFor={`adicionar-${family.id}`}>Espécie para adicionar à família {family.name}</label>
                  <select id={`adicionar-${family.id}`} value={choice}
                    onChange={(e) => setAddChoice((c) => ({ ...c, [family.id]: e.target.value }))}
                    className="min-w-0 flex-1 rounded-lg bg-[#16213a] px-2.5 py-2 text-sm text-[#e8edf7] outline-none">
                    <option value="">Adicionar uma espécie…</option>
                    {candidates.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}{s.familyId != null ? ` (hoje: ${p.families.find((f) => f.id === s.familyId)?.name ?? "outra família"})` : " (sem família)"}
                      </option>
                    ))}
                  </select>
                  <button type="button" disabled={!choice}
                    aria-label={`Adicionar a espécie escolhida à família ${family.name}`}
                    onClick={() => {
                      const s = candidates.find((x) => x.id === Number(choice));
                      if (s) { p.onSetSpeciesFamily(s, family.id); setAddChoice((c) => ({ ...c, [family.id]: "" })); }
                    }}
                    className="shrink-0 rounded-lg bg-[#2dd4bf] px-3 py-2 text-sm font-semibold text-[#04241f] disabled:opacity-40">
                    Adicionar
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {p.families.length === 0 && (
          <p className="text-sm text-[#d8b4fe]">
            Nenhuma família ainda neste mundo — enquanto isso, nenhuma espécie cruza com outra.
            Toque em “Organizar famílias” para agrupar por parentesco e semelhança, ou crie uma família
            e adicione as espécies na mão.
          </p>
        )}
      </div>
    </div>
  );
}

function SpeciesTab(p: DrawerProps) {
  const [confirmRevokeId, setConfirmRevokeId] = useState<number | null>(null);
  const alive = p.species.filter((s) => !s.extinct);
  // Extinct species are NOT all listed here. The only dead ever shown are
  // the ones killed by the most recent catastrophe (or by the specific
  // event whose notification the player opened) — the rest of the
  // world's extinct history stays out of the list.
  const byId = new Map(p.species.map((s) => [s.id, s]));
  const filteredDead = p.deathFilter
    ? p.deathFilter.ids.map((id) => byId.get(id)).filter((s): s is SpeciesData => s != null)
    : null;
  const lastDead = !p.deathFilter && p.lastDeaths
    ? p.lastDeaths.ids.map((id) => byId.get(id)).filter((s): s is SpeciesData => s != null)
    : [];
  const row = (s: SpeciesData) => (
    <div key={s.id} className="w-full rounded-xl bg-[#16213a] py-1.5 pl-3 pr-1.5">
    <div className="flex w-full items-center gap-2">
      <button type="button" onClick={() => p.onSelectSpecies(s)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Ver biologia de ${s.name}`}>
        <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: `hsl(${Math.round(s.genome.hue * 360)} ${Math.round(s.genome.sat * 100)}% ${Math.round(s.genome.light * 100)}%)` }} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{s.name}</span>
          <span className="block text-xs text-[#8fa3c8]">
            {s.stage === "microbe"
              ? (s.genome.kingdom === "planta" ? "Célula vegetal" : "Célula animal")
              : s.genome.kingdom === "planta"
                ? `Planta · ${assetLabel(CANOPY_STYLES, s.genome.canopyStyle)}`
                : `${habitatShort(s.genome.habitat)} · ${assetLabel(EYE_STYLES, s.genome.eyeStyle).toLowerCase()}, ${assetLabel(MOUTH_STYLES, s.genome.mouthStyle).toLowerCase()}`}
            {" · "}{s.genome.body === "planeta" ? "planeta" : s.genome.body.replace("lua", "Lua ")} · pop. {formatPop(s.population)}
          </span>
          {s.stage === "multi" && s.genome.kingdom !== "planta" && (
            <span className="mt-0.5 block truncate text-xs text-[#a9bcdf]">
              {kaometroPrimaryLabel(s.genome)} · {isRational(s.genome) ? "racional" : "irracional"} ({Math.round(s.genome.reasoning * 100)}%)
              {s.genome.migration.enabled ? ` · migra ${migrationRouteLabel(s.genome.migration)}` : ""}
              {hasProgrammedDiet(s.genome) ? ` · dieta programada (${programmedDietLines(s.genome, p.species).length} ${programmedDietLines(s.genome, p.species).length === 1 ? "item" : "itens"})` : ""}
            </span>
          )}
          {s.stage === "multi" && hasBioluminescence(s.genome) && (
            <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-[#a5f3fc]">
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: `hsl(${Math.round(normalizeBioluminescence(s.genome.bioluminescence).hue * 360)} 92% 65%)`, boxShadow: `0 0 7px hsl(${Math.round(normalizeBioluminescence(s.genome.bioluminescence).hue * 360)} 92% 65%)` }} />
              {bioluminescenceStyleLabel(s.genome)} — brilha no escuro
            </span>
          )}
          {s.stage === "multi" && (() => {
            const family = p.families.find((f) => f.id === s.familyId);
            return (
              <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-[#d8b4fe]">
                <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: family ? `hsl(${Math.round(family.colorHue * 360)} 80% 68%)` : "#475569" }} />
                {family ? family.name : "sem família — não cruza com outras espécies"}
              </span>
            );
          })()}
          {s.mutation && (
            <span className="mt-0.5 block truncate text-xs text-[#7ee081]">Mini mutação herdada: {Math.max(1, Math.floor(s.mutation.progress * 100))}% da espécie carrega — {s.mutation.label}</span>
          )}
          {(s.genome.hybridParents?.length ?? 0) === 2 && (
            <span className="mt-0.5 block truncate text-xs text-[#f0abfc]">
              Espécie híbrida: {s.genome.hybridParents.map((id) => byId.get(id)?.name ?? "espécie antiga").join(" × ")}
            </span>
          )}
          {(s.genome.mergedFrom?.length ?? 0) > 0 && (
            <span className="mt-0.5 block truncate text-xs text-[#f0abfc]">
              União de espécies: absorveu {s.genome.mergedFrom.map((id) => byId.get(id)?.name ?? "espécie antiga").join(", ")}
            </span>
          )}
          <span className={`mt-0.5 block truncate text-xs font-medium ${speciesAllowedByPlayer(s) ? "text-[#7ef0dd]" : "text-[#ffb454]"}`}>
            {speciesOriginLabel(s)}
          </span>
        </span>
      </button>
      {!s.extinct && s.stage === "multi" && (
        <button type="button" onClick={() => p.onEditSpecies(s)} aria-label={`Editar ${s.name} no criador de criaturas`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0b1120] text-[#2dd4bf]">
          <Pencil className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
    {!s.extinct && s.stage === "multi" && hasMigrationRoute(s.genome.migration) && (() => {
      const status = p.migrationStatuses.find((x) => x.speciesId === s.id);
      return (
        <div className="pb-1.5 pr-1 pt-1.5">
          <p className="text-xs leading-snug text-[#7ef0dd]">
            {status
              ? status.label
              : `Motivo da rota: ${MIGRATION_PURPOSE_ACTION[s.genome.migration.trigger]} no destino — parte sozinha quando essa necessidade aparece e só volta quando terminar.`}
          </p>
          <button type="button" onClick={() => p.onForceMigration(s)}
            aria-label={`Forçar a migração de ${s.name} agora, pela rota programada, para ${MIGRATION_PURPOSE_ACTION[s.genome.migration.trigger]} no destino`}
            className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#ffb454] px-3 py-2.5 text-sm font-bold text-[#1a1206] active:bg-[#ffc478]">
            <Route className="h-4 w-4" aria-hidden /> Forçar migração agora
          </button>
        </div>
      );
    })()}
    {!s.extinct && s.origin === "evolution" && (
      <div className="flex items-center justify-between gap-2 pb-1 pr-1 pt-1.5">
        <span className="text-xs text-[#8fa3c8]">
          {s.playerAllowed
            ? "Permitida por você: pode viver com a opção ligada."
            : p.world.playerSpeciesOnly
              ? "Não permitida — não deveria estar viva com a opção ligada."
              : "Não permitida: se ligar “apenas espécies criadas pelo player”, ela precisa de permissão pra viver."}
        </span>
        {s.playerAllowed ? (
          confirmRevokeId === s.id ? (
            <span className="flex shrink-0 gap-1.5">
              <button
                type="button"
                onClick={() => { setConfirmRevokeId(null); p.onSetSpeciesPermission(s, false); }}
                aria-label={p.world.playerSpeciesOnly ? `Confirmar: revogar a permissão de ${s.name} e extinguir a espécie` : `Confirmar: revogar a permissão de ${s.name}`}
                className="rounded-full bg-[#e5484d] px-3 py-1.5 text-xs font-semibold text-white"
              >
                {p.world.playerSpeciesOnly ? "Revogar e extinguir" : "Revogar"}
              </button>
              <button type="button" onClick={() => setConfirmRevokeId(null)} className="rounded-full bg-[#0b1120] px-3 py-1.5 text-xs">
                Cancelar
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmRevokeId(s.id)}
              aria-label={`Revogar a permissão de ${s.name}`}
              className="shrink-0 rounded-full bg-[#0b1120] px-3 py-1.5 text-xs font-medium text-[#ff9a9e]"
            >
              Revogar permissão
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={() => p.onSetSpeciesPermission(s, true)}
            aria-label={`Permitir ${s.name} de existir neste mundo`}
            className="shrink-0 rounded-full bg-[#2dd4bf] px-3 py-1.5 text-xs font-semibold text-[#04241f]"
          >
            Permitir existir
          </button>
        )}
      </div>
    )}
    </div>
  );
  if (filteredDead && p.deathFilter) {
    return (
      <div className="flex flex-col gap-2">
        <h3 className="font-semibold text-[#ffb4ab]">Mortas neste evento — {p.deathFilter.label} ({filteredDead.length})</h3>
        <p className="text-sm text-[#8fa3c8]">Só as espécies que morreram nesta catástrofe. Toque numa para ver a biologia dela.</p>
        <div className="flex flex-col gap-2 opacity-70">{filteredDead.map(row)}</div>
        {filteredDead.length === 0 && <p className="rounded-xl bg-[#16213a] px-3 py-3 text-sm text-[#8fa3c8]">Nenhuma espécie morreu neste evento.</p>}
        <button type="button" onClick={p.onClearDeathFilter} className="mt-1 rounded-xl bg-[#2dd4bf] px-4 py-3 font-semibold text-[#04241f]">
          Voltar para as espécies vivas
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-[#8fa3c8]">{alive.length} {alive.length === 1 ? "espécie viva" : "espécies vivas"} ({alive.filter((x) => x.stage === "multi" && x.genome.kingdom !== "planta").length} animais, {alive.filter((x) => x.stage === "multi" && x.genome.kingdom === "planta").length} plantas, {alive.filter((x) => x.stage === "microbe").length} linhagens de células). Cada espécie tem sua própria combinação de assets — cara, olhos, boca, cauda ou copa da árvore. Toque numa para ver a biologia, ou no lápis para editar a qualquer momento, mesmo no meio da evolução.</p>
      {p.world.playerSpeciesOnly && (
        <p className="rounded-xl bg-[#0e2a2e] px-3 py-2.5 text-sm text-[#c9f5ee]">
          <strong>“Apenas espécies criadas pelo player” está ligada:</strong> só vivem as espécies criadas
          por você, as células que você semeou e as espécies da evolução permitidas por você — e nenhuma
          espécie nova surge sozinha{p.world.crossbreedingEnabled
            ? ", exceto pelo cruzamento entre as espécies criadas ou permitidas já presentes (reprodução entre espécies semelhantes ligada)"
            : ""}. Permita ou revogue uma por uma aqui embaixo.
        </p>
      )}
      <FamiliesManager {...p} />
      {alive.map(row)}
      {alive.length === 0 && <p className="rounded-xl bg-[#16213a] px-3 py-3 text-sm text-[#8fa3c8]">Nenhuma vida ainda. Vá até a aba Vida e semeie organismos unicelulares.</p>}
      {lastDead.length > 0 && p.lastDeaths && (
        <>
          <h3 className="mt-3 text-sm font-semibold text-[#8fa3c8]">Mortas na última catástrofe — {p.lastDeaths.label} ({lastDead.length})</h3>
          <div className="flex flex-col gap-2 opacity-55">{lastDead.map(row)}</div>
        </>
      )}
    </div>
  );
}

function LifeTab(p: DrawerProps) {
  const [target, setTarget] = useState("planeta");
  const mutating = p.species.filter((s) => !s.extinct && s.mutation);
  const hasCells = p.species.some((s) => !s.extinct && s.stage === "microbe");
  const multiAlive = multicellularAliveCount(p.species);
  return (
    <div className="flex flex-col gap-4">
      {p.world.playerSpeciesOnly && (
        <div className="rounded-xl bg-[#0e2a2e] px-3 py-3">
          <h3 className="mb-1 font-semibold text-[#7ef0dd]">Apenas espécies criadas pelo player — ligada</h3>
          <p className="text-sm leading-relaxed text-[#c9f5ee]">
            Neste mundo só vivem as espécies que você criar no editor, as células que você semear e as
            espécies da evolução que você permitir na aba Espécies. Nada novo surge sozinho: as células
            semeadas não viram multicelulares e não há especiação. {p.world.crossbreedingEnabled
              ? "A exceção é a reprodução entre espécies semelhantes, que está ligada: as espécies criadas ou permitidas já presentes podem cruzar entre si, gerando filhotes híbridos, uma espécie híbrida ou a união das duas."
              : "E como a reprodução entre espécies semelhantes está desligada, também não há filhote híbrido, espécie híbrida nem união de espécies."}
            Para ter um animal ou uma árvore nova, crie no editor aqui embaixo. Dá para desligar na
            aba Planeta, nas configurações de mundo.
          </p>
        </div>
      )}
      {hasCells && (
        <div>
          <h3 className="mb-1 font-semibold">Fase das células</h3>
          <p className="mb-2 text-sm text-[#8fa3c8]">As células semeadas se multiplicam, se juntam em colônias e se especializam aqui, em 2D, até virarem seres multicelulares: a linhagem animal vira animais e a linhagem vegetal vira plantas e árvores — as árvores nascem das próprias células, não aparecem do nada.</p>
          <CellPhase species={p.species} ageYears={p.ageYears} />
        </div>
      )}
      <div className="rounded-xl bg-[#123324] px-3 py-2.5 text-sm text-[#c9ecd2]">
        <strong>Era protegida:</strong> {multiAlive} de {DISASTER_MIN_SPECIES} espécies multicelulares vivas.
        {multiAlive < DISASTER_MIN_SPECIES
          ? " Enquanto não houver pelo menos 10 espécies vivendo na mesma era, nenhum desastre natural cai e nenhuma espécie nova é extinta sozinha — a vida tem dezenas de milhões de anos para se estabelecer e se diversificar."
          : " A biosfera já tem variedade suficiente: desastres naturais estão ligados e caem na cadência normal."}
      </div>
      <div>
        <h3 className="mb-1 font-semibold">Kaometro: a medida de velocidade dos bichos</h3>
        <p className="mb-2 text-sm text-[#8fa3c8]">
          1 kaometro = 2 cabeças alongadas padrões = 5 passos de um bicho pequeno/leve, 3 passos de
          uma criatura média, 2 passos de uma criatura grande, 1 batida de voo dos voadores e 4
          batidas de nado dos nadadores. A velocidade de cada espécie é medida em kaometros por
          segundo na ficha de biologia e no editor: ela vem da cadência de passos/batidas que o
          atributo de velocidade e o corpo sustentam. Correr, voar rápido e nadar rápido é cadência
          maior com o mesmo comprimento de passo/batida — e a animação avança pela distância
          percorrida, então nenhum pé patina e espécie rápida é rápida de verdade ao acompanhar ou
          controlar na superfície.
        </p>
      </div>
      <div>
        <h3 className="mb-1 font-semibold">Mutações graduais (dentro da espécie)</h3>
        <p className="mb-2 text-sm text-[#8fa3c8]">É assim que a evolução funciona de verdade: todo filhote nasce com uma mini mutação. Se ele crescer e se reproduzir, pode passar a mutação pros filhos — e, geração após geração, ela vai ficando mais comum até virar o traço normal da espécie inteira. Enquanto são poucos portadores, ela também pode se perder, se não for passada adiante. Mutações úteis — empurradas pelo terreno e pelo clima, pela rotina, pelos costumes do grupo ou pela migração — se espalham mais rápido; as neutras vão pela sorte. Foi assim, passo a passo, que o ancestral terrestre das baleias foi frequentando cada vez mais a água e, mutação após mutação, virou um animal totalmente aquático: no jogo, habitat também muda aos poucos (terra → anfíbio → água), com o corpo acompanhando — nadadeira é coisa de quem vive na água. É um processo lento, em escala geológica: uma mutação leva dezenas de milhões de anos para se espalhar até virar o comum, e só algumas espécies estão mutando ao mesmo tempo. Quando uma mutação chega a ~100%, ela vira parte permanente e visível do corpo da MESMA espécie: não nasce espécie nem subespécie nova. Isso continua acontecendo enquanto você anda pela superfície. Já uma espécie nova de verdade é rara — mais ou menos uma a cada dezenas de milhões de anos no planeta inteiro, e cada vez mais rara conforme os nichos enchem — mas quando ela surge, surge bem diferente da espécie-mãe (tamanho, proporções, dieta ou até o ambiente), mantendo a assinatura da família: mesma postura e plano de pernas, mesmo padrão de pele e o traço marcante da mãe, como placas, vela, chifres ou presas.</p>
        <label className="flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm">
          <input type="checkbox" checked={p.world.mutationsEnabled} onChange={(e) => p.onToggleMutations(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#2dd4bf]" />
          Mutações graduais {p.world.mutationsEnabled ? "ligadas" : "desligadas"} neste mundo
        </label>
        {p.world.mutationsEnabled && mutating.length > 0 && (
          <div className="mt-2 flex flex-col gap-2">
            {mutating.map((s) => (
              <div key={s.id} className="rounded-xl bg-[#16213a] px-3 py-2.5">
                <p className="text-sm"><strong>{s.name}</strong> <span className="text-[#8fa3c8]">— {s.mutation!.label}</span></p>
                <div className="mt-1.5 h-1.5 rounded-full bg-[#0b1120]">
                  <div className="h-full rounded-full bg-[#7ee081]" style={{ width: `${Math.max(2, Math.round(s.mutation!.progress * 100))}%` }} />
                </div>
                <p className="mt-1 text-xs text-[#8fa3c8]">{Math.max(1, Math.floor(s.mutation!.progress * 100))}% da espécie carrega · passa de pais para filhos · {MUTATION_KIND_LABEL[s.mutation!.kind]} · nasceu há {formatYears(s.mutation!.startedYear)}</p>
              </div>
            ))}
          </div>
        )}
        {p.world.mutationsEnabled && mutating.length === 0 && (
          <p className="mt-2 text-xs text-[#8fa3c8]">Nenhuma mutação se espalhando agora — filhotes nascem com mini mutações o tempo todo, e alguma delas começa a passar de pai pra filho com o passar dos anos, inclusive durante a exploração da superfície.</p>
        )}
      </div>
      <div className="rounded-xl bg-[#2a1638] px-3 py-3">
        <h3 className="mb-1 font-semibold text-[#f0abfc]">Reprodução entre espécies da mesma família</h3>
        <p className="text-sm leading-relaxed text-[#e9d5ff]">
          Espécies diferentes só se reproduzem entre si quando são da <strong>mesma família</strong> —
          no sistema de famílias da aba Espécies, onde você cria famílias e adiciona ou tira espécies
          de cada uma. Família diferente não cruza, então nada de rato com elefante virando ratofante.
          Dentro da família, ainda precisa ser parente de verdade: <strong>ancestral comum</strong>
          (mãe e filha, irmãs, primas), ou <strong>mesmo ambiente</strong> e
          <strong> características semelhantes</strong> (mesmo meio, tamanho, dieta e plano de corpo parecidos).
          Na superfície você vê isso acontecendo: adultos de espécies compatíveis se cortejam, acasalam e o
          filhote nasce <strong>híbrido</strong>, com o corpo misturado dos dois pais. Com o passar das gerações, o
          cruzamento repetido tem um de dois desfechos: ou os híbridos se estabelecem como uma <strong>nova
          espécie híbrida</strong> (e as duas espécies-mãe continuam existindo), ou — quando as duas são parecidas
          demais — elas cruzam tanto que <strong>se unem numa só espécie</strong>, com características das duas.
          Na ficha de biologia de cada espécie dá para ver com quais outras ela pode cruzar e qual desfecho é o provável.
        </p>
        <label className="mt-3 flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm font-medium text-[#f0abfc]">
          <input
            type="checkbox"
            checked={p.world.crossbreedingEnabled}
            onChange={(e) => p.onToggleCrossbreeding(e.target.checked)}
            className="h-5 w-5 shrink-0 accent-[#e879f9]"
          />
          Reprodução entre espécies semelhantes {p.world.crossbreedingEnabled ? "ligada" : "desligada"} neste mundo
        </label>
        <p className="mt-2 text-sm font-medium text-[#f0abfc]">
          {!p.world.crossbreedingEnabled
            ? "Desligada neste mundo: espécies diferentes não cruzam, não nasce filhote híbrido, nenhuma espécie híbrida se estabelece e nenhuma união acontece. Ligue aqui ou nas configurações de mundo (aba Planeta) para permitir."
            : p.world.playerSpeciesOnly
              ? "Ligada — e pode acontecer mesmo com “apenas espécies criadas pelo player” ligada, mas só entre as espécies já presentes criadas ou permitidas por você, e só dentro da mesma família. Uma espécie da evolução sem permissão não entra no cruzamento."
              : "Ligada: pode acontecer entre espécies compatíveis da mesma família. Edite as famílias na aba Espécies."}
        </p>
      </div>
      <div className="rounded-xl bg-[#16213a] px-3 py-3">
        <h3 className="mb-1 font-semibold">Funções vitais, dieta programada, migração e raciocínio</h3>
        <p className="text-sm leading-relaxed text-[#c6d2ea]">
          Todo ser vivo aqui tem as funções de um ser vivo, adaptadas: nutrição (fome, sede, fotossíntese),
          respiração e circulação (aceleram com esforço e calor), excreção, movimento, sentidos,
          termorregulação, imunidade e higiene, sono, crescimento, envelhecimento, reprodução com
          cuidado dos filhotes, comunicação e aprendizado. No editor de cada espécie (categorias
          <strong> Dieta</strong>, <strong>Vida</strong>, <strong>Rota</strong> e <strong>Jeito</strong>) dá para
          <strong> programar a dieta</strong> — decidir exatamente <strong>qual animal</strong> ele caça e come, ou
          <strong> qual fruta, folha ou raiz de qual árvore/planta</strong> ele come, e se ele só come isso ou
          só prefere; ajustar metabolismo, fertilidade, longevidade, cuidado parental, imunidade, sentidos e
          termorregulação; programar a <strong>rota de migração</strong> de quem tem asas ou nada — a rota sai
          da área onde os exemplares mais se concentram e você desenha o caminho <strong>fora do planeta</strong>,
          colocando pontos ou traçando a linha no globo até o destino, ida e volta ou só ida, com mais de uma
          rota por espécie se quiser — a rota tem um <strong>motivo</strong> (se reproduzir, comer, beber, fugir
          do clima ou passar a estação): quando essa necessidade aparece, a espécie <strong>parte sozinha</strong>,
          cumpre o motivo no destino e <strong>só volta quando terminar</strong> (só ida fica lá), e na ficha de
          biologia e na lista de espécies tem o botão <strong>Forçar migração agora</strong> para mandar ela partir
          na hora; e aumentar o
          <strong> raciocínio</strong> de irracional até racional e sapiente — racional planeja, lembra lugares,
          coopera e ensina; sapiente usa ferramentas e constrói abrigos.
        </p>
        <p className="mt-2 text-xs text-[#8fa3c8]">
          Agora neste mundo: {p.species.filter((x) => !x.extinct && x.stage === "multi" && x.genome.migration.enabled).length} espécies migratórias ·{" "}
          {p.species.filter((x) => !x.extinct && x.stage === "multi" && hasProgrammedDiet(x.genome)).length} com dieta programada ·{" "}
          {p.species.filter((x) => !x.extinct && x.stage === "multi" && isRational(x.genome)).length} racionais.
        </p>
      </div>
      <div>
        <h3 className="mb-1 font-semibold">Semear vida unicelular</h3>
        <p className="mb-2 text-sm text-[#8fa3c8]">Semear cria duas linhagens de células juntas: células animais e células vegetais (com cloroplastos). Na fase das células você vê elas se multiplicando e se juntando; em alguns milhões de anos cada linhagem vira multicelular — animais de um lado, plantas e árvores do outro. Espécie nova não é extinta logo em seguida: ela tem um período de estabelecimento de ~12 milhões de anos, e desastres naturais só ligam com pelo menos 10 espécies multicelulares vivas na mesma era.{p.world.playerSpeciesOnly ? " Com “apenas espécies criadas pelo player” ligada, as células semeadas por você podem viver, mas não viram multicelulares sozinhas — seres multicelulares só os que você criar no editor ou permitir." : ""}</p>
        <label className={labelCls} htmlFor="seed-target">Onde semear</label>
        <select id="seed-target" className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="planeta">No planeta</option>
          {Array.from({ length: p.world.moons }, (_, i) => (
            <option key={i} value={`lua${i + 1}`}>Na Lua {i + 1}</option>
          ))}
        </select>
        <button type="button" onClick={() => p.onSeedLife(target)} className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#7ee081] px-4 py-3 font-semibold text-[#0c2410]">
          <Sparkles className="h-4 w-4" aria-hidden /> Semear vida
        </button>
      </div>
      <div>
        <h3 className="mb-1 font-semibold">Criar espécie multicelular</h3>
        <p className="mb-2 text-sm text-[#8fa3c8]">Desenhe um animal ou uma árvore no editor, montando o modelo a partir da lista de assets: formato de cabeça, olhos, boca, nariz, orelhas, cauda, patas e pele nos animais; tronco, copa, folhas, frutos e raízes nas plantas. Nenhuma espécie precisa ter a mesma cara da outra.</p>
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => p.onCreateSpecies("animal")} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#16213a] px-4 py-3">
            <Plus className="h-4 w-4" aria-hidden /> Criar um animal
          </button>
          <button type="button" onClick={() => p.onCreateSpecies("planta")} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#123324] px-4 py-3 text-[#c9ecd2]">
            <Plus className="h-4 w-4" aria-hidden /> Criar uma planta / árvore
          </button>
        </div>
      </div>
      <div>
        <h3 className="mb-1 font-semibold">Lista de assets dos seres vivos</h3>
        <p className="mb-2 text-sm text-[#8fa3c8]">Cada espécie é montada sorteando um item de cada lista — e a evolução troca esses itens ao longo do tempo, então a cara e o corpo mudam de verdade entre espécies e gerações.</p>
        <div className="flex flex-col gap-2 text-sm">
          {([
            ["Cabeça", HEAD_SHAPES], ["Olhos", EYE_STYLES], ["Boca", MOUTH_STYLES], ["Nariz", NOSE_STYLES],
            ["Orelhas", EAR_STYLES], ["Cauda", TAIL_STYLES], ["Patas", FOOT_STYLES], ["Pele", SKIN_STYLES],
            ["Tronco (árvores)", TRUNK_STYLES], ["Copa (árvores)", CANOPY_STYLES], ["Folhas", LEAF_STYLES],
            ["Frutos e flores", FRUIT_STYLES], ["Raízes", ROOT_STYLES], ["Células", CELL_STYLES],
          ] as [string, { id: string; label: string }[]][]).map(([title, list]) => (
            <div key={title} className="rounded-xl bg-[#16213a] px-3 py-2.5">
              <p className="font-medium">{title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#8fa3c8]">{list.map((a) => a.label).join(" · ")}</p>
            </div>
          ))}
        </div>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">Registro de eventos</h3>
        {p.eventLog.length === 0 && <p className="text-sm text-[#8fa3c8]">Especiações, extinções e saltos evolutivos aparecem aqui.</p>}
        <ul className="flex flex-col gap-1.5">
          {p.eventLog.map((e, i) => (
            <li key={i} className="rounded-lg bg-[#16213a] px-3 py-2 text-sm">
              <span className="text-[#ffb454]">{formatYears(e.age)} — </span>{e.text}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">Os 13 biomas</h3>
        <div className="flex flex-wrap gap-1.5">
          {BIOMES.map((b) => (
            <span key={b.id} className="flex items-center gap-1.5 rounded-full bg-[#16213a] px-2.5 py-1 text-xs">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: `#${b.color.toString(16).padStart(6, "0")}` }} aria-hidden />
              {b.name}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function CatastrophesTab(p: DrawerProps) {
  const [armed, setArmed] = useState<string | null>(null);
  const alive = p.species.filter((s) => !s.extinct);
  const extinctCount = p.species.filter((s) => s.extinct).length;
  // Natural disasters stay OFF until at least 10 multicellular species
  // (animals + plants) live in the same era.
  const locomoting = locomotingMulticellularCount(p.species);
  const multiAlive = multicellularAliveCount(p.species);
  const disastersOn = naturalDisastersUnlocked(p.species);
  void locomoting;
  const [confirmKillAll, setConfirmKillAll] = useState(false);
  const catEvents = p.eventLog.filter((e) => e.text.includes(":") && (e.text.startsWith("Extinção total") || CATASTROPHES.some((c) => e.text.startsWith(c.name))));
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl bg-[#3a1620] px-3 py-3">
        <p className="flex items-center gap-2 font-semibold text-[#ffb4ab]"><Skull className="h-4 w-4" aria-hidden /> Extinções em massa, como na Terra</p>
        <p className="mt-1 text-sm text-[#e8c4c0]">Na história real, a vida quase acabou pelo menos 5 vezes. Aqui é igual: catástrofes também caem sozinhas durante a evolução (mais ou menos uma a cada 40–100 milhões de anos) — e quem sobrevive depende do corpo: tamanho, habitat, dieta, resistência ao frio e vida social. Micróbios atravessam a maioria, como aconteceu na Terra — mas nenhuma espécie está garantida: uma espécie com 0 de resistência ao frio numa era glacial, por exemplo, é quase certamente apagada.</p>
        <p className="mt-2 rounded-lg bg-[#2a0d12] px-2.5 py-2 text-xs text-[#e8c4c0]">
          {disastersOn
            ? `Desastres naturais LIGADOS: já são ${multiAlive} espécies multicelulares vivas na mesma era (animais e plantas), variedade suficiente para a biosfera aguentar uma extinção em massa. Eles caem na cadência normal, mais ou menos um a cada 40–100 milhões de anos.`
            : `Desastres naturais DESLIGADOS por enquanto: são ${multiAlive} de ${DISASTER_MIN_SPECIES} espécies multicelulares vivas. Enquanto a vida ainda é célula ou as primeiras espécies estão se estabelecendo, nenhum desastre cai sozinho e nenhuma espécie nova é extinta logo depois de surgir — ela tem ~12 milhões de anos de estabelecimento e a era inteira fica protegida até existirem pelo menos 10 espécies vivendo juntas. Provocar uma catástrofe na mão, aqui embaixo, continua sendo escolha sua.`}
        </p>
        <p className="mt-2 text-xs text-[#e8c4c0]">{alive.length} {alive.length === 1 ? "espécie viva" : "espécies vivas"} agora · {extinctCount} já extintas neste mundo</p>
      </div>

      <div className="rounded-xl border border-[#e5484d66] bg-[#2a0d12] px-3 py-3">
        <p className="flex items-center gap-2 font-semibold text-[#ffb4ab]"><Skull className="h-4 w-4" aria-hidden /> Matar todas as espécies</p>
        <p className="mt-1 text-sm text-[#e8c4c0]">Apaga TODA a vida deste mundo de uma vez — animais, plantas e micróbios, no planeta e nas luas. Sem rolagem de sobrevivência: ninguém escapa. Depois dá pra semear vida de novo do zero na aba Vida.</p>
        {alive.length === 0 ? (
          <p className="mt-2 text-xs text-[#e8c4c0]">Já não há nenhuma espécie viva neste mundo.</p>
        ) : confirmKillAll ? (
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => { p.onKillAllSpecies(); setConfirmKillAll(false); }} className="flex-1 rounded-lg bg-[#e5484d] px-3 py-2.5 font-semibold text-white" aria-label={alive.length === 1 ? "Confirmar: matar a única espécie viva" : `Confirmar: matar todas as ${alive.length} espécies vivas`}>
              Confirmar — matar {alive.length === 1 ? "a única espécie" : `as ${alive.length} espécies`}
            </button>
            <button type="button" onClick={() => setConfirmKillAll(false)} className="rounded-lg bg-[#16213a] px-3 py-2.5">Cancelar</button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmKillAll(true)} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-[#e5484d] px-3 py-2.5 font-semibold text-white" aria-label="Matar todas as espécies">
            <Skull className="h-4 w-4" aria-hidden /> Matar todas as espécies ({alive.length} vivas)
          </button>
        )}
      </div>

      <div>
        <h3 className="mb-2 font-semibold">Provocar uma catástrofe agora</h3>
        <p className="mb-2 text-sm text-[#8fa3c8]">O efeito é imediato e permanente: populações desabam, espécies vulneráveis somem e a temperatura (e às vezes a água) do planeta muda.</p>
        <div className="flex flex-col gap-2">
          {CATASTROPHES.map((c) => {
            const isArmed = armed === c.id;
            // Most at-risk alive species for this catastrophe, to preview the danger.
            const atRisk = alive
              .map((s) => ({ s, chance: catastropheExtinctionChance(c, s.genome, s.stage) }))
              .filter((x) => x.chance > 0.35)
              .sort((a, b) => b.chance - a.chance)
              .slice(0, 2);
            return (
              <div key={c.id} className="rounded-xl bg-[#16213a] px-3 py-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold leading-tight">{c.name}</p>
                  <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: `${c.color}33`, color: c.color }}>
                    {Math.round(c.severity * 100)}% de impacto
                  </span>
                </div>
                <p className="mt-0.5 text-xs font-medium" style={{ color: c.color }}>{c.realExample} · {c.whenReal}</p>
                <p className="mt-1.5 text-sm text-[#c6d2ea]">{c.description}</p>
                <div className="mt-2 h-1.5 rounded-full bg-[#0b1120]"><div className="h-full rounded-full" style={{ width: `${Math.round(c.severity * 100)}%`, background: c.color }} /></div>
                <p className="mt-1.5 text-xs text-[#8fa3c8]">
                  {c.tempDelta !== 0 && <>Temperatura {c.tempDelta > 0 ? "+" : ""}{c.tempDelta}°C{c.waterDelta !== 0 ? " · " : ""}</>}
                  {c.waterDelta !== 0 && <>Água {c.waterDelta > 0 ? "+" : ""}{c.waterDelta}%</>}
                  {c.tempDelta === 0 && c.waterDelta === 0 && "Sem mudança direta no clima do planeta."}
                  {atRisk.length > 0 && <> Risco de extinção: {atRisk.map((x) => `${x.s.name} (${Math.round(x.chance * 100)}%)`).join(", ")}.</>}
                </p>
                {alive.length === 0 ? (
                  <p className="mt-2 text-xs text-[#8fa3c8]">Sem vida neste mundo ainda — semeie vida na aba Vida primeiro.</p>
                ) : isArmed ? (
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => { p.onTriggerCatastrophe(c); setArmed(null); }} className="flex-1 rounded-lg bg-[#e5484d] px-3 py-2.5 font-semibold" aria-label={`Confirmar: provocar ${c.name}`}>
                      Confirmar — provocar agora
                    </button>
                    <button type="button" onClick={() => setArmed(null)} className="rounded-lg bg-[#0b1120] px-3 py-2.5">Cancelar</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setArmed(c.id)} className="mt-2 w-full rounded-lg bg-[#0b1120] px-3 py-2.5 text-sm font-medium text-[#ff9a9e]" aria-label={`Provocar ${c.name}`}>
                    Provocar {c.name.toLowerCase()}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {catEvents.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold">Catástrofes que já atingiram este mundo</h3>
          <ul className="flex flex-col gap-1.5">
            {catEvents.map((e, i) => (
              <li key={i} className="rounded-lg bg-[#3a1620] px-3 py-2 text-sm"><span className="text-[#ffb454]">{formatYears(e.age)} — </span>{e.text}</li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h3 className="mb-1 font-semibold">As 5 grandes extinções da Terra</h3>
        <p className="mb-2 text-sm text-[#8fa3c8]">As catástrofes acima são modeladas nestes eventos reais do registro fóssil:</p>
        <div className="flex flex-col gap-2">
          {BIG_FIVE.map((b) => (
            <div key={b.name} className="rounded-xl bg-[#16213a] px-3 py-2.5">
              <p className="font-medium">{b.name} <span className="text-xs font-normal text-[#8fa3c8]">{b.when}</span></p>
              <p className="text-sm text-[#ff9a9e]">{b.loss}</p>
              <p className="text-sm text-[#c6d2ea]">{b.cause}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-[#8fa3c8]">Depois de cada extinção real, os sobreviventes se diversificaram rápido e ocuparam os nichos vazios — aqui acontece o mesmo: a especiação continua a partir de quem restou.</p>
      </div>
    </div>
  );
}

function editPlaceLabel(e: TerrainEdit): string {
  const lat = Math.round((Math.asin(Math.min(1, Math.max(-1, e.y))) * 180) / Math.PI);
  const hemi = lat > 12 ? "perto do polo norte" : lat < -12 ? "perto do polo sul" : "perto do equador";
  const kind = e.biome
    ? `Bioma pintado: ${BIOMES.find((b) => b.id === e.biome)?.name ?? e.biome}`
    : e.delta > 0
      ? "Terreno elevado"
      : "Terreno rebaixado";
  return `${kind} · ${hemi}`;
}

function TerrainTab(p: DrawerProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const stats = terrainMapStats(p.world.terrainMap);
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl bg-[#16213a] px-3 py-3">
        <p className="flex items-center gap-2 font-semibold"><Mountain className="h-4 w-4" aria-hidden /> Editar o terreno no mapa 2D</p>
        <p className="mt-1 text-sm text-[#8fa3c8]">
          O terreno agora se edita num <strong className="text-[#e8edf7]">mapa 2D estilo WorldBox</strong>: o planeta
          desenrolado num mapa plano, com pincel de tamanho ajustável para pintar{" "}
          <strong className="text-[#e8edf7]">terra de plantação, terra de floresta, areia, águas rasas, águas médias e águas profundas</strong>{" "}
          (e os outros biomas). O que você pintar é transcrito para o mundo 3D: aparece no globo orbital e andando
          na superfície, fica salvo no mundo e muda onde as espécies vivem.
        </p>
        <p className="mt-2 text-sm text-[#8fa3c8]">
          Com o mesmo pincel dá para <strong className="text-[#e8edf7]">espalhar espécies de plantas</strong> pelo mapa:
          escolha a planta e pinte onde ela vai crescer (alga/coral na água, árvore/arbusto na terra).
        </p>
        <p className="mt-2 text-sm text-[#8fa3c8]">
          E as águas têm divisão por nível: <strong className="text-[#7ec8f7]">rasa para peixes de rio</strong>,{" "}
          <strong className="text-[#7ec8f7]">média para peixes de mar ou de rios fundos</strong> e{" "}
          <strong className="text-[#7ec8f7]">profunda para peixes abissais</strong> — cada um vive e nada no nível dele.
        </p>
      </div>

      <button type="button" onClick={p.onOpenTerrainMap}
        aria-label="Abrir o mapa 2D de edição de terreno com pincel"
        className="rounded-xl bg-[#2dd4bf] px-4 py-3.5 font-semibold text-[#04241f]">
        Abrir o mapa 2D e pintar com o pincel
      </button>

      <div className="rounded-xl bg-[#16213a] px-3 py-3 text-sm">
        <p className="font-semibold">Neste planeta agora</p>
        <ul className="mt-1 list-disc pl-5 text-[#c6d2ea]">
          <li>{stats.painted} {stats.painted === 1 ? "célula pintada" : "células pintadas"} no mapa 2D</li>
          <li>Águas pintadas: {stats.water.rasa} rasas · {stats.water.media} médias · {stats.water.profunda} profundas</li>
          <li>{stats.plantCells} {stats.plantCells === 1 ? "célula com planta espalhada" : "células com plantas espalhadas"}</li>
        </ul>
      </div>

      {p.world.terrainEdits.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold">Edições antigas no globo ({p.world.terrainEdits.length})</h3>
          <p className="mb-2 text-sm text-[#8fa3c8]">Carimbos do pincel antigo, tocando direto no planeta. Continuam valendo no 3D; o mapa 2D pinta por cima deles.</p>
          <div className="flex flex-col gap-1.5">
            {p.world.terrainEdits.map((e) => (
              <div key={e.id} className="flex items-center gap-2 rounded-xl bg-[#16213a] py-1.5 pl-3 pr-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{editPlaceLabel(e)}</span>
                  <span className="block text-xs text-[#8fa3c8]">tamanho {Math.round(e.radius * 100)}{e.delta !== 0 ? ` · força ${Math.round(Math.abs(e.delta) * 100)}%` : ""}</span>
                </span>
                <button type="button" onClick={() => p.onDeleteTerrainEdit(e.id)} aria-label={`Apagar edição: ${editPlaceLabel(e)}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0b1120] text-[#ff9a9e]">
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ))}
          </div>
          {confirmClear ? (
            <div className="mt-2 rounded-xl bg-[#3a1620] px-4 py-3">
              <p className="mb-2 text-sm">Apagar as edições antigas do globo? O mapa 2D pintado continua.</p>
              <div className="flex gap-2">
                <button type="button" className="flex-1 rounded-lg bg-[#e5484d] px-3 py-2 font-semibold" onClick={() => { p.onClearTerrainEdits(); setConfirmClear(false); }}>Apagar</button>
                <button type="button" className="flex-1 rounded-lg bg-[#16213a] px-3 py-2" onClick={() => setConfirmClear(false)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <button type="button" className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#16213a] px-4 py-2.5 text-[#ff9a9e]" onClick={() => setConfirmClear(true)}>
              <Trash2 className="h-4 w-4" aria-hidden /> Apagar edições antigas do globo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function WorldsTab(p: DrawerProps) {
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={p.onNewWorld} className="mb-1 flex items-center justify-center gap-2 rounded-xl bg-[#ffb454] px-4 py-3 font-semibold text-[#1a1206]">
        <Plus className="h-4 w-4" aria-hidden /> Criar novo mundo
      </button>
      {p.worlds.map((w) => (
        <button key={w.id} type="button" onClick={() => p.onSelectWorld(w.id)} className={`rounded-xl px-3 py-2.5 text-left ${w.id === p.world.id ? "bg-[#2dd4bf] text-[#04241f]" : "bg-[#16213a]"}`}>
          <span className="block font-medium">{w.name}</span>
          <span className={`block text-xs ${w.id === p.world.id ? "text-[#04241fcc]" : "text-[#8fa3c8]"}`}>
            {starDef(w.starType).name} · água {w.waterPct}% · {formatYears(w.ageYears)}
          </span>
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Slider

export function Slider({ label, value, min, max, step, onChange, hint, disabled }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; hint?: string; disabled?: boolean;
}) {
  return (
    <div className={disabled ? "opacity-45" : undefined}>
      <label className={labelCls}>{label}</label>
      <input
        type="range" min={min} max={max} step={step} value={value} aria-label={label} disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#2dd4bf]"
      />
      {hint && <p className="mt-0.5 text-xs text-[#8fa3c8]">{hint}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ Biology

export function BiologySheet({ species: s, parentName, homeRegion, homeZone, individualStatus, playerSpeciesOnly = false, crossbreedingEnabled = true, onSetSpeciesPermission, families = [], onSetSpeciesFamily, onClose, onView, onEdit, onDelete, allSpecies = [], onFollowIndividual, onPlayIndividual, onForceMigration, migrationStatus = null }: {
  species: SpeciesData;
  allSpecies?: SpeciesData[];
  parentName: string | null;
  worldSeeded: boolean;
  homeRegion?: string | null;
  homeZone?: ClimateZone | null;
  individualStatus?: IndividualStatus | null;
  playerSpeciesOnly?: boolean;
  crossbreedingEnabled?: boolean;
  onSetSpeciesPermission?: (s: SpeciesData, allowed: boolean) => void;
  families?: FamilyData[];
  onSetSpeciesFamily?: (s: SpeciesData, familyId: number | null) => void;
  onClose: () => void;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
  // Acompanhar/jogar com ESTE indivíduo (só quando ele foi tocado na superfície)
  onFollowIndividual?: () => void;
  onPlayIndividual?: () => void;
  // Forçar a migração da espécie agora + estado vivo dela (indo / no
  // destino cumprindo o motivo / voltando), vindo da superfície.
  onForceMigration?: (s: SpeciesData) => void;
  migrationStatus?: SpeciesMigrationStatus | null;
}) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const g = s.genome;
  const plant = g.kingdom === "planta";
  const speciesById = new Map(allSpecies.map((x) => [x.id, x]));
  const hybridParentNames = (g.hybridParents ?? []).map((id) => speciesById.get(id)?.name ?? "espécie antiga");
  const mergedFromNames = (g.mergedFrom ?? []).map((id) => speciesById.get(id)?.name ?? "espécie antiga");
  const crossPartners = s.stage === "multi" && !s.extinct
    ? compatibleCrossPartners(s, allSpecies, assignHomeZones(allSpecies),
        { crossbreedingEnabled, playerSpeciesOnly }).slice(0, 4)
    : [];
  const parts: string[] = [];
  // The species' own asset combination — its face/body (or tree form).
  if (s.stage === "microbe") {
    parts.push(assetLabel(CELL_STYLES, g.cellStyle).toLowerCase());
    if (plant) parts.push("cloroplastos (futuras folhas)");
  } else if (plant) {
    parts.push(assetLabel(TRUNK_STYLES, g.trunkStyle).toLowerCase());
    parts.push(assetLabel(CANOPY_STYLES, g.canopyStyle).toLowerCase());
    parts.push(assetLabel(LEAF_STYLES, g.leafStyle).toLowerCase());
    if (g.fruitStyle !== "nenhum") parts.push(assetLabel(FRUIT_STYLES, g.fruitStyle).toLowerCase());
    parts.push(assetLabel(ROOT_STYLES, g.rootStyle).toLowerCase());
  } else {
    parts.push(assetLabel(HEAD_SHAPES, g.headShape).toLowerCase());
    parts.push(assetLabel(EYE_STYLES, g.eyeStyle).toLowerCase());
    parts.push(assetLabel(MOUTH_STYLES, g.mouthStyle).toLowerCase());
    parts.push(assetLabel(NOSE_STYLES, g.noseStyle).toLowerCase());
    if (g.earStyle !== "nenhumas") parts.push(assetLabel(EAR_STYLES, g.earStyle).toLowerCase());
    if (g.tailLen > 0.05) parts.push(assetLabel(TAIL_STYLES, g.tailStyle).toLowerCase());
    if (g.legs > 0) parts.push(assetLabel(FOOT_STYLES, g.footStyle).toLowerCase());
    parts.push(assetLabel(SKIN_STYLES, g.skinStyle).toLowerCase());
  }
  if (g.dorsalPlates > 0) parts.push(`${g.dorsalPlates} placas dorsais`);
  if (g.sailHeight > 0.02) parts.push("vela dorsal");
  if (g.crest === "crest") parts.push("crista na cabeça");
  if (g.crest === "frill") parts.push("gola óssea");
  if (g.tusks) parts.push("presas");
  if (g.tailClub) parts.push("maça na cauda");
  if (g.horns > 0) parts.push(`${g.horns} ${g.horns === 1 ? "chifre" : "chifres"}`);
  if (g.spikes > 0) parts.push("espinhas dorsais");
  if (g.arms >= 2) parts.push(g.armLen < 0.4 ? "bracinhos curtos (tipo T-Rex)" : "um par de braços");
  if (g.legThickness >= 1.6) parts.push("pernas grossas e musculosas");
  if (g.wings) parts.push("asas");
  if (g.fins > 0 && (g.habitat === "water" || g.habitat === "amphibious")) parts.push(`${g.fins} nadadeiras`);
  if (hasBioluminescence(g)) parts.push(bioluminescenceStyleLabel(g).toLowerCase());
  const bar = (label: string, v: number) => (
    <div>
      <div className="flex justify-between text-xs"><span className="text-[#8fa3c8]">{label}</span><span>{Math.round(v * 100)}%</span></div>
      <div className="mt-0.5 h-1.5 rounded-full bg-[#16213a]"><div className="h-full rounded-full bg-[#2dd4bf]" style={{ width: `${Math.round(v * 100)}%` }} /></div>
    </div>
  );
  return (
    <div className="absolute inset-x-0 bottom-0 z-30 max-h-[86%] overflow-y-auto rounded-t-3xl bg-[#0b1120f7] p-5 pb-safe shadow-2xl backdrop-blur landscape:mx-auto landscape:max-h-[94%] landscape:w-full landscape:max-w-2xl" role="dialog" aria-label={`Biologia de ${s.name}`}>
      <div className="mb-2 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold leading-tight">{s.name}</h2>
          <p className="text-sm text-[#8fa3c8]">
            {s.extinct ? "Extinta · " : ""}{s.stage === "microbe"
              ? (plant ? "Célula vegetal unicelular" : "Célula animal unicelular")
              : plant ? "Planta multicelular" : "Animal multicelular"} · surgiu há {formatYears(s.bornYear)}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Fechar biologia" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#16213a]"><X className="h-4 w-4" aria-hidden /></button>
      </div>
      <GenomePreview genome={g} height={170} />
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <p><span className="text-[#8fa3c8]">Habitat:</span> {habitatShort(g.habitat)}</p>
        {g.habitat === "water" && s.stage === "multi" && (
          <p><span className="text-[#8fa3c8]">Nível de água:</span> {WATER_LEVEL_LABEL[waterLevelOf(g)]}</p>
        )}
        <p><span className="text-[#8fa3c8]">Lar:</span> {g.body === "planeta" ? "Planeta" : g.body.replace("lua", "Lua ")}</p>
        {homeRegion && <p><span className="text-[#8fa3c8]">Região:</span> vive na {homeRegion}</p>}
        <p><span className="text-[#8fa3c8]">Dieta:</span> {dietLabel(g.diet)}</p>
        <p><span className="text-[#8fa3c8]">População:</span> {s.extinct ? "0" : formatPop(s.population)}</p>
        {plant && s.stage === "multi" && (
          <>
            <p><span className="text-[#8fa3c8]">Tronco:</span> {assetLabel(TRUNK_STYLES, g.trunkStyle)}</p>
            <p><span className="text-[#8fa3c8]">Copa:</span> {assetLabel(CANOPY_STYLES, g.canopyStyle)}</p>
            <p><span className="text-[#8fa3c8]">Folhas:</span> {assetLabel(LEAF_STYLES, g.leafStyle)}</p>
            <p><span className="text-[#8fa3c8]">Raízes:</span> {assetLabel(ROOT_STYLES, g.rootStyle)}</p>
          </>
        )}
        {!plant && s.stage === "multi" && (
          <>
            <p><span className="text-[#8fa3c8]">Pernas:</span> {g.legs === 0 ? "nenhuma" : `${g.legs} (${Math.round(g.legThickness * 100)}% de grossura)`}</p>
            <p><span className="text-[#8fa3c8]">Braços:</span> {g.arms >= 2 ? (g.armLen < 0.4 ? "um par, curtos" : "um par") : "nenhum"}</p>
            <p><span className="text-[#8fa3c8]">Postura:</span> {effectivePostureLabel(g)}</p>
            <p><span className="text-[#8fa3c8]">Coluna:</span> {g.spineSegments} vértebras, {spineShapeLabel(g)}</p>
          </>
        )}
        <p><span className="text-[#8fa3c8]">Linhagem:</span> {hybridParentNames.length === 2
          ? `espécie híbrida de ${hybridParentNames.join(" × ")}`
          : mergedFromNames.length > 0
            ? `união de espécies — absorveu ${mergedFromNames.join(", ")}`
            : parentName ? `descende de ${parentName}` : "linhagem original"}</p>
      </div>
      {parts.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {parts.map((part) => (
            <span key={part} className="rounded-full bg-[#2dd4bf22] px-2.5 py-1 text-xs font-medium text-[#7ef0dd]">{part}</span>
          ))}
        </div>
      )}
      <div className="mt-3 rounded-xl bg-[#0e2a2e] px-3 py-2.5">
        <p className="text-sm">
          <strong className="text-[#7ef0dd]">Origem:</strong> {speciesOriginLabel(s)}.
          {s.origin === "player" && " Foi você quem criou esta espécie no editor, então ela pode viver neste mundo mesmo com “apenas espécies criadas pelo player” ligada."}
          {s.origin === "seeded" && " Foi você quem semeou estas células, então elas podem viver neste mundo mesmo com “apenas espécies criadas pelo player” ligada — mas, com a opção ligada, elas não viram multicelulares sozinhas."}
          {s.origin === "evolution" && (s.playerAllowed
            ? " Ela surgiu pela evolução, mas você permitiu ela de existir, então pode viver neste mundo mesmo com “apenas espécies criadas pelo player” ligada."
            : playerSpeciesOnly
              ? " Ela surgiu pela evolução e você ainda não permitiu ela de existir."
              : " Ela surgiu pela evolução e você ainda não permitiu ela de existir — se ligar “apenas espécies criadas pelo player” nas configurações de mundo, ela só continua viva se você permitir.")}
        </p>
        {!s.extinct && s.origin === "evolution" && onSetSpeciesPermission && (
          s.playerAllowed ? (
            confirmRevoke ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => { setConfirmRevoke(false); onSetSpeciesPermission(s, false); }}
                  aria-label={playerSpeciesOnly ? `Confirmar: revogar a permissão de ${s.name} e extinguir a espécie` : `Confirmar: revogar a permissão de ${s.name}`}
                  className="rounded-full bg-[#e5484d] px-4 py-2 text-sm font-semibold text-white"
                >
                  {playerSpeciesOnly ? "Revogar e extinguir" : "Revogar permissão"}
                </button>
                <button type="button" onClick={() => setConfirmRevoke(false)} className="rounded-full bg-[#16213a] px-4 py-2 text-sm">
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmRevoke(true)}
                aria-label={`Revogar a permissão de ${s.name}`}
                className="mt-2 rounded-full bg-[#16213a] px-4 py-2 text-sm font-medium text-[#ff9a9e]"
              >
                Revogar permissão{playerSpeciesOnly ? " (extingue a espécie)" : ""}
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => onSetSpeciesPermission(s, true)}
              aria-label={`Permitir ${s.name} de existir neste mundo`}
              className="mt-2 rounded-full bg-[#2dd4bf] px-4 py-2 text-sm font-semibold text-[#04241f]"
            >
              Permitir existir neste mundo
            </button>
          )
        )}
      </div>
      {s.mutation && (
        <div className="mt-3 rounded-xl bg-[#123324] px-3 py-2.5">
          <p className="text-sm"><strong className="text-[#7ee081]">Mini mutação se espalhando:</strong> {s.mutation.label}.</p>
          <div className="mt-2 h-1.5 rounded-full bg-[#0b1120]">
            <div className="h-full rounded-full bg-[#7ee081]" style={{ width: `${Math.max(2, Math.round(s.mutation.progress * 100))}%` }} />
          </div>
          <p className="mt-1 text-xs text-[#a7c9ae]">{Math.max(1, Math.floor(s.mutation.progress * 100))}% da espécie carrega a mudança · ela passa de pais para filhos a cada geração · {MUTATION_KIND_LABEL[s.mutation.kind]} · nasceu há {formatYears(s.mutation.startedYear)}. Se os portadores não a passarem adiante ela pode se perder; quando chegar a ~100%, vira o traço comum e permanente da espécie.</p>
        </div>
      )}
      {s.stage === "multi" && !s.extinct && (() => {
        const family = families.find((f) => f.id === s.familyId);
        const relatives = family
          ? allSpecies.filter((x) => x.id !== s.id && x.stage === "multi" && !x.extinct && x.familyId === family.id)
          : [];
        return (
          <div className="mt-3 rounded-xl bg-[#2a1638] px-3 py-2.5">
            <p className="flex items-center gap-2 text-sm">
              <Users className="h-4 w-4 text-[#f0abfc]" aria-hidden />
              <strong className="text-[#f0abfc]">Família:</strong>
              {family ? (
                <>
                  <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: `hsl(${Math.round(family.colorHue * 360)} 80% 68%)` }} />
                  <span>{family.name}</span>
                </>
              ) : <span>sem família</span>}
            </p>
            <p className="mt-1 text-sm text-[#e9d5ff]">
              {family
                ? relatives.length > 0
                  ? `Parentes vivos na mesma família: ${relatives.map((x) => x.name).join(", ")}. Só com espécies dessa família ela pode cruzar.`
                  : "Ela é a única espécie viva dessa família por enquanto — adicione parentes para ela poder cruzar."
                : "Sem família, ela não cruza com nenhuma outra espécie. Adicione ela a uma família aqui ou na aba Espécies, em Famílias."}
            </p>
            {onSetSpeciesFamily && (
              <div className="mt-2 flex items-center gap-2">
                <label className="shrink-0 text-xs text-[#d8b4fe]" htmlFor={`familia-biologia-${s.id}`}>Mudar de família</label>
                <select id={`familia-biologia-${s.id}`} value={s.familyId ?? ""}
                  onChange={(e) => onSetSpeciesFamily(s, e.target.value === "" ? null : Number(e.target.value))}
                  className="min-w-0 flex-1 rounded-lg bg-[#16213a] px-2.5 py-2 text-sm text-[#e8edf7] outline-none">
                  <option value="">Sem família</option>
                  {families.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </div>
            )}
          </div>
        );
      })()}
      {s.stage === "multi" && !s.extinct && (
        <div className="mt-3 rounded-xl bg-[#2a1638] px-3 py-2.5">
          <p className="text-sm"><strong className="text-[#f0abfc]">Reprodução com espécies da mesma família</strong></p>
          {!crossbreedingEnabled ? (
            <p className="mt-1 text-sm text-[#e9d5ff]">
              Desligada neste mundo: a opção “reprodução entre espécies semelhantes” está desligada nas
              configurações de mundo (Painel, aba Planeta), então espécies diferentes não cruzam, não
              nasce filhote híbrido e nenhuma espécie híbrida ou união surge.
            </p>
          ) : playerSpeciesOnly && !speciesAllowedByPlayer(s) ? (
            <p className="mt-1 text-sm text-[#e9d5ff]">
              Ligada, mas com “apenas espécies criadas pelo player” ligada ela só acontece entre as
              espécies já presentes criadas ou permitidas por você — e {s.name} ainda não é permitida,
              então ela não cruza com nenhuma outra. Permita ela de existir aqui em cima para ela entrar.
            </p>
          ) : crossPartners.length > 0 ? (
            <>
              <p className="mt-1 text-xs text-[#d8b4fe]">
                Pode cruzar com {crossPartners.length === 1 ? "esta espécie" : "estas espécies"}
                {playerSpeciesOnly
                  ? " — só espécies criadas ou permitidas já presentes, porque “apenas espécies criadas pelo player” está ligada"
                  : " — com todas as espécies compatíveis, porque “apenas espécies criadas pelo player” está desligada"}
                {" "}— na superfície, adultos se cortejam e acasalam, e o filhote nasce híbrido, com o
                corpo misturado dos dois pais:
              </p>
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {crossPartners.map(({ species: partner, compat }) => (
                  <li key={partner.id} className="text-sm text-[#e9d5ff]">
                    <strong>{partner.name}</strong>
                    <span className="text-[#d8b4fe]"> · compatibilidade {Math.round(compat.score * 100)}% — {compat.reasons.slice(0, 3).join(", ")}.</span>
                    <span className="block text-xs text-[#c4b5fd]">
                      Se cruzarem por gerações: {compat.outcome ? crossOutcomeLabel(compat.outcome) : ""}.
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-1 text-sm text-[#e9d5ff]">
              {s.familyId == null
                ? "Ela está sem família, então não cruza com nenhuma outra espécie. Adicione ela a uma família aqui em cima ou na aba Espécies, em Famílias — só espécies da mesma família cruzam entre si."
                : `Nenhuma outra espécie viva da mesma família${playerSpeciesOnly ? ", criada ou permitida por você," : ""} é compatível agora. Dentro da família, o cruzamento ainda pede parentesco de verdade: mesmo ancestral, ou mesmo ambiente e características semelhantes (mesmo meio, tamanho, dieta e plano de corpo parecidos)${playerSpeciesOnly ? ", e com “apenas espécies criadas pelo player” ligada só entre as espécies já presentes criadas ou permitidas por você" : ""}.`}
            </p>
          )}
        </div>
      )}
      <p className="mt-3 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm"><strong>{plant ? "Jeito de viver" : "Rotina"}:</strong> {s.stage === "microbe"
        ? (plant
          ? "Célula vegetal com cloroplastos: capta a luz da estrela, se multiplica e, com milhões de anos, suas descendentes se juntam em colônia até virarem uma planta multicelular — e depois árvores de verdade, que também evoluem."
          : "Célula animal: nada com flagelos, se multiplica e, com milhões de anos, suas descendentes se juntam em colônia, se especializam e viram um animal multicelular.")
        : routineFor(g)}</p>
      {s.stage === "multi" && (() => {
        const diet = regionalDietFor(g, homeZone ?? null, allSpecies);
        return (
          <div className="mt-3 rounded-xl bg-[#16213a] px-3 py-2.5">
            <p className="text-sm"><strong>{diet.title}:</strong></p>
            <ul className="mt-1 list-disc pl-5 text-sm text-[#c6d2ea]">
              {diet.foods.map((food) => <li key={food}>{food}</li>)}
            </ul>
            <p className="mt-1.5 text-xs text-[#8fa3c8]">{diet.note}</p>
          </div>
        );
      })()}
      {s.stage === "multi" && !plant && (
        <div className="mt-3 grid grid-cols-1 gap-2">
          <div className="rounded-xl bg-[#16213a] px-3 py-2.5">
            <p className="text-sm"><strong>Raciocínio:</strong> {reasoningTier(g.reasoning)} ({Math.round(g.reasoning * 100)}%)</p>
            <div className="mt-1.5 h-1.5 rounded-full bg-[#0b1120]">
              <div className="h-full rounded-full bg-[#c084fc]" style={{ width: `${Math.round((g.reasoning / 2) * 100)}%` }} />
            </div>
            <p className="mt-1 text-xs text-[#8fa3c8]">{g.reasoning >= 1.6
              ? "Sapiente: usa ferramentas, constrói abrigos, guarda comida e se comunica de forma complexa."
              : g.reasoning >= 0.7
                ? "Racional: planeja a caça, lembra onde ficam água, comida e presas, coopera com o grupo e ensina os filhotes."
                : "Irracional: vive de instinto e tentativa e erro, sem planejar nem lembrar lugares."} Dá para aumentar no editor, categoria Jeito.</p>
          </div>
          <div className="rounded-xl bg-[#1b1e3d] px-3 py-2.5">
            <p className="text-sm"><strong>Rotina:</strong> {activityLabel(normalizeActivitySchedule(g.activity, g.nightVision))} <span className="text-xs text-[#a5a0e8]">(editor, categoria Rotina)</span></p>
            <div className="mt-1.5 flex overflow-hidden rounded-lg" role="img" aria-label={`Horários de atividade: ${activityLabel(normalizeActivitySchedule(g.activity, g.nightVision))}`}>
              {Array.from({ length: 24 }, (_, h) => {
                const level = activityLevelAt(normalizeActivitySchedule(g.activity, g.nightVision), h + 0.5);
                const day = h >= 6 && h < 18;
                return <div key={h} className="h-4 flex-1" style={{ background: level > 0.55 ? (day ? "#f5c451" : "#7c6cf0") : level > 0.28 ? (day ? "#8a7a45" : "#4a4470") : "#101a30" }} />;
              })}
            </div>
            <p className="mt-1 text-xs text-[#a5a0e8]">6h amanhecer · 12h meio-dia · 18h entardecer · 0h meia-noite — claro = acordado, escuro = dormindo.</p>
          </div>
          <div className="rounded-xl bg-[#0e2a2e] px-3 py-2.5">
            <p className="flex items-center gap-2 text-sm">
              <Route className="h-4 w-4 text-[#2dd4bf]" aria-hidden />
              <strong className="text-[#7ef0dd]">Migração</strong>
              <span className="text-xs text-[#8fb8c8]">(editor, categoria Rota)</span>
            </p>
            {hasMigrationRoute(g.migration) ? (
              <>
                <p className="mt-1 text-sm text-[#cffafe]">
                  {migrationRouteLabel(g.migration)} — {g.social < 0.35 || !g.migration.group
                    ? "viaja sozinho (pouco sociável)"
                    : `viaja em ${g.habitat === "water" ? "cardume" : "bando"} coeso`}.
                </p>
                <p className="mt-1 text-sm text-[#cffafe]">
                  <strong>Motivo da rota:</strong> {MIGRATION_TRIGGER_LABEL[g.migration.trigger].toLowerCase()}.
                  Quando essa necessidade aparece, ele parte sozinho, segue a rota até o destino,
                  faz lá o que foi fazer e só volta quando terminar
                  {migrationRouteLabel(g.migration).includes("só ida") ? " — nesta rota só de ida, fica no destino" : ""}.
                  Em rota, o grupo só para quando todos precisam beber, todos precisam comer,
                  um morre/está perto da morte ou para dormir.
                </p>
                <p className="mt-1.5 rounded-lg bg-[#0b1120] px-2.5 py-2 text-sm font-medium text-[#7ef0dd]" role="status">
                  {migrationStatus
                    ? migrationStatus.label
                    : `Agora: em casa — parte sozinho quando precisar ${MIGRATION_PURPOSE_ACTION[g.migration.trigger]}.`}
                </p>
                {onForceMigration && !s.extinct && (
                  <button type="button" onClick={() => onForceMigration(s)}
                    aria-label={`Forçar a migração de ${s.name} agora, pela rota programada, para ${MIGRATION_PURPOSE_ACTION[g.migration.trigger]} no destino`}
                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#ffb454] px-4 py-3 font-bold text-[#1a1206] active:bg-[#ffc478]">
                    <Route className="h-5 w-5" aria-hidden /> Forçar migração agora
                  </button>
                )}
              </>
            ) : (
              <p className="mt-1 text-sm text-[#cffafe]">
                {(g.wings || g.habitat === "water" || g.habitat === "amphibious")
                  ? "Sem rota programada — desenhe uma no editor, categoria Rota, escolha o motivo (se reproduzir, comer, beber…) e aí ele migra sozinho quando a necessidade aparecer, e você ganha o botão de forçar a migração."
                  : "Não migra (só quem tem asas ou nada tem rota de migração)."}
              </p>
            )}
          </div>
          <div className="rounded-xl bg-[#123324] px-3 py-2.5">
            <p className="text-sm"><strong>Dieta programada</strong> <span className="text-xs text-[#a7c9ae]">(editor, categoria Dieta · {DIET_MODE_LABEL[normalizeDietPlan(g.dietPlan).mode].toLowerCase()})</span></p>
            {programmedDietLines(g, allSpecies).length > 0 ? (
              <ul className="mt-1 flex flex-col gap-1.5">
                {programmedDietLines(g, allSpecies).map((line) => (
                  <li key={line} className="text-sm text-[#c9ecd2]">• {line}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-[#c6d2ea]">
                Nada programado: ele come o que encontrar na região. No editor, categoria <strong>Dieta</strong>,
                dá para decidir exatamente qual animal ele caça ou qual fruta/folha/raiz de qual árvore ele come.
              </p>
            )}
            {g.preyMenu.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1.5">
                {g.preyMenu.map((id) => {
                  const food = allSpecies.find((x) => x.id === id);
                  const familiarity = preyFamiliarityFor(g, id);
                  const homeZones = assignHomeZones(allSpecies);
                  const foodZones = food ? speciesZones(food, homeZones) : [];
                  const ownZones = speciesZones(s, homeZones);
                  const reachable = foodZones.some((z) => ownZones.includes(z));
                  return (
                    <li key={id} className="text-sm text-[#c6d2ea]">
                      {food ? food.name : "espécie extinta/desconhecida"}
                      {food?.extinct ? " (extinta)" : ""}
                      {food && !food.extinct ? ` — mora em ${foodZones.map((z) => ZONE_LABEL[z].toLowerCase()).join(", ")}${reachable ? "" : " (fora da região/rota dele!)"}` : ""}
                      <span className="mt-0.5 block h-1.5 rounded-full bg-[#0b1120]">
                        <span className="block h-full rounded-full bg-[#ffb454]" style={{ width: `${Math.max(3, Math.round(familiarity * 100))}%` }} />
                      </span>
                      <span className="text-xs text-[#8fa3c8]">familiaridade {Math.round(familiarity * 100)}% — quanto mais caça/come, mais craque fica</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
      {s.stage === "multi" && hasBioluminescence(g) && (() => {
        const bio = normalizeBioluminescence(g.bioluminescence);
        const mode = BIOLUMINESCENCE_MODES.find((m) => m.id === bio.mode);
        const fn = BIOLUMINESCENCE_FUNCTIONS.find((f) => f.id === bio.purpose);
        const glowCss = `hsl(${Math.round(bio.hue * 360)} 92% 65%)`;
        return (
          <div className="mt-3 rounded-xl bg-[#0a1f2e] px-3 py-2.5">
            <p className="flex items-center gap-2 text-sm">
              <Lightbulb className="h-4 w-4 text-[#a5f3fc]" aria-hidden />
              <strong className="text-[#a5f3fc]">Estruturas bioluminescentes</strong>
              <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: glowCss, boxShadow: `0 0 10px ${glowCss}` }} />
              <span className="text-xs text-[#8fb8c8]">(editor, categoria Brilho)</span>
            </p>
            <p className="mt-1 text-sm text-[#cffafe]">{bioluminescenceLabel(g)}.</p>
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
              {bar("Força do brilho", bio.intensity)}
              {bar("Quantidade de órgãos", bio.density)}
              {bar("Tamanho dos órgãos", bio.size)}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#8fb8c8]">
              {mode?.hint} Serve para {(plant ? fn?.plantLabel : fn?.label)?.toLowerCase()}: {fn?.hint.toLowerCase()}
              {" "}Na superfície {plant ? "ela acende à noite e nas águas profundas, iluminando o redor" : "ele acende à noite, na zona fria e nas águas profundas, e o clarão aumenta ao cortejar, fugir ou brigar"}.
            </p>
          </div>
        );
      })()}
      {s.stage === "multi" && (
        <div className="mt-3 rounded-xl bg-[#16213a] px-3 py-2.5">
          <p className="text-sm"><strong>Funções vitais</strong> <span className="text-xs text-[#8fa3c8]">(ajustáveis no editor, categoria Vida)</span></p>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
            {bar(plant ? "Fotossíntese" : "Metabolismo", g.life.metabolism)}
            {bar(plant ? "Sementes/frutos" : "Fertilidade", g.life.fertility)}
            {bar("Longevidade", g.life.lifespan)}
            {!plant && bar("Cuidado com filhotes", g.life.parentalCare)}
            {bar("Imunidade", g.life.immunity)}
            {bar(plant ? "Resposta à luz" : "Sentidos", g.life.senses)}
            {bar(plant ? "Tolerância ao clima" : "Termorregulação", g.life.thermoregulation)}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#8fa3c8]">{plant
            ? "Fotossíntese, respiração, absorção pelas raízes, transpiração, crescimento, reprodução por sementes/pólen, resposta à luz e defesa contra doenças e herbívoros."
            : "Nutrição, respiração, circulação, excreção, movimento, sentidos, termorregulação, imunidade/higiene, sono, crescimento, envelhecimento, reprodução, cuidado com filhotes, comunicação e aprendizado — tudo acontecendo na superfície."}</p>
        </div>
      )}
      {individualStatus && !plant && s.stage === "multi" && (
        <div className="mt-3 rounded-xl bg-[#123324] px-3 py-2.5">
          <p className="text-sm"><strong className="text-[#7ee081]">Este indivíduo, quando você tocou:</strong> {individualStatus.label}.</p>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
            {bar("Fome", individualStatus.hunger)}
            {bar("Sede", individualStatus.thirst)}
            {individualStatus.energy != null && bar("Energia", individualStatus.energy)}
            {individualStatus.waste != null && bar("Necessidades", individualStatus.waste)}
            {individualStatus.hygiene != null && bar("Higiene", individualStatus.hygiene)}
            {individualStatus.bodyTemp != null && bar("Temperatura do corpo", (individualStatus.bodyTemp + 1) / 2)}
          </div>
          <p className="mt-1.5 text-xs text-[#a7c9ae]">
            {individualStatus.sex ? `${individualStatus.sex} · ` : ""}
            {individualStatus.ageStage ? `${individualStatus.ageStage} · ` : ""}
            {individualStatus.heartRate != null ? `coração ~${Math.round(individualStatus.heartRate)} bpm · ` : ""}
            {individualStatus.breathRate != null ? `respiração ~${Math.round(individualStatus.breathRate)}/min` : ""}
            {individualStatus.sick ? " · doente, se recuperando" : ""}
            {individualStatus.migratingTo ? ` · migrando: ${individualStatus.migratingTo}` : ""}
            {individualStatus.localHour != null ? ` · hora local ${formatHour(individualStatus.localHour)}` : ""}
            {individualStatus.activityNow ? ` · ${individualStatus.activityNow}` : ""}
            {individualStatus.weather ? ` · clima: ${individualStatus.weather}` : ""}
            {individualStatus.bioluminescence ? ` · brilho: ${individualStatus.bioluminescence}` : ""}
          </p>
          {individualStatus.health < 0.55 && individualStatus.health > 0 && (
            <p className="mt-1.5 text-xs text-[#e8c4c0]">Está fraco — fome ou sede prolongadas podem matar um indivíduo.</p>
          )}
          {(onFollowIndividual || onPlayIndividual) && (
            <div className="mt-3">
              <div className="flex flex-wrap gap-2">
                {onFollowIndividual && (
                  <button type="button" onClick={onFollowIndividual}
                    aria-label="Acompanhar este indivíduo: a câmera segue a rotina dele"
                    className="flex items-center gap-2 rounded-full bg-[#2dd4bf] px-4 py-2.5 font-semibold text-[#04241f]">
                    <Video className="h-4 w-4" aria-hidden /> Acompanhar ele
                  </button>
                )}
                {onPlayIndividual && (
                  <button type="button" onClick={onPlayIndividual}
                    aria-label="Jogar com este indivíduo: você controla ele, come, caça, bebe, dorme e reproduz"
                    className="flex items-center gap-2 rounded-full bg-[#ffb454] px-4 py-2.5 font-semibold text-[#1a1206]">
                    <Gamepad2 className="h-4 w-4" aria-hidden /> Jogar com ele
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#a7c9ae]">
                <strong>Acompanhar:</strong> a câmera fica grudada nele vivendo a rotina sozinho — comer, caçar,
                beber, dormir no horário dele, cortejar, cuidar dos filhotes e envelhecer.
                <strong> Jogar:</strong> você vira ele — joystick move e os botões comem, caçam, bebem,
                dormem e reproduzem, cuidando da fome, da sede e do sono dele.
              </p>
            </div>
          )}
        </div>
      )}
      {s.stage === "multi" && (
        <div className="mt-3">
          <KaometroPanel genome={g} />
        </div>
      )}
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
        {bar("Tamanho", Math.min(1, g.size / 4))}
        {s.stage !== "multi" && bar("Velocidade", Math.min(1, g.speed / 1.4))}
        {bar("Agressividade", g.aggression)}
        {bar("Sociabilidade", g.social)}
        {bar("Raciocínio", g.reasoning / 2)}
        {bar("Visão noturna", g.nightVision)}
        {bar("Resistência ao frio", g.coldResist)}
        {bar("Corpo (comprimento)", Math.min(1, g.bodyLen / 3.2))}
      </div>
      {!s.extinct && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onView} className="flex items-center gap-2 rounded-full bg-[#2dd4bf] px-4 py-2.5 font-semibold text-[#04241f]"><Eye className="h-4 w-4" aria-hidden /> Ver na superfície</button>
          {s.stage === "multi" && (
            <button type="button" onClick={onEdit} className="flex items-center gap-2 rounded-full bg-[#16213a] px-4 py-2.5"><Pencil className="h-4 w-4" aria-hidden /> {plant ? "Editar planta" : "Editar animal"}</button>
          )}
          <button type="button" onClick={onDelete} className="flex items-center gap-2 rounded-full bg-[#16213a] px-4 py-2.5 text-[#ff9a9e]"><Trash2 className="h-4 w-4" aria-hidden /> Excluir</button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Create world

export function CreateWorld({ onClose, onCreated, onError }: {
  onClose: () => void;
  onCreated: (w: WorldData) => void;
  onError: () => void;
}) {
  const [name, setName] = useState("");
  const [starType, setStarType] = useState("ana-vermelha");
  const [water, setWater] = useState(55);
  const [atmo, setAtmo] = useState<Atmosphere>("medium");
  const [rot, setRot] = useState(24);
  const [temp, setTemp] = useState(18);
  const [moons, setMoons] = useState(1);
  const [playerOnly, setPlayerOnly] = useState(false);
  const [crossbreeding, setCrossbreeding] = useState(true);
  const create = useMutation({
    mutationFn: async () => await api.createWorld({
      name: name.trim(), starType, waterPct: water, atmosphere: atmo,
      rotationHours: rot, tempC: temp, moons, seed: Math.floor(Math.random() * 2_000_000_000),
      playerSpeciesOnly: playerOnly,
      crossbreedingEnabled: crossbreeding,
    }),
    onSuccess: (r) => onCreated({ ...r.world, atmosphere: r.world.atmosphere as Atmosphere }),
    onError,
  });
  return (
    <div className="absolute inset-0 z-40 overflow-y-auto bg-[#04060d] p-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-safe" role="dialog" aria-label="Criar mundo">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Criar um mundo</h2>
          <button type="button" onClick={onClose} aria-label="Cancelar criação" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#16213a]"><X className="h-4 w-4" aria-hidden /></button>
        </div>
        <div>
          <label className={labelCls} htmlFor="world-name">Nome do planeta</label>
          <input id="world-name" {...FIELDS.createWorld.name} className={inputCls} placeholder="Ex.: Kepler-186f" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="star-type">Estrela</label>
          <select id="star-type" className={inputCls} value={starType} onChange={(e) => setStarType(e.target.value)}>
            {STARS.map((s) => <option key={s.id} value={s.id}>{s.name} — {s.tempLabel}</option>)}
          </select>
        </div>
        <Slider label={`Água: ${water}%`} value={water} min={0} max={100} step={1} onChange={setWater} hint={water === 100 ? "Planeta-oceano: só água, sem terra nem deserto." : undefined} />
        <div>
          <label className={labelCls} htmlFor="new-atmo">Atmosfera</label>
          <select id="new-atmo" className={inputCls} value={atmo} onChange={(e) => setAtmo(e.target.value as Atmosphere)}>
            <option value="none">Nenhuma — céu preto</option>
            <option value="thin">Fina — céu desbotado</option>
            <option value="medium">Média</option>
            <option value="dense">Densa — nebuloso</option>
          </select>
        </div>
        <Slider label={rot === 0 ? "Rotação: travado por maré (sem dia/noite)" : `Rotação: ${rot} h por dia`} value={rot} min={0} max={240} step={1} onChange={setRot} />
        <Slider label={`Temperatura média: ${temp}°C`} value={temp} min={-80} max={120} step={1} onChange={setTemp} hint={temp <= 0 ? "Abaixo de 0°C o planeta congela: oceanos viram gelo, a neve cobre a terra e espécies sem resistência ao frio entram em colapso." : undefined} />
        <Slider label={`Luas: ${moons}`} value={moons} min={0} max={4} step={1} onChange={setMoons} />
        <div className="rounded-xl bg-[#0e2a2e] px-3 py-3">
          <label className="flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm font-medium">
            <input type="checkbox" checked={playerOnly} onChange={(e) => setPlayerOnly(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#2dd4bf]" />
            Apenas espécies criadas pelo player
          </label>
          <p className="mt-2 text-sm leading-relaxed text-[#c6d2ea]">
            O mundo já nasce com a opção ligada: nenhuma espécie surge sozinha pela evolução — só vivem
            as espécies que você criar no editor, as células que você semear e as que você permitir.
            Dá para ligar e desligar depois, nas configurações de mundo (aba Planeta).
          </p>
          <label className="mt-3 flex items-center gap-2 rounded-xl bg-[#2a1638] px-3 py-2.5 text-sm font-medium text-[#f0abfc]">
            <input type="checkbox" checked={crossbreeding} onChange={(e) => setCrossbreeding(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#e879f9]" />
            Reprodução entre espécies semelhantes
          </label>
          <p className="mt-2 text-sm leading-relaxed text-[#c6d2ea]">
            Espécies parecidas podem se reproduzir entre si — mas só dentro da mesma família, no
            sistema de famílias que você edita na aba Espécies. Filhote híbrido, nova espécie híbrida
            ou a união das duas. Pode acontecer mesmo com “apenas espécies criadas pelo player”
            ligada, mas nesse caso só entre as espécies já presentes criadas ou permitidas por você.
          </p>
        </div>
        <button
          type="button"
          disabled={!name.trim() || create.isPending}
          onClick={() => create.mutate()}
          className="rounded-xl bg-[#ffb454] px-4 py-3 font-semibold text-[#1a1206] disabled:opacity-40"
        >
          {create.isPending ? "Criando…" : "Criar mundo"}
        </button>
        {!name.trim() && <p className="text-center text-xs text-[#8fa3c8]">Dê um nome ao planeta para criar o mundo.</p>}
      </div>
    </div>
  );
}

// The creature editor lives in CreatureEditor.tsx (Spore-style parts
// palette + pedestal stage + skeleton moulding).
export { SpeciesEditor } from "./CreatureEditor";

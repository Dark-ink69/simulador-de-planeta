// Mapa 2D de edição de terreno, estilo WorldBox: o planeta desenrolado
// num mapa plano onde o player pinta com pincel — terra de plantação,
// terra de floresta, areia, águas rasas/médias/profundas e os demais
// biomas — e espalha espécies de plantas. Ao salvar, a pintura é
// transcrita para o mundo 3D (globo orbital + exploração de superfície)
// e fica salva no mundo.

import { useEffect, useMemo, useRef, useState } from "react";
import { Eraser, Leaf, Paintbrush, Save, Sprout, Trash2, Undo2, X } from "lucide-react";
import {
  TERRAIN_KINDS, WATER_LEVEL_SHORT, biomeAt, editedTerrainHeight, fbm3,
  floorFitsWaterLevel, localTempAt, mapCellCenterDir, normalizeTerrainMap,
  seaLevelFor, terrainKindById, waterLevelOf,
  type SpeciesData, type TerrainMap, type WorldData,
} from "./sim";
import { contentPoint } from "./rotation";

type Tool =
  | { kind: "terrain"; id: string }
  | { kind: "planta" }
  | { kind: "borracha-terreno" }
  | { kind: "borracha-planta" };

interface Props {
  world: WorldData;
  species: SpeciesData[];
  onSave: (map: TerrainMap) => void;
  onClose: () => void;
}

export function TerrainMapEditor({ world, species, onSave, onClose }: Props) {
  const [map, setMap] = useState<TerrainMap>(() => normalizeTerrainMap(world.terrainMap));
  const [tool, setTool] = useState<Tool>({ kind: "terrain", id: "terra-floresta" });
  const [brush, setBrush] = useState(5); // diâmetro em células
  const [plantId, setPlantId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const undoRef = useRef<TerrainMap[]>([]);
  const [, setUndoTick] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paintingRef = useRef<{ lastX: number; lastY: number; painted: number; refused: number } | null>(null);
  const mapRef = useRef(map);
  mapRef.current = map;

  const sea = seaLevelFor(world.waterPct);
  const plants = useMemo(() => species.filter((s) => !s.extinct && s.stage === "multi"
    && s.genome.kingdom === "planta" && s.genome.body === "planeta"), [species]);
  const selectedPlant = plants.find((s) => s.id === plantId) ?? plants[0] ?? null;

  // Cor natural de cada célula (o planeta como ele é sem pintura), para
  // o mapa mostrar continentes e oceanos de verdade embaixo do pincel.
  const naturalColors = useMemo(() => {
    const base = normalizeTerrainMap(world.terrainMap);
    const colors: string[] = new Array(base.w * base.h);
    for (let i = 0; i < base.w * base.h; i++) {
      const dir = mapCellCenterDir(i, base);
      const h = editedTerrainHeight(dir, world.seed, world.terrainEdits);
      const moisture = fbm3(dir.x * 3 + 60, dir.y * 3, dir.z * 3, world.seed + 31, 3);
      const biome = biomeAt(h, moisture, localTempAt(world, dir), sea);
      colors[i] = `#${biome.color.toString(16).padStart(6, "0")}`;
    }
    return colors;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.id, world.seed, world.waterPct, world.tempC]);

  const plantById = useMemo(() => new Map(plants.map((s) => [s.id, s])), [plants]);

  // Desenho rápido: monta a imagem na resolução das células (144x72)
  // e amplia — redesenhar 10 mil retângulos a cada pincelada travava
  // celular fraco. O canvas CSS amplia com pixelated (visual WorldBox).
  const cellCanvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (!cellCanvasRef.current) cellCanvasRef.current = document.createElement("canvas");
    const cellCanvas = cellCanvasRef.current;
    cellCanvas.width = map.w; cellCanvas.height = map.h;
    const cctx = cellCanvas.getContext("2d");
    if (!cctx) return;
    const img = cctx.createImageData(map.w, map.h);
    const hexRgb = (hex: string): [number, number, number] => [
      parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
    ];
    const kindRgb = new Map(TERRAIN_KINDS.map((k) => [k.code, hexRgb(k.color)]));
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const i = y * map.w + x;
        const code = map.cells[i] ?? ".";
        let [r, g, b] = kindRgb.get(code) ?? hexRgb(naturalColors[i] ?? "#1d7fb8");
        if (code !== "." && (x + y) % 2 === 0) { r = Math.min(255, r + 22); g = Math.min(255, g + 22); b = Math.min(255, b + 22); }
        if (code === "P" && y % 2 === 0) { r = Math.round(r * 0.72); g = Math.round(g * 0.72); b = Math.round(b * 0.72); }
        img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
      }
    }
    cctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(cellCanvas, 0, 0, canvas.width, canvas.height);
    const cw = canvas.width / map.w, ch = canvas.height / map.h;
    for (const pl of map.plants) {
      const sp = plantById.get(pl.speciesId);
      const x = pl.i % map.w, y = Math.floor(pl.i / map.w);
      const cx = (x + 0.5) * cw, cy = (y + 0.5) * ch;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2.2, cw * 0.42), 0, Math.PI * 2);
      ctx.fillStyle = sp ? `hsl(${Math.round(sp.genome.hue * 360)} 75% 55%)` : "#7ee081";
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.stroke();
    }
  }, [map, naturalColors, plantById]);

  const cellFitsPlant = (i: number, current: TerrainMap, sp: SpeciesData): boolean => {
    const dir = mapCellCenterDir(i, current);
    const h = editedTerrainHeight(dir, world.seed, world.terrainEdits, current, sea);
    const floor = (h - sea) * 26;
    const hab = sp.genome.habitat;
    if (hab === "water") return h < sea - 0.008 && floorFitsWaterLevel(waterLevelOf(sp.genome), floor);
    if (hab === "amphibious") return h > sea - 0.055 && h < sea + 0.09;
    return h > sea + 0.004;
  };

  const applyBrush = (cx: number, cy: number) => {
    const current = mapRef.current;
    const radius = brush / 2;
    const cells = current.cells.split("");
    const plantTable = new Map(current.plants.map((pl) => [pl.i, pl.speciesId]));
    let changed = false;
    let painted = 0, refused = 0, removedPlants = 0;
    const x0 = Math.floor(cx - radius), x1 = Math.ceil(cx + radius);
    const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(current.h - 1, Math.ceil(cy + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - (cx + 0.5), dy = y + 0.5 - (cy + 0.5);
        if (dx * dx + dy * dy > radius * radius) continue;
        const wx = ((x % current.w) + current.w) % current.w;
        const i = y * current.w + wx;
        if (tool.kind === "terrain") {
          const kind = terrainKindById(tool.id);
          if (!kind || cells[i] === kind.code) continue;
          cells[i] = kind.code;
          changed = true; painted++;
          // Planta que não combina com o novo elemento sai da célula
          // (alga não fica em terra de plantação, árvore não fica no fundo do mar).
          const pid = plantTable.get(i);
          if (pid != null) {
            const sp = plantById.get(pid);
            const isWater = kind.waterLevel != null;
            if (sp && ((sp.genome.habitat === "water") !== isWater && sp.genome.habitat !== "amphibious")) {
              plantTable.delete(i);
              removedPlants++;
            }
          }
        } else if (tool.kind === "borracha-terreno") {
          if (cells[i] !== ".") { cells[i] = "."; changed = true; painted++; }
        } else if (tool.kind === "borracha-planta") {
          if (plantTable.delete(i)) { changed = true; painted++; }
        } else if (tool.kind === "planta" && selectedPlant) {
          if (plantTable.get(i) === selectedPlant.id) continue;
          const probe: TerrainMap = { ...current, cells: cells.join("") };
          if (!cellFitsPlant(i, probe, selectedPlant)) { refused++; continue; }
          plantTable.set(i, selectedPlant.id);
          changed = true; painted++;
        }
      }
    }
    if (paintingRef.current) {
      paintingRef.current.painted += painted;
      paintingRef.current.refused += refused;
    }
    if (removedPlants > 0) {
      setNotice(`${removedPlants} ${removedPlants === 1 ? "planta saiu" : "plantas saíram"} das células: não combinavam com o novo elemento.`);
    }
    if (!changed) return;
    const next: TerrainMap = {
      ...current,
      cells: cells.join(""),
      plants: [...plantTable.entries()].map(([i, speciesId]) => ({ i, speciesId })),
    };
    mapRef.current = next;
    setMap(next);
    setDirty(true);
  };

  const cellFromEvent = (e: React.PointerEvent): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const pt = contentPoint(e.clientX, e.clientY, canvas.getBoundingClientRect());
    if (pt.w <= 0 || pt.h <= 0) return null;
    const x = Math.floor((pt.x / pt.w) * map.w);
    const y = Math.floor((pt.y / pt.h) * map.h);
    if (y < 0 || y >= map.h) return null;
    return { x: ((x % map.w) + map.w) % map.w, y };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const cell = cellFromEvent(e);
    if (!cell) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    undoRef.current = [...undoRef.current.slice(-29), mapRef.current];
    setUndoTick((t) => t + 1);
    paintingRef.current = { lastX: cell.x, lastY: cell.y, painted: 0, refused: 0 };
    setNotice("");
    applyBrush(cell.x, cell.y);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const st = paintingRef.current;
    if (!st) return;
    const cell = cellFromEvent(e);
    if (!cell) return;
    // Interpola entre a última célula e esta: pincelada contínua,
    // sem buracos quando o dedo anda rápido.
    let dx = cell.x - st.lastX;
    if (dx > map.w / 2) dx -= map.w;
    if (dx < -map.w / 2) dx += map.w;
    const dy = cell.y - st.lastY;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let k = 1; k <= steps; k++) {
      applyBrush(Math.round(st.lastX + (dx * k) / steps), Math.round(st.lastY + (dy * k) / steps));
    }
    st.lastX = cell.x; st.lastY = cell.y;
  };
  const onPointerUp = () => {
    const st = paintingRef.current;
    paintingRef.current = null;
    if (!st) return;
    if (tool.kind === "planta" && selectedPlant && st.painted === 0 && st.refused > 0) {
      const hab = selectedPlant.genome.habitat;
      setNotice(hab === "water"
        ? `${selectedPlant.name} vive em ${WATER_LEVEL_SHORT[waterLevelOf(selectedPlant.genome)]}: pinte esse nível de água primeiro (ou escolha águas desse nível) e espalhe ela por cima.`
        : hab === "amphibious"
          ? `${selectedPlant.name} é de margens: espalhe ela na beirinha entre a terra e a água.`
          : `${selectedPlant.name} é de terra: espalhe ela sobre terra (plantação, floresta, areia…), não sobre a água.`);
    }
  };

  const undo = () => {
    const prev = undoRef.current[undoRef.current.length - 1];
    if (!prev) return;
    undoRef.current = undoRef.current.slice(0, -1);
    setUndoTick((t) => t + 1);
    mapRef.current = prev;
    setMap(prev);
    setDirty(true);
  };

  const paintedCount = useMemo(() => {
    let n = 0;
    for (let i = 0; i < map.cells.length; i++) if (map.cells[i] !== ".") n++;
    return n;
  }, [map.cells]);

  const toolBtn = (active: boolean) =>
    `flex items-center gap-1.5 rounded-full px-3 py-2 text-sm ${active ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`;

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#04060d] text-[#e8edf7]" role="dialog" aria-label="Mapa 2D de edição de terreno">
      <div className="flex items-center gap-2 px-3 pb-2 pt-[max(3.25rem,env(safe-area-inset-top))] landscape:pt-3">
        <Paintbrush className="h-5 w-5 shrink-0 text-[#2dd4bf]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold leading-tight">Mapa do planeta — pincel de terreno</p>
          <p className="truncate text-xs text-[#8fa3c8]">
            Pinte no mapa 2D: vira terreno de verdade no globo e na superfície 3D.
          </p>
        </div>
        <button type="button" onClick={undo} disabled={undoRef.current.length === 0}
          aria-label="Desfazer última pincelada"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#16213a] disabled:opacity-40">
          <Undo2 className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" onClick={() => (dirty ? setConfirmClose(true) : onClose())}
          aria-label="Fechar o mapa de terreno"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#16213a]">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col landscape:flex-row">
        <div className="flex shrink-0 items-center justify-center px-3 landscape:min-w-0 landscape:flex-1 landscape:py-2">
          <canvas
            ref={canvasRef}
            width={1152}
            height={576}
            className="aspect-[2/1] w-full max-w-full touch-none rounded-xl border border-[#1e2a45] landscape:max-h-full landscape:w-auto"
            style={{ imageRendering: "pixelated" }}
            role="img"
            aria-label="Mapa 2D do planeta: toque e arraste para pintar o terreno com o pincel escolhido"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-safe pt-2 landscape:w-[340px] landscape:flex-none">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Modo do pincel">
            <button type="button" className={toolBtn(tool.kind === "terrain")}
              aria-pressed={tool.kind === "terrain"}
              onClick={() => setTool({ kind: "terrain", id: tool.kind === "terrain" ? tool.id : "terra-floresta" })}>
              <Paintbrush className="h-4 w-4" aria-hidden /> Terreno
            </button>
            <button type="button" className={toolBtn(tool.kind === "planta")}
              aria-pressed={tool.kind === "planta"}
              onClick={() => setTool({ kind: "planta" })}>
              <Sprout className="h-4 w-4" aria-hidden /> Espalhar planta
            </button>
            <button type="button" className={toolBtn(tool.kind === "borracha-terreno")}
              aria-pressed={tool.kind === "borracha-terreno"}
              onClick={() => setTool({ kind: "borracha-terreno" })}>
              <Eraser className="h-4 w-4" aria-hidden /> Borracha terreno
            </button>
            <button type="button" className={toolBtn(tool.kind === "borracha-planta")}
              aria-pressed={tool.kind === "borracha-planta"}
              onClick={() => setTool({ kind: "borracha-planta" })}>
              <Eraser className="h-4 w-4" aria-hidden /> Borracha planta
            </button>
          </div>

          <label className="mt-3 block text-xs font-medium text-[#8fa3c8]" htmlFor="brush-size">
            Tamanho do pincel: {brush} {brush === 1 ? "célula" : "células"}
          </label>
          <input id="brush-size" type="range" min={1} max={16} step={1} value={brush}
            onChange={(e) => setBrush(Number(e.target.value))}
            aria-label="Tamanho do pincel em células"
            className="w-full accent-[#2dd4bf]" />

          {tool.kind === "terrain" && (
            <>
              <p className="mb-1.5 mt-2 text-xs font-medium text-[#8fa3c8]">Elementos do pincel</p>
              <div className="grid grid-cols-2 gap-1.5">
                {TERRAIN_KINDS.filter((k) => k.main).map((k) => (
                  <button key={k.id} type="button"
                    aria-pressed={tool.id === k.id}
                    aria-label={`Pincel: ${k.label}`}
                    onClick={() => setTool({ kind: "terrain", id: k.id })}
                    className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm ${tool.id === k.id ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#e8edf7]"}`}>
                    <span className="h-4 w-4 shrink-0 rounded" style={{ background: k.color }} aria-hidden />
                    {k.label}
                  </button>
                ))}
              </div>
              <p className="mb-1.5 mt-3 text-xs font-medium text-[#8fa3c8]">Outros terrenos e biomas</p>
              <div className="flex flex-wrap gap-1.5">
                {TERRAIN_KINDS.filter((k) => !k.main).map((k) => (
                  <button key={k.id} type="button"
                    aria-pressed={tool.id === k.id}
                    aria-label={`Pincel: ${k.label}`}
                    onClick={() => setTool({ kind: "terrain", id: k.id })}
                    className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs ${tool.id === k.id ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: k.color }} aria-hidden />
                    {k.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#8fa3c8]">
                Águas rasas são dos peixes de rio, águas médias dos peixes de mar ou de rios fundos,
                e águas profundas dos peixes abissais — pinte o nível certo para cada peixe viver nele.
              </p>
            </>
          )}

          {tool.kind === "planta" && (
            <>
              <p className="mb-1.5 mt-2 flex items-center gap-1.5 text-xs font-medium text-[#8fa3c8]">
                <Leaf className="h-3.5 w-3.5" aria-hidden /> Espécie de planta para espalhar
              </p>
              {plants.length === 0 ? (
                <p className="rounded-xl bg-[#16213a] px-3 py-2.5 text-sm text-[#c6d2ea]">
                  Nenhuma espécie de planta viva neste mundo ainda. Crie uma no editor de espécies
                  (ou espere as células vegetais virarem plantas) e ela aparece aqui para espalhar pelo mapa.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {plants.map((sp) => {
                    const active = selectedPlant?.id === sp.id;
                    const where = sp.genome.habitat === "water"
                      ? WATER_LEVEL_SHORT[waterLevelOf(sp.genome)]
                      : sp.genome.habitat === "amphibious" ? "margens" : "terra";
                    return (
                      <button key={sp.id} type="button"
                        aria-pressed={active}
                        aria-label={`Espalhar a planta ${sp.name} (${where})`}
                        onClick={() => { setPlantId(sp.id); setTool({ kind: "planta" }); }}
                        className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm ${active ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#e8edf7]"}`}>
                        <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/70"
                          style={{ background: `hsl(${Math.round(sp.genome.hue * 360)} 75% 55%)` }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{sp.name}</span>
                        <span className={`text-xs ${active ? "text-[#04241f]" : "text-[#8fa3c8]"}`}>{where}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="mt-2 text-xs leading-relaxed text-[#8fa3c8]">
                Arraste o pincel sobre o mapa: a planta cresce naqueles lugares na superfície 3D.
                Alga e coral só pegam na água do nível deles, árvore e arbusto só na terra, planta de margem na beirinha.
              </p>
            </>
          )}

          {(tool.kind === "borracha-terreno" || tool.kind === "borracha-planta") && (
            <p className="mt-2 text-xs leading-relaxed text-[#8fa3c8]">
              {tool.kind === "borracha-terreno"
                ? "Arraste sobre o mapa para apagar a pintura e voltar ao terreno natural do planeta naqueles lugares."
                : "Arraste sobre o mapa para tirar as plantas espalhadas daqueles lugares."}
            </p>
          )}

          {notice && (
            <p className="mt-3 rounded-xl bg-[#3a2a16] px-3 py-2.5 text-sm text-[#ffd9a0]" role="status">{notice}</p>
          )}

          <p className="mt-3 text-xs text-[#8fa3c8]">
            {paintedCount} {paintedCount === 1 ? "célula pintada" : "células pintadas"} ·{" "}
            {map.plants.length} {map.plants.length === 1 ? "célula com planta espalhada" : "células com plantas espalhadas"}
          </p>

          {confirmClear ? (
            <div className="mt-3 rounded-xl bg-[#3a1620] px-4 py-3">
              <p className="mb-2 text-sm">Apagar toda a pintura do mapa e voltar ao planeta natural?</p>
              <div className="flex gap-2">
                <button type="button" className="flex-1 rounded-lg bg-[#e5484d] px-3 py-2 font-semibold text-white"
                  onClick={() => {
                    undoRef.current = [...undoRef.current.slice(-29), mapRef.current];
                    const cleared = normalizeTerrainMap(null);
                    mapRef.current = cleared; setMap(cleared); setDirty(true); setConfirmClear(false);
                  }}>
                  Apagar tudo
                </button>
                <button type="button" className="flex-1 rounded-lg bg-[#16213a] px-3 py-2" onClick={() => setConfirmClear(false)}>
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            (paintedCount > 0 || map.plants.length > 0) && (
              <button type="button" onClick={() => setConfirmClear(true)}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#16213a] px-4 py-2.5 text-sm text-[#ff9a9e]">
                <Trash2 className="h-4 w-4" aria-hidden /> Limpar o mapa pintado
              </button>
            )
          )}

          {confirmClose ? (
            <div className="mt-3 rounded-xl bg-[#3a2a16] px-4 py-3">
              <p className="mb-2 text-sm">Você pintou e ainda não salvou. Salvar antes de fechar?</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="flex-1 rounded-lg bg-[#2dd4bf] px-3 py-2 font-semibold text-[#04241f]"
                  onClick={() => { onSave(mapRef.current); onClose(); }}>
                  Salvar e fechar
                </button>
                <button type="button" className="flex-1 rounded-lg bg-[#16213a] px-3 py-2" onClick={onClose}>
                  Fechar sem salvar
                </button>
                <button type="button" className="flex-1 rounded-lg bg-[#16213a] px-3 py-2" onClick={() => setConfirmClose(false)}>
                  Continuar pintando
                </button>
              </div>
            </div>
          ) : (
            <button type="button"
              onClick={() => { onSave(mapRef.current); onClose(); }}
              className="sticky bottom-2 mb-2 mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#2dd4bf] px-4 py-3 font-semibold text-[#04241f] shadow-lg">
              <Save className="h-4 w-4" aria-hidden /> Salvar no mundo 3D
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

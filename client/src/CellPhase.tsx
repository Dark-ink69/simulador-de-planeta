// The 2D cell phase: a little living microscope view of the seeded cell
// lineages while they are still unicellular. Animal cells and plant
// cells drift, divide, join into colonies and specialise — the closer a
// lineage gets to its multicellular leap (real progress from
// cellProgress in sim.ts), the tighter its cells cluster and the more
// organised the colony looks. When the bar fills, the lineage actually
// becomes a multicellular animal or plant in the simulation.

import { useEffect, useRef } from "react";
import { cellProgress, formatYears, mulberry32, type SpeciesData } from "./sim";

interface Lineage {
  sp: SpeciesData;
  progress: number;
  stageLabel: string;
  plant: boolean;
  done: boolean;
  remainingYears: number;
}

function lineagesOf(species: SpeciesData[], ageYears: number): Lineage[] {
  const microbes = species.filter((s) => !s.extinct && s.stage === "microbe");
  const out: Lineage[] = [];
  for (const kingdom of ["animal", "planta"] as const) {
    // Show the lineage that will actually leap NEXT (oldest pending, the
    // same order evolveStep picks its parent in) — showing a younger one
    // at 100% while older lineages leap first looks stuck.
    const candidates = microbes
      .filter((s) => s.genome.kingdom === kingdom)
      .sort((a, b) => a.id - b.id);
    // Only lineages still on their way up: once one has become a
    // multicellular animal/plant it leaves the cell phase panel.
    const sp = candidates.find((c) => !cellProgress(c, species, ageYears).done);
    if (!sp) continue;
    const cp = cellProgress(sp, species, ageYears);
    out.push({ sp, progress: cp.progress, stageLabel: cp.stageLabel, plant: kingdom === "planta", done: cp.done, remainingYears: Math.max(0, cp.thresholdYears - cp.lineageAgeYears) });
  }
  return out;
}

export function CellPhase({ species, ageYears }: { species: SpeciesData[]; ageYears: number }) {
  const lineages = lineagesOf(species, ageYears);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<Lineage[]>(lineages);
  stateRef.current = lineages;
  const key = lineages.map((l) => l.sp.id).join(",");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !key) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(2, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(2, Math.round(canvas.clientHeight * dpr));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const w = canvas.width;
      const h = canvas.height;
      if (w < 4 || h < 4) return;
      const t = now / 1000;
      // Watery microscope background.
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#0a2e4a");
      grad.addColorStop(1, "#06182e");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      // Drifting motes / bubbles.
      ctx.fillStyle = "rgba(180,220,255,0.18)";
      for (let i = 0; i < 26; i++) {
        const bx = ((i * 97.3 + t * (4 + (i % 5))) % (w + 20)) - 10;
        const by = ((i * 61.7 + Math.sin(t * 0.7 + i) * 8) % h + h) % h;
        ctx.beginPath();
        ctx.arc(bx, by, 1 + (i % 3), 0, Math.PI * 2);
        ctx.fill();
      }

      const list = stateRef.current;
      list.forEach((lin, li) => {
        const cx = list.length === 1 ? w / 2 : (li === 0 ? w * 0.27 : w * 0.73);
        const cy = h * 0.52;
        const rng = mulberry32((lin.sp.id * 2654435761) >>> 0);
        const hue = Math.round(lin.sp.genome.hue * 360);
        const cellCount = 7 + Math.round(lin.progress * 17);
        const spread = (1 - lin.progress * 0.72) * Math.min(w, h) * 0.34;
        const baseR = Math.min(w, h) * (lin.plant ? 0.052 : 0.058);

        // Colony membrane once the cells start joining up.
        if (lin.progress > 0.45) {
          ctx.beginPath();
          ctx.ellipse(cx, cy, spread + baseR * 2.1, (spread + baseR * 2.1) * 0.78, 0, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${hue}, 65%, 55%, ${0.08 + lin.progress * 0.1})`;
          ctx.fill();
          ctx.strokeStyle = `hsla(${hue}, 70%, 65%, ${0.25 + lin.progress * 0.35})`;
          ctx.lineWidth = Math.max(1, w / 220);
          ctx.stroke();
        }

        for (let i = 0; i < cellCount; i++) {
          const a0 = rng() * Math.PI * 2;
          const d0 = Math.sqrt(rng());
          const wob = Math.sin(t * (0.9 + rng() * 0.8) + i * 1.7) * (1 - lin.progress * 0.6);
          const ang = a0 + t * 0.05 * (li === 0 ? 1 : -1);
          const x = cx + Math.cos(ang) * d0 * spread + wob * 3;
          const y = cy + Math.sin(ang) * d0 * spread * 0.78 + Math.cos(t + i * 2.1) * 2.5 * (1 - lin.progress * 0.5);
          // Division pulse: cells swell and pinch as if about to split.
          const pulse = 1 + Math.sin(t * 2.2 + i * 2.4) * 0.13;
          const r = baseR * pulse * (0.8 + rng() * 0.45);
          const elong = lin.sp.genome.cellStyle === "alongada" || lin.sp.genome.cellStyle === "filamentosa" ? 1.7 : 1.15;

          // Flagella.
          if (!lin.plant || i % 3 === 0) {
            ctx.strokeStyle = `hsla(${hue}, 70%, 70%, 0.55)`;
            ctx.lineWidth = Math.max(1, w / 320);
            for (let f = 0; f < 3; f++) {
              const fa = ang + 2.4 + f * 0.55 + Math.sin(t * 6 + i + f) * 0.35;
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.quadraticCurveTo(
                x + Math.cos(fa) * r * 1.5, y + Math.sin(fa) * r * 1.5,
                x + Math.cos(fa + 0.5) * r * 2.3, y + Math.sin(fa + 0.5) * r * 2.3,
              );
              ctx.stroke();
            }
          }
          // Cell body.
          ctx.beginPath();
          ctx.ellipse(x, y, r * elong, r * 0.85, ang, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${hue}, 68%, ${52 + (i % 4) * 5}%, 0.82)`;
          ctx.fill();
          ctx.strokeStyle = `hsla(${hue}, 80%, 78%, 0.8)`;
          ctx.lineWidth = Math.max(1, w / 260);
          ctx.stroke();
          // Nucleus.
          ctx.beginPath();
          ctx.arc(x, y, r * 0.38, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${(hue + 110) % 360}, 70%, 42%, 0.95)`;
          ctx.fill();
          // Chloroplasts in plant cells — the future leaves.
          if (lin.plant) {
            ctx.fillStyle = "hsla(125, 75%, 45%, 0.95)";
            for (let c = 0; c < 4; c++) {
              const ca = c * 1.6 + i;
              ctx.beginPath();
              ctx.ellipse(x + Math.cos(ca) * r * 0.55, y + Math.sin(ca) * r * 0.42, r * 0.3, r * 0.16, ca, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          // Specialised cells late in the phase get a bright rim.
          if (lin.progress > 0.75 && i % 4 === 0) {
            ctx.beginPath();
            ctx.ellipse(x, y, r * elong * 1.18, r, ang, 0, Math.PI * 2);
            ctx.strokeStyle = "rgba(255,240,190,0.75)";
            ctx.stroke();
          }
        }
      });
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [key]);

  if (lineages.length === 0) return null;
  return (
    <div>
      <canvas
        ref={canvasRef}
        className="h-36 w-full rounded-xl"
        role="img"
        aria-label="Fase das células: células animais e vegetais se multiplicando, se juntando em colônias e se especializando até virarem seres multicelulares"
      />
      <div className="mt-2 flex flex-col gap-2">
        {lineages.map((lin) => (
          <div key={lin.sp.id}>
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <span className="min-w-0 truncate">
                <strong>{lin.plant ? "Células vegetais" : "Células animais"}</strong>
                <span className="text-[#8fa3c8]"> · {lin.sp.name} · {lin.stageLabel}</span>
              </span>
              <span className="shrink-0 tabular-nums text-[#7ee081]">{Math.floor(lin.progress * 100)}%</span>
            </p>
            <div className="mt-1 h-1.5 rounded-full bg-[#0b1120]">
              <div
                className={`h-full rounded-full ${lin.plant ? "bg-[#4ade80]" : "bg-[#2dd4bf]"}`}
                style={{ width: `${Math.max(2, Math.round(lin.progress * 100))}%` }}
              />
            </div>
            <p className="mt-0.5 text-[11px] text-[#8fa3c8]">
              {lin.done
                ? "Esta linhagem já deu o salto multicelular."
                : lin.remainingYears <= 0
                  ? `Colônia pronta: vira ${lin.plant ? "planta" : "animal"} multicelular no próximo passo de evolução.`
                  : `Faltam cerca de ${formatYears(lin.remainingYears)} de evolução para ${lin.plant ? "virar planta" : "virar animal"} multicelular.`}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

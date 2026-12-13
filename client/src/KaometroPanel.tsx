// Painel do kaometro: a velocidade da espécie em kaometros por
// segundo (andar/correr, voar, nadar), com a cadência de passos ou
// batidas que produz essa velocidade. Usado na ficha de biologia e
// no editor — os números vêm do mesmo perfil que move o bicho na
// superfície (kaometro.ts), então o que está escrito é o que acontece.

import { Zap } from "lucide-react";
import type { Genome } from "./sim";
import {
  formatCadence, formatKaometros, kaometroProfile, kaometroSpeedLines,
} from "./kaometro";

export function KaometroPanel({ genome }: { genome: Genome }) {
  const profile = kaometroProfile(genome);
  const lines = kaometroSpeedLines(genome, profile);
  const equivalences = [
    "1 kaometro = 2 cabeças alongadas padrões",
    genome.kingdom === "planta"
      ? "planta enraizada: 0 kaometros/s"
      : `porte ${profile.porteLabel}: ${profile.stepsPerKaometro} passos por kaometro`,
    ...(genome.habitat === "air" ? ["1 batida de voo = 1 kaometro"] : []),
    ...(genome.habitat === "water" || genome.habitat === "amphibious"
      ? ["4 batidas de nado = 1 kaometro"] : []),
  ];
  return (
    <div className="rounded-xl bg-[#2a1e08] px-3 py-2.5" aria-label="Velocidade em kaometros por segundo">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#ffd9a8]">
        <Zap className="h-4 w-4 shrink-0" aria-hidden />
        Velocidade em kaometros
      </p>
      {lines.length > 0 ? (
        <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1">
          {lines.map((line) => (
            <p key={line.label} className="text-sm leading-snug text-[#f5e3c2]">
              {line.label}:{" "}
              <strong className="text-[#ffb454]">{formatKaometros(line.kaoPerSec)} kaometros/s</strong>
              <span className="block text-[11px] text-[#c9a86a]">
                {formatCadence(line.cadence)} {line.cadenceUnit}
              </span>
            </p>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-sm text-[#f5e3c2]">
          Enraizada: <strong className="text-[#ffb454]">0 kaometros/s</strong>
        </p>
      )}
      <p className="mt-1.5 text-[11px] leading-relaxed text-[#c9a86a]">
        {equivalences.join(" · ")}
      </p>
    </div>
  );
}

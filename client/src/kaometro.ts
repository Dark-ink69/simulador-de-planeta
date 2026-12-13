// O kaometro: a unidade oficial de distância e velocidade dos bichos,
// definida pelo João em 2026-12-11 depois de controlar o Azarael e
// achar ele lento demais para uma das espécies mais rápidas do jogo.
//
//   1 kaometro = 2 cabeças alongadas padrões
//              = 5 passos de um bicho pequeno/leve
//              = 3 passos de uma criatura média
//              = 2 passos de uma criatura grande
//              = 1 batida de voo dos voadores
//              = 4 batidas de nado dos nadadores
//
// Isto não é só um rótulo: a velocidade de cada espécie é derivada da
// CADÊNCIA (passos/batidas por segundo que o atributo de velocidade e
// o corpo sustentam) dividida pelas equivalências acima, e a animação
// avança pela distância percorrida — cada passo, batida de voo e
// batida de nado cobre exatamente a fração de kaometro definida, sem
// patinar. Correr/voar rápido/nadar rápido é cadência maior com o
// MESMO comprimento de passo/batida.

import type { Genome } from "./sim";

// A cabeça alongada padrão do jogo: porte 4/3, headSize 0,6 e focinho
// 0,45 — o comprimento dela no modelo (da nuca à ponta do focinho) é
// (0,75 × 0,6 + 0,45) × 4/3 = 1,2 unidades do mundo. Duas cabeças
// dessas são 1 kaometro = 2,4 unidades do mundo (a circunferência do
// planeta, 1800 unidades, são 750 kaometros).
export const STANDARD_ELONGATED_HEAD_WORLD_UNITS = 1.2;
export const KAOMETRO_WORLD_UNITS = 2 * STANDARD_ELONGATED_HEAD_WORLD_UNITS;

export type KaometroPorte = "pequeno-leve" | "medio" | "grande";
export type KaometroMedium = "land" | "swim" | "fly";

export interface KaometroMediumSpeed {
  /** Velocidade de cruzeiro (andar / nadar / voar) em kaometros/s. */
  cruiseKao: number;
  /** Velocidade máxima (correr / nado rápido / voo rápido) em kaometros/s. */
  sprintKao: number;
  /** Passos ou batidas por segundo no cruzeiro. */
  cruiseCadence: number;
  /** Passos ou batidas por segundo no máximo. */
  sprintCadence: number;
  /** sprintKao / cruiseKao — o fator que o estado "correr" aplica. */
  sprintMultiplier: number;
}

export interface KaometroProfile {
  porte: KaometroPorte;
  porteLabel: string;
  /** Índice de porte (tamanho × volume do corpo) que decide a classe. */
  bulkScore: number;
  /** Passos por kaometro neste porte: 5, 3 ou 2. */
  stepsPerKaometro: number;
  /** Comprimento de um passo, em unidades do mundo. */
  stepLengthWorld: number;
  land: KaometroMediumSpeed;
  swim: KaometroMediumSpeed;
  fly: KaometroMediumSpeed;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// O porte decide quantos passos cabem num kaometro. "Pequeno/leve" é
// tamanho e volume juntos: um bicho alto mas magro (a Zia) é leve e
// dá passinhos; um bicho baixo mas parrudo é grande e dá passões.
export function kaometroPorte(g: Pick<Genome, "size" | "bodyWid" | "bodyHgt">): {
  porte: KaometroPorte; porteLabel: string; bulkScore: number; stepsPerKaometro: number;
} {
  const bulkScore = Math.max(0.05, g.size) * clamp(Math.sqrt(Math.max(0.05, g.bodyWid * g.bodyHgt)), 0.55, 1.45);
  if (bulkScore < 0.85) {
    return { porte: "pequeno-leve", porteLabel: "pequeno/leve", bulkScore, stepsPerKaometro: 5 };
  }
  if (bulkScore < 1.75) {
    return { porte: "medio", porteLabel: "médio", bulkScore, stepsPerKaometro: 3 };
  }
  return { porte: "grande", porteLabel: "grande", bulkScore, stepsPerKaometro: 2 };
}

// A velocidade da espécie em kaometros/s, derivada do atributo de
// velocidade (0,1..1,4 no editor) e do corpo. A cadência sobe de
// forma não-linear com o atributo, então a diferença entre uma
// espécie lenta e uma rápida é bem visível de verdade: no extremo, um
// bicho grande rápido corre ~4x mais kaometros/s que um lento do
// mesmo porte, e um voador rápido (1 batida = 1 kaometro) passa de
// 5 kaometros/s no voo rápido.
export function kaometroProfile(g: Genome): KaometroProfile {
  const { porte, porteLabel, bulkScore, stepsPerKaometro } = kaometroPorte(g);
  // 0 = o mais lento do editor, 1 = o mais rápido.
  const t = clamp((g.speed - 0.1) / 1.3, 0, 1);

  // Terra: passos por segundo. Bicho pequeno/leve tem cadência mais
  // rápida, grande mais lenta — mas o passo do grande é mais comprido
  // (2 por kaometro contra 5), então ele cobre mais kaometros/s.
  // Pernas longas em relação ao corpo também rendem cadência.
  const porteCadence = porte === "pequeno-leve" ? 1.15 : porte === "grande" ? 0.9 : 1;
  const legFactor = clamp(0.85 + (g.legLen - 0.45) * 0.35, 0.85, 1.18);
  const walkCadence = (1.15 + 3.35 * Math.pow(t, 1.25)) * porteCadence * legFactor;
  const landMultiplier = 1.9;
  const land: KaometroMediumSpeed = {
    cruiseCadence: walkCadence,
    sprintCadence: walkCadence * landMultiplier,
    cruiseKao: walkCadence / stepsPerKaometro,
    sprintKao: (walkCadence * landMultiplier) / stepsPerKaometro,
    sprintMultiplier: landMultiplier,
  };

  // Água: 4 batidas de nado por kaometro. Corpo comprido e mais
  // nadadeiras rendem batida mais forte/rápida.
  const swimBodyFactor = clamp(0.9 + (g.bodyLen - 1.4) * 0.06 + Math.max(0, g.fins - 2) * 0.03, 0.88, 1.14);
  const swimCadence = (2.4 + 3.8 * Math.pow(t, 1.15)) * swimBodyFactor;
  const swimMultiplier = 1.6;
  const swim: KaometroMediumSpeed = {
    cruiseCadence: swimCadence,
    sprintCadence: swimCadence * swimMultiplier,
    cruiseKao: swimCadence / 4,
    sprintKao: (swimCadence * swimMultiplier) / 4,
    sprintMultiplier: swimMultiplier,
  };

  // Ar: 1 batida de voo por kaometro — a velocidade em kaometros/s é
  // a própria cadência de batidas. Voador nenhum cruza devagar: mesmo
  // o mais lento bate 1,5x/s para se manter no ar.
  const flyCadence = 1.5 + 2.2 * Math.pow(t, 1.2);
  const flyMultiplier = 1.45;
  const fly: KaometroMediumSpeed = {
    cruiseCadence: flyCadence,
    sprintCadence: flyCadence * flyMultiplier,
    cruiseKao: flyCadence,
    sprintKao: flyCadence * flyMultiplier,
    sprintMultiplier: flyMultiplier,
  };

  return {
    porte, porteLabel, bulkScore, stepsPerKaometro,
    stepLengthWorld: KAOMETRO_WORLD_UNITS / stepsPerKaometro,
    land, swim, fly,
  };
}

export function kaometroMediumSpeed(profile: KaometroProfile, medium: KaometroMedium): KaometroMediumSpeed {
  return medium === "fly" ? profile.fly : medium === "swim" ? profile.swim : profile.land;
}

// O meio principal da espécie (o que ela faz na maior parte do tempo).
export function kaometroPrimaryMedium(g: Pick<Genome, "habitat">): KaometroMedium {
  return g.habitat === "air" ? "fly" : g.habitat === "water" ? "swim" : "land";
}

// Distância do mundo coberta por um ciclo completo de animação:
// terra = 2 passos (esquerda + direita / par diagonal), nado = 2
// batidas (ida e volta da cauda), voo = 1 batida inteira.
export function kaometroCycleLengthWorld(profile: KaometroProfile, medium: KaometroMedium): number {
  if (medium === "fly") return KAOMETRO_WORLD_UNITS;
  if (medium === "swim") return KAOMETRO_WORLD_UNITS / 2;
  return profile.stepLengthWorld * 2;
}

// Quanto a fase da animação avança ao percorrer `distanceWorld`
// unidades do mundo — é isto que sincroniza passo/batida com a
// distância, sem patinar, em qualquer velocidade.
export function kaometroPhaseAdvance(
  profile: KaometroProfile, medium: KaometroMedium, distanceWorld: number, growthScale = 1,
): number {
  const cycle = kaometroCycleLengthWorld(profile, medium) * Math.max(0.05, growthScale);
  return (distanceWorld / cycle) * Math.PI * 2;
}

export const worldUnitsToKaometros = (units: number): number => units / KAOMETRO_WORLD_UNITS;
export const kaometrosToWorldUnits = (kaometros: number): number => kaometros * KAOMETRO_WORLD_UNITS;

// "3,6" / "0,38" — vírgula decimal, como o resto do jogo.
export function formatKaometros(value: number): string {
  const digits = Math.abs(value) < 1 ? 2 : 1;
  return value.toFixed(digits).replace(".", ",");
}

export function formatCadence(value: number): string {
  return value.toFixed(1).replace(".", ",");
}

export interface KaometroSpeedLine {
  label: string;
  kaoPerSec: number;
  cadence: number;
  cadenceUnit: string; // "passos/s" | "batidas/s"
}

// As linhas de velocidade que valem para esta espécie (andar/correr,
// voar, nadar — quando aplicável ao habitat dela).
export function kaometroSpeedLines(g: Genome, profile = kaometroProfile(g)): KaometroSpeedLine[] {
  if (g.kingdom === "planta") return [];
  const lines: KaometroSpeedLine[] = [];
  const landLines: KaometroSpeedLine[] = [
    { label: "Andar", kaoPerSec: profile.land.cruiseKao, cadence: profile.land.cruiseCadence, cadenceUnit: "passos/s" },
    { label: "Correr", kaoPerSec: profile.land.sprintKao, cadence: profile.land.sprintCadence, cadenceUnit: "passos/s" },
  ];
  const swimLines: KaometroSpeedLine[] = [
    { label: "Nadar", kaoPerSec: profile.swim.cruiseKao, cadence: profile.swim.cruiseCadence, cadenceUnit: "batidas/s" },
    { label: "Nado rápido", kaoPerSec: profile.swim.sprintKao, cadence: profile.swim.sprintCadence, cadenceUnit: "batidas/s" },
  ];
  const flyLines: KaometroSpeedLine[] = [
    { label: "Voar", kaoPerSec: profile.fly.cruiseKao, cadence: profile.fly.cruiseCadence, cadenceUnit: "batidas/s" },
    { label: "Voo rápido", kaoPerSec: profile.fly.sprintKao, cadence: profile.fly.sprintCadence, cadenceUnit: "batidas/s" },
  ];
  if (g.habitat === "air") lines.push(...flyLines, ...landLines);
  else if (g.habitat === "water") lines.push(...swimLines);
  else if (g.habitat === "amphibious") lines.push(...landLines, ...swimLines);
  else lines.push(...landLines);
  return lines;
}

// Resumo de uma linha para listas: "voa 3,6 kaometros/s".
export function kaometroPrimaryLabel(g: Genome, profile = kaometroProfile(g)): string {
  if (g.kingdom === "planta") return "enraizada, 0 kaometros/s";
  const medium = kaometroPrimaryMedium(g);
  const speed = kaometroMediumSpeed(profile, medium);
  const verb = medium === "fly" ? "voa" : medium === "swim" ? "nada" : "anda";
  return `${verb} ${formatKaometros(speed.cruiseKao)} kaometros/s`;
}

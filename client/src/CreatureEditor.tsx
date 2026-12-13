// Spore-style creature editor: a parts palette on the left (category rail
// + a grid of part tiles you tap — or drag onto the creature — to apply),
// the creature standing on a round pedestal in a clearing in the centre,
// and its attributes on the right. The Esqueleto category switches the
// stage to skeleton mode: translucent body, bones inside, and a spine
// you mould by dragging vertebrae (in 3D on the stage, or on the 2D
// spine strip in the palette). Portrait stacks stage → attributes →
// palette; landscape puts the three columns side by side.

import { contentY, viewRotation } from "./rotation";
import { useRef, useState, type ReactNode } from "react";
import {
Bone, Brain, Clock, Dices, Eye, Flower2, Footprints, Globe, HeartPulse, Leaf, Lightbulb, Moon, Sun, Sunrise, Sunset,
Palette, PersonStanding, Route, Search, Shield, Smile, Snowflake, Sparkles, Swords, TreePine,
Trash2, Users, UtensilsCrossed, Wind, X, Zap,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import {
ACTIVITY_LABEL, ACTIVITY_PRESET, BIOLUMINESCENCE_FUNCTIONS, BIOLUMINESCENCE_MODES, BIOLUMINESCENCE_STYLES,
CANOPY_STYLES, DIET_MODE_LABEL, EAR_STYLES, EYE_STYLES, FILTER_FOODS, FOOT_STYLES, FRUIT_STYLES, HEAD_SHAPES,
LEAF_STYLES, MOUTH_STYLES, NOSE_STYLES, PLANT_FOOD_PARTS, PREY_KINDS, ROOT_STYLES, SKIN_STYLES, TAIL_STYLES,
MIGRATION_MODE_LABEL, MIGRATION_TRIGGER_LABEL, ROUTE_COLOR_CSS, TRUNK_STYLES, ZONE_LABEL,
activityLabel, activityLevelAt, assetLabel, assignHomeZones, bioluminescenceLabel, defaultBoneOffsets, drawnRoutes, effectivePosture, hasBioluminescence, hasMigrationRoute, hasProgrammedDiet, MIGRATION_PURPOSE_ACTION, migrationEligible,
migrationRouteLabel, movedBoneCount, mulberry32, normalizeActivitySchedule, normalizeBioluminescence, normalizeDietPlan,
normalizeSpineOffsets, plantFoodLabel, plantFoodPartLabel, plantFoodPartsFor, preyFamiliarityFor,
programmedDietLines, randomMultiGenome, waterLevelOf,
randomPlantGenome, reasoningTier, applyEditorPatch, speciesClimateScore, speciesConcentration,
speciesZones, spineLiftTilt, spineShapeLabel,
type ActivityPattern, type Bioluminescence, type BioluminescenceFunction, type BioluminescenceMode, type BioluminescenceStyle,
type ClimateZone, type DietMode, type FamilyData, type FilterFood, type Genome, type MigrationMode, type MigrationRoute, type MigrationTrigger,
type GenericPlantFoodPart, type PlantFoodPart, type PreyKind, type RoutePoint, type SpeciesData, type SpeciesMigrationStatus, type WaterLevel, type WorldData,
} from "./sim";
import { GenomeModelThumb, GenomePreview } from "./GenomePreview";
import type { CreatureAnimKind } from "./creature";
import { RoutePlanner } from "./RoutePlanner";
import { KaometroPanel } from "./KaometroPanel";
import { kaometroPrimaryLabel } from "./kaometro";

const FIELDS = actionFields<typeof Actions>();

type Category = "corpo" | "cabeca" | "costas" | "membros" | "esqueleto" | "pele" | "brilho" | "dieta" | "rotina" | "jeito" | "vida" | "rota";

// ---------------------------------------------------------------- presets

const PRESETS: { name: string; hint: string; apply: () => Partial<Genome> }[] = [
  {
    name: "Godzilla", hint: "Bípede ereto, braços, pernas grossas e placas dorsais",
    apply: () => ({
      habitat: "land", posture: "biped", legs: 2, legLen: 0.95, legThickness: 1.9, boneOffsets: defaultBoneOffsets(),
      arms: 2, armLen: 0.7, spineSegments: 9, spineCurve: 0.15,
      spineOffsets: [-0.1, 0.05, 0.3, 0.5, 0.55, 0.45, 0.3, 0.15, 0.05],
      bodyLen: 2.4, bodyWid: 1.05, bodyHgt: 1.35, size: 3.4, neckLen: 0.45, headSize: 0.62,
      snoutLen: 0.55, tailLen: 2.4, tailSegments: 8, dorsalPlates: 9, spikes: 0, sailHeight: 0,
      horns: 0, crest: "none", tusks: false, tailClub: false, fins: 0, wings: false,
      hue: 0.38, sat: 0.32, light: 0.3, bellyLight: 0.55, diet: "carnivore", aggression: 0.9, speed: 0.45,
      kingdom: "animal", headShape: "quadrada", eyeStyle: "verticais", mouthStyle: "mandibula",
      noseStyle: "discreto", earStyle: "nenhumas", tailStyle: "grossa", footStyle: "garras", skinStyle: "escamosa",
    }),
  },
  {
    name: "T-Rex", hint: "Terópode: pernas enormes, bracinhos curtos e cabeçorra",
    apply: () => ({
      habitat: "land", posture: "theropod", legs: 2, legLen: 1.0, legThickness: 2.0, boneOffsets: defaultBoneOffsets(),
      arms: 2, armLen: 0.28, spineSegments: 8, spineCurve: 0.1,
      spineOffsets: [0.25, 0.35, 0.3, 0.15, 0.05, 0, 0.05, 0.15],
      bodyLen: 2.6, bodyWid: 0.95, bodyHgt: 1.15, size: 3.2, neckLen: 0.3, headSize: 0.95,
      snoutLen: 0.95, tailLen: 2.3, tailSegments: 9, dorsalPlates: 0, spikes: 0, sailHeight: 0,
      horns: 0, crest: "none", tusks: true, tailClub: false, fins: 0, wings: false,
      hue: 0.09, sat: 0.38, light: 0.4, bellyLight: 0.62, diet: "carnivore", aggression: 0.95, speed: 0.7,
      kingdom: "animal", headShape: "alongada", eyeStyle: "verticais", mouthStyle: "mandibula",
      noseStyle: "narinas-grandes", earStyle: "nenhumas", tailStyle: "grossa", footStyle: "garras", skinStyle: "escamosa",
    }),
  },
  {
    name: "Espinossauro", hint: "Terópode de vela dorsal gigante e focinho longo",
    apply: () => ({
      habitat: "amphibious", posture: "theropod", legs: 2, legLen: 0.85, legThickness: 1.6, boneOffsets: defaultBoneOffsets(),
      arms: 2, armLen: 0.5, spineSegments: 9, spineCurve: 0.1,
      spineOffsets: [0, 0.15, 0.4, 0.6, 0.65, 0.55, 0.35, 0.15, 0],
      bodyLen: 2.7, bodyWid: 0.8, bodyHgt: 1.0, size: 3.0, neckLen: 0.6, headSize: 0.55,
      snoutLen: 1.25, tailLen: 2.1, tailSegments: 8, dorsalPlates: 0, spikes: 0, sailHeight: 1,
      horns: 0, crest: "crest", tusks: true, tailClub: false, fins: 0, wings: false,
      hue: 0.07, sat: 0.45, light: 0.42, bellyLight: 0.68, diet: "carnivore", aggression: 0.75, speed: 0.6,
      kingdom: "animal", headShape: "triangular", eyeStyle: "laterais", mouthStyle: "focinho",
      noseStyle: "discreto", earStyle: "barbatanas", tailStyle: "segmentada", footStyle: "garras", skinStyle: "lisa",
    }),
  },
  {
    name: "Tricerátopo", hint: "Gola óssea, chifres e quadril alto",
    apply: () => ({
      habitat: "land", posture: "horizontal", legs: 4, legLen: 0.7, legThickness: 1.5, arms: 0, boneOffsets: defaultBoneOffsets(),
      armLen: 0.55, spineSegments: 7, spineCurve: 0,
      spineOffsets: [0.3, 0.28, 0.15, 0.05, -0.05, -0.1, -0.05],
      bodyLen: 2.2, bodyWid: 1.3, bodyHgt: 1.1, size: 2.6, neckLen: 0.15, headSize: 0.85,
      snoutLen: 0.3, tailLen: 0.8, tailSegments: 4, dorsalPlates: 0, spikes: 0, sailHeight: 0,
      horns: 2, crest: "frill", tusks: false, tailClub: false, fins: 0, wings: false,
      hue: 0.28, sat: 0.3, light: 0.45, bellyLight: 0.7, diet: "herbivore", aggression: 0.35, speed: 0.5,
      kingdom: "animal", headShape: "triangular", eyeStyle: "laterais", mouthStyle: "bico",
      noseStyle: "chifre-nasal", earStyle: "redondas", tailStyle: "fina", footStyle: "pes-chatos", skinStyle: "couraca",
    }),
  },
  {
    name: "Anquilossauro", hint: "Couraça, coluna caída e maça na cauda",
    apply: () => ({
      habitat: "land", posture: "horizontal", legs: 4, legLen: 0.45, legThickness: 1.7, arms: 0, boneOffsets: defaultBoneOffsets(),
      armLen: 0.55, spineSegments: 7, spineCurve: -0.1,
      spineOffsets: [-0.05, -0.2, -0.35, -0.4, -0.35, -0.2, -0.1],
      bodyLen: 2.0, bodyWid: 1.45, bodyHgt: 0.8, size: 2.4, neckLen: 0.1, headSize: 0.6,
      snoutLen: 0.35, tailLen: 1.6, tailSegments: 6, dorsalPlates: 5, spikes: 4, sailHeight: 0,
      horns: 0, crest: "none", tusks: false, tailClub: true, fins: 0, wings: false,
      hue: 0.1, sat: 0.35, light: 0.38, bellyLight: 0.6, diet: "herbivore", aggression: 0.3, speed: 0.35,
      kingdom: "animal", headShape: "achatada", eyeStyle: "pequenos", mouthStyle: "boca-larga",
      noseStyle: "narinas-grandes", earStyle: "redondas", tailStyle: "grossa", footStyle: "pes-chatos", skinStyle: "couraca",
    }),
  },
  {
    name: "Corcunda", hint: "Quadrúpede de coluna bem arqueada no meio",
    apply: () => ({
      habitat: "land", posture: "horizontal", legs: 4, legLen: 0.8, legThickness: 1.3, arms: 0, boneOffsets: defaultBoneOffsets(),
      spineSegments: 9, spineCurve: 0.3,
      spineOffsets: [-0.15, 0.1, 0.45, 0.75, 0.85, 0.7, 0.4, 0.1, -0.1],
      bodyLen: 2.1, bodyWid: 0.85, bodyHgt: 1.0, size: 2.0, neckLen: 0.5, headSize: 0.55,
      snoutLen: 0.5, tailLen: 1.0, tailSegments: 5, dorsalPlates: 0, spikes: 0, sailHeight: 0,
      horns: 0, crest: "none", tusks: false, tailClub: false, fins: 0, wings: false,
      hue: 0.08, sat: 0.5, light: 0.45, bellyLight: 0.7, diet: "herbivore", aggression: 0.2, speed: 0.65,
      kingdom: "animal", headShape: "alongada", eyeStyle: "laterais", mouthStyle: "focinho",
      noseStyle: "narinas-grandes", earStyle: "longas", tailStyle: "fofa", footStyle: "cascos", skinStyle: "peluda",
    }),
  },
  {
    name: "Inseto", hint: "6 patas, antenas, olhos compostos, carapaça e asas translúcidas",
    apply: () => ({
      habitat: "air", posture: "horizontal", legs: 6, legLen: 0.55, legThickness: 0.8, arms: 0, boneOffsets: defaultBoneOffsets(),
      bodyLen: 1.5, bodyWid: 0.75, bodyHgt: 0.8, size: 0.9, neckLen: 0.08, headSize: 0.62, snoutLen: 0.25,
      tailLen: 0.9, tailSegments: 6, dorsalPlates: 0, spikes: 0, sailHeight: 0, horns: 0, crest: "none",
      tusks: false, tailClub: false, fins: 0, wings: true, hue: 0.32, sat: 0.65, light: 0.4, bellyLight: 0.6,
      diet: "herbivore", aggression: 0.25, speed: 0.85, kingdom: "animal", headShape: "cabeca-inseto",
      eyeStyle: "compostos", mouthStyle: "mandibulas-inseto", noseStyle: "discreto", earStyle: "antenas-pluma",
      tailStyle: "segmentada", footStyle: "patas-inseto", skinStyle: "carapaca-inseto",
    }),
  },
  {
    name: "Aranha", hint: "8 patas, oito olhos, quelíceras e abdômen com fiandeiras",
    apply: () => ({
      habitat: "land", posture: "horizontal", legs: 8, legLen: 1.05, legThickness: 0.75, arms: 0, boneOffsets: defaultBoneOffsets(),
      bodyLen: 1.4, bodyWid: 0.95, bodyHgt: 0.85, size: 1.1, neckLen: 0.02, headSize: 0.6, snoutLen: 0.2,
      tailLen: 1.0, tailSegments: 4, dorsalPlates: 0, spikes: 0, sailHeight: 0, horns: 0, crest: "none",
      tusks: false, tailClub: false, fins: 0, wings: false, hue: 0.75, sat: 0.45, light: 0.32, bellyLight: 0.55,
      diet: "carnivore", aggression: 0.7, speed: 0.8, kingdom: "animal", headShape: "cabeca-aracnideo",
      eyeStyle: "olhos-aranha", mouthStyle: "queliceras", noseStyle: "discreto", earStyle: "nenhumas",
      tailStyle: "abdomen-aracnideo", footStyle: "patas-aranha", skinStyle: "pele-anelada",
    }),
  },
  {
    name: "Escorpião", hint: "Quelíceras, carapaça e ferrão erguido sobre as costas",
    apply: () => ({
      habitat: "land", posture: "horizontal", legs: 8, legLen: 0.6, legThickness: 0.9, arms: 0, boneOffsets: defaultBoneOffsets(),
      bodyLen: 1.8, bodyWid: 0.9, bodyHgt: 0.65, size: 1.2, neckLen: 0.02, headSize: 0.5, snoutLen: 0.2,
      tailLen: 1.6, tailSegments: 7, dorsalPlates: 0, spikes: 0, sailHeight: 0, horns: 0, crest: "none",
      tusks: false, tailClub: false, fins: 0, wings: false, hue: 0.09, sat: 0.55, light: 0.36, bellyLight: 0.58,
      diet: "carnivore", aggression: 0.8, speed: 0.6, kingdom: "animal", headShape: "cabeca-aracnideo",
      eyeStyle: "ocelos", mouthStyle: "queliceras", noseStyle: "discreto", earStyle: "nenhumas",
      tailStyle: "ferrao-escorpiao", footStyle: "patas-aranha", skinStyle: "carapaca-inseto",
    }),
  },
  {
    name: "Mamífero", hint: "Pelo longo, orelhas com tufo, focinho úmido e cauda anelada",
    apply: () => ({
      habitat: "land", posture: "horizontal", legs: 4, legLen: 0.75, legThickness: 1.25, arms: 0, boneOffsets: defaultBoneOffsets(),
      bodyLen: 1.9, bodyWid: 0.9, bodyHgt: 0.95, size: 1.7, neckLen: 0.35, headSize: 0.62, snoutLen: 0.6,
      tailLen: 1.5, tailSegments: 6, dorsalPlates: 0, spikes: 0, sailHeight: 0, horns: 0, crest: "none",
      tusks: false, tailClub: false, fins: 0, wings: false, hue: 0.07, sat: 0.45, light: 0.42, bellyLight: 0.7,
      diet: "omnivore", aggression: 0.4, speed: 0.85, kingdom: "animal", headShape: "alongada",
      eyeStyle: "olhos-anel", mouthStyle: "focinho", noseStyle: "focinho-umido", earStyle: "orelhas-tufo",
      tailStyle: "cauda-anelada", footStyle: "patas", skinStyle: "pelo-longo",
    }),
  },
  {
    name: "Réptil", hint: "Placas, língua bifurcada, pupila horizontal e patas com ventosa",
    apply: () => ({
      habitat: "land", posture: "horizontal", legs: 4, legLen: 0.5, legThickness: 1.1, arms: 0, boneOffsets: defaultBoneOffsets(),
      bodyLen: 2.2, bodyWid: 0.85, bodyHgt: 0.7, size: 1.6, neckLen: 0.25, headSize: 0.58, snoutLen: 0.65,
      tailLen: 2.0, tailSegments: 8, dorsalPlates: 0, spikes: 3, sailHeight: 0, horns: 0, crest: "crest",
      tusks: false, tailClub: false, fins: 0, wings: false, hue: 0.3, sat: 0.5, light: 0.4, bellyLight: 0.66,
      diet: "carnivore", aggression: 0.65, speed: 0.75, kingdom: "animal", headShape: "triangular",
      eyeStyle: "pupila-horizontal", mouthStyle: "lingua-bifurcada", noseStyle: "placa-nasal", earStyle: "nenhumas",
      tailStyle: "cauda-anelada", footStyle: "patas-ventosa", skinStyle: "placas-reptil",
    }),
  },
  {
    name: "Ave", hint: "Bico curvo, penas, patas de ave e cauda em leque",
    apply: () => ({
      habitat: "air", posture: "horizontal", legs: 2, legLen: 0.55, legThickness: 0.85, arms: 0, boneOffsets: defaultBoneOffsets(),
      bodyLen: 1.6, bodyWid: 0.8, bodyHgt: 0.9, size: 1.2, neckLen: 0.45, headSize: 0.55, snoutLen: 0.35,
      tailLen: 1.1, tailSegments: 4, dorsalPlates: 0, spikes: 0, sailHeight: 0, horns: 0, crest: "crest",
      tusks: false, tailClub: false, fins: 0, wings: true, hue: 0.55, sat: 0.7, light: 0.48, bellyLight: 0.78,
      diet: "omnivore", aggression: 0.35, speed: 1.0, kingdom: "animal", headShape: "cabeca-ave",
      eyeStyle: "grandes", mouthStyle: "bico-curvo", noseStyle: "narinas-tubo", earStyle: "penas-ouvido",
      tailStyle: "cauda-penas-leque", footStyle: "patas-ave", skinStyle: "penas",
    }),
  },
  {
    name: "Peixe", hint: "Guelras, escamas, boca sugadora e nadadeira caudal bifurcada",
    apply: () => ({
      habitat: "water", posture: "horizontal", legs: 0, legLen: 0.3, legThickness: 1, arms: 0, boneOffsets: defaultBoneOffsets(),
      bodyLen: 2.1, bodyWid: 0.65, bodyHgt: 1.0, size: 1.4, neckLen: 0.05, headSize: 0.6, snoutLen: 0.4,
      tailLen: 1.4, tailSegments: 5, dorsalPlates: 0, spikes: 0, sailHeight: 0, horns: 0, crest: "none",
      tusks: false, tailClub: false, fins: 4, wings: false, hue: 0.52, sat: 0.65, light: 0.45, bellyLight: 0.75,
      diet: "omnivore", aggression: 0.4, speed: 0.9, kingdom: "animal", headShape: "cabeca-peixe",
      eyeStyle: "olhos-anel", mouthStyle: "boca-sugadora", noseStyle: "narinas-tubo", earStyle: "guelras",
      tailStyle: "nadadeira-vertical", footStyle: "patas", skinStyle: "escamas-peixe",
    }),
  },
];

const PLANT_PRESETS: { name: string; hint: string; apply: () => Partial<Genome> }[] = [
  { name: "Palmeira", hint: "Tronco fino e torto, copa de palmeira e frutos", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 2.4, bodyWid: 0.9, bodyHgt: 0.7, size: 2.2, spineCurve: 0.35, trunkStyle: "torto", canopyStyle: "palmeira", leafStyle: "lanceta", fruitStyle: "frutos", rootStyle: "expostas", hue: 0.33, sat: 0.6, light: 0.42, coldResist: 0.15 }) },
  { name: "Pinheiro", hint: "Copa cônica, folhas em agulha e pinhas", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 2.0, bodyWid: 0.8, bodyHgt: 1.1, size: 2.4, spineCurve: 0, trunkStyle: "reto", canopyStyle: "conica", leafStyle: "agulhas", fruitStyle: "pinhas", rootStyle: "normais", hue: 0.38, sat: 0.45, light: 0.32, coldResist: 0.9 }) },
  { name: "Baobá", hint: "Tronco grosso gigante e copa guarda-chuva", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.5, bodyWid: 1.4, bodyHgt: 0.8, size: 3.2, spineCurve: 0, trunkStyle: "grosso", canopyStyle: "guarda-chuva", leafStyle: "redondas", fruitStyle: "frutos", rootStyle: "tabulares", hue: 0.27, sat: 0.5, light: 0.4, coldResist: 0.25 }) },
  { name: "Salgueiro", hint: "Copa pendente e raízes aéreas", apply: () => ({ kingdom: "planta", habitat: "amphibious", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.8, bodyWid: 1.1, bodyHgt: 0.9, size: 2.0, spineCurve: -0.2, trunkStyle: "ramificado", canopyStyle: "pendente", leafStyle: "lanceta", fruitStyle: "flores", rootStyle: "aereas", hue: 0.3, sat: 0.55, light: 0.45, coldResist: 0.45 }) },
  { name: "Árvore-cogumelo", hint: "Copa de cogumelo com esporos", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.6, bodyWid: 1.2, bodyHgt: 0.8, size: 2.1, spineCurve: 0.1, trunkStyle: "oco", canopyStyle: "cogumelo", leafStyle: "redondas", fruitStyle: "esporos", rootStyle: "expostas", hue: 0.75, sat: 0.55, light: 0.45, coldResist: 0.4 }) },
  { name: "Alga gigante", hint: "Planta aquática em espiral", apply: () => ({ kingdom: "planta", habitat: "water", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 2.6, bodyWid: 0.7, bodyHgt: 1.2, size: 2.3, spineCurve: 0.2, trunkStyle: "fino", canopyStyle: "espiral", leafStyle: "largas", fruitStyle: "esporos", rootStyle: "expostas", hue: 0.45, sat: 0.6, light: 0.42, coldResist: 0.5 }) },
  { name: "Arbusto", hint: "Vários caules baixos, copa redonda e bagas", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.1, bodyWid: 1.25, bodyHgt: 0.9, size: 1.5, spineCurve: 0, trunkStyle: "caule-arbusto", canopyStyle: "copa-arbusto", leafStyle: "folhas-coracao", fruitStyle: "bagas", rootStyle: "raizes-arbusto", hue: 0.31, sat: 0.6, light: 0.42, coldResist: 0.5 }) },
  { name: "Coral ramificado", hint: "Galhos de coral com pólipos, só na água", apply: () => ({ kingdom: "planta", habitat: "water", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.7, bodyWid: 1.1, bodyHgt: 1.0, size: 1.9, spineCurve: 0, trunkStyle: "tronco-coral", canopyStyle: "ramos-coral", leafStyle: "folhas-coral", fruitStyle: "polipos-coral", rootStyle: "base-coral", hue: 0.96, sat: 0.75, light: 0.52, coldResist: 0.2 }) },
  { name: "Leque de coral", hint: "Rede achatada de coral em leque, só na água", apply: () => ({ kingdom: "planta", habitat: "water", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.9, bodyWid: 1.3, bodyHgt: 1.0, size: 2.0, spineCurve: 0, trunkStyle: "tronco-coral", canopyStyle: "leque-coral", leafStyle: "folhas-coral", fruitStyle: "polipos-coral", rootStyle: "base-coral", hue: 0.82, sat: 0.7, light: 0.5, coldResist: 0.2 }) },
  { name: "Alga de lâminas", hint: "Fitas largas ondulando, fixadas no fundo", apply: () => ({ kingdom: "planta", habitat: "water", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 2.3, bodyWid: 0.9, bodyHgt: 1.1, size: 2.0, spineCurve: 0.1, trunkStyle: "caule-alga", canopyStyle: "laminas-alga", leafStyle: "laminas-onduladas", fruitStyle: "esporos-pendentes", rootStyle: "fixador-alga", hue: 0.4, sat: 0.65, light: 0.4, coldResist: 0.45 }) },
  { name: "Kelp", hint: "Caule longo com lâminas e boias", apply: () => ({ kingdom: "planta", habitat: "water", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 2.7, bodyWid: 0.9, bodyHgt: 1.2, size: 2.4, spineCurve: 0.15, trunkStyle: "caule-alga", canopyStyle: "copa-kelp", leafStyle: "folhas-fita", fruitStyle: "esporos-pendentes", rootStyle: "fixador-alga", hue: 0.28, sat: 0.6, light: 0.38, coldResist: 0.6 }) },
  { name: "Cacto", hint: "Coluna verde com braços, espinhos e flor no topo", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 2.0, bodyWid: 0.9, bodyHgt: 0.9, size: 2.0, spineCurve: 0, trunkStyle: "tronco-cacto", canopyStyle: "copa-cacto", leafStyle: "espinhos-cacto", fruitStyle: "flores", rootStyle: "raizes-cacto", hue: 0.36, sat: 0.55, light: 0.4, coldResist: 0.1 }) },
  { name: "Samambaia", hint: "Frondes arqueadas saindo de um caule curto", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.3, bodyWid: 1.3, bodyHgt: 0.8, size: 1.7, spineCurve: 0, trunkStyle: "caule-samambaia", canopyStyle: "copa-samambaia", leafStyle: "folhas-samambaia", fruitStyle: "esporos", rootStyle: "rizoma", hue: 0.34, sat: 0.65, light: 0.42, coldResist: 0.45 }) },
  { name: "Planta carnívora", hint: "Jarros com tampa que prendem insetos", apply: () => ({ kingdom: "planta", habitat: "amphibious", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.5, bodyWid: 1.1, bodyHgt: 0.9, size: 1.6, spineCurve: 0, trunkStyle: "caule-carnivora", canopyStyle: "copa-carnivora", leafStyle: "folhas-carnivoras", fruitStyle: "flores-trombeta", rootStyle: "raizes-tuberosas", hue: 0.92, sat: 0.6, light: 0.45, coldResist: 0.3 }) },
  { name: "Musgo e cogumelos", hint: "Tronco coberto de musgo com cogumelos", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.6, bodyWid: 1.15, bodyHgt: 0.8, size: 1.8, spineCurve: -0.1, trunkStyle: "tronco-musgo", canopyStyle: "copa-musgo", leafStyle: "folhas-musgo", fruitStyle: "cogumelos", rootStyle: "tapete-musgo", hue: 0.33, sat: 0.6, light: 0.4, coldResist: 0.55 }) },
  { name: "Cipó", hint: "Cipó rasteiro com folhas em coração e vagens", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 1.4, bodyWid: 1.4, bodyHgt: 0.7, size: 1.8, spineCurve: 0.2, trunkStyle: "cipo-rasteiro", canopyStyle: "copa-cipo", leafStyle: "folhas-coracao", fruitStyle: "vagens", rootStyle: "raizes-rasteiras", hue: 0.3, sat: 0.62, light: 0.44, coldResist: 0.35 }) },
  { name: "Bambu", hint: "Colmos segmentados com folhas em fita", apply: () => ({ kingdom: "planta", habitat: "land", diet: "photosynth", legs: 0, fins: 0, wings: false, arms: 0, bodyLen: 2.7, bodyWid: 0.85, bodyHgt: 0.9, size: 2.1, spineCurve: 0.05, trunkStyle: "caule-bambu", canopyStyle: "pendente", leafStyle: "folhas-fita", fruitStyle: "sementes-aladas", rootStyle: "rizoma", hue: 0.29, sat: 0.55, light: 0.45, coldResist: 0.4 }) },
];

// Spine shape presets: offset patterns over t = 0 (quadril) .. 1 (ombros).
const SPINE_SHAPES: { name: string; hint: string; fn: (t: number) => number }[] = [
  { name: "Reta", hint: "Coluna nivelada", fn: () => 0 },
  { name: "Arqueada", hint: "Costas subindo no meio", fn: (t) => Math.sin(t * Math.PI) * 0.55 },
  { name: "Corcunda", hint: "Corcova alta no meio das costas", fn: (t) => Math.sin(t * Math.PI) ** 2 * 0.9 - 0.1 },
  { name: "Caída", hint: "Coluna afundando no meio", fn: (t) => -Math.sin(t * Math.PI) * 0.6 },
  { name: "Ondulada", hint: "Curva em S, vértebra a vértebra", fn: (t) => Math.sin(t * Math.PI * 2) * 0.55 },
  { name: "Ombros altos", hint: "Sobe do quadril até a cabeça", fn: (t) => -0.2 + t * 0.45 },
  { name: "Quadril alto", hint: "Desce do quadril até os ombros", fn: (t) => 0.4 - t * 0.75 },
  { name: "Inclinada (terópode)", hint: "Coluna levantada: anda sobre as pernas traseiras", fn: (t) => -0.3 + t * 0.75 },
  { name: "Erguida (bípede)", hint: "Coluna toda levantada: bípede ereto, pernas da frente viram braços", fn: (t) => -0.55 + t * 1.35 },
  { name: "Passando da vertical", hint: "Levantada além do bípede: corpo inclinado para trás — não tem teto", fn: (t) => -0.9 + t * 2.6 },
];

// ---------------------------------------------------------------- pieces

function Glyph({ kind, color }: { kind: string; color?: string }) {
  const c = color ?? "#e8dcc0";
  const common = { fill: "none", stroke: c, strokeWidth: 2.4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const paths: Record<string, ReactNode> = {
    head: <><ellipse cx="20" cy="20" rx="11" ry="9" fill={c} opacity="0.85" /><circle cx="24" cy="17" r="2" fill="#101a2e" /></>,
    eye: <><ellipse cx="20" cy="20" rx="13" ry="8" {...common} /><circle cx="20" cy="20" r="4.5" fill={c} /></>,
    mouth: <><path d="M8 16 Q20 30 32 16" {...common} /><path d="M13 21 l2 5 M20 24 l0 5 M27 21 l-2 5" {...common} /></>,
    beak: <path d="M10 14 L34 20 L10 27 Q15 20 10 14Z" fill={c} opacity="0.9" />,
    nose: <><circle cx="15" cy="22" r="3.4" fill={c} /><circle cx="25" cy="22" r="3.4" fill={c} /><path d="M20 8 v7" {...common} /></>,
    ear: <><path d="M14 30 Q8 12 18 7 Q27 12 24 28" fill={c} opacity="0.85" /><path d="M17 25 Q15 15 19 12" {...common} stroke="#101a2e" /></>,
    horn: <path d="M20 34 Q14 16 26 5 Q24 20 27 34Z" fill={c} />,
    crest: <path d="M8 32 Q10 10 22 6 Q20 18 30 12 Q26 26 32 32Z" fill={c} opacity="0.9" />,
    plate: <><path d="M6 32 L12 12 L17 32 M16 32 L22 7 L27 32 M26 32 L31 15 L35 32" fill={c} opacity="0.9" /></>,
    sail: <><path d="M5 33 Q20 2 35 33Z" fill={c} opacity="0.55" /><path d="M12 33 V19 M20 33 V11 M28 33 V19" {...common} /></>,
    spike: <path d="M7 33 L12 17 L16 33 M16 33 L21 10 L25 33 M25 33 L30 18 L34 33" fill={c} />,
    tail: <path d="M7 12 Q28 14 26 28 Q25 35 33 34" {...common} strokeWidth={4} />,
    leg: <><path d="M16 5 v14 l-4 12 M25 5 v14 l5 12" {...common} strokeWidth={4} /><path d="M7 34 h10 M25 34 h10" {...common} /></>,
    arm: <><path d="M13 6 Q12 20 19 26" {...common} strokeWidth={4} /><path d="M19 26 l-4 6 M19 26 l1 7 M19 26 l6 4" {...common} /></>,
    wing: <path d="M6 30 Q8 8 34 6 Q26 14 32 18 Q22 20 24 27 Q14 24 6 30Z" fill={c} opacity="0.8" />,
    fin: <path d="M8 32 Q6 12 30 7 Q24 20 33 30 Q20 27 8 32Z" fill={c} opacity="0.85" />,
    foot: <><ellipse cx="20" cy="27" rx="9" ry="6" fill={c} opacity="0.85" /><circle cx="11" cy="16" r="3.4" fill={c} /><circle cx="20" cy="13" r="3.6" fill={c} /><circle cx="29" cy="16" r="3.4" fill={c} /></>,
    skin: <><path d="M6 14 q7-7 14 0 q7 7 14 0 M6 25 q7-7 14 0 q7 7 14 0" {...common} /></>,
    spine: <><path d="M5 26 Q20 8 35 24" {...common} /><circle cx="9" cy="21" r="3" fill="#38bdf8" /><circle cx="20" cy="15" r="3" fill="#38bdf8" /><circle cx="31" cy="20" r="3" fill="#38bdf8" /></>,
    vertebra: <><circle cx="20" cy="20" r="8" fill={c} /><path d="M20 12 V5 M14 27 l-5 6 M26 27 l5 6" {...common} /></>,
    postureH: <><path d="M6 16 H30 M12 16 v13 M26 16 v13 M30 16 l5-5" {...common} strokeWidth={3.4} /></>,
    postureT: <><path d="M8 30 L28 13 M28 13 l6-3 M15 24 l-2 9 M20 20 l3 12" {...common} strokeWidth={3.4} /></>,
    postureB: <><path d="M18 33 V10 M18 10 l7-3 M18 33 l-6 1 M18 33 l7 1 M18 18 l8 5" {...common} strokeWidth={3.4} /></>,
    tree: <><path d="M20 36 V20" {...common} strokeWidth={4} /><circle cx="20" cy="13" r="9" fill={c} opacity="0.85" /></>,
    leaf: <path d="M33 7 Q12 9 8 30 Q29 29 33 7Z M10 30 Q20 18 31 9" fill={c} opacity="0.75" stroke={c} />,
    fruit: <><circle cx="15" cy="24" r="7" fill={c} /><circle cx="27" cy="27" r="5.5" fill={c} opacity="0.75" /><path d="M15 17 Q16 9 24 7" {...common} /></>,
    root: <><path d="M20 5 v10 M20 15 Q12 20 8 32 M20 15 v17 M20 15 Q28 20 32 32" {...common} strokeWidth={3.2} /></>,
    body: <ellipse cx="20" cy="21" rx="14" ry="9" fill={c} opacity="0.85" />,
    none: <><circle cx="20" cy="20" r="11" {...common} /><path d="M12 28 L28 12" {...common} /></>,
    color: <circle cx="20" cy="20" r="12" fill={c} />,
    brain: <><path d="M14 32 V14 a7 7 0 0 1 12-4 a7 7 0 0 1 6 8 a7 7 0 0 1-4 9 v5Z" fill={c} opacity="0.85" /><path d="M20 12 v18 M14 20 q6-3 10 1" {...common} stroke="#101a2e" /></>,
    route: <><circle cx="10" cy="31" r="4" fill={c} /><circle cx="30" cy="10" r="4" fill={c} /><path d="M13 28 Q26 26 20 19 Q15 13 27 11" {...common} strokeDasharray="3 3" /></>,
    glowDots: <><ellipse cx="20" cy="21" rx="13" ry="8" fill="none" stroke={c} strokeWidth="2" opacity="0.45" /><circle cx="11" cy="18" r="2.6" fill={c} /><circle cx="18" cy="23" r="2.6" fill={c} /><circle cx="25" cy="17" r="2.6" fill={c} /><circle cx="30" cy="23" r="2.2" fill={c} /></>,
    glowBands: <><path d="M12 8 v24 M20 6 v28 M28 8 v24" {...common} strokeWidth={3.4} /><circle cx="12" cy="20" r="2.4" fill={c} /><circle cx="20" cy="20" r="2.4" fill={c} /><circle cx="28" cy="20" r="2.4" fill={c} /></>,
    lantern: <><path d="M8 8 Q20 2 32 8 M13 7 v8 M27 7 v8" {...common} /><circle cx="13" cy="21" r="5" fill={c} /><circle cx="27" cy="21" r="5" fill={c} opacity="0.75" /><circle cx="13" cy="21" r="9" fill="none" stroke={c} opacity="0.35" /><circle cx="27" cy="21" r="9" fill="none" stroke={c} opacity="0.25" /></>,
    glowAntenna: <><path d="M15 34 Q12 20 8 13 M25 34 Q28 20 32 13" {...common} strokeWidth={3} /><circle cx="8" cy="10" r="4" fill={c} /><circle cx="32" cy="10" r="4" fill={c} /><circle cx="8" cy="10" r="7.5" fill="none" stroke={c} opacity="0.35" /><circle cx="32" cy="10" r="7.5" fill="none" stroke={c} opacity="0.35" /></>,
    glowDorsal: <><path d="M5 29 Q20 22 35 29" {...common} strokeWidth={3} opacity="0.5" /><circle cx="10" cy="22" r="3" fill={c} /><circle cx="20" cy="16" r="3.8" fill={c} /><circle cx="30" cy="22" r="3" fill={c} /><path d="M10 25 v4 M20 20 v6 M30 25 v4" {...common} /></>,
    glowBelly: <><ellipse cx="20" cy="18" rx="13" ry="8" fill="none" stroke={c} strokeWidth="2" opacity="0.45" /><path d="M9 25 Q20 33 31 25" {...common} strokeWidth={4} /><circle cx="14" cy="27" r="2.2" fill={c} /><circle cx="20" cy="29" r="2.2" fill={c} /><circle cx="26" cy="27" r="2.2" fill={c} /></>,
    glowTail: <><path d="M7 12 Q28 13 27 25 Q26 33 33 32" {...common} strokeWidth={4} opacity="0.55" /><circle cx="17" cy="14" r="2.6" fill={c} /><circle cx="26" cy="21" r="2.6" fill={c} /><circle cx="32" cy="31" r="4.2" fill={c} /></>,
    glowFace: <><circle cx="20" cy="20" r="12" fill="none" stroke={c} strokeWidth="2" opacity="0.45" /><circle cx="20" cy="11" r="3.2" fill={c} /><circle cx="13" cy="22" r="2.6" fill={c} /><circle cx="27" cy="22" r="2.6" fill={c} /><circle cx="16" cy="17" r="1.8" fill={c} /><circle cx="24" cy="17" r="1.8" fill={c} /></>,
    heart: <path d="M20 34 C8 25 7 14 14 10 c4-2 6 1 6 3 0-2 2-5 6-3 7 4 6 15-6 24Z" fill={c} />,
    egg: <ellipse cx="20" cy="22" rx="9" ry="12" fill={c} opacity="0.9" />,
  };
  return (
    <svg viewBox="0 0 40 40" className="pointer-events-none h-9 w-9" aria-hidden>{paths[kind] ?? paths.body}</svg>
  );
}

interface TileProps {
  label: string;
  glyph: string;
  color?: string;
  selected?: boolean;
  disabled?: boolean;
  onApply: () => void;
  dragRef: React.RefObject<(() => void) | null>;
}

function PartTile({ label, glyph, color, selected, disabled, onApply, dragRef }: TileProps) {
  // Dragging a part onto the creature is a mouse gesture. On touch
  // screens a draggable tile fights the palette scroll and can swallow
  // the tap, so there the tile is tap-only.
  const canDrag = typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(pointer: fine)").matches;
  return (
    <button
      type="button"
      disabled={disabled}
      draggable={canDrag && !disabled}
      onDragStart={() => { dragRef.current = onApply; }}
      onClick={onApply}
      aria-pressed={!!selected}
      aria-label={`Colocar peça: ${label}`}
      className={`flex min-h-[68px] touch-manipulation flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-center transition ${
        selected
          ? "bg-[#2dd4bf] text-[#04241f] shadow-[0_0_0_2px_#7ef0dd]"
          : "bg-[#1c2a47] text-[#dbe6f7] active:bg-[#26365c]"
      } ${disabled ? "cursor-not-allowed opacity-35" : ""}`}
    >
      <Glyph kind={glyph} color={selected ? "#04241f" : color} />
      <span className="pointer-events-none text-[10px] font-medium leading-tight">{label}</span>
    </button>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="mb-4">
      <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-[#8fa3c8]">{title}</h3>
      {hint && <p className="mb-2 text-xs leading-relaxed text-[#8fa3c8]">{hint}</p>}
      {children}
    </div>
  );
}

function TileGrid({ children, cols = "grid-cols-4" }: { children: ReactNode; cols?: string }) {
  return <div className={`grid gap-1.5 ${cols}`}>{children}</div>;
}

function FineSlider({ label, value, min, max, step, onChange, disabled }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; disabled?: boolean;
}) {
  return (
    <div className={disabled ? "opacity-40" : undefined}>
      <label className="mb-0.5 block text-xs font-medium text-[#a9bcdf]">{label}</label>
      <input
        type="range" min={min} max={max} step={step} value={value} aria-label={label} disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#2dd4bf]"
      />
    </div>
  );
}

// Remove the front-to-back ramp from a sculpted spine, keeping its
// humps and dips: used by the posture shortcut tiles, so picking
// "Quadrúpede" really brings a spine-lifted biped back down on all
// fours instead of the sculpted ramp keeping it standing.
function flattenRamp(offsets: number[]): number[] {
  if (offsets.length < 2) return offsets;
  const first = offsets[0] ?? 0, last = offsets[offsets.length - 1] ?? 0;
  const mean = (first + last) / 2;
  return offsets.map((v, i) => {
    const ramp = first + (last - first) * (i / (offsets.length - 1));
    return v - (ramp - mean); // unclamped, like the spine itself
  });
}

// 2D side-view spine strip: drag the blue vertebra dots up/down. Same
// moulding as dragging the 3D handles on the stage, for small screens.
// NO ceiling: the strip rescales itself around whatever height the
// spine has reached, so a dot never hits the top edge and stops —
// drag, release, drag again and it keeps going up (or down).
function SpineStrip({ offsets, onChange }: { offsets: number[]; onChange: (o: number[]) => void }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ index: number; start: number[]; startY: number; unitsPerPx: number } | null>(null);
  const W = 320, H = 132, pad = 26, top = 12, bottom = H - 24;
  const lo = Math.min(-1, ...offsets), hi = Math.max(1, ...offsets);
  const rangePad = (hi - lo) * 0.18 + 0.08;
  const min = lo - rangePad, max = hi + rangePad;
  const x = (i: number) => pad + (offsets.length === 1 ? 0.5 : i / (offsets.length - 1)) * (W - pad * 2);
  const y = (v: number) => top + ((max - v) / (max - min)) * (bottom - top);
  const gridStep = max - min > 9 ? 5 : max - min > 4.5 ? 2 : 1;
  const gridLines: number[] = [];
  for (let v = Math.ceil(min / gridStep) * gridStep; v <= max; v += gridStep) gridLines.push(v);
  const move = (clientY: number) => {
    const drag = dragRef.current;
    if (!drag) return;
    const delta = (drag.startY - clientY) * drag.unitsPerPx;
    onChange(drag.start.map((v, i) => {
      const d = Math.abs(i - drag.index);
      const w = d === 0 ? 1 : d === 1 ? 0.55 : d === 2 ? 0.2 : 0;
      return v + delta * w; // no clamp: raising the spine has no limit
    }));
  };
  const front = offsets[offsets.length - 1] ?? 0;
  return (
    <div className="rounded-xl bg-[#0a1428] p-2">
      <svg
        ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none"
        role="img" aria-label="Coluna de lado: arraste as bolinhas azuis para moldar cada vértebra, sem limite para levantar"
        onPointerMove={(e) => move(contentY(e))}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        {gridLines.map((v) => (
          <g key={v}>
            <line x1={pad - 8} y1={y(v)} x2={W - pad + 8} y2={y(v)}
              stroke={v === 0 ? "#3d5480" : "#1c2a47"} strokeDasharray="4 4" />
            <text x={2} y={y(v) + 3} fill="#5f759c" fontSize="8">{v > 0 ? `+${v}` : v}</text>
          </g>
        ))}
        <polyline
          points={offsets.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
          fill="none" stroke="#e8dcc0" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" opacity="0.85"
        />
        {offsets.map((v, i) => (
          <g key={i}>
            <circle cx={x(i)} cy={y(v)} r="17" fill="transparent"
              onPointerDown={(e) => {
                (e.target as Element).setPointerCapture(e.pointerId);
                const rect = svgRef.current?.getBoundingClientRect();
                const plotPx = rect ? (viewRotation.rotated ? rect.width : rect.height) * ((bottom - top) / H) : bottom - top;
                dragRef.current = {
                  index: i, start: [...offsets], startY: contentY(e),
                  unitsPerPx: (max - min) / Math.max(1, plotPx),
                };
              }}
              style={{ cursor: "ns-resize" }}
            />
            <circle cx={x(i)} cy={y(v)} r="8" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="2" pointerEvents="none" />
          </g>
        ))}
        <text x={pad - 4} y={H - 6} fill="#8fa3c8" fontSize="10">quadril ↓</text>
        <text x={W - pad - 118} y={H - 6} fill="#8fa3c8" fontSize="10">ombros/cabeça ↑ = bípede</text>
      </svg>
      <p className="px-1 pb-1 text-[11px] text-[#8fa3c8]">
        Arraste cada bolinha para cima ou para baixo — ou arraste as vértebras direto no esqueleto 3D.
        Sem teto: a escala se ajusta conforme você levanta (frente da coluna em {front >= 0 ? "+" : ""}{front.toFixed(1)}),
        então dá para passar de bípede e continuar levantando. Levantar a frente (e baixar o quadril) ergue o corpo inteiro.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- editor

export function SpeciesEditor({ editor, setEditor, error, onSave, onCancel, allSpecies = [], families = [], world = null, onForceMigration, migrationStatus = null }: {
  editor: { speciesId: number | null; name: string; genome: Genome; familyId: number | null };
  setEditor: (e: { speciesId: number | null; name: string; genome: Genome; familyId: number | null }) => void;
  error?: string;
  onSave: () => void;
  onCancel: () => void;
  // Salva a espécie e força a migração dela na hora (categoria Rota).
  onForceMigration?: () => void;
  migrationStatus?: SpeciesMigrationStatus | null;
  allSpecies?: SpeciesData[]; // for the prey menu: real living species of this world
  families?: FamilyData[]; // the world's families: only same-family species cross
  world?: WorldData | null; // for the orbital route planner (outside the planet)
}) {
  const g = editor.genome;
  const plant = g.kingdom === "planta";
  const [category, setCategory] = useState<Category>("corpo");
  const [skeleton, setSkeleton] = useState(false);
  const [previewAge, setPreviewAge] = useState(1); // 1 adulto, 0 filhote
  const [previewAnim, setPreviewAnim] = useState<CreatureAnimKind | "auto">("auto");
  const [previewDark, setPreviewDark] = useState(false); // noite no palco, para ver a bioluminescência
  const [dietSearch, setDietSearch] = useState("");
  const [dietFocusId, setDietFocusId] = useState<number | null>(null);
  const [dietShowAll, setDietShowAll] = useState(false);
  const [routePlanner, setRoutePlanner] = useState<{ origin: RoutePoint; population: number | null } | null>(null);
  const dragApplyRef = useRef<(() => void) | null>(null);
  const set = (patch: Partial<Genome>) => setEditor({ ...editor, genome: applyEditorPatch(g, patch) });
  const offsets = normalizeSpineOffsets(g.spineOffsets, g.spineSegments);

  const pickCategory = (c: Category) => {
    setCategory(c);
    setSkeleton(c === "esqueleto" && !plant);
    // Opening Brilho turns the stage lights off: light organs are judged
    // in the dark, the way they will shine on the planet at night.
    if (c === "brilho") setPreviewDark(true);
  };

  const categories: { id: Category; label: string; icon: ReactNode }[] = plant
    ? [
        { id: "corpo", label: "Tronco", icon: <TreePine className="h-5 w-5" aria-hidden /> },
        { id: "cabeca", label: "Copa", icon: <Leaf className="h-5 w-5" aria-hidden /> },
        { id: "costas", label: "Frutos", icon: <Flower2 className="h-5 w-5" aria-hidden /> },
        { id: "pele", label: "Cor", icon: <Palette className="h-5 w-5" aria-hidden /> },
        { id: "brilho", label: "Brilho", icon: <Lightbulb className="h-5 w-5" aria-hidden /> },
        { id: "vida", label: "Vida", icon: <HeartPulse className="h-5 w-5" aria-hidden /> },
        { id: "rotina", label: "Rotina", icon: <Clock className="h-5 w-5" aria-hidden /> },
        { id: "jeito", label: "Jeito", icon: <Sparkles className="h-5 w-5" aria-hidden /> },
      ]
    : [
        { id: "corpo", label: "Corpo", icon: <PersonStanding className="h-5 w-5" aria-hidden /> },
        { id: "cabeca", label: "Cabeça", icon: <Eye className="h-5 w-5" aria-hidden /> },
        { id: "costas", label: "Costas", icon: <Shield className="h-5 w-5" aria-hidden /> },
        { id: "membros", label: "Membros", icon: <Footprints className="h-5 w-5" aria-hidden /> },
        { id: "esqueleto", label: "Esqueleto", icon: <Bone className="h-5 w-5" aria-hidden /> },
        { id: "pele", label: "Pele", icon: <Palette className="h-5 w-5" aria-hidden /> },
        { id: "brilho", label: "Brilho", icon: <Lightbulb className="h-5 w-5" aria-hidden /> },
        { id: "dieta", label: "Dieta", icon: <UtensilsCrossed className="h-5 w-5" aria-hidden /> },
        { id: "vida", label: "Vida", icon: <HeartPulse className="h-5 w-5" aria-hidden /> },
        { id: "rota", label: "Rota", icon: <Route className="h-5 w-5" aria-hidden /> },
        { id: "rotina", label: "Rotina", icon: <Clock className="h-5 w-5" aria-hidden /> },
        { id: "jeito", label: "Jeito", icon: <Sparkles className="h-5 w-5" aria-hidden /> },
      ];

  const tile = (label: string, glyph: string, selected: boolean, onApply: () => void, opts?: { disabled?: boolean; color?: string }) => (
    <PartTile key={label} label={label} glyph={glyph} selected={selected} disabled={opts?.disabled} color={opts?.color} onApply={onApply} dragRef={dragApplyRef} />
  );
  const assetTiles = <T extends string,>(list: { id: T; label: string }[], value: T, glyph: string, apply: (v: T) => void) =>
    list.map((a) => tile(a.label.replace(/^(Cabeça|Olhos|Orelhas|Cauda|Tronco|Caules|Caule|Copa|Folhas|Raízes|Pele|Antenas|Patas) /, ""), glyph, value === a.id, () => apply(a.id)));
  const countTiles = (counts: number[], value: number, glyph: string, unit: string, apply: (n: number) => void, disabled = false) =>
    counts.map((n) => tile(n === 0 ? `Sem ${unit}` : `${n} ${unit}`, n === 0 ? "none" : glyph, value === n, () => apply(n), { disabled }));

  // Attributes, Spore-style: derived from the body the player built.
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const attrs: { label: string; icon: ReactNode; value: number }[] = plant
    ? [
        { label: "Altura", icon: <TreePine className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.bodyLen / 3.2) },
        { label: "Copa", icon: <Leaf className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.bodyWid / 1.6) },
        { label: "Frutos", icon: <Flower2 className="h-3.5 w-3.5" aria-hidden />, value: g.fruitStyle === "nenhum" ? 0.1 : 0.85 },
        { label: "Frio", icon: <Snowflake className="h-3.5 w-3.5" aria-hidden />, value: g.coldResist },
        { label: "Bosque", icon: <Users className="h-3.5 w-3.5" aria-hidden />, value: g.social },
        { label: "Tamanho", icon: <Shield className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.size / 4) },
        { label: "Reprodução", icon: <HeartPulse className="h-3.5 w-3.5" aria-hidden />, value: g.life.fertility },
        { label: "Brilho", icon: <Lightbulb className="h-3.5 w-3.5" aria-hidden />, value: hasBioluminescence(g) ? normalizeBioluminescence(g.bioluminescence).intensity : 0 },
      ]
    : [
        { label: "Velocidade", icon: <Zap className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.speed / 1.4) },
        { label: "Ataque", icon: <Swords className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.aggression * 0.75 + (g.horns > 0 ? 0.12 : 0) + (g.tusks ? 0.12 : 0)) },
        { label: "Defesa", icon: <Shield className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.dorsalPlates / 14 + g.spikes / 16 + (g.skinStyle === "couraca" ? 0.35 : 0) + g.size / 14) },
        { label: "Furtividade", icon: <Moon className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.nightVision * 0.8 + (1 - g.aggression) * 0.2) },
        { label: "Social", icon: <Users className="h-3.5 w-3.5" aria-hidden />, value: g.social },
        { label: "Fofura", icon: <Smile className="h-3.5 w-3.5" aria-hidden />, value: clamp01((g.eyeStyle === "grandes" ? 0.4 : g.eyeStyle === "redondos" ? 0.25 : 0.1) + g.ears * 0.3 + Math.max(0, 0.3 - g.size * 0.06)) },
        { label: "Raciocínio", icon: <Brain className="h-3.5 w-3.5" aria-hidden />, value: clamp01(g.reasoning / 2) },
        { label: "Brilho", icon: <Lightbulb className="h-3.5 w-3.5" aria-hidden />, value: hasBioluminescence(g) ? normalizeBioluminescence(g.bioluminescence).intensity : 0 },
      ];

  const paletteBody = () => {
    if (category === "corpo") {
      return (
        <>
          <Section title="Modelos prontos" hint="Toque num modelo para montar a criatura inteira — depois troque as peças e molde o esqueleto do seu jeito.">
            <div className="grid grid-cols-2 gap-1.5">
              {(plant ? PLANT_PRESETS : PRESETS).map((preset) => (
                <button key={preset.name} type="button" onClick={() => set(preset.apply())}
                  aria-label={`Aplicar modelo ${preset.name}: ${preset.hint}`}
                  className="rounded-xl bg-[#1c2a47] px-3 py-2.5 text-left active:bg-[#26365c]">
                  <span className="block text-sm font-semibold">{preset.name}</span>
                  <span className="block text-[11px] leading-tight text-[#8fa3c8]">{preset.hint}</span>
                </button>
              ))}
            </div>
          </Section>
          <Section title={plant ? "Onde vive" : "Habitat"} hint={plant ? "Toque no ambiente e ela vai para lá: as peças que só existem em outro meio viram o equivalente dele (arbusto vira alga na água, coral vira árvore na terra)." : "O corpo acompanha o habitat: terrestre não tem nadadeira, aquático não tem perna, asa é de quem voa."}>
            <TileGrid cols={plant ? "grid-cols-3" : "grid-cols-4"}>
              {tile(plant ? "Terra (árvore)" : "Terra", "foot", g.habitat === "land", () => set({ habitat: "land" }))}
              {tile(plant ? "Água (alga/coral)" : "Água", "fin", g.habitat === "water", () => set({ habitat: "water" }))}
              {tile(plant ? "Margens" : "Anfíbio", "body", g.habitat === "amphibious", () => set({ habitat: "amphibious" }))}
              {!plant && tile("Ar (voador)", "wing", g.habitat === "air", () => set({ habitat: "air", wings: true }))}
            </TileGrid>
          </Section>
          {(g.habitat === "water" || g.habitat === "amphibious") && (
            <Section title="Nível de água" hint={plant
              ? "Onde ela cresce na água: rasa é a beirinha e o rio, média é o mar, profunda é o fundo escuro (pouca luz lá embaixo). No mapa 2D, espalhe ela sobre o nível dela."
              : "A divisão das águas: rasa é dos peixes de rio, média dos peixes de mar ou de rios fundos, profunda dos peixes abissais. Ele só vive e nada no nível dele — pinte esse nível no mapa 2D para ele ter onde morar."}>
              <TileGrid cols="grid-cols-3">
                {tile("Rasa (rio)", "fin", waterLevelOf(g) === "rasa", () => set({ waterLevel: "rasa" as WaterLevel, habitat: "water" }))}
                {tile("Média (mar)", "fin", waterLevelOf(g) === "media", () => set({ waterLevel: "media" as WaterLevel, habitat: "water" }))}
                {tile("Profunda (abissal)", "fin", waterLevelOf(g) === "profunda", () => set({ waterLevel: "profunda" as WaterLevel, habitat: "water" }))}
              </TileGrid>
            </Section>
          )}
          {plant && (
            <Section title="Peça: tronco">
              <TileGrid>{assetTiles(TRUNK_STYLES, g.trunkStyle, "tree", (v) => set({ trunkStyle: v }))}</TileGrid>
            </Section>
          )}
          <Section title="Ajuste fino do corpo">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label={`${plant ? "Altura do tronco" : "Comprimento"} ${g.bodyLen.toFixed(1)}`} value={g.bodyLen} min={0.5} max={3.2} step={0.1} onChange={(v) => set({ bodyLen: v })} />
              <FineSlider label={`${plant ? "Largura da copa" : "Largura"} ${g.bodyWid.toFixed(1)}`} value={g.bodyWid} min={0.3} max={1.6} step={0.1} onChange={(v) => set({ bodyWid: v })} />
              <FineSlider label={`${plant ? "Volume da copa" : "Altura do corpo"} ${g.bodyHgt.toFixed(1)}`} value={g.bodyHgt} min={0.3} max={1.6} step={0.1} onChange={(v) => set({ bodyHgt: v })} />
              <FineSlider label={`Tamanho geral ${g.size.toFixed(1)}`} value={g.size} min={0.15} max={4} step={0.1} onChange={(v) => set({ size: v })} />
            </div>
          </Section>
        </>
      );
    }
    if (category === "cabeca" && plant) {
      return (
        <>
          <Section title="Peça: copa"><TileGrid>{assetTiles(CANOPY_STYLES, g.canopyStyle, "tree", (v) => set({ canopyStyle: v }))}</TileGrid></Section>
          <Section title="Peça: folhas"><TileGrid>{assetTiles(LEAF_STYLES, g.leafStyle, "leaf", (v) => set({ leafStyle: v }))}</TileGrid></Section>
          <Section title="Ajuste fino">
            <FineSlider label={`Inclinação do tronco ${g.spineCurve > 0.08 ? "para um lado" : g.spineCurve < -0.08 ? "para o outro" : "reto"}`} value={g.spineCurve} min={-1} max={1} step={0.05} onChange={(v) => set({ spineCurve: v })} />
          </Section>
        </>
      );
    }
    if (category === "cabeca") {
      return (
        <>
          <Section title="Peça: formato da cabeça"><TileGrid>{assetTiles(HEAD_SHAPES, g.headShape, "head", (v) => set({ headShape: v }))}</TileGrid></Section>
          <Section title="Peça: olhos"><TileGrid>{assetTiles(EYE_STYLES, g.eyeStyle, "eye", (v) => set({ eyeStyle: v }))}</TileGrid></Section>
          <Section title="Peça: boca"><TileGrid>{assetTiles(MOUTH_STYLES, g.mouthStyle, "mouth", (v) => set({ mouthStyle: v }))}</TileGrid></Section>
          <Section title="Peça: nariz"><TileGrid>{assetTiles(NOSE_STYLES, g.noseStyle, "nose", (v) => set({ noseStyle: v }))}</TileGrid></Section>
          <Section title="Peça: orelhas"><TileGrid>{assetTiles(EAR_STYLES, g.earStyle, "ear", (v) => set({ earStyle: v }))}</TileGrid></Section>
          <Section title="Enfeites da cabeça">
            <TileGrid>
              {tile("Sem crista", "none", g.crest === "none", () => set({ crest: "none" }))}
              {tile("Crista pontuda", "crest", g.crest === "crest", () => set({ crest: "crest" }))}
              {tile("Gola óssea", "crest", g.crest === "frill", () => set({ crest: "frill" }))}
              {tile("Presas", "horn", g.tusks, () => set({ tusks: !g.tusks }))}
            </TileGrid>
          </Section>
          <Section title="Chifres"><TileGrid>{countTiles([0, 1, 2, 3], g.horns, "horn", "chifres", (n) => set({ horns: n }))}</TileGrid></Section>
          <Section title="Ajuste fino">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label={`Pescoço ${g.neckLen.toFixed(1)}`} value={g.neckLen} min={0} max={1.4} step={0.1} onChange={(v) => set({ neckLen: v })} />
              <FineSlider label={`Cabeça ${g.headSize.toFixed(1)}`} value={g.headSize} min={0.2} max={1.1} step={0.05} onChange={(v) => set({ headSize: v })} />
              <FineSlider label={`Focinho ${g.snoutLen.toFixed(1)}`} value={g.snoutLen} min={0} max={1.3} step={0.1} onChange={(v) => set({ snoutLen: v })} />
              <FineSlider label={`Orelhas ${g.ears.toFixed(1)}`} value={g.ears} min={0} max={1} step={0.1} onChange={(v) => set({ ears: v })} />
            </div>
          </Section>
        </>
      );
    }
    if (category === "costas" && plant) {
      return (
        <>
          <Section title="Peça: frutos e flores"><TileGrid>{assetTiles(FRUIT_STYLES, g.fruitStyle, "fruit", (v) => set({ fruitStyle: v }))}</TileGrid></Section>
          <Section title="Peça: raízes"><TileGrid>{assetTiles(ROOT_STYLES, g.rootStyle, "root", (v) => set({ rootStyle: v }))}</TileGrid></Section>
        </>
      );
    }
    if (category === "costas") {
      return (
        <>
          <Section title="Placas dorsais (Godzilla)"><TileGrid>{countTiles([0, 3, 5, 7, 10], g.dorsalPlates, "plate", "placas", (n) => set({ dorsalPlates: n }))}</TileGrid></Section>
          <Section title="Vela dorsal (espinossauro)">
            <TileGrid>
              {tile("Sem vela", "none", g.sailHeight <= 0.02, () => set({ sailHeight: 0 }))}
              {tile("Vela baixa", "sail", Math.abs(g.sailHeight - 0.4) < 0.1, () => set({ sailHeight: 0.4 }))}
              {tile("Vela alta", "sail", Math.abs(g.sailHeight - 0.7) < 0.1, () => set({ sailHeight: 0.7 }))}
              {tile("Vela gigante", "sail", g.sailHeight > 0.85, () => set({ sailHeight: 1 }))}
            </TileGrid>
          </Section>
          <Section title="Espinhas dorsais"><TileGrid>{countTiles([0, 3, 5, 8], g.spikes, "spike", "espinhas", (n) => set({ spikes: n }))}</TileGrid></Section>
          <Section title="Peça: formato da cauda"><TileGrid>{assetTiles(TAIL_STYLES, g.tailStyle, "tail", (v) => set({ tailStyle: v }))}</TileGrid></Section>
          <Section title="Ponta da cauda">
            <TileGrid>
              {tile("Maça óssea", "vertebra", g.tailClub, () => set({ tailClub: !g.tailClub }))}
            </TileGrid>
          </Section>
          <Section title="Ajuste fino">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label={`Cauda ${g.tailLen.toFixed(1)}`} value={g.tailLen} min={0} max={2.6} step={0.1} onChange={(v) => set({ tailLen: v })} />
              <FineSlider label={`Segmentos da cauda ${g.tailSegments}`} value={g.tailSegments} min={0} max={10} step={1} onChange={(v) => set({ tailSegments: Math.round(v) })} />
            </div>
          </Section>
        </>
      );
    }
    if (category === "membros") {
      const water = g.habitat === "water";
      const noArms = water || g.habitat === "air";
      return (
        <>
          <Section title="Pernas" hint={water ? "Quem vive só na água não tem pernas — nada com nadadeiras e cauda." : undefined}>
            <TileGrid>{countTiles([0, 2, 4, 6, 8], g.legs, "leg", "pernas", (n) => set({ legs: n }), water)}</TileGrid>
          </Section>
          <Section title="Braços" hint={noArms ? (water ? "Quem vive só na água nada com nadadeiras — sem braços." : "Em quem voa, os membros da frente são as asas.") : "Braços não andam: pendem dos ombros para agarrar, cavar e lutar."}>
            <TileGrid>
              {tile("Sem braços", "none", g.arms < 2, () => set({ arms: 0 }), { disabled: noArms })}
              {tile("Um par de braços", "arm", g.arms >= 2, () => set({ arms: 2 }), { disabled: noArms })}
              {tile("Bracinhos T-Rex", "arm", g.arms >= 2 && g.armLen < 0.4, () => set({ arms: 2, armLen: 0.28 }), { disabled: noArms })}
              {tile("Braços Godzilla", "arm", g.arms >= 2 && g.armLen > 0.75, () => set({ arms: 2, armLen: 0.85 }), { disabled: noArms })}
            </TileGrid>
          </Section>
          <Section title="Nadadeiras" hint={g.habitat === "land" || g.habitat === "air" ? "Nadadeira é só para quem vive na água (Água ou Anfíbio)." : undefined}>
            <TileGrid>{countTiles([0, 2, 4, 6], g.fins, "fin", "nadadeiras", (n) => set({ fins: n }), g.habitat === "land" || g.habitat === "air")}</TileGrid>
          </Section>
          <Section title="Asas">
            <TileGrid>
              {tile("Sem asas", "none", !g.wings, () => set({ wings: false, habitat: g.habitat === "air" ? "land" : g.habitat }))}
              {tile("Asas (voa)", "wing", g.wings, () => set({ wings: true, habitat: "air" }))}
            </TileGrid>
          </Section>
          <Section title="Peça: patas"><TileGrid>{assetTiles(FOOT_STYLES, g.footStyle, "foot", (v) => set({ footStyle: v }))}</TileGrid></Section>
          <Section title="Ajuste fino">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label={`Comprimento das pernas ${g.legLen.toFixed(1)}`} value={g.legLen} min={0.1} max={1.6} step={0.1} onChange={(v) => set({ legLen: v })} disabled={water} />
              <FineSlider label={`Grossura das pernas ${Math.round(g.legThickness * 100)}%`} value={g.legThickness} min={0.6} max={2.2} step={0.1} onChange={(v) => set({ legThickness: v })} disabled={water} />
              <FineSlider label={`Comprimento dos braços ${g.armLen.toFixed(2)}`} value={g.armLen} min={0.15} max={1.1} step={0.05} onChange={(v) => set({ armLen: v })} disabled={g.arms < 2} />
            </div>
          </Section>
        </>
      );
    }
    if (category === "esqueleto") {
      const noPosture = g.habitat === "water" || g.habitat === "air";
      return (
        <>
          <Section
            title="Esqueleto — molde a coluna"
            hint="O corpo ficou translúcido e dá para ver a coluna, as costelas e os ossos por dentro. Bolinhas azuis = vértebras: arraste sem limite para levantar — a frente da coluna sobe até virar terópode, depois bípede ereto com as pernas da frente virando braços, e continua passando da vertical se você seguir arrastando. Bolinhas verdes = o resto dos ossos, do mesmo jeito que a coluna: arraste o crânio, o pescoço, cada vértebra da cauda, quadril, joelho, tornozelo, ombro, cotovelo e pulso para MOVER aquela junta de lugar (para cima/baixo e para frente/trás), com a carne seguindo junto. Arrastar osso nenhum muda o tamanho de nada — tamanho é nos controles das outras categorias. As costelas vão junto com a vértebra delas."
          >
            <SpineStrip offsets={offsets} onChange={(o) => set({ spineOffsets: o })} />
          </Section>
          <Section title="Formas de coluna prontas">
            <TileGrid>
              {SPINE_SHAPES.map((shape) => tile(shape.name, "spine",
                offsets.every((v, i) => Math.abs(v - shape.fn(g.spineSegments === 1 ? 0 : i / (g.spineSegments - 1))) < 0.02),
                () => set({
                  spineOffsets: Array.from({ length: g.spineSegments }, (_, i) =>
                    shape.fn(g.spineSegments === 1 ? 0 : i / (g.spineSegments - 1))),
                })))}
              {tile("Endireitar", "none", offsets.every((v) => Math.abs(v) < 0.02), () => set({ spineOffsets: offsets.map(() => 0) }))}
            </TileGrid>
          </Section>
          <Section title="Ossos moldados" hint="Cada junta verde que você arrastou fica salva no genoma, igual à forma da coluna — e os descendentes herdam.">
            <TileGrid>
              {tile("Endireitar ossos", "none", movedBoneCount(g.boneOffsets) === 0,
                () => set({ boneOffsets: defaultBoneOffsets() }),
                { disabled: movedBoneCount(g.boneOffsets) === 0 })}
            </TileGrid>
          </Section>
          <Section title={`Vértebras da coluna: ${g.spineSegments}`} hint="Mais vértebras = coluna mais longa e flexível, com mais pontos para moldar. A forma que você esculpiu é mantida ao adicionar ou tirar vértebras.">
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Tirar uma vértebra" disabled={g.spineSegments <= 3}
                onClick={() => set({ spineSegments: g.spineSegments - 1, spineOffsets: normalizeSpineOffsets(offsets, g.spineSegments - 1) })}
                className="flex h-11 flex-1 items-center justify-center rounded-xl bg-[#1c2a47] text-lg font-bold disabled:opacity-35">− vértebra</button>
              <span className="flex items-center gap-1 text-sm font-semibold"><Bone className="h-4 w-4" aria-hidden /> {g.spineSegments}</span>
              <button type="button" aria-label="Adicionar uma vértebra" disabled={g.spineSegments >= 12}
                onClick={() => set({ spineSegments: g.spineSegments + 1, spineOffsets: normalizeSpineOffsets(offsets, g.spineSegments + 1) })}
                className="flex h-11 flex-1 items-center justify-center rounded-xl bg-[#1c2a47] text-lg font-bold disabled:opacity-35">+ vértebra</button>
            </div>
          </Section>
          <Section title="Postura do esqueleto" hint={noPosture ? "Postura ereta é só para quem anda em terra firme (Terra ou Anfíbio)." : "Atalho para levantar a coluna inteira — ou levante você mesmo arrastando as vértebras da frente para cima, que o corpo se ergue do mesmo jeito, aos poucos."}>
            <TileGrid>
              {tile("Quadrúpede", "postureH", effectivePosture(g) === "horizontal", () => set({ posture: "horizontal", spineOffsets: flattenRamp(offsets) }), { disabled: noPosture })}
              {tile("Terópode (T-Rex)", "postureT", effectivePosture(g) === "theropod", () => set({ posture: "theropod", legs: 2, spineOffsets: flattenRamp(offsets) }), { disabled: noPosture })}
              {tile("Bípede (Godzilla)", "postureB", effectivePosture(g) === "biped", () => set({ posture: "biped", legs: 2, spineOffsets: flattenRamp(offsets) }), { disabled: noPosture })}
            </TileGrid>
          </Section>
          <Section title="Ajuste fino do esqueleto">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label={`Curva geral ${g.spineCurve > 0.08 ? "arqueada" : g.spineCurve < -0.08 ? "caída" : "reta"}`} value={Math.max(-4, Math.min(4, g.spineCurve))} min={-4} max={4} step={0.05} onChange={(v) => set({ spineCurve: v })} />
              <FineSlider label={`Pescoço ${g.neckLen.toFixed(1)}`} value={g.neckLen} min={0} max={1.4} step={0.1} onChange={(v) => set({ neckLen: v })} />
              <FineSlider label={`Segmentos da cauda ${g.tailSegments}`} value={g.tailSegments} min={0} max={10} step={1} onChange={(v) => set({ tailSegments: Math.round(v) })} />
              <FineSlider label={`Grossura das pernas ${Math.round(g.legThickness * 100)}%`} value={g.legThickness} min={0.6} max={2.2} step={0.1} onChange={(v) => set({ legThickness: v })} />
            </div>
          </Section>
          <p className="rounded-xl bg-[#16213a] px-3 py-2.5 text-sm text-[#c6d2ea]">
            <strong className="text-[#e8edf7]">Este esqueleto:</strong>{" "}
            {effectivePosture(g) === "biped" ? `coluna ereta sobre as pernas traseiras${spineLiftTilt(g) > 0.68 && g.posture === "horizontal" ? " (levantada na escultura — as pernas da frente viraram braços)" : ""}` : effectivePosture(g) === "theropod" ? `coluna inclinada sobre as pernas traseiras, cauda de contrapeso${spineLiftTilt(g) > 0.32 && g.posture === "horizontal" ? " (levantada na escultura)" : ""}` : `${g.legs} pernas, costas horizontais`}
            {` · ${g.spineSegments} vértebras · ${spineShapeLabel(g)}`}
            {g.arms >= 2 ? ` · braços ${g.armLen < 0.4 ? "curtinhos" : "longos"}` : " · sem braços"}
            {movedBoneCount(g.boneOffsets) > 0 ? ` · ${movedBoneCount(g.boneOffsets)} juntas moldadas fora do lugar` : ""}.
          </p>
        </>
      );
    }
    if (category === "pele") {
      const swatches = [0, 0.05, 0.1, 0.16, 0.25, 0.33, 0.42, 0.52, 0.62, 0.75, 0.85, 0.95];
      return (
        <>
          <Section title={plant ? "Cor das folhas" : "Cor do corpo"}>
            <TileGrid>
              {swatches.map((hue) => tile(
                `Cor ${Math.round(hue * 360)}°`, "color", Math.abs(g.hue - hue) < 0.02,
                () => set({ hue }), { color: `hsl(${Math.round(hue * 360)} 65% 50%)` },
              ))}
            </TileGrid>
          </Section>
          {!plant && <Section title="Peça: pele"><TileGrid>{assetTiles(SKIN_STYLES, g.skinStyle, "skin", (v) => set({ skinStyle: v }))}</TileGrid></Section>}
          <Section title={plant ? "Padrão das folhas" : "Padrão da pele"}>
            <TileGrid>
              {tile("Liso", "body", g.pattern === "plain", () => set({ pattern: "plain" }))}
              {tile("Listras", "skin", g.pattern === "stripes", () => set({ pattern: "stripes" }))}
              {tile("Manchas", "fruit", g.pattern === "spots", () => set({ pattern: "spots" }))}
            </TileGrid>
          </Section>
          <Section title="Ajuste fino da cor">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label="Matiz" value={g.hue} min={0} max={1} step={0.02} onChange={(v) => set({ hue: v })} />
              <FineSlider label="Saturação" value={g.sat} min={0.1} max={1} step={0.05} onChange={(v) => set({ sat: v })} />
              <FineSlider label="Luminosidade" value={g.light} min={0.15} max={0.8} step={0.05} onChange={(v) => set({ light: v, bellyLight: Math.min(0.95, v + 0.25) })} />
            </div>
          </Section>
        </>
      );
    }

    if (category === "brilho") {
      // ESTRUTURAS BIOLUMINESCENTES: light organs that shine in the dark.
      // Style (where the light grows), colour, strength, how many, how
      // big, when they are on and what they are for — all saved in the
      // genome, inherited by descendants and hybrids, and visible on the
      // surface at night / in deep water. The stage goes dark here so
      // the player tunes the glow in the dark.
      const bio = normalizeBioluminescence(g.bioluminescence);
      const setBio = (patch: Partial<Bioluminescence>) => {
        setPreviewDark(true);
        set({ bioluminescence: { ...bio, ...patch } });
      };
      const glyphFor: Record<BioluminescenceStyle, string> = {
        nenhuma: "none", pontos: "glowDots", faixas: "glowBands", lanternas: "lantern",
        antenas: "glowAntenna", dorsal: "glowDorsal", barriga: "glowBelly",
        cauda: "glowTail", rosto: "glowFace",
      };
      const glowCss = `hsl(${Math.round(bio.hue * 360)} 92% 65%)`;
      const presets: { name: string; hint: string; bio: Bioluminescence }[] = plant
        ? [
            { name: "Árvore de lanternas", hint: "Lanterninhas penduradas nos galhos", bio: { style: "lanternas", hue: 0.11, intensity: 0.9, density: 0.7, size: 0.75, mode: "noite", purpose: "atrair" } },
            { name: "Flores da noite", hint: "Flores que acendem e piscam", bio: { style: "rosto", hue: 0.85, intensity: 0.85, density: 0.65, size: 0.8, mode: "piscante", purpose: "reproducao" } },
            { name: "Alga luminosa", hint: "Anéis azuis pulsando na água", bio: { style: "faixas", hue: 0.52, intensity: 0.95, density: 0.8, size: 0.65, mode: "pulsante", purpose: "comunicacao" } },
            { name: "Raízes de luz", hint: "O caminho aceso no chão da floresta", bio: { style: "cauda", hue: 0.42, intensity: 0.8, density: 0.75, size: 0.7, mode: "noite", purpose: "comunicacao" } },
          ]
        : [
            { name: "Vaga-lume", hint: "Ponta da cauda piscando para atrair parceiro", bio: { style: "cauda", hue: 0.16, intensity: 0.95, density: 0.45, size: 0.85, mode: "piscante", purpose: "reproducao" } },
            { name: "Peixe-lanterna", hint: "Lanterna de isca na frente da boca", bio: { style: "lanternas", hue: 0.52, intensity: 0.95, density: 0.6, size: 0.85, mode: "noite", purpose: "atrair" } },
            { name: "Água-viva", hint: "Faixas violetas pulsando devagar", bio: { style: "faixas", hue: 0.78, intensity: 0.85, density: 0.75, size: 0.7, mode: "pulsante", purpose: "camuflagem" } },
            { name: "Dragão luminoso", hint: "Costas acesas que disparam clarão na briga", bio: { style: "dorsal", hue: 0.45, intensity: 1, density: 0.8, size: 0.8, mode: "alarme", purpose: "defesa" } },
          ];
      return (
        <>
          <div className="mb-4 rounded-xl bg-[#0a1f2e] px-3 py-3">
            <p className="flex items-center gap-2 font-semibold text-[#a5f3fc]">
              <Lightbulb className="h-4 w-4" aria-hidden />
              {bio.style === "nenhuma"
                ? "Sem estruturas bioluminescentes"
                : bioluminescenceLabel(g)}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#8fb8c8]">
              {plant
                ? "O palco escureceu para você ver o brilho. Na superfície, a planta acende à noite e nas águas profundas, iluminando o redor dela."
                : "O palco escureceu para você ver o brilho. Na superfície, ele acende à noite, na zona fria e nas águas profundas — e filhotes nascem com os órgãos ainda brotando."}
            </p>
            <button type="button" onClick={() => setPreviewDark(!previewDark)}
              aria-pressed={previewDark}
              aria-label={previewDark ? "Ver a criatura de dia no palco" : "Ver a criatura no escuro no palco"}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#164e63] px-3 py-2.5 text-sm font-semibold text-[#cffafe]">
              {previewDark ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
              {previewDark ? "Ver de dia" : "Ver no escuro"}
            </button>
          </div>
          <Section title="Brilhos prontos" hint="Toque num modelo para montar o brilho inteiro — depois troque a estrutura, a cor e o jeito de acender.">
            <div className="grid grid-cols-2 gap-1.5">
              {presets.map((preset) => (
                <button key={preset.name} type="button" onClick={() => setBio(preset.bio)}
                  aria-label={`Aplicar brilho ${preset.name}: ${preset.hint}`}
                  className="rounded-xl bg-[#1c2a47] px-3 py-2.5 text-left active:bg-[#26365c]">
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: `hsl(${Math.round(preset.bio.hue * 360)} 92% 65%)`, boxShadow: `0 0 8px hsl(${Math.round(preset.bio.hue * 360)} 92% 65%)` }} />
                    {preset.name}
                  </span>
                  <span className="block text-[11px] leading-tight text-[#8fa3c8]">{preset.hint}</span>
                </button>
              ))}
            </div>
          </Section>
          <Section
            title={plant ? "Estrutura luminosa da planta" : "Estrutura luminosa"}
            hint={BIOLUMINESCENCE_STYLES.find((s) => s.id === bio.style)
              ? (plant
                ? BIOLUMINESCENCE_STYLES.find((s) => s.id === bio.style)!.plantHint
                : BIOLUMINESCENCE_STYLES.find((s) => s.id === bio.style)!.hint)
              : undefined}
          >
            <TileGrid>
              {BIOLUMINESCENCE_STYLES.map((style) => tile(
                plant ? style.plantLabel : style.label,
                glyphFor[style.id],
                bio.style === style.id,
                () => setBio({ style: style.id }),
                { color: style.id === "nenhuma" ? undefined : glowCss },
              ))}
            </TileGrid>
          </Section>
          <Section title="Cor da luz">
            <TileGrid>
              {[0, 0.05, 0.1, 0.16, 0.25, 0.33, 0.42, 0.48, 0.52, 0.62, 0.75, 0.85, 0.95].map((hue) => tile(
                `Luz ${Math.round(hue * 360)}°`, "color", Math.abs(bio.hue - hue) < 0.02,
                () => setBio({ hue }), { color: `hsl(${Math.round(hue * 360)} 92% 65%)` },
              ))}
            </TileGrid>
          </Section>
          <Section title="Ajuste fino do brilho">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label={`Força do brilho ${Math.round(bio.intensity * 100)}%`} value={bio.intensity} min={0.05} max={1} step={0.05} disabled={bio.style === "nenhuma"} onChange={(v) => setBio({ intensity: v })} />
              <FineSlider label={`Quantidade de órgãos ${Math.round(bio.density * 100)}%`} value={bio.density} min={0.05} max={1} step={0.05} disabled={bio.style === "nenhuma"} onChange={(v) => setBio({ density: v })} />
              <FineSlider label={`Tamanho dos órgãos ${Math.round(bio.size * 100)}%`} value={bio.size} min={0.05} max={1} step={0.05} disabled={bio.style === "nenhuma"} onChange={(v) => setBio({ size: v })} />
              <FineSlider label="Matiz da luz" value={bio.hue} min={0} max={1} step={0.02} disabled={bio.style === "nenhuma"} onChange={(v) => setBio({ hue: v })} />
            </div>
          </Section>
          <Section
            title="Quando acende"
            hint={BIOLUMINESCENCE_MODES.find((m) => m.id === bio.mode)?.hint}
          >
            <TileGrid>
              {BIOLUMINESCENCE_MODES.map((mode) => tile(
                mode.label,
                mode.id === "noite" ? "glowDots" : mode.id === "sempre" ? "color" : mode.id === "pulsante" ? "heart" : mode.id === "piscante" ? "lantern" : "spike",
                bio.mode === mode.id,
                () => setBio({ mode: mode.id as BioluminescenceMode }),
                { color: glowCss },
              ))}
            </TileGrid>
          </Section>
          <Section
            title="Para que serve a luz"
            hint={BIOLUMINESCENCE_FUNCTIONS.find((f) => f.id === bio.purpose)?.hint}
          >
            <TileGrid>
              {BIOLUMINESCENCE_FUNCTIONS.map((fn) => tile(
                plant ? fn.plantLabel : fn.label,
                fn.id === "comunicacao" ? "route" : fn.id === "reproducao" ? "heart" : fn.id === "atrair" ? "lantern" : fn.id === "defesa" ? "plate" : "leaf",
                bio.purpose === fn.id,
                () => setBio({ purpose: fn.id as BioluminescenceFunction }),
                { color: glowCss },
              ))}
            </TileGrid>
          </Section>
          <p className="rounded-xl bg-[#16213a] px-3 py-2.5 text-xs leading-relaxed text-[#8fa3c8]">
            O brilho fica salvo na espécie, passa para os descendentes e para os híbridos, e evolui
            devagar com as mutações — uma linhagem noturna ou das profundezas pode ganhar luz própria
            sozinha, e uma que brilha pode apagar com o tempo.
          </p>
        </>
      );
    }

    if (category === "dieta" && !plant) {
      // PROGRAMAR A DIETA: exactly what this animal eats — which animal
      // species it hunts, which plant species and which part of it (the
      // fruit of that tree, its leaves, its roots…), generic parts/kinds,
      // and how strictly it follows the menu.
      const plan = normalizeDietPlan(g.dietPlan);
      const setPlan = (patch: Partial<Genome["dietPlan"]>, preyMenu = g.preyMenu) =>
        set({ dietPlan: { ...plan, ...patch }, preyMenu });
      const homeZones = assignHomeZones(allSpecies);
      const ownHome: ClimateZone = (editor.speciesId != null ? homeZones.get(editor.speciesId) : undefined)
        ?? (speciesClimateScore(g) < 0.36 ? "quente" : speciesClimateScore(g) > 0.64 ? "fria" : "meio");
      const ownZones = new Set<ClimateZone>([ownHome, ...(g.migration.enabled ? g.migration.stops : [])]);
      const candidates = allSpecies.filter((sp) => !sp.extinct && sp.stage === "multi"
        && sp.id !== editor.speciesId && sp.genome.body === g.body);
      const query = dietSearch.trim().toLowerCase();
      const matches = (sp: SpeciesData) => !query || sp.name.toLowerCase().includes(query);
      const selectedFirst = (a: SpeciesData, b: SpeciesData) =>
        Number(g.preyMenu.includes(b.id)) - Number(g.preyMenu.includes(a.id)) || a.name.localeCompare(b.name);
      const plantCandidates = candidates.filter((sp) => sp.genome.kingdom === "planta" && matches(sp)).sort(selectedFirst);
      const animalCandidates = candidates.filter((sp) => sp.genome.kingdom !== "planta" && matches(sp)).sort(selectedFirst);
      // Cap the rendered 3D-model cards (search or "mostrar todas" lifts
      // it) so opening Dieta on a phone never renders 40 models at once.
      const visiblePlants = query || dietShowAll ? plantCandidates : plantCandidates.slice(0, 12);
      const visibleAnimals = query || dietShowAll ? animalCandidates : animalCandidates.slice(0, 12);
      const focusSpecies = candidates.find((sp) => sp.id === dietFocusId)
        ?? candidates.find((sp) => g.preyMenu.includes(sp.id))
        ?? (g.diet === "herbivore" ? plantCandidates[0] : animalCandidates[0] ?? plantCandidates[0])
        ?? null;
      const exactSpeciesCount = g.preyMenu.length;
      const menuFull = exactSpeciesCount >= 8;
      const summary = programmedDietLines(g, allSpecies);
      const eatsPlants = g.diet === "herbivore" || g.diet === "omnivore";
      const eatsAnimals = g.diet === "carnivore" || g.diet === "omnivore";
      const toggleAnimalPrey = (id: number) => {
        setDietFocusId(id);
        if (g.preyMenu.includes(id)) {
          setPlan({}, g.preyMenu.filter((x) => x !== id));
        } else if (!menuFull) {
          setPlan({}, [...g.preyMenu, id]);
        }
      };
      const togglePlantPart = (speciesId: number, part: PlantFoodPart) => {
        setDietFocusId(speciesId);
        const exists = plan.plantFoods.some((f) => f.speciesId === speciesId && f.part === part);
        // Legacy whole-plant menu entry: tapping "qualquer parte" removes it.
        const legacyWhole = part === "qualquer" && g.preyMenu.includes(speciesId)
          && !plan.plantFoods.some((f) => f.speciesId === speciesId);
        if (legacyWhole) {
          setPlan({}, g.preyMenu.filter((x) => x !== speciesId));
          return;
        }
        if (exists) {
          const plantFoods = plan.plantFoods.filter((f) => !(f.speciesId === speciesId && f.part === part));
          const stillChosen = plantFoods.some((f) => f.speciesId === speciesId);
          setPlan({ plantFoods }, stillChosen ? g.preyMenu : g.preyMenu.filter((x) => x !== speciesId));
        } else {
          if (!g.preyMenu.includes(speciesId) && menuFull) return;
          setPlan(
            { plantFoods: [...plan.plantFoods, { speciesId, part }] },
            g.preyMenu.includes(speciesId) ? g.preyMenu : [...g.preyMenu, speciesId],
          );
        }
      };
      const toggleGenericPart = (part: GenericPlantFoodPart) => {
        setPlan({
          plantParts: plan.plantParts.includes(part)
            ? plan.plantParts.filter((x) => x !== part)
            : [...plan.plantParts, part],
        });
      };
      const togglePreyKind = (kind: PreyKind) => {
        setPlan({
          preyKinds: plan.preyKinds.includes(kind)
            ? plan.preyKinds.filter((x) => x !== kind)
            : [...plan.preyKinds, kind],
        });
      };
      const toggleFilterFood = (food: FilterFood) => {
        setPlan({
          filterFoods: plan.filterFoods.includes(food)
            ? plan.filterFoods.filter((x) => x !== food)
            : [...plan.filterFoods, food],
        });
      };
      const chip = (label: string, selected: boolean, onClick: () => void, ariaLabel: string, disabled = false) => (
        <button key={ariaLabel} type="button" aria-pressed={selected} aria-label={ariaLabel}
          disabled={disabled} onClick={onClick}
          className={`rounded-full px-3 py-2 text-xs font-medium disabled:opacity-35 ${
            selected ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#1c2a47] text-[#dbe6f7]"
          }`}>
          {selected ? "✓ " : ""}{label}
        </button>
      );
      return (
        <>
          <div className="mb-4 rounded-xl bg-[#123324] px-3 py-3">
            <p className="flex items-center gap-2 font-semibold text-[#c9ecd2]">
              <UtensilsCrossed className="h-4 w-4" aria-hidden /> Programar a dieta dele
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#a7c9ae]">
              É aqui que você decide exatamente o que ele come: <strong>qual animal</strong> ele caça,
              ou <strong>qual fruta, folha ou raiz de qual árvore/planta</strong> ele come.
              Na superfície ele procura essa comida de verdade, fica cada vez mais acostumado com ela
              (familiaridade) e a população prospera ou passa fome conforme ela exista onde ele vive ou migra.
            </p>
            {summary.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {summary.map((line) => (
                  <span key={line} className="rounded-full bg-[#2dd4bf22] px-2.5 py-1 text-xs font-medium text-[#7ef0dd]">{line}</span>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-[#e8c4c0]">
                Nada programado ainda — ele come o que encontrar na região. Escolha abaixo.
              </p>
            )}
          </div>

          {focusSpecies && (
            <div className="mb-4">
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-[#8fa3c8]">
                Modelo 3D da comida: {focusSpecies.name}
                {g.preyMenu.includes(focusSpecies.id) ? " · no cardápio ✓" : " · toque numa opção abaixo para escolher"}
              </p>
              <GenomePreview genome={focusSpecies.genome} height={190} />
              <p className="mt-1 text-[11px] text-[#8fa3c8]">
                É o modelo 3D de verdade dessa espécie, igual ao da superfície — arraste para girar.
                Cada opção da lista abaixo também mostra o modelo 3D dela.
              </p>
            </div>
          )}

          <Section title="1. Tipo de dieta">
            <TileGrid>
              {tile("Herbívoro", "leaf", g.diet === "herbivore", () => set({ diet: "herbivore" }))}
              {tile("Carnívoro", "mouth", g.diet === "carnivore", () => set({ diet: "carnivore" }))}
              {tile("Onívoro", "body", g.diet === "omnivore", () => set({ diet: "omnivore" }))}
              {tile("Filtrador", "fin", g.diet === "filter", () => set({ diet: "filter" }))}
            </TileGrid>
          </Section>

          <Section title="2. O quanto ele obedece o cardápio">
            <div className="flex flex-col gap-1.5">
              {([
                ["livre", "Come o que encontrar — o cardápio é só um gosto especial."],
                ["preferencia", "Prefere o cardápio — procura a comida programada primeiro; só come outra coisa se não encontrar."],
                ["restrita", "SÓ come o cardápio — recusa qualquer outra comida e passa fome se não encontrar a programada."],
              ] as [DietMode, string][]).map(([mode, hint]) => (
                <button key={mode} type="button" aria-pressed={plan.mode === mode}
                  aria-label={`Obediência à dieta: ${DIET_MODE_LABEL[mode]}`}
                  onClick={() => setPlan({ mode })}
                  className={`rounded-xl px-3 py-2.5 text-left ${plan.mode === mode ? "bg-[#2dd4bf] text-[#04241f]" : "bg-[#16213a] text-[#e8edf7]"}`}>
                  <span className="block text-sm font-semibold">{plan.mode === mode ? "✓ " : ""}{DIET_MODE_LABEL[mode]}</span>
                  <span className={`block text-[11px] leading-snug ${plan.mode === mode ? "text-[#04241fcc]" : "text-[#8fa3c8]"}`}>{hint}</span>
                </button>
              ))}
            </div>
            {plan.mode === "restrita" && !hasProgrammedDiet(g) && (
              <p className="mt-2 rounded-xl bg-[#3a1620] px-3 py-2.5 text-xs leading-relaxed text-[#ffb4ab]">
                ⚠ Dieta restrita sem nada no cardápio: escolha pelo menos um alimento abaixo,
                senão ele continua comendo o que encontrar para não morrer de fome.
              </p>
            )}
          </Section>

          {(eatsPlants || eatsAnimals) && candidates.length > 6 && (
            <div className="mb-4">
              <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[#a9bcdf]" htmlFor="diet-search">
                <Search className="h-3.5 w-3.5" aria-hidden /> Procurar espécie para o cardápio
              </label>
              <input id="diet-search" type="search" value={dietSearch}
                onChange={(e) => setDietSearch(e.target.value)}
                placeholder="Nome do animal ou da planta…"
                className="w-full rounded-xl bg-[#16213a] px-3 py-2.5 text-sm outline-none placeholder:text-[#8fa3c8]" />
            </div>
          )}

          {eatsPlants && (
            <>
              <Section title="3. Qual parte da planta ele come?"
                hint="Vale para qualquer planta: se marcar Frutos, ele procura árvore com fruto e come o fruto — não a folha. Combine com a escolha da árvore exata logo abaixo.">
                <div className="flex flex-wrap gap-1.5">
                  {PLANT_FOOD_PARTS.map((part) => chip(
                    part.label, plan.plantParts.includes(part.id),
                    () => toggleGenericPart(part.id),
                    `${plan.plantParts.includes(part.id) ? "Tirar da" : "Colocar na"} dieta: ${part.hint}`,
                  ))}
                </div>
              </Section>

              <Section title="4. De qual árvore/planta exatamente?"
                hint="Cada planta aparece com o modelo 3D dela. Toque na parte que ele come de cada uma — por exemplo, os frutos desta árvore, mas só as folhas daquela outra.">
                {plantCandidates.length === 0 ? (
                  <p className="rounded-xl bg-[#16213a] px-3 py-2.5 text-sm leading-relaxed text-[#8fa3c8]">
                    {query
                      ? "Nenhuma planta viva com esse nome neste mundo."
                      : "Ainda não há nenhuma espécie de planta viva neste mundo para escolher. Crie uma planta/árvore (ou espere as células vegetais evoluírem) e volte aqui — por enquanto, a parte da planta escolhida acima já vale para as plantas da região."}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {visiblePlants.map((sp) => {
                      const zones = speciesZones(sp, homeZones);
                      const reachable = zones.some((z) => ownZones.has(z));
                      const chosen = plan.plantFoods.filter((f) => f.speciesId === sp.id);
                      const legacyWhole = g.preyMenu.includes(sp.id) && chosen.length === 0;
                      const familiarity = preyFamiliarityFor(g, sp.id);
                      const parts: PlantFoodPart[] = ["qualquer", ...plantFoodPartsFor(sp.genome)];
                      return (
                        <div key={sp.id} className={`rounded-xl px-3 py-2.5 ${chosen.length > 0 || legacyWhole ? "bg-[#123324]" : "bg-[#16213a]"} ${focusSpecies?.id === sp.id ? "outline outline-2 outline-[#2dd4bf]" : ""}`}>
                          <div className="flex items-start gap-2.5">
                            <button type="button" onClick={() => setDietFocusId(sp.id)}
                              aria-label={`Ver o modelo 3D de ${sp.name}`}
                              className="shrink-0 rounded-xl">
                              <GenomeModelThumb genome={sp.genome} label={sp.name} />
                            </button>
                            <div className="min-w-0 flex-1">
                              <p className="flex items-start justify-between gap-2">
                                <span className="font-medium">{sp.name}</span>
                                <span className="shrink-0 text-[11px] text-[#8fa3c8]">
                                  {assetLabel(FRUIT_STYLES, sp.genome.fruitStyle)} · {zones.map((z) => ZONE_LABEL[z].replace("Zona ", "")).join(", ")}
                                </span>
                              </p>
                              <button type="button" onClick={() => setDietFocusId(sp.id)}
                                aria-label={`Ver o modelo 3D grande de ${sp.name}`}
                                className="mt-1 rounded-full bg-[#1c2a47] px-2.5 py-1 text-[11px] font-medium text-[#7ef0dd]">
                                Ver modelo 3D
                              </button>
                            </div>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-[#8fa3c8]">
                            {reachable
                              ? "Mora onde ele fica/vai — ele encontra essa planta na região ou na rota."
                              : "⚠ Mora numa zona onde ele não fica nem migra — só encontra se a rota dele passar por lá."}
                            {familiarity > 0 ? ` Familiaridade: ${Math.round(familiarity * 100)}%.` : ""}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {parts.map((part) => {
                              const selected = part === "qualquer"
                                ? legacyWhole || chosen.some((f) => f.part === "qualquer")
                                : chosen.some((f) => f.part === part);
                              return chip(
                                part === "qualquer" ? "Qualquer parte" : plantFoodPartLabel(part),
                                selected,
                                () => togglePlantPart(sp.id, part),
                                `${selected ? "Tirar da" : "Colocar na"} dieta: ${plantFoodLabel(part, sp.name)}`,
                                !selected && !g.preyMenu.includes(sp.id) && menuFull,
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                    {!query && !dietShowAll && plantCandidates.length > visiblePlants.length && (
                      <button type="button" onClick={() => setDietShowAll(true)}
                        aria-label={`Mostrar todas as ${plantCandidates.length} plantas com modelo 3D`}
                        className="rounded-xl bg-[#1c2a47] px-3 py-2.5 text-sm font-medium">
                        Mostrar todas as {plantCandidates.length} plantas (ou procure pelo nome acima)
                      </button>
                    )}
                  </div>
                )}
              </Section>
            </>
          )}

          {eatsAnimals && (
            <>
              <Section title={eatsPlants ? "5. Qual animal ele caça e come?" : "3. Qual animal ele caça e come?"}
                hint="Cada animal aparece com o modelo 3D dele — escolha olhando o bicho. Ele se acostuma a procurar, caçar e comer exatamente aqueles, ficando cada vez mais craque (a familiaridade cresce a cada caçada e a cada geração).">
                {animalCandidates.length === 0 ? (
                  <p className="rounded-xl bg-[#16213a] px-3 py-2.5 text-sm leading-relaxed text-[#8fa3c8]">
                    {query
                      ? "Nenhum animal vivo com esse nome neste mundo."
                      : "Ainda não há outro animal vivo neste mundo para colocar no cardápio. Crie ou evolua mais espécies e volte aqui — por enquanto, o tipo de presa escolhido abaixo já vale."}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {visibleAnimals.map((sp) => {
                      const selected = g.preyMenu.includes(sp.id);
                      const zones = speciesZones(sp, homeZones);
                      const reachable = zones.some((z) => ownZones.has(z));
                      const familiarity = preyFamiliarityFor(g, sp.id);
                      return (
                        <div key={sp.id} className={`rounded-xl px-3 py-2.5 ${selected ? "bg-[#123324]" : "bg-[#16213a]"} ${focusSpecies?.id === sp.id ? "outline outline-2 outline-[#2dd4bf]" : ""}`}>
                          <div className="flex items-start gap-2.5">
                            <button type="button" onClick={() => setDietFocusId(sp.id)}
                              aria-label={`Ver o modelo 3D de ${sp.name}`}
                              className="shrink-0 rounded-xl">
                              <GenomeModelThumb genome={sp.genome} label={sp.name} />
                            </button>
                            <div className="min-w-0 flex-1">
                              <p className="flex items-start justify-between gap-2">
                                <span className="font-medium">{selected ? "✓ " : ""}{sp.name}</span>
                                <span className="shrink-0 text-[11px] text-[#8fa3c8]">
                                  {sp.genome.habitat === "water" ? "aquático" : sp.genome.habitat === "air" ? "voador" : sp.genome.habitat === "amphibious" ? "anfíbio" : "terrestre"}
                                  {" · "}{zones.map((z) => ZONE_LABEL[z].replace("Zona ", "")).join(", ")}
                                  {sp.genome.migration.enabled ? " · migratório" : ""}
                                </span>
                              </p>
                              <p className="mt-0.5 text-[11px] leading-snug text-[#8fa3c8]">
                                {reachable
                                  ? "Mora onde ele fica/vai — ele encontra essa presa na região ou na rota."
                                  : "⚠ Mora numa zona onde ele não fica nem migra — só encontra se a rota dele passar por lá (ou a presa migrar)."}
                                {selected && familiarity > 0 ? ` Familiaridade: ${Math.round(familiarity * 100)}% — já está acostumado a caçar essa espécie.` : ""}
                              </p>
                              {selected && (
                                <span className="mt-1.5 block h-1.5 rounded-full bg-[#0b1120]">
                                  <span className="block h-full rounded-full bg-[#2dd4bf]" style={{ width: `${Math.max(3, Math.round(familiarity * 100))}%` }} />
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-1.5">
                            <button type="button" onClick={() => setDietFocusId(sp.id)}
                              aria-label={`Ver o modelo 3D grande de ${sp.name}`}
                              className="rounded-xl bg-[#1c2a47] px-3 py-2.5 text-sm font-medium text-[#7ef0dd]">
                              Ver modelo 3D
                            </button>
                            <button type="button" aria-pressed={selected}
                              aria-label={`${selected ? "Tirar da" : "Colocar na"} dieta (caça e come): ${sp.name}`}
                              disabled={!selected && menuFull}
                              onClick={() => toggleAnimalPrey(sp.id)}
                              className={`rounded-xl px-3 py-2.5 text-sm font-semibold disabled:opacity-35 ${selected ? "bg-[#ffb4ab] text-[#3a0d0d]" : "bg-[#2dd4bf] text-[#04241f]"}`}>
                              {selected ? "Tirar da dieta" : "Caçar e comer este"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {!query && !dietShowAll && animalCandidates.length > visibleAnimals.length && (
                      <button type="button" onClick={() => setDietShowAll(true)}
                        aria-label={`Mostrar todos os ${animalCandidates.length} animais com modelo 3D`}
                        className="rounded-xl bg-[#1c2a47] px-3 py-2.5 text-sm font-medium">
                        Mostrar todos os {animalCandidates.length} animais (ou procure pelo nome acima)
                      </button>
                    )}
                  </div>
                )}
              </Section>
              <Section title="Tipo de presa (sem espécie exata)"
                hint="Vale quando a presa exata não está por perto — ou como dieta sozinha, se você não escolher espécie nenhuma.">
                <div className="flex flex-wrap gap-1.5">
                  {PREY_KINDS.map((kind) => chip(
                    kind.label, plan.preyKinds.includes(kind.id),
                    () => togglePreyKind(kind.id),
                    `${plan.preyKinds.includes(kind.id) ? "Tirar da" : "Colocar na"} dieta: ${kind.label}`,
                  ))}
                </div>
              </Section>
            </>
          )}

          {g.diet === "filter" && (
            <Section title="3. O que ele filtra da água?"
              hint="Filtrador não caça: ele nada de boca aberta filtrando exatamente isto.">
              <div className="flex flex-col gap-1.5">
                {FILTER_FOODS.map((food) => {
                  const selected = plan.filterFoods.includes(food.id);
                  return (
                    <button key={food.id} type="button" aria-pressed={selected}
                      aria-label={`${selected ? "Tirar da" : "Colocar na"} dieta: ${food.label}`}
                      onClick={() => toggleFilterFood(food.id)}
                      className={`rounded-xl px-3 py-2.5 text-left text-sm ${selected ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#e8edf7]"}`}>
                      {selected ? "✓ " : ""}{food.label}
                    </button>
                  );
                })}
              </div>
            </Section>
          )}

          <div className="rounded-xl bg-[#16213a] px-3 py-2.5">
            <p className="text-xs leading-relaxed text-[#8fa3c8]">
              {exactSpeciesCount} {exactSpeciesCount === 1 ? "espécie exata" : "espécies exatas"} no cardápio (máx. 8).
              {menuFull ? " Cardápio cheio: tire uma espécie para colocar outra." : ""}
              {" "}A dieta programada fica salva na espécie, passa para os descendentes e vale onde ele fica
              e nas paradas da rota de migração.
            </p>
            {(summary.length > 0 || exactSpeciesCount > 0) && (
              <button type="button"
                aria-label="Limpar toda a dieta programada"
                onClick={() => set({
                  preyMenu: [],
                  dietPlan: { mode: plan.mode, plantFoods: [], plantParts: [], preyKinds: [], filterFoods: [] },
                })}
                className="mt-2 w-full rounded-xl bg-[#1c2a47] px-3 py-2.5 text-sm font-medium text-[#ffb4ab]">
                Limpar a dieta programada
              </button>
            )}
          </div>
        </>
      );
    }
    if (category === "vida") {
      const life = g.life;
      const setLife = (patch: Partial<Genome["life"]>) => set({ life: { ...life, ...patch } });
      const vitalFunctions: [string, string][] = plant
        ? [
            ["Fotossíntese", "capta luz da estrela e vira energia (nutrição)"],
            ["Respiração", "troca gases pelas folhas, de dia e de noite"],
            ["Absorção", "raízes puxam água e sais do solo"],
            ["Transpiração", "perde água pelas folhas e se refresca"],
            ["Crescimento", "tronco e copa crescem e envelhecem"],
            ["Reprodução", "flores, frutos, sementes e pólen espalhados por vento e animais"],
            ["Resposta a estímulos", "cresce em direção à luz e contra a gravidade"],
            ["Defesa/imunidade", "resiste a doenças, parasitas e herbívoros"],
          ]
        : [
            ["Nutrição", "sente fome e sede, procura comida da região e bebe água"],
            ["Respiração", "respira mais rápido correndo/caçando e devagar descansando"],
            ["Circulação", "o coração acelera com esforço, calor, medo e doença"],
            ["Excreção", "faz as necessidades longe de onde come — e aduba as plantas"],
            ["Movimento", "anda, nada ou voa; foge, caça e migra"],
            ["Sentidos", "enxerga, ouve e fareja comida, presas e predadores"],
            ["Termorregulação", "procura sombra/água no calor e sol/abrigo/grupo no frio"],
            ["Imunidade e higiene", "adoece, se recupera e se limpa de parasitas"],
            ["Sono e descanso", "dorme no ritmo da espécie para recuperar energia"],
            ["Crescimento e idade", "nasce filhote, cresce, vira adulto, envelhece e morre"],
            ["Reprodução", "corteja, acasala, gera filhotes e cuida deles"],
            ["Comunicação e aprendizado", "chama o grupo, avisa perigo e aprende com a experiência"],
          ];
      return (
        <>
          <Section title="Funções vitais — tudo que um ser vivo faz" hint={plant
            ? "Adaptadas para a planta: ela vive de verdade na simulação, não é só decoração."
            : "Adaptadas para a experiência: cada função acontece de verdade na superfície e nas populações — fome, sede, respiração, coração, necessidades, higiene, temperatura, doença, sono, crescimento, idade, reprodução e cuidado com os filhotes."}>
            <div className="flex flex-col gap-1.5">
              {vitalFunctions.map(([name, how]) => (
                <p key={name} className="rounded-xl bg-[#16213a] px-3 py-2 text-xs leading-relaxed text-[#c6d2ea]">
                  <strong className="text-[#7ef0dd]">{name}:</strong> {how}.
                </p>
              ))}
            </div>
          </Section>
          <Section title="Ajuste das funções vitais">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <FineSlider label={`${plant ? "Fotossíntese" : "Metabolismo"} ${Math.round(life.metabolism * 100)}%`} value={life.metabolism} min={0} max={1} step={0.05} onChange={(v) => setLife({ metabolism: v })} />
              <FineSlider label={`${plant ? "Sementes/frutos" : "Fertilidade"} ${Math.round(life.fertility * 100)}%`} value={life.fertility} min={0} max={1} step={0.05} onChange={(v) => setLife({ fertility: v })} />
              <FineSlider label={`Longevidade ${Math.round(life.lifespan * 100)}%`} value={life.lifespan} min={0} max={1} step={0.05} onChange={(v) => setLife({ lifespan: v })} />
              {!plant && <FineSlider label={`Cuidado com filhotes ${Math.round(life.parentalCare * 100)}%`} value={life.parentalCare} min={0} max={1} step={0.05} onChange={(v) => setLife({ parentalCare: v })} />}
              <FineSlider label={`Imunidade ${Math.round(life.immunity * 100)}%`} value={life.immunity} min={0} max={1} step={0.05} onChange={(v) => setLife({ immunity: v })} />
              <FineSlider label={`${plant ? "Resposta à luz" : "Sentidos"} ${Math.round(life.senses * 100)}%`} value={life.senses} min={0} max={1} step={0.05} onChange={(v) => setLife({ senses: v })} />
              <FineSlider label={`${plant ? "Tolerância ao clima" : "Termorregulação"} ${Math.round(life.thermoregulation * 100)}%`} value={life.thermoregulation} min={0} max={1} step={0.05} onChange={(v) => setLife({ thermoregulation: v })} />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-[#8fa3c8]">
              Metabolismo alto = sente fome mais rápido, coração e respiração acelerados, cresce depressa.
              Fertilidade e cuidado parental mandam nos nascimentos; longevidade manda na idade de envelhecer e morrer;
              imunidade decide quem adoece e quem se recupera.
            </p>
          </Section>
        </>
      );
    }
    if (category === "rota") {
      const plan = g.migration;
      const eligible = migrationEligible(g);
      const setPlan = (patch: Partial<Genome["migration"]>) => set({ migration: { ...plan, ...patch } });
      const drawn = drawnRoutes(plan);
      const homeZone: ClimateZone = (editor.speciesId != null
        ? assignHomeZones(allSpecies).get(editor.speciesId) : undefined)
        ?? (speciesClimateScore(g) < 0.36 ? "quente" : speciesClimateScore(g) > 0.64 ? "fria" : "meio");
      // The departure point: where this species' specimens concentrate
      // most on THIS planet. Stored on the plan once drawn, so the line
      // keeps starting from the same shore/forest even as the species
      // evolves; recomputed live until then.
      const origin: RoutePoint | null = plan.origin
        ?? (world ? speciesConcentration(world, editor.speciesId ?? 0, g, homeZone) : null);
      const population = editor.speciesId != null
        ? allSpecies.find((sp) => sp.id === editor.speciesId)?.population ?? null
        : null;
      const openPlanner = (routes: MigrationRoute[]) => {
        if (!origin) return;
        setPlan({
          origin,
          routes: routes.length > 0 ? routes : [{ id: "rota-1", name: "Rota 1", roundTrip: true, points: [] }],
          enabled: routes.some((r) => r.points.length >= 1) ? true : plan.enabled,
        });
        setRoutePlanner({ origin, population });
      };
      const plannerChange = (routes: MigrationRoute[]) => {
        if (!origin) return;
        const hasDrawn = routes.some((r) => r.points.length >= 1);
        setPlan({
          origin,
          routes,
          // A drawn line replaces the old zone route for good: clearing
          // every point clears the route instead of resurrecting zones.
          stops: hasDrawn || drawn.length > 0 ? [] : plan.stops,
          enabled: hasDrawn ? true : plan.enabled && plan.stops.length >= 2 && drawn.length === 0,
        });
      };
      // Legacy zone route -> a drawn line through those zones, starting
      // at the concentration area, ready to edit point by point.
      const convertLegacy = () => {
        if (!world || !origin) return;
        const stops = plan.stops[0] === origin.zone ? plan.stops.slice(1) : plan.stops;
        const points = stops.map((zone) => speciesConcentration(world, editor.speciesId ?? 0, g, zone));
        openPlanner([{ id: "rota-1", name: "Rota 1", roundTrip: true, points }]);
      };
      return (
        <>
          <Section title="Rota de migração" hint="Para animais que têm asas ou que nadam. A rota sai da área onde os exemplares dela mais se concentram e você programa o caminho fora do planeta, no globo: coloca pontos ou desenha a linha que ela vai seguir até o destino. Pode ser ida e volta ou só ida, e pode ter mais de uma rota.">
            {!eligible ? (
              <div className="rounded-xl bg-[#16213a] px-3 py-3">
                <p className="text-sm text-[#c6d2ea]">Este animal ainda não voa nem nada, então não tem rota de migração. Dê asas ou vire ele um nadador:</p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <button type="button" onClick={() => set({ habitat: "air", wings: true })} className="rounded-xl bg-[#1c2a47] px-3 py-2.5 text-sm font-medium">Dar asas (voa)</button>
                  <button type="button" onClick={() => set({ habitat: "water", fins: Math.max(2, g.fins) })} className="rounded-xl bg-[#1c2a47] px-3 py-2.5 text-sm font-medium">Virar nadador</button>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-2 rounded-xl bg-[#2a2410] px-3 py-2.5">
                  <p className="text-sm font-semibold text-[#fff3c4]">
                    Saída: maior concentração de exemplares
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#d8c98f]">
                    {origin
                      ? <>Na {ZONE_LABEL[origin.zone].toLowerCase()}{population != null && population > 0
                          ? <>, onde vivem os {population.toLocaleString("pt-BR")} exemplares dela</>
                          : ""}. Toda rota desenhada começa nesse ponto do globo.</>
                      : "Abra o globo para ver onde ela mais se concentra."}
                  </p>
                </div>
                <label className="mb-2 flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm">
                  <input type="checkbox" checked={plan.enabled} disabled={drawn.length === 0 && plan.stops.length < 2}
                    onChange={(e) => setPlan({ enabled: e.target.checked })}
                    className="h-5 w-5 shrink-0 accent-[#2dd4bf]" />
                  Migração {plan.enabled
                    ? `ligada — ${migrationRouteLabel(plan)}`
                    : drawn.length === 0 && plan.stops.length < 2
                      ? "desligada (desenhe uma rota no globo)"
                      : "desligada"}
                </label>
                {plan.routes.map((route, i) => {
                  const dest = route.points[route.points.length - 1];
                  return (
                    <div key={route.id} className="mb-1.5 flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5">
                      <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: ROUTE_COLOR_CSS[i % ROUTE_COLOR_CSS.length] }} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{route.name} · {route.roundTrip ? "ida e volta" : "só ida"}</p>
                        <p className="text-xs leading-tight text-[#8fa3c8]">
                          {dest
                            ? `${route.points.length} ${route.points.length === 1 ? "ponto" : "pontos"} · destino na ${ZONE_LABEL[dest.zone].toLowerCase()}`
                            : "sem pontos ainda — toque no globo para marcar o destino"}
                        </p>
                      </div>
                      <button type="button" onClick={() => openPlanner(plan.routes)}
                        aria-label={`Editar a ${route.name} no globo, fora do planeta`}
                        className="shrink-0 rounded-full bg-[#1c2a47] px-3 py-2 text-xs font-medium text-[#2dd4bf]">
                        No globo
                      </button>
                      <button type="button" aria-label={`Apagar a ${route.name}`}
                        onClick={() => plannerChange(plan.routes.filter((_, j) => j !== i))}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#3a1620] text-[#ffb3ba]">
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                  );
                })}
                {drawn.length === 0 && plan.stops.length >= 2 && (
                  <div className="mb-2 rounded-xl bg-[#16213a] px-3 py-2.5">
                    <p className="text-sm text-[#c6d2ea]">
                      Rota antiga por zonas: {plan.stops.map((z) => ZONE_LABEL[z].replace("Zona ", "")).join(" → ")}.
                      Ela continua valendo — ou vira uma linha desenhada no globo, saindo da maior concentração.
                    </p>
                    <button type="button" onClick={convertLegacy} disabled={!world}
                      aria-label="Converter a rota antiga por zonas numa linha desenhada no globo"
                      className="mt-2 w-full rounded-xl bg-[#1c2a47] px-3 py-2.5 text-sm font-medium text-[#2dd4bf] disabled:opacity-35">
                      Converter em linha no globo
                    </button>
                  </div>
                )}
                <button type="button" onClick={() => openPlanner(plan.routes)} disabled={!world || !origin}
                  aria-label="Sair do planeta e programar a rota no globo, colocando pontos ou desenhando a linha"
                  className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#2dd4bf] px-3 py-3 font-semibold text-[#04241f] disabled:opacity-35">
                  <Globe className="h-5 w-5" aria-hidden />
                  {plan.routes.length > 0 ? "Fora do planeta: editar as rotas no globo" : "Fora do planeta: desenhar a rota no globo"}
                </button>
                {drawn.length === 0 && plan.stops.length >= 2 && (
                  <>
                    <p className="mb-1 text-xs font-medium text-[#a9bcdf]">Jeito de viajar na rota antiga</p>
                    <div className="mb-2 flex flex-col gap-1.5">
                      {(Object.keys(MIGRATION_MODE_LABEL) as MigrationMode[]).map((mode) => (
                        <button key={mode} type="button" aria-pressed={plan.mode === mode}
                          onClick={() => setPlan({ mode })}
                          className={`rounded-xl px-3 py-2 text-left text-sm ${plan.mode === mode ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
                          {MIGRATION_MODE_LABEL[mode]}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <p className="mb-1 text-xs font-medium text-[#a9bcdf]">Motivo da rota — o que ele vai fazer no destino</p>
                <p className="mb-1.5 px-1 text-[11px] leading-relaxed text-[#8fa3c8]">
                  Quando essa necessidade aparece, ele inicia a migração sozinho, segue a rota até o
                  destino, faz lá o que foi fazer ({MIGRATION_PURPOSE_ACTION[plan.trigger]} de verdade)
                  e só volta quando terminar. Na rota só de ida, fica no destino depois de cumprir.
                </p>
                <div className="mb-2 grid grid-cols-2 gap-1.5">
                  {(Object.keys(MIGRATION_TRIGGER_LABEL) as MigrationTrigger[]).map((trigger) => (
                    <button key={trigger} type="button" aria-pressed={plan.trigger === trigger}
                      onClick={() => setPlan({ trigger })}
                      className={`rounded-xl px-2 py-2 text-xs font-medium ${plan.trigger === trigger ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
                      {MIGRATION_TRIGGER_LABEL[trigger]}
                    </button>
                  ))}
                </div>
                <label className="mb-1.5 flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm">
                  <input type="checkbox" checked={plan.restStops} onChange={(e) => setPlan({ restStops: e.target.checked })} className="h-5 w-5 shrink-0 accent-[#2dd4bf]" />
                  Paradas para comer e beber — só quando TODOS do grupo precisam
                </label>
                <p className="mb-1.5 px-1 text-[11px] leading-relaxed text-[#8fa3c8]">
                  Em rota, o grupo só para por 4 motivos: todos precisarem beber, todos precisarem
                  comer, um deles morrer ou estar perto da morte, ou para dormir no horário da
                  rotina. Depois de satisfazer a necessidade juntos, retomam a rota de onde pararam.
                </p>
                <label className="flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm">
                  <input type="checkbox" checked={plan.group} onChange={(e) => setPlan({ group: e.target.checked })} className="h-5 w-5 shrink-0 accent-[#2dd4bf]" />
                  Viajar em {g.habitat === "water" ? "cardume" : "bando"} conforme a Sociabilidade
                  {g.social < 0.35 ? " (pouco sociável: viaja sozinho)" : ""}
                </label>
                {migrationStatus && (
                  <p className="mt-2 rounded-xl bg-[#0b1120] px-3 py-2.5 text-sm font-medium text-[#7ef0dd]" role="status">
                    {migrationStatus.label}
                  </p>
                )}
                {onForceMigration && (
                  <button type="button" onClick={onForceMigration}
                    disabled={!hasMigrationRoute(plan)}
                    aria-label={hasMigrationRoute(plan)
                      ? `Salvar a espécie e forçar a migração dela agora, para ${MIGRATION_PURPOSE_ACTION[plan.trigger]} no destino`
                      : "Forçar migração agora (desenhe uma rota primeiro)"}
                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#ffb454] px-3 py-3 font-bold text-[#1a1206] active:bg-[#ffc478] disabled:opacity-35">
                    <Route className="h-5 w-5" aria-hidden />
                    {hasMigrationRoute(plan)
                      ? "Salvar e forçar migração agora"
                      : "Forçar migração agora (desenhe a rota primeiro)"}
                  </button>
                )}
              </>
            )}
          </Section>
          <div className="rounded-xl bg-[#123324] px-3 py-3">
            <p className="flex items-center gap-2 font-semibold text-[#c9ecd2]">
              <UtensilsCrossed className="h-4 w-4" aria-hidden /> O que ele come na rota?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#a7c9ae]">
              Isso é decidido na categoria <strong>Dieta</strong>: qual animal ele caça, ou qual fruta/folha/raiz
              de qual árvore ele come. A dieta programada vale em casa e em cada parada desta rota.
            </p>
            <button type="button" onClick={() => pickCategory("dieta")}
              aria-label="Abrir a categoria Dieta para programar o que ele come"
              className="mt-2 w-full rounded-xl bg-[#2dd4bf] px-3 py-2.5 text-sm font-semibold text-[#04241f]">
              Programar a dieta
            </button>
          </div>
        </>
      );
    }
    if (category === "rotina") {
      const act = normalizeActivitySchedule(g.activity, g.nightVision);
      const setAct = (patch: Partial<typeof act>) => set({ activity: { ...act, ...patch } });
      const applyPattern = (pattern: ActivityPattern) => set({
        activity: { ...ACTIVITY_PRESET[pattern] },
        // Eyes follow the rhythm the player chose (still adjustable in Jeito).
        nightVision: plant ? g.nightVision
          : pattern === "noturno" ? Math.max(g.nightVision, 0.68)
          : pattern === "crepuscular" ? Math.max(g.nightVision, 0.48)
          : pattern === "diurno" ? Math.min(g.nightVision, 0.45)
          : g.nightVision,
      });
      const patternInfo: { id: ActivityPattern; icon: ReactNode; desc: string }[] = [
        { id: "diurno", icon: <Sun className="h-5 w-5" aria-hidden />, desc: plant ? "Abre as folhas e flores com a luz do dia; à noite descansa." : "Acorda no amanhecer, caça/come/brinca de dia e dorme à noite." },
        { id: "noturno", icon: <Moon className="h-5 w-5" aria-hidden />, desc: plant ? "Flor que abre à noite, para polinizadores noturnos." : "Dorme o dia inteiro e acorda no entardecer: caça, come e corteja à noite." },
        { id: "crepuscular", icon: <Sunrise className="h-5 w-5" aria-hidden />, desc: plant ? "Abre no amanhecer e no entardecer, os dois crepúsculos." : "Ativo no amanhecer e no entardecer; descansa no meio do dia e da noite." },
        { id: "catemeral", icon: <Clock className="h-5 w-5" aria-hidden />, desc: plant ? "Sem horário fixo: responde à luz quando ela vem." : "Sem horário fixo: alterna blocos de atividade e descanso de dia e de noite." },
      ];
      return (
        <>
          <Section title={plant ? "Rotina: relógio de luz da planta" : "Rotina: em que horas ele fica ativo?"}
            hint={plant
              ? "A planta tem relógio biológico: é quando ela abre folhas e flores e faz fotossíntese com força. Fora do horário, ela descansa."
              : "É o relógio biológico da espécie: nas horas ativas ele acorda, procura comida e água, caça, corteja e migra; nas horas de sono ele deita e dorme de verdade, e só acorda antes da hora se a fome/sede apertar ou um caçador chegar perto. Num planeta travado por maré, a rotina vira lugar: o diurno vive no lado do dia, o noturno no lado da noite."}>
            <div className="flex flex-col gap-1.5">
              {patternInfo.map((p) => (
                <button key={p.id} type="button" aria-pressed={act.pattern === p.id}
                  aria-label={`Rotina ${ACTIVITY_LABEL[p.id]}`}
                  onClick={() => applyPattern(p.id)}
                  className={`flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-left ${act.pattern === p.id ? "bg-[#2dd4bf] text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
                  <span className="mt-0.5 shrink-0">{p.icon}</span>
                  <span>
                    <span className="block text-sm font-semibold">{ACTIVITY_LABEL[p.id]}</span>
                    <span className={`block text-xs leading-snug ${act.pattern === p.id ? "text-[#0a3d35]" : "text-[#8fa3c8]"}`}>{p.desc}</span>
                  </span>
                </button>
              ))}
            </div>
          </Section>
          <Section title="O dia dele, hora a hora"
            hint={`Agora: ${activityLabel(act)}. A barra mostra as 24 horas — claro = acordado/ativo, escuro = dormindo. 6h amanhecer · 12h meio-dia · 18h entardecer · 0h meia-noite.`}>
            <div className="flex overflow-hidden rounded-xl" role="img"
              aria-label={`Barra de 24 horas da rotina: ${activityLabel(act)}`}>
              {Array.from({ length: 24 }, (_, h) => {
                const level = activityLevelAt(act, h + 0.5);
                const day = h >= 6 && h < 18;
                return (
                  <div key={h} className="flex h-12 flex-1 flex-col items-center justify-end pb-0.5"
                    style={{
                      background: level > 0.55
                        ? (day ? "#f5c451" : "#7c6cf0")
                        : level > 0.28 ? (day ? "#8a7a45" : "#4a4470") : "#101a30",
                    }}>
                    {(h % 6 === 0) && (
                      <span className={`text-[9px] font-semibold ${level > 0.28 ? "text-[#10131f]" : "text-[#8fa3c8]"}`}>{h}h</span>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-[#8fa3c8]">
              <span className="flex items-center gap-1"><Sunrise className="h-3 w-3" aria-hidden /> amanhecer 6h</span>
              <span className="flex items-center gap-1"><Sun className="h-3 w-3" aria-hidden /> meio-dia 12h</span>
              <span className="flex items-center gap-1"><Sunset className="h-3 w-3" aria-hidden /> entardecer 18h</span>
              <span className="flex items-center gap-1"><Moon className="h-3 w-3" aria-hidden /> meia-noite 0h</span>
            </div>
            {act.pattern !== "catemeral" && (
              <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
                <FineSlider
                  label={act.pattern === "crepuscular" ? `Amanhecer dele: ${act.startHour}h` : `Acorda / fica ativo às ${act.startHour}h`}
                  value={act.startHour} min={0} max={23} step={1}
                  onChange={(v) => setAct({ startHour: Math.round(v) })} />
                <FineSlider
                  label={act.pattern === "crepuscular" ? `Entardecer dele: ${act.endHour}h` : `Dorme / para às ${act.endHour}h`}
                  value={act.endHour} min={0} max={23} step={1}
                  onChange={(v) => setAct({ endHour: Math.round(v) })} />
              </div>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-[#8fa3c8]">
              {plant
                ? "A rotina fica salva na espécie, passa para as descendentes e evolui devagar com as mutações."
                : "A rotina fica salva na espécie, passa para os filhotes e evolui devagar: uma espécie diurna pode virar crepuscular e depois noturna ao longo dos milhões de anos. Predador e presa com horários opostos quase não se encontram — um dorme enquanto o outro caça."}
            </p>
          </Section>
        </>
      );
    }
    // jeito
    return (
      <>
        {!plant && (
          <div className="mb-4 rounded-xl bg-[#123324] px-3 py-3">
            <p className="flex items-center gap-2 font-semibold text-[#c9ecd2]">
              <UtensilsCrossed className="h-4 w-4" aria-hidden /> Dieta: {g.diet === "herbivore" ? "herbívoro" : g.diet === "carnivore" ? "carnívoro" : g.diet === "omnivore" ? "onívoro" : "filtrador"}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#a7c9ae]">
              {programmedDietLines(g, allSpecies).length > 0
                ? programmedDietLines(g, allSpecies).join(" · ")
                : "Nada programado ainda — ele come o que encontrar na região."}
            </p>
            <button type="button" onClick={() => pickCategory("dieta")}
              aria-label="Abrir a categoria Dieta para programar o que ele come"
              className="mt-2 w-full rounded-xl bg-[#2dd4bf] px-3 py-2.5 text-sm font-semibold text-[#04241f]">
              Programar a dieta: qual animal ou qual fruta ele come
            </button>
          </div>
        )}
        <div className="mb-4 rounded-xl bg-[#1b1e3d] px-3 py-3">
          <p className="flex items-center gap-2 font-semibold text-[#d6d2ff]">
            <Clock className="h-4 w-4" aria-hidden /> Rotina: {activityLabel(normalizeActivitySchedule(g.activity, g.nightVision))}
          </p>
          <button type="button" onClick={() => pickCategory("rotina")}
            aria-label="Abrir a categoria Rotina para decidir se ele é diurno ou noturno e em que horas fica ativo"
            className="mt-2 w-full rounded-xl bg-[#2dd4bf] px-3 py-2.5 text-sm font-semibold text-[#04241f]">
            Programar a rotina: diurno ou noturno, e os horários
          </button>
        </div>
        <div className="mb-4 rounded-xl bg-[#0a1f2e] px-3 py-3">
          <p className="flex items-center gap-2 font-semibold text-[#a5f3fc]">
            <Lightbulb className="h-4 w-4" aria-hidden /> Brilho: {hasBioluminescence(g) ? bioluminescenceLabel(g) : "sem estruturas bioluminescentes"}
          </p>
          <button type="button" onClick={() => pickCategory("brilho")}
            aria-label="Abrir a categoria Brilho para colocar estruturas bioluminescentes que brilham no escuro"
            className="mt-2 w-full rounded-xl bg-[#164e63] px-3 py-2.5 text-sm font-semibold text-[#cffafe]">
            Estruturas bioluminescentes: brilhar no escuro
          </button>
        </div>
        <div className="mb-4 rounded-xl bg-[#2a1638] px-3 py-3">
          <p className="flex items-center gap-2 font-semibold text-[#f0abfc]">
            <Users className="h-4 w-4" aria-hidden /> Família: {families.find((f) => f.id === editor.familyId)?.name ?? "sem família"}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#d8b4fe]">
            Só espécies da mesma família cruzam entre si — é assim que um rato nunca reproduz com um
            elefante. Sem família, {plant ? "ela" : "ele"} não cruza com nenhuma outra espécie.
            {families.length === 0
              ? " Este mundo ainda não tem famílias: crie e edite na aba Espécies, em Famílias."
              : " Dá para adicionar ou tirar espécies das famílias na aba Espécies."}
          </p>
          <label className="mt-2 block text-xs text-[#d8b4fe]" htmlFor="familia-editor">
            Família {plant ? "desta planta" : "deste animal"}
          </label>
          <select id="familia-editor" value={editor.familyId ?? ""}
            onChange={(e) => setEditor({ ...editor, familyId: e.target.value === "" ? null : Number(e.target.value) })}
            className="mt-1 w-full rounded-xl bg-[#16213a] px-3 py-2.5 text-sm text-[#e8edf7] outline-none">
            <option value="">Sem família</option>
            {families.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({allSpecies.filter((s) => s.familyId === f.id && !s.extinct && s.stage === "multi").length} espécies vivas)
              </option>
            ))}
          </select>
        </div>
        <Section title="Jeito de viver">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {!plant && <FineSlider label="Velocidade" value={g.speed} min={0.1} max={1.4} step={0.05} onChange={(v) => set({ speed: v })} />}
            {!plant && <FineSlider label="Agressividade" value={g.aggression} min={0} max={1} step={0.05} onChange={(v) => set({ aggression: v })} />}
            <FineSlider label={plant ? "Cresce em bosques" : "Sociabilidade"} value={g.social} min={0} max={1} step={0.05} onChange={(v) => set({ social: v })} />
            {!plant && <FineSlider label={`Raciocínio ${Math.round(g.reasoning * 100)}%`} value={g.reasoning} min={0} max={2} step={0.05} onChange={(v) => set({ reasoning: v, intelligence: Math.min(1, v) })} />}
            {!plant && <FineSlider label="Visão noturna" value={g.nightVision} min={0} max={1} step={0.05} onChange={(v) => set({ nightVision: v })} />}
            <FineSlider label="Resistência ao frio" value={g.coldResist} min={0} max={1} step={0.05} onChange={(v) => set({ coldResist: v })} />
          </div>
          {!plant && (
            <p className="mt-2 text-[11px] leading-relaxed text-[#8fa3c8]">
              Sociabilidade manda na vida em grupo: {g.social < 0.35
                ? "pouco sociável assim, ele anda sozinho e espaçado dos da mesma espécie, inclusive migrando."
                : `sociável assim, ele anda em ${g.habitat === "water" ? "cardume" : "bando"} coeso${g.social > 0.75 ? " e grande" : ""}, na rotina e na migração.`}
            </p>
          )}
          {!plant && (
            <div className="mt-3">
              <KaometroPanel genome={g} />
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#8fa3c8]">
                O controle de Velocidade e o corpo (porte, pernas, nadadeiras) decidem a cadência de
                passos/batidas — e é ela que vira kaometros por segundo na superfície, andando,
                correndo, voando ou nadando.
              </p>
            </div>
          )}
        </Section>
        {!plant && (
          <Section title="Raciocínio: irracional ou racional?" hint={`Agora: ${reasoningTier(g.reasoning)} (${Math.round(g.reasoning * 100)}%). Irracional vive de instinto e tentativa e erro. A partir de 70% ele é RACIONAL: planeja a caça, lembra onde ficam água, comida e presas do cardápio, coopera, avisa perigo e ensina os filhotes. Sapiente (160%+) usa ferramentas, constrói abrigos e guarda comida. O raciocínio também evolui sozinho, devagar, com as mutações.`}>
            <TileGrid>
              {tile("Irracional", "body", g.reasoning < 0.45, () => set({ reasoning: 0.15, intelligence: 0.15 }))}
              {tile("Esperto", "eye", g.reasoning >= 0.45 && g.reasoning < 0.7, () => set({ reasoning: 0.55, intelligence: 0.55 }))}
              {tile("Racional", "brain", g.reasoning >= 0.7 && g.reasoning < 1.6, () => set({ reasoning: 1, intelligence: 1 }))}
              {tile("Sapiente", "brain", g.reasoning >= 1.6, () => set({ reasoning: 1.85, intelligence: 1 }))}
            </TileGrid>
          </Section>
        )}
        <p className="flex items-start gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-xs leading-relaxed text-[#8fa3c8]">
          <Wind className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {plant
            ? "A planta evolui a partir daqui: copa, folhas e frutos mudam com as mutações herdadas ao longo dos milhões de anos."
            : "O animal evolui a partir deste corpo: peças, postura e até a forma da coluna mudam aos poucos com as mutações herdadas."}
        </p>
      </>
    );
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#0b1120] text-[#e8edf7]" role="dialog" aria-label={plant ? "Criador de plantas" : "Criador de criaturas"}>
      {/* Top bar: close, name plaque, random, save */}
      <div className="flex items-center gap-2 px-3 pb-2 pt-[max(0.6rem,env(safe-area-inset-top))]">
        <button type="button" onClick={onCancel} aria-label="Cancelar edição" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#16213a]">
          <X className="h-5 w-5" aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor="sp-name">Nome da espécie</label>
          <input
            id="sp-name" {...FIELDS.createSpecies.name}
            className="w-full rounded-full bg-[#16213a] px-4 py-2.5 text-center font-semibold outline-none placeholder:font-normal placeholder:text-[#8fa3c8]"
            placeholder={plant ? "Nome da planta" : "Nome da criatura"}
            value={editor.name}
            onChange={(e) => setEditor({ ...editor, name: e.target.value })}
          />
        </div>
        <button
          type="button" aria-label="Genoma aleatório, com peças novas"
          onClick={() => set(plant
            ? { ...randomPlantGenome(mulberry32(Date.now() % 99991), g.habitat), body: g.body }
            : { ...randomMultiGenome(mulberry32(Date.now() % 99991), g.habitat), body: g.body })}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#16213a] text-[#2dd4bf]"
        >
          <Dices className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" onClick={onSave} className="shrink-0 rounded-full bg-[#ffb454] px-4 py-2.5 font-semibold text-[#1a1206]">
          {editor.speciesId == null ? "Criar" : "Salvar"}
        </button>
      </div>
      {error && <p role="alert" className="px-4 pb-1 text-center text-sm text-[#ff9a9e]">{error}</p>}
      {editor.speciesId == null && (
        <div className="flex gap-1.5 px-3 pb-2" role="group" aria-label="Tipo de ser vivo">
          <button type="button" aria-pressed={!plant}
            onClick={() => { pickCategory("corpo"); setEditor({ ...editor, genome: { ...randomMultiGenome(mulberry32(Date.now() % 100000), g.habitat === "water" ? "water" : "land"), body: g.body } }); }}
            className={`flex-1 rounded-full px-3 py-2 text-sm ${!plant ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
            Animal
          </button>
          <button type="button" aria-pressed={plant}
            onClick={() => { pickCategory("corpo"); setEditor({ ...editor, genome: { ...randomPlantGenome(mulberry32(Date.now() % 100000), "land"), body: g.body } }); }}
            className={`flex-1 rounded-full px-3 py-2 text-sm ${plant ? "bg-[#4ade80] font-semibold text-[#0c2410]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
            Planta / árvore
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col landscape:flex-row">
        {/* Centre stage: clearing + pedestal */}
        <section
          aria-label="Palco da criatura"
          className="relative order-1 min-h-[230px] flex-1 overflow-hidden landscape:order-2 landscape:min-h-0"
          style={{
            background: previewDark
              ? "linear-gradient(180deg,#020617 0%,#071426 42%,#0a1f1c 68%,#04120d 100%)"
              : "linear-gradient(180deg,#b8d4e8 0%,#d9e8dd 42%,#a8bf7a 62%,#7d9b4a 100%)",
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); dragApplyRef.current?.(); dragApplyRef.current = null; }}
        >
          <div aria-hidden className={`pointer-events-none absolute -left-10 top-6 h-28 w-28 rounded-full blur-md ${previewDark ? "bg-[#0d2b1f] opacity-80" : "bg-[#5d7d3a] opacity-70"}`} />
          <div aria-hidden className={`pointer-events-none absolute -right-8 top-10 h-32 w-32 rounded-full blur-md ${previewDark ? "bg-[#0a2436] opacity-80" : "bg-[#4c6b30] opacity-70"}`} />
          <div aria-hidden className={`pointer-events-none absolute left-[18%] top-4 h-8 w-24 rounded-full blur-md ${previewDark ? "bg-[#1e3a5f] opacity-50" : "bg-white opacity-70"}`} />
          <div aria-hidden className={`pointer-events-none absolute right-[22%] top-8 h-6 w-20 rounded-full blur-md ${previewDark ? "bg-[#17304f] opacity-45" : "bg-white opacity-60"}`} />
          {previewDark && (
            <div aria-hidden className="pointer-events-none absolute inset-0 opacity-70"
              style={{ backgroundImage: "radial-gradient(circle at 12% 18%, #fff 0 1px, transparent 1.5px), radial-gradient(circle at 32% 8%, #cfe8ff 0 1px, transparent 1.5px), radial-gradient(circle at 58% 15%, #fff 0 1px, transparent 1.5px), radial-gradient(circle at 78% 7%, #cfe8ff 0 1px, transparent 1.5px), radial-gradient(circle at 90% 22%, #fff 0 1px, transparent 1.5px), radial-gradient(circle at 45% 26%, #fff 0 1px, transparent 1.5px)" }} />
          )}
          <GenomePreview
            genome={g} fill pedestal skeleton={skeleton && !plant}
            age={previewAge} anim={previewAnim} darkness={previewDark ? 1 : 0}
            onSpineOffsets={(o) => set({ spineOffsets: o })}
            onSkeletonPatch={(patch) => set(patch)}
          />
          {!plant && (
            <div className="absolute left-2 top-2 flex rounded-full bg-[#0b1120d9] p-1 backdrop-blur" role="group" aria-label="Modo de edição">
              <button type="button" aria-pressed={!skeleton} onClick={() => { setSkeleton(false); if (category === "esqueleto") setCategory("corpo"); }}
                className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-sm ${!skeleton ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "text-[#c6d2ea]"}`}>
                Corpo
              </button>
              <button type="button" aria-pressed={skeleton} onClick={() => pickCategory("esqueleto")}
                className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-sm ${skeleton ? "bg-[#38bdf8] font-semibold text-[#082f49]" : "text-[#c6d2ea]"}`}>
                <Bone className="h-4 w-4" aria-hidden /> Esqueleto
              </button>
            </div>
          )}
          <button type="button" onClick={() => setPreviewDark(!previewDark)} aria-pressed={previewDark}
            aria-label={previewDark ? "Ver o palco de dia" : "Ver o palco no escuro, para enxergar a bioluminescência"}
            className={`absolute left-2 flex items-center gap-1.5 rounded-full px-3 py-2 text-sm backdrop-blur ${plant ? "top-2" : "top-14"} ${previewDark ? "bg-[#164e63] font-semibold text-[#cffafe]" : "bg-[#0b1120d9] text-[#c6d2ea]"}`}>
            {previewDark ? <Moon className="h-4 w-4" aria-hidden /> : <Sun className="h-4 w-4" aria-hidden />}
            {previewDark ? "Noite" : "Dia"}
          </button>
          {skeleton && !plant && (
            <p className="pointer-events-none absolute right-2 top-2 max-w-[46%] rounded-xl bg-[#0b1120d9] px-2.5 py-1.5 text-right text-[11px] leading-tight text-[#bae6fd] backdrop-blur">
              {g.spineSegments} vértebras · {spineShapeLabel(g)}
            </p>
          )}
          {!plant && !skeleton && (
            <>
              <div className="absolute right-2 top-2 flex rounded-full bg-[#0b1120d9] p-1 backdrop-blur" role="group" aria-label="Idade do modelo">
                <button type="button" aria-pressed={previewAge === 1} onClick={() => setPreviewAge(1)}
                  className={`rounded-full px-3 py-2 text-sm ${previewAge === 1 ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "text-[#c6d2ea]"}`}>
                  Adulto
                </button>
                <button type="button" aria-pressed={previewAge === 0} onClick={() => setPreviewAge(0)}
                  className={`rounded-full px-3 py-2 text-sm ${previewAge === 0 ? "bg-[#ffb7d5] font-semibold text-[#3d0a24]" : "text-[#c6d2ea]"}`}>
                  Filhote
                </button>
              </div>
              <div className="absolute inset-x-2 bottom-11 flex gap-1 overflow-x-auto pb-1" role="group" aria-label="Animação da criatura">
                {([
                  ["auto", "Automática"], ["idle", "Parado"], ["walk", "Andando"], ["run", "Correndo"],
                  ["swim", "Nadando"], ["fly", "Voando"], ["sleep", "Dormindo"], ["court", "Cortejando"],
                  ["mate", "Acasalando"], ["fight-kin", "Brigando (mesma espécie)"],
                  ["fight-hunt", "Brigando (presa/caçador)"], ["play", "Brincando"],
                ] as [CreatureAnimKind | "auto", string][]).map(([kind, label]) => (
                  <button key={kind} type="button" aria-pressed={previewAnim === kind}
                    onClick={() => setPreviewAnim(kind)}
                    className={`shrink-0 rounded-full px-2.5 py-1.5 text-[11px] font-medium backdrop-blur ${previewAnim === kind ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#0b1120d9] text-[#c6d2ea]"}`}>
                    {label}
                  </button>
                ))}
              </div>
              {previewAge === 0 && (
                <p className="pointer-events-none absolute left-2 top-24 max-w-[52%] rounded-xl bg-[#0b1120d9] px-2.5 py-1.5 text-[11px] leading-tight text-[#ffd9ec] backdrop-blur">
                  Filhote: cabeça e olhos grandes, focinho curto, perninhas curtas, barriga redonda e enfeites ainda brotando. Ele cresce até virar o adulto.
                </p>
              )}
            </>
          )}
        </section>

        {/* Right: attributes */}
        <aside aria-label="Atributos da criatura" className="order-2 shrink-0 bg-[#0e1730] px-3 py-2 landscape:order-3 landscape:w-[212px] landscape:overflow-y-auto landscape:py-3">
          <h2 className="mb-1.5 hidden text-xs font-bold uppercase tracking-wide text-[#8fa3c8] landscape:block">Atributos</h2>
          <div className="grid grid-cols-3 gap-x-3 gap-y-1.5 landscape:grid-cols-1 landscape:gap-y-2.5">
            {attrs.map((a) => (
              <div key={a.label}>
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="flex min-w-0 items-center gap-1 text-[#a9bcdf]">{a.icon}<span className="truncate">{a.label}</span></span>
                  <span aria-hidden className="shrink-0 text-[#ffb454]">{"★".repeat(Math.round(a.value * 5))}<span className="text-[#33456e]">{"★".repeat(5 - Math.round(a.value * 5))}</span></span>
                </div>
                <div className="mt-0.5 h-1.5 rounded-full bg-[#16213a]">
                  <div className="h-full rounded-full bg-[#2dd4bf]" style={{ width: `${Math.round(a.value * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
          {!plant && (
            <p className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-[#ffb454]">
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {kaometroPrimaryLabel(g)}
            </p>
          )}
          {!plant && (
            <p className="mt-2 hidden text-[11px] leading-relaxed text-[#8fa3c8] landscape:block">
              Esqueleto: {g.spineSegments} vértebras, {spineShapeLabel(g)}. Toque em <strong className="text-[#38bdf8]">Esqueleto</strong> para moldar a coluna.
            </p>
          )}
        </aside>

        {/* Left: parts palette */}
        <aside aria-label="Paleta de peças" className="order-3 flex h-[46%] shrink-0 bg-[#101a2e] landscape:order-1 landscape:h-auto landscape:w-[348px]">
          <nav aria-label="Categorias de peças" className="flex w-[60px] shrink-0 flex-col gap-1 overflow-y-auto p-1.5">
            {categories.map((c) => (
              <button key={c.id} type="button" onClick={() => pickCategory(c.id)} aria-pressed={category === c.id}
                aria-label={`Peças de ${c.label}`}
                className={`flex flex-col items-center gap-0.5 rounded-xl px-1 py-2 text-[10px] font-medium ${
                  category === c.id
                    ? c.id === "esqueleto" ? "bg-[#38bdf8] text-[#082f49]" : "bg-[#2dd4bf] text-[#04241f]"
                    : "bg-[#16213a] text-[#a9bcdf]"
                }`}>
                {c.icon}
                {c.label}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto p-3 pb-safe">
            <p className="mb-3 text-xs text-[#8fa3c8]">
              {category === "esqueleto"
                ? "Arraste as vértebras: os ossos, a cabeça e os membros seguem a coluna. Levante a frente até virar bípede."
                : category === "dieta"
                  ? "Decida exatamente o que ele come: qual animal ele caça, ou qual fruta/folha/raiz de qual árvore ele come."
                  : category === "brilho"
                    ? "Estruturas bioluminescentes para brilhar no escuro: escolha onde a luz cresce, a cor, a força e quando ela acende."
                    : "Toque numa peça para colocar na criatura (ou arraste até ela)."}
            </p>
            {paletteBody()}
            <button type="button" onClick={onSave} className="mb-2 w-full rounded-xl bg-[#ffb454] px-4 py-3 font-semibold text-[#1a1206]">
              {editor.speciesId == null ? (plant ? "Criar planta" : "Criar espécie") : "Salvar alterações"}
            </button>
            {editor.speciesId != null && (
              <p className="text-[11px] text-[#8fa3c8]">Editando um ser que já existe: as mudanças valem para a espécie inteira e a evolução continua a partir do novo corpo.</p>
            )}
          </div>
        </aside>
      </div>
      {routePlanner && world && (
        <RoutePlanner
          world={world}
          speciesName={editor.name}
          habitat={g.habitat}
          population={routePlanner.population}
          origin={routePlanner.origin}
          routes={g.migration.routes}
          onChange={(routes) => {
            const plan = g.migration;
            const hasDrawn = routes.some((r) => r.points.length >= 1);
            set({
              migration: {
                ...plan,
                origin: routePlanner.origin,
                routes,
                stops: hasDrawn || drawnRoutes(plan).length > 0 ? [] : plan.stops,
                enabled: hasDrawn ? true : plan.enabled && plan.stops.length >= 2 && drawnRoutes(plan).length === 0,
              },
            });
          }}
          onClose={() => setRoutePlanner(null)}
        />
      )}
    </div>
  );
}

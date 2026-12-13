// Procedural organic low-poly models assembled from the asset catalogue
// in sim.ts. Each genome picks a head shape, eye style, mouth (snout,
// beak, jaw, trunk...), nose, ears/antennae, tail, feet and skin, so no
// two species share the same face; plants pick trunk, canopy, leaves,
// fruit and roots, so no two trees are the same either. The body is a
// lofted tube along a curved spine, with jointed legs, fins, wings,
// horns, spikes and dorsal ornaments — never just recolored primitives.

import * as THREE from "three";
import {
  bioluminescenceLevel, effectiveTilt, normalizeBioluminescence, normalizeBoneOffsets,
  spineOffsetAt, type BonePair, type Genome,
} from "./sim";
import { kaometroProfile, type KaometroProfile } from "./kaometro";

interface Pt { x: number; y: number; z: number }

function hsl(h: number, s: number, l: number): THREE.Color {
  return new THREE.Color().setHSL(((h % 1) + 1) % 1, Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0.02, l)));
}

// Plant materials are SHARED by colour across every tree of a species
// (and across species with the same colour): a forest chunk can then
// merge all its vegetation into a handful of meshes by material
// instead of drawing every leaf cluster of every tree separately —
// thousands of draw calls that melted weak phones. Lambert (not
// Standard) for the same reason: flat low-poly foliage reads the same
// without the per-pixel roughness/specular cost. Materials here are
// never mutated after creation, so sharing them is safe.
const plantMatCache = new Map<string, THREE.MeshLambertMaterial>();
function plantMat(color: THREE.Color, emissive?: THREE.Color): THREE.MeshLambertMaterial {
  const key = color.getHexString() + "|" + (emissive ? emissive.getHexString() : "");
  let mat = plantMatCache.get(key);
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({
      color, flatShading: true,
      ...(emissive ? { emissive } : {}),
    });
    plantMatCache.set(key, mat);
  }
  return mat;
}

// Shared unit geometries for the ~100-asset catalogue: every new part
// (feather, scale plate, coral branch, algae blade, mushroom...) is one
// of these scaled/rotated, so building a forest or a herd never
// allocates a fresh geometry per part — the A21s stays smooth and the
// vegetation merger still collapses chunks by material.
const unitGeoCache = new Map<string, THREE.BufferGeometry>();
function unitGeo(kind: "sphere" | "cone" | "cylinder" | "box" | "torus" | "disc"): THREE.BufferGeometry {
  let geo = unitGeoCache.get(kind);
  if (!geo) {
    geo = kind === "sphere" ? new THREE.SphereGeometry(1, 7, 5)
      : kind === "cone" ? new THREE.ConeGeometry(1, 2, 6)
        : kind === "cylinder" ? new THREE.CylinderGeometry(1, 1, 2, 6)
          : kind === "box" ? new THREE.BoxGeometry(2, 2, 2)
            : kind === "torus" ? new THREE.TorusGeometry(1, 0.22, 5, 12)
              : new THREE.CylinderGeometry(1, 1, 0.18, 9);
    unitGeoCache.set(kind, geo);
  }
  return geo;
}
// One catalogue part: unit geometry scaled to (sx, sy, sz) half-extents.
function part(
  parent: THREE.Object3D, kind: "sphere" | "cone" | "cylinder" | "box" | "torus" | "disc",
  mat: THREE.Material, x: number, y: number, z: number,
  sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(unitGeo(kind), mat);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}
// A tapered segment between two points (antennae, coral branches,
// algae stems, spider legs tips, forked tongues...).
function segPart(
  parent: THREE.Object3D, a: Pt, b: Pt, r0: number, r1: number, mat: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const len = Math.max(0.001, dir.length());
  const mesh = new THREE.Mesh(unitGeo("cylinder"), mat);
  mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  mesh.scale.set((r0 + r1) / 2, len / 2, (r0 + r1) / 2);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

// Loft a tube along spine points. radii[i] = [widthRadius, heightRadius, yOffset].
function loft(points: Pt[], radii: [number, number, number][], radialSegs: number, mat: THREE.Material): THREE.Mesh {
  const verts: number[] = [];
  const idx: number[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(n - 1, i + 1)]!;
    // Frame: forward = spine direction; side = perpendicular in XZ-ish plane.
    const fx = next.x - prev.x, fy = next.y - prev.y, fz = next.z - prev.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    const f = { x: fx / fl, y: fy / fl, z: fz / fl };
    let sx = -f.z, sz = f.x;
    const sl = Math.hypot(sx, sz) || 1;
    sx /= sl; sz /= sl;
    // up = side x forward. The sign matters: with the opposite sign the ring
    // winds backwards, every triangle faces inward, and front-face culling
    // makes the creature render inside-out (ghostly / transparent).
    const ux = -sz * f.y, uy = sz * f.x - sx * f.z, uz = sx * f.y;
    const [rw, rh, yOff] = radii[i]!;
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      verts.push(
        p.x + sx * ca * rw + ux * sa * rh,
        p.y + yOff + uy * sa * rh,
        p.z + sz * ca * rw + uz * sa * rh,
      );
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * (radialSegs + 1) + j;
      const b = a + radialSegs + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  // End caps: without them the tube is an open shell — from the front the
  // snout (and the tail tip / body rear) looked hollow and invisible,
  // because the inside faces are culled. Fan each open ring to its center.
  // Winding follows the side triangles: start cap faces -forward, end cap
  // faces +forward (see the up-vector note above).
  const startCenter = verts.length / 3;
  const p0 = points[0]!;
  verts.push(p0.x, p0.y + radii[0]![2], p0.z);
  for (let j = 0; j < radialSegs; j++) idx.push(startCenter, j, j + 1);
  const endCenter = verts.length / 3;
  const pn = points[n - 1]!;
  verts.push(pn.x, pn.y + radii[n - 1]![2], pn.z);
  const base = (n - 1) * (radialSegs + 1);
  for (let j = 0; j < radialSegs; j++) idx.push(endCenter, base + j + 1, base + j);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Flatten normals a touch for the faceted low-poly read.
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

// A jointed limb with REAL pivots: `root` sits at the hip/shoulder,
// `mid` at the knee/elbow, `end` at the ankle/wrist. The walk cycle
// rotates these joints, so the leg swings from the hip and folds at the
// knee. (The old limb was one group at the ground origin with the
// geometry baked in absolute coordinates — rotating it swung the whole
// leg around a point under the belly, tearing it off the body and
// burying the foot: the "pernas todas bugadas" bug.)
export interface LimbRig {
  root: THREE.Group; // hip / shoulder pivot
  mid: THREE.Group; // knee / elbow pivot
  end: THREE.Group; // ankle / wrist pivot (foot or hand)
  side: -1 | 1;
  phase: number; // gait phase offset for this limb, radians
  length: number; // hip-to-foot reach, world units
  attachT: number; // where along the spine (0 = hips, 1 = shoulders) this limb hangs from
  // Which moulded bones drive this limb's joints in skeleton mode: a leg
  // pair (rear -> front) or the true arms. A front leg lifted off the
  // ground by a raised spine is still its leg pair's bones.
  boneKind: "leg" | "arm";
  pair: number;
}

function limb(
  from: Pt, mid: Pt, to: Pt, r0: number, r1: number, mat: THREE.Material,
  footStyle: Genome["footStyle"] = "patas", darkMat?: THREE.Material,
  side: -1 | 1 = 1, phase = 0, attachT = 0.5,
): LimbRig {
  const seg = (a: Pt, b: Pt, ra: number, rb: number) => {
    const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = dir.length();
    const geo = new THREE.CylinderGeometry(rb, ra, len, 6, 1);
    geo.translate(0, len / 2, 0);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(a.x, a.y, a.z);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    m.castShadow = true;
    return m;
  };
  const root = new THREE.Group();
  root.position.set(from.x, from.y, from.z);
  const midRel: Pt = { x: mid.x - from.x, y: mid.y - from.y, z: mid.z - from.z };
  const toRel: Pt = { x: to.x - mid.x, y: to.y - mid.y, z: to.z - mid.z };
  root.add(seg({ x: 0, y: 0, z: 0 }, midRel, r0, r0 * 0.75));
  const knee = new THREE.Group();
  knee.position.set(midRel.x, midRel.y, midRel.z);
  knee.add(seg({ x: 0, y: 0, z: 0 }, toRel, r0 * 0.75, r1));
  const ankle = new THREE.Group();
  ankle.position.set(toRel.x, toRel.y, toRel.z);
  // Feet are an asset too: soft paws, clawed toes, hooves or flat feet.
  if (footStyle === "garras") {
    for (const dx of [-0.7, 0, 0.7]) {
      const claw = new THREE.Mesh(new THREE.ConeGeometry(r1 * 0.42, r1 * 2.4, 5), darkMat ?? mat);
      claw.position.set(dx * r1 * 0.9, r1 * 0.25, r1 * 1.1);
      claw.rotation.x = Math.PI / 2.25;
      claw.rotation.z = -dx * 0.35;
      ankle.add(claw);
    }
    const pad = new THREE.Mesh(new THREE.SphereGeometry(r1 * 1.35, 6, 5), mat);
    pad.scale.set(1.25, 0.5, 1.4);
    ankle.add(pad);
  } else if (footStyle === "cascos") {
    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(r1 * 1.25, r1 * 1.45, r1 * 1.5, 7), darkMat ?? mat);
    hoof.position.set(0, r1 * 0.4, r1 * 0.3);
    hoof.scale.z = 1.35;
    ankle.add(hoof);
  } else if (footStyle === "pes-chatos") {
    const foot = new THREE.Mesh(new THREE.SphereGeometry(r1 * 1.9, 7, 5), mat);
    foot.position.set(0, 0, r1 * 0.5);
    foot.scale.set(1.5, 0.32, 1.9);
    ankle.add(foot);
  } else if (footStyle === "patas-ave") {
    // Três dedos para frente com garra + um para trás.
    for (const dx of [-0.85, 0, 0.85]) {
      part(ankle, "cone", darkMat ?? mat, dx * r1 * 1.15, r1 * 0.1, r1 * 1.5,
        r1 * 0.34, r1 * 1.15, r1 * 0.34, Math.PI / 2.15, 0, -dx * 0.4);
    }
    part(ankle, "cone", darkMat ?? mat, 0, r1 * 0.1, -r1 * 0.9,
      r1 * 0.3, r1 * 0.8, r1 * 0.3, -Math.PI / 2.3);
    part(ankle, "sphere", mat, 0, r1 * 0.35, 0, r1 * 0.95, r1 * 0.55, r1 * 0.95);
  } else if (footStyle === "patas-membrana") {
    // Pé de pato: leque achatado com membrana entre os dedos.
    part(ankle, "sphere", darkMat ?? mat, 0, 0, r1 * 0.9, r1 * 1.9, r1 * 0.2, r1 * 1.7);
    for (const dx of [-0.9, 0, 0.9]) {
      part(ankle, "cone", mat, dx * r1 * 1.3, r1 * 0.22, r1 * 1.9,
        r1 * 0.3, r1 * 0.95, r1 * 0.3, Math.PI / 2.1, 0, -dx * 0.35);
    }
  } else if (footStyle === "patas-inseto" || footStyle === "patas-aranha") {
    // Ponta fina e segmentada, com duas garrinhas — inseto/aranha não
    // tem "pé", a perna termina em ponta.
    part(ankle, "cone", darkMat ?? mat, 0, -r1 * 0.5, r1 * 0.35,
      r1 * 0.42, r1 * 1.15, r1 * 0.42, 0.5);
    for (const dx of [-0.55, 0.55]) {
      part(ankle, "cone", darkMat ?? mat, dx * r1 * 0.8, -r1 * 1.05, r1 * 0.85,
        r1 * 0.2, r1 * 0.62, r1 * 0.2, Math.PI / 2.4, 0, -dx * 0.5);
    }
    if (footStyle === "patas-aranha") {
      part(ankle, "sphere", mat, 0, r1 * 0.3, -r1 * 0.2, r1 * 0.8, r1 * 0.65, r1 * 0.8);
    }
  } else if (footStyle === "patas-ventosa") {
    // Dedos com almofadas redondas (perereca/osga).
    for (const dx of [-1, -0.35, 0.35, 1]) {
      part(ankle, "sphere", mat, dx * r1 * 1.25, 0, r1 * (1.25 - Math.abs(dx) * 0.35),
        r1 * 0.52, r1 * 0.3, r1 * 0.52);
    }
    part(ankle, "sphere", mat, 0, r1 * 0.15, 0, r1 * 1.15, r1 * 0.42, r1 * 1.15);
  } else if (footStyle === "cascos-fendidos") {
    for (const dx of [-0.62, 0.62]) {
      part(ankle, "cylinder", darkMat ?? mat, dx * r1 * 0.95, r1 * 0.42, r1 * 0.35,
        r1 * 0.78, r1 * 0.8, r1 * 1.05);
    }
  } else {
    const foot = new THREE.Mesh(new THREE.SphereGeometry(r1 * 1.5, 6, 5), mat);
    foot.scale.set(1.4, 0.5, 1.7);
    ankle.add(foot);
  }
  knee.add(ankle);
  root.add(knee);
  const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  return { root, mid: knee, end: ankle, side, phase, length, attachT, boneKind: "leg", pair: 0 };
}

// The standard gait ("modo padrão de andar"): which legs move together.
// 2 legs alternate; 4 legs move in diagonal pairs (front-left with
// hind-right — the trot/walk every quadruped uses); 6 legs use the
// alternating tripod; 8 legs ripple in a wave down each side. Pairs are
// counted rear-to-front, sideIdx 0 = left, 1 = right.
function gaitPhase(pairs: number, pair: number, sideIdx: number): number {
  if (pairs >= 4) return sideIdx * Math.PI + pair * (Math.PI / 2);
  return ((pair + sideIdx) % 2) * Math.PI;
}

// Wrap a group whose children were built in absolute coordinates so it
// rotates around `pivot` (neck base, tail base) instead of the origin.
function pivotize(group: THREE.Group, pivot: Pt): THREE.Group {
  const inner = new THREE.Group();
  for (const child of [...group.children]) inner.add(child);
  inner.position.set(-pivot.x, -pivot.y, -pivot.z);
  const outer = new THREE.Group();
  outer.position.set(pivot.x, pivot.y, pivot.z);
  outer.add(inner);
  return outer;
}

export interface WingRig {
  obj: THREE.Group; // shoulder pivot: rotation.z flaps, rotation.y folds back
  side: -1 | 1;
}
export interface FinRig {
  obj: THREE.Object3D;
  side: -1 | 0 | 1; // 0 = dorsal fin
  restX: number;
  restZ: number;
}
export interface EarRig {
  obj: THREE.Object3D;
  side: -1 | 1;
  restX: number;
  restZ: number;
}
export interface EyeRig {
  obj: THREE.Object3D; // eye + iris + highlight, blinked by scaling Y
  restScaleY: number;
}

// Bioluminescent organs: emissive cores wrapped in additive halos. The
// cores are pale organs by day and burn with the genome's colour as the
// darkness rises; the halos are what makes the light read as GLOW (and
// spill onto the night) instead of just bright paint. Three core
// materials with phase offsets let neighbouring organs pulse/flash out
// of sync without a material per organ.
export interface GlowRig {
  cores: THREE.MeshStandardMaterial[];
  halos: { mesh: THREE.Mesh; baseScale: THREE.Vector3; phase: number }[];
  haloMat: THREE.MeshBasicMaterial | null;
}

export function emptyGlowRig(): GlowRig {
  return { cores: [], halos: [], haloMat: null };
}

interface GlowKit {
  rig: GlowRig;
  core: (phase?: number) => THREE.MeshStandardMaterial;
  haloMat: THREE.MeshBasicMaterial;
  stalkMat: THREE.MeshStandardMaterial;
  orb: (parent: THREE.Object3D, pos: Pt, radius: number, phase?: number, squashY?: number) => THREE.Mesh;
  stalk: (parent: THREE.Object3D, from: Pt, to: Pt, radius: number) => void;
}

function makeGlowKit(g: Genome, stalkColor: THREE.Color): GlowKit {
  const bio = normalizeBioluminescence(g.bioluminescence);
  const glowColor = hsl(bio.hue, 0.92, 0.62);
  const cores = [0, 1, 2].map(() => new THREE.MeshStandardMaterial({
    color: hsl(bio.hue, 0.55, 0.72),
    roughness: 0.35,
    flatShading: true,
    emissive: glowColor.clone(),
    emissiveIntensity: 0.25,
  }));
  const haloMat = new THREE.MeshBasicMaterial({
    color: glowColor.clone(),
    transparent: true,
    opacity: 0.1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const stalkMat = new THREE.MeshStandardMaterial({ color: stalkColor, roughness: 0.9, flatShading: true });
  const rig: GlowRig = { cores, halos: [], haloMat };
  // Shared unit spheres scaled per organ: a forest of glowing trees
  // must not allocate a fresh geometry for every photophore.
  const coreGeo = new THREE.SphereGeometry(1, 7, 5);
  const haloGeo = new THREE.SphereGeometry(1, 8, 6);
  const orb = (parent: THREE.Object3D, pos: Pt, radius: number, phase = 0, squashY = 1) => {
    const core = new THREE.Mesh(
      coreGeo,
      cores[Math.abs(Math.round(phase * 3)) % cores.length]!,
    );
    core.position.set(pos.x, pos.y, pos.z);
    core.scale.set(radius, radius * squashY, radius);
    core.castShadow = false;
    core.name = "bioluminescence";
    parent.add(core);
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.copy(core.position);
    halo.scale.set(radius * 2.35, radius * 2.35 * squashY, radius * 2.35);
    halo.castShadow = false;
    halo.name = "bioluminescence";
    halo.renderOrder = 5;
    parent.add(halo);
    rig.halos.push({ mesh: halo, baseScale: halo.scale.clone(), phase });
    return core;
  };
  const stalk = (parent: THREE.Object3D, from: Pt, to: Pt, radius: number) => {
    const dir = new THREE.Vector3(to.x - from.x, to.y - from.y, to.z - from.z);
    const len = Math.max(0.001, dir.length());
    const geo = new THREE.CylinderGeometry(radius * 0.65, radius, len, 5);
    geo.translate(0, len / 2, 0);
    const mesh = new THREE.Mesh(geo, stalkMat);
    mesh.position.set(from.x, from.y, from.z);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = false;
    parent.add(mesh);
  };
  return {
    rig,
    core: (phase = 0) => cores[Math.abs(Math.round(phase * 3)) % cores.length]!,
    haloMat,
    stalkMat,
    orb,
    stalk,
  };
}

// Drive one model's light organs for this frame. `darkness` 0 = full
// day, 1 = full night (deep water counts as dark); `excitement` 0 at
// rest, 1 fleeing/fighting/courting. Returns the level so callers can
// feed pooled point lights for the nearest glowing beings.
export function updateBioluminescence(
  glow: GlowRig | null | undefined,
  g: Genome,
  darkness: number,
  time: number,
  excitement = 0,
  seed = 0,
): number {
  const level = bioluminescenceLevel(g, darkness, time, excitement, seed);
  if (!glow || glow.cores.length === 0) return level;
  const bio = normalizeBioluminescence(g.bioluminescence);
  glow.cores.forEach((mat, i) => {
    // Neighbouring organs breathe/flash slightly out of phase.
    const shifted = bioluminescenceLevel(g, darkness, time + i * 0.37, excitement, seed + i * 0.21);
    mat.emissiveIntensity = 0.08 + shifted * (1.5 + bio.intensity * 2.4);
  });
  if (glow.haloMat) {
    glow.haloMat.opacity = Math.min(0.5, level * (0.16 + bio.intensity * 0.3));
  }
  for (const halo of glow.halos) {
    const swell = 0.82 + level * 0.55 + Math.sin(time * 2.4 + halo.phase * 6.28 + seed * 6.28) * 0.07 * level;
    halo.mesh.scale.set(
      halo.baseScale.x * swell,
      halo.baseScale.y * swell,
      halo.baseScale.z * swell,
    );
    halo.mesh.visible = level > 0.025;
  }
  return level;
}

export interface CreatureRig {
  group: THREE.Group;
  legs: LimbRig[];
  arms: LimbRig[];
  tail: THREE.Object3D | null;
  head: THREE.Object3D | null;
  wings: WingRig[];
  fins: FinRig[];
  ears: EarRig[];
  eyes: EyeRig[];
  glow: GlowRig; // bioluminescent organs (empty when the species has none)
  bodyHeight: number;
  // Walk-cycle data: the torso bobs/rolls around its rest transform.
  // strideLength is ONE passo in world units, fixed by the kaometro
  // rule for this porte (5/3/2 passos per kaometro), and hipSwing is
  // the leg swing that makes the foot travel exactly that passo — so
  // advancing the phase by distance travelled never slides the feet,
  // walking or running (running is the same passo, faster cadence).
  torso: THREE.Group;
  torsoRestY: number;
  torsoRestPos: THREE.Vector3;
  torsoRestQuat: THREE.Quaternion;
  legLength: number;
  strideLength: number;
  hipSwing: number;
  // The species' kaometro profile (porte, passos/kaometro, speeds in
  // kaometros/s per medium), cached on the rig so the surface loop
  // never recomputes it per frame.
  kaometro: KaometroProfile;
  // Rest pitch of the head group, from the slope of the front of the
  // spine: a spine sculpted rising to the shoulders carries the head
  // pitched up with it. Behaviour animation adds its bob/graze on top.
  headRestPitch: number;
  // 0 = newborn proportions, 1 = adult. A filhote is NOT just a scaled
  // adult: buildCreature(age) gives it a bigger head and eyes, shorter
  // snout/neck/legs, a rounder belly, stubby ornaments and softer
  // colours, and the proportions melt into the adult as age -> 1.
  age: number;
  baby: number;
  isPlant: boolean;
  // Animation crossfade state (see poseCreature).
  animKind: CreatureAnimKind | null;
  animPrevKind: CreatureAnimKind | null;
  animBlend: number;
}

// ------------------------------------------------------------------
// Living animation. One pose system for everything an animal does:
// idle (parado), walk, run (gallop), swim, fly, sleep, court/mate,
// fight with its own kind, fight with prey/hunter, plus eat, drink,
// groom, play, care, alert and dead. Each kind computes a full-body
// Pose (legs, arms, torso, head, tail, wings, fins, ears, eyes,
// breathing); switching kinds crossfades over ~0.4s so nothing snaps.
// The caller owns behaviour (SurfaceView states); this owns the body.
// ------------------------------------------------------------------
export type CreatureAnimKind =
  | "idle" | "walk" | "run" | "swim" | "fly" | "sleep" | "rest"
  | "court" | "mate" | "fight-kin" | "fight-hunt"
  | "eat" | "drink" | "groom" | "play" | "care" | "alert" | "dead";

export interface CreatureAnimInput {
  kind: CreatureAnimKind;
  time: number; // seconds, continuous
  phase?: number; // gait cycle, advanced by distance travelled
  speed?: number; // 0 standing .. 1 walk pace .. ~1.7 sprint
  seed?: number; // per-individual offset so a herd never moves in sync
  dt?: number; // frame delta for the crossfade
  bank?: number; // roll while turning (flight / swimming)
}

interface Pose {
  legHip: number[]; legKnee: number[]; legAnkle: number[];
  armHip: number[]; armKnee: number[]; armAnkle: number[];
  torsoX: number; torsoY: number; torsoZ: number;
  pitch: number; yaw: number; roll: number;
  headPitch: number; headYaw: number;
  tailYaw: number; tailPitch: number;
  wingFlap: number; wingFold: number; // flap + = tips up; fold 0 spread .. 1 tucked
  finPaddle: number; finFlare: number;
  eyeOpen: number; earPin: number; earFlick: number;
  breath: number; // -1 exhaled .. 1 inhaled
}

// Hip swing is per-rig now (rig.hipSwing): the swing that makes one
// passo cover exactly its kaometro fraction for this porte/leg length.
const _poseQuat = new THREE.Quaternion();
const _poseEuler = new THREE.Euler();
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => { const c = clamp01(t); return c * c * (3 - 2 * c); };
// A smooth bump that rises at `a` and falls by `b` (x in 0..1).
const pulse = (x: number, a: number, b: number) =>
  smooth((x - a) / Math.max(0.001, (b - a) * 0.45)) * (1 - smooth((x - (a + b) / 2) / Math.max(0.001, (b - a) * 0.55)));

function restPose(rig: CreatureRig): Pose {
  return {
    legHip: rig.legs.map(() => 0), legKnee: rig.legs.map(() => 0), legAnkle: rig.legs.map(() => 0),
    armHip: rig.arms.map(() => 0), armKnee: rig.arms.map(() => 0), armAnkle: rig.arms.map(() => 0),
    torsoX: 0, torsoY: 0, torsoZ: 0, pitch: 0, yaw: 0, roll: 0,
    headPitch: 0, headYaw: 0, tailYaw: 0, tailPitch: 0,
    wingFlap: 0, wingFold: 0, finPaddle: 0, finFlare: 0,
    eyeOpen: 1, earPin: 0, earFlick: 0, breath: 0,
  };
}

function blendPose(a: Pose, b: Pose, t: number): Pose {
  const arr = (x: number[], y: number[]) => x.map((v, i) => lerp(v, y[i] ?? v, t));
  return {
    legHip: arr(a.legHip, b.legHip), legKnee: arr(a.legKnee, b.legKnee), legAnkle: arr(a.legAnkle, b.legAnkle),
    armHip: arr(a.armHip, b.armHip), armKnee: arr(a.armKnee, b.armKnee), armAnkle: arr(a.armAnkle, b.armAnkle),
    torsoX: lerp(a.torsoX, b.torsoX, t), torsoY: lerp(a.torsoY, b.torsoY, t), torsoZ: lerp(a.torsoZ, b.torsoZ, t),
    pitch: lerp(a.pitch, b.pitch, t), yaw: lerp(a.yaw, b.yaw, t), roll: lerp(a.roll, b.roll, t),
    headPitch: lerp(a.headPitch, b.headPitch, t), headYaw: lerp(a.headYaw, b.headYaw, t),
    tailYaw: lerp(a.tailYaw, b.tailYaw, t), tailPitch: lerp(a.tailPitch, b.tailPitch, t),
    wingFlap: lerp(a.wingFlap, b.wingFlap, t), wingFold: lerp(a.wingFold, b.wingFold, t),
    finPaddle: lerp(a.finPaddle, b.finPaddle, t), finFlare: lerp(a.finFlare, b.finFlare, t),
    eyeOpen: lerp(a.eyeOpen, b.eyeOpen, t), earPin: lerp(a.earPin, b.earPin, t),
    earFlick: lerp(a.earFlick, b.earFlick, t), breath: lerp(a.breath, b.breath, t),
  };
}

function computePose(
  rig: CreatureRig, kind: CreatureAnimKind,
  time: number, phase: number, speed: number, seed: number, bank: number,
): Pose {
  const p = restPose(rig);
  const t = time + seed * 7.31;
  const u = Math.max(0.22, rig.bodyHeight * 0.34); // body-size unit for offsets
  const legPairs = rig.legs.reduce((m, l) => Math.max(m, l.pair + 1), 0);
  // Blinking: a quick dip every few seconds, offset per individual.
  const blinkCycle = (t + seed * 3.1) % 3.9;
  p.eyeOpen = blinkCycle < 0.14 ? 0.08 + 0.92 * Math.abs(blinkCycle - 0.07) / 0.07 : 1;
  // Ear flicks: a short shiver now and then, never metronomic.
  const flickCycle = (t * 0.21 + seed) % 1;
  p.earFlick = flickCycle < 0.09
    ? Math.sin((flickCycle / 0.09) * Math.PI * 3) * 0.32 * (1 - flickCycle / 0.09) : 0;
  p.breath = Math.sin(t * 1.55);
  p.wingFold = 0.9; // on the ground, wings rest folded unless displaying
  p.tailYaw = Math.sin(t * 1.7) * 0.22;

  // The standard gait ("modo padrão de andar") and the gallop. Walk:
  // biped alternates, quadruped diagonal pairs, 6 legs tripod, 8 wave
  // (leg.phase carries that pattern). Run: a quadruped gathers and
  // extends — hind pair together, front pair together half a cycle
  // later, spine flexing, with a suspension bounce; bipeds stride
  // longer and pump their arms; many-legged bodies ripple faster.
  const gait = (amt: number, runAmt: number) => {
    rig.legs.forEach((leg, i) => {
      let offset = leg.phase;
      if (legPairs === 2) {
        const gallop = (leg.pair === 0 ? 0 : Math.PI) + (leg.side < 0 ? 0 : 0.45);
        // Blend offsets the short way around the cycle.
        let d = gallop - leg.phase;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        offset = leg.phase + d * runAmt;
      }
      const cyc = phase + offset;
      // The passo has the SAME length walking and running (kaometro
      // rule): the hip swing is the one that makes the foot cover
      // exactly one passo, and running only raises the cadence.
      const swing = rig.hipSwing * amt;
      const hip = -swing * Math.sin(cyc);
      const lift = Math.max(0, Math.cos(cyc));
      const knee = (0.9 + 0.55 * runAmt) * amt * lift * lift * (3 - 2 * lift)
        + runAmt * amt * 0.3 * Math.max(0, -Math.sin(cyc));
      p.legHip[i] = hip;
      p.legKnee[i] = knee;
      p.legAnkle[i] = -(hip + knee) * 0.55 + runAmt * amt * 0.3 * Math.max(0, Math.sin(cyc));
    });
    rig.arms.forEach((arm, i) => {
      const cyc = phase + arm.phase;
      const shoulder = -lerp(0.38, 0.72, runAmt) * amt * Math.sin(cyc)
        + (1 - amt) * Math.sin(t * 0.9 + arm.phase) * 0.04;
      const elbow = -amt * (0.3 + 0.3 * runAmt + 0.25 * Math.max(0, Math.cos(cyc)));
      p.armHip[i] = shoulder;
      p.armKnee[i] = elbow;
      p.armAnkle[i] = -(shoulder + elbow) * 0.3;
    });
    if (rig.legs.length > 0) {
      const walkBob = Math.sin(phase * 2) * 0.03 * rig.legLength * amt;
      const runBob = Math.sin(phase + 0.7) * 0.1 * rig.legLength * amt;
      p.torsoY += lerp(walkBob, runBob, runAmt);
      p.pitch += lerp(Math.sin(phase * 2 + 0.6) * 0.018, Math.sin(phase) * 0.15, runAmt) * amt;
      p.roll += lerp(Math.sin(phase) * 0.035, Math.sin(phase) * 0.018, runAmt) * amt;
      p.headPitch += lerp(Math.sin(phase * 2 + 1.2) * 0.03, Math.sin(phase + 2.4) * 0.09 - 0.05, runAmt) * amt;
    }
  };
  const foldLegs = (hip: number, knee: number, ankle: number, frontHip?: number) => {
    rig.legs.forEach((leg, i) => {
      const front = legPairs > 1 && leg.pair === legPairs - 1;
      p.legHip[i] = front && frontHip !== undefined ? frontHip : hip;
      p.legKnee[i] = front && frontHip !== undefined ? Math.max(0.08, knee * 0.15) : knee;
      p.legAnkle[i] = front && frontHip !== undefined ? -frontHip * 0.4 : ankle;
    });
  };

  switch (kind) {
    case "idle": {
      // Parado, mas vivo: breathing, weight shifting from foot to
      // foot, looking around, ear flicks, tail sway, and every few
      // seconds a head shake to throw off flies.
      p.roll = Math.sin(t * 0.42) * 0.028;
      p.torsoX = Math.sin(t * 0.42) * 0.03 * u;
      p.headYaw = Math.sin(t * 0.53) * 0.42 + Math.sin(t * 0.21 + 1.7) * 0.25;
      p.headPitch = Math.sin(t * 0.37 + 0.8) * 0.13 - 0.02;
      const shakeCycle = (t * 0.11 + seed * 0.37) % 1;
      if (shakeCycle < 0.1) {
        const k = shakeCycle / 0.1;
        p.headYaw += Math.sin(k * Math.PI * 5) * 0.22 * (1 - k);
        p.earFlick += Math.sin(k * Math.PI * 6) * 0.2 * (1 - k);
      }
      rig.arms.forEach((arm, i) => {
        p.armHip[i] = Math.sin(t * 0.9 + arm.phase) * 0.045;
        p.armKnee[i] = -0.14 + Math.sin(t * 0.7 + arm.phase) * 0.04;
      });
      // One front foot rests, toe down, and swaps sides slowly.
      if (legPairs >= 2) {
        const restSide = Math.sin(t * 0.16) > 0 ? -1 : 1;
        rig.legs.forEach((leg, i) => {
          if (leg.pair === legPairs - 1 && leg.side === restSide) {
            p.legHip[i] = 0.16; p.legKnee[i] = 0.3; p.legAnkle[i] = -0.35;
          }
        });
      }
      p.finPaddle = Math.sin(t * 1.3) * 0.1;
      break;
    }
    case "walk": {
      const amt = clamp01(speed <= 0 ? 0.85 : speed);
      gait(amt, 0);
      p.headYaw = Math.sin(t * 0.6) * 0.14 * (1 - amt * 0.5);
      p.tailYaw = Math.sin(phase + 0.8) * 0.26 * amt + Math.sin(t * 1.7) * 0.1;
      p.breath = Math.sin(phase * 2) * 0.55;
      p.earPin = 0.08;
      break;
    }
    case "run": {
      const amt = clamp01(0.55 + speed * 0.35);
      gait(amt, 1);
      p.pitch += 0.05; // leaning into the sprint
      p.headPitch += 0.06;
      p.tailYaw = Math.sin(phase) * 0.12;
      p.tailPitch = 0.32; // streaming behind as a counterweight
      p.earPin = 0.55; // ears swept back by the wind
      p.breath = Math.sin(phase * 2 + 0.5) * 0.8;
      p.wingFold = 0.72;
      p.wingFlap = Math.sin(phase * 2) * 0.06;
      break;
    }
    case "swim": {
      // The whole spine undulates, the tail sweeps a beat behind the
      // body, fins paddle, legs/arms row, head stays steady. The wave
      // IS the distance phase: half a cycle is one batida de nado, and
      // 4 batidas cover exactly 1 kaometro (kaometro.ts).
      const drive = 0.55 + clamp01(speed) * 0.75;
      const wave = phase;
      p.yaw = Math.sin(wave) * 0.14 * drive;
      p.roll = Math.sin(wave + 0.9) * 0.07 * drive + bank * 0.6;
      p.pitch = Math.sin(wave * 0.5 + 0.4) * 0.05;
      p.torsoY = Math.sin(wave * 0.5) * 0.05 * u;
      p.tailYaw = Math.sin(wave - 0.85) * 0.6 * drive;
      p.tailPitch = Math.sin(wave * 0.5 - 0.5) * 0.12;
      p.finPaddle = Math.sin(wave + 0.4) * 0.6 * drive;
      p.finFlare = 0.45;
      p.headYaw = -p.yaw * 0.65;
      p.headPitch = -0.04 + Math.sin(wave * 0.5 + 1.1) * 0.04;
      rig.legs.forEach((leg, i) => {
        const cyc = wave + leg.phase;
        p.legHip[i] = -0.55 * drive * Math.sin(cyc) + 0.25;
        p.legKnee[i] = 0.55 * drive * Math.max(0, Math.cos(cyc)) + 0.2;
        p.legAnkle[i] = -0.3 * drive * Math.sin(cyc + 0.7);
      });
      rig.arms.forEach((arm, i) => {
        const cyc = wave + arm.phase;
        p.armHip[i] = -0.6 * drive * Math.sin(cyc);
        p.armKnee[i] = -0.35 - 0.3 * drive * Math.max(0, Math.cos(cyc));
      });
      p.earPin = 0.4; // streamlined
      p.wingFold = 1;
      p.breath = Math.sin(t * 0.8) * 0.5;
      break;
    }
    case "fly": {
      // One full wingbeat covers exactly 1 kaometro: the flap cycle IS
      // the distance phase, so a fast flier visibly beats faster and
      // every beat carries it the same kaometro. No silent gliding —
      // the beat is the propulsion the unit counts.
      const flapCycle = phase;
      const flapAmp = 0.68 + clamp01(speed) * 0.22;
      p.wingFold = 0;
      p.wingFlap = Math.sin(flapCycle) * flapAmp + 0.08;
      p.torsoY = Math.sin(flapCycle - 0.7) * 0.055 * u;
      p.pitch = -0.07 + Math.sin(flapCycle) * 0.045;
      p.roll = bank + Math.sin(t * 0.75) * 0.05;
      p.yaw = Math.sin(t * 0.5) * 0.04;
      p.tailPitch = 0.3;
      p.tailYaw = Math.sin(t * 1.6) * 0.2 - bank * 0.35;
      p.headPitch = -0.14 + Math.sin(flapCycle + 0.4) * 0.03;
      p.headYaw = Math.sin(t * 0.45) * 0.12;
      foldLegs(0.8, 1.15, -0.55); // legs tucked/trailing
      rig.arms.forEach((_, i) => { p.armHip[i] = 0.55; p.armKnee[i] = -0.9; });
      p.finPaddle = Math.sin(flapCycle) * 0.2;
      p.finFlare = 0.3;
      p.earPin = 0.5;
      p.breath = Math.sin(flapCycle) * 0.5;
      break;
    }
    case "sleep": {
      // Deitado de verdade: body sunk onto folded legs (or front legs
      // stretched out), head tucked to the side, eyes shut, slow deep
      // breathing, tail curled, an occasional dream twitch.
      const stretchFront = (seed * 13.7) % 1 < 0.45;
      p.torsoY = -Math.max(0.1, rig.legLength * 0.42);
      p.roll = 0.06;
      foldLegs(0.75, 1.55, -1.15, stretchFront ? -0.6 : undefined);
      rig.arms.forEach((_, i) => { p.armHip[i] = 0.45; p.armKnee[i] = -1.0; p.armAnkle[i] = 0.3; });
      p.headPitch = 0.58;
      p.headYaw = 0.6;
      p.eyeOpen = 0.02;
      p.earPin = -0.3; // relaxed, drooping
      p.tailYaw = 0.7;
      p.tailPitch = -0.18;
      p.wingFold = 1;
      p.finPaddle = 0;
      p.breath = Math.sin(t * 0.82);
      const twitchCycle = (t * 0.14 + seed * 0.61) % 1;
      if (twitchCycle < 0.07) {
        const k = twitchCycle / 0.07;
        p.earFlick += Math.sin(k * Math.PI * 4) * 0.28 * (1 - k);
        p.tailYaw += Math.sin(k * Math.PI * 3) * 0.16 * (1 - k);
        if (rig.legs.length > 0) p.legKnee[0] = (p.legKnee[0] ?? 0) + Math.sin(k * Math.PI * 5) * 0.14 * (1 - k);
      }
      break;
    }
    case "rest": {
      // Descansando acordado: sitting/crouched, head up, watching.
      p.torsoY = -Math.max(0.05, rig.legLength * 0.2);
      p.pitch = -0.06;
      foldLegs(0.55, 1.05, -0.8, -0.08);
      rig.arms.forEach((_, i) => { p.armHip[i] = 0.2; p.armKnee[i] = -0.5; });
      p.headPitch = -0.08 + Math.sin(t * 0.4) * 0.07;
      p.headYaw = Math.sin(t * 0.47) * 0.38;
      p.tailYaw = Math.sin(t * 2.3) * 0.3; // slow thump
      p.wingFold = 0.92;
      p.breath = Math.sin(t * 1.15);
      break;
    }
    case "court": {
      // Cortejo: chest out, head high, bouncing display steps, tail
      // wagging hard, wings/fins spread to look big and beautiful.
      const hop = Math.abs(Math.sin(t * 3.1));
      p.torsoY = hop * 0.09 * u;
      p.pitch = -0.14 + Math.sin(t * 3.1) * 0.05;
      p.headPitch = -0.38 + Math.sin(t * 6.2) * 0.1;
      p.headYaw = Math.sin(t * 1.9) * 0.3;
      p.tailYaw = Math.sin(t * 9.5) * 0.55;
      p.tailPitch = 0.4;
      p.wingFold = 0.08;
      p.wingFlap = 0.35 + Math.sin(t * 6.2) * 0.4;
      p.finFlare = 1;
      p.finPaddle = Math.sin(t * 6.2) * 0.5;
      p.earPin = -0.35; // ears perked
      rig.legs.forEach((leg, i) => {
        const cyc = t * 6.2 + leg.phase;
        p.legHip[i] = -0.3 * Math.sin(cyc);
        p.legKnee[i] = 0.5 * Math.max(0, Math.cos(cyc)) + hop * 0.25;
        p.legAnkle[i] = -0.2 * Math.sin(cyc);
      });
      rig.arms.forEach((arm, i) => {
        p.armHip[i] = -0.5 + Math.sin(t * 6.2 + arm.phase) * 0.35;
        p.armKnee[i] = -0.6;
      });
      p.breath = Math.sin(t * 3.1) * 0.7;
      break;
    }
    case "mate": {
      // Acasalando: partners pressed close, swaying together,
      // nuzzling, tails wagging — tender, not graphic.
      p.roll = Math.sin(t * 1.8) * 0.09;
      p.torsoY = Math.sin(t * 3.6) * 0.025 * u - 0.03 * u;
      p.pitch = 0.08 + Math.sin(t * 3.6 + 0.6) * 0.04;
      p.headYaw = Math.sin(t * 1.8) * 0.38;
      p.headPitch = 0.3 + Math.sin(t * 3.6) * 0.09;
      p.tailYaw = Math.sin(t * 7.5) * 0.5;
      p.tailPitch = 0.3;
      p.wingFold = 0.35;
      p.wingFlap = 0.22 + Math.sin(t * 11) * 0.07; // trembling half-spread
      p.finFlare = 0.7;
      p.finPaddle = Math.sin(t * 5) * 0.35;
      p.earPin = -0.15;
      p.eyeOpen = Math.min(p.eyeOpen, 0.45);
      rig.legs.forEach((leg, i) => {
        p.legHip[i] = Math.sin(t * 3.6 + leg.phase) * 0.13;
        p.legKnee[i] = 0.16 + 0.12 * Math.max(0, Math.cos(t * 3.6 + leg.phase));
      });
      rig.arms.forEach((_, i) => { p.armHip[i] = -0.35; p.armKnee[i] = -0.7; });
      p.breath = Math.sin(t * 3.6) * 0.65;
      break;
    }
    case "fight-kin":
    case "fight-hunt": {
      // Briga: threat display, pawing the ground, rearing up, lunging
      // with a head snap, hind-leg kicks, ears pinned, tail lashing.
      // Against prey/hunter it is faster and bite/kick-heavy; against
      // its own kind there is more display and shoving.
      const hunt = kind === "fight-hunt";
      const beat = (t * (hunt ? 0.72 : 0.52)) % 1;
      const lunge = pulse(beat, 0.52, 0.82);
      const rear = pulse(beat, 0.04, 0.34);
      const kick = pulse(beat, 0.8, 1.0);
      p.torsoY = -0.07 * u + rear * 0.16 * u + lunge * 0.05 * u;
      p.torsoZ = lunge * 0.3 * u - rear * 0.08 * u;
      p.pitch = 0.16 - rear * 0.5 + lunge * 0.22;
      p.roll = Math.sin(t * (hunt ? 7.5 : 5.5)) * 0.07 + kick * 0.12;
      p.yaw = Math.sin(t * 3.4) * 0.1;
      p.headPitch = 0.42 - rear * 0.55 + lunge * 0.4;
      p.headYaw = Math.sin(t * 9) * 0.1 * lunge + Math.sin(t * 2.2) * 0.16;
      p.earPin = 1;
      p.eyeOpen = Math.min(p.eyeOpen, 0.72);
      p.tailYaw = Math.sin(t * (hunt ? 9 : 7)) * 0.6;
      p.tailPitch = 0.38;
      p.wingFold = 0.05;
      p.wingFlap = 0.3 + Math.sin(t * 10) * 0.38;
      p.finFlare = 1;
      p.finPaddle = Math.sin(t * 9) * 0.6;
      p.breath = Math.sin(t * 5.2) * 0.75;
      rig.legs.forEach((leg, i) => {
        const front = legPairs > 1 && leg.pair === legPairs - 1;
        if (front) {
          // Pawing/scraping the ground between lunges; raised when rearing.
          const paw = Math.sin(t * 7 + leg.phase);
          p.legHip[i] = lerp(-0.25 * paw - 0.1, -1.05, rear) + lunge * 0.35;
          p.legKnee[i] = lerp(0.45 * Math.max(0, Math.cos(t * 7 + leg.phase)) + 0.15, 0.95, rear);
          p.legAnkle[i] = -0.3 * paw;
        } else {
          // Hind legs brace, then kick back at the rival/hunter.
          const kickLeg = hunt || leg.side === ((seed * 10) % 2 < 1 ? -1 : 1);
          p.legHip[i] = 0.28 + (kickLeg ? kick * 0.95 : kick * 0.25) - rear * 0.15;
          p.legKnee[i] = 0.42 - kick * 0.3;
          p.legAnkle[i] = -0.25 + kick * 0.5;
        }
      });
      rig.arms.forEach((arm, i) => {
        const swipe = Math.sin(t * 6.5 + arm.phase);
        p.armHip[i] = -0.75 + swipe * 0.55 - rear * 0.4;
        p.armKnee[i] = -0.45 - 0.4 * Math.max(0, swipe);
        p.armAnkle[i] = swipe * 0.2;
      });
      break;
    }
    case "eat": {
      p.wingFold = 0.3;
      p.wingFlap = Math.sin(t * 7.5) * 0.4; // hovering at the food, if it flies
      p.finFlare = 0.5;
      p.finPaddle = Math.sin(t * 4) * 0.35;
      p.headPitch = 0.62 + Math.sin(t * 3.1) * 0.15;
      p.headYaw = Math.sin(t * 1.7) * 0.24; // tearing side to side
      p.pitch = 0.07;
      p.tailYaw = Math.sin(t * 2.6) * 0.3;
      p.earPin = 0.15;
      rig.legs.forEach((leg, i) => {
        if (legPairs > 1 && leg.pair === legPairs - 1) {
          p.legHip[i] = leg.side < 0 ? -0.18 : 0.14; // braced stance
          p.legKnee[i] = 0.12;
        }
      });
      break;
    }
    case "drink": {
      p.wingFold = 0.35;
      p.wingFlap = Math.sin(t * 7) * 0.38;
      p.headPitch = 0.8 + Math.sin(t * 2.2) * 0.07; // lapping
      p.pitch = 0.09;
      p.tailYaw = Math.sin(t * 1.9) * 0.24;
      p.earPin = 0.2;
      break;
    }
    case "groom": {
      p.headYaw = 0.72 + Math.sin(t * 4.4) * 0.16;
      p.headPitch = 0.55 + Math.sin(t * 4.4 + 1) * 0.18;
      p.roll = 0.07;
      p.tailYaw = Math.sin(t * 3.2) * 0.35;
      rig.legs.forEach((leg, i) => {
        if (leg.pair === 0 && leg.side > 0) {
          p.legHip[i] = -0.5 + Math.sin(t * 10) * 0.28; // scratching
          p.legKnee[i] = 0.7 + Math.cos(t * 10) * 0.25;
        }
      });
      rig.arms.forEach((arm, i) => {
        p.armHip[i] = -0.7 + Math.sin(t * 4.4 + arm.phase) * 0.25;
        p.armKnee[i] = -0.9;
      });
      break;
    }
    case "play": {
      const bow = pulse((t * 0.34) % 1, 0.05, 0.5);
      const hop = Math.abs(Math.sin(t * 4.6));
      p.pitch = bow * 0.34 - hop * 0.08;
      p.torsoY = hop * 0.1 * u - bow * 0.05 * u;
      p.headPitch = -0.22 + bow * 0.3 + Math.sin(t * 9) * 0.06;
      p.headYaw = Math.sin(t * 3.8) * 0.3;
      p.tailYaw = Math.sin(t * 11) * 0.6;
      p.tailPitch = 0.45;
      p.earPin = -0.3;
      p.wingFold = 0.3;
      p.wingFlap = Math.sin(t * 8) * 0.35;
      rig.legs.forEach((leg, i) => {
        const front = legPairs > 1 && leg.pair === legPairs - 1;
        const cyc = t * 7 + leg.phase;
        p.legHip[i] = front ? lerp(-0.35 * Math.sin(cyc), -0.55, bow) : -0.35 * Math.sin(cyc) + bow * 0.2;
        p.legKnee[i] = front ? lerp(0.5 * Math.max(0, Math.cos(cyc)), 0.75, bow) : 0.5 * Math.max(0, Math.cos(cyc));
      });
      rig.arms.forEach((arm, i) => {
        p.armHip[i] = -0.45 + Math.sin(t * 7 + arm.phase) * 0.4;
        p.armKnee[i] = -0.5;
      });
      p.breath = Math.sin(t * 4.6) * 0.7;
      break;
    }
    case "care": {
      p.headPitch = 0.42 + Math.sin(t * 2.4) * 0.12; // nuzzling the young
      p.headYaw = Math.sin(t * 1.3) * 0.2;
      p.pitch = 0.06;
      p.tailYaw = Math.sin(t * 4.5) * 0.4;
      p.earPin = -0.15;
      if (speed > 0.08) gait(clamp01(speed), 0);
      break;
    }
    case "alert": {
      p.headPitch = -0.2;
      p.headYaw = Math.sin(t * 1.1) * 0.18;
      p.pitch = -0.05;
      p.earPin = -0.45; // ears pricked
      p.tailPitch = 0.4;
      p.tailYaw = Math.sin(t * 3.4) * 0.1;
      p.breath = Math.sin(t * 2.6) * 0.45;
      rig.legs.forEach((_, i) => { p.legKnee[i] = 0.1; });
      break;
    }
    case "dead": {
      p.headPitch = 0.5;
      p.headYaw = 0.45;
      p.eyeOpen = 0.03;
      p.earPin = 0.6;
      p.tailYaw = 0;
      p.breath = 0;
      p.wingFold = 0.55;
      p.wingFlap = -0.25;
      rig.legs.forEach((leg, i) => {
        p.legHip[i] = leg.side * 0.22 + (leg.pair % 2 === 0 ? 0.3 : -0.25);
        p.legKnee[i] = 0.35;
        p.legAnkle[i] = -0.2;
      });
      rig.arms.forEach((_, i) => { p.armHip[i] = 0.4; p.armKnee[i] = -0.3; });
      break;
    }
  }
  return p;
}

function applyPose(rig: CreatureRig, p: Pose): void {
  rig.legs.forEach((leg, i) => {
    leg.root.rotation.x = p.legHip[i] ?? 0;
    leg.mid.rotation.x = p.legKnee[i] ?? 0;
    leg.end.rotation.x = p.legAnkle[i] ?? 0;
  });
  rig.arms.forEach((arm, i) => {
    arm.root.rotation.x = p.armHip[i] ?? 0;
    arm.mid.rotation.x = p.armKnee[i] ?? 0;
    arm.end.rotation.x = p.armAnkle[i] ?? 0;
  });
  rig.torso.position.set(
    rig.torsoRestPos.x + p.torsoX,
    rig.torsoRestPos.y + p.torsoY,
    rig.torsoRestPos.z + p.torsoZ,
  );
  _poseEuler.set(p.pitch, p.yaw, p.roll);
  _poseQuat.setFromEuler(_poseEuler);
  rig.torso.quaternion.copy(rig.torsoRestQuat).multiply(_poseQuat);
  // Breathing swells the chest; subtle, but it is what separates a
  // living animal from a statue at idle and in sleep.
  rig.torso.scale.set(1 + p.breath * 0.02, 1 + p.breath * 0.013, 1);
  if (rig.head) {
    rig.head.rotation.x = rig.headRestPitch + p.headPitch;
    rig.head.rotation.y = p.headYaw;
  }
  if (rig.tail) {
    rig.tail.rotation.y = p.tailYaw;
    rig.tail.rotation.x = p.tailPitch;
  }
  for (const w of rig.wings) {
    w.obj.rotation.z = w.side * p.wingFlap;
    w.obj.rotation.y = w.side * p.wingFold * 0.95;
  }
  for (const f of rig.fins) {
    if (f.side === 0) {
      f.obj.rotation.x = f.restX + p.finPaddle * 0.25;
      f.obj.rotation.z = f.restZ + p.finPaddle * 0.3;
    } else {
      f.obj.rotation.x = f.restX + p.finPaddle;
      f.obj.rotation.z = f.restZ + f.side * p.finFlare * 0.35;
    }
  }
  for (const e of rig.ears) {
    e.obj.rotation.x = e.restX - p.earPin * 0.65;
    e.obj.rotation.z = e.restZ + e.side * p.earFlick;
  }
  for (const eye of rig.eyes) {
    eye.obj.scale.y = eye.restScaleY * Math.max(0.03, p.eyeOpen);
  }
}

// Pose the animal for what it is doing right now, crossfading from
// whatever it was doing a moment ago. This is THE animation entry
// point: idle, walk, run, swim, fly, sleep, reproduce, fight, ...
export function poseCreature(rig: CreatureRig, input: CreatureAnimInput): void {
  if (rig.isPlant) return;
  const dt = input.dt ?? 1 / 60;
  if (rig.animKind !== input.kind) {
    rig.animPrevKind = rig.animKind;
    rig.animKind = input.kind;
    rig.animBlend = rig.animPrevKind === null ? 1 : 0;
  } else if (rig.animBlend < 1) {
    rig.animBlend = Math.min(1, rig.animBlend + dt / 0.38);
  }
  const phase = input.phase ?? 0;
  const speed = input.speed ?? 0;
  const seed = input.seed ?? 0;
  const bank = input.bank ?? 0;
  const current = computePose(rig, input.kind, input.time, phase, speed, seed, bank);
  if (rig.animPrevKind !== null && rig.animBlend < 1) {
    const prev = computePose(rig, rig.animPrevKind, input.time, phase, speed, seed, bank);
    applyPose(rig, blendPose(prev, current, smooth(rig.animBlend)));
  } else {
    applyPose(rig, current);
  }
}

// Back-compat wrapper: the editor preview walks the creature in place
// with the standard gait; amount 0 at time 0 is the exact rest pose
// (skeleton sculpting must not drift from the bones).
export function poseWalk(rig: CreatureRig, phase: number, amount: number, time = 0): void {
  if (amount <= 0.001 && time === 0) {
    rig.animKind = "idle";
    rig.animPrevKind = null;
    rig.animBlend = 1;
    applyPose(rig, restPose(rig));
    return;
  }
  poseCreature(rig, {
    kind: amount > 1.05 ? "run" : amount > 0.05 ? "walk" : "idle",
    time, phase, speed: amount,
  });
}

// ------------------------------------------------------------------ spine
// THE backbone everything hangs from. One chain of vertebra points in
// torso-local coordinates (rear = hips at z=-L/2, front = shoulders at
// z=+L/2), each lifted/dropped by its moulded offset. The body loft, the
// belly, every dorsal part, the hip/shoulder attachments, the neck/head
// at the front end, the tail at the rear end AND the skeleton overlay
// all read these same points — mould a vertebra and the whole animal,
// bones included, moves with it. (Before, only the body tube followed
// the offsets; head, neck, limbs and back parts stayed put, so the
// sculpted spine poked through a body that ignored it.)
interface SpineInfo {
  spine: Pt[];
  radii: [number, number, number][];
  rings: number;
  s: number; L: number; W: number; H: number;
  legLen: number; bodyY: number;
}

function computeSpine(g: Genome): SpineInfo {
  const s = g.size;
  const L = g.bodyLen * s;
  const W = g.bodyWid * s * 0.5;
  const H = g.bodyHgt * s * 0.5;
  const legLen = g.legs > 0 ? g.legLen * s : 0;
  const bodyY = legLen + H * 0.95;
  const rings = Math.max(3, Math.min(12, Math.round(g.spineSegments || 7)));
  const spine: Pt[] = [];
  const radii: [number, number, number][] = [];
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1); // 0 = rear (hips), 1 = front (shoulders)
    const profile = Math.sin(Math.pow(t, 0.8) * Math.PI * 0.92 + 0.1);
    const arch = Math.sin(t * Math.PI) * (0.08 + (g.spineCurve || 0) * 0.3) * s
      + (t > 0.75 ? (t - 0.75) * 0.35 * s : 0)
      + spineOffsetAt(g, i, rings) * 0.42 * s;
    spine.push({ x: 0, y: bodyY + arch, z: -L / 2 + t * L });
    radii.push([W * (0.35 + profile * 0.75), H * (0.35 + profile * 0.8), 0]);
  }
  return { spine, radii, rings, s, L, W, H, legLen, bodyY };
}

// Interpolated point on the spine at t (0 = hips, 1 = shoulders).
function spineAt(info: SpineInfo, t: number): Pt {
  const { spine } = info;
  const pos = Math.max(0, Math.min(1, t)) * (spine.length - 1);
  const lo = Math.floor(pos), hi = Math.min(spine.length - 1, lo + 1);
  const f = pos - lo;
  const a = spine[lo]!, b = spine[hi]!;
  return { x: 0, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
}

// Slope angle of the spine at t: positive = rising toward the head.
function spineSlopeAt(info: SpineInfo, t: number): number {
  const a = spineAt(info, Math.max(0, t - 0.09));
  const b = spineAt(info, Math.min(1, t + 0.09));
  return Math.atan2(b.y - a.y, Math.max(0.001, b.z - a.z));
}

// Body radius (vertical) at t, for sitting parts on the back.
function spineRadiusYAt(info: SpineInfo, t: number): number {
  const profile = Math.sin(Math.pow(Math.max(0, Math.min(1, t)), 0.8) * Math.PI * 0.92 + 0.1);
  return info.H * (0.35 + profile * 0.8);
}

// A moulded bone offset ([up, forward], same unbounded units as the
// spine offsets) as a displacement. Dragging a bone REPOSITIONS its
// joint by this much and the flesh follows; no size anywhere changes.
// Offsets are authored in creature space (up is up, forward is toward
// the head) so a bone follows the finger the same way whatever the
// torso tilt; boneLocal converts into torso space for the parts built
// inside the tilted torso group.
function boneWorld(g: Genome, pair: BonePair): Pt {
  return { x: 0, y: pair[0] * 0.5 * g.size, z: pair[1] * 0.5 * g.size };
}
function boneLocal(g: Genome, pair: BonePair): Pt {
  const w = boneWorld(g, pair);
  const tilt = effectiveTilt(g);
  const c = Math.cos(tilt), sn = Math.sin(tilt);
  return { x: 0, y: c * w.y - sn * w.z, z: sn * w.y + c * w.z };
}
const addPt = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

// Where the neck leaves the spine and where the head sits: the neck
// continues the front of the spine, in its direction — raise the front
// vertebrae and the neck and head rise and pitch with them; drop them
// and the head hangs low. Shared by the body and the skeleton overlay,
// so the skull bone is always inside the head.
function headAnchor(g: Genome, info: SpineInfo): { headBase: Pt; headTip: Pt; neckMid: Pt; slope: number; headPitch: number } {
  const front = info.spine[info.spine.length - 1]!;
  const slope = spineSlopeAt(info, 1);
  const headBase: Pt = { x: 0, y: front.y + info.H * 0.08, z: info.L / 2 };
  const neck = g.neckLen * info.s;
  // Neck direction: mostly the spine's own direction, with a natural
  // upward carry; the head group pitches the rest of the way.
  const dirAngle = slope * 0.4 + 0.24;
  const bones = normalizeBoneOffsets(g.boneOffsets, g.tailSegments);
  // The skull bone sits wherever the player dragged it; the head (same
  // size, always) is built around that point and the neck bends to it.
  const headTip = addPt({
    x: 0,
    y: headBase.y + Math.sin(dirAngle) * neck,
    z: headBase.z + Math.cos(dirAngle) * neck,
  }, boneLocal(g, bones.skull));
  // Mid-neck joint, likewise repositioned by dragging its bone.
  const neckMid = addPt({
    x: 0,
    y: (headBase.y + headTip.y) / 2,
    z: (headBase.z + headTip.z) / 2,
  }, boneLocal(g, bones.neck));
  return {
    headBase, headTip, neckMid, slope,
    headPitch: -slope * 0.55 - Math.atan(bones.skull[0] * 0.45) * 0.55,
  };
}

// Tail chain points in torso-local coordinates, continuing the rear
// vertebra. The direction is compensated for the torso tilt, so as the
// spine is lifted the tail stays out behind the animal as a
// counterweight instead of rotating down through the ground.
function tailPoints(g: Genome, info: SpineInfo, tilt: number): Pt[] {
  const segs = Math.max(2, g.tailSegments);
  const tailBase = info.spine[0]!;
  const tailSlope = spineSlopeAt(info, 0);
  // Each tail vertebra carries its own moulded offset, exactly like a
  // spine vertebra: drag it up or down and the flesh tail bends there.
  const tailOffs = normalizeBoneOffsets(g.boneOffsets, segs).tail;
  const pts: Pt[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const back = t * g.tailLen * info.s;
    const dy = (tailOffs[i] ?? 0) * 0.5 * info.s; // authored as world-up
    pts.push({
      x: 0,
      y: tailBase.y + info.H * 0.1
        + back * Math.sin(tilt) * 0.92
        - Math.sin(t * Math.PI * 0.6) * g.tailLen * info.s * 0.35 * (1 - tilt * 0.55)
        - back * Math.tan(tailSlope) * 0.45 * Math.cos(tilt)
        + Math.cos(tilt) * dy,
      z: -info.L / 2 - back * Math.cos(tilt) - back * 0.08 + Math.sin(tilt) * dy,
    });
  }
  return pts;
}

export interface BuildCreatureOptions {
  /** 0 = newborn, 1 = adult. Juvenile proportions melt into the adult. */
  age?: number;
}

// The filhote model: the adult's own assets and colours, but with
// baby proportions — head and eyes much bigger, snout and neck
// shorter, body rounder with a chubby belly, legs short and stubby,
// tail shorter, ornaments (horns, plates, sail, crest, tusks) still
// just buds, and softer, lighter colours. `baby` 1 = newborn, 0 =
// adult; everything lerps, so growing up is gradual, not a swap.
function juvenileGenome(g: Genome, baby: number): Genome {
  if (baby <= 0.01) return g;
  const mix = (adult: number, newborn: number) => adult + (newborn - adult) * baby;
  return {
    ...g,
    headSize: g.headSize * mix(1, 1.52),
    snoutLen: g.snoutLen * mix(1, 0.52),
    neckLen: g.neckLen * mix(1, 0.58),
    bodyLen: g.bodyLen * mix(1, 0.84),
    bodyWid: g.bodyWid * mix(1, 1.24),
    bodyHgt: g.bodyHgt * mix(1, 1.18),
    legLen: g.legLen * mix(1, 0.6),
    legThickness: (g.legThickness || 1.4) * mix(1, 1.32),
    armLen: g.armLen * mix(1, 0.72),
    tailLen: g.tailLen * mix(1, 0.68),
    ears: Math.min(1.25, g.ears * mix(1, 1.55) + baby * 0.12),
    sailHeight: g.sailHeight * mix(1, 0.38),
    sat: g.sat * mix(1, 0.72),
    light: mix(g.light, Math.min(0.8, g.light + 0.2)),
    bellyLight: mix(g.bellyLight, Math.min(0.92, g.bellyLight + 0.16)),
  };
}

export function buildCreature(genomeIn: Genome, opts: BuildCreatureOptions = {}): CreatureRig {
  const age = Math.min(1, Math.max(0, opts.age ?? 1));
  const baby = 1 - age;
  const g = juvenileGenome(genomeIn, baby);
  if (g.kingdom === "planta") {
    const group = buildPlantSpecies(g);
    group.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(group);
    const kaometro = kaometroProfile(genomeIn);
    return {
      group, legs: [], arms: [], tail: null, head: null, wings: [], fins: [], ears: [], eyes: [],
      glow: (group.userData.glow as GlowRig | undefined) ?? emptyGlowRig(),
      bodyHeight: bb.max.y,
      torso: group, torsoRestY: 0, torsoRestPos: new THREE.Vector3(),
      torsoRestQuat: new THREE.Quaternion(), legLength: 0,
      strideLength: kaometro.stepLengthWorld, hipSwing: 0.45, kaometro,
      headRestPitch: 0, age, baby, isPlant: true,
      animKind: null, animPrevKind: null, animBlend: 1,
    };
  }
  const orn = 1 - 0.58 * baby; // ornament growth: buds on a newborn
  const eyeScale = 1 + 0.62 * baby;
  const s = g.size;
  const bodyMat = new THREE.MeshStandardMaterial({ color: hsl(g.hue, g.sat, g.light), roughness: 0.85, flatShading: true });
  const bellyMat = new THREE.MeshStandardMaterial({ color: hsl(g.hue, g.sat * 0.7, g.bellyLight), roughness: 0.9, flatShading: true });
  const darkMat = new THREE.MeshStandardMaterial({ color: hsl(g.hue, g.sat, g.light * 0.55), roughness: 0.9, flatShading: true });
  const boneMat = new THREE.MeshStandardMaterial({ color: 0xe8e0cc, roughness: 0.7, flatShading: true });
  // Bioluminescent organs (editor, categoria Brilho). Built into the
  // same spine/head/tail coordinates as everything else, so a sculpted
  // spine carries the light with it; a filhote's organs are buds.
  const bio = normalizeBioluminescence(g.bioluminescence);
  const glowKit = bio.style !== "nenhuma"
    ? makeGlowKit(g, hsl(g.hue, g.sat, g.light * 0.5))
    : null;
  const organR = s * (0.032 + bio.size * 0.078) * (0.5 + orn * 0.5);

  const group = new THREE.Group();
  // The torso (body, head, tail, back parts, arms, fins, wings) is built in
  // the classic horizontal frame inside its own group; for biped/theropod
  // skeletons the whole torso is then tilted up around the hips, Spore
  // style, while the hind legs stay planted on the ground outside it.
  const torso = new THREE.Group();
  group.add(torso);
  const info = computeSpine(g);
  const { spine, radii, rings, L, W, H, legLen } = info;
  const legThick = g.legThickness || 1.4;
  // Helpers for hanging parts on the spine: backY is the top of the back
  // at t, slopeAt its local pitch — every dorsal part, limb root, the
  // neck and the tail below are placed from these, never from a fixed
  // bodyY, so the sculpted spine carries the whole animal.
  const backY = (t: number) => spineAt(info, t).y + spineRadiusYAt(info, t) * 0.88;
  const slopeAt = (t: number) => spineSlopeAt(info, t);
  // Torso tilt: the posture pick OR the ramp of the sculpted spine,
  // whichever stands the animal up more (see spineLiftTilt in sim.ts).
  // Dragging the front vertebrae up rears the whole torso around the
  // hips until it is a biped; the front legs then lift off as arms.
  const tilt = effectiveTilt(g);
  const upright = tilt > 0.32;

  const body = loft(spine, radii, 8, bodyMat);
  torso.add(body);

  // Belly plate: a flattened loft slightly under the body.
  const belly = loft(
    spine.slice(1, rings - 1).map((p) => ({ ...p, y: p.y - H * (0.45 - baby * 0.06) })),
    radii.slice(1, rings - 1).map(([w, h]) => [w * (0.82 + baby * 0.12), h * (0.5 + baby * 0.22), 0] as [number, number, number]),
    8,
    bellyMat,
  );
  torso.add(belly);

  // Pattern: stripes = dark bands across the back; spots = dark blobs.
  if (g.pattern === "stripes") {
    for (let i = 0; i < 4; i++) {
      const t = 0.2 + i * 0.18;
      const band = new THREE.Mesh(new THREE.TorusGeometry(W * 1.02, s * 0.045, 5, 10), darkMat);
      const bp = spineAt(info, t);
      band.position.set(0, bp.y, bp.z);
      band.rotation.x = -slopeAt(t);
      band.scale.set(1, 1.15, 1);
      torso.add(band);
    }
  } else if (g.pattern === "spots") {
    const rngSpots = [0.3, 0.55, 0.75, 0.45, 0.65];
    for (let i = 0; i < 5; i++) {
      const t = rngSpots[i]!;
      const spot = new THREE.Mesh(new THREE.SphereGeometry(s * (0.1 + (i % 3) * 0.04), 6, 5), darkMat);
      const sp2 = spineAt(info, t);
      spot.position.set((i % 2 === 0 ? 1 : -1) * W * 0.55, sp2.y + spineRadiusYAt(info, t) * 0.55, sp2.z);
      spot.scale.set(1, 0.5, 1.3);
      torso.add(spot);
    }
  }

  // Skin asset: scales, fur tufts or a back shell — the body surface
  // itself differs between species, not only its colour.
  if (g.skinStyle === "escamosa") {
    for (let i = 0; i < 7; i++) {
      const t = 0.14 + i * 0.12;
      for (const side of [-1, 0, 1]) {
        const scale = new THREE.Mesh(new THREE.ConeGeometry(s * 0.11, s * 0.16, 4), darkMat);
        const cp = spineAt(info, t);
        scale.position.set(side * W * 0.55, cp.y + spineRadiusYAt(info, t) * (side === 0 ? 0.95 : 0.65), cp.z);
        scale.scale.set(1, 0.55, 1.25);
        scale.rotation.x = -0.7 - slopeAt(t);
        torso.add(scale);
      }
    }
  } else if (g.skinStyle === "peluda") {
    for (let i = 0; i < 9; i++) {
      const t = 0.1 + i * 0.1;
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(s * 0.13, s * (0.34 + (i % 3) * 0.09), 5), darkMat);
      const tp = spineAt(info, t);
      tuft.position.set((i % 2 === 0 ? 1 : -1) * W * 0.3, tp.y + spineRadiusYAt(info, t) * 0.9, tp.z);
      tuft.rotation.x = -0.45 - slopeAt(t);
      tuft.rotation.z = (i % 2 === 0 ? -1 : 1) * 0.25;
      torso.add(tuft);
    }
  } else if (g.skinStyle === "couraca") {
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 9, 6), darkMat);
    const shellP = spineAt(info, 0.46);
    shell.position.set(0, shellP.y + H * 0.28, shellP.z);
    shell.rotation.x = -slopeAt(0.46);
    shell.scale.set(W * 1.06, H * 0.95, L * 0.42);
    shell.castShadow = true;
    torso.add(shell);
    for (let i = 0; i < 3; i++) {
      const ridge = new THREE.Mesh(new THREE.TorusGeometry(W * 0.98, s * 0.035, 5, 11), boneMat);
      const rt = 0.22 + i * 0.24;
      const rp = spineAt(info, rt);
      ridge.position.set(0, rp.y + H * 0.3, rp.z);
      ridge.rotation.x = -slopeAt(rt);
      ridge.scale.set(1, 0.92, 1);
      torso.add(ridge);
    }
  } else if (g.skinStyle === "penas") {
    // Fileiras de penas achatadas apontando para trás, sobrepostas.
    for (let i = 0; i < 6; i++) {
      const t = 0.12 + i * 0.15;
      const cp = spineAt(info, t);
      for (const side of [-1, 0, 1]) {
        part(torso, "cone", side === 0 ? darkMat : bodyMat,
          side * W * 0.52, cp.y + spineRadiusYAt(info, t) * (side === 0 ? 0.98 : 0.68), cp.z - s * 0.05,
          s * 0.11, s * 0.3, s * 0.035, -1.15 - slopeAt(t), 0, side * 0.35);
      }
    }
  } else if (g.skinStyle === "escamas-peixe") {
    // Discos sobrepostos em fileiras, brilhando nos flancos.
    const scaleMat = new THREE.MeshStandardMaterial({
      color: hsl(g.hue + 0.06, Math.min(1, g.sat + 0.15), Math.min(0.8, g.light * 1.35 + 0.08)),
      roughness: 0.35, flatShading: true,
    });
    for (let i = 0; i < 7; i++) {
      const t = 0.1 + i * 0.13;
      const cp = spineAt(info, t);
      for (const side of [-1, 1]) {
        for (const row of [0.55, 0.05, -0.45]) {
          part(torso, "disc", (i + (row > 0 ? 0 : 1)) % 2 === 0 ? scaleMat : darkMat,
            side * W * (0.92 - Math.abs(row) * 0.25), cp.y + spineRadiusYAt(info, t) * row, cp.z,
            s * 0.1, s * 0.1, s * 0.1, 0, 0, Math.PI / 2);
        }
      }
    }
  } else if (g.skinStyle === "carapaca-inseto") {
    // Carapaça segmentada: placas duras arqueadas sobre as costas,
    // com a linha do meio dos élitros.
    for (let i = 0; i < 5; i++) {
      const t = 0.14 + i * 0.18;
      const cp = spineAt(info, t);
      const plate = part(torso, "sphere", i % 2 === 0 ? darkMat : bodyMat,
        0, cp.y + spineRadiusYAt(info, t) * 0.55, cp.z,
        W * 1.02, H * 0.72, L * 0.11, -slopeAt(t));
      plate.scale.y *= 0.9;
    }
    const seamP = spineAt(info, 0.5);
    part(torso, "box", darkMat, 0, seamP.y + spineRadiusYAt(info, 0.5) * 1.08, seamP.z,
      s * 0.02, s * 0.05, L * 0.4, -slopeAt(0.5));
  } else if (g.skinStyle === "pelo-longo") {
    // Mechas longas penduradas dos flancos e das costas.
    for (let i = 0; i < 8; i++) {
      const t = 0.1 + i * 0.11;
      const cp = spineAt(info, t);
      for (const side of [-1, 1]) {
        part(torso, "cone", darkMat,
          side * W * 0.88, cp.y - spineRadiusYAt(info, t) * 0.25, cp.z,
          s * 0.09, s * 0.42, s * 0.09, Math.PI - 0.25, 0, side * 0.3);
      }
      part(torso, "cone", bodyMat, (i % 2 === 0 ? 1 : -1) * W * 0.25,
        cp.y + spineRadiusYAt(info, t) * 0.95, cp.z,
        s * 0.1, s * 0.36, s * 0.1, -0.7 - slopeAt(t), 0, (i % 2 === 0 ? -1 : 1) * 0.3);
    }
  } else if (g.skinStyle === "placas-reptil") {
    // Placas retangulares em fileiras nas costas e nos flancos.
    for (let i = 0; i < 6; i++) {
      const t = 0.12 + i * 0.15;
      const cp = spineAt(info, t);
      for (const side of [-1, 0, 1]) {
        part(torso, "box", side === 0 ? darkMat : bodyMat,
          side * W * 0.55, cp.y + spineRadiusYAt(info, t) * (side === 0 ? 0.95 : 0.6), cp.z,
          s * 0.13, s * 0.045, s * 0.16, -slopeAt(t) - 0.15, 0, side * 0.45);
      }
    }
  } else if (g.skinStyle === "casco") {
    // Casco de tartaruga: cúpula com borda e placas desenhadas.
    const shellP = spineAt(info, 0.46);
    part(torso, "sphere", darkMat, 0, shellP.y + H * 0.22, shellP.z,
      W * 1.18, H * 1.05, L * 0.46, -slopeAt(0.46));
    part(torso, "torus", boneMat, 0, shellP.y + H * 0.05, shellP.z,
      W * 1.12, L * 0.44, s * 0.05, Math.PI / 2 - slopeAt(0.46));
    for (let i = 0; i < 4; i++) {
      const t = 0.24 + i * 0.16;
      const cp = spineAt(info, t);
      part(torso, "disc", bodyMat, 0, cp.y + spineRadiusYAt(info, t) * 1.12, cp.z,
        s * 0.16, s * 0.16, s * 0.16, -slopeAt(t));
    }
  } else if (g.skinStyle === "pele-anelada") {
    // Anéis ao redor do corpo inteiro (minhoca/centopeia/enguia).
    for (let i = 0; i < 8; i++) {
      const t = 0.08 + i * 0.12;
      const cp = spineAt(info, t);
      const ring = part(torso, "torus", i % 2 === 0 ? darkMat : bodyMat,
        0, cp.y, cp.z, W * 0.98, spineRadiusYAt(info, t) * 0.98, s * 0.045, -slopeAt(t));
      ring.scale.z = 1;
    }
  }

  // --- Neck + head. THE FACE IS ASSEMBLED FROM ASSETS: head shape sets
  // the skull profile, mouth style sets snout/beak/jaw/trunk, nose, eyes
  // and ears each have their own variants. Two species with different
  // picks cannot end up with the same face.
  const headGroup = new THREE.Group();
  const neck = g.neckLen * s;
  // The neck leaves the FRONT VERTEBRA and continues in the spine's
  // direction: mould the front of the spine up or down and the neck and
  // head go with it (they used to float at a fixed height whatever the
  // spine did).
  const { headBase, headTip, neckMid, headPitch } = headAnchor(g, info);
  if (neck > 0.05) {
    const neckMesh = loft(
      [headBase, neckMid, headTip],
      [
        [W * 0.55, H * 0.55, 0],
        [W * 0.42, H * 0.42, 0],
        [g.headSize * s * 0.5, g.headSize * s * 0.45, 0],
      ],
      7,
      bodyMat,
    );
    headGroup.add(neckMesh);
  }
  const hs = g.headSize * s;
  const mouthLenFactor = ["bico", "bico-curvo", "bico-gancho"].includes(g.mouthStyle) ? 0.35
    : g.mouthStyle === "bico-achatado" ? 0.5
      : ["sem-focinho", "queliceras", "mandibulas-inseto", "boca-sugadora"].includes(g.mouthStyle) ? 0.2
        : ["tromba", "proboscide"].includes(g.mouthStyle) ? 0.3
          : g.mouthStyle === "boca-larga" ? 0.55
            : 1;
  const muzzle = Math.max(g.snoutLen * s * mouthLenFactor, hs * 0.16);
  const muzzleBaseZ = headTip.z + hs * 0.5;
  const muzzleTipZ = muzzleBaseZ + muzzle;
  const headPts: Pt[] = [
    { x: 0, y: headTip.y, z: headTip.z - hs * 0.25 },
    { x: 0, y: headTip.y + hs * 0.05, z: muzzleBaseZ },
    { x: 0, y: headTip.y - hs * 0.04, z: muzzleBaseZ + muzzle * 0.55 },
    { x: 0, y: headTip.y - hs * 0.08, z: muzzleTipZ },
  ];
  // Skull profile per head-shape asset: [width, height] multipliers.
  const shapeProfile: Record<Genome["headShape"], [number, number][]> = {
    alongada: [[0.5, 0.48], [0.56, 0.53], [0.36, 0.3], [0.24, 0.2]],
    redonda: [[0.62, 0.6], [0.68, 0.66], [0.5, 0.46], [0.34, 0.3]],
    triangular: [[0.66, 0.52], [0.6, 0.55], [0.34, 0.34], [0.14, 0.16]],
    achatada: [[0.68, 0.34], [0.72, 0.36], [0.52, 0.26], [0.36, 0.18]],
    quadrada: [[0.6, 0.58], [0.64, 0.62], [0.55, 0.5], [0.44, 0.4]],
    "cabeca-inseto": [[0.58, 0.55], [0.62, 0.6], [0.42, 0.4], [0.26, 0.26]],
    "cabeca-aracnideo": [[0.72, 0.5], [0.76, 0.54], [0.58, 0.42], [0.4, 0.3]],
    "cabeca-ave": [[0.52, 0.55], [0.55, 0.6], [0.38, 0.42], [0.22, 0.26]],
    "cabeca-peixe": [[0.5, 0.62], [0.52, 0.68], [0.4, 0.55], [0.3, 0.42]],
    "cabeca-martelo": [[1.15, 0.34], [1.2, 0.36], [0.85, 0.3], [0.55, 0.24]],
    "cabeca-coruja": [[0.68, 0.66], [0.72, 0.7], [0.55, 0.55], [0.36, 0.36]],
  };
  const profile = shapeProfile[g.headShape] ?? shapeProfile.alongada;
  const mouthWidth = g.mouthStyle === "boca-larga" || g.mouthStyle === "bico-achatado" ? 1.45
    : ["bico", "bico-curvo", "bico-gancho", "proboscide"].includes(g.mouthStyle) ? 0.55 : 1;
  const head = loft(
    headPts,
    profile.map(([w, h], i) => [hs * w * (i >= 2 ? mouthWidth : 1), hs * h, 0] as [number, number, number]),
    g.headShape === "quadrada" ? 4 : 7,
    bodyMat,
  );
  headGroup.add(head);

  // Mouth asset.
  if (g.mouthStyle === "bico") {
    const beakMat = new THREE.MeshStandardMaterial({ color: hsl(g.hue + 0.08, 0.65, 0.42), roughness: 0.6, flatShading: true });
    const upper = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.3, hs * 0.95, 5), beakMat);
    upper.position.set(0, headTip.y - hs * 0.02, muzzleTipZ + hs * 0.34);
    upper.rotation.x = Math.PI / 2 + 0.18;
    upper.scale.set(0.75, 1, 1);
    headGroup.add(upper);
    const lower = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.2, hs * 0.6, 5), beakMat);
    lower.position.set(0, headTip.y - hs * 0.3, muzzleTipZ + hs * 0.18);
    lower.rotation.x = Math.PI / 2 - 0.12;
    lower.scale.set(0.7, 1, 1);
    headGroup.add(lower);
  } else if (g.mouthStyle === "mandibula") {
    const jaw = loft(
      [
        { x: 0, y: headTip.y - hs * 0.42, z: muzzleBaseZ - hs * 0.2 },
        { x: 0, y: headTip.y - hs * 0.48, z: muzzleBaseZ + muzzle * 0.55 },
        { x: 0, y: headTip.y - hs * 0.4, z: muzzleTipZ + hs * 0.06 },
      ],
      [[hs * 0.34, hs * 0.16, 0], [hs * 0.3, hs * 0.14, 0], [hs * 0.2, hs * 0.12, 0]],
      6,
      darkMat,
    );
    headGroup.add(jaw);
    for (let i = 0; i < 5; i++) {
      for (const side of [-1, 1]) {
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.045, hs * 0.2, 4), boneMat);
        tooth.position.set(side * hs * 0.2, headTip.y - hs * 0.34, muzzleBaseZ + muzzle * (0.25 + i * 0.16));
        headGroup.add(tooth);
        const upperTooth = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.04, hs * 0.16, 4), boneMat);
        upperTooth.position.set(side * hs * 0.24, headTip.y - hs * 0.3, muzzleBaseZ + muzzle * (0.33 + i * 0.16));
        upperTooth.rotation.x = Math.PI;
        headGroup.add(upperTooth);
      }
    }
  } else if (g.mouthStyle === "tromba") {
    const trunkPts: Pt[] = [
      { x: 0, y: headTip.y - hs * 0.05, z: muzzleTipZ },
      { x: 0, y: headTip.y - hs * 0.55, z: muzzleTipZ + hs * 0.42 },
      { x: 0, y: headTip.y - hs * 1.25, z: muzzleTipZ + hs * 0.5 },
      { x: 0, y: headTip.y - hs * 1.7, z: muzzleTipZ + hs * 0.28 },
    ];
    headGroup.add(loft(trunkPts, [[hs * 0.2, hs * 0.2, 0], [hs * 0.16, hs * 0.16, 0], [hs * 0.12, hs * 0.12, 0], [hs * 0.09, hs * 0.09, 0]], 6, bodyMat));
    for (const side of [-1, 1]) {
      const tusk = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.07, hs * 0.7, 5), boneMat);
      tusk.position.set(side * hs * 0.3, headTip.y - hs * 0.55, muzzleTipZ + hs * 0.25);
      tusk.rotation.x = 2.2;
      headGroup.add(tusk);
    }
  } else if (g.mouthStyle === "boca-larga") {
    const mouthLine = new THREE.Mesh(new THREE.TorusGeometry(hs * 0.34, hs * 0.045, 5, 10), darkMat);
    mouthLine.position.set(0, headTip.y - hs * 0.16, muzzleTipZ + hs * 0.04);
    mouthLine.scale.set(1.5, 0.55, 1);
    headGroup.add(mouthLine);
  } else if (g.mouthStyle === "sem-focinho") {
    const faceDisc = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.42, 8, 6), bellyMat);
    faceDisc.position.set(0, headTip.y - hs * 0.02, muzzleTipZ + hs * 0.02);
    faceDisc.scale.set(1.05, 1.05, 0.42);
    headGroup.add(faceDisc);
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(hs * 0.13, hs * 0.03, 5, 9), darkMat);
    mouth.position.set(0, headTip.y - hs * 0.28, muzzleTipZ + hs * 0.2);
    mouth.scale.set(1.25, 0.6, 1);
    headGroup.add(mouth);
  } else if (g.mouthStyle === "bico-curvo" || g.mouthStyle === "bico-gancho" || g.mouthStyle === "bico-achatado") {
    const beakMat = new THREE.MeshStandardMaterial({ color: hsl(g.hue + 0.08, 0.65, 0.42), roughness: 0.6, flatShading: true });
    if (g.mouthStyle === "bico-achatado") {
      // Bico de pato: pá larga e achatada com a ponta arredondada.
      part(headGroup, "sphere", beakMat, 0, headTip.y - hs * 0.12, muzzleTipZ + hs * 0.38,
        hs * 0.42, hs * 0.13, hs * 0.55);
      part(headGroup, "sphere", darkMat, 0, headTip.y - hs * 0.2, muzzleTipZ + hs * 0.82,
        hs * 0.3, hs * 0.08, hs * 0.16);
    } else {
      // Curvo (papagaio) ou gancho (rapina): dois segmentos descendo.
      const hook = g.mouthStyle === "bico-gancho";
      part(headGroup, "cone", beakMat, 0, headTip.y - hs * 0.05, muzzleTipZ + hs * 0.3,
        hs * 0.26, hs * 0.5, hs * 0.26, Math.PI / 2 + 0.35);
      part(headGroup, "cone", hook ? darkMat : beakMat, 0, headTip.y - hs * (hook ? 0.48 : 0.38), muzzleTipZ + hs * 0.62,
        hs * (hook ? 0.13 : 0.18), hs * (hook ? 0.42 : 0.34), hs * 0.16, Math.PI + 0.25);
      part(headGroup, "cone", beakMat, 0, headTip.y - hs * 0.42, muzzleTipZ + hs * 0.22,
        hs * 0.18, hs * 0.32, hs * 0.18, Math.PI / 2 - 0.1);
    }
  } else if (g.mouthStyle === "queliceras") {
    // Duas quelíceras com presas + pedipalpos ao lado (aranha).
    for (const side of [-1, 1]) {
      segPart(headGroup,
        { x: side * hs * 0.22, y: headTip.y - hs * 0.18, z: muzzleTipZ },
        { x: side * hs * 0.34, y: headTip.y - hs * 0.42, z: muzzleTipZ + hs * 0.42 },
        hs * 0.13, hs * 0.09, darkMat);
      part(headGroup, "cone", boneMat, side * hs * 0.36, headTip.y - hs * 0.62, muzzleTipZ + hs * 0.48,
        hs * 0.06, hs * 0.26, hs * 0.06, Math.PI - 0.3, 0, side * 0.2);
      segPart(headGroup,
        { x: side * hs * 0.48, y: headTip.y - hs * 0.3, z: muzzleBaseZ },
        { x: side * hs * 0.72, y: headTip.y - hs * 0.55, z: muzzleTipZ + hs * 0.3 },
        hs * 0.07, hs * 0.05, bodyMat);
      part(headGroup, "sphere", darkMat, side * hs * 0.74, headTip.y - hs * 0.58, muzzleTipZ + hs * 0.34,
        hs * 0.11, hs * 0.11, hs * 0.11);
    }
  } else if (g.mouthStyle === "mandibulas-inseto") {
    // Mandíbulas laterais que fecham como tesoura (formiga/besouro).
    for (const side of [-1, 1]) {
      segPart(headGroup,
        { x: side * hs * 0.42, y: headTip.y - hs * 0.22, z: muzzleTipZ - hs * 0.05 },
        { x: side * hs * 0.55, y: headTip.y - hs * 0.3, z: muzzleTipZ + hs * 0.5 },
        hs * 0.09, hs * 0.06, darkMat);
      part(headGroup, "cone", darkMat, side * hs * 0.38, headTip.y - hs * 0.32, muzzleTipZ + hs * 0.72,
        hs * 0.07, hs * 0.34, hs * 0.07, Math.PI / 2 + 0.15, 0, side * 0.55);
    }
  } else if (g.mouthStyle === "proboscide") {
    // Tromba fina de borboleta, enrolada em espiral.
    const pts: Pt[] = [];
    for (let i = 0; i <= 6; i++) {
      const a = i * 0.85;
      pts.push({
        x: 0,
        y: headTip.y - hs * 0.25 - Math.sin(a) * hs * 0.3 - i * hs * 0.02,
        z: muzzleTipZ + hs * 0.25 + Math.cos(a) * hs * 0.3,
      });
    }
    headGroup.add(loft(pts, pts.map(() => [hs * 0.045, hs * 0.045, 0] as [number, number, number]), 5, darkMat));
  } else if (g.mouthStyle === "lingua-bifurcada") {
    // Boca de réptil + língua fina bifurcada para fora.
    part(headGroup, "torus", darkMat, 0, headTip.y - hs * 0.22, muzzleTipZ + hs * 0.02,
      hs * 0.3, hs * 0.16, hs * 0.05);
    const tongueMat = new THREE.MeshStandardMaterial({ color: hsl(0.97, 0.75, 0.5), roughness: 0.5, flatShading: true });
    segPart(headGroup,
      { x: 0, y: headTip.y - hs * 0.24, z: muzzleTipZ },
      { x: 0, y: headTip.y - hs * 0.3, z: muzzleTipZ + hs * 0.75 },
      hs * 0.045, hs * 0.035, tongueMat);
    for (const side of [-1, 1]) {
      segPart(headGroup,
        { x: 0, y: headTip.y - hs * 0.3, z: muzzleTipZ + hs * 0.75 },
        { x: side * hs * 0.22, y: headTip.y - hs * 0.34, z: muzzleTipZ + hs * 1.15 },
        hs * 0.03, hs * 0.015, tongueMat);
    }
  } else if (g.mouthStyle === "dentes-serra") {
    // Mandíbula com dentes triangulares em serra (tubarão/piranha).
    part(headGroup, "sphere", darkMat, 0, headTip.y - hs * 0.42, muzzleBaseZ + muzzle * 0.5,
      hs * 0.34, hs * 0.16, muzzle * 0.55);
    for (let i = 0; i < 6; i++) {
      for (const side of [-1, 1]) {
        const z = muzzleBaseZ + muzzle * (0.2 + i * 0.15);
        part(headGroup, "cone", boneMat, side * hs * 0.24, headTip.y - hs * 0.3, z,
          hs * 0.07, hs * 0.16, hs * 0.03, Math.PI);
        part(headGroup, "cone", boneMat, side * hs * 0.2, headTip.y - hs * 0.38, z + hs * 0.06,
          hs * 0.06, hs * 0.13, hs * 0.03);
      }
    }
  } else if (g.mouthStyle === "boca-sugadora") {
    // Disco sugador com anel de dentinhos (lampreia/peixe-gato).
    part(headGroup, "disc", darkMat, 0, headTip.y - hs * 0.18, muzzleTipZ + hs * 0.16,
      hs * 0.34, hs * 0.34, hs * 0.34, Math.PI / 2);
    part(headGroup, "torus", bellyMat, 0, headTip.y - hs * 0.18, muzzleTipZ + hs * 0.26,
      hs * 0.26, hs * 0.26, hs * 0.07);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      part(headGroup, "cone", boneMat,
        Math.cos(a) * hs * 0.17, headTip.y - hs * 0.18 + Math.sin(a) * hs * 0.17, muzzleTipZ + hs * 0.3,
        hs * 0.035, hs * 0.09, hs * 0.035, Math.PI / 2);
    }
    // Barbilhões de bagre ao redor da boca.
    for (const side of [-1, 1]) {
      segPart(headGroup,
        { x: side * hs * 0.3, y: headTip.y - hs * 0.3, z: muzzleTipZ },
        { x: side * hs * 0.85, y: headTip.y - hs * 0.62, z: muzzleTipZ + hs * 0.35 },
        hs * 0.035, hs * 0.015, darkMat);
    }
  }

  // Nose asset (skipped where the mouth already is the nose: beak/trunk).
  if (!["bico", "bico-curvo", "bico-gancho", "bico-achatado", "tromba", "proboscide", "queliceras"].includes(g.mouthStyle)) {
    if (g.noseStyle === "focinho-escuro") {
      const nose = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.17, 6, 5), darkMat);
      nose.position.set(0, headTip.y - hs * 0.08, muzzleTipZ + hs * 0.02);
      nose.scale.set(1.25, 0.8, 0.7);
      headGroup.add(nose);
    } else if (g.noseStyle === "narinas-grandes") {
      for (const side of [-1, 1]) {
        const nostril = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.11, 6, 5), darkMat);
        nostril.position.set(side * hs * 0.17, headTip.y + hs * 0.04, muzzleTipZ + hs * 0.08);
        nostril.scale.set(1, 0.75, 0.8);
        headGroup.add(nostril);
      }
    } else if (g.noseStyle === "chifre-nasal") {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.13, hs * 0.75, 5), boneMat);
      horn.position.set(0, headTip.y + hs * 0.28, muzzleBaseZ + muzzle * 0.55);
      horn.rotation.x = -0.35;
      headGroup.add(horn);
    } else if (g.noseStyle === "focinho-umido") {
      const wetMat = new THREE.MeshStandardMaterial({ color: 0x2a1c20, roughness: 0.25, flatShading: true });
      part(headGroup, "sphere", wetMat, 0, headTip.y - hs * 0.04, muzzleTipZ + hs * 0.06,
        hs * 0.2, hs * 0.14, hs * 0.14);
      for (const side of [-1, 1]) {
        part(headGroup, "sphere", darkMat, side * hs * 0.09, headTip.y - hs * 0.02, muzzleTipZ + hs * 0.18,
          hs * 0.05, hs * 0.045, hs * 0.04);
      }
    } else if (g.noseStyle === "focinho-porco") {
      part(headGroup, "disc", bellyMat, 0, headTip.y - hs * 0.1, muzzleTipZ + hs * 0.1,
        hs * 0.26, hs * 0.26, hs * 0.26, Math.PI / 2);
      for (const side of [-1, 1]) {
        part(headGroup, "sphere", darkMat, side * hs * 0.11, headTip.y - hs * 0.1, muzzleTipZ + hs * 0.2,
          hs * 0.055, hs * 0.07, hs * 0.04);
      }
    } else if (g.noseStyle === "narinas-tubo") {
      for (const side of [-1, 1]) {
        segPart(headGroup,
          { x: side * hs * 0.14, y: headTip.y + hs * 0.18, z: muzzleBaseZ + muzzle * 0.4 },
          { x: side * hs * 0.18, y: headTip.y + hs * 0.34, z: muzzleTipZ + hs * 0.12 },
          hs * 0.055, hs * 0.045, darkMat);
      }
    } else if (g.noseStyle === "placa-nasal") {
      part(headGroup, "box", darkMat, 0, headTip.y + hs * 0.16, muzzleBaseZ + muzzle * 0.55,
        hs * 0.2, hs * 0.26, hs * 0.06, -0.35);
      for (const side of [-1, 1]) {
        part(headGroup, "sphere", boneMat, side * hs * 0.12, headTip.y + hs * 0.02, muzzleTipZ + hs * 0.05,
          hs * 0.05, hs * 0.05, hs * 0.05);
      }
    } else if (g.noseStyle === "chifres-nariz") {
      for (const [i, side] of [-1, 1].entries()) {
        part(headGroup, "cone", boneMat, side * hs * 0.14,
          headTip.y + hs * (0.3 + i * 0.08), muzzleBaseZ + muzzle * (0.45 + i * 0.22),
          hs * 0.09, hs * (0.42 - i * 0.1), hs * 0.09, -0.4, 0, -side * 0.18);
      }
    } else {
      for (const side of [-1, 1]) {
        const nostril = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.045, 5, 4), darkMat);
        nostril.position.set(side * hs * 0.1, headTip.y + hs * 0.02, muzzleTipZ + hs * 0.08);
        headGroup.add(nostril);
      }
    }
  }
  // Tusks: bone cones jutting down-forward from the muzzle sides.
  if (g.tusks && g.mouthStyle !== "tromba") {
    for (const side of [-1, 1]) {
      const tusk = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.09 * (0.6 + orn * 0.4), hs * 0.55 * orn, 5), boneMat);
      tusk.position.set(side * hs * 0.24, headTip.y - hs * 0.3, muzzleBaseZ + muzzle * 0.72);
      tusk.rotation.x = 2.65;
      tusk.rotation.z = side * 0.15;
      headGroup.add(tusk);
    }
  }
  // Head crest (pointed, swept back) or triceratops-style frill.
  if (g.crest === "crest") {
    const crest = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.34 * (0.55 + orn * 0.45), hs * 0.85 * orn, 5), darkMat);
    crest.scale.set(0.35, 1, 1);
    crest.position.set(0, headTip.y + hs * (0.42 + orn * 0.3), headTip.z + hs * 0.02);
    crest.rotation.x = -0.4;
    headGroup.add(crest);
  } else if (g.crest === "frill") {
    const frillR = hs * 0.98 * (0.55 + orn * 0.45);
    const frill = new THREE.Mesh(new THREE.CylinderGeometry(frillR, frillR, hs * 0.1, 9), bodyMat);
    frill.position.set(0, headTip.y + hs * 0.18, headTip.z - hs * 0.38);
    frill.rotation.x = Math.PI / 2 - 0.35;
    headGroup.add(frill);
    const frillRim = new THREE.Mesh(new THREE.TorusGeometry(frillR, hs * 0.06, 5, 12), darkMat);
    frillRim.position.copy(frill.position);
    frillRim.rotation.x = -0.35;
    headGroup.add(frillRim);
  }
  // Eyes asset.
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 0.35 });
  const irisMat = new THREE.MeshStandardMaterial({ color: hsl(g.hue + 0.45, 0.8, 0.5), roughness: 0.4 });
  const eyeRigs: EyeRig[] = [];
  const shineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const addEye = (x: number, y: number, z: number, rIn: number, tall = 1) => {
    const r = rIn * eyeScale;
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(x, y, z);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(r, 7, 6), eyeMat);
    eye.scale.set(0.85, tall, 0.85);
    eyeGroup.add(eye);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(r * 0.45, 6, 5), irisMat);
    iris.position.set(x * 0.04, 0, r * 0.72);
    eyeGroup.add(iris);
    // A catchlight: the sparkle that makes eyes read as alive (and a
    // filhote's huge eyes read as cute instead of just big).
    const shine = new THREE.Mesh(new THREE.SphereGeometry(r * (0.2 + baby * 0.14), 5, 4), shineMat);
    shine.position.set((x < 0 ? -1 : 1) * r * 0.3, r * 0.42, r * 0.78);
    eyeGroup.add(shine);
    headGroup.add(eyeGroup);
    eyeRigs.push({ obj: eyeGroup, restScaleY: 1 });
  };
  for (const side of [-1, 1]) {
    if (g.eyeStyle === "pedunculados") {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(hs * 0.045, hs * 0.06, hs * 0.62, 5), bodyMat);
      stalk.position.set(side * hs * 0.3, headTip.y + hs * 0.62, headTip.z + hs * 0.35);
      stalk.rotation.z = -side * 0.3;
      headGroup.add(stalk);
      addEye(side * hs * 0.42, headTip.y + hs * 0.95, headTip.z + hs * 0.38, hs * 0.15);
    } else if (g.eyeStyle === "multiplos") {
      addEye(side * hs * 0.44, headTip.y + hs * 0.3, headTip.z + hs * 0.4, hs * 0.09);
      addEye(side * hs * 0.5, headTip.y + hs * 0.08, headTip.z + hs * 0.3, hs * 0.075);
      addEye(side * hs * 0.36, headTip.y + hs * 0.48, headTip.z + hs * 0.28, hs * 0.07);
    } else if (g.eyeStyle === "grandes") {
      addEye(side * hs * 0.4, headTip.y + hs * 0.22, headTip.z + hs * 0.46, hs * 0.2);
    } else if (g.eyeStyle === "pequenos") {
      addEye(side * hs * 0.44, headTip.y + hs * 0.16, headTip.z + hs * 0.42, hs * 0.065);
    } else if (g.eyeStyle === "verticais") {
      addEye(side * hs * 0.42, headTip.y + hs * 0.18, headTip.z + hs * 0.44, hs * 0.12, 1.7);
    } else if (g.eyeStyle === "laterais") {
      addEye(side * hs * (g.headShape === "cabeca-martelo" ? 1.05 : 0.56), headTip.y + hs * 0.2, headTip.z + hs * 0.18, hs * 0.13);
    } else if (g.eyeStyle === "compostos") {
      // Olho composto: esfera grande facetada cobrindo o lado da cabeça.
      const facetMat = new THREE.MeshStandardMaterial({
        color: hsl(g.hue + 0.5, 0.85, 0.42), roughness: 0.3, flatShading: true,
      });
      const eye = part(headGroup, "sphere", facetMat, side * hs * 0.48, headTip.y + hs * 0.22, headTip.z + hs * 0.34,
        hs * 0.2, hs * 0.26, hs * 0.24);
      eyeRigs.push({ obj: eye, restScaleY: eye.scale.y });
      for (let i = 0; i < 5; i++) {
        part(headGroup, "sphere", eyeMat,
          side * hs * (0.6 + (i % 2) * 0.05), headTip.y + hs * (0.05 + i * 0.09), headTip.z + hs * (0.42 - (i % 3) * 0.07),
          hs * 0.045, hs * 0.045, hs * 0.045);
      }
    } else if (g.eyeStyle === "ocelos") {
      addEye(side * hs * 0.44, headTip.y + hs * 0.14, headTip.z + hs * 0.4, hs * 0.1);
      // Três ocelos no topo da cabeça (só desenha uma vez, no lado +).
      if (side > 0) {
        for (const [ox, oz] of [[0, 0.34], [-0.14, 0.16], [0.14, 0.16]] as const) {
          part(headGroup, "sphere", irisMat, ox * hs, headTip.y + hs * 0.62, headTip.z + oz * hs,
            hs * 0.055, hs * 0.055, hs * 0.055);
        }
      }
    } else if (g.eyeStyle === "olhos-aranha") {
      // Quatro olhos por lado, em duas fileiras na frente.
      addEye(side * hs * 0.16, headTip.y + hs * 0.26, headTip.z + hs * 0.52, hs * 0.085);
      addEye(side * hs * 0.38, headTip.y + hs * 0.3, headTip.z + hs * 0.46, hs * 0.07);
      addEye(side * hs * 0.18, headTip.y + hs * 0.06, headTip.z + hs * 0.54, hs * 0.065);
      addEye(side * hs * 0.44, headTip.y + hs * 0.1, headTip.z + hs * 0.42, hs * 0.055);
    } else if (g.eyeStyle === "olhos-camaleao") {
      // Torre cônica giratória com o olho na ponta.
      part(headGroup, "cone", bodyMat, side * hs * 0.52, headTip.y + hs * 0.26, headTip.z + hs * 0.3,
        hs * 0.2, hs * 0.22, hs * 0.2, 0, 0, -side * Math.PI / 2.3);
      addEye(side * hs * 0.72, headTip.y + hs * 0.34, headTip.z + hs * 0.32, hs * 0.075);
    } else if (g.eyeStyle === "olhos-telescopio") {
      segPart(headGroup,
        { x: side * hs * 0.3, y: headTip.y + hs * 0.34, z: headTip.z + hs * 0.3 },
        { x: side * hs * 0.42, y: headTip.y + hs * 0.62, z: headTip.z + hs * 0.44 },
        hs * 0.09, hs * 0.11, darkMat);
      addEye(side * hs * 0.44, headTip.y + hs * 0.68, headTip.z + hs * 0.48, hs * 0.11);
    } else if (g.eyeStyle === "pupila-horizontal") {
      const eye = part(headGroup, "sphere", eyeMat, side * hs * 0.5, headTip.y + hs * 0.2, headTip.z + hs * 0.34,
        hs * 0.1, hs * 0.09, hs * 0.16);
      eyeRigs.push({ obj: eye, restScaleY: eye.scale.y });
      part(headGroup, "box", irisMat, side * hs * 0.58, headTip.y + hs * 0.2, headTip.z + hs * 0.34,
        hs * 0.03, hs * 0.028, hs * 0.13);
    } else if (g.eyeStyle === "olhos-anel") {
      addEye(side * hs * (g.headShape === "cabeca-martelo" ? 1.02 : 0.46), headTip.y + hs * 0.2, headTip.z + hs * 0.4, hs * 0.12);
      const ringMat = new THREE.MeshStandardMaterial({ color: hsl(0.12, 0.9, 0.55), roughness: 0.35, flatShading: true });
      part(headGroup, "torus", ringMat, side * hs * (g.headShape === "cabeca-martelo" ? 1.02 : 0.46),
        headTip.y + hs * 0.2, headTip.z + hs * 0.47, hs * 0.13, hs * 0.13, hs * 0.035);
    } else {
      addEye(side * hs * 0.42, headTip.y + hs * 0.18, headTip.z + hs * 0.42, hs * 0.11);
    }
  }
  // Ears asset.
  const earRigs: EarRig[] = [];
  const trackEar = (obj: THREE.Object3D, side: -1 | 1) => {
    earRigs.push({ obj, side, restX: obj.rotation.x, restZ: obj.rotation.z });
  };
  if (g.earStyle !== "nenhumas") {
    const earSize = 0.45 + g.ears;
    for (const side of [-1, 1] as const) {
      if (g.earStyle === "redondas") {
        const ear = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.24 * earSize + hs * 0.08, 7, 6), bodyMat);
        ear.position.set(side * hs * 0.48, headTip.y + hs * 0.52, headTip.z + hs * 0.05);
        ear.scale.set(1, 1, 0.42);
        headGroup.add(ear);
        trackEar(ear, side);
        const inner = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.13 * earSize + hs * 0.04, 6, 5), bellyMat);
        inner.position.set(side * hs * 0.48, headTip.y + hs * 0.52, headTip.z + hs * 0.16);
        inner.scale.set(1, 1, 0.35);
        headGroup.add(inner);
        trackEar(inner, side);
      } else if (g.earStyle === "longas") {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.15, hs * (0.8 + g.ears * 0.9), 5), bodyMat);
        ear.position.set(side * hs * 0.52, headTip.y + hs * 0.18, headTip.z);
        ear.rotation.z = side * 2.55;
        ear.scale.z = 0.5;
        headGroup.add(ear);
        trackEar(ear, side);
      } else if (g.earStyle === "antenas") {
        const stalk = new THREE.Mesh(new THREE.CylinderGeometry(hs * 0.025, hs * 0.04, hs * (0.7 + g.ears * 0.5), 4), darkMat);
        stalk.position.set(side * hs * 0.26, headTip.y + hs * 0.78, headTip.z + hs * 0.18);
        stalk.rotation.z = -side * 0.45;
        stalk.rotation.x = -0.3;
        headGroup.add(stalk);
        trackEar(stalk, side);
        const tip = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.09, 6, 5), irisMat);
        tip.position.set(side * hs * 0.48, headTip.y + hs * 1.08, headTip.z + hs * 0.3);
        headGroup.add(tip);
        trackEar(tip, side);
      } else if (g.earStyle === "barbatanas") {
        const fin = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.34, hs * 0.8, 4), darkMat);
        fin.position.set(side * hs * 0.58, headTip.y + hs * 0.12, headTip.z - hs * 0.05);
        fin.rotation.z = side * 1.85;
        fin.scale.set(0.28, 1, 1.15);
        headGroup.add(fin);
        trackEar(fin, side);
      } else if (g.earStyle === "orelhas-morcego") {
        const ear = part(headGroup, "cone", bodyMat, side * hs * 0.42, headTip.y + hs * 0.78, headTip.z + hs * 0.02,
          hs * 0.26, hs * (0.55 + g.ears * 0.4), hs * 0.07, -0.15, 0, -side * 0.3);
        trackEar(ear, side);
        part(headGroup, "cone", bellyMat, side * hs * 0.42, headTip.y + hs * 0.72, headTip.z + hs * 0.1,
          hs * 0.15, hs * 0.4, hs * 0.04, -0.15, 0, -side * 0.3);
      } else if (g.earStyle === "orelhas-tufo") {
        const ear = part(headGroup, "cone", bodyMat, side * hs * 0.4, headTip.y + hs * 0.58, headTip.z + hs * 0.05,
          hs * 0.15, hs * 0.34, hs * 0.12, 0, 0, -side * 0.3);
        trackEar(ear, side);
        for (let i = -1; i <= 1; i++) {
          part(headGroup, "cone", darkMat, side * hs * 0.52 + i * hs * 0.05, headTip.y + hs * 1.0, headTip.z + hs * 0.05,
            hs * 0.035, hs * 0.3, hs * 0.035, 0, 0, -side * (0.45 + i * 0.18));
        }
      } else if (g.earStyle === "penas-ouvido") {
        for (let i = 0; i < 3; i++) {
          const feather = part(headGroup, "cone", i === 1 ? darkMat : bodyMat,
            side * hs * (0.48 + i * 0.05), headTip.y + hs * (0.42 - i * 0.14), headTip.z - hs * 0.08,
            hs * 0.09, hs * 0.34, hs * 0.03, -0.9, 0, -side * (0.7 + i * 0.22));
          trackEar(feather, side);
        }
      } else if (g.earStyle === "antenas-pluma" || g.earStyle === "antenas-clava" || g.earStyle === "antenas-longas") {
        const len = g.earStyle === "antenas-longas" ? 1.7 : 1.05;
        const base: Pt = { x: side * hs * 0.24, y: headTip.y + hs * 0.5, z: headTip.z + hs * 0.22 };
        const mid: Pt = { x: side * hs * 0.55, y: headTip.y + hs * (0.5 + len * 0.55), z: headTip.z + hs * 0.4 };
        const tip: Pt = { x: side * hs * (0.55 + len * 0.42), y: headTip.y + hs * (0.5 + len * 0.72), z: headTip.z + hs * 0.55 };
        const stalk = segPart(headGroup, base, mid, hs * 0.035, hs * 0.028, darkMat);
        trackEar(stalk, side);
        segPart(headGroup, mid, tip, hs * 0.028, hs * 0.02, darkMat);
        if (g.earStyle === "antenas-clava") {
          part(headGroup, "sphere", irisMat, tip.x, tip.y, tip.z, hs * 0.11, hs * 0.14, hs * 0.11);
        } else if (g.earStyle === "antenas-pluma") {
          for (let i = 0; i < 5; i++) {
            const f = i / 4;
            const px = mid.x + (tip.x - mid.x) * f, py = mid.y + (tip.y - mid.y) * f, pz = mid.z + (tip.z - mid.z) * f;
            part(headGroup, "cone", darkMat, px, py + hs * 0.08, pz,
              hs * 0.025, hs * 0.17, hs * 0.025, 0.5, 0, -side * 0.8);
            part(headGroup, "cone", darkMat, px, py - hs * 0.02, pz,
              hs * 0.025, hs * 0.15, hs * 0.025, -0.6, 0, -side * 1.9);
          }
        }
      } else if (g.earStyle === "guelras") {
        // Três fendas de guelra + opérculo atrás da cabeça.
        part(headGroup, "sphere", darkMat, side * hs * 0.52, headTip.y + hs * 0.02, headTip.z - hs * 0.12,
          hs * 0.1, hs * 0.42, hs * 0.34);
        for (let i = 0; i < 3; i++) {
          part(headGroup, "box", bellyMat, side * hs * 0.58, headTip.y + hs * 0.02, headTip.z - hs * (0.02 + i * 0.13),
            hs * 0.035, hs * 0.3, hs * 0.045, 0.25);
        }
      } else if (g.ears > 0.05) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.16, hs * (0.4 + g.ears), 5), bodyMat);
        ear.position.set(side * hs * 0.4, headTip.y + hs * 0.55, headTip.z + hs * 0.1);
        ear.rotation.z = -side * 0.35;
        headGroup.add(ear);
        trackEar(ear, side);
      }
    }
  }
  // Horns.
  for (let i = 0; i < g.horns; i++) {
    for (const side of i === 0 ? [-1, 1] : [0]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.13 * (0.55 + orn * 0.45), hs * 0.85 * orn, 5), boneMat);
      horn.position.set(side * hs * 0.3, headTip.y + hs * 0.6, headTip.z + hs * 0.05 - i * hs * 0.3);
      horn.rotation.x = -0.5;
      horn.rotation.z = -side * 0.25;
      headGroup.add(horn);
    }
  }
  // Head light organs: antenna tips, a glowing face, or the anglerfish
  // lure that hangs in front of the mouth when the style is lanternas.
  if (glowKit && bio.style === "antenas") {
    for (const side of [-1, 1] as const) {
      const base: Pt = { x: side * hs * 0.3, y: headTip.y + hs * 0.52, z: headTip.z + hs * 0.18 };
      const mid: Pt = { x: side * hs * 0.62, y: headTip.y + hs * (1.05 + bio.size * 0.35), z: headTip.z + hs * 0.42 };
      const tip: Pt = { x: side * hs * 0.78, y: headTip.y + hs * (1.28 + bio.size * 0.45), z: headTip.z + hs * 0.72 };
      glowKit.stalk(headGroup, base, mid, hs * 0.045);
      glowKit.stalk(headGroup, mid, tip, hs * 0.035);
      glowKit.orb(headGroup, tip, organR * 1.55, side < 0 ? 0.15 : 0.55);
    }
  } else if (glowKit && bio.style === "rosto") {
    // Forehead gem, cheek lights and a dotted brow line.
    glowKit.orb(headGroup, { x: 0, y: headTip.y + hs * 0.58, z: muzzleBaseZ + hs * 0.08 }, organR * 1.5, 0.1);
    for (const side of [-1, 1] as const) {
      glowKit.orb(headGroup, { x: side * hs * 0.52, y: headTip.y - hs * 0.08, z: muzzleBaseZ + hs * 0.22 }, organR * 1.15, side < 0 ? 0.3 : 0.7);
      const browCount = 2 + Math.round(bio.density * 3);
      for (let i = 0; i < browCount; i++) {
        const f = browCount === 1 ? 0.5 : i / (browCount - 1);
        glowKit.orb(headGroup, {
          x: side * hs * (0.18 + f * 0.42),
          y: headTip.y + hs * (0.42 - f * 0.1),
          z: muzzleBaseZ + hs * (0.3 - f * 0.12),
        }, organR * 0.72, f * 0.8 + (side < 0 ? 0 : 0.4));
      }
    }
  } else if (glowKit && bio.style === "lanternas") {
    // The lure: a stalk arching from the forehead, lantern dangling in
    // front of the mouth — bait for prey, or a lamp to see by.
    const base: Pt = { x: 0, y: headTip.y + hs * 0.55, z: headTip.z + hs * 0.25 };
    const arch: Pt = { x: 0, y: headTip.y + hs * (1.05 + bio.size * 0.3), z: muzzleTipZ + hs * 0.25 };
    const lure: Pt = { x: 0, y: headTip.y + hs * 0.28, z: muzzleTipZ + hs * (0.62 + bio.size * 0.25) };
    glowKit.stalk(headGroup, base, arch, hs * 0.04);
    glowKit.stalk(headGroup, arch, lure, hs * 0.03);
    glowKit.orb(headGroup, lure, organR * 1.9, 0.25);
  }
  // Filhote face: rosy cheeks and a downy tuft — the details that
  // make the baby read as a baby of THIS species, not a shrunken adult.
  if (baby > 0.22) {
    const cheekMat = new THREE.MeshStandardMaterial({
      color: hsl((g.hue + 0.95) % 1, 0.75, 0.68), roughness: 0.9,
      transparent: true, opacity: 0.5 * baby, flatShading: true,
    });
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.2, 7, 6), cheekMat);
      cheek.position.set(side * hs * 0.5, headTip.y - hs * 0.2, muzzleBaseZ + hs * 0.08);
      cheek.scale.set(0.55, 0.8, 1.15);
      headGroup.add(cheek);
    }
    for (let i = -1; i <= 1; i++) {
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(hs * 0.09, hs * 0.42 * baby + hs * 0.1, 5), bellyMat);
      tuft.position.set(i * hs * 0.14, headTip.y + hs * 0.62, headTip.z + hs * 0.16);
      tuft.rotation.z = -i * 0.38;
      tuft.rotation.x = -0.25;
      headGroup.add(tuft);
    }
  }
  // Pivot at the neck base, so grazing/head-bob rotations hinge where
  // the neck meets the body instead of swinging around the ground. The
  // rest pitch comes from the front spine's slope, so the head is
  // carried by the sculpted spine, not levelled against it.
  const headObj = pivotize(headGroup, headBase);
  headObj.rotation.x = headPitch;
  torso.add(headObj);

  // --- Tail: segmented chain curving down/back.
  let tailObj: THREE.Object3D | null = null;
  if (g.tailLen > 0.05 && g.tailSegments > 0) {
    const tailGroup = new THREE.Group();
    const segs = Math.max(2, g.tailSegments);
    const pts: Pt[] = [];
    const rads: [number, number, number][] = [];
    // The tail continues the REAR vertebra (see tailPoints): drop the
    // rear of the spine and the tail base drops with it; lift the
    // spine and the tail stays out behind as a counterweight.
    pts.push(...tailPoints(g, info, tilt));
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      // Tail asset sets the thickness profile along the chain.
      const thick = g.tailStyle === "grossa" || g.tailStyle === "abdomen-aracnideo" ? 1.55
        : g.tailStyle === "fina" || g.tailStyle === "cauda-cerdas" ? 0.55
          : g.tailStyle === "fofa" ? 1.25
            : g.tailStyle === "leme" || g.tailStyle === "nadadeira-vertical" || g.tailStyle === "nadadeira-horizontal" ? 0.8
              : g.tailStyle === "cauda-preensil" ? 0.7 : 1;
      const taper = g.tailStyle === "fofa" ? 1 - t * 0.35
        : g.tailStyle === "abdomen-aracnideo" ? 0.55 + Math.sin(t * Math.PI) * 0.75
          : 1 - t * 0.85;
      const r = W * 0.5 * thick * taper;
      rads.push(g.tailStyle === "leme" || g.tailStyle === "nadadeira-vertical" ? [r * 0.45, r * 1.5, 0]
        : g.tailStyle === "nadadeira-horizontal" ? [r * 1.6, r * 0.4, 0] : [r, r, 0]);
    }
    tailGroup.add(loft(pts, rads, 6, g.habitat === "water" ? darkMat : bodyMat));
    // Tail club: a heavy bony knob at the very tip.
    if (g.tailClub) {
      const tip = pts[segs]!;
      const club = new THREE.Mesh(new THREE.SphereGeometry(W * 0.55 * (0.55 + orn * 0.45), 6, 5), darkMat);
      club.position.set(tip.x, tip.y, tip.z - s * 0.06);
      club.scale.set(0.95, 0.95, 1.15);
      club.castShadow = true;
      tailGroup.add(club);
    }
    // Tail asset extras: fluffy tufts, segment rings, spear tip.
    if (g.tailStyle === "fofa") {
      for (let i = 1; i <= segs; i++) {
        const pt = pts[i]!;
        const puff = new THREE.Mesh(new THREE.SphereGeometry(W * 0.42, 6, 5), darkMat);
        puff.position.set(pt.x, pt.y, pt.z);
        puff.scale.set(1, 0.9, 1.25);
        tailGroup.add(puff);
      }
    } else if (g.tailStyle === "segmentada") {
      for (let i = 1; i < segs; i++) {
        const pt = pts[i]!;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(rads[i]![0] * 1.06, s * 0.035, 5, 9), darkMat);
        ring.position.set(pt.x, pt.y, pt.z);
        tailGroup.add(ring);
      }
    } else if (g.tailStyle === "ponta-de-lanca" && !g.tailClub) {
      const tip = pts[segs]!;
      const spear = new THREE.Mesh(new THREE.ConeGeometry(W * 0.34 * (0.55 + orn * 0.45), s * 0.55 * orn, 4), boneMat);
      spear.position.set(tip.x, tip.y, tip.z - s * 0.22);
      spear.rotation.x = -Math.PI / 2;
      spear.scale.set(0.35, 1, 1.5);
      tailGroup.add(spear);
    } else if (g.tailStyle === "cauda-penas-leque" || g.tailStyle === "cauda-penas-longa") {
      const tip = pts[segs]!;
      const n = g.tailStyle === "cauda-penas-leque" ? 7 : 5;
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1) - 0.5;
        const len = g.tailStyle === "cauda-penas-leque" ? s * 0.55 : s * (0.85 - Math.abs(f) * 0.35);
        part(tailGroup, "cone", i % 2 === 0 ? darkMat : bodyMat,
          tip.x + f * W * 1.5, tip.y + (g.tailStyle === "cauda-penas-leque" ? Math.abs(f) * s * 0.18 : 0),
          tip.z - len * 0.45,
          W * 0.16, len * 0.55, s * 0.03, -Math.PI / 2 + 0.18, 0, -f * 0.9);
        if (g.tailStyle === "cauda-penas-leque") {
          part(tailGroup, "sphere", irisMat, tip.x + f * W * 1.7, tip.y + Math.abs(f) * s * 0.2, tip.z - len * 0.92,
            W * 0.11, W * 0.13, s * 0.03);
        }
      }
    } else if (g.tailStyle === "cauda-preensil") {
      // Ponta enrolada em espiral, pronta para agarrar galhos.
      const tip = pts[segs]!;
      part(tailGroup, "torus", darkMat, tip.x, tip.y - s * 0.12, tip.z - s * 0.16,
        W * 0.3, W * 0.3, s * 0.05, 0.4);
      part(tailGroup, "sphere", bellyMat, tip.x, tip.y - s * 0.3, tip.z - s * 0.3,
        W * 0.14, W * 0.14, W * 0.14);
    } else if (g.tailStyle === "cauda-anelada") {
      for (let i = 1; i < segs; i++) {
        const pt = pts[i]!;
        part(tailGroup, "torus", i % 2 === 0 ? darkMat : bellyMat, pt.x, pt.y, pt.z,
          rads[i]![0] * 1.05, rads[i]![1] * 1.05, s * 0.04);
      }
    } else if (g.tailStyle === "abdomen-aracnideo") {
      // Abdômen grande e redondo com fiandeiras na ponta.
      const mid = pts[Math.max(1, segs - 1)]!;
      const tip = pts[segs]!;
      part(tailGroup, "sphere", darkMat, mid.x, mid.y + s * 0.05, mid.z - s * 0.1,
        W * 0.85, H * 0.8, W * 1.05);
      for (const side of [-1, 0, 1]) {
        part(tailGroup, "cone", bodyMat, tip.x + side * W * 0.22, tip.y - s * 0.05, tip.z - s * 0.18,
          W * 0.11, s * 0.2, W * 0.11, -Math.PI / 2.2, 0, -side * 0.3);
      }
    } else if (g.tailStyle === "ferrao-escorpiao") {
      // Cauda segmentada erguida sobre as costas com ferrão na ponta.
      const base = pts[0]!;
      const arc: Pt[] = [];
      for (let i = 0; i <= 5; i++) {
        const f = i / 5;
        arc.push({
          x: 0,
          y: base.y + Math.sin(f * Math.PI * 0.85) * s * 0.95,
          z: base.z - Math.sin(f * Math.PI * 0.5) * g.tailLen * s * 0.55 + f * f * g.tailLen * s * 0.5,
        });
      }
      for (let i = 0; i < arc.length - 1; i++) {
        segPart(tailGroup, arc[i]!, arc[i + 1]!, W * 0.2, W * 0.16, darkMat);
        part(tailGroup, "sphere", bodyMat, arc[i]!.x, arc[i]!.y, arc[i]!.z, W * 0.2, W * 0.18, W * 0.2);
      }
      const stingTip = arc[arc.length - 1]!;
      part(tailGroup, "sphere", darkMat, stingTip.x, stingTip.y, stingTip.z, W * 0.24, W * 0.28, W * 0.24);
      part(tailGroup, "cone", boneMat, stingTip.x, stingTip.y - s * 0.22, stingTip.z + s * 0.08,
        W * 0.09, s * 0.3, W * 0.09, Math.PI - 0.35);
    } else if (g.tailStyle === "nadadeira-vertical" || g.tailStyle === "nadadeira-horizontal") {
      // Caudal bifurcada: vertical (peixe) ou horizontal (baleia).
      const tip = pts[segs]!;
      const vertical = g.tailStyle === "nadadeira-vertical";
      for (const side of [-1, 1]) {
        part(tailGroup, "cone", darkMat,
          tip.x + (vertical ? 0 : side * W * 0.55),
          tip.y + (vertical ? side * W * 0.55 : 0),
          tip.z - s * 0.32,
          vertical ? s * 0.035 : W * 0.5, s * 0.42, vertical ? W * 0.5 : s * 0.035,
          -Math.PI / 2, 0, vertical ? side * 0.5 : 0);
      }
    } else if (g.tailStyle === "cauda-cerdas") {
      const tip = pts[segs]!;
      for (let i = -2; i <= 2; i++) {
        segPart(tailGroup, tip,
          { x: tip.x + i * W * 0.22, y: tip.y + Math.abs(i) * s * 0.03, z: tip.z - s * (0.55 - Math.abs(i) * 0.07) },
          s * 0.022, s * 0.008, darkMat);
      }
    }
    // Tail fluke: fully aquatic swimmers only. A land (or even amphibious)
    // animal never renders a fish tail — fins are aquatic equipment, gated
    // by habitat here as well as in the genome, so even a legacy saved
    // genome carrying fins on a land species cannot show them.
    if (g.habitat === "water" && g.tailStyle !== "nadadeira-vertical" && g.tailStyle !== "nadadeira-horizontal") {
      const fin = new THREE.Mesh(new THREE.ConeGeometry(W * 0.7, g.tailLen * s * 0.4, 4), darkMat);
      fin.position.set(0, pts[segs]!.y, pts[segs]!.z - g.tailLen * s * 0.15);
      fin.rotation.x = Math.PI / 2;
      fin.scale.set(0.25, 1, 1.6);
      tailGroup.add(fin);
    }
    // Glowing tail: light rings down the chain and a bright tip — the
    // part a predator grabs while the animal itself escapes.
    if (glowKit && bio.style === "cauda") {
      const ringCount = 2 + Math.round(bio.density * 5);
      for (let i = 0; i < ringCount; i++) {
        const f = 0.22 + (i / Math.max(1, ringCount - 1)) * 0.68;
        const idx = Math.min(segs, Math.round(f * segs));
        const pt = pts[idx]!;
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(Math.max(organR * 1.2, rads[idx]![0] * 1.08), organR * 0.42, 5, 12),
          glowKit.core(i / ringCount),
        );
        ring.position.set(pt.x, pt.y, pt.z);
        ring.castShadow = false;
        tailGroup.add(ring);
        glowKit.orb(tailGroup, { x: pt.x, y: pt.y + rads[idx]![1] * 0.95, z: pt.z }, organR * 0.8, i / ringCount);
      }
      const tip = pts[segs]!;
      glowKit.orb(tailGroup, { x: tip.x, y: tip.y, z: tip.z - organR * 0.6 }, organR * 1.8, 0.85);
    }
    // Pivot at the tail base so the sway hinges at the rump.
    tailObj = pivotize(tailGroup, pts[0]!);
    torso.add(tailObj);
  }

  // --- Dorsal spikes.
  for (let i = 0; i < g.spikes; i++) {
    const t = 0.15 + (i / Math.max(1, g.spikes)) * 0.6;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(s * 0.07 * (0.6 + orn * 0.4), s * 0.3 * orn, 4), darkMat);
    spike.position.set(0, backY(t) + s * 0.08, spineAt(info, t).z);
    spike.rotation.x = -0.3 - slopeAt(t);
    torso.add(spike);
  }

  // --- Dorsal plates (Godzilla-style): a row of tall, thin bony plates
  // along the spine, tallest over the mid-back.
  if (g.dorsalPlates > 0) {
    const n = Math.round(g.dorsalPlates);
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : 0.1 + (i / (n - 1)) * 0.72;
      const hgt = s * (0.3 + Math.sin(t * Math.PI) * 0.34) * orn;
      const plate = new THREE.Mesh(new THREE.ConeGeometry(s * 0.17, hgt, 4), boneMat);
      plate.scale.set(0.3, 1, 1.2);
      plate.rotation.y = Math.PI / 4;
      plate.rotation.x = -0.1 - slopeAt(t);
      plate.position.set(0, backY(t) + hgt * 0.32, spineAt(info, t).z);
      plate.castShadow = true;
      torso.add(plate);
    }
  }

  // --- Dorsal sail (Spinosaurus-style): a skin membrane stretched over
  // tall neural spines along the back.
  if (g.sailHeight > 0.02) {
    const sailH = g.sailHeight * s * 1.2;
    // The sail's base is the sculpted spine itself, sampled along it —
    // mould the back and the membrane follows, hump and all.
    const sailBase = (t: number) => backY(0.16 + t * 0.64) - H * 0.25;
    const sailZ = (t: number) => spineAt(info, 0.16 + t * 0.64).z;
    const shape = new THREE.Shape();
    shape.moveTo(sailZ(0), sailBase(0));
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      shape.lineTo(sailZ(t), sailBase(t) + sailH * (0.22 + Math.sin(t * Math.PI) * 0.88));
    }
    for (let i = 8; i >= 0; i--) {
      const t = i / 8;
      shape.lineTo(sailZ(t), sailBase(t));
    }
    shape.closePath();
    const sailGeo = new THREE.ExtrudeGeometry(shape, { depth: s * 0.05, bevelEnabled: false });
    sailGeo.translate(0, 0, -s * 0.025);
    const sailMat = new THREE.MeshStandardMaterial({
      color: hsl(g.hue, g.sat * 0.85, Math.min(0.85, g.light * 1.25 + 0.08)),
      roughness: 0.9, flatShading: true, side: THREE.DoubleSide,
    });
    const sail = new THREE.Mesh(sailGeo, sailMat);
    // Shape XY plane: with a -90° Y rotation, shape-x becomes world +Z (rear
    // to head), shape-y stays up, and the extrusion becomes world X — the
    // thin direction across the back.
    sail.rotation.y = -Math.PI / 2;
    sail.castShadow = true;
    torso.add(sail);
    // Neural spines poking through the membrane, rooted in the spine.
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      const base = sailBase(t);
      const len = sailH * (0.3 + Math.sin(t * Math.PI) * 0.85) + s * 0.05;
      const spine = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.022, s * 0.03, len, 5), boneMat);
      spine.position.set(0, base + len / 2, sailZ(t));
      spine.rotation.x = -slopeAt(0.16 + t * 0.64);
      torso.add(spine);
    }
  }

  // --- Body light organs, hung on the sculpted spine like every other
  // part: photophore rows, luminous bands, hanging lanterns, a glowing
  // dorsal row or a counter-lit belly.
  if (glowKit && bio.style !== "antenas" && bio.style !== "rosto") {
    const widthAt = (t: number) => {
      const profile = Math.sin(Math.pow(Math.max(0, Math.min(1, t)), 0.8) * Math.PI * 0.92 + 0.1);
      return W * (0.35 + profile * 0.75);
    };
    if (bio.style === "pontos") {
      const rows = 4 + Math.round(bio.density * 6);
      for (let i = 0; i < rows; i++) {
        const t = 0.1 + (i / Math.max(1, rows - 1)) * 0.8;
        const p = spineAt(info, t);
        for (const side of [-1, 1] as const) {
          glowKit.orb(torso, {
            x: side * widthAt(t) * 0.94,
            y: p.y + spineRadiusYAt(info, t) * 0.22,
            z: p.z,
          }, organR, i / rows + (side < 0 ? 0 : 0.33));
          if (bio.density > 0.45) {
            glowKit.orb(torso, {
              x: side * widthAt(t) * 0.82,
              y: p.y - spineRadiusYAt(info, t) * 0.42,
              z: p.z + L * 0.025,
            }, organR * 0.72, i / rows + 0.18 + (side < 0 ? 0 : 0.33));
          }
        }
        glowKit.orb(torso, { x: 0, y: backY(t) + organR * 0.35, z: p.z }, organR * 0.85, i / rows + 0.55);
      }
    } else if (bio.style === "faixas") {
      const bands = 3 + Math.round(bio.density * 5);
      for (let i = 0; i < bands; i++) {
        const t = 0.14 + (i / Math.max(1, bands - 1)) * 0.72;
        const p = spineAt(info, t);
        const band = new THREE.Mesh(
          new THREE.TorusGeometry(widthAt(t) * 1.02, organR * 0.5, 5, 14),
          glowKit.core(i / bands),
        );
        band.position.set(0, p.y, p.z);
        band.rotation.x = -slopeAt(t);
        band.scale.set(1, Math.max(0.65, spineRadiusYAt(info, t) / Math.max(0.05, widthAt(t))), 1);
        band.castShadow = false;
        torso.add(band);
      }
      // A lateral line of light running nose-to-tail on each flank.
      const lineCount = 7 + Math.round(bio.density * 9);
      for (let i = 0; i < lineCount; i++) {
        const t = 0.06 + (i / Math.max(1, lineCount - 1)) * 0.88;
        const p = spineAt(info, t);
        for (const side of [-1, 1] as const) {
          const bead = glowKit.orb(torso, {
            x: side * widthAt(t) * 0.98,
            y: p.y - spineRadiusYAt(info, t) * 0.05,
            z: p.z,
          }, organR * 0.78, i / lineCount + (side < 0 ? 0 : 0.4));
          bead.scale.z *= 1.9;
        }
      }
    } else if (bio.style === "lanternas") {
      const pairs = 2 + Math.round(bio.density * 4);
      for (let i = 0; i < pairs; i++) {
        const t = 0.16 + (i / Math.max(1, pairs - 1)) * 0.68;
        const p = spineAt(info, t);
        for (const side of [-1, 1] as const) {
          const root: Pt = {
            x: side * widthAt(t) * 0.72,
            y: p.y + spineRadiusYAt(info, t) * 0.72,
            z: p.z,
          };
          const drop = s * (0.28 + bio.size * 0.3) * (0.7 + ((i * 37) % 40) / 80);
          const lantern: Pt = {
            x: side * (widthAt(t) + s * 0.16),
            y: root.y - drop,
            z: p.z + s * 0.05,
          };
          glowKit.stalk(torso, root, lantern, organR * 0.32);
          glowKit.orb(torso, lantern, organR * 1.65, i / pairs + (side < 0 ? 0 : 0.45));
        }
      }
    } else if (bio.style === "dorsal") {
      const nodes = 5 + Math.round(bio.density * 8);
      for (let i = 0; i < nodes; i++) {
        const t = 0.07 + (i / Math.max(1, nodes - 1)) * 0.86;
        const p = spineAt(info, t);
        const lift = g.sailHeight > 0.02
          ? g.sailHeight * s * 1.2 * (0.22 + Math.sin(Math.max(0, Math.min(1, (t - 0.16) / 0.64)) * Math.PI) * 0.88) * 0.92
          : g.dorsalPlates > 0
            ? s * (0.3 + Math.sin(t * Math.PI) * 0.34) * orn * 0.82
            : organR * 1.4;
        const node = glowKit.orb(torso, {
          x: 0,
          y: backY(t) + lift,
          z: p.z,
        }, organR * (1.05 + Math.sin(t * Math.PI) * 0.45), i / nodes);
        node.scale.x *= 0.55;
        node.scale.y *= 1.35;
        if (bio.density > 0.5) {
          for (const side of [-1, 1] as const) {
            glowKit.orb(torso, {
              x: side * widthAt(t) * 0.55,
              y: p.y + spineRadiusYAt(info, t) * 0.82,
              z: p.z,
            }, organR * 0.68, i / nodes + (side < 0 ? 0.2 : 0.55));
          }
        }
      }
    } else if (bio.style === "barriga") {
      // Counter-illumination: a luminous belly plate plus two rows of
      // photophores along its edge, erasing the silhouette from below.
      const bellyGlow = loft(
        spine.slice(1, rings - 1).map((p) => ({ ...p, y: p.y - H * 0.78 })),
        radii.slice(1, rings - 1).map(([w, h]) => [w * 0.72, h * 0.2, 0] as [number, number, number]),
        8,
        glowKit.core(0.2),
      );
      bellyGlow.castShadow = false;
      torso.add(bellyGlow);
      const rows = 4 + Math.round(bio.density * 6);
      for (let i = 0; i < rows; i++) {
        const t = 0.1 + (i / Math.max(1, rows - 1)) * 0.8;
        const p = spineAt(info, t);
        for (const side of [-1, 1] as const) {
          glowKit.orb(torso, {
            x: side * widthAt(t) * 0.62,
            y: p.y - spineRadiusYAt(info, t) * 0.88,
            z: p.z,
          }, organR * 0.95, i / rows + (side < 0 ? 0 : 0.4));
        }
      }
    } else if (bio.style === "cauda" && !tailObj) {
      // No tail to light: the rump carries the decoy light instead.
      const rear = spineAt(info, 0.03);
      glowKit.orb(torso, { x: 0, y: rear.y + H * 0.15, z: rear.z - s * 0.12 }, organR * 1.9, 0.8);
    }
  }

  // --- Torso tilt for upright skeletons. The torso group pivots on the
  // hip point (rear of the spine): bipeds stand almost vertical, theropods
  // lean forward over their hind legs. Horizontal animals keep identity.
  // The tilt is continuous, so lifting the spine in the editor rears the
  // animal up gradually instead of snapping between postures.
  if (tilt > 0) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-tilt, 0, 0));
    torso.quaternion.copy(q);
    const hipLocal = new THREE.Vector3(0, spine[0]!.y, -L / 2);
    const hipWorld = new THREE.Vector3(0, legLen * 0.95 + H * 0.3, -L * 0.05);
    torso.position.copy(hipWorld).sub(hipLocal.clone().applyQuaternion(q));
  }
  const toWorld = (p: Pt): Pt => {
    if (tilt === 0) return p;
    const v = new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(torso.quaternion).add(torso.position);
    return { x: v.x, y: v.y, z: v.z };
  };

  // --- Legs: jointed, hanging from the spine. Each pair's hips attach
  // to the spine at its t, so moulding a vertebra moves the hips (and
  // shoulders) with it while the feet stay planted — a raised front
  // stretches the front legs, a dropped rear crouches the hind ones.
  // Once the spine is lifted past the upright threshold (posture pick
  // or sculpted ramp), only the hind pair walks; every pair in front of
  // it lifts off the ground and hangs from the spine as arms — that is
  // how sculpting the spine up turns a quadruped into a biped.
  const legRigs: LimbRig[] = [];
  const armRigs: LimbRig[] = [];
  const bones = normalizeBoneOffsets(g.boneOffsets, g.tailSegments);
  const legPairs = g.legs > 0 ? Math.max(1, Math.round(g.legs / 2)) : 0;
  const pairT = (p: number) => legPairs === 1 ? 0.32
    : legPairs === 2 ? [0.16, 0.82][p]!
    : 0.12 + (p / (legPairs - 1)) * 0.72;
  for (let p = 0; p < legPairs; p++) {
    const t = pairT(p);
    const attach = spineAt(info, t);
    for (const side of [-1, 1] as const) {
      const sideIdx = side < 0 ? 0 : 1;
      if (upright && p > 0) {
        // Front leg lifted off the ground by the raised spine: now an
        // arm hanging from its spine attachment, counter-swinging
        // against the hind leg on its side.
        const len = Math.max(0.15, legLen * 0.92);
        // Still this leg pair's bones: hip/knee/ankle offsets reposition
        // shoulder/elbow/hand, the same joints the player dragged.
        const lb = bones.legs[p]!;
        const shoulder = addPt({ x: side * W * 0.82, y: attach.y - H * 0.2, z: attach.z }, boneLocal(g, lb.hip));
        const elbow = addPt({ x: side * (W * 0.95 + len * 0.18), y: attach.y - H * 0.2 - len * 0.52, z: attach.z + len * 0.22 }, boneLocal(g, lb.knee));
        const hand = addPt({ x: side * (W * 0.9 + len * 0.24), y: attach.y - H * 0.2 - len * 0.95, z: attach.z + len * 0.38 }, boneLocal(g, lb.ankle));
        const arm = limb(shoulder, elbow, hand, s * 0.075 * legThick, s * 0.05 * legThick, bodyMat, g.footStyle, darkMat,
          side, (1 - sideIdx) * Math.PI, t);
        arm.boneKind = "leg";
        arm.pair = p;
        armRigs.push(arm);
        torso.add(arm.root);
        continue;
      }
      const lb = bones.legs[p]!;
      const hipBase = toWorld({ x: side * W * (upright ? 0.72 : 0.8), y: attach.y - H * 0.28, z: attach.z });
      const hip = addPt(hipBase, boneWorld(g, lb.hip));
      const footBase: Pt = upright
        ? { x: side * (W * 0.8 + legLen * 0.08), y: 0.03, z: hipBase.z + legLen * 0.26 }
        : { x: side * (W * 0.9 + legLen * 0.1), y: 0.03, z: hipBase.z + (p % 2 === 0 ? 0.14 : -0.02) * s };
      const foot = addPt(footBase, boneWorld(g, lb.ankle));
      // Knee halfway down, splaying wider the lower the spine carries
      // the hip (a sagging spine crouches; a lifted one stretches).
      const splay = upright ? legLen * 0.12
        : legLen * (0.1 + Math.max(0, 1 - hip.y / Math.max(0.2, legLen + H)) * 0.3);
      const knee = addPt({
        x: side * (W * 0.9 + splay),
        y: Math.max(0.08, hipBase.y * 0.48),
        z: hipBase.z + (upright ? legLen * 0.34 : (p % 2 === 0 ? 0.06 : -0.06) * s),
      }, boneWorld(g, lb.knee));
      const thick = upright ? 1.25 : 1;
      const leg = limb(hip, knee, foot, s * 0.09 * legThick * thick, s * 0.055 * legThick * thick,
        p % 2 === 0 ? bodyMat : darkMat, g.footStyle, darkMat,
        side, upright ? gaitPhase(1, 0, sideIdx) : gaitPhase(legPairs, p, sideIdx), t);
      leg.boneKind = "leg";
      leg.pair = p;
      legRigs.push(leg);
      group.add(leg.root);
    }
  }

  // --- Arms: forelimbs that do NOT walk — they hang from the shoulders
  // on the front of the spine (inside the torso group, so they tilt and
  // mould with the body). Godzilla gets long usable arms; a theropod's
  // are tiny, held at the chest, because its armLen is small. Never on
  // swimmers or fliers: their forelimbs are fins/wings (enforced in
  // sanitizeForHabitat too).
  if (g.arms >= 2 && g.habitat !== "water" && g.habitat !== "air") {
    const armLenW = Math.max(0.12, g.armLen * s);
    const armR = s * (0.028 + 0.032 * legThick);
    // If lifted front legs already hang at the shoulders, the true arms
    // attach a little further forward so the pairs do not overlap.
    const t = armRigs.length > 0 ? 0.9 : 0.8;
    const attach = spineAt(info, t);
    for (const side of [-1, 1] as const) {
      const shoulder = addPt({ x: side * W * 0.82, y: attach.y - H * 0.15, z: attach.z }, boneLocal(g, bones.shoulder));
      const elbow = addPt({ x: side * (W * 0.92 + armLenW * 0.2), y: attach.y - H * 0.15 - armLenW * 0.52, z: attach.z + armLenW * 0.24 }, boneLocal(g, bones.elbow));
      const hand = addPt({ x: side * (W * 0.88 + armLenW * 0.26), y: attach.y - H * 0.15 - armLenW * 0.95, z: attach.z + armLenW * 0.4 }, boneLocal(g, bones.wrist));
      // Arms counter-swing against the leg on their side: against the
      // hind leg on upright skeletons, against the front leg otherwise.
      const sideIdx = side < 0 ? 0 : 1;
      const armPhase = (upright ? 1 - sideIdx : sideIdx) * Math.PI;
      const arm = limb(shoulder, elbow, hand, armR, armR * 0.62, darkMat, g.footStyle === "garras" ? "garras" : "patas", boneMat,
        side, armPhase, t);
      arm.boneKind = "arm";
      arm.pair = 0;
      armRigs.push(arm);
      torso.add(arm.root);
    }
  }

  // --- Fins (sides + dorsal): water and amphibious animals only — a
  // terrestrial or flying species never shows fins, whatever the genome
  // happens to carry.
  const finRigs: FinRig[] = [];
  if (g.fins > 0 && (g.habitat === "water" || g.habitat === "amphibious")) {
    const finGeo = new THREE.ConeGeometry(s * 0.22, s * 0.55 * (0.62 + orn * 0.38), 4);
    const sidePairs = Math.min(3, Math.ceil(g.fins / 2));
    for (let i = 0; i < sidePairs; i++) {
      const t = 0.3 + i * 0.22;
      for (const side of [-1, 1] as const) {
        const fin = new THREE.Mesh(finGeo, darkMat);
        const fp = spineAt(info, t);
        fin.position.set(side * W * 1.05, fp.y - H * 0.15, fp.z);
        fin.rotation.z = side * 1.9;
        fin.rotation.x = -slopeAt(t);
        fin.scale.set(0.3, 1, 1);
        finRigs.push({ obj: fin, side, restX: fin.rotation.x, restZ: fin.rotation.z });
        torso.add(fin);
      }
    }
    if (g.fins % 2 === 1 || g.habitat === "water") {
      const dorsal = new THREE.Mesh(finGeo, darkMat);
      dorsal.position.set(0, backY(0.5) + s * 0.1, spineAt(info, 0.5).z);
      dorsal.rotation.x = -slopeAt(0.5);
      dorsal.scale.set(0.25, 1.1, 1.5);
      finRigs.push({ obj: dorsal, side: 0, restX: dorsal.rotation.x, restZ: 0 });
      torso.add(dorsal);
    }
  }

  // --- Wings: membrane stretched over finger struts, hanging from a
  // shoulder pivot. The pivot is what the animation rotates: z flaps
  // both wings together (mirrored by side — they used to beat in
  // anti-phase), y folds them back against the body at rest.
  const wingRigs: WingRig[] = [];
  if (g.wings) {
    const wingSpan = L * (0.55 + orn * 0.45); // stubby on a filhote
    for (const side of [-1, 1] as const) {
      const pivot = new THREE.Group();
      const wing = new THREE.Group();
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(side * wingSpan * 0.9, wingSpan * 0.28);
      shape.lineTo(side * wingSpan * 1.05, -wingSpan * 0.12);
      shape.lineTo(side * wingSpan * 0.45, -wingSpan * 0.3);
      shape.lineTo(0, -wingSpan * 0.18);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: false });
      // Wing kind follows the body plan: insect parts = translucent
      // double wings, feathers/beak = feathered bird wing, else the
      // classic membrane (morcego/dragão).
      const insectWing = g.skinStyle === "carapaca-inseto" || g.headShape === "cabeca-inseto"
        || g.eyeStyle === "compostos" || g.earStyle.startsWith("antenas-");
      const birdWing = g.skinStyle === "penas" || g.headShape === "cabeca-ave" || g.headShape === "cabeca-coruja";
      const membrane = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: hsl(g.hue, g.sat * 0.8, g.light * 0.8), roughness: 0.9,
        side: THREE.DoubleSide, flatShading: true,
        ...(insectWing ? { transparent: true, opacity: 0.42 } : {}),
      }));
      membrane.castShadow = true;
      wing.add(membrane);
      if (insectWing) {
        // Segundo par de asas, menor e mais atrás.
        const rear = new THREE.Mesh(geo, membrane.material);
        rear.scale.set(0.72, 0.72, 1);
        rear.position.set(side * wingSpan * 0.06, -wingSpan * 0.34, 0.012);
        wing.add(rear);
      } else if (birdWing) {
        // Penas primárias em leque na borda da asa.
        for (let i = 0; i < 5; i++) {
          const f = i / 4;
          part(wing, "cone", i % 2 === 0 ? darkMat : bodyMat,
            side * wingSpan * (0.35 + f * 0.62), -wingSpan * (0.24 - f * 0.1), 0.03,
            wingSpan * 0.055, wingSpan * 0.3, 0.015, 0, 0, side * (Math.PI / 2 - 0.35 + f * 0.5));
        }
      }
      wing.rotation.x = -Math.PI / 2 - slopeAt(0.62);
      pivot.add(wing);
      const wp = spineAt(info, 0.62);
      pivot.position.set(side * W * 0.4, wp.y + H * 0.45, wp.z);
      wingRigs.push({ obj: pivot, side });
      torso.add(pivot);
    }
  }

  group.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(group);
  // The passo length comes from the kaometro rule for this porte
  // (adult genome, even for a filhote rig — the growth scale shrinks
  // the visual passo with the body). The hip swing is then solved
  // from the leg reach so the foot travels exactly one passo:
  // passo = 2 * legLength * sin(hipSwing).
  const legLength = legRigs.length > 0
    ? legRigs.reduce((sum, l) => sum + l.length, 0) / legRigs.length
    : 0;
  const kaometro = kaometroProfile(genomeIn);
  const strideLength = kaometro.stepLengthWorld;
  const hipSwing = legLength > 0.05
    ? Math.min(1.05, Math.max(0.05, Math.asin(Math.min(0.92, strideLength / (2 * legLength)))))
    : 0.45;
  return {
    group, legs: legRigs, arms: armRigs, tail: tailObj, head: headObj,
    wings: wingRigs, fins: finRigs, ears: earRigs, eyes: eyeRigs,
    glow: glowKit?.rig ?? emptyGlowRig(), bodyHeight: bb.max.y,
    torso, torsoRestY: torso.position.y, torsoRestPos: torso.position.clone(),
    torsoRestQuat: torso.quaternion.clone(),
    legLength, strideLength, hipSwing, kaometro,
    headRestPitch: headPitch, age, baby, isPlant: false,
    animKind: null, animPrevKind: null, animBlend: 1,
  };
}


// ---------------------------------------------------------------- skeleton
// The Spore-style skeleton view: the body goes translucent and the bones
// inside show through — a chain of vertebrae along the moulded spine, a
// ribcage around the torso, skull, tail vertebrae and the limb bones.
// Every bone is placed from the SAME spine chain the body is built on
// (computeSpine), oriented along its local slope, with girdle bones
// tying hips and shoulders back to their vertebra — so the skeleton
// visibly follows the sculpted spine instead of floating inside it.
// Handles: blue spheres on every vertebra (drag = mould that vertebra,
// no ceiling; lift the front ones and the animal rears up into a biped
// and past it), green spheres on every other bone — skull, neck, tail
// vertebrae, hips, knees, ankles, shoulders, elbows, wrists — where
// dragging does the same thing as on the spine: it MOVES that joint to
// a new position and the flesh follows. It never resizes anything
// (dragging the skull used to lengthen the neck; now the head, same
// size, just sits where it was dragged). Ribs ride on their vertebra,
// so the blue handle carries rib and flesh together.

export interface SkeletonOverlay {
  group: THREE.Group;
  // userData: { kind: "vertebra", index } | { kind: "skull" | "neck" }
  // | { kind: "tail", index }
  // | { kind: "legJoint", pair, joint: "hip" | "knee" | "ankle" }
  // | { kind: "armJoint", joint: "shoulder" | "elbow" | "wrist" }
  handles: THREE.Mesh[];
}

function boneBetween(a: Pt, b: Pt, r: number, mat: THREE.Material): THREE.Mesh {
  const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const len = Math.max(0.001, dir.length());
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.8, r, len, 6), mat);
  mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

export function buildSkeletonOverlay(g: Genome, rig: CreatureRig): SkeletonOverlay {
  const s = g.size;
  const boneMat = new THREE.MeshStandardMaterial({ color: 0xf2e8d0, roughness: 0.55, flatShading: true });
  const ribMat = new THREE.MeshStandardMaterial({ color: 0xe4d6b8, roughness: 0.6, flatShading: true });
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8, roughness: 0.3, emissive: 0x0369a1, emissiveIntensity: 0.9,
  });
  const boneHandleMat = new THREE.MeshStandardMaterial({
    color: 0x2dd4bf, roughness: 0.3, emissive: 0x0f766e, emissiveIntensity: 0.9,
  });
  const group = new THREE.Group();
  group.name = "skeleton-overlay";
  const handles: THREE.Mesh[] = [];
  const addHandle = (parent: THREE.Group, pos: Pt, r: number, mat: THREE.Material, data: Record<string, unknown>) => {
    const handle = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat);
    handle.position.set(pos.x, pos.y, pos.z);
    handle.userData = { ...data };
    handle.name = "skeleton-handle";
    parent.add(handle);
    handles.push(handle);
    return handle;
  };

  // The exact spine chain the body loft follows, moulded offsets and
  // all — one source of truth for flesh and bone.
  const info = computeSpine(g);
  const { spine, rings, W, H } = info;
  const tilt = effectiveTilt(g);

  // Everything attached to the torso (spine, ribs, skull, tail, arms)
  // lives in a subgroup carrying the torso's tilt, so an upright biped's
  // skeleton stands up with its body. Legs stay planted outside it.
  const torsoBones = new THREE.Group();
  torsoBones.position.copy(rig.torso.position);
  torsoBones.quaternion.copy(rig.torso.quaternion);
  group.add(torsoBones);
  // Spine point in creature space (for girdle bones to the planted legs).
  const spineWorld = (t: number): Pt => {
    const p = spineAt(info, t);
    const v = new THREE.Vector3(p.x, p.y, p.z)
      .applyQuaternion(rig.torso.quaternion).add(rig.torso.position);
    return { x: v.x, y: v.y, z: v.z };
  };

  const vertR = Math.max(0.035 * s, Math.min(W, H) * 0.34);
  for (let i = 0; i < rings; i++) {
    const p = spine[i]!;
    const t = i / (rings - 1);
    const profile = Math.sin(Math.pow(t, 0.8) * Math.PI * 0.92 + 0.1);
    const slope = spineSlopeAt(info, t);
    // Local frame of this vertebra: tangent along the spine, up
    // perpendicular to it. The drum, neural spine and ribs all orient
    // by it, so a bent spine bends its bones with it.
    const tangent = new THREE.Vector3(0, Math.sin(slope), Math.cos(slope));
    const up = new THREE.Vector3(0, Math.cos(slope), -Math.sin(slope));
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(vertR, vertR, vertR * 1.15, 7), boneMat);
    drum.position.set(p.x, p.y, p.z);
    drum.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
    torsoBones.add(drum);
    const neural = new THREE.Mesh(new THREE.ConeGeometry(vertR * 0.42, vertR * 2.4, 4), boneMat);
    neural.position.set(p.x + up.x * vertR * 1.5, p.y + up.y * vertR * 1.5, p.z + up.z * vertR * 1.5);
    neural.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    torsoBones.add(neural);
    if (i > 0) torsoBones.add(boneBetween(spine[i - 1]!, p, vertR * 0.55, ribMat));
    // Ribs: hoops around the torso at the middle vertebrae, centred on
    // the vertebra and perpendicular to the spine there, sized to the
    // body profile so the ribcage fills the translucent body.
    if (i > 0 && i < rings - 1) {
      const ribR = Math.max(W, H) * (0.45 + profile * 0.62);
      const rib = new THREE.Mesh(new THREE.TorusGeometry(ribR, Math.max(0.012 * s, vertR * 0.22), 5, 14), ribMat);
      rib.position.set(p.x - up.x * H * 0.12, p.y - up.y * H * 0.12, p.z - up.z * H * 0.12);
      rib.rotation.x = -slope;
      rib.scale.set((W * (0.4 + profile * 0.72)) / ribR, (H * (0.42 + profile * 0.78)) / ribR, 1);
      torsoBones.add(rib);
    }
    // Draggable handle on every vertebra — big enough for a thumb.
    addHandle(torsoBones, p, Math.max(0.085 * s, vertR * 1.2), handleMat, { kind: "vertebra", index: i });
  }

  // Neck vertebrae + skull + jaw, continuing the front of the spine in
  // its direction — the same anchor the flesh head is built from, so
  // the skull bone sits inside the head wherever the spine carries it.
  const { headBase, headTip, neckMid, headPitch } = headAnchor(g, info);
  const hs = g.headSize * s;
  let prevNeck: Pt = spine[rings - 1]!;
  for (let i = 1; i <= 3; i++) {
    const f = i / 3;
    // Quadratic bend through the moulded mid-neck joint, so the neck
    // bones curve where the player dragged them, like the flesh neck.
    const bend = 2 * f * (1 - f);
    const p: Pt = {
      x: 0,
      y: headBase.y + (headTip.y - headBase.y) * f + (neckMid.y - (headBase.y + headTip.y) / 2) * bend,
      z: headBase.z + (headTip.z - headBase.z) * f + (neckMid.z - (headBase.z + headTip.z) / 2) * bend,
    };
    torsoBones.add(boneBetween(prevNeck, p, vertR * 0.6, ribMat));
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(vertR * 0.8, vertR * 0.8, vertR * 0.9, 6), boneMat);
    drum.position.set(p.x, p.y, p.z);
    drum.rotation.x = Math.PI / 2 + headPitch;
    torsoBones.add(drum);
    prevNeck = p;
  }
  const skullGroup = new THREE.Group();
  skullGroup.position.set(headTip.x, headTip.y, headTip.z);
  skullGroup.rotation.x = headPitch;
  torsoBones.add(skullGroup);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(hs * 0.52, 8, 6), boneMat);
  skull.position.set(0, hs * 0.05, hs * 0.35);
  skull.scale.set(0.85, 0.9, 1.45);
  skullGroup.add(skull);
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(hs * 0.55, hs * 0.14, hs * 1.05), boneMat);
  jaw.position.set(0, -hs * 0.42, hs * 0.5);
  skullGroup.add(jaw);
  for (const side of [-1, 1]) {
    const socket = new THREE.Mesh(
      new THREE.SphereGeometry(hs * 0.16, 6, 5),
      new THREE.MeshStandardMaterial({ color: 0x2a2118, roughness: 0.9 }),
    );
    socket.position.set(side * hs * 0.34, hs * 0.14, hs * 0.62);
    skullGroup.add(socket);
  }
  // Drag the skull to MOVE the head (same size); drag the neck joint
  // to bend the neck. Neither changes any length.
  addHandle(skullGroup, { x: 0, y: hs * 0.35, z: hs * 0.35 }, Math.max(0.07 * s, vertR), boneHandleMat, { kind: "skull" });
  addHandle(torsoBones, neckMid, Math.max(0.06 * s, vertR * 0.9), boneHandleMat, { kind: "neck" });

  // Tail vertebrae continuing the rear of the spine chain backwards,
  // along the same points the flesh tail is built on.
  if (g.tailLen > 0.05 && g.tailSegments > 0) {
    const segs = Math.max(2, g.tailSegments);
    const pts = tailPoints(g, info, tilt);
    let prev: Pt = spine[0]!;
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const p = pts[i]!;
      torsoBones.add(boneBetween(prev, p, vertR * (0.75 - t * 0.45), ribMat));
      const drum = new THREE.Mesh(
        new THREE.CylinderGeometry(vertR * (0.85 - t * 0.5), vertR * (0.85 - t * 0.5), vertR * 0.9, 6), boneMat);
      drum.position.set(p.x, p.y, p.z);
      drum.rotation.x = Math.PI / 2;
      torsoBones.add(drum);
      // Every tail vertebra is draggable, same as a spine vertebra.
      addHandle(torsoBones, p, Math.max(0.055 * s, vertR * 0.85), boneHandleMat, { kind: "tail", index: i });
      prev = p;
    }
  }

  // Limb bones from the rig's real joints, each tied back to the spine
  // by a girdle bone (pelvis/shoulder blade): hip→spine and
  // shoulder→spine, so the limbs are visibly attached to the backbone
  // they hang from. Legs are in creature space, arms in torso space.
  const jointPts = (limbRig: LimbRig): [Pt, Pt, Pt] => {
    const root = limbRig.root.position;
    const mid = limbRig.mid.position;
    const end = limbRig.end.position;
    return [
      { x: root.x, y: root.y, z: root.z },
      { x: root.x + mid.x, y: root.y + mid.y, z: root.z + mid.z },
      { x: root.x + mid.x + end.x, y: root.y + mid.y + end.y, z: root.z + mid.z + end.z },
    ];
  };
  for (const leg of rig.legs) {
    const [hip, knee, ankle] = jointPts(leg);
    group.add(boneBetween(spineWorld(leg.attachT), hip, vertR * 0.55, ribMat));
    group.add(boneBetween(hip, knee, vertR * 0.62, boneMat));
    group.add(boneBetween(knee, ankle, vertR * 0.45, boneMat));
    for (const j of [hip, knee, ankle]) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(vertR * 0.72, 7, 6), boneMat);
      ball.position.set(j.x, j.y, j.z);
      group.add(ball);
    }
    // Drag hip, knee or ankle to move that joint (both sides of the
    // pair together); the leg bends there, its size does not change.
    addHandle(group, hip, Math.max(0.06 * s, vertR * 0.9), boneHandleMat, { kind: "legJoint", pair: leg.pair, joint: "hip" });
    addHandle(group, knee, Math.max(0.065 * s, vertR * 0.95), boneHandleMat, { kind: "legJoint", pair: leg.pair, joint: "knee" });
    addHandle(group, ankle, Math.max(0.055 * s, vertR * 0.85), boneHandleMat, { kind: "legJoint", pair: leg.pair, joint: "ankle" });
  }
  for (const arm of rig.arms) {
    const [shoulder, elbow, wrist] = jointPts(arm);
    torsoBones.add(boneBetween(spineAt(info, arm.attachT), shoulder, vertR * 0.45, ribMat));
    torsoBones.add(boneBetween(shoulder, elbow, vertR * 0.42, boneMat));
    torsoBones.add(boneBetween(elbow, wrist, vertR * 0.32, boneMat));
    for (const j of [shoulder, elbow, wrist]) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(vertR * 0.5, 7, 6), boneMat);
      ball.position.set(j.x, j.y, j.z);
      torsoBones.add(ball);
    }
    // Drag shoulder, elbow or wrist to move that joint. A front leg
    // lifted by the spine keeps its leg-pair bones (hip/knee/ankle).
    const joints = arm.boneKind === "leg"
      ? [["hip", shoulder], ["knee", elbow], ["ankle", wrist]] as const
      : [["shoulder", shoulder], ["elbow", elbow], ["wrist", wrist]] as const;
    for (const [joint, pos] of joints) {
      addHandle(torsoBones, pos, Math.max(0.055 * s, vertR * 0.85), boneHandleMat,
        arm.boneKind === "leg"
          ? { kind: "legJoint", pair: arm.pair, joint }
          : { kind: "armJoint", joint });
    }
  }

  return { group, handles };
}

// A plant species assembled from the plant asset catalogue: trunk style,
// canopy style, leaf style, fruit/flower style and root style all come
// from the genome, so the forest is made of genuinely different trees —
// and when a plant species mutates or speciates, its trees change shape.
// Aquatic plants render as kelp/algae columns instead of a trunk.
export function buildPlantSpecies(g: Genome): THREE.Group {
  const group = new THREE.Group();
  const s = Math.max(0.25, g.size);
  const leafMat = plantMat(hsl(g.hue, g.sat, g.light));
  const leafDark = plantMat(hsl(g.hue, g.sat, g.light * 0.62));
  const leafLight = plantMat(hsl(g.hue + 0.03, g.sat * 0.85, Math.min(0.8, g.light * 1.3)));
  const barkMat = plantMat(hsl(0.07 + (g.hue % 0.05), 0.42, 0.26 + g.light * 0.12));
  const accentMat = plantMat(hsl(g.hue + 0.5, 0.8, 0.62));
  const trunkH = (0.9 + g.bodyLen * 0.85) * s;
  const canopyR = (0.55 + g.bodyWid * 0.75) * s;
  const P = (
    kind: "sphere" | "cone" | "cylinder" | "box" | "torus" | "disc",
    mat: THREE.Material, x: number, y: number, z: number,
    sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0,
  ) => part(group, kind, mat, x, y, z, sx, sy, sz, rx, ry, rz);
  const SEG = (a: Pt, b: Pt, r0: number, r1: number, mat: THREE.Material) =>
    segPart(group, a, b, r0, r1, mat);
  // Deterministic pseudo-random from the genome, so every specimen of a
  // species grows the same shape (and chunks merge/cache cleanly).
  const rnd = (i: number) => {
    const v = Math.sin(i * 127.1 + g.hue * 311.7 + g.bodyLen * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };

  const leafCluster = (x: number, y: number, z: number, r: number, mat: THREE.Material) => {
    let mesh: THREE.Mesh;
    switch (g.leafStyle) {
      case "agulhas":
        mesh = new THREE.Mesh(new THREE.ConeGeometry(r, r * 2.1, 7), mat);
        break;
      case "folhas-agulha-longa":
        mesh = new THREE.Mesh(new THREE.ConeGeometry(r * 0.7, r * 3.1, 6), mat);
        break;
      case "lanceta":
      case "folhas-fita":
        mesh = new THREE.Mesh(new THREE.ConeGeometry(r * 0.55, r * 2.6, 5), mat);
        mesh.scale.z = 0.45;
        break;
      case "serrilhadas":
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), mat);
        mesh.scale.set(1.15, 0.72, 1.15);
        break;
      case "redondas":
      case "folhas-coracao":
        mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), mat);
        mesh.scale.set(1.05, 0.82, 0.9);
        break;
      case "folhas-leque":
        mesh = new THREE.Mesh(new THREE.ConeGeometry(r * 1.15, r * 1.7, 7), mat);
        mesh.scale.z = 0.32;
        break;
      case "folhas-samambaia":
        mesh = new THREE.Mesh(new THREE.ConeGeometry(r * 0.8, r * 2.4, 6), mat);
        mesh.scale.z = 0.4;
        mesh.rotation.x = 0.7;
        break;
      case "espinhos-cacto":
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(r * 0.8, 0), mat);
        break;
      case "folhas-carnivoras":
        mesh = new THREE.Mesh(new THREE.SphereGeometry(r * 0.85, 7, 5), mat);
        mesh.scale.set(1, 1.25, 1);
        break;
      case "laminas-onduladas":
        mesh = new THREE.Mesh(new THREE.ConeGeometry(r * 0.6, r * 2.9, 5), mat);
        mesh.scale.z = 0.3;
        mesh.rotation.z = 0.35;
        break;
      case "folhas-coral":
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(r * 0.9, 0), mat);
        mesh.scale.set(1, 1.15, 1);
        break;
      case "folhas-musgo":
        mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 7, 5), mat);
        mesh.scale.y = 0.45;
        break;
      default:
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), mat);
    }
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };

  // Branching growth (coral, shrub stems, vine tendrils): recursive
  // tapered segments with a hard cap, so a reef/forest chunk stays
  // cheap. Tips get a knob in the accent material when asked.
  const branch = (
    from: Pt, dir: Pt, len: number, r: number, depth: number,
    mat: THREE.Material, tipMat: THREE.Material | null, seed: number,
  ) => {
    const to: Pt = { x: from.x + dir.x * len, y: from.y + dir.y * len, z: from.z + dir.z * len };
    SEG(from, to, r, r * 0.72, mat);
    if (depth <= 0) {
      if (tipMat) P("sphere", tipMat, to.x, to.y, to.z, r * 1.5, r * 1.5, r * 1.5);
      return;
    }
    const n = depth >= 3 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const a = rnd(seed * 7 + i * 13 + depth) * Math.PI * 2;
      const spread = 0.45 + rnd(seed + i * 29) * 0.4;
      const nd: Pt = {
        x: dir.x + Math.cos(a) * spread,
        y: Math.max(0.25, dir.y + (rnd(seed + i * 41) - 0.3) * 0.5),
        z: dir.z + Math.sin(a) * spread,
      };
      const nl = Math.hypot(nd.x, nd.y, nd.z) || 1;
      branch(to, { x: nd.x / nl, y: nd.y / nl, z: nd.z / nl },
        len * (0.62 + rnd(seed + i * 53) * 0.18), r * 0.68, depth - 1, mat, tipMat, seed + i * 101);
    }
  };

  // Roots / base asset (shared by land and water forms).
  const buildRoots = () => {
    switch (g.rootStyle) {
      case "expostas": case "tabulares": case "aereas": {
        const n = g.rootStyle === "aereas" ? 6 : 5;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + g.hue * 6;
          const root = new THREE.Mesh(
            new THREE.CylinderGeometry(0.035 * s, 0.09 * s, (g.rootStyle === "aereas" ? 0.85 : 0.6) * s, 5),
            barkMat,
          );
          const reach = (g.rootStyle === "tabulares" ? 0.42 : 0.34) * s;
          root.position.set(Math.cos(a) * reach, 0.22 * s, Math.sin(a) * reach);
          root.rotation.z = Math.cos(a) * 0.75;
          root.rotation.x = -Math.sin(a) * 0.75;
          if (g.rootStyle === "tabulares") root.scale.set(2.4, 1, 0.5);
          group.add(root);
        }
        break;
      }
      case "raizes-arbusto":
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2 + rnd(i) * 0.5;
          SEG({ x: 0, y: 0.3 * s, z: 0 },
            { x: Math.cos(a) * canopyR * 0.75, y: 0.02 * s, z: Math.sin(a) * canopyR * 0.75 },
            0.035 * s, 0.015 * s, barkMat);
        }
        break;
      case "rizoma":
        SEG({ x: -canopyR * 0.8, y: 0.12 * s, z: 0 }, { x: canopyR * 0.8, y: 0.12 * s, z: 0.1 * s },
          0.09 * s, 0.09 * s, barkMat);
        for (let i = 0; i < 5; i++) {
          P("torus", leafDark, -canopyR * 0.6 + i * canopyR * 0.3, 0.12 * s, i * 0.025 * s,
            0.1 * s, 0.1 * s, 0.03 * s, 0, Math.PI / 2);
        }
        break;
      case "base-coral":
        P("sphere", barkMat, 0, 0.08 * s, 0, canopyR * 0.85, 0.28 * s, canopyR * 0.85);
        for (let i = 0; i < 6; i++) {
          const a = i * 1.05 + g.hue * 7;
          P("sphere", leafDark, Math.cos(a) * canopyR * 0.62, 0.16 * s, Math.sin(a) * canopyR * 0.62,
            0.22 * s, 0.18 * s, 0.22 * s);
        }
        break;
      case "fixador-alga":
        P("disc", barkMat, 0, 0.07 * s, 0, canopyR * 0.55, canopyR * 0.55, canopyR * 0.55);
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          SEG({ x: 0, y: 0.22 * s, z: 0 },
            { x: Math.cos(a) * canopyR * 0.7, y: 0.03 * s, z: Math.sin(a) * canopyR * 0.7 },
            0.045 * s, 0.02 * s, leafDark);
        }
        break;
      case "raizes-cacto":
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + rnd(i + 40) * 0.4;
          SEG({ x: 0, y: 0.1 * s, z: 0 },
            { x: Math.cos(a) * canopyR * 1.05, y: 0.02 * s, z: Math.sin(a) * canopyR * 1.05 },
            0.03 * s, 0.012 * s, barkMat);
        }
        break;
      case "raizes-rasteiras":
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + g.hue * 5;
          let prev: Pt = { x: 0, y: 0.14 * s, z: 0 };
          for (let j = 1; j <= 3; j++) {
            const f = j / 3;
            const next: Pt = {
              x: Math.cos(a + Math.sin(f * 4 + i) * 0.35) * canopyR * f * 1.15,
              y: 0.05 * s,
              z: Math.sin(a + Math.sin(f * 4 + i) * 0.35) * canopyR * f * 1.15,
            };
            SEG(prev, next, 0.05 * s * (1 - f * 0.5), 0.03 * s, leafDark);
            prev = next;
          }
        }
        break;
      case "raizes-tuberosas":
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + 0.4;
          P("sphere", accentMat, Math.cos(a) * canopyR * 0.42, 0.14 * s, Math.sin(a) * canopyR * 0.42,
            0.2 * s, 0.26 * s, 0.2 * s);
        }
        break;
      case "tapete-musgo":
        P("sphere", leafDark, 0, 0.02 * s, 0, canopyR * 1.15, 0.16 * s, canopyR * 1.15);
        for (let i = 0; i < 7; i++) {
          const a = i * 2.4;
          P("sphere", leafLight, Math.cos(a) * canopyR * (0.35 + rnd(i + 80) * 0.55), 0.14 * s,
            Math.sin(a) * canopyR * (0.35 + rnd(i + 90) * 0.55), 0.2 * s, 0.12 * s, 0.2 * s);
        }
        break;
      default:
        break;
    }
  };

  // Fruit / flower / spore asset, dotted through the canopy (or over a
  // coral/algae body). topX/topY anchor it where the crown is.
  const buildFruit = (topX: number, topY: number) => {
    if (g.fruitStyle === "nenhum") return;
    const fruitMat = plantMat(
      ["flores", "flores-trombeta", "flores-estrela"].includes(g.fruitStyle) ? hsl(g.hue + 0.5, 0.8, 0.68)
        : g.fruitStyle === "pinhas" ? hsl(0.07, 0.5, 0.3)
          : ["esporos", "esporos-pendentes", "cogumelos"].includes(g.fruitStyle) ? hsl(g.hue + 0.18, 0.7, 0.6)
            : hsl(g.hue + 0.62, 0.85, 0.52),
      ["esporos", "esporos-pendentes"].includes(g.fruitStyle) ? hsl(g.hue + 0.18, 0.7, 0.22) : undefined,
    );
    const n = g.fruitStyle === "flores" || g.fruitStyle === "bagas" || g.fruitStyle === "polipos-coral" ? 14 : 9;
    for (let i = 0; i < n; i++) {
      const a = i * 2.4 + g.hue * 11;
      const rr = canopyR * (0.5 + rnd(i + 7) * 0.5);
      const x = topX + Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const y = topY + canopyR * (0.15 + rnd(i + 21) * 0.65);
      switch (g.fruitStyle) {
        case "pinhas":
          P("cone", fruitMat, x, y, z, 0.07 * s, 0.11 * s, 0.07 * s, Math.PI);
          break;
        case "bagas":
          for (let j = 0; j < 3; j++) {
            P("sphere", fruitMat, x + (j - 1) * 0.09 * s, y - j * 0.08 * s, z + (j % 2) * 0.07 * s,
              0.065 * s, 0.065 * s, 0.065 * s);
          }
          break;
        case "frutos-cacho":
          for (let j = 0; j < 5; j++) {
            P("sphere", fruitMat, x + Math.cos(j * 2.2) * 0.08 * s, y - j * 0.09 * s,
              z + Math.sin(j * 2.2) * 0.08 * s, 0.075 * s, 0.075 * s, 0.075 * s);
          }
          break;
        case "vagens":
          P("cylinder", fruitMat, x, y - 0.14 * s, z, 0.05 * s, 0.2 * s, 0.05 * s, 0.25, 0, 0.2);
          break;
        case "flores-trombeta":
          P("cone", fruitMat, x, y, z, 0.13 * s, 0.18 * s, 0.13 * s, Math.PI + 0.4, 0, Math.cos(a) * 0.4);
          break;
        case "flores-estrela":
          for (let j = 0; j < 5; j++) {
            const pa = (j / 5) * Math.PI * 2 + a;
            P("cone", fruitMat, x + Math.cos(pa) * 0.11 * s, y, z + Math.sin(pa) * 0.11 * s,
              0.045 * s, 0.13 * s, 0.02 * s, Math.PI / 2, 0, -pa + Math.PI / 2);
          }
          P("sphere", accentMat, x, y, z, 0.05 * s, 0.05 * s, 0.05 * s);
          break;
        case "cogumelos":
          SEG({ x, y: y - 0.16 * s, z }, { x, y, z }, 0.04 * s, 0.05 * s, plantMat(new THREE.Color(0xf5efdd)));
          P("sphere", fruitMat, x, y + 0.04 * s, z, 0.14 * s, 0.08 * s, 0.14 * s);
          break;
        case "sementes-aladas":
          P("sphere", fruitMat, x, y, z, 0.05 * s, 0.07 * s, 0.05 * s);
          P("box", leafLight, x + 0.13 * s, y + 0.05 * s, z, 0.16 * s, 0.015 * s, 0.05 * s, 0, a, 0.35);
          break;
        case "frutos-espinhosos":
          P("sphere", fruitMat, x, y, z, 0.1 * s, 0.1 * s, 0.1 * s);
          for (let j = 0; j < 5; j++) {
            const pa = j * 1.7 + a;
            P("cone", leafDark, x + Math.cos(pa) * 0.1 * s, y + Math.sin(pa * 2) * 0.07 * s, z + Math.sin(pa) * 0.1 * s,
              0.025 * s, 0.08 * s, 0.025 * s, Math.sin(pa), 0, -Math.cos(pa));
          }
          break;
        case "polipos-coral":
          P("sphere", fruitMat, x, y, z, 0.07 * s, 0.09 * s, 0.07 * s);
          P("torus", accentMat, x, y + 0.07 * s, z, 0.055 * s, 0.055 * s, 0.02 * s, Math.PI / 2);
          break;
        case "esporos-pendentes":
          SEG({ x, y: y + 0.22 * s, z }, { x, y, z }, 0.018 * s, 0.018 * s, leafDark);
          P("sphere", fruitMat, x, y - 0.06 * s, z, 0.08 * s, 0.12 * s, 0.08 * s);
          break;
        default:
          P("sphere", fruitMat, x, y, z,
            (g.fruitStyle === "flores" ? 0.075 : 0.095) * s,
            (g.fruitStyle === "flores" ? 0.075 : 0.095) * s,
            (g.fruitStyle === "flores" ? 0.075 : 0.095) * s);
      }
    }
  };

  if (g.habitat === "water") {
    buildRoots();
    const coral = g.trunkStyle === "tronco-coral" || g.canopyStyle === "ramos-coral" || g.canopyStyle === "leque-coral";
    if (coral) {
      if (g.canopyStyle === "leque-coral") {
        // Leque: rede achatada de ramos num plano, com borda viva.
        for (let i = 0; i < 7; i++) {
          const f = i / 6 - 0.5;
          branch({ x: f * canopyR * 0.5, y: 0.15 * s, z: 0 },
            { x: f * 0.9, y: 1, z: (rnd(i + 3) - 0.5) * 0.12 },
            trunkH * 0.42, 0.055 * s, 3, leafMat, accentMat, i * 17 + 5);
        }
        P("sphere", leafDark, 0, 0.12 * s, 0, canopyR * 0.5, 0.2 * s, 0.24 * s);
      } else {
        // Coral ramificado: tronco curto e galhos em todas as direções.
        SEG({ x: 0, y: 0, z: 0 }, { x: 0, y: trunkH * 0.3, z: 0 }, 0.16 * s, 0.11 * s, leafDark);
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + g.hue * 6;
          branch({ x: 0, y: trunkH * 0.28, z: 0 },
            { x: Math.cos(a) * 0.55, y: 1, z: Math.sin(a) * 0.55 },
            trunkH * 0.4, 0.075 * s, 3, leafMat, accentMat, i * 31 + 9);
        }
        branch({ x: 0, y: trunkH * 0.3, z: 0 }, { x: 0.1, y: 1, z: -0.08 },
          trunkH * 0.48, 0.085 * s, 3, leafLight, accentMat, 77);
      }
      buildFruit(0, trunkH * 0.55);
    } else if (g.canopyStyle === "laminas-alga" || g.trunkStyle === "caule-alga") {
      // Alga de lâminas: fitas largas ondulando para cima.
      const blades = 7;
      for (let i = 0; i < blades; i++) {
        const a = (i / blades) * Math.PI * 2 + rnd(i) * 0.6;
        const bx = Math.cos(a) * canopyR * 0.32, bz = Math.sin(a) * canopyR * 0.32;
        const hgt = trunkH * (0.95 + rnd(i + 50) * 0.55);
        let prev: Pt = { x: bx, y: 0.1 * s, z: bz };
        for (let j = 1; j <= 4; j++) {
          const f = j / 4;
          const next: Pt = {
            x: bx + Math.sin(f * 3.4 + i * 1.7) * 0.2 * s,
            y: 0.1 * s + hgt * f,
            z: bz + Math.cos(f * 2.8 + i) * 0.16 * s,
          };
          const blade = SEG(prev, next, 0.035 * s, 0.03 * s, leafDark);
          blade.scale.x *= 3.2; // achata a fita
          P("cone", j % 2 === 0 ? leafMat : leafLight, next.x, next.y, next.z,
            canopyR * 0.16, hgt * 0.16, canopyR * 0.045, 0.3, a, Math.sin(f * 3 + i) * 0.4);
          prev = next;
        }
      }
      buildFruit(0, trunkH * 0.7);
    } else if (g.canopyStyle === "copa-kelp") {
      // Kelp: caule longo com lâminas laterais e boias (pneumatocistos).
      let prev: Pt = { x: 0, y: 0.1 * s, z: 0 };
      const segs = 6;
      for (let i = 1; i <= segs; i++) {
        const f = i / segs;
        const next: Pt = {
          x: Math.sin(f * 2.6 + g.hue * 8) * 0.3 * s,
          y: 0.1 * s + trunkH * 1.3 * f,
          z: Math.cos(f * 2.1 + g.hue * 6) * 0.22 * s,
        };
        SEG(prev, next, 0.05 * s, 0.04 * s, leafDark);
        for (const side of [-1, 1]) {
          P("cone", i % 2 === 0 ? leafMat : leafLight,
            next.x + side * canopyR * 0.34, next.y, next.z,
            canopyR * 0.2, trunkH * 0.17, canopyR * 0.05, 0.25, 0, side * 0.85);
        }
        P("sphere", accentMat, next.x, next.y - trunkH * 0.06, next.z, 0.11 * s, 0.14 * s, 0.11 * s);
        prev = next;
      }
      buildFruit(prev.x, trunkH * 0.95);
    } else {
      // Kelp/alga clássica: coluna de tufos ondulando.
      const segs = 5;
      for (let i = 0; i < segs; i++) {
        const t = i / (segs - 1);
        const sway = Math.sin(t * 2.4 + g.hue * 9) * 0.22 * s;
        leafCluster(sway, 0.3 * s + t * trunkH * 1.25, Math.cos(t * 2 + g.hue * 7) * 0.16 * s,
          canopyR * (0.62 - t * 0.22), i % 2 === 0 ? leafMat : leafLight);
      }
      if (g.rootStyle === "normais") {
        P("sphere", barkMat, 0, 0.1 * s, 0, 0.32 * s, 0.26 * s, 0.32 * s);
      }
      buildFruit(0, trunkH * 0.8);
    }
  } else {
    buildRoots();
    // Trunk asset.
    const lean = (g.spineCurve || 0.3) * 0.5;
    let topX = 0;
    const topY = trunkH;
    const trunkR = (g.trunkStyle === "grosso" ? 0.3 : g.trunkStyle === "fino" ? 0.07 : 0.14) * s;
    switch (g.trunkStyle) {
      case "caule-arbusto":
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + rnd(i) * 0.5;
          branch({ x: 0, y: 0.05 * s, z: 0 },
            { x: Math.cos(a) * 0.62, y: 1, z: Math.sin(a) * 0.62 },
            trunkH * 0.42, 0.05 * s, 2, barkMat, null, i * 19 + 3);
        }
        break;
      case "tronco-cacto": {
        P("cylinder", leafMat, 0, trunkH * 0.5, 0, canopyR * 0.34, trunkH * 0.52, canopyR * 0.34);
        P("sphere", leafMat, 0, trunkH, 0, canopyR * 0.34, canopyR * 0.3, canopyR * 0.34);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          SEG({ x: Math.cos(a) * canopyR * 0.33, y: trunkH * 0.08, z: Math.sin(a) * canopyR * 0.33 },
            { x: Math.cos(a) * canopyR * 0.33, y: trunkH * 0.96, z: Math.sin(a) * canopyR * 0.33 },
            0.028 * s, 0.028 * s, leafDark);
        }
        break;
      }
      case "caule-bambu":
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + 0.3;
          const bx = Math.cos(a) * canopyR * 0.3, bz = Math.sin(a) * canopyR * 0.3;
          const hgt = trunkH * (0.85 + rnd(i + 12) * 0.4);
          SEG({ x: bx, y: 0, z: bz }, { x: bx * 1.25, y: hgt, z: bz * 1.25 }, 0.055 * s, 0.045 * s, leafMat);
          for (let j = 1; j <= 4; j++) {
            const f = j / 5;
            P("torus", leafDark, bx * (1 + f * 0.25), hgt * f, bz * (1 + f * 0.25),
              0.062 * s, 0.062 * s, 0.025 * s, Math.PI / 2);
          }
        }
        break;
      case "tronco-anelado": {
        topX = lean * s * 0.7;
        const pts: Pt[] = [
          { x: 0, y: 0, z: 0 },
          { x: lean * 0.3 * s, y: trunkH * 0.5, z: 0.05 * s },
          { x: topX, y: trunkH, z: 0 },
        ];
        group.add(loft(pts, [[trunkR * 1.3, trunkR * 1.3, 0], [trunkR, trunkR, 0], [trunkR * 0.8, trunkR * 0.8, 0]], 7, barkMat));
        for (let i = 1; i <= 6; i++) {
          const f = i / 7;
          P("torus", leafDark, lean * s * 0.7 * f * f, trunkH * f, 0.03 * s * Math.sin(f * 3),
            trunkR * (1.25 - f * 0.4), trunkR * (1.25 - f * 0.4), 0.03 * s, Math.PI / 2);
        }
        break;
      }
      case "caule-samambaia":
        P("cylinder", barkMat, 0, trunkH * 0.22, 0, 0.16 * s, trunkH * 0.24, 0.16 * s);
        for (let i = 0; i < 6; i++) {
          const a = i * 1.05;
          P("sphere", leafDark, Math.cos(a) * 0.17 * s, trunkH * (0.12 + (i % 3) * 0.12), Math.sin(a) * 0.17 * s,
            0.09 * s, 0.07 * s, 0.09 * s);
        }
        break;
      case "caule-carnivora":
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.5;
          SEG({ x: Math.cos(a) * canopyR * 0.4, y: 0.05 * s, z: Math.sin(a) * canopyR * 0.4 },
            { x: Math.cos(a) * canopyR * 0.55, y: trunkH * 0.55, z: Math.sin(a) * canopyR * 0.55 },
            0.04 * s, 0.03 * s, leafDark);
        }
        SEG({ x: 0, y: 0, z: 0 }, { x: 0, y: trunkH * 0.8, z: 0 }, 0.05 * s, 0.035 * s, leafMat);
        break;
      case "cipo-rasteiro": {
        let prev: Pt = { x: -canopyR * 1.2, y: 0.16 * s, z: 0 };
        for (let i = 1; i <= 6; i++) {
          const f = i / 6;
          const next: Pt = {
            x: -canopyR * 1.2 + f * canopyR * 2.4,
            y: 0.16 * s + Math.sin(f * Math.PI) * trunkH * 0.4,
            z: Math.sin(f * 5.2 + g.hue * 7) * canopyR * 0.45,
          };
          SEG(prev, next, 0.06 * s, 0.045 * s, leafDark);
          leafCluster(next.x, next.y + 0.12 * s, next.z, canopyR * 0.3, i % 2 ? leafMat : leafLight);
          prev = next;
        }
        topX = 0;
        break;
      }
      case "tronco-musgo": {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(trunkR * 0.8, trunkR * 1.5, trunkH, 8), barkMat);
        trunk.position.y = trunkH / 2;
        trunk.castShadow = true;
        group.add(trunk);
        for (let i = 0; i < 9; i++) {
          const a = i * 2.4;
          const f = 0.12 + rnd(i + 30) * 0.8;
          P("sphere", i % 2 ? leafMat : leafLight,
            Math.cos(a) * trunkR * 1.25, trunkH * f, Math.sin(a) * trunkR * 1.25,
            0.16 * s, 0.1 * s, 0.16 * s);
        }
        break;
      }
      case "torto": case "ramificado": {
        topX = lean * s;
        const pts: Pt[] = [
          { x: 0, y: 0, z: 0 },
          { x: lean * 0.4 * s, y: trunkH * 0.45, z: 0.08 * s },
          { x: lean * s, y: trunkH, z: 0 },
        ];
        group.add(loft(pts, [[trunkR * 1.5, trunkR * 1.5, 0], [trunkR, trunkR, 0], [trunkR * 0.65, trunkR * 0.65, 0]], 7, barkMat));
        if (g.trunkStyle === "ramificado") {
          for (const side of [-1, 1]) {
            const branchPts: Pt[] = [
              { x: lean * 0.5 * s, y: trunkH * 0.55, z: 0 },
              { x: side * canopyR * 0.75, y: trunkH * 0.92, z: side * 0.18 * s },
            ];
            group.add(loft(branchPts, [[trunkR * 0.7, trunkR * 0.7, 0], [trunkR * 0.35, trunkR * 0.35, 0]], 6, barkMat));
            leafCluster(side * canopyR * 0.85, trunkH * 1.02, side * 0.2 * s, canopyR * 0.55, leafDark);
          }
        }
        break;
      }
      default: {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(trunkR * 0.72, trunkR * 1.45, trunkH, 8), barkMat);
        trunk.position.y = trunkH / 2;
        trunk.castShadow = true;
        group.add(trunk);
        if (g.trunkStyle === "oco") {
          const hole = new THREE.Mesh(new THREE.CircleGeometry(trunkR * 0.85, 9),
            plantMat(new THREE.Color(0x140d08)));
          hole.position.set(0, trunkH * 0.42, trunkR * 1.18);
          group.add(hole);
          const rim = new THREE.Mesh(new THREE.TorusGeometry(trunkR * 0.85, trunkR * 0.22, 5, 10), barkMat);
          rim.position.copy(hole.position);
          group.add(rim);
        }
        if (g.trunkStyle === "grosso") {
          const belly = new THREE.Mesh(new THREE.SphereGeometry(trunkR * 2.1, 8, 6), barkMat);
          belly.position.y = trunkH * 0.3;
          belly.scale.y = 1.5;
          group.add(belly);
        }
      }
    }
    // Canopy asset.
    const crownY = g.trunkStyle === "caule-arbusto" ? trunkH * 0.62
      : g.trunkStyle === "caule-samambaia" ? trunkH * 0.5
        : g.trunkStyle === "cipo-rasteiro" ? trunkH * 0.55
          : topY;
    switch (g.canopyStyle) {
      case "conica":
        for (let i = 0; i < 4; i++) {
          leafCluster(topX, topY + i * canopyR * 0.52, 0, canopyR * (1.05 - i * 0.22), i % 2 === 0 ? leafMat : leafDark);
        }
        break;
      case "guarda-chuva": {
        const canopy = leafCluster(topX, topY + canopyR * 0.42, 0, canopyR * 1.25, leafMat);
        canopy.scale.y = 0.34;
        const under = leafCluster(topX, topY + canopyR * 0.2, 0, canopyR * 0.95, leafDark);
        under.scale.y = 0.3;
        break;
      }
      case "pendente":
        leafCluster(topX, topY + canopyR * 0.55, 0, canopyR * 0.92, leafMat);
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          const strand = new THREE.Mesh(new THREE.ConeGeometry(canopyR * 0.16, canopyR * 1.5, 5), leafDark);
          strand.position.set(topX + Math.cos(a) * canopyR * 0.82, topY - canopyR * 0.25, Math.sin(a) * canopyR * 0.82);
          strand.rotation.x = Math.PI;
          group.add(strand);
        }
        break;
      case "palmeira":
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const frond = new THREE.Mesh(new THREE.ConeGeometry(canopyR * 0.14, canopyR * 1.9, 4), i % 2 ? leafMat : leafLight);
          frond.position.set(topX + Math.cos(a) * canopyR * 0.62, topY + canopyR * 0.42, Math.sin(a) * canopyR * 0.62);
          frond.rotation.set(Math.sin(a) * 1.05, 0, -Math.cos(a) * 1.05);
          frond.scale.z = 0.4;
          group.add(frond);
        }
        leafCluster(topX, topY + canopyR * 0.3, 0, canopyR * 0.34, leafDark);
        break;
      case "espiral":
        for (let i = 0; i < 6; i++) {
          const a = i * 1.15;
          const t = i / 5;
          leafCluster(topX + Math.cos(a) * canopyR * (0.75 - t * 0.45), topY + t * canopyR * 1.5,
            Math.sin(a) * canopyR * (0.75 - t * 0.45), canopyR * (0.62 - t * 0.25), i % 2 ? leafLight : leafMat);
        }
        break;
      case "cogumelo": {
        const capMat = plantMat(hsl(g.hue + 0.55, 0.65, 0.48));
        const cap = new THREE.Mesh(new THREE.SphereGeometry(canopyR * 1.15, 9, 6), capMat);
        cap.position.set(topX, topY + canopyR * 0.32, 0);
        cap.scale.y = 0.52;
        cap.castShadow = true;
        group.add(cap);
        for (let i = 0; i < 5; i++) {
          const a = i * 1.7 + g.hue * 8;
          const dot = new THREE.Mesh(new THREE.SphereGeometry(canopyR * 0.13, 6, 5),
            plantMat(new THREE.Color(0xf5efdd)));
          dot.position.set(topX + Math.cos(a) * canopyR * 0.62, topY + canopyR * 0.78, Math.sin(a) * canopyR * 0.62);
          dot.scale.y = 0.4;
          group.add(dot);
        }
        break;
      }
      case "copa-arbusto":
        leafCluster(topX, crownY + canopyR * 0.3, 0, canopyR * 1.05, leafMat);
        for (let i = 0; i < 5; i++) {
          const a = i * 1.26 + g.hue * 6;
          leafCluster(topX + Math.cos(a) * canopyR * 0.78, crownY + canopyR * (0.05 + rnd(i) * 0.3),
            Math.sin(a) * canopyR * 0.78, canopyR * 0.58, i % 2 ? leafDark : leafLight);
        }
        break;
      case "copa-espinhosa":
        leafCluster(topX, crownY + canopyR * 0.35, 0, canopyR * 0.95, leafDark);
        for (let i = 0; i < 14; i++) {
          const a = i * 2.4;
          const rr = canopyR * (0.55 + rnd(i + 15) * 0.5);
          P("cone", accentMat, topX + Math.cos(a) * rr, crownY + canopyR * (0.2 + rnd(i + 25) * 0.7), Math.sin(a) * rr,
            0.035 * s, 0.16 * s, 0.035 * s, Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9);
        }
        break;
      case "copa-samambaia":
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          let prev: Pt = { x: topX, y: crownY + canopyR * 0.25, z: 0 };
          for (let j = 1; j <= 3; j++) {
            const f = j / 3;
            const next: Pt = {
              x: topX + Math.cos(a) * canopyR * 1.25 * f,
              y: crownY + canopyR * (0.25 + Math.sin(f * Math.PI * 0.72) * 0.85 - f * f * 0.55),
              z: Math.sin(a) * canopyR * 1.25 * f,
            };
            const frond = SEG(prev, next, 0.045 * s, 0.03 * s, leafDark);
            frond.scale.x *= 2.6;
            P("cone", j % 2 ? leafMat : leafLight, next.x, next.y, next.z,
              canopyR * 0.17, canopyR * 0.3, canopyR * 0.05,
              Math.sin(a) * 1.1, 0, -Math.cos(a) * 1.1);
            prev = next;
          }
        }
        break;
      case "copa-cacto":
        for (const side of [-1, 1]) {
          const ay = trunkH * (side < 0 ? 0.52 : 0.68);
          SEG({ x: side * canopyR * 0.3, y: ay, z: 0 }, { x: side * canopyR * 0.78, y: ay, z: 0 },
            canopyR * 0.2, canopyR * 0.2, leafMat);
          P("cylinder", leafMat, side * canopyR * 0.82, ay + trunkH * 0.2, 0,
            canopyR * 0.21, trunkH * 0.22, canopyR * 0.21);
          P("sphere", leafMat, side * canopyR * 0.82, ay + trunkH * 0.42, 0,
            canopyR * 0.21, canopyR * 0.18, canopyR * 0.21);
          P("sphere", accentMat, side * canopyR * 0.82, ay + trunkH * 0.52, 0,
            0.11 * s, 0.09 * s, 0.11 * s);
        }
        P("sphere", accentMat, topX, topY + canopyR * 0.38, 0, 0.14 * s, 0.11 * s, 0.14 * s);
        for (let i = 0; i < 12; i++) {
          const a = i * 2.4;
          const f = 0.15 + rnd(i + 60) * 0.8;
          P("cone", plantMat(new THREE.Color(0xf5efdd)),
            Math.cos(a) * canopyR * 0.36, trunkH * f, Math.sin(a) * canopyR * 0.36,
            0.022 * s, 0.09 * s, 0.022 * s, Math.sin(a) * 1.2, 0, -Math.cos(a) * 1.2);
        }
        break;
      case "copa-carnivora":
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + 0.4;
          const tx = topX + Math.cos(a) * canopyR * 0.62;
          const tz = Math.sin(a) * canopyR * 0.62;
          const ty = crownY + canopyR * (0.25 + rnd(i + 5) * 0.4);
          // Jarro: tubo que abre numa boca com tampa.
          P("cylinder", i % 2 ? leafMat : accentMat, tx, ty, tz, canopyR * 0.2, canopyR * 0.42, canopyR * 0.2);
          P("torus", accentMat, tx, ty + canopyR * 0.42, tz, canopyR * 0.2, canopyR * 0.2, 0.04 * s, Math.PI / 2);
          P("sphere", leafLight, tx + Math.cos(a) * canopyR * 0.16, ty + canopyR * 0.62, tz + Math.sin(a) * canopyR * 0.16,
            canopyR * 0.24, 0.05 * s, canopyR * 0.24, Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
        }
        leafCluster(topX, crownY + canopyR * 0.15, 0, canopyR * 0.55, leafDark);
        break;
      case "copa-musgo":
        P("sphere", leafMat, topX, crownY + canopyR * 0.18, 0, canopyR * 1.1, canopyR * 0.42, canopyR * 1.1);
        for (let i = 0; i < 8; i++) {
          const a = i * 2.4;
          P("sphere", i % 2 ? leafLight : leafDark,
            topX + Math.cos(a) * canopyR * (0.4 + rnd(i) * 0.6), crownY + canopyR * (0.35 + rnd(i + 9) * 0.25),
            Math.sin(a) * canopyR * (0.4 + rnd(i) * 0.6), 0.24 * s, 0.15 * s, 0.24 * s);
        }
        break;
      case "flor-gigante": {
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          P("cone", accentMat, topX + Math.cos(a) * canopyR * 0.72, topY + canopyR * 0.42, Math.sin(a) * canopyR * 0.72,
            canopyR * 0.34, canopyR * 0.62, canopyR * 0.09,
            Math.sin(a) * 1.15, 0, -Math.cos(a) * 1.15);
        }
        P("sphere", plantMat(hsl(0.13, 0.9, 0.55)), topX, topY + canopyR * 0.42, 0,
          canopyR * 0.42, canopyR * 0.3, canopyR * 0.42);
        leafCluster(topX, topY + canopyR * 0.05, 0, canopyR * 0.7, leafDark);
        break;
      }
      case "copa-cipo":
        leafCluster(topX, topY + canopyR * 0.45, 0, canopyR * 0.9, leafMat);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + rnd(i) * 0.4;
          let prev: Pt = { x: topX + Math.cos(a) * canopyR * 0.8, y: topY + canopyR * 0.4, z: Math.sin(a) * canopyR * 0.8 };
          for (let j = 1; j <= 3; j++) {
            const f = j / 3;
            const next: Pt = {
              x: prev.x + Math.sin(f * 5 + i * 2) * 0.12 * s,
              y: topY + canopyR * 0.4 - f * trunkH * 0.55,
              z: prev.z + Math.cos(f * 4 + i) * 0.1 * s,
            };
            SEG(prev, next, 0.035 * s, 0.025 * s, leafDark);
            leafCluster(next.x, next.y, next.z, canopyR * 0.2, j % 2 ? leafLight : leafMat);
            prev = next;
          }
        }
        break;
      default:
        leafCluster(topX, topY + canopyR * 0.62, 0, canopyR, leafMat);
        leafCluster(topX + canopyR * 0.62, topY + canopyR * 0.3, canopyR * 0.3, canopyR * 0.62, leafDark);
        leafCluster(topX - canopyR * 0.58, topY + canopyR * 0.38, -canopyR * 0.28, canopyR * 0.55, leafLight);
    }
    buildFruit(topX, crownY);
  }

  // Bioluminescent structures on a plant: the same genome field as the
  // animals, grown into canopy, trunk, roots or kelp instead of flanks.
  const bio = normalizeBioluminescence(g.bioluminescence);
  if (bio.style !== "nenhuma") {
    const glowKit = makeGlowKit(g, hsl(0.07, 0.4, 0.24));
    const organR = s * (0.034 + bio.size * 0.085);
    const water = g.habitat === "water";
    const topX = water ? 0 : g.trunkStyle === "torto" || g.trunkStyle === "ramificado" || g.trunkStyle === "tronco-anelado"
      ? (g.spineCurve || 0.3) * 0.5 * s : 0;
    const canopyY = water ? 0.3 * s + trunkH * 1.08 : trunkH + canopyR * 0.55;
    const canopyPoint = (i: number, n: number, radiusScale = 1): Pt => {
      if (water) {
        const t = n === 1 ? 0.6 : i / (n - 1);
        const a = i * 2.4 + g.hue * 9;
        return {
          x: Math.sin(t * 2.4 + g.hue * 9) * 0.22 * s + Math.cos(a) * canopyR * 0.42 * radiusScale,
          y: 0.35 * s + t * trunkH * 1.18,
          z: Math.cos(t * 2 + g.hue * 7) * 0.16 * s + Math.sin(a) * canopyR * 0.42 * radiusScale,
        };
      }
      const a = i * 2.39996 + g.hue * 11; // golden-angle scatter through the canopy
      const rr = canopyR * radiusScale * (0.35 + ((i * 37) % 55) / 70);
      return {
        x: topX + Math.cos(a) * rr,
        y: canopyY + Math.sin(i * 1.7) * canopyR * 0.42,
        z: Math.sin(a) * rr,
      };
    };
    if (bio.style === "pontos") {
      const n = 7 + Math.round(bio.density * 15);
      for (let i = 0; i < n; i++) {
        glowKit.orb(group, canopyPoint(i, n), organR * (0.75 + ((i * 29) % 40) / 80), i / n);
      }
      if (!water) {
        const trunkDots = 3 + Math.round(bio.density * 6);
        for (let i = 0; i < trunkDots; i++) {
          const t = 0.15 + (i / Math.max(1, trunkDots - 1)) * 0.75;
          const a = i * 2.1 + g.hue * 7;
          glowKit.orb(group, {
            x: topX * t + Math.cos(a) * s * 0.16,
            y: trunkH * t,
            z: Math.sin(a) * s * 0.16,
          }, organR * 0.8, i / trunkDots + 0.3);
        }
      }
    } else if (bio.style === "faixas") {
      const rings = 3 + Math.round(bio.density * 6);
      for (let i = 0; i < rings; i++) {
        const t = 0.12 + (i / Math.max(1, rings - 1)) * 0.8;
        const y = water ? 0.35 * s + t * trunkH * 1.18 : trunkH * t;
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(s * (water ? 0.2 : 0.17) * (1.15 - t * 0.35), organR * 0.48, 5, 14),
          glowKit.core(i / rings),
        );
        ring.position.set(water ? Math.sin(t * 2.4 + g.hue * 9) * 0.22 * s : topX * t, y, 0);
        ring.rotation.x = Math.PI / 2;
        ring.castShadow = false;
        ring.name = "bioluminescence";
        group.add(ring);
        glowKit.orb(group, { x: ring.position.x + s * 0.18, y, z: s * 0.08 }, organR * 0.75, i / rings);
      }
    } else if (bio.style === "lanternas") {
      const n = 4 + Math.round(bio.density * 9);
      for (let i = 0; i < n; i++) {
        const anchor = canopyPoint(i, n, 1.02);
        const drop = s * (0.3 + bio.size * 0.42) * (0.75 + ((i * 41) % 45) / 90);
        const lantern: Pt = { x: anchor.x, y: anchor.y - drop, z: anchor.z };
        glowKit.stalk(group, anchor, lantern, organR * 0.3);
        glowKit.orb(group, lantern, organR * 1.7, i / n);
      }
    } else if (bio.style === "antenas") {
      const n = 3 + Math.round(bio.density * 6);
      for (let i = 0; i < n; i++) {
        const base = canopyPoint(i, n, 0.55);
        const a = i * 2.4 + g.hue * 8;
        const mid: Pt = {
          x: base.x + Math.cos(a) * canopyR * 0.28,
          y: base.y + canopyR * (0.45 + bio.size * 0.3),
          z: base.z + Math.sin(a) * canopyR * 0.28,
        };
        const tip: Pt = {
          x: base.x + Math.cos(a) * canopyR * 0.48,
          y: base.y + canopyR * (0.72 + bio.size * 0.45),
          z: base.z + Math.sin(a) * canopyR * 0.48,
        };
        glowKit.stalk(group, base, mid, organR * 0.34);
        glowKit.stalk(group, mid, tip, organR * 0.26);
        glowKit.orb(group, tip, organR * 1.55, i / n);
      }
    } else if (bio.style === "dorsal") {
      const n = 7 + Math.round(bio.density * 11);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + g.hue * 6;
        const p: Pt = water
          ? { x: Math.cos(a) * canopyR * 0.5, y: 0.3 * s + trunkH * 1.28, z: Math.sin(a) * canopyR * 0.5 }
          : {
              x: topX + Math.cos(a) * canopyR * 0.98,
              y: canopyY + canopyR * (0.28 + Math.sin(a * 3) * 0.12),
              z: Math.sin(a) * canopyR * 0.98,
            };
        glowKit.orb(group, p, organR * 1.05, i / n);
      }
      glowKit.orb(group, { x: topX, y: canopyY + canopyR * 0.72, z: 0 }, organR * 1.6, 0.5);
    } else if (bio.style === "barriga") {
      if (!water) {
        const under = new THREE.Mesh(new THREE.SphereGeometry(canopyR * 0.82, 10, 6), glowKit.core(0.25));
        under.position.set(topX, trunkH + canopyR * 0.08, 0);
        under.scale.y = 0.18;
        under.castShadow = false;
        under.name = "bioluminescence";
        group.add(under);
      }
      const n = 6 + Math.round(bio.density * 10);
      for (let i = 0; i < n; i++) {
        const a = i * 2.4 + g.hue * 10;
        const rr = canopyR * (0.3 + ((i * 31) % 60) / 85);
        glowKit.orb(group, water
          ? canopyPoint(i, n, 0.8)
          : { x: topX + Math.cos(a) * rr, y: trunkH + canopyR * 0.02, z: Math.sin(a) * rr },
        organR * 0.95, i / n);
      }
    } else if (bio.style === "cauda") {
      const n = 5 + Math.round(bio.density * 9);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + g.hue * 7;
        const reach = s * (0.24 + bio.size * 0.3);
        const root: Pt = { x: Math.cos(a) * reach * 0.35, y: s * 0.28, z: Math.sin(a) * reach * 0.35 };
        const tip: Pt = { x: Math.cos(a) * reach, y: s * 0.07, z: Math.sin(a) * reach };
        glowKit.stalk(group, root, tip, organR * 0.36);
        glowKit.orb(group, tip, organR * 1.25, i / n);
      }
      glowKit.orb(group, { x: 0, y: s * 0.3, z: 0 }, organR * 1.7, 0.6);
    } else if (bio.style === "rosto") {
      // Glowing flowers: a bright heart ringed with luminous petals.
      const n = 3 + Math.round(bio.density * 6);
      for (let i = 0; i < n; i++) {
        const center = canopyPoint(i, n, 0.96);
        glowKit.orb(group, center, organR * 1.35, i / n);
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * Math.PI * 2 + i;
          glowKit.orb(group, {
            x: center.x + Math.cos(a) * organR * 2.1,
            y: center.y + Math.sin(a) * organR * 1.5,
            z: center.z + Math.sin(a * 2) * organR * 0.8,
          }, organR * 0.62, i / n + p * 0.12, 0.55);
        }
      }
    }
    group.userData.glow = glowKit.rig;
  }
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.name !== "bioluminescence") o.castShadow = true;
  });
  return group;
}

// Microbe: a cell whose shape comes from its cellStyle asset — round,
// elongated, amoeba, star or filamentous — with flagella, a nucleus and,
// for plant cells, green chloroplasts. Shown in the water on the surface
// and on the orbital globe during the cell phase.
export function buildMicrobe(g: Genome): THREE.Group {
  const group = new THREE.Group();
  const plant = g.kingdom === "planta";
  const bio = normalizeBioluminescence(g.bioluminescence);
  const mat = new THREE.MeshStandardMaterial({
    color: hsl(g.hue, 0.6, 0.6),
    roughness: 0.4,
    transparent: true,
    opacity: 0.78,
    emissive: bio.style !== "nenhuma" ? hsl(bio.hue, 0.9, 0.45) : hsl(g.hue, 0.7, 0.25),
    emissiveIntensity: bio.style !== "nenhuma" ? 0.6 + bio.intensity * 1.6 : 1,
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 9, 7), mat);
  if (g.cellStyle === "alongada") core.scale.set(2.1, 0.75, 0.85);
  else if (g.cellStyle === "ameba") core.scale.set(1.5, 0.65, 1.25);
  else if (g.cellStyle === "filamentosa") core.scale.set(2.8, 0.5, 0.55);
  else if (g.cellStyle === "estrela") core.scale.set(1.15, 1.15, 1.15);
  else core.scale.set(1.25, 0.95, 1);
  group.add(core);
  if (g.cellStyle === "ameba" || g.cellStyle === "estrela") {
    const n = g.cellStyle === "estrela" ? 7 : 5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const arm = new THREE.Mesh(
        g.cellStyle === "estrela" ? new THREE.ConeGeometry(0.045, 0.3, 5) : new THREE.SphereGeometry(0.09, 6, 5),
        mat,
      );
      arm.position.set(Math.cos(a) * 0.2, Math.sin(a) * 0.07, Math.sin(a) * 0.16);
      if (g.cellStyle === "estrela") {
        arm.rotation.z = a - Math.PI / 2;
        arm.rotation.y = -a * 0.4;
      } else {
        arm.scale.set(1.5, 0.6, 1);
      }
      group.add(arm);
    }
  }
  const nucleus = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), new THREE.MeshStandardMaterial({ color: hsl(g.hue + 0.3, 0.7, 0.4), roughness: 0.5 }));
  group.add(nucleus);
  if (plant) {
    // Chloroplasts: the green machinery that will become leaves.
    const chloroMat = new THREE.MeshStandardMaterial({ color: hsl(0.33, 0.75, 0.42), roughness: 0.5, emissive: hsl(0.33, 0.7, 0.16) });
    for (let i = 0; i < 5; i++) {
      const a = i * 1.35;
      const chloro = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), chloroMat);
      chloro.position.set(Math.cos(a) * 0.1, Math.sin(a * 2) * 0.05, Math.sin(a) * 0.08);
      chloro.scale.set(1.5, 0.55, 0.9);
      group.add(chloro);
    }
  }
  const flagella = g.cellStyle === "filamentosa" ? 2 : plant ? 2 : 5;
  for (let i = 0; i < flagella; i++) {
    const a = (i / flagella) * Math.PI * 2;
    const flag = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.003, 0.3, 4), mat);
    flag.position.set(Math.cos(a) * 0.22, Math.sin(a) * 0.08, Math.sin(a) * 0.1);
    flag.rotation.z = a + Math.PI / 2;
    group.add(flag);
  }
  if (bio.style !== "nenhuma") {
    const glowKit = makeGlowKit(g, hsl(g.hue, 0.5, 0.3));
    const n = 5 + Math.round(bio.density * 9);
    for (let i = 0; i < n; i++) {
      const a = i * 2.4;
      glowKit.orb(group, {
        x: Math.cos(a) * 0.17,
        y: Math.sin(i * 1.9) * 0.09,
        z: Math.sin(a) * 0.14,
      }, 0.018 + bio.size * 0.03, i / n);
    }
    group.userData.glow = glowKit.rig;
  }
  return group;
}

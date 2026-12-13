// Live 3D preview of a genome, used in the species editor and biology
// sheet. In the editor the creature stands on a round stone pedestal in a
// clearing, Spore-style: the player orbits it by dragging, zooms with
// pinch / wheel / buttons, and the camera auto-fits the creature so even
// a very wide animal is fully visible.
//
// Skeleton mode: the body turns translucent, the bones inside show
// through (vertebrae, ribcage, skull, limb bones) and every vertebra
// gets a blue handle the player drags up or down to mould the spine —
// with NO ceiling: keep dragging and it keeps rising, neighbours
// following with falloff, rearing the animal up into a biped and past
// vertical. Every other bone (skull, neck, tail vertebrae, hips,
// knees, ankles, shoulders, elbows, wrists) gets a green handle that
// does the same thing: drag it and the joint MOVES there, flesh and
// all, neighbours following with falloff. It never resizes anything —
// dragging the skull used to lengthen the neck, which is exactly what
// the player said not to do. Changes go back through onSpineOffsets /
// onSkeletonPatch into the genome. Handles are picked in screen space
// with a generous thumb radius — raycasting the tiny spheres made them
// nearly impossible to grab on a phone. While a bone is being dragged
// the camera frame is frozen, so the bone follows the finger instead
// of the view zooming out from under it; on release it refits.

import { contentPoint, contentX, contentY } from "./rotation";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import {
  hasBioluminescence, normalizeBioluminescence, normalizeBoneOffsets, normalizeSpineOffsets,
  type BoneOffsets, type BonePair, type Genome,
} from "./sim";
import {
  buildCreature, buildMicrobe, buildSkeletonOverlay, poseCreature, poseWalk,
  updateBioluminescence, type CreatureAnimKind, type CreatureRig, type GlowRig,
} from "./creature";
import { kaometroProfile } from "./kaometro";

export function GenomePreview({ genome, height = 190, fill = false, pedestal = false, skeleton = false, age = 1, anim = "auto", darkness, onSpineOffsets, onSkeletonPatch }: {
  genome: Genome;
  height?: number;
  /** 0 = filhote model, 1 = adult (skeleton mode always shows the adult). */
  age?: number;
  /** Animation to preview on the stage; "auto" = by habitat. */
  anim?: CreatureAnimKind | "auto";
  /** 0 = dia, 1 = noite fechada. Sem valor, uma espécie com brilho já
   *  abre no escuro para as estruturas bioluminescentes aparecerem. */
  darkness?: number;
  /** Fill the parent box instead of a fixed pixel height (editor stage). */
  fill?: boolean;
  /** Stand the creature on the round editor pedestal in a clearing. */
  pedestal?: boolean;
  /** Translucent body + visible skeleton with draggable vertebrae. */
  skeleton?: boolean;
  onSpineOffsets?: (offsets: number[]) => void;
  /** Dragging a bone repositions its joint: a boneOffsets patch, never a size. */
  onSkeletonPatch?: (patch: Partial<Genome>) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const genomeRef = useRef(genome);
  genomeRef.current = genome;
  const skeletonRef = useRef(skeleton);
  skeletonRef.current = skeleton;
  const ageRef = useRef(age);
  ageRef.current = age;
  const animRef = useRef(anim);
  animRef.current = anim;
  const darknessRef = useRef(darkness);
  darknessRef.current = darkness;
  const onSpineRef = useRef(onSpineOffsets);
  onSpineRef.current = onSpineOffsets;
  const onPatchRef = useRef(onSkeletonPatch);
  onPatchRef.current = onSkeletonPatch;
  // Orbit state shared with the render loop and the overlay buttons.
  const orbitRef = useRef({ yaw: 0.7, pitch: 0.32, zoom: 1, fit: 6, autoRotate: true });
  const [, setUiTick] = useState(0);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const orbit = orbitRef.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    mount.appendChild(renderer.domElement);
    const el = renderer.domElement;
    el.style.display = "block";
    el.style.touchAction = "none";
    el.style.cursor = "grab";
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    const ambient = new THREE.AmbientLight(0xffffff, 0.75);
    scene.add(ambient);
    const key = new THREE.DirectionalLight(0xfff2d8, 2.4);
    key.position.set(4, 6, 3);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x88aaff, 1.1);
    rim.position.set(-4, 3, -4);
    scene.add(rim);
    // The light the creature itself casts on the pedestal at night.
    const glowLight = new THREE.PointLight(0x2dd4bf, 0, 7, 1.6);
    glowLight.position.set(0, 0.35, 0.8);
    scene.add(glowLight);

    // The editor pedestal: a stepped round stone platform with a grassy
    // top and carved rings, like the creature-editor stage. In the
    // biology sheet it is just a plain floor disc.
    const stage = new THREE.Group();
    scene.add(stage);
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.95, flatShading: true });
    const stoneDark = new THREE.MeshStandardMaterial({ color: 0x6b7480, roughness: 1, flatShading: true });
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x86a860, roughness: 1, flatShading: true });
    if (pedestal) {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.3, 0.16, 36), stoneDark);
      base.position.y = -0.3;
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.14, 0.22, 36), stoneMat);
      drum.position.y = -0.13;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.02, 0.07, 36), grassMat);
      top.position.y = -0.035;
      stage.add(base, drum, top);
      const rimRing = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.045, 6, 40), stoneMat);
      rimRing.rotation.x = Math.PI / 2;
      rimRing.position.y = -0.01;
      stage.add(rimRing);
      for (const [r, y] of [[0.78, 0.005], [0.55, 0.005]] as const) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 5, 40), stoneDark);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = y;
        stage.add(ring);
      }
    }
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x1a2438, roughness: 1 });
    if (!pedestal) {
      const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 28), floorMat);
      floor.rotation.x = -Math.PI / 2;
      stage.add(floor);
    }

    let holder = new THREE.Group();
    scene.add(holder);
    // While a bone drag is in flight the camera frame (centre, fit,
    // stage) is frozen so the grabbed bone tracks the finger; the
    // creature may grow out of frame and refits on release.
    const dragState = { active: false };
    let frozenFrame: { center: THREE.Vector3; fit: number; stageScale: THREE.Vector3; stageY: number } | null = null;
    let currentRig: CreatureRig | null = null;
    let currentGlow: GlowRig | null = null;
    let handles: THREE.Mesh[] = [];
    let lastKey = "";
    let wasSkeleton = false;
    const rebuild = () => {
      const g = genomeRef.current;
      const skel = skeletonRef.current && g.kingdom !== "planta" && g.size >= 0.1;
      const k = JSON.stringify(g) + (skel ? "|skel" : `|age${ageRef.current}`);
      if (k === lastKey) return;
      lastKey = k;
      scene.remove(holder);
      holder.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const m of mats) (m as THREE.Material).dispose();
      });
      holder = new THREE.Group();
      handles = [];
      const isMicrobe = g.size < 0.1;
      const rig = isMicrobe ? { group: buildMicrobe(g) } : buildCreature(g, { age: skel ? 1 : ageRef.current });
      currentRig = isMicrobe ? null : (rig as CreatureRig);
      currentGlow = currentRig?.glow
        ?? (rig.group.userData.glow as GlowRig | undefined)
        ?? null;
      if (skel && currentRig) {
        // Bones first, then make everything that is NOT bone translucent,
        // so the skeleton reads through the ghosted body.
        const overlay = buildSkeletonOverlay(g, currentRig);
        handles = overlay.handles;
        rig.group.add(overlay.group);
        const boneMeshes = new Set<THREE.Object3D>();
        overlay.group.traverse((o) => boneMeshes.add(o));
        rig.group.traverse((o) => {
          // Light organs stay lit inside the ghosted body.
          if (!(o instanceof THREE.Mesh) || boneMeshes.has(o) || o.name === "bioluminescence") return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const ghosted = mats.map((m) => {
            const c = m.clone() as THREE.MeshStandardMaterial;
            c.transparent = true;
            c.opacity = 0.24;
            c.depthWrite = false;
            c.side = THREE.DoubleSide;
            if ("emissive" in c) c.emissive = new THREE.Color(0x0d3b2e);
            return c;
          });
          o.material = Array.isArray(o.material) ? ghosted : ghosted[0]!;
          o.renderOrder = 2;
        });
        poseWalk(currentRig, 0, 0); // stand still while sculpting
      }
      const scale = isMicrobe ? 3.2 : 1.15 / Math.max(0.6, g.size);
      rig.group.scale.setScalar(scale);
      // Center the creature on the origin and fit the camera to it, so
      // wide/long animals never overflow the frame.
      const box = new THREE.Box3().setFromObject(rig.group);
      const size = box.getSize(new THREE.Vector3());
      const center = dragState.active && frozenFrame
        ? frozenFrame.center.clone()
        : box.getCenter(new THREE.Vector3());
      rig.group.position.sub(center);
      holder.add(rig.group);
      scene.add(holder);
      // Fit per axis instead of the bounding-sphere diagonal: a long, thin
      // creature used to open tiny because the diagonal overestimates the
      // space it actually needs on screen.
      const vFov = THREE.MathUtils.degToRad(camera.fov) / 2;
      const hFov = Math.atan(Math.tan(vFov) * Math.max(0.4, camera.aspect));
      const fitY = size.y / 2 / Math.tan(vFov);
      const fitX = size.x / 2 / Math.tan(hFov);
      const fitDepth = size.z / 2 / Math.tan(Math.min(vFov, hFov));
      if (dragState.active && frozenFrame) {
        orbit.fit = frozenFrame.fit;
        stage.scale.copy(frozenFrame.stageScale);
        stage.position.y = frozenFrame.stageY;
      } else {
        orbit.fit = Math.max(1.2, fitX, fitY, fitDepth) * (pedestal ? 1.16 : 1.12);
        const stageR = Math.max(size.x, size.z) * 0.56 + 0.16;
        stage.scale.set(stageR, Math.max(0.85, stageR * 0.72), stageR);
        stage.position.y = -size.y / 2 - 0.02;
        frozenFrame = {
          center, fit: orbit.fit,
          stageScale: stage.scale.clone(), stageY: stage.position.y,
        };
      }
    };
    rebuild();
    const resize = () => {
      const w = mount.clientWidth || 1, h = mount.clientHeight || height;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      lastKey = ""; // aspect changed: refit the camera distance
      rebuild();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    // --- Orbit controls: drag to rotate, wheel / pinch to zoom. In
    // skeleton mode, grabbing a blue vertebra handle moulds the spine
    // instead of orbiting.
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDist = 0;
    type JointTarget =
      | { bone: "skull" | "neck" | "shoulder" | "elbow" | "wrist" }
      | { bone: "leg"; pair: number; joint: "hip" | "knee" | "ankle" };
    type DragBone =
      | { kind: "vertebra"; index: number; startY: number; start: number[] }
      | { kind: "tail"; index: number; startY: number; start: BoneOffsets }
      | { kind: "joint"; target: JointTarget; startX: number; startY: number; start: BoneOffsets; forwardSign: number };
    let dragBone: DragBone | null = null;
    const clampZoom = () => { orbit.zoom = THREE.MathUtils.clamp(orbit.zoom, 0.35, 3.2); };
    // Screen-space handle picking: project every handle centre and take
    // the nearest within a thumb-sized radius. (Raycasting the small
    // spheres directly meant most grabs missed and orbited instead —
    // "não pode mexer nos ossos".)
    const pickHandle = (e: PointerEvent): THREE.Mesh | null => {
      if (!skeletonRef.current || handles.length === 0) return null;
      const rect = el.getBoundingClientRect();
      let best: THREE.Mesh | null = null;
      let bestDist = 48; // px
      const v = new THREE.Vector3();
      for (const h of handles) {
        h.getWorldPosition(v);
        v.project(camera);
        if (v.z > 1) continue;
        const pt = contentPoint(e.clientX, e.clientY, rect);
        const hx = ((v.x + 1) / 2) * pt.w;
        const hy = ((1 - v.y) / 2) * pt.h;
        const d = Math.hypot(pt.x - hx, pt.y - hy);
        if (d < bestDist) { bestDist = d; best = h; }
      }
      return best;
    };
    const onDown = (e: PointerEvent) => {
      const handle = pickHandle(e);
      el.setPointerCapture(e.pointerId);
      orbit.autoRotate = false;
      if (handle) {
        const g = genomeRef.current;
        const kind = handle.userData.kind as string;
        const bones = () => normalizeBoneOffsets(g.boneOffsets, g.tailSegments);
        // Dragging right on screen should move the bone right on
        // screen: forward (+Z, toward the head) points left or right
        // depending on which side the camera is on.
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const forwardSign = right.z >= 0 ? 1 : -1;
        if (kind === "vertebra") {
          dragBone = {
            kind, index: handle.userData.index as number, startY: contentY(e),
            start: normalizeSpineOffsets(g.spineOffsets, g.spineSegments),
          };
        } else if (kind === "tail") {
          dragBone = { kind, index: handle.userData.index as number, startY: contentY(e), start: bones() };
        } else if (kind === "skull" || kind === "neck") {
          dragBone = { kind: "joint", target: { bone: kind }, startX: contentX(e), startY: contentY(e), start: bones(), forwardSign };
        } else if (kind === "armJoint") {
          dragBone = {
            kind: "joint", target: { bone: handle.userData.joint as "shoulder" | "elbow" | "wrist" },
            startX: contentX(e), startY: contentY(e), start: bones(), forwardSign,
          };
        } else if (kind === "legJoint") {
          dragBone = {
            kind: "joint",
            target: { bone: "leg", pair: handle.userData.pair as number, joint: handle.userData.joint as "hip" | "knee" | "ankle" },
            startX: contentX(e), startY: contentY(e), start: bones(), forwardSign,
          };
        }
        if (dragBone) {
          dragState.active = true;
          el.style.cursor = dragBone.kind === "joint" ? "move" : "ns-resize";
          return;
        }
      }
      pointers.set(e.pointerId, { x: contentX(e), y: contentY(e) });
      el.style.cursor = "grabbing";
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    // Move one joint by [up, forward], neighbours in its chain
    // following with falloff — the same moulding as the spine. Only
    // positions change; no length or size field is ever touched here.
    const moveJoint = (start: BoneOffsets, target: JointTarget, dy: number, dz: number): BoneOffsets => {
      const next = normalizeBoneOffsets(start, start.tail.length - 1);
      const shift = (p: BonePair, w: number): BonePair => [p[0] + dy * w, p[1] + dz * w];
      const chain = (pairs: BonePair[], at: number): BonePair[] =>
        pairs.map((p, i) => shift(p, Math.abs(i - at) === 0 ? 1 : Math.abs(i - at) === 1 ? 0.55 : 0.2));
      if (target.bone === "skull" || target.bone === "neck") {
        const [skull, neck] = chain([next.skull, next.neck], target.bone === "skull" ? 0 : 1) as [BonePair, BonePair];
        next.skull = skull;
        next.neck = neck;
      } else if (target.bone === "leg") {
        const leg = next.legs[target.pair] ?? next.legs[0]!;
        const order = ["hip", "knee", "ankle"] as const;
        const moved = chain(order.map((j) => leg[j]), order.indexOf(target.joint));
        order.forEach((j, i) => { leg[j] = moved[i]!; });
        next.legs[target.pair] = leg;
      } else {
        const order = ["shoulder", "elbow", "wrist"] as const;
        const moved = chain(order.map((j) => next[j]), order.indexOf(target.bone));
        order.forEach((j, i) => { next[j] = moved[i]!; });
      }
      return next;
    };
    const onMove = (e: PointerEvent) => {
      if (dragBone) {
        const up = dragBone.startY - contentY(e); // px dragged up
        if (dragBone.kind === "vertebra") {
          // Drag up = vertebra rises, as far as the finger goes and
          // further on the next drag — no ceiling. Neighbours follow
          // with falloff so the spine bends as a smooth curve, not a
          // kink. Lifting the front vertebrae rears the animal up
          // (see spineLiftTilt), past biped if dragged that far.
          const delta = up / 85;
          const idx = dragBone.index;
          const next = dragBone.start.map((v, i) => {
            const d = Math.abs(i - idx);
            const w = d === 0 ? 1 : d === 1 ? 0.55 : d === 2 ? 0.2 : 0;
            return v + delta * w;
          });
          onSpineRef.current?.(next);
        } else if (dragBone.kind === "tail") {
          const delta = up / 85;
          const idx = dragBone.index;
          const next = normalizeBoneOffsets(dragBone.start, dragBone.start.tail.length - 1);
          next.tail = next.tail.map((v, i) => {
            if (i === 0) return 0; // base stays welded to the spine
            const d = Math.abs(i - idx);
            const w = d === 0 ? 1 : d === 1 ? 0.55 : d === 2 ? 0.2 : 0;
            return v + delta * w;
          });
          onPatchRef.current?.({ boneOffsets: next });
        } else {
          const dy = up / 85;
          const dz = ((contentX(e) - dragBone.startX) / 85) * dragBone.forwardSign;
          onPatchRef.current?.({ boneOffsets: moveJoint(dragBone.start, dragBone.target, dy, dz) });
        }
        return;
      }
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const dx = contentX(e) - prev.x, dy = contentY(e) - prev.y;
      pointers.set(e.pointerId, { x: contentX(e), y: contentY(e) });
      if (pointers.size === 1) {
        orbit.yaw -= dx * 0.01;
        orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + dy * 0.008, -1.25, 1.45);
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 0 && d > 0) { orbit.zoom *= pinchDist / d; clampZoom(); }
        pinchDist = d;
      }
    };
    const onUp = (e: PointerEvent) => {
      if (dragBone) {
        dragBone = null;
        dragState.active = false;
        lastKey = ""; // refit the camera to the moulded creature
        el.style.cursor = "grab";
        return;
      }
      pointers.delete(e.pointerId);
      if (pointers.size === 0) el.style.cursor = "grab";
      pinchDist = 0;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbit.autoRotate = false;
      orbit.zoom *= e.deltaY > 0 ? 1.12 : 0.89;
      clampZoom();
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("wheel", onWheel, { passive: false });

    const clock = new THREE.Clock();
    let raf = 0;
    let darkNow = 0; // eased day -> night for the bioluminescence preview
    let previewPhase = 0; // fase do passo/batida, na cadência real em kaometros
    let previewLastNow = performance.now() / 1000;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      rebuild();
      const frameNow = performance.now() / 1000;
      if (frameNow - previewLastNow > 0.05) previewLastNow = frameNow - 0.05;
      const skel = skeletonRef.current;
      if (skel && !wasSkeleton) {
        // Entering skeleton mode: swing to a side profile, the view the
        // spine is sculpted from, and stop the turntable.
        orbit.yaw = 1.35;
        orbit.pitch = 0.16;
        orbit.zoom = 1;
        orbit.autoRotate = false;
      }
      wasSkeleton = skel;
      if (currentRig && !skel && !currentRig.isPlant) {
        // The living animation on stage: by default the animal moves
        // the way its habitat demands (swims, flies, walks); the
        // editor's animation chips can preview any of them — idle,
        // run, sleep, court, mate, fight — on this exact body.
        const now = performance.now() / 1000;
        const gNow = genomeRef.current;
        const kind: CreatureAnimKind = animRef.current !== "auto" ? animRef.current
          : gNow.habitat === "water" ? "swim"
          : gNow.habitat === "air" ? "fly" : "walk";
        // A prévia anda na cadência de verdade da espécie: passos/s
        // andando e correndo, batidas/s voando e nadando — os mesmos
        // kaometros/s da ficha. Passo/batida de nado = meia fase;
        // batida de voo = fase inteira.
        const profile = currentRig.kaometro ?? kaometroProfile(gNow);
        const phaseRate = kind === "fly" ? profile.fly.cruiseCadence * Math.PI * 2
          : kind === "swim" ? profile.swim.cruiseCadence * Math.PI
          : kind === "run" ? profile.land.sprintCadence * Math.PI
          : profile.land.cruiseCadence * Math.PI;
        const previewDt = Math.min(0.05, Math.max(0, now - previewLastNow));
        previewLastNow = now;
        previewPhase += phaseRate * previewDt;
        poseCreature(currentRig, {
          kind,
          time: now,
          phase: previewPhase,
          speed: kind === "run" ? profile.land.sprintMultiplier
            : kind === "walk" || kind === "swim" || kind === "fly" ? 1 : 0,
          seed: 0.37,
          dt: 1 / 60,
        });
        holder.position.y = kind === "fly" ? Math.sin(previewPhase - 0.7) * 0.1
          : kind === "swim" ? Math.sin(previewPhase * 0.5) * 0.06 : 0;
      }
      // Day / night on stage: the lights and the pedestal darken so the
      // bioluminescent structures can be judged the way they will look
      // on the planet after sunset (or in deep water).
      {
        const gNow = genomeRef.current;
        const targetDark = darknessRef.current
          ?? (hasBioluminescence(gNow) ? 0.82 : 0);
        darkNow += (THREE.MathUtils.clamp(targetDark, 0, 1) - darkNow) * 0.08;
        ambient.intensity = 0.75 - darkNow * 0.62;
        key.intensity = 2.4 - darkNow * 2.12;
        rim.intensity = 1.1 - darkNow * 0.55;
        stoneMat.color.setHex(0x9aa3ad).lerp(new THREE.Color(0x2c3648), darkNow);
        stoneDark.color.setHex(0x6b7480).lerp(new THREE.Color(0x1c2434), darkNow);
        grassMat.color.setHex(0x86a860).lerp(new THREE.Color(0x1d3524), darkNow);
        floorMat.color.setHex(0x1a2438).lerp(new THREE.Color(0x050914), darkNow);
        const now = performance.now() / 1000;
        const kind = animRef.current;
        const excitement = kind === "court" || kind === "mate" ? 0.75
          : kind === "fight-kin" || kind === "fight-hunt" || kind === "run" ? 1
            : kind === "sleep" ? 0.12 : 0.3;
        const level = updateBioluminescence(currentGlow, gNow, darkNow, now, excitement, 0.37);
        const bio = normalizeBioluminescence(gNow.bioluminescence);
        glowLight.color.setHSL(bio.hue, 0.92, 0.62);
        glowLight.intensity = level * darkNow * 14;
      }
      if (orbit.autoRotate && !skel) orbit.yaw = clock.elapsedTime * 0.55;
      const dist = orbit.fit * orbit.zoom;
      const cp = Math.cos(orbit.pitch), sp = Math.sin(orbit.pitch);
      camera.position.set(dist * cp * Math.sin(orbit.yaw), dist * sp, dist * cp * Math.cos(orbit.yaw));
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };
    animate();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("wheel", onWheel);
      renderer.dispose();
      mount.removeChild(el);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height, pedestal]);

  const zoomBy = (factor: number) => {
    const orbit = orbitRef.current;
    orbit.autoRotate = false;
    orbit.zoom = THREE.MathUtils.clamp(orbit.zoom * factor, 0.35, 3.2);
    setUiTick((t) => t + 1);
  };
  const resetView = () => {
    const orbit = orbitRef.current;
    orbit.yaw = skeleton ? 1.35 : 0.7;
    orbit.pitch = skeleton ? 0.16 : 0.32;
    orbit.zoom = 1;
    orbit.autoRotate = false;
    setUiTick((t) => t + 1);
  };

  return (
    <div className={fill ? "relative h-full w-full" : "relative w-full"}>
      <div
        ref={mountRef}
        style={fill ? undefined : { height }}
        className={`${fill ? "absolute inset-0" : "w-full"} overflow-hidden ${pedestal ? "" : "rounded-xl bg-[#0a0f1e]"}`}
        aria-label={skeleton
          ? "Esqueleto da criatura: arraste as bolinhas azuis das vértebras para moldar a coluna, sem limite para levantar; arraste qualquer osso verde — crânio, pescoço, cauda, quadril, joelho, tornozelo, ombro, cotovelo, pulso — para mover aquela junta de lugar, sem mudar o tamanho de nada; arraste o fundo para girar"
          : "Pré-visualização da criatura: arraste para girar e use os botões para aproximar ou afastar"}
      />
      <div className="absolute bottom-2 right-2 flex gap-1.5">
        <button type="button" onClick={() => zoomBy(0.75)} aria-label="Aproximar a câmera da criatura" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0b1120cc] text-white backdrop-blur">
          <ZoomIn className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" onClick={() => zoomBy(1.35)} aria-label="Afastar a câmera da criatura" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0b1120cc] text-white backdrop-blur">
          <ZoomOut className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" onClick={resetView} aria-label="Enquadrar a criatura inteira" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0b1120cc] text-white backdrop-blur">
          <Maximize2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className={`pointer-events-none absolute bottom-2 left-2 max-w-[70%] text-[11px] font-medium ${pedestal ? "text-[#10240fcc]" : "text-white/55"}`}>
        {skeleton
          ? "Vértebras azuis sem limite pra levantar · ossos verdes arrastam a junta de lugar, sem mudar o tamanho"
          : pedestal
            ? "Arraste para girar · pinça para aproximar"
            : "Arraste para girar · pinça para aproximar/afastar"}
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ thumb
// A still render of the species' REAL 3D model (same buildCreature /
// buildPlantSpecies geometry as the surface and the editor stage), for
// picking food in the Dieta category: the player chooses by looking at
// the animal/plant itself, not just a name. All thumbs share ONE
// offscreen renderer and are cached by genome, so a long candidate list
// never opens dozens of WebGL contexts on a phone.
let thumbRenderer: THREE.WebGLRenderer | null = null;
const thumbCache = new Map<string, string>();

function renderGenomeThumb(g: Genome): string {
  const key = JSON.stringify(g);
  const cached = thumbCache.get(key);
  if (cached) return cached;
  if (!thumbRenderer) {
    thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.setSize(224, 168);
  }
  const renderer = thumbRenderer;
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 0.85));
  const keyLight = new THREE.DirectionalLight(0xfff2d8, 2.4);
  keyLight.position.set(4, 6, 3);
  scene.add(keyLight);
  const rim = new THREE.DirectionalLight(0x88aaff, 1.1);
  rim.position.set(-4, 3, -4);
  scene.add(rim);
  const rig = g.size < 0.1 ? { group: buildMicrobe(g) } : buildCreature(g);
  // A glowing species shows its light organs in the thumb too.
  updateBioluminescence(
    (rig as CreatureRig).glow ?? (rig.group.userData.glow as GlowRig | undefined),
    g, 0.82, 1.35, 0.35, 0.37,
  );
  const scale = g.size < 0.1 ? 3.2 : 1.15 / Math.max(0.6, g.size);
  rig.group.scale.setScalar(scale);
  const box = new THREE.Box3().setFromObject(rig.group);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  rig.group.position.sub(center);
  scene.add(rig.group);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(Math.max(size.x, size.z) * 0.58 + 0.18, 28),
    new THREE.MeshStandardMaterial({ color: 0x22345c, roughness: 1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -size.y / 2 - 0.02;
  scene.add(floor);
  const camera = new THREE.PerspectiveCamera(40, 224 / 168, 0.1, 200);
  const vFov = THREE.MathUtils.degToRad(camera.fov) / 2;
  const hFov = Math.atan(Math.tan(vFov) * camera.aspect);
  const fit = Math.max(
    1.2,
    size.y / 2 / Math.tan(vFov),
    size.x / 2 / Math.tan(hFov),
    size.z / 2 / Math.tan(Math.min(vFov, hFov)),
  ) * 1.14;
  const yaw = 0.72, pitch = 0.3;
  camera.position.set(
    fit * Math.cos(pitch) * Math.sin(yaw),
    fit * Math.sin(pitch),
    fit * Math.cos(pitch) * Math.cos(yaw),
  );
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL("image/png");
  if (thumbCache.size > 160) thumbCache.clear();
  thumbCache.set(key, url);
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
  });
  return url;
}

export function GenomeModelThumb({ genome, label, className }: {
  genome: Genome;
  label: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const key = JSON.stringify(genome);
  useEffect(() => {
    let alive = true;
    // Render off the click path, one thumb at a time per frame-ish, so
    // opening the Dieta list never freezes the editor.
    const id = window.setTimeout(() => {
      try {
        const rendered = renderGenomeThumb(genome);
        if (alive) setUrl(rendered);
      } catch {
        if (alive) setUrl(null);
      }
    }, 0);
    return () => { alive = false; window.clearTimeout(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <span className={`relative block shrink-0 overflow-hidden rounded-xl bg-[#0a1428] ${className ?? "h-[72px] w-[96px]"}`}>
      {url
        ? <img src={url} alt={`Modelo 3D de ${label}`} className="h-full w-full object-contain" />
        : <span className="flex h-full w-full items-center justify-center text-[10px] text-[#8fa3c8]">modelo 3D…</span>}
    </span>
  );
}

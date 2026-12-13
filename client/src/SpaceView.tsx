// Orbital view: the star, the planet with real biome colors, water level,
// atmosphere shell and clouds, moons, day/night from the planet's rotation,
// tidally-locked temperature zones, and living creatures standing on the
// surface. Drag to orbit, scroll/pinch to zoom, click a creature to select
// its species.

import { contentPoint, contentX, contentY } from "./rotation";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import {
ROUTE_COLORS, assignHomeZones, biomeAt, biomeOverrideAt, climateZoneAt, drawnRoutes, editedTerrainHeight, fbm3, iceCover, localTempAt, mulberry32, routeLinePoints, seaLevelFor, starDef, terrainHeight,
type ClimateZone, type SpeciesData, type WorldData,
} from "./sim";
import { buildCreature, buildMicrobe } from "./creature";

interface Props {
  world: WorldData;
  species: SpeciesData[];
  getAge: () => number;
  onSelectSpecies: (s: SpeciesData) => void;
  onTapMoon: (moonIndex: number) => void;
  brush: { radius: number; delta: number; biome: string | null } | null;
  onTerrainTap: (dir: { x: number; y: number; z: number }) => void;
}

const PLANET_R = 10;

function softDotTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.5, "rgba(255,255,255,0.5)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function cloudTexture(seed: number): THREE.Texture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size * 2;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size * 2, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size * 2; x++) {
      const u = x / (size * 2), v = y / size;
      const n = fbm3(u * 6, v * 6, seed * 0.01, seed, 4);
      const a = Math.max(0, (n - 0.52)) * 2.4;
      const i = (y * size * 2 + x) * 4;
      img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255;
      img.data[i + 3] = Math.min(255, a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

export function SpaceView({ world, species, getAge, onSelectSpecies, onTapMoon, brush, onTerrainTap }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const cbRef = useRef({ onSelectSpecies, onTapMoon, getAge, onTerrainTap });
  cbRef.current = { onSelectSpecies, onTapMoon, getAge, onTerrainTap };
  const brushRef = useRef(brush);
  brushRef.current = brush;
  const editsKey = JSON.stringify(world.terrainEdits) + "|" + world.terrainMap.cells + "|" + world.terrainMap.plants.length;
  const speciesRef = useRef(species);
  speciesRef.current = species;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const star = starDef(world.starType);
    const sea = seaLevelFor(world.waterPct);
    const rng = mulberry32(world.seed * 7919 + 13);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x02030a);
    const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 2000);
    let zoomMul = 1;
    let fitDist = 30;
    let az = 4.4, pol = 1.1; // start on the star-lit side of the planet

    // Starfield.
    {
      const n = 1400;
      const pos = new Float32Array(n * 3);
      const srng = mulberry32(42);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3(srng() * 2 - 1, srng() * 2 - 1, srng() * 2 - 1).normalize().multiplyScalar(700 + srng() * 300);
        pos.set([v.x, v.y, v.z], i * 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({ size: 2.2, map: softDotTexture(), transparent: true, depthWrite: false, color: 0xcdd8ff, sizeAttenuation: false });
      scene.add(new THREE.Points(geo, mat));
    }

    const orbitGroup = new THREE.Group();
    scene.add(orbitGroup);

    // The star, far along -X, with a glow sprite and the key light.
    const starGroup = new THREE.Group();
    starGroup.position.set(-95, 14, -30);
    const starMesh = new THREE.Mesh(
      new THREE.SphereGeometry(star.size, 32, 32),
      new THREE.MeshBasicMaterial({ color: star.color }),
    );
    starGroup.add(starMesh);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: star.glow, transparent: true, opacity: 0.9, depthWrite: false }));
    glow.scale.setScalar(star.size * 9);
    starGroup.add(glow);
    orbitGroup.add(starGroup);
    const sunLight = new THREE.DirectionalLight(star.glow, 3.2);
    sunLight.position.copy(starGroup.position);
    orbitGroup.add(sunLight);
    orbitGroup.add(new THREE.AmbientLight(0x8899bb, 0.85));
    orbitGroup.add(new THREE.HemisphereLight(0xaabbdd, 0x141824, 0.55));

    // Planet with biome vertex colors.
    const planetGroup = new THREE.Group();
    orbitGroup.add(planetGroup);
    const pGeo = new THREE.SphereGeometry(PLANET_R, 110, 110);
    const posAttr = pGeo.getAttribute("position");
    const colors = new Float32Array(posAttr.count * 3);
    const v = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).normalize();
      const h = editedTerrainHeight(v, world.seed, world.terrainEdits, world.terrainMap, sea);
      const r = PLANET_R + (h - sea) * 2.4;
      posAttr.setXYZ(i, v.x * r, v.y * r, v.z * r);
      const moisture = fbm3(v.x * 3 + 60, v.y * 3, v.z * 3, world.seed + 31, 3);
      const painted = biomeOverrideAt(v, world.terrainEdits, world.terrainMap);
      // Biome by LOCAL temperature, matching the walkable surface: a
      // locked world shows its hot face, temperate terminator ring and
      // frozen night side from orbit; a rotating world shows climate
      // bands from equator to poles. (One global temperature made the
      // whole globe — and every landing zone — look the same.)
      const localTemp = localTempAt(world, v);
      const biome = painted ?? biomeAt(h, moisture, localTemp, sea);
      col.setHex(biome.color);
      // Freezing where it is actually below zero: snow and sea ice
      // cover the cold regions (night side / poles) and the whole
      // planet when even the warmest region freezes. Snow sits ON TOP
      // of everything (painted biomes included).
      const ice = iceCover(localTemp);
      if (ice > 0) {
        col.lerp(new THREE.Color(h < sea ? 0xd9eef7 : 0xf2f6f8), Math.min(1, ice * 1.15));
      }
      colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
    }
    pGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    pGeo.computeVertexNormals();
    const planet = new THREE.Mesh(pGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: false }));
    planetGroup.add(planet);

    // Ocean shell — at 100% water it covers every continent.
    let ocean: THREE.Mesh | null = null;
    if (world.waterPct > 0) {
      const waterR = PLANET_R + 0.05;
      // The ocean shell itself freezes: below 0°C it turns from blue
      // open water into opaque pale sea ice. (This shell staying blue
      // at any temperature was why a sub-zero planet never looked
      // frozen from orbit.)
      const ice = iceCover(world.tempC);
      const oceanColor = new THREE.Color(0x1a6fc4).lerp(new THREE.Color(0xd9eef7), ice);
      ocean = new THREE.Mesh(
        new THREE.SphereGeometry(waterR, 72, 72),
        new THREE.MeshPhysicalMaterial({
          color: oceanColor,
          roughness: 0.25 + ice * 0.6,
          transmission: 0,
          transparent: ice < 1,
          opacity: 0.78 + ice * 0.22,
        }),
      );
      planetGroup.add(ocean);
    }

    // Atmosphere shell: none = invisible, thin = faint rim, dense = thick haze.
    if (world.atmosphere !== "none") {
      const atmScale = world.atmosphere === "thin" ? 1.025 : world.atmosphere === "medium" ? 1.05 : 1.11;
      const atmOpacity = world.atmosphere === "thin" ? 0.12 : world.atmosphere === "medium" ? 0.22 : 0.4;
      const atm = new THREE.Mesh(
        new THREE.SphereGeometry(PLANET_R * atmScale, 48, 48),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(star.glow).lerp(new THREE.Color(0x6fb7ff), 0.55), transparent: true, opacity: atmOpacity, side: THREE.BackSide, depthWrite: false }),
      );
      planetGroup.add(atm);
    }

    // Clouds when there is air and water to evaporate.
    let clouds: THREE.Mesh | null = null;
    if ((world.atmosphere === "medium" || world.atmosphere === "dense") && world.waterPct > 3) {
      clouds = new THREE.Mesh(
        new THREE.SphereGeometry(PLANET_R * 1.035, 48, 48),
        new THREE.MeshStandardMaterial({ map: cloudTexture(world.seed), transparent: true, opacity: (world.atmosphere === "dense" ? 0.95 : 0.6) * (1 - iceCover(world.tempC) * 0.75), depthWrite: false }),
      );
      planetGroup.add(clouds);
    }

    // Moons.
    const moonMeshes: THREE.Mesh[] = [];
    const moonGroups: THREE.Group[] = [];
    for (let i = 0; i < world.moons; i++) {
      const mg = new THREE.Group();
      const mr = 1.1 + ((world.seed >> (i * 3)) % 10) / 14;
      const mGeo = new THREE.SphereGeometry(mr, 24, 24);
      const mp = mGeo.getAttribute("position");
      for (let j = 0; j < mp.count; j++) {
        v.fromBufferAttribute(mp, j).normalize();
        const h = terrainHeight(v, world.seed + 500 + i * 77);
        const r = mr * (0.92 + h * 0.14);
        mp.setXYZ(j, v.x * r, v.y * r, v.z * r);
      }
      mGeo.computeVertexNormals();
      const moon = new THREE.Mesh(mGeo, new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 1 }));
      moon.userData.moonIndex = i;
      moon.userData.radius = mr;
      mg.add(moon);
      moonMeshes.push(moon);
      moonGroups.push(mg);
      orbitGroup.add(mg);
    }

    // Creatures standing on the planet / moons (rebuilt when species change).
    let creatureGroup = new THREE.Group();
    planetGroup.add(creatureGroup);
    let moonLifeGroups: THREE.Group[] = moonGroups.map(() => new THREE.Group());
    moonLifeGroups.forEach((g, i) => moonGroups[i]!.add(g));
    let pickables: THREE.Object3D[] = [];
    let disposed = false;

    function surfacePoint(wantWater: boolean, bodySeed: number, homeZone?: ClimateZone): THREE.Vector3 | null {
      const r = mulberry32(bodySeed);
      for (let tries = 0; tries < 600; tries++) {
        const dir = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
        if (dir.lengthSq() > 1 || dir.lengthSq() < 0.05) continue;
        dir.normalize();
        // Creatures stand in their own climate region on the globe
        // too — cold-zone species on the night side / near the poles,
        // hot-zone species facing the star / at the equator.
        if (homeZone && climateZoneAt(world, dir) !== homeZone) continue;
        const h = editedTerrainHeight(dir, world.seed, world.terrainEdits, world.terrainMap, sea);
        const isWater = h < sea;
        if (isWater === wantWater) {
          // Swimmers sit slightly submerged so they read as IN the ocean,
          // backs breaking the surface; walkers stand on the terrain.
          const rr = wantWater ? PLANET_R - 0.05 : PLANET_R + (h - sea) * 2.4;
          return dir.multiplyScalar(rr);
        }
      }
      return null;
    }

    function buildLife() {
      planetGroup.remove(creatureGroup);
      creatureGroup = new THREE.Group();
      planetGroup.add(creatureGroup);
      moonLifeGroups.forEach((g, i) => { moonGroups[i]!.remove(g); });
      moonLifeGroups = moonGroups.map(() => new THREE.Group());
      moonLifeGroups.forEach((g, i) => moonGroups[i]!.add(g));
      pickables = [];
      const homeZones = assignHomeZones(speciesRef.current);
      const list = speciesRef.current.filter((s) => !s.extinct);
      for (const sp of list) {
        if (sp.stage === "microbe") {
          if (sp.genome.body === "planeta" && world.waterPct > 0) {
            for (let k = 0; k < 6; k++) {
              const p = surfacePoint(true, sp.id * 131 + k * 17);
              if (!p) continue;
              const m = buildMicrobe(sp.genome);
              m.position.copy(p);
              m.scale.setScalar(2.2);
              m.userData.speciesId = sp.id;
              creatureGroup.add(m);
              pickables.push(m);
            }
          }
          continue;
        }
        const body = sp.genome.body;
        if (body === "planeta") {
          // Plants stand in little forests of their own species; animals
          // in small groups. Both use their asset-built models.
          const count = sp.genome.kingdom === "planta" ? 7 : 3;
          for (let k = 0; k < count; k++) {
            const wantWater = sp.genome.habitat === "water";
            // No cross-medium fallback: a swimmer is never planted on dry
            // land (nor a walker in the ocean) just because no point of
            // its own medium was sampled — it simply does not appear.
            const p = surfacePoint(wantWater, sp.id * 977 + k * 331, homeZones.get(sp.id));
            if (!p) continue;
            const rig = buildCreature(sp.genome);
            const sc = sp.genome.kingdom === "planta" ? 0.2 : 0.3;
            rig.group.scale.setScalar(sc);
            rig.group.position.copy(p);
            const up = p.clone().normalize();
            rig.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
            rig.group.rotateY((sp.id * 1.7 + k * 2.3) % (Math.PI * 2));
            rig.group.userData.speciesId = sp.id;
            creatureGroup.add(rig.group);
            pickables.push(rig.group);
          }
        } else {
          const mi = Number(body.replace("lua", "")) - 1;
          const mg = moonLifeGroups[mi];
          if (!mg) continue;
          const rig = buildCreature(sp.genome);
          rig.group.scale.setScalar(0.3);
          const mr = (moonMeshes[mi]!.userData.radius as number) ?? 1.4;
          rig.group.position.set(0.3, mr * 1.05, 0.2);
          rig.group.userData.speciesId = sp.id;
          mg.add(rig.group);
          pickables.push(rig.group);
        }
      }
      // Drawn migration routes on the globe: the line each migratory
      // species follows from its concentration area to its destination
      // (dashed return line above it when the route is ida e volta).
      for (const sp of list) {
        const plan = sp.genome.migration;
        if (!plan?.enabled || !plan.origin || sp.genome.body !== "planeta") continue;
        drawnRoutes(plan).forEach((route, ri) => {
          const color = ROUTE_COLORS[ri % ROUTE_COLORS.length]!;
          const linePts = routeLinePoints(plan.origin!, route)
            .map((pt) => new THREE.Vector3(pt.x, pt.y, pt.z).multiplyScalar(PLANET_R * 1.045));
          const tube = new THREE.Mesh(
            new THREE.TubeGeometry(new THREE.CatmullRomCurve3(linePts), Math.max(32, linePts.length * 2), 0.045, 6),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false }),
          );
          tube.renderOrder = 10;
          creatureGroup.add(tube);
          if (route.roundTrip) {
            const backPts = routeLinePoints(plan.origin!, route).reverse()
              .map((pt) => new THREE.Vector3(pt.x, pt.y, pt.z).multiplyScalar(PLANET_R * 1.085));
            const back = new THREE.Line(
              new THREE.BufferGeometry().setFromPoints(backPts),
              new THREE.LineDashedMaterial({
                color: 0xffffff, dashSize: 0.32, gapSize: 0.22,
                transparent: true, opacity: 0.85, depthTest: false,
              }),
            );
            back.computeLineDistances();
            back.renderOrder = 11;
            creatureGroup.add(back);
          }
          const originDir = new THREE.Vector3(plan.origin!.x, plan.origin!.y, plan.origin!.z);
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.5, 0.05, 8, 36),
            new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.95, depthTest: false }),
          );
          ring.position.copy(originDir).multiplyScalar(PLANET_R * 1.05);
          ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), originDir);
          ring.renderOrder = 12;
          creatureGroup.add(ring);
          for (const pt of route.points) {
            const ball = new THREE.Mesh(
              new THREE.SphereGeometry(0.14, 14, 14),
              new THREE.MeshBasicMaterial({ color, depthTest: false }),
            );
            ball.position.set(pt.x, pt.y, pt.z).multiplyScalar(PLANET_R * 1.05);
            ball.renderOrder = 12;
            creatureGroup.add(ball);
          }
        });
      }
    }
    buildLife();
    let lastSpeciesKey = listKey(speciesRef.current);
    function listKey(l: SpeciesData[]) {
      // Include the genome so editing a species in the creator rebuilds its
      // 3D model here right away, not just on reload.
      return l.map((s) => `${s.id}:${s.extinct ? 0 : 1}:${JSON.stringify(s.genome)}`).join(",");
    }

    // Interaction: drag orbit, wheel zoom, tap = raycast pick.
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragging = false, moved = 0, lastX = 0, lastY = 0, downX = 0, downY = 0;
    const el = renderer.domElement;
    const onDown = (e: PointerEvent) => { dragging = true; moved = 0; lastX = downX = contentX(e); lastY = downY = contentY(e); el.setPointerCapture(e.pointerId); };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = contentX(e) - lastX, dy = contentY(e) - lastY;
      moved += Math.abs(dx) + Math.abs(dy);
      az -= dx * 0.005;
      pol = Math.min(2.9, Math.max(0.25, pol - dy * 0.005));
      lastX = contentX(e); lastY = contentY(e);
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      if (Math.hypot(contentX(e) - downX, contentY(e) - downY) > 6) return;
      const rect = el.getBoundingClientRect();
      const pt = contentPoint(e.clientX, e.clientY, rect);
      pointer.set((pt.x / pt.w) * 2 - 1, -(pt.y / pt.h) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      // Terrain brush armed: a tap on the planet stamps an edit there
      // instead of selecting a species or moon.
      if (brushRef.current) {
        const hits = raycaster.intersectObject(planet, false);
        const hit = hits[0];
        if (hit) {
          const local = planetGroup.worldToLocal(hit.point.clone()).normalize();
          cbRef.current.onTerrainTap({ x: local.x, y: local.y, z: local.z });
        }
        return;
      }
      const hits = raycaster.intersectObjects([...pickables, ...moonMeshes], true);
      for (const hit of hits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj) {
          if (typeof obj.userData.speciesId === "number") {
            const sp = speciesRef.current.find((s) => s.id === obj!.userData.speciesId);
            if (sp) cbRef.current.onSelectSpecies(sp);
            return;
          }
          if (typeof obj.userData.moonIndex === "number") {
            cbRef.current.onTapMoon(obj.userData.moonIndex);
            return;
          }
          obj = obj.parent;
        }
      }
    };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomMul = Math.min(3, Math.max(0.5, zoomMul + e.deltaY * 0.0012)); };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("wheel", onWheel, { passive: false });

    const resize = () => {
      const w = mount.clientWidth || 1, h = mount.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // Fit the whole planet (plus moons' inner orbit) in the narrower axis.
      const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const tanH = tanV * camera.aspect;
      const limiting = Math.min(tanV, tanH);
      fitDist = (PLANET_R * 1.12) / Math.sin(Math.atan(limiting));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const clock = new THREE.Clock();
    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      try {
        const dt = Math.min(0.05, clock.getDelta());
        const t = clock.elapsedTime;
        // Visual spin is decoupled from simulation age (millions of years per
        // second would strobe): shorter rotation periods spin faster, capped.
        if (world.rotationHours > 0) {
          const spinRate = Math.min(0.45, Math.max(0.03, 26 / world.rotationHours));
          planetGroup.rotation.y = t * spinRate + 0.6;
        } else {
          planetGroup.rotation.y = 0.6; // fixed face to the star
        }
        planetGroup.rotation.z = 0.18;
        if (clouds) clouds.rotation.y += dt * 0.004;
        if (ocean) ocean.rotation.y -= dt * 0.0015;
        starMesh.rotation.y += dt * 0.01;
        moonGroups.forEach((mg, i) => {
          const speed = 0.05 / (i + 1);
          const ang = t * speed + i * 2.1;
          const dist = 20 + i * 6.5;
          mg.position.set(Math.cos(ang) * dist, Math.sin(ang * 0.7) * 3.5, Math.sin(ang) * dist);
          mg.rotation.y = t * 0.1;
        });
        const key = listKey(speciesRef.current);
        if (key !== lastSpeciesKey) { lastSpeciesKey = key; buildLife(); }
        const camDist = fitDist * zoomMul;
        camera.position.set(
          Math.sin(pol) * Math.sin(az) * camDist,
          Math.cos(pol) * camDist,
          Math.sin(pol) * Math.cos(az) * camDist,
        );
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
      } catch {
        /* keep the loop alive */
      }
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("wheel", onWheel);
      renderer.dispose();
      mount.removeChild(el);
      void disposed;
      void rng;
    };
    // Rebuild the whole scene when the world's physical parameters change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.id, world.seed, world.waterPct, world.atmosphere, world.tempC, world.starType, world.moons, world.rotationHours, editsKey]);

  return <div ref={mountRef} className="absolute inset-0" aria-label="Vista orbital do planeta" />;
}

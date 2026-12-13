// Route planner OUTSIDE the planet: the orbital globe, opened from the
// editor's Rota category. The line starts at the area where the
// species' specimens concentrate most (marked on the globe, with the
// specimen cloud around it) and the player places points on the
// planet — or draws a line across it with a finger — that the species
// will follow to the destination. A species can have up to 4 routes;
// each one is ida e volta (returns along the same line, drawn dashed
// above it) or só ida (settles at the destination, marked with an
// arrow). Drag orbits the globe in Girar/Pontos modes; in Desenhar
// mode dragging on the planet traces the line.

import { contentPoint, contentX, contentY } from "./rotation";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ArrowLeft, Eraser, Hand, MapPin, PencilLine, Plus, Rotate3d, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import {
ROUTE_COLORS, ROUTE_COLOR_CSS, ZONE_LABEL, biomeAt, biomeOverrideAt, climateZoneAt,
editedTerrainHeight, fbm3, iceCover, localTempAt, mulberry32, routeLinePoints,
routePointAngle, seaLevelFor, starDef,
type Genome, type MigrationRoute, type RoutePoint, type WorldData,
} from "./sim";

const PLANET_R = 10;
const MAX_ROUTES = 4;
const MAX_POINTS = 24;

type Tool = "girar" | "pontos" | "desenhar";

interface Props {
  world: WorldData;
  speciesName: string;
  habitat: Genome["habitat"];
  population: number | null; // specimens alive, when editing an existing species
  origin: RoutePoint;
  routes: MigrationRoute[];
  onChange: (routes: MigrationRoute[]) => void;
  onClose: () => void;
}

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

function labelSprite(text: string, bg: string, fg = "#04241f"): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 112;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(6, 14, 500, 84, 42);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.font = "bold 44px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 58, 480);
  const tex = new THREE.CanvasTexture(c);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sprite.scale.set(4.6, 1.0, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function numberSprite(n: number, colorCss: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = colorCss;
  ctx.beginPath(); ctx.arc(48, 48, 40, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = "#ffffff"; ctx.stroke();
  ctx.fillStyle = "#0b1120";
  ctx.font = "bold 48px system-ui, sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(String(n), 48, 51);
  const tex = new THREE.CanvasTexture(c);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sprite.scale.set(0.72, 0.72, 1);
  sprite.renderOrder = 21;
  return sprite;
}

export function RoutePlanner({ world, speciesName, habitat, population, origin, routes, onChange, onClose }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<Tool>("pontos");
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState("");
  const stateRef = useRef({ routes, active, tool, origin, habitat, onChange });
  stateRef.current = { routes, active, tool, origin, habitat, onChange };
  const zoomRef = useRef<(f: number) => void>(() => {});
  const rebuildRef = useRef<() => void>(() => {});
  const activeRoute = routes[Math.min(active, Math.max(0, routes.length - 1))];
  const sea = seaLevelFor(world.waterPct);

  const pointMediumWarning = (p: RoutePoint): string | null => {
    const h = editedTerrainHeight(p, world.seed, world.terrainEdits, world.terrainMap, sea);
    if (habitat === "water" && h >= sea) return "em terra firme — um nadador não passa aqui";
    return null;
  };

  // A swimmer's point dropped on dry land snaps to the nearest water,
  // so the line it has to swim never crosses a continent by accident.
  const snapToMedium = (dir: { x: number; y: number; z: number }): { x: number; y: number; z: number } => {
    if (habitat !== "water") return dir;
    if (editedTerrainHeight(dir, world.seed, world.terrainEdits, world.terrainMap, sea) < sea) return dir;
    const up = Math.abs(dir.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const t1 = new THREE.Vector3(dir.y * up.z - dir.z * up.y, dir.z * up.x - dir.x * up.z, dir.x * up.y - dir.y * up.x).normalize();
    const t2 = new THREE.Vector3().crossVectors(new THREE.Vector3(dir.x, dir.y, dir.z), t1);
    for (let ring = 1; ring <= 10; ring++) {
      const ang = ring * 0.045;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const cand = new THREE.Vector3(dir.x, dir.y, dir.z)
          .multiplyScalar(Math.cos(ang))
          .addScaledVector(t1, Math.sin(ang) * Math.cos(a))
          .addScaledVector(t2, Math.sin(ang) * Math.sin(a))
          .normalize();
        if (editedTerrainHeight(cand, world.seed, world.terrainEdits, world.terrainMap, sea) < sea) {
          return { x: cand.x, y: cand.y, z: cand.z };
        }
      }
    }
    return dir;
  };
  const snapRef = useRef(snapToMedium);
  snapRef.current = snapToMedium;

  const addPoint = (rawDir: { x: number; y: number; z: number }, fromDraw: boolean) => {
    const s = stateRef.current;
    const idx = Math.min(s.active, s.routes.length - 1);
    const route = s.routes[idx];
    if (!route) return;
    if (route.points.length >= MAX_POINTS) {
      setNotice(`A ${route.name} já tem ${MAX_POINTS} pontos — o máximo de uma rota.`);
      return;
    }
    const snapped = snapRef.current(rawDir);
    const point: RoutePoint = { ...snapped, zone: climateZoneAt(world, snapped) };
    const prev = route.points[route.points.length - 1] ?? s.origin;
    if (routePointAngle(prev, point) < (fromDraw ? 0.085 : 0.03)) return;
    const next = s.routes.map((r, i) => (i === idx ? { ...r, points: [...r.points, point] } : r));
    s.onChange(next);
    const warn = pointMediumWarning(point);
    setNotice(warn
      ? `Ponto ${route.points.length + 1} da ${route.name} ficou ${warn}.`
      : route.points.length === 0
        ? `Destino da ${route.name} marcado na ${ZONE_LABEL[point.zone].toLowerCase()}. Toque de novo para acrescentar pontos no caminho, ou desenhe a linha.`
        : `Ponto ${route.points.length + 1} da ${route.name}: ${ZONE_LABEL[point.zone].toLowerCase()}.`);
  };
  const addPointRef = useRef(addPoint);
  addPointRef.current = addPoint;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const star = starDef(world.starType);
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
    // Start outside the planet, looking straight at the concentration
    // area the routes depart from.
    let az = Math.atan2(origin.x, origin.z);
    let pol = Math.acos(Math.max(-1, Math.min(1, origin.y)));
    pol = Math.min(2.75, Math.max(0.35, pol));
    let zoomMul = 1.12;
    let fitDist = 30;
    zoomRef.current = (f) => { zoomMul = Math.min(2.6, Math.max(0.55, zoomMul * f)); };

    {
      const n = 1200;
      const pos = new Float32Array(n * 3);
      const srng = mulberry32(42);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3(srng() * 2 - 1, srng() * 2 - 1, srng() * 2 - 1).normalize().multiplyScalar(700 + srng() * 300);
        pos.set([v.x, v.y, v.z], i * 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      scene.add(new THREE.Points(geo, new THREE.PointsMaterial({
        size: 2.2, map: softDotTexture(), transparent: true, depthWrite: false, color: 0xcdd8ff, sizeAttenuation: false,
      })));
    }

    const sunLight = new THREE.DirectionalLight(star.glow, 3.0);
    sunLight.position.set(-95, 14, -30);
    scene.add(sunLight);
    scene.add(new THREE.AmbientLight(0x8899bb, 0.95));
    scene.add(new THREE.HemisphereLight(0xaabbdd, 0x141824, 0.55));

    // The planet itself, same biome colours as the orbital view.
    const planetGroup = new THREE.Group();
    scene.add(planetGroup);
    const pGeo = new THREE.SphereGeometry(PLANET_R, 100, 100);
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
      const biome = biomeOverrideAt(v, world.terrainEdits, world.terrainMap)
        ?? biomeAt(h, moisture, localTempAt(world, v), sea);
      col.setHex(biome.color);
      const ice = iceCover(localTempAt(world, v));
      if (ice > 0) col.lerp(new THREE.Color(h < sea ? 0xd9eef7 : 0xf2f6f8), Math.min(1, ice * 1.15));
      colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
    }
    pGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    pGeo.computeVertexNormals();
    const planet = new THREE.Mesh(pGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    planetGroup.add(planet);
    if (world.waterPct > 0) {
      const ice = iceCover(world.tempC);
      const ocean = new THREE.Mesh(
        new THREE.SphereGeometry(PLANET_R + 0.05, 64, 64),
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0x1a6fc4).lerp(new THREE.Color(0xd9eef7), ice),
          roughness: 0.25 + ice * 0.6, transparent: ice < 1, opacity: 0.78 + ice * 0.22,
        }),
      );
      planetGroup.add(ocean);
    }
    if (world.atmosphere !== "none") {
      const atmScale = world.atmosphere === "thin" ? 1.025 : world.atmosphere === "medium" ? 1.05 : 1.11;
      const atm = new THREE.Mesh(
        new THREE.SphereGeometry(PLANET_R * atmScale, 48, 48),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(star.glow).lerp(new THREE.Color(0x6fb7ff), 0.55),
          transparent: true, opacity: 0.16, side: THREE.BackSide, depthWrite: false,
        }),
      );
      planetGroup.add(atm);
    }

    // Markers + route lines, rebuilt whenever the routes change.
    let markerGroup = new THREE.Group();
    planetGroup.add(markerGroup);
    let originRing: THREE.Mesh | null = null;
    const disposeGroup = (group: THREE.Group) => {
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => { (m as THREE.MeshBasicMaterial).map?.dispose(); m.dispose(); });
        else if (mat) { (mat as THREE.MeshBasicMaterial).map?.dispose(); mat.dispose(); }
      });
    };
    const rebuildMarkers = () => {
      planetGroup.remove(markerGroup);
      disposeGroup(markerGroup);
      markerGroup = new THREE.Group();
      planetGroup.add(markerGroup);
      const s = stateRef.current;
      const o = new THREE.Vector3(s.origin.x, s.origin.y, s.origin.z);
      // The specimen cloud: where the exemplars actually concentrate,
      // densest at the origin and thinning out around it, only in the
      // medium the species lives in.
      {
        const rng = mulberry32(world.seed * 31 + 977);
        const up = Math.abs(o.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        const t1 = new THREE.Vector3().crossVectors(o, up).normalize();
        const t2 = new THREE.Vector3().crossVectors(o, t1);
        const pts: number[] = [];
        for (let i = 0; i < 260 && pts.length < 130 * 3; i++) {
          const ang = Math.abs(rng() + rng() - 1) * 0.34;
          const a = rng() * Math.PI * 2;
          const dir = o.clone().multiplyScalar(Math.cos(ang))
            .addScaledVector(t1, Math.sin(ang) * Math.cos(a))
            .addScaledVector(t2, Math.sin(ang) * Math.sin(a))
            .normalize();
          const h = editedTerrainHeight(dir, world.seed, world.terrainEdits, world.terrainMap, sea);
          if (s.habitat === "water" && h >= sea) continue;
          if (s.habitat === "land" && h <= sea) continue;
          const p = dir.multiplyScalar(PLANET_R * 1.045);
          pts.push(p.x, p.y, p.z);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
        const cloud = new THREE.Points(geo, new THREE.PointsMaterial({
          size: 7, map: softDotTexture(), transparent: true, opacity: 0.85,
          depthWrite: false, color: 0xfff3c4, sizeAttenuation: false,
        }));
        cloud.renderOrder = 5;
        markerGroup.add(cloud);
      }
      // Origin: pulsing ring + centre pin + label.
      originRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.055, 8, 40),
        new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.95, depthTest: false }),
      );
      originRing.position.copy(o).multiplyScalar(PLANET_R * 1.05);
      originRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), o);
      originRing.renderOrder = 15;
      markerGroup.add(originRing);
      const pin = new THREE.Mesh(
        new THREE.SphereGeometry(0.17, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }),
      );
      pin.position.copy(o).multiplyScalar(PLANET_R * 1.06);
      pin.renderOrder = 16;
      markerGroup.add(pin);
      const label = labelSprite("Maior concentração", "#fff3c4", "#3a2c05");
      label.position.copy(o).multiplyScalar(PLANET_R * 1.22);
      markerGroup.add(label);

      s.routes.forEach((route, ri) => {
        if (route.points.length === 0) return;
        const color = ROUTE_COLORS[ri % ROUTE_COLORS.length]!;
        const isActive = ri === Math.min(s.active, s.routes.length - 1);
        const linePts = routeLinePoints(s.origin, route)
          .map((p) => new THREE.Vector3(p.x, p.y, p.z).multiplyScalar(PLANET_R * 1.045));
        const curve = new THREE.CatmullRomCurve3(linePts);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, Math.max(32, linePts.length * 2), isActive ? 0.06 : 0.045, 6),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: isActive ? 1 : 0.55, depthTest: false }),
        );
        tube.renderOrder = 10;
        markerGroup.add(tube);
        if (route.roundTrip) {
          // The way back: dashed line floating just above the way out.
          const backPts = routeLinePoints(s.origin, route).reverse()
            .map((p) => new THREE.Vector3(p.x, p.y, p.z).multiplyScalar(PLANET_R * 1.085));
          const backGeo = new THREE.BufferGeometry().setFromPoints(backPts);
          const back = new THREE.Line(backGeo, new THREE.LineDashedMaterial({
            color: 0xffffff, dashSize: 0.32, gapSize: 0.22,
            transparent: true, opacity: isActive ? 0.9 : 0.45, depthTest: false,
          }));
          back.computeLineDistances();
          back.renderOrder = 11;
          markerGroup.add(back);
        }
        route.points.forEach((p, pi) => {
          const dir = new THREE.Vector3(p.x, p.y, p.z);
          const isDest = pi === route.points.length - 1;
          const ball = new THREE.Mesh(
            new THREE.SphereGeometry(isDest ? 0.2 : 0.13, 16, 16),
            new THREE.MeshBasicMaterial({ color, depthTest: false }),
          );
          ball.position.copy(dir).multiplyScalar(PLANET_R * 1.05);
          ball.renderOrder = 14;
          markerGroup.add(ball);
          const num = numberSprite(pi + 1, ROUTE_COLOR_CSS[ri % ROUTE_COLOR_CSS.length]!);
          num.position.copy(dir).multiplyScalar(PLANET_R * 1.13);
          markerGroup.add(num);
          if (isDest && !route.roundTrip) {
            // Só ida: an arrowhead at the destination, pointing along
            // the last leg — it goes and stays there.
            const prev = pi > 0 ? route.points[pi - 1]! : s.origin;
            const tangent = dir.clone()
              .addScaledVector(new THREE.Vector3(prev.x, prev.y, prev.z), -dir.dot(new THREE.Vector3(prev.x, prev.y, prev.z)))
              .normalize();
            const cone = new THREE.Mesh(
              new THREE.ConeGeometry(0.24, 0.62, 12),
              new THREE.MeshBasicMaterial({ color, depthTest: false }),
            );
            cone.position.copy(dir).multiplyScalar(PLANET_R * 1.07).addScaledVector(tangent, 0.3);
            cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
            cone.renderOrder = 14;
            markerGroup.add(cone);
          }
          if (isDest) {
            const destLabel = labelSprite(
              route.roundTrip ? `${route.name} · destino` : `${route.name} · fica aqui`,
              ROUTE_COLOR_CSS[ri % ROUTE_COLOR_CSS.length]!,
            );
            destLabel.scale.set(3.9, 0.85, 1);
            destLabel.position.copy(dir).multiplyScalar(PLANET_R * 1.24);
            markerGroup.add(destLabel);
          }
        });
      });
    };
    rebuildMarkers();
    rebuildRef.current = rebuildMarkers;

    // Interaction: orbit / tap-to-place / draw, pinch + wheel zoom.
    const raycaster = new THREE.Raycaster();
    const el = renderer.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let mode: "none" | "orbit" | "draw" | "pinch" = "none";
    let downX = 0, downY = 0, lastX = 0, lastY = 0, pinchDist = 0;
    const pickPlanet = (clientX: number, clientY: number): { x: number; y: number; z: number } | null => {
      const rect = el.getBoundingClientRect();
      const pt = contentPoint(clientX, clientY, rect);
      const pointer = new THREE.Vector2((pt.x / pt.w) * 2 - 1, -(pt.y / pt.h) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObject(planet, false)[0];
      if (!hit) return null;
      const local = planetGroup.worldToLocal(hit.point.clone()).normalize();
      return { x: local.x, y: local.y, z: local.z };
    };
    const onDown = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: contentX(e), y: contentY(e) });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        mode = "pinch";
        return;
      }
      downX = lastX = contentX(e);
      downY = lastY = contentY(e);
      const s = stateRef.current;
      if (s.tool === "desenhar") {
        const dir = pickPlanet(e.clientX, e.clientY);
        if (dir) {
          mode = "draw";
          addPointRef.current(dir, true);
          return;
        }
      }
      mode = "orbit";
    };
    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: contentX(e), y: contentY(e) });
      if (mode === "pinch" && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinchDist > 0) zoomMul = Math.min(2.6, Math.max(0.55, zoomMul * (pinchDist / Math.max(1, dist))));
        pinchDist = dist;
        return;
      }
      if (mode === "draw") {
        const dir = pickPlanet(e.clientX, e.clientY);
        if (dir) addPointRef.current(dir, true);
        return;
      }
      if (mode === "orbit") {
        const dx = contentX(e) - lastX, dy = contentY(e) - lastY;
        az -= dx * 0.005;
        pol = Math.min(2.9, Math.max(0.2, pol - dy * 0.005));
        lastX = contentX(e); lastY = contentY(e);
      }
    };
    const onUp = (e: PointerEvent) => {
      const wasMode = mode;
      pointers.delete(e.pointerId);
      if (pointers.size === 0) mode = "none";
      const s = stateRef.current;
      // A tap in Pontos mode drops a point where the finger landed.
      if (wasMode === "orbit" && s.tool === "pontos"
        && Math.hypot(contentX(e) - downX, contentY(e) - downY) <= 7) {
        const dir = pickPlanet(e.clientX, e.clientY);
        if (dir) addPointRef.current(dir, false);
        else setNotice("Toque no planeta para colocar o ponto — arraste para girar o globo.");
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomMul = Math.min(2.6, Math.max(0.55, zoomMul + e.deltaY * 0.0012));
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("wheel", onWheel, { passive: false });

    const resize = () => {
      const w = mount.clientWidth || 1, h = mount.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const limiting = Math.min(tanV, tanV * camera.aspect);
      fitDist = (PLANET_R * 1.18) / Math.sin(Math.atan(limiting));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const clock = new THREE.Clock();
    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      try {
        const t = clock.elapsedTime;
        if (originRing) {
          const pulse = 1 + Math.sin(t * 2.6) * 0.16;
          originRing.scale.setScalar(pulse);
        }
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
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("wheel", onWheel);
      disposeGroup(markerGroup);
      renderer.dispose();
      mount.removeChild(el);
    };
    // The globe is built once per opening; markers rebuild on route edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.id]);

  useEffect(() => { rebuildRef.current(); }, [routes, active, origin]);

  const patchActive = (patch: Partial<MigrationRoute>) => {
    if (!activeRoute) return;
    onChange(routes.map((r, i) => (i === Math.min(active, routes.length - 1) ? { ...r, ...patch } : r)));
  };
  const newRoute = () => {
    if (routes.length >= MAX_ROUTES) {
      setNotice(`No máximo ${MAX_ROUTES} rotas por espécie.`);
      return;
    }
    const n = routes.length + 1;
    onChange([...routes, { id: `rota-${Date.now() % 100000}`, name: `Rota ${n}`, roundTrip: true, points: [] }]);
    setActive(routes.length);
    setNotice(`Rota ${n} criada — toque no planeta para marcar o destino dela.`);
  };
  const deleteRoute = () => {
    if (!activeRoute) return;
    const next = routes.filter((_, i) => i !== Math.min(active, routes.length - 1));
    onChange(next);
    setActive(Math.max(0, Math.min(active, next.length - 1)));
    setNotice(`${activeRoute.name} apagada.`);
  };

  const toolHint = tool === "pontos"
    ? "Toque no planeta para colocar pontos — o último é o destino. Arraste para girar o globo e alcançar o outro lado."
    : tool === "desenhar"
      ? "Arraste o dedo sobre o planeta desenhando a linha que a espécie vai seguir. Fora do planeta, o arrasto gira o globo."
      : "Arraste para girar o globo. Depois escolha Pontos ou Desenhar para marcar a rota.";

  return (
    <div className="absolute inset-0 z-50 flex flex-col bg-[#02030a] text-[#e8edf7]" role="dialog" aria-label="Programar rota de migração fora do planeta">
      <div className="flex items-center gap-2 px-3 pb-2 pt-[max(0.6rem,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Voltar ao editor da espécie"
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#16213a] px-3.5 text-sm font-medium">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">Fora do planeta</p>
          <p className="truncate text-xs text-[#8fa3c8]">
            {speciesName ? `${speciesName} · ` : ""}maior concentração: {ZONE_LABEL[origin.zone].toLowerCase()}
            {population != null && population > 0 ? ` · ${population.toLocaleString("pt-BR")} exemplares` : ""}
          </p>
        </div>
        <button type="button" onClick={() => zoomRef.current(0.82)} aria-label="Aproximar do planeta"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#16213a]">
          <ZoomIn className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" onClick={() => zoomRef.current(1.22)} aria-label="Afastar do planeta"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#16213a]">
          <ZoomOut className="h-5 w-5" aria-hidden />
        </button>
      </div>

      <div className="relative min-h-[240px] flex-1">
        <div ref={mountRef} className="absolute inset-0" aria-label="Globo do planeta para desenhar a rota de migração" />
        <p className="pointer-events-none absolute left-3 top-2 max-w-[78%] rounded-xl bg-[#0b1120cc] px-3 py-2 text-xs leading-relaxed text-[#c6d2ea] backdrop-blur">
          {toolHint}
        </p>
      </div>

      <div className="max-h-[48%] shrink-0 overflow-y-auto bg-[#0b1120] px-3 pb-safe pt-2.5">
        <div className="mb-2 grid grid-cols-3 gap-1.5" role="group" aria-label="Ferramenta da rota">
          {([
            ["girar", "Girar globo", <Rotate3d key="g" className="h-4 w-4" aria-hidden />],
            ["pontos", "Pontos", <MapPin key="p" className="h-4 w-4" aria-hidden />],
            ["desenhar", "Desenhar linha", <PencilLine key="d" className="h-4 w-4" aria-hidden />],
          ] as [Tool, string, React.ReactNode][]).map(([id, label, icon]) => (
            <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm ${tool === id ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
              {icon}{label}
            </button>
          ))}
        </div>

        <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Rotas da espécie">
          {routes.map((r, i) => (
            <button key={r.id} type="button" aria-pressed={i === Math.min(active, routes.length - 1)}
              onClick={() => setActive(i)}
              aria-label={`Editar ${r.name}: ${r.points.length} pontos, ${r.roundTrip ? "ida e volta" : "só ida"}`}
              className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-sm ${i === Math.min(active, routes.length - 1) ? "bg-[#e8edf7] font-semibold text-[#0b1120]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
              <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: ROUTE_COLOR_CSS[i % ROUTE_COLOR_CSS.length] }} />
              {r.name} · {r.points.length} {r.points.length === 1 ? "ponto" : "pontos"}
            </button>
          ))}
          <button type="button" onClick={newRoute} disabled={routes.length >= MAX_ROUTES}
            aria-label="Criar outra rota para esta espécie"
            className="flex items-center gap-1 rounded-full bg-[#16213a] px-3 py-2 text-sm font-medium text-[#2dd4bf] disabled:opacity-35">
            <Plus className="h-4 w-4" aria-hidden /> Outra rota
          </button>
        </div>

        {activeRoute ? (
          <>
            <div className="mb-2 flex items-center gap-1.5">
              <label className="sr-only" htmlFor="route-name">Nome da rota</label>
              <input id="route-name" value={activeRoute.name} maxLength={30}
                onChange={(e) => patchActive({ name: e.target.value })}
                className="min-w-0 flex-1 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm font-medium outline-none" />
              <div className="grid shrink-0 grid-cols-2 gap-1.5" role="group" aria-label="Ida e volta ou só ida">
                <button type="button" aria-pressed={activeRoute.roundTrip}
                  onClick={() => patchActive({ roundTrip: true })}
                  className={`rounded-xl px-2.5 py-2.5 text-xs ${activeRoute.roundTrip ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
                  Ida e volta
                </button>
                <button type="button" aria-pressed={!activeRoute.roundTrip}
                  onClick={() => patchActive({ roundTrip: false })}
                  className={`rounded-xl px-2.5 py-2.5 text-xs ${!activeRoute.roundTrip ? "bg-[#2dd4bf] font-semibold text-[#04241f]" : "bg-[#16213a] text-[#c6d2ea]"}`}>
                  Só ida
                </button>
              </div>
            </div>
            <p className="mb-2 text-xs leading-relaxed text-[#8fa3c8]">
              {activeRoute.roundTrip
                ? "Ida e volta: sai da maior concentração, segue a linha até o destino, fica um tempo e volta pelo mesmo caminho (linha tracejada)."
                : "Só ida: sai da maior concentração, segue a linha e fica morando no destino."}
              {routes.length > 1 ? " Com mais de uma rota, grupos diferentes da espécie seguem rotas diferentes." : ""}
            </p>
            {activeRoute.points.length > 0 ? (
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-[#fff3c4] px-2.5 py-1.5 text-xs font-semibold text-[#3a2c05]">
                  Saída: maior concentração
                </span>
                {activeRoute.points.map((p, i) => (
                  <span key={`${p.x}-${p.y}-${i}`} className="flex items-center gap-1">
                    <span aria-hidden className="text-[#8fa3c8]">→</span>
                    <button type="button"
                      aria-label={`Tirar o ponto ${i + 1} da ${activeRoute.name} (${ZONE_LABEL[p.zone].toLowerCase()}${i === activeRoute.points.length - 1 ? ", destino" : ""})`}
                      onClick={() => patchActive({ points: activeRoute.points.filter((_, j) => j !== i) })}
                      className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-[#0b1120]"
                      style={{ background: ROUTE_COLOR_CSS[Math.min(active, routes.length - 1) % ROUTE_COLOR_CSS.length] }}>
                      {i + 1}. {ZONE_LABEL[p.zone].replace("Zona ", "")}{i === activeRoute.points.length - 1 ? " (destino)" : ""} ×
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="mb-2 flex items-center gap-2 rounded-xl bg-[#16213a] px-3 py-2.5 text-sm text-[#c6d2ea]">
                <Hand className="h-4 w-4 shrink-0 text-[#2dd4bf]" aria-hidden />
                Nenhum ponto ainda: toque no planeta onde a {activeRoute.name} deve chegar.
              </p>
            )}
            <div className="mb-2 grid grid-cols-3 gap-1.5">
              <button type="button" disabled={activeRoute.points.length === 0}
                onClick={() => patchActive({ points: activeRoute.points.slice(0, -1) })}
                aria-label={`Desfazer o último ponto da ${activeRoute.name}`}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#16213a] px-2 py-2.5 text-xs font-medium disabled:opacity-35">
                <Undo2 className="h-4 w-4" aria-hidden /> Desfazer ponto
              </button>
              <button type="button" disabled={activeRoute.points.length === 0}
                onClick={() => patchActive({ points: [] })}
                aria-label={`Limpar os pontos da ${activeRoute.name}`}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#16213a] px-2 py-2.5 text-xs font-medium disabled:opacity-35">
                <Eraser className="h-4 w-4" aria-hidden /> Limpar linha
              </button>
              <button type="button" onClick={deleteRoute}
                aria-label={`Apagar a ${activeRoute.name} inteira`}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#3a1620] px-2 py-2.5 text-xs font-medium text-[#ffb3ba]">
                <Trash2 className="h-4 w-4" aria-hidden /> Apagar rota
              </button>
            </div>
          </>
        ) : (
          <button type="button" onClick={newRoute}
            className="mb-2 w-full rounded-xl bg-[#2dd4bf] px-3 py-3 font-semibold text-[#04241f]">
            Criar a primeira rota
          </button>
        )}
        {notice && <p role="status" className="mb-2 text-xs leading-relaxed text-[#a9bcdf]">{notice}</p>}
        <button type="button" onClick={onClose}
          className="mb-2 w-full rounded-xl bg-[#ffb454] px-4 py-3 font-semibold text-[#1a1206]">
          Pronto — voltar ao editor
        </button>
      </div>
    </div>
  );
}

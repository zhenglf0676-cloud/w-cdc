import * as THREE from "three";
import type { CustomCoords } from "./map-scene";
import { toGeographic, type Point } from "@/lib/groundwater/geometry";
import { rgb, type Simulation } from "@/lib/groundwater/model";
interface GeoMap {
  customCoords?: CustomCoords;
  getAltitude?: (p: Point) => number;
  on: (event: string, callback: () => void) => void;
  off?: (event: string, callback: () => void) => void;
}
// An independent transparent WebGL2 canvas avoids sharing incompatible GL contexts with the map.
// The camera and all horizontal coordinates come from AMap, so this is a geographic x-ray view.
export function attachVolume(
  host: HTMLElement,
  map: GeoMap,
  result: Simulation,
  cut: number,
  visible: boolean[],
  onPick?: (id: number) => void,
) {
  const coords = map.customCoords;
  if (!coords) throw new Error("当前地图没有三维坐标接口。");
  const s = result.scenario,
    origin: Point = [s.longitude, s.latitude];
  coords.setCenter(origin);
  const base = map.getAltitude?.(toGeographic([s.source.x, s.source.y], s));
  if (base === undefined || !Number.isFinite(base))
    throw new Error("地形高度尚未就绪。");
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0, 0);
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera();
  const geo = new THREE.BoxGeometry(1, 1, 1),
    material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
  const mesh = new THREE.InstancedMesh(geo, material, result.cells.length),
    ids: number[] = [];
  scene.add(mesh);
  const corners = coords.lngLatsToCoords(
      [
        [0, 0],
        [s.length, s.width],
      ].map((p) => toGeographic(p as Point, s)),
    ),
    cellWidth = Math.abs(corners[1][0] - corners[0][0]) / result.nx,
    cellHeight = Math.abs(corners[1][1] - corners[0][1]) / result.ny;
  const centers = coords.lngLatsToCoords(
      result.cells.map((c) => toGeographic([c.x, c.y], s)),
    ),
    values = result.frames[0].concentration,
    obj = new THREE.Object3D();
  result.cells.forEach((c, id) => {
    if (
      !visible[c.layer] ||
      c.y > (s.width * cut) / 100 ||
      values[id] <= result.max * 0.005
    )
      return;
    const n = ids.length;
    ids.push(id);
    obj.position.set(centers[id][0], centers[id][1], base - c.depth);
    obj.scale.set(cellWidth * 0.99, cellHeight * 0.99, c.dz * 0.99);
    obj.updateMatrix();
    mesh.setMatrixAt(n, obj.matrix);
    const color = rgb(values[id], result.max);
    mesh.setColorAt(n, new THREE.Color(`rgb(${color.join(",")})`));
  });
  mesh.count = ids.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  let top = base;
  const layerColors = [0x2dd4bf, 0xfbbf24, 0x60a5fa];
  s.layers.forEach((l, i) => {
    const g = new THREE.BoxGeometry(
        Math.abs(corners[1][0] - corners[0][0]),
        Math.abs(corners[1][1] - corners[0][1]),
        l.thickness,
      ),
      lines = new THREE.LineSegments(
        new THREE.EdgesGeometry(g),
        new THREE.LineBasicMaterial({
          color: layerColors[i],
          transparent: true,
          opacity: 0.8,
        }),
      );
    g.dispose();
    lines.position.set(
      (corners[0][0] + corners[1][0]) / 2,
      (corners[0][1] + corners[1][1]) / 2,
      top - l.thickness / 2,
    );
    lines.visible = visible[i];
    scene.add(lines);
    top -= l.thickness;
  });
  const render = () => {
    coords.setCenter(origin);
    const p = coords.getCameraParams();
    camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
    camera.near = Math.max(0.01, p.near);
    camera.far = Math.max(p.far, p.near + 10000);
    camera.fov = p.fov;
    camera.up.set(...p.up);
    camera.position.set(...p.position);
    camera.lookAt(...p.lookAt);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  };
  const resize = () => {
    renderer.setSize(host.clientWidth, host.clientHeight);
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  const events = [
    "mapmove",
    "zoomchange",
    "rotatechange",
    "pitchchange",
    "complete",
    "moveend",
  ];
  events.forEach((e) => map.on(e, render));
  const target = host.parentElement,
    ray = new THREE.Raycaster();
  let start = [0, 0];
  const down = (e: PointerEvent) => {
    start = [e.clientX, e.clientY];
  };
  const pick = (e: PointerEvent) => {
    if (
      !onPick ||
      e.button !== 0 ||
      Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4
    )
      return;
    const r = host.getBoundingClientRect();
    ray.setFromCamera(
      new THREE.Vector2(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        (-(e.clientY - r.top) / r.height) * 2 + 1,
      ),
      camera,
    );
    const hit = ray.intersectObject(mesh)[0];
    if (hit?.instanceId !== undefined) onPick(ids[hit.instanceId]);
  };
  target?.addEventListener("pointerdown", down);
  target?.addEventListener("pointerup", pick);
  resize();
  return () => {
    observer.disconnect();
    events.forEach((e) => map.off?.(e, render));
    target?.removeEventListener("pointerdown", down);
    target?.removeEventListener("pointerup", pick);
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
        o.geometry.dispose();
        const materials = Array.isArray(o.material) ? o.material : [o.material];
        materials.forEach((m) => m.dispose());
      }
    });
    renderer.dispose();
    renderer.domElement.remove();
  };
}

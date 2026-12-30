import * as THREE from "three";
import { layerVectors } from "@/lib/groundwater/flow";
import type { CustomCoords, SceneProps } from "./map-scene";
import { toGeographic, type Point } from "@/lib/groundwater/geometry";
import { rgb } from "@/lib/groundwater/model";
import {
  concentrationFraction,
  displayLayerTop,
  interpolatePlane,
  layerDepths,
  layerMean,
  soilColors,
} from "@/lib/groundwater/display";
interface GeoMap {
  customCoords?: CustomCoords;
  on: (event: string, callback: () => void) => void;
  off?: (event: string, callback: () => void) => void;
}
const vertexShader = `
precision highp float;
in vec3 position;
uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix;
uniform vec3 cameraPos;
out vec3 origin, direction;
void main() {
  origin = (inverse(modelMatrix) * vec4(cameraPos, 1.)).xyz;
  direction = position - origin;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;
const fragmentShader = `
precision highp float;
precision highp sampler3D;
in vec3 origin, direction;
uniform sampler3D concentration;
uniform float cut;
out vec4 color;
vec3 ramp(float t) {
  vec3 a=vec3(38.,104.,205.)/255., b=vec3(30.,188.,194.)/255.;
  vec3 c=vec3(148.,214.,110.)/255., d=vec3(255.,198.,73.)/255., e=vec3(230.,68.,58.)/255.;
  if(t<.25) return mix(a,b,t*4.);
  if(t<.5) return mix(b,c,(t-.25)*4.);
  if(t<.75) return mix(c,d,(t-.5)*4.);
  return mix(d,e,(t-.75)*4.);
}
void main() {
  vec3 ray=normalize(direction), inv=1./ray;
  vec3 nearT=min((vec3(-.5)-origin)*inv,(vec3(.5)-origin)*inv);
  vec3 farT=max((vec3(-.5)-origin)*inv,(vec3(.5)-origin)*inv);
  float entry=max(0.,max(nearT.x,max(nearT.y,nearT.z)));
  float exitT=min(farT.x,min(farT.y,farT.z));
  if(entry>=exitT) discard;
  float stepT=(exitT-entry)/64.;
  vec4 sum=vec4(0.);
  for(int i=0;i<64;i++) {
    vec3 p=origin+ray*(entry+(float(i)+.5)*stepT)+.5;
    if(p.y>cut) continue;
    float value=texture(concentration,p).r;
    if(value<.002) continue;
    float alpha=1.-exp(-sqrt(value)*stepT*5.);
    sum.rgb+=(1.-sum.a)*alpha*ramp(value);
    sum.a+=(1.-sum.a)*alpha;
    if(sum.a>.96) break;
  }
  if(sum.a<.005) discard;
  color=vec4(sum.rgb/max(sum.a,.00001),sum.a);
}`;

// Independent WebGL2 canvas shares AMap's geographic coordinates and camera, not its GL context.
export function attachGroundwaterScene(
  host: HTMLElement,
  map: GeoMap,
  initial: SceneProps,
) {
  const coords = map.customCoords;
  if (!coords) throw new Error("地图三维坐标尚未就绪");
  let state = initial,
    animation = 0,
    disposed = false;
  const d = initial.domain,
    origin: Point = [d.longitude, d.latitude];
  coords.setCenter(origin);
  const corners = coords.lngLatsToCoords(
    [
      [0, 0],
      [d.length, d.width],
    ].map((p) => toGeographic(p as Point, d)),
  );
  const x0 = Math.min(corners[0][0], corners[1][0]),
    y0 = Math.min(corners[0][1], corners[1][1]);
  const xSign = Math.sign(corners[1][0] - corners[0][0]) || 1;
  const ySign = Math.sign(corners[1][1] - corners[0][1]) || 1;
  const width = Math.abs(corners[1][0] - corners[0][0]),
    height = Math.abs(corners[1][1] - corners[0][1]);
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0, 0);
  renderer.localClippingEnabled = true;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera();
  const depths = layerDepths(initial.strata),
    total = depths.at(-1)?.bottom ?? 0;
  const layers = depths.map((l, i) => {
    const group = new THREE.Group();
    scene.add(group);
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, Math.max(0.01, l.thickness)),
      new THREE.MeshBasicMaterial({
        color: soilColors[i],
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    box.position.set(x0 + width / 2, y0 + height / 2, -l.thickness / 2);
    group.add(box);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(box.geometry),
      new THREE.LineBasicMaterial({
        color: soilColors[i],
        transparent: true,
        opacity: 0.7,
      }),
    );
    edges.position.copy(box.position);
    group.add(edges);
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 192;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    plane.position.set(x0 + width / 2, y0 + height / 2, 0.08);
    group.add(plane);
    const volumeTexture = new THREE.Data3DTexture(new Uint8Array(1), 1, 1, 1);
    volumeTexture.format = THREE.RedFormat;
    volumeTexture.minFilter = THREE.LinearFilter;
    volumeTexture.magFilter = THREE.LinearFilter;
    volumeTexture.unpackAlignment = 1;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: {
        concentration: { value: volumeTexture },
        cameraPos: { value: new THREE.Vector3() },
        cut: { value: 1 },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    const volume = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    volume.position.copy(box.position);
    volume.scale.set(
      xSign * width,
      ySign * height,
      Math.max(0.01, l.thickness),
    );
    group.add(volume);
    const label = document.createElement("button");
    label.type = "button";
    label.className =
      "absolute pointer-events-auto rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 text-left text-xs text-white shadow-lg backdrop-blur";
    label.textContent = `${l.name} · ${l.top.toFixed(1)}—${l.bottom.toFixed(1)} m`;
    label.setAttribute("aria-label", `查看${l.name}`);
    label.addEventListener("click", () => state.onLayerSelect?.(i));
    host.appendChild(label);
    return {
      group,
      box,
      edges,
      plane,
      canvas,
      texture,
      volumeTexture,
      volume,
      material,
      label,
      target: 0,
      index: i,
    };
  });
  const labelPoint = new THREE.Vector3();
  const observationLabel = document.createElement("div");
  observationLabel.className =
    "absolute pointer-events-none rounded-full border-2 border-white bg-sky-600 px-2.5 py-1 text-xs font-bold text-white shadow-lg";
  observationLabel.textContent = "M1";
  observationLabel.setAttribute("aria-label", "虚拟观测点M1");
  observationLabel.style.display = "none";
  host.appendChild(observationLabel);
  // Project short local arrows through the same camera as the plume. Screen
  // spacing limits crowding without altering the numerical field.
  const arrows = document.createElement("canvas");
  arrows.className = "absolute inset-0 w-full h-full pointer-events-none";
  host.insertBefore(arrows, renderer.domElement.nextSibling);
  const ctx = arrows.getContext("2d");
  let flowPhase = 0,
    lastAnimation = performance.now(),
    lastPaint = 0;
  let vectors: Float32Array = new Float32Array();
  const projected = new THREE.Vector3();
  function drawVectors() {
    if (!ctx) return;
    const w = host.clientWidth,
      h = host.clientHeight,
      scale = renderer.getPixelRatio();
    if (
      arrows.width !== Math.round(w * scale) ||
      arrows.height !== Math.round(h * scale)
    ) {
      arrows.width = Math.round(w * scale);
      arrows.height = Math.round(h * scale);
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const r = state.result;
    if (!state.flow || !r || !vectors.length) return;
    const project = (u: number, v: number, z: number): Point => {
      projected
        .set(
          corners[0][0] + xSign * width * u,
          corners[0][1] + ySign * height * v,
          z,
        )
        .project(camera);
      return [((projected.x + 1) * w) / 2, ((1 - projected.y) * h) / 2];
    };
    const step = [12, 21, 34][state.density ?? 1];
    const occupied = new Set<string>();
    const size = r.nx * r.ny;
    let peak = 0,
      verticalPeak = 0;
    for (let a = 0; a < vectors.length; a += 3) {
      peak = Math.max(peak, Math.hypot(vectors[a], vectors[a + 1]));
      verticalPeak = Math.max(verticalPeak, Math.abs(vectors[a + 2]));
    }
    function glyph(
      c: CanvasRenderingContext2D,
      p: Point,
      end: Point,
      ratio: number,
      vertical = false,
    ) {
      if (ratio < 0.002 || !Number.isFinite(ratio)) return;
      const [x, y] = p;
      if (
        x < 0 ||
        x > w ||
        y < 0 ||
        y > h ||
        Math.hypot(end[0] - x, end[1] - y) < 0.01
      )
        return;
      const key = Math.floor(x / step) + ":" + Math.floor(y / step);
      if (occupied.has(key)) return;
      occupied.add(key);
      const strength = Math.pow(ratio, 0.35);
      const length = Math.min(28, step * 0.93) * (0.48 + 0.52 * strength);
      const phase = (flowPhase * (0.6 + 0.45 * strength)) % 1;
      c.save();
      c.translate(x, y);
      c.rotate(Math.atan2(end[1] - y, end[0] - x));
      c.translate(state.flowAnimate ? (phase - 0.5) * step * 0.34 : 0, 0);
      c.scale(length / 20, length / 20);
      c.beginPath();
      c.moveTo(-10, -1.7);
      c.lineTo(1, -1.7);
      c.lineTo(1, -5.2);
      c.lineTo(10, 0);
      c.lineTo(1, 5.2);
      c.lineTo(1, 1.7);
      c.lineTo(-10, 1.7);
      c.closePath();
      c.lineWidth = 1.35;
      c.lineJoin = "round";
      c.strokeStyle = "#12314a";
      c.fillStyle = vertical ? "#ffa52b" : "#ffffff";
      c.fill();
      c.stroke();
      c.restore();
    }
    for (const l of layers) {
      if (!l.group.visible) continue;
      const z = l.group.position.z;
      const below = layers[l.index + 1];
      for (let j = 0; j < r.ny; j++)
        for (let i = 0; i < r.nx; i++) {
          const u = (i + 0.5) / r.nx,
            v = (j + 0.5) / r.ny;
          if (v > state.cut / 100) continue;
          const a = (size * l.index + j * r.nx + i) * 3;
          const x = vectors[a],
            y = vectors[a + 1],
            down = vectors[a + 2],
            speed = Math.hypot(x, y);
          if (peak > 1e-12 && speed > 0.002 * peak) {
            glyph(
              ctx,
              project(u, v, z),
              project(u + x / speed / r.nx, v + y / speed / r.ny, z),
              speed / peak,
            );
          }
          if (
            state.mode === "volume" &&
            state.split &&
            below?.group.visible &&
            verticalPeak > 1e-12 &&
            Math.abs(down) > verticalPeak * 0.025 &&
            !(i % 4 || j % 4)
          ) {
            const top = z - depths[l.index].thickness,
              bottom = below.group.position.z;
            if (top > bottom)
              glyph(
                ctx,
                project(u, v, (top + bottom) / 2),
                project(u, v, down > 0 ? bottom : top),
                Math.abs(down) / verticalPeak,
                true,
              );
          }
        }
    }
  }

  function render() {
    if (disposed) return;
    coords!.setCenter(origin);
    const p = coords!.getCameraParams();
    camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
    camera.near = Math.max(0.01, p.near);
    camera.far = Math.max(p.far, 10000);
    camera.fov = p.fov;
    camera.up.set(...p.up);
    camera.position.set(...p.position);
    camera.lookAt(...p.lookAt);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    layers.forEach((l) => {
      l.material.uniforms.cameraPos.value.copy(camera.position);
      labelPoint
        .set(
          x0 + width,
          y0 + height / 2,
          l.group.position.z - depths[l.index].thickness / 2,
        )
        .project(camera);
      const show =
        state.mode === "volume" &&
        l.group.visible &&
        labelPoint.z < 1 &&
        labelPoint.z > -1 &&
        Math.abs(labelPoint.x) < 0.98 &&
        Math.abs(labelPoint.y) < 0.98;
      l.label.style.display = show ? "block" : "none";
      l.label.style.left = `${(labelPoint.x * 0.5 + 0.5) * host.clientWidth}px`;
      l.label.style.top = `${(-labelPoint.y * 0.5 + 0.5) * host.clientHeight}px`;
      l.label.style.transform = "translate(-100%, -50%)";
    });
    const observation = state.observation;
    let showObservation = false;
    if (observation && state.result) {
      const found = depths.findIndex((l) => observation.depth < l.bottom);
      const index = found < 0 ? depths.length - 1 : found;
      const l = layers[index];
      const xy = coords!.lngLatsToCoords([
        toGeographic([observation.x, observation.y], d),
      ])[0];
      const elevation =
        state.mode === "volume"
          ? l.group.position.z - (observation.depth - depths[index].top)
          : 0.2;
      labelPoint.set(xy[0], xy[1], elevation).project(camera);
      showObservation =
        labelPoint.z > -1 &&
        labelPoint.z < 1 &&
        Math.abs(labelPoint.x) < 0.98 &&
        Math.abs(labelPoint.y) < 0.98 &&
        (state.mode === "plan" ||
          (l.group.visible && observation.y <= (d.width * state.cut) / 100));
      observationLabel.style.left = `${(labelPoint.x * 0.5 + 0.5) * host.clientWidth}px`;
      observationLabel.style.top = `${(-labelPoint.y * 0.5 + 0.5) * host.clientHeight}px`;
      observationLabel.style.transform = "translate(-50%, -100%)";
      observationLabel.textContent = `M1 · ${Number(observation.depth.toFixed(2))} m`;
    }
    observationLabel.style.display = showObservation ? "block" : "none";
    drawVectors();
    renderer.render(scene, camera);
  }
  function animate(now: number) {
    animation = 0;
    const dt = Math.min(0.1, Math.max(0, (now - lastAnimation) / 1000));
    lastAnimation = now;
    if (state.flow && state.flowAnimate) flowPhase += dt;
    if (now - lastPaint < 33) {
      animation = requestAnimationFrame(animate);
      return;
    }
    lastPaint = now;
    let moving = false;
    layers.forEach((l) => {
      const diff = l.target - l.group.position.z;
      if (Math.abs(diff) > 0.01) {
        l.group.position.z += diff * 0.16;
        moving = true;
      } else l.group.position.z = l.target;
    });
    render();
    if (
      moving ||
      (state.result && state.flow && state.flowAnimate && vectors.length > 0)
    )
      animation = requestAnimationFrame(animate);
  }
  function update(next: SceneProps) {
    state = next;
    vectors =
      next.result && next.flow
        ? layerVectors(next.result, next.frame, !!next.waterVectors)
        : new Float32Array();
    const r = next.result,
      frame = next.frame,
      isVolume = next.mode === "volume",
      cut = next.cut / 100;
    layers.forEach((l, i) => {
      const active =
        (next.visible[i] ?? true) && (!next.solo || i === next.layer);
      l.group.visible = isVolume ? active : i === next.layer;
      l.box.visible = l.edges.visible = isVolume;
      l.box.material.opacity =
        (next.opacity / 100) * (i === next.layer ? 1 : 0.65);
      const target = isVolume
        ? displayLayerTop(
            total,
            depths[i].top,
            i,
            layers.length,
            next.split ? next.gap : 0,
          )
        : 0;
      if (!isVolume) l.group.position.z = target;
      l.target = target;
      l.box.scale.y = cut;
      l.edges.scale.y = cut;
      l.box.position.y = l.edges.position.y =
        corners[0][1] + (ySign * height * cut) / 2;
      l.plane.scale.set(xSign, ySign * cut, 1);
      l.plane.position.y = corners[0][1] + (ySign * height * cut) / 2;
      // Cropping retains original texture coordinates; it must not squeeze the plume.
      l.texture.repeat.y = cut;
      l.texture.offset.y = 0;
      l.material.uniforms.cut.value = cut;
      l.plane.visible = !!r;
      l.volume.visible = !!r && isVolume;
      if (r && l.group.visible) {
        const mean = layerMean(r, frame, i),
          ctx = l.canvas.getContext("2d");
        if (ctx) {
          const image = ctx.createImageData(l.canvas.width, l.canvas.height);
          for (let y = 0; y < l.canvas.height; y++)
            for (let x = 0; x < l.canvas.width; x++) {
              const value = interpolatePlane(
                  mean,
                  r.nx,
                  r.ny,
                  (x + 0.5) / l.canvas.width,
                  1 - (y + 0.5) / l.canvas.height,
                ),
                a = (y * l.canvas.width + x) * 4;
              const t = concentrationFraction(value, r.max, next.enhance),
                color = rgb(t, 1);
              image.data[a] = color[0];
              image.data[a + 1] = color[1];
              image.data[a + 2] = color[2];
              image.data[a + 3] = Math.round(
                210 * Math.min(1, Math.sqrt(Math.max(0, t)) * 3),
              );
            }
          ctx.putImageData(image, 0, 0);
          l.texture.needsUpdate = true;
        }
        if (isVolume) {
          const size = r.nx * r.ny,
            data = new Uint8Array(size * 3),
            values = r.frames[frame].concentration;
          for (let k = 0; k < 3; k++)
            for (let a = 0; a < size; a++)
              data[k * size + a] = Math.round(
                concentrationFraction(
                  values[(i * 3 + 2 - k) * size + a],
                  r.max,
                  next.enhance,
                ) * 255,
              );
          if (
            l.volumeTexture.image.width !== r.nx ||
            l.volumeTexture.image.height !== r.ny
          ) {
            l.volumeTexture.dispose();
            l.volumeTexture = new THREE.Data3DTexture(data, r.nx, r.ny, 3);
            l.volumeTexture.format = THREE.RedFormat;
            l.volumeTexture.minFilter = THREE.LinearFilter;
            l.volumeTexture.magFilter = THREE.LinearFilter;
            l.volumeTexture.unpackAlignment = 1;
            l.material.uniforms.concentration.value = l.volumeTexture;
          } else l.volumeTexture.image.data = data;
          l.volumeTexture.needsUpdate = true;
        }
      }
    });
    if (!animation) animation = requestAnimationFrame(animate);
  }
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
    "moveend",
    "resize",
  ];
  events.forEach((e) => map.on(e, render));
  const ray = new THREE.Raycaster();
  let start = [0, 0];
  const down = (e: PointerEvent) => {
    start = [e.clientX, e.clientY];
  };
  const pick = (e: PointerEvent) => {
    if (
      e.button !== 0 ||
      !state.result ||
      !state.canPick ||
      Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4 ||
      (e.target as HTMLElement).closest("button, a, input, select, textarea")
    )
      return;
    const rect = host.getBoundingClientRect();
    ray.setFromCamera(
      new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        (-(e.clientY - rect.top) / rect.height) * 2 + 1,
      ),
      camera,
    );
    const visible = layers.filter((l) => l.group.visible),
      hits = ray.intersectObjects(
        visible.map((l) => (state.mode === "volume" ? l.box : l.plane)),
      );
    const hit = hits[0];
    if (!hit) return;
    const l = visible.find(
      (l) => hit.object === (state.mode === "volume" ? l.box : l.plane),
    )!;
    const depth =
      state.mode === "volume"
        ? (l.group.position.z - hit.point.z) / depths[l.index].thickness
        : 0.5;
    state.onPick?.({
      x: Math.max(
        0,
        Math.min(
          d.length,
          ((hit.point.x - corners[0][0]) / (xSign * width)) * d.length,
        ),
      ),
      y: Math.max(
        0,
        Math.min(
          d.width,
          ((hit.point.y - corners[0][1]) / (ySign * height)) * d.width,
        ),
      ),
      depth:
        depths[l.index].top +
        Math.max(0, Math.min(1, depth)) * depths[l.index].thickness,
    });
  };
  // Capture before map plugins consume pointer events; selection never stops map navigation.
  host.parentElement?.addEventListener("pointerdown", down, true);
  host.parentElement?.addEventListener("pointerup", pick, true);
  update(initial);
  resize();
  return {
    update,
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(animation);
      observer.disconnect();
      events.forEach((e) => map.off?.(e, render));
      host.parentElement?.removeEventListener("pointerdown", down, true);
      host.parentElement?.removeEventListener("pointerup", pick, true);
      layers.forEach((l) => {
        l.texture.dispose();
        l.volumeTexture.dispose();
        l.label.remove();
      });
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
          o.geometry.dispose();
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          ms.forEach((m) => m.dispose());
        }
      });
      arrows.remove();
      observationLabel.remove();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

import * as THREE from "three";
import { layerFlowPaths } from "@/lib/groundwater/flow";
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
    const flowGroup = new THREE.Group();
    const paths: Array<{
      curve: THREE.CatmullRomCurve3;
      arrows: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>[];
      speed: number;
    }> = [];
    const clipPlane = new THREE.Plane(new THREE.Vector3(0, -ySign, 0), 0);
    const group = new THREE.Group();
    group.add(flowGroup);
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
      flowGroup,
      paths,
      clipPlane,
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
  let flowKey = "",
    flowPhase = 0,
    lastAnimation = performance.now(),
    lastPaint = 0,
    maxFlowSpeed = 1;
  function clearFlow() {
    layers.forEach((l) => {
      l.flowGroup.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
          o.geometry.dispose();
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          ms.forEach((m) => m.dispose());
        }
      });
      l.flowGroup.clear();
      l.paths.length = 0;
    });
  }
  function rebuildFlow() {
    const r = state.result;
    if (!r) return;
    const key = JSON.stringify(r.scenario);
    if (key === flowKey) return;
    flowKey = key;
    clearFlow();
    const data = layers.map((_, i) => layerFlowPaths(r, i));
    maxFlowSpeed = Math.max(1e-9, ...data.flat().map((p) => p.speed));
    data.forEach((paths, i) =>
      paths.forEach((p) => {
        const l = layers[i];
        const points = p.points.map(
          ([x, y]) =>
            new THREE.Vector3(
              corners[0][0] + (xSign * width * x) / d.length,
              corners[0][1] + (ySign * height * y) / d.width,
              0.65,
            ),
        );
        const curve = new THREE.CatmullRomCurve3(points);
        const trail = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({
            color: 0x147d9b,
            transparent: true,
            opacity: 0.38,
            depthWrite: false,
            depthTest: false,
            clippingPlanes: [l.clipPlane],
          }),
        );
        trail.renderOrder = 8;
        l.flowGroup.add(trail);
        const arrows = [0, 1].map(() => {
          const length = Math.min(width, height) * 0.035;
          const arrow = new THREE.Mesh(
            new THREE.ConeGeometry(length * 0.25, length, 8),
            new THREE.MeshBasicMaterial({
              color: 0x007b99,
              depthWrite: false,
              depthTest: false,
              clippingPlanes: [l.clipPlane],
            }),
          );
          arrow.renderOrder = 9;
          l.flowGroup.add(arrow);
          return arrow;
        });
        l.paths.push({ curve, arrows, speed: p.speed });
      }),
    );
  }
  const arrowUp = new THREE.Vector3(0, 1, 0);
  function moveArrows() {
    layers.forEach((l) => {
      if (!l.flowGroup.visible || !l.group.visible) return;
      l.paths.forEach((p, i) =>
        p.arrows.forEach((a, j) => {
          const phase =
            (flowPhase * 0.1 * (p.speed / maxFlowSpeed) + j * 0.5 + i * 0.11) %
            1;
          a.position.copy(p.curve.getPointAt(phase));
          a.quaternion.setFromUnitVectors(
            arrowUp,
            p.curve.getTangentAt(phase).normalize(),
          );
        }),
      );
    });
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
    moveArrows();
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
      (state.result &&
        state.flow &&
        state.flowAnimate &&
        layers.some((l) => l.group.visible && l.paths.length))
    )
      animation = requestAnimationFrame(animate);
  }
  function update(next: SceneProps) {
    state = next;
    rebuildFlow();
    const r = next.result,
      frame = next.frame,
      isVolume = next.mode === "volume",
      cut = next.cut / 100;
    layers.forEach((l, i) => {
      const active =
        (next.visible[i] ?? true) && (!next.solo || i === next.layer);
      l.group.visible = isVolume ? active : i === next.layer;
      l.flowGroup.visible = next.flow && !!r;
      l.clipPlane.constant = ySign * corners[0][1] + height * cut;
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
      observationLabel.remove();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

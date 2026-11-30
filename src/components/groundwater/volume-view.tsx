"use client";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { rgb, type Simulation } from "@/lib/groundwater/model";
export default function VolumeView({
  result,
  frame,
  cut,
  visible,
  onPick,
}: {
  result: Simulation;
  frame: number;
  cut: number;
  visible: boolean[];
  onPick: (id: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    [error, setError] = useState("");
  const current = useRef({ frame, cut, visible, onPick });
  const sceneData = useRef<{
    mesh: THREE.InstancedMesh;
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    ids: number[];
    layers: THREE.Mesh[];
    edges: THREE.LineSegments[];
    scaleZ: number;
  } | null>(null);
  useEffect(() => {
    current.current = { frame, cut, visible, onPick };
    const data = sceneData.current;
    if (!data) return;
    const values = result.frames[frame].concentration,
      obj = new THREE.Object3D(),
      color = new THREE.Color();
    let count = 0;
    result.cells.forEach((c, id) => {
      if (
        !visible[c.layer] ||
        c.y > (result.scenario.width * cut) / 100 ||
        values[id] <= result.max * 0.005
      )
        return;
      obj.position.set(
        c.x - result.scenario.length / 2,
        -c.depth * data.scaleZ,
        c.y - result.scenario.width / 2,
      );
      obj.scale.set(
        (result.scenario.length / result.nx) * 0.97,
        c.dz * data.scaleZ * 0.97,
        (result.scenario.width / result.ny) * 0.97,
      );
      obj.updateMatrix();
      data.mesh.setMatrixAt(count, obj.matrix);
      const col = rgb(values[id], result.max);
      color.setRGB(
        col[0] / 255,
        col[1] / 255,
        col[2] / 255,
        THREE.SRGBColorSpace,
      );
      data.mesh.setColorAt(count, color);
      data.ids[count] = id;
      count++;
    });
    data.mesh.count = count;
    data.mesh.instanceMatrix.needsUpdate = true;
    if (data.mesh.instanceColor) data.mesh.instanceColor.needsUpdate = true;
    data.mesh.computeBoundingSphere();
    data.layers.forEach((l, i) => {
      l.visible = visible[i];
      data.edges[i].visible = visible[i];
    });
    data.renderer.render(data.scene, data.camera);
  }, [result, frame, cut, visible, onPick]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError("当前设备无法启动 WebGL，请使用二维视图。");
      return;
    }
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0c2935");
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 10000),
      s = result.scenario,
      total = s.layers.reduce((n, l) => n + l.thickness, 0),
      scaleZ = Math.max(1, Math.min(5, (s.length / total) * 0.18));
    camera.position.set(s.length * 0.95, s.length * 0.75, s.length * 0.9);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, (-total * scaleZ) / 2, 0);
    controls.update();
    controls.minDistance = 20;
    controls.maxDistance = 4000;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x56788a, 2.5));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(100, 200, 100);
    scene.add(light);
    const geometry = new THREE.BoxGeometry(1, 1, 1),
      material = new THREE.MeshLambertMaterial(),
      mesh = new THREE.InstancedMesh(geometry, material, result.cells.length);
    mesh.count = 0;
    scene.add(mesh);
    const layers: THREE.Mesh[] = [],
      edges: THREE.LineSegments[] = [];
    let top = 0;
    s.layers.forEach((l, i) => {
      const geo = new THREE.BoxGeometry(
          s.length,
          l.thickness * scaleZ,
          s.width,
        ),
        mat = new THREE.MeshBasicMaterial({
          color: [0x79c8bd, 0xc7ae7e, 0x7a9ed0][i],
          transparent: true,
          opacity: 0.07,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
      const layer = new THREE.Mesh(geo, mat);
      layer.position.y = -(top + l.thickness / 2) * scaleZ;
      layer.visible = current.current.visible[i];
      scene.add(layer);
      layers.push(layer);
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({
          color: [0x79c8bd, 0xc7ae7e, 0x7a9ed0][i],
          transparent: true,
          opacity: 0.55,
        }),
      );
      edge.position.copy(layer.position);
      edge.visible = current.current.visible[i];
      scene.add(edge);
      edges.push(edge);
      top += l.thickness;
    });
    const source = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(s.length, s.width) * 0.012, 12, 8),
      new THREE.MeshBasicMaterial({ color: "#ffda8b" }),
    );
    source.position.set(
      s.source.x - s.length / 2,
      -s.source.depth * scaleZ,
      s.source.y - s.width / 2,
    );
    scene.add(source);
    if (s.source.footprint) {
      const points = s.source.footprint.map(
        ([x, y]) =>
          new THREE.Vector3(
            x - s.length / 2,
            -s.source.depth * scaleZ,
            y - s.width / 2,
          ),
      );
      scene.add(
        new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({ color: 0xfb923c }),
        ),
      );
      const shape = new THREE.Shape(
        s.source.footprint.map(([x, y]) => new THREE.Vector2(x, y)),
      );
      const plane = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshBasicMaterial({
          color: 0xfb923c,
          transparent: true,
          opacity: 0.2,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      plane.rotation.x = Math.PI / 2;
      plane.position.set(-s.length / 2, -s.source.depth * scaleZ, -s.width / 2);
      scene.add(plane);
    }
    const ids: number[] = [];
    sceneData.current = {
      renderer,
      scene,
      camera,
      mesh,
      ids,
      layers,
      edges,
      scaleZ,
    };
    // Draw the current frame after initialization (the update effect ran before the scene existed).
    const obj = new THREE.Object3D();
    result.cells.forEach((c, id) => {
      const value = result.frames[current.current.frame].concentration[id];
      if (
        value <= result.max * 0.005 ||
        !current.current.visible[c.layer] ||
        c.y > (s.width * current.current.cut) / 100
      )
        return;
      obj.position.set(
        c.x - s.length / 2,
        -c.depth * scaleZ,
        c.y - s.width / 2,
      );
      obj.scale.set(
        (s.length / result.nx) * 0.97,
        c.dz * scaleZ * 0.97,
        (s.width / result.ny) * 0.97,
      );
      obj.updateMatrix();
      const n = ids.length;
      ids.push(id);
      mesh.setMatrixAt(n, obj.matrix);
      const col = rgb(value, result.max);
      mesh.setColorAt(n, new THREE.Color(`rgb(${col.join(",")})`));
    });
    mesh.count = ids.length;
    const resize = () => {
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
      renderer.render(scene, camera);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const render = () => renderer.render(scene, camera);
    controls.addEventListener("change", render);
    const ray = new THREE.Raycaster();
    let start = [0, 0];
    const down = (e: PointerEvent) => {
      start = [e.clientX, e.clientY];
    };
    const pick = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 5) return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(
        new THREE.Vector2(
          ((e.clientX - r.left) / r.width) * 2 - 1,
          (-(e.clientY - r.top) / r.height) * 2 + 1,
        ),
        camera,
      );
      const hit = ray.intersectObject(mesh)[0];
      if (hit?.instanceId !== undefined)
        current.current.onPick(ids[hit.instanceId]);
    };
    renderer.domElement.addEventListener("pointerdown", down);
    renderer.domElement.addEventListener("pointerup", pick);
    resize();
    return () => {
      observer.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", down);
      renderer.domElement.removeEventListener("pointerup", pick);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => m.dispose());
        }
      });
      renderer.dispose();
      el.replaceChildren();
      sceneData.current = null;
    };
  }, [result]);
  return (
    <div className="relative h-[520px] rounded-2xl overflow-hidden bg-[#0c2935]">
      <div
        ref={host}
        className="h-full w-full"
        aria-label="三维地层与污染浓度网格，可拖动旋转、滚轮缩放"
      />
      <p className="absolute bottom-4 left-4 text-xs text-white/75">
        拖动旋转 · 滚轮缩放 · 点击污染网格查看浓度 · 垂向适度放大
      </p>
      {error && (
        <p role="alert" className="absolute top-4 left-4 text-white">
          {error}
        </p>
      )}
    </div>
  );
}

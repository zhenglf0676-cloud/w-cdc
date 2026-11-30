"use client";
import { useEffect, useRef, useState } from "react";
import { mapKey, mapSecurityCode } from "@/lib/groundwater/map-config";
import { rgb, type Simulation } from "@/lib/groundwater/model";
interface MapInstance {
  add: (o: unknown) => void;
  destroy: () => void;
  setLayers: (v: unknown[]) => void;
}
interface Overlay {
  reFresh: () => void;
}
interface AMapAPI {
  Map: new (el: HTMLElement, opts: unknown) => MapInstance;
  Bounds: new (a: number[], b: number[]) => unknown;
  CanvasLayer: new (opts: unknown) => Overlay;
  TileLayer: {
    new (): unknown;
    Satellite: new () => unknown;
    RoadNet: new () => unknown;
  };
  Marker: new (opts: unknown) => unknown;
}
export default function MapView({
  result,
  frame,
  layer,
  satellite,
}: {
  result: Simulation;
  frame: number;
  layer: number;
  satellite: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    map = useRef<MapInstance | null>(null),
    api = useRef<AMapAPI | null>(null),
    overlay = useRef<Overlay | null>(null),
    canvas = useRef<HTMLCanvasElement | null>(null),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const s = result.scenario,
      latStep = s.width / 111320,
      lngStep = s.length / (111320 * Math.cos((s.latitude * Math.PI) / 180));
    (async () => {
      try {
        if (!mapKey || !mapSecurityCode) {
          setError(
            "请配置现有高德 JS API Key 和安全密钥（NEXT_PUBLIC_AMAP_KEY、NEXT_PUBLIC_AMAP_SECURITY_CODE）。无需申请其他地图 API。",
          );
          return;
        }
        const loader = (await import("@amap/amap-jsapi-loader")).default;
        const win = window as Window & {
          _AMapSecurityConfig?: { securityJsCode: string };
        };
        win._AMapSecurityConfig = { securityJsCode: mapSecurityCode };
        const AMap = (await loader.load({
          key: mapKey,
          version: "2.0",
          plugins: [],
        })) as AMapAPI;
        if (cancelled || !ref.current) return;
        api.current = AMap;
        const m = new AMap.Map(ref.current, {
          center: [s.longitude, s.latitude],
          zoom: 16,
          viewMode: "2D",
        });
        map.current = m;
        const c = document.createElement("canvas");
        c.width = result.nx;
        c.height = result.ny;
        canvas.current = c;
        const bounds = new AMap.Bounds(
          [s.longitude - lngStep / 2, s.latitude - latStep / 2],
          [s.longitude + lngStep / 2, s.latitude + latStep / 2],
        );
        const o = new AMap.CanvasLayer({
          canvas: c,
          bounds,
          opacity: 0.75,
          zIndex: 30,
        });
        overlay.current = o;
        m.add(o);
        m.add(
          new AMap.Marker({
            position: [
              s.longitude + (s.source.x / s.length - 0.5) * lngStep,
              s.latitude + (s.source.y / s.width - 0.5) * latStep,
            ],
            title: "情景污染源",
          }),
        );
        setReady(true);
      } catch {
        if (!cancelled)
          setError(
            "高德地图加载失败。请检查网络、Key 和域名配置，可切换二维网格继续查看。",
          );
      }
    })();
    return () => {
      cancelled = true;
      map.current?.destroy();
      map.current = null;
      setReady(false);
    };
  }, [result]);
  useEffect(() => {
    if (!ready || !canvas.current) return;
    const c = canvas.current,
      ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    const values = result.frames[frame].concentration;
    for (let j = 0; j < result.ny; j++)
      for (let i = 0; i < result.nx; i++) {
        let mass = 0,
          pore = 0;
        for (let k = layer * 3; k < layer * 3 + 3; k++) {
          const a = (k * result.ny + j) * result.nx + i;
          mass += values[a] * result.cells[a].pore;
          pore += result.cells[a].pore;
        }
        const value = mass / pore;
        if (value > result.max * 0.001) {
          ctx.fillStyle = `rgb(${rgb(value, result.max).join(",")})`;
          ctx.fillRect(i, result.ny - 1 - j, 1, 1);
        }
      }
    overlay.current?.reFresh();
  }, [result, frame, layer, ready]);
  useEffect(() => {
    const A = api.current;
    if (!ready || !A) return;
    map.current?.setLayers(
      satellite
        ? [new A.TileLayer.Satellite(), new A.TileLayer.RoadNet()]
        : [new A.TileLayer()],
    );
    if (overlay.current) map.current?.add(overlay.current);
  }, [satellite, ready]);
  return (
    <div className="relative">
      <div
        ref={ref}
        className="h-[520px] rounded-2xl overflow-hidden bg-slate-100"
      />
      {error && (
        <p
          role="alert"
          className="absolute inset-x-4 top-4 rounded-xl bg-white p-4 text-sm text-red-700"
        >
          {error}
        </p>
      )}
      <p className="absolute bottom-3 left-3 rounded-lg bg-white/90 px-3 py-2 text-xs text-slate-700">
        范围中心采用高德坐标；模型距离以米计算，采用园区尺度局部近似定位。
      </p>
    </div>
  );
}

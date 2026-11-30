"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { mapKey, mapSecurityCode } from "@/lib/groundwater/map-config";
import { rgb, type Simulation } from "@/lib/groundwater/model";
import {
  toGeographic,
  type MapDomain,
  type Point,
} from "@/lib/groundwater/geometry";
interface LngLat {
  getLng: () => number;
  getLat: () => number;
}
interface MapInstance {
  add: (o: unknown) => void;
  remove: (o: unknown) => void;
  destroy: () => void;
  setLayers: (v: unknown[]) => void;
  setCenter: (p: Point) => void;
  on: (name: string, cb: (e: { lnglat: LngLat }) => void) => void;
}
interface Overlay {
  reFresh: () => void;
}
interface DrawObject {
  getPath: () => LngLat[];
}
interface MouseTool {
  close: (clear?: boolean) => void;
  polygon: (options: unknown) => void;
  rectangle: (options: unknown) => void;
  on: (name: string, cb: (e: { obj: DrawObject }) => void) => void;
}
interface AMapAPI {
  Map: new (el: HTMLElement, opts: unknown) => MapInstance;
  Bounds: new (a: Point, b: Point) => unknown;
  CanvasLayer: new (opts: unknown) => Overlay;
  TileLayer: {
    new (): unknown;
    Satellite: new () => unknown;
    RoadNet: new () => unknown;
  };
  Marker: new (opts: unknown) => {
    on: (name: string, cb: (e: { lnglat: LngLat }) => void) => void;
  };
  Polygon: new (opts: unknown) => unknown;
  MouseTool: new (map: MapInstance) => MouseTool;
}
type Tool = "navigate" | "point" | "polygon" | "rectangle";
interface Props {
  domain: MapDomain;
  point: Point | null;
  footprint?: Point[];
  result: Simulation | null;
  frame: number;
  layer: number;
  satellite: boolean;
  disabled: boolean;
  onSelect: (points: Point[]) => void;
}
export default function MapView(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    state = useRef(props),
    map = useRef<MapInstance | null>(null),
    api = useRef<AMapAPI | null>(null),
    mouse = useRef<MouseTool | null>(null),
    toolRef = useRef<Tool>("navigate"),
    geometry = useRef<unknown[]>([]),
    layerRef = useRef<Overlay | null>(null),
    [tool, setTool] = useState<Tool>("navigate"),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    state.current = props;
  }, [props]);
  useEffect(() => {
    let cancelled = false;
    let owned: MapInstance | null = null;
    (async () => {
      try {
        const loader = (await import("@amap/amap-jsapi-loader")).default;
        (
          window as Window & {
            _AMapSecurityConfig?: { securityJsCode: string };
          }
        )._AMapSecurityConfig = { securityJsCode: mapSecurityCode };
        const A = (await loader.load({
          key: mapKey,
          version: "2.0",
          plugins: ["AMap.MouseTool"],
        })) as AMapAPI;
        if (cancelled || !host.current) return;
        const d = state.current.domain,
          m = new A.Map(host.current, {
            center: [d.longitude, d.latitude],
            zoom: 16,
            viewMode: "2D",
          });
        owned = m;
        map.current = m;
        api.current = A;
        const mt = new A.MouseTool(m);
        mouse.current = mt;
        m.on("click", (e) => {
          if (toolRef.current === "point" && !state.current.disabled) {
            state.current.onSelect([[e.lnglat.getLng(), e.lnglat.getLat()]]);
            toolRef.current = "navigate";
            setTool("navigate");
          }
        });
        mt.on("draw", (e) => {
          const points = e.obj
            .getPath()
            .map((p) => [p.getLng(), p.getLat()] as Point);
          if (
            points.length > 3 &&
            points[0][0] === points[points.length - 1][0] &&
            points[0][1] === points[points.length - 1][1]
          )
            points.pop();
          mt.close(true);
          toolRef.current = "navigate";
          setTool("navigate");
          if (!state.current.disabled) state.current.onSelect(points);
        });
        setReady(true);
      } catch {
        if (!cancelled)
          setError(
            "高德地图加载失败，请检查网络或现有 Key 的域名设置。右侧仍可手动填写源位置。",
          );
      }
    })();
    return () => {
      cancelled = true;
      mouse.current?.close(true);
      owned?.destroy();
      map.current = null;
      api.current = null;
    };
  }, []);
  const d = props.domain;
  useEffect(() => {
    if (!ready || !map.current) return;
    map.current.setCenter([d.longitude, d.latitude]);
  }, [ready, d.longitude, d.latitude]);
  useEffect(() => {
    const A = api.current,
      m = map.current;
    if (!ready || !A || !m) return;
    for (const o of geometry.current) m.remove(o);
    geometry.current = [];
    const outline = new A.Polygon({
      path: [
        [0, 0],
        [d.length, 0],
        [d.length, d.width],
        [0, d.width],
      ].map((p) => toGeographic(p as Point, d)),
      strokeColor: "#0284c7",
      strokeStyle: "dashed",
      fillOpacity: 0,
      strokeWeight: 2,
      bubble: true,
      zIndex: 40,
    });
    m.add(outline);
    geometry.current.push(outline);
    if (
      props.footprint?.length &&
      props.footprint.every((p) => p.every(Number.isFinite))
    ) {
      const area = new A.Polygon({
        path: props.footprint.map((p) => toGeographic(p, d)),
        strokeColor: "#ea580c",
        fillColor: "#fb923c",
        fillOpacity: 0.3,
        strokeWeight: 2,
        bubble: true,
        zIndex: 70,
      });
      m.add(area);
      geometry.current.push(area);
    }
    if (props.point && props.point.every(Number.isFinite)) {
      const marker = new A.Marker({
        position: toGeographic(props.point, d),
        title: props.footprint ? "面源中心" : "释放点",
        draggable: !props.disabled && !props.footprint,
        zIndex: 80,
      });
      marker.on("dragend", (e) => {
        if (!state.current.disabled)
          state.current.onSelect([[e.lnglat.getLng(), e.lnglat.getLat()]]);
      });
      m.add(marker);
      geometry.current.push(marker);
    }
  }, [
    ready,
    d,
    d.longitude,
    d.latitude,
    d.length,
    d.width,
    props.point,
    props.footprint,
    props.disabled,
  ]);
  useEffect(() => {
    const A = api.current,
      m = map.current;
    if (!ready || !A || !m) return;
    if (layerRef.current) m.remove(layerRef.current);
    layerRef.current = null;
    const r = props.result;
    if (!r) return;
    const c = document.createElement("canvas");
    c.width = r.nx;
    c.height = r.ny;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const values = r.frames[props.frame].concentration;
    for (let j = 0; j < r.ny; j++)
      for (let i = 0; i < r.nx; i++) {
        let mass = 0,
          pore = 0;
        for (let k = props.layer * 3; k < props.layer * 3 + 3; k++) {
          const a = (k * r.ny + j) * r.nx + i;
          mass += values[a] * r.cells[a].pore;
          pore += r.cells[a].pore;
        }
        const value = mass / pore;
        if (value > r.max * 0.001) {
          ctx.fillStyle = `rgb(${rgb(value, r.max).join(",")})`;
          ctx.fillRect(i, r.ny - 1 - j, 1, 1);
        }
      }
    const domain = r.scenario,
      bounds = new A.Bounds(
        toGeographic([0, 0], domain),
        toGeographic([domain.length, domain.width], domain),
      );
    const o = new A.CanvasLayer({
      canvas: c,
      bounds,
      opacity: 0.75,
      zIndex: 30,
    });
    layerRef.current = o;
    m.add(o);
  }, [ready, props.result, props.frame, props.layer]);
  useEffect(() => {
    const A = api.current,
      m = map.current;
    if (!ready || !A || !m) return;
    m.setLayers(
      props.satellite
        ? [new A.TileLayer.Satellite(), new A.TileLayer.RoadNet()]
        : [new A.TileLayer()],
    );
    if (layerRef.current) m.add(layerRef.current);
  }, [ready, props.satellite]);
  useEffect(() => {
    if (props.disabled) {
      mouse.current?.close(true);
      toolRef.current = "navigate";
      setTool("navigate");
    }
  }, [props.disabled]);
  function selectTool(next: Tool) {
    mouse.current?.close(true);
    toolRef.current = next;
    setTool(next);
    const options = {
      strokeColor: "#ea580c",
      fillColor: "#fb923c",
      fillOpacity: 0.25,
    };
    if (next === "polygon") mouse.current?.polygon(options);
    if (next === "rectangle") mouse.current?.rectangle(options);
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["navigate", "浏览地图"],
            ["point", "点选释放源"],
            ["rectangle", "框选面源"],
            ["polygon", "绘制多边形面源"],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={tool === key ? "default" : "outline"}
            disabled={!ready || props.disabled}
            onClick={() => selectTool(key)}
          >
            {label}
          </Button>
        ))}
      </div>
      <p role="status" className="text-xs text-slate-500">
        {tool === "point"
          ? "单击地图选取释放点，也可拖动标记调整位置。"
          : tool === "polygon"
            ? "依次单击添加面源顶点，双击结束绘制。"
            : tool === "rectangle"
              ? "在地图上按住并拖动，框选整片释放区域。"
              : "蓝色虚线为模拟范围，橙色标记或区域为释放源；参数可在右侧修改。"}
      </p>
      <div className="relative">
        <div
          ref={host}
          className="h-[560px] rounded-2xl overflow-hidden bg-slate-100"
        />
        {error && (
          <p
            role="alert"
            className="absolute inset-x-4 top-4 rounded-xl bg-white p-4 text-sm text-red-700"
          >
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

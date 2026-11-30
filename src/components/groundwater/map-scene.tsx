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
  setPitch: (v: number) => void;
  off?: (name: string, cb: () => void) => void;
  setZoom: (v: number) => void;
  getAltitude?: (p: Point) => number;
  customCoords?: CustomCoords;
  on: (name: string, cb: (e: { lnglat: LngLat }) => void) => void;
}
export interface CustomCoords {
  setCenter: (p: Point) => void;
  lngLatsToCoords: (p: Point[]) => Point[];
  getCameraParams: () => {
    near: number;
    far: number;
    fov: number;
    up: [number, number, number];
    lookAt: [number, number, number];
    position: [number, number, number];
  };
}
interface Overlay {
  items: unknown[];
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
  PlaceSearch: new (options: unknown) => {
    search: (
      query: string,
      callback: (
        status: string,
        result: {
          poiList?: {
            pois?: Array<{ name: string; address: string; location: LngLat }>;
          };
        },
      ) => void,
    ) => void;
  };
}
type Tool = "navigate" | "point" | "polygon" | "rectangle";
export interface SceneProps {
  domain: MapDomain;
  point: Point | null;
  footprint?: Point[];
  result: Simulation | null;
  frame: number;
  layer: number;
  satellite: boolean;
  disabled: boolean;
  onSelect: (points: Point[]) => void;
  onPick?: (id: number) => void;
  mode?: "plan" | "volume";
  cut?: number;
  visible?: boolean[];
}
export default function MapScene(props: SceneProps) {
  const host = useRef<HTMLDivElement>(null),
    volumeHost = useRef<HTMLDivElement>(null),
    [heightVersion, setHeightVersion] = useState(0),
    state = useRef(props),
    map = useRef<MapInstance | null>(null),
    api = useRef<AMapAPI | null>(null),
    mouse = useRef<MouseTool | null>(null),
    toolRef = useRef<Tool>("navigate"),
    geometry = useRef<unknown[]>([]),
    layerRef = useRef<Overlay | null>(null),
    [tool, setTool] = useState<Tool>("navigate"),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [volumeError, setVolumeError] = useState("");
  const [query, setQuery] = useState(""),
    [places, setPlaces] = useState<
      Array<{ name: string; address: string; point: Point }>
    >([]);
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
          version: "2.1Beta",
          plugins: ["AMap.MouseTool", "AMap.PlaceSearch"],
        })) as AMapAPI;
        if (cancelled || !host.current) return;
        const d = state.current.domain,
          m = new A.Map(host.current, {
            center: [d.longitude, d.latitude],
            zoom: 17,
            zooms: [3, 20],
            viewMode: "3D",
            terrain: true,
            pitch: state.current.mode === "volume" ? 55 : 0,
            resizeEnable: true,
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
        const terrainReady = () => setHeightVersion((n) => n + 1);
        m.on("complete", terrainReady);
        m.on("moveend", terrainReady);
        m.on("zoomend", terrainReady);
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
    if (ready) map.current?.setPitch(props.mode === "volume" ? 55 : 0);
  }, [ready, props.mode]);
  useEffect(() => {
    if (
      !ready ||
      !volumeHost.current ||
      !map.current ||
      !props.result ||
      props.mode !== "volume"
    )
      return;
    let cancelled = false,
      dispose: (() => void) | undefined;
    import("./map-volume-layer")
      .then(({ attachVolume }) => {
        if (!cancelled && volumeHost.current && map.current) {
          dispose = attachVolume(
            volumeHost.current,
            map.current,
            props.result!,
            props.cut ?? 100,
            props.visible ?? [true, true, true],
            props.onPick,
          );
          setVolumeError("");
        }
      })
      .catch(() => {
        if (!cancelled)
          setVolumeError(
            "三维叠加暂不可用，请等待地形加载或移动地图重试，也可切回二维地图。",
          );
      });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [
    ready,
    props.mode,
    props.result,
    props.cut,
    props.visible,
    props.onPick,
    heightVersion,
  ]);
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
    if (layerRef.current) m.remove(layerRef.current.items);
    layerRef.current = null;
    const r = props.result;
    if (!r || props.mode === "volume") return;
    const values = r.frames[props.frame].concentration;
    const cells: unknown[] = [];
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
        if (value <= r.max * 0.001) continue;
        const dx = r.scenario.length / r.nx,
          dy = r.scenario.width / r.ny;
        const cell = new A.Polygon({
          path: [
            [i * dx, j * dy],
            [(i + 1) * dx, j * dy],
            [(i + 1) * dx, (j + 1) * dy],
            [i * dx, (j + 1) * dy],
          ].map((p) => toGeographic(p as Point, r.scenario)),
          fillColor: `rgb(${rgb(value, r.max).join(",")})`,
          fillOpacity: 0.65,
          strokeOpacity: 0.2,
          strokeWeight: 0.5,
          strokeColor: "#ffffff",
          bubble: true,
          zIndex: 30,
        });
        cells.push(cell);
        m.add(cell);
      }
    layerRef.current = { items: cells };
  }, [ready, props.result, props.frame, props.layer, props.mode]);
  useEffect(() => {
    const A = api.current,
      m = map.current;
    if (!ready || !A || !m) return;
    m.setLayers(
      props.satellite
        ? [new A.TileLayer.Satellite(), new A.TileLayer.RoadNet()]
        : [new A.TileLayer()],
    );
    if (layerRef.current)
        for (const item of layerRef.current.items) m.add(item);
  }, [ready, props.satellite]);
  useEffect(() => {
    if (props.disabled) {
      mouse.current?.close(true);
      toolRef.current = "navigate";
      setTool("navigate");
    }
  }, [props.disabled]);
  function search() {
    const A = api.current;
    if (!A || !query.trim()) return;
    new A.PlaceSearch({ pageSize: 5 }).search(query, (status, r) => {
      setPlaces(
        status === "complete"
          ? (r.poiList?.pois ?? []).map((p) => ({
              name: p.name,
              address: p.address,
              point: [p.location.getLng(), p.location.getLat()],
            }))
          : [],
      );
      if (status !== "complete")
        setError("未找到地点，请补充城市或更详细的地址。");
      else setError("");
    });
  }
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
    <div className="space-y-3 p-1">
      <div className="flex gap-2">
        <input
          className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") search();
          }}
          placeholder="搜索园区、地址或地点，选择结果后设为释放点"
          aria-label="搜索真实地点"
        />
        <Button size="sm" disabled={!ready || props.disabled} onClick={search}>
          搜索定位
        </Button>
      </div>
      {!!places.length && (
        <div className="rounded-lg border bg-white">
          {places.map((p, i) => (
            <button
              className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
              key={i}
              disabled={props.disabled}
              onClick={() => {
                map.current?.setCenter(p.point);
                map.current?.setZoom(17);
                props.onSelect([p.point]);
                setPlaces([]);
              }}
            >
              {p.name}
              <span className="ml-2 text-xs text-slate-500">{p.address}</span>
            </button>
          ))}
        </div>
      )}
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
          className="h-[600px] rounded-2xl overflow-hidden bg-slate-100"
        />
        <div
          ref={volumeHost}
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
        />
        {props.mode === "volume" && (
          <p className="pointer-events-none absolute left-3 bottom-8 rounded-lg bg-white/90 px-3 py-2 text-xs text-slate-700">
            地表：高德地形 · 地下：自定义分层透视叠加，非高德实测土层
          </p>
        )}
        {(error || (props.mode === "volume" && props.result && volumeError)) && (
          <p
            role="alert"
            className="absolute inset-x-4 top-4 rounded-xl bg-white p-4 text-sm text-red-700"
          >
            {error || volumeError}
          </p>
        )}
      </div>
    </div>
  );
}

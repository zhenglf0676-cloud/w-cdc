"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  boundaryXY,
  headName,
  snapBoundary,
  type HeadDraft,
} from "@/lib/groundwater/boundary";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { mapKey, mapSecurityCode } from "@/lib/groundwater/map-config";
import { type Simulation } from "@/lib/groundwater/model";
import {
  toLocal,
  toGeographic,
  type MapDomain,
  type Point,
} from "@/lib/groundwater/geometry";
import type { Stratum } from "@/lib/groundwater/display";
import type { attachGroundwaterScene } from "./map-volume-layer";
import type { SimulationReport, ReportPlace } from "@/lib/groundwater/report";
import type { ObservationPoint } from "@/lib/groundwater/observation";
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
  setRotation: (v: number) => void;
  setStatus: (v: { doubleClickZoom: boolean }) => void;
  getZoom: () => number;
  off?: (name: string, cb: () => void) => void;
  setZoom: (v: number) => void;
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
interface DrawObject {
  getPath: () => LngLat[];
}
interface MouseTool {
  close: (clear?: boolean) => void;
  polygon: (options: unknown) => void;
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
  Buildings: new (opts: unknown) => unknown;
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
export type SourceTool = "point" | "polygon" | null;
type Tool = "navigate" | Exclude<SourceTool, null>;
export interface SceneProps {
  domain: MapDomain;
  strata: Stratum[];
  point: Point | null;
  footprint?: Point[];
  result: Simulation | null;
  frame: number;
  layer: number;
  disabled: boolean;
  mode: "plan" | "volume";
  split: boolean;
  enhance: boolean;
  flow: boolean;
  flowAnimate: boolean;
  waterVectors?: boolean;
  density?: number;
  headPoints?: HeadDraft[];
  onHeadPoint?: (at: number) => void;
  gap: number;
  opacity: number;
  solo: boolean;
  cut: number;
  visible: boolean[];
  canPick?: boolean;
  observation?: ObservationPoint | null;
  observationPicking?: boolean;
  onSelect: (points: Point[]) => void;
  onSourceToolChange?: (tool: SourceTool) => void;
  onPick?: (point: ObservationPoint) => void;
  report?: SimulationReport;
  reportPicking?: boolean;
  exportToken?: string;
  onReportPick?: (point: Point) => void;
  onReportPlaces?: (data: {
    places: ReportPlace[];
    status: "complete" | "unavailable";
  }) => void;
  onReportImage?: (data: {
    token: string;
    dataUrl?: string;
    error?: string;
  }) => void;
  onLayerSelect?: (id: number) => void;
}
export default function MapScene(props: SceneProps) {
  const host = useRef<HTMLDivElement>(null),
    overlay = useRef<HTMLDivElement>(null);
  const map = useRef<MapInstance | null>(null),
    api = useRef<AMapAPI | null>(null),
    mouse = useRef<MouseTool | null>(null);
  const state = useRef(props),
    controller = useRef<ReturnType<typeof attachGroundwaterScene> | null>(null);
  const geometry = useRef<unknown[]>([]),
    toolRef = useRef<Tool>("navigate");
  const [mapView, setMapView] = useState<"flat" | "perspective">("perspective"),
    [zoom, setZoom] = useState(17);
  const mapViewRef = useRef(mapView);
  const [tool, setTool] = useState<Tool>("navigate"),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [sceneError, setSceneError] = useState("");
  const [query, setQuery] = useState(""),
    [places, setPlaces] = useState<
      Array<{ name: string; address: string; point: Point }>
    >([]);
  useEffect(() => {
    state.current = props;
  }, [props]);
  useEffect(() => {
    let cancelled = false,
      owned: MapInstance | null = null;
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
        const d = state.current.domain;
        const m = new A.Map(host.current, {
          center: [d.longitude, d.latitude],
          zoom: 17,
          zooms: [3, 20],
          viewMode: "3D",
          terrain: false,
          pitch: 45,
          rotation: 35,
          mapStyle: "amap://styles/normal",
          showLabel: true,
          labelzIndex: 130,
          showBuildingBlock: false,
          features: ["bg", "road", "point", "building"],
          resizeEnable: true,
        });
        owned = m;
        map.current = m;
        api.current = A;
        // Use one explicit building layer instead of relying on the basemap theme.
        m.add(
          new A.Buildings({
            visible: true,
            zooms: [16.8, 20],
            wallColor: "#90a4b8",
            roofColor: "#dce5eb",
            heightFactor: 1,
            opacity: 1,
            zIndex: 10,
          }),
        );
        m.on("zoomend", () => setZoom(m.getZoom()));
        const mt = new A.MouseTool(m);
        mouse.current = mt;
        m.on("click", (e) => {
          const active = state.current;
          if (
            toolRef.current === "navigate" &&
            active.headPoints &&
            !active.disabled &&
            !active.observationPicking
          ) {
            const domain = active.domain;
            const p = toLocal([e.lnglat.getLng(), e.lnglat.getLat()], domain);
            const hit = snapBoundary(p, domain);
            const metresPerPixel =
              (156543.03 * Math.cos((domain.latitude * Math.PI) / 180)) /
              2 ** m.getZoom();
            if (
              hit.distance <=
              Math.min(
                metresPerPixel * 10,
                Math.min(domain.length, domain.width) * 0.05,
              )
            ) {
              const close = active.headPoints.find((pt) => {
                const [x, y] = boundaryXY(pt.at, domain);
                return Math.hypot(x - p[0], y - p[1]) <= metresPerPixel * 5;
              });
              active.onHeadPoint?.(close?.at ?? hit.at);
            }
            return;
          }
          if (toolRef.current === "point" && !state.current.disabled) {
            state.current.onSelect([[e.lnglat.getLng(), e.lnglat.getLat()]]);
            toolRef.current = "navigate";
            setTool("navigate");
            state.current.onSourceToolChange?.(null);
          }
        });
        mt.on("draw", (e) => {
          const points = e.obj
            .getPath()
            .map((p) => [p.getLng(), p.getLat()] as Point);
          if (
            points.length > 3 &&
            points[0][0] === points.at(-1)![0] &&
            points[0][1] === points.at(-1)![1]
          )
            points.pop();
          mt.close(true);
          toolRef.current = "navigate";
          setTool("navigate");
          m.setStatus({ doubleClickZoom: true });
          m.setPitch(mapViewRef.current === "flat" ? 0 : 45);
          m.setRotation(mapViewRef.current === "flat" ? 0 : 35);
          if (!state.current.disabled) {
            state.current.onSelect(points);
            state.current.onSourceToolChange?.(null);
          }
        });
        setReady(true);
      } catch {
        if (!cancelled)
          setError(
            "地图加载失败，请检查网络或地图 Key 的域名配置。可继续在右侧填写参数。",
          );
      }
    })();
    return () => {
      cancelled = true;
      controller.current?.dispose();
      controller.current = null;
      mouse.current?.close(true);
      owned?.destroy();
      map.current = null;
    };
  }, []);
  const d = props.domain,
    structuralKey = JSON.stringify(props.strata),
    headsKey = JSON.stringify(props.headPoints),
    sourceKey = JSON.stringify([props.point, props.footprint]);
  useEffect(() => {
    if (!ready || !map.current || !overlay.current) return;
    let cancelled = false;
    import("./map-volume-layer")
      .then(({ attachGroundwaterScene }) => {
        if (cancelled || !overlay.current || !map.current) return;
        controller.current = attachGroundwaterScene(
          overlay.current,
          map.current,
          {
            ...state.current,
            canPick:
              toolRef.current === "navigate" &&
              !!state.current.observationPicking,
          },
        );
        setSceneError("");
      })
      .catch(() => {
        if (!cancelled)
          setSceneError("云图渲染不可用，请启用浏览器硬件加速并重新打开页面。");
      });
    return () => {
      cancelled = true;
      controller.current?.dispose();
      controller.current = null;
    };
  }, [ready, d.longitude, d.latitude, d.length, d.width, structuralKey]);
  useEffect(() => {
    controller.current?.update({
      ...props,
      canPick: tool === "navigate" && !!props.observationPicking,
    });
  }, [props, tool]);
  useEffect(() => {
    if (!ready || !map.current) return;
    map.current.setCenter([d.longitude, d.latitude]);
  }, [ready, d.longitude, d.latitude]);
  const centerSite = useCallback(() => {
    const { domain: d, mode, split, gap, strata } = state.current;
    if (!map.current || !host.current) return;
    const span = Math.max(
      d.length,
      d.width,
      mode === "volume"
        ? strata.reduce((n, l) => n + l.thickness, 0) +
            (split ? gap * (strata.length - 1) : 0)
        : 0,
    );
    const zoom = Math.log2(
      (156543.03 *
        Math.cos((d.latitude * Math.PI) / 180) *
        Math.min(host.current.clientWidth, host.current.clientHeight)) /
        (Math.max(20, span) * 1.8),
    );
    map.current.setCenter([d.longitude, d.latitude]);
    map.current.setZoom(Math.max(12, Math.min(19, zoom)));
  }, []);
  useEffect(() => {
    if (ready) {
      map.current?.setPitch(mapViewRef.current === "flat" ? 0 : 45);
      centerSite();
    }
  }, [
    ready,
    props.mode,
    props.split,
    d.longitude,
    d.latitude,
    d.length,
    d.width,
    centerSite,
  ]);
  useEffect(() => {
    const A = api.current,
      m = map.current;
    if (!ready || !A || !m) return;
    const {
      domain: d,
      point,
      footprint,
      disabled,
      observationPicking,
    } = state.current;
    geometry.current.forEach((o) => m.remove(o));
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
      strokeWeight: 1,
      bubble: true,
      zIndex: 40,
    });
    m.add(outline);
    geometry.current.push(outline);
    if (tool === "navigate")
      for (const p of state.current.headPoints ?? []) {
        const badge = document.createElement("button");
        badge.type = "button";
        badge.disabled = disabled;
        badge.textContent =
          headName(p.at) +
          " " +
          (p.value.trim() ? Number(Number(p.value).toFixed(3)) + "m" : "＋");
        badge.style.cssText =
          "white-space:nowrap;border:1px solid #0e7490;background:white;color:#155e75;font:600 12px sans-serif;padding:4px 7px;border-radius:8px;box-shadow:0 2px 5px #164e6329;cursor:pointer";
        const marker = new A.Marker({
          position: toGeographic(boundaryXY(p.at, d), d),
          content: badge,
          anchor: "center",
          bubble: false,
          zIndex: 110,
        });
        marker.on("click", () => {
          const current = state.current;
          if (
            !current.disabled &&
            current.headPoints &&
            toolRef.current === "navigate"
          )
            current.onHeadPoint?.(p.at);
        });
        m.add(marker);
        geometry.current.push(marker);
      }
    if (footprint?.length && footprint.every((p) => p.every(Number.isFinite))) {
      const area = new A.Polygon({
        path: footprint.map((p) => toGeographic(p, d)),
        strokeColor: "#fb923c",
        fillColor: "#fb923c",
        fillOpacity: 0.12,
        strokeWeight: 2,
        bubble: true,
        zIndex: 70,
      });
      m.add(area);
      geometry.current.push(area);
    }
    if (!footprint?.length && point?.every(Number.isFinite)) {
      const marker = new A.Marker({
        position: toGeographic(point, d),
        title: "释放源（橙色）",
        anchor: "center",
        content:
          '<div class="size-7 rounded-full border-2 border-white bg-orange-500 text-center text-xs font-bold leading-6 text-white shadow-md">源</div>',
        draggable: !disabled && !footprint && !observationPicking,
        zIndex: 80,
      });
      marker.on("dragend", (e) => {
        if (!state.current.disabled && !state.current.observationPicking)
          state.current.onSelect([[e.lnglat.getLng(), e.lnglat.getLat()]]);
      });
      m.add(marker);
      geometry.current.push(marker);
    }
  }, [
    ready,
    d.longitude,
    d.latitude,
    d.length,
    d.width,
    sourceKey,
    headsKey,
    tool,
    props.disabled,
    props.observationPicking,
  ]);
  useEffect(() => {
    if (props.disabled) {
      mouse.current?.close(true);
      toolRef.current = "navigate";
      setTool("navigate");
      map.current?.setStatus({ doubleClickZoom: true });
      map.current?.setPitch(mapViewRef.current === "flat" ? 0 : 45);
      map.current?.setRotation(mapViewRef.current === "flat" ? 0 : 35);
    }
  }, [props.disabled]);
  function search() {
    const A = api.current;
    if (!A || !query.trim() || props.disabled) return;
    new A.PlaceSearch({ pageSize: 5 }).search(query, (status, r) => {
      setPlaces(
        status === "complete"
          ? (r.poiList?.pois ?? [])
              .filter((p) => p.location)
              .map((p) => ({
                name: p.name,
                address: p.address,
                point: [p.location.getLng(), p.location.getLat()],
              }))
          : [],
      );
      setError(
        status === "complete" ? "" : "未找到地点，请补充城市或更详细的地址。",
      );
    });
  }
  function selectTool(next: Tool) {
    mouse.current?.close(true);
    map.current?.setStatus({ doubleClickZoom: next !== "polygon" });
    map.current?.setPitch(
      next === "polygon" || mapViewRef.current === "flat" ? 0 : 45,
    );
    map.current?.setRotation(
      next === "polygon" || mapViewRef.current === "flat" ? 0 : 35,
    );
    state.current.onSourceToolChange?.(next === "navigate" ? null : next);
    toolRef.current = next;
    setTool(next);
    const options = {
      strokeColor: "#fb923c",
      fillColor: "#fb923c",
      fillOpacity: 0.2,
    };
    if (next === "polygon") mouse.current?.polygon(options);
  }
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") search();
          }}
          placeholder="搜索地点、园区或地址"
          aria-label="搜索地点"
        />
        <Button
          variant="outline"
          disabled={!ready || props.disabled || props.observationPicking}
          onClick={search}
        >
          搜索定位
        </Button>
      </div>
      {!!places.length && (
        <div className="rounded-xl border bg-white">
          {places.map((p, i) => (
            <button
              key={i}
              disabled={props.disabled}
              className="block w-full px-4 py-2 text-left text-sm hover:bg-slate-50"
              onClick={() => {
                map.current?.setCenter(p.point);
                map.current?.setZoom(18);
                setPlaces([]);
              }}
            >
              {p.name}
              <span className="ml-2 text-slate-500">{p.address}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["navigate", "浏览地图"],
            ["point", "点选释放源"],
            ["polygon", "多边形面源"],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={tool === key ? "default" : "outline"}
            disabled={!ready || props.disabled || props.observationPicking}
            onClick={() => selectTool(key)}
          >
            {label}
          </Button>
        ))}
        <Button
          size="sm"
          variant="ghost"
          disabled={!ready}
          onClick={centerSite}
        >
          场地居中
        </Button>
        <Button
          size="sm"
          variant={mapView === "flat" ? "default" : "outline"}
          disabled={!ready || tool !== "navigate"}
          onClick={() => {
            mapViewRef.current = "flat";
            setMapView("flat");
            map.current?.setPitch(0);
            map.current?.setRotation(0);
          }}
        >
          清晰俯视
        </Button>
        <Button
          size="sm"
          variant={mapView === "perspective" ? "default" : "outline"}
          disabled={!ready || tool !== "navigate"}
          onClick={() => {
            mapViewRef.current = "perspective";
            setMapView("perspective");
            map.current?.setPitch(55);
            map.current?.setRotation(35);
            map.current?.setZoom(Math.max(17.5, map.current.getZoom()));
          }}
        >
          透视楼块
        </Button>
      </div>
      <div className="relative overflow-hidden rounded-2xl border border-slate-200">
        <div ref={host} className="h-[580px] bg-slate-100" />
        <div
          ref={overlay}
          className="pointer-events-none absolute inset-0 overflow-hidden"
        />
        <div className="pointer-events-none absolute left-3 bottom-8 max-w-[80%] rounded-lg bg-white/95 px-3 py-2 text-xs leading-5 text-slate-700 shadow-sm">
          {props.observationPicking
            ? "单击计算范围或可见土层选取观测点M1；拖动仍可浏览地图。"
            : tool === "point"
              ? "单击地图设置释放点，标记可拖动。"
              : tool === "polygon"
                ? "已切换俯视绘制：依次点击至少3个顶点，双击结束；浏览地图可取消。"
                : props.mode === "volume"
                  ? "土层及污染羽同步展开 · 标注为原始埋深 · 抬升与间距仅用于展示"
                  : "平面云图：当前土层厚度平均浓度 · 选取观测点可查看浓度曲线"}
          {tool === "navigate" && (
            <span className="block text-slate-500">
              {zoom < 16.8
                ? "当前为范围全景，点击透视楼块放大查看建筑。"
                : "楼块以高德当前区域数据为准，地图不提供地下土层。"}
            </span>
          )}
        </div>
        {(error || sceneError) && (
          <p
            role="alert"
            className="absolute inset-x-4 top-4 rounded-xl bg-white p-4 text-sm text-red-700"
          >
            {error || sceneError}
          </p>
        )}
      </div>
    </div>
  );
}

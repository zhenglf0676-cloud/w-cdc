"use client";
import { useEffect, useRef, useState } from "react";
import { mapKey, mapSecurityCode } from "@/lib/groundwater/map-config";
import { toGeographic, toLocal, type Point } from "@/lib/groundwater/geometry";
import { maskRings } from "@/lib/groundwater/report-geometry";
import type { SceneProps } from "./map-scene";
import type { SimulationReport } from "@/lib/groundwater/report";
interface LngLat {
  getLng(): number;
  getLat(): number;
}
interface MapObject {
  add(o: unknown): void;
  remove(o: unknown): void;
  destroy(): void;
  on(name: string, callback: (e: { lnglat: LngLat }) => void): void;
}
interface API {
  Map: new (el: HTMLElement, opts: unknown) => MapObject;
  Polygon: new (opts: unknown) => unknown;
  Polyline: new (opts: unknown) => unknown;
  Marker: new (opts: unknown) => unknown;
  PlaceSearch: new (opts: unknown) => {
    searchNearBy(
      keyword: string,
      point: Point,
      radius: number,
      callback: (
        status: string,
        result: {
          poiList?: {
            pois?: Array<{ name: string; type?: string; location: LngLat }>;
          };
        },
      ) => void,
    ): void;
  };
}
export default function ReportScene(
  props: SceneProps & { report: SimulationReport },
) {
  const host = useRef<HTMLDivElement>(null),
    map = useRef<MapObject | null>(null),
    api = useRef<API | null>(null),
    current = useRef(props),
    objects = useRef<unknown[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    current.current = props;
  }, [props]);
  useEffect(() => {
    let cancelled = false;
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
          plugins: ["AMap.PlaceSearch"],
        })) as API;
        if (cancelled || !host.current) return;
        const d = current.current.domain;
        const scale = Math.max(
          d.length / (host.current.clientWidth * 0.72),
          d.width / (420 * 0.72),
        );
        const zoom = Math.max(
          3,
          Math.min(
            20,
            Math.log2(
              (156543.03 * Math.cos((d.latitude * Math.PI) / 180)) / scale,
            ),
          ),
        );
        const m = new A.Map(host.current, {
          center: [d.longitude, d.latitude],
          zoom,
          viewMode: "2D",
          pitch: 0,
          rotation: 0,
          rotateEnable: false,
          pitchEnable: false,
          mapStyle: "amap://styles/normal",
          showLabel: true,
          labelzIndex: 130,
          showBuildingBlock: false,
          WebGLParams: { preserveDrawingBuffer: true },
        });
        map.current = m;
        api.current = A;
        m.on("complete", () => { if (!cancelled) setLoaded(true); });
        m.on("click", (e) => {
          if (!current.current.reportPicking) return;
          const local = toLocal(
            [e.lnglat.getLng(), e.lnglat.getLat()],
            current.current.domain,
          );
          if (
            local[0] < 0 ||
            local[1] < 0 ||
            local[0] > d.length ||
            local[1] > d.width
          ) {
            setError("请在蓝色计算范围内选点。");
            return;
          }
          setError("");
          current.current.onReportPick?.(local);
        });
        setReady(true);
      } catch {
        if (!cancelled) {
          setError(
            "二维底图加载失败，请检查网络和高德Key。报告数值与曲线仍可查看。",
          );
          current.current.onReportPlaces?.({
            places: [],
            status: "unavailable",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
      map.current?.destroy();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    if (!ready || !api.current || !map.current) return;
    const A = api.current,
      m = map.current,
      r = props.report,
      d = props.domain;
    objects.current.forEach((o) => m.remove(o));
    objects.current = [];
    const add = (o: unknown) => {
      m.add(o);
      objects.current.push(o);
    };
    const geo = (x: number, y: number): Point =>
      toGeographic([(x * d.length) / r.nx, (y * d.width) / r.ny], d);
    for (let j = 0; j < r.ny; j++)
      for (let i = 0; i < r.nx;) {
        const a = j * r.nx + i;
        if (!r.endMask[a]) {
          i++;
          continue;
        }
        const band = (v: number) =>
          Math.min(
            2,
            Math.floor(
              ((v - r.threshold) / Math.max(1e-12, r.peak - r.threshold)) * 3,
            ),
          );
        const b = band(r.finalField[a]);
        let end = i + 1;
        while (
          end < r.nx &&
          r.endMask[j * r.nx + end] &&
          band(r.finalField[j * r.nx + end]) === b
        )
          end++;
        add(
          new A.Polygon({
            path: [geo(i, j), geo(end, j), geo(end, j + 1), geo(i, j + 1)],
            fillColor: ["#facc15", "#fb923c", "#dc2626"][b],
            fillOpacity: 0.4,
            strokeWeight: 0,
            bubble: true,
            zIndex: 35,
          }),
        );
        i = end;
      }
    for (const [mask, color, dashed] of [
      [r.everMask, "#7c3aed", true],
      [r.endMask, "#ea580c", false],
    ] as const)
      for (const ring of maskRings(mask, r.nx, r.ny))
        add(
          new A.Polyline({
            path: ring.map(([x, y]) => geo(x, y)),
            strokeColor: color,
            strokeWeight: 2.5,
            strokeStyle: dashed ? "dashed" : "solid",
            bubble: true,
            zIndex: dashed ? 50 : 60,
          }),
        );
    add(
      new A.Polygon({
        path: [geo(0, 0), geo(r.nx, 0), geo(r.nx, r.ny), geo(0, r.ny)],
        strokeColor: "#0284c7",
        strokeStyle: "dashed",
        fillOpacity: 0,
        strokeWeight: 1,
        bubble: true,
        zIndex: 40,
      }),
    );
    if (props.footprint)
      add(
        new A.Polygon({
          path: props.footprint.map((p) => toGeographic(p, d)),
          strokeColor: "#f97316",
          fillColor: "#f97316",
          fillOpacity: 0.2,
          strokeWeight: 2,
          bubble: true,
          zIndex: 75,
        }),
      );
    const marker = (p: Point, text: string, color: string) => {
      const el = document.createElement("div");
      el.style.cssText = `padding:5px 8px;border:2px solid white;border-radius:8px;background:${color};color:white;font:600 12px sans-serif;box-shadow:0 2px 8px #0003;white-space:nowrap;max-width:210px;overflow:hidden;text-overflow:ellipsis`;
      el.textContent = text;
      add(
        new A.Marker({
          position: toGeographic(p, d),
          content: el,
          anchor: "bottom-center",
          bubble: true,
          zIndex: 100,
        }),
      );
    };
    if (props.point) marker(props.point, "释放源", "#ea580c");
    r.points.forEach((p) =>
      marker([p.x, p.y], `${p.id} · ${p.name}`, "#0284c7"),
    );
  }, [ready, props.report, props.domain, props.footprint, props.point]);
  useEffect(() => {
    if (!ready || !api.current) return;
    let cancelled = false;
    const d = current.current.domain;
    const timer = setTimeout(() => {
      if (!cancelled) {
        cancelled = true;
        current.current.onReportPlaces?.({ places: [], status: "unavailable" });
      }
    }, 12000);
    new api.current.PlaceSearch({
      pageSize: 50,
      extensions: "base",
      type: "科教文化服务|医疗保健服务|商务住宅",
    }).searchNearBy(
      "",
      [d.longitude, d.latitude],
      Math.min(5000, Math.ceil(Math.hypot(d.length, d.width) / 2)),
      (status, data) => {
        if (cancelled) return;
        clearTimeout(timer);
        const places = (data?.poiList?.pois ?? [])
          .filter((p) => p.location && p.name)
          .map((p) => {
            const [x, y] = toLocal(
              [p.location.getLng(), p.location.getLat()],
              d,
            );
            return {
              name: p.name.slice(0, 100),
              category: p.type?.slice(0, 100),
              x,
              y,
            };
          })
          .filter(
            (p) => p.x >= 0 && p.y >= 0 && p.x <= d.length && p.y <= d.width,
          );
        current.current.onReportPlaces?.({
          places,
          status: status === "complete" ? "complete" : "unavailable",
        });
      },
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    ready,
    props.report.simulationId,
    props.domain.longitude,
    props.domain.latitude,
    props.domain.length,
    props.domain.width,
  ]);
  useEffect(() => {
    const token = props.exportToken;
    const report = current.current.report;
    if (!token || !ready || !loaded || !map.current) return;
    let cancelled = false;
    (async () => {
      try {
        const { Screenshot } = await import("@amap/screenshot");
        const Constructor = Screenshot as unknown as new (map: unknown) => {
          toCanvas(): Promise<HTMLCanvasElement>;
          destroy(): void;
        };
        const shot = new Constructor(map.current);
        let image: HTMLCanvasElement;
        try {
          image = await shot.toCanvas();
        } finally {
          shot.destroy();
        }
        if (cancelled) return;
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height + 140;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas");
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#0f172a";
        ctx.font = "bold 18px sans-serif";
        ctx.fillText("小水滴 · 本次仿真二维影响范围", 16, 28);
        ctx.font = "12px sans-serif";
        ctx.fillText(
          `第${report.days}天 · 关注值 ${report.threshold} mg/L · 全土层最大浓度投影`,
          16,
          50,
        );
        ctx.drawImage(image, 0, 65);
        ctx.fillText(
          "橙色实线：结束时范围；紫色虚线：全期曾达到关注值；蓝色虚线：计算边界。",
          16,
          image.height + 88,
          canvas.width - 32,
        );
        ctx.fillText(
          "仿真预测，非实测污染结论。关注值由用户设定，非自动法规判断。",
          16,
          image.height + 110,
          canvas.width - 32,
        );
        current.current.onReportImage?.({
          token,
          dataUrl: canvas.toDataURL("image/png"),
        });
      } catch {
        if (!cancelled)
          current.current.onReportImage?.({
            token,
            error: "地图图片导出失败，请等待底图加载完成后重试。",
          });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [props.exportToken, ready, loaded]);
  return (
    <div className="space-y-2">
      <div ref={host} className="h-[420px] w-full bg-slate-100" />
      <p
        role={error ? "alert" : "status"}
        className={error ? "text-xs text-red-700" : "text-xs text-slate-600"}
      >
        {error ||
          (props.reportPicking
            ? "单击蓝色计算范围内的位置，重新设置所选重点点位。"
            : "二维俯视 · 橙色实线：结束时范围 · 紫色虚线：全期范围 · 蓝色虚线：计算边界")}
      </p>
    </div>
  );
}

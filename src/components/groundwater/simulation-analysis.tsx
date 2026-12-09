"use client";
import { useMemo, useRef, useState, useEffect } from "react";
import dynamic from "next/dynamic";
import {
  Droplets,
  Download,
  MessageCircle,
  MapPin,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  buildSimulationReport,
  reportContext,
  reportNarrative,
  type ReportPlace,
  type SimulationReport,
} from "@/lib/groundwater/report";
import {
  setSimulationContext,
  type SimulationSession,
} from "@/lib/groundwater/report-session";
import {
  downloadDataUrl,
  downloadReportCurves,
} from "@/lib/groundwater/report-export";
import type { ObservationPoint } from "@/lib/groundwater/observation";
import type { Point } from "@/lib/groundwater/geometry";
import ObservationHistory from "./observation-history";
const MapView = dynamic(() => import("./map-view"), { ssr: false });

export default function SimulationAnalysis({
  session,
  onChat,
}: {
  session: SimulationSession;
  onChat(): void;
}) {
  const [threshold, setThreshold] = useState(""),
    [report, setReport] = useState<SimulationReport | null>(null),
    [error, setError] = useState("");
  const [places, setPlaces] = useState<ReportPlace[]>([]),
    [placesStatus, setPlacesStatus] = useState<
      "loading" | "complete" | "unavailable"
    >("loading");
  const [overrides, setOverrides] = useState<
    Array<(ObservationPoint & { name?: string }) | undefined>
  >([]);
  const [picking, setPicking] = useState<number | null>(null),
    [frame, setFrame] = useState(0),
    [exportToken, setExportToken] = useState<string>();
  const exportRequest = useRef<string | null>(null);
  const s = session.result.scenario;
  const domain = useMemo(
    () => ({
      longitude: s.longitude,
      latitude: s.latitude,
      length: s.length,
      width: s.width,
    }),
    [s],
  );
  useEffect(() => {
    if (!exportToken) return;
    const timer = setTimeout(() => {
      exportRequest.current = null;
      setExportToken(undefined);
      setError("地图导出超时，请等待底图加载完成后重试。");
    }, 20000);
    return () => clearTimeout(timer);
  }, [exportToken]);
  const update = (
    value: number,
    nextPlaces = places,
    nextOverrides = overrides,
  ) => {
    try {
      const next = buildSimulationReport(session.result, {
        id: `${session.id}:${crypto.randomUUID()}`,
        simulationId: session.id,
        threshold: value,
        origin: session.origin,
        places: nextPlaces,
        overrides: nextOverrides,
      });
      setReport(next);
      setSimulationContext(session.id, reportContext(next, session.result));
      setError("");
      exportRequest.current = null;
      setExportToken(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "报告生成失败，请检查参数。");
    }
  };
  const replace = (index: number, p: ObservationPoint & { name?: string }) => {
    if (!report) return;
    const next = [...overrides];
    next[index] = p;
    setOverrides(next);
    setPicking(null);
    update(report.threshold, places, next);
  };
  function selectPoint([x, y]: Point) {
    if (picking === null || !report) return;
    const r = session.result,
      column =
        Math.min(r.ny - 1, Math.floor((y / s.width) * r.ny)) * r.nx +
        Math.min(r.nx - 1, Math.floor((x / s.length) * r.nx));
    let best = column,
      peak = -1;
    for (const f of r.frames)
      for (let k = 0; k < r.nz; k++) {
        const id = k * r.nx * r.ny + column;
        if (f.concentration[id] > peak) {
          peak = f.concentration[id];
          best = id;
        }
      }
    replace(picking, { x, y, depth: r.cells[best].depth, name: "自选位置" });
  }
  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-3 md:p-4 space-y-4">
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-teal-950">
          <Droplets className="size-5 text-teal-600" />
          小水滴 · 本次仿真分析
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          范围、重点位置和曲线均来自当前这一次模拟。
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-3"
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(threshold);
          if (!threshold.trim()) {
            setError("请先填写关注浓度，不自动套用法定标准。");
            return;
          }
          update(n);
        }}
      >
        <div className="min-w-40 flex-1 space-y-2">
          <Label htmlFor="simulation-report-threshold">关注浓度（mg/L）</Label>
          <Input
            id="simulation-report-threshold"
            type="number"
            step="any"
            min="0"
            placeholder="请填写大于0的数值"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
        </div>
        <Button type="submit">{report ? "更新分析" : "生成分析报告"}</Button>
        <p className="w-full text-xs text-slate-500">
          关注值用于划定本次仿真范围，不自动代表法定超标线。
        </p>
      </form>
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
        </p>
      )}
      {!report && (
        <p className="rounded-xl bg-white p-4 text-sm leading-6 text-slate-600">
          填一个关注浓度即可生成二维范围图、最多三个重点位置和浓度曲线。无需重新运行模拟。
        </p>
      )}
      {report && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!!exportToken || picking !== null}
              onClick={() => {
                const token = `${report.id}:${crypto.randomUUID()}`;
                exportRequest.current = token;
                setExportToken(token);
                setError("");
              }}
            >
              {exportToken ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              下载二维图
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!report.points.length}
              onClick={() => {
                try {
                  downloadReportCurves(report);
                } catch {
                  setError("曲线导出失败，请重试。");
                }
              }}
            >
              <Download className="size-4" />
              下载浓度曲线
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setSimulationContext(
                  session.id,
                  reportContext(report, session.result),
                );
                onChat();
              }}
            >
              <MessageCircle className="size-4" />
              继续问小水滴
            </Button>
          </div>
          <div className="rounded-xl border border-sky-200 bg-white p-3 text-xs leading-6 text-slate-600">
            第 {report.days} 天 · 关注值 {report.threshold} mg/L ·
            全土层最大浓度投影。橙色实线为结束时范围，紫色虚线为全期曾达到关注值的范围；颜色只表示浓度梯度，不是法规风险分级。
          </div>
          <MapView
            domain={domain}
            strata={s.layers}
            point={[s.source.x, s.source.y]}
            footprint={s.source.footprint}
            result={null}
            frame={0}
            layer={0}
            disabled
            mode="plan"
            split={false}
            enhance={false}
            flow={false}
            flowAnimate={false}
            gap={0}
            opacity={0}
            solo={false}
            cut={100}
            visible={s.layers.map(() => true)}
            onSelect={() => {}}
            report={report}
            reportPicking={picking !== null}
            exportToken={exportToken}
            onReportPick={selectPoint}
            onReportPlaces={(data) => {
              setPlaces(data.places);
              setPlacesStatus(data.status);
              update(report.threshold, data.places);
            }}
            onReportImage={(data) => {
              if (data.token !== exportRequest.current) return;
              exportRequest.current = null;
              setExportToken(undefined);
              if (data.dataUrl)
                downloadDataUrl(data.dataUrl, "本次仿真_二维影响范围.png");
              else setError(data.error || "地图导出失败。");
            }}
          />
          <p role="status" className="text-xs text-slate-500">
            {placesStatus === "loading"
              ? "正在匹配地图地点名称；仿真统计已完成。"
              : placesStatus === "unavailable"
                ? "地点检索未完成，使用点位编号和坐标，不编造名称。"
                : "已匹配可用地图地点；地点附近地下预测不代表场所已实际受污染。"}
          </p>
          <div className="grid grid-cols-2 gap-3 text-sm">
            {[
              ["结束时关注范围", `${report.endArea.toFixed(1)} m²`],
              ["全期曾达到关注值", `${report.everArea.toFixed(1)} m²`],
              ["结束时距源最远", `${report.maxDistance.toFixed(1)} m`],
              ["范围相对源偏移", report.direction],
            ].map(([name, value]) => (
              <div key={name} className="rounded-xl border bg-white p-3">
                <p className="text-xs text-slate-500">{name}</p>
                <p className="mt-1 font-semibold">{value}</p>
              </div>
            ))}
          </div>
          {report.touchesBoundary && (
            <p
              role="alert"
              className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
            >
              关注范围触及模型边界。面积和最远距离只覆盖计算域，应扩大模拟范围后再评估，不能把蓝色边框当成污染停止位置。
            </p>
          )}
          <details className="rounded-xl border bg-white p-3 text-sm" open>
            <summary className="cursor-pointer font-semibold text-teal-900">
              小水滴的本次结论
            </summary>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">
              {reportNarrative(reportContext(report, session.result))}
            </p>
          </details>
          <h3 className="text-sm font-semibold">重点位置与固定深度曲线</h3>
          {!report.points.length && (
            <p className="text-sm text-slate-500">
              没有达到关注值的合适位置，不强行补点。可添加一个手动观察点。
            </p>
          )}
          {!report.points.length && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPicking(picking === 0 ? null : 0)}
            >
              {picking === 0 ? "取消选点" : "添加观察点"}
            </Button>
          )}
          {report.points.map((p, i) => (
            <section key={p.id} className="space-y-2">
              <div className="rounded-xl border bg-white p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold text-sky-900">
                    {p.id} · {p.name}
                  </h4>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPicking(picking === i ? null : i)}
                  >
                    <MapPin className="size-3.5" />
                    {picking === i ? "取消选点" : "重新选点"}
                  </Button>
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-600">
                  {p.reason}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {p.firstDay === null
                    ? "本期未达到关注值"
                    : `首次达到关注值：第${p.firstDay.toFixed(2)}天；累计约${p.duration.toFixed(2)}天`}
                </p>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-slate-500">
                    自定义地点名称
                  </summary>
                  <Input
                    className="mt-2"
                    key={`${p.id}:${p.name}`}
                    aria-label={`${p.id}地点名称`}
                    defaultValue={p.name}
                    maxLength={100}
                    onBlur={(e) => {
                      if (
                        e.target.value.trim() &&
                        e.target.value.trim() !== p.name
                      )
                        replace(i, {
                          x: p.x,
                          y: p.y,
                          depth: p.depth,
                          name: e.target.value,
                        });
                    }}
                  />
                </details>
              </div>
              <ObservationHistory
                key={`${p.id}:${p.x}:${p.y}`}
                label={p.id}
                reportThreshold={report.threshold}
                result={session.result}
                point={p}
                frame={frame}
                onDepth={(depth) =>
                  replace(i, { x: p.x, y: p.y, depth, name: p.name })
                }
                onFrame={setFrame}
              />
            </section>
          ))}
          {picking !== null && (
            <p className="sticky bottom-0 rounded-xl bg-sky-700 p-3 text-sm text-white shadow-lg">
              正在重新选择 P{picking + 1}
              ，请在上方二维地图的蓝色范围内单击位置。
            </p>
          )}
        </>
      )}
    </div>
  );
}

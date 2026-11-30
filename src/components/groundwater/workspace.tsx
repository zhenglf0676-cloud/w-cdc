"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Play, Pause, RotateCcw, Waves, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  example,
  scenarioSchema,
  type Scenario,
  type Simulation,
  type WorkerResponse,
} from "@/lib/groundwater/model";
const VolumeView = dynamic(() => import("./volume-view"), { ssr: false });
const PlanView = dynamic(() => import("./plan-view"), { ssr: false });
const MapView = dynamic(() => import("./map-view"), { ssr: false });
type FlatValues = Record<string, string>;
const fields = [
  ["length", "范围东西长（m）"],
  ["width", "范围南北宽（m）"],
  ["longitude", "中心经度（高德）"],
  ["latitude", "中心纬度（高德）"],
  ["days", "模拟时长（d）"],
  ["molecular", "分子扩散系数（m²/d）"],
] as const;
const layerFields = [
  ["thickness", "厚度（m）"],
  ["kh", "水平渗透系数（m/d）"],
  ["kv", "垂向渗透系数（m/d）"],
  ["porosity", "有效孔隙度"],
  ["alphaL", "纵向弥散度（m）"],
  ["alphaH", "水平横向弥散度（m）"],
  ["alphaV", "垂向弥散度（m）"],
  ["headLeft", "西侧边界水头（m）"],
  ["headRight", "东侧边界水头（m）"],
] as const;
const sourceFields = [
  ["x", "距西侧距离（m）"],
  ["y", "距南侧距离（m）"],
  ["depth", "地下释放深度（m）"],
  ["amount", "投加量"],
  ["duration", "持续释放时长（d）"],
] as const;
function flatten(s: Scenario) {
  const v: FlatValues = {};
  for (const [key] of fields) v[key] = String(s[key]);
  s.layers.forEach((l, i) => {
    v[`l${i}.name`] = l.name;
    for (const [key] of layerFields) v[`l${i}.${key}`] = String(l[key]);
  });
  for (const [key] of sourceFields) v[`source.${key}`] = String(s.source[key]);
  return v;
}
export default function GroundwaterWorkspace() {
  const [values, setValues] = useState<FlatValues>({}),
    [mode, setMode] = useState<"pulse" | "continuous">("continuous"),
    [result, setResult] = useState<Simulation | null>(null),
    [view, setView] = useState<"plan" | "volume" | "map">("plan"),
    [layer, setLayer] = useState(0),
    [frame, setFrame] = useState(0),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(0),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [cut, setCut] = useState(100),
    [visible, setVisible] = useState([true, true, true]),
    [satellite, setSatellite] = useState(false),
    [selected, setSelected] = useState<number | null>(null);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => {
    if (!playing || !result) return;
    const timer = setInterval(() => setFrame((n) => Math.min(60, n + 1)), 250);
    return () => clearInterval(timer);
  }, [playing, result]);
  useEffect(() => {
    if (frame === 60) setPlaying(false);
  }, [frame]);
  const pick = useCallback((id: number) => setSelected(id), []);
  function field(key: string, label: string) {
    return (
      <div key={key} className="space-y-1.5">
        <Label htmlFor={`gw-${key}`} className="text-xs text-slate-600">
          {label}
        </Label>
        <Input
          id={`gw-${key}`}
          type={key.endsWith("name") ? "text" : "number"}
          step="any"
          value={values[key] ?? ""}
          placeholder="请填写"
          disabled={busy}
          onChange={(e) => {
            setValues((v) => ({ ...v, [key]: e.target.value }));
            setDirty(true);
          }}
        />
      </div>
    );
  }
  function run() {
    setError("");
    setPlaying(false);
    let parsed: Scenario;
    try {
      const num = (key: string) => {
        const value = values[key];
        if (!value?.trim() || !Number.isFinite(Number(value)))
          throw new Error("请完整填写所有数值参数，或先载入示例参数。");
        return Number(value);
      };
      const scenario = {
        version: 1,
        ...Object.fromEntries(fields.map(([key]) => [key, num(key)])),
        layers: [0, 1, 2].map((i) => ({
          name: values[`l${i}.name`] ?? "",
          ...Object.fromEntries(
            layerFields.map(([key]) => [key, num(`l${i}.${key}`)]),
          ),
        })),
        source: {
          ...Object.fromEntries(
            sourceFields.map(([key]) => [
              key,
              key === "duration" && mode === "pulse" ? 1 : num(`source.${key}`),
            ]),
          ),
          mode,
        },
      };
      const validation = scenarioSchema.safeParse(scenario);
      if (!validation.success)
        throw new Error(
          validation.error.issues
            .map((i) => `${i.path.join(".")}：${i.message}`)
            .join("；"),
        );
      parsed = validation.data;
    } catch (e) {
      setError(e instanceof Error ? e.message : "参数不完整");
      return;
    }
    worker.current?.terminate();
    setBusy(true);
    setProgress(0);
    const w = new Worker(
      new URL("../../lib/groundwater/simulation.worker.ts", import.meta.url),
    );
    worker.current = w;
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const m = event.data;
      if (m.type === "progress") setProgress(m.value);
      else {
        setBusy(false);
        if (m.type === "error") setError(m.message);
        else {
          setResult(m.result);
          setFrame(0);
          setSelected(null);
          setDirty(false);
        }
        w.terminate();
        worker.current = null;
      }
    };
    w.onerror = () => {
      setError("计算线程启动失败，请重试。");
      setBusy(false);
      w.terminate();
      worker.current = null;
    };
    w.postMessage(parsed);
  }
  function exportScenario() {
    if (!result) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(result.scenario, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "groundwater-scenario-v1.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const snapshot = result?.frames[frame],
    cell = selected !== null ? result?.cells[selected] : null;
  return (
    <main className="p-4 md:p-7 space-y-6 max-w-[1800px] mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-widest text-teal-600 mb-2">
            GROUNDWATER TRANSPORT
          </p>
          <h1 className="text-2xl font-semibold text-slate-900">
            地下水污染模拟
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            设置三层地质与释放情景，观察污染物在平面和地下空间中的迁移。
          </p>
        </div>
        <span className="rounded-full bg-teal-50 px-4 py-2 text-xs text-teal-800">
          情景演示 · 参数手动填写
        </span>
      </div>
      <div className="grid xl:grid-cols-[350px_minmax(0,1fr)] gap-6 items-start">
        <Card>
          <CardContent className="p-5 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">模拟参数</h2>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setValues(flatten(example));
                  setMode(example.source.mode);
                  setDirty(true);
                }}
              >
                载入示例
              </Button>
            </div>
            <p className="text-xs leading-6 text-slate-500">
              示例坐标与参数仅用于展示。计算采用饱和、稳态水流与保守溶质假设，暂不考虑吸附和降解。
            </p>
            <details open>
              <summary className="cursor-pointer font-medium text-sm mb-4">
                研究范围
              </summary>
              <div className="grid grid-cols-2 gap-3">
                {fields.map(([key, label]) => field(key, label))}
              </div>
            </details>
            {[0, 1, 2].map((i) => (
              <details key={i}>
                <summary className="cursor-pointer font-medium text-sm mb-4">
                  {["上层", "中层", "下层"][i]}地质参数
                </summary>
                <div className="grid grid-cols-2 gap-3">
                  {field(`l${i}.name`, "地层名称")}
                  {layerFields.map(([key, label]) =>
                    field(`l${i}.${key}`, label),
                  )}
                </div>
              </details>
            ))}
            <details open>
              <summary className="cursor-pointer font-medium text-sm mb-4">
                污染源
              </summary>
              <div className="mb-4">
                <Label htmlFor="gw-mode">释放方式</Label>
                <select
                  id="gw-mode"
                  value={mode}
                  disabled={busy}
                  onChange={(e) => {
                    setMode(e.target.value as "pulse" | "continuous");
                    setDirty(true);
                  }}
                  className="mt-2 w-full border rounded-md p-2 text-sm"
                >
                  <option value="continuous">持续释放</option>
                  <option value="pulse">瞬时释放</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {sourceFields
                  .filter(([k]) => k !== "duration" || mode === "continuous")
                  .map(([key, label]) =>
                    field(
                      `source.${key}`,
                      key === "amount"
                        ? mode === "pulse"
                          ? "瞬时质量（g）"
                          : "投加速率（g/d）"
                        : label,
                    ),
                  )}
              </div>
              <p className="text-xs text-slate-500 mt-3">
                距离从研究范围西南角起算；深度自模型顶面向下为正。
              </p>
            </details>
            <div className="border-t pt-4 space-y-3">
              <Button
                className="w-full bg-teal-700 hover:bg-teal-800"
                disabled={busy}
                onClick={run}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Waves className="size-4" />
                )}
                {busy ? `计算中 ${Math.round(progress * 100)}%` : "运行模拟"}
              </Button>
              {busy && (
                <Button
                  className="w-full"
                  variant="outline"
                  onClick={() => {
                    worker.current?.terminate();
                    worker.current = null;
                    setBusy(false);
                  }}
                >
                  取消计算
                </Button>
              )}
              <p className="text-xs text-slate-500">
                后续支持文件导入；当前可导出已运行情景的 JSON 参数。
              </p>
            </div>
            {error && (
              <p
                role="alert"
                className="rounded-lg bg-red-50 p-3 text-sm text-red-700 break-words"
              >
                {error}
              </p>
            )}
          </CardContent>
        </Card>
        <div className="space-y-4 min-w-0">
          <Card>
            <CardContent className="p-4 md:p-5 space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["plan", "二维网格"],
                      ["map", "高德地图"],
                      ["volume", "三维地层"],
                    ] as const
                  ).map(([id, label]) => (
                    <Button
                      key={id}
                      variant={view === id ? "default" : "outline"}
                      size="sm"
                      onClick={() => setView(id)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!result}
                  onClick={exportScenario}
                >
                  <Download className="size-4" />
                  导出参数
                </Button>
              </div>
              {dirty && result && (
                <p className="text-sm text-amber-700 bg-amber-50 rounded-lg p-3">
                  参数已修改，下方仍显示上次运行结果。点击“运行模拟”更新。
                </p>
              )}
              {!result ? (
                <div className="min-h-[520px] rounded-2xl bg-gradient-to-br from-[#0c2935] to-[#155c64] flex items-center justify-center text-center p-8">
                  <div className="max-w-md text-white">
                    <Waves className="size-14 mx-auto mb-6 text-teal-200" />
                    <h2 className="text-2xl mb-3">从地层到污染羽</h2>
                    <p className="text-sm leading-7 text-white/70">
                      填写左侧参数，或载入示例后运行模拟。二维与三维共享同一套浓度结果。
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-4">
                    {view !== "volume" ? (
                      <>
                        <Label htmlFor="gw-layer">查看地层</Label>
                        <select
                          id="gw-layer"
                          value={layer}
                          onChange={(e) => {
                            setLayer(Number(e.target.value));
                            setSelected(null);
                          }}
                          className="rounded-md border px-3 py-2 text-sm"
                        >
                          {result.scenario.layers.map((l, i) => (
                            <option key={i} value={i}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                        {view === "map" && (
                          <label className="text-sm">
                            <input
                              type="checkbox"
                              checked={satellite}
                              onChange={(e) => setSatellite(e.target.checked)}
                            />{" "}
                            卫星底图
                          </label>
                        )}
                      </>
                    ) : (
                      <>
                        {result.scenario.layers.map((l, i) => (
                          <label key={i} className="text-xs">
                            <input
                              type="checkbox"
                              checked={visible[i]}
                              onChange={(e) =>
                                setVisible((v) =>
                                  v.map((b, n) =>
                                    n === i ? e.target.checked : b,
                                  ),
                                )
                              }
                            />{" "}
                            {l.name}
                          </label>
                        ))}
                        <label className="text-xs">
                          剖切保留 {cut}%
                          <input
                            aria-label="三维剖切保留比例"
                            type="range"
                            min="10"
                            max="100"
                            value={cut}
                            onChange={(e) => setCut(Number(e.target.value))}
                            className="ml-2 align-middle accent-teal-600"
                          />
                        </label>
                      </>
                    )}
                  </div>
                  {view === "volume" ? (
                    <VolumeView
                      result={result}
                      frame={frame}
                      cut={cut}
                      visible={visible}
                      onPick={pick}
                    />
                  ) : view === "map" ? (
                    <MapView
                      result={result}
                      frame={frame}
                      layer={layer}
                      satellite={satellite}
                    />
                  ) : (
                    <PlanView
                      result={result}
                      frame={frame}
                      layer={layer}
                      onPick={pick}
                    />
                  )}
                  <div className="flex items-center gap-3 text-xs text-slate-500">
                    <span>0</span>
                    <div className="h-2 rounded-full flex-1" style={{background:"linear-gradient(to right,rgb(38,104,205),rgb(30,188,194),rgb(148,214,110),rgb(255,198,73),rgb(230,68,58))"}} />
                    <span>{result.max.toPrecision(3)} mg/L</span>
                    <span>全时段固定色标</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Button
                      size="sm"
                      onClick={() => {
                        if (frame === 60) setFrame(0);
                        setPlaying(!playing);
                      }}
                    >
                      {playing ? (
                        <Pause className="size-4" />
                      ) : (
                        <Play className="size-4" />
                      )}
                      {playing ? "暂停" : "播放"}
                    </Button>
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label="回到初始时刻"
                      onClick={() => {
                        setFrame(0);
                        setPlaying(false);
                      }}
                    >
                      <RotateCcw className="size-4" />
                    </Button>
                    <Label htmlFor="gw-time" className="shrink-0">
                      第 {snapshot?.day.toFixed(1)} 天
                    </Label>
                    <input
                      id="gw-time"
                      aria-label="模拟时间"
                      type="range"
                      min="0"
                      max="60"
                      value={frame}
                      onChange={(e) => {
                        setPlaying(false);
                        setFrame(Number(e.target.value));
                      }}
                      className="w-full accent-teal-700"
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
          {result && snapshot && (
            <div className="grid sm:grid-cols-3 gap-3">
              {[
                ["域内污染质量", `${snapshot.mass.toFixed(2)} g`],
                [
                  "累计投加 / 流出",
                  `${snapshot.injected.toFixed(1)} / ${snapshot.exited.toFixed(1)} g`,
                ],
                [
                  "质量收支误差",
                  `${((Math.abs(snapshot.injected - snapshot.mass - snapshot.exited) / Math.max(1, snapshot.injected)) * 100).toExponential(2)} %`,
                ],
              ].map(([label, value]) => (
                <Card key={label}>
                  <CardContent className="p-4">
                    <p className="text-xs text-slate-500 mb-2">{label}</p>
                    <p className="font-medium text-slate-900 break-words">
                      {value}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          {cell && snapshot && selected !== null && (
            <Card>
              <CardContent className="p-5 text-sm space-y-2">
                <h3 className="font-semibold">
                  网格浓度 · {result?.scenario.layers[cell.layer].name}
                </h3>
                <p>
                  位置：东向 {cell.x.toFixed(1)} m，北向 {cell.y.toFixed(1)}{" "}
                  m，深度 {cell.depth.toFixed(1)} m
                </p>
                <p className="text-teal-700 font-semibold">
                  {snapshot.concentration[selected].toPrecision(4)} mg/L
                </p>
                <p className="text-xs text-slate-500">
                  点击值为所选网格浓度，二维颜色为本层厚度方向的加权平均。
                </p>
              </CardContent>
            </Card>
          )}
          <p className="text-xs leading-6 text-slate-500">
            西、东边界固定水头，其他边界不透水；进入边界的水浓度为零。地质层内继续划分垂向网格，计算考虑对流及弥散张量的对角项。示例结果用于理解迁移过程，实测预测需补充现场参数并校准。
          </p>
        </div>
      </div>
    </main>
  );
}

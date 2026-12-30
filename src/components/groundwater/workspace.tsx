"use client";
import { demos, demoScenario } from "@/lib/groundwater/demos";
import { preset, scheduleFrom } from "@/lib/groundwater/templates";
import { releaseProfile } from "@/lib/groundwater/release";
import { ReleaseEditor, ReleasePlayback } from "./release-editor";
import {
  underResolved,
  headDrafts,
  headName,
  parseHeads,
  type HeadDraft,
} from "@/lib/groundwater/boundary";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import {
  clearSimulationSession,
  setSimulationSession,
  SIMULATION_ANALYZE_EVENT,
} from "@/lib/groundwater/report-session";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Play,
  Pause,
  RotateCcw,
  Waves,
  Download,
  Loader2,
  Layers3,
  Plus,
  Trash2,
  Map as MapIcon,
  MapPin,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  scenarioSchema,
  type Scenario,
  type Simulation,
  type WorkerResponse,
} from "@/lib/groundwater/model";
const MapView = dynamic(() => import("./map-view"), { ssr: false });
import {
  toLocal,
  toGeographic,
  polygonArea,
  isSimplePolygon,
  polygonCenter,
  selectSourceGeometry,
  type Point,
  type MapDomain,
} from "@/lib/groundwater/geometry";
import {
  concentrationTick,
  layerDepths,
  soilColors,
} from "@/lib/groundwater/display";
import ObservationHistory from "./observation-history";
import {
  isObservationPoint,
  type ObservationPoint,
} from "@/lib/groundwater/observation";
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
] as const;
const sourceFields = [
  ["x", "距西侧距离（m）"],
  ["y", "距南侧距离（m）"],
  ["depth", "地下释放深度（m）"],
  ["amount", "投加量"],
  ["duration", "释放时长（d）"],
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
  const { session: authSession } = useAuth();
  const [simulationId, setSimulationId] = useState("");
  const [values, setValues] = useState<FlatValues>({
      length: "240",
      width: "160",
      longitude: "108.4",
      latitude: "30.8",
    }),
    [mode, setMode] = useState<"pulse" | "continuous">("continuous"),
    [result, setResult] = useState<Simulation | null>(null),
    [view, setView] = useState<"plan" | "volume">("plan"),
    [layer, setLayer] = useState(0),
    [frame, setFrame] = useState(0),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(0),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [cut, setCut] = useState(100),
    [visible, setVisible] = useState([true, true, true]),
    [split, setSplit] = useState(true),
    [gap, setGap] = useState(12),
    [opacity, setOpacity] = useState(22),
    [solo, setSolo] = useState(false);
  const [observation, setObservation] = useState<ObservationPoint | null>(null);
  const [observationPicking, setObservationPicking] = useState(false);
  const historyCard = useRef<HTMLDivElement>(null);
  const observationX = observation?.x,
    observationY = observation?.y;
  useEffect(() => {
    historyCard.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [observationX, observationY]);
  const [heads, setHeads] = useState(() => headDrafts());
  const [headDomain, setHeadDomain] = useState<MapDomain | null>(null);
  const [showHeads, setShowHeads] = useState(true);
  const [edit, setEdit] = useState<HeadDraft | null>(null);
  const [density, setDensity] = useState(1);
  const [vectors, setVectors] = useState("mass");
  const flow = vectors !== "off";
  const [flowAnimate, setFlowAnimate] = useState(true);
  const [enhance, setEnhance] = useState(true);
  const [layerCount, setLayerCount] = useState(3);
  const [dataOrigin, setDataOrigin] = useState<
    "manual" | "example" | "adjusted"
  >("manual");
  const [grid, setGrid] = useState<"standard" | "fine">("fine");
  const [footprint, setFootprint] = useState<Point[] | undefined>();
  const [useFlux, setUseFlux] = useState(true);
  const uniform = !!footprint && useFlux;
  const area =
    footprint &&
    footprint.every((p) => p.every(Number.isFinite)) &&
    isSimplePolygon(footprint)
      ? polygonArea(footprint)
      : NaN;
  const rate = area * Number(values["source.areaFlux"]);
  const [demo, setDemo] = useState(0);
  const suggested = useRef(false);
  const [draft, setDraft] = useState(() => preset());
  const continuous = uniform || mode === "continuous";
  const days = Number(values.days),
    duration = Number(values["source.duration"]),
    base = uniform ? rate : Number(values["source.amount"]);
  const preview = useMemo(() => {
    if (!continuous) return {};
    try {
      const schedule = scheduleFrom(draft);
      if (!days || !duration || !base) return {};
      return { profile: releaseProfile(schedule, days, duration, base) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "请检查释放函数" };
    }
  }, [draft, days, duration, base, continuous]);
  const lastFrame = (result?.frames.length ?? 1) - 1;
  const formatDose = (value: number) =>
    value > 0 && Number.isFinite(value)
      ? Number(value.toPrecision(7)).toLocaleString("zh-CN", {
          maximumSignificantDigits: 7,
        })
      : "—";
  const [ended, setEnded] = useState(false),
    [caseNumber, setCaseNumber] = useState(1),
    [sourceTool, setSourceTool] = useState<"point" | "polygon" | null>(null);
  const locked = busy || ended;
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => {
    if (!playing || !result) return;
    const timer = setInterval(
      () => setFrame((n) => Math.min(lastFrame, n + 1)),
      Math.max(80, 15000 / lastFrame),
    );
    return () => clearInterval(timer);
  }, [playing, result, lastFrame]);
  useEffect(() => {
    if (frame === lastFrame) setPlaying(false);
  }, [frame, lastFrame]);
  const lastDomain = useRef<MapDomain>({
    longitude: 108.4,
    latitude: 30.8,
    length: 240,
    width: 160,
  });
  const domain = useMemo<MapDomain>(() => {
    const number = (key: keyof MapDomain, min: number, max: number) => {
      const n = Number(values[key]);
      return values[key]?.trim() && Number.isFinite(n) && n >= min && n <= max
        ? n
        : lastDomain.current[key];
    };
    return {
      longitude: number("longitude", -180, 180),
      latitude: number("latitude", -85, 85),
      length: number("length", 20, 5000),
      width: number("width", 20, 5000),
    };
  }, [values]);
  useEffect(() => {
    lastDomain.current = domain;
  }, [domain]);
  const point = useMemo<Point | null>(
    () =>
      values["source.x"]?.trim() &&
      values["source.y"]?.trim() &&
      Number.isFinite(Number(values["source.x"])) &&
      Number.isFinite(Number(values["source.y"]))
        ? [Number(values["source.x"]), Number(values["source.y"])]
        : null,
    [values],
  );
  const geoPoint = point ? toGeographic(point, domain) : null;
  const strata = useMemo(
    () =>
      Array.from({ length: layerCount }, (_, i) => ({
        name: values[`l${i}.name`]?.trim() || `第${i + 1}层`,
        thickness: Number.isFinite(Number(values[`l${i}.thickness`]))
          ? Math.max(0, Math.min(1000, Number(values[`l${i}.thickness`]) || 0))
          : 0,
      })),
    [values, layerCount],
  );
  const depths = layerDepths(strata),
    totalDepth = depths.at(-1)?.bottom ?? 0;
  const validLayers = strata.every(
    (l) => Number.isFinite(l.thickness) && l.thickness > 0,
  );
  const displayedResult = dirty ? null : result;
  useEffect(() => {
    if (!displayedResult || !simulationId || !authSession?.user.id) return;
    setSimulationSession({
      ownerId: authSession.user.id,
      id: simulationId,
      result: displayedResult,
      origin: dataOrigin,
    });
    return () => clearSimulationSession(simulationId);
  }, [displayedResult, simulationId, authSession?.user.id, dataOrigin]);
  const pick = useCallback(
    (p: ObservationPoint) => {
      if (
        !displayedResult ||
        busy ||
        !observationPicking ||
        !isObservationPoint(p, displayedResult)
      )
        return;
      setObservation(p);
      setObservationPicking(false);
      setPlaying(false);
    },
    [displayedResult, busy, observationPicking],
  );
  function invalidate() {
    setDirty(true);
    setPlaying(false);
    setObservation(null);
    setObservationPicking(false);
  }
  function updateHeads(next: HeadDraft[]) {
    if (locked) return;
    setHeadDomain((prev) => prev ?? domain);
    setHeads(next);
    invalidate();
    setError("");
    setDataOrigin((v) => (v === "manual" ? v : "adjusted"));
  }
  function saveHead(remove = false) {
    if (!edit) return;
    const next = heads.filter((p) => p.at !== edit.at);
    if (!remove) next.push(edit);
    updateHeads(next.sort((a, b) => a.at - b.at));
    setEdit(null);
  }
  function changeLayers(remove?: number) {
    if (
      locked ||
      (remove === undefined && layerCount >= 8) ||
      (remove !== undefined && layerCount <= 1)
    )
      return;
    setValues((v) => {
      const next = { ...v };
      for (let i = 0; i < 8; i++) {
        delete next[`l${i}.name`];
        for (const [key] of layerFields) delete next[`l${i}.${key}`];
      }
      const indices = Array.from({ length: layerCount }, (_, i) => i).filter(
        (i) => i !== remove,
      );
      indices.forEach((old, i) => {
        next[`l${i}.name`] = v[`l${old}.name`] ?? `第${i + 1}层`;
        for (const [key] of layerFields)
          next[`l${i}.${key}`] = v[`l${old}.${key}`] ?? "";
      });
      if (remove === undefined)
        next[`l${layerCount}.name`] = `第${layerCount + 1}层`;
      return next;
    });
    const count = layerCount + (remove === undefined ? 1 : -1);
    setLayerCount(count);
    setVisible(Array(count).fill(true));
    setLayer(0);
    setSolo(false);
    invalidate();
    setDataOrigin((v) => (v === "manual" ? v : "adjusted"));
  }
  function fillExample(index = demo) {
    const example = demoScenario(index);
    setDemo(index);
    const keep = point && !suggested.current;
    suggested.current = !keep;
    setError("");
    setValues((v) => ({
      ...flatten(example),
      "source.areaFlux": "10",
      ...Object.fromEntries(
        (["longitude", "latitude", "length", "width"] as const).map((k) => [
          k,
          v[k] || String(example[k]),
        ]),
      ),
      ...(keep
        ? { "source.x": v["source.x"], "source.y": v["source.y"] }
        : {
            "source.x": String(
              (domain.length * example.source.x) / example.length,
            ),
            "source.y": String(
              (domain.width * example.source.y) / example.width,
            ),
          }),
    }));
    setHeadDomain(null);
    setHeads(
      demos[index].heads.map((h, i) => ({ at: i / 2, value: String(h) })),
    );
    setShowHeads(true);
    setLayerCount(example.layers.length);
    setLayer(0);
    setVisible(example.layers.map(() => true));
    setSolo(false);
    setUseFlux(true);
    setMode(example.source.mode);
    setDataOrigin("example");
    invalidate();
  }

  function chooseSource(points: Point[]) {
    if (locked) return;
    try {
      const source = selectSourceGeometry(points, domain);
      suggested.current = false;
      setValues((v) => ({
        ...v,
        ...Object.fromEntries(
          Object.entries(source.domain).map(([k, n]) => [k, String(n)]),
        ),
        "source.x": String(source.point[0]),
        "source.y": String(source.point[1]),
      }));
      setFootprint(source.footprint);
      if (source.footprint) setUseFlux(true);
      setSourceTool(null);
      invalidate();
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "释放源无效，请重新选取。");
    }
  }
  function sourceToolChange(tool: "point" | "polygon" | null) {
    if (locked) return;
    setSourceTool(tool);
    if (tool) {
      setValues((v) => ({ ...v, "source.x": "", "source.y": "" }));
      setFootprint(undefined);
      setError("");
      invalidate();
    }
  }
  function cancelCalculation() {
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setProgress(0);
  }
  function endSimulation() {
    cancelCalculation();
    setPlaying(false);
    setSourceTool(null);
    setObservationPicking(false);
    setEnded(true);
  }
  function newSimulation(reuse: boolean) {
    cancelCalculation();
    setValues(
      reuse
        ? { ...values, "source.x": "", "source.y": "" }
        : Object.fromEntries(
            Object.entries(domain).map(([k, n]) => [k, String(n)]),
          ),
    );
    setFootprint(undefined);
    setResult(null);
    setSimulationId("");
    setSourceTool(null);
    setEnded(false);
    setCaseNumber((n) => n + 1);
    setFrame(0);
    setPlaying(false);
    setDirty(false);
    setError("");
    setObservation(null);
    setObservationPicking(false);
    setView("plan");
    setLayer(0);
    setVisible(Array(reuse ? layerCount : 3).fill(true));
    setSolo(false);
    setSplit(true);
    setCut(100);
    setGap(12);
    setOpacity(22);
    setVectors("mass");
    setShowHeads(true);
    setDensity(1);
    setFlowAnimate(true);
    setEnhance(true);
    suggested.current = false;
    if (!reuse) {
      setDraft(preset());
      setDemo(0);
      setHeadDomain(null);
      setHeads(headDrafts());
      setLayerCount(3);
      setDataOrigin("manual");
      setMode("continuous");
      setGrid("fine");
    }
  }

  function editValue(key: string, value: string) {
    if (locked) return;
    setDataOrigin((v) => (v === "manual" ? v : "adjusted"));
    // Keep the selected source at its geographic position when changing the domain.
    if (
      ["length", "width", "longitude", "latitude"].includes(key) &&
      value.trim() &&
      Number.isFinite(Number(value))
    ) {
      const n = Number(value);
      const valid =
        key === "length" || key === "width"
          ? n >= 20 && n <= 5000
          : Math.abs(n) <= (key === "latitude" ? 85 : 180);
      if (valid && point) {
        const nextDomain = { ...domain, [key]: n };
        const nextPoint = toLocal(toGeographic(point, domain), nextDomain);
        setFootprint((p) =>
          p?.map((a) => toLocal(toGeographic(a, domain), nextDomain)),
        );
        setValues((v) => ({
          ...v,
          [key]: value,
          "source.x": String(nextPoint[0]),
          "source.y": String(nextPoint[1]),
        }));
        invalidate();
        return;
      }
    }
    if ((key === "source.x" || key === "source.y") && footprint) {
      const axis = key === "source.x" ? 0 : 1,
        previous = polygonCenter(footprint)[axis],
        next = Number(value);
      if (value.trim() && Number.isFinite(next) && Number.isFinite(previous))
        setFootprint((p) =>
          p?.map(
            (a) =>
              a.map((n, k) => (k === axis ? n + next - previous : n)) as Point,
          ),
        );
    }
    if (key === "source.x" || key === "source.y") suggested.current = false;
    setValues((v) => ({ ...v, [key]: value }));
    invalidate();
  }
  function field(key: string, label: string) {
    return (
      <div key={key} className="space-y-1.5">
        <Label htmlFor={`gw-${key}`} className="text-sm text-slate-600">
          {label}
        </Label>
        <Input
          id={`gw-${key}`}
          type={key.endsWith("name") ? "text" : "number"}
          step="any"
          value={values[key] ?? ""}
          placeholder="请填写"
          disabled={locked}
          onChange={(e) => {
            editValue(key, e.target.value);
          }}
        />
      </div>
    );
  }
  function run() {
    if (locked) return;
    if (sourceTool || !point) {
      setError(
        sourceTool
          ? "请先完成地图选源，或点击浏览地图取消绘制。"
          : "请先选择释放点或绘制多边形面源。",
      );
      return;
    }
    setError("");
    setPlaying(false);
    setObservationPicking(false);
    let parsed: Scenario;
    try {
      const num = (key: string) => {
        const value = values[key];
        if (!value?.trim() || !Number.isFinite(Number(value)))
          throw new Error("请完整填写所有数值参数，或先填入示例参数。");
        return Number(value);
      };
      if (uniform && (!(area >= 0.0001) || !Number.isFinite(area)))
        throw new Error("请检查面源顶点，确保多边形面积有效且边界不自交。");
      if (uniform && (!(rate > 0) || rate > 1e12))
        throw new Error("请填写正的面源释放强度，日总量不得超过 10¹² g/d。");
      const scenario = {
        version: 1,
        grid,
        ...Object.fromEntries(fields.map(([key]) => [key, num(key)])),
        surfaceBoundary: parseHeads(heads),
        layers: Array.from({ length: layerCount }, (_, i) => ({
          name: values[`l${i}.name`] ?? "",
          ...Object.fromEntries(
            layerFields.map(([key]) => [key, num(`l${i}.${key}`)]),
          ),
        })),
        source: {
          x: num("source.x"),
          y: num("source.y"),
          mode: uniform ? "continuous" : mode,
          depth: uniform ? 0 : num("source.depth"),
          amount: uniform ? rate : num("source.amount"),
          ...(uniform ? { areaFlux: num("source.areaFlux") } : {}),
          duration: !uniform && mode === "pulse" ? 1 : num("source.duration"),
          footprint,
          schedule: continuous ? scheduleFrom(draft) : undefined,
        },
      };
      const validation = scenarioSchema.safeParse(scenario);
      if (!validation.success)
        throw new Error(
          validation.error.issues
            .map((i) => {
              const path = i.path.map(String).join(".");
              const name =
                fields.find(([k]) => k === path)?.[1] ??
                (path === "source.footprint"
                  ? "多边形面源边界"
                  : path.startsWith("source")
                    ? "释放源参数"
                    : path.startsWith("layers")
                      ? "土层参数"
                      : path);
              return `${name}：${i.message}`;
            })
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
    let w: Worker;
    try {
      w = new Worker(
        new URL("../../lib/groundwater/simulation.worker.ts", import.meta.url),
      );
    } catch {
      setBusy(false);
      setError("计算线程启动失败，请重新运行。");
      return;
    }
    worker.current = w;
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (worker.current !== w) return;
      const m = event.data;
      if (m.type === "progress") setProgress(m.value);
      else {
        setBusy(false);
        if (m.type === "error") setError(m.message);
        else {
          setResult(m.result);
          setSimulationId(crypto.randomUUID());
          setFrame(0);
          setObservation(null);
          setObservationPicking(false);
          setVisible(m.result.scenario.layers.map(() => true));
          setLayer((v) => Math.min(v, m.result.scenario.layers.length - 1));
          setSolo(false);
          setView("plan");
          setPlaying(true);
          setDirty(false);
        }
        w.terminate();
        worker.current = null;
      }
    };
    w.onerror = () => {
      if (worker.current !== w) return;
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
  const snapshot = result?.frames[frame];
  return (
    <main className="p-4 md:p-7 space-y-6 max-w-[1800px] mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-widest text-teal-600 mb-2">
            GROUNDWATER TRANSPORT
          </p>
          <h1 className="text-2xl font-semibold text-slate-900">
            污染扩散工作台
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            地图选源、设置土层，先看平面扩散，再展开地下分层。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            className="rounded-full bg-teal-50 px-4 py-2 text-xs text-teal-800"
          >
            模拟 {caseNumber} ·{" "}
            {ended
              ? "本次已结束"
              : busy
                ? "计算中"
                : displayedResult
                  ? "计算完成"
                  : "待设置"}
          </span>
          {ended ? (
            <>
              <Button size="sm" onClick={() => newSimulation(true)}>
                沿用参数新建
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => newSimulation(false)}
              >
                空白新建
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !result}
              onClick={endSimulation}
            >
              结束本次模拟
            </Button>
          )}
        </div>
      </div>
      <div className="grid xl:grid-cols-[minmax(0,1fr)_370px] gap-6 items-start">
        <Card className="order-2 rounded-2xl border-slate-200/80 shadow-sm xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
          <CardContent className="p-5 space-y-5">
            {ended && (
              <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
                本次模拟已结束，可查看结果或导出参数。新建模拟会清空释放源和结果；沿用参数可继续调整，空白新建需重新填写。
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">模拟参数</h2>
              <Button
                variant="outline"
                size="sm"
                disabled={locked || sourceTool !== null}
                onClick={() => fillExample()}
              >
                填入演示参数
              </Button>
            </div>
            <div className="rounded-xl border border-teal-100 bg-teal-50/60 p-3 text-sm leading-6 text-teal-900">
              <div className="flex gap-2 mb-2">
                <select
                  aria-label="演示场景"
                  disabled={locked || sourceTool !== null}
                  className="min-w-0 flex-1 bg-white border rounded-lg px-2"
                  value={dataOrigin === "manual" ? -1 : demo}
                  onChange={(e) => fillExample(+e.target.value)}
                >
                  <option disabled value={-1}>
                    选择演示场景
                  </option>
                  {demos.map((d, i) => (
                    <option key={i} value={i}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locked || sourceTool !== null}
                  onClick={() =>
                    fillExample(
                      (demo +
                        1 +
                        Math.floor(Math.random() * (demos.length - 1))) %
                        demos.length,
                    )
                  }
                >
                  随机换一组
                </Button>
              </div>
              {dataOrigin !== "manual" && <p>{demos[demo].hint}</p>}
              <p className="font-medium">
                {dataOrigin === "manual"
                  ? "手动填写"
                  : dataOrigin === "example"
                    ? "演示参数"
                    : "演示参数 · 已修改"}
              </p>
              <p className="text-xs text-slate-600">
                切换场景会重填水头、土层及源强，保留手选位置、面源范围和释放规律。参数仅供演示。
              </p>
            </div>
            <details open>
              <summary className="cursor-pointer font-medium text-sm mb-4">
                释放源参数
              </summary>
              <div className="mb-4 rounded-xl bg-orange-50 p-3 text-sm space-y-2">
                <p className="font-medium text-orange-900">
                  {sourceTool === "polygon"
                    ? "正在绘制多边形面源"
                    : sourceTool === "point"
                      ? "正在选择释放点"
                      : footprint
                        ? "多边形面源"
                        : point
                          ? "点源"
                          : "尚未选择释放源"}
                </p>
                {geoPoint && (
                  <p className="text-sm text-slate-600">
                    中心经度 {geoPoint[0].toFixed(6)} · 纬度{" "}
                    {geoPoint[1].toFixed(6)}
                  </p>
                )}
                {footprint && (
                  <p className="text-sm text-slate-600">
                    释放面积{" "}
                    {Number.isFinite(area) ? formatDose(area) : "待填写"} m² ·{" "}
                    {footprint.length} 个顶点
                  </p>
                )}
                <p className="text-xs text-slate-500">
                  地图选择后自动填写，下面的数据仍可手动调整。
                </p>
                {footprint && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked}
                    onClick={() => {
                      setFootprint(undefined);
                      invalidate();
                    }}
                  >
                    改为中心点释放
                  </Button>
                )}
              </div>
              <div className="mb-4">
                <Label htmlFor="gw-mode">释放方式</Label>
                <select
                  id="gw-mode"
                  value={uniform ? "uniform" : mode}
                  disabled={locked}
                  onChange={(e) => {
                    const next = e.target.value;
                    setUseFlux(next === "uniform");
                    if (next === "pulse" || next === "continuous")
                      setMode(next);
                    invalidate();
                  }}
                  className="mt-2 w-full border rounded-md p-2 text-sm"
                >
                  {footprint && (
                    <option value="uniform">均匀持续释放 · 含水层顶部</option>
                  )}
                  <option value="continuous">
                    {footprint ? "按总量持续释放" : "持续释放"}
                  </option>
                  <option value="pulse">瞬时释放</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {sourceFields
                  .filter(([k]) =>
                    uniform
                      ? k === "x" || k === "y"
                      : k !== "duration" || mode === "continuous",
                  )
                  .map(([key, label]) =>
                    field(
                      `source.${key}`,
                      key === "amount"
                        ? mode === "pulse"
                          ? "源总质量（g）"
                          : "基础投加速率（g/d）"
                        : label,
                    ),
                  )}
                {uniform && (
                  <>
                    {field("source.areaFlux", "释放强度（g/(m²·d)）")}
                    {field("source.duration", "释放时长（d）")}
                  </>
                )}
              </div>
              {uniform && (
                <div
                  className="mt-3 rounded-xl bg-teal-50 p-3 text-sm text-teal-950"
                  aria-live="polite"
                >
                  <div className="flex justify-between">
                    <span>基础总速率</span>
                    <strong>{formatDose(rate)} g/d</strong>
                  </div>
                  <p className="mt-2 text-xs">
                    从最上层含水层顶部均匀投加，每平方米强度相同。
                  </p>
                </div>
              )}
              {continuous && (
                <ReleaseEditor
                  draft={draft}
                  locked={locked}
                  profile={preview.profile}
                  days={days}
                  error={preview.error}
                  change={(next) => {
                    setDraft(next);
                    invalidate();
                    setError("");
                    setDataOrigin((v) => (v === "manual" ? v : "adjusted"));
                  }}
                />
              )}
              {geoPoint && (
                <div className="grid grid-cols-2 gap-3 mt-3">
                  {([0, 1] as const).map((axis) => (
                    <div key={`${axis}-${geoPoint[axis]}`}>
                      <Label className="text-xs" htmlFor={`source-geo-${axis}`}>
                        {axis === 0 ? "源中心经度" : "源中心纬度"}
                      </Label>
                      <Input
                        id={`source-geo-${axis}`}
                        type="number"
                        step="any"
                        disabled={locked}
                        defaultValue={geoPoint[axis].toFixed(6)}
                        onBlur={(e) => {
                          if (!e.target.value.trim()) return;
                          const n = Number(e.target.value);
                          if (
                            !Number.isFinite(n) ||
                            Math.abs(n) > (axis === 0 ? 180 : 85)
                          ) {
                            setError("请输入有效的源坐标。");
                            return;
                          }
                          if (Math.abs(n - geoPoint[axis]) < 0.0000005) return;
                          const next: Point = [...geoPoint];
                          next[axis] = n;
                          if (footprint) {
                            const delta = n - geoPoint[axis];
                            chooseSource(
                              footprint.map((p) => {
                                const geo = toGeographic(p, domain);
                                geo[axis] += delta;
                                return geo;
                              }),
                            );
                          } else chooseSource([next]);
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
              {footprint && (
                <details className="mt-4">
                  <summary className="text-xs cursor-pointer">
                    手动调整面源边界（相对西南角，m）
                  </summary>
                  <div className="mt-3 space-y-2">
                    {footprint.map((p, i) => (
                      <div
                        key={i}
                        className="grid grid-cols-[30px_1fr_1fr] gap-2 items-center"
                      >
                        <span className="text-xs">{i + 1}</span>
                        {([0, 1] as const).map((axis) => (
                          <Input
                            key={axis}
                            type="number"
                            step="any"
                            aria-label={`顶点${i + 1}${axis === 0 ? "东向" : "北向"}位置`}
                            disabled={locked}
                            value={Number.isFinite(p[axis]) ? p[axis] : ""}
                            onChange={(e) => {
                              const n = e.target.valueAsNumber;
                              const next = footprint.map((a, k) =>
                                k === i
                                  ? (a.map((v, j) =>
                                      j === axis ? n : v,
                                    ) as Point)
                                  : a,
                              );
                              setFootprint(next);
                              if (next.every((a) => a.every(Number.isFinite))) {
                                const center = polygonCenter(next);
                                setValues((v) => ({
                                  ...v,
                                  "source.x": String(center[0]),
                                  "source.y": String(center[1]),
                                }));
                              }
                              invalidate();
                            }}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              <p className="text-xs text-slate-500 mt-3">
                位置从研究范围西南角起算；深度向下为正。面源边缘网格按实际覆盖面积投加。调整研究范围时保留源的地理位置，范围需覆盖整个源。
              </p>
            </details>
            <details open>
              <summary className="cursor-pointer font-medium text-sm mb-4">
                研究范围
              </summary>
              <div className="grid grid-cols-2 gap-3">
                {fields.map(([key, label]) => field(key, label))}
              </div>
            </details>
            <div className="mt-3 rounded-xl bg-teal-50/60 p-3">
              <div className="flex justify-between items-center text-sm font-medium">
                地表外围水头 · m
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locked || !!sourceTool}
                  onClick={() => {
                    setView("plan");
                    setObservationPicking(false);
                    setShowHeads(true);
                  }}
                >
                  地图编辑
                </Button>
              </div>
              <p className="text-xs text-slate-600">
                所有点使用同一高程基准。沿边线性插值，仅施加在最上层四周。深层水头自动求解。点击地图蓝色边线可加点，调整范围后点位随边界同比移动。
              </p>
              <div className="grid grid-cols-2 gap-2 my-3">
                {heads.map((p) => (
                  <label key={p.at} className="text-xs">
                    {headName(p.at)}
                    <div className="flex items-center">
                      <Input
                        type="number"
                        step="any"
                        disabled={locked}
                        value={p.value}
                        aria-label={"地表" + headName(p.at) + "固定水头（m）"}
                        onChange={(e) =>
                          updateHeads(
                            heads.map((v) =>
                              v === p ? { ...v, value: e.target.value } : v,
                            ),
                          )
                        }
                      />
                      {!Number.isInteger(p.at * 2) && (
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={locked}
                          aria-label={"删除" + headName(p.at)}
                          onClick={() =>
                            updateHeads(heads.filter((v) => v !== p))
                          }
                        >
                          ×
                        </Button>
                      )}
                    </div>
                  </label>
                ))}
              </div>
            </div>
            <section className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-sm">
                  土层结构 · {layerCount} 层
                </h3>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={locked || layerCount >= 8}
                  onClick={() => changeLayers()}
                >
                  <Plus className="size-3.5" />
                  添加土层
                </Button>
              </div>
              <p className="text-xs text-slate-500">
                从上至下排列，填写厚度后自动累计埋深。支持 1—8 层。
              </p>
              {depths.map((l, i) => (
                <details
                  key={i}
                  className="rounded-xl border border-slate-200 p-3"
                  open={i === layer}
                >
                  <summary
                    onClick={() => setLayer(i)}
                    className="cursor-pointer text-sm font-medium"
                  >
                    <span
                      className="mr-2 inline-block size-2.5 rounded-sm"
                      style={{ background: soilColors[i] }}
                    />
                    {l.name}
                    <span className="ml-2 font-normal text-slate-500">
                      {l.thickness > 0
                        ? `${l.top.toFixed(1)}—${l.bottom.toFixed(1)} m`
                        : "厚度待填写"}
                    </span>
                  </summary>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    {field(`l${i}.name`, "土层名称")}
                    {field(`l${i}.thickness`, "土层厚度（m）")}
                  </div>
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm text-teal-800">
                      土层物性
                    </summary>
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      {layerFields
                        .filter(([key]) => key !== "thickness")
                        .map(([key, label]) => field(`l${i}.${key}`, label))}
                    </div>
                  </details>
                  <Button
                    className="mt-3 text-slate-500"
                    size="sm"
                    variant="ghost"
                    disabled={locked || layerCount <= 1}
                    onClick={() => changeLayers(i)}
                  >
                    <Trash2 className="size-3.5" />
                    删除本层
                  </Button>
                </details>
              ))}
              <p className="text-sm text-slate-600">
                总深度{" "}
                <strong>
                  {validLayers ? `${totalDepth.toFixed(1)} m` : "待填写"}
                </strong>
              </p>
            </section>
            <section className="space-y-3 border-t pt-4">
              <h3 className="text-sm font-semibold">计算设置</h3>
              <Label htmlFor="gw-grid">计算网格</Label>
              <select
                id="gw-grid"
                value={grid}
                disabled={locked}
                onChange={(e) => {
                  setGrid(e.target.value as "standard" | "fine");
                  invalidate();
                }}
                className="w-full rounded-md border p-2 text-sm"
              >
                <option value="fine">较细 · 48 × 32 × {layerCount * 3}</option>
                <option value="standard">
                  快速 · 24 × 16 × {layerCount * 3}
                </option>
              </select>
              <p className="text-xs text-slate-500">
                每个地质层再细分 3
                个垂向计算单元。所有边界水头使用同一高程基准。
              </p>
            </section>
            <div className="border-t pt-4 space-y-3">
              {headDomain &&
                JSON.stringify(domain) !== JSON.stringify(headDomain) && (
                  <div
                    role="status"
                    className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900"
                  >
                    研究范围已变化，水头点已按相对位置移动。请核对水头是否仍适用于新边界。
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setHeadDomain(domain)}
                    >
                      已核对
                    </Button>
                  </div>
                )}
              {underResolved(heads, grid === "fine") && (
                <p
                  role="status"
                  className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900"
                >
                  相邻水头点间距小于一个网格。边界按网格面中心取值，局部变化可能无法分辨，请拉开点距或加密网格。
                </p>
              )}
              <Button
                className="w-full bg-teal-700 hover:bg-teal-800"
                disabled={
                  locked || sourceTool !== null || !point || !!preview.error
                }
                onClick={run}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Waves className="size-4" />
                )}
                {busy
                  ? `计算中 ${Math.round(progress * 100)}%`
                  : sourceTool
                    ? "请先完成选源"
                    : "运行模拟"}
              </Button>
              {busy && (
                <Button
                  className="w-full"
                  variant="outline"
                  onClick={cancelCalculation}
                >
                  取消计算
                </Button>
              )}
              <p className="text-xs text-slate-500">
                数据暂时保存在当前页面。后续文件导入将填入同一套参数表。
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
        <div className="space-y-4 min-w-0 order-1 xl:sticky xl:top-6">
          <Card>
            <CardContent className="p-4 md:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-slate-900">
                    {view === "plan" ? "平面污染扩散" : "地下土层分解"}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {view === "plan"
                      ? "日间矢量地图 · 当前土层厚度平均浓度"
                      : "土体与所属污染羽同步移动"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant={view === "plan" ? "default" : "outline"}
                    onClick={() => setView("plan")}
                  >
                    <MapIcon className="size-4" />
                    平面扩散
                  </Button>
                  <Button
                    size="sm"
                    variant={view === "volume" ? "default" : "outline"}
                    disabled={!validLayers}
                    onClick={() => {
                      setView("volume");
                      setSplit(true);
                    }}
                  >
                    <Layers3 className="size-4" />
                    土层拆分
                  </Button>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={!result || dirty}
                    aria-label="导出情景参数"
                    onClick={exportScenario}
                  >
                    <Download className="size-4" />
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {depths.map((l, i) => (
                  <button
                    key={i}
                    aria-pressed={layer === i}
                    onClick={() => {
                      setLayer(i);
                    }}
                    className={`rounded-xl border px-3 py-2 text-left text-sm transition-colors ${layer === i ? "border-teal-500 bg-teal-50 text-teal-900" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                  >
                    <span
                      className="mr-2 inline-block size-2 rounded-sm"
                      style={{ background: soilColors[i] }}
                    />
                    {l.name}
                    <span className="ml-2 text-xs opacity-70">
                      {l.thickness > 0
                        ? `${l.top.toFixed(1)}—${l.bottom.toFixed(1)} m`
                        : "待填写"}
                    </span>
                  </button>
                ))}
              </div>
              {dirty && result && (
                <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                  参数已修改，旧云图已隐藏。重新运行后更新扩散结果。
                </p>
              )}
              {view === "volume" && (
                <div className="flex flex-wrap items-center gap-4 rounded-xl bg-slate-50 p-3 text-sm">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSplit((v) => !v)}
                  >
                    {split ? "合拢土体" : "展开土层"}
                  </Button>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={solo}
                      onChange={(e) => setSolo(e.target.checked)}
                    />
                    仅看选中层
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={visible[layer] ?? true}
                      onChange={(e) =>
                        setVisible((v) =>
                          v.map((shown, i) =>
                            i === layer ? e.target.checked : shown,
                          ),
                        )
                      }
                    />
                    显示选中层
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    层间距 {gap} m
                    <input
                      aria-label="土层展开间距"
                      type="range"
                      min="0"
                      max="60"
                      value={gap}
                      disabled={!split}
                      onChange={(e) => setGap(Number(e.target.value))}
                      className="w-24 accent-teal-700"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    土体不透明度 {opacity}%
                    <input
                      aria-label="土体不透明度"
                      type="range"
                      min="5"
                      max="65"
                      value={opacity}
                      onChange={(e) => setOpacity(Number(e.target.value))}
                      className="w-24 accent-teal-700"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    剖切保留 {cut}%
                    <input
                      aria-label="三维剖切保留比例"
                      type="range"
                      min="10"
                      max="100"
                      value={cut}
                      onChange={(e) => setCut(Number(e.target.value))}
                      className="w-24 accent-teal-700"
                    />
                  </label>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-4 rounded-xl bg-sky-50/60 px-3 py-2 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showHeads}
                    onChange={(e) => setShowHeads(e.target.checked)}
                  />
                  水头标注
                </label>
                {displayedResult && (
                  <>
                    <select
                      className="bg-transparent"
                      aria-label="矢量显示"
                      value={vectors}
                      onChange={(e) => setVectors(e.target.value)}
                    >
                      <option value="mass">污染物迁移</option>
                      <option value="water">地下水流速</option>
                      <option value="off">关闭箭头</option>
                    </select>
                    <select
                      className="bg-transparent"
                      aria-label="箭头密度"
                      disabled={!flow}
                      value={density}
                      onChange={(e) => setDensity(Number(e.target.value))}
                    >
                      <option value={2}>稀疏</option>
                      <option value={1}>标准</option>
                      <option value={0}>密集</option>
                    </select>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={!flow}
                        checked={flowAnimate}
                        onChange={(e) => setFlowAnimate(e.target.checked)}
                      />
                      动态效果
                    </label>
                    {flow && (
                      <span className="text-xs text-slate-500">
                        箭长表示本帧相对强度，暂停同步冻结。
                        {view === "volume" && split && "橙色为层间交换。"}
                        动画速度仅供示意。
                      </span>
                    )}
                  </>
                )}
                {showHeads && (
                  <span className="text-xs text-teal-800">
                    {view === "volume"
                      ? "切回平面编辑地表水头"
                      : "浏览地图时点标签改水头，点蓝色边线加点（m）"}
                  </span>
                )}
              </div>
              {displayedResult && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-100 bg-white px-3 py-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setPlaying(false);
                      window.dispatchEvent(new Event(SIMULATION_ANALYZE_EVENT));
                    }}
                  >
                    让小水滴分析本次模拟
                  </Button>
                  <Button
                    size="sm"
                    variant={observationPicking ? "default" : "outline"}
                    disabled={busy}
                    onClick={() => {
                      setObservationPicking((v) => !v);
                      setPlaying(false);
                    }}
                  >
                    <MapPin className="size-4" />
                    {observationPicking
                      ? "取消选点"
                      : observation
                        ? "重新选点"
                        : "选取观测点"}
                  </Button>
                  <p role="status" className="text-xs text-slate-500">
                    {observationPicking
                      ? "单击地图范围或展开的土层，选取蓝色观测点M1。释放源保持不变。"
                      : observation
                        ? "蓝色M1为固定观测点，浓度曲线显示在下方。"
                        : "选一个位置，即可查看该点在整个模拟时段的浓度变化。"}
                  </p>
                </div>
              )}
              <MapView
                key={caseNumber}
                domain={domain}
                strata={strata}
                point={point}
                footprint={footprint}
                mode={view}
                split={split}
                enhance={enhance}
                flow={flow}
                flowAnimate={flowAnimate && playing && !ended}
                waterVectors={vectors === "water"}
                density={density}
                headPoints={
                  showHeads &&
                  view === "plan" &&
                  !observationPicking &&
                  !sourceTool
                    ? heads
                    : undefined
                }
                onHeadPoint={(at) => {
                  setPlaying(false);
                  setEdit(heads.find((p) => p.at === at) ?? { at, value: "" });
                }}
                gap={gap}
                opacity={opacity}
                solo={solo}
                cut={view === "volume" ? cut : 100}
                visible={visible}
                observation={displayedResult ? observation : null}
                observationPicking={
                  !!displayedResult && observationPicking && !busy
                }
                onPick={pick}
                onLayerSelect={(i) => {
                  setLayer(i);
                }}
                result={displayedResult}
                frame={frame}
                layer={layer}
                disabled={locked}
                onSourceToolChange={sourceToolChange}
                onSelect={chooseSource}
              />
              {!result && (
                <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
                  选择释放源后填写参数，或填入演示参数并运行。厚度填写完整后可提前查看土层拆分。
                </p>
              )}
              {displayedResult ? (
                <>
                  <div className="space-y-2 text-xs text-slate-500">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={enhance}
                        onChange={(e) => setEnhance(e.target.checked)}
                      />
                      增强低浓度显示（对数色阶）
                    </label>
                    <div
                      className="h-2 rounded-full"
                      style={{
                        background:
                          "linear-gradient(to right,rgb(38,104,205),rgb(30,188,194),rgb(148,214,110),rgb(255,198,73),rgb(230,68,58))",
                      }}
                    />
                    <div className="flex justify-between">
                      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                        <span key={t}>
                          {concentrationTick(
                            t,
                            displayedResult.max,
                            enhance,
                          ).toPrecision(3)}
                        </span>
                      ))}
                    </div>
                    <p>
                      mg/L · {enhance ? "对数" : "线性"}色阶 · 全时段固定 ·
                      不改变计算浓度
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Button
                      size="sm"
                      disabled={ended}
                      onClick={() => {
                        if (frame === lastFrame) setFrame(0);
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
                      max={lastFrame}
                      value={frame}
                      onChange={(e) => {
                        setPlaying(false);
                        setFrame(Number(e.target.value));
                      }}
                      className="w-full accent-teal-700"
                    />
                  </div>
                  {preview.profile &&
                    snapshot &&
                    displayedResult.scenario.source.schedule && (
                      <ReleasePlayback
                        profile={preview.profile}
                        days={days}
                        day={snapshot.day}
                        injected={snapshot.injected}
                        startHour={
                          displayedResult.scenario.source.schedule.startHour
                        }
                        onSeek={(p) => {
                          setPlaying(false);
                          setFrame(Math.round(p * lastFrame));
                        }}
                      />
                    )}
                </>
              ) : null}
              {displayedResult && observation && (
                <div ref={historyCard}>
                  <ObservationHistory
                    key={`${observation.x}-${observation.y}`}
                    result={displayedResult}
                    point={observation}
                    frame={frame}
                    onDepth={(depth) =>
                      setObservation((p) => (p ? { ...p, depth } : null))
                    }
                    onFrame={(next) => {
                      setPlaying(false);
                      setFrame(next);
                    }}
                  />
                </div>
              )}
            </CardContent>
          </Card>
          {displayedResult && snapshot && (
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
          <details className="rounded-xl border bg-white p-4 text-sm text-slate-600">
            <summary className="cursor-pointer font-medium">
              模型边界与云图含义
            </summary>
            <div className="mt-3 space-y-2 leading-6">
              <p>
                蓝色虚线框是所有土层共用的计算范围，范围外不继续求解。橙色面仅表示释放区域，污染物可以向区域外扩散；土层不会按面源边界裁剪。
              </p>
              <p>
                平面：所选土层的孔隙水体积加权平均浓度，不是所有土层的合计；三维：同一次计算中各层内部的浓度分布。土层拆分仅改变展示位置。
              </p>
              <p>
                水流边界：地表外围一组固定水头，按最上层四周网格面中心插值。深层四周及模型顶底均无通量。内部土层交界允许水流和溶质交换，按各层渗透系数与厚度计算通量。
              </p>
              <p>
                溶质边界：最上层四周外部浓度为零，流出和弥散流失计入质量收支；其余外边界零通量。当前采用饱和稳态水流、保守溶质、对角弥散近似；不包含非饱和入渗、吸附和降解。
              </p>
              <p>
                演示参数用于观察迁移，并非当地实测地层。实际场地预测需现场参数和校准。
              </p>
            </div>
          </details>
        </div>
      </div>
      <Dialog
        open={!!edit}
        onOpenChange={(open) => {
          if (!open) setEdit(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogTitle>
            地表外围 · {edit && headName(edit.at)}固定水头
          </DialogTitle>
          <DialogDescription>
            输入统一高程基准下的水头（m）。沿边界顺时针线性插值，模拟期间保持不变。
          </DialogDescription>
          {edit && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                saveHead();
              }}
            >
              <Input
                autoFocus
                required
                aria-label="水头（m）"
                type="number"
                step="any"
                value={edit.value}
                onChange={(e) => setEdit({ ...edit, value: e.target.value })}
              />
              <div className="flex gap-2 justify-end">
                {!Number.isInteger(edit.at * 2) &&
                  heads.some((p) => p.at === edit.at) && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => saveHead(true)}
                    >
                      删除加点
                    </Button>
                  )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEdit(null)}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  disabled={
                    locked ||
                    !edit.value.trim() ||
                    !Number.isFinite(Number(edit.value))
                  }
                >
                  保存
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}

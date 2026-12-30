import { z } from "zod";
import type { Simulation } from "./model";
import { toGeographic, type Point } from "./geometry";
import { observationHistory, type ObservationPoint } from "./observation";

const finite = z.number().finite();
export const simulationContextSchema = z
  .object({
    id: z.string().min(1).max(160),
    simulationId: z.string().min(1).max(80),
    threshold: finite.positive(),
    days: finite.positive().max(3650),
    endArea: finite.min(0),
    everArea: finite.min(0),
    maxDistance: finite.min(0),
    direction: z.string().max(30),
    touchesBoundary: z.boolean(),
    origin: z.enum(["manual", "example", "adjusted"]),
    points: z
      .array(
        z
          .object({
            id: z.string().max(4),
            name: z.string().max(100),
            reason: z.string().max(300),
            depth: finite.min(0),
            longitude: finite.min(-180).max(180),
            latitude: finite.min(-85).max(85),
            peak: finite.min(0),
            peakDay: finite.min(0),
            end: finite.min(0),
            firstDay: finite.min(0).nullable(),
            duration: finite.min(0),
            samples: z
              .array(
                z
                  .object({ day: finite.min(0), concentration: finite.min(0) })
                  .strict(),
              )
              .min(1)
              .max(241),
          })
          .strict(),
      )
      .max(3),
  })
  .strict()
  .superRefine((c, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (c.endArea > c.everArea) fail("结束范围不能超过全期范围。");
    if (c.points.length > 3) return;
    for (const p of c.points) {
      if (p.samples.length < 1 || p.samples.length > 241) continue;
      if (
        p.samples.some(
          (v, i) => v.day > c.days || (i > 0 && v.day <= p.samples[i - 1].day),
        )
      )
        fail("曲线时间须递增且位于模拟期内。");
      const peak = Math.max(...p.samples.map((v) => v.concentration));
      const peakDay = p.samples.find((v) => v.concentration === peak)!.day;
      const times = thresholdTimes(p.samples, c.threshold);
      if (
        p.peak !== peak ||
        p.peakDay !== peakDay ||
        p.end !== p.samples.at(-1)!.concentration ||
        p.firstDay !== times.firstDay ||
        Math.abs(p.duration - times.duration) > 1e-8
      )
        fail("点位统计须与固定深度曲线一致。");
    }
  });
export type SimulationContext = z.infer<typeof simulationContextSchema>;
export interface ReportPlace {
  name: string;
  x: number;
  y: number;
  category?: string;
}
export interface FocusPoint extends ObservationPoint {
  id: string;
  name: string;
  reason: string;
  manual: boolean;
  peak: number;
  peakDay: number;
  end: number;
  firstDay: number | null;
  duration: number;
  samples: Array<{ day: number; concentration: number }>;
}
export interface SimulationReport extends Omit<SimulationContext, "points"> {
  points: FocusPoint[];
  nx: number;
  ny: number;
  finalField: number[];
  endMask: boolean[];
  everMask: boolean[];
  peak: number;
}

/** Piecewise-linear crossings of the saved fixed-depth series, not the displayed color. */
export function thresholdTimes(
  samples: Array<{ day: number; concentration: number }>,
  threshold: number,
) {
  let firstDay: number | null =
    samples[0]?.concentration >= threshold ? samples[0].day : null;
  let duration = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i],
      dt = b.day - a.day;
    if (a.concentration >= threshold && b.concentration >= threshold)
      duration += dt;
    else if (a.concentration < threshold !== b.concentration < threshold) {
      const fraction =
        (threshold - a.concentration) / (b.concentration - a.concentration);
      const crossing = a.day + fraction * dt;
      if (a.concentration < threshold) {
        firstDay ??= crossing;
        duration += b.day - crossing;
      } else duration += crossing - a.day;
    }
  }
  return { firstDay, duration };
}

function sourceDistance(p: Point, s: Simulation["scenario"]) {
  const ring = s.source.footprint;
  if (!ring) return Math.hypot(p[0] - s.source.x, p[1] - s.source.y);
  let inside = false,
    distance = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
    const length = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = length
      ? Math.max(
          0,
          Math.min(
            1,
            ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) /
              length,
          ),
        )
      : 0;
    distance = Math.min(
      distance,
      Math.hypot(
        p[0] - a[0] - t * (b[0] - a[0]),
        p[1] - a[1] - t * (b[1] - a[1]),
      ),
    );
  });
  return inside ? 0 : distance;
}

export function buildSimulationReport(
  result: Simulation,
  options: {
    id: string;
    simulationId: string;
    threshold: number;
    origin: SimulationContext["origin"];
    places?: ReportPlace[];
    overrides?: Array<(ObservationPoint & { name?: string }) | undefined>;
  },
): SimulationReport {
  const { threshold } = options;
  if (!Number.isFinite(threshold) || threshold <= 0)
    throw new Error("请填写大于0的关注浓度（mg/L）。");
  const { nx, ny, nz, scenario: s, frames } = result,
    size = nx * ny;
  const finalField = Array<number>(size).fill(0),
    everField = Array<number>(size).fill(0),
    peakCell = Array<number>(size).fill(0);
  for (let f = 0; f < frames.length; f++)
    for (let k = 0; k < nz; k++)
      for (let a = 0; a < size; a++) {
        const id = k * size + a,
          c = frames[f].concentration[id];
        if (c > everField[a]) {
          everField[a] = c;
          peakCell[a] = id;
        }
        if (f === frames.length - 1) finalField[a] = Math.max(finalField[a], c);
      }
  const endMask = finalField.map((c) => c >= threshold),
    everMask = everField.map((c) => c >= threshold);
  const dx = s.length / nx,
    dy = s.width / ny;
  const edge = (a: number) =>
    a % nx === 0 || a % nx === nx - 1 || a < nx || a >= size - nx;
  let maxDistance = 0,
    xSum = 0,
    ySum = 0,
    weight = 0;
  for (let a = 0; a < size; a++) {
    const i = a % nx,
      j = Math.floor(a / nx);
    if (endMask[a]) {
      for (const x of [i * dx, (i + 1) * dx])
        for (const y of [j * dy, (j + 1) * dy])
          maxDistance = Math.max(maxDistance, sourceDistance([x, y], s));
      xSum += ((i + 0.5) * dx - s.source.x) * finalField[a];
      ySum += ((j + 0.5) * dy - s.source.y) * finalField[a];
      weight += finalField[a];
    }
  }
  const direction =
    !weight || Math.hypot(xSum / weight, ySum / weight) < Math.min(dx, dy) / 2
      ? "无明显偏向"
      : ["东", "东北", "北", "西北", "西", "西南", "南", "东南"][
          (Math.round(Math.atan2(ySum, xSum) / (Math.PI / 4)) + 8) % 8
        ];
  const column = (x: number, y: number) =>
    Math.max(0, Math.min(ny - 1, Math.floor(y / dy))) * nx +
    Math.max(0, Math.min(nx - 1, Math.floor(x / dx)));
  function focus(
    p: ObservationPoint,
    name: string,
    reason: string,
    manual = false,
  ): FocusPoint {
    const h = observationHistory(result, p),
      times = thresholdTimes(h.samples, threshold);
    return {
      x: p.x,
      y: p.y,
      depth: p.depth,
      id: "",
      name,
      reason,
      manual,
      peak: h.peak.concentration,
      peakDay: h.peak.day,
      end: h.samples.at(-1)!.concentration,
      ...times,
      samples: h.samples.map(({ day, concentration }) => ({
        day,
        concentration,
      })),
    };
  }
  const points: FocusPoint[] = [],
    separation = Math.max(dx * 2, dy * 2, Math.min(s.length, s.width) * 0.12);
  const distinct = (p: ObservationPoint) =>
    points.every((a) => Math.hypot(p.x - a.x, p.y - a.y) >= separation);
  const named = (options.places ?? [])
    .filter(
      (p) =>
        p.x >= 0 &&
        p.y >= 0 &&
        p.x <= s.length &&
        p.y <= s.width &&
        p.name.trim(),
    )
    .slice(0, 60)
    .map((p) => {
      const cell = result.cells[peakCell[column(p.x, p.y)]];
      return focus(
        { x: p.x, y: p.y, depth: cell.depth },
        p.name.slice(0, 100),
        "地图地点所在位置的地下模拟浓度达到关注值，建议优先核查；不代表该场所已实际受污染。",
      );
    })
    .filter((p) => p.peak >= threshold)
    .sort((a, b) => b.duration - a.duration || b.peak - a.peak);
  if (named.length) points.push(named[0]);
  const columns = everField.flatMap((c, a) =>
    c >= threshold
      ? [
          {
            a,
            cell: result.cells[peakCell[a]],
            distance: sourceDistance(
              [result.cells[peakCell[a]].x, result.cells[peakCell[a]].y],
              s,
            ),
          },
        ]
      : [],
  );
  const high = [...columns].sort((a, b) => everField[b.a] - everField[a.a]);
  const offSource = high.filter((p) => p.distance > Math.max(dx, dy));
  const hotspot = [...offSource, ...high].find((p) => distinct(p.cell));
  if (hotspot)
    points.push(
      focus(
        hotspot.cell,
        "高浓度观察点",
        hotspot.distance > Math.max(dx, dy)
          ? "源区外出现较高模拟浓度，需关注峰值及持续时间。"
          : "模拟高浓度集中在源区附近，需关注持续释放。",
      ),
    );
  const front = [...columns]
    .filter((p) => endMask[p.a])
    .sort((a, b) => b.distance - a.distance);
  const rising = front.filter((p) => {
    const id = peakCell[p.a];
    return (
      frames.at(-1)!.concentration[id] >
      frames[Math.max(0, frames.length - 4)].concentration[id] +
        Math.max(1e-10, threshold * 1e-5)
    );
  });
  const forward = [...rising, ...front].find((p) => distinct(p.cell));
  if (forward && points.length < 3)
    points.push(
      focus(
        forward.cell,
        "扩散前缘观察点",
        rising.includes(forward)
          ? "位于较远扩散前缘，模拟末段浓度仍在上升，建议跟踪后续变化。"
          : "位于较远扩散前缘，可作为边缘跟踪位置。",
      ),
    );
  for (const p of named) if (points.length < 3 && distinct(p)) points.push(p);
  for (let i = 0; i < Math.min(3, options.overrides?.length ?? 0); i++) {
    const p = options.overrides?.[i];
    if (p && i <= points.length)
      points[i] = focus(
        p,
        p.name?.trim().slice(0, 100) || "手动观察点",
        "用户指定的固定位置与深度；按本次仿真结果查询。",
        true,
      );
  }
  points.forEach((p, i) => {
    p.id = `P${i + 1}`;
  });
  return {
    id: options.id,
    simulationId: options.simulationId,
    threshold,
    days: s.days,
    origin: options.origin,
    endArea: endMask.filter(Boolean).length * dx * dy,
    everArea: everMask.filter(Boolean).length * dx * dy,
    maxDistance,
    direction,
    touchesBoundary: everMask.some((yes, a) => yes && edge(a)),
    points,
    nx,
    ny,
    finalField,
    endMask,
    everMask,
    peak: Math.max(...finalField),
  };
}

export function reportContext(
  report: SimulationReport,
  result: Simulation,
): SimulationContext {
  const {
    id,
    simulationId,
    threshold,
    days,
    endArea,
    everArea,
    maxDistance,
    direction,
    touchesBoundary,
    origin,
  } = report;
  return simulationContextSchema.parse({
    id,
    simulationId,
    threshold,
    days,
    endArea,
    everArea,
    maxDistance,
    direction,
    touchesBoundary,
    origin,
    points: report.points.map(
      ({
        id,
        name,
        reason,
        depth,
        peak,
        peakDay,
        end,
        firstDay,
        duration,
        samples,
        x,
        y,
      }) => {
        const [longitude, latitude] = toGeographic([x, y], result.scenario);
        return {
          id,
          name,
          reason,
          depth,
          peak,
          peakDay,
          end,
          firstDay,
          duration,
          samples,
          longitude,
          latitude,
        };
      },
    ),
  });
}

export function reportNarrative(c: SimulationContext) {
  const n = (x: number) => Number(x.toPrecision(4)).toString();
  const lines = [
    "【本次仿真结论】",
    `按关注浓度 ${n(c.threshold)} mg/L、全土层最大浓度投影统计，第 ${n(c.days)} 天范围约 ${n(c.endArea)} m²，整个模拟期曾达到关注值的范围约 ${n(c.everArea)} m²。`,
    c.endArea
      ? `结束时距释放源最远约 ${n(c.maxDistance)} m，范围相对源的偏移方向为${c.direction}。`
      : "结束时域内没有达到关注浓度的区域；这不表示此前未曾经过。",
    c.touchesBoundary
      ? "注意：关注区域触及计算边界，面积和最远距离只覆盖当前模型域，应扩大范围后再评估。"
      : "上述范围仅在当前模型域和模拟时段内有效。",
    "【重点位置】",
    ...c.points.map(
      (p) =>
        `${p.id} ${p.name}：地下${n(p.depth)} m，${p.peak > 0 ? `模拟期内峰值${n(p.peak)} mg/L（第${n(p.peakDay)}天）` : "本期模拟浓度均为0"}，${p.firstDay === null ? "本期未达到关注值" : `首次达到关注值约第${n(p.firstDay)}天，累计约${n(p.duration)}天`}。${p.reason}`,
    ),
    ...(!c.points.length
      ? ["当前未筛出达到关注值的合适重点位置，不强行补足点位。"]
      : []),
    "【口径】范围按已保存时刻的网格单元统计，边界精度受网格与时间间隔限制；首次达到时间和累计时长采用曲线分段线性估计。关注浓度由用户设定，不是自动判定的法定标准；以上为仿真预测，非实测污染结论。" +
      (c.origin !== "manual"
        ? "本次使用了演示或由演示修改的参数。"
        : "参数来自手动输入，未代表完成现场校准。"),
  ];
  return lines.join("\n");
}

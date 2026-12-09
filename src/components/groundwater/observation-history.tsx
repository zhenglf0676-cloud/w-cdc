"use client";

import { useEffect, useMemo, useState, useId } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChartContainer } from "@/components/ui/chart";
import { toGeographic } from "@/lib/groundwater/geometry";
import {
  formatConcentration,
  observationHistory,
  type ObservationPoint,
} from "@/lib/groundwater/observation";
import type { Simulation } from "@/lib/groundwater/model";

export default function ObservationHistory({
  result,
  point,
  frame,
  onDepth,
  onFrame,
  label = "M1",
  reportThreshold,
}: {
  result: Simulation;
  point: ObservationPoint;
  frame: number;
  onDepth: (depth: number) => void;
  onFrame: (frame: number) => void;
  label?: string;
  reportThreshold?: number;
}) {
  const depthId = useId();
  const [depth, setDepth] = useState(String(Number(point.depth.toFixed(2))));
  const [error, setError] = useState("");
  useEffect(() => {
    setDepth(String(Number(point.depth.toFixed(2))));
    setError("");
  }, [point]);
  const history = useMemo(
    () => observationHistory(result, point),
    [result, point],
  );
  const total = result.scenario.layers.reduce((sum, l) => sum + l.thickness, 0);
  const current = history.samples[frame] ?? history.samples[0];
  const geo = toGeographic([point.x, point.y], result.scenario);
  const day = (n: number) => Number(n.toFixed(2)).toString();
  function applyDepth() {
    const n = Number(depth);
    if (!depth.trim() || !Number.isFinite(n) || n < 0 || n > total) {
      setError(
        `请输入0—${total} m内的深度，当前曲线仍为地下${day(point.depth)} m。`,
      );
      return;
    }
    setError("");
    if (n !== point.depth) onDepth(n);
  }
  return (
    <Card className="border-sky-200/80 shadow-sm">
      <CardContent className="space-y-4 p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="font-semibold text-slate-900">
              <span className="mr-2 rounded-md bg-sky-600 px-2 py-1 text-xs text-white">
                {label}
              </span>
              浓度历时曲线
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              {result.scenario.layers[history.layer].name} · 地下{" "}
              {day(point.depth)} m
            </p>
            <p className="mt-1 text-xs text-slate-500">
              虚拟观测点 · 经度 {geo[0].toFixed(6)}，纬度 {geo[1].toFixed(6)}
            </p>
          </div>
          <div className="w-44 space-y-1.5">
            <Label htmlFor={depthId}>观测深度（m）</Label>
            <Input
              id={depthId}
              type="number"
              min={0}
              max={total}
              step="any"
              value={depth}
              onChange={(e) => setDepth(e.target.value)}
              onBlur={applyDepth}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              aria-invalid={!!error}
              aria-describedby={`${depthId}-help`}
            />
            <p id={`${depthId}-help`} className="text-xs text-slate-500">
              回车或移开光标更新曲线
            </p>
          </div>
        </div>
        {error && (
          <p
            role="alert"
            className="rounded-lg bg-red-50 p-2 text-sm text-red-700"
          >
            {error}
          </p>
        )}
        <div className="grid grid-cols-3 gap-3 rounded-xl bg-sky-50/70 p-3">
          {[
            [
              `当前浓度 · 第${day(current.day)}天`,
              `${formatConcentration(current.concentration)} mg/L`,
            ],
            [
              "模拟期内峰值",
              `${formatConcentration(history.peak.concentration)} mg/L`,
            ],
            [
              "峰值出现时间",
              history.peak.concentration > 0
                ? `第 ${day(history.peak.day)} 天`
                : "—",
            ],
          ].map(([name, value]) => (
            <div key={name}>
              <p className="text-xs text-slate-500">{name}</p>
              <p className="mt-1 break-words text-sm font-semibold text-slate-800">
                {value}
              </p>
            </div>
          ))}
        </div>
        <div
          tabIndex={0}
          role="group"
          aria-label="观测点浓度曲线，点击曲线或使用左右方向键切换模拟时刻"
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              onFrame(
                Math.max(
                  0,
                  Math.min(
                    history.samples.length - 1,
                    frame + (e.key === "ArrowLeft" ? -1 : 1),
                  ),
                ),
              );
            }
          }}
        >
          <ChartContainer
            config={{
              concentration: { label: `${label}浓度`, color: "#0284c7" },
            }}
            className="h-[260px] w-full aspect-auto"
          >
            <LineChart
              data={history.samples}
              margin={{ top: 24, right: 18, bottom: 20, left: 4 }}
              accessibilityLayer
              onClick={(s) => {
                const index = s?.activeTooltipIndex;
                if (
                  typeof index === "number" &&
                  Number.isInteger(index) &&
                  index >= 0 &&
                  index < history.samples.length
                )
                  onFrame(index);
              }}
            >
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="day"
                type="number"
                domain={[0, result.scenario.days]}
                tickFormatter={day}
                minTickGap={30}
                label={{
                  value: "模拟时间（d）",
                  position: "insideBottom",
                  offset: -12,
                }}
              />
              <YAxis
                domain={[
                  0,
                  Math.max(history.peak.concentration, reportThreshold ?? 0) > 0
                    ? Math.max(
                        history.peak.concentration,
                        reportThreshold ?? 0,
                      ) * 1.12
                    : 1,
                ]}
                width={62}
                tickFormatter={formatConcentration}
                label={{
                  value: "浓度（mg/L）",
                  angle: -90,
                  position: "insideLeft",
                  offset: 0,
                }}
              />
              <Tooltip
                formatter={(value) => [
                  `${formatConcentration(Number(value))} mg/L`,
                  `${label}浓度`,
                ]}
                labelFormatter={(value) => `第 ${day(Number(value))} 天`}
                contentStyle={{ borderRadius: 12, fontSize: 12 }}
              />
              <Line
                type="linear"
                dataKey="concentration"
                stroke="#0284c7"
                strokeWidth={2.5}
                dot={false}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
              {reportThreshold !== undefined && (
                <ReferenceLine
                  y={reportThreshold}
                  stroke="#ef4444"
                  strokeDasharray="6 4"
                  label={{
                    value: "关注值",
                    position: "insideTopRight",
                    fontSize: 11,
                  }}
                />
              )}
              <ReferenceLine
                x={current.day}
                stroke="#475569"
                strokeDasharray="4 4"
              />
              <ReferenceDot
                x={current.day}
                y={current.concentration}
                r={4}
                fill="#0284c7"
                stroke="white"
              />
            </LineChart>
          </ChartContainer>
        </div>
        <p className="text-xs leading-5 text-slate-500">
          {reportThreshold !== undefined
            ? "竖线对应曲线查询时刻；点击曲线可查询各时刻浓度，报告地图始终显示模拟结束时范围。曲线为固定深度的网格插值浓度，地图为全土层最大浓度投影；红色虚线为用户关注值，均非实测数据。"
            : "完整曲线始终显示，竖线对应地图当前时刻；点击曲线可跳转时间。曲线为指定深度的模拟网格插值浓度，平面云图为土层平均浓度，二者含义不同；均非实测数据。"}
        </p>
        {history.peak.concentration === 0 && (
          <p className="text-sm text-slate-600">
            该观测点在本次模拟时段内的浓度均为0。
          </p>
        )}
      </CardContent>
    </Card>
  );
}

"use client";
import { useMemo, useRef, useState } from "react";
import { preset, templates, type Draft } from "@/lib/groundwater/templates";
import type { Profile } from "@/lib/groundwater/release";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const fmt = (x: number) =>
  Number(x.toPrecision(5)).toLocaleString("zh-CN", {
    maximumSignificantDigits: 5,
  });
export function ReleaseGraph({
  profile,
  hours,
  position,
  onSeek,
}: {
  profile: Profile;
  hours: number;
  position?: number;
  onSeek?: (fraction: number) => void;
}) {
  // Preserve narrow peaks when several release intervals share a pixel.
  const path = useMemo(() => {
    const { times, rates, maximum } = profile;
    const y = (rate: number) => 64 - (60 * rate) / (maximum || 1);
    let d = "M0 64",
      i = 0;
    for (let x = 0; x < 480; x++) {
      const a = (x * hours) / 480,
        b = ((x + 1) * hours) / 480;
      while (times[i + 1] <= a) i++;
      let low = rates[i] ?? 0,
        high = low;
      while (times[i + 1] < b) {
        i++;
        low = Math.min(low, rates[i] ?? 0);
        high = Math.max(high, rates[i] ?? 0);
      }
      d += " H" + x + " V" + y(low).toFixed(2) + " V" + y(high).toFixed(2);
    }
    return d + " H480 V64 Z";
  }, [profile, hours]);
  return (
    <div>
      <svg
        viewBox="0 0 480 68"
        preserveAspectRatio="none"
        className="w-full h-20"
        role="img"
        aria-label="总释放速率随时间变化"
      >
        <path
          d="M0 4H480M0 34H480M0 64H480"
          stroke="#cbd5e1"
          strokeDasharray="3 4"
        />
        <path
          d={path}
          stroke="#0d9488"
          fill="#14b8a629"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        {position !== undefined && (
          <line
            x1={position * 480}
            x2={position * 480}
            y1="0"
            y2="68"
            stroke="#ea580c"
            strokeWidth="2"
          />
        )}
      </svg>
      {onSeek && (
        <input
          aria-label="定位释放曲线时间"
          type="range"
          className="block -mt-20 relative w-full h-20 cursor-crosshair opacity-0 focus-visible:opacity-30"
          min={0}
          max={profile.frameCount}
          step={1}
          value={Math.round((position ?? 0) * profile.frameCount)}
          onChange={(e) => onSeek(+e.target.value / profile.frameCount)}
        />
      )}
      <div className="flex justify-between text-xs text-slate-500">
        <span>0 h</span>
        <span>{hours > 72 ? fmt(hours / 24) + " 天" : fmt(hours) + " h"}</span>
      </div>
    </div>
  );
}

export function ReleaseEditor({
  draft,
  change,
  locked,
  profile,
  error,
  days,
}: {
  draft: Draft;
  change: (d: Draft) => void;
  locked: boolean;
  profile?: Profile;
  error?: string;
  days: number;
}) {
  const { index, clock, fields, formula } = draft;
  const [zoom, setZoom] = useState(true);
  const ref = useRef<HTMLTextAreaElement>(null);
  function custom(text: string) {
    change({ ...draft, index: -1, formula: text });
  }
  return (
    <fieldset
      disabled={locked}
      className="mt-4 min-w-0 space-y-3 rounded-xl border border-slate-200 p-3 text-sm"
    >
      <div className="grid grid-cols-[1.3fr_1fr] gap-2">
        <label>
          释放规律
          <select
            className="block w-full rounded-md border p-2 mt-1"
            value={index}
            onChange={(e) => {
              const n = +e.target.value;
              if (n === -1) custom(formula);
              else change({ ...preset(n), clock });
            }}
          >
            {templates.map((v, i) => (
              <option key={i} value={i}>
                {v.name}
              </option>
            ))}
            <option value={-1}>自定义函数</option>
          </select>
        </label>
        <label>
          模拟起始时刻
          <Input
            type="time"
            className="mt-1"
            value={clock}
            onChange={(e) => change({ ...draft, clock: e.target.value })}
          />
        </label>
      </div>
      {index >= 0 && fields.length > 0 && (
        <div className="grid grid-cols-2 gap-2 text-xs">
          {templates[index].fields.map(([name], i) => (
            <label key={i}>
              {name}
              <Input
                type="number"
                min={0}
                step="any"
                value={fields[i]}
                onChange={(e) => {
                  const next = fields.slice();
                  next[i] = e.target.value;
                  change({
                    ...draft,
                    fields: next,
                    formula: templates[index].build(next),
                  });
                }}
              />
            </label>
          ))}
        </div>
      )}
      <p className="text-xs leading-5 text-slate-600">
        实际速率 = 基础速率 × f(t)，到达释放时长后停止。
      </p>
      {index >= 0 ? (
        <button
          type="button"
          className="block text-left text-xs text-teal-800 break-all"
          onClick={() => custom(formula)}
        >
          编辑数学函数 · <code>{formula}</code>
        </button>
      ) : (
        <>
          <textarea
            ref={ref}
            aria-label="释放倍率函数"
            className="w-full rounded-lg border p-2 font-mono"
            maxLength={256}
            rows={3}
            value={formula}
            onChange={(e) => custom(e.target.value)}
          />
          <div className="flex flex-wrap gap-1">
            {[
              "if(t<24,1,0)",
              "hour",
              "day",
              "sin(t)",
              "exp(-t)",
              "mod(t,24)",
            ].map((s) => (
              <button
                key={s}
                type="button"
                className="rounded bg-slate-100 px-2 py-1 text-xs"
                onClick={() => {
                  const el = ref.current;
                  if (!el) return;
                  const start = el.selectionStart;
                  custom(
                    formula.slice(0, start) +
                      s +
                      formula.slice(el.selectionEnd),
                  );
                  requestAnimationFrame(() => {
                    el.focus();
                    el.setSelectionRange(start + s.length, start + s.length);
                  });
                }}
              >
                {s}
              </button>
            ))}
          </div>
          <p className="text-xs leading-5 text-slate-600">
            t 为已过小时，day 为已过天数，hour 为当天小时。可用
            pi、四则运算、^、比较、&amp;&amp;、||、if、sin、cos、exp、sqrt、abs、min、max、mod。倍率须为非负数。
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
      {profile && (
        <div className="space-y-2 text-xs">
          <div className="flex justify-between items-center">
            <strong>总速率 · g/d</strong>
            {days > 2 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setZoom(!zoom)}
              >
                {zoom ? "查看全程" : "看前 48 小时"}
              </Button>
            )}
          </div>
          <ReleaseGraph
            profile={profile}
            hours={Math.min(days * 24, zoom ? 48 : Infinity)}
          />
          <div className="grid grid-cols-2 gap-y-2 tabular-nums">
            <span>峰值 {fmt(profile.maximum)} g/d</span>
            <span>全期均值 {fmt(profile.average)} g/d</span>
            <span>释放 {fmt(profile.active)} h</span>
            <strong>累计 {fmt(profile.total)} g</strong>
          </div>
          {!profile.total && (
            <p className="text-amber-800">
              当前模拟期内没有释放，请检查时间条件。
            </p>
          )}
          {index < 0 && (
            <p className="text-slate-500">
              数值积分间隔约 {fmt(profile.step * 60)}{" "}
              分钟。极短脉冲请用间歇模板或直接用 t 设置起止时间。
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}

export function ReleasePlayback({
  profile,
  days,
  day,
  startHour,
  injected,
  onSeek,
}: {
  profile: Profile;
  days: number;
  day: number;
  startHour: number;
  injected: number;
  onSeek: (fraction: number) => void;
}) {
  const h = day * 24,
    minutes = Math.round((startHour + h) * 60) % 1440;
  const clock = [Math.floor(minutes / 60), minutes % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  const rate = profile.rate(h);
  return (
    <div className="rounded-xl bg-teal-50/60 px-3 py-2 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>
          已过 {fmt(h)} h · {clock}
        </strong>
        <span>
          {rate ? "释放中" : "停止释放"} · {fmt(rate)} g/d
        </span>
        <span>累计 {fmt(injected)} g</span>
      </div>
      <ReleaseGraph
        profile={profile}
        hours={days * 24}
        position={day / days}
        onSeek={onSeek}
      />
    </div>
  );
}

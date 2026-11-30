"use client";
import { useEffect, useRef } from "react";
import { rgb, type Simulation } from "@/lib/groundwater/model";
export default function PlanView({
  result,
  frame,
  layer,
  onPick,
}: {
  result: Simulation;
  frame: number;
  layer: number;
  onPick: (id: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    function draw() {
      if (!canvas || !ctx) return;
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        dpr = Math.min(devicePixelRatio, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#0c2935";
      ctx.fillRect(0, 0, w, h);
      const values = result.frames[frame].concentration;
      for (let j = 0; j < result.ny; j++)
        for (let i = 0; i < result.nx; i++) {
          let mass = 0,
            pore = 0;
          for (let k = layer * 3; k < layer * 3 + 3; k++) {
            const a = (k * result.ny + j) * result.nx + i;
            mass += values[a] * result.cells[a].pore;
            pore += result.cells[a].pore;
          }
          const c = mass / pore,
            col = rgb(c, result.max);
          ctx.fillStyle =
            c > result.max * 0.001 ? `rgb(${col.join(",")})` : "#163c49";
          ctx.fillRect(
            (i * w) / result.nx,
            ((result.ny - 1 - j) * h) / result.ny,
            w / result.nx - 1,
            h / result.ny - 1,
          );
        }
      const s = result.scenario;
      if (s.source.footprint) {
        ctx.beginPath();
        s.source.footprint.forEach(([x, y], i) => {
          if (i === 0) ctx.moveTo((x / s.length) * w, (1 - y / s.width) * h);
          else ctx.lineTo((x / s.length) * w, (1 - y / s.width) * h);
        });
        ctx.closePath();
        ctx.strokeStyle = "#fb923c";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(
        (s.source.x / s.length) * w,
        (1 - s.source.y / s.width) * h,
        6,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.font = "13px sans-serif";
      ctx.fillText(
        s.source.footprint ? "面源中心" : "释放点",
        (s.source.x / s.length) * w + 10,
        (1 - s.source.y / s.width) * h,
      );
    }
    draw();
    return () => observer.disconnect();
  }, [result, frame, layer]);
  return (
    <div className="relative">
      <canvas
        ref={ref}
        className="w-full h-[520px] rounded-2xl"
        aria-label="二维地层平均浓度图，横轴向东，纵轴向北"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect(),
            i = Math.min(
              result.nx - 1,
              Math.floor(((e.clientX - r.left) / r.width) * result.nx),
            ),
            j = Math.max(
              0,
              result.ny -
                1 -
                Math.floor(((e.clientY - r.top) / r.height) * result.ny),
            );
          onPick(((layer * 3 + 1) * result.ny + j) * result.nx + i);
        }}
      />
      <p className="absolute bottom-4 left-4 text-xs text-white/75">
        北 ↑ · 东 → · 色彩表示本地层孔隙水体积加权平均浓度
      </p>
    </div>
  );
}

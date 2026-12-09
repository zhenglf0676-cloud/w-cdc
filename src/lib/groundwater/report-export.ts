"use client";
import type { SimulationReport } from "./report";
import { formatConcentration } from "./observation";

export function downloadDataUrl(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
}
export function downloadReportCurves(report: SimulationReport) {
  const canvas = document.createElement("canvas");
  canvas.width = 1400;
  canvas.height = 100 + report.points.length * 350;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前浏览器无法导出图表。");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("小水滴 · 重点位置浓度历时曲线", 40, 36);
  ctx.font = "16px sans-serif";
  ctx.fillText(
    `本次仿真 · 关注浓度 ${report.threshold} mg/L · 各点固定地下深度 · 非实测数据`,
    40,
    68,
  );
  report.points.forEach((point, index) => {
    const top = 125 + index * 350,
      left = 110,
      width = 1220,
      height = 215;
    const max = Math.max(point.peak, report.threshold) * 1.12;
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 18px sans-serif";
    ctx.fillText(
      `${point.id} · ${point.name} · 地下${point.depth.toFixed(2)} m`,
      40,
      top - 15,
      1300,
    );
    ctx.font = "14px sans-serif";
    for (let tick = 0; tick <= 4; tick++) {
      const y = top + height - (tick / 4) * height;
      ctx.strokeStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(left + width, y);
      ctx.stroke();
      ctx.fillStyle = "#475569";
      ctx.fillText(formatConcentration((tick / 4) * max), 25, y + 5);
      const x = left + (tick / 4) * width;
      ctx.fillText(
        `${Number(((report.days * tick) / 4).toFixed(2))}`,
        x - 8,
        top + height + 23,
      );
    }
    ctx.fillStyle = "#475569";
    ctx.fillText("浓度 mg/L", 25, top - 1);
    ctx.fillText("时间 d", 1280, top + height + 45);
    ctx.strokeStyle = "#ef4444";
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(left, top + height * (1 - report.threshold / max));
    ctx.lineTo(left + width, top + height * (1 - report.threshold / max));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = ["#0284c7", "#0d9488", "#7c3aed"][index];
    ctx.lineWidth = 3;
    ctx.beginPath();
    point.samples.forEach((s, i) => {
      const x = left + (s.day / report.days) * width,
        y = top + height * (1 - s.concentration / max);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = "#475569";
    ctx.fillText(
      `${point.peak > 0 ? `峰值 ${formatConcentration(point.peak)} mg/L（第${point.peakDay.toFixed(2)}天）` : "本期模拟浓度均为0"} · 红色虚线为用户关注浓度`,
      left,
      top + height + 67,
    );
  });
  downloadDataUrl(
    canvas.toDataURL("image/png"),
    "本次仿真_重点位置浓度曲线.png",
  );
}

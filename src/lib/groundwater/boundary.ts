import type { MapDomain, Point } from "./geometry";

// Clockwise from NW. Each side spans one unit, including on rectangular domains.
export interface HeadControl {
  at: number;
  head: number;
}
export interface HeadDraft {
  at: number;
  value: string;
}
const names = ["西北", "北", "东北", "东", "东南", "南", "西南", "西"];
export function headName(at: number) {
  return (
    names[at * 2] ??
    ["北", "东", "南", "西"][Math.floor(at)] +
      "边 " +
      ((at % 1) * 100).toFixed(2) +
      "%"
  );
}
export function headDrafts(demo = false): HeadDraft[] {
  const heads = [31.1, 30.9, 30.6, 28.5, 27.9, 28.7, 30.2, 31.3];
  return names.map((_, i) => ({
    at: i / 2,
    value: demo ? String(heads[i]) : "",
  }));
}
export function parseHeads(points: HeadDraft[]) {
  return points.map(({ at, value }) => {
    if (!value.trim() || !Number.isFinite(Number(value)))
      throw new Error(`地表外围 · ${headName(at)}水头未填写或无效`);
    return { at, head: Number(value) };
  });
}
export function validControls(p: HeadControl[]) {
  return (
    names.every((_, i) => p.some((v) => v.at === i / 2)) &&
    p.every(
      (v, i) =>
        v.at >= 0 &&
        v.at < 4 &&
        Number.isFinite(v.head) &&
        (i === 0 || v.at > p[i - 1].at),
    )
  );
}
export function boundaryHead(p: HeadControl[], at: number) {
  let lo = 0,
    hi = p.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p[mid].at <= at) lo = mid;
    else hi = mid;
  }
  const a = p[lo],
    b = p[hi] ?? { at: 4, head: p[0].head };
  return a.head + ((b.head - a.head) * (at - a.at)) / (b.at - a.at);
}
export function boundaryXY(at: number, d: MapDomain): Point {
  const { length: w, width: h } = d;
  if (at < 1) return [w * at, h];
  if (at < 2) return [w, h * (2 - at)];
  if (at < 3) return [w * (3 - at), 0];
  return [0, h * (at - 3)];
}
export function snapBoundary([x, y]: Point, d: MapDomain) {
  const { length: w, width: h } = d;
  const u = Math.min(1, Math.max(0, x / w)),
    v = Math.min(1, Math.max(0, y / h));
  const candidates = [u, 2 - v, 3 - u, 3 + v].map((t) => {
    const at = Number(t.toFixed(6)) % 4;
    const [a, b] = boundaryXY(at, d);
    return { at, distance: Math.hypot(x - a, y - b) };
  });
  return candidates.sort((a, b) => a.distance - b.distance)[0];
}

// A piecewise linear section shorter than one face may not contain a sample.
export function underResolved(points: HeadDraft[], fine: boolean) {
  return points.some(({ at }, i) => {
    const faces = Math.floor(at) % 2 ? 16 : 24;
    return ((points[i + 1]?.at ?? 4) - at) * faces * (fine ? 2 : 1) < 1 - 1e-9;
  });
}

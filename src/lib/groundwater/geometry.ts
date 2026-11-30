export type Point = [number, number];
export interface MapDomain {
  longitude: number;
  latitude: number;
  length: number;
  width: number;
}
// Local tangent scale on the WGS84 ellipsoid; map-picked coordinates remain GCJ-02.
export function meterScale(latitude: number): Point {
  const a = 6378137,
    e2 = 0.00669437999014,
    phi = (latitude * Math.PI) / 180,
    w = 1 - e2 * Math.sin(phi) ** 2;
  return [
    (((Math.PI / 180) * a) / Math.sqrt(w)) * Math.cos(phi),
    ((Math.PI / 180) * a * (1 - e2)) / w ** 1.5,
  ];
}
export function toLocal(p: Point, d: MapDomain): Point {
  const scale = meterScale(d.latitude);
  return [
    (p[0] - d.longitude) * scale[0] + d.length / 2,
    (p[1] - d.latitude) * scale[1] + d.width / 2,
  ];
}
export function toGeographic(p: Point, d: MapDomain): Point {
  const scale = meterScale(d.latitude);
  return [
    d.longitude + (p[0] - d.length / 2) / scale[0],
    d.latitude + (p[1] - d.width / 2) / scale[1],
  ];
}
export function polygonArea(p: Point[]): number {
  return (
    Math.abs(
      p.reduce((sum, a, i) => {
        const b = p[(i + 1) % p.length];
        return sum + a[0] * b[1] - b[0] * a[1];
      }, 0),
    ) / 2
  );
}
export function polygonCenter(p: Point[]): Point {
  return [
    (Math.min(...p.map((v) => v[0])) + Math.max(...p.map((v) => v[0]))) / 2,
    (Math.min(...p.map((v) => v[1])) + Math.max(...p.map((v) => v[1]))) / 2,
  ];
}
export function isSimplePolygon(p: Point[]): boolean {
  const cross = (a: Point, b: Point, c: Point) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const on = (a: Point, b: Point, c: Point) =>
    Math.abs(cross(a, b, c)) < 1e-8 &&
    c[0] >= Math.min(a[0], b[0]) - 1e-8 &&
    c[0] <= Math.max(a[0], b[0]) + 1e-8 &&
    c[1] >= Math.min(a[1], b[1]) - 1e-8 &&
    c[1] <= Math.max(a[1], b[1]) + 1e-8;
  for (let i = 0; i < p.length; i++) {
    const a = p[i],
      b = p[(i + 1) % p.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-8) return false;
    for (let j = i + 1; j < p.length; j++) {
      if (j === i + 1 || (i === 0 && j === p.length - 1)) continue;
      const c = p[j],
        d = p[(j + 1) % p.length];
      if (
        (cross(a, b, c) * cross(a, b, d) < 0 &&
          cross(c, d, a) * cross(c, d, b) < 0) ||
        on(a, b, c) ||
        on(a, b, d) ||
        on(c, d, a) ||
        on(c, d, b)
      )
        return false;
    }
  }
  return true;
}
// Clip a source polygon against a grid cell; sub-grid footprints retain their true overlap area.
export function overlapArea(
  p: Point[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  let out = p;
  for (const [axis, value, greater] of [
    [0, x0, true],
    [0, x1, false],
    [1, y0, true],
    [1, y1, false],
  ] as const) {
    const input = out;
    out = [];
    if (!input.length) return 0;
    for (let i = 0; i < input.length; i++) {
      const a = input[i],
        b = input[(i + 1) % input.length],
        ain = greater ? a[axis] >= value : a[axis] <= value,
        bin = greater ? b[axis] >= value : b[axis] <= value;
      if (ain) out.push(a);
      if (ain !== bin) {
        const t = (value - a[axis]) / (b[axis] - a[axis]);
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
  }
  return polygonArea(out);
}

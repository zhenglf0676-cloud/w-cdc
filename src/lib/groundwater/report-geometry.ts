import type { Point } from "./geometry";

/** Directed grid-cell edges: preserves islands and holes instead of using a convex hull. */
export function maskRings(mask: boolean[], nx: number, ny: number): Point[][] {
  const edges: Array<{ a: Point; b: Point; direction: number; used: boolean }> =
    [];
  const occupied = (i: number, j: number) =>
    i >= 0 && j >= 0 && i < nx && j < ny && mask[j * nx + i];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      if (occupied(i, j)) {
        if (!occupied(i, j - 1))
          edges.push({ a: [i, j], b: [i + 1, j], direction: 0, used: false });
        if (!occupied(i + 1, j))
          edges.push({
            a: [i + 1, j],
            b: [i + 1, j + 1],
            direction: 1,
            used: false,
          });
        if (!occupied(i, j + 1))
          edges.push({
            a: [i + 1, j + 1],
            b: [i, j + 1],
            direction: 2,
            used: false,
          });
        if (!occupied(i - 1, j))
          edges.push({ a: [i, j + 1], b: [i, j], direction: 3, used: false });
      }
  const byStart = new Map<string, typeof edges>();
  for (const e of edges) {
    const key = e.a.join(",");
    byStart.set(key, [...(byStart.get(key) ?? []), e]);
  }
  const rings: Point[][] = [];
  for (const first of edges)
    if (!first.used) {
      const ring: Point[] = [first.a];
      let e = first;
      while (!e.used) {
        e.used = true;
        ring.push(e.b);
        if (e.b[0] === first.a[0] && e.b[1] === first.a[1]) break;
        const candidates = (byStart.get(e.b.join(",")) ?? []).filter(
          (x) => !x.used,
        );
        const rank = (d: number) =>
          [1, 0, 3, 2].indexOf((d - e.direction + 4) % 4);
        const next = candidates.sort(
          (a, b) => rank(a.direction) - rank(b.direction),
        )[0];
        if (!next) break;
        e = next;
      }
      if (ring.length >= 4) rings.push(ring);
    }
  return rings;
}

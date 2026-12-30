import { example, type Scenario } from "./model";

// Head elevations in metres, clockwise from the northwest corner.
export const demos = [
  {
    name: "西向东迁移",
    hint: "西高东低，观察狭长污染羽。",
    heads: [32, 30, 28, 28, 28, 30, 32, 32],
    x: 0.18,
    y: 0.5,
  },
  {
    name: "西北向东南",
    hint: "从西北侧出发，沿对角线迁移。",
    heads: [34, 32, 30, 28, 26, 28, 30, 32],
    x: 0.22,
    y: 0.78,
  },
  {
    name: "东西双向分流",
    hint: "南北水头高，建议在中心放源，观察向东西两侧拉伸。",
    heads: [30, 33, 30, 27, 30, 33, 30, 27],
    x: 0.5,
    y: 0.5,
  },
  {
    name: "东岸局部汇流",
    hint: "东侧中点水头低，观察污染羽转向汇流区。",
    heads: [33, 32, 31, 25, 31, 32, 33, 33],
    x: 0.44,
    y: 0.74,
  },
  {
    name: "弱流扩散",
    hint: "近等水头，放大有效扩散系数，观察近圆形扩散。",
    heads: [30.02, 30.01, 30, 30, 30, 30.01, 30.02, 30.02],
    x: 0.5,
    y: 0.5,
  },
  {
    name: "垂向迁移增强",
    hint: "提高层间渗透与垂向弥散，拆分土层比较深浅层浓度。",
    heads: [34, 32, 30, 28, 27, 29, 31, 33],
    x: 0.28,
    y: 0.7,
  },
];
export function demoScenario(index: number): Scenario {
  const d = demos[index];
  return {
    ...example,
    surfaceBoundary: d.heads.map((head, i) => ({ head, at: i / 2 })),
    molecular: index === 4 ? 0.85 : example.molecular,
    layers: example.layers.map((l) => ({
      ...l,
      ...(index === 5
        ? { kv: l.kh * 0.8, alphaV: 3 }
        : index === 0
          ? { alphaH: 0.5 }
          : index === 2
            ? { alphaH: 4 }
            : {}),
    })),
    source: {
      ...example.source,
      x: d.x * example.length,
      y: d.y * example.width,
      depth: 0,
    },
  };
}

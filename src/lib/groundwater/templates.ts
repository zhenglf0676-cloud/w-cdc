type Template = {
  name: string;
  fields: [string, number][];
  build: (p: string[]) => string;
};
const windowFields = (a: number, b: number): Template["fields"] => [
  ["开始时（0–23）", a],
  ["结束时（0–24）", b],
];
const daily = ([a, b]: string[]) =>
  `if(hour>=${a} ${+a > +b ? "||" : "&&"} hour<${b},1,0)`;
export const templates: Template[] = [
  { name: "全天恒定", fields: [], build: () => "1" },
  { name: "白天释放", fields: windowFields(8, 20), build: daily },
  { name: "夜间释放", fields: windowFields(22, 6), build: daily },
  {
    name: "间歇脉冲",
    fields: [
      ["周期（h）", 6],
      ["开启（h）", 1],
      ["倍率", 1],
    ],
    build: ([p, w, m]) => `if(mod(t,${p})<${w},${m},0)`,
  },
  {
    name: "周期波动",
    fields: [
      ["振幅（0–1）", 0.5],
      ["周期（h）", 24],
    ],
    build: ([a, p]) => `1+${a}*sin(2*pi*t/${p})`,
  },
  {
    name: "指数衰减",
    fields: [["衰减系数（1/h）", 0.01]],
    build: ([k]) => `exp(-${k}*t)`,
  },
  {
    name: "逐渐增大",
    fields: [["达到满量（h）", 48]],
    build: ([p]) => `min(t/${p},1)`,
  },
  {
    name: "时段加量",
    fields: [
      ["起始（h）", 24],
      ["结束（h）", 36],
      ["倍率", 3],
    ],
    build: ([a, b, m]) => `if(t>=${a} && t<${b},${m},1)`,
  },
];
export function preset(index = 0) {
  const fields = templates[index].fields.map((f) => String(f[1]));
  return {
    index,
    fields,
    formula: templates[index].build(fields),
    clock: "00:00",
  };
}
export type Draft = ReturnType<typeof preset>;
export function scheduleFrom(d: Draft) {
  const [a, b, c] = d.fields.map(Number);
  if (
    d.index >= 0 &&
    (d.fields.some((x) => !x.trim() || !Number.isFinite(+x) || +x < 0) ||
      ([1, 2].includes(d.index) && (a >= 24 || b > 24 || a === b)) ||
      (d.index === 3 && (!b || b > a || !c)) ||
      (d.index === 4 && (a > 1 || !b)) ||
      (d.index === 6 && !a) ||
      (d.index === 7 && (b <= a || c < 1)))
  )
    throw Error("请检查模板参数和时间范围");
  const [hour, minute] = d.clock.split(":").map(Number);
  return { formula: d.formula, startHour: hour + minute / 60 };
}

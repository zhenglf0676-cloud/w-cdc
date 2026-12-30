export type Schedule = { formula: string; startHour: number };
type Fn = (t: number) => number;
const priority: Record<string, number> = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "<": 3,
  ">": 3,
  "<=": 3,
  ">=": 3,
  "+": 4,
  "-": 4,
  "*": 5,
  "/": 5,
  "^": 7,
};
function finite(x: number) {
  if (!Number.isFinite(x)) throw Error("函数出现除零、无效运算或溢出");
  return x;
}
function binary(op: string, a: Fn, b: Fn): Fn {
  switch (op) {
    case "+":
      return (t) => finite(a(t) + b(t));
    case "-":
      return (t) => finite(a(t) - b(t));
    case "*":
      return (t) => finite(a(t) * b(t));
    case "/":
      return (t) => finite(a(t) / b(t));
    case "^":
      return (t) => finite(a(t) ** b(t));
    case "<":
      return (t) => +(a(t) < b(t));
    case ">":
      return (t) => +(a(t) > b(t));
    case "<=":
      return (t) => +(a(t) <= b(t));
    case ">=":
      return (t) => +(a(t) >= b(t));
    case "==":
      return (t) => +(a(t) === b(t));
    case "!=":
      return (t) => +(a(t) !== b(t));
    case "&&":
      return (t) => Number(!!a(t) && !!b(t));
    case "||":
      return (t) => Number(!!a(t) || !!b(t));
    default:
      throw Error("未知运算符");
  }
}
// Parse only arithmetic expressions. Conditional branches are evaluated lazily.
export function compileRelease({ formula, startHour }: Schedule): Fn {
  if (!formula.trim() || formula.length > 256)
    throw Error("请输入 1 至 256 个字符的函数");
  if (!(startHour >= 0 && startHour < 24)) throw Error("请填写起始时刻");
  const tokens =
    formula
      .toLowerCase()
      .match(
        /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z]+|>=|<=|==|!=|&&|\|\||\S/g,
      ) ?? [];
  if (tokens.length > 128) throw Error("公式过于复杂，请简化");
  let i = 0;
  function close() {
    if (tokens[i++] !== ")") throw Error("缺少右括号或参数分隔符");
  }
  function atom(): Fn {
    const name = tokens[i++];
    if (name === "-") {
      const a = parse(6);
      return (t) => -a(t);
    }
    if (name === "+") return parse(6);
    if (name === "(") {
      const a = parse();
      close();
      return a;
    }
    if (name === "t") return (t) => t;
    if (name === "day") return (t) => t / 24;
    if (name === "hour") return (t) => (t + startHour) % 24;
    if (name === "pi") return () => Math.PI;
    if (Number.isFinite(Number(name))) {
      const n = Number(name);
      return () => n;
    }
    if (tokens[i++] !== "(")
      throw Error("请检查变量或运算符 " + (name ?? "（末尾）"));
    const args = [parse()];
    while (tokens[i] === ",") {
      i++;
      args.push(parse());
    }
    close();
    const [a, b, c] = args;
    if (args.length === 3 && name === "if") return (t) => (a(t) ? b(t) : c(t));
    if (args.length === 2) {
      if (name === "min") return (t) => Math.min(a(t), b(t));
      if (name === "max") return (t) => Math.max(a(t), b(t));
      if (name === "mod") return (t) => finite(a(t) % b(t));
    }
    const unary = new Map<string, (x: number) => number>([
      ["sin", Math.sin],
      ["cos", Math.cos],
      ["exp", Math.exp],
      ["abs", Math.abs],
      ["sqrt", Math.sqrt],
    ]).get(name);
    if (unary && args.length === 1) return (t) => finite(unary(a(t)));
    throw Error("函数名或参数数量有误 " + name);
  }
  function parse(min = 1): Fn {
    let a = atom();
    while (Object.hasOwn(priority, tokens[i]) && priority[tokens[i]] >= min) {
      const op = tokens[i++];
      a = binary(op, a, parse(priority[op] + (op === "^" ? 0 : 1)));
    }
    return a;
  }
  const fn = parse();
  if (i !== tokens.length) throw Error("多余的符号 " + tokens[i]);
  return (t) => {
    const x = finite(fn(t));
    if (x < 0) throw Error("释放倍率不能为负值");
    return x;
  };
}

export function releaseProfile(
  schedule: Schedule,
  days: number,
  duration: number,
  base: number,
) {
  const end = Math.min(days, duration) * 24;
  if (!(end > 0 && end <= 87600 && days <= 3650 && base > 0 && base <= 1e12))
    throw Error("请检查模拟天数、释放时长和基础速率");
  const fn = compileRelease(schedule);
  const rate = (h: number) => {
    if (h >= end) return 0;
    const v = fn(h) * base;
    if (v > 1e12) throw Error("总速率超过 10¹² g/d");
    return v;
  };
  // Avoid sampling every day at exactly the same clock hour on long runs.
  const frameCount =
    days > 30 ? 239 : Math.max(60, Math.ceil(days * (days <= 7 ? 24 : 8)));
  for (let f = 0; f <= frameCount; f++) rate(((days * f) / frameCount) * 24);
  // Include direct clock, elapsed time and periodic switches even for narrow pulses.
  const cuts = new Set<number>([0, end]);
  function repeat(first: number, period: number) {
    if (!(period > 0) || end / period > 75000)
      throw Error("周期过短，请缩短模拟期或增大周期");
    for (let n = 0; n <= Math.ceil(end / period) + 1; n++) {
      const h = first + n * period;
      if (h > 0 && h < end) cuts.add(h);
      if (cuts.size > 75000) throw Error("释放分段过多，请缩短模拟期");
    }
  }
  const expr = schedule.formula.toLowerCase().replace(/\s/g, "");
  if (expr.includes("hour")) repeat(-schedule.startHour, 24);
  for (const m of expr.matchAll(
    /(hour|day|t|mod\(t,([\d.]+)\))(?:[<>!=]=?|==)([\d.]+)/g,
  )) {
    const x = Number(m[3]);
    if (m[1] === "hour") repeat(x - schedule.startHour, 24);
    else if (m[2]) {
      repeat(0, Number(m[2]));
      repeat(x, Number(m[2]));
    } else {
      const h = m[1] === "day" ? x * 24 : x;
      if (h > 0 && h < end) cuts.add(h);
    }
  }
  const switches = [...cuts].sort((a, b) => a - b);
  // Midpoint quadrature with a prefix integral in grams. Cap work for multi-year runs.
  const step = Math.max(1 / 60, end / 175200);
  const times = [0],
    mass = [0],
    rates: number[] = [];
  let maximum = rate(0),
    active = 0;
  for (let j = 1; j < switches.length; j++) {
    const a = switches[j - 1],
      b = switches[j],
      n = Math.ceil((b - a) / step);
    maximum = Math.max(maximum, rate(a));
    for (let k = 1; k <= n; k++) {
      const l = times[times.length - 1],
        r = k === n ? b : a + ((b - a) * k) / n;
      rate(l);
      const v = rate((l + r) / 2);
      maximum = Math.max(maximum, v);
      if (v > 0) active += r - l;
      times.push(r);
      rates.push(v);
      mass.push(mass[mass.length - 1] + (v * (r - l)) / 24);
    }
  }
  const total = mass[mass.length - 1];
  function cumulative(h: number) {
    if (h >= end) return total;
    let lo = 0,
      hi = times.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (times[m] <= h) lo = m;
      else hi = m;
    }
    return mass[lo] + (rates[lo] * (h - times[lo])) / 24;
  }
  return {
    rate,
    total,
    maximum,
    active,
    frameCount,
    average: total / days,
    cumulative,
    switches,
    step,
    times,
    rates,
  };
}
export type Profile = ReturnType<typeof releaseProfile>;

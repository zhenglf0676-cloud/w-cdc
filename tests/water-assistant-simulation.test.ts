import assert from "node:assert/strict";
import { test } from "node:test";
import { answerSimulation } from "../src/lib/water-assistant/simulation";
import type { SimulationContext } from "../src/lib/groundwater/report";
const context: SimulationContext = { id: "report", simulationId: "sim", threshold: 1, days: 10, endArea: 25, everArea: 30, maxDistance: 6, direction: "东", touchesBoundary: true, origin: "example", points: [] };
const scope = { role: "enterprise" as const, park: "", userId: "user" };
test("simulation replies use deterministic report evidence when no language model is configured", async () => {
  const key = process.env.WATER_AI_API_KEY; delete process.env.WATER_AI_API_KEY;
  try {
    const response = await answerSimulation(new Request("http://localhost"), [{ role: "user", content: "关注哪里" }], context, scope);
    const body = await response.json();
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.match(body.answer, /未调用语言模型/); assert.match(body.answer, /25 m²/); assert.match(body.answer, /扩大范围/);
    assert.deepEqual(body.evidence, [{ kind: "simulation_report", simulation: context }]); assert.deepEqual(body.sources, []);
  } finally { if (key === undefined) delete process.env.WATER_AI_API_KEY; else process.env.WATER_AI_API_KEY = key; }
});
test("language explanation uses bounded simulation context without database tools; failure is explicit", async () => {
  const key = process.env.WATER_AI_API_KEY, originalFetch = globalThis.fetch;
  process.env.WATER_AI_API_KEY = "unit-test-only";
  let payload: { messages: Array<{ content: string }>; tools?: unknown } | undefined;
  globalThis.fetch = async (_input, init) => { payload = JSON.parse(String(init?.body)); return new Response("unavailable", { status: 503 }); };
  try {
    const response = await answerSimulation(new Request("http://localhost"), [{ role: "user", content: "为什么" }], context, scope);
    assert.match((await response.json()).answer, /语言解释暂不可用/);
    assert.equal(payload?.tools, undefined); assert.match(payload!.messages[0].content, /不是数据库监测证据/);
    assert.match(payload!.messages[0].content, /"simulationId":"sim"/);
  } finally { globalThis.fetch = originalFetch; if (key === undefined) delete process.env.WATER_AI_API_KEY; else process.env.WATER_AI_API_KEY = key; }
});

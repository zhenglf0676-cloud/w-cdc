import { simulate } from "./solver";
import type { Scenario, WorkerResponse } from "./model";
self.onmessage = (event: MessageEvent<Scenario>) => {
  const send = (m: WorkerResponse) => self.postMessage(m);
  try {
    send({
      type: "done",
      result: simulate(event.data, (value) =>
        send({ type: "progress", value }),
      ),
    });
  } catch (error) {
    send({
      type: "error",
      message:
        error instanceof Error ? error.message : "模拟失败，请检查参数。",
    });
  }
};

"use client";
import { useCallback, useEffect, useState } from "react";
import MapScene, { type SceneProps, type SourceTool } from "./map-scene";
import type { ObservationPoint } from "@/lib/groundwater/observation";
import type { Point } from "@/lib/groundwater/geometry";
export default function SceneBridge() {
  const [props, setProps] = useState<Omit<
    SceneProps,
    "onSelect" | "onPick" | "onLayerSelect" | "onSourceToolChange"
  > | null>(null);
  useEffect(() => {
    const receive = (e: MessageEvent<unknown>) => {
      if (
        e.source !== parent ||
        e.origin !== location.origin ||
        !e.data ||
        typeof e.data !== "object"
      )
        return;
      const m = e.data as {
        type?: string;
        props?: Omit<
          SceneProps,
          "onSelect" | "onPick" | "onLayerSelect" | "onSourceToolChange"
        >;
      };
      if (m.type === "groundwater-scene-ping")
        parent.postMessage(
          { type: "groundwater-scene-ready" },
          location.origin,
        );
      if (m.type === "groundwater-scene-update" && m.props?.domain)
        setProps(m.props);
    };
    window.addEventListener("message", receive);
    parent.postMessage({ type: "groundwater-scene-ready" }, location.origin);
    return () => window.removeEventListener("message", receive);
  }, []);
  const select = useCallback(
    (points: Point[]) =>
      parent.postMessage(
        { type: "groundwater-source", points },
        location.origin,
      ),
    [],
  );
  const pick = useCallback(
    (observation: ObservationPoint) =>
      parent.postMessage(
        { type: "groundwater-observation", observation },
        location.origin,
      ),
    [],
  );
  const layer = useCallback(
    (id: number) =>
      parent.postMessage({ type: "groundwater-layer", id }, location.origin),
    [],
  );
  const sourceTool = useCallback(
    (tool: SourceTool) =>
      parent.postMessage(
        { type: "groundwater-source-tool", tool },
        location.origin,
      ),
    [],
  );
  return props ? (
    <MapScene
      {...props}
      onSelect={select}
      onSourceToolChange={sourceTool}
      onPick={pick}
      onLayerSelect={layer}
    />
  ) : (
    <p className="p-4 text-sm text-slate-500">正在连接模拟工作台…</p>
  );
}

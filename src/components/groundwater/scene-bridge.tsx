"use client";
import { useCallback, useEffect, useState } from "react";
import MapScene, { type SceneProps, type SourceTool } from "./map-scene";
import type { ObservationPoint } from "@/lib/groundwater/observation";
import ReportScene from "./report-scene";
import type { ReportPlace } from "@/lib/groundwater/report";
import type { Point } from "@/lib/groundwater/geometry";
export default function SceneBridge() {
  const [props, setProps] = useState<Omit<
    SceneProps,
    | "onHeadPoint"
    | "onSelect"
    | "onPick"
    | "onLayerSelect"
    | "onSourceToolChange"
    | "onReportPick"
    | "onReportPlaces"
    | "onReportImage"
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
          | "onHeadPoint"
          | "onSelect"
          | "onPick"
          | "onLayerSelect"
          | "onSourceToolChange"
          | "onReportPick"
          | "onReportPlaces"
          | "onReportImage"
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
  const reportPick = useCallback(
    (point: Point) =>
      parent.postMessage(
        { type: "groundwater-report-pick", point },
        location.origin,
      ),
    [],
  );
  const reportPlaces = useCallback(
    (data: { places: ReportPlace[]; status: "complete" | "unavailable" }) =>
      parent.postMessage(
        { type: "groundwater-report-places", ...data },
        location.origin,
      ),
    [],
  );
  const reportImage = useCallback(
    (data: { token: string; dataUrl?: string; error?: string }) =>
      parent.postMessage(
        { type: "groundwater-report-image", ...data },
        location.origin,
      ),
    [],
  );
  return props?.report ? (
    <ReportScene
      {...props}
      report={props.report}
      onSelect={select}
      onReportPick={reportPick}
      onReportPlaces={reportPlaces}
      onReportImage={reportImage}
    />
  ) : props ? (
    <MapScene
      {...props}
      onSelect={select}
      onHeadPoint={(at) =>
        parent.postMessage(
          { type: "groundwater-head", at, layer: props.layer },
          location.origin,
        )
      }
      onSourceToolChange={sourceTool}
      onPick={pick}
      onLayerSelect={layer}
    />
  ) : (
    <p className="p-4 text-sm text-slate-500">正在连接模拟工作台…</p>
  );
}

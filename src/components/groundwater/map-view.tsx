"use client";
import { useEffect, useRef, useState } from "react";
import type { SceneProps, SourceTool } from "./map-scene";
import {
  isObservationPoint,
  type ObservationPoint,
} from "@/lib/groundwater/observation";
import type { ReportPlace } from "@/lib/groundwater/report";
import type { Point } from "@/lib/groundwater/geometry";
export default function MapView(props: SceneProps) {
  const frame = useRef<HTMLIFrameElement>(null),
    [connected, setConnected] = useState(false),
    [generation, setGeneration] = useState(0),
    current = useRef(props);
  useEffect(() => {
    current.current = props;
  }, [props]);
  useEffect(() => {
    const receive = (e: MessageEvent<unknown>) => {
      if (
        e.origin !== location.origin ||
        e.source !== frame.current?.contentWindow ||
        !e.data ||
        typeof e.data !== "object"
      )
        return;
      const m = e.data as {
        type?: string;
        points?: Point[];
        id?: number;
        tool?: SourceTool;
        at?: number;
        layer?: number;
        observation?: ObservationPoint;
        point?: Point;
        places?: ReportPlace[];
        status?: "complete" | "unavailable";
        token?: string;
        dataUrl?: string;
        error?: string;
      };
      if (m.type === "groundwater-scene-ready") {
        setConnected(true);
        setGeneration((n) => n + 1);
      } else if (
        m.type === "groundwater-head" &&
        current.current.headPoints &&
        !current.current.disabled &&
        m.layer === current.current.layer &&
        typeof m.at === "number" &&
        Number.isFinite(m.at) &&
        m.at >= 0 &&
        m.at < 4
      ) {
        current.current.onHeadPoint?.(m.at);
      } else if (
        m.type === "groundwater-source" &&
        !current.current.disabled &&
        !current.current.observationPicking &&
        Array.isArray(m.points) &&
        m.points.length <= 64 &&
        m.points.every(
          (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
        )
      )
        current.current.onSelect(m.points);
      else if (
        m.type === "groundwater-source-tool" &&
        (m.tool === null || m.tool === "point" || m.tool === "polygon")
      )
        current.current.onSourceToolChange?.(m.tool);
      else if (
        m.type === "groundwater-observation" &&
        current.current.result &&
        current.current.observationPicking &&
        isObservationPoint(m.observation, current.current.result)
      )
        current.current.onPick?.(m.observation);
      else if (
        m.type === "groundwater-report-pick" &&
        current.current.reportPicking &&
        Array.isArray(m.point) &&
        m.point.length === 2 &&
        m.point.every(Number.isFinite) &&
        m.point[0] >= 0 &&
        m.point[1] >= 0 &&
        m.point[0] <= current.current.domain.length &&
        m.point[1] <= current.current.domain.width
      )
        current.current.onReportPick?.(m.point);
      else if (
        m.type === "groundwater-report-places" &&
        current.current.report &&
        Array.isArray(m.places) &&
        m.places.length <= 60 &&
        (m.status === "complete" || m.status === "unavailable") &&
        m.places.every(
          (p) =>
            typeof p.name === "string" &&
            p.name.length <= 100 &&
            Number.isFinite(p.x) &&
            Number.isFinite(p.y),
        )
      )
        current.current.onReportPlaces?.({
          places: m.places,
          status: m.status,
        });
      else if (
        m.type === "groundwater-report-image" &&
        typeof m.token === "string" &&
        m.token === current.current.exportToken &&
        ((typeof m.dataUrl === "string" &&
          m.dataUrl.startsWith("data:image/png;base64,") &&
          m.dataUrl.length < 12000000) ||
          typeof m.error === "string")
      )
        current.current.onReportImage?.({
          token: m.token,
          dataUrl: m.dataUrl,
          error: m.error,
        });
      else if (
        m.type === "groundwater-layer" &&
        Number.isInteger(m.id) &&
        m.id! >= 0 &&
        m.id! < current.current.strata.length
      )
        current.current.onLayerSelect?.(m.id!);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  useEffect(() => {
    if (!connected) return;
    const {
      onHeadPoint,
      onSelect,
      onPick,
      onLayerSelect,
      onSourceToolChange,
      onReportPick,
      onReportPlaces,
      onReportImage,
      ...data
    } = props;
    void onHeadPoint;
    void onSelect;
    void onPick;
    void onLayerSelect;
    void onSourceToolChange;
    void onReportPick;
    void onReportPlaces;
    void onReportImage;
    const result = data.result
      ? {
          ...data.result,
          heads: new Float64Array(),
          frames: [data.result.frames[data.frame]],
        }
      : null;
    frame.current?.contentWindow?.postMessage(
      {
        type: "groundwater-scene-update",
        props: { ...data, result, frame: 0 },
      },
      location.origin,
    );
  }, [connected, generation, props]);
  return (
    <div className="relative">
      <iframe
        ref={frame}
        src="/groundwater-scene"
        title="真实地理环境中的地下水模拟"
        className={
          props.report
            ? "w-full h-[470px] rounded-xl border-0"
            : "w-full h-[760px] rounded-xl border-0"
        }
        onLoad={() =>
          frame.current?.contentWindow?.postMessage(
            { type: "groundwater-scene-ping" },
            location.origin,
          )
        }
      />
      {!connected && (
        <p
          role="status"
          className="absolute left-4 top-4 bg-white rounded-lg p-3 text-sm"
        >
          正在准备地图场景…
        </p>
      )}
    </div>
  );
}

"use client";
import { useEffect, useRef, useState } from "react";
import type { SceneProps, SourceTool } from "./map-scene";
import {
  isObservationPoint,
  type ObservationPoint,
} from "@/lib/groundwater/observation";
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
        observation?: ObservationPoint;
      };
      if (m.type === "groundwater-scene-ready") {
        setConnected(true);
        setGeneration((n) => n + 1);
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
    const { onSelect, onPick, onLayerSelect, onSourceToolChange, ...data } =
      props;
    void onSelect;
    void onPick;
    void onLayerSelect;
    void onSourceToolChange;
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
        className="w-full h-[760px] rounded-xl border-0"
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

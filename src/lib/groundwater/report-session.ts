"use client";
import type { Simulation } from "./model";
import type { SimulationContext } from "./report";

export const SIMULATION_SESSION_EVENT = "groundwater-simulation-session";
export const SIMULATION_ANALYZE_EVENT = "groundwater-simulation-analyze";
export interface SimulationSession {
  ownerId: string;
  id: string;
  result: Simulation;
  origin: "manual" | "example" | "adjusted";
  context?: SimulationContext;
}
let current: SimulationSession | null = null;
export function getSimulationSession() {
  return current;
}
export function setSimulationSession(value: SimulationSession | null) {
  current = value;
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(SIMULATION_SESSION_EVENT));
}
export function setSimulationContext(id: string, context?: SimulationContext) {
  if (current?.id === id && (!context || context.simulationId === id))
    setSimulationSession({ ...current, context });
}
export function clearSimulationSession(id?: string) {
  if (!id || current?.id === id) setSimulationSession(null);
}

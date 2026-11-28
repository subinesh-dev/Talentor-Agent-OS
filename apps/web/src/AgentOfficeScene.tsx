import { useEffect, useRef } from "react";
import {
  mountTalentorWorld,
  type EnvironmentSettings,
  type WorldCameraAction,
  type WorldController,
  type RoomSceneSnapshot,
  type WorldStation,
} from "./roving-world/talentor-world.js";

export type Station = WorldStation;
export type CameraAction = WorldCameraAction;
export type { EnvironmentSettings };

export default function AgentOfficeScene({
  stations,
  selected,
  action,
  reduced,
  environment,
  onSelect,
  onSelectObject,
  onSceneChange,
  onReady,
}: {
  stations: Station[];
  selected: string | null;
  action: CameraAction;
  reduced: boolean;
  environment: EnvironmentSettings;
  onSelect: (id: string) => void;
  onSelectObject: (key: string | null) => void;
  onSceneChange: (snapshot: RoomSceneSnapshot) => void;
  onReady: (controller: WorldController) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<WorldController | null>(null);
  const callbacksRef = useRef({
    onSelect,
    onSelectObject,
    onSceneChange,
    onReady,
  });
  callbacksRef.current = {
    onSelect,
    onSelectObject,
    onSceneChange,
    onReady,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const instance = mountTalentorWorld({
      canvas,
      stations,
      reduced,
      environment,
      onSelect: (id) => callbacksRef.current.onSelect(id),
      onSelectObject: (key) => callbacksRef.current.onSelectObject(key),
      onSceneChange: (snapshot) => callbacksRef.current.onSceneChange(snapshot),
      onReady: () => callbacksRef.current.onReady(instance),
    });
    worldRef.current = instance;
    return () => {
      worldRef.current = null;
      instance.dispose();
    };
  }, [reduced]);

  useEffect(() => {
    worldRef.current?.updateStations(stations);
  }, [stations]);

  useEffect(() => {
    worldRef.current?.setSelected(selected);
  }, [selected]);

  useEffect(() => {
    worldRef.current?.setEnvironment(environment);
  }, [environment]);

  useEffect(() => {
    worldRef.current?.applyCameraAction(action);
  }, [action]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: "100%", display: "block" }}
    />
  );
}

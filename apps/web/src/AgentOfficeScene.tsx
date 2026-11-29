import { useEffect, useRef, type RefObject } from "react";
import {
  mountTalentorWorld,
  type WorldCameraAction,
  type WorldCameraMode,
  type WorldController,
  type RoomSceneSnapshot,
  type WorldStation,
} from "./roving-world/talentor-world.js";

export type Station = WorldStation;
export type CameraAction = WorldCameraAction;

export default function AgentOfficeScene({
  stations,
  selected,
  action,
  touchMode,
  logsPanel,
  reduced,
  onSelect,
  onSelectObject,
  onSceneChange,
  onReady,
}: {
  stations: Station[];
  selected: string | null;
  action: CameraAction | null;
  touchMode: WorldCameraMode;
  logsPanel: RefObject<HTMLElement | null>;
  reduced: boolean;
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
    let lastPanelInset = 0;
    const instance = mountTalentorWorld({
      canvas,
      stations,
      reduced,
      getPanelInset: () => {
        const panel = logsPanel.current;
        if (panel) lastPanelInset = panel.getBoundingClientRect().right - canvas.getBoundingClientRect().left;
        return lastPanelInset;
      },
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
    if (action) worldRef.current?.applyCameraAction(action);
  }, [action]);

  useEffect(() => {
    worldRef.current?.setTouchMode(touchMode);
  }, [touchMode, reduced]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: "100%", display: "block" }}
    />
  );
}

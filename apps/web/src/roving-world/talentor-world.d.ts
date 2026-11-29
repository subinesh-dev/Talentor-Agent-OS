export type DiscoveryOfficeWork = { id: string; state: "searching" | "saving" | "done" | "empty" | "failed" };

export type DeskOfficeWork = {
  id: string;
  state: "working" | "saved" | "review" | "failed" | "empty" | "handoff";
  motion?: "reading" | "typing" | "compare";
  target?: "intake" | "match" | "drafting" | "discovery";
  routine?: boolean;
  pickup?: boolean;
};

export type WorldStation = {
  deskWorkReady?: boolean;
  deskWork?: DeskOfficeWork;
  discoveryReady?: boolean;
  discoveryWork?: DiscoveryOfficeWork;
  id: string;
  name: string;
  color: string;
  working: boolean;
  statusLabel?: string;
  taskTitle?: string;
  officeMotion?: "reading" | "typing" | "resting";
};

export type WorldCameraMode = "orbit" | "pan";

export type WorldCameraAction = {
  type: "zoom-in" | "zoom-out" | "reset" | "focus";
  stationId?: string;
  station?: number;
};

export type EnvironmentSettings = {
  building: string;
  season: string;
  timePreset: string;
};

export type RoomObjectInfo = {
  key: string;
  label: string;
  x: number;
  z: number;
  rotatable: boolean;
  removable: boolean;
  removeReason: string;
  color: string | null;
  palette: Array<{ id: string; label: string; hex: string }>;
};

export type RoomSceneSnapshot = {
  addable: Array<{ key: string; label: string }>;
  objects: RoomObjectInfo[];
};

export const TIME_PRESETS: Array<{
  id: string;
  label: string;
  hour: number | null;
}>;

export const ENVIRONMENT_OPTIONS: {
  buildings: Array<{ id: string; label: string; subtitle: string }>;
  seasons: Array<{ id: string; label: string }>;
  times: Array<{ id: string; label: string; hour: number | null }>;
};

export type WorldController = {
  updateStations: (next: WorldStation[]) => void;
  setSelected: (id: string | null) => void;
  setEnvironment: (env: EnvironmentSettings) => void;
  setObjectEditMode: (enabled: boolean) => void;
  setSelectedObject: (key: string | null) => void;
  addObject: (typeKey: string) => string | null;
  moveObject: (key: string, dx: number, dz: number) => void;
  rotateObject: (key: string) => void;
  colorObject: (key: string, colorKey: string | null) => void;
  removeObject: (key: string) => boolean;
  resetRoom: () => void;
  setTouchMode: (mode: WorldCameraMode) => void;
  applyCameraAction: (action: WorldCameraAction) => void;
  dispose: () => void;
};

export function mountTalentorWorld(options: {
  canvas: HTMLCanvasElement;
  stations: WorldStation[];
  reduced: boolean;
  environment?: EnvironmentSettings;
  getPanelInset?: () => number;
  onSelect: (id: string) => void;
  onSelectObject?: (key: string | null) => void;
  onSceneChange?: (snapshot: RoomSceneSnapshot) => void;
  onReady: () => void;
}): WorldController;

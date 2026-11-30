import * as THREE from "three";
import { applyPalette, CAMERA, ROOM } from "./config.js";
import {
  BUILDING_ORDER,
  BUILDINGS,
  PROJECTS,
  resolveTheme,
  SEASON_LIST,
  SEASONS,
} from "./projects.js";
import {
  addableObjects,
  addDesk,
  addObject,
  applyLayout,
  canRemoveObject,
  DESKS,
  FURNITURE_KINDS,
  layoutSnapshot,
  obstacleFootprints,
  removeObject,
  resetLayout,
  reviseLayout,
  stationsOfKind,
} from "./layout.js";
import {
  addLighting,
  applyTimeOfDay,
  createReflectionEnvironment,
} from "./scene/lighting.js";
import { applyNightLights, releaseNightLightAssets } from "./scene/night-lights.js";
import { buildEnvironment } from "./scene/environment.js";
import { buildProps } from "./scene/props.js";
import { buildDiscoveryStation } from "./scene/props/discovery-station.js";
import { movables } from "./scene/movables.js";
import { MailFlights } from "./scene/mail.js";
import { BirdFlights } from "./scene/birds.js";
import { CourierDeliveries } from "./scene/courier.js";
import { clearMaterialCache, disposeSubtree } from "./scene/build.js";
import { createRenderer } from "./scene/renderer.js";
import {
  clampPan,
  createCamera,
  createControls,
  updateCameraAspect,
} from "./scene/camera.js";
import { ensureOrbitDepth } from "./scene/camera-depth.js";
import { roomScreenBox, verticalCentre, zoomForFrame } from "./scene/framing.js";
import { AgentManager } from "./agents/AgentManager.js";
import { setTagLegibility, TAG_TARGET_PX, TAG_WORLD_H } from "./agents/Agent.js";
import { worldClock } from "./time.js";

const LAYOUT_STORAGE_KEY = "talentor.office.waterfront-layout.v1";

const officeArrangement = {
  complete: true,
  desks: {
    "desk-1": { x: 9.25, z: 7.75, facing: Math.PI },
    "desk-2": { x: 14.35, z: 7.75, facing: Math.PI },
    "desk-3": { x: 9.25, z: 12, facing: 0 },
    "desk-4": { x: 3.25, z: 16, facing: Math.PI / 2, standing: true },
    "desk-5": { x: 18, z: 11.8, facing: -Math.PI / 2, standing: true },
    "desk-6": { x: 14.35, z: 12, facing: 0 },
  },
  stations: {
    coffee: { x: 1.5, z: 8, facing: Math.PI / 2 },
    printer: { x: 1.5, z: 11.5, facing: Math.PI / 2 },
    bookshelf: { x: 12.5, z: 1, facing: 0 },
    telescope: { x: 15.5, z: 1.8, facing: 0 },
  },
  furniture: {
    rug: { x: 21, z: 4, facing: 0, color: null },
    couch: { x: 21.8, z: 0.9, facing: 0, color: null },
    sideTable: { x: 20.5, z: 4.4, facing: 0 },
    floorLamp: { x: 24.5, z: 1.3 },
  },
  plants: {},
};

export const TIME_PRESETS = [
  { id: "live", label: "Live clock", hour: null },
  { id: "morning", label: "Morning", hour: 9 },
  { id: "midday", label: "Midday", hour: 13 },
  { id: "sunset", label: "Sunset", hour: 18.2 },
  { id: "night", label: "Night", hour: 21.5 },
];

export const ENVIRONMENT_OPTIONS = {
  buildings: BUILDING_ORDER.map((id) => ({
    id,
    label: BUILDINGS[id].label,
    subtitle: BUILDINGS[id].subtitle ?? "",
  })),
  seasons: SEASON_LIST.map((id) => ({
    id,
    label: SEASONS[id].label,
  })),
  times: TIME_PRESETS,
};

const TALENTOR_MARK_SVG =
  '<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z"/></svg>';

const TALENTOR_SOURCE = {
  id: "talentor",
  label: "Talentor",
  color: "#1c2934",
  accent: "#709db4",
  mark: TALENTOR_MARK_SVG,
};

function extraDeskSpot(index) {
  const spots = [
    { x: 7.2, z: 7.5, facing: Math.PI },
    { x: 16.5, z: 7.5, facing: Math.PI },
    { x: 10.0, z: 13.0, facing: 0 },
  ];
  return spots[index % spots.length];
}

function loadSavedLayout() {
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSavedLayout() {
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layoutSnapshot()));
  } catch {
    // Ignore storage quota / privacy errors.
  }
}

function clearSavedLayout() {
  try {
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
  } catch {
    // Ignore.
  }
}

function findOpenFloorSpot() {
  const obstacles = obstacleFootprints().filter((o) => !o.walkable);
  for (let x = 5; x <= ROOM.W - 4; x += 2) {
    for (let z = 5; z <= ROOM.D - 4; z += 2) {
      const clear = obstacles.every(
        (o) => Math.abs(x - o.cx) > o.hw + 1.2 || Math.abs(z - o.cz) > o.hd + 1.2,
      );
      if (clear) return { x, z };
    }
  }
  return { x: ROOM.W / 2, z: ROOM.D / 2 };
}

function paletteForMovable(movableItem) {
  const [family] = movableItem.key.split(":");
  const kind = movableItem.spec?.kind;
  if (family !== "furniture" || !kind) return [];
  const palette = FURNITURE_KINDS[kind]?.palette;
  if (!palette) return [];
  return Object.entries(palette).map(([id, entry]) => ({
    id,
    label: entry.label,
    hex: `#${entry.hex.toString(16).padStart(6, "0")}`,
  }));
}

export function mountTalentorWorld({
  canvas,
  stations,
  reduced,
  environment: initialEnv,
  getPanelInset,
  onSelect,
  onSelectObject,
  onSceneChange,
  onReady,
}) {
  const getSize = () => {
    const w = Math.max(canvas.clientWidth || canvas.parentElement?.clientWidth || 640, 1);
    const h = Math.max(canvas.clientHeight || canvas.parentElement?.clientHeight || 420, 1);
    return { w, h, aspect: w / h };
  };

  const initialSize = getSize();
  const resolution = (width, height, moving) => {
    const pixels = moving ? 850_000 : 2_000_000;
    return Math.min(window.devicePixelRatio || 1, moving ? 0.82 : 1.5, Math.sqrt(pixels / (width * height)));
  };
  const renderer = createRenderer({ canvas, pixelRatio: resolution(initialSize.w, initialSize.h, false) });
  renderer.setSize(initialSize.w, initialSize.h, false);
  renderer.shadowMap.autoUpdate = false;
  let shadowAt = -Infinity;
  let framesSinceShadow = 0;
  let lightAt = -Infinity;
  let moveUntil = 0;
  let cameraDragging = false;
  let interactionQuality = false;
  const requestInteraction = () => { moveUntil = performance.now() + 220; };
  const updateResolution = (w, h) => {
    const ratio = resolution(w, h, interactionQuality);
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  };

  const scene = new THREE.Scene();
  const reflections = createReflectionEnvironment(renderer);
  scene.environment = reflections.texture;

  const camera = createCamera(initialSize.aspect);
  const controls = createControls(camera, canvas);
  controls.enableDamping = !reduced;

  resetLayout();
  applyLayout(loadSavedLayout() ?? officeArrangement);
  let extraIdx = 0;
  while (DESKS.length < Math.max(6, stations.length)) {
    const spot = extraDeskSpot(extraIdx++);
    if (!addDesk({ id: `desk-${DESKS.length + 1}`, ...spot })) break;
  }
  reviseLayout();

  let envState = {
    building: BUILDINGS[initialEnv?.building] ? initialEnv.building : "tide",
    season: SEASONS[initialEnv?.season] ? initialEnv.season : "summer",
    timePreset: initialEnv?.timePreset || "night",
  };
  const applyTimePreset = (presetId) => {
    const found = TIME_PRESETS.find((t) => t.id === presetId);
    if (!found || found.hour == null) worldClock.reset();
    else worldClock.setHours(found.hour);
  };
  applyTimePreset(envState.timePreset);

  const project = PROJECTS[0];
  let theme = resolveTheme(project, {
    season: envState.season,
    building: envState.building,
  });
  applyPalette(theme.palette);
  clearMaterialCache();

  const root = new THREE.Group();
  scene.add(root);

  scene.background = new THREE.Color(theme.sky);
  let scenery = new THREE.Group();
  root.add(scenery);
  let lights = addLighting(scenery, theme.light);
  const initialSun = applyTimeOfDay(lights, worldClock.hours(), theme, scene);
  let environment = buildEnvironment(scenery, theme);
  applyNightLights(environment.nightLights, initialSun.lampOn ? 1 : 0);

  const propHandles = buildProps(root, theme);
  const boxAt = (id) => propHandles.byStation[id] ?? propHandles.mailbox ?? null;
  const mail = new MailFlights(root, boxAt);
  const birds = new BirdFlights(root, boxAt);
  const deliveries = new CourierDeliveries(root, { boxAt, ...environment });
  const printerStation = stationsOfKind("printer")[0] ?? null;
  const discoveryStation = buildDiscoveryStation(root, printerStation);
  const reviewTray = discoveryStation.reviewTray;
  const props = { ...propHandles, ...environment, mail, birds, deliveries, discoveryStation, reviewTray };
  const manager = new AgentManager(root, props);

  const selectionHelper = new THREE.BoxHelper(new THREE.Object3D(), 0x7dd3fc);
  selectionHelper.visible = false;
  root.add(selectionHelper);

  const selectedPathGroup = new THREE.Group();
  selectedPathGroup.visible = false;
  root.add(selectedPathGroup);
  const pathMaterial = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  let lastPathSignature = "";

  const updateSelectedPath = () => {
    const rec = selectedAgentId ? manager.agents.get(selectedAgentId) : null;
    const trail = rec?.controller?.pathTrail?.();
    const isAhead = Boolean(trail?.ahead?.length);
    const pts = isAhead
      ? [rec.agent.position, ...trail.ahead]
      : (trail?.behind?.length >= 2 ? trail.behind : null);

    if (!rec || !pts || pts.length < 2) {
      if (selectedPathGroup.visible) {
        selectedPathGroup.visible = false;
        lastPathSignature = "";
      }
      return;
    }

    const sig = `${selectedAgentId}:${isAhead ? 1 : 0}:` +
      pts.map((p) => `${p.x.toFixed(2)},${p.z.toFixed(2)}`).join("|");
    if (sig === lastPathSignature && selectedPathGroup.visible) return;
    lastPathSignature = sig;

    while (selectedPathGroup.children.length) {
      const child = selectedPathGroup.children.pop();
      child.geometry?.dispose?.();
    }

    pathMaterial.color.setHex(rec.agent.color ?? 0x38bdf8);
    pathMaterial.opacity = isAhead ? 0.85 : 0.45;

    const y = 0.06;
    const width = 0.14;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) continue;
      const seg = new THREE.Mesh(new THREE.PlaneGeometry(len + width * 0.5, width), pathMaterial);
      seg.rotation.x = -Math.PI / 2;
      seg.rotation.z = -Math.atan2(dz, dx);
      seg.position.set((a.x + b.x) / 2, y, (a.z + b.z) / 2);
      selectedPathGroup.add(seg);
    }

    const end = pts[pts.length - 1];
    const targetRing = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.30, 20), pathMaterial);
    targetRing.rotation.x = -Math.PI / 2;
    targetRing.position.set(end.x, y + 0.005, end.z);
    selectedPathGroup.add(targetRing);

    selectedPathGroup.visible = true;
  };

  let objectEditMode = false;
  let selectedObjectKey = null;

  const updateSelectionHelper = () => {
    if (!objectEditMode || !selectedObjectKey) {
      selectionHelper.visible = false;
      return;
    }
    const found = movables(propHandles.propsRoot).find((m) => m.key === selectedObjectKey);
    if (found) {
      selectionHelper.setFromObject(found.obj);
      selectionHelper.visible = true;
    } else {
      selectionHelper.visible = false;
    }
  };

  const buildSnapshot = () => {
    const items = movables(propHandles.propsRoot).map((m) => {
      const check = canRemoveObject(m.key);
      return {
        key: m.key,
        label: m.label,
        x: Math.round((m.spec.x ?? 0) * 10) / 10,
        z: Math.round((m.spec.z ?? 0) * 10) / 10,
        rotatable: "facing" in m.spec,
        removable: check.ok,
        removeReason: check.reason ?? "",
        color: m.spec.color ?? null,
        palette: paletteForMovable(m),
      };
    });
    return {
      addable: addableObjects().map((item) => ({ key: item.key, label: item.label })),
      objects: items,
    };
  };

  const notifySceneChange = () => {
    updateSelectionHelper();
    onSceneChange?.(buildSnapshot());
  };

  const frameRoom = () => {
    const { w, h } = getSize();
    const panelInset = getPanelInset?.() ?? 0;
    const dock = w >= 760 && panelInset < w / 2 ? Math.max(0, panelInset) : 0;
    const defaultTarget = new THREE.Vector3(...CAMERA.target);
    const defaultPosition = new THREE.Vector3(...CAMERA.position);
    const offset = defaultPosition.clone().sub(defaultTarget);

    // Clear residual drag inertia before restoring the default heading.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.target.copy(defaultTarget);
    camera.position.copy(defaultPosition);
    ensureOrbitDepth(camera, controls.target);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    const box = roomScreenBox({
      elements: camera.matrixWorldInverse.elements,
      room: ROOM,
      headroom: 2.2,
    });
    if (!box) return;
    const zoom = zoomForFrame({
      mode: "fit",
      aspect: (w - dock) / h,
      frustum: CAMERA.frustum,
      halfW: box.halfW,
      halfH: box.halfH,
      minZoom: CAMERA.minZoom,
      maxZoom: CAMERA.maxZoom,
    });
    controls.enableDamping = damping;
    if (!zoom) return;
    const centreY = verticalCentre({
      frustum: CAMERA.frustum,
      zoom,
      boxTop: box.top,
      boxBottom: box.bottom,
      bottomSlackShare: 0.25,
    });
    const basis = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    const dockShift = dock * CAMERA.frustum / (h * zoom);
    const screenOffset = new THREE.Vector3(box.centreX - dockShift, centreY, 0).applyMatrix4(basis);
    const target = defaultTarget.add(screenOffset);
    controls.target.copy(target);
    camera.position.copy(target).add(offset);
    camera.zoom = zoom;
    ensureOrbitDepth(camera, controls.target);
    camera.updateProjectionMatrix();
    controls.update();
  };

  const refreshTags = () => {
    const { h } = getSize();
    const px = (TAG_WORLD_H * h * camera.zoom) / (2 * CAMERA.frustum);
    const factor = px > 0 ? Math.min(1.4, Math.max(0.55, TAG_TARGET_PX / px)) : 1;
    setTagLegibility(factor);
  };

  frameRoom();
  refreshTags();

  const handleResize = () => {
    const { w, h, aspect } = getSize();
    updateCameraAspect(camera, aspect);
    updateResolution(w, h);
    renderer.setSize(w, h, false);
    refreshTags();
  };

  const resizeObserver =
    typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null;
  if (resizeObserver && canvas.parentElement) {
    resizeObserver.observe(canvas.parentElement);
  }
  window.addEventListener("resize", handleResize);

  // Spawn the Talentor agents once and update their work as traces change.
  const spawnedIds = new Set();
  const lastState = new Map();

  let latestStations = stations;
  const syncAgentBehavior = (station) => {
    const prev = lastState.get(station.id);
    if (station.discoveryReady !== undefined) {
      const work = station.discoveryWork;
      if (station.discoveryReady && (!prev?.discoveryReady ||
        work?.id !== prev.discoveryWork?.id || work?.state !== prev.discoveryWork?.state)) {
        manager.handleEvent({ type: "discovery-office-work", id: station.id, work });
      }
      lastState.set(station.id, { discoveryReady: station.discoveryReady, discoveryWork: work });
      return;
    }
    if (station.deskWorkReady !== undefined) {
      const work = station.deskWork;
      const older = prev?.deskWork;
      if (station.deskWorkReady && (!prev?.deskWorkReady || work?.id !== older?.id ||
          work?.state !== older?.state || work?.motion !== older?.motion ||
          work?.target !== older?.target || work?.routine !== older?.routine ||
          work?.pickup !== older?.pickup)) {
        manager.handleEvent({ type: "desk-office-work", id: station.id, work });
      }
      lastState.set(station.id, { deskWorkReady: station.deskWorkReady, deskWork: work });
      return;
    }
    const taskTitle = station.taskTitle ?? "";
    const officeMotion = station.officeMotion;
    if (prev && prev.working === station.working && prev.taskTitle === taskTitle && prev.officeMotion === officeMotion) return;
    lastState.set(station.id, { working: station.working, taskTitle, officeMotion });
    if (officeMotion !== undefined && officeMotion !== prev?.officeMotion) {
      manager.handleEvent({ type: "office-motion", id: station.id, motion: officeMotion });
    }

    if (station.working) {
      if (!prev?.working) {
        manager.handleEvent({ type: "status", id: station.id, status: "working", direct: true });
      }
      if (taskTitle !== prev?.taskTitle) {
        manager.handleEvent({ type: "job", id: station.id, job: taskTitle });
      }
    } else if (prev?.working) {
      if (prev?.working) manager.handleEvent({ type: "job", id: station.id, job: "" });
      manager.handleEvent({
        type: "status",
        id: station.id,
        status:
          station.statusLabel === "Needs review" || station.statusLabel === "Queued"
            ? "waiting"
            : "idle",
      });
    }
  };

  const syncStations = (nextStations) => {
    nextStations.forEach((station) => {
      if (!spawnedIds.has(station.id)) {
        spawnedIds.add(station.id);
        manager.handleEvent({
          type: "spawn",
          id: station.id,
          name: station.name,
          color: Number.parseInt(station.color.replace("#", ""), 16) || undefined,
          resident: true,
        }, TALENTOR_SOURCE);
      } else {
        manager.agents.get(station.id)?.agent.setName(station.name);
      }
      syncAgentBehavior(station);
    });
  };

  syncStations(stations);

  // Coffee and couch breaks can happen after work ends; the next real task takes priority.
  const ambientTimer = window.setInterval(() => {
    const idleAgents = latestStations.filter((s) => {
      if (s.working || s.officeMotion !== undefined) return false;
      const rec = manager.agents.get(s.id);
      if (!rec || rec.deskWorkSequence || rec.discoverySequence || !rec.controller.idle) return false;
      const dState = s.deskWork?.state;
      const gState = s.discoveryWork?.state;
      if (dState && ['working', 'handoff', 'failed', 'review'].includes(dState)) return false;
      if (gState && ['searching', 'saving', 'failed'].includes(gState)) return false;
      return true;
    });
    if (!idleAgents.length) return;
    const picked = idleAgents[Math.floor(Math.random() * idleAgents.length)];
    const roll = Math.random();
    if (roll < 0.52) {
      manager.handleEvent({ type: "activity", id: picked.id, activity: "drink" });
    } else {
      manager.handleEvent({ type: "activity", id: picked.id, activity: "couch" });
    }
  }, 8500);

  let selectedAgentId = null;
  const setSelectedId = (id) => {
    selectedAgentId = id;
  };

  // Floor-plane pointer drag & raycasting for both our 6 agents and editable objects.
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const floorHit = new THREE.Vector3();
  let press = null;
  let draggingMovable = null;
  let dragOffset = new THREE.Vector3();

  const updatePointer = (e) => {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    pointer.x = ((e.clientX - box.left) / box.width) * 2 - 1;
    pointer.y = -((e.clientY - box.top) / box.height) * 2 + 1;
    return true;
  };

  const projected = new THREE.Vector3();
  const bodyOffset = new THREE.Vector3();
  const pickAgent = (e) => {
    if (!updatePointer(e)) return null;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    const agents = [...manager.agents.values()].map(rec => rec.agent).filter(agent => agent.root.visible);
    for (const agent of agents) agent.root.updateWorldMatrix(true, true);
    const tags = agents.filter(agent => agent.nameTag.visible).map(agent => agent.nameTag);
    const hits = raycaster.intersectObjects(tags, false);
    const tag = hits[0] && manager.agentIdFromObject(hits[0].object);
    if (tag) return tag;

    const bodies = raycaster.intersectObjects(agents.map(agent => agent.body), true);
    const hit = bodies.find(({ object }) => {
      for (let parent = object; parent; parent = parent.parent) if (!parent.visible) return false;
      return true;
    });
    if (hit) return manager.agentIdFromObject(hit.object);

    const box = canvas.getBoundingClientRect();
    let best = null;
    let distance = 13;
    for (const agent of agents) {
      agent.head.getWorldPosition(projected);
      agent.root.getWorldPosition(bodyOffset);
      projected.lerp(bodyOffset, 0.3).project(camera);
      const dx = (pointer.x - projected.x) * box.width / 2;
      const dy = (pointer.y - projected.y) * box.height / 2;
      const gap = Math.hypot(dx, dy);
      if (projected.z >= -1 && projected.z <= 1 && gap < distance) {
        distance = gap;
        best = agent.id;
      }
    }
    return best;
  };

  const movableFromObject = (obj) => {
    let cur = obj;
    while (cur) {
      if (cur.userData?.movable) return cur.userData.movable;
      cur = cur.parent;
    }
    return null;
  };

  const onPointerDown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, agent: objectEditMode ? null : pickAgent(e), moved: false };
    if (!objectEditMode || !updatePointer(e)) return;
    raycaster.setFromCamera(pointer, camera);
    const propHits = raycaster.intersectObjects(propHandles.propsRoot.children, true);
    if (propHits.length) {
      const m = movableFromObject(propHits[0].object);
      if (m && raycaster.ray.intersectPlane(floorPlane, floorHit)) {
        draggingMovable = m;
        canvas.setPointerCapture(e.pointerId);
        dragOffset.set((m.spec.x ?? 0) - floorHit.x, 0, (m.spec.z ?? 0) - floorHit.z);
        controls.enabled = false;
        selectedObjectKey = m.key;
        onSelectObject?.(m.key);
        updateSelectionHelper();
      }
    }
  };

  let pendingDrag = null;
  const onPointerMove = (e) => {
    if (press?.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) press.moved = true;
    if (draggingMovable) pendingDrag = e;
  };

  const updateDrag = (e) => {
    if (!draggingMovable || !updatePointer(e)) return;
    raycaster.setFromCamera(pointer, camera);
    if (raycaster.ray.intersectPlane(floorPlane, floorHit)) {
      const nx = Math.max(1.5, Math.min(ROOM.W - 1.5, floorHit.x + dragOffset.x));
      const nz = Math.max(1.5, Math.min(ROOM.D - 1.5, floorHit.z + dragOffset.z));
      const x = Math.round(nx * 4) / 4;
      const z = Math.round(nz * 4) / 4;
      if (draggingMovable.spec.x === x && draggingMovable.spec.z === z) return;
      draggingMovable.spec.x = x;
      draggingMovable.spec.z = z;
      draggingMovable.relocate();
      updateSelectionHelper();
    }
  };

  const onPointerUp = (e) => {
    if (press?.id !== e.pointerId) return;
    const tap = press;
    press = null;
    if (draggingMovable) {
      if (tap.moved && e.type !== "pointercancel") updateDrag(e);
      else if (pendingDrag) updateDrag(pendingDrag);
      pendingDrag = null;
      requestInteraction();
      reviseLayout();
      manager.nav.rebuild();
      for (const rec of manager.agents.values()) rec.controller.replan();
      saveSavedLayout();
      notifySceneChange();
      draggingMovable = null;
      controls.enabled = true;
      return;
    }
    if (e.type === "pointercancel" || tap.moved || Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8 || !updatePointer(e)) return;

    raycaster.setFromCamera(pointer, camera);
    if (objectEditMode) {
      const propHits = raycaster.intersectObjects(propHandles.propsRoot.children, true);
      if (propHits.length) {
        const m = movableFromObject(propHits[0].object);
        if (m) {
          selectedObjectKey = m.key;
          onSelectObject?.(m.key);
          updateSelectionHelper();
          return;
        }
      }
    }

    const hitId = tap.agent ?? pickAgent(e);
    if (hitId) onSelect(hitId);
  };

  for (const [type, handler] of [
    ["pointerdown", onPointerDown], ["pointermove", onPointerMove],
    ["pointerup", onPointerUp], ["pointercancel", onPointerUp],
  ]) canvas.addEventListener(type, handler, true);

  const wallClockTimer = window.setInterval(() => {
    propHandles.wallClock?.setTime(worldClock.now());
  }, 500);
  propHandles.wallClock?.setTime(worldClock.now());

  let cameraTargetGoal = null;
  controls.addEventListener("start", () => {
    cameraTargetGoal = null;
    cameraDragging = true;
    requestInteraction();
  });
  controls.addEventListener("end", () => {
    cameraDragging = false;
    requestInteraction();
  });

  const applyCameraAction = (action) => {
    requestInteraction();
    if (action.type === "reset") {
      cameraTargetGoal = null;
      frameRoom();
      refreshTags();
      return;
    }
    if (action.type === "zoom-in" || action.type === "zoom-out") {
      const factor = action.type === "zoom-in" ? 1.25 : 0.8;
      const nextZoom = Math.max(
        CAMERA.minZoom,
        Math.min(CAMERA.maxZoom, camera.zoom * factor),
      );
      cameraTargetGoal = { target: controls.target.clone(), zoom: nextZoom };
      return;
    }
    if (action.type === "focus") {
      const targetId =
        action.stationId ??
        (action.station !== undefined ? latestStations[action.station]?.id : undefined);
      const rec = targetId ? manager.agents.get(targetId) : null;
      if (rec) {
        const pos = rec.agent.root.position;
        cameraTargetGoal = {
          target: new THREE.Vector3(pos.x, 1.2, pos.z),
          zoom: Math.min(CAMERA.maxZoom, Math.max(camera.zoom, 1.55)),
        };
      }
    }
  };

  const setEnvironment = (nextEnv) => {
    const nextBuilding = BUILDINGS[nextEnv.building] ? nextEnv.building : envState.building;
    const nextSeason = SEASONS[nextEnv.season] ? nextEnv.season : envState.season;
    const nextTime = nextEnv.timePreset ?? envState.timePreset;
    const lookChanged = nextBuilding !== envState.building || nextSeason !== envState.season;

    envState = { building: nextBuilding, season: nextSeason, timePreset: nextTime };
    applyTimePreset(nextTime);
    propHandles.wallClock?.setTime(worldClock.now());

    if (!lookChanged) return;

    const previous = environment;
    const oldScenery = scenery;
    theme = resolveTheme(project, { season: nextSeason, building: nextBuilding });
    root.remove(oldScenery);
    applyPalette(theme.palette);
    propHandles.retheme(theme);
    disposeSubtree(oldScenery, { keep: root });
    clearMaterialCache({ keep: root });
    releaseNightLightAssets();

    scenery = new THREE.Group();
    root.add(scenery);
    lights = addLighting(scenery, theme.light);
    const nextSun = applyTimeOfDay(lights, worldClock.hours(), theme, scene);
    environment = buildEnvironment(scenery, theme);
    applyNightLights(environment.nightLights, nextSun.lampOn ? 1 : 0);

    if (previous.elevator && environment.elevator) {
      for (const k of ["state", "carY", "targetY", "doorT", "_hold", "_dwell"]) {
        environment.elevator[k] = previous.elevator[k];
      }
      environment.elevator.update(0);
    } else if (previous.door?.pivot && environment.door?.pivot) {
      environment.door._hold = previous.door._hold;
      environment.door.pivot.rotation.y = previous.door.pivot.rotation.y;
    }

    for (const k of Object.keys(previous)) delete props[k];
    Object.assign(props, environment);
    manager.redecorate(previous);
    deliveries.redecorate(environment, previous);
    mail.relocate();
    birds.relocate();
  };

  const syncAfterRoomEdit = () => {
    propHandles.sync();
    reviseLayout();
    manager.nav.rebuild();
    for (const rec of manager.agents.values()) rec.controller.replan();
    saveSavedLayout();
    notifySceneChange();
  };

  const addObjectToRoom = (typeKey) => {
    const spot = findOpenFloorSpot();
    const added = addObject(typeKey, spot);
    if (!added) return null;
    syncAfterRoomEdit();
    selectedObjectKey = added.key;
    onSelectObject?.(added.key);
    updateSelectionHelper();
    return added.key;
  };

  const moveRoomObject = (key, dx, dz) => {
    const found = movables(propHandles.propsRoot).find((m) => m.key === key);
    if (!found) return;
    found.spec.x = Math.max(1.5, Math.min(ROOM.W - 1.5, (found.spec.x ?? 0) + dx));
    found.spec.z = Math.max(1.5, Math.min(ROOM.D - 1.5, (found.spec.z ?? 0) + dz));
    found.relocate();
    reviseLayout();
    manager.nav.rebuild();
    for (const rec of manager.agents.values()) rec.controller.replan();
    saveSavedLayout();
    notifySceneChange();
  };

  const rotateRoomObject = (key) => {
    const found = movables(propHandles.propsRoot).find((m) => m.key === key);
    if (!found || !("facing" in found.spec)) return;
    found.spec.facing = ((found.spec.facing ?? 0) + Math.PI / 2) % (Math.PI * 2);
    found.relocate();
    reviseLayout();
    manager.nav.rebuild();
    for (const rec of manager.agents.values()) rec.controller.replan();
    saveSavedLayout();
    notifySceneChange();
  };

  const colorRoomObject = (key, colorKey) => {
    const found = movables(propHandles.propsRoot).find((m) => m.key === key);
    if (!found) return;
    found.spec.color = colorKey || null;
    found.obj.userData.repaint?.(found.spec.color);
    saveSavedLayout();
    notifySceneChange();
  };

  const removeRoomObject = (key) => {
    if (!removeObject(key)) return false;
    if (selectedObjectKey === key) {
      selectedObjectKey = null;
      onSelectObject?.(null);
    }
    syncAfterRoomEdit();
    return true;
  };

  const resetRoomObjects = () => {
    clearSavedLayout();
    resetLayout();
    applyLayout(officeArrangement);
    let idx = 0;
    while (DESKS.length < Math.max(6, latestStations.length)) {
      const spot = extraDeskSpot(idx++);
      if (!addDesk({ id: `desk-${DESKS.length + 1}`, ...spot })) break;
    }
    selectedObjectKey = null;
    onSelectObject?.(null);
    syncAfterRoomEdit();
  };

  let rafId = 0;
  let prevTime = performance.now();
  let notifiedReady = false;
  const scratch = new THREE.Vector3();

  const animate = (now) => {
    rafId = requestAnimationFrame(animate);
    const dt = Math.min((now - prevTime) / 1000, 0.05);
    prevTime = now;
    const moving = Boolean(cameraDragging || draggingMovable || cameraTargetGoal || now < moveUntil);
    if (moving !== interactionQuality) {
      interactionQuality = moving;
      const { w, h } = getSize();
      updateResolution(w, h);
      if (moving) canvas.dataset.officeMoving = "";
      else {
        delete canvas.dataset.officeMoving;
        shadowAt = -Infinity;
      }
    }
    if (pendingDrag) {
      updateDrag(pendingDrag);
      pendingDrag = null;
    }

    manager.update(dt);
    for (const desk of propHandles.desks) desk.update(dt);
    propHandles.mailbox?.update(dt);
    for (const s of stationsOfKind("printer")) propHandles.byStation[s.id]?.update?.(dt);
    for (const shelf of propHandles.bookshelves) shelf.globe?.update(dt);
    for (const t of propHandles.telescopes ?? []) t.scope?.update(dt);
    propHandles.door?.update(dt);
    mail.update(dt);
    birds.update(dt);
    deliveries.update(dt);

    for (const [id, rec] of manager.agents.entries()) {
      const ring = rec.agent?.statusRing;
      if (!ring) continue;
      const isSelected = id === selectedAgentId;
      ring.scale.setScalar(isSelected ? 1.28 : 1);
      ring.material.opacity = isSelected ? 0.95 : 0.55;
    }
    updateSelectedPath();

    if (now - lightAt >= 500) {
      const nextSun = applyTimeOfDay(lights, worldClock.hours(), theme, scene);
      applyNightLights(environment.nightLights, nextSun.lampOn ? 1 : 0);
      lightAt = now;
    }

    if (cameraTargetGoal) {
      const step = reduced ? 1 : Math.min(1, dt * 8);
      scratch.copy(cameraTargetGoal.target).sub(controls.target);
      const offset = camera.position.clone().sub(controls.target);
      controls.target.lerp(cameraTargetGoal.target, step);
      camera.position.copy(controls.target).add(offset);
      camera.zoom = THREE.MathUtils.lerp(camera.zoom, cameraTargetGoal.zoom, step);
      camera.updateProjectionMatrix();
      refreshTags();
      if (
        scratch.lengthSq() < 0.001 &&
        Math.abs(camera.zoom - cameraTargetGoal.zoom) < 0.01
      ) {
        cameraTargetGoal = null;
      }
    }

    controls.update();
    clampPan(camera, controls);
    ensureOrbitDepth(camera, controls.target);
    framesSinceShadow++;
    if (shadowAt === -Infinity || (framesSinceShadow >= (moving ? 5 : 2) && now - shadowAt >= (moving ? 240 : 90))) {
      renderer.shadowMap.needsUpdate = true;
      shadowAt = now;
      framesSinceShadow = 0;
    }
    renderer.render(scene, camera);

    if (!notifiedReady) {
      notifiedReady = true;
      notifySceneChange();
      onReady();
    }
  };

  rafId = requestAnimationFrame(animate);

  return {
    updateStations(next) {
      latestStations = next;
      syncStations(next);
    },
    setSelected: setSelectedId,
    setEnvironment,
    setObjectEditMode(enabled) {
      objectEditMode = Boolean(enabled);
      updateSelectionHelper();
    },
    setSelectedObject(key) {
      selectedObjectKey = key;
      updateSelectionHelper();
    },
    addObject: addObjectToRoom,
    moveObject: moveRoomObject,
    rotateObject: rotateRoomObject,
    colorObject: colorRoomObject,
    removeObject: removeRoomObject,
    resetRoom: resetRoomObjects,
    applyCameraAction,
    setTouchMode: (mode) => { controls.touches.ONE = mode === "pan" ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE; },
    dispose() {
      cancelAnimationFrame(rafId);
      clearInterval(ambientTimer);
      clearInterval(wallClockTimer);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", handleResize);
      canvas.removeEventListener("pointerdown", onPointerDown, true);
      canvas.removeEventListener("pointermove", onPointerMove, true);
      canvas.removeEventListener("pointerup", onPointerUp, true);
      canvas.removeEventListener("pointercancel", onPointerUp, true);
      controls.dispose();
      scene.remove(root);
      disposeSubtree(root);
      clearMaterialCache();
      releaseNightLightAssets();
      reflections.dispose?.();
      renderer.dispose();
    },
  };
}

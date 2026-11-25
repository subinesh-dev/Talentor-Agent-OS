import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  CanvasTexture,
  Color,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PCFShadowMap,
  SRGBColorSpace,
  Vector3,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type Station = {
  id: string;
  name: string;
  color: string;
  working: boolean;
};

export type CameraAction = {
  type: "zoom-in" | "zoom-out" | "reset" | "focus";
  station?: number;
};

const ROOM_COUNT = 5;
const CAMERA_OFFSET = new Vector3(11, 14, 16);
const overviewRotation = new Matrix4().lookAt(
  CAMERA_OFFSET,
  new Vector3(),
  new Vector3(0, 1, 0),
);

function position(index: number, count: number) {
  const angle = (index / count) * Math.PI * 2 + 0.2;
  const radius = count > ROOM_COUNT ? Math.max(5.5, count * 1.05) : 5.15;
  return [Math.sin(angle) * radius, Math.cos(angle) * -radius] as const;
}

function officeBounds(count: number) {
  const inverse = overviewRotation.clone().invert();
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (let index = 0; index < count; index++) {
    const [x, z] = position(index, count);
    for (const dx of [-2.18, 2.18]) {
      for (const dz of [-1.94, 1.94]) {
        for (const y of [-0.27, 1.99]) {
          const point = new Vector3(x + dx, y, z + dz).applyMatrix4(inverse);
          min.min(point);
          max.max(point);
        }
      }
    }
  }
  return {
    target: new Vector3(
      (min.x + max.x) / 2,
      (min.y + max.y) / 2,
      0,
    ).applyMatrix4(overviewRotation),
    width: max.x - min.x,
    height: max.y - min.y,
  };
}

function OfficeCamera({
  action,
  count,
  reduced,
}: {
  action: CameraAction;
  count: number;
  reduced: boolean;
}) {
  const { camera, gl, size } = useThree();
  const orbit = useRef<OrbitControls | null>(null);
  const destination = useRef({ target: new Vector3(), zoom: 1 });
  const moving = useRef(false);
  const scratch = useRef(new Vector3());
  const view = camera as OrthographicCamera;
  const bounds = useMemo(() => officeBounds(count), [count]);
  const fit =
    Math.min(size.width / bounds.width, size.height / bounds.height) * 0.94;

  useEffect(() => {
    camera.position.copy(CAMERA_OFFSET);
    const canvas = gl.domElement;
    const allowPageScroll = (event: WheelEvent) => {
      // OrbitControls cancels every wheel event it receives. Leave the browser's
      // scrolling behavior intact unless the user is holding Ctrl.
      if (!event.ctrlKey) event.stopImmediatePropagation();
    };
    canvas.addEventListener("wheel", allowPageScroll, {
      capture: true,
      passive: true,
    });
    const controls = new OrbitControls(camera, canvas);
    controls.maxPolarAngle = Math.PI / 2.48;
    controls.minPolarAngle = Math.PI / 6;
    controls.enableDamping = !reduced;
    controls.dampingFactor = 0.12;
    const interrupt = () => {
      moving.current = false;
    };
    controls.addEventListener("start", interrupt);
    controls.update();
    orbit.current = controls;
    return () => {
      canvas.removeEventListener("wheel", allowPageScroll, true);
      controls.dispose();
      orbit.current = null;
    };
  }, [camera, gl, reduced]);

  useEffect(() => {
    const controls = orbit.current;
    if (!controls) return;
    view.left = -size.width / 2;
    view.right = size.width / 2;
    view.top = size.height / 2;
    view.bottom = -size.height / 2;
    controls.minZoom = fit * 0.72;
    controls.maxZoom = fit * 3.5;
    if (action.type === "reset") {
      controls.target.copy(bounds.target);
      view.position.copy(bounds.target).add(CAMERA_OFFSET);
      view.zoom = fit;
      view.updateProjectionMatrix();
      controls.update();
      destination.current = { target: controls.target.clone(), zoom: fit };
    } else if (action.type === "focus" && action.station !== undefined) {
      const [x, z] = position(action.station, count);
      destination.current = {
        target: new Vector3(x, 0.85, z),
        zoom: fit * 2.4,
      };
    } else {
      const factor = action.type === "zoom-in" ? 1.25 : 0.8;
      destination.current = {
        target: controls.target.clone(),
        zoom: MathUtils.clamp(
          (moving.current ? destination.current.zoom : view.zoom) * factor,
          controls.minZoom,
          controls.maxZoom,
        ),
      };
    }
    view.updateProjectionMatrix();
    moving.current = true;
  }, [action, bounds, count, fit, size.height, size.width, view]);

  useFrame((_, delta) => {
    const controls = orbit.current;
    if (!controls) return;
    if (moving.current) {
      const weight = reduced ? 1 : 1 - Math.exp(-delta * 8);
      const { target, zoom } = destination.current;
      const translation = scratch.current
        .copy(target)
        .sub(controls.target)
        .multiplyScalar(weight);
      controls.target.add(translation);
      view.position.add(translation);
      view.zoom = MathUtils.lerp(view.zoom, zoom, weight);
      view.updateProjectionMatrix();
      moving.current =
        controls.target.distanceTo(target) > 0.01 ||
        Math.abs(view.zoom - zoom) > 0.05;
    }
    controls.update();
  });
  return null;
}

type Triple = [number, number, number];

function Block({
  at,
  dimensions,
  color,
  glow,
  radius = 0,
  shadow = true,
}: {
  at: Triple;
  dimensions: Triple;
  color: string;
  glow?: boolean;
  radius?: number;
  shadow?: boolean;
}) {
  const [width, height, depth] = dimensions;
  const rounded = useMemo(
    () =>
      radius
        ? new RoundedBoxGeometry(width, height, depth, 2, radius)
        : undefined,
    [width, height, depth, radius],
  );
  useEffect(() => () => rounded?.dispose(), [rounded]);
  return (
    <mesh
      position={at}
      geometry={rounded}
      castShadow={shadow}
      receiveShadow={shadow}
    >
      {!rounded && <boxGeometry args={dimensions} />}
      <meshStandardMaterial
        color={color}
        emissive={glow ? color : "#000000"}
        emissiveIntensity={glow ? 0.55 : 0}
        roughness={glow ? 0.36 : 0.61}
      />
    </mesh>
  );
}

function StationLabel({ name }: { name: string }) {
  const [texture, setTexture] = useState<CanvasTexture>();
  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 100;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.beginPath();
    ctx.roundRect(2, 6, 508, 88, 19);
    ctx.fillStyle = "#172638";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#92a7bd";
    ctx.stroke();
    ctx.font = "600 42px DM Sans, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#eef5ff";
    ctx.fillText(name, 256, 51, 458);
    const next = new CanvasTexture(canvas);
    next.colorSpace = SRGBColorSpace;
    setTexture(next);
    return () => next.dispose();
  }, [name]);
  if (!texture) return null;
  return (
    <sprite position={[0, 1.67, -1.58]} scale={[2.55, 0.5, 1]}>
      <spriteMaterial map={texture} transparent toneMapped={false} />
    </sprite>
  );
}

function Workstation({
  station,
  index,
  count,
  selected,
  reduced,
  pick,
}: {
  station: Station;
  index: number;
  count: number;
  selected: boolean;
  reduced: boolean;
  pick: () => void;
}) {
  const [x, z] = position(index, count);
  const floorColor = useMemo(
    () => new Color(station.color).lerp(new Color("#35455a"), 0.21).getStyle(),
    [station.color],
  );
  const activityColor = station.working ? "#8af8d1" : "#7894ab";
  const head = useRef<Group>(null);
  const light = useRef<Mesh>(null);
  const monitorLine = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    const time = clock.elapsedTime * 3 + index;
    if (head.current) {
      head.current.rotation.y =
        station.working && !reduced ? Math.sin(time) * 0.18 : 0;
      head.current.position.y =
        1.05 + (station.working && !reduced ? Math.sin(time * 2) * 0.045 : 0);
    }
    if (light.current)
      light.current.scale.setScalar(
        station.working && !reduced ? 1 + Math.sin(time) * 0.19 : 1,
      );
    if (monitorLine.current) {
      monitorLine.current.scale.x =
        station.working && !reduced ? 0.62 + 0.3 * Math.sin(time * 1.4) : 1;
    }
  });
  return (
    <group
      position={[x, 0, z]}
      onClick={(event) => {
        event.stopPropagation();
        if (event.delta < 5) pick();
      }}
    >
      <StationLabel name={station.name} />
      <Block
        at={[0, 0.015, 0]}
        dimensions={[4.12, 0.29, 3.56]}
        color="#162337"
        radius={0.1}
      />
      <Block
        at={[0, 0.125, 0]}
        dimensions={[4.07, 0.1, 3.51]}
        color="#2c4056"
        radius={0.045}
      />
      <Block
        at={[0, 0.19, 0]}
        dimensions={[3.96, 0.09, 3.41]}
        color={floorColor}
        radius={0.035}
      />
      <Block
        at={[0, 0.77, -1.64]}
        dimensions={[4, 1.08, 0.17]}
        color={station.color}
        radius={0.045}
      />
      <Block
        at={[-1.93, 0.61, -0.51]}
        dimensions={[0.15, 0.76, 2.1]}
        color={station.color}
        radius={0.04}
      />
      <Block
        at={[0, 1.33, -1.64]}
        dimensions={[4.03, 0.05, 0.2]}
        color="#e1ebf5"
      />
      <Block
        at={[-1.93, 1, -0.51]}
        dimensions={[0.18, 0.05, 2.12]}
        color="#c2cfdf"
      />
      <Block
        at={[0.17, 0.95, -1.54]}
        dimensions={[1.94, 0.49, 0.045]}
        color="#24364b"
      />
      {[-0.53, 0.17, 0.86].map((windowX) => (
        <Block
          key={windowX}
          at={[windowX, 0.95, -1.51]}
          dimensions={[0.59, 0.34, 0.026]}
          color="#41607a"
          shadow={false}
        />
      ))}
      <Block
        at={[0.08, 0.248, 0.26]}
        dimensions={[2.35, 0.025, 1.82]}
        color="#27394b"
        radius={0.012}
      />
      <Block
        at={[1.9, 0.245, 0.56]}
        dimensions={[0.027, 0.022, 1.88]}
        color="#d0deed"
        shadow={false}
      />
      <Block
        at={[-1.85, 0.245, 0.77]}
        dimensions={[0.025, 0.025, 1.48]}
        color="#d0deed"
        shadow={false}
      />
      <Block
        at={[0.12, 0.77, -0.54]}
        dimensions={[1.85, 0.14, 0.83]}
        color="#e3ddd2"
        radius={0.061}
      />
      <Block
        at={[-0.65, 0.49, -0.54]}
        dimensions={[0.11, 0.49, 0.68]}
        color="#36465a"
      />
      <Block
        at={[0.89, 0.49, -0.54]}
        dimensions={[0.11, 0.49, 0.68]}
        color="#36465a"
      />
      <Block
        at={[0.17, 0.9, -0.8]}
        dimensions={[0.31, 0.11, 0.24]}
        color="#23364b"
      />
      <Block
        at={[0.17, 1.16, -0.82]}
        dimensions={[0.99, 0.48, 0.095]}
        color="#142233"
        radius={0.045}
      />
      <Block
        at={[0.17, 1.16, -0.762]}
        dimensions={[0.86, 0.36, 0.022]}
        color={station.working ? "#74dec5" : "#3d637f"}
        glow={station.working}
        shadow={false}
      />
      <Block
        at={[0.05, 1.19, -0.746]}
        dimensions={[0.53, 0.03, 0.012]}
        color="#b6d7dc"
        shadow={false}
      />
      <mesh ref={monitorLine} position={[-0.05, 1.1, -0.746]}>
        <boxGeometry args={[0.32, 0.025, 0.012]} />
        <meshBasicMaterial color={station.working ? "#e3fff6" : "#84abc1"} />
      </mesh>
      <mesh position={[0.79, 0.897, -0.32]} castShadow receiveShadow>
        <cylinderGeometry args={[0.087, 0.07, 0.115, 14]} />
        <meshStandardMaterial color="#596f84" roughness={0.26} />
      </mesh>
      <Block
        at={[0.15, 0.86, -0.32]}
        dimensions={[0.57, 0.032, 0.2]}
        color="#33455a"
      />
      <Block
        at={[0.15, 0.48, 0.39]}
        dimensions={[0.63, 0.43, 0.59]}
        color="#172333"
        radius={0.12}
      />
      <Block
        at={[0.15, 0.77, 0.37]}
        dimensions={[0.49, 0.46, 0.42]}
        color={station.working ? "#91e8d0" : "#d4ddea"}
        radius={0.14}
      />
      <group ref={head} position={[0.15, 1.05, 0.33]}>
        <mesh castShadow>
          <sphereGeometry args={[0.23, 22, 16]} />
          <meshPhysicalMaterial
            color="#213448"
            roughness={0.33}
            clearcoat={0.64}
          />
        </mesh>
        <Block
          at={[0, 0, -0.202]}
          dimensions={[0.32, 0.12, 0.06]}
          color={station.working ? "#97ffe7" : "#81a8ca"}
          glow={station.working}
          shadow={false}
        />
      </group>
      <mesh position={[1.36, 0.39, 0.91]} castShadow receiveShadow>
        <cylinderGeometry args={[0.24, 0.16, 0.3, 18]} />
        <meshStandardMaterial color="#b88467" roughness={0.77} />
      </mesh>
      <group position={[1.36, 0.66, 0.91]}>
        {(
          [
            [-0.13, 0.02, 0.02],
            [0.13, 0.04, 0.06],
            [0, 0.16, -0.08],
          ] as Triple[]
        ).map((p, leaf) => (
          <mesh
            key={leaf}
            position={p}
            rotation={[0.25, leaf, leaf - 1]}
            scale={[0.72, 1.15, 0.7]}
            castShadow
          >
            <icosahedronGeometry args={[0.19, 1]} />
            <meshStandardMaterial
              color={leaf === 1 ? "#538b73" : "#80b895"}
              roughness={0.82}
            />
          </mesh>
        ))}
      </group>
      <mesh
        ref={light}
        position={[-1.34, 0.31, 1.16]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <ringGeometry args={[0.14, 0.24, 24]} />
        <meshBasicMaterial color={activityColor} />
      </mesh>
      {selected && (
        <Block
          at={[0, 0.28, 1.71]}
          dimensions={[3.96, 0.07, 0.07]}
          color="#b7fae9"
          glow
        />
      )}
    </group>
  );
}

function OfficeHub({
  reduced,
  working,
}: {
  reduced: boolean;
  working: boolean;
}) {
  const core = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    if (!core.current) return;
    const time = reduced ? 0 : clock.elapsedTime;
    core.current.rotation.y = Math.PI / 5 + time * (working ? 0.48 : 0.24);
    core.current.position.y = 0.94 + Math.sin(time * 1.8) * 0.07;
  });
  return (
    <>
      <mesh position={[0, 0.011, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.72, 1.87, 0.28, 40]} />
        <meshStandardMaterial
          color="#22384c"
          roughness={0.43}
          metalness={0.2}
        />
      </mesh>
      <mesh position={[0, 0.16, 0]} receiveShadow>
        <cylinderGeometry args={[1.48, 1.61, 0.09, 40]} />
        <meshStandardMaterial
          color="#293f56"
          roughness={0.37}
          metalness={0.24}
        />
      </mesh>
      {[1.36, 1.79, 2.13].map((radius, index) => (
        <mesh
          key={radius}
          position={[0, index === 0 ? 0.215 : -0.13, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[radius, radius + 0.032, 80]} />
          <meshBasicMaterial
            color={
              working && index === 0
                ? "#8bf5d8"
                : index === 2
                  ? "#385a72"
                  : "#618ea7"
            }
          />
        </mesh>
      ))}
      <mesh
        ref={core}
        position={[0, 0.94, 0]}
        rotation={[0.32, 0.55, 0.24]}
        castShadow
      >
        <octahedronGeometry args={[0.72, 0]} />
        <meshPhysicalMaterial
          color="#6bb6d7"
          emissive="#275e83"
          emissiveIntensity={0.45}
          roughness={0.29}
          metalness={0.23}
          clearcoat={0.8}
        />
      </mesh>
    </>
  );
}

export default function AgentOfficeScene({
  stations,
  selected,
  action,
  reduced,
  onSelect,
  onReady,
}: {
  stations: Station[];
  selected: string | null;
  action: CameraAction;
  reduced: boolean;
  onSelect: (id: string) => void;
  onReady: () => void;
}) {
  return (
    <Canvas
      orthographic
      camera={{ position: CAMERA_OFFSET, near: 0.1, far: 130 }}
      shadows={{ type: PCFShadowMap }}
      dpr={[1, 1.5]}
      gl={{ antialias: true, alpha: false, powerPreference: "low-power" }}
      fallback={
        <p className="agent-office-fallback">
          3D view unavailable. Select an agent below to inspect their work.
        </p>
      }
      onCreated={onReady}
    >
      <color attach="background" args={["#101a29"]} />
      <fog attach="fog" args={["#101a29", 23, 48]} />
      <hemisphereLight args={["#d2e5ff", "#364459", 1.6]} />
      <directionalLight
        position={[-5, 15, 9]}
        intensity={2.35}
        color="#ffe6cf"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-13}
        shadow-camera-right={13}
        shadow-camera-top={13}
        shadow-camera-bottom={-13}
        shadow-camera-far={45}
        shadow-normalBias={0.035}
        shadow-radius={3}
      />
      <directionalLight position={[9, 6, -9]} intensity={1.1} color="#8ebcff" />
      <mesh
        position={[0, -0.155, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[140, 140]} />
        <meshStandardMaterial color="#101b2b" roughness={1} />
      </mesh>
      <gridHelper
        args={[42, 42, "#25384f", "#243448"]}
        position={[0, -0.14, 0]}
      />
      <OfficeHub
        reduced={reduced}
        working={stations.some((station) => station.working)}
      />
      {stations.map((station, index) => (
        <Workstation
          key={station.id}
          station={station}
          index={index}
          count={stations.length}
          selected={selected === station.id}
          reduced={reduced}
          pick={() => onSelect(station.id)}
        />
      ))}
      <OfficeCamera action={action} count={stations.length} reduced={reduced} />
    </Canvas>
  );
}

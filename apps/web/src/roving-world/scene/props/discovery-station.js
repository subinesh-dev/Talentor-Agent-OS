import { box, group } from "../build.js";

// Twin printer-sized DB racks (Jobs DB & Candidates DB) flanking the central
// laptop + review-tray workstation near the printer.
export function buildDiscoveryStation(root, printer) {
  const onLeftWall = printer && printer.x < 4;
  const x = onLeftWall ? 1.15 : 24.8;
  const z = onLeftWall ? Math.max(5.2, printer.z - 4.2) : 5.2;
  const station = group(x, 0, z);
  station.rotation.y = onLeftWall ? Math.PI / 2 : -Math.PI / 2;
  root.add(station);

  function block(width, height, depth, color, bx, by, bz) {
    const mesh = box(width, height, depth, color);
    mesh.position.set(bx, by, bz);
    station.add(mesh);
    return mesh;
  }

  // Floor-standing DB rack (~2.44 tall, 6 server units).
  function buildDbRack(rx, accentColor) {
    // Base plinth / castors
    block(1.12, 0.10, 0.78, 0x222831, rx, 0.05, 0);
    // Cabinet chassis
    block(1.16, 2.26, 0.80, 0xabb7c3, rx, 1.23, 0);
    // Top cap
    block(1.20, 0.08, 0.84, 0x8f9ba8, rx, 2.40, 0);
    // 6 server units on the front face (+z)
    for (let unit = 0; unit < 6; unit++) {
      const y = 0.36 + unit * 0.34;
      block(0.98, 0.24, 0.04, 0x152948, rx, y, 0.41);
      block(0.30, 0.045, 0.02, accentColor, rx - 0.26, y, 0.44);
      block(0.06, 0.06, 0.02, 0x71c7a0, rx + 0.34, y, 0.44);
    }
  }

  // Jobs DB (left) and Candidates DB (right)
  buildDbRack(-2.25, 0x58bbe5);
  buildDbRack(2.25, 0x71c7a0);

  // Center table with laptop + review tray
  block(2.95, 0.12, 1.18, 0xb2a184, 0, 1.38, 0);
  block(0.16, 1.32, 1.04, 0x303841, -1.28, 0.66, 0);
  block(0.16, 1.32, 1.04, 0x303841, 1.28, 0.66, 0);

  // Review tray on the left side of the laptop table
  block(0.82, 0.08, 0.66, 0x40576b, -0.78, 1.48, 0.05);
  const trayFolder = block(0.61, 0.035, 0.46, 0xd8b883, -0.78, 1.54, 0.05);
  trayFolder.visible = false;

  // Laptop on the right/center-right of the table
  block(1.02, 0.065, 0.57, 0x78838f, 0.53, 1.47, 0.17);
  block(0.78, 0.016, 0.31, 0x182431, 0.53, 1.51, 0.21);
  const lid = block(1.02, 0.62, 0.06, 0x222d39, 0.53, 1.78, -0.10);
  lid.rotation.x = -0.18;
  const screen = block(0.85, 0.46, 0.015, 0x4d9bcc, 0.53, 1.78, -0.064);
  screen.rotation.x = lid.rotation.x;
  screen.visible = false;

  const approach = onLeftWall ? { x: 2.6, z } : { x: 23.4, z };
  const facing = onLeftWall ? -Math.PI / 2 : Math.PI / 2;

  return {
    approach,
    facing,
    setWorking(active) { screen.visible = active; },
    reviewTray: {
      approach,
      facing,
      receive() { trayFolder.visible = true; },
    },
  };
}

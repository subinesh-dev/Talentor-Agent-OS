import { useEffect, useRef } from "react";

// Thinking-orb "globe" / "searching" mode:
// A dotted sphere swept by a rotating teal scan band.
export function AgentGlobe() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let visible = true;

    // ── geometry ──────────────────────────────────────────────
    const N_DOTS = 680;
    const points: [number, number, number][] = Array.from({ length: N_DOTS }, (_, i) => {
      const y = 1 - (i / (N_DOTS - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const angle = i * Math.PI * (3 - Math.sqrt(5)); // golden angle
      return [Math.cos(angle) * r, y, Math.sin(angle) * r];
    });

    // Latitude rings (visual lines)
    const RING_LATITUDES = [-0.65, -0.35, 0, 0.35, 0.65];
    const RING_SEGS = 72;
    const rings: [number, number, number][][] = RING_LATITUDES.map((lat) => {
      const r = Math.sqrt(Math.max(0, 1 - lat * lat));
      return Array.from({ length: RING_SEGS + 1 }, (_, i) => {
        const a = (i / RING_SEGS) * Math.PI * 2;
        return [Math.cos(a) * r, lat, Math.sin(a) * r];
      });
    });

    // Longitude arcs (vertical lines at every 30°)
    const MERID_COUNT = 12;
    const MERID_SEGS = 40;
    const meridians: [number, number, number][][] = Array.from({ length: MERID_COUNT }, (_, mi) => {
      const lon = (mi / MERID_COUNT) * Math.PI * 2;
      return Array.from({ length: MERID_SEGS + 1 }, (_, si) => {
        const lat = Math.PI / 2 - (si / MERID_SEGS) * Math.PI;
        const cosLat = Math.cos(lat);
        return [Math.cos(lon) * cosLat, Math.sin(lat), Math.sin(lon) * cosLat];
      });
    });

    // ── draw ──────────────────────────────────────────────────
    const draw = (time: number) => {
      const SIZE = 300;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== SIZE * dpr) {
        canvas.width = SIZE * dpr;
        canvas.height = SIZE * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, SIZE, SIZE);

      const t = motion.matches ? 0 : time * 0.001;
      const rotY = t * 0.42;          // globe spin
      const scanAngle = t * 0.78;     // scan-band sweeps faster

      const cosY = Math.cos(rotY), sinY = Math.sin(rotY);

      // slight tilt so it looks 3-D
      const TILT = 0.30;
      const cosT = Math.cos(TILT), sinT = Math.sin(TILT);

      const cx = SIZE / 2, cy = SIZE / 2;
      const RADIUS = SIZE * 0.36;

      // project a unit-sphere point → canvas { x, y, depth }
      const project = ([px, py, pz]: [number, number, number]) => {
        // rotate around Y
        const rx = px * cosY - pz * sinY;
        const ry = py;
        const rz = px * sinY + pz * cosY;
        // tilt around X
        const tx_ = rx;
        const ty_ = ry * cosT - rz * sinT;
        const tz_ = ry * sinT + rz * cosT;
        // simple perspective
        const persp = RADIUS / (2.0 - tz_ * 0.3);
        return { x: cx + tx_ * persp, y: cy - ty_ * persp, depth: tz_ };
      };

      // ── latitude rings (faint grid) ──────────────────────────
      for (const ring of rings) {
        ctx.beginPath();
        for (let i = 0; i <= RING_SEGS; i++) {
          const p = project(ring[i]);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = "rgba(56, 189, 160, 0.12)";
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }

      // ── longitude arcs (faint grid) ──────────────────────────
      for (const merid of meridians) {
        ctx.beginPath();
        for (let i = 0; i <= MERID_SEGS; i++) {
          const p = project(merid[i]);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = "rgba(56, 189, 160, 0.10)";
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }

      // ── dots ─────────────────────────────────────────────────
      // Scan band: a vertical strip sweeping around the Y axis
      // In local (pre-rotation) space, the band is centred at angle `scanAngle`
      const BAND_HALF = 0.45; // radians half-width of the scan zone

      for (const [px, py, pz] of points) {
        // local longitude of this point before globe rotation
        const localLon = Math.atan2(pz, px);
        // angular distance from the scan band centre
        let dAngle = ((localLon - scanAngle) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2);
        if (dAngle > Math.PI) dAngle = Math.PI * 2 - dAngle;
        const inBand = dAngle < BAND_HALF;

        const p = project([px, py, pz]);
        const frontFace = p.depth > -0.1;

        // depth-based base alpha (front brighter)
        const baseAlpha = frontFace
          ? 0.22 + (p.depth + 1) * 0.28
          : 0.05 + (p.depth + 1) * 0.06;

        // scan band glow
        const bandGlow = inBand
          ? (1 - dAngle / BAND_HALF) * (frontFace ? 0.85 : 0.35)
          : 0;

        const alpha = Math.min(1, baseAlpha + bandGlow * 0.9);
        const dotR = frontFace ? (inBand ? 1.6 : 1.15) : 0.65;

        const r = inBand ? Math.round(20 + bandGlow * 100) : 45;
        const g = inBand ? Math.round(205 + bandGlow * 50) : 185;
        const b = inBand ? Math.round(170 + bandGlow * 85) : 155;

        ctx.beginPath();
        ctx.arc(p.x, p.y, dotR, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // ── scan-band leading edge glow arc ───────────────────────
      {
        // The band leading edge in screen space is roughly a vertical great
        // circle; we approximate with a radial gradient overlay.
        const edgeLon = scanAngle + rotY; // world-space leading edge longitude
        const edgeX = cx + Math.cos(edgeLon) * RADIUS * 0.92;
        const edgeY = cy + Math.sin(edgeLon) * RADIUS * 0.25;
        const grad = ctx.createRadialGradient(edgeX, edgeY, 0, edgeX, edgeY, RADIUS * 0.7);
        grad.addColorStop(0, "rgba(72,236,196,0.18)");
        grad.addColorStop(0.55, "rgba(32,200,155,0.07)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.beginPath();
        ctx.arc(cx, cy, RADIUS * 1.05, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // ── outer glow ring ───────────────────────────────────────
      const outerGrad = ctx.createRadialGradient(cx, cy, RADIUS * 0.82, cx, cy, RADIUS * 1.08);
      outerGrad.addColorStop(0, "rgba(56,189,160,0)");
      outerGrad.addColorStop(0.6, "rgba(56,189,160,0.07)");
      outerGrad.addColorStop(1, "rgba(56,189,160,0.18)");
      ctx.beginPath();
      ctx.arc(cx, cy, RADIUS * 1.08, 0, Math.PI * 2);
      ctx.fillStyle = outerGrad;
      ctx.fill();

      if (!motion.matches && visible && !document.hidden) {
        frame = requestAnimationFrame(draw);
      }
    };

    const start = () => {
      cancelAnimationFrame(frame);
      if (visible && !document.hidden) frame = requestAnimationFrame(draw);
    };

    const observer = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? false;
      if (visible) start();
      else cancelAnimationFrame(frame);
    });
    observer.observe(canvas);
    motion.addEventListener("change", start);
    document.addEventListener("visibilitychange", start);
    start();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      motion.removeEventListener("change", start);
      document.removeEventListener("visibilitychange", start);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="orch-globe"
      aria-hidden="true"
      style={{ imageRendering: "crisp-edges" }}
    />
  );
}

import { useEffect, useRef } from "react";
import car from "../assets/aegis-gt.svg";
import type { TelemetryFrame } from "../lib/types";

type Context = CanvasRenderingContext2D;

function glow(c: Context, x: number, y: number, w: number, h: number, color: string) {
  c.save();
  c.translate(x, y);
  c.scale(w, h);
  const gradient = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, "transparent");
  c.fillStyle = gradient;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}

// Road space: horizon at y=0, ground plane projected by inverse depth.
function drawRoad(c: Context, width: number, distance: number, frame: TelemetryFrame) {
  const alarm = frame.safety_state === 2;
  const beam = alarm ? "255,71,84" : "49,238,255";
  const strip = (
    left: number,
    right: number,
    near: number,
    far: number,
    color: string | CanvasGradient,
  ) => {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(left * far, far);
    c.lineTo(right * far, far);
    c.lineTo(right * near, near);
    c.lineTo(left * near, near);
    c.fill();
  };
  const sky = c.createLinearGradient(0, 0, 0, 280);
  sky.addColorStop(0, "#f9ada2");
  sky.addColorStop(0.027, "#866885");
  sky.addColorStop(0.16, "#434467");
  sky.addColorStop(0.59, "#1c213a");
  sky.addColorStop(1, "#111727");
  c.clearRect(-width, -220, width * 2, 502);
  const water = c.createLinearGradient(0, 0, 0, 110);
  water.addColorStop(0, "#343151");
  water.addColorStop(0.52, "#141b30");
  water.addColorStop(1, "#0b1424");
  c.fillStyle = water;
  c.fillRect(-width, 0, width * 2, 282);
  strip(-4.94, 4.94, 282, 0, sky);
  glow(c, 0, 7, 380, 93, "#ffbc947d");
  // Project short asphalt seams and reflective flecks through the same depth as the lamps.
  for (let i = 0; i < 180; i++) {
    const z = 0.56 + ((i * 0.613 + 4 - (distance % 4)) % 4);
    const x = ((i * 0.381966) % 1 - 0.5) * 8.5;
    const y = 165 / z;
    const length = 0.024 + (i % 5) * 0.011;
    strip(x, x + 0.009, y, 165 / (z + length), i % 3 ? "#a1bad42b" : "#060c2570");
  }
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    strip(1.4, 1.59, 282, 0, "#191c3450");
    strip(3.1, 3.46, 282, 0, "#191c3460");
    strip(4.35, 4.44, 282, 0, "#ffd5c1ae");
    strip(4.5, 4.95, 282, 0, "#16192a");
    for (let i = 1; i < 17; i++) {
      const z = i - (distance % 1);
      const y = 165 / z;
      if (y < 1200) {
        strip(1.36, 1.48, y, 165 / (z + 0.38), "#fff3e9f2");
        strip(3.18, 3.27, y, 165 / (z + 0.38), "#ffefe8bb");
      }
      const stud = 165 / (z + 0.55);
      strip(1.39, 1.45, stud, 165 / (z + 0.58), "#ffd5a2");
      const post = 172 / z;
      if (post > width / 4.8) continue;
      c.fillStyle = "#15152c";
      c.fillRect(post * 4.87, post * 0.57, post * 0.095, post * 0.43);
      c.fillStyle = "#ffc591";
      c.fillRect(post * 4.87, post * 0.57, post * 0.08, post * 0.09);
    }
    // Continuous crash rail
    for (const [rise, color] of [
      [0.69, "#ffb399"],
      [0.706, "#774e65"],
      [0.75, "#38283f"],
      [0.79, "#b97787"],
      [0.81, "#1c192d"],
    ] as const) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(width, (width * rise) / 4.9);
      c.lineTo(width, (width * (rise + 0.05)) / 4.9);
      c.fill();
    }
    for (let i = 10; i >= 1; i--) {
      const y = 67 / (i - ((distance / 3) % 1));
      if (y * 4 > width) continue;
      c.save();
      c.translate(y * 4.65, y * 0.77);
      c.scale(y / 80, y / 80);
      c.fillStyle = "#191c36";
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(-2, -172);
      c.lineTo(-54, -187);
      c.lineTo(-55, -192);
      c.lineTo(2, -175);
      c.lineTo(6, 0);
      c.fill();
      c.fillStyle = "#fffbdc";
      c.fillRect(-55, -190, 29, 5);
      glow(c, -39, -187, 52, 31, "#ffae7399");
      glow(c, -39, -187, 27, 11, "#ffe4a1");
      c.restore();
    }
    for (let i = 1; i <= 52; i++) {
      const y = 504 / (i - ((distance * 3) % 1));
      if (y * 4.85 > width) continue;
      glow(c, 4.85 * y, 0.733 * y, y * 0.19, y * 0.093, "#ff6228");
      c.fillStyle = "#ffe99b";
      c.fillRect(4.845 * y, 0.717 * y, 0.065 * y, 0.035 * y);
    }
    // Lane projection and trailing scan
    const tint = c.createLinearGradient(0, 0, 0, 280);
    tint.addColorStop(0, `rgba(${beam},.05)`);
    tint.addColorStop(0.55, `rgba(${beam},.17)`);
    tint.addColorStop(1, `rgba(${beam},.04)`);
    strip(-0.01, 1.18, 281, 0, tint);
    for (const [w, a] of [
      [0.27, 0.04],
      [0.17, 0.07],
      [0.096, 0.13],
      [0.043, 0.28],
      [0.012, 1],
    ]) {
      strip(1.16 - w, 1.16 + w, 282, 0, `rgba(${beam},${a})`);
    }
    strip(1.154, 1.165, 282, 2, "#fff");
    glow(c, 90, 200, 124, 123, alarm ? "#ff041bba" : "#ff123c6d");
    glow(c, 85, 224, 52, 107, alarm ? "#ff1037af" : "#ff275944");
    c.restore();
  }
  if (frame.sensor_mask) {
    for (let i = 0; i < 4; i++) {
      const progress = (distance * 0.24 + i * 0.25) % 1;
      c.beginPath();
      c.ellipse(0, 151, 154 + progress * 150, 47 + progress * 70, 0, 0, Math.PI * 2);
      c.strokeStyle = `rgba(${beam},${(1 - progress) * 0.62})`;
      c.lineWidth = 1.6;
      c.stroke();
    }
  }
  glow(c, 0, 189, 220, 42, "#030411");
  glow(c, 0, 188, 176, 23, "#00010b");
  if (frame.hazard_active) {
    const x = Math.max(0, frame.obstacle_dist_m - 12) * 2.3;
    c.save();
    c.translate(x, -3);
    c.scale(1.23 - frame.obstacle_dist_m * 0.012, 1.23 - frame.obstacle_dist_m * 0.012);
    glow(c, 0, -8, 56, 56, "#ff3050e6");
    c.lineWidth = 2;
    c.strokeStyle = "#ff304d";
    c.strokeRect(-15, -34, 30, 46);
    c.strokeStyle = "#fff";
    c.lineWidth = 3;
    c.lineCap = "round";
    c.beginPath();
    c.arc(1, -26, 2, 0, 2 * Math.PI);
    c.moveTo(-7, -11);
    c.lineTo(0, -19);
    c.lineTo(7, -12);
    c.moveTo(0, -18);
    c.lineTo(-2, -6);
    c.lineTo(-7, 5);
    c.moveTo(-1, -7);
    c.lineTo(6, 4);
    c.stroke();
    c.restore();
  }
}

export function HighwayCanvas({ frame }: { frame: TelemetryFrame }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const vehicle = useRef<HTMLDivElement>(null);
  const current = useRef(frame);
  useEffect(() => {
    current.current = frame;
  }, [frame]);
  useEffect(() => {
    const canvas = ref.current!;
    const body = vehicle.current!;
    const c = canvas.getContext("2d")!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let distance = 0,
      previous = 0,
      raf = 0;
    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      if (now - previous < (reduced.matches ? 100 : 16)) return;
      const state = current.current;
      const speed = reduced.matches ? 0 : Math.min(state.speed_kph / 110, 1);
      if (speed) distance += (Math.min(now - previous, 100) * state.speed_kph) / 43200;
      const steer = speed * (Math.sin(distance * 0.73) * 4.8 + Math.sin(distance * 1.6));
      const ride = speed * (Math.sin(distance * 1.52) * 2.2 + Math.sin(distance * 7) * 0.62);
      const pitch = speed * state.brake_pct / 100;
      body.style.transform = `translate(${steer - 50}%, ${ride - pitch * 6}%)
        rotate(${steer * 0.14}deg) scale(${1 - 0.08 * speed + pitch * 0.07})`;
      previous = now;
      const scale = canvas.height / 500;
      if (!scale) return;
      c.setTransform(scale, 0, 0, scale, canvas.width / 2, 220 * scale);
      drawRoad(c, canvas.width / (2 * scale), distance, state);
    };
    const observer = new ResizeObserver(() => {
      const ratio = Math.min(window.devicePixelRatio, 2);
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
    });
    observer.observe(canvas);
    raf = requestAnimationFrame(render);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <div className="landscape" aria-hidden>
      <canvas ref={ref} />
      <div className="grain" />
      <div className="vehicle" ref={vehicle}>
        <img src={car} alt="" />
        <i />
      </div>
    </div>
  );
}

import React, { useEffect, useRef } from "react";
import type { TelemetryFrame } from "../lib/types";

interface Props {
  frame: TelemetryFrame;
  recentFaultService: string | null;
  monolithicCompare: boolean;
}

export const HighwayCanvas: React.FC<Props> = ({
  frame,
  recentFaultService,
  monolithicCompare,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<TelemetryFrame>(frame);
  const faultRef = useRef<string | null>(recentFaultService);
  const monoRef = useRef<boolean>(monolithicCompare);

  frameRef.current = frame;
  faultRef.current = recentFaultService;
  monoRef.current = monolithicCompare;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    let roadOffset = 0;
    let lidarAngle = 0;

    const render = () => {
      const f = frameRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Background night horizon gradient
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, "#04070E");
      bg.addColorStop(0.36, "#091224");
      bg.addColorStop(1, "#05070C");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const horizonY = h * 0.34;
      const cx = w * 0.5;
      const speedFactor = f.speed_kph / 110;
      roadOffset = (roadOffset + 2.8 * speedFactor) % 48;
      lidarAngle = (lidarAngle + 0.065) % (Math.PI * 2);

      // Subtle horizon glow
      const glowColor =
        f.safety_state === 2
          ? "rgba(255, 42, 84, 0.25)"
          : f.safety_state === 1
            ? "rgba(255, 184, 0, 0.2)"
            : "rgba(0, 240, 255, 0.16)";
      const hg = ctx.createRadialGradient(cx, horizonY, 10, cx, horizonY, w * 0.52);
      hg.addColorStop(0, glowColor);
      hg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = hg;
      ctx.fillRect(0, 0, w, h);

      // Road trapezoid
      const topHalfW = w * 0.085;
      const botHalfW = w * 0.44;
      ctx.beginPath();
      ctx.moveTo(cx - topHalfW, horizonY);
      ctx.lineTo(cx + topHalfW, horizonY);
      ctx.lineTo(cx + botHalfW, h);
      ctx.lineTo(cx - botHalfW, h);
      ctx.closePath();
      const roadGrad = ctx.createLinearGradient(0, horizonY, 0, h);
      roadGrad.addColorStop(0, "#0A101D");
      roadGrad.addColorStop(1, "#111A2E");
      ctx.fillStyle = roadGrad;
      ctx.fill();

      // Road edges
      ctx.strokeStyle =
        f.safety_state === 2
          ? "rgba(255, 42, 84, 0.75)"
          : "rgba(0, 240, 255, 0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - topHalfW, horizonY);
      ctx.lineTo(cx - botHalfW, h);
      ctx.moveTo(cx + topHalfW, horizonY);
      ctx.lineTo(cx + botHalfW, h);
      ctx.stroke();

      // Perspective lane dividers (3 lanes)
      for (const laneFrac of [-0.33, 0.33]) {
        for (let z = 0; z < 10; z++) {
          const p0 = ((z * 48 + roadOffset) % 480) / 480;
          const p1 = Math.min(1, p0 + 0.055);
          const y0 = horizonY + Math.pow(p0, 1.8) * (h - horizonY);
          const y1 = horizonY + Math.pow(p1, 1.8) * (h - horizonY);
          const hw0 = topHalfW + (botHalfW - topHalfW) * Math.pow(p0, 1.8);
          const hw1 = topHalfW + (botHalfW - topHalfW) * Math.pow(p1, 1.8);
          ctx.strokeStyle = `rgba(148, 163, 184, ${0.15 + p0 * 0.55})`;
          ctx.lineWidth = 1 + p0 * 2.2;
          ctx.beginPath();
          ctx.moveTo(cx + hw0 * laneFrac, y0);
          ctx.lineTo(cx + hw1 * laneFrac, y1);
          ctx.stroke();
        }
      }

      // Ego vehicle anchor
      const carY = h * 0.78;
      const lidarAlive = (f.sensor_mask & 1) !== 0 && faultRef.current !== "lidar_rm";
      const radarAlive = (f.sensor_mask & 2) !== 0 && faultRef.current !== "radar_rm";

      // 77 GHz Radar Cone
      if (radarAlive) {
        const radarGrad = ctx.createLinearGradient(cx, carY - 12, cx, horizonY + 12);
        radarGrad.addColorStop(
          0,
          f.hazard_active ? "rgba(255, 184, 0, 0.28)" : "rgba(0, 230, 118, 0.22)"
        );
        radarGrad.addColorStop(1, "rgba(0, 230, 118, 0.0)");
        ctx.fillStyle = radarGrad;
        ctx.beginPath();
        ctx.moveTo(cx, carY - 14);
        ctx.lineTo(cx - w * 0.14, horizonY + 16);
        ctx.lineTo(cx + w * 0.14, horizonY + 16);
        ctx.closePath();
        ctx.fill();
      }

      // LiDAR 360-degree scanning rings & point cloud
      if (lidarAlive) {
        for (let r = 1; r <= 3; r++) {
          const rx = r * 54;
          const ry = r * 20;
          ctx.strokeStyle = `rgba(0, 240, 255, ${0.26 - r * 0.06})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(cx, carY, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Rotating LiDAR sweep ray
        const sweepX = cx + Math.cos(lidarAngle) * 165;
        const sweepY = carY + Math.sin(lidarAngle) * 62;
        ctx.strokeStyle = "rgba(0, 240, 255, 0.55)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx, carY);
        ctx.lineTo(sweepX, sweepY);
        ctx.stroke();

        // Point cloud dots along road edges
        for (let i = 0; i < 28; i++) {
          const frac = (i / 28 + (roadOffset / 480)) % 1;
          const py = horizonY + Math.pow(frac, 1.7) * (h - horizonY);
          const hw = topHalfW + (botHalfW - topHalfW) * Math.pow(frac, 1.7);
          ctx.fillStyle = `rgba(0, 240, 255, ${0.25 + frac * 0.6})`;
          ctx.fillRect(cx - hw - 4, py, 2.5, 2.5);
          ctx.fillRect(cx + hw + 2, py, 2.5, 2.5);
        }
      } else {
        // LiDAR killed — show crimson isolation ring
        ctx.strokeStyle = "rgba(255, 42, 84, 0.8)";
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(cx, carY, 72, 26, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Obstacle / Pedestrian Cut-in visualization
      const distNorm = Math.max(0.05, Math.min(1, 1 - f.obstacle_dist_m / 95));
      const obsY = horizonY + Math.pow(distNorm, 1.35) * (carY - horizonY - 38);
      const obsScale = 0.4 + distNorm * 1.1;

      if (f.hazard_active) {
        // Target hazard box + distance reticle
        const boxW = 36 * obsScale;
        const boxH = 44 * obsScale;
        ctx.strokeStyle = "#FF2A54";
        ctx.lineWidth = 2;
        ctx.strokeRect(cx - boxW / 2, obsY - boxH, boxW, boxH);

        // Glowing fill inside bounding box
        ctx.fillStyle = "rgba(255, 42, 84, 0.22)";
        ctx.fillRect(cx - boxW / 2, obsY - boxH, boxW, boxH);

        // Pedestrian / hazard silhouette
        ctx.fillStyle = "#FF5C7C";
        ctx.beginPath();
        ctx.arc(cx, obsY - boxH * 0.72, 5 * obsScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(cx - 4 * obsScale, obsY - boxH * 0.6, 8 * obsScale, 16 * obsScale);

        // Distance & TTC callout
        ctx.font = "600 11px 'JetBrains Mono', monospace";
        ctx.fillStyle = "#FF5C7C";
        ctx.textAlign = "center";
        ctx.fillText(
          `HAZARD ${f.obstacle_dist_m.toFixed(1)}m · TTC ${f.ttc_sec.toFixed(2)}s`,
          cx,
          obsY - boxH - 8
        );
      } else {
        // Distant lead vehicle
        const leadW = 28 * obsScale;
        const leadH = 14 * obsScale;
        ctx.fillStyle = "rgba(148, 163, 184, 0.35)";
        ctx.strokeStyle = "rgba(0, 240, 255, 0.6)";
        ctx.lineWidth = 1.2;
        ctx.fillRect(cx - leadW / 2, obsY - leadH, leadW, leadH);
        ctx.strokeRect(cx - leadW / 2, obsY - leadH, leadW, leadH);
        ctx.font = "500 10px 'JetBrains Mono', monospace";
        ctx.fillStyle = "rgba(0, 240, 255, 0.8)";
        ctx.textAlign = "center";
        ctx.fillText(`LEAD ${f.obstacle_dist_m.toFixed(0)}m`, cx, obsY - leadH - 6);
      }

      // Ego Vehicle sleek top-rear chassis
      const carW = 46;
      const carH = 74;
      ctx.save();
      ctx.translate(cx, carY);

      // Headlight beams
      const beam = ctx.createLinearGradient(0, -carH / 2, 0, -carH / 2 - 90);
      beam.addColorStop(0, "rgba(224, 242, 254, 0.25)");
      beam.addColorStop(1, "rgba(224, 242, 254, 0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(-14, -carH / 2);
      ctx.lineTo(-42, -carH / 2 - 90);
      ctx.lineTo(42, -carH / 2 - 90);
      ctx.lineTo(14, -carH / 2);
      ctx.closePath();
      ctx.fill();

      // Car body
      ctx.fillStyle = "#0F172A";
      ctx.strokeStyle = f.safety_state === 2 ? "#FF2A54" : "#38BDF8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-carW / 2, -carH / 2, carW, carH, 12);
      ctx.fill();
      ctx.stroke();

      // Windshield
      ctx.fillStyle = "rgba(56, 189, 248, 0.25)";
      ctx.beginPath();
      ctx.roundRect(-carW / 2 + 6, -carH / 2 + 12, carW - 12, 22, 6);
      ctx.fill();

      // Brake light bar (blazes crimson during AEB!)
      const braking = f.brake_pct > 15;
      ctx.fillStyle = braking ? "#FF1E4D" : "#7F1D1D";
      ctx.shadowColor = braking ? "#FF1E4D" : "transparent";
      ctx.shadowBlur = braking ? 18 : 0;
      ctx.fillRect(-carW / 2 + 5, carH / 2 - 6, carW - 10, 4);
      ctx.restore();

      // Monolithic Linux Kernel comparison overlay if toggled + fault occurred
      if (monoRef.current && f.faults_isolated > 0) {
        ctx.fillStyle = "rgba(127, 29, 29, 0.82)";
        ctx.fillRect(14, h - 54, w - 28, 40);
        ctx.strokeStyle = "#FF2A54";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(14, h - 54, w - 28, 40);
        ctx.font = "700 11px 'JetBrains Mono', monospace";
        ctx.fillStyle = "#FECDD3";
        ctx.textAlign = "left";
        ctx.fillText(
          "MONOLITHIC KERNEL COMPARISON: Driver crash = KERNEL PANIC (System Halted) | QNX 8.0: 0 Panics, Brake Arbiter Alive",
          24,
          h - 30
        );
      }

      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, []);

  return (
    <div className="relative w-full h-[300px] rounded-xl overflow-hidden border border-cyan-500/20 bg-[#050811]">
      <canvas ref={canvasRef} className="w-full h-full block" />

      {/* Top-Left HUD: Live Speed & Gear */}
      <div className="absolute top-3 left-3 flex items-baseline gap-2 bg-slate-950/80 backdrop-blur-md border border-slate-700/60 px-3.5 py-2 rounded-lg">
        <span className="text-3xl font-bold tracking-tight font-mono text-white">
          {Math.round(frame.speed_kph)}
        </span>
        <span className="text-xs font-mono text-cyan-400 uppercase">km/h</span>
        <span className="ml-2 px-1.5 py-0.5 text-[10px] font-mono rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
          AUTO-D
        </span>
      </div>

      {/* Top-Right HUD: Safety State Badge */}
      <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5">
        {frame.safety_state === 2 ? (
          <div className="px-3 py-1.5 rounded-lg bg-rose-600/90 border border-rose-300/60 text-white text-xs font-bold font-mono tracking-wider animate-pulse shadow-lg shadow-rose-600/40">
            AEB ENGAGED · {Math.round(frame.brake_pct)}% BRAKE
          </div>
        ) : frame.safety_state === 1 ? (
          <div className="px-3 py-1.5 rounded-lg bg-amber-500/90 border border-amber-200/60 text-slate-950 text-xs font-bold font-mono tracking-wider">
            FAIL-OPERATIONAL · SENSOR RESPAWNING
          </div>
        ) : (
          <div className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-xs font-semibold font-mono tracking-wider">
            NOMINAL · 3/3 SENSORS LOCKED
          </div>
        )}
      </div>

      {/* Bottom-Right Fault Isolation Toast (never overlaps center hazard) */}
      {recentFaultService && (
        <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded bg-rose-950/92 border border-rose-500/70 text-rose-200 text-[11px] font-mono shadow-lg shadow-rose-950/60">
          FAULT ISOLATED: {recentFaultService} → QNX Guardian respawned
        </div>
      )}

      {/* Bottom-Left Sensor Health Pills */}
      <div className="absolute bottom-3 left-3 flex items-center gap-2">
        {[
          { label: "LiDAR", bit: 1, name: "lidar_rm" },
          { label: "RADAR", bit: 2, name: "radar_rm" },
          { label: "IMU", bit: 4, name: "imu_rm" },
        ].map((s) => {
          const ok = (frame.sensor_mask & s.bit) !== 0 && recentFaultService !== s.name;
          return (
            <div
              key={s.label}
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                ok
                  ? "bg-emerald-950/75 border-emerald-500/40 text-emerald-300"
                  : "bg-rose-950/85 border-rose-500/60 text-rose-300 animate-pulse"
              }`}
            >
              {s.label}: {ok ? "OK" : "RESPAWN"}
            </div>
          );
        })}
      </div>
    </div>
  );
};

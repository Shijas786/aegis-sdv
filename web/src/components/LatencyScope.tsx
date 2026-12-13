import React, { useEffect, useRef } from "react";

interface Props {
  history: number[];
  latestUs: number;
  avgUs: number;
  p99Us: number;
  maxUs: number;
  prioInheritEvents: number;
  cpuStress: boolean;
  monolithicCompare: boolean;
}

export const LatencyScope: React.FC<Props> = ({
  history,
  latestUs,
  avgUs,
  p99Us,
  maxUs,
  prioInheritEvents,
  cpuStress,
  monolithicCompare,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, Math.floor(rect.width));
    const h = Math.max(120, Math.floor(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Dark oscilloscope grid
    ctx.fillStyle = "#050912";
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(30, 41, 59, 0.65)";
    ctx.lineWidth = 1;
    for (let y = 24; y < h; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    for (let x = 40; x < w; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    const maxScaleUs = 120; // 120 us top of scope

    // 100 us hard real-time safety deadline line
    const deadlineY = h - (100 / maxScaleUs) * (h - 16) - 8;
    ctx.strokeStyle = "rgba(255, 184, 0, 0.55)";
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(0, deadlineY);
    ctx.lineTo(w, deadlineY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = "500 9px 'JetBrains Mono', monospace";
    ctx.fillStyle = "rgba(255, 184, 0, 0.85)";
    ctx.fillText("100 µs HARD REAL-TIME DEADLINE", 8, deadlineY - 4);

    // Optional Monolithic Linux non-RT jitter comparison trace
    if (monolithicCompare && history.length > 2) {
      ctx.strokeStyle = "rgba(255, 42, 84, 0.55)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      history.forEach((v, idx) => {
        const x = (idx / Math.max(1, history.length - 1)) * w;
        const jitter =
          42 +
          Math.sin(idx * 0.7) * 26 +
          ((idx * 17) % 35) +
          (cpuStress ? 40 : 0);
        const clamped = Math.min(maxScaleUs - 2, Math.max(15, v * 5 + jitter));
        const y = h - (clamped / maxScaleUs) * (h - 16) - 8;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    // QNX 8.0 ClockCycles() MsgSend -> MsgReply trace
    if (history.length > 1) {
      ctx.strokeStyle = "#00F0FF";
      ctx.lineWidth = 2;
      ctx.shadowColor = "rgba(0, 240, 255, 0.65)";
      ctx.shadowBlur = 8;
      ctx.beginPath();
      history.forEach((val, idx) => {
        const x = (idx / Math.max(1, history.length - 1)) * w;
        const clamped = Math.min(maxScaleUs - 2, Math.max(1, val));
        const y = h - (clamped / maxScaleUs) * (h - 16) - 8;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Fill under curve
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "rgba(0, 240, 255, 0.18)");
      grad.addColorStop(1, "rgba(0, 240, 255, 0.0)");
      ctx.fillStyle = grad;
      ctx.fill();
    }

    ctx.restore();
  }, [history, cpuStress, monolithicCompare]);

  return (
    <div className="cockpit-panel rounded-xl p-3.5 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
            QNX ClockCycles() IPC Latency Oscilloscope
          </h3>
          <p className="text-[11px] text-slate-400 font-mono">
            MsgSend() → SCHED_FIFO Prio 60 Arbiter → MsgReply() · Priority Inheritance:{" "}
            <span className="text-emerald-400">{prioInheritEvents.toLocaleString()}</span>
          </p>
        </div>
        <div className="flex items-center gap-3 font-mono text-xs">
          <div className="px-2 py-1 rounded bg-slate-900/90 border border-slate-700/60">
            <span className="text-slate-400">NOW </span>
            <span className="text-cyan-300 font-bold">{latestUs.toFixed(2)} µs</span>
          </div>
          <div className="px-2 py-1 rounded bg-slate-900/90 border border-slate-700/60">
            <span className="text-slate-400">AVG </span>
            <span className="text-white font-semibold">{avgUs.toFixed(2)} µs</span>
          </div>
          <div className="px-2 py-1 rounded bg-slate-900/90 border border-slate-700/60">
            <span className="text-slate-400">P99 </span>
            <span className="text-emerald-400 font-semibold">{p99Us.toFixed(2)} µs</span>
          </div>
          <div className="px-2 py-1 rounded bg-slate-900/90 border border-slate-700/60">
            <span className="text-slate-400">MAX </span>
            <span className="text-amber-300 font-semibold">{maxUs.toFixed(2)} µs</span>
          </div>
        </div>
      </div>

      <div className="w-full h-[132px] rounded-lg overflow-hidden border border-slate-800">
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>
    </div>
  );
};

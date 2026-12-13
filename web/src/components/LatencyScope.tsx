import { Activity } from "lucide-react";
import type { TelemetryFrame } from "../lib/types";

export function LatencyScope({ frame: f, history }: { frame: TelemetryFrame; history: number[] }) {
  const max = Math.max(20, Math.ceil(Math.max(...history) / 10) * 10);
  const points = history.map((y, i) => `${(100 - history.length + i) * 6} ${120 - (y * 120) / max}`);
  const line = "M" + points.join(" L");
  return (
    <section className={"scope" + (f.cpu_stress ? " load" : "")}>
      <h2>
        <Activity />
        IPC latency <span className="sub">Send → receive</span>
      </h2>
      <dl>
        {(
          [
            ["Latest", f.ipc_us],
            ["Average", f.ipc_avg_us],
            ["P99", f.ipc_p99_us],
            ["Max", f.ipc_max_us],
          ] as const
        ).map(([key, value]) => (
          <div key={key}>
            <dt className="micro">{key}</dt>
            <dd>
              {value.toFixed(2)}
              <small> µs</small>
            </dd>
          </div>
        ))}
      </dl>
      <div className="plot">
        <div>
          {[max, max / 2, 0].map((n) => (
            <span key={n}>{n}</span>
          ))}
        </div>
        <svg
          viewBox="0 0 594 120"
          preserveAspectRatio="none"
          role="img"
          aria-label="Latest IPC samples in microseconds"
        >
          <defs>
            <linearGradient id="area" x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".65" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {points.length > 0 && (
            <>
              <path d={line + " V120 H" + (100 - history.length) * 6 + " Z"} fill="url(#area)" />
              <path
                d={line}
                stroke="currentColor"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                fill="none"
              />
              <circle
                cx="594"
                cy={120 - (history[history.length - 1] * 120) / max}
                r="4"
                fill="currentColor"
              />
            </>
          )}
        </svg>
      </div>
      <div className="caption">
        {f.cpu_stress ? "CPU stress active" : "Message transit only"}
        <span>{f.ipc_count.toLocaleString()} messages</span>
      </div>
    </section>
  );
}

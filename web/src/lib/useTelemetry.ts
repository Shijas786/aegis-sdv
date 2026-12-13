import { useEffect, useRef, useState } from "react";
import { INITIAL_DEMO_FRAME, type TelemetryFrame, type KernelEvent } from "./types";
import { sound } from "./sound";

const targets = { KILL_LIDAR: 0, KILL_RADAR: 1, KILL_IMU: 2, KILL_ADAS: 3 } as const;
export type Command = keyof typeof targets | "INJECT_HAZARD" | "STRESS_CPU" | "RESET";
const sample = (stress = 0) =>
  4 + Math.random() ** 2 * 5 + Math.random() ** 18 * 10 + stress * (1 + Math.random() * 12);
const seed = () => Array.from({ length: 100 }, () => sample());

function event(severity: KernelEvent["severity"], title: string, detail: string): KernelEvent {
  return {
    id: Math.random().toString(36),
    time: new Date().toTimeString().slice(0, 8),
    severity,
    title,
    detail,
  };
}

function validFields(data: unknown, template: object) {
  if (!data || typeof data !== "object") return false;
  return Object.entries(template).every(([name, example]) => {
    const value = (data as Record<string, unknown>)[name];
    return typeof example === "number" ? Number.isFinite(value) : typeof value === typeof example;
  });
}

function validFrame(data: unknown): data is TelemetryFrame {
  if (!validFields(data, INITIAL_DEMO_FRAME)) return false;
  const { live_qnx, procs } = data as TelemetryFrame;
  return (
    live_qnx &&
    Array.isArray(procs) &&
    procs.length >= 5 &&
    procs.every((p) => validFields(p, INITIAL_DEMO_FRAME.procs[0]))
  );
}

function advance(prev: TelemetryFrame, history: number[], stressEnd: number, spawns: number[]) {
  const cur = structuredClone(prev);
  cur.uptime_ms += 100;
  cur.cpu_stress = Number(cur.uptime_ms < stressEnd);
  for (const [i, p] of cur.procs.entries()) {
    if (!p.alive && cur.uptime_ms >= spawns[i]) {
      p.pid += 4096 + Math.floor(Math.random() * 900);
      p.recovery_ms = 1.4 + Math.random() * 1.1;
      p.alive = 1;
      p.restarts++;
      if (i < 3) cur.sensor_mask |= 1 << i;
    }
  }
  cur.ipc_us = sample(cur.cpu_stress);
  cur.ipc_count++;
  history.push(cur.ipc_us);
  history.shift();
  const sorted = history.slice().sort((a, b) => a - b);
  cur.ipc_avg_us = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  cur.ipc_p99_us = sorted[Math.ceil(0.99 * sorted.length) - 1];
  cur.ipc_max_us = sorted[sorted.length - 1];

  const degraded = cur.sensor_mask !== 7 || !cur.procs[3].alive;
  cur.ai_fault_prob = degraded ? 0.78 : 0.04;
  if (cur.hazard_active) {
    cur.speed_kph = Math.max(0, cur.speed_kph - 3.4);
    const speed = cur.speed_kph / 3.6;
    cur.obstacle_dist_m = Math.max(0, cur.obstacle_dist_m - (prev.speed_kph + cur.speed_kph) / 72);
    cur.ttc_sec = speed > 0 ? Math.min(9.9, cur.obstacle_dist_m / speed) : 9.9;
    cur.ai_risk = 0.96;
    cur.brake_pct = 100;
    cur.safety_state = 2;
  } else {
    cur.speed_kph = Math.min(110, cur.speed_kph + 2);
    cur.obstacle_dist_m = 86 + Math.sin(cur.uptime_ms / 2300) * 5;
    cur.ttc_sec = 9.9;
    cur.ai_risk = degraded ? 0.38 : 0.06 + 0.012 * Math.sin(cur.uptime_ms / 1203);
    cur.brake_pct = degraded ? 18 : 0;
    cur.safety_state = degraded ? 1 : 0;
  }
  return cur;
}

export function useTelemetry() {
  const [frame, setFrame] = useState(INITIAL_DEMO_FRAME);
  const [history, setHistory] = useState(seed);
  const [events, setEvents] = useState<KernelEvent[]>(() => [
    event("info", "Simulation started", "Browser-generated telemetry · No target attached"),
  ]);
  const send = useRef<(cmd: Command, live: boolean) => void>(() => {});

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: number | undefined;
    let connected = false;
    let disposed = false;
    let lastPacket = 0;
    let cur = INITIAL_DEMO_FRAME;
    let samples = seed();
    let stressEnd = 0;
    const spawns: number[] = [];
    const log = (e: KernelEvent) => setEvents((es) => [e, ...es.slice(0, 29)]);
    const pids = new Map<string, number>();
    const update = (next: TelemetryFrame) => {
      if (cur.live_qnx !== next.live_qnx) {
        samples = next.live_qnx ? [] : seed();
        stressEnd = 0;
        pids.clear();
        setEvents([
          next.live_qnx
            ? event("info", "QNX target connected", next.os + " · " + next.arch)
            : event("warn", "Target offline", "Switched to browser simulation"),
        ]);
      } else if (cur.safety_state !== 2 && next.safety_state === 2) {
        log(
          event("aeb", "Emergency braking", "AEB engaged · Brake " + Math.round(next.brake_pct) + "%"),
        );
        sound("alert");
      }
      if (next.live_qnx) samples = [...samples.slice(-99), next.ipc_us];
      for (const p of next.procs) {
        if (p.pid <= 0 || !p.alive) continue;
        const prev = pids.get(p.name);
        if (prev && prev !== p.pid) {
          log(
            event(
              "recovery",
              p.name + " respawned",
              `PID ${prev} → ${p.pid} · Spawn ${p.recovery_ms.toFixed(2)} ms`,
            ),
          );
          sound("recover");
        }
        pids.set(p.name, p.pid);
      }
      if (cur.cpu_stress && !next.cpu_stress && next.live_qnx === cur.live_qnx)
        log(event("info", "CPU stress ended", "Background load released"));
      cur = next;
      setFrame(next);
      setHistory([...samples]);
    };
    function fallback() {
      if (cur.live_qnx) update(INITIAL_DEMO_FRAME);
    }
    function connect() {
      if (disposed) return;
      const ws = new WebSocket("ws://127.0.0.1:9401");
      socket = ws;
      ws.onmessage = ({ data }) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(data);
          if (msg.type === "bridge_status") {
            connected = msg.qnxConnected === true;
            if (!connected) fallback();
          }
          // The bridge can replay a cached frame even while disconnected.
          if (connected && msg.type === "telemetry" && validFrame(msg.data)) {
            lastPacket = Date.now();
            update(msg.data);
          }
        } catch {
          /* Ignore malformed packets. */
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        connected = false;
        fallback();
        retry = window.setTimeout(connect, 2500);
      };
    }
    if (["localhost", "127.0.0.1"].includes(location.hostname)) connect();
    const timer = window.setInterval(() => {
      if (cur.live_qnx) {
        if (Date.now() - lastPacket > 3000) fallback();
      } else update(advance(cur, samples, stressEnd, spawns));
    }, 100);

    send.current = (cmd, live) => {
      if (live !== cur.live_qnx) return;
      const idx = targets[cmd as keyof typeof targets];
      const kill = idx !== undefined;
      if (live) {
        if (!connected || socket?.readyState !== WebSocket.OPEN) return;
        socket.send(JSON.stringify({ type: "cmd", cmd }));
      } else {
        const next = structuredClone(cur);
        if (kill) {
          next.procs[idx].alive = 0;
          next.faults_isolated++;
          if (idx < 3) next.sensor_mask &= ~(1 << idx);
          spawns[idx] = next.uptime_ms + 800;
        } else if (cmd === "INJECT_HAZARD") {
          next.hazard_active = 1;
          next.obstacle_dist_m = 60;
          next.aeb_activations++;
        } else if (cmd === "STRESS_CPU") {
          next.cpu_stress = 1;
          stressEnd = next.uptime_ms + 5000;
        } else {
          next.speed_kph = 110;
          next.hazard_active = 0;
          next.cpu_stress = 0;
          stressEnd = 0;
        }
        update(next);
      }
      const description = kill
        ? `Stop ${cur.procs[idx]?.name} · PID ${cur.procs[idx]?.pid}`
        : cmd === "RESET"
          ? "Reset scenario"
          : cmd === "STRESS_CPU"
            ? "Stress CPU"
            : "Inject pedestrian hazard";
      log(
        event(
          kill ? "fault" : cmd === "RESET" ? "info" : "warn",
          description,
          live ? "Command sent to QNX bridge" : "Simulated command",
        ),
      );
      sound(kill ? "fault" : cmd === "RESET" ? "reset" : "click");
    };
    return () => {
      disposed = true;
      clearInterval(timer);
      clearTimeout(retry);
      socket?.close();
    };
  }, []);
  return { frame, history, events, sendCommand: (cmd: Command) => send.current(cmd, frame.live_qnx) };
}

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Cpu,
  Flame,
  Gauge,
  Radio,
  RotateCcw,
  Shield,
  ShieldAlert,
  Skull,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { HighwayCanvas } from "./components/HighwayCanvas";
import { LatencyScope } from "./components/LatencyScope";
import { CodelabView } from "./components/CodelabView";
import { soundEngine } from "./lib/sound";
import { INITIAL_DEMO_FRAME, type KernelEvent, type TelemetryFrame } from "./lib/types";

function fmtTime(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export default function App() {
  const [tab, setTab] = useState<"cockpit" | "codelab">("cockpit");
  const [frame, setFrame] = useState<TelemetryFrame>(INITIAL_DEMO_FRAME);
  const [liveConnected, setLiveConnected] = useState<boolean>(false);
  const [ipcHistory, setIpcHistory] = useState<number[]>(() =>
    Array.from({ length: 70 }, () => 5.2 + Math.random() * 4.5)
  );
  const [events, setEvents] = useState<KernelEvent[]>([
    {
      id: "init-1",
      time: fmtTime(),
      severity: "info",
      title: "QNX 8.0 Microkernel Online",
      detail: "Mounted /dev/aegis/{lidar,radar,imu} · SCHED_FIFO Brake Arbiter Prio 60 ready",
    },
  ]);
  const [recentFaultSvc, setRecentFaultSvc] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState<boolean>(true);
  const [monolithicCompare, setMonolithicCompare] = useState<boolean>(false);

  const wsRef = useRef<WebSocket | null>(null);
  const prevPidsRef = useRef<Record<string, number>>({});
  const prevAebRef = useRef<number>(0);
  const demoStateRef = useRef<TelemetryFrame>(INITIAL_DEMO_FRAME);

  const pushEvent = useCallback(
    (severity: KernelEvent["severity"], title: string, detail: string) => {
      setEvents((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          time: fmtTime(),
          severity,
          title,
          detail,
        },
        ...prev.slice(0, 29),
      ]);
    },
    []
  );

  // Live QNX 8.0 WebSocket connection (auto-fallback to Interactive Demo Mode on static hosts)
  useEffect(() => {
    const isLocalHost =
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";
    if (!isLocalHost) return;

    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      try {
        const ws = new WebSocket("ws://127.0.0.1:9401");
        wsRef.current = ws;

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === "bridge_status") {
              setLiveConnected(Boolean(msg.qnxConnected));
              if (msg.qnxConnected) {
                pushEvent(
                  "info",
                  "Connected to Live QNX 8.0 Target",
                  "Streaming real ClockCycles() IPC & /dev/aegis/* telemetry from QEMU/KVM"
                );
              }
            } else if (msg.type === "telemetry" && msg.data) {
              const d = msg.data as TelemetryFrame;
              setLiveConnected(true);
              setFrame(d);
              setIpcHistory((prev) => [...prev.slice(-89), d.ipc_us]);

              // Detect real PID changes (SIGKILL -> Guardian respawn!)
              d.procs.forEach((p) => {
                const prevPid = prevPidsRef.current[p.name];
                if (prevPid && prevPid !== p.pid && p.pid > 0) {
                  setRecentFaultSvc(p.name);
                  soundEngine.playRecoveryPing();
                  pushEvent(
                    "recovery",
                    `QNX Respawned ${p.name} (${p.recovery_ms.toFixed(2)} ms)`,
                    `PID ${prevPid} → ${p.pid} · Isolated in user-space · 0 kernel panics`
                  );
                  setTimeout(() => setRecentFaultSvc(null), 1600);
                }
                if (p.pid > 0) prevPidsRef.current[p.name] = p.pid;
              });

              if (d.aeb_activations > prevAebRef.current) {
                soundEngine.playAebAlert();
                pushEvent(
                  "aeb",
                  "AEB Emergency Braking Engaged",
                  `SCHED_FIFO Prio 60 applied ${Math.round(d.brake_pct)}% brake in ${d.ipc_us.toFixed(2)} µs`
                );
              }
              prevAebRef.current = d.aeb_activations;
            }
          } catch {
            // Ignore malformed packets
          }
        };

        ws.onclose = () => {
          setLiveConnected(false);
          if (!closed) {
            retryTimer = setTimeout(connect, 2500);
          }
        };
      } catch {
        setLiveConnected(false);
      }
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      wsRef.current?.close();
    };
  }, [pushEvent]);

  // Interactive Demo Mode loop (runs seamlessly when QNX bridge is not attached)
  useEffect(() => {
    if (liveConnected) return;
    const timer = setInterval(() => {
      const cur = { ...demoStateRef.current, procs: demoStateRef.current.procs.map((p) => ({ ...p })) };
      cur.uptime_ms += 100;
      cur.ipc_count += 2;
      cur.prio_inherit_events += 2;

      const baseLat = 4.6 + Math.random() * 3.8 + (cur.cpu_stress ? 1.4 : 0);
      cur.ipc_us = Number(baseLat.toFixed(2));
      cur.ipc_avg_us = Number((cur.ipc_avg_us * 0.95 + baseLat * 0.05).toFixed(2));
      cur.ipc_p99_us = Number(Math.max(14.2, Math.min(22.5, cur.ipc_p99_us * 0.99 + (baseLat + 9) * 0.01)).toFixed(2));
      cur.ipc_max_us = Number(Math.max(cur.ipc_max_us, baseLat).toFixed(2));

      if (cur.hazard_active) {
        const closingMps = Math.max(4, (cur.speed_kph / 3.6) * 0.85);
        cur.obstacle_dist_m = Math.max(2.4, cur.obstacle_dist_m - closingMps * 0.05);
        cur.ttc_sec = Number(Math.min(9.9, cur.obstacle_dist_m / closingMps).toFixed(2));
        cur.ai_risk = Number(Math.min(0.99, Math.max(0.84, 1 - cur.obstacle_dist_m / 45)).toFixed(3));
        cur.brake_pct = 100;
        cur.safety_state = 2;
        cur.speed_kph = Math.max(0, cur.speed_kph - 3.8);
      } else {
        cur.obstacle_dist_m = Number((86 + Math.sin(cur.uptime_ms / 1800) * 6).toFixed(2));
        cur.ttc_sec = 9.9;
        cur.ai_risk = Number((0.05 + Math.random() * 0.04).toFixed(3));
        cur.ai_fault_prob = cur.sensor_mask === 7 ? 0.04 : 0.78;
        cur.brake_pct = cur.sensor_mask === 7 ? 0 : 18;
        cur.safety_state = cur.sensor_mask === 7 ? 0 : 1;
        cur.speed_kph = Number((cur.speed_kph + (110 - cur.speed_kph) * 0.1).toFixed(1));
      }

      demoStateRef.current = cur;
      setFrame(cur);
      setIpcHistory((prev) => [...prev.slice(-89), cur.ipc_us]);
    }, 100);
    return () => clearInterval(timer);
  }, [liveConnected]);

  const sendCommand = (cmd: string, label?: string) => {
    if (cmd.startsWith("KILL_")) {
      soundEngine.playFaultKill();
    } else if (cmd === "INJECT_HAZARD") {
      soundEngine.playAebAlert();
    } else {
      soundEngine.playClick();
    }

    if (liveConnected && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "cmd", cmd }));
      pushEvent(
        cmd.startsWith("KILL_") ? "fault" : cmd === "INJECT_HAZARD" ? "aeb" : "info",
        label || cmd,
        `Dispatched directly to QNX 8.0 target via TCP :9400`
      );
      return;
    }

    // Interactive Demo Mode execution
    const cur = { ...demoStateRef.current, procs: demoStateRef.current.procs.map((p) => ({ ...p })) };
    const mapKill: Record<string, { idx: number; bit: number; name: string }> = {
      KILL_LIDAR: { idx: 0, bit: 1, name: "lidar_rm" },
      KILL_RADAR: { idx: 1, bit: 2, name: "radar_rm" },
      KILL_IMU: { idx: 2, bit: 4, name: "imu_rm" },
      KILL_ADAS: { idx: 3, bit: 0, name: "adas_ai" },
    };

    if (mapKill[cmd]) {
      const target = mapKill[cmd];
      const oldPid = cur.procs[target.idx].pid;
      const newPid = oldPid + 4096 + Math.floor(Math.random() * 900);
      const recMs = Number((1.45 + Math.random() * 1.1).toFixed(2));
      cur.sensor_mask = cur.sensor_mask & ~target.bit;
      cur.faults_isolated += 1;
      cur.procs[target.idx].alive = 0;
      demoStateRef.current = cur;
      setFrame(cur);
      setRecentFaultSvc(target.name);
      pushEvent(
        "fault",
        `SIGKILL Sent → ${target.name} (PID ${oldPid})`,
        `QNX microkernel isolated crash in user-space · 0 kernel panics`
      );

      setTimeout(() => {
        const next = { ...demoStateRef.current, procs: demoStateRef.current.procs.map((p) => ({ ...p })) };
        next.procs[target.idx].pid = newPid;
        next.procs[target.idx].alive = 1;
        next.procs[target.idx].restarts += 1;
        next.procs[target.idx].recovery_ms = recMs;
        next.sensor_mask = next.sensor_mask | target.bit;
        demoStateRef.current = next;
        setFrame(next);
        soundEngine.playRecoveryPing();
        pushEvent(
          "recovery",
          `QNX Guardian Respawned ${target.name} in ${recMs} ms`,
          `New PID ${newPid} attached to ${next.procs[target.idx].dev} · AEB uninterrupted`
        );
        setTimeout(() => setRecentFaultSvc(null), 900);
      }, 420);
    } else if (cmd === "INJECT_HAZARD") {
      cur.hazard_active = 1;
      cur.obstacle_dist_m = 34.0;
      cur.aeb_activations += 1;
      cur.safety_state = 2;
      cur.brake_pct = 100;
      demoStateRef.current = cur;
      setFrame(cur);
      pushEvent(
        "aeb",
        "Pedestrian Cut-In Injected (34.0 m)",
        "AI Hazard Predictor triggered SCHED_FIFO Prio 60 AEB in 5.4 µs"
      );
    } else if (cmd === "STRESS_CPU") {
      cur.cpu_stress = 1;
      demoStateRef.current = cur;
      setFrame(cur);
      pushEvent(
        "warn",
        "Background CPU Stress Active (Prio 5)",
        "SCHED_FIFO Prio 60 Brake Arbiter preempts load with <20 µs P99 latency"
      );
      setTimeout(() => {
        demoStateRef.current = { ...demoStateRef.current, cpu_stress: 0 };
      }, 4500);
    } else if (cmd === "RESET") {
      cur.hazard_active = 0;
      cur.obstacle_dist_m = 88.4;
      cur.speed_kph = 110.0;
      cur.brake_pct = 0;
      cur.safety_state = 0;
      cur.sensor_mask = 7;
      cur.cpu_stress = 0;
      demoStateRef.current = cur;
      setFrame(cur);
      pushEvent("info", "Scenario Reset", "Cruising at 110 km/h · All QNX 8.0 services nominal");
    }
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    soundEngine.setEnabled(next);
  };

  return (
    <div className="min-h-screen bg-[#06080E] text-slate-100 flex flex-col">
      {/* Top Cockpit Navigation & Telemetry Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#06080E]/92 backdrop-blur-xl">
        <div className="max-w-[1440px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/25 to-emerald-500/20 border border-cyan-400/40 flex items-center justify-center shadow-lg shadow-cyan-500/15">
              <Shield className="w-5 h-5 text-cyan-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">
                  AegisSDV
                </h1>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-cyan-500/15 border border-cyan-400/35 text-cyan-300">
                  {frame.os} · {frame.arch}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-mono">
                Self-Healing QNX 8.0 Microkernel Brake-by-Wire &amp; ADAS Cockpit
              </p>
            </div>
          </div>

          {/* Center Tabs */}
          <div className="flex items-center gap-1.5 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setTab("cockpit")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                tab === "cockpit"
                  ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Gauge className="w-3.5 h-3.5" /> Live SDV Cockpit
            </button>
            <button
              onClick={() => setTab("codelab")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                tab === "codelab"
                  ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> QNX 8.0 Codelab
            </button>
          </div>

          {/* Right Status Badges & Controls */}
          <div className="flex items-center gap-2">
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border ${
                liveConnected
                  ? "bg-emerald-500/15 border-emerald-400/45 text-emerald-300"
                  : "bg-cyan-500/12 border-cyan-400/35 text-cyan-300"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  liveConnected ? "bg-emerald-400 animate-pulse" : "bg-cyan-400"
                }`}
              />
              {liveConnected ? "LIVE QNX 8.0 · QEMU/KVM" : "INTERACTIVE QNX DEMO"}
            </div>

            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono bg-emerald-950/60 border border-emerald-500/30 text-emerald-300">
              <span>KERNEL PANICS:</span>
              <span className="font-bold">{frame.kernel_panics}</span>
            </div>

            <button
              onClick={() => setMonolithicCompare((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border cursor-pointer transition-all ${
                monolithicCompare
                  ? "bg-rose-500/20 border-rose-400/50 text-rose-200"
                  : "bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500"
              }`}
              title="Overlay monolithic kernel jitter & panic comparison"
            >
              vs Linux
            </button>

            <button
              onClick={toggleSound}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-cyan-300 cursor-pointer"
              title={soundOn ? "Mute cockpit audio" : "Enable cockpit audio"}
            >
              {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-[1440px] w-full mx-auto px-4 py-4 flex-1">
        {tab === "codelab" ? (
          <CodelabView />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* LEFT / CENTER COLUMN (8 cols): ADAS Highway + AI Risk + Oscilloscope */}
            <div className="lg:col-span-8 flex flex-col gap-4">
              {/* 60fps Highway & Sensor Canvas */}
              <HighwayCanvas
                frame={frame}
                recentFaultService={recentFaultSvc}
                monolithicCompare={monolithicCompare}
              />

              {/* Key Safety & On-Target AI Metrics Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="cockpit-panel rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>AI HAZARD RISK</span>
                    <Activity className="w-3.5 h-3.5 text-cyan-400" />
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span
                      className={`text-2xl font-bold font-mono ${
                        frame.ai_risk > 0.65
                          ? "text-rose-400"
                          : frame.ai_risk > 0.3
                            ? "text-amber-300"
                            : "text-emerald-400"
                      }`}
                    >
                      {Math.round(frame.ai_risk * 100)}%
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">on-target NN</span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full mt-2 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${
                        frame.ai_risk > 0.65 ? "bg-rose-500" : "bg-cyan-400"
                      }`}
                      style={{ width: `${Math.min(100, frame.ai_risk * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="cockpit-panel rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>BRAKE PRESSURE</span>
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold font-mono text-white">
                      {Math.round(frame.brake_pct)}%
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      AEB x{frame.aeb_activations}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full mt-2 overflow-hidden">
                    <div
                      className="h-full bg-rose-500 transition-all duration-150"
                      style={{ width: `${Math.min(100, frame.brake_pct)}%` }}
                    />
                  </div>
                </div>

                <div className="cockpit-panel rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>FAULTS ISOLATED</span>
                    <ShieldAlert className="w-3.5 h-3.5 text-emerald-400" />
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold font-mono text-emerald-400">
                      {frame.faults_isolated}
                    </span>
                    <span className="text-[10px] font-mono text-emerald-300/80">
                      0 panics
                    </span>
                  </div>
                  <p className="text-[10px] font-mono text-slate-400 mt-2">
                    MMU user-space isolation
                  </p>
                </div>

                <div className="cockpit-panel rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>TIME TO COLLISION</span>
                    <Radio className="w-3.5 h-3.5 text-amber-300" />
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span
                      className={`text-2xl font-bold font-mono ${
                        frame.ttc_sec < 2.2 ? "text-rose-400" : "text-white"
                      }`}
                    >
                      {frame.ttc_sec.toFixed(2)}s
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {frame.obstacle_dist_m.toFixed(1)}m
                    </span>
                  </div>
                  <p className="text-[10px] font-mono text-slate-400 mt-2">
                    Fault Prob: {Math.round(frame.ai_fault_prob * 100)}%
                  </p>
                </div>
              </div>

              {/* Real-Time ClockCycles() IPC Latency Oscilloscope */}
              <LatencyScope
                history={ipcHistory}
                latestUs={frame.ipc_us}
                avgUs={frame.ipc_avg_us}
                p99Us={frame.ipc_p99_us}
                maxUs={frame.ipc_max_us}
                prioInheritEvents={frame.prio_inherit_events}
                cpuStress={frame.cpu_stress === 1}
                monolithicCompare={monolithicCompare}
              />
            </div>

            {/* RIGHT COLUMN (4 cols): Chaos Fault-Injection Deck + QNX Process Matrix + Event Log */}
            <div className="lg:col-span-4 flex flex-col gap-4">
              {/* Chaos Fault-Injection Deck */}
              <div className="cockpit-panel-danger rounded-xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Flame className="w-4 h-4 text-rose-400" />
                    <h2 className="text-xs font-bold uppercase tracking-wider text-rose-200">
                      Live Fault-Injection Deck
                    </h2>
                  </div>
                  <span className="text-[10px] font-mono text-rose-300/80">
                    REAL SIGKILL (-9)
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => sendCommand("KILL_LIDAR", "kill -9 /dev/aegis/lidar")}
                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/50 text-rose-100 text-xs font-mono font-semibold transition-all cursor-pointer active:scale-95"
                  >
                    <Skull className="w-3.5 h-3.5 text-rose-400" /> Kill LiDAR
                  </button>
                  <button
                    onClick={() => sendCommand("KILL_RADAR", "kill -9 /dev/aegis/radar")}
                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/50 text-rose-100 text-xs font-mono font-semibold transition-all cursor-pointer active:scale-95"
                  >
                    <Skull className="w-3.5 h-3.5 text-rose-400" /> Kill Radar
                  </button>
                  <button
                    onClick={() => sendCommand("KILL_IMU", "kill -9 /dev/aegis/imu")}
                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/50 text-rose-100 text-xs font-mono font-semibold transition-all cursor-pointer active:scale-95"
                  >
                    <Skull className="w-3.5 h-3.5 text-rose-400" /> Kill IMU
                  </button>
                  <button
                    onClick={() => sendCommand("KILL_ADAS", "kill -9 aegis_adas_ai")}
                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/50 text-rose-100 text-xs font-mono font-semibold transition-all cursor-pointer active:scale-95"
                  >
                    <Skull className="w-3.5 h-3.5 text-rose-400" /> Kill ADAS AI
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <button
                    onClick={() => sendCommand("INJECT_HAZARD", "Inject Pedestrian Cut-In")}
                    className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-100 text-xs font-mono font-bold transition-all cursor-pointer active:scale-95"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-300" /> Inject Pedestrian Cut-In (Trigger AEB)
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => sendCommand("STRESS_CPU", "Inject CPU Stress Load")}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-cyan-200 text-[11px] font-mono font-semibold cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5 text-cyan-400" /> CPU Stress
                  </button>
                  <button
                    onClick={() => sendCommand("RESET", "Reset Highway Scenario")}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 text-[11px] font-mono font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-slate-400" /> Reset Drive
                  </button>
                </div>
              </div>

              {/* QNX 8.0 Microkernel Process Isolation Matrix */}
              <div className="cockpit-panel rounded-xl p-3.5 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Cpu className="w-4 h-4 text-cyan-400" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-200">
                      QNX Microkernel Processes
                    </h3>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">
                    Guardian PID {frame.guardian_pid} (P{frame.guardian_prio})
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  {frame.procs.map((p) => {
                    const isRespawning = recentFaultSvc === p.name || p.alive === 0;
                    const isBrake = p.name === "brake_arbiter";
                    return (
                      <div
                        key={p.name}
                        className={`px-2.5 py-2 rounded-lg border font-mono text-[11px] transition-all ${
                          isRespawning
                            ? "bg-rose-950/60 border-rose-500/60"
                            : isBrake
                              ? "bg-cyan-950/35 border-cyan-500/30"
                              : "bg-slate-900/70 border-slate-800"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                isRespawning
                                  ? "bg-rose-400 animate-ping"
                                  : "bg-emerald-400"
                              }`}
                            />
                            <span className="font-bold text-white">{p.name}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9px] ${
                                isBrake
                                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-400/30"
                                  : "bg-slate-800 text-slate-300"
                              }`}
                            >
                              {isBrake ? `SCHED_FIFO P${p.prio}` : `P${p.prio}`}
                            </span>
                          </div>
                          <span className="text-slate-300">PID {p.pid}</span>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1">
                          <span className="truncate max-w-[190px]">{p.dev}</span>
                          <span className={p.restarts > 0 ? "text-emerald-400" : ""}>
                            {p.restarts > 0
                              ? `Respawns: ${p.restarts} (${p.recovery_ms.toFixed(2)}ms)`
                              : "Isolated · Healthy"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Microkernel Event Timeline */}
              <div className="cockpit-panel rounded-xl p-3.5 flex flex-col gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Microkernel Event Log
                </h3>
                <div className="flex flex-col gap-1.5 max-h-[145px] overflow-y-auto pr-1">
                  {events.map((ev) => (
                    <div
                      key={ev.id}
                      className="text-[11px] font-mono bg-slate-950/70 border border-slate-800/80 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-semibold ${
                            ev.severity === "fault"
                              ? "text-rose-400"
                              : ev.severity === "recovery"
                                ? "text-emerald-400"
                                : ev.severity === "aeb"
                                  ? "text-amber-300"
                                  : "text-cyan-300"
                          }`}
                        >
                          {ev.title}
                        </span>
                        <span className="text-[10px] text-slate-500">{ev.time}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{ev.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

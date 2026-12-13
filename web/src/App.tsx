import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  AudioLines,
  BookOpen,
  ChevronDown,
  CircleGauge,
  Cpu,
  Footprints,
  History,
  Layers,
  Maximize2,
  Minimize2,
  Orbit,
  Radar,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  SquareActivity,
  VolumeX,
  Wifi,
  Zap,
} from "lucide-react";
import { HighwayCanvas } from "./components/HighwayCanvas";
import { LatencyScope } from "./components/LatencyScope";
import { CodelabView } from "./components/CodelabView";
import { sound, toggleAudio } from "./lib/sound";
import { useTelemetry } from "./lib/useTelemetry";
import type { TelemetryFrame, KernelEvent } from "./lib/types";

const services = [
  ["LiDAR", ScanLine, "KILL_LIDAR"],
  ["Radar", Radar, "KILL_RADAR"],
  ["IMU", Orbit, "KILL_IMU"],
  ["ADAS", Layers, "KILL_ADAS"],
] as const;

function Header({
  live,
  lab,
  navigate,
}: {
  live: boolean;
  lab: boolean;
  navigate: (lab: boolean) => void;
}) {
  const [audio, setAudio] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const sync = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  return (
    <header>
      <div className="wrap navbar">
        <button className="brand" onClick={() => navigate(false)} aria-label="AegisSDV home">
          <img src={import.meta.env.BASE_URL + "aegis.svg"} alt="" />
          <span>
            Aegis<b>SDV</b>
          </span>
          <span className="platform">QNX 8.0</span>
        </button>
        <nav aria-label="Main">
          <button aria-current={!lab ? "page" : undefined} onClick={() => navigate(false)}>
            <CircleGauge />
            Cockpit
          </button>
          <button aria-current={lab ? "page" : undefined} onClick={() => navigate(true)}>
            <BookOpen />
            Codelab
          </button>
        </nav>
        <div className="tools">
          <span
            className={live ? "source live" : "source"}
            title={
              live
                ? "Telemetry from the local QNX bridge"
                : "Generated in your browser · Not measured on QNX"
            }
          >
            <i className="dot" />
            {live ? "QNX live" : "Simulation"}
          </span>
          <button
            className="tool"
            aria-label="Sound"
            title={audio ? "Mute" : "Enable sound"}
            aria-pressed={audio}
            onClick={() => setAudio(toggleAudio())}
          >
            {audio ? <AudioLines /> : <VolumeX />}
          </button>
          {document.fullscreenEnabled && (
            <button
              className="tool expand"
              aria-label="Fullscreen"
              title={full ? "Exit fullscreen" : "Fullscreen"}
              aria-pressed={full}
              onClick={() =>
                void (
                  full ? document.exitFullscreen() : document.documentElement.requestFullscreen()
                ).catch(() => {})
              }
            >
              {full ? <Minimize2 /> : <Maximize2 />}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="meter">
      <div>
        <span>{label}</span>
        <strong>
          {Math.round(value)}
          <small>%</small>
        </strong>
      </div>
      <div className="track">
        <i style={{ width: Math.min(value, 100) + "%" }} />
      </div>
    </div>
  );
}

function Scene({ frame: f, last }: { frame: TelemetryFrame; last: KernelEvent }) {
  const alarm = f.safety_state === 2;
  const fault = f.procs.some((p) => !p.alive) || f.safety_state === 1;
  const [dismissed, dismiss] = useState<string>();
  const notice =
    last.id !== dismissed && ["recovery", "fault", "warn"].includes(last.severity) ? last : null;
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => dismiss(notice.id), 3200);
    return () => clearTimeout(id);
  }, [notice]);
  return (
    <section
      aria-label="Driving telemetry"
      className={"scene" + (alarm ? " alarm" : fault ? " caution" : "")}
    >
      <HighwayCanvas frame={f} />
      <div className="wrap hud">
        <div className="instruments">
          <div className="status micro" role="status">
            {alarm || fault ? <AlertTriangle /> : <ShieldCheck />}
            {alarm
              ? f.speed_kph === 0 ? "Stopped · AEB" : "Emergency braking"
              : fault
                ? "Degraded"
                : f.safety_state === 3
                  ? "Recovered"
                  : "System nominal"}
          </div>
          <div className="speed">
            <strong>{Math.round(f.speed_kph)}</strong>
            <span>km/h</span>
          </div>
          <div className="ruler" aria-hidden>
            {Array.from({ length: 41 }, (_, i) => (
              <i className={i * 4 < f.speed_kph ? "lit" : ""} key={i} />
            ))}
          </div>
          <div className="readings">
            <div>
              <span className="micro">Distance</span>
              <b>
                {f.obstacle_dist_m.toFixed(1)} <small>m</small>
              </b>
            </div>
            <div title="Time to collision">
              <span className="micro">TTC</span>
              <b>
                {f.speed_kph > 0 ? f.ttc_sec.toFixed(1) : "—"} <small>s</small>
              </b>
            </div>
          </div>
        </div>
        <div className="perception">
          <div className="micro">
            <SquareActivity />
            Perception
          </div>
          <Meter label="Risk score" value={f.ai_risk * 100} />
          <Meter label="Brake level" value={f.brake_pct} />
          <div className="model" title="From injection at the arbiter to the AEB state, not physical braking">
            {f.live_qnx && f.aeb_ms && f.hazard_active
              ? `AEB in ${f.aeb_ms.toFixed(2)} ms`
              : "Hand-set risk model"}
          </div>
        </div>
        <div className="sensors">
          {services.slice(0, 3).map(([name, Icon], i) => {
            const on = Boolean(f.sensor_mask & (1 << i));
            return (
              <span key={name} className={on ? "" : "offline"}>
                <Icon />
                {name}
                <i className="dot" />
                {!on && " Offline"}
              </span>
            );
          })}
        </div>
        <div className="overlay" role="status">
          {notice ? (
            <span key={notice.id} className={notice.severity}>
              {notice.title}
              {notice.severity === "recovery" && <small>{notice.detail}</small>}
            </span>
          ) : f.hazard_active ? (
            <span className="danger">
              <Footprints /> Pedestrian hazard
            </span>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function ProcessMonitor({ frame: f, events }: { frame: TelemetryFrame; events: KernelEvent[] }) {
  return (
    <section className="monitor">
      <h2>
        <ShieldCheck />
        Process guardian{" "}
        <span className="sub">
          PID {f.guardian_pid} · P{f.guardian_prio}
        </span>
      </h2>
      <table>
        <thead>
          <tr>
            <th>Process</th>
            <th>PID</th>
            <th>Prio</th>
            <th>Restarts</th>
            <th title="Last spawn duration only">Spawn</th>
          </tr>
        </thead>
        <tbody>
          {f.procs.map((p) => (
            <tr key={p.name} className={p.alive ? "" : "offline"}>
              <td title={p.dev}>
                <i className="dot" />
                {p.name}
                {!p.alive && <span className="down"> stopped</span>}
              </td>
              <td key={p.pid} className={p.restarts ? "changed" : ""}>
                {p.pid}
              </td>
              <td>{p.prio}</td>
              <td>{p.restarts}</td>
              <td>{p.restarts ? p.recovery_ms.toFixed(2) + " ms" : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details className="events">
        <summary>
          <History />
          Event log <span className={events[0].severity}>{events[0].title}</span>
          <ChevronDown />
        </summary>
        <ol>
          {events.map((e) => (
            <li key={e.id}>
              <time>{e.time}</time>
              <div>
                <b className={e.severity}>{e.title}</b>
                <br />
                {e.detail}
              </div>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

export default function App() {
  const [lab, setLab] = useState(location.hash === "#codelab");
  const { frame: f, events, history, sendCommand } = useTelemetry();
  useEffect(() => {
    const change = () => {
      setLab(location.hash === "#codelab");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  function navigate(toLab: boolean) {
    sound("click");
    location.hash = toLab ? "codelab" : "cockpit";
    window.scrollTo(0, 0);
  }
  return (
    <>
      <Header live={f.live_qnx} lab={lab} navigate={navigate} />
      {lab ? (
        <CodelabView />
      ) : (
        <main>
          <Scene frame={f} last={events[0]} />
          <div className="deck">
            <div className="wrap actions">
              <section>
                <h2 className="micro">
                  <Zap />
                  Scenario controls
                </h2>
                <div className="switches">
                  <button
                    className="primary"
                    disabled={!!f.hazard_active}
                    onClick={() => sendCommand("INJECT_HAZARD")}
                  >
                    <AlertTriangle />
                    {f.hazard_active ? "Hazard active" : "Inject hazard"}
                  </button>
                  <button
                    className={f.cpu_stress ? "stressed" : ""}
                    disabled={!!f.cpu_stress}
                    onClick={() => sendCommand("STRESS_CPU")}
                  >
                    <Cpu />
                    {f.cpu_stress ? "Stressing…" : "Stress CPU"}
                  </button>
                  <button onClick={() => sendCommand("RESET")}>
                    <RotateCcw />
                    Reset
                  </button>
                </div>
              </section>
              <section>
                <h2 className="micro">
                  <Activity />
                  Stop process <span>/ SIGKILL</span>
                </h2>
                <div className="switches">
                  {services.map(([name, Icon, cmd], i) => (
                    <button
                      key={cmd}
                      className="terminate"
                      title={"Stop " + name + " process"}
                      aria-label={"Stop " + name + " process"}
                      disabled={!f.procs[i]?.alive}
                      onClick={() => sendCommand(cmd)}
                    >
                      <Icon />
                      {name}
                    </button>
                  ))}
                </div>
              </section>
            </div>
          </div>
          <div className="wrap diagnostics">
            <LatencyScope frame={f} history={history} />
            <ProcessMonitor frame={f} events={events} />
          </div>
          <footer className="wrap">
            <span>
              <Wifi />
              {f.live_qnx
                ? f.os + " · " + f.arch + " · Local bridge :9401"
                : "Browser simulation · Illustrative data, not QNX measurements"}
            </span>
            <span>
              {f.faults_isolated} faults · {f.aeb_activations} AEB activations · Fault score{" "}
              {Math.round(f.ai_fault_prob * 100)}%
            </span>
          </footer>
        </main>
      )}
    </>
  );
}

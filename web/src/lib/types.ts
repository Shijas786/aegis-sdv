export interface ProcHealth {
  name: string;
  dev: string;
  pid: number;
  prio: number;
  alive: number;
  restarts: number;
  recovery_ms: number;
}

export interface TelemetryFrame {
  live_qnx: boolean;
  os: string;
  arch: string;
  uptime_ms: number;
  speed_kph: number;
  obstacle_dist_m: number;
  ttc_sec: number;
  brake_pct: number;
  ai_risk: number;
  ai_fault_prob: number;
  safety_state: number; // 0=NOMINAL, 1=DEGRADED, 2=AEB, 3=RECOVERED
  hazard_active: number;
  sensor_mask: number; // bit0=lidar, bit1=radar, bit2=imu
  aeb_activations: number;
  prio_inherit_events: number;
  ipc_us: number;
  ipc_avg_us: number;
  ipc_p99_us: number;
  ipc_max_us: number;
  ipc_count: number;
  faults_isolated: number;
  kernel_panics: number;
  cpu_stress: number;
  guardian_pid: number;
  guardian_prio: number;
  procs: ProcHealth[];
}

export interface KernelEvent {
  id: string;
  time: string;
  severity: "info" | "warn" | "fault" | "recovery" | "aeb";
  title: string;
  detail: string;
}

export const INITIAL_DEMO_FRAME: TelemetryFrame = {
  live_qnx: false,
  os: "QNX 8.0.0",
  arch: "x86pc",
  uptime_ms: 0,
  speed_kph: 110.0,
  obstacle_dist_m: 88.4,
  ttc_sec: 9.9,
  brake_pct: 0,
  ai_risk: 0.06,
  ai_fault_prob: 0.04,
  safety_state: 0,
  hazard_active: 0,
  sensor_mask: 7,
  aeb_activations: 0,
  prio_inherit_events: 124,
  ipc_us: 5.42,
  ipc_avg_us: 6.18,
  ipc_p99_us: 17.85,
  ipc_max_us: 24.12,
  ipc_count: 124,
  faults_isolated: 0,
  kernel_panics: 0,
  cpu_stress: 0,
  guardian_pid: 794650,
  guardian_prio: 50,
  procs: [
    {
      name: "lidar_rm",
      dev: "/dev/aegis/lidar",
      pid: 794656,
      prio: 35,
      alive: 1,
      restarts: 0,
      recovery_ms: 0,
    },
    {
      name: "radar_rm",
      dev: "/dev/aegis/radar",
      pid: 794658,
      prio: 35,
      alive: 1,
      restarts: 0,
      recovery_ms: 0,
    },
    {
      name: "imu_rm",
      dev: "/dev/aegis/imu",
      pid: 794660,
      prio: 35,
      alive: 1,
      restarts: 0,
      recovery_ms: 0,
    },
    {
      name: "adas_ai",
      dev: "/dev/name/local/aegis/adas",
      pid: 794662,
      prio: 15,
      alive: 1,
      restarts: 0,
      recovery_ms: 0,
    },
    {
      name: "brake_arbiter",
      dev: "/dev/name/local/aegis/brake_arbiter",
      pid: 794655,
      prio: 60,
      alive: 1,
      restarts: 0,
      recovery_ms: 0,
    },
  ],
};

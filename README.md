# AegisSDV — Self-Healing QNX 8.0 Automotive Safety & ADAS Platform

> **Drive at 110 km/h, `kill -9` the LiDAR, Radar, IMU, or ADAS AI process mid-drive, and watch QNX Neutrino 8.0 isolate the crash in user-space, respawn the custom resource manager in ~1.7 ms with 0 kernel panics, and still execute emergency braking in ~5 µs.**

[![License: MIT](https://img.shields.io/badge/License-MIT-cyan.svg)](LICENSE)
[![QNX SDP 8.0](https://img.shields.io/badge/QNX_SDP-8.0-00F0FF.svg)](https://qnx.software/en/developers/get-started/qnx-everywhere)
[![Targets](https://img.shields.io/badge/Targets-x86__64_%7C_aarch64le-00E676.svg)](#build--run-instructions)

---

## QNX 8.0 Target & Toolchain Summary

| Field | Value |
| --- | --- |
| **QNX Version** | QNX Software Development Platform (SDP) **8.0** (`QNX 8.0.0`, QNX Everywhere) |
| **Targets Built & Verified** | `x86_64` (live on QEMU/KVM with `ifs.bin` + `disk-qemu`) & `aarch64le` (Raspberry Pi 5 / ARM64 SoCs) |
| **Toolchain** | `qcc -Vgcc_ntox86_64`, `qcc -Vgcc_ntoaarch64le`, `mkifs` (from `~/qnx800/qnxsdp-env.sh`) |
| **QNX-Specific Primitives Used** | Custom Resource Managers (`resmgr_attach`, `io_read`, `io_devctl`), Synchronous IPC (`name_attach`, `MsgSend`/`MsgReceive`/`MsgReply`), Priority Inheritance, Hard Real-Time `SCHED_FIFO` (Prio 60 / 50 / 35), Asynchronous Pulses (`MsgSendPulse`, `SIGEV_PULSE_INIT`), Hardware Timing (`ClockCycles()`, `SYSPAGE_ENTRY(qtime)`), Bootable IFS (`mkifs`) |

---

## Verified Live QNX 8.0 Benchmarks (QEMU/KVM)

Captured directly from `QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64`:

- **Custom Resource Managers mounted:** `/dev/aegis/lidar`, `/dev/aegis/radar`, `/dev/aegis/imu`
- **Live `MsgSend() → MsgReply()` IPC latency (Prio 15 ADAS → Prio 60 `SCHED_FIFO` Brake Arbiter):** **`5.06 µs`** (P99: **`18.17 µs`**, well inside the `100 µs` hard real-time safety deadline)
- **Live `SIGKILL` (`kill -9`) Driver Crash → Microkernel Isolation → `posix_spawn()` Respawn:** **`1.67 ms`** (`PID 794656 → PID 868368`), **`0` kernel panics**, uninterrupted emergency braking
- **Standalone Bootable QNX 8.0 IFS Image:** `qnx/ifs/aegis-sdv-x86_64.ifs` (**3.3 MB**)

---

## System Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                        QNX Neutrino 8.0 Microkernel                         │
│             MMU Process Isolation · Priority Inheritance · IPC              │
├──────────────────────┬──────────────────────────┬───────────────────────────┤
│  User-Space Resource │  On-Target AI Perception │  Hard Real-Time Safety    │
│  Managers (Prio 35)  │  (Prio 15, SCHED_RR)     │  (Prio 60, SCHED_FIFO)    │
│                      │                          │                           │
│  /dev/aegis/lidar ───┼──▶ aegis_adas_ai         │                           │
│  /dev/aegis/radar ───┼──▶  - Multi-sensor fusion├─── MsgSend() (~5 µs) ───▶ │
│  /dev/aegis/imu   ───┼──▶  - 2-layer NN hazard  │    aegis_brake_arbiter    │
│  (io_read + devctl)  │     & fault predictor    │◀── MsgReply() ──────────  │
│         ▲            │             ▲            │    - AEB 100% fallback    │
│         │ MsgSendPulse             │            │    - ClockCycles() scope  │
│         └────────────┴─────────────┴────────────┘                           │
│                                    │                                        │
│                     aegis_guardian (Prio 50, SCHED_FIFO)                    │
│              SIGEV_PULSE_INIT 25ms watchdog · posix_spawn() respawn         │
└────────────────────────────────────┬────────────────────────────────────────┘
                                     │ TCP :9400 (QEMU hostfwd 19400→9400)
                                     ▼
                    bridge/server.mjs (WebSocket :9401)
                                     │
                                     ▼
         AegisSDV Live Cockpit & Interactive QNX 8.0 Codelab (web/)
```

---

## Repository Structure

```
aegis-sdv/
├── LICENSE                         # MIT License
├── qnx/
│   ├── include/aegis_ipc.h         # Native QNX IPC, devctl & priority definitions
│   ├── src/
│   │   ├── aegis_sensor_rm.c       # Custom QNX Resource Manager (/dev/aegis/{lidar,radar,imu})
│   │   ├── aegis_brake_arbiter.c   # SCHED_FIFO Prio 60 Brake Arbiter + ClockCycles() telemetry
│   │   ├── aegis_adas_ai.c         # On-target AI Hazard & Fault Predictor
│   │   ├── aegis_guardian.c        # Priority 50 MsgSendPulse watchdog & millisecond respawner
│   │   └── aegis_telemetry_srv.c   # QNX native TCP :9400 JSON telemetry & SIGKILL bridge
│   ├── ifs/aegis-sdv.build         # mkifs bootable QNX 8.0 IFS image buildfile
│   └── Makefile                    # Cross-compilation for x86_64 and aarch64le
├── bridge/
│   └── server.mjs                  # Host TCP-to-WebSocket bridge (QEMU :19400 ↔ Browser :9401)
├── web/                            # React + Vite + Canvas Cockpit UI & Interactive QNX 8.0 Codelab
├── codelab/
│   └── README.md                   # 6-Chapter Hands-On QNX 8.0 Codelab & Tutorial
└── scripts/
    ├── run_qemu_qnx.sh             # One-command QEMU/KVM QNX 8.0 launcher
    └── deploy_to_qnx.sh            # Deploy & verify all 5 QNX binaries on target
```

---

## Build & Run Instructions

### 1. Cross-Compile for QNX 8.0 (`x86_64` & `aarch64le`)

```bash
source ~/qnx800/qnxsdp-env.sh
cd qnx
make ARCH=x86_64
make ARCH=aarch64le

# Optional: build standalone 3.3 MB bootable QNX 8.0 IFS image
cd ifs && mkifs -v aegis-sdv.build aegis-sdv-x86_64.ifs
```

### 2. Boot QNX 8.0 in QEMU/KVM & Deploy AegisSDV

```bash
chmod +x scripts/run_qemu_qnx.sh scripts/deploy_to_qnx.sh
./scripts/run_qemu_qnx.sh          # Terminal 1: boots QNX 8.0 x86_64
./scripts/deploy_to_qnx.sh         # Terminal 2: deploys & starts all 5 services
```

### 3. Launch the Live SDV Cockpit & Telemetry Bridge

```bash
# Terminal 3: WebSocket bridge to live QNX 8.0 target
cd bridge && npm install && npm start

# Terminal 4: Cockpit UI + Interactive Codelab
cd web && npm install && npm run dev
```

Open `http://localhost:5173` — the cockpit automatically detects the live QNX 8.0 target (`LIVE QNX 8.0 · QEMU/KVM`) and streams real `ClockCycles()` IPC latency, live PIDs, and real `kill -9` fault-injection recovery!

---

## Interactive QNX 8.0 Codelab

Read the complete 6-chapter tutorial in [`codelab/README.md`](codelab/README.md) or click the **QNX 8.0 Codelab** tab inside the web app.

## License

Released under the [MIT License](LICENSE).

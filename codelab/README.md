# QNX 8.0 Codelab: Building Self-Healing Automotive Services with Resource Managers, Priority-Inherited IPC, and Microsecond Watchdogs

> **Target Platform:** QNX SDP 8.0 (QNX Everywhere) · `x86_64` (QEMU/KVM) & `aarch64le` (Raspberry Pi 5 / Automotive SoCs)  
> **Estimated Time:** 45–50 minutes  
> **Interactive Web Edition:** Open the **QNX 8.0 Codelab** tab in the hosted AegisSDV web app (`https://shijas786.github.io/aegis-sdv/`).

In a monolithic OS (like standard Linux), a sensor driver runs in kernel space — one null-pointer dereference crashes the entire vehicle ECU with a kernel panic. In **QNX Neutrino 8.0**, drivers are isolated user-space **Resource Managers** communicating over synchronous **MsgSend/MsgReply** IPC with automatic **Priority Inheritance**.

In this codelab you will build **AegisSDV** from scratch:
- Three custom QNX Resource Managers (`/dev/aegis/lidar`, `/dev/aegis/radar`, `/dev/aegis/imu`)
- A hard real-time `SCHED_FIFO` Priority-60 Brake-by-Wire Arbiter
- An on-target AI Hazard & Fault Predictor
- A Priority-50 Self-Healing Watchdog (`MsgSendPulse` + `SIGEV_PULSE_INIT` + `posix_spawn`)
- A standalone bootable QNX 8.0 IFS image (`mkifs`)

---

## Chapter 1 — Provision QNX SDP 8.0 & Boot QEMU/KVM (5 min)

1. Register for a free non-commercial license at [QNX Everywhere](https://qnx.software/en/developers/get-started/qnx-everywhere), accept and deploy it in the myQNX License Manager.
2. Install QNX SDP 8.0 and the official QEMU Quick Start Target Image via CLI:

```bash
qnxsoftwarecenter_clt -myqnx.user <email> -myqnx.password <password> -syncLicenseKeys -activateAll
qnxsoftwarecenter_clt -installBaseline com.qnx.qnx800 -destination ~/qnx800
qnxsoftwarecenter_clt -destination ~/qnx800 -installPackage com.qnx.qnx800.quickstart.qemu
cd ~/qnx800/images/qemu && ./unpack_qemu_image.sh
```

3. Boot QNX 8.0 with KVM acceleration and `virtio-net-pci` networking (forwarding SSH `2222->22` and telemetry `19400->9400`):

```bash
./scripts/run_qemu_qnx.sh
```

4. Verify your live QNX 8.0 target:

```bash
ssh -p 2222 qnxuser@127.0.0.1 'uname -a'
# Expected output:
# QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64
```

---

## Chapter 2 — Write a Custom QNX Resource Manager (`/dev/aegis/lidar`) (10 min)

In `qnx/src/aegis_sensor_rm.c`, each sensor driver runs in its own MMU-protected user-space process and mounts directly into QNX's global pathname namespace via `resmgr_attach()`:

```c
dispatch_t *dpp = dispatch_create();
resmgr_attr_t resmgr_attr = { .nparts_max = 1, .msg_max_size = 2048 };

iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                 _RESMGR_IO_NFUNCS, &io_funcs);
io_funcs.read   = io_read;    /* Supports `cat /dev/aegis/lidar` */
io_funcs.devctl = io_devctl;  /* Supports binary DCMD_AEGIS_GET_FRAME */

iofunc_attr_init(&attr, S_IFCHR | 0666, NULL, NULL);
resmgr_attach(dpp, &resmgr_attr, "/dev/aegis/lidar",
              _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr);
```

Because it implements standard POSIX `io_read`, you can inspect live sensor frames straight from the QNX shell:

```bash
ls -la /dev/aegis/
cat /dev/aegis/lidar
# {"sensor":"lidar","pid":794656,"seq":95,"dist_m":93.56,"rel_mps":-0.16,"speed_kph":110.0,"conf":0.99}
```

---

## Chapter 3 — Hard Real-Time `SCHED_FIFO` Brake Arbiter & Native IPC (10 min)

In `qnx/src/aegis_brake_arbiter.c`, we elevate the safety-critical Emergency Brake Arbiter to **Priority 60 (`SCHED_FIFO`)** and attach a native QNX IPC channel via `name_attach(NULL, "aegis/brake_arbiter", 0)`:

```c
struct sched_param sp = { .sched_priority = 60 };
sched_setscheduler(0, SCHED_FIFO, &sp);

name_attach_t *attach = name_attach(NULL, "aegis/brake_arbiter", 0);
while (g_running) {
    struct _msg_info info;
    int rcvid = MsgReceive(attach->chid, &msg, sizeof(msg), &info);
    uint64_t recv_cyc = ClockCycles();
    /* Arbitrate AEB braking in microseconds and reply synchronously */
    MsgReply(rcvid, EOK, &rep, sizeof(rep));
}
```

Verify the real-time scheduling policy on QNX 8.0:

```bash
pidin -F "%a %N %p %H" | grep aegis_brake_arbiter
# 794655 aegis_brake_arbiter 60f RECEIVE
```

---

## Chapter 4 — Measure Priority Inheritance & Jitter with `ClockCycles()` (8 min)

`aegis_adas_ai` runs at lower priority (`15`) and sends synchronous `MsgSend()` braking commands to the Priority-60 Brake Arbiter. By stamping `ClockCycles()` right before `MsgSend()` and reading `ClockCycles()` right after `MsgReceive()`, we measure true microkernel IPC latency in microseconds using `SYSPAGE_ENTRY(qtime)->cycles_per_sec`:

```c
uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
float ipc_us = (float)(((double)(recv_cyc - cmd.send_cycles) * 1e6) / (double)cps);
```

Measured live on QNX 8.0 (QEMU/KVM):
- **Typical IPC Latency:** `5.06 µs`
- **P99 IPC Latency (even under CPU stress):** `18.17 µs`
- **Hard Real-Time Safety Budget:** `100.00 µs`

---

## Chapter 5 — Build a Self-Healing Watchdog (`MsgSendPulse` + `posix_spawn`) (10 min)

In `qnx/src/aegis_guardian.c`, a Priority-50 supervisor configures a 25 ms QNX kernel timer (`SIGEV_PULSE_INIT`) and monitors child heartbeats via `MsgSendPulse()`. The moment any sensor driver or AI process crashes (`kill -9`), `aegis_guardian` isolates the fault, spawns a fresh process via `posix_spawn()`, and logs the exact `ClockCycles()` recovery time:

```bash
# Inject a real SIGKILL into the LiDAR resource manager mid-drive:
sudo kill -9 $(pidin -F "%a %N" | awk '/aegis_sensor_rm/{print $1; exit}')
tail -n 2 /tmp/aegis/guardian.log
# [aegis_guardian] FAULT ISOLATED: lidar_rm (pid=794656) terminated! Respawning...
# [aegis_guardian] RECOVERED: lidar_rm respawned (new pid=868368) in 1.67 ms (0 kernel panics)
```

---

## Chapter 6 — Cross-Compile (`x86_64` & `aarch64le`) and Build a Bootable IFS (7 min)

```bash
source ~/qnx800/qnxsdp-env.sh
cd qnx
make ARCH=x86_64
make ARCH=aarch64le
cd ifs && mkifs -v aegis-sdv.build aegis-sdv-x86_64.ifs
```

This produces verified QNX 8.0 ELF binaries (`interpreter /usr/lib/ldqnx-64.so.2`) for both `x86_64` and `aarch64le`, plus a self-contained **3.3 MB** bootable `aegis-sdv-x86_64.ifs` image!

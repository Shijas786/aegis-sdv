# AegisSDV

**Can a simulated car finish an emergency stop if its perception process exits mid-stop?** Launch a QNX 8.0 guest, inject a stationary obstacle at 60 m, and terminate LiDAR, fusion, radar and IMU while braking. Verify the four replacement PIDs and check that the brake arbiter kept its original PID.

[Try the browser simulation](https://shijas786.github.io/aegis-sdv/) · [QNX codelab](codelab/) · [Run the experiment](bridge/drive.mjs) · [Demo video](https://youtu.be/EaQ5Pty2XsE)

[![AegisSDV demo](docs/media/poster.png)](https://youtu.be/EaQ5Pty2XsE)

| Emergency braking mid-drive | Guardian respawning a killed driver | Vehicle at rest after the stop |
| --- | --- | --- |
| ![Cockpit braking](docs/media/cockpit-braking.png) | ![Guardian view](docs/media/cockpit-guardian.png) | ![Vehicle at rest](docs/media/cockpit-at-rest.png) |

The hosted cockpit uses synthetic data. The local cockpit connects to real QNX processes through a loopback bridge. In both modes the road, sensors, vehicle and brakes are simulated. **For teaching and fault experiments only. Not for vehicle control.**

## Reproduce on QNX 8.0

On Linux x86-64 install [QNX Everywhere](https://www.qnx.com/developers/docs/qnxeverywhere/index.html), activate the SDP 8.0 license and install the QEMU Quick Start image via QNX Software Center. You'll also need GNU Make, `qemu-system-x86_64`, OpenSSH, `sshpass` and Node.js 22.12+ with npm. KVM is recommended. Commands start at the repository root.

```sh
source ~/qnx800/qnxsdp-env.sh
make -C qnx                      # qcc -Vgcc_ntox86_64
make -C qnx ARCH=aarch64le       # optional: qcc -Vgcc_ntoaarch64le, build only
(cd ~/qnx800/images/qemu && ./unpack_qemu_image.sh)  # once
./scripts/run_qemu_qnx.sh
```

The launcher looks for `ifs.bin` and `disk-qemu` in `~/qnx800/images/qemu/qemu/output` (override `QNX_QEMU_DIR`). It forwards SSH on 2222 and telemetry on 19400, both on host loopback. Use a disposable guest: the control protocol is unauthenticated and the deployment script stops existing Aegis services. Do not expose the guest to a network.

In a second terminal, wait for guest startup and enter the Quick Start `qnxuser` password when prompted. The user needs sudo for real-time priorities and device registration.

```sh
./scripts/deploy_to_qnx.sh
npm ci --prefix bridge
npm start --prefix bridge
```

Deployment prints `uname -a`, the three devices and one JSON reading. In another terminal:

```sh
curl http://127.0.0.1:9401/health    # qnxConnected and hasTelemetry must be true
node bridge/drive.mjs                # runs the fault experiment, then resets cruise
npm ci --prefix web
npm run dev --prefix web
```

Open **http://127.0.0.1:5173**. Check the live source before injecting a fault. If the local bridge is unavailable, the browser can demonstrate the interface but cannot validate QNX behavior. Run the automated experiment without simultaneous manual inputs.

## One run, not a deadline guarantee

QNX 8.0.0 x86_64, QEMU/KVM, 4 vCPUs, 2 GiB. Output from `node bridge/drive.mjs` with a five-second low-priority CPU worker:

```text
QNX 8.0.0 / x86pc   arbiter PID 1982496
Hazard to AEB: 40.97 ms
lidar_rm: 1986591 -> 2043920   spawn 1.21 ms   106.6 km/h
adas_ai: 1986595 -> 2048022   spawn 0.82 ms   103.2 km/h
radar_rm: 1986593 -> 2052123   spawn 2.77 ms   99.8 km/h
imu_rm: 1986594 -> 2056220   spawn 1.56 ms   94.7 km/h
Stopped 9.04 m short   arbiter PID 1982496
IPC dispatch: recent p99 54.85 us   lifetime max 65.51 us
PASS
```

The test checks received snapshots, not continuous execution between them. Values vary with host load and timing. A positive stopping margin in this fixed-step model is not a prediction for a physical car.

| Measurement | Start → end |
|---|---|
| `ipc_us` | ADAS immediately before `MsgSend` → arbiter just after `MsgReceive`, using `ClockCycles()` and the system page frequency. Not a round trip or braking time. |
| `ipc_p99_us` | Nearest-rank p99 of the latest 256 dispatches or fewer at startup. Mean and maximum span the arbiter lifetime. |
| `aeb_ms` | Arbiter receives injection → completes the first emergency-braking state transition. Excludes UI transport and physical actuation. |
| `recovery_ms` | Guardian reaps the child → `posix_spawn` returns. Excludes detection delay, device remount and first usable frame. |

## Why separate processes?

| QNX service | Configured priority | Responsibility |
|---|---:|---|
| [Brake arbiter](qnx/src/aegis_brake_arbiter.c) | FIFO 60 | Owns speed and distance. A 50 ms pulse advances the model independently of fusion messages. Emergency braking latches until clear/reset. |
| [Guardian](qnx/src/aegis_guardian.c) | FIFO 50 | Receives heartbeat pulses; a 25 ms timer prompts `waitpid` checks for exited children. |
| [Sensor resource managers](qnx/src/aegis_sensor_rm.c) | FIFO 35 | Separate `/dev/aegis/{lidar,radar,imu}` endpoints with JSON reads and binary `devctl` frames. |
| [ADAS](qnx/src/aegis_adas_ai.c) | RR 15 | Normalizes 60/40 LiDAR/radar weights over available ranges. Uses availability, speed, range and time to collision in a hand-weighted two-unit risk model. Scores aren't calibrated probabilities. |
| [Telemetry](qnx/src/aegis_telemetry_srv.c) | RR 12 | Queries the arbiter and Guardian; forwards commands and newline-delimited JSON via TCP 9400 to the [host bridge](bridge/server.mjs). |

The supervisor handles exits, not every kind of hang. Blocking device operations, failed spawns and overload can interrupt the experiment. The injected obstacle is known to the arbiter; this isn't a test of autonomous object detection. No QNX binaries, images or license files are distributed.

## Optional serial-only image

After the x86 build, package the services with `mkifs` instead of using the networked Quick Start disk:

```sh
(cd qnx/ifs && mkifs aegis-sdv.build aegis-sdv-x86_64.ifs)
qemu-system-x86_64 -enable-kvm -cpu host -smp 2 -m 1024 \
  -kernel qnx/ifs/aegis-sdv-x86_64.ifs -nographic -no-reboot
```

Look for the mount messages and LiDAR JSON on the serial console. This image does not start networking or the bridge. Use Ctrl+A, then X to exit QEMU.

## License

[MIT](LICENSE) for this source. QNX components require their own licenses.

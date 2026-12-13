export const CHAPTERS = [
  {
    id: 1,
    title: "Boot QNX 8.0 on QEMU",
    duration: "10 min",
    summary: "On Linux x86-64, activate QNX Everywhere and install SDP 8.0 and the QEMU Quick Start image in QNX Software Center. Install QEMU, Make, OpenSSH, sshpass and Node.js 22.12+. Use a disposable guest. All host terminals start at the repository root.",
    concepts: ["QNX Everywhere", "x86_64", "QEMU / KVM", "virtio-net"],
    codeTitle: "Host · boot the networked Quick Start image",
    code: `git clone https://github.com/Shijas786/aegis-sdv.git
cd aegis-sdv
# Unpack once. Skip if the output directory already exists.
(cd ~/qnx800/images/qemu && ./unpack_qemu_image.sh)
./scripts/run_qemu_qnx.sh
# Leave this running. Check from a second terminal.`,
    verifyCmd: "ssh -p 2222 qnxuser@127.0.0.1 'uname -a'",
    verifyOut: "QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64",
  },
  {
    id: 2,
    title: "Mount a LiDAR resource manager",
    duration: "10 min",
    summary: "In qnx/src/aegis_sensor_rm.c, resmgr_attach binds each simulated sensor to a pathname. The read handler returns JSON; ADAS uses devctl for a binary frame. Build and deploy, then read twice. The sequence should advance without changing the PID.",
    concepts: ["qcc", "resmgr_attach", "io_read", "devctl"],
    codeTitle: "Host · cross-compile and launch the services",
    code: `source ~/qnx800/qnxsdp-env.sh
make -C qnx
# Enter the guest password when prompted. This replaces running Aegis services.
./scripts/deploy_to_qnx.sh`,
    verifyCmd: `ssh -p 2222 qnxuser@127.0.0.1 'cat /dev/aegis/lidar; sleep 1; cat /dev/aegis/lidar'`,
    verifyOut: `{"sensor":"lidar","pid":1986591,"seq":94,"dist_m":93.59,"rel_mps":-0.18,"speed_kph":110.0,"yaw_dps":0.12,"conf":0.99,"hazard":0,"cycles":2462579188732}
… second reading, same PID and a later sequence`,
  },
  {
    id: 3,
    title: "Route brake requests over IPC",
    duration: "8 min",
    summary: "Trace the synchronous exchange in aegis_adas_ai.c and aegis_brake_arbiter.c. The sender briefly blocks for a reply. A separate 50 ms pulse advances vehicle motion even when the sender exits. Find both the pulse branch (rcvid == 0) and the request branch.",
    concepts: ["name_attach", "MsgSend", "MsgReceive", "MsgReply"],
    codeTitle: "Host · trace the two sides of the channel",
    code: `grep -nE 'name_open|MsgSend[(]' qnx/src/aegis_adas_ai.c
grep -nE 'name_attach|MsgReceive|AEGIS_PULSE_DRIVE|MsgReply' qnx/src/aegis_brake_arbiter.c`,
    verifyCmd: `ssh -p 2222 qnxuser@127.0.0.1 'ls /dev/name/local/aegis'`,
    verifyOut: "brake_arbiter  guardian",
  },
  {
    id: 4,
    title: "Measure send-to-receive latency",
    duration: "8 min",
    summary: "The arbiter subtracts the sender’s ClockCycles timestamp from its own and scales by the system page frequency. That interval ends before the reply. Open the local cockpit, check QNX LIVE, then stress the CPU. Compare p99 over the latest 256 messages with the lifetime maximum.",
    concepts: ["ClockCycles", "qtime", "p99", "TCP → WebSocket"],
    codeTitle: "Host · keep the bridge and cockpit in separate terminals",
    code: `# Terminal A
npm ci --prefix bridge
npm start --prefix bridge

# Terminal B
npm ci --prefix web
npm run dev --prefix web
# Visit http://127.0.0.1:5173 (not the hosted simulation).`,
    verifyCmd: `curl -s http://127.0.0.1:9401/health`,
    verifyOut: `{"ok":true,"qnxConnected":true,"qnxTarget":"127.0.0.1:19400","hasTelemetry":true}`,
  },
  {
    id: 5,
    title: "Respawn a stopped process",
    duration: "10 min",
    summary: "Run the test without clicking any controls. It terminates four processes during one stop. Guardian polls waitpid every 25 ms and uses posix_spawn to replace exited children. Compare the LiDAR PID below with the new device reading. Spawn time excludes detection delay and device readiness.",
    concepts: ["SIGEV_PULSE_INIT", "waitpid", "posix_spawn", "SIGKILL"],
    codeTitle: "Host · check that the arbiter keeps its PID",
    code: `node bridge/drive.mjs
ssh -p 2222 qnxuser@127.0.0.1 'cat /dev/aegis/lidar'`,
    verifyCmd: `ssh -p 2222 qnxuser@127.0.0.1 'tail -n 12 /tmp/aegis/guardian.log'`,
    verifyOut: `[aegis_guardian] FAULT ISOLATED: lidar_rm (pid=1986591) terminated! Respawning...
[aegis_guardian] SPAWNED: lidar_rm (new pid=2043920) in 1.21 ms`,
  },
  {
    id: 6,
    title: "Build for x86_64 & ARM64",
    duration: "7 min",
    summary: "Cross-compile for both architectures, then bundle only the x86_64 services into an independent serial image. This second guest has no network bridge. Look for three mounts and a LiDAR reading before exiting with Ctrl+A, then X. ARM64 is a build check only.",
    concepts: ["gcc_ntox86_64", "gcc_ntoaarch64le", "mkifs"],
    codeTitle: "Host · package and boot a standalone x86_64 IFS",
    code: `source ~/qnx800/qnxsdp-env.sh
make -C qnx
make -C qnx ARCH=aarch64le
(cd qnx/ifs && mkifs aegis-sdv.build aegis-sdv-x86_64.ifs)
qemu-system-x86_64 -enable-kvm -cpu host -smp 2 -m 1024 \\
  -kernel qnx/ifs/aegis-sdv-x86_64.ifs -nographic -no-reboot`,
    verifyCmd: `file qnx/build/*/aegis_brake_arbiter`,
    verifyOut: "… ELF 64-bit … ARM aarch64 …\n… ELF 64-bit … x86-64 …",
  },
];

// Run against an isolated Quick Start guest. This deliberately exits four demo processes.
import assert from "node:assert/strict";
import WebSocket from "ws";

const socket = new WebSocket("ws://127.0.0.1:9401");
const cmd = (cmd) => socket.send(JSON.stringify({ type: "cmd", cmd }));
let active, arbiter;
socket.on("message", (bytes) => {
  const { type, data } = JSON.parse(bytes);
  if (type === "telemetry" && data.live_qnx && active) active(data);
});
const proc = (frame, name) => frame.procs.find(p => p.name === name);
function until(check, label) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error(`No ${label} within 8 s`)), 8000);
    active = frame => {
      try {
        if (arbiter) assert.equal(proc(frame, "brake_arbiter").pid, arbiter);
        if (!check(frame)) return;
        resolve(frame);
      } catch (error) {
        reject(error);
      }
      clearTimeout(timeout);
      active = null;
    };
  });
}

try {
  const first = await until(f => f.ipc_count > 0, "live IPC");
  arbiter = proc(first, "brake_arbiter").pid;
  console.log(`${first.os} / ${first.arch}   arbiter PID ${arbiter}`);
  cmd("RESET");
  const base = await until(f => !f.hazard_active && f.speed_kph === 110, "cruise");
  cmd("STRESS_CPU");
  await until(f => f.cpu_stress, "background load");
  cmd("INJECT_HAZARD");
  let frame = await until(f => f.safety_state === 2 && f.aeb_ms > 0, "AEB");
  assert.equal(frame.aeb_activations, base.aeb_activations + 1);
  console.log(`Hazard to AEB: ${frame.aeb_ms} ms`);
  let previous = frame;
  function braking(f) {
    assert.equal(f.brake_pct, 100);
    assert.equal(f.safety_state, 2);
    assert.ok(f.obstacle_dist_m <= previous.obstacle_dist_m && f.obstacle_dist_m > 0);
    assert.ok(f.speed_kph <= previous.speed_kph);
    previous = f;
    return true;
  }
  for (const [service, command] of [
    ["lidar_rm", "KILL_LIDAR"], ["adas_ai", "KILL_ADAS"],
    ["radar_rm", "KILL_RADAR"], ["imu_rm", "KILL_IMU"],
  ]) {
    const before = proc(frame, service);
    assert.ok(frame.speed_kph > 0);
    cmd(command);
    frame = await until(f => {
      braking(f);
      const p = proc(f, service);
      return p.alive && p.pid !== before.pid && p.restarts === before.restarts + 1;
    }, `${service} respawn`);
    const after = proc(frame, service);
    console.log(`${service}: ${before.pid} -> ${after.pid}   spawn ${after.recovery_ms} ms   ${frame.speed_kph} km/h`);
  }
  const stop = await until(f => braking(f) && f.speed_kph === 0, "stop");
  assert.equal(stop.faults_isolated, base.faults_isolated + 4);
  assert.equal(stop.sensor_mask, 7);
  assert.ok(stop.ipc_count > base.ipc_count);
  console.log(`Stopped ${stop.obstacle_dist_m} m short   arbiter PID ${arbiter}`);
  console.log(`IPC dispatch: recent p99 ${stop.ipc_p99_us} us   lifetime max ${stop.ipc_max_us} us`);
  await until(f => !f.cpu_stress, "load cleared");
  cmd("RESET");
  await until(f => !f.hazard_active && !f.brake_pct && f.speed_kph === 110, "reset");
  console.log("PASS");
} finally {
  socket.close();
}

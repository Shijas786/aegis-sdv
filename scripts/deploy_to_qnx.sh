#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
QNX_USER="${QNX_USER:-qnxuser}"
QNX_PASS="${QNX_PASS:-qnxuser}"
QNX_HOST="${QNX_HOST:-127.0.0.1}"
QNX_SSH_PORT="${QNX_SSH_PORT:-2222}"
SSH_OPTS="-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=10"

echo "[1/3] Uploading QNX 8.0 x86_64 binaries to ${QNX_USER}@${QNX_HOST}:${QNX_SSH_PORT}..."
sshpass -p "$QNX_PASS" ssh $SSH_OPTS -p "$QNX_SSH_PORT" "${QNX_USER}@${QNX_HOST}" \
  "mkdir -p /tmp/aegis && echo $QNX_PASS | sudo -S sh -c 'slay -s KILL aegis_telemetry_srv aegis_guardian aegis_adas_ai aegis_brake_arbiter aegis_sensor_rm 2>/dev/null; rm -f /tmp/aegis/aegis_*'"

sshpass -p "$QNX_PASS" scp $SSH_OPTS -P "$QNX_SSH_PORT" \
  "${ROOT_DIR}/qnx/build/x86_64/aegis_"* "${QNX_USER}@${QNX_HOST}:/tmp/aegis/"

echo "[2/3] Launching AegisSDV QNX 8.0 microkernel services..."
sshpass -p "$QNX_PASS" ssh $SSH_OPTS -p "$QNX_SSH_PORT" "${QNX_USER}@${QNX_HOST}" "
  chmod +x /tmp/aegis/aegis_*
  echo $QNX_PASS | sudo -S /tmp/aegis/aegis_guardian /tmp/aegis >/tmp/aegis/guardian.log 2>&1 &
  sleep 1
  echo $QNX_PASS | sudo -S /tmp/aegis/aegis_telemetry_srv >/tmp/aegis/telemetry.log 2>&1 &
  sleep 1
"

echo "[3/3] Verifying live /dev/aegis/ resource managers on QNX 8.0:"
sshpass -p "$QNX_PASS" ssh $SSH_OPTS -p "$QNX_SSH_PORT" "${QNX_USER}@${QNX_HOST}" \
  "uname -a && ls -la /dev/aegis/ && cat /dev/aegis/lidar"

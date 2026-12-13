#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
target="${QNX_USER:-qnxuser}@127.0.0.1"
opts=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -o "Port=${QNX_SSH_PORT:-2222}")
if [[ -z "${QNX_PASS:-}" ]]; then
  read -rsp 'Quick Start guest password: ' QNX_PASS
  echo
fi
export SSHPASS="$QNX_PASS"
remote() { sshpass -e ssh "${opts[@]}" "$target" "$@"; }

remote 'mkdir -p /tmp/aegis'
printf '%s\n' "$QNX_PASS" | remote "sudo -S sh -c '
  slay -s KILL aegis_telemetry_srv aegis_guardian 2>/dev/null
  slay -s KILL aegis_adas_ai aegis_brake_arbiter aegis_sensor_rm 2>/dev/null
  sleep 1
'"
sshpass -e scp "${opts[@]}" "$root"/qnx/build/x86_64/aegis_* "$target:/tmp/aegis/"
printf '%s\n' "$QNX_PASS" | remote "sudo -S sh -c '
  cd /tmp/aegis || exit 1
  chmod +x aegis_*
  ./aegis_guardian /tmp/aegis </dev/null >guardian.log 2>&1 &
  sleep 1
  ./aegis_telemetry_srv </dev/null >telemetry.log 2>&1 &
  sleep 1
  uname -a && ls -l /dev/aegis && cat /dev/aegis/lidar
'"

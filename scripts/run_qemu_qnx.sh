#!/usr/bin/env bash
set -euo pipefail

QNX_QEMU_DIR="${QNX_QEMU_DIR:-$HOME/qnx800/images/qemu/qemu/output}"
IFS_BIN="${QNX_QEMU_DIR}/ifs.bin"
DISK_IMG="${QNX_QEMU_DIR}/disk-qemu"

if [[ ! -f "$IFS_BIN" || ! -f "$DISK_IMG" ]]; then
  echo "Error: QNX 8.0 QEMU image not found at $QNX_QEMU_DIR"
  echo "Install com.qnx.qnx800.quickstart.qemu and run unpack_qemu_image.sh first."
  exit 1
fi

KVM_FLAG=""
if [[ -r /dev/kvm && -w /dev/kvm ]]; then
  KVM_FLAG="-enable-kvm -cpu host"
fi

exec qemu-system-x86_64 \
  $KVM_FLAG \
  -smp 4 \
  -m 2048 \
  -kernel "$IFS_BIN" \
  -drive "file=${DISK_IMG},if=ide,format=raw" \
  -netdev user,id=net0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:19400-:9400 \
  -device virtio-net-pci,netdev=net0,mac=52:54:00:cf:bf:ed \
  -nographic \
  -object rng-random,filename=/dev/urandom,id=rng0 \
  -device virtio-rng-pci,rng=rng0

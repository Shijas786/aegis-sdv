# AegisSDV — QNX SDP 8.0 Cross-Compilation Makefile
# Usage:
#   source ~/qnx800/qnxsdp-env.sh
#   make              # builds x86_64 binaries for QEMU/x86_64
#   make ARCH=aarch64le  # builds ARM64 binaries for Raspberry Pi 5 / R-Car / i.MX8

ARCH ?= x86_64
ifeq ($(ARCH),aarch64le)
  QCC_TARGET := gcc_ntoaarch64le
else
  QCC_TARGET := gcc_ntox86_64
endif

CC       := qcc -V$(QCC_TARGET)
CFLAGS   := -Wall -Wextra -O2 -Iinclude -D_QNX_SOURCE
LDFLAGS  := -lm
SOCKLIBS := -lsocket -lm

BUILD_DIR := build/$(ARCH)

BINS := \
	$(BUILD_DIR)/aegis_sensor_rm \
	$(BUILD_DIR)/aegis_brake_arbiter \
	$(BUILD_DIR)/aegis_adas_ai \
	$(BUILD_DIR)/aegis_guardian \
	$(BUILD_DIR)/aegis_telemetry_srv

.PHONY: all clean

all: $(BUILD_DIR) $(BINS)
	@echo "[AegisSDV] Built all QNX 8.0 ($(ARCH)) microkernel services in $(BUILD_DIR)"

$(BUILD_DIR):
	mkdir -p $(BUILD_DIR)

$(BINS): | $(BUILD_DIR)

$(BUILD_DIR)/aegis_sensor_rm: src/aegis_sensor_rm.c include/aegis_ipc.h
	$(CC) $(CFLAGS) -o $@ $< $(LDFLAGS)

$(BUILD_DIR)/aegis_brake_arbiter: src/aegis_brake_arbiter.c include/aegis_ipc.h
	$(CC) $(CFLAGS) -o $@ $< $(LDFLAGS)

$(BUILD_DIR)/aegis_adas_ai: src/aegis_adas_ai.c include/aegis_ipc.h
	$(CC) $(CFLAGS) -o $@ $< $(LDFLAGS)

$(BUILD_DIR)/aegis_guardian: src/aegis_guardian.c include/aegis_ipc.h
	$(CC) $(CFLAGS) -o $@ $< $(LDFLAGS)

$(BUILD_DIR)/aegis_telemetry_srv: src/aegis_telemetry_srv.c include/aegis_ipc.h
	$(CC) $(CFLAGS) -o $@ $< $(SOCKLIBS)

clean:
	rm -rf build

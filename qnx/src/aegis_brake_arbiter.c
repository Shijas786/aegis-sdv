/* QNX brake simulation: an independent clock advances the car even if fusion exits. */

#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>

#include "aegis_ipc.h"

#define LAT_RING_SIZE 256

static float g_lat_ring[LAT_RING_SIZE];
static uint32_t g_lat_idx = 0;
static uint32_t g_lat_count = 0;
static double g_lat_sum = 0.0;
static float g_lat_max = 0.0f;

static volatile sig_atomic_t g_running = 1;

static void handle_sigterm(int sig) {
    (void)sig;
    g_running = 0;
}

static int cmp_float(const void *a, const void *b) {
    float fa = *(const float *)a;
    float fb = *(const float *)b;
    return (fa > fb) - (fa < fb);
}

static float compute_p99(void) {
    uint32_t n = (g_lat_count < LAT_RING_SIZE) ? g_lat_count : LAT_RING_SIZE;
    if (n == 0) return 0.0f;
    float tmp[LAT_RING_SIZE];
    memcpy(tmp, g_lat_ring, n * sizeof(float));
    qsort(tmp, n, sizeof(float), cmp_float);
    uint32_t idx = (99 * n + 99) / 100 - 1;
    return tmp[idx];
}

static void push_hazard_to_sensors(uint32_t active, float dist_m, float speed_kph) {
    const char *devs[3] = { AEGIS_DEV_LIDAR, AEGIS_DEV_RADAR, AEGIS_DEV_IMU };
    aegis_hazard_cfg_t cfg;
    cfg.hazard_active = active;
    cfg.obstacle_dist_m = dist_m;
    cfg.target_speed_kph = speed_kph;

    for (int i = 0; i < 3; i++) {
        int fd = open(devs[i], O_RDWR | O_NONBLOCK);
        if (fd >= 0) {
            devctl(fd, DCMD_AEGIS_SET_HAZARD, &cfg, sizeof(cfg), NULL);
            close(fd);
        }
    }
}

int main(void) {
    signal(SIGTERM, handle_sigterm);
    signal(SIGINT, handle_sigterm);

    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = AEGIS_PRIO_BRAKE_ARBITER;
    if (sched_setscheduler(0, SCHED_FIFO, &sp) == -1) {
        perror("sched_setscheduler(SCHED_FIFO, 60)");
        return EXIT_FAILURE;
    }

    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    uint64_t start_cyc = ClockCycles();

    name_attach_t *attach = name_attach(NULL, AEGIS_CH_BRAKE_ARBITER, 0);
    if (!attach) {
        perror("name_attach(aegis/brake_arbiter)");
        return EXIT_FAILURE;
    }

    aegis_brake_snapshot_t snap;
    memset(&snap, 0, sizeof(snap));
    snap.cycles_per_sec = cps;
    snap.vehicle_speed_kph = 110.0f;
    snap.obstacle_dist_m = 88.0f;
    snap.ttc_sec = 9.9f;
    snap.safety_state = AEGIS_STATE_NOMINAL;
    snap.active_sensor_mask = 0x7;
    snap.arbiter_pid = getpid();
    snap.arbiter_prio = AEGIS_PRIO_BRAKE_ARBITER;

    int self = ConnectAttach(0, 0, attach->chid, _NTO_SIDE_CHANNEL, 0);
    struct sigevent event;
    SIGEV_PULSE_INIT(&event, self, AEGIS_PRIO_BRAKE_ARBITER, AEGIS_PULSE_DRIVE, 0);
    struct itimerspec interval = { {0, 50000000}, {0, 50000000} };
    timer_t drive_timer;
    if (self < 0 || timer_create(CLOCK_MONOTONIC, &event, &drive_timer) < 0 ||
        timer_settime(drive_timer, 0, &interval, NULL) < 0) {
        perror("drive timer");
        return EXIT_FAILURE;
    }
    float target_cruise_kph = 110.0f;
    uint64_t last_adas = start_cyc;
    uint64_t injection = 0;
    int guardian_coid = -1;
    uint64_t last_hb_cyc = start_cyc;

    printf("[aegis_brake_arbiter] Online on /dev/name/local/%s (pid=%d, SCHED_FIFO prio=%d, cps=%llu)\n",
           AEGIS_CH_BRAKE_ARBITER, getpid(), AEGIS_PRIO_BRAKE_ARBITER,
           (unsigned long long)cps);
    fflush(stdout);

    union {
        struct _pulse pulse;
        aegis_adas_cmd_msg_t adas;
        aegis_ctrl_msg_t ctrl;
        aegis_state_query_t query;
        uint16_t type;
    } msg;

    while (g_running) {
        struct _msg_info info;
        int rcvid = MsgReceive(attach->chid, &msg, sizeof(msg), &info);
        if (rcvid == -1) {
            if (errno == EINTR) continue;
            break;
        }

        uint64_t recv_cyc = ClockCycles();
        snap.uptime_ms = (uint64_t)(((double)(recv_cyc - start_cyc) * 1000.0) / (double)cps);

        /* Periodic heartbeat pulse to Guardian */
        if ((double)(recv_cyc - last_hb_cyc) / (double)cps > 0.15) {
            if (guardian_coid < 0) {
                guardian_coid = name_open(AEGIS_CH_GUARDIAN, 0);
            }
            if (guardian_coid >= 0) {
                if (MsgSendPulse(guardian_coid, AEGIS_PRIO_BRAKE_ARBITER,
                                 AEGIS_PULSE_HEARTBEAT, AEGIS_SVC_BRAKE) == -1) {
                    name_close(guardian_coid);
                    guardian_coid = -1;
                }
            }
            last_hb_cyc = recv_cyc;
        }

        if (rcvid == 0) {
            /* QNX Pulse received */
            if (msg.pulse.code == _PULSE_CODE_DISCONNECT) {
                ConnectDetach(msg.pulse.scoid);
            } else if (msg.pulse.code == AEGIS_PULSE_DRIVE) {
                if (recv_cyc - last_adas > cps / 8) {
                    if (snap.hazard_active) {
                        if (snap.safety_state != AEGIS_STATE_AEB) snap.aeb_activations++;
                        snap.safety_state = AEGIS_STATE_AEB;
                        snap.applied_brake_pct = 100.0f;
                    } else {
                        snap.safety_state = AEGIS_STATE_DEGRADED;
                        snap.applied_brake_pct = 25.0f;
                    }
                }
                float previous = snap.vehicle_speed_kph;
                if (snap.applied_brake_pct > 0) {
                    snap.vehicle_speed_kph = fmaxf(0, previous - snap.applied_brake_pct * 0.017f);
                } else if (!snap.hazard_active) {
                    snap.vehicle_speed_kph += (target_cruise_kph - previous) * 0.08f;
                }
                if (snap.hazard_active) {
                    /* Integrate a stationary obstacle once, not independently in each sensor. */
                    float travel = (previous + snap.vehicle_speed_kph) * 0.025f / 3.6f;
                    snap.obstacle_dist_m = fmaxf(0, snap.obstacle_dist_m - travel);
                    push_hazard_to_sensors(1, snap.obstacle_dist_m, snap.vehicle_speed_kph);
                }
            }
        } else if (msg.type == AEGIS_MSG_ADAS_CMD) {
            last_adas = recv_cyc;
            /* One-way dispatch only. Keep outliers in the measurements. */
            float ipc_us = 0.0f;
            if (recv_cyc >= msg.adas.send_cycles) {
                ipc_us = (float)(((double)(recv_cyc - msg.adas.send_cycles) * 1e6) / (double)cps);
            }

            g_lat_ring[g_lat_idx] = ipc_us;
            g_lat_idx = (g_lat_idx + 1) % LAT_RING_SIZE;
            g_lat_count++;
            g_lat_sum += ipc_us;
            if (ipc_us > g_lat_max) g_lat_max = ipc_us;

            snap.ipc_latency_us = ipc_us;
            snap.ipc_avg_us = (float)(g_lat_sum / (double)g_lat_count);
            snap.ipc_p99_us = compute_p99();
            snap.ipc_max_us = g_lat_max;
            snap.ipc_count = g_lat_count;

            snap.ai_risk_score = msg.adas.ai_risk_score;
            snap.ai_fault_prob = msg.adas.ai_fault_prob;
            if (!snap.hazard_active) snap.obstacle_dist_m = msg.adas.fused_dist_m;
            snap.ttc_sec = msg.adas.ttc_sec;
            snap.active_sensor_mask = msg.adas.active_sensor_mask;

            float brake = msg.adas.requested_brake_pct;
            if (snap.hazard_active && (snap.safety_state == AEGIS_STATE_AEB ||
                msg.adas.fused_dist_m < 42.0f || snap.ttc_sec < 2.2f || snap.ai_risk_score > 0.65f)) {
                brake = 100.0f;
                if (snap.safety_state != AEGIS_STATE_AEB) {
                    snap.aeb_activations++;
                }
                snap.safety_state = AEGIS_STATE_AEB;
            } else if (snap.active_sensor_mask != 0x7) {
                /* One or more sensors currently respawning -> Degraded fail-operational mode */
                snap.safety_state = AEGIS_STATE_DEGRADED;
                if (brake < 25.0f && snap.hazard_active) brake = 65.0f;
            } else {
                snap.safety_state = AEGIS_STATE_NOMINAL;
            }

            snap.applied_brake_pct = brake;

            aegis_brake_reply_t rep;
            memset(&rep, 0, sizeof(rep));
            rep.ack_seq = msg.adas.seq;
            rep.arbiter_recv_cycles = recv_cyc;
            rep.arbiter_reply_cycles = ClockCycles();
            rep.applied_brake_pct = snap.applied_brake_pct;
            rep.vehicle_speed_kph = snap.vehicle_speed_kph;
            rep.safety_state = snap.safety_state;
            rep.arbiter_pid = snap.arbiter_pid;
            rep.arbiter_prio = snap.arbiter_prio;
            rep.sender_prio = info.priority;

            MsgReply(rcvid, EOK, &rep, sizeof(rep));
        } else if (msg.type == AEGIS_MSG_STATE_QUERY) {
            MsgReply(rcvid, EOK, &snap, sizeof(snap));
        } else if (msg.type == AEGIS_MSG_CONTROL_CMD) {
            switch (msg.ctrl.op) {
                case AEGIS_CTRL_INJECT_HAZARD:
                    if (snap.hazard_active) break;
                    injection = recv_cyc;
                    snap.aeb_ms = 0;
                    snap.hazard_active = 1;
                    snap.obstacle_dist_m = msg.ctrl.value;
                    push_hazard_to_sensors(1, snap.obstacle_dist_m, snap.vehicle_speed_kph);
                    break;
                case AEGIS_CTRL_CLEAR_HAZARD:
                    injection = 0;
                    snap.hazard_active = 0;
                    snap.applied_brake_pct = 0.0f;
                    snap.safety_state = AEGIS_STATE_NOMINAL;
                    push_hazard_to_sensors(0, 88.0f, target_cruise_kph);
                    break;
                case AEGIS_CTRL_SET_SPEED:
                    target_cruise_kph = fmaxf(20.0f, fminf(160.0f, msg.ctrl.value));
                    snap.vehicle_speed_kph = target_cruise_kph;
                    push_hazard_to_sensors(snap.hazard_active, snap.obstacle_dist_m, target_cruise_kph);
                    break;
                case AEGIS_CTRL_RESET:
                    injection = 0;
                    snap.aeb_ms = 0;
                    snap.hazard_active = 0;
                    target_cruise_kph = 110.0f;
                    snap.vehicle_speed_kph = 110.0f;
                    snap.obstacle_dist_m = 88.0f;
                    snap.applied_brake_pct = 0.0f;
                    snap.safety_state = AEGIS_STATE_NOMINAL;
                    push_hazard_to_sensors(0, 88.0f, 110.0f);
                    break;
                default:
                    break;
            }
            MsgReply(rcvid, EOK, &snap, sizeof(snap));
        } else {
            MsgError(rcvid, ENOSYS);
        }
        if (injection && snap.safety_state == AEGIS_STATE_AEB) {
            snap.aeb_ms = (float)((ClockCycles() - injection) * 1000.0 / cps);
            injection = 0;
        }
    }

    timer_delete(drive_timer);
    ConnectDetach(self);
    if (guardian_coid >= 0) name_close(guardian_coid);
    name_detach(attach, 0);
    return EXIT_SUCCESS;
}

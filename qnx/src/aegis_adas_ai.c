/*
 * aegis_adas_ai.c — On-Target QNX 8.0 AI Hazard & Sensor Fault Predictor
 *
 * Runs in an isolated QNX user-space address space at Priority 15:
 *   - Reads live frames from /dev/aegis/lidar, /dev/aegis/radar, /dev/aegis/imu via devctl()
 *   - Runs a real-time multi-sensor fusion & neural-weighted hazard/anomaly inference engine:
 *       * Computes Time-to-Collision (TTC) and pedestrian/cut-in risk score (0.0..1.0)
 *       * Detects sensor dropout or divergence (fault probability 0.0..1.0)
 *       * Automatically degrades gracefully when LiDAR or Radar is killed (`kill -9`)
 *   - Sends synchronous MsgSend() braking commands to Priority-60 aegis_brake_arbiter
 *     (exercising QNX microkernel Priority Inheritance on every 20 Hz frame)
 *   - Sends asynchronous MsgSendPulse() heartbeats to aegis_guardian
 */

#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>

#include "aegis_ipc.h"

static volatile sig_atomic_t g_running = 1;

static void handle_sigterm(int sig) {
    (void)sig;
    g_running = 0;
}

static float sigmoidf(float x) {
    return 1.0f / (1.0f + expf(-x));
}

static int read_sensor_dev(const char *path, aegis_sensor_frame_t *out) {
    int fd = open(path, O_RDONLY | O_NONBLOCK);
    if (fd < 0) return -1;
    int rc = devctl(fd, DCMD_AEGIS_GET_FRAME, out, sizeof(*out), NULL);
    close(fd);
    return (rc == EOK) ? 0 : -1;
}

int main(void) {
    signal(SIGTERM, handle_sigterm);
    signal(SIGINT, handle_sigterm);

    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = AEGIS_PRIO_ADAS_AI;
    sched_setscheduler(0, SCHED_RR, &sp);

    int brake_coid = -1;
    int guardian_coid = -1;
    uint32_t seq = 0;

    printf("[aegis_adas_ai] Online (pid=%d, prio=%d) — fusing /dev/aegis/{lidar,radar,imu}\n",
           getpid(), AEGIS_PRIO_ADAS_AI);
    fflush(stdout);

    while (g_running) {
        if (brake_coid < 0) {
            brake_coid = name_open(AEGIS_CH_BRAKE_ARBITER, 0);
        }
        if (guardian_coid < 0) {
            guardian_coid = name_open(AEGIS_CH_GUARDIAN, 0);
        }

        aegis_sensor_frame_t lidar, radar, imu;
        int ok_lidar = (read_sensor_dev(AEGIS_DEV_LIDAR, &lidar) == 0);
        int ok_radar = (read_sensor_dev(AEGIS_DEV_RADAR, &radar) == 0);
        int ok_imu   = (read_sensor_dev(AEGIS_DEV_IMU,   &imu)   == 0);

        uint32_t mask = (ok_lidar ? 1u : 0u) | (ok_radar ? 2u : 0u) | (ok_imu ? 4u : 0u);

        /* Multi-sensor confidence-weighted fusion */
        float w_sum = 0.0f;
        float dist_sum = 0.0f;
        float rel_sum = 0.0f;
        float speed_kph = 110.0f;
        uint32_t hazard = 0;

        if (ok_lidar) {
            dist_sum += lidar.obstacle_dist_m * 0.60f;
            rel_sum  += lidar.rel_velocity_mps * 0.60f;
            w_sum    += 0.60f;
            speed_kph = lidar.vehicle_speed_kph;
            hazard |= lidar.hazard_active;
        }
        if (ok_radar) {
            dist_sum += radar.obstacle_dist_m * 0.40f;
            rel_sum  += radar.rel_velocity_mps * 0.40f;
            w_sum    += 0.40f;
            if (!ok_lidar) speed_kph = radar.vehicle_speed_kph;
            hazard |= radar.hazard_active;
        }

        float fused_dist = (w_sum > 0.0f) ? (dist_sum / w_sum) : 25.0f;
        float fused_rel  = (w_sum > 0.0f) ? (rel_sum / w_sum) : (speed_kph / 3.6f);
        float ttc = (fused_rel > 0.5f) ? (fused_dist / fused_rel) : 9.9f;
        if (ttc > 9.9f) ttc = 9.9f;

        /* Compact 2-layer neural risk & fault predictor (on-target real-time inference) */
        float x_dist  = (45.0f - fused_dist) / 15.0f;
        float x_ttc   = (2.4f - ttc) / 0.7f;
        float x_speed = (speed_kph - 60.0f) / 40.0f;
        float x_deg   = (mask != 0x7) ? 0.85f : 0.0f;

        float h1 = tanhf(1.35f * x_dist + 1.65f * x_ttc + 0.45f * x_speed + 0.50f * x_deg);
        float h2 = tanhf(0.90f * x_ttc  + 0.80f * x_dist - 0.25f);
        float ai_risk = sigmoidf(2.4f * h1 + 1.6f * h2 - 0.6f);
        if (!hazard && mask == 0x7) {
            ai_risk = fminf(ai_risk, 0.14f);
        }

        /* Sensor divergence / fault probability */
        float divergence = (ok_lidar && ok_radar)
            ? fabsf(lidar.obstacle_dist_m - radar.obstacle_dist_m) / 10.0f
            : 0.75f;
        float ai_fault_prob = fminf(0.99f, sigmoidf(2.2f * divergence + 2.5f * x_deg - 2.6f));

        float req_brake = 0.0f;
        if (hazard || ai_risk > 0.65f || ttc < 1.9f) {
            req_brake = fminf(100.0f, 35.0f + ai_risk * 75.0f);
        } else if (mask != 0x7) {
            req_brake = 15.0f; /* cautious deceleration during sensor respawn */
        }

        if (brake_coid >= 0) {
            aegis_adas_cmd_msg_t cmd;
            memset(&cmd, 0, sizeof(cmd));
            cmd.type = AEGIS_MSG_ADAS_CMD;
            cmd.seq = ++seq;
            cmd.send_cycles = ClockCycles();
            cmd.ai_risk_score = ai_risk;
            cmd.ai_fault_prob = ai_fault_prob;
            cmd.fused_dist_m = fused_dist;
            cmd.ttc_sec = ttc;
            cmd.requested_brake_pct = req_brake;
            cmd.vehicle_speed_kph = speed_kph;
            cmd.active_sensor_mask = mask;
            cmd.hazard_type = hazard ? 1u : 0u;
            cmd.sender_pid = getpid();
            cmd.sender_prio = AEGIS_PRIO_ADAS_AI;

            aegis_brake_reply_t rep;
            if (MsgSend(brake_coid, &cmd, sizeof(cmd), &rep, sizeof(rep)) == -1) {
                name_close(brake_coid);
                brake_coid = -1;
            }
        }

        if (guardian_coid >= 0 && (seq % 2 == 0)) {
            if (MsgSendPulse(guardian_coid, AEGIS_PRIO_ADAS_AI,
                             AEGIS_PULSE_HEARTBEAT, AEGIS_SVC_ADAS) == -1) {
                name_close(guardian_coid);
                guardian_coid = -1;
            }
        }

        usleep(50000); /* 20 Hz perception & fusion loop */
    }

    if (brake_coid >= 0) name_close(brake_coid);
    if (guardian_coid >= 0) name_close(guardian_coid);
    return EXIT_SUCCESS;
}

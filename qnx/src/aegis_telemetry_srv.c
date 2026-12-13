/*
 * aegis_telemetry_srv.c — QNX 8.0 Native Telemetry & Fault-Injection Bridge (TCP :9400)
 *
 * Queries aegis_brake_arbiter and aegis_guardian via QNX native MsgSend() IPC,
 * reads real QNX uname() kernel metadata, streams 20 Hz JSON-line telemetry to
 * connected clients, and executes real SIGKILL fault-injection commands on QNX
 * target processes on demand.
 */

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/utsname.h>
#include <unistd.h>

#include <sys/dispatch.h>
#include <sys/neutrino.h>

#include "aegis_ipc.h"

#define TELEMETRY_PORT 9400

static volatile sig_atomic_t g_running = 1;

static void handle_sigterm(int sig) {
    (void)sig;
    g_running = 0;
}

static void handle_command(const char *line, int brake_coid, int guardian_coid,
                           const aegis_guardian_snapshot_t *gsnap) {
    if (strncmp(line, "KILL_LIDAR", 10) == 0) {
        if (gsnap->procs[AEGIS_SVC_LIDAR].pid > 0) {
            printf("[aegis_telemetry_srv] Executing kill -9 %d (lidar_rm)\n", gsnap->procs[AEGIS_SVC_LIDAR].pid);
            kill(gsnap->procs[AEGIS_SVC_LIDAR].pid, SIGKILL);
        }
    } else if (strncmp(line, "KILL_RADAR", 10) == 0) {
        if (gsnap->procs[AEGIS_SVC_RADAR].pid > 0) {
            printf("[aegis_telemetry_srv] Executing kill -9 %d (radar_rm)\n", gsnap->procs[AEGIS_SVC_RADAR].pid);
            kill(gsnap->procs[AEGIS_SVC_RADAR].pid, SIGKILL);
        }
    } else if (strncmp(line, "KILL_IMU", 8) == 0) {
        if (gsnap->procs[AEGIS_SVC_IMU].pid > 0) {
            printf("[aegis_telemetry_srv] Executing kill -9 %d (imu_rm)\n", gsnap->procs[AEGIS_SVC_IMU].pid);
            kill(gsnap->procs[AEGIS_SVC_IMU].pid, SIGKILL);
        }
    } else if (strncmp(line, "KILL_ADAS", 9) == 0) {
        if (gsnap->procs[AEGIS_SVC_ADAS].pid > 0) {
            printf("[aegis_telemetry_srv] Executing kill -9 %d (adas_ai)\n", gsnap->procs[AEGIS_SVC_ADAS].pid);
            kill(gsnap->procs[AEGIS_SVC_ADAS].pid, SIGKILL);
        }
    } else if (strncmp(line, "INJECT_HAZARD", 13) == 0) {
        if (brake_coid >= 0) {
            aegis_ctrl_msg_t ctrl = { AEGIS_MSG_CONTROL_CMD, AEGIS_CTRL_INJECT_HAZARD, 60.0f, 0 };
            aegis_brake_snapshot_t tmp;
            MsgSend(brake_coid, &ctrl, sizeof(ctrl), &tmp, sizeof(tmp));
        }
    } else if (strncmp(line, "CLEAR_HAZARD", 12) == 0) {
        if (brake_coid >= 0) {
            aegis_ctrl_msg_t ctrl = { AEGIS_MSG_CONTROL_CMD, AEGIS_CTRL_CLEAR_HAZARD, 0.0f, 0 };
            aegis_brake_snapshot_t tmp;
            MsgSend(brake_coid, &ctrl, sizeof(ctrl), &tmp, sizeof(tmp));
        }
    } else if (strncmp(line, "SET_SPEED ", 10) == 0) {
        float spd = strtof(line + 10, NULL);
        if (brake_coid >= 0 && spd >= 20.0f && spd <= 160.0f) {
            aegis_ctrl_msg_t ctrl = { AEGIS_MSG_CONTROL_CMD, AEGIS_CTRL_SET_SPEED, spd, 0 };
            aegis_brake_snapshot_t tmp;
            MsgSend(brake_coid, &ctrl, sizeof(ctrl), &tmp, sizeof(tmp));
        }
    } else if (strncmp(line, "STRESS_CPU", 10) == 0) {
        if (guardian_coid >= 0) {
            aegis_ctrl_msg_t ctrl = { AEGIS_MSG_CONTROL_CMD, AEGIS_CTRL_STRESS_CPU, 0.0f, 0 };
            aegis_guardian_snapshot_t tmp;
            MsgSend(guardian_coid, &ctrl, sizeof(ctrl), &tmp, sizeof(tmp));
        }
    } else if (strncmp(line, "RESET", 5) == 0) {
        if (brake_coid >= 0) {
            aegis_ctrl_msg_t ctrl = { AEGIS_MSG_CONTROL_CMD, AEGIS_CTRL_RESET, 0.0f, 0 };
            aegis_brake_snapshot_t tmp;
            MsgSend(brake_coid, &ctrl, sizeof(ctrl), &tmp, sizeof(tmp));
        }
    }
    fflush(stdout);
}

int main(void) {
    signal(SIGTERM, handle_sigterm);
    signal(SIGINT, handle_sigterm);
    signal(SIGPIPE, SIG_IGN);

    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = AEGIS_PRIO_TELEMETRY;
    sched_setscheduler(0, SCHED_RR, &sp);

    struct utsname uts;
    memset(&uts, 0, sizeof(uts));
    uname(&uts);

    int srv_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (srv_fd < 0) {
        perror("socket");
        return EXIT_FAILURE;
    }

    int opt = 1;
    setsockopt(srv_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(TELEMETRY_PORT);

    if (bind(srv_fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("bind");
        close(srv_fd);
        return EXIT_FAILURE;
    }

    if (listen(srv_fd, 8) < 0) {
        perror("listen");
        close(srv_fd);
        return EXIT_FAILURE;
    }

    fcntl(srv_fd, F_SETFL, O_NONBLOCK);

    printf("[aegis_telemetry_srv] Listening on 0.0.0.0:%d (%s %s %s)\n",
           TELEMETRY_PORT, uts.sysname, uts.release, uts.machine);
    fflush(stdout);

    int clients[8];
    for (int i = 0; i < 8; i++) clients[i] = -1;

    int brake_coid = -1;
    int guardian_coid = -1;
    aegis_brake_snapshot_t bsnap;
    aegis_guardian_snapshot_t gsnap;
    memset(&bsnap, 0, sizeof(bsnap));
    memset(&gsnap, 0, sizeof(gsnap));

    char json_buf[4096];

    while (g_running) {
        /* Accept new clients */
        int cfd = accept(srv_fd, NULL, NULL);
        if (cfd >= 0) {
            fcntl(cfd, F_SETFL, O_NONBLOCK);
            int nodelay = 1;
            setsockopt(cfd, IPPROTO_TCP, TCP_NODELAY, &nodelay, sizeof(nodelay));
            int placed = 0;
            for (int i = 0; i < 8; i++) {
                if (clients[i] < 0) {
                    clients[i] = cfd;
                    placed = 1;
                    break;
                }
            }
            if (!placed) close(cfd);
        }

        if (brake_coid < 0) brake_coid = name_open(AEGIS_CH_BRAKE_ARBITER, 0);
        if (guardian_coid < 0) guardian_coid = name_open(AEGIS_CH_GUARDIAN, 0);

        /* Query Guardian */
        if (guardian_coid >= 0) {
            aegis_state_query_t q = { AEGIS_MSG_GUARDIAN_STAT, 0 };
            if (MsgSend(guardian_coid, &q, sizeof(q), &gsnap, sizeof(gsnap)) == -1) {
                name_close(guardian_coid);
                guardian_coid = -1;
            }
        }

        /* Query Brake Arbiter */
        if (brake_coid >= 0) {
            aegis_state_query_t q = { AEGIS_MSG_STATE_QUERY, 0 };
            if (MsgSend(brake_coid, &q, sizeof(q), &bsnap, sizeof(bsnap)) == -1) {
                name_close(brake_coid);
                brake_coid = -1;
            }
        }

        if (brake_coid < 0 || guardian_coid < 0) {
            usleep(50000);
            continue;
        }

        /* Read incoming commands from clients */
        for (int i = 0; i < 8; i++) {
            if (clients[i] < 0) continue;
            char rbuf[512];
            ssize_t n = recv(clients[i], rbuf, sizeof(rbuf) - 1, 0);
            if (n > 0) {
                rbuf[n] = '\0';
                char *saveptr = NULL;
                char *tok = strtok_r(rbuf, "\r\n", &saveptr);
                while (tok) {
                    handle_command(tok, brake_coid, guardian_coid, &gsnap);
                    tok = strtok_r(NULL, "\r\n", &saveptr);
                }
            } else if (n == 0 || (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK)) {
                close(clients[i]);
                clients[i] = -1;
            }
        }

        /* Serialize telemetry frame */
        int len = snprintf(
            json_buf, sizeof(json_buf),
            "{\"live_qnx\":true,\"os\":\"%s %s\",\"arch\":\"%s\","
            "\"uptime_ms\":%llu,\"speed_kph\":%.1f,\"obstacle_dist_m\":%.2f,"
            "\"ttc_sec\":%.2f,\"brake_pct\":%.1f,\"ai_risk\":%.3f,\"ai_fault_prob\":%.3f,"
            "\"safety_state\":%u,\"hazard_active\":%u,\"sensor_mask\":%u,"
            "\"aeb_activations\":%u,\"aeb_ms\":%.2f,"
            "\"ipc_us\":%.2f,\"ipc_avg_us\":%.2f,\"ipc_p99_us\":%.2f,\"ipc_max_us\":%.2f,\"ipc_count\":%u,"
            "\"faults_isolated\":%u,\"cpu_stress\":%u,"
            "\"guardian_pid\":%d,\"guardian_prio\":%d,\"procs\":[",
            uts.sysname, uts.release, uts.machine,
            (unsigned long long)bsnap.uptime_ms,
            bsnap.vehicle_speed_kph, bsnap.obstacle_dist_m,
            bsnap.ttc_sec, bsnap.applied_brake_pct,
            bsnap.ai_risk_score, bsnap.ai_fault_prob,
            bsnap.safety_state, bsnap.hazard_active, bsnap.active_sensor_mask,
            bsnap.aeb_activations, bsnap.aeb_ms,
            bsnap.ipc_latency_us, bsnap.ipc_avg_us, bsnap.ipc_p99_us, bsnap.ipc_max_us, bsnap.ipc_count,
            gsnap.total_faults_isolated, gsnap.cpu_stress_active,
            gsnap.guardian_pid, gsnap.guardian_prio);

        for (int i = 0; i < AEGIS_SVC_COUNT && len < (int)sizeof(json_buf) - 256; i++) {
            len += snprintf(
                json_buf + len, sizeof(json_buf) - (size_t)len,
                "%s{\"name\":\"%s\",\"dev\":\"%s\",\"pid\":%d,\"prio\":%d,"
                "\"alive\":%d,\"restarts\":%u,\"recovery_ms\":%.2f}",
                (i > 0) ? "," : "",
                gsnap.procs[i].name, gsnap.procs[i].device_path,
                gsnap.procs[i].pid, gsnap.procs[i].prio,
                gsnap.procs[i].alive, gsnap.procs[i].restarts,
                gsnap.procs[i].last_recovery_ms);
        }
        len += snprintf(json_buf + len, sizeof(json_buf) - (size_t)len, "]}\n");

        /* Broadcast to all connected clients */
        for (int i = 0; i < 8; i++) {
            if (clients[i] < 0) continue;
            ssize_t sent = send(clients[i], json_buf, (size_t)len, 0);
            if (sent < 0 && errno != EAGAIN && errno != EWOULDBLOCK) {
                close(clients[i]);
                clients[i] = -1;
            }
        }

        usleep(50000); /* 20 Hz broadcast */
    }

    for (int i = 0; i < 8; i++) {
        if (clients[i] >= 0) close(clients[i]);
    }
    if (brake_coid >= 0) name_close(brake_coid);
    if (guardian_coid >= 0) name_close(guardian_coid);
    close(srv_fd);
    return EXIT_SUCCESS;
}

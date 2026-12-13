/*
 * aegis_guardian.c — QNX 8.0 Microkernel Self-Healing Watchdog & Supervisor
 *
 * Runs at SCHED_FIFO Priority 50:
 *   - Spawns & supervises all isolated user-space processes via posix_spawn():
 *       * aegis_sensor_rm lidar (/dev/aegis/lidar)
 *       * aegis_sensor_rm radar (/dev/aegis/radar)
 *       * aegis_sensor_rm imu   (/dev/aegis/imu)
 *       * aegis_adas_ai         (AI perception & risk fusion)
 *       * aegis_brake_arbiter   (SCHED_FIFO prio 60 brake simulation)
 *   - Uses a QNX native kernel timer (timer_create + SIGEV_PULSE_INIT) delivering
 *     AEGIS_PULSE_WATCHDOG every 25ms to poll for exited children
 *   - Times detection through spawn return using ClockCycles()
 *   - Exposes live health & recovery stats over native IPC (AEGIS_CH_GUARDIAN)
 */

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <spawn.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>

#include "aegis_ipc.h"

extern char **environ;

static volatile sig_atomic_t g_running = 1;
static char g_bin_dir[256] = "/tmp/aegis";
static atomic_int g_stress_active = 0;

static void handle_sigterm(int sig) {
    (void)sig;
    g_running = 0;
}

static void *cpu_stress_thread(void *arg) {
    (void)arg;
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = 5;
    pthread_setschedparam(pthread_self(), SCHED_RR, &sp);

    volatile double acc = 1.0;
    uint64_t end = ClockCycles() + 5 * SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    while (ClockCycles() < end && g_running) {
        for (int j = 0; j < 400000; j++) {
            acc = acc * 1.0000001 + 0.0000003;
        }
    }
    (void)acc;
    g_stress_active = 0;
    return NULL;
}

static pid_t spawn_service(aegis_service_id_t id) {
    char bin_path[384];
    char *argv[4] = { NULL, NULL, NULL, NULL };

    switch (id) {
        case AEGIS_SVC_LIDAR:
            snprintf(bin_path, sizeof(bin_path), "%s/aegis_sensor_rm", g_bin_dir);
            argv[0] = bin_path; argv[1] = "lidar";
            break;
        case AEGIS_SVC_RADAR:
            snprintf(bin_path, sizeof(bin_path), "%s/aegis_sensor_rm", g_bin_dir);
            argv[0] = bin_path; argv[1] = "radar";
            break;
        case AEGIS_SVC_IMU:
            snprintf(bin_path, sizeof(bin_path), "%s/aegis_sensor_rm", g_bin_dir);
            argv[0] = bin_path; argv[1] = "imu";
            break;
        case AEGIS_SVC_ADAS:
            snprintf(bin_path, sizeof(bin_path), "%s/aegis_adas_ai", g_bin_dir);
            argv[0] = bin_path;
            break;
        case AEGIS_SVC_BRAKE:
            snprintf(bin_path, sizeof(bin_path), "%s/aegis_brake_arbiter", g_bin_dir);
            argv[0] = bin_path;
            break;
        default:
            return -1;
    }

    pid_t pid = -1;
    int rc = posix_spawn(&pid, bin_path, NULL, NULL, argv, environ);
    if (rc != 0) {
        fprintf(stderr, "[aegis_guardian] posix_spawn(%s) failed: %s\n", bin_path, strerror(rc));
        return -1;
    }
    return pid;
}

int main(int argc, char **argv) {
    if (argc >= 2) {
        strncpy(g_bin_dir, argv[1], sizeof(g_bin_dir) - 1);
    }

    signal(SIGTERM, handle_sigterm);
    signal(SIGINT, handle_sigterm);

    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = AEGIS_PRIO_GUARDIAN;
    if (sched_setscheduler(0, SCHED_FIFO, &sp) == -1) {
        perror("guardian scheduling");
        return EXIT_FAILURE;
    }

    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    uint64_t start_cyc = ClockCycles();

    name_attach_t *attach = name_attach(NULL, AEGIS_CH_GUARDIAN, 0);
    if (!attach) {
        perror("name_attach(aegis/guardian)");
        return EXIT_FAILURE;
    }

    /* Self-connect for QNX kernel timer pulses */
    int self_coid = ConnectAttach(0, 0, attach->chid, _NTO_SIDE_CHANNEL, 0);
    struct sigevent sev;
    SIGEV_PULSE_INIT(&sev, self_coid, AEGIS_PRIO_GUARDIAN, AEGIS_PULSE_WATCHDOG, 0);

    timer_t wd_timer;
    struct itimerspec its;
    its.it_value.tv_sec = 0;
    its.it_value.tv_nsec = 25000000;    /* 25 ms watchdog poll */
    its.it_interval.tv_sec = 0;
    its.it_interval.tv_nsec = 25000000; /* 25 ms interval */
    if (self_coid < 0 || timer_create(CLOCK_MONOTONIC, &sev, &wd_timer) < 0 ||
        timer_settime(wd_timer, 0, &its, NULL) < 0) {
        perror("guardian watchdog");
        return EXIT_FAILURE;
    }

    aegis_guardian_snapshot_t gsnap;
    memset(&gsnap, 0, sizeof(gsnap));
    gsnap.guardian_pid = getpid();
    gsnap.guardian_prio = AEGIS_PRIO_GUARDIAN;

    const char *names[AEGIS_SVC_COUNT] = { "lidar_rm", "radar_rm", "imu_rm", "adas_ai", "brake_arbiter" };
    const char *devs[AEGIS_SVC_COUNT]  = { AEGIS_DEV_LIDAR, AEGIS_DEV_RADAR, AEGIS_DEV_IMU, "aegis_adas_ai", "/dev/name/local/aegis/brake_arbiter" };
    const int prios[AEGIS_SVC_COUNT]   = { AEGIS_PRIO_SENSOR_RM, AEGIS_PRIO_SENSOR_RM, AEGIS_PRIO_SENSOR_RM, AEGIS_PRIO_ADAS_AI, AEGIS_PRIO_BRAKE_ARBITER };

    /* Spawn Brake Arbiter first, then sensor resource managers, then ADAS AI */
    int order[AEGIS_SVC_COUNT] = { AEGIS_SVC_BRAKE, AEGIS_SVC_LIDAR, AEGIS_SVC_RADAR, AEGIS_SVC_IMU, AEGIS_SVC_ADAS };
    for (int k = 0; k < AEGIS_SVC_COUNT; k++) {
        int i = order[k];
        strncpy(gsnap.procs[i].name, names[i], sizeof(gsnap.procs[i].name) - 1);
        strncpy(gsnap.procs[i].device_path, devs[i], sizeof(gsnap.procs[i].device_path) - 1);
        gsnap.procs[i].prio = prios[i];
        gsnap.procs[i].pid = spawn_service((aegis_service_id_t)i);
        gsnap.procs[i].alive = (gsnap.procs[i].pid > 0) ? 1 : 0;
        gsnap.procs[i].last_heartbeat_ms = 0;
        usleep(40000);
    }

    printf("[aegis_guardian] Supervising %d QNX isolated services (pid=%d, prio=%d)\n",
           AEGIS_SVC_COUNT, getpid(), AEGIS_PRIO_GUARDIAN);
    fflush(stdout);

    union {
        struct _pulse pulse;
        aegis_state_query_t query;
        aegis_ctrl_msg_t ctrl;
        uint16_t type;
    } msg;

    while (g_running) {
        int rcvid = MsgReceive(attach->chid, &msg, sizeof(msg), NULL);
        if (rcvid == -1) {
            if (errno == EINTR) continue;
            break;
        }

        uint64_t now_cyc = ClockCycles();
        uint64_t now_ms = (uint64_t)(((double)(now_cyc - start_cyc) * 1000.0) / (double)cps);

        if (rcvid == 0) {
            if (msg.pulse.code == _PULSE_CODE_DISCONNECT) {
                ConnectDetach(msg.pulse.scoid);
            } else if (msg.pulse.code == AEGIS_PULSE_HEARTBEAT) {
                int sid = msg.pulse.value.sival_int;
                if (sid >= 0 && sid < AEGIS_SVC_COUNT) {
                    gsnap.procs[sid].last_heartbeat_ms = now_ms;
                    gsnap.procs[sid].alive = 1;
                }
            } else if (msg.pulse.code == AEGIS_PULSE_WATCHDOG) {
                /* Reap any crashed child processes & respawn immediately */
                int status = 0;
                pid_t dead_pid;
                while ((dead_pid = waitpid(-1, &status, WNOHANG)) > 0) {
                    uint64_t detect_cyc = ClockCycles();
                    for (int i = 0; i < AEGIS_SVC_COUNT; i++) {
                        if (gsnap.procs[i].pid == dead_pid) {
                            gsnap.procs[i].alive = 0;
                            gsnap.total_faults_isolated++;

                            printf("[aegis_guardian] FAULT ISOLATED: %s (pid=%d) terminated! Respawning...\n",
                                   gsnap.procs[i].name, dead_pid);
                            fflush(stdout);

                            pid_t new_pid = spawn_service((aegis_service_id_t)i);
                            uint64_t respawn_cyc = ClockCycles();
                            float rec_ms = (float)(((double)(respawn_cyc - detect_cyc) * 1000.0) / (double)cps);

                            gsnap.procs[i].pid = new_pid;
                            if (new_pid <= 0) break;
                            gsnap.procs[i].alive = (new_pid > 0) ? 1 : 0;
                            gsnap.procs[i].restarts++;
                            gsnap.procs[i].last_recovery_ms = rec_ms;
                            gsnap.procs[i].last_heartbeat_ms = now_ms;

                            printf("[aegis_guardian] SPAWNED: %s (new pid=%d) in %.2f ms\n",
                                   gsnap.procs[i].name, new_pid, rec_ms);
                            fflush(stdout);
                            break;
                        }
                    }
                }
            }
            continue;
        }

        if (msg.type == AEGIS_MSG_GUARDIAN_STAT) {
            gsnap.cpu_stress_active = (uint32_t)g_stress_active;
            MsgReply(rcvid, EOK, &gsnap, sizeof(gsnap));
        } else if (msg.type == AEGIS_MSG_CONTROL_CMD) {
            if (msg.ctrl.op == AEGIS_CTRL_STRESS_CPU && !g_stress_active) {
                g_stress_active = 1;
                pthread_t tid;
                if (pthread_create(&tid, NULL, cpu_stress_thread, NULL) == 0) {
                    pthread_detach(tid);
                } else {
                    g_stress_active = 0;
                }
            }
            gsnap.cpu_stress_active = (uint32_t)g_stress_active;
            MsgReply(rcvid, EOK, &gsnap, sizeof(gsnap));
        } else {
            MsgError(rcvid, ENOSYS);
        }
    }

    timer_delete(wd_timer);
    for (int i = 0; i < AEGIS_SVC_COUNT; i++) {
        if (gsnap.procs[i].pid > 0) {
            kill(gsnap.procs[i].pid, SIGTERM);
        }
    }
    ConnectDetach(self_coid);
    name_detach(attach, 0);
    return EXIT_SUCCESS;
}

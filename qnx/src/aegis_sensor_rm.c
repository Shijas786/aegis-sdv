/*
 * aegis_sensor_rm.c — QNX 8.0 Custom Resource Manager for /dev/aegis/{lidar,radar,imu}
 *
 * Demonstrates genuine QNX Neutrino microkernel device driver architecture:
 *   - Runs entirely in user-space with full MMU memory isolation
 *   - Registers /dev/aegis/<sensor> in the QNX pathname namespace via resmgr_attach()
 *   - Handles POSIX read() (human-readable telemetry for `cat /dev/aegis/lidar`)
 *   - Handles binary devctl() (DCMD_AEGIS_GET_FRAME, DCMD_AEGIS_SET_HAZARD, DCMD_AEGIS_GET_STATS)
 *   - Sends asynchronous MsgSendPulse() heartbeats to aegis_guardian
 *   - Can be killed (`kill -9`) mid-drive without affecting the QNX microkernel or brake arbiter
 */

#include <errno.h>
#include <math.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <sys/resmgr.h>
#include <sys/syspage.h>

#include "aegis_ipc.h"

static aegis_service_id_t g_sensor_id = AEGIS_SVC_LIDAR;
static const char *g_dev_path = AEGIS_DEV_LIDAR;
static const char *g_sensor_name = "lidar";

static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
static aegis_sensor_frame_t g_frame;
static aegis_rm_stats_t g_stats;
static uint64_t g_start_cyc = 0;
static uint64_t g_cps = 1000000000ULL;
static volatile sig_atomic_t g_running = 1;

static float g_hazard_dist = 82.0f;
static uint32_t g_hazard_active = 0;
static float g_target_speed = 110.0f;

static void handle_sigterm(int sig) {
    (void)sig;
    g_running = 0;
}

static void *sensor_sim_thread(void *arg) {
    (void)arg;
    int guardian_coid = -1;
    uint32_t tick = 0;

    while (g_running) {
        if (guardian_coid < 0) {
            guardian_coid = name_open(AEGIS_CH_GUARDIAN, 0);
        }

        uint64_t now = ClockCycles();
        float t = (float)((double)(now - g_start_cyc) / (double)g_cps);

        pthread_mutex_lock(&g_lock);
        g_frame.sensor_id = (uint32_t)g_sensor_id;
        g_frame.seq++;
        g_frame.timestamp_cyc = now;
        g_frame.pid = getpid();
        g_frame.vehicle_speed_kph = g_target_speed;
        g_frame.hazard_active = g_hazard_active;

        if (g_hazard_active) {
            /* Closing obstacle scenario */
            float closing_mps = (g_target_speed / 3.6f) * 0.85f;
            g_hazard_dist -= closing_mps * 0.02f; /* 50 Hz update */
            if (g_hazard_dist < 2.2f) {
                g_hazard_dist = 2.2f;
            }
            g_frame.obstacle_dist_m = g_hazard_dist;
            g_frame.rel_velocity_mps = closing_mps;
            g_frame.confidence = (g_sensor_id == AEGIS_SVC_LIDAR) ? 0.98f :
                                 (g_sensor_id == AEGIS_SVC_RADAR) ? 0.95f : 0.99f;
        } else {
            /* Nominal highway cruising with realistic micro-variation */
            float wave = 6.0f * sinf(t * 0.6f + (float)g_sensor_id * 0.7f);
            g_frame.obstacle_dist_m = 88.0f + wave;
            g_frame.rel_velocity_mps = 0.8f * cosf(t * 0.9f);
            g_frame.confidence = 0.99f;
        }
        g_frame.yaw_rate_dps = 0.35f * sinf(t * 1.4f);
        g_stats.uptime_us = (uint64_t)(((double)(now - g_start_cyc) * 1e6) / (double)g_cps);
        pthread_mutex_unlock(&g_lock);

        /* Send non-blocking QNX Pulse heartbeat to Guardian every 100ms */
        if (guardian_coid >= 0 && (tick % 5 == 0)) {
            if (MsgSendPulse(guardian_coid, AEGIS_PRIO_SENSOR_RM,
                             AEGIS_PULSE_HEARTBEAT, (int)g_sensor_id) == -1) {
                name_close(guardian_coid);
                guardian_coid = -1;
            }
        }

        tick++;
        usleep(20000); /* 50 Hz sensor frame rate */
    }

    if (guardian_coid >= 0) {
        name_close(guardian_coid);
    }
    return NULL;
}

static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *raw_ocb) {
    iofunc_ocb_t *ocb = (iofunc_ocb_t *)raw_ocb;
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) {
        return status;
    }

    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    if (ocb->offset > 0) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return EOK;
    }

    char buf[384];
    pthread_mutex_lock(&g_lock);
    g_stats.total_reads++;
    int n = snprintf(
        buf, sizeof(buf),
        "{\"sensor\":\"%s\",\"pid\":%d,\"seq\":%u,\"dist_m\":%.2f,"
        "\"rel_mps\":%.2f,\"speed_kph\":%.1f,\"yaw_dps\":%.2f,"
        "\"conf\":%.2f,\"hazard\":%u,\"cycles\":%llu}\n",
        g_sensor_name, g_frame.pid, g_frame.seq, g_frame.obstacle_dist_m,
        g_frame.rel_velocity_mps, g_frame.vehicle_speed_kph,
        g_frame.yaw_rate_dps, g_frame.confidence, g_frame.hazard_active,
        (unsigned long long)g_frame.timestamp_cyc);
    pthread_mutex_unlock(&g_lock);

    if (n < 0) {
        return EIO;
    }
    size_t to_send = (size_t)n;
    if (to_send > msg->i.nbytes) {
        to_send = msg->i.nbytes;
    }

    MsgReply(ctp->rcvid, (int)to_send, buf, to_send);
    ocb->offset += (off_t)to_send;
    return _RESMGR_NOREPLY;
}

static int io_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *raw_ocb) {
    iofunc_ocb_t *ocb = (iofunc_ocb_t *)raw_ocb;
    int status = iofunc_devctl_default(ctp, msg, ocb);
    if (status != _RESMGR_DEFAULT) {
        return status;
    }

    void *rx_data = _DEVCTL_DATA(msg->i);
    int nbytes = 0;

    pthread_mutex_lock(&g_lock);
    g_stats.total_devctls++;

    switch (msg->i.dcmd) {
        case DCMD_AEGIS_GET_FRAME:
            memcpy(rx_data, &g_frame, sizeof(aegis_sensor_frame_t));
            nbytes = (int)sizeof(aegis_sensor_frame_t);
            break;

        case DCMD_AEGIS_SET_HAZARD: {
            aegis_hazard_cfg_t *cfg = (aegis_hazard_cfg_t *)rx_data;
            g_hazard_active = cfg->hazard_active;
            if (cfg->obstacle_dist_m > 0.0f) {
                g_hazard_dist = cfg->obstacle_dist_m;
            }
            if (cfg->target_speed_kph > 0.0f) {
                g_target_speed = cfg->target_speed_kph;
            }
            nbytes = 0;
            break;
        }

        case DCMD_AEGIS_GET_STATS:
            memcpy(rx_data, &g_stats, sizeof(aegis_rm_stats_t));
            nbytes = (int)sizeof(aegis_rm_stats_t);
            break;

        default:
            pthread_mutex_unlock(&g_lock);
            return ENOSYS;
    }
    pthread_mutex_unlock(&g_lock);

    memset(&msg->o, 0, sizeof(msg->o));
    msg->o.nbytes = nbytes;
    return _RESMGR_PTR(ctp, &msg->o, sizeof(msg->o) + (size_t)nbytes);
}

int main(int argc, char **argv) {
    if (argc >= 2) {
        if (strcmp(argv[1], "lidar") == 0) {
            g_sensor_id = AEGIS_SVC_LIDAR;
            g_dev_path = AEGIS_DEV_LIDAR;
            g_sensor_name = "lidar";
        } else if (strcmp(argv[1], "radar") == 0) {
            g_sensor_id = AEGIS_SVC_RADAR;
            g_dev_path = AEGIS_DEV_RADAR;
            g_sensor_name = "radar";
        } else if (strcmp(argv[1], "imu") == 0) {
            g_sensor_id = AEGIS_SVC_IMU;
            g_dev_path = AEGIS_DEV_IMU;
            g_sensor_name = "imu";
        }
    }

    signal(SIGTERM, handle_sigterm);
    signal(SIGINT, handle_sigterm);

    /* Elevate to QNX real-time SCHED_FIFO priority */
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = AEGIS_PRIO_SENSOR_RM;
    sched_setscheduler(0, SCHED_FIFO, &sp);

    g_cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    g_start_cyc = ClockCycles();
    g_stats.pid = getpid();
    g_stats.priority = AEGIS_PRIO_SENSOR_RM;

    dispatch_t *dpp = dispatch_create();
    if (!dpp) {
        perror("dispatch_create");
        return EXIT_FAILURE;
    }

    resmgr_attr_t resmgr_attr;
    memset(&resmgr_attr, 0, sizeof(resmgr_attr));
    resmgr_attr.nparts_max = 1;
    resmgr_attr.msg_max_size = 2048;

    static resmgr_connect_funcs_t connect_funcs;
    static resmgr_io_funcs_t io_funcs;
    static iofunc_attr_t attr;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read;
    io_funcs.devctl = io_devctl;

    iofunc_attr_init(&attr, S_IFCHR | 0666, NULL, NULL);

    int id = resmgr_attach(dpp, &resmgr_attr, g_dev_path,
                           _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr);
    if (id == -1) {
        perror("resmgr_attach");
        return EXIT_FAILURE;
    }

    pthread_t sim_tid;
    if (pthread_create(&sim_tid, NULL, sensor_sim_thread, NULL) != 0) {
        perror("pthread_create");
        return EXIT_FAILURE;
    }

    printf("[aegis_sensor_rm] Mounted %s (pid=%d, SCHED_FIFO prio=%d)\n",
           g_dev_path, getpid(), AEGIS_PRIO_SENSOR_RM);
    fflush(stdout);

    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    while (g_running) {
        ctp = dispatch_block(ctp);
        if (!ctp) {
            break;
        }
        dispatch_handler(ctp);
    }

    resmgr_detach(dpp, id, 0);
    return EXIT_SUCCESS;
}

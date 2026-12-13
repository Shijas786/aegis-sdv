#ifndef AEGIS_IPC_H
#define AEGIS_IPC_H

#include <stdint.h>
#include <sys/iomsg.h>
#include <devctl.h>

/* ============================================================================
 * AegisSDV — QNX 8.0 Native IPC, Resource Manager & Safety Telemetry Protocol
 * ============================================================================ */

/* QNX GNS / name_attach channel names */
#define AEGIS_CH_BRAKE_ARBITER   "aegis/brake_arbiter"
#define AEGIS_CH_GUARDIAN        "aegis/guardian"
#define AEGIS_CH_TELEMETRY       "aegis/telemetry"

/* Custom QNX Resource Manager mount points */
#define AEGIS_DEV_LIDAR          "/dev/aegis/lidar"
#define AEGIS_DEV_RADAR          "/dev/aegis/radar"
#define AEGIS_DEV_IMU            "/dev/aegis/imu"

/* Real-time SCHED_FIFO priority hierarchy (QNX Neutrino 8.0) */
#define AEGIS_PRIO_BRAKE_ARBITER 60   /* Highest: hard real-time AEB actuator */
#define AEGIS_PRIO_GUARDIAN      50   /* High: microkernel watchdog & respawn */
#define AEGIS_PRIO_SENSOR_RM     35   /* Medium-high: /dev/aegis sensor drivers */
#define AEGIS_PRIO_ADAS_AI       15   /* Normal: AI perception & risk fusion */
#define AEGIS_PRIO_TELEMETRY     12   /* Low: cockpit telemetry & bridge */

/* Message types (native QNX MsgSend / MsgReceive / MsgReply) */
#define AEGIS_MSG_SENSOR_FRAME   (_IO_MAX + 10)
#define AEGIS_MSG_ADAS_CMD       (_IO_MAX + 11)
#define AEGIS_MSG_STATE_QUERY    (_IO_MAX + 12)
#define AEGIS_MSG_CONTROL_CMD    (_IO_MAX + 13)
#define AEGIS_MSG_GUARDIAN_STAT  (_IO_MAX + 14)

/* Asynchronous Pulse codes (native QNX MsgSendPulse / SIGEV_PULSE_INIT) */
#define AEGIS_PULSE_HEARTBEAT    (_PULSE_CODE_MINAVAIL + 1)
#define AEGIS_PULSE_WATCHDOG     (_PULSE_CODE_MINAVAIL + 2)
#define AEGIS_PULSE_FAULT_EVENT  (_PULSE_CODE_MINAVAIL + 3)
#define AEGIS_PULSE_EMERGENCY    (_PULSE_CODE_MINAVAIL + 4)

/* Custom devctl() commands for /dev/aegis sensor resource managers */
#define DCMD_AEGIS_GET_FRAME     __DIOF(_DCMD_MISC, 1, aegis_sensor_frame_t)
#define DCMD_AEGIS_SET_HAZARD    __DIOT(_DCMD_MISC, 2, aegis_hazard_cfg_t)
#define DCMD_AEGIS_GET_STATS     __DIOF(_DCMD_MISC, 3, aegis_rm_stats_t)

typedef enum {
    AEGIS_SVC_LIDAR = 0,
    AEGIS_SVC_RADAR = 1,
    AEGIS_SVC_IMU   = 2,
    AEGIS_SVC_ADAS  = 3,
    AEGIS_SVC_BRAKE = 4,
    AEGIS_SVC_COUNT = 5
} aegis_service_id_t;

typedef enum {
    AEGIS_STATE_NOMINAL   = 0,
    AEGIS_STATE_DEGRADED  = 1,
    AEGIS_STATE_AEB       = 2,
    AEGIS_STATE_RECOVERED = 3
} aegis_safety_state_t;

typedef enum {
    AEGIS_CTRL_NONE          = 0,
    AEGIS_CTRL_INJECT_HAZARD = 1,
    AEGIS_CTRL_CLEAR_HAZARD  = 2,
    AEGIS_CTRL_SET_SPEED     = 3,
    AEGIS_CTRL_RESET         = 4,
    AEGIS_CTRL_STRESS_CPU    = 5
} aegis_ctrl_op_t;

typedef struct {
    uint32_t sensor_id;       /* aegis_service_id_t: LIDAR / RADAR / IMU */
    uint32_t seq;             /* monotonic frame sequence number */
    uint64_t timestamp_cyc;   /* QNX ClockCycles() capture stamp */
    float    obstacle_dist_m; /* nearest forward obstacle (meters) */
    float    rel_velocity_mps;/* closing speed (m/s) */
    float    vehicle_speed_kph;/* current ego speed (km/h) */
    float    yaw_rate_dps;    /* IMU yaw rate (deg/s) */
    float    confidence;      /* 0.0 .. 1.0 */
    uint32_t hazard_active;   /* 1 if obstacle/cut-in injected */
    int32_t  pid;             /* resource manager PID */
} aegis_sensor_frame_t;

typedef struct {
    uint32_t hazard_active;
    float    obstacle_dist_m;
    float    target_speed_kph;
} aegis_hazard_cfg_t;

typedef struct {
    uint32_t total_reads;
    uint32_t total_devctls;
    uint64_t uptime_us;
    int32_t  pid;
    int32_t  priority;
} aegis_rm_stats_t;

/* Synchronous IPC message: ADAS AI -> Brake Arbiter */
typedef struct {
    uint16_t type;
    uint16_t flags;
    uint32_t seq;
    uint64_t send_cycles;        /* ClockCycles() right before MsgSend() */
    float    ai_risk_score;      /* 0.0 .. 1.0 neural/fuzzy hazard score */
    float    ai_fault_prob;      /* 0.0 .. 1.0 predicted sensor fault prob */
    float    fused_dist_m;       /* fused obstacle distance */
    float    ttc_sec;            /* Time-To-Collision (seconds) */
    float    requested_brake_pct;/* 0 .. 100% */
    float    vehicle_speed_kph;
    uint32_t active_sensor_mask; /* bit0=lidar, bit1=radar, bit2=imu */
    uint32_t hazard_type;        /* 0=none, 1=pedestrian, 2=cut-in, 3=stopped */
    int32_t  sender_pid;
    int32_t  sender_prio;
} aegis_adas_cmd_msg_t;

/* Synchronous IPC reply: Brake Arbiter -> ADAS AI */
typedef struct {
    uint32_t ack_seq;
    uint64_t arbiter_recv_cycles;
    uint64_t arbiter_reply_cycles;
    float    applied_brake_pct;
    float    vehicle_speed_kph;
    uint32_t safety_state;       /* aegis_safety_state_t */
    int32_t  arbiter_pid;
    int32_t  arbiter_prio;
    int32_t  inherited_prio;     /* observed effective priority */
} aegis_brake_reply_t;

/* Control command message: Telemetry Server -> Brake Arbiter */
typedef struct {
    uint16_t type;
    uint16_t op;                 /* aegis_ctrl_op_t */
    float    value;
    uint32_t flags;
} aegis_ctrl_msg_t;

/* Full real-time safety snapshot queried by Telemetry Server */
typedef struct {
    uint16_t type;
    uint16_t reserved;
} aegis_state_query_t;

typedef struct {
    uint64_t cycles_per_sec;
    uint64_t last_ipc_us;        /* latest MsgSend->MsgReply latency (us * 100) -> use float */
    float    ipc_latency_us;
    float    ipc_p99_us;
    float    ipc_max_us;
    float    ipc_avg_us;
    uint32_t ipc_count;
    float    vehicle_speed_kph;
    float    obstacle_dist_m;
    float    ttc_sec;
    float    applied_brake_pct;
    float    ai_risk_score;
    float    ai_fault_prob;
    uint32_t safety_state;
    uint32_t hazard_active;
    uint32_t active_sensor_mask;
    uint32_t aeb_activations;
    uint32_t priority_inherit_events;
    int32_t  arbiter_pid;
    int32_t  arbiter_prio;
    uint64_t uptime_ms;
} aegis_brake_snapshot_t;

/* Guardian process health entry */
typedef struct {
    char     name[24];
    char     device_path[48];
    int32_t  pid;
    int32_t  prio;
    int32_t  alive;
    uint32_t restarts;
    float    last_recovery_ms;
    uint64_t last_heartbeat_ms;
} aegis_proc_health_t;

typedef struct {
    aegis_proc_health_t procs[AEGIS_SVC_COUNT];
    uint32_t total_faults_isolated;
    uint32_t kernel_panics;      /* ALWAYS 0 on QNX microkernel! */
    int32_t  guardian_pid;
    int32_t  guardian_prio;
    uint32_t cpu_stress_active;
} aegis_guardian_snapshot_t;

#endif /* AEGIS_IPC_H */

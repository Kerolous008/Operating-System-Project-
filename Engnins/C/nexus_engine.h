#ifndef NEXUS_ENGINE_H
#define NEXUS_ENGINE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    CELL_EMPTY = 0,
    CELL_SHELF = 1,
    CELL_STATION = 2
} CellType;

typedef enum {
    STATE_IDLE = 0,
    STATE_TO_SHELF = 1,
    STATE_PICKING = 2,
    STATE_TO_STATION = 3,
    STATE_DELIVERING = 4
} RobotState;

typedef struct {
    int id;
    int pick_x;
    int pick_y;
    int station_x;
    int station_y;
} Order;

typedef struct {
    int id;
    int x;
    int y;
    int target_x;
    int target_y;
    int prop_x;
    int prop_y;
    int wait_ticks;
    int current_order_id;
    RobotState state;
    uint64_t moves;
    uint64_t waits;
    uint64_t completed;
} Robot;

typedef struct {
    int width;
    int height;
    int num_robots;
    int num_orders;
    int max_ticks;
    int num_threads;
    int parallel; /* 0 = sequential, 1 = pthreads */
    uint64_t seed;
    int json_output;
} SimConfig;

typedef struct {
    double elapsed_ms;
    int ticks_executed;
    int completed_orders;
    uint64_t total_moves;
    uint64_t total_waits;
    uint64_t checksum;
} SimResult;

#ifdef __cplusplus
}
#endif

#endif /* NEXUS_ENGINE_H */

#define _POSIX_C_SOURCE 200809L
#include "nexus_engine.h"

#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef struct {
    int x;
    int y;
} Point;

typedef struct {
    int *visited;
    int *queue;
    int *first_dir;
    int stamp;
    int capacity;
} BfsScratch;

typedef struct {
    SimConfig cfg;
    int *grid;
    int *occupied;
    int *next_occupied;
    Robot *robots;
    Order *orders;
    int next_order_idx;
    int completed_orders;
    int current_tick;
    int stop_flag;
    uint64_t total_moves;
    uint64_t total_waits;
    pthread_barrier_t barrier_phase1;
    pthread_barrier_t barrier_phase2;
} SimWorld;

typedef struct {
    int thread_id;
    int start_robot;
    int end_robot;
    SimWorld *world;
    BfsScratch scratch;
} WorkerArg;

static const int DX[4] = {0, 1, 0, -1};
static const int DY[4] = {-1, 0, 1, 0};

static uint64_t next_rand(uint64_t *state) {
    uint64_t z = (*state += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

static int rand_bound(uint64_t *state, int bound) {
    return (int)(next_rand(state) % (uint64_t)bound);
}

static double monotonic_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1000000.0;
}

static void init_scratch(BfsScratch *s, int grid_size) {
    s->visited = (int *)calloc((size_t)grid_size, sizeof(int));
    s->queue = (int *)malloc((size_t)grid_size * sizeof(int));
    s->first_dir = (int *)malloc((size_t)grid_size * sizeof(int));
    s->stamp = 1;
    s->capacity = grid_size;
}

static void free_scratch(BfsScratch *s) {
    free(s->visited);
    free(s->queue);
    free(s->first_dir);
}

static int bfs_next_step(
    const SimWorld *w,
    BfsScratch *s,
    int sx, int sy,
    int tx, int ty,
    int ignore_occupied,
    int *out_nx, int *out_ny
) {
    if (sx == tx && sy == ty) {
        *out_nx = sx;
        *out_ny = sy;
        return 1;
    }

    int width = w->cfg.width;
    int height = w->cfg.height;
    int start_idx = sy * width + sx;
    int target_idx = ty * width + tx;

    s->stamp++;
    if (s->stamp == 0) {
        memset(s->visited, 0, (size_t)s->capacity * sizeof(int));
        s->stamp = 1;
    }
    int stamp = s->stamp;

    int head = 0;
    int tail = 0;
    s->visited[start_idx] = stamp;
    s->first_dir[start_idx] = -1;
    s->queue[tail++] = start_idx;

    while (head < tail) {
        int cur = s->queue[head++];
        int cx = cur % width;
        int cy = cur / width;

        for (int d = 0; d < 4; d++) {
            int nx = cx + DX[d];
            int ny = cy + DY[d];
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
                continue;
            }
            int nidx = ny * width + nx;
            if (s->visited[nidx] == stamp) {
                continue;
            }
            if (w->grid[nidx] == CELL_SHELF) {
                continue;
            }
            if (!ignore_occupied && nidx != target_idx && w->occupied[nidx] != -1) {
                continue;
            }

            s->visited[nidx] = stamp;
            int fdir = (s->first_dir[cur] == -1) ? d : s->first_dir[cur];
            s->first_dir[nidx] = fdir;

            if (nidx == target_idx) {
                *out_nx = sx + DX[fdir];
                *out_ny = sy + DY[fdir];
                return 1;
            }
            s->queue[tail++] = nidx;
        }
    }
    return 0;
}

static void plan_robot_range(SimWorld *w, BfsScratch *s, int start_r, int end_r) {
    for (int i = start_r; i < end_r; i++) {
        Robot *r = &w->robots[i];
        if (r->state == STATE_TO_SHELF || r->state == STATE_TO_STATION) {
            if (r->x == r->target_x && r->y == r->target_y) {
                r->prop_x = r->x;
                r->prop_y = r->y;
            } else {
                int nx = r->x;
                int ny = r->y;
                if (!bfs_next_step(w, s, r->x, r->y, r->target_x, r->target_y, 0, &nx, &ny)) {
                    bfs_next_step(w, s, r->x, r->y, r->target_x, r->target_y, 1, &nx, &ny);
                }
                r->prop_x = nx;
                r->prop_y = ny;
            }
        } else {
            r->prop_x = r->x;
            r->prop_y = r->y;
        }
    }
}

static void commit_tick(SimWorld *w) {
    int width = w->cfg.width;
    int grid_size = width * w->cfg.height;

    for (int i = 0; i < grid_size; i++) {
        w->next_occupied[i] = -1;
    }

    for (int i = 0; i < w->cfg.num_robots; i++) {
        Robot *r = &w->robots[i];
        int cur_idx = r->y * width + r->x;
        int prop_idx = r->prop_y * width + r->prop_x;

        if (r->prop_x == r->x && r->prop_y == r->y) {
            w->next_occupied[cur_idx] = i;
        } else {
            if (w->occupied[prop_idx] == -1 && w->next_occupied[prop_idx] == -1) {
                r->x = r->prop_x;
                r->y = r->prop_y;
                r->moves++;
                w->total_moves++;
                w->next_occupied[prop_idx] = i;
            } else {
                r->waits++;
                w->total_waits++;
                w->next_occupied[cur_idx] = i;
            }
        }
    }

    for (int i = 0; i < w->cfg.num_robots; i++) {
        Robot *r = &w->robots[i];
        switch (r->state) {
            case STATE_TO_SHELF:
                if (r->x == r->target_x && r->y == r->target_y) {
                    r->state = STATE_PICKING;
                    r->wait_ticks = 2;
                }
                break;
            case STATE_PICKING:
                if (r->wait_ticks > 0) {
                    r->wait_ticks--;
                }
                if (r->wait_ticks == 0) {
                    const Order *ord = &w->orders[r->current_order_id];
                    r->target_x = ord->station_x;
                    r->target_y = ord->station_y;
                    r->state = STATE_TO_STATION;
                }
                break;
            case STATE_TO_STATION:
                if (r->x == r->target_x && r->y == r->target_y) {
                    r->state = STATE_DELIVERING;
                    r->wait_ticks = 2;
                }
                break;
            case STATE_DELIVERING:
                if (r->wait_ticks > 0) {
                    r->wait_ticks--;
                }
                if (r->wait_ticks == 0) {
                    r->completed++;
                    w->completed_orders++;
                    r->current_order_id = -1;
                    r->state = STATE_IDLE;
                }
                break;
            case STATE_IDLE:
                break;
        }

        if (r->state == STATE_IDLE && w->next_order_idx < w->cfg.num_orders) {
            int oid = w->next_order_idx++;
            const Order *ord = &w->orders[oid];
            r->current_order_id = oid;
            r->target_x = ord->pick_x;
            r->target_y = ord->pick_y;
            r->state = STATE_TO_SHELF;
        }
    }

    int *tmp = w->occupied;
    w->occupied = w->next_occupied;
    w->next_occupied = tmp;

    w->current_tick++;
    if (w->completed_orders >= w->cfg.num_orders || w->current_tick >= w->cfg.max_ticks) {
        w->stop_flag = 1;
    }
}

static void *worker_main(void *arg) {
    WorkerArg *wa = (WorkerArg *)arg;
    SimWorld *w = wa->world;

    while (1) {
        plan_robot_range(w, &wa->scratch, wa->start_robot, wa->end_robot);
        pthread_barrier_wait(&w->barrier_phase1);

        if (wa->thread_id == 0) {
            commit_tick(w);
        }
        pthread_barrier_wait(&w->barrier_phase2);

        if (w->stop_flag) {
            break;
        }
    }
    return NULL;
}

static int build_world(SimWorld *w, const SimConfig *cfg) {
    memset(w, 0, sizeof(*w));
    w->cfg = *cfg;

    int width = cfg->width;
    int height = cfg->height;
    int grid_size = width * height;

    w->grid = (int *)calloc((size_t)grid_size, sizeof(int));
    w->occupied = (int *)malloc((size_t)grid_size * sizeof(int));
    w->next_occupied = (int *)malloc((size_t)grid_size * sizeof(int));
    w->robots = (Robot *)calloc((size_t)cfg->num_robots, sizeof(Robot));
    w->orders = (Order *)calloc((size_t)cfg->num_orders, sizeof(Order));

    if (!w->grid || !w->occupied || !w->next_occupied || !w->robots || !w->orders) {
        return 0;
    }

    for (int i = 0; i < grid_size; i++) {
        w->occupied[i] = -1;
        w->next_occupied[i] = -1;
    }

    /* Packing stations along bottom row */
    Point *stations = (Point *)malloc((size_t)width * sizeof(Point));
    int num_stations = 0;
    for (int x = 2; x < width - 1; x += 4) {
        w->grid[(height - 1) * width + x] = CELL_STATION;
        stations[num_stations++] = (Point){x, height - 1};
    }
    if (num_stations == 0) {
        w->grid[(height - 1) * width + 1] = CELL_STATION;
        stations[num_stations++] = (Point){1, height - 1};
    }

    /* Shelf blocks */
    for (int y = 2; y <= height - 4; y++) {
        if ((y - 2) % 3 != 2) {
            for (int x = 2; x <= width - 3; x++) {
                if ((x - 2) % 4 != 3) {
                    w->grid[y * width + x] = CELL_SHELF;
                }
            }
        }
    }

    /* Collect valid pick points adjacent to shelves and all empty spawn cells */
    Point *pick_points = (Point *)malloc((size_t)grid_size * sizeof(Point));
    int num_picks = 0;
    Point *empty_cells = (Point *)malloc((size_t)grid_size * sizeof(Point));
    int num_empty = 0;

    for (int y = 0; y < height; y++) {
        for (int x = 0; x < width; x++) {
            int idx = y * width + x;
            if (w->grid[idx] == CELL_EMPTY) {
                empty_cells[num_empty++] = (Point){x, y};
            } else if (w->grid[idx] == CELL_SHELF) {
                for (int d = 0; d < 4; d++) {
                    int nx = x + DX[d];
                    int ny = y + DY[d];
                    if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                        if (w->grid[ny * width + nx] == CELL_EMPTY) {
                            pick_points[num_picks++] = (Point){nx, ny};
                            break;
                        }
                    }
                }
            }
        }
    }

    if (num_picks == 0 || num_empty < cfg->num_robots) {
        free(stations);
        free(pick_points);
        free(empty_cells);
        return 0;
    }

    uint64_t rng = cfg->seed;

    /* Deterministic Fisher-Yates shuffle on empty_cells for initial robot positions */
    for (int i = 0; i < cfg->num_robots; i++) {
        int j = i + rand_bound(&rng, num_empty - i);
        Point tmp = empty_cells[i];
        empty_cells[i] = empty_cells[j];
        empty_cells[j] = tmp;

        Robot *r = &w->robots[i];
        r->id = i;
        r->x = empty_cells[i].x;
        r->y = empty_cells[i].y;
        r->prop_x = r->x;
        r->prop_y = r->y;
        r->current_order_id = -1;
        r->state = STATE_IDLE;
        w->occupied[r->y * width + r->x] = i;
    }

    /* Generate deterministic orders */
    for (int i = 0; i < cfg->num_orders; i++) {
        Point p = pick_points[rand_bound(&rng, num_picks)];
        Point st = stations[rand_bound(&rng, num_stations)];
        w->orders[i] = (Order){i, p.x, p.y, st.x, st.y};
    }

    /* Initial order assignment before tick 0 */
    for (int i = 0; i < cfg->num_robots && w->next_order_idx < cfg->num_orders; i++) {
        int oid = w->next_order_idx++;
        Robot *r = &w->robots[i];
        r->current_order_id = oid;
        r->target_x = w->orders[oid].pick_x;
        r->target_y = w->orders[oid].pick_y;
        r->state = STATE_TO_SHELF;
    }

    free(stations);
    free(pick_points);
    free(empty_cells);
    return 1;
}

static void free_world(SimWorld *w) {
    free(w->grid);
    free(w->occupied);
    free(w->next_occupied);
    free(w->robots);
    free(w->orders);
}

static uint64_t compute_checksum(const SimWorld *w) {
    uint64_t h = 14695981039346656037ULL;
    for (int i = 0; i < w->cfg.num_robots; i++) {
        const Robot *r = &w->robots[i];
        h ^= (uint64_t)r->x;       h *= 1099511628211ULL;
        h ^= (uint64_t)r->y;       h *= 1099511628211ULL;
        h ^= (uint64_t)r->state;   h *= 1099511628211ULL;
        h ^= r->moves;             h *= 1099511628211ULL;
        h ^= r->waits;             h *= 1099511628211ULL;
        h ^= r->completed;         h *= 1099511628211ULL;
    }
    return h;
}

static SimResult run_simulation(const SimConfig *cfg) {
    SimWorld w;
    if (!build_world(&w, cfg)) {
        fprintf(stderr, "Error: invalid warehouse configuration (not enough empty cells or shelves).\n");
        exit(1);
    }

    int grid_size = cfg->width * cfg->height;
    double t0 = monotonic_ms();

    if (!cfg->parallel || cfg->num_threads <= 1) {
        BfsScratch scratch;
        init_scratch(&scratch, grid_size);
        while (!w.stop_flag) {
            plan_robot_range(&w, &scratch, 0, cfg->num_robots);
            commit_tick(&w);
        }
        free_scratch(&scratch);
    } else {
        int nthreads = cfg->num_threads;
        if (nthreads > cfg->num_robots) {
            nthreads = cfg->num_robots > 0 ? cfg->num_robots : 1;
        }
        pthread_barrier_init(&w.barrier_phase1, NULL, (unsigned)nthreads);
        pthread_barrier_init(&w.barrier_phase2, NULL, (unsigned)nthreads);

        pthread_t *threads = (pthread_t *)malloc((size_t)nthreads * sizeof(pthread_t));
        WorkerArg *args = (WorkerArg *)malloc((size_t)nthreads * sizeof(WorkerArg));

        int base = cfg->num_robots / nthreads;
        int rem = cfg->num_robots % nthreads;
        int offset = 0;

        for (int t = 0; t < nthreads; t++) {
            int count = base + (t < rem ? 1 : 0);
            args[t].thread_id = t;
            args[t].start_robot = offset;
            args[t].end_robot = offset + count;
            args[t].world = &w;
            init_scratch(&args[t].scratch, grid_size);
            offset += count;
            pthread_create(&threads[t], NULL, worker_main, &args[t]);
        }

        for (int t = 0; t < nthreads; t++) {
            pthread_join(threads[t], NULL);
            free_scratch(&args[t].scratch);
        }

        pthread_barrier_destroy(&w.barrier_phase1);
        pthread_barrier_destroy(&w.barrier_phase2);
        free(threads);
        free(args);
    }

    double t1 = monotonic_ms();

    SimResult res;
    res.elapsed_ms = t1 - t0;
    res.ticks_executed = w.current_tick;
    res.completed_orders = w.completed_orders;
    res.total_moves = w.total_moves;
    res.total_waits = w.total_waits;
    res.checksum = compute_checksum(&w);

    free_world(&w);
    return res;
}

static void print_usage(const char *prog) {
    printf("Usage: %s [options]\n", prog);
    printf("  --mode seq|par        Execution mode (default: seq)\n");
    printf("  --threads N           Number of worker threads for par mode (default: 4)\n");
    printf("  --width W             Warehouse grid width (default: 40)\n");
    printf("  --height H            Warehouse grid height (default: 40)\n");
    printf("  --robots R            Number of robots (default: 200)\n");
    printf("  --orders O            Number of orders (default: 2000)\n");
    printf("  --ticks T             Max simulation ticks (default: 500)\n");
    printf("  --seed S              Deterministic RNG seed (default: 42)\n");
    printf("  --benchmark           Run seq, par(2), and par(4) and report speedup/efficiency\n");
    printf("  --json                Output JSON instead of human-readable text\n");
}

int main(int argc, char **argv) {
    SimConfig cfg = {
        .width = 40,
        .height = 40,
        .num_robots = 200,
        .num_orders = 2000,
        .max_ticks = 500,
        .num_threads = 4,
        .parallel = 0,
        .seed = 42ULL,
        .json_output = 0
    };
    int benchmark = 0;

    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--mode") == 0 && i + 1 < argc) {
            i++;
            cfg.parallel = (strcmp(argv[i], "par") == 0 || strcmp(argv[i], "parallel") == 0) ? 1 : 0;
        } else if (strcmp(argv[i], "--threads") == 0 && i + 1 < argc) {
            cfg.num_threads = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--width") == 0 && i + 1 < argc) {
            cfg.width = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--height") == 0 && i + 1 < argc) {
            cfg.height = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--robots") == 0 && i + 1 < argc) {
            cfg.num_robots = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--orders") == 0 && i + 1 < argc) {
            cfg.num_orders = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--ticks") == 0 && i + 1 < argc) {
            cfg.max_ticks = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--seed") == 0 && i + 1 < argc) {
            cfg.seed = strtoull(argv[++i], NULL, 10);
        } else if (strcmp(argv[i], "--benchmark") == 0) {
            benchmark = 1;
        } else if (strcmp(argv[i], "--json") == 0) {
            cfg.json_output = 1;
        } else if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
            print_usage(argv[0]);
            return 0;
        }
    }

    if (benchmark) {
        SimConfig c_seq = cfg;
        c_seq.parallel = 0;
        c_seq.num_threads = 1;

        SimConfig c_p2 = cfg;
        c_p2.parallel = 1;
        c_p2.num_threads = 2;

        SimConfig c_p4 = cfg;
        c_p4.parallel = 1;
        c_p4.num_threads = 4;

        SimResult r_seq = run_simulation(&c_seq);
        SimResult r_p2 = run_simulation(&c_p2);
        SimResult r_p4 = run_simulation(&c_p4);

        double sp2 = r_seq.elapsed_ms / r_p2.elapsed_ms;
        double ef2 = (sp2 / 2.0) * 100.0;
        double sp4 = r_seq.elapsed_ms / r_p4.elapsed_ms;
        double ef4 = (sp4 / 4.0) * 100.0;
        int match = (r_seq.checksum == r_p2.checksum && r_seq.checksum == r_p4.checksum);

        if (cfg.json_output) {
            printf("{\n"
                   "  \"engine\": \"C (POSIX Pthreads)\",\n"
                   "  \"grid\": \"%dx%d\", \"robots\": %d, \"orders\": %d, \"ticks\": %d, \"seed\": %llu,\n"
                   "  \"checksumMatch\": %s,\n"
                   "  \"runs\": [\n"
                   "    {\"mode\": \"seq\", \"threads\": 1, \"elapsedMs\": %.3f, \"speedup\": 1.000, \"efficiencyPct\": 100.00, \"completedOrders\": %d, \"totalMoves\": %llu, \"totalWaits\": %llu, \"checksum\": \"%016llx\"},\n"
                   "    {\"mode\": \"par\", \"threads\": 2, \"elapsedMs\": %.3f, \"speedup\": %.3f, \"efficiencyPct\": %.2f, \"completedOrders\": %d, \"totalMoves\": %llu, \"totalWaits\": %llu, \"checksum\": \"%016llx\"},\n"
                   "    {\"mode\": \"par\", \"threads\": 4, \"elapsedMs\": %.3f, \"speedup\": %.3f, \"efficiencyPct\": %.2f, \"completedOrders\": %d, \"totalMoves\": %llu, \"totalWaits\": %llu, \"checksum\": \"%016llx\"}\n"
                   "  ]\n"
                   "}\n",
                   cfg.width, cfg.height, cfg.num_robots, cfg.num_orders, r_seq.ticks_executed, (unsigned long long)cfg.seed,
                   match ? "true" : "false",
                   r_seq.elapsed_ms, r_seq.completed_orders, (unsigned long long)r_seq.total_moves, (unsigned long long)r_seq.total_waits, (unsigned long long)r_seq.checksum,
                   r_p2.elapsed_ms, sp2, ef2, r_p2.completed_orders, (unsigned long long)r_p2.total_moves, (unsigned long long)r_p2.total_waits, (unsigned long long)r_p2.checksum,
                   r_p4.elapsed_ms, sp4, ef4, r_p4.completed_orders, (unsigned long long)r_p4.total_moves, (unsigned long long)r_p4.total_waits, (unsigned long long)r_p4.checksum);
        } else {
            printf("=== NEXUS C Engine Benchmark (POSIX Pthreads) ===\n");
            printf("Grid: %dx%d | Robots: %d | Orders: %d | Ticks: %d | Seed: %llu\n\n",
                   cfg.width, cfg.height, cfg.num_robots, cfg.num_orders, r_seq.ticks_executed, (unsigned long long)cfg.seed);
            printf("%-12s %-8s %-12s %-10s %-12s %-10s %-16s\n",
                   "Mode", "Threads", "Time (ms)", "Speedup", "Efficiency", "Orders", "Checksum");
            printf("%-12s %-8d %-12.3f %-10.3f %6.2f%%      %-10d %016llx\n",
                   "Sequential", 1, r_seq.elapsed_ms, 1.0, 100.0, r_seq.completed_orders, (unsigned long long)r_seq.checksum);
            printf("%-12s %-8d %-12.3f %-10.3f %6.2f%%      %-10d %016llx\n",
                   "Pthreads", 2, r_p2.elapsed_ms, sp2, ef2, r_p2.completed_orders, (unsigned long long)r_p2.checksum);
            printf("%-12s %-8d %-12.3f %-10.3f %6.2f%%      %-10d %016llx\n",
                   "Pthreads", 4, r_p4.elapsed_ms, sp4, ef4, r_p4.completed_orders, (unsigned long long)r_p4.checksum);
            printf("\nCorrectness Check (Checksums Match): %s\n", match ? "PASS" : "FAIL");
        }
    } else {
        SimResult res = run_simulation(&cfg);
        if (cfg.json_output) {
            printf("{\"engine\":\"C\",\"mode\":\"%s\",\"threads\":%d,\"elapsedMs\":%.3f,\"ticks\":%d,\"completedOrders\":%d,\"totalMoves\":%llu,\"totalWaits\":%llu,\"checksum\":\"%016llx\"}\n",
                   cfg.parallel ? "par" : "seq",
                   cfg.parallel ? cfg.num_threads : 1,
                   res.elapsed_ms,
                   res.ticks_executed,
                   res.completed_orders,
                   (unsigned long long)res.total_moves,
                   (unsigned long long)res.total_waits,
                   (unsigned long long)res.checksum);
        } else {
            printf("NEXUS C Engine (%s, %d threads): %.3f ms | Ticks: %d | Orders: %d/%d | Moves: %llu | Waits: %llu | Checksum: %016llx\n",
                   cfg.parallel ? "Pthreads" : "Sequential",
                   cfg.parallel ? cfg.num_threads : 1,
                   res.elapsed_ms,
                   res.ticks_executed,
                   res.completed_orders,
                   cfg.num_orders,
                   (unsigned long long)res.total_moves,
                   (unsigned long long)res.total_waits,
                   (unsigned long long)res.checksum);
        }
    }

    return 0;
}

import java.util.Arrays;
import java.util.concurrent.BrokenBarrierException;
import java.util.concurrent.CyclicBarrier;

public class NexusEngine {

    private static final int CELL_EMPTY = 0;
    private static final int CELL_SHELF = 1;
    private static final int CELL_STATION = 2;

    private static final int STATE_IDLE = 0;
    private static final int STATE_TO_SHELF = 1;
    private static final int STATE_PICKING = 2;
    private static final int STATE_TO_STATION = 3;
    private static final int STATE_DELIVERING = 4;

    private static final int[] DX = {0, 1, 0, -1};
    private static final int[] DY = {-1, 0, 1, 0};

    private static final class Point {
        final int x;
        final int y;
        Point(int x, int y) {
            this.x = x;
            this.y = y;
        }
    }

    private static final class Order {
        final int id;
        final int pickX;
        final int pickY;
        final int stationX;
        final int stationY;

        Order(int id, int pickX, int pickY, int stationX, int stationY) {
            this.id = id;
            this.pickX = pickX;
            this.pickY = pickY;
            this.stationX = stationX;
            this.stationY = stationY;
        }
    }

    private static final class Robot {
        int id;
        int x;
        int y;
        int targetX;
        int targetY;
        int propX;
        int propY;
        int waitTicks;
        int currentOrderId = -1;
        int state = STATE_IDLE;
        long moves;
        long waits;
        long completed;
    }

    private static final class SimConfig {
        int width = 40;
        int height = 40;
        int numRobots = 200;
        int numOrders = 2000;
        int maxTicks = 500;
        int numThreads = 4;
        boolean parallel = false;
        long seed = 42L;
        boolean jsonOutput = false;

        SimConfig copy() {
            SimConfig c = new SimConfig();
            c.width = width;
            c.height = height;
            c.numRobots = numRobots;
            c.numOrders = numOrders;
            c.maxTicks = maxTicks;
            c.numThreads = numThreads;
            c.parallel = parallel;
            c.seed = seed;
            c.jsonOutput = jsonOutput;
            return c;
        }
    }

    private static final class SimResult {
        double elapsedMs;
        int ticksExecuted;
        int completedOrders;
        long totalMoves;
        long totalWaits;
        long checksum;
    }

    private static final class BfsScratch {
        final int[] visited;
        final int[] queue;
        final int[] firstDir;
        int stamp = 1;

        BfsScratch(int gridSize) {
            this.visited = new int[gridSize];
            this.queue = new int[gridSize];
            this.firstDir = new int[gridSize];
        }
    }

    private static final class SimWorld {
        final SimConfig cfg;
        final int[] grid;
        int[] occupied;
        int[] nextOccupied;
        final Robot[] robots;
        final Order[] orders;
        int nextOrderIdx = 0;
        int completedOrders = 0;
        int currentTick = 0;
        volatile boolean stopFlag = false;
        long totalMoves = 0;
        long totalWaits = 0;
        CyclicBarrier barrierPhase1;
        CyclicBarrier barrierPhase2;

        SimWorld(SimConfig cfg) {
            this.cfg = cfg;
            int gridSize = cfg.width * cfg.height;
            this.grid = new int[gridSize];
            this.occupied = new int[gridSize];
            this.nextOccupied = new int[gridSize];
            Arrays.fill(this.occupied, -1);
            Arrays.fill(this.nextOccupied, -1);
            this.robots = new Robot[cfg.numRobots];
            this.orders = new Order[cfg.numOrders];
        }
    }

    private static long nextRand(long[] state) {
        long z = (state[0] += 0x9e3779b97f4a7c15L);
        z = (z ^ (z >>> 30)) * 0xbf58476d1ce4e5b9L;
        z = (z ^ (z >>> 27)) * 0x94d049bb133111ebL;
        return z ^ (z >>> 31);
    }

    private static int randBound(long[] state, int bound) {
        return (int) Long.remainderUnsigned(nextRand(state), bound);
    }

    private static boolean bfsNextStep(
        SimWorld w,
        BfsScratch s,
        int sx, int sy,
        int tx, int ty,
        boolean ignoreOccupied,
        int[] outNext
    ) {
        if (sx == tx && sy == ty) {
            outNext[0] = sx;
            outNext[1] = sy;
            return true;
        }

        int width = w.cfg.width;
        int height = w.cfg.height;
        int startIdx = sy * width + sx;
        int targetIdx = ty * width + tx;

        s.stamp++;
        if (s.stamp == 0) {
            Arrays.fill(s.visited, 0);
            s.stamp = 1;
        }
        int stamp = s.stamp;

        int head = 0;
        int tail = 0;
        s.visited[startIdx] = stamp;
        s.firstDir[startIdx] = -1;
        s.queue[tail++] = startIdx;

        while (head < tail) {
            int cur = s.queue[head++];
            int cx = cur % width;
            int cy = cur / width;

            for (int d = 0; d < 4; d++) {
                int nx = cx + DX[d];
                int ny = cy + DY[d];
                if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
                    continue;
                }
                int nidx = ny * width + nx;
                if (s.visited[nidx] == stamp) {
                    continue;
                }
                if (w.grid[nidx] == CELL_SHELF) {
                    continue;
                }
                if (!ignoreOccupied && nidx != targetIdx && w.occupied[nidx] != -1) {
                    continue;
                }

                s.visited[nidx] = stamp;
                int fdir = (s.firstDir[cur] == -1) ? d : s.firstDir[cur];
                s.firstDir[nidx] = fdir;

                if (nidx == targetIdx) {
                    outNext[0] = sx + DX[fdir];
                    outNext[1] = sy + DY[fdir];
                    return true;
                }
                s.queue[tail++] = nidx;
            }
        }
        return false;
    }

    private static void planRobotRange(SimWorld w, BfsScratch s, int startR, int endR) {
        int[] outNext = new int[2];
        for (int i = startR; i < endR; i++) {
            Robot r = w.robots[i];
            if (r.state == STATE_TO_SHELF || r.state == STATE_TO_STATION) {
                if (r.x == r.targetX && r.y == r.targetY) {
                    r.propX = r.x;
                    r.propY = r.y;
                } else {
                    outNext[0] = r.x;
                    outNext[1] = r.y;
                    if (!bfsNextStep(w, s, r.x, r.y, r.targetX, r.targetY, false, outNext)) {
                        bfsNextStep(w, s, r.x, r.y, r.targetX, r.targetY, true, outNext);
                    }
                    r.propX = outNext[0];
                    r.propY = outNext[1];
                }
            } else {
                r.propX = r.x;
                r.propY = r.y;
            }
        }
    }

    private static void commitTick(SimWorld w) {
        int width = w.cfg.width;
        Arrays.fill(w.nextOccupied, -1);

        for (int i = 0; i < w.cfg.numRobots; i++) {
            Robot r = w.robots[i];
            int curIdx = r.y * width + r.x;
            int propIdx = r.propY * width + r.propX;

            if (r.propX == r.x && r.propY == r.y) {
                w.nextOccupied[curIdx] = i;
            } else {
                if (w.occupied[propIdx] == -1 && w.nextOccupied[propIdx] == -1) {
                    r.x = r.propX;
                    r.y = r.propY;
                    r.moves++;
                    w.totalMoves++;
                    w.nextOccupied[propIdx] = i;
                } else {
                    r.waits++;
                    w.totalWaits++;
                    w.nextOccupied[curIdx] = i;
                }
            }
        }

        for (int i = 0; i < w.cfg.numRobots; i++) {
            Robot r = w.robots[i];
            switch (r.state) {
                case STATE_TO_SHELF:
                    if (r.x == r.targetX && r.y == r.targetY) {
                        r.state = STATE_PICKING;
                        r.waitTicks = 2;
                    }
                    break;
                case STATE_PICKING:
                    if (r.waitTicks > 0) {
                        r.waitTicks--;
                    }
                    if (r.waitTicks == 0) {
                        Order ord = w.orders[r.currentOrderId];
                        r.targetX = ord.stationX;
                        r.targetY = ord.stationY;
                        r.state = STATE_TO_STATION;
                    }
                    break;
                case STATE_TO_STATION:
                    if (r.x == r.targetX && r.y == r.targetY) {
                        r.state = STATE_DELIVERING;
                        r.waitTicks = 2;
                    }
                    break;
                case STATE_DELIVERING:
                    if (r.waitTicks > 0) {
                        r.waitTicks--;
                    }
                    if (r.waitTicks == 0) {
                        r.completed++;
                        w.completedOrders++;
                        r.currentOrderId = -1;
                        r.state = STATE_IDLE;
                    }
                    break;
                case STATE_IDLE:
                    break;
            }

            if (r.state == STATE_IDLE && w.nextOrderIdx < w.cfg.numOrders) {
                int oid = w.nextOrderIdx++;
                Order ord = w.orders[oid];
                r.currentOrderId = oid;
                r.targetX = ord.pickX;
                r.targetY = ord.pickY;
                r.state = STATE_TO_SHELF;
            }
        }

        int[] tmp = w.occupied;
        w.occupied = w.nextOccupied;
        w.nextOccupied = tmp;

        w.currentTick++;
        if (w.completedOrders >= w.cfg.numOrders || w.currentTick >= w.cfg.maxTicks) {
            w.stopFlag = true;
        }
    }

    private static SimWorld buildWorld(SimConfig cfg) {
        SimWorld w = new SimWorld(cfg);
        int width = cfg.width;
        int height = cfg.height;
        int gridSize = width * height;

        Point[] stations = new Point[width];
        int numStations = 0;
        for (int x = 2; x < width - 1; x += 4) {
            w.grid[(height - 1) * width + x] = CELL_STATION;
            stations[numStations++] = new Point(x, height - 1);
        }
        if (numStations == 0) {
            w.grid[(height - 1) * width + 1] = CELL_STATION;
            stations[numStations++] = new Point(1, height - 1);
        }

        for (int y = 2; y <= height - 4; y++) {
            if ((y - 2) % 3 != 2) {
                for (int x = 2; x <= width - 3; x++) {
                    if ((x - 2) % 4 != 3) {
                        w.grid[y * width + x] = CELL_SHELF;
                    }
                }
            }
        }

        Point[] pickPoints = new Point[gridSize];
        int numPicks = 0;
        Point[] emptyCells = new Point[gridSize];
        int numEmpty = 0;

        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                int idx = y * width + x;
                if (w.grid[idx] == CELL_EMPTY) {
                    emptyCells[numEmpty++] = new Point(x, y);
                } else if (w.grid[idx] == CELL_SHELF) {
                    for (int d = 0; d < 4; d++) {
                        int nx = x + DX[d];
                        int ny = y + DY[d];
                        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                            if (w.grid[ny * width + nx] == CELL_EMPTY) {
                                pickPoints[numPicks++] = new Point(nx, ny);
                                break;
                            }
                        }
                    }
                }
            }
        }

        if (numPicks == 0 || numEmpty < cfg.numRobots) {
            throw new IllegalArgumentException("Invalid warehouse configuration (not enough empty cells or shelves).");
        }

        long[] rng = new long[]{cfg.seed};

        for (int i = 0; i < cfg.numRobots; i++) {
            int j = i + randBound(rng, numEmpty - i);
            Point tmp = emptyCells[i];
            emptyCells[i] = emptyCells[j];
            emptyCells[j] = tmp;

            Robot r = new Robot();
            r.id = i;
            r.x = emptyCells[i].x;
            r.y = emptyCells[i].y;
            r.propX = r.x;
            r.propY = r.y;
            r.currentOrderId = -1;
            r.state = STATE_IDLE;
            w.robots[i] = r;
            w.occupied[r.y * width + r.x] = i;
        }

        for (int i = 0; i < cfg.numOrders; i++) {
            Point p = pickPoints[randBound(rng, numPicks)];
            Point st = stations[randBound(rng, numStations)];
            w.orders[i] = new Order(i, p.x, p.y, st.x, st.y);
        }

        for (int i = 0; i < cfg.numRobots && w.nextOrderIdx < cfg.numOrders; i++) {
            int oid = w.nextOrderIdx++;
            Robot r = w.robots[i];
            r.currentOrderId = oid;
            r.targetX = w.orders[oid].pickX;
            r.targetY = w.orders[oid].pickY;
            r.state = STATE_TO_SHELF;
        }

        return w;
    }

    private static long computeChecksum(SimWorld w) {
        long h = 0xcbf29ce484222325L;
        for (int i = 0; i < w.cfg.numRobots; i++) {
            Robot r = w.robots[i];
            h ^= (long) r.x;       h *= 0x100000001b3L;
            h ^= (long) r.y;       h *= 0x100000001b3L;
            h ^= (long) r.state;   h *= 0x100000001b3L;
            h ^= r.moves;          h *= 0x100000001b3L;
            h ^= r.waits;          h *= 0x100000001b3L;
            h ^= r.completed;      h *= 0x100000001b3L;
        }
        return h;
    }

    private static SimResult runSimulation(SimConfig cfg) {
        SimWorld w = buildWorld(cfg);
        int gridSize = cfg.width * cfg.height;

        long t0 = System.nanoTime();

        if (!cfg.parallel || cfg.numThreads <= 1) {
            BfsScratch scratch = new BfsScratch(gridSize);
            while (!w.stopFlag) {
                planRobotRange(w, scratch, 0, cfg.numRobots);
                commitTick(w);
            }
        } else {
            int nthreads = cfg.numThreads;
            if (nthreads > cfg.numRobots) {
                nthreads = cfg.numRobots > 0 ? cfg.numRobots : 1;
            }
            w.barrierPhase1 = new CyclicBarrier(nthreads);
            w.barrierPhase2 = new CyclicBarrier(nthreads);

            Thread[] threads = new Thread[nthreads];
            int base = cfg.numRobots / nthreads;
            int rem = cfg.numRobots % nthreads;
            int offset = 0;

            for (int t = 0; t < nthreads; t++) {
                final int tid = t;
                final int count = base + (t < rem ? 1 : 0);
                final int startR = offset;
                final int endR = offset + count;
                offset += count;

                threads[t] = new Thread(() -> {
                    BfsScratch scratch = new BfsScratch(gridSize);
                    try {
                        while (true) {
                            planRobotRange(w, scratch, startR, endR);
                            w.barrierPhase1.await();

                            if (tid == 0) {
                                commitTick(w);
                            }
                            w.barrierPhase2.await();

                            if (w.stopFlag) {
                                break;
                            }
                        }
                    } catch (InterruptedException | BrokenBarrierException e) {
                        Thread.currentThread().interrupt();
                    }
                }, "nexus-worker-" + t);
                threads[t].start();
            }

            for (int t = 0; t < nthreads; t++) {
                try {
                    threads[t].join();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        }

        long t1 = System.nanoTime();

        SimResult res = new SimResult();
        res.elapsedMs = (t1 - t0) / 1_000_000.0;
        res.ticksExecuted = w.currentTick;
        res.completedOrders = w.completedOrders;
        res.totalMoves = w.totalMoves;
        res.totalWaits = w.totalWaits;
        res.checksum = computeChecksum(w);
        return res;
    }

    private static String hex64(long v) {
        return String.format("%016x", v);
    }

    private static void printUsage() {
        System.out.println("Usage: java NexusEngine [options]");
        System.out.println("  --mode seq|par        Execution mode (default: seq)");
        System.out.println("  --threads N           Number of worker threads for par mode (default: 4)");
        System.out.println("  --width W             Warehouse grid width (default: 40)");
        System.out.println("  --height H            Warehouse grid height (default: 40)");
        System.out.println("  --robots R            Number of robots (default: 200)");
        System.out.println("  --orders O            Number of orders (default: 2000)");
        System.out.println("  --ticks T             Max simulation ticks (default: 500)");
        System.out.println("  --seed S              Deterministic RNG seed (default: 42)");
        System.out.println("  --benchmark           Run seq, par(2), and par(4) and report speedup/efficiency");
        System.out.println("  --json                Output JSON instead of human-readable text");
    }

    public static void main(String[] args) {
        SimConfig cfg = new SimConfig();
        boolean benchmark = false;

        for (int i = 0; i < args.length; i++) {
            String a = args[i];
            if ("--mode".equals(a) && i + 1 < args.length) {
                String m = args[++i];
                cfg.parallel = "par".equals(m) || "parallel".equals(m);
            } else if ("--threads".equals(a) && i + 1 < args.length) {
                cfg.numThreads = Integer.parseInt(args[++i]);
            } else if ("--width".equals(a) && i + 1 < args.length) {
                cfg.width = Integer.parseInt(args[++i]);
            } else if ("--height".equals(a) && i + 1 < args.length) {
                cfg.height = Integer.parseInt(args[++i]);
            } else if ("--robots".equals(a) && i + 1 < args.length) {
                cfg.numRobots = Integer.parseInt(args[++i]);
            } else if ("--orders".equals(a) && i + 1 < args.length) {
                cfg.numOrders = Integer.parseInt(args[++i]);
            } else if ("--ticks".equals(a) && i + 1 < args.length) {
                cfg.maxTicks = Integer.parseInt(args[++i]);
            } else if ("--seed".equals(a) && i + 1 < args.length) {
                cfg.seed = Long.parseUnsignedLong(args[++i]);
            } else if ("--benchmark".equals(a)) {
                benchmark = true;
            } else if ("--json".equals(a)) {
                cfg.jsonOutput = true;
            } else if ("--help".equals(a) || "-h".equals(a)) {
                printUsage();
                return;
            }
        }

        if (benchmark) {
            SimConfig cSeq = cfg.copy();
            cSeq.parallel = false;
            cSeq.numThreads = 1;

            SimConfig cP2 = cfg.copy();
            cP2.parallel = true;
            cP2.numThreads = 2;

            SimConfig cP4 = cfg.copy();
            cP4.parallel = true;
            cP4.numThreads = 4;

            SimResult rSeq = runSimulation(cSeq);
            SimResult rP2 = runSimulation(cP2);
            SimResult rP4 = runSimulation(cP4);

            double sp2 = rSeq.elapsedMs / rP2.elapsedMs;
            double ef2 = (sp2 / 2.0) * 100.0;
            double sp4 = rSeq.elapsedMs / rP4.elapsedMs;
            double ef4 = (sp4 / 4.0) * 100.0;
            boolean match = (rSeq.checksum == rP2.checksum && rSeq.checksum == rP4.checksum);

            if (cfg.jsonOutput) {
                System.out.printf(
                    "{\n" +
                    "  \"engine\": \"Java (Java Threads)\",\n" +
                    "  \"grid\": \"%dx%d\", \"robots\": %d, \"orders\": %d, \"ticks\": %d, \"seed\": %s,\n" +
                    "  \"checksumMatch\": %s,\n" +
                    "  \"runs\": [\n" +
                    "    {\"mode\": \"seq\", \"threads\": 1, \"elapsedMs\": %.3f, \"speedup\": 1.000, \"efficiencyPct\": 100.00, \"completedOrders\": %d, \"totalMoves\": %d, \"totalWaits\": %d, \"checksum\": \"%s\"},\n" +
                    "    {\"mode\": \"par\", \"threads\": 2, \"elapsedMs\": %.3f, \"speedup\": %.3f, \"efficiencyPct\": %.2f, \"completedOrders\": %d, \"totalMoves\": %d, \"totalWaits\": %d, \"checksum\": \"%s\"},\n" +
                    "    {\"mode\": \"par\", \"threads\": 4, \"elapsedMs\": %.3f, \"speedup\": %.3f, \"efficiencyPct\": %.2f, \"completedOrders\": %d, \"totalMoves\": %d, \"totalWaits\": %d, \"checksum\": \"%s\"}\n" +
                    "  ]\n" +
                    "}\n",
                    cfg.width, cfg.height, cfg.numRobots, cfg.numOrders, rSeq.ticksExecuted, Long.toUnsignedString(cfg.seed),
                    match ? "true" : "false",
                    rSeq.elapsedMs, rSeq.completedOrders, rSeq.totalMoves, rSeq.totalWaits, hex64(rSeq.checksum),
                    rP2.elapsedMs, sp2, ef2, rP2.completedOrders, rP2.totalMoves, rP2.totalWaits, hex64(rP2.checksum),
                    rP4.elapsedMs, sp4, ef4, rP4.completedOrders, rP4.totalMoves, rP4.totalWaits, hex64(rP4.checksum)
                );
            } else {
                System.out.println("=== NEXUS Java Engine Benchmark (Java Threads) ===");
                System.out.printf("Grid: %dx%d | Robots: %d | Orders: %d | Ticks: %d | Seed: %s\n\n",
                    cfg.width, cfg.height, cfg.numRobots, cfg.numOrders, rSeq.ticksExecuted, Long.toUnsignedString(cfg.seed));
                System.out.printf("%-12s %-8s %-12s %-10s %-12s %-10s %-16s\n",
                    "Mode", "Threads", "Time (ms)", "Speedup", "Efficiency", "Orders", "Checksum");
                System.out.printf("%-12s %-8d %-12.3f %-10.3f %6.2f%%      %-10d %s\n",
                    "Sequential", 1, rSeq.elapsedMs, 1.0, 100.0, rSeq.completedOrders, hex64(rSeq.checksum));
                System.out.printf("%-12s %-8d %-12.3f %-10.3f %6.2f%%      %-10d %s\n",
                    "JavaThreads", 2, rP2.elapsedMs, sp2, ef2, rP2.completedOrders, hex64(rP2.checksum));
                System.out.printf("%-12s %-8d %-12.3f %-10.3f %6.2f%%      %-10d %s\n",
                    "JavaThreads", 4, rP4.elapsedMs, sp4, ef4, rP4.completedOrders, hex64(rP4.checksum));
                System.out.printf("\nCorrectness Check (Checksums Match): %s\n", match ? "PASS" : "FAIL");
            }
        } else {
            SimResult res = runSimulation(cfg);
            if (cfg.jsonOutput) {
                System.out.printf(
                    "{\"engine\":\"Java\",\"mode\":\"%s\",\"threads\":%d,\"elapsedMs\":%.3f,\"ticks\":%d,\"completedOrders\":%d,\"totalMoves\":%d,\"totalWaits\":%d,\"checksum\":\"%s\"}\n",
                    cfg.parallel ? "par" : "seq",
                    cfg.parallel ? cfg.numThreads : 1,
                    res.elapsedMs,
                    res.ticksExecuted,
                    res.completedOrders,
                    res.totalMoves,
                    res.totalWaits,
                    hex64(res.checksum)
                );
            } else {
                System.out.printf("NEXUS Java Engine (%s, %d threads): %.3f ms | Ticks: %d | Orders: %d/%d | Moves: %d | Waits: %d | Checksum: %s\n",
                    cfg.parallel ? "JavaThreads" : "Sequential",
                    cfg.parallel ? cfg.numThreads : 1,
                    res.elapsedMs,
                    res.ticksExecuted,
                    res.completedOrders,
                    cfg.numOrders,
                    res.totalMoves,
                    res.totalWaits,
                    hex64(res.checksum));
            }
        }
    }
}

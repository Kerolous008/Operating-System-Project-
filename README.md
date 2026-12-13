# Robo360Way — Integrated Backend (C & Java Engines + Node.js Controller)

This branch (`integration`) combines the **C (POSIX Pthreads)** and **Java (Java Threads)** warehouse simulation engines with the **Node.js HTTP + WebSocket Controller**, ready for frontend integration.

## Folder Structure

- `Engnins/C/` — C simulation engine (`nexus_engine.h`, `nexus_engine.c`) — sequential + POSIX Pthreads
- `Engnins/Java/` — Java simulation engine (`NexusEngine.java`) — sequential + Java Threads
- `src/index.js` — Server entry point & graceful shutdown
- `src/server.js` — HTTP REST API (`/health`, `/status`, `/api/engines`, `/api/run`, `/api/benchmark`) + CORS + WebSocket server
- `src/engineRunner.js` — Safe `child_process.spawn` runner & cross-language benchmark comparator
- `src/controller.js` — `Robo360WayController` (WebSocket roles, routing, emergency stop, watchdog)
- `src/protocol.js` — WebSocket JSON protocol parser & validator
- `src/config.js` — Environment configuration
- `test/` — Unit & integration tests (`node:test`)

## Quick Start (for Frontend Developers)

### 1. Compile the Engines (one-time)

**C Engine (GCC / MinGW-w64):**
```bash
gcc -O3 -Wall -Wextra -pthread -static Engnins/C/nexus_engine.c -o Engnins/C/nexus_engine.exe
# On Linux/macOS:
# gcc -O3 -Wall -Wextra -pthread Engnins/C/nexus_engine.c -o Engnins/C/nexus_engine
```

**Java Engine (JDK 17+):**
```bash
javac Engnins/Java/NexusEngine.java
```

### 2. Install & Run the Controller

```bash
npm install
npm start
```

Server starts on `http://localhost:8080` (and `ws://localhost:8080`) with **CORS enabled** for local frontend development.

### 3. Run Tests

```bash
npm test
```

## REST API (for Frontend)

### `GET /health`
Server health check and uptime.

### `GET /status`
Current WebSocket controller state and connected client counts.

### `GET /api/engines`
Checks whether the compiled C binary and Java `.class` file are available.

### `POST /api/run`
Runs a single simulation on either C or Java.

**Request Body:**
```json
{
  "engine": "c",
  "mode": "par",
  "threads": 4,
  "width": 40,
  "height": 40,
  "robots": 100,
  "orders": 500,
  "ticks": 200,
  "seed": 42
}
```

### `POST /api/benchmark`
Runs the full benchmark (`seq` 1 thread, `par` 2 threads, `par` 4 threads) on C, Java, or both, and returns timings, speedup, efficiency, and cross-language checksum verification.

**Request Body:**
```json
{
  "engines": "both",
  "width": 40,
  "height": 40,
  "robots": 100,
  "orders": 500,
  "ticks": 200,
  "seed": 42
}
```

**Response includes:**
- `results.c.runs[]` — `{ mode, threads, elapsedMs, speedup, efficiencyPct, completedOrders, totalMoves, totalWaits, checksum }`
- `results.java.runs[]` — same structure for Java
- `comparison` — `{ crossLanguageChecksumMatch, cChecksum, javaChecksum, cVsJavaSpeedupByThreads }`

Both `/api/run` and `/api/benchmark` also broadcast their results (`engine_run_result`, `benchmark_result`) to all connected `operator` WebSocket clients.

## WebSocket Protocol (`ws://localhost:8080`)

Connect with optional `?role=operator&id=ui-1` or `?role=robot&id=robo-1`. Existing Robo360Way messages (`register`, `move`, `stop`, `emergency_stop`, `clear_emergency`, `set_mode`, `telemetry`, `keepalive`, `get_state`, `ping`) remain supported.

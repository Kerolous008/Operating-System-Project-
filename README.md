# Robo360Way — Node.js WebSocket Controller

Standalone **Node.js WebSocket Controller** for the **Robo360Way** project. It manages operator and robot WebSocket connections, validates and normalizes 360-degree omnidirectional movement commands, routes live robot telemetry, and enforces safety failsafes (emergency stop, command watchdog timeout, and operator-disconnect stop).

## Project Structure

- `src/index.js` — Entry point and graceful shutdown handling
- `src/server.js` — HTTP (`/health`, `/status`) + `ws` WebSocket server + connection heartbeat
- `src/controller.js` — `Robo360WayController` (client roles, routing, emergency stop, watchdog)
- `src/protocol.js` — JSON envelope parsing, 360° vector calculation (`vx`, `vy`, `omega`), validation
- `src/config.js` — Environment variable configuration
- `test/controller.test.js` — Unit tests using `node:test`

## Setup & Run

Requires Node.js >= 18.

```bash
npm install
npm start
```

Run tests:

```bash
npm test
```

## Configuration

Copy `.env.example` or pass environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Server bind address |
| `PORT` | `8080` | WebSocket & HTTP server port |
| `HEARTBEAT_INTERVAL_MS` | `15000` | WebSocket ping/pong interval |
| `COMMAND_TIMEOUT_MS` | `3000` | Auto-stop watchdog timeout in `manual` mode (`0` disables) |
| `MAX_SPEED` | `100` | Maximum allowed speed/rotation clamp (`1`–`100`) |

## WebSocket Connection & Roles

Connect via WebSocket to `ws://localhost:8080` (optionally pass `?role=operator&id=ui-1` or `?role=robot&id=robo-1`). Clients default to `operator` and can also switch roles after connecting:

```json
{ "type": "register", "role": "robot", "clientId": "robo-1" }
```

## Message Protocol

### Operator Commands

**360° Polar Move** (`0°` = forward, `90°` = right, `180°` = backward, `270°` = left):

```json
{ "type": "move", "angle": 135, "speed": 70, "rotation": 0 }
```

**Named Direction Move** (`forward`, `forward_right`, `right`, `backward_right`, `backward`, `backward_left`, `left`, `forward_left`, `rotate_cw`, `rotate_ccw`, `stop`):

```json
{ "type": "move", "direction": "rotate_cw", "speed": 50 }
```

**Stop / Emergency Stop / Clear Emergency:**

```json
{ "type": "stop" }
```
```json
{ "type": "emergency_stop" }
```
```json
{ "type": "clear_emergency" }
```

**Set Mode** (`idle`, `manual`, `autonomous`, `patrol`):

```json
{ "type": "set_mode", "mode": "autonomous" }
```

**Keepalive / State / Ping:**

```json
{ "type": "keepalive" }
```
```json
{ "type": "get_state" }
```
```json
{ "type": "ping", "timestamp": 1700000000000 }
```

### Robot Telemetry

Sent by `robot` clients and broadcast to all connected `operator` clients:

```json
{ "type": "telemetry", "data": { "battery": 88, "heading": 90, "obstacleCm": 42 } }
```

## HTTP Endpoints

- `GET /health` — Server health & uptime
- `GET /status` — Current Robo360Way controller state and connected client counts

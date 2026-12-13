import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { loadConfig } from './config.js';
import { Robo360WayController } from './controller.js';
import { getEngineStatus, runBenchmark, runEngine } from './engineRunner.js';

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Request body too large.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Request body must be a JSON object.');
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON in request body.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

/**
 * Creates the Robo360Way HTTP + WebSocket server instance without binding the port yet.
 * @param {ReturnType<typeof loadConfig>} [customConfig]
 */
export function createRobo360WayServer(customConfig) {
  const config = customConfig ?? loadConfig();
  const controller = new Robo360WayController({
    maxSpeed: config.maxSpeed,
    commandTimeoutMs: config.commandTimeoutMs,
  });

  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        project: config.projectName,
        uptimeSec: Math.floor(process.uptime()),
        timestamp: Date.now(),
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/status') {
      sendJson(res, 200, controller.getPublicState());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/engines') {
      sendJson(res, 200, {
        project: config.projectName,
        engines: getEngineStatus(config),
        timestamp: Date.now(),
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/run') {
      try {
        const body = await readJsonBody(req);
        const output = await runEngine(body, config);
        controller.broadcastToRole('operator', {
          type: 'engine_run_result',
          ...output,
        });
        sendJson(res, 200, output);
      } catch (err) {
        sendJson(res, err.statusCode || 500, {
          ok: false,
          error: err.message || 'Engine execution failed.',
        });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/benchmark') {
      try {
        const body = await readJsonBody(req);
        const output = await runBenchmark(body, config);
        controller.broadcastToRole('operator', {
          type: 'benchmark_result',
          ...output,
        });
        sendJson(res, 200, output);
      } catch (err) {
        sendJson(res, err.statusCode || 500, {
          ok: false,
          error: err.message || 'Benchmark execution failed.',
        });
      }
      return;
    }

    sendJson(res, 404, {
      error: 'Not Found',
      message:
        'Connect via WebSocket or use GET /health, GET /status, GET /api/engines, POST /api/run, POST /api/benchmark.',
    });
  });

  const wss = new WebSocketServer({ server: httpServer });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const roleParam = url.searchParams.get('role') || undefined;
    const idParam = url.searchParams.get('id') || url.searchParams.get('clientId') || undefined;

    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const client = controller.addClient({
      id: idParam,
      role: roleParam,
      send: (payload) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
        }
      },
    });

    ws.on('message', (data) => {
      controller.handleRawMessage(client.id, data);
    });

    ws.on('close', () => {
      controller.removeClient(client.id);
    });

    ws.on('error', (err) => {
      console.error(`[Robo360Way] WebSocket error (${client.id}):`, err.message);
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, config.heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  async function start() {
    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(config.port, config.host, () => {
        httpServer.off('error', reject);
        resolve();
      });
    });
    const address = httpServer.address();
    return {
      host: typeof address === 'object' && address ? address.address : config.host,
      port: typeof address === 'object' && address ? address.port : config.port,
    };
  }

  async function stop() {
    clearInterval(heartbeatTimer);
    controller.dispose();
    for (const ws of wss.clients) {
      ws.close(1001, 'Server shutting down');
    }
    await new Promise((resolve) => wss.close(resolve));
    if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
  }

  return { config, controller, httpServer, wss, start, stop };
}

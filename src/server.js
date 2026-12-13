import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { loadConfig } from './config.js';
import { Robo360WayController } from './controller.js';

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

  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          project: config.projectName,
          uptimeSec: Math.floor(process.uptime()),
          timestamp: Date.now(),
        })
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(controller.getPublicState()));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: 'Not Found',
        message: 'Connect via WebSocket or query GET /health or GET /status.',
      })
    );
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

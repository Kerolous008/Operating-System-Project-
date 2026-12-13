import { createRobo360WayServer } from './server.js';

const server = createRobo360WayServer();

async function main() {
  const { host, port } = await server.start();
  console.log(`[Robo360Way] Node.js WebSocket Controller listening on ws://${host}:${port}`);
  console.log(`[Robo360Way] Health endpoint: http://${host}:${port}/health`);
}

function registerShutdownSignals() {
  const shutdown = async (signal) => {
    console.log(`[Robo360Way] Received ${signal}, shutting down controller...`);
    try {
      await server.stop();
      process.exit(0);
    } catch (err) {
      console.error('[Robo360Way] Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

registerShutdownSignals();
main().catch((err) => {
  console.error('[Robo360Way] Fatal startup error:', err);
  process.exit(1);
});

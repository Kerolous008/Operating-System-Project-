import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

/**
 * Parses a positive/non-negative integer from environment variables with fallback.
 * @param {string | undefined} raw
 * @param {number} fallback
 * @param {{ min?: number, max?: number }} [bounds]
 * @returns {number}
 */
function parseIntEnv(raw, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

/**
 * Loads runtime configuration for the Robo360Way controller and simulation engine runner.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function loadConfig(env = process.env) {
  const defaultCBin =
    process.platform === 'win32'
      ? path.join(PROJECT_ROOT, 'Engnins', 'C', 'nexus_engine.exe')
      : path.join(PROJECT_ROOT, 'Engnins', 'C', 'nexus_engine');

  return {
    projectName: 'Robo360Way',
    host: env.HOST || '0.0.0.0',
    port: parseIntEnv(env.PORT, 8080, { min: 1, max: 65535 }),
    heartbeatIntervalMs: parseIntEnv(env.HEARTBEAT_INTERVAL_MS, 15000, { min: 1000 }),
    commandTimeoutMs: parseIntEnv(env.COMMAND_TIMEOUT_MS, 3000, { min: 0 }),
    maxSpeed: parseIntEnv(env.MAX_SPEED, 100, { min: 1, max: 100 }),
    logLevel: env.LOG_LEVEL || 'info',
    cEngineBin: env.C_ENGINE_BIN || defaultCBin,
    javaBin: env.JAVA_BIN || 'java',
    javaEngineCp: env.JAVA_ENGINE_CP || path.join(PROJECT_ROOT, 'Engnins', 'Java'),
    engineTimeoutMs: parseIntEnv(env.ENGINE_TIMEOUT_MS, 120000, { min: 1000, max: 600000 }),
  };
}

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const VALID_ENGINES = new Set(['c', 'java']);
const VALID_MODES = new Set(['seq', 'par']);
const VALID_BENCH_TARGETS = new Set(['c', 'java', 'both']);

function parseBoundedInt(value, fallback, min, max, fieldName) {
  if (value === undefined || value === null || value === '') {
    return { value: fallback };
  }
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    return { error: `${fieldName} must be an integer between ${min} and ${max}.` };
  }
  return { value: num };
}

function parseSeed(value, fallback = '42') {
  if (value === undefined || value === null || value === '') {
    return { value: fallback };
  }
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) {
    return { error: 'seed must be a non-negative integer.' };
  }
  return { value: raw };
}

/**
 * Validates and normalizes simulation parameters shared by C and Java engines.
 * @param {Record<string, unknown>} input
 * @param {{ requireEngine?: boolean, allowBoth?: boolean }} [options]
 */
export function sanitizeEngineParams(input = {}, options = {}) {
  const { requireEngine = true, allowBoth = false } = options;
  const errors = [];

  let engine = input.engine ?? input.engines;
  if (engine !== undefined && engine !== null) {
    engine = String(engine).trim().toLowerCase();
  }

  if (allowBoth) {
    engine = engine || 'both';
    if (!VALID_BENCH_TARGETS.has(engine)) {
      errors.push('engines must be one of: "c", "java", "both".');
    }
  } else if (requireEngine) {
    if (!engine || !VALID_ENGINES.has(engine)) {
      errors.push('engine must be "c" or "java".');
    }
  }

  let mode = input.mode !== undefined ? String(input.mode).trim().toLowerCase() : 'seq';
  if (mode === 'parallel') mode = 'par';
  if (mode === 'sequential') mode = 'seq';
  if (!VALID_MODES.has(mode)) {
    errors.push('mode must be "seq" or "par".');
  }

  const defaultThreads = mode === 'par' ? 4 : 1;
  const threads = parseBoundedInt(input.threads, defaultThreads, 1, 64, 'threads');
  const width = parseBoundedInt(input.width, 40, 12, 200, 'width');
  const height = parseBoundedInt(input.height, 40, 12, 200, 'height');
  const robots = parseBoundedInt(input.robots, 100, 1, 2000, 'robots');
  const orders = parseBoundedInt(input.orders, 500, 1, 100000, 'orders');
  const ticks = parseBoundedInt(input.ticks, 200, 1, 10000, 'ticks');
  const seed = parseSeed(input.seed, '42');

  for (const check of [threads, width, height, robots, orders, ticks, seed]) {
    if (check.error) errors.push(check.error);
  }

  if (errors.length > 0) {
    return { ok: false, error: errors.join(' ') };
  }

  return {
    ok: true,
    params: {
      engine,
      mode,
      threads: mode === 'seq' ? 1 : threads.value,
      width: width.value,
      height: height.value,
      robots: robots.value,
      orders: orders.value,
      ticks: ticks.value,
      seed: seed.value,
    },
  };
}

/**
 * Checks whether the compiled C binary and Java class files exist on disk.
 * @param {{ cEngineBin: string, javaBin: string, javaEngineCp: string }} config
 */
export function getEngineStatus(config) {
  const javaClassPath = path.join(config.javaEngineCp, 'NexusEngine.class');
  return {
    c: {
      available: fs.existsSync(config.cEngineBin),
      binaryPath: config.cEngineBin,
    },
    java: {
      available: fs.existsSync(javaClassPath),
      javaBin: config.javaBin,
      classpath: config.javaEngineCp,
      classFile: javaClassPath,
    },
  };
}

function execProcess(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`Engine timed out after ${timeoutMs} ms.`));
        return;
      }
      if (code !== 0) {
        reject(new Error(stderr.trim() || `Engine exited with code ${code}.`));
        return;
      }
      const trimmed = stdout.trim();
      try {
        resolve(JSON.parse(trimmed));
      } catch {
        reject(new Error(`Invalid JSON output from engine: ${trimmed.slice(0, 300)}`));
      }
    });
  });
}

function buildEngineArgs(params, benchmark) {
  const args = [
    '--width', String(params.width),
    '--height', String(params.height),
    '--robots', String(params.robots),
    '--orders', String(params.orders),
    '--ticks', String(params.ticks),
    '--seed', String(params.seed),
    '--json',
  ];

  if (benchmark) {
    args.unshift('--benchmark');
  } else {
    args.unshift('--mode', params.mode, '--threads', String(params.threads));
  }

  return args;
}

/**
 * Runs a single C or Java simulation engine invocation and returns parsed JSON results.
 * @param {Record<string, unknown>} rawInput
 * @param {{ cEngineBin: string, javaBin: string, javaEngineCp: string, engineTimeoutMs: number }} config
 */
export async function runEngine(rawInput, config) {
  const validated = sanitizeEngineParams(rawInput, { requireEngine: true });
  if (!validated.ok) {
    const err = new Error(validated.error);
    err.statusCode = 400;
    throw err;
  }

  const params = validated.params;
  const status = getEngineStatus(config);

  if (params.engine === 'c' && !status.c.available) {
    const err = new Error(`C engine binary not found at ${config.cEngineBin}. Compile Engnins/C/nexus_engine.c first.`);
    err.statusCode = 503;
    throw err;
  }
  if (params.engine === 'java' && !status.java.available) {
    const err = new Error(`Java engine class not found in ${config.javaEngineCp}. Compile Engnins/Java/NexusEngine.java first.`);
    err.statusCode = 503;
    throw err;
  }

  const args = buildEngineArgs(params, false);
  const result =
    params.engine === 'c'
      ? await execProcess(config.cEngineBin, args, config.engineTimeoutMs)
      : await execProcess(config.javaBin, ['-cp', config.javaEngineCp, 'NexusEngine', ...args], config.engineTimeoutMs);

  return {
    ok: true,
    params,
    result,
    timestamp: Date.now(),
  };
}

/**
 * Runs benchmark suite (seq, par-2, par-4) on C, Java, or both engines and compares results.
 * @param {Record<string, unknown>} rawInput
 * @param {{ cEngineBin: string, javaBin: string, javaEngineCp: string, engineTimeoutMs: number }} config
 */
export async function runBenchmark(rawInput, config) {
  const validated = sanitizeEngineParams(rawInput, { allowBoth: true });
  if (!validated.ok) {
    const err = new Error(validated.error);
    err.statusCode = 400;
    throw err;
  }

  const params = validated.params;
  const target = params.engine; // 'c' | 'java' | 'both'
  const status = getEngineStatus(config);

  if ((target === 'c' || target === 'both') && !status.c.available) {
    const err = new Error(`C engine binary not found at ${config.cEngineBin}. Compile Engnins/C/nexus_engine.c first.`);
    err.statusCode = 503;
    throw err;
  }
  if ((target === 'java' || target === 'both') && !status.java.available) {
    const err = new Error(`Java engine class not found in ${config.javaEngineCp}. Compile Engnins/Java/NexusEngine.java first.`);
    err.statusCode = 503;
    throw err;
  }

  const args = buildEngineArgs(params, true);
  const results = {};

  if (target === 'c' || target === 'both') {
    results.c = await execProcess(config.cEngineBin, args, config.engineTimeoutMs);
  }
  if (target === 'java' || target === 'both') {
    results.java = await execProcess(
      config.javaBin,
      ['-cp', config.javaEngineCp, 'NexusEngine', ...args],
      config.engineTimeoutMs
    );
  }

  let comparison = null;
  if (results.c && results.java) {
    const cSeq = results.c.runs?.[0];
    const jSeq = results.java.runs?.[0];
    const crossLanguageChecksumMatch =
      Boolean(results.c.checksumMatch) &&
      Boolean(results.java.checksumMatch) &&
      cSeq?.checksum === jSeq?.checksum;

    const cVsJavaSpeedupByThreads = {};
    for (let i = 0; i < Math.min(results.c.runs.length, results.java.runs.length); i++) {
      const cRun = results.c.runs[i];
      const jRun = results.java.runs[i];
      const ratio = cRun.elapsedMs > 0 ? jRun.elapsedMs / cRun.elapsedMs : 0;
      cVsJavaSpeedupByThreads[String(cRun.threads)] = Number(ratio.toFixed(3));
    }

    comparison = {
      crossLanguageChecksumMatch,
      cChecksum: cSeq?.checksum ?? null,
      javaChecksum: jSeq?.checksum ?? null,
      cVsJavaSpeedupByThreads,
    };
  }

  return {
    ok: true,
    params: {
      engines: target,
      width: params.width,
      height: params.height,
      robots: params.robots,
      orders: params.orders,
      ticks: params.ticks,
      seed: params.seed,
    },
    results,
    comparison,
    timestamp: Date.now(),
  };
}

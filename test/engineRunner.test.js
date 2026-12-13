import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import {
  getEngineStatus,
  runBenchmark,
  runEngine,
  sanitizeEngineParams,
} from '../src/engineRunner.js';

test('sanitizeEngineParams validates and normalizes valid params', () => {
  const res = sanitizeEngineParams({
    engine: 'JAVA',
    mode: 'parallel',
    threads: 4,
    width: 40,
    height: 40,
    robots: 100,
    orders: 500,
    ticks: 200,
    seed: 99,
  });

  assert.equal(res.ok, true);
  assert.deepEqual(res.params, {
    engine: 'java',
    mode: 'par',
    threads: 4,
    width: 40,
    height: 40,
    robots: 100,
    orders: 500,
    ticks: 200,
    seed: '99',
  });
});

test('sanitizeEngineParams forces threads=1 in seq mode and rejects bad inputs', () => {
  const seq = sanitizeEngineParams({ engine: 'c', mode: 'seq', threads: 4 });
  assert.equal(seq.ok, true);
  assert.equal(seq.params.threads, 1);

  assert.equal(sanitizeEngineParams({ engine: 'python' }).ok, false);
  assert.equal(sanitizeEngineParams({ engine: 'c', width: 5 }).ok, false);
  assert.equal(sanitizeEngineParams({ engine: 'c', seed: -1 }).ok, false);
});

test('runEngine and runBenchmark execute both C and Java engines with matching checksums', async () => {
  const config = loadConfig();
  const status = getEngineStatus(config);

  assert.equal(status.c.available, true, 'C engine binary should be compiled for integration test');
  assert.equal(status.java.available, true, 'Java engine class should be compiled for integration test');

  const single = await runEngine(
    { engine: 'c', mode: 'par', threads: 2, width: 30, height: 30, robots: 40, orders: 100, ticks: 80, seed: 42 },
    config
  );
  assert.equal(single.ok, true);
  assert.equal(single.result.engine, 'C');
  assert.equal(single.result.threads, 2);

  const bench = await runBenchmark(
    { engines: 'both', width: 30, height: 30, robots: 40, orders: 100, ticks: 80, seed: 42 },
    config
  );
  assert.equal(bench.ok, true);
  assert.equal(bench.results.c.checksumMatch, true);
  assert.equal(bench.results.java.checksumMatch, true);
  assert.equal(bench.comparison.crossLanguageChecksumMatch, true);
  assert.equal(bench.comparison.cChecksum, bench.comparison.javaChecksum);
});

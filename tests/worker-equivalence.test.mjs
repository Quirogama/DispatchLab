import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { runExperiment } from '../src/main/resources/static/simulation-engine.js';
import { summarizeRun } from '../src/main/resources/static/metrics.js';

const request = {
  seed: 90210,
  durationSeconds: 180,
  courierCount: 6,
  grid: { columns: 15, rows: 6 },
  depots: [{ x: 1, y: 1 }, { x: 13, y: 4 }],
  demandDelay: 34,
  algorithms: ['first_available', 'independent', 'self_selection', 'traffic', 'nearest'],
  stepMilliseconds: 2000
};

test('browser engine and worker script produce exact equivalent summaries', () => {
  const browserStates = runExperiment(request);
  const browserSummaries = browserStates.map(state => summarizeRun(state, state.algorithm));

  const worker = spawnSync(process.execPath, ['scripts/run-simulation.mjs'], {
    cwd: process.cwd(),
    input: JSON.stringify(request),
    encoding: 'utf8'
  });

  assert.equal(worker.status, 0, worker.stderr);
  const workerSummaries = JSON.parse(worker.stdout);

  assert.deepEqual(workerSummaries, browserSummaries);
});

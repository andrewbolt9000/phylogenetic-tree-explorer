import test from 'node:test';
import assert from 'node:assert/strict';
import { GraphImageLoader } from './GraphImageLoader.js';

function fakeClock() {
  const tasks = [];
  let nextId = 1;
  return {
    setTimeoutFn(fn, delay) {
      const id = nextId++;
      tasks.push({ id, fn, delay });
      return id;
    },
    clearTimeoutFn(id) {
      const index = tasks.findIndex(task => task.id === id);
      if (index >= 0) tasks.splice(index, 1);
    },
    runNext() {
      const task = tasks.shift();
      if (!task) return null;
      task.fn();
      return task.delay;
    },
    get pending() {
      return tasks.length;
    },
  };
}

function fakeLog() {
  const warnings = [];
  return { warn: (...args) => warnings.push(args.join(' ')), warnings };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

function harness({ outcomes, maxAttempts = 3, baseDelayMs = 2000 } = {}) {
  const clock = fakeClock();
  const log = fakeLog();
  const fetchCalls = [];
  const applied = [];
  const loader = new GraphImageLoader({
    loadDetail: candidateId => {
      fetchCalls.push(candidateId);
      const outcome = outcomes.shift() ?? 'ok';
      return outcome === 'ok'
        ? Promise.resolve({ candidate_id: candidateId })
        : Promise.reject(new Error('transient'));
    },
    applyDetail: detail => applied.push(detail.candidate_id),
    maxAttempts,
    baseDelayMs,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    log,
  });
  return { loader, clock, log, fetchCalls, applied };
}

test('successful load applies once; repeated visibility changes do not refetch', async () => {
  const { loader, fetchCalls, applied, clock } = harness({ outcomes: ['ok'] });
  loader.requestVisible(['7']);
  loader.requestVisible(['7']);
  await flush();
  loader.requestVisible(['7']);
  await flush();
  assert.deepEqual(fetchCalls, ['7']);
  assert.deepEqual(applied, ['7']);
  assert.equal(clock.pending, 0);
});

test('newly displayed and previously hidden leaves request and apply only once', async () => {
  const { loader, fetchCalls, applied } = harness({ outcomes: ['ok', 'ok'] });

  loader.requestVisible([]);
  loader.requestVisible(['new-leaf']);
  await flush();
  loader.requestVisible([]);
  loader.requestVisible(['new-leaf']);
  await flush();

  assert.deepEqual(fetchCalls, ['new-leaf']);
  assert.deepEqual(applied, ['new-leaf']);
});

test('transient failure retries with backoff and then succeeds', async () => {
  const { loader, clock, log, fetchCalls, applied } = harness({ outcomes: ['fail', 'fail', 'ok'] });
  loader.requestVisible(['7']);
  await flush();
  assert.equal(log.warnings.length, 1);
  assert.match(log.warnings[0], /will retry/);
  assert.equal(clock.runNext(), 2000);
  await flush();
  assert.equal(clock.runNext(), 4000);
  await flush();
  assert.deepEqual(fetchCalls, ['7', '7', '7']);
  assert.deepEqual(applied, ['7']);
  // Intermediate retries stay quiet: only the first failure was logged.
  assert.equal(log.warnings.length, 1);
  assert.equal(clock.pending, 0);
});

test('exhausts the attempt budget, logs a distinct final warning, and never retries again', async () => {
  const { loader, clock, log, fetchCalls } = harness({ outcomes: ['fail', 'fail', 'fail', 'fail'] });
  loader.requestVisible(['7']);
  await flush();
  clock.runNext();
  await flush();
  clock.runNext();
  await flush();
  assert.equal(fetchCalls.length, 3);
  assert.equal(clock.pending, 0);
  assert.equal(log.warnings.length, 2);
  assert.match(log.warnings[0], /will retry/);
  assert.match(log.warnings[1], /failed after 3 attempts; giving up/);
  loader.requestVisible(['7']);
  await flush();
  assert.equal(fetchCalls.length, 3);
});

test('a visibility change while a retry is pending does not create a duplicate request', async () => {
  const { loader, clock, fetchCalls } = harness({ outcomes: ['fail', 'ok'] });
  loader.requestVisible(['7']);
  await flush();
  loader.requestVisible(['7']);
  await flush();
  assert.equal(fetchCalls.length, 1);
  clock.runNext();
  await flush();
  assert.equal(fetchCalls.length, 2);
});

test('a retry for a hidden node defers and resumes on the next visibility change', async () => {
  const { loader, clock, fetchCalls, applied } = harness({ outcomes: ['fail', 'ok'] });
  loader.requestVisible(['7']);
  await flush();
  loader.requestVisible([]); // node collapsed away before the retry fires
  clock.runNext();
  await flush();
  assert.equal(fetchCalls.length, 1);
  loader.requestVisible(['7']);
  await flush();
  assert.deepEqual(fetchCalls, ['7', '7']);
  assert.deepEqual(applied, ['7']);
});

test('markLoaded cancels a scheduled retry after an external success', async () => {
  const { loader, clock, fetchCalls } = harness({ outcomes: ['fail', 'ok'] });
  loader.requestVisible(['7']);
  await flush();
  assert.equal(clock.pending, 1);
  loader.markLoaded('7');
  assert.equal(clock.pending, 0);
  loader.requestVisible(['7']);
  await flush();
  assert.equal(fetchCalls.length, 1);
});

test('dispose cancels pending retries and stops future requests', async () => {
  const { loader, clock, fetchCalls } = harness({ outcomes: ['fail', 'ok'] });
  loader.requestVisible(['7']);
  await flush();
  assert.equal(clock.pending, 1);
  loader.dispose();
  assert.equal(clock.pending, 0);
  loader.requestVisible(['7']);
  await flush();
  assert.equal(fetchCalls.length, 1);
});

test('dispose prevents an in-flight stale association from being applied', async () => {
  let resolve;
  const applied = [];
  const loader = new GraphImageLoader({
    loadDetail: () => new Promise(next => {
      resolve = next;
    }),
    applyDetail: detail => applied.push(detail),
  });
  loader.requestVisible(['leaf-old-view']);
  loader.dispose();
  resolve({ placementId: 'leaf-old-view' });
  await flush();
  assert.deepEqual(applied, []);
});

test('invalidate refreshes a loaded image request and queues through an in-flight request', async () => {
  const outcomes = [];
  let releaseFirst;
  const applied = [];
  const loader = new GraphImageLoader({
    loadDetail: id => {
      outcomes.push(id);
      if (outcomes.length === 1) {
        return new Promise(resolve => { releaseFirst = resolve; });
      }
      return Promise.resolve({ candidate_id: id });
    },
    applyDetail: detail => applied.push(detail.candidate_id),
  });
  loader.requestVisible(['ancestor']);
  loader.invalidate('ancestor');
  releaseFirst({ candidate_id: 'ancestor' });
  await flush();
  await flush();
  assert.deepEqual(outcomes, ['ancestor', 'ancestor']);
  assert.deepEqual(applied, ['ancestor', 'ancestor']);

  loader.invalidate('ancestor');
  await flush();
  assert.equal(outcomes.length, 3);
  assert.equal(applied.length, 3);
});

/**
 * Measurement helpers for the Phase A5 benchmarks. Nothing here is used by the engine or by the tests'
 * assertions about timing: timings are reported, never asserted.
 */

import { performance, PerformanceObserver, constants } from 'node:perf_hooks';
import inspector from 'node:inspector';
import fs from 'node:fs';

export const now = () => performance.now();

/** mean, median, p95, p99, min, max and count of a list of samples (any unit). */
export function summarize(samples) {
  const n = samples.length;
  if (n === 0) return { n: 0, mean: NaN, median: NaN, p95: NaN, p99: NaN, min: NaN, max: NaN };
  const sorted = Float64Array.from(samples).sort();
  const at = (q) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))];
  let sum = 0;
  for (const value of samples) sum += value;
  return { n, mean: sum / n, median: n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2, p95: at(0.95), p99: at(0.99), min: sorted[0], max: sorted[n - 1] };
}

const GC_KIND = new Map([
  [constants.NODE_PERFORMANCE_GC_MAJOR, 'major'],
  [constants.NODE_PERFORMANCE_GC_MINOR, 'minor'],
  [constants.NODE_PERFORMANCE_GC_INCREMENTAL, 'incremental'],
  [constants.NODE_PERFORMANCE_GC_WEAKCB, 'weakcb'],
]);

/** Runs `fn` (synchronously) and reports the garbage collections it caused: count and total pause (ms) by kind. */
export async function observeGc(fn) {
  const entries = [];
  const observer = new PerformanceObserver((list) => entries.push(...list.getEntries()));
  observer.observe({ entryTypes: ['gc'] });
  let result;
  try {
    result = fn();
  } finally {
    // Entries are delivered asynchronously, so let the event loop run before disconnecting.
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    observer.disconnect();
  }
  const gc = { count: 0, totalMs: 0, maxMs: 0, byKind: {} };
  for (const entry of entries) {
    const kind = GC_KIND.get(entry.detail?.kind ?? entry.kind) ?? 'other';
    gc.count += 1;
    gc.totalMs += entry.duration;
    gc.maxMs = Math.max(gc.maxMs, entry.duration);
    gc.byKind[kind] ??= { count: 0, totalMs: 0 };
    gc.byKind[kind].count += 1;
    gc.byKind[kind].totalMs += entry.duration;
  }
  return { result, gc };
}

/**
 * Wraps each `{ name, force, graphChanged }` so its calls are timed. Returns the wrapped list and a `stats`
 * object: per force the time of every call, the time spent in initialize() and in graphChanged().
 */
export function instrumentForces(forces) {
  const stats = {};
  const wrapped = forces.map(({ name, force, graphChanged }) => {
    const record = { calls: [], initializeMs: 0, initializeCalls: 0, graphChangedMs: 0 };
    stats[name] = record;
    const timed = (alpha) => {
      const start = now();
      force(alpha);
      record.calls.push(now() - start);
    };
    timed.initialize = (nodes, random) => {
      const start = now();
      if (typeof force.initialize === 'function') force.initialize(nodes, random);
      record.initializeMs += now() - start;
      record.initializeCalls += 1;
    };
    return {
      name,
      force: timed,
      graphChanged: graphChanged === undefined ? undefined : (graph) => {
        const start = now();
        graphChanged(graph);
        record.graphChangedMs += now() - start;
      },
    };
  });
  return { forces: wrapped, stats };
}

/**
 * Samples the CPU of `fn` with V8's sampling profiler and returns self time (ms) per function, sorted
 * descending. `intervalUs` is the sampling interval.
 */
export function cpuProfile(fn, { intervalUs = 200 } = {}) {
  const session = new inspector.Session();
  session.connect();
  const post = (method, params) => new Promise((resolve, reject) => session.post(method, params, (error, value) => (error ? reject(error) : resolve(value))));
  return (async () => {
    await post('Profiler.enable');
    await post('Profiler.setSamplingInterval', { interval: intervalUs });
    await post('Profiler.start');
    fn();
    const { profile } = await post('Profiler.stop');
    session.disconnect();
    const byId = new Map(profile.nodes.map((node) => [node.id, node]));
    const self = new Map();
    for (let i = 0; i < profile.samples.length; i += 1) {
      const node = byId.get(profile.samples[i]);
      const { functionName, url, lineNumber } = node.callFrame;
      const key = `${functionName || '(anonymous)'}\u0000${url}\u0000${lineNumber}`;
      self.set(key, (self.get(key) ?? 0) + profile.timeDeltas[i] / 1000);
    }
    const total = [...self.values()].reduce((sum, ms) => sum + ms, 0);

    // Inclusive time: each node's self time counts once toward every distinct function on its call stack.
    const selfById = new Map();
    for (let i = 0; i < profile.samples.length; i += 1) {
      selfById.set(profile.samples[i], (selfById.get(profile.samples[i]) ?? 0) + profile.timeDeltas[i] / 1000);
    }
    const inclusive = new Map();
    const stack = [{ id: profile.nodes[0].id, onPath: [] }];
    while (stack.length > 0) {
      const { id, onPath } = stack.pop();
      const node = byId.get(id);
      const { functionName, url, lineNumber } = node.callFrame;
      const key = `${functionName || '(anonymous)'}\u0000${url}\u0000${lineNumber}`;
      const seen = onPath.includes(key);
      const path = seen ? onPath : [...onPath, key];
      const own = selfById.get(id) ?? 0;
      if (own > 0) for (const k of path) inclusive.set(k, (inclusive.get(k) ?? 0) + own);
      for (const child of node.children ?? []) stack.push({ id: child, onPath: path });
    }
    const describe = ([key, ms]) => {
      const [name, url, line] = key.split('\u0000');
      return { name, url: url.replace(/^file:\/\/.*\/(node_modules\/|src\/)/, '$1'), line: Number(line) + 1, ms };
    };
    return {
      totalMs: total,
      inclusive: [...inclusive].map(describe).sort((a, b) => b.ms - a.ms),
      functions: [...self].map(([key, ms]) => {
        const [name, url, line] = key.split('\u0000');
        return { name, url: url.replace(/^file:\/\/.*\/(node_modules\/|src\/)/, '$1'), line: Number(line) + 1, ms };
      }).sort((a, b) => b.ms - a.ms),
    };
  })();
}

const D3_FORCE_FILE = new URL('../../../node_modules/d3-force/dist/d3-force.mjs', import.meta.url);
let d3Markers = null;

/** The top-level functions of the d3-force bundle with their start lines, to attribute its inner functions. */
function d3ForceMarkers() {
  if (d3Markers === null) {
    d3Markers = [];
    const lines = fs.readFileSync(D3_FORCE_FILE, 'utf8').split('\n');
    lines.forEach((text, index) => {
      const match = /^function (\w+)/.exec(text);
      if (match) d3Markers.push({ line: index + 1, name: match[1] });
    });
  }
  return d3Markers;
}

const D3_NAMES = { manyBody: 'D3 forceManyBody', collide: 'D3 forceCollide', link: 'D3 forceLink', simulation: 'D3 other' };

/** Groups profile functions into the cost categories the report uses. */
export function categorize(fn) {
  const { name, url } = fn;
  if (name === '(garbage collector)') return 'garbage collection';
  if (name === '(program)' || name === '(idle)' || name === '(root)') return 'other (runtime)';
  if (url.includes('d3-force/dist')) {
    let owner = null;
    for (const marker of d3ForceMarkers()) if (marker.line <= fn.line) owner = marker.name;
    return D3_NAMES[owner] ?? 'D3 other';
  }
  if (url.includes('d3-quadtree')) return 'D3 quadtree (many-body and collide)';
  if (url.includes('src/motion/benchmark')) return 'benchmark harness';
  if (url.includes('src/motion/')) return `engine: ${url.split('/').pop().replace('.js', '')}`;
  return 'other (runtime)';
}

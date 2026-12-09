#!/usr/bin/env node
/**
 * Phase A5 benchmark runner for the constrained-motion engine.
 *
 *   node --expose-gc src/motion/benchmark/run.mjs [options]
 *
 * Options
 *   --mode    ticks,ops,dynamic,profile,alloc,stability,d3options   comma list (default: ticks,ops,dynamic,profile)
 *   --sizes   189,1001,5001                     node counts (rounded up to odd)
 *   --scenarios force,cartesian,...             default: all seven
 *   --seed    20261208                          tree and engine seed
 *   --out     file.json                         write the full results as JSON
 *   --quick                                     fewer ticks and repetitions (smoke test)
 *
 * For --mode alloc, also pass `--min-semi-space-size=256` to node, so no scavenge runs inside the window.
 * Timings are wall-clock milliseconds from performance.now(); nothing here is asserted by a test.
 */

import os from 'node:os';
import fs from 'node:fs';
import { ConstrainedMotionEngine } from '../constrainedMotionEngine.js';
import { SCENARIOS, createProjection, createScaleForces, createScaleTree, createScenario, softLinksFor } from './scaleGraph.js';
import { createSeededRandom } from '../seededRandom.js';
import { categorize, cpuProfile, instrumentForces, now, observeGc, summarize } from './harness.js';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const quick = args.includes('--quick');
const modes = option('mode', 'ticks,ops,dynamic,profile').split(',');
const sizes = option('sizes', '189,1001,5001').split(',').map(Number);
const scenarioNames = option('scenarios', SCENARIOS.join(',')).split(',');
const seed = Number(option('seed', '20261208'));
const outPath = option('out', null);

/** Ticks to warm up and to measure, per size. Large graphs get fewer ticks to keep runs bounded. */
const plan = (size) => {
  const base = size <= 300 ? { warm: 300, measure: 500 } : size <= 2000 ? { warm: 100, measure: 200 } : { warm: 20, measure: 60 };
  return quick ? { warm: Math.ceil(base.warm / 5), measure: Math.ceil(base.measure / 5) } : base;
};
const reps = (full) => (quick ? Math.max(2, Math.ceil(full / 5)) : full);
const fixed = (value, digits = 3) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : value);
const round = (stats, digits = 3) => Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, key === 'n' ? value : fixed(value, digits)]));

const environment = {
  node: process.version,
  v8: process.versions.v8,
  platform: `${os.type()} ${os.release()} ${os.arch()}`,
  cpu: os.cpus()[0]?.model ?? 'unknown',
  logicalCpus: os.cpus().length,
  memoryGiB: fixed(os.totalmem() / 2 ** 30, 1),
  d3Force: JSON.parse(fs.readFileSync(new URL('../../../node_modules/d3-force/package.json', import.meta.url), 'utf8')).version,
  execArgv: process.execArgv,
  gcExposed: typeof globalThis.gc === 'function',
  seed,
  quick,
};

const collect = () => {
  if (typeof globalThis.gc === 'function') {
    globalThis.gc();
    globalThis.gc();
  }
};

/** A ready engine for a scenario: engine, instrumented force stats, construction and lock setup times. */
function makeEngine(scenario, { alphaTarget = 0.3, instrument = true, applyLocks = true } = {}) {
  const built = scenario.build();
  const instrumented = instrument ? instrumentForces(built.forces) : { forces: built.forces, stats: null };
  const start = now();
  const engine = new ConstrainedMotionEngine({
    nodes: built.nodes, edges: built.edges, forces: instrumented.forces, nodeOwnership: 'caller', seed, alphaTarget,
  });
  const constructMs = now() - start;
  const lockStart = now();
  if (applyLocks) for (const id of built.locks) engine.lockNode(id);
  const lockSetupMs = now() - lockStart;
  return { engine, built, forceStats: instrumented.stats, constructMs, lockSetupMs };
}

const sum = (list) => list.reduce((total, value) => total + value, 0);

function structure(engine) {
  const report = engine.articulationReport();
  const locks = engine.lockReport();
  return {
    nodes: engine.nodes.length,
    edges: engine.edgeReport().length,
    chains: report.chains.length,
    chainLinks: sum(report.chains.map((chain) => chain.edgeIds.length)),
    longestChain: Math.max(0, ...report.chains.map((chain) => chain.edgeIds.length)),
    reversedEdges: report.reversedEdges.length,
    unsupportedPieces: report.problems.length,
    locksActive: locks.active.length,
    locksDormant: locks.dormant.length,
  };
}

// ---- 1. Whole-tick timing -------------------------------------------------------------------------

async function benchTicks(scenario, size) {
  const { warm, measure } = plan(size);
  const made = makeEngine(scenario);
  const { engine, forceStats } = made;
  engine.reheat(1);
  engine.tick(warm);
  for (const record of Object.values(forceStats)) record.calls.length = 0;
  const totals = new Array(measure);
  const { gc } = await observeGc(() => {
    for (let i = 0; i < measure; i += 1) {
      const start = now();
      engine.tick();
      totals[i] = now() - start;
    }
  });
  const forceTotals = new Float64Array(measure);
  const forces = {};
  for (const [name, record] of Object.entries(forceStats)) {
    forces[name] = round(summarize(record.calls));
    for (let i = 0; i < measure; i += 1) forceTotals[i] += record.calls[i] ?? 0;
  }
  const engineMs = totals.map((total, i) => total - forceTotals[i]);
  const residuals = engine.lastResiduals;
  return {
    scenario: scenario.name,
    size,
    structure: structure(engine),
    setup: { constructMs: fixed(made.constructMs), lockSetupMs: fixed(made.lockSetupMs) },
    warmTicks: warm,
    measuredTicks: measure,
    tick: round(summarize(totals)),
    forcesTotal: round(summarize(Array.from(forceTotals))),
    forces,
    engineOverhead: round(summarize(engineMs)),
    gc: { ...gc, totalMs: fixed(gc.totalMs), maxMs: fixed(gc.maxMs), perTick: fixed(gc.count / measure, 3), msPerTick: fixed(gc.totalMs / measure) },
    correctness: {
      maxPositionResidual: residuals.maxPositionResidual,
      maxEdgeLengthResidual: residuals.maxEdgeLengthResidual,
      maxEdgeVelocityResidual: residuals.maxEdgeVelocityResidual,
      withinTolerance: residuals.withinTolerance,
      edgeConflicts: engine.edgeConflicts.length,
    },
  };
}

// ---- 2. Individual operations ---------------------------------------------------------------------

/** Times `op(i)` `count` times, after `prepare(i)` when given (not timed). */
function time(count, op, prepare) {
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    if (prepare) prepare(i);
    const start = now();
    op(i);
    samples.push(now() - start);
  }
  return round(summarize(samples));
}

function benchOps(tree, size) {
  const out = {};
  const make = (name, options) => makeEngine(createScenario(name, tree), { instrument: false, ...options });

  // Diagnostics and per-tick helpers, on the mixed scenario (rings, hard edges and locks present).
  {
    const { engine } = make('mixed');
    engine.reheat(1);
    engine.tick(plan(size).warm);
    const n = reps(size > 2000 ? 15 : 60);
    out.diagnostics = {
      measureResiduals: time(n, () => engine.measureResiduals()),
      isSettled: time(n, () => engine.isSettled()),
      predictedRemainingTravel: time(n, () => engine.predictedRemainingTravel()),
      snapshot: time(n, () => engine.snapshot()),
      edgeReport: time(n, () => engine.edgeReport()),
      articulationReport: time(n, () => engine.articulationReport()),
      freedomSummary: time(reps(size > 2000 ? 5 : 20), () => engine.freedomSummary()),
      lockReport: time(n, () => engine.lockReport()),
      measureOverlaps: time(reps(size > 2000 ? 3 : 10), () => engine.measureOverlaps()),
    };
  }

  // Constraint composition: replace every node's base constraint (radial rescale), and a single node's.
  {
    const { engine, built } = make('radial', { applyLocks: false });
    const nodes = built.nodes;
    const rescale = (factor) => new Map(nodes.slice(1).map((node) => [node.id, { type: 'ring', cx: 0, cy: 0, radius: node.constraint.radius * factor }]));
    let factor = 1;
    out.composition = {
      setBaseConstraintsAllNodes: time(reps(size > 2000 ? 4 : 12), () => engine.setBaseConstraints(rescale(factor)), () => { factor *= 1.001; }),
      setBaseConstraintSingle: time(reps(60), (i) => engine.setBaseConstraint(nodes[1 + (i % 50)].id, { type: 'ring', cx: 0, cy: 0, radius: 100 + i })),
      describeConstraints: time(reps(100), (i) => engine.describeConstraints(nodes[1 + (i % 50)].id)),
    };
  }

  // Locks: individual and batch operations with many locks present, and dormant-lock reactivation.
  {
    const { engine, built } = make('locks');
    const free = built.nodes.map((node) => node.id).filter((id) => !engine.lockStore.hasLock(id) && id !== 't0');
    const count = reps(size > 2000 ? 10 : 30);
    const lockCount = built.locks.length;
    out.locks = {
      activeLocksPresent: lockCount,
      lockNode: time(count, (i) => engine.lockNode(free[i])),
      unlockNode: time(count, (i) => engine.unlockNode(free[i])),
      toggleNodeLock: time(count, (i) => engine.toggleNodeLock(free[count + i])),
    };
    for (let i = 0; i < count; i += 1) engine.unlockNode(free[count + i]);
    out.locks.lockAllNodes = time(reps(size > 2000 ? 2 : 4), () => engine.lockAllNodes(), () => engine.unlockAllNodes());
    out.locks.unlockAllNodes = time(reps(size > 2000 ? 2 : 4), () => engine.unlockAllNodes(), () => engine.lockAllNodes());
  }

  // Chains: lock reactivation (an earlier lock is removed so later dormant ones apply) and drags through chains.
  {
    const { engine, built } = make('chains');
    const spine = built.locks;
    const pairs = Math.min(reps(6), spine.length);
    out.chains = {
      structure: structure(engine),
      lockOnChainNode: time(pairs, (i) => engine.lockNode(spine[i]), (i) => engine.unlockNode(spine[i])),
      unlockChainNode: time(pairs, (i) => engine.unlockNode(spine[i]), (i) => engine.lockNode(spine[i])),
    };
    // The node midway between the first two locks on a spine is a chain interior.
    const interior = engine.articulationReport().chains.find((chain) => chain.interior.length >= 2)?.interior[1];
    if (interior) {
      const start = { x: engine.getNode(interior).x, y: engine.getNode(interior).y };
      const moves = reps(80);
      engine.beginInteraction(interior);
      out.chains.dragMove = time(moves, (i) => engine.moveInteraction(interior, start.x + 4 * Math.sin(i / 7), start.y + 4 * Math.cos(i / 9)));
      out.chains.dragEnd = time(1, () => engine.endInteraction(interior));
      const begins = [];
      for (let i = 0; i < reps(10); i += 1) {
        const startAt = now();
        engine.beginInteraction(interior);
        begins.push(now() - startAt);
        engine.endInteraction(interior);
      }
      out.chains.dragBegin = round(summarize(begins));
    }
    const report = engine.articulationReport();
    out.chains.solverStatistics = report.statistics;
    // The same chains solved every tick, forces included: cost of IK in the tick loop.
    const without = makeEngine(createScenario('temporal', tree), { instrument: false });
    const timeTicks = (target) => {
      target.reheat(1);
      target.tick(plan(size).warm);
      const samples = [];
      for (let i = 0; i < plan(size).measure; i += 1) {
        const start = now();
        target.tick();
        samples.push(now() - start);
      }
      return round(summarize(samples));
    };
    out.chains.tickWithChains = timeTicks(engine);
    out.chains.tickSameGraphNoLocks = timeTicks(without.engine);
  }
  return out;
}

// ---- 3. Dynamic graph updates -----------------------------------------------------------------------

/** Pool larger than the visible graph: collapse subtrees until about `size` nodes are visible. */
function collapseTo(tree, size, projection) {
  const collapsed = new Set();
  const subtree = new Int32Array(tree.size).fill(1);
  for (let id = tree.size - 1; id > 0; id -= 1) subtree[tree.parent[id]] += subtree[id];
  const candidates = [...Array(tree.size).keys()].filter((id) => subtree[id] >= 3 && subtree[id] <= 40).sort((a, b) => (Math.imul(a + 1, 2654435761) >>> 0) - (Math.imul(b + 1, 2654435761) >>> 0));
  let visible = tree.size;
  const inside = (id) => { for (let p = tree.parent[id]; p >= 0; p = tree.parent[p]) if (collapsed.has(p)) return true; return false; };
  for (const id of candidates) {
    if (visible <= size) break;
    if (inside(id) || collapsed.has(id)) continue;
    // Skip if it contains an already collapsed node (its hidden size would double count).
    collapsed.add(id);
    visible = projection.project(collapsed).nodes.length;
  }
  return collapsed;
}

async function benchDynamic(scenarioName, size, { lockExisting = false } = {}) {
  const pool = size + Math.round(size * 0.18) | 1;
  const tree = createScaleTree(pool, seed);
  const scenario = createScenario(scenarioName, tree);
  const built = scenario.build();
  const rawLink = built.forces.find(({ name }) => name === 'link');
  const instrumented = instrumentForces(built.forces);
  const projection = createProjection(scenario, built);
  const collapsed = collapseTo(tree, size, projection);
  const first = projection.project(collapsed);
  // The soft links follow the visible nodes, as in production: start with those of the first projection.
  if (rawLink) rawLink.force.links(softLinksFor(first.nodes, built.softSkip));
  const engine = new ConstrainedMotionEngine({
    nodes: first.nodes, edges: first.edges, forces: instrumented.forces, nodeOwnership: 'caller', seed, alphaTarget: 0.3,
  });
  engine.reheat(1);
  engine.tick(plan(size).warm);

  // Operation: expand collapsed nodes until about 8% more nodes are visible, then collapse them again.
  const target = Math.round(size * 0.08);
  const expandSets = [];
  const remaining = [...collapsed];
  const subtree = new Int32Array(tree.size).fill(1);
  for (let id = tree.size - 1; id > 0; id -= 1) subtree[tree.parent[id]] += subtree[id];
  const rotate = reps(10);
  for (let k = 0; k < rotate; k += 1) {
    const set = [];
    let added = 0;
    for (let i = 0; i < remaining.length && added < target; i += 1) {
      const id = remaining[(k * 7 + i) % remaining.length];
      if (set.includes(id)) continue;
      set.push(id);
      added += subtree[id] - 1;
    }
    expandSets.push(set);
  }
  const expandMs = [];
  const collapseMs = [];
  const afterTick = [];
  const added = [];
  const removed = [];
  const stats = instrumented.stats;
  for (const record of Object.values(stats)) { record.initializeMs = 0; record.initializeCalls = 0; record.graphChangedMs = 0; }
  const gcRun = await observeGc(() => {
    for (const set of expandSets) {
      const open = new Set(collapsed);
      for (const id of set) open.delete(id);
      const grown = projection.project(open);
      let start = now();
      const report = engine.setGraph(grown.nodes, grown.edges, { lockExisting });
      expandMs.push(now() - start);
      added.push(report.added.length);
      const next = projection.project(collapsed);
      start = now();
      const back = engine.setGraph(next.nodes, next.edges, { lockExisting: false });
      collapseMs.push(now() - start);
      removed.push(back.removed.length);
      start = now();
      engine.tick();
      afterTick.push(now() - start);
      if (lockExisting) engine.unlockAllNodes();
    }
  });
  const calls = Object.values(stats)[0]?.initializeCalls ?? 0;
  const forceReinit = {};
  for (const [name, record] of Object.entries(stats)) {
    forceReinit[name] = { initializeMsPerGraphChange: fixed(record.initializeMs / Math.max(1, record.initializeCalls)), graphChangedMsPerGraphChange: fixed(record.graphChangedMs / Math.max(1, record.initializeCalls)) };
  }
  return {
    scenario: scenarioName,
    size,
    lockExisting,
    pool: tree.size,
    visible: first.nodes.length,
    nodesAddedPerExpand: summarize(added).median,
    nodesRemovedPerCollapse: summarize(removed).median,
    expand: round(summarize(expandMs)),
    collapse: round(summarize(collapseMs)),
    tickAfterGraphChange: round(summarize(afterTick)),
    forceReinitialization: forceReinit,
    initializeCallsPerOperationPair: calls / Math.max(1, expandSets.length),
    gc: { ...gcRun.gc, totalMs: fixed(gcRun.gc.totalMs), maxMs: fixed(gcRun.gc.maxMs) },
    correctness: {
      withinTolerance: engine.lastResiduals.withinTolerance,
      maxEdgeLengthResidual: engine.lastResiduals.maxEdgeLengthResidual,
      edgeConflicts: engine.edgeConflicts.length,
    },
  };
}

// ---- 4. CPU profile by category ----------------------------------------------------------------------

async function benchProfile(scenario, size) {
  const { warm, measure } = plan(size);
  const made = makeEngine(scenario, { instrument: false });
  const { engine } = made;
  engine.reheat(1);
  engine.tick(warm);
  const ticks = Math.max(10, Math.min(measure, size > 2000 ? 40 : 150));
  const profile = await cpuProfile(() => engine.tick(ticks));
  const categories = new Map();
  for (const fn of profile.functions) categories.set(categorize(fn), (categories.get(categorize(fn)) ?? 0) + fn.ms);
  return {
    scenario: scenario.name,
    size,
    ticks,
    msPerTick: fixed(profile.totalMs / ticks),
    categories: [...categories].map(([name, ms]) => ({ name, msPerTick: fixed(ms / ticks), share: fixed(ms / profile.totalMs, 3) })).sort((a, b) => b.msPerTick - a.msPerTick),
    top: profile.functions.slice(0, 14).map((fn) => ({ name: fn.name, where: `${fn.url}:${fn.line}`, msPerTick: fixed(fn.ms / ticks), share: fixed(fn.ms / profile.totalMs, 3) })),
  };
}

// ---- 5. Allocation per tick ---------------------------------------------------------------------------

async function benchAlloc(scenario, size) {
  const { warm } = plan(size);
  const made = makeEngine(scenario, { instrument: false });
  const { engine } = made;
  engine.reheat(1);
  engine.tick(Math.min(warm, 30));
  const window = size > 2000 ? 2 : 10;
  collect();
  const before = process.memoryUsage();
  const { gc } = await observeGc(() => engine.tick(window));
  const after = process.memoryUsage();
  return {
    scenario: scenario.name,
    size,
    window,
    gcDuringWindow: gc.count,
    allocatedBytesPerTick: gc.count === 0 ? Math.round((after.heapUsed - before.heapUsed) / window) : null,
    allocatedKiBPerNodeTick: gc.count === 0 ? fixed((after.heapUsed - before.heapUsed) / window / engine.nodes.length / 1024, 3) : null,
    note: gc.count === 0 ? 'no collection ran in the window, so heap growth is bytes allocated' : 'a collection ran: run with --min-semi-space-size=256',
  };
}

// ---- 6. Long-run stability with chains ------------------------------------------------------------------

/**
 * The articulated-chain stability scenario at scale: D3 forces, periodic reheats and velocity kicks, a relock of
 * the spine's last node, an extra lock, and a drag of a chain interior, for `ticks` ticks. Every hard
 * constraint is checked after every tick.
 */
function benchStability(size, ticks) {
  const tree = createScaleTree(size, seed);
  const scenario = createScenario('chains', tree);
  const { engine, built } = makeEngine(scenario, { instrument: false });
  const spine = built.locks;
  const random = createSeededRandom(seed);
  const interior = engine.articulationReport().chains.find((chain) => chain.interior.length >= 2).interior[1];
  const start = { x: engine.getNode(interior).x, y: engine.getNode(interior).y };
  const last = spine[spine.length - 1];
  engine.reheat(1);
  let worstEdge = 0;
  let worstPosition = 0;
  let worstEdgeVelocity = 0;
  let outOfTolerance = 0;
  const times = [];
  const kick = Math.round(ticks * 0.085);
  for (let tick = 0; tick < ticks; tick += 1) {
    if (tick % Math.round(ticks * 0.15) === 50) engine.reheat(1);
    if (tick % kick === Math.round(kick / 2)) for (const node of engine.nodes) { node.vx += 6 * (random() - 0.5); node.vy += 6 * (random() - 0.5); }
    if (tick === Math.round(ticks * 0.35)) engine.lockNode(last, { x: engine.getNode(last).x + 20, y: engine.getNode(last).y - 10 });
    if (tick === Math.round(ticks * 0.6)) engine.lockNode(tree.idOf(Math.min(tree.size - 1, 25)));
    if (tick === Math.round(ticks * 0.7)) engine.beginInteraction(interior);
    if (tick > Math.round(ticks * 0.7) && tick < Math.round(ticks * 0.8)) engine.moveInteraction(interior, start.x + 40 * Math.cos(tick / 30), start.y + 40 * Math.sin(tick / 30));
    if (tick === Math.round(ticks * 0.8)) engine.endInteraction(interior);
    const startAt = now();
    engine.tick();
    times.push(now() - startAt);
    const r = engine.lastResiduals;
    worstEdge = Math.max(worstEdge, r.maxEdgeLengthResidual);
    worstPosition = Math.max(worstPosition, r.maxPositionResidual);
    worstEdgeVelocity = Math.max(worstEdgeVelocity, r.maxEdgeVelocityResidual);
    if (!r.withinTolerance) outOfTolerance += 1;
  }
  return {
    size, ticks, structure: structure(engine),
    tick: round(summarize(times)),
    worstEdgeLengthResidual: worstEdge, worstPositionResidual: worstPosition, worstEdgeVelocityResidual: worstEdgeVelocity,
    ticksOutOfTolerance: outOfTolerance, edgeConflicts: engine.edgeConflicts.length,
    ikStatistics: engine.articulationReport().statistics,
  };
}

// ---- 7. D3 force settings ---------------------------------------------------------------------------------

/**
 * The cost of the D3 forces at different settings, on the force-directed scenario. These are different
 * physics, not the same physics made faster: the point is which setting buys how much time.
 */
async function benchD3Options(size) {
  const tree = createScaleTree(size, seed);
  const scenario = createScenario('force', tree);
  const variants = [
    ['default: charge theta 0.9, collide 1 iteration', {}],
    ['charge theta 1.5', { theta: 1.5 }],
    ['charge theta 2.5', { theta: 2.5 }],
    ['charge distanceMax 150 px', { distanceMax: 150 }],
    ['charge theta 1.5 and distanceMax 150 px', { theta: 1.5, distanceMax: 150 }],
    ['no collision', { collide: false }],
    ['no charge', { charge: false }],
    ['soft links only (no charge, no collision)', { charge: false, collide: false }],
  ];
  const rows = [];
  for (const [label, options] of variants) {
    const built = scenario.build();
    const links = softLinksFor(built.nodes);
    const engine = new ConstrainedMotionEngine({
      nodes: built.nodes, edges: [], forces: createScaleForces(links, options), nodeOwnership: 'caller', seed, alphaTarget: 0.3,
    });
    const { warm, measure } = plan(size);
    engine.reheat(1);
    engine.tick(warm);
    const samples = [];
    for (let i = 0; i < measure; i += 1) {
      const start = now();
      engine.tick();
      samples.push(now() - start);
    }
    rows.push({ variant: label, size, tick: round(summarize(samples)) });
  }
  return rows;
}

// ---- Run ---------------------------------------------------------------------------------------------------

const results = { environment, modes, sizes, scenarios: scenarioNames, ticks: [], ops: {}, dynamic: [], profile: [], alloc: [], stability: [], d3options: [] };
const log = (message) => process.stderr.write(`${message}\n`);
log(`Node ${process.version}, ${environment.cpu}, seed ${seed}${quick ? ', quick' : ''}`);

for (const size of sizes) {
  const tree = createScaleTree(size, seed);
  log(`\n== ${size} nodes requested: tree has ${tree.size} nodes, ${tree.leafCount} leaves, height ${tree.height[0]}, ${fixed(tree.pxPerMa, 2)} px/Ma`);
  results[`tree${size}`] = { nodes: tree.size, leaves: tree.leafCount, height: tree.height[0], pxPerMa: fixed(tree.pxPerMa, 3) };
  for (const name of scenarioNames) {
    const scenario = createScenario(name, tree);
    if (modes.includes('ticks')) {
      const row = await benchTicks(scenario, size);
      results.ticks.push(row);
      log(`ticks   ${name.padEnd(9)} ${String(size).padStart(5)}: mean ${row.tick.mean} median ${row.tick.median} p95 ${row.tick.p95} ms | forces ${row.forcesTotal.mean} | engine ${row.engineOverhead.mean} | gc ${row.gc.count}`);
    }
    if (modes.includes('profile')) {
      const row = await benchProfile(scenario, size);
      results.profile.push(row);
      log(`profile ${name.padEnd(9)} ${String(size).padStart(5)}: ${row.categories.slice(0, 4).map((c) => `${c.name} ${c.msPerTick}`).join(' | ')}`);
    }
    if (modes.includes('alloc')) {
      const row = await benchAlloc(scenario, size);
      results.alloc.push(row);
      log(`alloc   ${name.padEnd(9)} ${String(size).padStart(5)}: ${row.allocatedBytesPerTick === null ? 'GC ran' : `${fixed(row.allocatedBytesPerTick / 2 ** 20, 2)} MiB/tick`}`);
    }
  }
  if (modes.includes('d3options')) {
    const rows = await benchD3Options(size);
    results.d3options.push(...rows);
    log(`d3options ${size}: ${rows.map((row) => `${row.variant} ${row.tick.median}`).join(' | ')}`);
  }
  if (modes.includes('stability')) {
    const row = benchStability(size, size > 2000 ? (quick ? 100 : 600) : (quick ? 200 : 2000));
    results.stability.push(row);
    log(`stability chains ${String(size).padStart(5)}: ${row.ticks} ticks, worst edge ${row.worstEdgeLengthResidual.toExponential(2)} px, out of tolerance ${row.ticksOutOfTolerance}, conflicts ${row.edgeConflicts}`);
  }
  if (modes.includes('ops')) {
    results.ops[size] = benchOps(tree, size);
    log(`ops     ${size}: done`);
  }
  if (modes.includes('dynamic')) {
    for (const [name, lockExisting] of [['force', false], ['force', true], ['temporal', false], ['mixed', false]]) {
      const row = await benchDynamic(name, size, { lockExisting });
      results.dynamic.push(row);
      log(`dynamic ${name.padEnd(9)} ${String(size).padStart(5)}${lockExisting ? ' lockExisting' : ''}: expand ${row.expand.median} collapse ${row.collapse.median} ms (+${row.nodesAddedPerExpand}/-${row.nodesRemovedPerCollapse})`);
    }
  }
}

if (outPath) fs.writeFileSync(outPath, `${JSON.stringify(results, null, 2)}\n`);
else process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);

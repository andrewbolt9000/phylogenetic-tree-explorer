/**
 * Shared acceptance checks for the Phase 1 synthetic layout tests. Each layout
 * configuration has its own test file so the long settling runs execute in
 * parallel; all of them build the layout here, through the same compiler and
 * the same engine, with the installed D3 forces.
 */

import assert from 'node:assert/strict';
import { forceCollide, forceLink, forceManyBody } from 'd3';
import { createAccessorRegistry, createLayout } from './layoutCompiler.js';
import {
  createSyntheticAccessorDefinitions,
  createSyntheticLayoutConfigs,
  createSyntheticPhylogeny,
} from './syntheticPhylogeny.js';

/** Bound for hard-constraint residuals; the 0.01 px engine tolerance is far looser. */
export const TIGHT_TOLERANCE = 1e-9;
export const SETTLE_DISTANCE = 0.01;

/** Compiles one of the synthetic configurations and counts every D3 force call. */
export function buildSyntheticLayout(configName, { pxPerMa } = {}) {
  const phylogeny = createSyntheticPhylogeny();
  const calls = { manyBody: 0, collide: 0, link: 0 };
  const counted = (type, force) => {
    const wrapped = (alpha) => {
      calls[type] += 1;
      force(alpha);
    };
    wrapped.initialize = (nodes, random) => force.initialize(nodes, random);
    return wrapped;
  };
  const forceFactories = {
    manyBody: (spec) => counted('manyBody', forceManyBody().strength(spec.strength)),
    collide: () => counted('collide', forceCollide().radius((node) => node.radius)),
    link: (spec, { links }) => counted('link', forceLink(links).id((node) => node.id).distance(spec.distance)),
  };
  const config = createSyntheticLayoutConfigs(phylogeny.rootId, pxPerMa)[configName];
  const accessors = createAccessorRegistry(createSyntheticAccessorDefinitions(phylogeny));
  const { engine, report } = createLayout({ config, graph: phylogeny.graph, accessors, forceFactories });
  return { engine, report, phylogeny, config, calls };
}

function maxDisplacement(before, after) {
  return before.reduce((maximum, state, index) => Math.max(maximum, Math.hypot(after[index].x - state.x, after[index].y - state.y)), 0);
}

/**
 * Runs the acceptance criteria shared by every feasible configuration and
 * returns the measured values.
 *
 * `perTick(engine)` asserts the configuration's own hard invariant on every
 * tick. `movedInFreeDimensions(start, end, engine)` returns how many nodes
 * with remaining freedom actually used it, and out of how many.
 */
export function assertFeasibleConfiguration(t, configName, { perTick, movedInFreeDimensions }) {
  const { engine, report, phylogeny, calls } = buildSyntheticLayout(configName);
  const measured = {};

  assert.deepEqual(engine.nodeIds, phylogeny.graph.nodes.map((node) => node.id), 'every node is present, in order');
  assert.equal(Object.keys(report.edges).length, phylogeny.graph.treeEdges.length, 'every tree edge is reported');
  assert.equal(engine.edgeReport().length, report.summary.hardEdgeCount, 'every hard edge reached the engine');
  const root = engine.getNodeState(phylogeny.rootId);
  assert.equal(root.descriptor.type, 'locked', 'the root is anchored');

  const start = engine.snapshot();
  let worstNode = 0;
  let worstEdge = 0;
  for (let tick = 1; tick <= 300; tick += 1) {
    engine.tick();
    const residuals = engine.lastResiduals;
    worstNode = Math.max(worstNode, residuals.maxPositionResidual, residuals.maxVelocityResidual);
    worstEdge = Math.max(worstEdge, residuals.maxEdgeLengthResidual, residuals.maxEdgeVelocityResidual);
    assert.ok(residuals.withinTolerance, `tick ${tick}: residuals outside the 0.01 px tolerance`);
    assert.equal(calls.manyBody, tick, 'forceManyBody ran on every tick');
    assert.equal(calls.collide, tick, 'forceCollide ran on every tick');
    perTick(engine);
  }
  assert.ok(worstNode <= TIGHT_TOLERANCE, `node residual ${worstNode}`);
  assert.ok(worstEdge <= TIGHT_TOLERANCE, `edge residual ${worstEdge}`);
  measured.worstNodeResidual = worstNode;
  measured.worstEdgeResidual = worstEdge;

  const { moved, eligible } = movedInFreeDimensions(start, engine.snapshot(), engine);
  assert.ok(eligible > 0);
  assert.ok(moved / eligible >= 0.95, `${moved} of ${eligible} nodes used their remaining freedom`);
  measured.movedInFreeDimensions = `${moved}/${eligible}`;

  const result = engine.runUntilSettled(3000);
  assert.equal(result.settled, true, `${configName} did not settle`);
  measured.settledAtTick = engine.tickCount;
  const settled = engine.snapshot();
  for (let tick = 1; tick <= 2000; tick += 1) {
    engine.tick();
    assert.equal(engine.isSettled(), true, `${configName} became unsettled ${tick} ticks after settling`);
    perTick(engine);
  }
  const drift = maxDisplacement(settled, engine.snapshot());
  assert.ok(drift <= SETTLE_DISTANCE, `${configName} drifted ${drift} px after settling`);
  measured.driftAfterSettling = drift;

  const overlaps = engine.measureOverlaps();
  assert.ok(overlaps.maxPenetration < 1e-6, `largest overlap ${overlaps.maxPenetration} px`);
  measured.touchingPairs = overlaps.pairCount;
  measured.maxPenetration = overlaps.maxPenetration;
  measured.freedom = engine.freedomSummary().byKind;

  const first = buildSyntheticLayout(configName).engine.tick(150).snapshot();
  const second = buildSyntheticLayout(configName).engine.tick(150).snapshot();
  assert.deepEqual(first, second, 'identical configuration and seed give identical results');

  t.diagnostic(`${configName}: ${JSON.stringify(measured)}`);
  return { engine, report, phylogeny, measured };
}

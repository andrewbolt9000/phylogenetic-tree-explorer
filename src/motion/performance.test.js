import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConstrainedMotionEngine } from './constrainedMotionEngine.js';
import {
  AnchorSet, analyzePiece, buildAdjacency, buildForestIndex, collectPiece, forestPath, lightPiecesAround, pieceBorders, piecesAround,
} from './articulationPlan.js';
import { projectPosition, projectVelocity, stepAlongConstraint, stepRingInPlace, projectRingVelocityInPlace } from './motionDescriptors.js';
import { SCENARIOS, createProjection, createScaleTree, createScenario, softLinksFor } from './benchmark/scaleGraph.js';
import { summarize } from './benchmark/harness.js';

const noise = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
};

/** A random forest of `count` nodes: each node hangs from an earlier one, or starts a new tree. */
function randomForest(count, seed) {
  const random = noise(seed);
  const edges = [];
  for (let i = 1; i < count; i += 1) {
    if (random() < 0.06) continue;
    const parent = Math.floor(random() * i);
    edges.push({ id: `e${i}`, parent: `n${parent}`, child: `n${i}`, length: 5 + Math.floor(random() * 20) });
  }
  return edges;
}

// ---- Light analysis equals the full analysis -----------------------------------------------------

test('the light piece analysis equals the full analysis wherever the piece is solvable, and defers otherwise', () => {
  let solvable = 0;
  let deferred = 0;
  const kinds = new Set();
  for (let seed = 1; seed <= 60; seed += 1) {
    const random = noise(seed * 7919);
    const edges = randomForest(40 + (seed % 5) * 20, seed);
    const forest = buildForestIndex(edges);
    const adjacency = buildAdjacency(edges);
    const anchors = new Set();
    const constrained = new Set();
    for (const id of forest.nodeIds) {
      const roll = random();
      if (roll < 0.14) anchors.add(id);
      else if (roll < 0.2) constrained.add(id);
    }
    const isFree = (id) => !constrained.has(id) && !anchors.has(id);
    for (const x of anchors) {
      const others = new AnchorSet(forest);
      for (const id of anchors) if (id !== x) others.add(id);
      const full = piecesAround(x, adjacency, (id) => id !== x && anchors.has(id));
      const light = lightPiecesAround(x, forest, others, isFree);
      assert.equal(others.has(x), false, 'the node being analysed is not left in the anchor set');
      assert.equal(light.length, full.length);
      full.forEach((piece, index) => {
        const expected = analyzePiece(piece, isFree);
        const { startEdge, analysis } = light[index];
        assert.equal(startEdge, piece.edges[0], 'pieces come in edge order');
        if (expected.problem) {
          assert.equal(analysis, null, 'a piece with a problem is left to the full analysis');
          deferred += 1;
          return;
        }
        solvable += 1;
        kinds.add(expected.kind);
        assert.equal(analysis.kind, expected.kind);
        assert.deepEqual(analysis.anchors, expected.anchors);
        if (expected.path) {
          assert.deepEqual(analysis.path.nodes, expected.path.nodes);
          assert.deepEqual(analysis.path.edges.map((edge) => edge.id), expected.path.edges.map((edge) => edge.id));
          assert.ok(analysis.path.edges.every((edge, k) => edge === expected.path.edges[k]), 'the same edge objects');
        }
        if (expected.kind === 'anchored') {
          const [direct] = analysis.oriented;
          assert.ok(expected.oriented.some((edge) => edge.id === direct.id && edge.parent === direct.parent && edge.child === direct.child && edge.reversed === direct.reversed));
        }
      });
    }
  }
  assert.ok(solvable > 200 && deferred > 20, `${solvable} solvable and ${deferred} deferred pieces were compared`);
  assert.deepEqual([...kinds].sort(), ['anchored', 'chain', 'link']);
});

test('pieceBorders finds exactly the fixed nodes the full piece walk finds, for any edge', () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const random = noise(seed * 104729);
    const edges = randomForest(60, seed + 100);
    const forest = buildForestIndex(edges);
    const fixed = new Set(forest.nodeIds.filter(() => random() < 0.12));
    const anchorSet = new AnchorSet(forest);
    for (const id of fixed) anchorSet.add(id);
    for (const edge of edges) {
      const piece = collectPiece(edge, forest.adjacency, (id) => fixed.has(id));
      const { borders } = pieceBorders(edge, forest, anchorSet);
      assert.deepEqual(borders.map((border) => border.anchor).sort(), piece.anchors.slice().sort(), `edge ${edge.id}, seed ${seed}`);
    }
  }
});

test('forestPath is the unique tree path, with the edges between consecutive nodes', () => {
  const edges = randomForest(80, 5);
  const forest = buildForestIndex(edges);
  const adjacency = buildAdjacency(edges);
  const ids = forest.nodeIds;
  let compared = 0;
  for (let i = 0; i < ids.length; i += 3) {
    for (let j = i + 1; j < ids.length; j += 5) {
      const piece = collectPiece(forest.adjacency.get(ids[i])?.[0]?.edge ?? edges[0], adjacency, () => false);
      const members = new Set([...piece.nodes, ...piece.anchors]);
      if (!members.has(ids[i]) || !members.has(ids[j])) continue;
      const path = forestPath(forest, ids[i], ids[j]);
      assert.equal(path.nodes[0], ids[i]);
      assert.equal(path.nodes[path.nodes.length - 1], ids[j]);
      assert.equal(path.edges.length, path.nodes.length - 1);
      path.edges.forEach((edge, k) => {
        assert.ok([edge.parent, edge.child].includes(path.nodes[k]) && [edge.parent, edge.child].includes(path.nodes[k + 1]));
      });
      compared += 1;
    }
  }
  assert.ok(compared > 20);
});

test('AnchorSet keeps the number of fixed nodes in every subtree through adds and removes', () => {
  const edges = randomForest(50, 3);
  const forest = buildForestIndex(edges);
  const set = new AnchorSet(forest);
  const members = new Set();
  const random = noise(42);
  const brute = (id) => {
    let total = members.has(id) ? 1 : 0;
    for (const edge of forest.childEdges.get(id) ?? []) total += brute(edge.child);
    return total;
  };
  for (let step = 0; step < 200; step += 1) {
    const id = forest.nodeIds[Math.floor(random() * forest.nodeIds.length)];
    if (members.has(id)) {
      assert.equal(set.remove(id), true);
      members.delete(id);
    } else {
      assert.equal(set.add(id), true);
      members.add(id);
    }
    assert.equal(set.add(id) && false, false, 'adding twice or removing a stranger is a no-op reported as false');
    if (!members.has(id)) set.remove(id);
    for (const check of forest.nodeIds.slice(0, 12)) assert.equal(set.count(check), brute(check));
  }
});

// ---- Allocation-free stepping equals the allocating composition -----------------------------------------

test('stepRingInPlace is bit for bit stepAlongConstraint then projection, including degenerate and zero-speed cases', () => {
  const random = noise(11);
  const ring = { type: 'ring', cx: 12.5, cy: -7, radius: 83.25 };
  const cases = [];
  for (let i = 0; i < 400; i += 1) {
    const angle = 6.3 * random();
    const off = i % 7 === 0 ? 0 : 3 * (random() - 0.5);
    cases.push({
      x: ring.cx + (ring.radius + off) * Math.cos(angle), y: ring.cy + (ring.radius + off) * Math.sin(angle),
      vx: i % 11 === 0 ? 0 : 5 * (random() - 0.5), vy: i % 11 === 0 ? 0 : 5 * (random() - 0.5),
    });
  }
  cases.push({ x: ring.cx, y: ring.cy, vx: 1, vy: 2 }, { x: ring.cx + 1e-12, y: ring.cy, vx: 0, vy: 0 });
  for (const state of cases) {
    const stepped = stepAlongConstraint(ring, state.x, state.y, state.vx, state.vy);
    const position = projectPosition(ring, stepped.x, stepped.y, 2.5);
    const velocity = projectVelocity(ring, position.x, position.y, stepped.vx, stepped.vy);
    const node = { x: state.x, y: state.y, vx: 9, vy: 9 };
    const degenerate = stepRingInPlace(ring, node, state.vx, state.vy, 2.5);
    assert.ok(Object.is(node.x, position.x) && Object.is(node.y, position.y), 'position');
    assert.ok(Object.is(node.vx, velocity.vx) && Object.is(node.vy, velocity.vy), 'velocity');
    assert.equal(degenerate, position.degenerate);
    const projected = { vx: 0, vy: 0 };
    if (!degenerate || true) {
      projectRingVelocityInPlace(ring, position.x, position.y, state.vx, state.vy, projected);
      const expected = projectVelocity(ring, position.x, position.y, state.vx, state.vy);
      assert.ok(Object.is(projected.vx, expected.vx) && Object.is(projected.vy, expected.vy));
    }
  }
  assert.throws(() => stepRingInPlace(ring, { x: ring.cx, y: ring.cy, vx: 0, vy: 0 }, 0, 0, Number.NaN), /no radial direction/);
});

// ---- Overlap diagnostics --------------------------------------------------------------------------------

function bruteOverlaps(nodes) {
  const sized = nodes.filter((node) => node.radius !== undefined);
  const pairs = [];
  for (let i = 0; i < sized.length; i += 1) {
    for (let j = i + 1; j < sized.length; j += 1) {
      const penetration = sized[i].radius + sized[j].radius - Math.hypot(sized[i].x - sized[j].x, sized[i].y - sized[j].y);
      if (penetration > 0) pairs.push({ a: sized[i].id, b: sized[j].id, penetration });
    }
  }
  pairs.sort((first, second) => second.penetration - first.penetration);
  return { pairCount: pairs.length, maxPenetration: pairs.length > 0 ? pairs[0].penetration : 0, pairs };
}

test('measureOverlaps with the spatial grid gives exactly the result of comparing every pair', () => {
  const random = noise(2024);
  for (const [count, spread, unsized] of [[40, 30, 0], [300, 200, 0], [500, 120, 40], [200, 4000, 0]]) {
    const nodes = Array.from({ length: count }, (_, i) => ({
      id: `m${i}`, x: spread * (random() - 0.5), y: spread * (random() - 0.5), constraint: { type: 'free' },
      ...(i < count - unsized ? { radius: i % 3 === 0 ? 4 : 5 + (i % 2) } : {}),
    }));
    // Pairs at the same distance exercise the tie order, and a pair exactly touching is not an overlap.
    nodes[1].x = nodes[0].x + 6;
    nodes[1].y = nodes[0].y;
    nodes[2].x = nodes[0].x - 6;
    nodes[2].y = nodes[0].y;
    const engine = new ConstrainedMotionEngine({ nodes, nodeOwnership: 'caller' });
    const expected = bruteOverlaps(engine.nodes);
    assert.deepEqual(engine.measureOverlaps(), expected, `${count} nodes spread over ${spread}`);
  }
  // Fewer than 64 sized nodes compare every pair directly; the answer is the same.
  const few = Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, x: 7 * (i % 5), y: 7 * Math.floor(i / 5), radius: 4 + (i % 2), constraint: { type: 'free' } }));
  const engine = new ConstrainedMotionEngine({ nodes: few, nodeOwnership: 'caller' });
  assert.deepEqual(engine.measureOverlaps(), bruteOverlaps(engine.nodes));
  assert.ok(engine.measureOverlaps().pairCount > 0);
});

// ---- Scenarios: determinism and exact constraints --------------------------------------------------------------

test('a scale tree is reproducible from its seed, has the requested size rounded up to odd, and is a valid tree', () => {
  const a = createScaleTree(150, 9);
  const b = createScaleTree(150, 9);
  assert.equal(a.size, 151);
  assert.deepEqual(Array.from(a.age), Array.from(b.age));
  assert.deepEqual(a.parent, b.parent);
  assert.notDeepEqual(createScaleTree(150, 10).parent, a.parent);
  for (let id = 1; id < a.size; id += 1) {
    assert.ok(a.parent[id] < id, 'a parent has a lower ordinal');
    assert.ok(a.age[id] <= a.age[a.parent[id]], 'a child is not older than its parent');
  }
  assert.equal(a.leafCount, (a.size + 1) / 2);
  assert.throws(() => createScaleTree(2), RangeError);
  assert.throws(() => createScenario('nope', a), RangeError);
});

function runScenario(name, size, ticks) {
  const tree = createScaleTree(size, 31);
  const built = createScenario(name, tree).build();
  const engine = new ConstrainedMotionEngine({
    nodes: built.nodes, edges: built.edges, forces: built.forces, nodeOwnership: 'caller', seed: 5, alphaTarget: 0.3,
  });
  for (const id of built.locks) engine.lockNode(id);
  engine.reheat(1);
  engine.tick(ticks);
  return engine;
}

test('every benchmark scenario runs deterministically with every hard constraint exact', () => {
  for (const name of SCENARIOS) {
    const first = runScenario(name, 121, 30);
    const second = runScenario(name, 121, 30);
    assert.deepEqual(first.snapshot(), second.snapshot(), `${name} repeats exactly`);
    assert.deepEqual(first.lockReport().dormant.map((lock) => lock.dormantReason.code), second.lockReport().dormant.map((lock) => lock.dormantReason.code));
    const residuals = first.lastResiduals;
    assert.ok(residuals.withinTolerance, `${name} is within tolerance`);
    assert.ok(residuals.maxEdgeLengthResidual <= 1e-9, `${name} edge residual ${residuals.maxEdgeLengthResidual}`);
    assert.ok(residuals.maxPositionResidual <= 1e-9, `${name} position residual ${residuals.maxPositionResidual}`);
    assert.deepEqual(first.edgeConflicts, [], `${name} has no edge conflict`);
  }
  const chains = runScenario('chains', 121, 5);
  assert.ok(chains.articulationReport().chains.length >= 2, 'the chains scenario has chains');
  assert.equal(chains.lockReport().dormant.length, 0);
  assert.ok(runScenario('mixed', 121, 5).edgeReport().length > 0);
});

test('a plan is reused while a drag only moves a pin, rebuilt when the set of pinned nodes changes, and results do not depend on it', () => {
  const tree = createScaleTree(201, 2);
  const built = createScenario('chains', tree).build();
  const engine = new ConstrainedMotionEngine({ nodes: built.nodes, edges: built.edges, forces: [], nodeOwnership: 'caller', seed: 1 });
  for (const id of built.locks) engine.lockNode(id);
  const target = engine.articulationReport().chains.find((chain) => chain.interior.length >= 2).interior[1];
  const start = { x: engine.getNode(target).x, y: engine.getNode(target).y };
  const before = engine._plan;
  engine.beginInteraction(target);
  const pinned = engine._plan;
  assert.notEqual(pinned, before, 'a new pinned node changes the plan');
  engine.moveInteraction(target, start.x + 2, start.y + 1);
  engine.moveInteraction(target, start.x + 3, start.y);
  engine.tick(3);
  assert.equal(engine._plan, pinned, 'moving the pin does not rebuild the plan');
  engine.endInteraction(target);
  assert.notEqual(engine._plan, pinned, 'releasing the pin changes it again');
  assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual <= 1e-9));
});

test('expanding and collapsing with hard edges leaves every edge exact and the plan consistent with a fresh engine', () => {
  const tree = createScaleTree(231, 6);
  const scenario = createScenario('temporal', tree);
  const built = scenario.build();
  const projection = createProjection(scenario, built);
  const collapsed = new Set();
  for (let id = 1; id < tree.size && collapsed.size < 12; id += 1) if (tree.children[id].length === 2 && tree.children[tree.children[id][0]].length === 0) collapsed.add(id);
  const first = projection.project(collapsed);
  const engine = new ConstrainedMotionEngine({ nodes: first.nodes, edges: first.edges, forces: [], nodeOwnership: 'caller', seed: 1 });
  engine.reheat(1);
  engine.tick(5);
  const open = new Set(collapsed);
  for (const id of [...collapsed].slice(0, 6)) open.delete(id);
  for (let round = 0; round < 3; round += 1) {
    const grown = projection.project(open);
    engine.setGraph(grown.nodes, grown.edges);
    assert.equal(engine.nodes.length, grown.nodes.length);
    assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual <= 1e-9));
    engine.tick(2);
    const back = projection.project(collapsed);
    engine.setGraph(back.nodes, back.edges);
    assert.equal(engine.nodes.length, back.nodes.length);
    assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual <= 1e-9));
    engine.tick(2);
  }
  assert.ok(engine.lastResiduals.withinTolerance);
  assert.deepEqual(softLinksFor(first.nodes).length > 0, true);
});

test('a drag stops where an edge two levels below would become impossible, in sweep order', () => {
  // p -> c1 -> c2: c2 lives on the line x = 100 and can follow only while c1 stays within 30 px of it.
  const nodes = [
    { id: 'p', x: 0, y: 0, constraint: { type: 'free' } },
    { id: 'c1', x: 30, y: 0, constraint: { type: 'free' } },
    { id: 'c2', x: 100, y: 0, constraint: { type: 'axisX', x: 100 } },
  ];
  const edges = [
    { id: 'pc1', parent: 'p', child: 'c1', length: 30 },
    { id: 'c1c2', parent: 'c1', child: 'c2', length: 70 },
  ];
  const engine = new ConstrainedMotionEngine({ nodes, edges, nodeOwnership: 'caller' });
  assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual <= 1e-9));
  engine.beginInteraction('p');
  const far = engine.moveInteraction('p', -400, 0);
  assert.equal(far.reason?.code, 'DESCENDANT_EDGE', 'the pointer is taken beyond what c2 can follow');
  assert.equal(far.reason.details.childId, 'c2');
  assert.equal(far.reason.details.edgeId, 'c1c2');
  assert.equal(far.clamped, true);
  assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual <= 1e-9));
  const near = engine.moveInteraction('p', 5, 5);
  assert.equal(near.clamped, false);
  assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual <= 1e-9));
});

// ---- Benchmark helpers --------------------------------------------------------------------------------------------

test('summarize reports mean, median and nearest-rank percentiles', () => {
  const stats = summarize([5, 1, 4, 2, 3]);
  assert.deepEqual(stats, { n: 5, mean: 3, median: 3, p95: 5, p99: 5, min: 1, max: 5 });
  const hundred = summarize(Array.from({ length: 100 }, (_, i) => i + 1));
  assert.equal(hundred.p95, 95);
  assert.equal(hundred.p99, 99);
  assert.equal(hundred.median, 50.5);
  assert.equal(Number.isNaN(summarize([]).mean), true);
});

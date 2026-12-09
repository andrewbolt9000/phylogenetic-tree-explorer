import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstraintConflictError } from './constraintLayers.js';
import { ConstrainedMotionEngine, MotionEngineError } from './constrainedMotionEngine.js';
import {
  createProjectionFixture,
  createProjectionForces,
  makeSequence,
  primeLinkForce,
  stateById,
} from './projectionTestSupport.js';

const FREE = { type: 'free' };
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Engine over the nodes visible with `expanded`, using caller-owned objects. */
function buildEngine({ expanded = new Set(['n0', 'n1', 'n2']), hardEdges = false, count = 63, ...options } = {}) {
  const fixture = createProjectionFixture({ count });
  const { nodes, edges } = fixture.project(expanded);
  const forces = createProjectionForces();
  primeLinkForce(forces, nodes);
  const engine = new ConstrainedMotionEngine({
    nodes,
    edges: hardEdges ? edges : [],
    forces,
    nodeOwnership: 'caller',
    ...options,
  });
  return { engine, fixture, forces, nodes, edges };
}

function graphFor(fixture, expanded, hardEdges) {
  const { nodes, edges } = fixture.project(expanded);
  return { nodes, edges: hardEdges ? edges : [] };
}

function stateOf(node) {
  return { x: node.x, y: node.y, vx: node.vx, vy: node.vy };
}

test('caller ownership: the supplied objects are the engine nodes and stay synchronized', () => {
  const { engine, nodes } = buildEngine();
  for (const node of nodes) {
    assert.equal(engine.getNode(node.id), node, 'the engine holds the very object that was supplied');
    assert.equal(node.index, nodes.indexOf(node));
  }
  engine.tick(25);
  const snapshot = engine.snapshot();
  nodes.forEach((node, index) => {
    assert.deepEqual({ id: node.id, x: node.x, y: node.y, vx: node.vx, vy: node.vy }, snapshot[index]);
    assert.equal(engine.getNodeState(node.id).x, node.x);
    assert.equal(engine.getNodeState(node.id).vy, node.vy);
  });
  assert.ok(nodes.some((node) => Math.hypot(node.vx, node.vy) > 0), 'forces moved the nodes');
  // Application fields are left alone.
  assert.equal(nodes[3].label, 'Synthetic taxon 3');
  assert.equal(nodes[3].parentId, 'n1');
});

test("'copy' ownership keeps the Phase 0/1 contract: the supplied objects are never written", () => {
  const fixture = createProjectionFixture();
  const { nodes } = fixture.project(new Set(['n0', 'n1', 'n2']));
  const before = JSON.stringify(nodes);
  const engine = new ConstrainedMotionEngine({ nodes, forces: createProjectionForces().slice(0, 2) });
  engine.tick(10);
  assert.equal(JSON.stringify(nodes), before);
  assert.notEqual(engine.getNode('n1'), nodes[1]);
  assert.equal(nodes[1].index, undefined);
});

test('external writes to a caller-owned node are the engine state; resync projects them back onto the constraint', () => {
  const ring = { type: 'ring', cx: 0, cy: 0, radius: 50 };
  const node = { id: 'rider', x: 50, y: 0, constraint: ring };
  const engine = new ConstrainedMotionEngine({
    nodes: [node, { id: 'root', x: 0, y: 0, constraint: { type: 'locked', x: 0, y: 0 } }],
    nodeOwnership: 'caller',
  });
  node.x = 90;
  node.y = 10;
  assert.equal(engine.getNodeState('rider').x, 90, 'no hidden copy competes with the object');
  const residuals = engine.resync();
  assert.ok(residuals.withinTolerance);
  assert.ok(Math.abs(Math.hypot(node.x, node.y) - 50) < 1e-9);
});

test('pin fields on a caller-owned node are rejected, but D3-style null pins are accepted', () => {
  const nodes = [{ id: 'a', x: 0, y: 0, fx: null, fy: null, constraint: FREE }];
  const engine = new ConstrainedMotionEngine({ nodes, nodeOwnership: 'caller' });
  assert.throws(
    () => engine.setGraph([{ id: 'a', x: 0, y: 0, fx: 3, constraint: FREE }]),
    (error) => error instanceof MotionEngineError && /pin it outside the constraint system/.test(error.message),
  );
  assert.throws(
    () => new ConstrainedMotionEngine({ nodes: [{ id: 'a', x: 0, y: 0, fy: 0, constraint: FREE }] }),
    (error) => error.code === 'INVALID_ENGINE_CONFIGURATION',
  );
});

test('adding nodes keeps survivors exactly, starts new nodes unlocked and places them deterministically', () => {
  const { engine, fixture, nodes } = buildEngine();
  engine.tick(40);
  const before = new Map(nodes.map((node) => [node.id, stateOf(node)]));
  const survivorObjects = new Map(nodes.map((node) => [node.id, node]));
  const ticks = engine.tickCount;
  const alpha = engine.alpha;

  const { nodes: grown, edges } = fixture.project(new Set(['n0', 'n1', 'n2', 'n3', 'n4']));
  const report = engine.setGraph(grown, edges.slice(0, 0));

  assert.deepEqual(report.added, ['n7', 'n8', 'n9', 'n10']);
  assert.deepEqual(report.removed, []);
  assert.deepEqual(report.retained, nodes.map((node) => node.id));
  for (const [id, state] of before) {
    assert.equal(engine.getNode(id), survivorObjects.get(id), `${id} keeps its identity`);
    assert.deepEqual(stateOf(engine.getNode(id)), state, `${id} keeps position and velocity bit for bit`);
  }
  assert.equal(engine.tickCount, ticks);
  assert.equal(engine.alpha, alpha);

  // Unplaced new nodes take the next phyllotaxis slots, which are never reused.
  report.added.forEach((id, offset) => {
    const slot = 7 + offset;
    const radius = 10 * Math.sqrt(0.5 + slot);
    const node = engine.getNode(id);
    assert.equal(node.x, radius * Math.cos(slot * GOLDEN_ANGLE));
    assert.equal(node.y, radius * Math.sin(slot * GOLDEN_ANGLE));
    assert.equal(node.vx, 0);
    assert.equal(node.vy, 0);
    const state = engine.getNodeState(id);
    assert.equal(state.layers.user, null, 'a new node starts unlocked');
    assert.deepEqual(state.layers.temporaries, []);
    assert.equal(state.descriptor.type, 'free');
  });
  engine.nodeIds.forEach((id, index) => assert.equal(engine.getNode(id).index, index));
});

test('a new node may bring its own coordinates and velocity, and must bring a base constraint', () => {
  const { engine } = buildEngine();
  const report = engine.setGraph([...engine.nodes, { id: 'extra', x: 33, y: -44, vx: 1.5, vy: -2, constraint: FREE }]);
  assert.deepEqual(report.added, ['extra']);
  assert.deepEqual(stateOf(engine.getNode('extra')), { x: 33, y: -44, vx: 1.5, vy: -2 });
  assert.throws(
    () => engine.setGraph([...engine.nodes, { id: 'no-constraint', x: 1, y: 1 }]),
    (error) => /no constraint/.test(error.message),
  );
});

test('removing nodes takes them out of the simulation and reports their constraints', () => {
  const { engine, fixture, nodes } = buildEngine({ expanded: new Set(['n0', 'n1', 'n2', 'n3']) });
  const lock = { type: 'locked', x: 5, y: 6 };
  engine.setUserConstraint('n8', lock);
  const handle = engine.addTemporaryConstraint('n8', { type: 'locked', x: 5, y: 6 }, 'drag');
  engine.tick(10);

  const removedObject = engine.getNode('n8');
  const frozen = stateOf(removedObject);
  const { nodes: smaller, edges } = fixture.project(new Set(['n0', 'n1', 'n2']));
  const report = engine.setGraph(smaller, edges.slice(0, 0));

  assert.deepEqual(report.removed.map((entry) => entry.id), ['n7', 'n8']);
  const n8 = report.removed.find((entry) => entry.id === 'n8');
  assert.equal(n8.userConstraint.type, 'locked');
  assert.deepEqual(n8.temporaryOwners, ['drag']);
  assert.deepEqual(engine.nodeIds, smaller.map((node) => node.id));
  assert.throws(() => engine.getNodeState('n8'), (error) => error.code === 'UNKNOWN_NODE');
  assert.throws(() => engine.removeTemporaryConstraint(handle), (error) => error.code === 'UNKNOWN_NODE');

  engine.tick(30);
  assert.deepEqual(stateOf(removedObject), frozen, 'a removed node is no longer integrated');
  assert.ok(nodes.length > engine.nodes.length);
});

test('user and temporary constraints on surviving nodes persist across graph changes', () => {
  const { engine, fixture } = buildEngine();
  engine.setUserConstraint('n4', { type: 'locked', x: 70, y: 20 });
  const handle = engine.addTemporaryConstraint('n5', { type: 'axisX', x: -40 }, 'drag');
  engine.tick(5);
  const { nodes, edges } = fixture.project(new Set(['n0', 'n1', 'n2', 'n3']));
  engine.setGraph(nodes, edges.slice(0, 0));
  engine.tick(60);
  assert.deepEqual(stateOf(engine.getNode('n4')), { x: 70, y: 20, vx: 0, vy: 0 });
  assert.equal(engine.getNode('n5').x, -40);
  assert.equal(engine.getNodeState('n5').layers.temporaries.length, 1);
  engine.removeTemporaryConstraint(handle);
  assert.equal(engine.getNodeState('n5').layers.temporaries.length, 0);
  assert.equal(engine.getEffectiveDescriptor('n4').type, 'locked');
});

test('node indexes follow the new order and every force is re-initialized against the new array', () => {
  const seen = [];
  const recording = () => {};
  recording.initialize = (initialized, random) => seen.push({ initialized, random });
  const nodes = ['a', 'b', 'c'].map((id, i) => ({ id, x: i * 20, y: 0, constraint: FREE }));
  const engine = new ConstrainedMotionEngine({ nodes, forces: [{ name: 'recorder', force: recording }], nodeOwnership: 'caller' });
  assert.equal(seen.length, 1);

  const reordered = [nodes[2], nodes[0], { id: 'late', x: 3, y: 3, constraint: FREE }];
  engine.setGraph(reordered);
  assert.equal(seen.length, 2, 'initialize ran again for the new graph');
  assert.deepEqual(seen[1].initialized.map((node) => node.id), ['c', 'a', 'late']);
  assert.equal(seen[1].random, seen[0].random, 'the same seeded random source is handed over');
  reordered.forEach((node, index) => assert.equal(node.index, index));
  assert.deepEqual(engine.nodeIds, ['c', 'a', 'late']);
  assert.equal(nodes[1].index, 1, 'a removed node keeps its last index and is no longer touched');
});

test('forces carry no stale cache after a graph change: the run equals a freshly built engine', () => {
  const sequence = [new Set(['n0', 'n1', 'n2']), new Set(['n0', 'n1', 'n2', 'n3', 'n4'])];

  // Engine A changes graph; engine B is built on the new graph from A's state, alpha and seed.
  const a = buildEngine({ expanded: sequence[0], seed: 5 });
  a.engine.tick(20);
  const next = graphFor(a.fixture, sequence[1], false);
  const stateAtChange = next.nodes.map((node) => (a.engine.nodeIds.includes(node.id) ? stateOf(node) : null));
  a.engine.setGraph(next.nodes, next.edges);
  const alphaAtChange = a.engine.alpha;

  const fixtureB = createProjectionFixture();
  const nodesB = next.nodes.map((node, index) => ({
    ...fixtureB.pool.get(node.id),
    x: node.x,
    y: node.y,
    vx: stateAtChange[index]?.vx ?? 0,
    vy: stateAtChange[index]?.vy ?? 0,
  }));
  const forcesB = createProjectionForces();
  primeLinkForce(forcesB, nodesB);
  const b = new ConstrainedMotionEngine({ nodes: nodesB, forces: forcesB, nodeOwnership: 'caller', seed: 5, alpha: alphaAtChange });

  a.engine.tick(40);
  b.tick(40);
  assert.deepEqual(a.engine.snapshot(), b.snapshot());
});

test('a collision radius change on a surviving node reaches forceCollide through re-initialization', () => {
  const nodes = [
    { id: 'a', x: 0, y: 0, radius: 6, constraint: FREE },
    { id: 'b', x: 8, y: 0, radius: 6, constraint: FREE },
  ];
  const engine = new ConstrainedMotionEngine({
    nodes,
    forces: [{ name: 'collide', force: forceCollide().radius((node) => node.radius) }],
    nodeOwnership: 'caller',
  });
  engine.tick();
  assert.ok(Math.abs(nodes[0].vx) > 0, 'overlapping nodes are pushed apart');

  nodes[0].radius = 1;
  nodes[1].radius = 1;
  nodes[0].x = 0; nodes[1].x = 8; nodes[0].vx = nodes[1].vx = 0;
  engine.setGraph(nodes);
  engine.tick();
  assert.equal(nodes[0].vx, 0, 'forceCollide uses the new radii, not the cached ones');
  assert.equal(nodes[1].vx, 0);
});

test('copy ownership refreshes a surviving node radius from the supplied entry', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [{ id: 'a', x: 0, y: 0, radius: 6, constraint: FREE }, { id: 'b', x: 30, y: 0, constraint: FREE }],
  });
  engine.setGraph([{ id: 'a', radius: 9 }, { id: 'b' }]);
  assert.equal(engine.getNode('a').radius, 9);
  assert.equal(engine.getNode('b').radius, undefined);
  assert.equal(engine.getNode('a').x, 0, 'copy-mode survivors keep the engine state; supplied coordinates are not needed');
});

test('a surviving id supplied as a different object is adopted with its engine state', () => {
  const { engine, nodes } = buildEngine();
  engine.tick(30);
  const original = nodes[4];
  const state = stateOf(original);
  const replacement = { id: original.id, parentId: original.parentId, depth: original.depth, radius: 5, label: 'rebuilt' };
  const report = engine.setGraph(nodes.map((node) => (node === original ? replacement : node)));
  assert.deepEqual(report.adopted, [original.id]);
  assert.equal(engine.getNode(original.id), replacement);
  assert.deepEqual(stateOf(replacement), state, 'the replacement receives the engine position and velocity');
  assert.equal(replacement.label, 'rebuilt');
  engine.tick(20);
  assert.deepEqual(stateOf(original), state, 'the released object is no longer written');
  assert.notDeepEqual(stateOf(replacement), state);
});

test('a surviving node that supplies a different base constraint has its layout replaced, and is reported', () => {
  const { engine, nodes } = buildEngine();
  const replacement = nodes.map((node) => (node.id === 'n1' ? { ...node, constraint: { type: 'axisX', x: 4 } } : node));
  const report = engine.setGraph(replacement);
  assert.deepEqual(report.baseReplaced, ['n1']);
  assert.deepEqual(engine.getNodeState('n1').layers.base, { type: 'axisX', x: 4 });
  assert.equal(engine.getNode('n1').x, 4, 'the node follows its new layout constraint');
  // An identical constraint, or none, is not a replacement.
  const same = engine.setGraph(replacement.map((node) => (node.id === 'n0' ? { ...node, constraint: { type: 'locked', x: 0, y: 0 } } : node)));
  assert.deepEqual(same.baseReplaced, []);
  // An invalid replacement is rejected before anything changes.
  const before = engine.snapshot();
  assert.throws(() => engine.setGraph(replacement.map((node) => (node.id === 'n1' ? { ...node, constraint: { type: 'ring', cx: 0, cy: 0, radius: 0 } } : node))), /greater than zero/);
  assert.deepEqual(engine.snapshot(), before);
  assert.deepEqual(engine.getNodeState('n1').layers.base, { type: 'axisX', x: 4 });
});

test('a rejected graph leaves the engine and every supplied object untouched', () => {
  const { engine, nodes, edges } = buildEngine({ hardEdges: true });
  engine.tick(15);
  engine.setUserConstraint('n1', { type: 'locked', x: 27, y: 0 });
  const before = engine.snapshot();
  const order = engine.nodeIds;
  const edgesBefore = engine.edgeReport();
  const indexes = nodes.map((node) => node.index);

  const f1 = { id: 'f1', x: 1, y: 1, constraint: FREE };
  const f2 = { id: 'f2', x: 2, y: 2, constraint: FREE };
  const rejections = [
    ['an empty graph', [], [], /non-empty/],
    ['a duplicate node id', [...nodes, { id: 'n1', x: 0, y: 0, constraint: FREE }], edges, /more than once/],
    ['an edge to an unknown node', nodes, [...edges, { id: 'x', parent: 'n1', child: 'ghost', length: 5 }], /unknown child/],
    ['a hard-edge cycle', [...nodes, f1, f2], [...edges,
      { id: 'c1', parent: 'f1', child: 'f2', length: 5 }, { id: 'c2', parent: 'f2', child: 'f1', length: 5 }], /cycle/],
    ['a node with two hard parents', nodes, [...edges, { id: 'dup', parent: 'n2', child: 'n3', length: 9 }], /two hard parent edges/],
    ['a new node without a constraint', [...nodes, { id: 'bare', x: 0, y: 0 }], edges, /no constraint/],
    ['a non-finite coordinate', [...nodes, { id: 'nan', x: NaN, y: 0, constraint: FREE }], edges, /finite x and y/],
    ['an edge length of zero', nodes, edges.map((edge, i) => (i === 0 ? { ...edge, length: 0 } : edge)), /greater than zero/],
  ];
  for (const [label, graphNodes, graphEdges, pattern] of rejections) {
    assert.throws(() => engine.setGraph(graphNodes, graphEdges), pattern, label);
    assert.deepEqual(engine.snapshot(), before, `${label}: positions and velocities unchanged`);
    assert.deepEqual(engine.nodeIds, order, `${label}: node set unchanged`);
    assert.deepEqual(engine.edgeReport(), edgesBefore, `${label}: edges unchanged`);
    assert.deepEqual(nodes.map((node) => node.index), indexes, `${label}: node indexes unchanged`);
  }
  for (const rejected of [f1, f2]) {
    assert.equal(rejected.index, undefined, 'a rejected new node object is not written');
    assert.equal(rejected.vx, undefined);
  }
  assert.equal(engine.getEffectiveDescriptor('n1').type, 'locked', 'the lock survives the rejections');
  assert.equal(engine.lockStore.getLock('n1').status, 'active');
  engine.tick(5);
  assert.ok(engine.lastResiduals.withinTolerance);
});

test('a new hard edge re-evaluates surviving locks: one it can satisfy applies, one it cannot is dormant with the reason', () => {
  const nodes = () => [
    { id: 'parent', x: 0, y: 0, constraint: FREE },
    { id: 'child', x: 40, y: 0, constraint: FREE },
  ];
  // Only the child is locked: the new edge's piece hangs from it, so the lock still applies (IK-1).
  const hanging = new ConstrainedMotionEngine({ nodes: nodes(), nodeOwnership: 'caller' });
  hanging.setUserConstraint('child', { type: 'locked', x: 40, y: 0 });
  const grown = hanging.setGraph(hanging.nodes, [{ id: 'e', parent: 'parent', child: 'child', length: 40 }]);
  assert.deepEqual(grown.locks, { created: [], active: 1, dormant: 0 });
  assert.deepEqual(hanging.describeFreedom('parent'), {
    nodeId: 'parent', degreesOfFreedom: 1, kind: 'articulated', parent: 'child', edgeId: 'e', reversed: true,
  });
  assert.ok(hanging.edgeReport().every((edge) => edge.lengthResidual < 1e-9));

  // Both ends locked earlier, 40 px apart, and the new edge is 30 px: the tree system is authoritative,
  // so the graph is accepted, the later lock goes dormant, and the edge is never broken to honor it.
  const engine = new ConstrainedMotionEngine({ nodes: nodes(), nodeOwnership: 'caller' });
  engine.setUserConstraint('parent', { type: 'locked', x: 0, y: 0 });
  engine.setUserConstraint('child', { type: 'locked', x: 40, y: 0 });
  const report = engine.setGraph(engine.nodes, [{ id: 'e', parent: 'parent', child: 'child', length: 30 }]);
  assert.equal(engine.edgeReport().length, 1, 'the graph is accepted: the tree system is authoritative');
  assert.deepEqual(report.locks, { created: [], active: 1, dormant: 1 });
  const lock = engine.lockStore.getLock('child');
  assert.equal(lock.status, 'dormant');
  assert.equal(lock.dormantReason.code, 'LOCK_CONFLICTS_WITH_EARLIER_LOCK');
  assert.equal(lock.dormantReason.details.requiredLength, 30);
  assert.deepEqual(lock.position, { x: 40, y: 0 }, 'the lock is kept, unchanged');
  assert.notEqual(engine.getEffectiveDescriptor('child').type, 'locked');
  assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual < 1e-9), 'the hard edge is never broken to honor a lock');

  // Moving the earlier lock where the edge allows makes the later one possible again.
  engine.lockNode('parent', { x: 10, y: 0 });
  assert.equal(engine.lockStore.getLock('child').status, 'active');
  assert.deepEqual([engine.getNode('child').x, engine.getNode('child').y], [40, 0]);
});

test('hard edges: unchanged edges are not re-placed, new and changed edges are derived from the parent', () => {
  const { engine, fixture } = buildEngine({ hardEdges: true });
  engine.tick(60);
  const before = stateById(engine);

  const grown = graphFor(fixture, new Set(['n0', 'n1', 'n2', 'n3']), true);
  const report = engine.setGraph(grown.nodes, grown.edges);
  assert.deepEqual(report.edges.added, ['e:n3>n7', 'e:n3>n8']);
  assert.deepEqual(report.edges.changed, []);
  assert.equal(report.edges.retained.length, 6);
  assert.deepEqual(report.edges.rederived, ['e:n3>n7', 'e:n3>n8']);

  for (const [id, state] of before) {
    const now = engine.getNode(id);
    assert.equal(now.x, state.x, `${id} x unchanged`);
    assert.equal(now.y, state.y, `${id} y unchanged`);
    assert.ok(Number.isFinite(now.vx) && Number.isFinite(now.vy));
  }
  // Positions are kept exactly. Velocities of a hard-edge component whose membership changed are
  // re-projected as a whole (new rods join the component), so they are only required to be permitted.
  assert.ok(engine.lastResiduals.maxEdgeVelocityResidual < 1e-9);
  for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual < 1e-9, `${edge.id} length ${edge.lengthResidual}`);
  assert.ok(engine.lastResiduals.withinTolerance);

  // Same edge id with a new length: re-placed at the new length. Its subtree follows.
  const longer = grown.edges.map((edge) => (edge.id === 'e:n0>n1' ? { ...edge, length: 90 } : edge));
  const changed = engine.setGraph(grown.nodes, longer);
  assert.deepEqual(changed.edges.changed, ['e:n0>n1']);
  assert.deepEqual(changed.edges.rederived, ['e:n0>n1', 'e:n1>n3', 'e:n1>n4', 'e:n3>n7', 'e:n3>n8']);
  for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual < 1e-9, `${edge.id} length ${edge.lengthResidual}`);
  assert.ok(Math.abs(Math.hypot(engine.getNode('n1').x, engine.getNode('n1').y) - 90) < 1e-9);
});

test('a hard-edge component that a graph change does not touch keeps its velocities', () => {
  const edge = (id, parent, child, length) => ({ id, parent, child, length });
  const nodes = [
    { id: 'a0', x: 0, y: 0, constraint: { type: 'locked', x: 0, y: 0 } },
    { id: 'a1', x: 30, y: 0, constraint: FREE },
    { id: 'a2', x: 30, y: 30, vx: 1, constraint: FREE },
    { id: 'b0', x: 200, y: 50, vx: 2, vy: -1, constraint: FREE },
    { id: 'b1', x: 230, y: 50, vx: 0.5, vy: 3, constraint: FREE },
    { id: 'b2', x: 230, y: 80, vx: -1, vy: 1, constraint: FREE },
  ];
  const edges = [edge('a01', 'a0', 'a1', 30), edge('a12', 'a1', 'a2', 30), edge('b01', 'b0', 'b1', 30), edge('b12', 'b1', 'b2', 30)];
  const engine = new ConstrainedMotionEngine({ nodes, edges, nodeOwnership: 'caller' });
  const untouched = ['b0', 'b1', 'b2'].map((id) => ({ id, ...stateOf(engine.getNode(id)) }));
  engine.setGraph([...nodes, { id: 'a3', x: 60, y: 30, constraint: FREE }], [...edges, edge('a23', 'a2', 'a3', 30)]);
  for (const before of untouched) {
    const now = stateOf(engine.getNode(before.id));
    assert.equal(now.x, before.x);
    assert.equal(now.y, before.y);
    assert.ok(Math.abs(now.vx - before.vx) < 1e-9 && Math.abs(now.vy - before.vy) < 1e-9, `${before.id} velocity preserved`);
  }
  assert.ok(engine.lastResiduals.withinTolerance);
});

test('expanding and collapsing a projection repeatedly keeps every invariant and stays deterministic', () => {
  const steps = 36;
  const run = () => {
    const pick = makeSequence(77);
    const { engine, fixture } = buildEngine({ hardEdges: true, expanded: new Set(['n0']), count: 127 });
    const expanded = new Set(['n0']);
    const history = [];
    for (let step = 0; step < steps; step += 1) {
      const visible = fixture.project(expanded).nodes.map((node) => node.id);
      const target = visible[Math.floor(pick() * visible.length)];
      if (fixture.children(target).length > 0) {
        if (expanded.has(target)) {
          // Collapse removes the whole expanded subtree below it.
          const drop = (id) => { for (const child of fixture.children(id)) { expanded.delete(child); drop(child); } };
          expanded.delete(target);
          drop(target);
        } else {
          expanded.add(target);
        }
      }
      const { nodes, edges } = graphFor(fixture, expanded, true);
      engine.setGraph(nodes, edges, { reheat: 0.6 });
      engine.tick(12);

      assert.deepEqual(engine.nodeIds, nodes.map((node) => node.id), `step ${step}: node set follows the tree system`);
      nodes.forEach((node, index) => {
        assert.equal(engine.getNode(node.id), node, `step ${step}: ${node.id} identity`);
        assert.equal(node.index, index, `step ${step}: ${node.id} index`);
        assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.vx) && Number.isFinite(node.vy));
      });
      assert.equal(engine.edgeReport().length, edges.length, `step ${step}: every edge is present`);
      for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual < 1e-9, `step ${step}: ${edge.id}`);
      assert.ok(engine.lastResiduals.withinTolerance, `step ${step}: residuals`);
      history.push(engine.snapshot());
    }
    return history;
  };
  assert.deepEqual(run(), run(), 'identical update sequences give identical results');
});

test('collapse then re-expand restores the same node objects at fresh deterministic positions', () => {
  const { engine, fixture } = buildEngine({ expanded: new Set(['n0', 'n1', 'n2']) });
  const n3 = fixture.pool.get('n3');
  const open = graphFor(fixture, new Set(['n0', 'n1', 'n2', 'n1']), false);
  assert.ok(open.nodes.includes(n3));
  engine.setGraph(open.nodes, []);
  engine.tick(10);
  const closed = graphFor(fixture, new Set(['n0', 'n2']), false);
  const report = engine.setGraph(closed.nodes, []);
  assert.ok(report.removed.some((entry) => entry.id === 'n3'));
  engine.tick(5);
  const reopened = engine.setGraph(open.nodes, []);
  assert.ok(reopened.added.includes('n3'));
  assert.equal(engine.getNode('n3'), n3, 'the pooled object is reused');
  assert.equal(engine.getNodeState('n3').layers.user, null);
});

test('setGraph can reheat and emits a graph event with its report', () => {
  const { engine, fixture } = buildEngine();
  engine.tick(300);
  assert.ok(engine.alpha < 0.5);
  const reports = [];
  engine.on('graph', (report) => reports.push(report));
  const grown = graphFor(fixture, new Set(['n0', 'n1', 'n2', 'n3']), false);
  const report = engine.setGraph(grown.nodes, grown.edges, { reheat: 0.8 });
  assert.equal(engine.alpha, 0.8);
  assert.equal(engine.running, true);
  assert.deepEqual(reports, [report]);
  assert.throws(() => engine.setGraph(grown.nodes, [], { reheat: 2 }), /alpha in \[0, 1\]/);
  assert.throws(() => engine.setGraph(grown.nodes, [], { reheats: 1 }), /Unknown setGraph option/);
  assert.equal(reports.length, 1);
});

test('after a graph change forces count as unmeasured until a tick has run', () => {
  const { engine, fixture } = buildEngine();
  engine.tick(2000);
  assert.equal(engine.isSettled(), true);
  const grown = graphFor(fixture, new Set(['n0', 'n1', 'n2', 'n3']), false);
  engine.setGraph(grown.nodes, grown.edges);
  assert.equal(engine.lastForceImpulse, Infinity);
  assert.equal(engine.isSettled(), false);
});

test('the D3 forces run on the new graph: charge repels new nodes and the link force resolves new links', () => {
  const forces = createProjectionForces();
  const fixture = createProjectionFixture();
  const first = fixture.project(new Set(['n0', 'n1', 'n2']));
  primeLinkForce(forces, first.nodes);
  const engine = new ConstrainedMotionEngine({ nodes: first.nodes, forces, nodeOwnership: 'caller' });
  const grown = fixture.project(new Set(['n0', 'n1', 'n2', 'n3']));
  engine.setGraph(grown.nodes, []);
  const link = forces.find(({ name }) => name === 'link').force;
  const sources = link.links().map((entry) => `${entry.source.id}>${entry.target.id}`);
  assert.ok(sources.includes('n3>n7') && sources.includes('n3>n8'), 'new links are resolved to current node objects');
  for (const entry of link.links()) {
    assert.equal(engine.getNode(entry.source.id), entry.source, 'no link points at a stale object');
    assert.equal(engine.getNode(entry.target.id), entry.target);
  }
  const start = engine.snapshot();
  engine.tick(20);
  const moved = engine.snapshot().filter((state, index) => Math.hypot(state.x - start[index].x, state.y - start[index].y) > 0.01);
  assert.ok(moved.length >= engine.nodeIds.length - 1);

  // Removing nodes drops their links as well.
  engine.setGraph(first.nodes, []);
  assert.equal(link.links().length, first.nodes.length - 1);
  assert.ok(link.links().every((entry) => engine.nodeIds.includes(entry.source.id) && engine.nodeIds.includes(entry.target.id)));
});

test('a graph change with a manyBody strength accessor re-evaluates strengths for the new indexes', () => {
  const strengths = [];
  const charge = forceManyBody().strength((node, index) => {
    strengths.push([node.id, index]);
    return -10;
  });
  const nodes = ['a', 'b', 'c'].map((id, i) => ({ id, x: i * 10, y: 0, constraint: FREE }));
  const engine = new ConstrainedMotionEngine({ nodes, forces: [{ name: 'charge', force: charge }], nodeOwnership: 'caller' });
  strengths.length = 0;
  engine.setGraph([nodes[2], nodes[0], { id: 'd', x: 5, y: 5, constraint: FREE }]);
  assert.deepEqual(strengths, [['c', 0], ['a', 1], ['d', 2]]);
});

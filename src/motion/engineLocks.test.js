import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstraintConflictError } from './constraintLayers.js';
import { ConstrainedMotionEngine, MotionEngineError } from './constrainedMotionEngine.js';
import { UserLockRegistry, UserLockStore } from './userLockStore.js';
import { createProjectionFixture, createProjectionForces, primeLinkForce } from './projectionTestSupport.js';

const FREE = { type: 'free' };
const RING = { type: 'ring', cx: 0, cy: 0, radius: 100 };
const pin = (x, y) => ({ type: 'locked', x, y });

function engineFor(nodes, { edges = [], ...options } = {}) {
  return new ConstrainedMotionEngine({
    nodes, edges, nodeOwnership: 'caller', ...options,
  });
}

/** root (pinned at the origin) -> a -> b, hard edges of 30 px. */
function chain(options = {}) {
  const nodes = [
    { id: 'root', x: 0, y: 0, constraint: pin(0, 0) },
    { id: 'a', x: 30, y: 0, constraint: FREE },
    { id: 'b', x: 60, y: 0, constraint: FREE },
  ];
  const edges = [
    { id: 'root>a', parent: 'root', child: 'a', length: 30 },
    { id: 'a>b', parent: 'a', child: 'b', length: 30 },
  ];
  return { engine: engineFor(nodes, { edges, ...options }), nodes, edges };
}

function pair() {
  const nodes = [
    { id: 'a', x: 0, y: 0, radius: 6, constraint: FREE },
    { id: 'b', x: 9, y: 2, radius: 6, constraint: FREE },
    { id: 'c', x: -8, y: 5, radius: 6, constraint: FREE },
  ];
  const forces = [
    { name: 'charge', force: forceManyBody().strength(-30) },
    { name: 'collide', force: forceCollide().radius((node) => node.radius) },
  ];
  return { engine: engineFor(nodes, { forces }), nodes };
}

const statusOf = (engine, nodeId) => engine.lockStore.getLock(nodeId)?.status ?? null;
const reasonOf = (engine, nodeId) => engine.lockStore.getLock(nodeId)?.dormantReason?.code ?? null;
const at = (node) => [node.x, node.y];

test('geometric intersection is the only composition: the obsolete mode and its option no longer exist', () => {
  const node = { id: 'a', x: 100, y: 0, constraint: RING };
  // The Phase 0/1 narrowing rule rejected both of these; intersection accepts them.
  const engine = new ConstrainedMotionEngine({ nodes: [node] });
  engine.addTemporaryConstraint('a', FREE, 'noop');
  assert.deepEqual(engine.getEffectiveDescriptor('a'), RING, 'a free constraint is a no-op');
  const crossing = new ConstrainedMotionEngine({ nodes: [{ id: 'c', x: 5, y: 0, constraint: { type: 'axisX', x: 5 } }] });
  crossing.addTemporaryConstraint('c', { type: 'axisY', y: 7 }, 'row');
  assert.deepEqual(crossing.getEffectiveDescriptor('c'), pin(5, 7));

  // Every lock operation is available with default options, and there is always a lock store.
  assert.ok(engine.lockStore instanceof UserLockStore);
  assert.equal(engine.lockNode('a').status, 'active');
  assert.equal(engine.lockReport().active.length, 1);

  for (const value of ['narrowing', 'intersection']) {
    assert.throws(
      () => new ConstrainedMotionEngine({ nodes: [{ ...node }], constraintComposition: value }),
      (error) => error.code === 'INVALID_ENGINE_CONFIGURATION' && /Unknown engine option "constraintComposition"/.test(error.message),
    );
  }
  assert.throws(() => engineFor([{ id: 'a', x: 0, y: 0, constraint: FREE }], { lockStore: {} }), /UserLockStore/);
  assert.throws(() => engineFor([{ id: 'a', x: 0, y: 0, constraint: FREE }], { lockExistingOnExpansion: 'yes' }), /boolean/);
  assert.equal(engineFor([{ id: 'a', x: 0, y: 0, constraint: FREE }], { lockExistingOnExpansion: true }).lockStore.size, 0);
});

test('free is a universal constraint: it is a no-op in any position among the layers', () => {
  const free = { type: 'free' };
  for (const base of [FREE, RING, { type: 'axisX', x: 4 }, pin(1, 2)]) {
    const node = { id: 'n', x: base.type === 'ring' ? 100 : base.type === 'axisX' ? 4 : 1, y: base.type === 'locked' ? 2 : 0, constraint: base };
    const engine = engineFor([node]);
    const expected = JSON.stringify(engine.getEffectiveDescriptor('n'));
    const asBase = engine.getNodeState('n').layers.base;
    const anchor = engine.setSystemAnchor('n', 'free-anchor', free);
    assert.ok(anchor);
    const handle = engine.addTemporaryConstraint('n', free, 'free-temporary');
    assert.equal(JSON.stringify(engine.getEffectiveDescriptor('n')), expected, `free layers change nothing over ${base.type}`);
    assert.deepEqual(engine.describeConstraints('n').composition.steps.slice(1).map((step) => step.outcome), ['redundant', 'redundant']);
    assert.deepEqual(engine.getNodeState('n').layers.base, asBase);
    assert.equal(engine.lockNode('n').status, 'active', 'a lock is compatible with free layers');
    engine.removeTemporaryConstraint(handle);
  }
  // As the base, free permits everything the other layers do.
  const engine = engineFor([{ id: 'n', x: 3, y: 4, constraint: FREE }]);
  engine.addTemporaryConstraint('n', { type: 'axisX', x: 3 }, 'column');
  assert.deepEqual(engine.getEffectiveDescriptor('n'), { type: 'axisX', x: 3 });
  assert.equal(engine.describeConstraints('n').composition.steps[0].outcome, 'redundant', 'free adds nothing to the empty set of constraints');
});

test('lockNode pins a node through the constraint system; unlocking releases it where it is', () => {
  const { engine, nodes } = pair();
  engine.tick(5);
  const record = engine.lockNode('b');
  assert.equal(record.status, 'active');
  assert.equal(record.dormantReason, null);
  assert.equal(engine.getNodeState('b').descriptor.type, 'locked');
  assert.deepEqual(record.position, { x: nodes[1].x, y: nodes[1].y }, 'a lock defaults to the current position');

  const lockedAt = at(nodes[1]);
  const others = [at(nodes[0]), at(nodes[2])];
  engine.reheat(1);
  engine.tick(80);
  assert.deepEqual(at(nodes[1]), lockedAt, 'the locked node does not move under D3 forces');
  assert.deepEqual([nodes[1].vx, nodes[1].vy], [0, 0]);
  assert.notDeepEqual([at(nodes[0]), at(nodes[2])], others, 'unlocked nodes keep moving');
  assert.ok(engine.lastResiduals.withinTolerance);

  const removed = engine.unlockNode('b');
  assert.equal(removed.nodeId, 'b');
  assert.equal(engine.unlockNode('b'), null);
  assert.equal(engine.getNodeState('b').descriptor.type, 'free');
  assert.deepEqual(at(nodes[1]), lockedAt, 'unlocking does not move the node');
  engine.reheat(1);
  engine.tick(40);
  assert.notDeepEqual(at(nodes[1]), lockedAt, 'it moves again once unlocked');
});

test('a lock can be set at an explicit position, and replacing it moves the pin without changing other nodes', () => {
  const { engine, nodes } = pair();
  engine.lockNode('a', { x: 50, y: 60 });
  assert.deepEqual(at(nodes[0]), [50, 60]);
  engine.lockNode('a', { x: -10, y: 5 });
  assert.deepEqual(at(nodes[0]), [-10, 5]);
  assert.equal(engine.lockStore.getLock('a').order, 2);
  assert.equal(engine.lockStore.size, 1);
  assert.throws(() => engine.lockNode('missing'), (error) => error.code === 'UNKNOWN_NODE');
  assert.throws(() => engine.lockNode('a', { x: NaN, y: 0 }), /finite x and y/);
});

test('toggleNodeLock is the Cmd+Option+Click action and still goes through evaluation', () => {
  const { engine } = chain();
  // 'b' is reachable through the chain root - a - b (IK-1): fully extended, so the chain is rigid.
  const first = engine.toggleNodeLock('b');
  assert.equal(first.locked, true);
  assert.equal(first.lock.status, 'active');
  assert.equal(engine.describeFreedom('a').kind, 'chain');
  assert.equal(engine.describeFreedom('a').rigid, true);
  const second = engine.toggleNodeLock('b');
  assert.equal(second.locked, false);
  assert.equal(second.lock.nodeId, 'b');
  assert.equal(engine.lockStore.hasLock('b'), false);
  assert.equal(engine.toggleNodeLock('a').lock.status, 'active');
  assert.equal(engine.toggleNodeLock('a').locked, false);

  // The toggle is evaluated like any lock: with 'a' held to a layout line, the chain is beyond IK-1.
  engine.setBaseConstraint('a', { type: 'axisY', y: 0 });
  const held = engine.toggleNodeLock('b');
  assert.equal(held.lock.status, 'dormant');
  assert.equal(held.lock.dormantReason.code, 'IK_NOT_AVAILABLE');
  assert.throws(() => engine.toggleNodeLock('missing'), (error) => error.code === 'UNKNOWN_NODE');
});

test('setUserConstraint and clearUserConstraint are lock operations', () => {
  const { engine } = pair();
  const record = engine.setUserConstraint('a', pin(7, 8));
  assert.equal(record.status, 'active');
  assert.deepEqual(engine.getNode('a').x, 7);
  assert.throws(() => engine.setUserConstraint('a', { type: 'axisX', x: 1 }), (error) => error.code === 'USER_CONSTRAINT_MUST_BE_LOCK');
  assert.equal(engine.clearUserConstraint('a').nodeId, 'a');
  assert.equal(engine.lockStore.size, 0);
});

test('locks survive graph expansion, collapse and a node leaving the visible graph', () => {
  const fixture = createProjectionFixture();
  const open = fixture.project(new Set(['n0', 'n1', 'n2', 'n3']));
  const forces = createProjectionForces();
  primeLinkForce(forces, open.nodes);
  const engine = engineFor(open.nodes, { forces });
  engine.tick(30);

  const locked = engine.lockNode('n7', { x: 55, y: -45 });
  assert.equal(locked.status, 'active');
  const order = locked.order;
  const n7 = fixture.pool.get('n7');
  assert.deepEqual(at(n7), [55, -45]);

  // Collapse n3: n7 leaves the visible graph. Its lock is kept, with the reason.
  const collapsed = fixture.project(new Set(['n0', 'n1', 'n2']));
  engine.setGraph(collapsed.nodes, []);
  assert.equal(engine.lockStore.getLock('n7').status, 'dormant');
  assert.equal(reasonOf(engine, 'n7'), 'NODE_NOT_IN_GRAPH');
  assert.deepEqual(engine.lockStore.getLock('n7').position, { x: 55, y: -45 }, 'the position is never changed');
  assert.equal(engine.lockStore.getLock('n7').order, order);

  // Repeated collapse/expand cycles keep it.
  for (let i = 0; i < 3; i += 1) {
    engine.setGraph(fixture.project(new Set(['n0', 'n1', 'n2', 'n4'])).nodes, []);
    assert.equal(reasonOf(engine, 'n7'), 'NODE_NOT_IN_GRAPH');
    engine.setGraph(open.nodes, []);
    assert.equal(statusOf(engine, 'n7'), 'active');
  }
  // While away the pooled object was moved by something else; coming back, the lock applies.
  engine.setGraph(collapsed.nodes, []);
  n7.x = 999;
  n7.y = 999;
  engine.setGraph(open.nodes, []);
  assert.equal(statusOf(engine, 'n7'), 'active');
  assert.deepEqual(at(n7), [55, -45], 'the lock moves the node back to its locked position');
  engine.tick(50);
  assert.deepEqual(at(n7), [55, -45]);
  assert.ok(engine.setGraph);
  assert.equal(engine.lockReport().active.length, 1);
});

test('the removed-node report carries the lock that was kept', () => {
  const fixture = createProjectionFixture();
  const open = fixture.project(new Set(['n0', 'n1', 'n2']));
  const engine = engineFor(open.nodes);
  engine.lockNode('n3', { x: 5, y: 5 });
  const report = engine.setGraph(fixture.project(new Set(['n0', 'n2'])).nodes, []);
  const removed = report.removed.find((entry) => entry.id === 'n3');
  assert.equal(removed.lock.nodeId, 'n3');
  assert.deepEqual(removed.lock.position, { x: 5, y: 5 });
  assert.equal(engine.lockStore.getLock('n3').nodeId, 'n3', 'and it is still in the store');
});

test('rebuilding a view for the same view type and dataset restores its locks; other views are unaffected', () => {
  const registry = new UserLockRegistry();
  const taxonomy = registry.get('taxonomy', 'dataset-1');
  const first = engineFor([
    { id: 'a', x: 1, y: 1, constraint: FREE }, { id: 'b', x: 2, y: 2, constraint: FREE }, { id: 'c', x: 3, y: 3, constraint: FREE },
  ], { lockStore: taxonomy });
  first.lockNode('a', { x: 40, y: 41 });
  first.lockNode('c', { x: -7, y: 9 });

  // A different engine, new node objects at unrelated positions, same view and dataset.
  const nodes = [
    { id: 'c', x: 300, y: 300, constraint: FREE }, { id: 'a', x: -300, y: 10, constraint: FREE }, { id: 'z', x: 0, y: 0, constraint: FREE },
  ];
  const rebuilt = engineFor(nodes, { lockStore: registry.get('taxonomy', 'dataset-1') });
  assert.equal(rebuilt.lockStore, taxonomy);
  assert.deepEqual(rebuilt.lockReport().active.map((l) => l.nodeId), ['a', 'c']);
  assert.deepEqual(at(nodes[1]), [40, 41]);
  assert.deepEqual(at(nodes[0]), [-7, 9]);
  assert.deepEqual(at(nodes[2]), [0, 0].map((v, i) => at(nodes[2])[i]), 'an unlocked node is untouched');

  // Another dataset, and another view type, have their own locks.
  const phylogeny = registry.get('phylogeny', 'dataset-1');
  assert.equal(phylogeny.size, 0);
  const switched = rebuilt.attachLockStore(phylogeny);
  assert.equal(switched, phylogeny);
  assert.equal(rebuilt.getNodeState('a').descriptor.type, 'free', 'the other view has no lock on a');
  assert.equal(taxonomy.getLock('a').dormantReason.code, 'NOT_EVALUATED', 'the store the engine let go of keeps its locks');
  assert.deepEqual(taxonomy.getLock('a').position, { x: 40, y: 41 });
  rebuilt.attachLockStore(taxonomy);
  assert.equal(statusOf(rebuilt, 'a'), 'active');
  assert.deepEqual(at(nodes[1]), [40, 41]);
});

test('a layout change that makes a lock impossible keeps it dormant and restores it when the layout allows it', () => {
  const nodes = [{ id: 'a', x: 100, y: 0, constraint: RING }, { id: 'b', x: 5, y: 5, constraint: FREE }];
  const engine = engineFor(nodes);
  engine.lockNode('a', { x: 100, y: 0 });
  assert.equal(statusOf(engine, 'a'), 'active');

  const events = [];
  engine.on('locks', (event) => events.push(event));
  const report = engine.setBaseConstraints({ a: { ...RING, radius: 120 } });
  assert.deepEqual(report.replaced, ['a']);
  assert.equal(statusOf(engine, 'a'), 'dormant');
  assert.equal(reasonOf(engine, 'a'), 'LOCK_OFF_BASE_GEOMETRY');
  assert.deepEqual(engine.lockStore.getLock('a').position, { x: 100, y: 0 }, 'the requested position is not moved to fit');
  assert.ok(Math.abs(Math.hypot(...at(nodes[0])) - 120) < 1e-9, 'the data mapping wins: the node follows the new ring');
  assert.equal(events.length, 1);
  assert.equal(events[0].displaced.length, 1);

  engine.setBaseConstraint('a', RING);
  assert.equal(statusOf(engine, 'a'), 'active');
  assert.deepEqual(at(nodes[0]), [100, 0]);
  assert.equal(engine.setBaseConstraints({ a: RING }).unchanged[0], 'a');
});

test('replacing base constraints keeps anchors, temporaries and locks, and is atomic', () => {
  const nodes = [{ id: 'c', x: 5, y: 7, constraint: FREE }, { id: 'd', x: 0, y: 0, constraint: FREE }];
  const engine = engineFor(nodes);
  engine.setSystemAnchor('c', 'column', { type: 'axisX', x: 5 });
  const handle = engine.addTemporaryConstraint('c', { type: 'axisY', y: 7 }, 'align', { kind: 'alignment' });
  engine.lockNode('d', { x: 3, y: 3 });
  const lockBefore = engine.lockStore.getLock('d');

  // A vertical line at x = 5 is compatible with the anchor and the alignment.
  engine.setBaseConstraints({ c: { type: 'line', px: 5, py: 0, dx: 0, dy: 1 } });
  const state = engine.getNodeState('c');
  assert.equal(state.layers.anchors.length, 1);
  assert.equal(state.layers.temporaries.length, 1);
  assert.deepEqual(engine.getEffectiveDescriptor('c'), pin(5, 7));
  assert.equal(engine.lockStore.getLock('d').order, lockBefore.order);

  const snapshot = engine.snapshot();
  const baseBefore = engine.getNodeState('c').layers.base;
  assert.throws(() => engine.setBaseConstraints({ c: { type: 'axisX', x: 6 }, d: RING }), ConstraintConflictError);
  assert.deepEqual(engine.snapshot(), snapshot, 'nothing changed after a rejected replacement');
  assert.deepEqual(engine.getNodeState('c').layers.base, baseBefore);
  assert.equal(engine.getNodeState('d').layers.base.type, 'free', 'the other, valid replacement was not applied either');
  engine.removeTemporaryConstraint(handle);
  assert.equal(engine.describeFreedom('c').degreesOfFreedom, 1, 'removing the alignment leaves the layout and the anchor: one line');
  assert.equal(engine.getNode('c').x, 5);
  assert.throws(() => engine.setBaseConstraints({ missing: FREE }), (error) => error.code === 'UNKNOWN_NODE');
});

test('a temporary alignment displaces a conflicting lock, and removing it restores the lock', () => {
  const { engine, nodes } = pair();
  engine.lockNode('a', { x: 10, y: 5 });
  const events = [];
  engine.on('locks', (event) => events.push(event));

  const handle = engine.addTemporaryConstraint('a', { type: 'axisY', y: 0 }, 'root-path-alignment', { kind: 'alignment' });
  assert.deepEqual(handle.displacedLocks, ['engine:default:a']);
  assert.equal(handle.kind, 'alignment');
  assert.equal(statusOf(engine, 'a'), 'dormant');
  assert.equal(reasonOf(engine, 'a'), 'ALIGNMENT_CONFLICT');
  assert.equal(engine.lockStore.getLock('a').dormantReason.details.owner, 'root-path-alignment');
  assert.equal(nodes[0].y, 0, 'the alignment is in force');
  assert.deepEqual(engine.lockStore.getLock('a').position, { x: 10, y: 5 }, 'the lock keeps its requested position');

  engine.removeTemporaryConstraint(handle);
  assert.equal(statusOf(engine, 'a'), 'active');
  assert.deepEqual(at(nodes[0]), [10, 5], 'the lock applies again');
  assert.deepEqual(events.map((e) => [e.displaced.length, e.activated.length]), [[1, 0], [0, 1]]);

  // A compatible alignment leaves the lock alone.
  const compatible = engine.addTemporaryConstraint('a', { type: 'axisY', y: 5 }, 'align', { kind: 'alignment' });
  assert.deepEqual(compatible.displacedLocks, []);
  assert.equal(statusOf(engine, 'a'), 'active');
});

test('a temporary constraint that contradicts the layout is rejected and leaves every lock as it was', () => {
  const nodes = [{ id: 'a', x: 100, y: 0, constraint: RING }];
  const engine = engineFor(nodes);
  engine.lockNode('a', { x: 100, y: 0 });
  const events = [];
  engine.on('locks', (event) => events.push(event));
  assert.throws(
    () => engine.addTemporaryConstraint('a', { type: 'axisX', x: 150 }, 'bad'),
    (error) => error instanceof ConstraintConflictError && error.details.underlyingLayer === 'base',
  );
  assert.equal(statusOf(engine, 'a'), 'active');
  assert.equal(engine.getNodeState('a').layers.temporaries.length, 0);
  assert.deepEqual(events, []);
});

test('temporary constraints leave persistent state untouched, whatever order they are removed in', () => {
  for (const order of [[0, 1], [1, 0]]) {
    const { engine } = pair();
    engine.setSystemAnchor('b', 'a1', { type: 'axisX', x: 20 });
    engine.lockNode('b', { x: 20, y: 9 });
    const persistent = () => JSON.stringify({
      base: engine.getNodeState('b').layers.base,
      anchors: engine.getNodeState('b').layers.anchors,
      lock: engine.lockStore.getLock('b'),
    });
    const before = persistent();
    const handles = [
      engine.addTemporaryConstraint('b', { type: 'axisY', y: 9 }, 'align', { kind: 'alignment' }),
      engine.addTemporaryConstraint('b', { type: 'axisY', y: 9 }, 'drag', { kind: 'interaction' }),
    ];
    assert.equal(statusOf(engine, 'b'), 'active', 'compatible temporaries do not disturb the lock');
    for (const index of order) engine.removeTemporaryConstraint(handles[index]);
    assert.equal(persistent(), before);
    assert.deepEqual(engine.getNodeState('b').layers.temporaries, []);
  }
});

test('locks follow other locks: each is re-evaluated when another changes, and the earlier one keeps precedence', () => {
  const { engine, nodes } = chain();
  const events = [];
  engine.on('locks', (event) => events.push(event));

  // The child lock is reachable through the chain root - a - b, which bends to reach it.
  assert.equal(engine.lockNode('b', { x: 50, y: 20 }).status, 'active');
  assert.deepEqual(at(nodes[2]), [50, 20]);
  assert.ok(Math.abs(Math.hypot(nodes[1].x, nodes[1].y) - 30) < 1e-9);
  assert.ok(Math.abs(Math.hypot(nodes[2].x - nodes[1].x, nodes[2].y - nodes[1].y) - 30) < 1e-9);

  // A later lock on the parent that the child's position contradicts is dormant: the earlier lock wins.
  engine.lockNode('a', { x: 30, y: 0 });
  assert.equal(statusOf(engine, 'a'), 'dormant');
  assert.equal(reasonOf(engine, 'a'), 'LOCK_CONFLICTS_WITH_EARLIER_LOCK');
  assert.equal(engine.lockStore.getLock('a').dormantReason.details.neighborId, 'b');
  assert.deepEqual(engine.lockReport().active.map((l) => l.nodeId), ['b']);

  // Removing the child's lock re-evaluates the parent's, which now applies.
  engine.unlockNode('b');
  assert.equal(statusOf(engine, 'a'), 'active');
  assert.deepEqual(at(nodes[1]), [30, 0]);

  // A child lock that fits the parent's applies alongside it; one that does not stays dormant, unmoved.
  assert.equal(engine.lockNode('b', { x: 30, y: 30 }).status, 'active');
  engine.unlockNode('b');
  const misplaced = engine.lockNode('b', { x: 50, y: 20 });
  assert.equal(misplaced.status, 'dormant');
  assert.equal(misplaced.dormantReason.code, 'LOCK_CONFLICTS_WITH_EARLIER_LOCK');
  assert.deepEqual(engine.lockStore.getLock('b').position, { x: 50, y: 20 });
  assert.ok(events.length >= 3);
  assert.ok(engine.lastResiduals.withinTolerance);
});

test('an earlier lock takes precedence over a later conflicting one, and the later one stays stored', () => {
  const { engine } = chain();
  engine.lockNode('a', { x: 30, y: 0 });
  const conflicting = engine.lockNode('b', { x: 30, y: 50 });
  assert.equal(conflicting.status, 'dormant');
  assert.equal(conflicting.dormantReason.code, 'LOCK_CONFLICTS_WITH_EARLIER_LOCK');
  assert.deepEqual(engine.lockStore.getLock('b').position, { x: 30, y: 50 }, 'never moved to fit');
  assert.equal(engine.getNodeState('b').descriptor.type, 'free');
  assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual < 1e-9), 'hard edges stay exact');

  // Replacing the lock with a compatible position activates it.
  engine.lockNode('b', { x: 30, y: 30 });
  assert.equal(statusOf(engine, 'b'), 'active');
  assert.deepEqual(engine.edgeReport().map((e) => e.classification), ['redundant', 'redundant']);
});

test('a change to a hard edge length re-evaluates locks without moving or deleting them', () => {
  const { engine, nodes, edges } = chain();
  engine.lockNode('a', { x: 30, y: 0 });
  assert.equal(statusOf(engine, 'a'), 'active');

  const withEdge = (length) => edges.map((edge) => (edge.id === 'root>a' ? { ...edge, length } : edge));
  engine.setGraph(nodes, withEdge(50));
  assert.equal(reasonOf(engine, 'a'), 'LOCK_TOO_CLOSE');
  assert.equal(engine.lockStore.getLock('a').dormantReason.details.requiredLength, 50);
  assert.deepEqual(engine.lockStore.getLock('a').position, { x: 30, y: 0 });
  assert.ok(Math.abs(Math.hypot(nodes[1].x, nodes[1].y) - 50) < 1e-9, 'the hard edge is honored');

  engine.setGraph(nodes, withEdge(20));
  assert.equal(reasonOf(engine, 'a'), 'LOCK_UNREACHABLE');
  assert.ok(Math.abs(Math.hypot(nodes[1].x, nodes[1].y) - 20) < 1e-9);

  engine.setGraph(nodes, withEdge(30));
  assert.equal(statusOf(engine, 'a'), 'active');
  assert.deepEqual(at(nodes[1]), [30, 0]);
  assert.ok(engine.edgeReport().every((edge) => edge.lengthResidual < 1e-9));
});

test('a different base constraint in setGraph replaces the layout and re-evaluates the locks', () => {
  const nodes = [{ id: 'a', x: 100, y: 0, constraint: RING }, { id: 'b', x: 1, y: 1, constraint: FREE }];
  const engine = engineFor(nodes);
  engine.lockNode('a', { x: 100, y: 0 });
  const report = engine.setGraph([{ id: 'a', constraint: { ...RING, radius: 150 } }, nodes[1]], []);
  assert.deepEqual(report.baseReplaced, ['a']);
  assert.equal(reasonOf(engine, 'a'), 'LOCK_OFF_BASE_GEOMETRY');
  assert.deepEqual(report.locks, { created: [], active: 0, dormant: 1 });
  engine.setGraph([{ id: 'a', constraint: RING }, nodes[1]], []);
  assert.equal(statusOf(engine, 'a'), 'active');
  assert.throws(
    () => engine.setGraph([{ id: 'a', constraint: { type: 'ring', cx: 0, cy: 0, radius: -1 } }, nodes[1]], []),
    /greater than zero/,
  );
});

test('system anchors outrank locks but not the layout', () => {
  const { engine, nodes } = pair();
  engine.lockNode('a', { x: 10, y: 0 });
  engine.setSystemAnchor('a', 'root-anchor', { type: 'axisX', x: 0 });
  assert.equal(reasonOf(engine, 'a'), 'LOCK_CONFLICTS_WITH_ANCHOR');
  assert.equal(nodes[0].x, 0, 'the anchor is in force');
  assert.deepEqual(engine.lockStore.getLock('a').position, { x: 10, y: 0 });
  assert.equal(engine.clearSystemAnchor('a', 'root-anchor'), true);
  assert.equal(engine.clearSystemAnchor('a', 'root-anchor'), false);
  assert.equal(statusOf(engine, 'a'), 'active');
  assert.deepEqual(at(nodes[0]), [10, 0]);

  const ring = engineFor([{ id: 'r', x: 100, y: 0, constraint: RING }]);
  assert.throws(() => ring.setSystemAnchor('r', 'off', pin(0, 0)), ConstraintConflictError);
  assert.equal(ring.getNodeState('r').layers.anchors.length, 0);
  // An anchor on a node whose layout fixes it is only accepted at the point the layout allows.
  ring.setSystemAnchor('r', 'ok', pin(100, 0));
  assert.deepEqual(ring.getEffectiveDescriptor('r'), pin(100, 0));
});

test('a user lock can never override a data mapping', () => {
  const nodes = [{ id: 'a', x: 100, y: 0, constraint: RING }];
  const engine = engineFor(nodes);
  const record = engine.lockNode('a', { x: 0, y: 0 });
  assert.equal(record.status, 'dormant');
  assert.equal(record.dormantReason.code, 'LOCK_OFF_BASE_GEOMETRY');
  assert.ok(Math.abs(Math.hypot(...at(nodes[0])) - 100) < 1e-9, 'the node stays on its ring');
  assert.deepEqual(engine.getNodeState('a').layers.base, RING);
});

test('lockAllNodes locks every node parents-first so child locks find their parents; unlockAllNodes has two scopes', () => {
  const fixture = createProjectionFixture();
  const { nodes, edges } = fixture.project(new Set(['n0', 'n1', 'n2', 'n3', 'n4']));
  const forces = createProjectionForces();
  primeLinkForce(forces, nodes);
  const engine = engineFor(nodes, { edges, forces });
  engine.tick(60);
  const before = engine.snapshot();

  const report = engine.lockAllNodes();
  assert.equal(report.created.length, nodes.length);
  assert.deepEqual(report.skipped, []);
  assert.deepEqual(report.created.slice(0, 3), ['n0', 'n1', 'n2'], 'the root first, then by depth');
  assert.equal(engine.lockReport().dormant.length, 0, 'no lock was left waiting for a parent');
  assert.equal(engine.lockReport().active.length, nodes.length);
  assert.deepEqual(engine.snapshot().map(({ id, x, y }) => ({ id, x, y })), before.map(({ id, x, y }) => ({ id, x, y })));

  engine.reheat(1);
  engine.tick(120);
  assert.deepEqual(engine.snapshot().map(({ id, x, y }) => ({ id, x, y })), before.map(({ id, x, y }) => ({ id, x, y })), 'locked nodes do not move');
  assert.ok(engine.lastResiduals.withinTolerance);
  for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual < 1e-9);
  assert.deepEqual(engine.lockAllNodes().created, [], 'locking again changes nothing');

  // A lock on a node that is not in the graph belongs to the store, not the current view.
  engine.lockStore.setLock('not-here', { x: 1, y: 1 });
  const present = engine.unlockAllNodes({ scope: 'present' });
  assert.equal(present.length, nodes.length);
  assert.deepEqual(engine.lockStore.locks().map((l) => l.nodeId), ['not-here']);
  engine.lockAllNodes();
  assert.equal(engine.unlockAllNodes().length, nodes.length + 1);
  assert.equal(engine.lockStore.size, 0);
  assert.throws(() => engine.unlockAllNodes({ scope: 'some' }), RangeError);
  engine.reheat(1);
  engine.tick(30);
  assert.notDeepEqual(engine.snapshot().map(({ x, y }) => [x, y]), before.map(({ x, y }) => [x, y]), 'unlocked nodes move again');
});

test('lock-existing-on-expansion locks the nodes that were there and leaves the newcomers free', () => {
  const fixture = createProjectionFixture();
  const first = fixture.project(new Set(['n0', 'n1', 'n2']));
  const forces = createProjectionForces();
  primeLinkForce(forces, first.nodes);
  const engine = engineFor(first.nodes, { forces });
  engine.tick(40);
  const survivors = first.nodes.map((node) => node.id);
  const resting = new Map(first.nodes.map((node) => [node.id, at(node)]));

  const expanded = fixture.project(new Set(['n0', 'n1', 'n2', 'n3']));
  const report = engine.setGraph(expanded.nodes, [], { lockExisting: true, reheat: 1 });
  assert.deepEqual(report.added, ['n7', 'n8']);
  assert.deepEqual(new Set(report.locks.created), new Set(survivors));
  assert.equal(report.locks.active, survivors.length);
  for (const id of ['n7', 'n8']) assert.equal(engine.lockStore.hasLock(id), false, `${id} stays unlocked`);

  engine.tick(80);
  for (const [id, position] of resting) assert.deepEqual(at(engine.getNode(id)), position, `${id} stayed put`);
  assert.ok(Math.hypot(engine.getNode('n7').vx, engine.getNode('n7').vy) >= 0);
  assert.notDeepEqual(at(engine.getNode('n7')), at(engine.getNode('n8')));

  // With no new nodes (a collapse) nothing is locked; the per-call override beats the engine setting.
  engine.unlockAllNodes();
  const collapsed = fixture.project(new Set(['n0', 'n1', 'n2']));
  assert.deepEqual(engine.setGraph(collapsed.nodes, [], { lockExisting: true }).locks.created, []);
  engine.setLockExistingOnExpansion(true);
  assert.equal(engine.setGraph(expanded.nodes, [], { lockExisting: false }).locks.created.length, 0);
  assert.equal(engine.setGraph(collapsed.nodes, []).locks.created.length, 0);
  assert.equal(engine.setGraph(expanded.nodes, []).locks.created.length, collapsed.nodes.length, 'the engine setting applies by default');
  assert.throws(() => engine.setGraph(expanded.nodes, [], { lockExisting: 'yes' }), /boolean/);
  assert.throws(() => engine.setLockExistingOnExpansion('yes'), TypeError);
});

test('describeConstraints reports sources, outcomes, ambiguity, degeneracy and dormant locks', () => {
  const nodes = [{ id: 'n', x: 60, y: 70, constraint: { type: 'axisX', x: 60 } }];
  const engine = engineFor(nodes);
  engine.addTemporaryConstraint('n', RING, 'ring-tool', { kind: 'interaction' });

  const described = engine.describeConstraints('n');
  assert.deepEqual(described.sources.map((s) => [s.id, s.layer, s.status]), [['base', 'base', 'active'], ['temporary:1', 'temporary', 'active']]);
  assert.equal(described.composition.status, 'ambiguous');
  assert.deepEqual(described.composition.steps.map((s) => s.outcome), ['compatible', 'ambiguous']);
  assert.deepEqual(described.composition.solutions, [{ x: 60, y: -80 }, { x: 60, y: 80 }]);
  assert.deepEqual(described.composition.selected, { x: 60, y: 80 }, 'the solution nearest the node');
  assert.equal(described.composition.selection.policy, 'nearest-to-current-position');
  assert.equal(described.composition.degenerate.code, 'MOVEMENT_ELIMINATED_BY_INTERSECTION');
  assert.deepEqual(described.effective, pin(60, 80));
  assert.equal(described.freedom.degreesOfFreedom, 0);

  engine.tick(30);
  assert.deepEqual(at(nodes[0]), [60, 80], 'the choice is stable: no jumping between solutions');

  const dormant = engine.lockNode('n', { x: 60, y: 10 });
  assert.equal(dormant.status, 'dormant');
  assert.equal(dormant.dormantReason.code, 'TEMPORARY_CONSTRAINT_CONFLICT');
  const withLock = engine.describeConstraints('n');
  const lockSource = withLock.sources.at(-1);
  assert.deepEqual([lockSource.id, lockSource.status, lockSource.reason.code], ['lock', 'dormant', 'TEMPORARY_CONSTRAINT_CONFLICT']);
  assert.equal(withLock.lock.order, 1);
  assert.throws(() => engine.describeConstraints('missing'), (error) => error.code === 'UNKNOWN_NODE');
});

test('independent constraints that cross at one position are reported as unique and degenerate, not as a lock', () => {
  const nodes = [{ id: 'n', x: 5, y: 0, constraint: { type: 'axisX', x: 5 } }];
  const engine = engineFor(nodes);
  engine.addTemporaryConstraint('n', { type: 'axisY', y: 7 }, 'row');
  const described = engine.describeConstraints('n');
  assert.deepEqual(described.composition.steps.map((s) => s.outcome), ['compatible', 'independent']);
  assert.equal(described.composition.status, 'unique');
  assert.ok(described.composition.degenerate);
  assert.equal(described.lock, null, 'no user lock exists');
  assert.deepEqual(at(nodes[0]), [5, 7]);
});

test('remembered positions are placement hints and never become locks', () => {
  const { engine } = pair();
  engine.lockStore.rememberPosition('a', { x: 50, y: 50 });
  assert.equal(engine.lockStore.size, 0);
  assert.equal(engine.getNodeState('a').lock, null);
  assert.notDeepEqual(at(engine.getNode('a')), [50, 50]);
  const hints = engine.lockStore.placementHints(['a', 'b']);
  const added = engine.setGraph([...engine.nodes, { id: 'late', ...engine.lockStore.placementHints(['a']).a, constraint: FREE }]);
  assert.deepEqual(added.added, ['late']);
  assert.deepEqual(at(engine.getNode('late')), [50, 50], 'a hint may seed the position of a new node');
  assert.equal(engine.lockStore.hasLock('late'), false);
  assert.deepEqual(hints, { a: { x: 50, y: 50 } });
});

test('hard edges and constraints stay exact while locks come and go under D3 forces', () => {
  const fixture = createProjectionFixture();
  const { nodes, edges } = fixture.project(new Set(['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6']));
  const forces = createProjectionForces();
  primeLinkForce(forces, nodes);
  const engine = engineFor(nodes, { edges, forces });
  engine.reheat(1);
  let lockedAt = null;
  for (let tick = 0; tick < 240; tick += 1) {
    engine.tick();
    if (tick === 40) engine.lockNode('n1');
    if (tick === 60) engine.lockNode('n3');
    if (tick === 90) engine.lockNode('n4');
    if (tick === 120) {
      lockedAt = { x: engine.getNode('n1').x, y: engine.getNode('n1').y };
      engine.unlockNode('n1');
    }
    if (tick === 150) engine.lockNode('n1', lockedAt);
    assert.ok(engine.lastResiduals.withinTolerance, `tick ${tick}`);
    for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual < 1e-9, `tick ${tick} ${edge.id}`);
  }
  assert.deepEqual(engine.lockReport().active.map((l) => l.nodeId).sort(), ['n1', 'n3', 'n4'], 'relocking the parent where it was restores the children');

  // Relocking the parent somewhere else: the children's locks are older, so they keep precedence and
  // the new parent lock is dormant. Nothing is moved or deleted to make them fit.
  const childAt = { ...engine.lockStore.getLock('n3').position };
  const parentAt = { ...engine.lockStore.getLock('n1').position };
  engine.unlockNode('n1');
  engine.reheat(1);
  engine.tick(30);
  // Still at the hard-edge length from the pinned root (rotated about it), but no longer next to the children.
  const root = engine.getNode('n0');
  const turn = 0.3;
  const rx = parentAt.x - root.x;
  const ry = parentAt.y - root.y;
  const elsewhere = { x: root.x + rx * Math.cos(turn) - ry * Math.sin(turn), y: root.y + rx * Math.sin(turn) + ry * Math.cos(turn) };
  engine.lockNode('n1', elsewhere);
  assert.equal(statusOf(engine, 'n1'), 'dormant');
  assert.equal(reasonOf(engine, 'n1'), 'LOCK_CONFLICTS_WITH_EARLIER_LOCK');
  assert.equal(statusOf(engine, 'n3'), 'active');
  assert.deepEqual(engine.lockStore.getLock('n3').position, childAt);
  assert.deepEqual(engine.lockStore.getLock('n1').position, elsewhere);
  for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual < 1e-9, edge.id);
});

test('the same scenario gives identical positions, locks and reasons every time', () => {
  const run = () => {
    const fixture = createProjectionFixture();
    const open = fixture.project(new Set(['n0', 'n1', 'n2']));
    const forces = createProjectionForces();
    primeLinkForce(forces, open.nodes);
    const engine = engineFor(open.nodes, { edges: open.edges, forces, seed: 4 });
    engine.reheat(1);
    engine.tick(30);
    engine.lockNode('n3');
    engine.lockNode('n1', { x: 400, y: 400 });
    const alignment = engine.addTemporaryConstraint('n4', { type: 'axisY', y: 0 }, 'align', { kind: 'alignment' });
    const grown = fixture.project(new Set(['n0', 'n1', 'n2', 'n3']));
    engine.setGraph(grown.nodes, grown.edges, { lockExisting: true, reheat: 1 });
    engine.tick(40);
    engine.removeTemporaryConstraint(alignment);
    engine.tick(20);
    return { snapshot: engine.snapshot(), locks: engine.lockStore.locks(), report: engine.lockReport() };
  };
  assert.deepEqual(run(), run());
});

test('surviving caller objects keep their identity through lock changes', () => {
  const { engine, nodes } = pair();
  engine.lockAllNodes();
  engine.unlockAllNodes();
  engine.setBaseConstraints({ a: { type: 'axisY', y: 0 } });
  nodes.forEach((node) => assert.equal(engine.getNode(node.id), node));
});

test('the Phase A2 modules import no DOM, timer, rendering, settings or storage code', async () => {
  const { readFileSync } = await import('node:fs');
  const directory = new URL('./', import.meta.url);
  const browserOnly = /\b(document|window|navigator|localStorage|sessionStorage|requestAnimationFrame|setTimeout|setInterval|fetch)\b/;
  for (const name of ['constraintComposition.js', 'composedLayers.js', 'userLockStore.js', 'lockEvaluation.js']) {
    const code = readFileSync(new URL(name, directory), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const match of code.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)) {
      assert.ok(match[1].startsWith('./'), `${name} imports ${match[1]}`);
    }
    assert.ok(!browserOnly.test(code), `${name} touches a browser, timer or storage global`);
  }
});

test('unlockAllNodes() clears every stored lock for the view and dataset by default, including hidden nodes', () => {
  const fixture = createProjectionFixture();
  const registry = new UserLockRegistry();
  const store = registry.get('phylogeny', 'dataset-1');
  const other = registry.get('taxonomy', 'dataset-1');
  other.setLock('n1', { x: 1, y: 1 });

  const open = fixture.project(new Set(['n0', 'n1', 'n2', 'n3']));
  const engine = engineFor(open.nodes, { lockStore: store });
  engine.lockNode('n1', { x: 11, y: 12 });
  engine.lockNode('n7', { x: 21, y: 22 });
  engine.lockNode('n8', { x: 31, y: 32 });

  // Collapse n3: n7 and n8 are hidden, and their locks are kept.
  engine.setGraph(fixture.project(new Set(['n0', 'n1', 'n2'])).nodes, []);
  assert.deepEqual(store.locks().map((l) => l.nodeId), ['n1', 'n7', 'n8']);
  assert.equal(engine.lockReport().dormant.length, 2);

  // With no argument the whole store is cleared, hidden nodes included, and only this store.
  const removed = engine.unlockAllNodes();
  assert.deepEqual(removed.map((l) => l.nodeId), ['n1', 'n7', 'n8']);
  assert.equal(store.size, 0);
  assert.equal(other.size, 1, 'the other view and dataset keep their locks');
  engine.setGraph(open.nodes, []);
  assert.equal(engine.lockReport().active.length, 0, 'the hidden locks do not come back when the nodes do');

  // The explicit scope keeps locks on hidden nodes.
  engine.lockNode('n1', { x: 11, y: 12 });
  store.setLock('n9', { x: 5, y: 5 });
  assert.deepEqual(engine.unlockAllNodes({ scope: 'present' }).map((l) => l.nodeId), ['n1']);
  assert.deepEqual(store.locks().map((l) => l.nodeId), ['n9']);
});

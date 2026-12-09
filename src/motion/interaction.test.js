import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstraintConflictError } from './constraintLayers.js';
import { ConstrainedMotionEngine, MotionEngineError } from './constrainedMotionEngine.js';

const FREE = { type: 'free' };
const pin = (x, y) => ({ type: 'locked', x, y });
const RING = { type: 'ring', cx: 0, cy: 0, radius: 100 };

function engineFor(nodes, { edges = [], ...options } = {}) {
  return new ConstrainedMotionEngine({ nodes, edges, nodeOwnership: 'caller', ...options });
}

/** root (pinned at the origin) -> a -> b, hard edges of 30 px. */
function chain(options = {}) {
  const nodes = [
    { id: 'root', x: 0, y: 0, constraint: pin(0, 0) },
    { id: 'a', x: 30, y: 0, constraint: FREE },
    { id: 'b', x: 60, y: 0, constraint: FREE },
  ];
  const edges = [
    { id: 'ra', parent: 'root', child: 'a', length: 30 },
    { id: 'ab', parent: 'a', child: 'b', length: 30 },
  ];
  return { engine: engineFor(nodes, { edges, ...options }), nodes, edges };
}

function physics() {
  const nodes = [
    { id: 'x', x: 0, y: 0, radius: 6, constraint: FREE },
    { id: 'y', x: 9, y: 2, radius: 6, constraint: FREE },
    { id: 'z', x: -8, y: 5, radius: 6, constraint: FREE },
  ];
  const forces = [
    { name: 'charge', force: forceManyBody().strength(-30) },
    { name: 'collide', force: forceCollide().radius((node) => node.radius) },
  ];
  return { engine: engineFor(nodes, { forces }), nodes };
}

const at = (node) => [node.x, node.y];
const near = (actual, expected, tolerance = 1e-9, message) => {
  assert.ok(Math.abs(actual.x - expected.x) <= tolerance && Math.abs(actual.y - expected.y) <= tolerance,
    `${message ?? 'position'}: (${actual.x}, ${actual.y}) is not within ${tolerance} of (${expected.x}, ${expected.y})`);
};
const edgesExact = (engine, tolerance = 1e-9) => engine.edgeReport().every((edge) => edge.lengthResidual <= tolerance)
  && engine.edgeConflicts.length === 0 && engine.lastResiduals.withinTolerance;
const noise = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
};
/** The persistent state of a node that an interaction must leave exactly as it found it. */
function ownership(engine, id) {
  const { layers, lock } = engine.getNodeState(id);
  return {
    base: layers.base, anchors: layers.anchors, temporaries: layers.temporaries, lock,
  };
}

test('beginInteraction, moveInteraction and endInteraction need an interaction and finite numbers', () => {
  const { engine } = physics();
  assert.throws(() => engine.moveInteraction('x', 1, 1), (error) => error instanceof MotionEngineError && error.code === 'NO_INTERACTION');
  assert.throws(() => engine.endInteraction('x'), (error) => error.code === 'NO_INTERACTION');
  assert.throws(() => engine.beginInteraction('missing'), (error) => error.code === 'UNKNOWN_NODE');
  const begun = engine.beginInteraction('x');
  assert.deepEqual(engine.activeInteractions, ['x']);
  assert.throws(() => engine.beginInteraction('x'), (error) => error.code === 'INTERACTION_ACTIVE');
  for (const [x, y] of [[NaN, 0], [0, Infinity], ['1', 2], [undefined, 3], [null, 1]]) {
    assert.throws(() => engine.moveInteraction('x', x, y), TypeError, String([x, y]));
  }
  assert.deepEqual({ x: engine.getNode('x').x, y: engine.getNode('x').y }, begun.position, 'a rejected move changes nothing');
  engine.endInteraction('x');
  assert.deepEqual(engine.activeInteractions, []);
  assert.throws(() => engine.endInteraction('x'), (error) => error.code === 'NO_INTERACTION');
});

test('dragging a free node holds it against forces, moves it exactly, and releases it where it was dropped', () => {
  const { engine, nodes } = physics();
  engine.tick(5);
  const begun = engine.beginInteraction('y');
  assert.equal(begun.supported, true);
  assert.equal(begun.limitation, null);
  assert.deepEqual(begun.freedom, { kind: 'free', degreesOfFreedom: 2 });
  assert.equal(engine.getNodeState('y').layers.temporaries.length, 1);
  assert.equal(engine.getNodeState('y').layers.temporaries[0].kind, 'interaction');

  const held = at(nodes[1]);
  engine.reheat(1);
  engine.tick(40);
  assert.deepEqual(at(nodes[1]), held, 'forces do not move a dragged node');

  const result = engine.moveInteraction('y', 50, -20);
  assert.deepEqual(result.position, { x: 50, y: -20 });
  assert.deepEqual(at(nodes[1]), [50, -20], 'the caller-owned object is the node');
  assert.equal(result.clamped, false);
  assert.equal(result.reason, null);
  assert.equal(result.distance, 0);
  assert.equal(result.moved, true);
  assert.deepEqual(result.freedom, { kind: 'free', degreesOfFreedom: 2 });

  const others = [at(nodes[0]), at(nodes[2])];
  engine.tick(60);
  assert.deepEqual(at(nodes[1]), [50, -20]);
  assert.notDeepEqual([at(nodes[0]), at(nodes[2])], others, 'the other nodes keep responding to the dragged one');

  const ended = engine.endInteraction('y');
  assert.deepEqual(ended.position, { x: 50, y: -20 });
  assert.equal(ended.moves, 1);
  assert.equal(engine.getNodeState('y').layers.temporaries.length, 0);
  engine.reheat(1);
  engine.tick(40);
  assert.notDeepEqual(at(nodes[1]), [50, -20], 'the node is free again once released');
  assert.ok(engine.lastResiduals.withinTolerance);
});

test('ending an interaction restores the exact previous constraint ownership', () => {
  const nodes = [{ id: 'n', x: 5, y: 10, constraint: { type: 'axisY', y: 10 } }, { id: 'other', x: 0, y: 0, constraint: FREE }];
  const engine = engineFor(nodes);
  engine.setSystemAnchor('n', 'row', { type: 'axisY', y: 10 });
  const alignment = engine.addTemporaryConstraint('n', { type: 'axisY', y: 10 }, 'align', { kind: 'alignment' });
  engine.lockNode('n', { x: 5, y: 10 });
  const before = ownership(engine, 'n');
  const descriptorBefore = engine.getEffectiveDescriptor('n');
  const lockRecord = engine.lockStore.getLock('n');
  const store = JSON.stringify(engine.lockStore.serialize());

  engine.beginInteraction('n');
  assert.equal(engine.getNodeState('n').layers.temporaries.length, 2, 'the interaction adds one temporary constraint');
  engine.moveInteraction('n', 200, 90);
  engine.moveInteraction('n', -40, 10);
  engine.endInteraction('n');

  const after = ownership(engine, 'n');
  assert.equal(after.base, before.base, 'the identical base object');
  assert.deepEqual(after.anchors, before.anchors);
  assert.equal(after.temporaries.length, before.temporaries.length);
  after.temporaries.forEach((temporary, index) => assert.equal(temporary, before.temporaries[index], 'the identical temporary objects'));
  assert.equal(after.lock, lockRecord, 'the identical lock record: it was never touched');
  assert.equal(JSON.stringify(engine.lockStore.serialize()), store);
  assert.equal(engine.getEffectiveDescriptor('n'), descriptorBefore);
  assert.deepEqual(at(nodes[0]), [5, 10], 'a locked node did not move');
  engine.removeTemporaryConstraint(alignment);
});

test('axis-constrained dragging moves along the axis and projects the rest', () => {
  const nodes = [{ id: 'n', x: 40, y: 5, constraint: { type: 'axisX', x: 40 } }];
  const engine = engineFor(nodes);
  const begun = engine.beginInteraction('n');
  assert.deepEqual(begun.freedom, { kind: 'line', degreesOfFreedom: 1 });
  const result = engine.moveInteraction('n', 100, 70);
  assert.deepEqual(result.position, { x: 40, y: 70 });
  assert.equal(result.clamped, true);
  assert.equal(result.distance, 60);
  assert.equal(result.reason.code, 'LAYOUT_CONSTRAINT');
  assert.deepEqual(result.reason.limitedBy.map(({ id, layer, type, residual }) => [id, layer, type, residual]), [['base', 'layout', 'axisX', 60]].map(([id, , type, residual]) => [id, 'base', type, residual]));
  assert.deepEqual(result.requested, { x: 100, y: 70 });
  assert.deepEqual(at(nodes[0]), [40, 70]);
  assert.equal(engine.moveInteraction('n', 40, -15).clamped, false, 'a request on the axis is met exactly');
  assert.deepEqual(at(nodes[0]), [40, -15]);
  engine.endInteraction('n');
  assert.equal(engine.getEffectiveDescriptor('n'), engine.getNodeState('n').layers.base);

  // A general line, not parallel to an axis.
  const slanted = engineFor([{ id: 's', x: 0, y: 0, constraint: { type: 'line', px: 0, py: 0, dx: 1, dy: 1 } }]);
  slanted.beginInteraction('s');
  const moved = slanted.moveInteraction('s', 10, 0);
  assert.ok(Math.abs(moved.position.x - 5) < 1e-12 && Math.abs(moved.position.y - 5) < 1e-12);
});

test('ring-constrained dragging follows the ring and has a defined answer at the ring center', () => {
  const nodes = [{ id: 'n', x: 100, y: 0, constraint: RING }];
  const engine = engineFor(nodes);
  assert.deepEqual(engine.beginInteraction('n').freedom, { kind: 'ring', degreesOfFreedom: 1 });
  const out = engine.moveInteraction('n', 400, 0);
  assert.deepEqual(out.position, { x: 100, y: 0 });
  assert.equal(out.reason.code, 'LAYOUT_CONSTRAINT');
  const up = engine.moveInteraction('n', 0, -3000);
  assert.deepEqual(at(nodes[0]).map(Math.round), [0, -100]);
  assert.ok(Math.abs(Math.hypot(...at(nodes[0])) - 100) < 1e-9);
  const onRing = engine.moveInteraction('n', 60, 80);
  assert.equal(onRing.clamped, false);
  assert.ok(up.clamped);

  // The center has no nearest ring point: the answer is on the ring, along the node's current direction.
  const center = engine.moveInteraction('n', 0, 0);
  assert.equal(center.degenerate.code, 'REQUEST_AT_RING_CENTER');
  assert.ok(Math.abs(Math.hypot(...at(nodes[0])) - 100) < 1e-9);
  assert.deepEqual(at(nodes[0]).map((v) => Math.round(v * 1e6) / 1e6), [60, 80], 'toward where the node already was');
  assert.deepEqual(engine.moveInteraction('n', 0, 0).position, center.position, 'repeating the request gives the same position');
  engine.endInteraction('n');
});

test('dragging a child on a hard edge keeps the edge length exact and reports the projection', () => {
  const { engine, nodes } = chain();
  const begun = engine.beginInteraction('a');
  assert.equal(begun.supported, true);
  assert.deepEqual(begun.freedom, { kind: 'ring', degreesOfFreedom: 1 });

  const far = engine.moveInteraction('a', 0, 100);
  near(far.position, { x: 0, y: 30 });
  assert.equal(far.clamped, true);
  assert.equal(far.distance, 70);
  assert.equal(far.reason.code, 'EDGE_LENGTH');
  assert.deepEqual(far.reason.limitedBy, [{ id: 'edge:ra', layer: 'edge', type: 'ring', residual: 70, edgeId: 'ra', neighborId: 'root' }]);
  assert.match(far.reason.message, /hard edge length/);
  assert.deepEqual(far.requested, { x: 0, y: 100 });
  assert.equal(edgesExact(engine), true);
  assert.ok(Math.abs(Math.hypot(nodes[2].x - nodes[1].x, nodes[2].y - nodes[1].y) - 30) < 1e-9, 'the child below follows');

  const inside = engine.moveInteraction('a', 5, 5);
  assert.equal(inside.clamped, true, 'inside the circle is not reachable either');
  assert.ok(Math.abs(Math.hypot(...at(nodes[1])) - 30) < 1e-9);
  const reachable = engine.moveInteraction('a', 18, 24);
  assert.equal(reachable.clamped, false);
  assert.equal(reachable.reason, null);
  engine.endInteraction('a');
});

test('hard edges stay exact for any requested position, however extreme', () => {
  const { engine } = chain();
  engine.beginInteraction('a');
  const random = noise(11);
  const scales = [1, 30, 100, 1e4, 1e9, 1e12, 1e15];
  for (let i = 0; i < 280; i += 1) {
    const scale = scales[i % scales.length];
    const result = engine.moveInteraction('a', (random() - 0.5) * scale, (random() - 0.5) * scale);
    assert.ok(Number.isFinite(result.position.x) && Number.isFinite(result.position.y), `request ${i}`);
    assert.ok(Math.abs(Math.hypot(result.position.x, result.position.y) - 30) < 1e-9, `request ${i}`);
    assert.ok(edgesExact(engine), `request ${i}`);
  }
  engine.endInteraction('a');
});

test('a free parent can be dragged anywhere and its hard-edge descendants follow with their lengths exact', () => {
  const nodes = [
    { id: 'p', x: 0, y: 0, constraint: FREE },
    { id: 'c', x: 30, y: 0, constraint: FREE },
    { id: 'g', x: 50, y: 0, constraint: FREE },
    { id: 'h', x: 30, y: 20, constraint: FREE },
  ];
  const edges = [
    { id: 'pc', parent: 'p', child: 'c', length: 30 },
    { id: 'cg', parent: 'c', child: 'g', length: 20 },
    { id: 'ch', parent: 'c', child: 'h', length: 20 },
  ];
  const engine = engineFor(nodes, { edges });
  assert.equal(engine.beginInteraction('p').supported, true);
  const random = noise(5);
  for (let i = 0; i < 60; i += 1) {
    const target = { x: (random() - 0.5) * 800, y: (random() - 0.5) * 800 };
    const result = engine.moveInteraction('p', target.x, target.y);
    assert.equal(result.clamped, false);
    assert.deepEqual(result.position, target);
    assert.ok(edgesExact(engine), `step ${i}`);
  }
  engine.endInteraction('p');
});

test('parent and child can be dragged together, and each limits the other through the hard edge', () => {
  const { engine, nodes } = chain();
  const events = [];
  engine.on('interaction', (event) => events.push(event.type));
  assert.equal(engine.beginInteraction('a').supported, true);
  const child = engine.beginInteraction('b');
  assert.equal(child.supported, true, 'with its parent held by a drag, the child has a fixed parent to hang from');
  assert.deepEqual(child.freedom, { kind: 'ring', degreesOfFreedom: 1 });

  const swing = engine.moveInteraction('b', 30, 100);
  near(swing.position, { x: 30, y: 30 });
  assert.equal(swing.reason.code, 'EDGE_LENGTH');

  // The parent is now tied to the child's circle as well: two positions satisfy both edges.
  const parent = engine.moveInteraction('a', 0, 100);
  near(parent.position, { x: 0, y: 30 });
  assert.equal(parent.freedom.kind, 'points');
  assert.equal(parent.selection.policy, 'nearest-to-requested-position');
  assert.deepEqual(parent.selection.solutions.map(({ x, y }) => [Math.round(x), Math.round(y)]), [[0, 30], [30, 0]]);
  assert.equal(parent.selection.selectedIndex, 0);
  assert.equal(parent.reason.code, 'EDGE_LENGTH');
  assert.ok(Math.abs(Math.hypot(nodes[1].x - nodes[2].x, nodes[1].y - nodes[2].y) - 30) < 1e-9);
  assert.ok(edgesExact(engine));

  // Letting go of the parent first: the child is still held, so the parent is now the interior of the
  // chain root - a - b and follows the child by inverse kinematics (IK-1). Nothing is suspended.
  const ended = engine.endInteraction('a');
  assert.deepEqual(ended.dependentsSuspended, []);
  assert.equal(engine.describeFreedom('a').kind, 'chain');
  const follow = engine.moveInteraction('b', 40, 20);
  assert.equal(follow.supported, true);
  near(follow.position, { x: 40, y: 20 });
  assert.ok(Math.abs(Math.hypot(nodes[1].x, nodes[1].y) - 30) < 1e-9);
  assert.ok(Math.abs(Math.hypot(nodes[2].x - nodes[1].x, nodes[2].y - nodes[1].y) - 30) < 1e-9);
  engine.endInteraction('b');
  assert.ok(!events.includes('unsupported'));
  assert.ok(edgesExact(engine));
});

test('a requested position that touches the reachable set at one point goes to that point', () => {
  const { engine, nodes } = chain();
  engine.beginInteraction('a');
  engine.lockNode('b');
  assert.equal(engine.lockStore.getLock('b').status, 'active', 'with its parent held by the drag, the child lock applies');
  // a must stay 30 px from the root and 30 px from the locked b, which is 60 px away: tangent circles.
  const tangent = engine.moveInteraction('a', 0, 50);
  near(tangent.position, { x: 30, y: 0 });
  assert.equal(tangent.freedom.kind, 'points');
  assert.equal(tangent.selection.solutions.length, 1);
  assert.equal(tangent.clamped, true);
  assert.equal(tangent.moved, false);
  assert.equal(tangent.reason.code, 'EDGE_LENGTH');
  assert.deepEqual(at(nodes[2]), [60, 0]);
  // Letting go of the parent: the child lock still applies, through the chain root - a - b at full
  // extension, which is rigid (a singular configuration with no remaining motion).
  const ended = engine.endInteraction('a');
  assert.equal(engine.lockStore.getLock('b').status, 'active');
  assert.deepEqual(ended.locks.displaced, []);
  assert.equal(engine.describeFreedom('a').rigid, true);
  assert.equal(engine.describeFreedom('a').rigidReason, 'singular-extended');
  assert.ok(edgesExact(engine));
});

test('near-singular geometry gives finite, exact, deterministic answers', () => {
  // A line tangent to the parent circle: exactly one position.
  const tangentLine = () => engineFor([
    { id: 'root', x: 0, y: 0, constraint: pin(0, 0) },
    { id: 'c', x: 30, y: 0, constraint: { type: 'axisX', x: 30 } },
  ], { edges: [{ id: 'e', parent: 'root', child: 'c', length: 30 }] });
  const tangent = tangentLine();
  assert.equal(tangent.beginInteraction('c').freedom.kind, 'points');
  for (const [x, y] of [[30, 500], [-500, 7], [30, 0], [1e12, -1e12]]) {
    const result = tangent.moveInteraction('c', x, y);
    near(result.position, { x: 30, y: 0 });
    assert.equal(result.selection.solutions.length, 1);
  }
  assert.ok(edgesExact(tangent));

  // A hair inside tangency: two solutions about 0.0775 px apart; each request keeps its own side.
  const nearly = () => engineFor([
    { id: 'root', x: 0, y: 0, constraint: pin(0, 0) },
    { id: 'c', x: 29.9999, y: 0.07, constraint: { type: 'axisX', x: 29.9999 } },
  ], { edges: [{ id: 'e', parent: 'root', child: 'c', length: 30 }] });
  const close = nearly();
  close.beginInteraction('c');
  const upper = close.moveInteraction('c', 29.9999, 10);
  const lower = close.moveInteraction('c', 29.9999, -10);
  assert.ok(upper.position.y > 0.07 && lower.position.y < -0.07);
  assert.ok(Math.abs(upper.position.y + lower.position.y) < 1e-9, 'symmetric about the parent');
  assert.equal(upper.freedom.kind, 'points');
  assert.equal(upper.selection.solutions.length, 2);
  assert.ok(edgesExact(close));
  // An exact tie goes to the first solution in (x, y) order, and says so.
  const tie = close.moveInteraction('c', 29.9999, 0);
  assert.equal(tie.selection.tieBreak, 'first-in-x-y-order');
  assert.ok(tie.position.y < 0);
  assert.deepEqual(close.moveInteraction('c', 29.9999, 0).position, tie.position);

  // Beyond reach: a line that misses the circle leaves nowhere to go, and nothing is broken.
  const miss = engineFor([
    { id: 'root', x: 0, y: 0, constraint: pin(0, 0) },
    { id: 'c', x: 20, y: 0, constraint: { type: 'axisX', x: 20 } },
  ], { edges: [{ id: 'e', parent: 'root', child: 'c', length: 30 }] });
  assert.ok(miss.getNode('c').x === 20);
});

test('a node pinned by its layout cannot be dragged away from its anchor', () => {
  const { engine, nodes } = chain();
  const begun = engine.beginInteraction('root');
  assert.deepEqual(begun.freedom, { kind: 'point', degreesOfFreedom: 0 });
  const result = engine.moveInteraction('root', 500, 500);
  assert.deepEqual(result.position, { x: 0, y: 0 });
  assert.equal(result.reason.code, 'LAYOUT_CONSTRAINT');
  assert.equal(result.moved, false);
  assert.deepEqual(at(nodes[0]), [0, 0]);
  assert.ok(edgesExact(engine));
  engine.endInteraction('root');
});

test('moving a node further would break an edge below it: it stops at the last position that keeps every edge exact', () => {
  // c lives on x = 40 and hangs 30 px from p: it can follow p only while p stays within 30 px of that line.
  const nodes = [
    { id: 'p', x: 40, y: 0, constraint: FREE },
    { id: 'c', x: 40, y: 30, constraint: { type: 'axisX', x: 40 } },
  ];
  const engine = engineFor(nodes, { edges: [{ id: 'pc', parent: 'p', child: 'c', length: 30 }] });
  engine.beginInteraction('p');
  const result = engine.moveInteraction('p', 100, 0);
  assert.equal(result.reason.code, 'DESCENDANT_EDGE');
  assert.deepEqual(result.reason.details, { edgeId: 'pc', childId: 'c' });
  assert.ok(Math.abs(result.position.x - 70) < 1e-6, `stopped at ${result.position.x}, the tangent position`);
  assert.equal(result.position.y, 0);
  assert.equal(result.clamped, true);
  assert.ok(edgesExact(engine));
  assert.ok(Math.abs(nodes[1].x - 40) < 1e-9);
  assert.ok(Math.abs(Math.hypot(nodes[1].x - nodes[0].x, nodes[1].y - nodes[0].y) - 30) < 1e-9);
  // The same request again, from where the node now is, gives the same position: it is already at the limit.
  const again = engine.moveInteraction('p', 100, 0);
  near(again.position, result.position, 1e-8);
  assert.equal(again.reason.code, 'DESCENDANT_EDGE');
  assert.ok(edgesExact(engine));
  // A request within reach is met exactly. The stopping point depends on the path from the current
  // position, so a different start stops at a different place along the boundary.
  assert.equal(engine.moveInteraction('p', 55, 12).clamped, false);
  const other = engine.moveInteraction('p', 100, 0);
  assert.equal(other.reason.code, 'DESCENDANT_EDGE');
  assert.ok(other.position.x < 70 && other.position.y > 0);
  assert.ok(edgesExact(engine));
  assert.deepEqual(
    engine.moveInteraction('p', 55, 12).position, { x: 55, y: 12 },
    'and the node can be dragged back inside',
  );
});

test('dragging a node whose parent can still move bends the chain to an anchored ancestor (IK-1), within its reach', () => {
  const { engine, nodes } = chain();
  const begun = engine.beginInteraction('b');
  assert.equal(begun.supported, true);
  assert.equal(begun.limitation, null);
  assert.equal(engine.describeFreedom('a').kind, 'chain');

  const bent = engine.moveInteraction('b', 20, 40);
  assert.equal(bent.clamped, false);
  near(bent.position, { x: 20, y: 40 });
  assert.deepEqual(at(nodes[0]), [0, 0], 'the anchored root never moves');
  assert.ok(edgesExact(engine));

  // Beyond the chain's reach (60 px from the root) the request is projected onto the reach circle.
  const far = engine.moveInteraction('b', 0, 100);
  assert.equal(far.clamped, true);
  assert.equal(far.reason.code, 'CHAIN_REACH');
  near(far.position, { x: 0, y: 60 });
  const [detail] = far.reason.details.chains;
  assert.deepEqual(
    { neighborId: detail.neighborId, chain: detail.chain, minReach: detail.minReach, maxReach: detail.maxReach, excess: detail.excess, status: detail.status },
    { neighborId: 'root', chain: ['b', 'a', 'root'], minReach: 0, maxReach: 60, excess: 40, status: 'unreachable' },
  );
  assert.ok(edgesExact(engine));
  engine.endInteraction('b');

  // With no fixed node at all, the dragged node is the only anchor and the whole tree hangs from it.
  const loose = engineFor([
    { id: 'top', x: 0, y: 0, constraint: FREE }, { id: 'leaf', x: 30, y: 0, constraint: FREE },
  ], { edges: [{ id: 'e', parent: 'top', child: 'leaf', length: 30 }] });
  assert.equal(loose.beginInteraction('leaf').supported, true);
  const carried = loose.moveInteraction('leaf', 99, 99);
  near(carried.position, { x: 99, y: 99 });
  assert.equal(loose.describeFreedom('top').parent, 'leaf');
  assert.ok(edgesExact(loose));
});

test('a drag that would hold three fixed nodes in one piece is unsupported, reported, and moves nothing', () => {
  // root - m, with m - x and m - y. Holding x pins one end of the chain root - m - x; also holding y
  // would join three fixed nodes through m, which IK-1 does not solve.
  const nodes = [
    { id: 'root', x: 0, y: 0, constraint: pin(0, 0) },
    { id: 'm', x: 30, y: 0, constraint: FREE },
    { id: 'x', x: 60, y: 0, constraint: FREE },
    { id: 'y', x: 30, y: 30, constraint: FREE },
  ];
  const edges = [
    { id: 'rm', parent: 'root', child: 'm', length: 30 },
    { id: 'mx', parent: 'm', child: 'x', length: 30 },
    { id: 'my', parent: 'm', child: 'y', length: 30 },
  ];
  const engine = engineFor(nodes, { edges });
  assert.equal(engine.beginInteraction('x').supported, true);
  const before = engine.snapshot();
  const blocked = engine.beginInteraction('y');
  assert.equal(blocked.supported, false);
  assert.equal(blocked.limitation.code, 'IK_TOPOLOGY_UNSUPPORTED');
  assert.deepEqual(blocked.limitation.details.anchors, ['y', 'root', 'x']);
  assert.equal(blocked.limitation.details.requires, 'inverse-kinematics');
  const tried = engine.moveInteraction('y', 0, 99);
  assert.equal(tried.supported, false);
  assert.equal(tried.moved, false);
  assert.deepEqual(engine.snapshot(), before);
  engine.endInteraction('y');

  // Holding m splits the junction; letting go of m again suspends the drag that relied on it.
  engine.endInteraction('x');
  engine.beginInteraction('m');
  assert.equal(engine.beginInteraction('x').supported, true);
  assert.equal(engine.beginInteraction('y').supported, true);
  const ended = engine.endInteraction('m');
  assert.deepEqual(ended.dependentsSuspended, ['x']);
  assert.equal(engine.moveInteraction('x', 0, 0).reason.code, 'IK_TOPOLOGY_UNSUPPORTED');
  assert.equal(engine.moveInteraction('y', 20, 20).supported, true, 'y is again one end of the chain root - m - y');
  assert.ok(edgesExact(engine));
});

test('an interaction never erases a persistent lock: a locked node stays where it is locked', () => {
  const { engine, nodes } = physics();
  engine.tick(5);
  const lock = engine.lockNode('y', { x: 10, y: 5 });
  assert.equal(lock.status, 'active');
  const begun = engine.beginInteraction('y');
  assert.deepEqual(begun.freedom, { kind: 'point', degreesOfFreedom: 0 });
  const result = engine.moveInteraction('y', 100, 100);
  assert.deepEqual(result.position, { x: 10, y: 5 });
  assert.equal(result.reason.code, 'USER_LOCK');
  assert.deepEqual(result.reason.limitedBy.map(({ id, layer }) => [id, layer]), [['lock', 'lock']]);
  assert.equal(engine.lockStore.getLock('y').status, 'active', 'the lock stays active throughout');
  engine.reheat(1);
  engine.tick(30);
  assert.deepEqual(at(nodes[1]), [10, 5]);
  const ended = engine.endInteraction('y');
  assert.equal(engine.lockStore.getLock('y'), lock, 'the lock record is the very same one');
  assert.deepEqual(ended.locks, { activated: [], displaced: [] });
  assert.deepEqual(at(nodes[1]), [10, 5]);
});

test('a dormant lock is re-evaluated when the interaction ends: one the drag held back applies then', () => {
  const nodes = [{ id: 'n', x: 0, y: 0, constraint: FREE }];
  const engine = engineFor(nodes);
  engine.lockNode('n', { x: 10, y: 5 });
  const alignment = engine.addTemporaryConstraint('n', { type: 'axisY', y: 0 }, 'align', { kind: 'alignment' });
  assert.equal(engine.lockStore.getLock('n').dormantReason.code, 'ALIGNMENT_CONFLICT');

  engine.beginInteraction('n');
  const along = engine.moveInteraction('n', 50, 30);
  assert.deepEqual(along.position, { x: 50, y: 0 });
  assert.equal(along.reason.code, 'LAYOUT_CONSTRAINT');
  assert.equal(along.reason.limitedBy[0].layer, 'temporary');

  engine.removeTemporaryConstraint(alignment);
  assert.equal(engine.lockStore.getLock('n').status, 'dormant', 'the drag still holds the node away from its lock');
  assert.equal(engine.lockStore.getLock('n').dormantReason.code, 'TEMPORARY_CONSTRAINT_CONFLICT');
  const free = engine.moveInteraction('n', 70, 20);
  assert.equal(free.clamped, false, 'the dormant lock does not limit the drag');
  assert.deepEqual(at(nodes[0]), [70, 20]);

  const ended = engine.endInteraction('n');
  assert.equal(engine.lockStore.getLock('n').status, 'active');
  assert.deepEqual(at(nodes[0]), [10, 5], 'the lock applies again and the node returns to it');
  assert.deepEqual(ended.locks.activated, [engine.lockStore.getLock('n').id]);
  assert.deepEqual(ended.position, { x: 10, y: 5 });
});

test('toggling a position lock is separate from dragging and goes through the lock store', () => {
  const { engine, nodes } = physics();
  engine.beginInteraction('z');
  engine.moveInteraction('z', 40, 40);
  assert.equal(engine.lockStore.size, 0, 'dragging creates no lock');

  const toggled = engine.toggleNodeLock('z');
  assert.equal(toggled.locked, true);
  assert.equal(toggled.lock.status, 'active', 'locked where the drag has it, so it applies at once');
  assert.deepEqual(toggled.lock.position, { x: 40, y: 40 });
  const held = engine.moveInteraction('z', -90, 10);
  assert.equal(held.reason.code, 'USER_LOCK');
  assert.deepEqual(at(nodes[2]), [40, 40]);
  engine.endInteraction('z');
  assert.equal(engine.lockStore.getLock('z').status, 'active', 'the lock outlives the drag');
  assert.equal(engine.toggleNodeLock('z').locked, false);
  assert.equal(engine.lockStore.size, 0);
  engine.beginInteraction('z');
  assert.deepEqual(engine.moveInteraction('z', 1, 2).position, { x: 1, y: 2 }, 'unlocked nodes drag freely again');
  engine.endInteraction('z');
  assert.equal(engine.lockStore.size, 0);
});

test('nested temporary constraints limit a drag, conflicting requests are reported, and removal order does not matter', () => {
  const nodes = [{ id: 'n', x: 0, y: 10, constraint: FREE }];
  const engine = engineFor(nodes);
  const alignment = engine.addTemporaryConstraint('n', { type: 'axisY', y: 10 }, 'align', { kind: 'alignment' });
  engine.beginInteraction('n');
  const along = engine.moveInteraction('n', 80, 50);
  assert.deepEqual(along.position, { x: 80, y: 10 });
  assert.equal(along.reason.code, 'LAYOUT_CONSTRAINT');
  assert.equal(along.reason.limitedBy[0].layer, 'temporary');
  assert.equal(engine.getNodeState('n').layers.temporaries.length, 2);

  // A compatible operation joins while the drag is in progress; an incompatible one is reported.
  const crossing = engine.addTemporaryConstraint('n', { type: 'axisX', x: 80 }, 'column');
  assert.equal(engine.moveInteraction('n', 0, 0).reason.code, 'LAYOUT_CONSTRAINT');
  assert.deepEqual(at(nodes[0]), [80, 10]);
  assert.throws(
    () => engine.addTemporaryConstraint('n', { type: 'axisX', x: 5 }, 'clash'),
    (error) => error instanceof ConstraintConflictError && error.details.underlyingLayer === 'temporary',
  );
  assert.equal(engine.getNodeState('n').layers.temporaries.length, 3);
  engine.removeTemporaryConstraint(crossing);
  assert.equal(engine.moveInteraction('n', 33, 99).position.y, 10, 'the alignment still limits the drag');

  // Remove the older operation first: the drag and its position are unaffected.
  engine.removeTemporaryConstraint(alignment);
  assert.deepEqual(engine.moveInteraction('n', 33, 99).position, { x: 33, y: 99 });
  engine.endInteraction('n');
  assert.deepEqual(engine.getNodeState('n').layers.temporaries, []);
  assert.equal(engine.getEffectiveDescriptor('n'), engine.getNodeState('n').layers.base);
  assert.deepEqual(at(nodes[0]), [33, 99]);
});

test('repeated interactions are deterministic and each leaves the node as it found it', () => {
  const script = () => {
    const { engine } = physics();
    const log = [];
    const record = (value) => log.push(JSON.parse(JSON.stringify(value)));
    for (let round = 0; round < 4; round += 1) {
      const id = ['x', 'y', 'z', 'y'][round];
      const before = ownership(engine, id);
      record(engine.beginInteraction(id));
      for (const [x, y] of [[10 * round, 5], [-30, 20 + round], [999, -999], [1, 1]]) record(engine.moveInteraction(id, x, y));
      engine.reheat(1);
      engine.tick(12);
      record(engine.endInteraction(id));
      const after = ownership(engine, id);
      assert.equal(after.base, before.base);
      assert.deepEqual(after.temporaries, before.temporaries);
      assert.equal(after.lock, before.lock);
      engine.tick(20);
    }
    record(engine.snapshot());
    return log;
  };
  assert.deepEqual(script(), script());
});

test('a graph change ends every interaction explicitly, and a rejected graph does not', () => {
  const { engine, nodes } = chain();
  engine.beginInteraction('a');
  engine.moveInteraction('a', 0, 100);
  const moved = at(nodes[1]);
  const order = [];
  engine.on('interaction', (event) => order.push(`interaction:${event.type}:${event.reason ?? ''}`));
  engine.on('graph', () => order.push('graph'));

  // A rejected graph leaves the session and its pin alone.
  assert.throws(() => engine.setGraph([...nodes, { id: 'a', x: 0, y: 0, constraint: FREE }], []), /more than once/);
  assert.deepEqual(engine.activeInteractions, ['a']);
  assert.equal(engine.getNodeState('a').layers.temporaries.length, 1);
  assert.equal(engine.moveInteraction('a', 30, 0).supported, true);
  engine.moveInteraction('a', 0, 100);
  assert.deepEqual(order.filter((entry) => entry.includes('end')), []);

  // An accepted one ends it, without moving the node.
  const extra = { id: 'extra', x: 5, y: 5, constraint: FREE };
  const report = engine.setGraph([...nodes, extra], engine.edgeReport().map(({ id, parent, child, length }) => ({ id, parent, child, length })));
  assert.deepEqual(report.interactions.ended, [{ nodeId: 'a', reason: 'GRAPH_CHANGED' }]);
  assert.deepEqual(engine.activeInteractions, []);
  assert.deepEqual(at(nodes[1]), moved);
  assert.equal(engine.getNodeState('a').layers.temporaries.length, 0);
  assert.throws(() => engine.moveInteraction('a', 1, 1), (error) => error.code === 'NO_INTERACTION');
  assert.ok(order.indexOf('interaction:end:GRAPH_CHANGED') < order.indexOf('graph'), 'the end is reported before the graph change');
  assert.ok(edgesExact(engine));
  engine.beginInteraction('a');
  engine.endInteraction('a');
});

test('a dragged node that leaves the graph is reported as removed, and a new edge cannot reject the graph through a pin', () => {
  const { engine, nodes } = chain();
  engine.beginInteraction('a');
  const removed = engine.setGraph([nodes[0]], []);
  assert.deepEqual(removed.interactions.ended, [{ nodeId: 'a', reason: 'NODE_REMOVED' }]);
  assert.deepEqual(engine.activeInteractions, []);

  // Re-hang the dragged node under a parent that can move: with the pin, the engine would refuse the
  // graph; the drag has ended, so the tree system's graph is accepted.
  const again = chain();
  again.engine.beginInteraction('a');
  const rewired = again.engine.setGraph(again.nodes, [{ id: 'ba', parent: 'b', child: 'a', length: 30 }]);
  assert.deepEqual(rewired.interactions.ended, [{ nodeId: 'a', reason: 'GRAPH_CHANGED' }]);
  assert.equal(again.engine.edgeReport().length, 1);
});

test('interaction events report each begin, move and end', () => {
  const { engine } = chain();
  const events = [];
  engine.on('interaction', (event) => events.push(event));
  engine.beginInteraction('a');
  engine.moveInteraction('a', 0, 40);
  engine.endInteraction('a');
  engine.beginInteraction('b');
  // Holding 'a' as well would put it between the root and the held 'b': one chain end each side, supported.
  engine.beginInteraction('a');
  engine.endInteraction('a');
  assert.deepEqual(events.map(({ type }) => type), ['begin', 'move', 'end', 'begin', 'begin', 'end']);
  assert.equal(events[1].reason.code, 'EDGE_LENGTH');
  assert.deepEqual(events[1].requested, { x: 0, y: 40 });
  assert.equal(events[2].reason, 'ENDED');
  assert.equal(events[3].supported, true, 'b anchors the chain root - a - b');
  assert.equal(events[4].supported, true);
});

test('with copy ownership the caller\'s node objects are not written during an interaction', () => {
  const nodes = [{ id: 'n', x: 1, y: 2, constraint: FREE }];
  const engine = new ConstrainedMotionEngine({ nodes });
  engine.beginInteraction('n');
  const result = engine.moveInteraction('n', 40, 50);
  assert.deepEqual(result.position, { x: 40, y: 50 });
  assert.deepEqual([nodes[0].x, nodes[0].y], [1, 2]);
  assert.deepEqual([engine.getNode('n').x, engine.getNode('n').y], [40, 50]);
  engine.endInteraction('n');
});

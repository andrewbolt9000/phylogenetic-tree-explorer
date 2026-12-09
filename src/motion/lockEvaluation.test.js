import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeConstraints } from './constraintComposition.js';
import { evaluateLocks } from './lockEvaluation.js';
import { LOCK_REASON } from './userLockStore.js';

const FREE = { type: 'free' };
const pin = (x, y) => ({ type: 'locked', x, y });

/**
 * A declarative scene: `nodes` maps an id to its non-lock sources (a bare descriptor means a
 * base constraint), `edges` are hard parent-child edges, `locks` is a list of [nodeId, x, y]
 * in creation order.
 */
function scene({ nodes, edges = [], locks }) {
  const sourcesById = new Map(Object.entries(nodes).map(([id, spec]) => [
    id,
    (Array.isArray(spec) ? spec : [{ id: 'base', layer: 'base', descriptor: spec }]),
  ]));
  const records = locks.map(([nodeId, x, y], index) => ({ id: `lock:${nodeId}`, nodeId, position: { x, y }, order: index + 1 }));
  return {
    locks: records,
    hasNode: (id) => sourcesById.has(id),
    sourcesOf: (id) => sourcesById.get(id),
    composeOf: (id) => composeConstraints(sourcesById.get(id)),
    edges: edges.map(([parent, child, length]) => ({ id: `${parent}>${child}`, parent, child, length })),
  };
}

const outcome = (evaluation, nodeId) => evaluation.results.find((result) => result.nodeId === nodeId);
const code = (evaluation, nodeId) => outcome(evaluation, nodeId).reason?.code ?? null;

test('a lock on free geometry is active', () => {
  const evaluation = evaluateLocks(scene({ nodes: { a: FREE }, locks: [['a', 5, 5]] }));
  assert.deepEqual(outcome(evaluation, 'a'), { lockId: 'lock:a', nodeId: 'a', order: 1, status: 'active', reason: null });
});

test('LOCK_OFF_BASE_GEOMETRY: a user lock cannot override a data mapping', () => {
  const ring = { type: 'ring', cx: 0, cy: 0, radius: 100 };
  const evaluation = evaluateLocks(scene({ nodes: { a: ring, b: { type: 'axisX', x: 40 }, c: ring }, locks: [['a', 120, 0], ['b', 41, 7], ['c', 100, 0]] }));
  assert.equal(code(evaluation, 'a'), LOCK_REASON.LOCK_OFF_BASE_GEOMETRY);
  assert.equal(outcome(evaluation, 'a').reason.details.sourceId, 'base');
  assert.equal(outcome(evaluation, 'a').reason.details.residual, 20);
  assert.equal(code(evaluation, 'b'), LOCK_REASON.LOCK_OFF_BASE_GEOMETRY);
  assert.equal(outcome(evaluation, 'c').status, 'active', 'a lock on the ring is compatible with it');
});

test('a lock that conflicts with a system anchor or a temporary constraint is dormant with the matching reason', () => {
  const sources = (extra) => [{ id: 'base', layer: 'base', descriptor: FREE }, ...extra];
  const evaluation = evaluateLocks(scene({
    nodes: {
      anchored: sources([{ id: 'anchor:root', layer: 'anchor', descriptor: { type: 'axisX', x: 0 } }]),
      aligned: sources([{ id: 'temporary:1', layer: 'temporary', kind: 'alignment', owner: 'root-path', descriptor: { type: 'axisY', y: 0 } }]),
      dragged: sources([{ id: 'temporary:2', layer: 'temporary', kind: 'interaction', owner: 'drag', descriptor: { type: 'axisY', y: 0 } }]),
      fine: sources([{ id: 'temporary:3', layer: 'temporary', kind: 'alignment', owner: 'root-path', descriptor: { type: 'axisY', y: 0 } }]),
    },
    locks: [['anchored', 9, 0], ['aligned', 9, 4], ['dragged', 9, 4], ['fine', 9, 0]],
  }));
  assert.equal(code(evaluation, 'anchored'), LOCK_REASON.LOCK_CONFLICTS_WITH_ANCHOR);
  assert.equal(code(evaluation, 'aligned'), LOCK_REASON.ALIGNMENT_CONFLICT);
  assert.equal(outcome(evaluation, 'aligned').reason.details.owner, 'root-path');
  assert.equal(code(evaluation, 'dragged'), LOCK_REASON.TEMPORARY_CONSTRAINT_CONFLICT);
  assert.equal(outcome(evaluation, 'fine').status, 'active');
});

test('LOCK_UNREACHABLE and LOCK_TOO_CLOSE: a hard edge to a fixed neighbor keeps its length exact', () => {
  const base = { nodes: { root: pin(0, 0), a: FREE }, edges: [['root', 'a', 30]] };
  const far = evaluateLocks(scene({ ...base, locks: [['a', 40, 0]] }));
  assert.equal(code(far, 'a'), LOCK_REASON.LOCK_UNREACHABLE);
  assert.equal(outcome(far, 'a').reason.details.distance, 40);
  assert.equal(outcome(far, 'a').reason.details.requiredLength, 30);
  assert.equal(outcome(far, 'a').reason.details.neighborFixedBy, 'base');

  const near = evaluateLocks(scene({ ...base, locks: [['a', 10, 0]] }));
  assert.equal(code(near, 'a'), LOCK_REASON.LOCK_TOO_CLOSE);

  const exact = evaluateLocks(scene({ ...base, locks: [['a', 18, 24]] }));
  assert.equal(outcome(exact, 'a').status, 'active', '|(18, 24)| is exactly 30');
});

test('a fixed child constrains the lock on its parent just as a fixed parent constrains a child', () => {
  const base = { nodes: { top: FREE, bottom: pin(60, 0) }, edges: [['top', 'bottom', 30]] };
  assert.equal(outcome(evaluateLocks(scene({ ...base, locks: [['top', 30, 0]] })), 'top').status, 'active');
  assert.equal(code(evaluateLocks(scene({ ...base, locks: [['top', 20, 0]] })), 'top'), LOCK_REASON.LOCK_UNREACHABLE);
  assert.equal(code(evaluateLocks(scene({ ...base, locks: [['top', 45, 0]] })), 'top'), LOCK_REASON.LOCK_TOO_CLOSE);
});

test('LOCK_CONFLICTS_WITH_EARLIER_LOCK: the earlier compatible lock wins and the later one stays dormant', () => {
  const nodes = { root: pin(0, 0), a: FREE, b: FREE };
  const edges = [['root', 'a', 30], ['a', 'b', 30]];
  const evaluation = evaluateLocks(scene({ nodes, edges, locks: [['a', 30, 0], ['b', 30, 50]] }));
  assert.equal(outcome(evaluation, 'a').status, 'active');
  assert.equal(code(evaluation, 'b'), LOCK_REASON.LOCK_CONFLICTS_WITH_EARLIER_LOCK);
  const { details } = outcome(evaluation, 'b').reason;
  assert.equal(details.neighborLockId, 'lock:a');
  assert.equal(details.neighborId, 'a');
  assert.equal(details.distance, 50);

  const compatible = evaluateLocks(scene({ nodes, edges, locks: [['a', 30, 0], ['b', 60, 0]] }));
  assert.deepEqual(compatible.results.map((r) => r.status), ['active', 'active']);
});

test('a child locked before its parent becomes active once the parent is locked, whatever the click order', () => {
  const nodes = { root: pin(0, 0), a: FREE, b: FREE };
  const edges = [['root', 'a', 30], ['a', 'b', 30]];
  const childFirst = evaluateLocks(scene({ nodes, edges, locks: [['b', 60, 0], ['a', 30, 0]] }));
  assert.deepEqual(childFirst.results.map((r) => [r.nodeId, r.status]), [['b', 'active'], ['a', 'active']]);
  const parentFirst = evaluateLocks(scene({ nodes, edges, locks: [['a', 30, 0], ['b', 60, 0]] }));
  assert.deepEqual(parentFirst.results.map((r) => [r.nodeId, r.status]), [['a', 'active'], ['b', 'active']]);

  // Locked first, the child is reachable through the chain root - a - b (IK-1), so it is active, and
  // it is the earlier lock: the parent's later lock, which the child's position contradicts, is dormant.
  const clash = evaluateLocks(scene({ nodes, edges, locks: [['b', 30, 50], ['a', 30, 0]] }));
  assert.equal(outcome(clash, 'b').status, 'active');
  assert.equal(code(clash, 'a'), LOCK_REASON.LOCK_CONFLICTS_WITH_EARLIER_LOCK);
  assert.equal(outcome(clash, 'a').reason.details.neighborLockId, 'lock:b');
  assert.equal(outcome(clash, 'a').reason.details.neighborFixedBy, 'lock');
});

test('a lock reachable through a chain of free nodes is active (IK-1); beyond its reach it is dormant with the distances', () => {
  const nodes = { root: pin(0, 0), a: FREE, b: FREE };
  const edges = [['root', 'a', 30], ['a', 'b', 30]];
  const bent = evaluateLocks(scene({ nodes, edges, locks: [['b', 30, 30]] }));
  assert.equal(outcome(bent, 'b').status, 'active', 'the chain root - a - b spans 0 to 60 px');
  const extended = evaluateLocks(scene({ nodes, edges, locks: [['b', 60, 0]] }));
  assert.equal(outcome(extended, 'b').status, 'active', 'exactly at full extension');

  const far = evaluateLocks(scene({ nodes, edges, locks: [['b', 70, 0]] }));
  assert.equal(code(far, 'b'), LOCK_REASON.LOCK_UNREACHABLE);
  assert.deepEqual(
    { ...outcome(far, 'b').reason.details },
    {
      neighborId: 'root', chain: ['b', 'a', 'root'], edgeIds: ['a>b', 'root>a'], distance: 70,
      minReach: 0, maxReach: 60, excess: 10, shortfall: 0, neighborFixedBy: 'base',
    },
  );

  // Unequal links cannot fold onto the anchor: 30 and 10 reach no closer than 20 px.
  const unequal = { nodes, edges: [['root', 'a', 30], ['a', 'b', 10]] };
  const close = evaluateLocks(scene({ ...unequal, locks: [['b', 5, 0]] }));
  assert.equal(code(close, 'b'), LOCK_REASON.LOCK_TOO_CLOSE);
  assert.equal(outcome(close, 'b').reason.details.minReach, 20);
  assert.equal(outcome(close, 'b').reason.details.shortfall, 15);
  assert.equal(outcome(evaluateLocks(scene({ ...unequal, locks: [['b', 20, 0]] })), 'b').status, 'active', 'exactly folded');

  // An earlier lock at the other end of the chain makes the conflict an earlier-lock conflict.
  const twoLocks = evaluateLocks(scene({
    nodes: { a: FREE, m: FREE, b: FREE }, edges: [['a', 'm', 30], ['m', 'b', 30]], locks: [['a', 0, 0], ['b', 70, 0]],
  }));
  assert.equal(outcome(twoLocks, 'a').status, 'active');
  assert.equal(code(twoLocks, 'b'), LOCK_REASON.LOCK_CONFLICTS_WITH_EARLIER_LOCK);
  assert.equal(outcome(twoLocks, 'b').reason.details.excess, 10);
});

test('a lock with nothing fixed in its piece is active: the piece hangs from it', () => {
  const hanging = evaluateLocks(scene({
    nodes: { top: FREE, leaf: FREE }, edges: [['top', 'leaf', 30]], locks: [['leaf', 30, 0]],
  }));
  assert.equal(outcome(hanging, 'leaf').status, 'active');

  // A line-constrained neighbor must be able to sit at the edge length from the lock.
  const onLine = { nodes: { top: { type: 'axisY', y: 0 }, leaf: FREE }, edges: [['top', 'leaf', 30]] };
  assert.equal(outcome(evaluateLocks(scene({ ...onLine, locks: [['leaf', 10, 20]] })), 'leaf').status, 'active');
  const off = evaluateLocks(scene({ ...onLine, locks: [['leaf', 10, 40]] }));
  assert.equal(code(off, 'leaf'), LOCK_REASON.LOCK_UNREACHABLE);
  assert.deepEqual(
    { ...off.results[0].reason.details },
    { edgeId: 'top>leaf', neighborId: 'top', distance: 40, requiredLength: 30, neighborConstraint: 'axisY' },
  );
});

test('IK_NOT_AVAILABLE: a chain through a node that a layout line constrains is beyond IK-1', () => {
  const evaluation = evaluateLocks(scene({
    nodes: { root: pin(0, 0), a: { type: 'axisY', y: 0 }, b: FREE }, edges: [['root', 'a', 30], ['a', 'b', 30]], locks: [['b', 30, 30]],
  }));
  assert.equal(code(evaluation, 'b'), LOCK_REASON.IK_NOT_AVAILABLE);
  const { details } = outcome(evaluation, 'b').reason;
  assert.deepEqual(details.chain, ['b', 'a', 'root'], 'read from the lock outward');
  assert.deepEqual(details.constrained, ['a']);
  assert.equal(details.requires, 'inverse-kinematics');
});

test('IK_TOPOLOGY_UNSUPPORTED: three fixed nodes joined through free ones; a later lock that splits the junction resolves it', () => {
  // root - m, with m - x and m - y: locking x and y would hold m between three fixed nodes.
  const nodes = { root: pin(0, 0), m: FREE, x: FREE, y: FREE };
  const edges = [['root', 'm', 30], ['m', 'x', 30], ['m', 'y', 30]];
  const junction = evaluateLocks(scene({ nodes, edges, locks: [['x', 30, 30], ['y', 30, -30]] }));
  assert.equal(outcome(junction, 'x').status, 'active', 'root - m - x alone is a chain');
  assert.equal(code(junction, 'y'), LOCK_REASON.IK_TOPOLOGY_UNSUPPORTED);
  assert.deepEqual(outcome(junction, 'y').reason.details.anchors.slice().sort(), ['root', 'x', 'y']);
  assert.deepEqual(outcome(junction, 'y').reason.details.nodes, ['m']);

  // Locking m afterwards splits the junction into single edges; the held-back lock is retried and applies.
  const resolved = evaluateLocks(scene({ nodes, edges, locks: [['x', 30, 30], ['y', 30, -30], ['m', 30, 0]] }));
  assert.deepEqual(resolved.results.map((r) => r.status), ['active', 'active', 'active']);
});

test('a lock for a node that is not in the graph is kept and reported, and does not constrain anything', () => {
  const evaluation = evaluateLocks(scene({ nodes: { a: FREE }, locks: [['gone', 1, 1], ['a', 2, 2]] }));
  assert.equal(code(evaluation, 'gone'), LOCK_REASON.NODE_NOT_IN_GRAPH);
  assert.equal(outcome(evaluation, 'a').status, 'active');
  assert.equal(evaluation.accepted.has('gone'), false);
});

test('a node pinned by the layout through two crossing lines accepts only its crossing point', () => {
  const sources = [
    { id: 'base', layer: 'base', descriptor: { type: 'axisX', x: 5 } },
    { id: 'temporary:1', layer: 'temporary', kind: 'alignment', owner: 'align', descriptor: { type: 'axisY', y: 7 } },
  ];
  const nodes = { n: sources, m: sources };
  const evaluation = evaluateLocks(scene({ nodes, locks: [['n', 5, 7], ['m', 5, 8]] }));
  assert.equal(outcome(evaluation, 'n').status, 'active');
  assert.equal(code(evaluation, 'm'), LOCK_REASON.ALIGNMENT_CONFLICT);
});

test('an alignment that pins a neighbor can make a lock dormant with ALIGNMENT_CONFLICT', () => {
  const evaluation = evaluateLocks(scene({
    nodes: {
      root: pin(0, 0),
      a: [{ id: 'base', layer: 'base', descriptor: FREE }, { id: 'temporary:1', layer: 'temporary', kind: 'alignment', owner: 'align', descriptor: pin(30, 0) }],
      b: FREE,
    },
    edges: [['root', 'a', 30], ['a', 'b', 30]],
    locks: [['b', 30, 50]],
  }));
  assert.equal(code(evaluation, 'b'), LOCK_REASON.ALIGNMENT_CONFLICT);
  assert.equal(outcome(evaluation, 'b').reason.details.neighborFixedBy, 'alignment');
});

test('the result depends only on the input: creation order decides, not array order, and it is deterministic', () => {
  const nodes = { root: pin(0, 0), a: FREE, b: FREE, c: FREE };
  const edges = [['root', 'a', 30], ['a', 'b', 30], ['b', 'c', 30]];
  const input = scene({ nodes, edges, locks: [['b', 60, 0], ['a', 30, 0], ['c', 60, 30]] });
  const first = evaluateLocks(input);
  const shuffled = evaluateLocks({ ...input, locks: [input.locks[2], input.locks[0], input.locks[1]] });
  assert.deepEqual(shuffled.results, first.results);
  assert.deepEqual(evaluateLocks(input).results, first.results);
  assert.deepEqual(first.results.map((r) => [r.nodeId, r.order, r.status]), [['b', 1, 'active'], ['a', 2, 'active'], ['c', 3, 'active']]);
});

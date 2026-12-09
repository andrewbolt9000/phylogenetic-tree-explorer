import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConstraintConflictError, UnknownTemporaryConstraintError } from './constraintLayers.js';
import { ComposedNodeLayers } from './composedLayers.js';
import { MotionDescriptorError } from './motionDescriptors.js';

const FREE = { type: 'free' };
const RING = { type: 'ring', cx: 0, cy: 0, radius: 100 };

function snapshot(layers) {
  return {
    base: layers.base,
    anchors: layers.anchors,
    temporaries: layers.temporaries,
    lock: layers.lock,
    effective: layers.effective,
  };
}

test('layers that the obsolete narrowing rule rejected are composed by intersection', () => {
  const layers = new ComposedNodeLayers({ type: 'axisX', x: 5 });
  layers.addTemporary({ type: 'axisY', y: 0 }, 'alignment', 'alignment');
  assert.deepEqual(layers.effective, { type: 'locked', x: 5, y: 0 });
  assert.equal(layers.composition.degenerate.code, 'MOVEMENT_ELIMINATED_BY_INTERSECTION');

  const ring = new ComposedNodeLayers(RING);
  ring.addTemporary(FREE, 'noop');
  assert.deepEqual(ring.effective, RING, 'a redundant temporary constraint changes nothing');
});

test('a temporary constraint that contradicts the layout is rejected and nothing changes', () => {
  const layers = new ComposedNodeLayers(RING);
  layers.addTemporary({ type: 'axisX', x: 60 }, 'first');
  const before = snapshot(layers);
  assert.throws(
    () => layers.addTemporary({ type: 'axisX', x: 150 }, 'second'),
    (error) => {
      assert.ok(error instanceof ConstraintConflictError);
      assert.equal(error.details.underlyingLayer, 'base');
      assert.equal(error.details.underlyingSource, 'base');
      assert.equal(error.details.composition.ok, false);
      return true;
    },
  );
  assert.deepEqual(snapshot(layers), before);
  assert.throws(() => layers.addTemporary({ type: 'axisX', x: 61 }, 'parallel'), (error) => error.details.underlyingLayer === 'temporary');
  assert.deepEqual(snapshot(layers), before);
});

test('the lock yields: it is the lowest layer and never alters the layers above it', () => {
  const layers = new ComposedNodeLayers(RING);
  const base = layers.base;
  layers.setLock({ type: 'locked', x: 100, y: 0 });
  assert.deepEqual(layers.user, { type: 'locked', x: 100, y: 0 });
  layers.recompose();
  assert.deepEqual(layers.effective, { type: 'locked', x: 100, y: 0 });
  assert.equal(layers.base, base);
  assert.deepEqual(layers.activeDescriptorList().map((d) => d.type), ['ring', 'locked']);

  // A temporary constraint that conflicts with the lock is accepted: the lock is what yields.
  layers.addTemporary({ type: 'axisX', x: 60 }, 'drag', 'interaction');
  layers.setLock(null);
  layers.recompose({ x: 60, y: 70 });
  assert.deepEqual(layers.effective, { type: 'locked', x: 60, y: 80 });
  assert.equal(layers.user, null);
});

test('temporary constraints are removed in any order without disturbing the layers beneath', () => {
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const layers = new ComposedNodeLayers(FREE);
    layers.setAnchor('root', { type: 'axisY', y: 0 });
    layers.setLock({ type: 'locked', x: 5, y: 0 });
    const tokens = { a: layers.addTemporary({ type: 'axisX', x: 5 }, 'align', 'alignment'), b: layers.addTemporary({ type: 'axisY', y: 0 }, 'drag') };
    for (const key of order) layers.removeTemporary(tokens[key]);
    assert.deepEqual(layers.temporaries, []);
    assert.deepEqual(layers.base, FREE);
    assert.deepEqual(layers.anchors.map((a) => a.name), ['root']);
    assert.deepEqual(layers.lock, { type: 'locked', x: 5, y: 0 });
  }
  const layers = new ComposedNodeLayers(FREE);
  const token = layers.addTemporary(FREE, 'x');
  layers.removeTemporary(token);
  assert.throws(() => layers.removeTemporary(token), UnknownTemporaryConstraintError);
});

test('cloneWithBase replaces the base without losing anchors or temporaries and does not touch the original', () => {
  const layers = new ComposedNodeLayers(RING);
  layers.setAnchor('root', { type: 'axisX', x: 60 });
  layers.addTemporary({ type: 'axisX', x: 60 }, 'align', 'alignment');
  layers.setLock({ type: 'locked', x: 60, y: 80 });
  const original = snapshot(layers);

  const compatible = layers.cloneWithBase({ type: 'axisX', x: 60 });
  assert.deepEqual(compatible.base, { type: 'axisX', x: 60 });
  assert.deepEqual(compatible.anchors, layers.anchors);
  assert.deepEqual(compatible.temporaries, layers.temporaries);
  assert.equal(compatible.lock, null, 'the lock is re-evaluated by the engine, not carried over');
  assert.deepEqual(snapshot(layers), original);

  assert.throws(
    () => layers.cloneWithBase({ type: 'axisX', x: 61 }),
    (error) => error instanceof ConstraintConflictError && /replacement base constraint/.test(error.message),
  );
  assert.deepEqual(snapshot(layers), original);
});

test('system anchors are independent of the base and rejected when they contradict it', () => {
  const layers = new ComposedNodeLayers(RING);
  layers.setAnchor('root', { type: 'locked', x: 100, y: 0 });
  assert.deepEqual(layers.anchors, [{ name: 'root', descriptor: { type: 'locked', x: 100, y: 0 } }]);
  layers.recompose();
  assert.deepEqual(layers.effective, { type: 'locked', x: 100, y: 0 });

  assert.throws(() => layers.setAnchor('other', { type: 'locked', x: 0, y: 100 }), ConstraintConflictError);
  assert.deepEqual(layers.anchors.map((a) => a.name), ['root'], 'the rejected anchor was not kept');
  assert.throws(() => layers.setAnchor('root', { type: 'locked', x: 0, y: 120 }), ConstraintConflictError);
  assert.deepEqual(layers.anchors[0].descriptor, { type: 'locked', x: 100, y: 0 }, 'a rejected change leaves the previous anchor');
  layers.setAnchor('root', { type: 'locked', x: 0, y: 100 });
  assert.deepEqual(layers.anchors[0].descriptor, { type: 'locked', x: 0, y: 100 }, 'a valid replacement is accepted');
  layers.setAnchor('root', { type: 'locked', x: 100, y: 0 });

  assert.equal(layers.clearAnchor('root'), true);
  assert.equal(layers.clearAnchor('root'), false);
  layers.recompose();
  assert.deepEqual(layers.effective, RING);
});

test('recompose keeps an ambiguous node on the intersection nearest its position and reports changes', () => {
  const layers = new ComposedNodeLayers({ type: 'axisX', x: 60 });
  layers.addTemporary(RING, 'ring');
  assert.equal(layers.recompose({ x: 60, y: 70 }), true);
  assert.deepEqual(layers.effective, { type: 'locked', x: 60, y: 80 });
  const first = layers.effective;
  assert.equal(layers.recompose({ x: 60, y: 80 }), false, 'unchanged effective constraint');
  assert.equal(layers.effective, first, 'the same object is kept');
  assert.equal(layers.composition.status, 'ambiguous');
  assert.deepEqual(layers.composition.solutions, [{ x: 60, y: -80 }, { x: 60, y: 80 }]);
});

test('invalid requests are rejected', () => {
  const layers = new ComposedNodeLayers(RING);
  assert.throws(() => layers.addTemporary(FREE, ''), TypeError);
  assert.throws(() => layers.addTemporary(FREE, 'x', 'unknown-kind'), TypeError);
  assert.throws(() => layers.addTemporary({ type: 'locked', x: NaN, y: 0 }, 'x'), MotionDescriptorError);
  assert.throws(() => layers.setAnchor('', FREE), TypeError);
  assert.throws(() => layers.setLock({ type: 'pinned' }), MotionDescriptorError);
  assert.throws(() => new ComposedNodeLayers({ type: 'ring', cx: 0, cy: 0, radius: -1 }), MotionDescriptorError);
  assert.deepEqual(layers.temporaries, []);
});

test('the effective descriptor is the owning layer\'s own object, so unwinding temporaries restores the identical base and lock objects', () => {
  const layers = new ComposedNodeLayers(RING);
  const base = layers.base;
  assert.equal(layers.effective, base);

  const token = layers.addTemporary({ type: 'locked', x: 100, y: 0 }, 'drag');
  layers.recompose();
  assert.deepEqual(layers.effective, { type: 'locked', x: 100, y: 0 });
  assert.equal(layers.base, base, 'a temporary constraint never touches the base');
  layers.removeTemporary(token);
  layers.recompose();
  assert.equal(layers.effective, base, 'the identical base object is effective again');

  // A persistent lock is independent of temporary constraints and survives their whole life cycle.
  layers.setLock({ type: 'locked', x: 100, y: 0 });
  const lock = layers.lock;
  const hold = layers.addTemporary({ type: 'locked', x: 100, y: 0 }, 'align');
  layers.removeTemporary(hold);
  layers.recompose();
  assert.equal(layers.lock, lock);
  assert.equal(layers.effective, lock, 'with the lock the only narrowing layer left, it is effective');
  layers.setLock(null);
  layers.recompose();
  assert.equal(layers.effective, base);
});

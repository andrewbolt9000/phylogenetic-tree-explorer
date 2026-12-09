import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPOSITION_OUTCOMES,
  DEGENERATE_CODE,
  SELECTION_POLICIES,
  composeConstraints,
  findConflictingSource,
} from './constraintComposition.js';
import { combineDescriptors } from './constraintGeometry.js';
import { MotionDescriptorError } from './motionDescriptors.js';

const FREE = { type: 'free' };
const RING = { type: 'ring', cx: 0, cy: 0, radius: 100 };
const VERTICAL = { type: 'axisX', x: 60 };
const HORIZONTAL = { type: 'axisY', y: 0 };

const source = (id, descriptor, layer = 'base') => ({ id, layer, descriptor });
const outcomes = (result) => result.steps.map((step) => step.outcome);

test('with nothing or only free constraints the node is free', () => {
  assert.equal(composeConstraints([]).status, 'free');
  const result = composeConstraints([source('a', FREE), source('b', FREE, 'temporary')]);
  assert.equal(result.status, 'free');
  assert.deepEqual(outcomes(result), ['redundant', 'redundant']);
  assert.equal(result.degreesOfFreedom, 2);
  assert.equal(result.degenerate, null);
});

test('a constraint that already follows from the others is redundant and a narrower one is compatible', () => {
  const ring = composeConstraints([source('layout', RING), source('free', FREE, 'temporary')]);
  assert.deepEqual(outcomes(ring), ['compatible', 'redundant']);
  assert.deepEqual(ring.effective, RING, 'the free constraint adds nothing');
  assert.deepEqual(ring.contributors, ['layout']);

  const same = composeConstraints([source('one', VERTICAL), source('two', { type: 'line', px: 60, py: 5, dx: 0, dy: 2 })]);
  assert.deepEqual(outcomes(same), ['compatible', 'redundant'], 'the same line stated twice');
  assert.equal(same.status, 'region');
  assert.equal(same.effective.type, 'axisX');

  const lockedOnRing = composeConstraints([source('ring', RING), source('pin', { type: 'locked', x: 100, y: 0 }, 'lock')]);
  assert.deepEqual(outcomes(lockedOnRing), ['compatible', 'compatible']);
  assert.deepEqual(lockedOnRing.effective, { type: 'locked', x: 100, y: 0 });
});

test('two independent constraints that meet in one place leave a unique, degenerate position', () => {
  const result = composeConstraints([source('column', { type: 'axisX', x: 5 }), source('row', { type: 'axisY', y: 7 }, 'temporary')]);
  assert.deepEqual(outcomes(result), ['compatible', 'independent']);
  assert.equal(result.status, 'unique');
  assert.deepEqual(result.effective, { type: 'locked', x: 5, y: 7 });
  assert.equal(result.degreesOfFreedom, 0);
  assert.equal(result.degenerate.code, DEGENERATE_CODE);
  assert.deepEqual(result.degenerate.sources, ['column', 'row']);
  assert.match(result.degenerate.message, /cross in a single position/);

  const oblique = composeConstraints([source('a', { type: 'line', px: 0, py: 0, dx: 1, dy: 1 }), source('b', { type: 'line', px: 0, py: 10, dx: 1, dy: -1 })]);
  assert.deepEqual(oblique.selected, { x: 5, y: 5 });
});

test('a tangent meeting is independent and flagged, and also degenerate', () => {
  const result = composeConstraints([source('ring', RING), source('wall', { type: 'axisX', x: 100 })]);
  assert.deepEqual(outcomes(result), ['compatible', 'independent']);
  assert.equal(result.tangent, true);
  assert.equal(result.steps[1].tangent, true);
  assert.deepEqual(result.selected, { x: 100, y: 0 });
  assert.match(result.degenerate.message, /tangent/);
  assert.equal(result.degenerate.tangent, true);
});

test('an ambiguous meeting lists both solutions and resolves them deterministically', () => {
  const sources = [source('ring', RING), source('column', VERTICAL, 'temporary')];
  const none = composeConstraints(sources);
  assert.equal(none.status, 'ambiguous');
  assert.deepEqual(outcomes(none), ['compatible', 'ambiguous']);
  assert.deepEqual(none.solutions, [{ x: 60, y: -80 }, { x: 60, y: 80 }], 'solutions are listed in ascending (x, y) order');
  assert.deepEqual(none.selected, { x: 60, y: -80 });
  assert.equal(none.selection.policy, SELECTION_POLICIES.FIRST_IN_XY_ORDER);

  const near = composeConstraints(sources, { preferred: { x: 60, y: 30 } });
  assert.deepEqual(near.selected, { x: 60, y: 80 });
  assert.equal(near.selection.policy, SELECTION_POLICIES.NEAREST_TO_CURRENT);
  assert.deepEqual(near.selection.preferred, { x: 60, y: 30 });
  assert.deepEqual(composeConstraints(sources, { preferred: { x: 60, y: -30 } }).selected, { x: 60, y: -80 });
  assert.deepEqual(composeConstraints(sources, { preferred: { x: 60, y: 0 } }).selected, { x: 60, y: -80 }, 'an exact tie goes to the first solution');

  assert.deepEqual(composeConstraints(sources, { preferred: { x: 1, y: 2 } }), composeConstraints(sources, { preferred: { x: 1, y: 2 } }));
  assert.deepEqual(near.effective, { type: 'locked', x: 60, y: 80 });
  assert.ok(near.degenerate, 'choosing between solutions removes all movement without an explicit pin');
});

test('a later constraint can resolve an ambiguity or contradict every remaining solution', () => {
  const sources = [source('ring', RING), source('column', VERTICAL, 'temporary')];
  const resolved = composeConstraints([...sources, source('pin', { type: 'locked', x: 60, y: 80 }, 'lock')]);
  assert.deepEqual(outcomes(resolved), ['compatible', 'ambiguous', 'compatible']);
  assert.equal(resolved.status, 'unique');
  assert.deepEqual(resolved.selected, { x: 60, y: 80 });
  assert.equal(resolved.degenerate, null, 'an explicit pin is not a degenerate result');

  const row = composeConstraints([...sources, source('row', { type: 'axisY', y: 80 }, 'lock')]);
  assert.deepEqual(row.selected, { x: 60, y: 80 }, 'a line through one of the two points picks it');
  assert.equal(row.status, 'unique');

  const contradicted = composeConstraints([...sources, source('pin', { type: 'locked', x: 60, y: 10 }, 'lock')]);
  assert.equal(contradicted.ok, false);
  assert.equal(contradicted.failedAt.sourceId, 'pin');
  assert.equal(contradicted.failedAt.outcome, COMPOSITION_OUTCOMES.INCONSISTENT);
  assert.deepEqual(contradicted.failedAt.candidates, [{ x: 60, y: -80 }, { x: 60, y: 80 }]);
});

test('inconsistent constraints are reported with the source that could not coexist', () => {
  const cases = [
    ['parallel lines', [source('a', VERTICAL), source('b', { type: 'axisX', x: 61 }, 'temporary')], 'b', /parallel and distinct/],
    ['a line missing a ring', [source('ring', RING), source('wall', { type: 'axisX', x: 150 }, 'temporary')], 'wall', /do not intersect/],
    ['concentric rings', [source('a', RING), source('b', { ...RING, radius: 90 }, 'temporary')], 'b', /do not intersect/],
    ['a pin off a ring', [source('ring', RING), source('pin', { type: 'locked', x: 120, y: 0 }, 'lock')], 'pin', /off the ring/],
    ['two pins', [source('a', { type: 'locked', x: 1, y: 1 }), source('b', { type: 'locked', x: 2, y: 1 }, 'lock')], 'b', /off the locked/],
  ];
  for (const [label, sources, culprit, pattern] of cases) {
    const result = composeConstraints(sources);
    assert.equal(result.ok, false, label);
    assert.equal(result.failedAt.sourceId, culprit, label);
    assert.match(result.failedAt.reason, pattern, label);
    assert.equal(result.failedAt.outcome, 'inconsistent');
  }
});

test('every pair of constraints composes exactly as the Phase 1 combination says', () => {
  const descriptors = [
    FREE, RING, VERTICAL, HORIZONTAL, { type: 'axisX', x: 100 }, { type: 'axisX', x: 150 },
    { type: 'ring', cx: 80, cy: 0, radius: 60 }, { type: 'ring', cx: 100, cy: 0, radius: 100 },
    { type: 'line', px: 0, py: 0, dx: 1, dy: 1 }, { type: 'locked', x: 100, y: 0 }, { type: 'locked', x: 3, y: 4 },
  ];
  let ambiguous = 0;
  let inconsistent = 0;
  for (const a of descriptors) {
    for (const b of descriptors) {
      const combined = combineDescriptors(a, b);
      const composed = composeConstraints([source('a', a), source('b', b)]);
      if (combined.status === 'inconsistent') {
        assert.equal(composed.ok, false, `${JSON.stringify(a)} + ${JSON.stringify(b)}`);
        inconsistent += 1;
      } else if (combined.status === 'ambiguous') {
        assert.deepEqual(composed.solutions, combined.solutions);
        assert.equal(composed.status, 'ambiguous');
        ambiguous += 1;
      } else if (combined.status === 'independent') {
        assert.equal(composed.status, 'unique');
        assert.deepEqual(composed.selected, { x: combined.descriptor.x, y: combined.descriptor.y });
      } else {
        assert.ok(composed.ok);
        assert.equal(composed.effective.type === 'locked' || combined.descriptor.type === composed.effective.type, true);
      }
    }
  }
  assert.ok(ambiguous > 0 && inconsistent > 0, 'the set covers both outcomes');
});

test('the result of a compatible set does not depend on the order of its sources', () => {
  const compatible = [source('ring', RING), source('column', VERTICAL), source('pin', { type: 'locked', x: 60, y: 80 })];
  const reference = composeConstraints(compatible);
  const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const order of permutations) {
    const result = composeConstraints(order.map((i) => compatible[i]));
    assert.ok(result.ok, order.join());
    assert.deepEqual(result.effective, reference.effective, order.join());
  }
  const contradictory = [source('ring', RING), source('column', VERTICAL), source('pin', { type: 'locked', x: 60, y: 10 })];
  for (const order of permutations) {
    assert.equal(composeConstraints(order.map((i) => contradictory[i])).ok, false, order.join());
  }
});

test('findConflictingSource names the highest-precedence source that a candidate cannot coexist with', () => {
  const layers = [source('base', { type: 'axisY', y: 0 }), source('anchor:root', { type: 'axisX', x: 40 }, 'anchor')];
  const onBoth = findConflictingSource(layers, source('lock', { type: 'locked', x: 40, y: 0 }, 'lock'));
  assert.equal(onBoth, null);

  const offBase = findConflictingSource(layers, source('lock', { type: 'locked', x: 40, y: 9 }, 'lock'));
  assert.equal(offBase.source.id, 'base');
  assert.equal(offBase.composition.failedAt.sourceId, 'lock');

  const offAnchor = findConflictingSource(layers, source('lock', { type: 'locked', x: 99, y: 0 }, 'lock'));
  assert.equal(offAnchor.source.id, 'anchor:root', 'compatible with the base alone, so the anchor is the obstacle');
});

test('invalid sources are rejected and results are frozen', () => {
  assert.throws(() => composeConstraints('x'), TypeError);
  assert.throws(() => composeConstraints([null]), TypeError);
  assert.throws(() => composeConstraints([{ descriptor: FREE }]), TypeError);
  assert.throws(() => composeConstraints([source('a', FREE), source('a', FREE)]), /more than once/);
  assert.throws(() => composeConstraints([source('a', { type: 'ring', cx: 0, cy: 0, radius: 0 })]), MotionDescriptorError);
  const result = composeConstraints([source('a', RING)]);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.steps) && Object.isFrozen(result.effective));
});

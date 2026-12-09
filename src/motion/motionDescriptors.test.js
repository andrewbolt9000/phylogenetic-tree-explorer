import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPATIBILITY_TOLERANCE,
  MOTION_TYPES,
  MotionDescriptorError,
  degreesOfFreedom,
  describeRestrictionConflict,
  generalizedState,
  positionResidual,
  projectPosition,
  projectVelocity,
  stepAlongConstraint,
  validateMotionDescriptor,
  velocityResidual,
} from './motionDescriptors.js';

const RING = { type: 'ring', cx: 10, cy: -20, radius: 50 };
const VALID = {
  free: { type: 'free' },
  axisX: { type: 'axisX', x: 12 },
  axisY: { type: 'axisY', y: -7 },
  ring: RING,
  locked: { type: 'locked', x: 3, y: 4 },
};

function assertClose(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

test('the five motion types validate into frozen copies with their degrees of freedom', () => {
  assert.deepEqual([...MOTION_TYPES], ['free', 'axisX', 'axisY', 'ring', 'locked']);
  const expectedFreedom = { free: 2, axisX: 1, axisY: 1, ring: 1, locked: 0 };
  for (const type of MOTION_TYPES) {
    const validated = validateMotionDescriptor(VALID[type]);
    assert.deepEqual(validated, VALID[type]);
    assert.notEqual(validated, VALID[type]);
    assert.ok(Object.isFrozen(validated));
    assert.equal(degreesOfFreedom(validated), expectedFreedom[type]);
  }
});

test('invalid descriptors are rejected instead of being defaulted or coerced', () => {
  const invalid = [
    undefined,
    null,
    'ring',
    [],
    {},
    { type: 'band', y: 1 },
    { type: 'Ring', cx: 0, cy: 0, radius: 1 },
    { type: 'axisX' },
    { type: 'axisX', x: NaN },
    { type: 'axisX', x: '12' },
    { type: 'axisY', y: Infinity },
    { type: 'axisY', y: null },
    { type: 'locked', x: 1 },
    { type: 'locked', x: 1, y: -Infinity },
    { type: 'ring', cx: 0, cy: 0 },
    { type: 'ring', cx: 0, cy: 0, radius: 0 },
    { type: 'ring', cx: 0, cy: 0, radius: -5 },
    { type: 'ring', cx: NaN, cy: 0, radius: 5 },
    { type: 'ring', cx: 0, cy: 0, radius: Infinity },
    { type: 'ring', cx: 0, cy: 0, radius: 5, r: 5 },
    { type: 'free', x: 1 },
    { type: 'axisX', x: 1, y: 2 },
  ];
  for (const descriptor of invalid) {
    assert.throws(
      () => validateMotionDescriptor(descriptor),
      (error) => error instanceof MotionDescriptorError && error.code === 'INVALID_MOTION_DESCRIPTOR',
      `expected rejection of ${JSON.stringify(descriptor)}`,
    );
  }
});

test('position projection keeps the fixed part of each constraint exactly', () => {
  assert.deepEqual(projectPosition(VALID.free, 5, 6), { x: 5, y: 6, degenerate: false });
  assert.deepEqual(projectPosition(VALID.axisX, 5, 6), { x: 12, y: 6, degenerate: false });
  assert.deepEqual(projectPosition(VALID.axisY, 5, 6), { x: 5, y: -7, degenerate: false });
  assert.deepEqual(projectPosition(VALID.locked, 5, 6), { x: 3, y: 4, degenerate: false });

  const onRing = projectPosition(RING, 10 + 30, -20 + 40);
  assertClose(onRing.x, 10 + 30);
  assertClose(onRing.y, -20 + 40);
  const pulledIn = projectPosition(RING, 10 + 300, -20);
  assertClose(pulledIn.x, 60);
  assertClose(pulledIn.y, -20);
  assertClose(positionResidual(RING, pulledIn.x, pulledIn.y), 0);
});

test('a point at a ring center is rejected unless a fallback angle is supplied and is then flagged', () => {
  assert.throws(() => projectPosition(RING, 10, -20), MotionDescriptorError);
  const placed = projectPosition(RING, 10, -20, Math.PI / 2);
  assert.equal(placed.degenerate, true);
  assertClose(placed.x, 10);
  assertClose(placed.y, 30);
});

test('velocity projection removes exactly the forbidden component', () => {
  assert.deepEqual(projectVelocity(VALID.free, 0, 0, 3, 4), { vx: 3, vy: 4 });
  assert.deepEqual(projectVelocity(VALID.axisX, 12, 0, 3, 4), { vx: 0, vy: 4 });
  assert.deepEqual(projectVelocity(VALID.axisY, 0, -7, 3, 4), { vx: 3, vy: 0 });
  assert.deepEqual(projectVelocity(VALID.locked, 3, 4, 3, 4), { vx: 0, vy: 0 });

  // At the rightmost ring point the radial direction is +x and the tangent is +y.
  const tangent = projectVelocity(RING, 60, -20, 7, 2);
  assertClose(tangent.vx, 0);
  assertClose(tangent.vy, 2);
  assertClose(velocityResidual(RING, 60, -20, tangent.vx, tangent.vy), 0);
  assertClose(velocityResidual(RING, 60, -20, 7, 2), 7);
  assert.throws(() => projectVelocity(RING, 10, -20, 1, 1), MotionDescriptorError);
});

test('residuals measure the distance from each constraint', () => {
  assert.equal(positionResidual(VALID.free, 99, -99), 0);
  assert.equal(positionResidual(VALID.axisX, 15, 100), 3);
  assert.equal(positionResidual(VALID.axisY, 100, -3), 4);
  assert.equal(positionResidual(VALID.locked, 6, 8), 5);
  assertClose(positionResidual(RING, 10, -20 + 53), 3);
  assert.equal(velocityResidual(VALID.free, 0, 0, 9, 9), 0);
  assert.equal(velocityResidual(VALID.axisX, 12, 0, -2, 9), 2);
  assert.equal(velocityResidual(VALID.axisY, 0, -7, 9, -2), 2);
  assert.equal(velocityResidual(VALID.locked, 3, 4, 3, 4), 5);
});

test('generalized coordinates expose only the free coordinates of each type', () => {
  assert.deepEqual(generalizedState(VALID.free, 1, 2, 3, 4), { coordinates: { x: 1, y: 2 }, velocity: { vx: 3, vy: 4 } });
  assert.deepEqual(generalizedState(VALID.axisX, 12, 2, 0, 4), { coordinates: { y: 2 }, velocity: { vy: 4 } });
  assert.deepEqual(generalizedState(VALID.axisY, 1, -7, 3, 0), { coordinates: { x: 1 }, velocity: { vx: 3 } });
  assert.deepEqual(generalizedState(VALID.locked, 3, 4, 0, 0), { coordinates: {}, velocity: {} });

  const ring = generalizedState(RING, 10, 30, -5, 0);
  assertClose(ring.coordinates.angle, Math.PI / 2);
  assertClose(ring.velocity.tangentialSpeed, 5);
  assertClose(ring.velocity.angularVelocity, 0.1);
});

test('a ring step advances the angle by speed / radius and carries the speed to the new tangent', () => {
  let state = { x: 60, y: -20, vx: 0, vy: 5 };
  for (let step = 1; step <= 200; step += 1) {
    state = stepAlongConstraint(RING, state.x, state.y, state.vx, state.vy);
    assertClose(positionResidual(RING, state.x, state.y), 0, 1e-9);
    assertClose(velocityResidual(RING, state.x, state.y, state.vx, state.vy), 0, 1e-9);
    assertClose(Math.hypot(state.vx, state.vy), 5, 1e-9);
  }
  // 200 steps of 0.1 rad is 20 rad around the ring.
  const expectedAngle = Math.atan2(Math.sin(20), Math.cos(20));
  assertClose(Math.atan2(state.y + 20, state.x - 10), expectedAngle, 1e-9);
});

test('axis and locked steps never change their fixed coordinates', () => {
  assert.deepEqual(stepAlongConstraint(VALID.free, 1, 2, 3, 4), { x: 4, y: 6, vx: 3, vy: 4 });
  assert.deepEqual(stepAlongConstraint(VALID.axisX, 12, 2, 0, 4), { x: 12, y: 6, vx: 0, vy: 4 });
  assert.deepEqual(stepAlongConstraint(VALID.axisY, 1, -7, 3, 0), { x: 4, y: -7, vx: 3, vy: 0 });
  assert.deepEqual(stepAlongConstraint(VALID.locked, 3, 4, 0, 0), { x: 3, y: 4, vx: 0, vy: 0 });
});

test('a descriptor restricts another only when it permits no additional position', () => {
  const onRingLock = { type: 'locked', x: 60, y: -20 };
  const compatible = [
    [VALID.free, VALID.ring],
    [VALID.free, VALID.locked],
    [VALID.axisX, { type: 'axisX', x: 12 }],
    [VALID.axisX, { type: 'locked', x: 12, y: 500 }],
    [VALID.axisY, { type: 'locked', x: 500, y: -7 }],
    [RING, { ...RING }],
    [RING, onRingLock],
    [VALID.locked, { type: 'locked', x: 3, y: 4 }],
  ];
  for (const [underlying, candidate] of compatible) {
    assert.equal(describeRestrictionConflict(underlying, candidate), null);
  }

  const contradictory = [
    [VALID.axisX, VALID.free],
    [VALID.axisX, { type: 'axisX', x: 13 }],
    [VALID.axisX, VALID.axisY],
    [VALID.axisX, { type: 'locked', x: 13, y: 0 }],
    [VALID.axisY, { type: 'locked', x: 0, y: 0 }],
    [RING, VALID.free],
    [RING, { ...RING, radius: 51 }],
    [RING, { type: 'locked', x: 10, y: -20 }],
    [RING, VALID.axisX],
    [VALID.locked, VALID.free],
    [VALID.locked, { type: 'locked', x: 3, y: 5 }],
    [VALID.locked, VALID.ring],
  ];
  for (const [underlying, candidate] of contradictory) {
    assert.equal(typeof describeRestrictionConflict(underlying, candidate), 'string');
  }
});

test('the restriction tolerance is far smaller than the 0.01 px constraint tolerance', () => {
  assert.ok(COMPATIBILITY_TOLERANCE <= 1e-6);
  const within = { type: 'locked', x: 60 + COMPATIBILITY_TOLERANCE / 2, y: -20 };
  const outside = { type: 'locked', x: 60 + COMPATIBILITY_TOLERANCE * 2, y: -20 };
  assert.equal(describeRestrictionConflict(RING, within), null);
  assert.match(describeRestrictionConflict(RING, outside), /off the underlying ring/);
});

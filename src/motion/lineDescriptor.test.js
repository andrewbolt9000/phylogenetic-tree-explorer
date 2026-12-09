import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstrainedMotionEngine } from './constrainedMotionEngine.js';
import { ConstraintConflictError } from './constraintLayers.js';
import { ComposedNodeLayers } from './composedLayers.js';
import {
  MOTION_TYPES,
  MotionDescriptorError,
  SUPPORTED_MOTION_TYPES,
  degreesOfFreedom,
  describeRestrictionConflict,
  generalizedState,
  lineGeometry,
  positionResidual,
  projectPosition,
  projectVelocity,
  stepAlongConstraint,
  validateMotionDescriptor,
  velocityResidual,
} from './motionDescriptors.js';
import { createSyntheticMotionGraph } from './syntheticMotionGraph.js';

const OBLIQUE = { type: 'line', px: 10, py: -5, dx: 3, dy: 4 };
const asVerticalLine = (x) => ({ type: 'line', px: x, py: 0, dx: 0, dy: 1 });
const asHorizontalLine = (y) => ({ type: 'line', px: 0, py: y, dx: 1, dy: 0 });

test('line is a supported descriptor alongside the unchanged Phase 0 types', () => {
  assert.deepEqual([...SUPPORTED_MOTION_TYPES], [...MOTION_TYPES, 'line']);
  const validated = validateMotionDescriptor(OBLIQUE);
  assert.deepEqual(validated, OBLIQUE);
  assert.ok(Object.isFrozen(validated));
  assert.equal(degreesOfFreedom(validated), 1);
  assert.deepEqual(lineGeometry(validated), { px: 10, py: -5, ux: 0.6, uy: 0.8 });
});

test('invalid line descriptors are rejected rather than repaired', () => {
  for (const descriptor of [
    { type: 'line', px: 0, py: 0, dx: 0, dy: 0 },
    { type: 'line', px: 0, py: 0, dx: 1 },
    { type: 'line', px: NaN, py: 0, dx: 1, dy: 0 },
    { type: 'line', px: 0, py: 0, dx: Infinity, dy: 0 },
    { type: 'line', px: 0, py: 0, dx: 1, dy: 0, angle: 3 },
  ]) {
    assert.throws(() => validateMotionDescriptor(descriptor), MotionDescriptorError, JSON.stringify(descriptor));
  }
});

test('an oblique line projects positions and velocities onto itself', () => {
  const line = lineGeometry(OBLIQUE);
  const projected = projectPosition(OBLIQUE, 50, 20);
  assert.ok(positionResidual(OBLIQUE, projected.x, projected.y) < 1e-12);
  // The projection is the foot of the perpendicular.
  const along = (projected.x - 50) * line.ux + (projected.y - 20) * line.uy;
  assert.ok(Math.abs(along) < 1e-12);

  const velocity = projectVelocity(OBLIQUE, projected.x, projected.y, 5, -1);
  assert.ok(velocityResidual(OBLIQUE, projected.x, projected.y, velocity.vx, velocity.vy) < 1e-12);
  assert.ok(Math.abs(velocity.vx * line.ux + velocity.vy * line.uy - (5 * 0.6 - 1 * 0.8)) < 1e-12);

  let state = { ...projected, vx: velocity.vx, vy: velocity.vy };
  for (let step = 0; step < 500; step += 1) {
    state = stepAlongConstraint(OBLIQUE, state.x, state.y, state.vx, state.vy);
    assert.ok(positionResidual(OBLIQUE, state.x, state.y) < 1e-9);
  }
  assert.ok(Math.abs(generalizedState(OBLIQUE, state.x, state.y, state.vx, state.vy).velocity.speed - 2.2) < 1e-12);
});

test('axisX and axisY are exact special cases of line', () => {
  const samples = [[3.25, -7.5, 1.5, -2.25], [-100.125, 44.5, -0.5, 9], [0, 0, 0, -3]];
  for (const [x, y, vx, vy] of samples) {
    for (const [axis, line] of [[{ type: 'axisX', x: 12.5 }, asVerticalLine(12.5)], [{ type: 'axisY', y: -8.75 }, asHorizontalLine(-8.75)]]) {
      const axisPosition = projectPosition(axis, x, y);
      assert.deepEqual(projectPosition(line, x, y), axisPosition);
      assert.deepEqual(projectVelocity(line, axisPosition.x, axisPosition.y, vx, vy),
        projectVelocity(axis, axisPosition.x, axisPosition.y, vx, vy));
      assert.deepEqual(stepAlongConstraint(line, axisPosition.x, axisPosition.y, vx, vy),
        stepAlongConstraint(axis, axisPosition.x, axisPosition.y, vx, vy));
      assert.equal(positionResidual(line, x, y), positionResidual(axis, x, y));
      assert.equal(velocityResidual(line, x, y, vx, vy), velocityResidual(axis, x, y, vx, vy));
    }
  }
});

test('an engine run with axis-aligned lines matches the same run with axisX and axisY bit for bit', () => {
  const { nodes } = createSyntheticMotionGraph();
  const asLines = nodes.map((node) => {
    if (node.constraint.type === 'axisX') return { ...node, constraint: asVerticalLine(node.constraint.x) };
    if (node.constraint.type === 'axisY') return { ...node, constraint: asHorizontalLine(node.constraint.y) };
    return node;
  });
  const forces = () => [
    { name: 'charge', force: forceManyBody().strength(-30) },
    { name: 'collide', force: forceCollide().radius((node) => node.radius) },
  ];
  const axes = new ConstrainedMotionEngine({ nodes, forces: forces() }).tick(300);
  const lines = new ConstrainedMotionEngine({ nodes: asLines, forces: forces() }).tick(300);
  assert.deepEqual(lines.snapshot(), axes.snapshot());
});

test('an oblique line keeps a node on it while D3 forces act', () => {
  const nodes = [
    { id: 'slider', x: 10, y: -5, radius: 6, constraint: OBLIQUE },
    { id: 'pusher-a', x: 16, y: 3, radius: 6, constraint: { type: 'free' } },
    { id: 'pusher-b', x: 0, y: -10, radius: 6, constraint: { type: 'free' } },
  ];
  const engine = new ConstrainedMotionEngine({
    nodes,
    forces: [
      { name: 'charge', force: forceManyBody().strength(-30) },
      { name: 'collide', force: forceCollide().radius((node) => node.radius) },
    ],
  });
  for (let tick = 0; tick < 300; tick += 1) {
    engine.tick();
    assert.ok(engine.lastResiduals.maxPositionResidual < 1e-9);
    assert.ok(engine.lastResiduals.maxVelocityResidual < 1e-9);
  }
  const state = engine.getNodeState('slider');
  assert.ok(Math.abs(state.generalized.coordinates.offset) > 1, 'the slider moved along its line');
});

test('line restrictions accept the same line or a point on it and reject everything else', () => {
  assert.equal(describeRestrictionConflict({ type: 'axisX', x: 4 }, asVerticalLine(4)), null);
  assert.equal(describeRestrictionConflict(asVerticalLine(4), { type: 'axisX', x: 4 }), null);
  assert.equal(describeRestrictionConflict(OBLIQUE, { ...OBLIQUE, px: 16, py: 3 }), null);
  assert.equal(describeRestrictionConflict(OBLIQUE, { type: 'line', px: 10, py: -5, dx: -6, dy: -8 }), null);
  assert.equal(describeRestrictionConflict(OBLIQUE, { type: 'locked', x: 13, y: -1 }), null);
  assert.equal(describeRestrictionConflict({ type: 'free' }, OBLIQUE), null);

  assert.match(describeRestrictionConflict(OBLIQUE, { type: 'locked', x: 13, y: 0 }), /off the underlying line/);
  assert.match(describeRestrictionConflict(OBLIQUE, { ...OBLIQUE, px: 11 }), /parallel line/);
  assert.match(describeRestrictionConflict(OBLIQUE, { type: 'axisX', x: 10 }), /not parallel/);
  assert.match(describeRestrictionConflict(OBLIQUE, { type: 'free' }), /not contained/);
  assert.match(describeRestrictionConflict({ type: 'ring', cx: 0, cy: 0, radius: 5 }, OBLIQUE), /not contained/);
  assert.match(describeRestrictionConflict({ type: 'locked', x: 13, y: -1 }, OBLIQUE), /would release/);

  const layers = new ComposedNodeLayers(OBLIQUE);
  assert.throws(() => layers.addTemporary({ type: 'locked', x: 0, y: 0 }, 'drag'), ConstraintConflictError);
  const token = layers.addTemporary({ type: 'locked', x: 13, y: -1 }, 'drag');
  layers.removeTemporary(token);
  assert.equal(layers.effective, layers.base);
});

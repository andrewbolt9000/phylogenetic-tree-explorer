import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyEdgeGeometry,
  closestEdgeApproach,
  combineDescriptors,
  intersectCircles,
  intersectLineCircle,
} from './constraintGeometry.js';

const close = (actual, expected, tolerance = 1e-12) => Math.abs(actual - expected) <= tolerance;
const assertPoint = (point, x, y, tolerance) => {
  assert.ok(close(point.x, x, tolerance) && close(point.y, y, tolerance), `(${point.x}, ${point.y}) is not (${x}, ${y})`);
};

test('a line meets a circle in two, one or no points', () => {
  const vertical = { type: 'axisX', x: 3 };
  const two = intersectLineCircle(vertical, 0, 0, 5);
  assert.equal(two.tangent, false);
  assert.equal(two.points.length, 2);
  assertPoint(two.points[0], 3, -4);
  assertPoint(two.points[1], 3, 4);
  assert.ok(two.points.every((point) => point.x === 3), 'axis-aligned solutions keep the exact axis coordinate');

  const tangent = intersectLineCircle({ type: 'axisX', x: 5 }, 0, 0, 5);
  assert.equal(tangent.tangent, true);
  assert.deepEqual(tangent.points, [{ x: 5, y: 0 }]);

  // Within the 1e-6 px compatibility tolerance a near miss is still a tangent.
  assert.equal(intersectLineCircle({ type: 'axisX', x: 5 + 5e-7 }, 0, 0, 5).points.length, 1);
  assert.deepEqual(intersectLineCircle({ type: 'axisX', x: 5.001 }, 0, 0, 5).points, []);

  const oblique = intersectLineCircle({ type: 'line', px: 0, py: 0, dx: 1, dy: 1 }, 0, 0, Math.SQRT2);
  assertPoint(oblique.points[0], -1, -1);
  assertPoint(oblique.points[1], 1, 1);
});

test('two circles meet in two points, touch, coincide or miss', () => {
  const two = intersectCircles(0, 0, 5, 8, 0, 5);
  assertPoint(two.points[0], 4, -3);
  assertPoint(two.points[1], 4, 3);

  assert.deepEqual(intersectCircles(0, 0, 5, 10, 0, 5).points, [{ x: 5, y: 0 }]);
  const internal = intersectCircles(0, 0, 5, 2, 0, 3);
  assert.equal(internal.tangent, true);
  assertPoint(internal.points[0], 5, 0);

  assert.equal(intersectCircles(0, 0, 5, 0, 0, 5).coincident, true);
  const concentric = intersectCircles(0, 0, 5, 0, 0, 6);
  assert.equal(concentric.coincident, false);
  assert.deepEqual(concentric.points, []);
  assert.deepEqual(intersectCircles(0, 0, 5, 20, 0, 5).points, []);
  assert.deepEqual(intersectCircles(0, 0, 10, 1, 0, 2).points, []);
});

test('edge geometry is classified by the actual combination, not by counting constraints', () => {
  const parent = [0, 0];
  const cases = [
    [{ type: 'free' }, 'articulated', 1, 0],
    [{ type: 'locked', x: 3, y: 4 }, 'redundant', 0, 1],
    [{ type: 'locked', x: 3, y: 5 }, 'inconsistent', 0, 0],
    [{ type: 'axisX', x: 3 }, 'ambiguous', 0, 2],
    [{ type: 'axisX', x: 5 }, 'unique', 0, 1],
    [{ type: 'axisX', x: 6 }, 'inconsistent', 0, 0],
    [{ type: 'ring', cx: 0, cy: 0, radius: 5 }, 'redundant', 1, 0],
    [{ type: 'ring', cx: 0, cy: 0, radius: 6 }, 'inconsistent', 0, 0],
    [{ type: 'ring', cx: 8, cy: 0, radius: 5 }, 'ambiguous', 0, 2],
    [{ type: 'ring', cx: 10, cy: 0, radius: 5 }, 'unique', 0, 1],
  ];
  for (const [child, classification, freedom, solutions] of cases) {
    const result = classifyEdgeGeometry(child, ...parent, 5);
    assert.equal(result.classification, classification, JSON.stringify(child));
    assert.equal(result.degreesOfFreedom, freedom, JSON.stringify(child));
    assert.equal(result.solutions.length, solutions, JSON.stringify(child));
  }
  assert.equal(classifyEdgeGeometry({ type: 'locked', x: 3, y: 5 }, 0, 0, 5).residual > 0.8, true);
});

test('the closest approach stays on the child constraint when the edge cannot be met', () => {
  assert.deepEqual(closestEdgeApproach({ type: 'axisX', x: 9 }, 0, 2, 5), { x: 9, y: 2 });
  assert.deepEqual(closestEdgeApproach({ type: 'locked', x: 1, y: 1 }, 0, 0, 5), { x: 1, y: 1 });
  const nearSide = closestEdgeApproach({ type: 'ring', cx: 20, cy: 0, radius: 5 }, 0, 0, 5);
  assertPoint(nearSide, 15, 0);
  const farSide = closestEdgeApproach({ type: 'ring', cx: 1, cy: 0, radius: 2 }, 0, 0, 10);
  assertPoint(farSide, 3, 0);
});

test('static descriptors combine as redundant, independent, ambiguous or inconsistent', () => {
  const xLine = { type: 'axisX', x: -40 };
  const yLine = { type: 'axisY', y: 12 };
  assert.deepEqual(combineDescriptors(xLine, yLine), { status: 'independent', descriptor: { type: 'locked', x: -40, y: 12 } });

  const onLine = { type: 'locked', x: -40, y: 7 };
  assert.deepEqual(combineDescriptors(xLine, onLine), { status: 'redundant', descriptor: onLine });
  assert.deepEqual(combineDescriptors(onLine, xLine), { status: 'redundant', descriptor: onLine });
  assert.deepEqual(combineDescriptors(xLine, { type: 'axisX', x: -40 }).status, 'redundant');

  const inconsistent = [
    [xLine, { type: 'axisX', x: -39 }],
    [xLine, { type: 'locked', x: 0, y: 0 }],
    [{ type: 'ring', cx: 0, cy: 0, radius: 10 }, { type: 'ring', cx: 0, cy: 0, radius: 11 }],
    [{ type: 'ring', cx: 0, cy: 0, radius: 10 }, { type: 'axisX', x: 11 }],
    [{ type: 'line', px: 0, py: 0, dx: 1, dy: 1 }, { type: 'line', px: 0, py: 1, dx: 2, dy: 2 }],
  ];
  for (const [a, b] of inconsistent) {
    const result = combineDescriptors(a, b);
    assert.equal(result.status, 'inconsistent');
    assert.equal(typeof result.reason, 'string');
  }

  const ambiguous = combineDescriptors({ type: 'ring', cx: 0, cy: 0, radius: 5 }, { type: 'axisX', x: 3 });
  assert.equal(ambiguous.status, 'ambiguous');
  assert.deepEqual(ambiguous.solutions.map(({ x }) => x), [3, 3]);
  assert.ok(ambiguous.solutions[0].y < ambiguous.solutions[1].y, 'solutions are ordered by x, then y');

  const tangent = combineDescriptors({ type: 'ring', cx: 0, cy: 0, radius: 5 }, { type: 'axisY', y: 5 });
  assert.equal(tangent.status, 'independent');
  assert.equal(tangent.tangent, true);

  const crossing = combineDescriptors({ type: 'line', px: 0, py: 0, dx: 1, dy: 1 }, { type: 'line', px: 4, py: 0, dx: -1, dy: 1 });
  assert.equal(crossing.status, 'independent');
  assertPoint(crossing.descriptor, 2, 2);
});

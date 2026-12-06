import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GeometricConstraintSolver } from './geometricConstraintSolver.js';

function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function constraint(source, target, targetLength, extra = {}) {
  return {
    type: 'rigidDistance',
    source,
    target,
    sourceId: source.id,
    targetId: target.id,
    targetLength,
    resolvedTemporalDifference: targetLength,
    temporalUnit: 'Ma',
    pixelsPerTemporalUnit: 1,
    status: 'constrained',
    ...extra,
  };
}

function fixedX(node, targetX, extra = {}) {
  return {
    type: 'fixedX',
    node,
    nodeId: node.id,
    targetX,
    resolvedTemporalValue: targetX,
    interpretation: 'adjusted',
    provenance: { inputSourceRefs: [], mappingRefs: [], qualification: null },
    referenceTime: 0,
    pixelsPerTemporalUnit: 1,
    xOrigin: 100,
    status: 'constrained',
    ...extra,
  };
}

function assertNear(actual, expected, tolerance = 0.010001) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

test('rigid distance projection moves both endpoints when neither is fixed', () => {
  const a = { id: 'a', x: 0, y: 0, vx: 0, vy: 0 };
  const b = { id: 'b', x: 20, y: 0, vx: 0, vy: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([constraint(a, b, 10)]);

  solver.solve([a, b]);

  assertNear(distance(a, b), 10);
  assertNear(a.x, 5);
  assertNear(b.x, 15);
});

test('rigid distance projection keeps one fixed endpoint in place', () => {
  const a = { id: 'a', x: 0, y: 0, fx: 0, fy: 0 };
  const b = { id: 'b', x: 20, y: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([constraint(a, b, 10)]);

  solver.solve([a, b]);

  assert.deepEqual({ x: a.x, y: a.y }, { x: 0, y: 0 });
  assertNear(distance(a, b), 10);
  assertNear(b.x, 10);
});

test('two fixed compatible endpoints are satisfied without movement', () => {
  const a = { id: 'a', x: 0, y: 0, fx: 0, fy: 0 };
  const b = { id: 'b', x: 10, y: 0, fx: 10, fy: 0 };
  const diagnostics = new GeometricConstraintSolver()
    .setConstraints([constraint(a, b, 10)])
    .solve([a, b]);

  assert.deepEqual({ x: a.x, y: a.y, targetX: b.x, targetY: b.y }, {
    x: 0, y: 0, targetX: 10, targetY: 0,
  });
  assert.equal(diagnostics.satisfiedConstraintCount, 1);
  assert.equal(diagnostics.unsatisfiedConstraintCount, 0);
});

test('two fixed incompatible endpoints remain fixed and are diagnosed unsatisfied', () => {
  const a = { id: 'a', x: 0, y: 0, fx: 0, fy: 0 };
  const b = { id: 'b', x: 15, y: 0, fx: 15, fy: 0 };
  const diagnostics = new GeometricConstraintSolver()
    .setConstraints([constraint(a, b, 10)])
    .solve([a, b]);

  assert.equal(a.x, 0);
  assert.equal(b.x, 15);
  assert.equal(diagnostics.unsatisfiedConstraintCount, 1);
  assert.equal(diagnostics.edges[0].absoluteError, 5);
  assert.equal(diagnostics.edges[0].status, 'incompatible');
  assert.match(diagnostics.edges[0].reason, /pinned.*incompatible/i);
});

test('multiple connected constraints converge to their exact lengths', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 7, y: 0 };
  const c = { id: 'c', x: 30, y: 0 };
  a.fx = a.x;
  a.fy = a.y;
  const solver = new GeometricConstraintSolver({ iterations: 40 })
    .setConstraints([
      constraint(a, b, 10),
      constraint(b, c, 8),
    ]);

  const diagnostics = solver.solve([a, b, c]);

  assertNear(distance(a, b), 10);
  assertNear(distance(b, c), 8);
  assert.equal(diagnostics.satisfiedConstraintCount, 2);
  assert.ok(diagnostics.maximumError <= diagnostics.tolerance);
});

test('zero-length constraints are exact and distinct from unresolved constraints', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 8, y: 3 };
  const c = { id: 'c', x: 50, y: 0 };
  const unresolved = constraint(b, c, null, {
    status: 'unresolved',
    reason: 'No eligible selected temporal distance is available.',
  });
  const diagnostics = new GeometricConstraintSolver()
    .setConstraints([constraint(a, b, 0), unresolved])
    .solve([a, b, c]);

  assertNear(distance(a, b), 0);
  assert.equal(c.x, 50);
  assert.equal(diagnostics.constrainedEdgeCount, 1);
  assert.equal(diagnostics.unresolvedEdgeCount, 1);
  assert.equal(diagnostics.edges[1].status, 'unresolved');
  assert.equal(diagnostics.edges[1].absoluteError, null);
  assert.equal(diagnostics.edges[0].resolvedTemporalDifference, 0);
  assert.equal(diagnostics.edges[0].pixelsPerTemporalUnit, 1);
  assert.equal(diagnostics.edges[0].targetLength, 0);
  assertNear(diagnostics.edges[0].actualLength, 0);
});

test('constraints correct positions after force-like movement without permanently changing lengths', () => {
  const a = { id: 'a', x: 0, y: 0, vx: 2, vy: 0 };
  const b = { id: 'b', x: 10, y: 0, vx: -2, vy: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([constraint(a, b, 10)]);

  for (let tick = 0; tick < 25; tick++) {
    a.x += a.vx;
    b.x += b.vx;
    a.vx *= 1.05;
    b.vx *= 1.05;
    const diagnostics = solver.solve([a, b]);
    assert.ok(diagnostics.maximumError <= diagnostics.tolerance);
  }
  assertNear(distance(a, b), 10);
  assert.ok(Number.isFinite(a.x) && Number.isFinite(b.x));
});

test('dragging pins the dragged endpoint; release returns both endpoints to shared correction', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 10, y: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([constraint(a, b, 10)]);

  a.fx = 6;
  a.fy = 4;
  a.x = 6;
  a.y = 4;
  solver.solve([a, b]);
  assert.deepEqual({ x: a.x, y: a.y }, { x: 6, y: 4 });
  assertNear(distance(a, b), 10);

  a.fx = null;
  a.fy = null;
  a.x += 8;
  b.x -= 2;
  solver.solve([a, b]);
  assertNear(distance(a, b), 10);
  assert.notEqual(a.x, 6, 'released node participates in correction again');
});

test('relative velocity is corrected so the next integration does not undo the constraint', () => {
  const a = { id: 'a', x: 0, y: 0, vx: 0, vy: 0 };
  const b = { id: 'b', x: 10, y: 0, vx: 4, vy: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([constraint(a, b, 10)]);

  solver.solve([a, b]);

  assertNear((b.vx - a.vx), 0);
});

test('invalid positions and velocities are corrected without producing NaN or infinity', () => {
  const a = { id: 'a', x: NaN, y: Infinity, vx: Infinity, vy: NaN };
  const b = { id: 'b', x: Infinity, y: NaN, vx: NaN, vy: -Infinity };
  const solver = new GeometricConstraintSolver().setConstraints([constraint(a, b, 10)]);

  const diagnostics = solver.solve([a, b]);

  for (const node of [a, b]) {
    for (const key of ['x', 'y', 'vx', 'vy']) {
      assert.ok(Number.isFinite(node[key]), `${node.id}.${key} should be finite`);
    }
  }
  assert.ok(diagnostics.maximumError <= diagnostics.tolerance);
});

test('fixed X projection changes X, clears horizontal velocity, and preserves Y movement', () => {
  const node = { id: 'n', x: 20, y: 30, vx: 8, vy: 5 };
  const solver = new GeometricConstraintSolver().setConstraints([fixedX(node, 10)]);

  solver.solve([node]);
  node.y += node.vy;
  solver.solve([node]);
  const diagnostics = solver.getFixedXDiagnostics();

  assert.equal(node.x, 10);
  assert.equal(node.vx, 0);
  assert.equal(node.y, 35);
  assert.equal(diagnostics.satisfiedNodeCount, 1);
  assert.equal(diagnostics.maximumCoordinateError, 0);
});

test('fixed X unresolved nodes remain free horizontally and are diagnosed separately', () => {
  const node = { id: 'n', x: 25, y: 4, vx: 3, vy: 2 };
  const solver = new GeometricConstraintSolver().setConstraints([
    fixedX(node, null, {
      status: 'unresolved',
      resolvedTemporalValue: null,
      reason: 'Missing temporal value.',
    }),
  ]);

  solver.solve([node]);
  const diagnostics = solver.getFixedXDiagnostics();

  assert.equal(node.x, 25);
  assert.equal(node.vx, 3);
  assert.equal(diagnostics.unresolvedNodeCount, 1);
  assert.equal(diagnostics.constrainedNodeCount, 0);
});

test('dragged fixed X clamps the constrained axis while releasing restores future projection', () => {
  const node = { id: 'n', x: 50, y: 0, vx: 4, vy: 3, fx: 50, fy: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([fixedX(node, 10)]);

  solver.solve([node]);
  assert.equal(node.x, 50);
  assert.equal(solver.getFixedXDiagnostics().unsatisfiedNodeCount, 1);
  assert.match(solver.getFixedXDiagnostics().nodes[0].reason, /conflicts/);

  node.fx = null;
  node.fy = null;
  solver.solve([node]);
  assert.equal(node.x, 10);
  assert.equal(node.y, 0);
  assert.equal(solver.getFixedXDiagnostics().satisfiedNodeCount, 1);
});

test('fixed X constraints and rigid distances combine through Y when compatible', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 8, y: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([
    fixedX(a, 0),
    fixedX(b, 6),
    constraint(a, b, 10),
  ]);

  const edgeDiagnostics = solver.solve([a, b]);
  const xDiagnostics = solver.getFixedXDiagnostics();

  assert.equal(a.x, 0);
  assert.equal(b.x, 6);
  assertNear(distance(a, b), 10);
  assert.equal(edgeDiagnostics.rigidDistance.satisfiedConstraintCount, 1);
  assert.equal(xDiagnostics.satisfiedNodeCount, 2);
});

test('fixed X constraints detect impossible rigid-edge combinations', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 12, y: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([
    fixedX(a, 0),
    fixedX(b, 12),
    constraint(a, b, 10),
  ]);

  const edgeDiagnostics = solver.solve([a, b]);

  assert.equal(edgeDiagnostics.incompatibleConstraintCount, 1);
  assert.equal(edgeDiagnostics.edges[0].status, 'incompatible');
  assert.match(edgeDiagnostics.edges[0].reason, /horizontal separation greater than the rigid edge length/i);
  assert.equal(a.x, 0);
  assert.equal(b.x, 12);
  assert.equal(solver.getFixedXDiagnostics().satisfiedNodeCount, 2);
});

test('multiple fixed X constraints on one node detect conflicting prescriptions', () => {
  const node = { id: 'node', x: 5, y: 0 };
  const first = fixedX(node, 5, { id: 'fixed-x-a' });
  const second = fixedX(node, 7, { id: 'fixed-x-b' });
  const diagnostics = new GeometricConstraintSolver({ tolerance: 0.01 })
    .setConstraints([first, second])
    .getCombinedDiagnostics();

  assert.equal(diagnostics.fixedX.satisfiedNodeCount, 0);

  const solver = new GeometricConstraintSolver({ tolerance: 0.01 })
    .setConstraints([first, second]);
  const result = solver.solve([node]);
  const conflicts = result.fixedX.nodes.filter(node => node.status === 'incompatible');
  assert.equal(conflicts.length, 2);
  assert.deepEqual(conflicts[0].conflictConstraintIds.sort(), ['fixed-x-a', 'fixed-x-b']);
  assert.match(conflicts[0].reason, /conflicting fixed-X targets/);
  assert.equal(node.x, 5, 'conflicting constraints do not pick a winning value');
});

test('duplicate rigid constraints with conflicting lengths report the constraint set', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 10, y: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([
    constraint(a, b, 10, { id: 'rigid-a' }),
    constraint(a, b, 12, { id: 'rigid-b' }),
  ]);

  solver.solve([a, b]);
  const result = solver.getCombinedDiagnostics();
  const conflicts = result.edges.filter(edge => edge.status === 'incompatible');

  assert.equal(result.incompatibleConstraintCount, 2);
  assert.equal(conflicts.length, 2);
  assert.deepEqual(conflicts[0].conflictConstraintIds.sort(), ['rigid-a', 'rigid-b']);
  assert.match(conflicts[0].reason, /conflicting rigid lengths/);
});

test('missing and invalid constraints are diagnosed separately from unsatisfied geometry', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const solver = new GeometricConstraintSolver().setConstraints([
    fixedX(a, null, {
      id: 'fixed-missing',
      status: 'unresolved',
      reason: 'No eligible temporal value.',
    }),
    fixedX(a, Infinity, { id: 'fixed-invalid' }),
    constraint(a, { id: 'absent' }, 10, {
      id: 'rigid-invalid',
      targetId: 'absent',
    }),
  ]);

  const result = solver.solve([a]);

  assert.equal(result.unresolvedConstraintCount, 1);
  assert.equal(result.invalidConstraintCount, 2);
  assert.equal(result.unsatisfiedConstraintCount, 0);
  assert.equal(result.constraints.find(item => item.id === 'fixed-missing').status, 'unresolved');
  assert.equal(result.constraints.find(item => item.id === 'fixed-invalid').status, 'invalid');
  assert.equal(result.constraints.find(item => item.id === 'rigid-invalid').status, 'invalid');
});

test('iteration-limit exhaustion reports incomplete convergence and unsatisfied constraints', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 5, y: 0 };
  const c = { id: 'c', x: 20, y: 0 };
  const solver = new GeometricConstraintSolver({ iterations: 1, tolerance: 1e-10 })
    .setConstraints([
      constraint(a, b, 10, { id: 'a-b' }),
      constraint(b, c, 10, { id: 'b-c' }),
    ]);

  solver.solve([a, b, c]);
  const summary = solver.getCombinedDiagnostics();

  assert.equal(summary.iterations, 1);
  assert.equal(summary.iterationLimitReached, true);
  assert.equal(summary.converged, false);
  assert.equal(summary.unsatisfiedConstraintCount, 1);
});

test('a converged multi-constraint solve reports all constraints satisfied', () => {
  const a = { id: 'a', x: 0, y: 0, fx: 0, fy: 0 };
  const b = { id: 'b', x: 4, y: 0 };
  const c = { id: 'c', x: 20, y: 0 };
  const solver = new GeometricConstraintSolver({ iterations: 40 })
    .setConstraints([
      constraint(a, b, 10, { id: 'a-b' }),
      constraint(b, c, 8, { id: 'b-c' }),
    ]);

  solver.solve([a, b, c]);
  const summary = solver.getCombinedDiagnostics();

  assert.equal(summary.converged, true);
  assert.equal(summary.iterationLimitReached, false);
  assert.equal(summary.satisfiedConstraintCount, 2);
  assert.ok(summary.iterations >= 1 && summary.iterations <= 40);
  assert.ok(summary.maximumError <= summary.tolerance);
});

test('repeated projection is stable and does not accumulate positional drift', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 13, y: 4 };
  const solver = new GeometricConstraintSolver({ iterations: 40 })
    .setConstraints([constraint(a, b, 10)]);

  solver.solve([a, b]);
  const once = { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  for (let tick = 0; tick < 50; tick++) solver.solve([a, b]);

  assertNear(a.x, once.ax, 1e-12);
  assertNear(a.y, once.ay, 1e-12);
  assertNear(b.x, once.bx, 1e-12);
  assertNear(b.y, once.by, 1e-12);
  assert.equal(solver.getCombinedDiagnostics().converged, true);
});

test('tree rigid maintenance preserves a long chain in one traversal pass', () => {
  const nodes = Array.from({ length: 20 }, (_, index) => ({
    id: `n${index}`,
    x: index * 1.2,
    y: index % 2,
  }));
  const constraints = nodes.slice(1).map((node, index) =>
    constraint(nodes[index], node, 10, {
      id: `edge-${index}`,
      treeMaintenanceEligible: true,
    })
  );
  const solver = new GeometricConstraintSolver({ iterations: 32 })
    .setConstraints(constraints);

  const diagnostics = solver.solve(nodes);

  assert.equal(diagnostics.satisfiedConstraintCount, 19);
  assert.equal(diagnostics.unsatisfiedConstraintCount, 0);
  assert.equal(diagnostics.converged, true);
  assert.equal(diagnostics.initializationPasses, 1);
  assert.ok(diagnostics.maintenancePasses >= 1);
  assert.ok(diagnostics.maximumError <= diagnostics.tolerance);
});

test('tree rigid maintenance preserves force-driven rotation and translation', () => {
  const root = { id: 'root', x: 0, y: 0 };
  const child = { id: 'child', x: 10, y: 0 };
  const grandchild = { id: 'grandchild', x: 20, y: 0 };
  const constraints = [
    constraint(root, child, 10, { id: 'root-child' }),
    constraint(child, grandchild, 10, { id: 'child-grandchild' }),
  ];
  const solver = new GeometricConstraintSolver({ iterations: 32 })
    .setConstraints(constraints);

  solver.solve([root, child, grandchild]);
  root.x = 100;
  root.y = 50;
  child.x = 107;
  child.y = 56;
  grandchild.x = 114;
  grandchild.y = 62;
  const diagnostics = solver.solve([root, child, grandchild]);

  assert.equal(diagnostics.satisfiedConstraintCount, 2);
  assert.equal(diagnostics.unsatisfiedConstraintCount, 0);
  assertNear(distance(root, child), 10);
  assertNear(distance(child, grandchild), 10);
});

test('full Working 314-size tree uses one traversal pass', () => {
  const nodes = Array.from({ length: 2376 }, (_, index) => ({
    id: `n${index}`,
    x: index,
    y: index % 3,
  }));
  const constraints = nodes.slice(1).map((node, index) =>
    constraint(nodes[index], node, 10, {
      id: `edge-${index}`,
      treeMaintenanceEligible: true,
    })
  );
  const solver = new GeometricConstraintSolver({ iterations: 32 })
    .setConstraints(constraints);
  const started = performance.now();
  const diagnostics = solver.solve(nodes);
  const elapsed = performance.now() - started;

  assert.equal(diagnostics.satisfiedConstraintCount, 2375);
  assert.equal(diagnostics.unsatisfiedConstraintCount, 0);
  assert.equal(diagnostics.initializationPasses, 1);
  assert.equal(diagnostics.maintenancePasses, 1);
  assert.equal(diagnostics.iterationLimitReached, false);
  assert.equal(diagnostics.converged, true);
  assert.ok(diagnostics.maximumError <= diagnostics.tolerance);
  assert.ok(elapsed < 1000, `2375-edge traversal took ${elapsed.toFixed(2)}ms`);
});

test('solve diagnostics report invocation count and iterations', () => {
  const a = { id: 'a', x: 0, y: 0 };
  const b = { id: 'b', x: 10, y: 0 };
  const solver = new GeometricConstraintSolver()
    .setConstraints([constraint(a, b, 10)]);

  solver.solve([a, b]);
  solver.solve([a, b]);
  const diagnostics = solver.getCombinedDiagnostics();

  assert.equal(diagnostics.solveCount, 2);
  assert.equal(diagnostics.iterations >= 1, true);
  assert.equal(diagnostics.converged, true);
  assert.equal(diagnostics.iterationLimitReached, false);
});

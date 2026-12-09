import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstrainedMotionEngine, MotionEngineError } from './constrainedMotionEngine.js';
import { ConstraintConflictError } from './constraintLayers.js';
import { createSeededRandom } from './seededRandom.js';

const TIGHT = 1e-9;
const FREE = { type: 'free' };
const ANCHOR = { id: 'root', x: 0, y: 0, constraint: { type: 'locked', x: 0, y: 0 } };

function d3Forces() {
  return [
    { name: 'charge', force: forceManyBody().strength(-30) },
    { name: 'collide', force: forceCollide().radius((node) => node.radius) },
  ];
}

/** Adds a fixed velocity to the named nodes on every tick. */
function push(targets, ax, ay) {
  let nodes = [];
  const force = () => {
    for (const node of nodes) {
      if (targets.includes(node.id)) {
        node.vx += ax;
        node.vy += ay;
      }
    }
  };
  force.initialize = (initialized) => {
    nodes = initialized;
  };
  return force;
}

function assertEdgesExact(engine) {
  const residuals = engine.lastResiduals;
  assert.ok(residuals.maxEdgeLengthResidual <= TIGHT, `edge length residual ${residuals.maxEdgeLengthResidual} at ${residuals.worstEdgeId}`);
  assert.ok(residuals.maxEdgeVelocityResidual <= TIGHT, `edge velocity residual ${residuals.maxEdgeVelocityResidual}`);
  assert.ok(residuals.maxPositionResidual <= TIGHT && residuals.maxVelocityResidual <= TIGHT);
}

function randomTree(seed, count) {
  const random = createSeededRandom(seed);
  const nodes = [ANCHOR];
  const edges = [];
  for (let index = 1; index < count; index += 1) {
    const parent = index === 1 ? 'root' : `n${1 + Math.floor(random() * (index - 1))}`;
    nodes.push({ id: `n${index}`, x: random() * 300 - 150, y: random() * 300 - 150, radius: 4, constraint: FREE });
    edges.push({ id: `e${index}`, parent, child: `n${index}`, length: 15 + random() * 25 });
  }
  return { nodes, edges };
}

test('hard edges must form a forest of valid parent-child distances', () => {
  const nodes = [ANCHOR, { id: 'a', x: 5, y: 0, constraint: FREE }, { id: 'b', x: 0, y: 5, constraint: FREE }];
  const invalid = [
    [{ id: 'e', parent: 'root', child: 'missing', length: 5 }],
    [{ id: 'e', parent: 'a', child: 'a', length: 5 }],
    [{ id: 'e', parent: 'root', child: 'a', length: 0 }],
    [{ id: 'e', parent: 'root', child: 'a', length: -2 }],
    [{ id: 'e', parent: 'root', child: 'a', length: NaN }],
    [{ id: 'e', parent: 'root', child: 'a' }],
    [{ id: 'e', parent: 'root', child: 'a', length: 5, stiffness: 1 }],
    [{ id: 'e', parent: 'root', child: 'a', length: 5 }, { id: 'e', parent: 'root', child: 'b', length: 5 }],
    [{ id: 'e1', parent: 'root', child: 'a', length: 5 }, { id: 'e2', parent: 'b', child: 'a', length: 5 }],
    [{ id: 'e1', parent: 'a', child: 'b', length: 5 }, { id: 'e2', parent: 'b', child: 'a', length: 5 }],
  ];
  for (const edges of invalid) {
    assert.throws(
      () => new ConstrainedMotionEngine({ nodes, edges }),
      (error) => error instanceof MotionEngineError && error.code === 'INVALID_ENGINE_CONFIGURATION',
      JSON.stringify(edges),
    );
  }
  assert.throws(() => new ConstrainedMotionEngine({ nodes, edges: {} }), MotionEngineError);
});

test('a locked child is accepted when it already satisfies its distance and rejected when it does not', () => {
  const redundant = new ConstrainedMotionEngine({
    nodes: [ANCHOR, { id: 'child', x: 3, y: 4, constraint: { type: 'locked', x: 3, y: 4 } }],
    edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
  });
  assert.equal(redundant.edgeReport()[0].classification, 'redundant');
  assert.equal(redundant.describeFreedom('child').degreesOfFreedom, 0);
  assertEdgesExact(redundant);

  assert.throws(
    () => new ConstrainedMotionEngine({
      nodes: [ANCHOR, { id: 'child', x: 3, y: 5, constraint: { type: 'locked', x: 3, y: 5 } }],
      edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
    }),
    (error) => error instanceof ConstraintConflictError && error.details.edgeId === 'e' && /no position/.test(error.message),
  );

  // A pinned child under a free parent: the parent hangs from the child (the edge is placed child to
  // parent) instead of needing to be fixed first.
  const hanging = new ConstrainedMotionEngine({
    nodes: [{ id: 'root', x: 0, y: 0, constraint: FREE }, { id: 'child', x: 3, y: 4, constraint: { type: 'locked', x: 3, y: 4 } }],
    edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
  });
  assert.equal(hanging.describeFreedom('root').kind, 'articulated');
  assert.equal(hanging.describeFreedom('root').parent, 'child');
  assert.equal(hanging.describeFreedom('root').reversed, true);
  assertEdgesExact(hanging);

  // Three pinned nodes joined through a free one cannot be solved by IK-1, so a layout that does that is rejected.
  assert.throws(
    () => new ConstrainedMotionEngine({
      nodes: [
        { id: 'm', x: 0, y: 0, constraint: FREE },
        { id: 'p', x: 5, y: 0, constraint: { type: 'locked', x: 5, y: 0 } },
        { id: 'q', x: -5, y: 0, constraint: { type: 'locked', x: -5, y: 0 } },
        { id: 'r', x: 0, y: 5, constraint: { type: 'locked', x: 0, y: 5 } },
      ],
      edges: [
        { id: 'mp', parent: 'm', child: 'p', length: 5 },
        { id: 'mq', parent: 'm', child: 'q', length: 5 },
        { id: 'mr', parent: 'm', child: 'r', length: 5 },
      ],
    }),
    (error) => error instanceof ConstraintConflictError && error.details.code === 'IK_TOPOLOGY_UNSUPPORTED'
      && error.details.nodes.join() === 'm',
  );
});

test('a line crossing the parent circle twice is reported as ambiguous and resolved by nearest position', () => {
  const build = (startY) => new ConstrainedMotionEngine({
    nodes: [ANCHOR, { id: 'child', x: 3, y: startY, constraint: { type: 'axisX', x: 3 } }],
    edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
  });
  const lower = build(-10);
  const upper = build(10);
  assert.deepEqual([lower.getNodeState('child').x, lower.getNodeState('child').y], [3, -4]);
  assert.deepEqual([upper.getNodeState('child').x, upper.getNodeState('child').y], [3, 4]);
  // Equidistant start: the first solution in (x, y) order wins.
  const tie = build(0);
  assert.equal(tie.getNodeState('child').y, -4);
  for (const engine of [lower, upper, tie]) {
    const [edge] = engine.edgeReport();
    assert.equal(edge.classification, 'ambiguous');
    assert.equal(edge.solutionCount, 2);
    assert.deepEqual(engine.describeFreedom('child'), {
      nodeId: 'child', degreesOfFreedom: 0, kind: 'edge-determined', parent: 'root', edgeId: 'e', classification: 'ambiguous', solutionCount: 2,
    });
    assertEdgesExact(engine);
  }
});

test('a tangent line gives one position and a missing intersection is rejected', () => {
  const tangent = new ConstrainedMotionEngine({
    nodes: [ANCHOR, { id: 'child', x: 5, y: 3, constraint: { type: 'axisX', x: 5 } }],
    edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
  });
  assert.equal(tangent.edgeReport()[0].classification, 'unique');
  assert.deepEqual([tangent.getNodeState('child').x, tangent.getNodeState('child').y], [5, 0]);

  assert.throws(
    () => new ConstrainedMotionEngine({
      nodes: [ANCHOR, { id: 'child', x: 6, y: 0, constraint: { type: 'axisX', x: 6 } }],
      edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
    }),
    (error) => error instanceof ConstraintConflictError && error.details.reason === 'no intersection',
  );
});

test('a ring around the parent with the edge radius is redundant and keeps its angular freedom', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [ANCHOR, { id: 'child', x: 5, y: 0, vx: 0, vy: 1, constraint: { type: 'ring', cx: 0, cy: 0, radius: 5 } }],
    edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
    velocityDecay: 0,
  });
  assert.equal(engine.describeFreedom('child').degreesOfFreedom, 1);
  engine.tick(20);
  assertEdgesExact(engine);
  assert.ok(Math.abs(engine.getNodeState('child').generalized.coordinates.angle - (4 - 2 * Math.PI)) < 1e-9);
});

test('articulated edges keep their exact lengths while charge and collision act on a moving tree', () => {
  const { nodes, edges } = randomTree(11, 60);
  const engine = new ConstrainedMotionEngine({ nodes, edges, forces: d3Forces() });
  assert.equal(engine.freedomSummary().byKind.articulated, 59);
  const angleAboutParent = (snapshot, edge) => {
    const parent = snapshot.find(({ id }) => id === edge.parent);
    const child = snapshot.find(({ id }) => id === edge.child);
    return Math.atan2(child.y - parent.y, child.x - parent.x);
  };
  const start = engine.snapshot();
  for (let tick = 0; tick < 300; tick += 1) {
    engine.tick();
    assertEdgesExact(engine);
  }
  const end = engine.snapshot();
  const turned = edges.filter((edge) => {
    const change = Math.abs(angleAboutParent(end, edge) - angleAboutParent(start, edge));
    return Math.min(change, 2 * Math.PI - change) > 0.01;
  });
  assert.equal(turned.length, edges.length, 'every articulated child turned about its parent');
  for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual <= TIGHT);
});

test('a moving parent carries its articulated child, which keeps its own angular speed without drift', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [
      { id: 'parent', x: 0, y: 0, vx: 2, vy: 0, constraint: { type: 'axisY', y: 0 } },
      { id: 'child', x: 10, y: 0, vx: 2, vy: 1, constraint: FREE },
    ],
    edges: [{ id: 'e', parent: 'parent', child: 'child', length: 10 }],
    velocityDecay: 0,
  });
  for (let tick = 1; tick <= 1000; tick += 1) {
    engine.tick();
    assertEdgesExact(engine);
    const parent = engine.getNodeState('parent');
    const child = engine.getNodeState('child');
    // The parent coasts at its own speed; the child turns at 1 px per tick on a 10 px rod.
    assert.ok(Math.abs(parent.x - 2 * tick) <= 1e-9);
    const expected = Math.atan2(Math.sin(tick / 10), Math.cos(tick / 10));
    assert.ok(Math.abs(Math.atan2(child.y - parent.y, child.x - parent.x) - expected) <= 1e-9, `tick ${tick}`);
  }
});

test('forces between a parent and its child cancel instead of propelling the pair', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [
      { id: 'parent', x: 0, y: 0, constraint: FREE },
      { id: 'child', x: 10, y: 0, constraint: FREE },
    ],
    edges: [{ id: 'e', parent: 'parent', child: 'child', length: 10 }],
    forces: [{ name: 'apart', force: push(['child'], 3, 0) }, { name: 'reaction', force: push(['parent'], -3, 0) }],
    alphaDecay: 0,
  });
  engine.tick(200);
  for (const { vx, vy } of engine.snapshot()) assert.deepEqual([vx, vy], [0, 0]);
  assert.deepEqual(engine.snapshot().map(({ x, y }) => [x, y]), [[0, 0], [10, 0]]);
});

test('edge velocity projection conserves momentum and only removes energy', () => {
  const { nodes, edges } = randomTree(5, 40);
  const unanchored = nodes.map((node) => (node.id === 'root' ? { ...node, constraint: FREE } : node));
  const placed = new ConstrainedMotionEngine({ nodes: unanchored, edges }).snapshot();
  const random = createSeededRandom(9);
  const input = unanchored.map((node, index) => ({
    ...node, x: placed[index].x, y: placed[index].y, vx: random() * 4 - 2, vy: random() * 4 - 2,
  }));
  const output = new ConstrainedMotionEngine({ nodes: input, edges }).snapshot();
  const total = (list, key) => list.reduce((sum, node) => sum + node[key], 0);
  const energy = (list) => list.reduce((sum, node) => sum + node.vx ** 2 + node.vy ** 2, 0);
  assert.ok(Math.abs(total(output, 'vx') - total(input, 'vx')) < 1e-12);
  assert.ok(Math.abs(total(output, 'vy') - total(input, 'vy')) < 1e-12);
  assert.ok(energy(output) < energy(input));
  // An orthogonal projection: what was removed is perpendicular to what was kept.
  const dot = input.reduce((sum, node, index) => sum
    + (node.vx - output[index].vx) * output[index].vx + (node.vy - output[index].vy) * output[index].vy, 0);
  assert.ok(Math.abs(dot) < 1e-12);
});

test('an edge that a moving parent makes impossible is reported, not silently violated', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [
      { id: 'parent', x: 0, y: 0, constraint: FREE },
      { id: 'child', x: 3, y: 4, constraint: { type: 'axisX', x: 3 } },
    ],
    edges: [{ id: 'e', parent: 'parent', child: 'child', length: 5 }],
    forces: [{ name: 'drag-parent-away', force: push(['parent'], -1, 0) }],
    alphaDecay: 0,
  });
  assert.equal(engine.edgeReport()[0].classification, 'ambiguous');
  engine.tick(30);

  const [edge] = engine.edgeReport();
  assert.equal(edge.classification, 'inconsistent');
  assert.equal(edge.conflict, true);
  assert.ok(edge.lengthResidual > 1);
  assert.ok(engine.edgeConflicts.length > 0);
  assert.equal(engine.getNodeState('child').x, 3, 'the child stays on its own line');
  assert.equal(engine.lastResiduals.withinTolerance, false);
  assert.equal(engine.isSettled(), false);
});

test('temporary locks respect hard edges and restore articulation when removed', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [ANCHOR, { id: 'child', x: 5, y: 0, constraint: FREE }, { id: 'grandchild', x: 5, y: 8, constraint: FREE }],
    edges: [
      { id: 'e1', parent: 'root', child: 'child', length: 5 },
      { id: 'e2', parent: 'child', child: 'grandchild', length: 8 },
    ],
    forces: d3Forces(),
  });
  assert.throws(() => engine.addTemporaryConstraint('child', { type: 'locked', x: 0, y: 6 }, 'drag'), ConstraintConflictError);
  assert.equal(engine.getNodeState('child').layers.temporaries.length, 0);
  // A temporary pin cannot be dormant, so one outside the reach of the chain root - child - grandchild
  // (5 + 8 = 13 px) is rejected outright; one within reach is accepted and the chain bends to it (IK-1).
  assert.throws(
    () => engine.addTemporaryConstraint('grandchild', { type: 'locked', x: 0, y: 14 }, 'drag'),
    (error) => error instanceof ConstraintConflictError && error.details.code === 'LOCK_UNREACHABLE' && error.details.maxReach === 13,
  );
  const reach = engine.addTemporaryConstraint('grandchild', { type: 'locked', x: 5, y: 8 }, 'drag');
  assert.equal(engine.describeFreedom('child').kind, 'chain');
  assertEdgesExact(engine);
  engine.removeTemporaryConstraint(reach);
  assert.equal(engine.describeFreedom('child').kind, 'articulated');

  const hold = engine.addTemporaryConstraint('child', { type: 'locked', x: 0, y: 5 }, 'drag');
  assert.equal(engine.describeFreedom('child').kind, 'edge-determined');
  // The grandchild's parent is now pinned, so a pin that keeps the edge length is possible; one that breaks it is not.
  assert.throws(() => engine.addTemporaryConstraint('grandchild', { type: 'locked', x: 0, y: 14 }, 'drag'), ConstraintConflictError);
  const pinned = engine.addTemporaryConstraint('grandchild', { type: 'locked', x: 0, y: 13 }, 'drag');
  engine.tick(50);
  assert.deepEqual([engine.getNodeState('child').x, engine.getNodeState('child').y], [0, 5]);
  assert.deepEqual([engine.getNodeState('grandchild').x, engine.getNodeState('grandchild').y], [0, 13]);
  assertEdgesExact(engine);

  engine.removeTemporaryConstraint(pinned);
  engine.removeTemporaryConstraint(hold);
  assert.equal(engine.describeFreedom('child').kind, 'articulated');
  engine.tick(50);
  assertEdgesExact(engine);
});

test('identical inputs with hard edges give identical runs', () => {
  const run = () => {
    const { nodes, edges } = randomTree(3, 50);
    return new ConstrainedMotionEngine({ nodes, edges, forces: d3Forces(), seed: 4 }).tick(200).snapshot();
  };
  assert.deepEqual(run(), run());
});

test('a feasible articulated star settles; an over-full one keeps exact lengths and reports its overlaps', () => {
  const star = (count, length) => new ConstrainedMotionEngine({
    nodes: [ANCHOR, ...Array.from({ length: count }, (_, index) => ({
      id: `leaf-${index}`, x: Math.cos(index), y: Math.sin(index), radius: 5, constraint: FREE,
    }))],
    edges: Array.from({ length: count }, (_, index) => ({ id: `e${index}`, parent: 'root', child: `leaf-${index}`, length })),
    forces: d3Forces(),
  });

  // Six 10 px leaves on a 40 px rod circle need 60 px of 251 px.
  const feasible = star(6, 40);
  assert.equal(feasible.runUntilSettled(2000).settled, true);
  assert.equal(feasible.measureOverlaps().pairCount, 0);

  // Twelve need 120 px of 63 px.
  const crowded = star(12, 10);
  const result = crowded.runUntilSettled(1500);
  assertEdgesExact(crowded);
  assert.equal(result.settled, false);
  assert.ok(crowded.measureOverlaps().maxPenetration > 1);
});

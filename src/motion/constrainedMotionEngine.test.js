import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceLink, forceManyBody, forceSimulation } from 'd3';
import { ConstraintConflictError, UnknownTemporaryConstraintError } from './constraintLayers.js';
import { ConstrainedMotionEngine, DEFAULT_ENGINE_OPTIONS, MotionEngineError } from './constrainedMotionEngine.js';
import { MotionDescriptorError } from './motionDescriptors.js';
import { SYNTHETIC_AXES, SYNTHETIC_RINGS, createSyntheticMotionGraph } from './syntheticMotionGraph.js';

// Measured residuals stay near 6e-14 px, so the tests hold the harness to a
// bound far tighter than the 0.01 px tolerance proposed by the architecture review.
const TIGHT_TOLERANCE = 1e-9;
const PROPOSED_TOLERANCE = 0.01;

const FREE = { type: 'free' };

function d3Forces(order = ['charge', 'collide'], links = []) {
  const available = {
    link: () => forceLink(links.map((link) => ({ ...link }))).id((node) => node.id).distance(40),
    charge: () => forceManyBody().strength(-30),
    collide: () => forceCollide().radius((node) => node.radius),
  };
  return order.map((name) => ({ name, force: available[name]() }));
}

function createSyntheticEngine({ order, ...options } = {}) {
  const { nodes, links } = createSyntheticMotionGraph();
  return new ConstrainedMotionEngine({ nodes, forces: d3Forces(order, links), ...options });
}

/** Adds the same velocity to every node on every tick, regardless of alpha. */
function constantPush(ax, ay) {
  let nodes = [];
  const force = () => {
    for (const node of nodes) {
      node.vx += ax;
      node.vy += ay;
    }
  };
  force.initialize = (initialized) => {
    nodes = initialized;
  };
  return force;
}

function maxDisplacement(before, after) {
  return before.reduce(
    (maximum, state, index) => Math.max(maximum, Math.hypot(after[index].x - state.x, after[index].y - state.y)),
    0,
  );
}

function assertConstraintsHold(engine, tolerance = TIGHT_TOLERANCE) {
  const residuals = engine.lastResiduals;
  assert.ok(residuals.maxPositionResidual <= tolerance, `position residual ${residuals.maxPositionResidual} at ${residuals.worstPositionNodeId}`);
  assert.ok(residuals.maxVelocityResidual <= tolerance, `velocity residual ${residuals.maxVelocityResidual} at ${residuals.worstVelocityNodeId}`);
}

test('the synthetic graph has about fifty nodes covering all five motion types', () => {
  const { nodes, links } = createSyntheticMotionGraph();
  const counts = {};
  for (const node of nodes) counts[node.constraint.type] = (counts[node.constraint.type] ?? 0) + 1;
  assert.deepEqual(counts, { free: 20, axisX: 8, axisY: 8, ring: 10, locked: 4 });
  assert.equal(links.length, nodes.length - 1);
  assert.deepEqual(createSyntheticMotionGraph(), { nodes, links });
});

test('initial positions are projected onto their constraints before any force runs', () => {
  const { nodes } = createSyntheticMotionGraph();
  const startsOffConstraint = nodes.filter((node) => node.constraint.type === 'ring' || node.constraint.type === 'axisX');
  assert.ok(startsOffConstraint.length > 0);

  const calls = [];
  const recording = () => calls.push('force');
  recording.initialize = (initialized) => {
    for (const node of initialized) {
      const input = nodes[node.index];
      if (input.constraint.type === 'ring') {
        const { cx, cy, radius } = input.constraint;
        assert.ok(Math.abs(Math.hypot(node.x - cx, node.y - cy) - radius) <= TIGHT_TOLERANCE);
      }
      if (input.constraint.type === 'axisX') assert.equal(node.x, input.constraint.x);
      if (input.constraint.type === 'axisY') assert.equal(node.y, input.constraint.y);
    }
    calls.push('initialize');
  };
  const engine = new ConstrainedMotionEngine({ nodes, forces: [{ name: 'recording', force: recording }] });

  assert.deepEqual(calls, ['initialize']);
  assert.equal(engine.tickCount, 0);
  assertConstraintsHold(engine);
});

test('D3 forces are initialized with indexed nodes and the seeded random source, without a forceSimulation', () => {
  const { nodes } = createSyntheticMotionGraph();
  const initializations = [];
  const forces = d3Forces().map(({ name, force }) => {
    const wrapped = (alpha) => force(alpha);
    wrapped.initialize = (initialized, random) => {
      initializations.push({ name, initialized, random });
      force.initialize(initialized, random);
    };
    return { name, force: wrapped };
  });
  const engine = new ConstrainedMotionEngine({ nodes, forces, seed: 7 });

  assert.deepEqual(initializations.map(({ name }) => name), ['charge', 'collide']);
  const [charge, collide] = initializations;
  assert.equal(charge.initialized, collide.initialized);
  assert.equal(charge.random, collide.random);
  charge.initialized.forEach((node, index) => {
    assert.equal(node.index, index);
    assert.equal(node.id, nodes[index].id);
    assert.ok([node.x, node.y, node.vx, node.vy].every(Number.isFinite));
  });
  const sample = charge.random();
  assert.ok(sample >= 0 && sample < 1);

  const before = engine.snapshot();
  engine.tick(5);
  assert.ok(maxDisplacement(before, engine.snapshot()) > 1);
});

test('charge and collision each act through the custom loop', () => {
  const { nodes } = createSyntheticMotionGraph();
  const idle = new ConstrainedMotionEngine({ nodes, forces: [] });
  const start = idle.snapshot();
  idle.tick(50);
  assert.deepEqual(idle.snapshot(), start);

  const chargeOnly = new ConstrainedMotionEngine({ nodes, forces: d3Forces(['charge']) });
  chargeOnly.tick(50);
  assert.ok(maxDisplacement(start, chargeOnly.snapshot()) > 5);

  const collideOnly = new ConstrainedMotionEngine({
    nodes: [
      { id: 'left', x: -2, y: 0, radius: 10, constraint: FREE },
      { id: 'right', x: 2, y: 1, radius: 10, constraint: FREE },
    ],
    forces: d3Forces(['collide']),
  });
  assert.equal(collideOnly.measureOverlaps().pairCount, 1);
  collideOnly.tick(100);
  assert.equal(collideOnly.measureOverlaps().pairCount, 0);
});

test('an unconstrained run reproduces the installed forceSimulation.tick() exactly', () => {
  const free = createSyntheticMotionGraph().nodes.filter((node) => node.constraint.type === 'free');
  const engine = new ConstrainedMotionEngine({ nodes: free, forces: d3Forces() });
  const reference = free.map(({ id, x, y, radius }) => ({ id, x, y, radius }));
  const simulation = forceSimulation(reference).stop();
  for (const { name, force } of d3Forces()) simulation.force(name, force);

  for (let tick = 0; tick < 300; tick += 1) {
    engine.tick();
    simulation.tick();
  }
  assert.equal(engine.alpha, simulation.alpha());
  assert.deepEqual(engine.snapshot(), reference.map(({ id, x, y, vx, vy }) => ({ id, x, y, vx, vy })));
});

test('every constraint holds on every tick while D3 charge and collision act', () => {
  const engine = createSyntheticEngine();
  const start = new Map(engine.snapshot().map((state) => [state.id, state]));
  let largestPositionResidual = 0;
  let largestVelocityResidual = 0;

  for (let tick = 0; tick < 400; tick += 1) {
    engine.tick();
    largestPositionResidual = Math.max(largestPositionResidual, engine.lastResiduals.maxPositionResidual);
    largestVelocityResidual = Math.max(largestVelocityResidual, engine.lastResiduals.maxVelocityResidual);

    for (const id of engine.nodeIds) {
      const state = engine.getNodeState(id);
      const base = state.layers.base;
      switch (base.type) {
        case 'axisX':
          assert.equal(state.x, base.x);
          assert.equal(state.vx, 0);
          break;
        case 'axisY':
          assert.equal(state.y, base.y);
          assert.equal(state.vy, 0);
          break;
        case 'locked':
          assert.deepEqual([state.x, state.y, state.vx, state.vy], [base.x, base.y, 0, 0]);
          break;
        case 'ring': {
          const dx = state.x - base.cx;
          const dy = state.y - base.cy;
          assert.ok(Math.abs(Math.hypot(dx, dy) - base.radius) <= TIGHT_TOLERANCE);
          assert.ok(Math.abs(state.vx * dx + state.vy * dy) / base.radius <= TIGHT_TOLERANCE);
          break;
        }
        default:
          assert.equal(base.type, 'free');
      }
    }
  }

  assert.ok(largestPositionResidual <= TIGHT_TOLERANCE);
  assert.ok(largestVelocityResidual <= TIGHT_TOLERANCE);
  assert.ok(largestPositionResidual <= PROPOSED_TOLERANCE);
  assert.equal(engine.lastResiduals.positionTolerance, PROPOSED_TOLERANCE);
  assert.equal(engine.lastResiduals.withinTolerance, true);

  // Every degree of freedom was actually used.
  const moved = (id) => {
    const state = engine.getNodeState(id);
    return { dx: Math.abs(state.x - start.get(id).x), dy: Math.abs(state.y - start.get(id).y) };
  };
  for (const id of engine.nodeIds) {
    const { dx, dy } = moved(id);
    const type = engine.getNodeState(id).layers.base.type;
    if (type === 'free') assert.ok(dx > 0.5 && dy > 0.5, `${id} did not move in both dimensions`);
    if (type === 'axisX') assert.ok(dy > 0.5, `${id} did not move along its line`);
    if (type === 'axisY') assert.ok(dx > 0.5, `${id} did not move along its line`);
    if (type === 'ring') assert.ok(Math.hypot(dx, dy) > 0.5, `${id} did not move around its ring`);
  }
});

test('forbidden velocity never accumulates against the position projector', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [
      // Starts with a purely radial velocity and is pushed radially outward on every tick.
      { id: 'ring-radial', x: 90, y: 0, vx: 50, vy: 0, constraint: SYNTHETIC_RINGS.inner },
      { id: 'axis-x', x: -120, y: 0, vx: 50, vy: 0, constraint: { type: 'axisX', x: -120 } },
      { id: 'axis-y', x: 0, y: 170, vx: 0, vy: 50, constraint: { type: 'axisY', y: 170 } },
      { id: 'locked', x: 5, y: 5, vx: 50, vy: 50, constraint: { type: 'locked', x: 5, y: 5 } },
    ],
    forces: [{ name: 'push-right', force: constantPush(4, 0) }],
    velocityDecay: 0,
    alphaDecay: 0,
  });

  // Initialization already removed the forbidden starting velocities.
  assert.equal(engine.maxSpeed(), 0);
  const start = engine.snapshot();

  for (let tick = 0; tick < 200; tick += 1) {
    engine.tick();
    assertConstraintsHold(engine);
    // The push is radial for the ring node and forbidden for axis-x and locked.
    for (const id of ['ring-radial', 'axis-x', 'locked']) {
      const state = engine.getNodeState(id);
      assert.ok(Math.hypot(state.vx, state.vy) <= TIGHT_TOLERANCE, `${id} gained forbidden momentum`);
    }
  }

  const end = engine.snapshot();
  for (const index of [0, 1, 3]) {
    assert.ok(Math.hypot(end[index].x - start[index].x, end[index].y - start[index].y) <= TIGHT_TOLERANCE);
  }
  // The permitted direction still responds: 200 undamped ticks of +4 px/tick².
  assert.equal(end[2].y, 170);
  assert.equal(end[2].vx, 800);
});

test('a ring node keeps its tangential speed and radius without damping', () => {
  const ring = SYNTHETIC_RINGS.inner;
  const engine = new ConstrainedMotionEngine({
    nodes: [{ id: 'orbiter', x: ring.radius, y: 0, vx: 0, vy: 3, constraint: ring }],
    velocityDecay: 0,
  });
  for (let tick = 0; tick < 1000; tick += 1) {
    engine.tick();
    assertConstraintsHold(engine);
  }
  const state = engine.getNodeState('orbiter');
  assert.ok(Math.abs(state.generalized.velocity.tangentialSpeed - 3) <= TIGHT_TOLERANCE);
  const expectedAngle = Math.atan2(Math.sin(3000 / ring.radius), Math.cos(3000 / ring.radius));
  assert.ok(Math.abs(state.generalized.coordinates.angle - expectedAngle) <= 1e-6);
});

test('forces run in the configured order and that order changes the result', () => {
  const calls = [];
  const named = (name) => {
    const force = () => calls.push(name);
    return { name, force };
  };
  const engine = new ConstrainedMotionEngine({
    nodes: [{ id: 'only', x: 0, y: 0, constraint: FREE }],
    forces: [named('third'), named('first'), named('second')],
  });
  assert.deepEqual(engine.forceOrder, ['third', 'first', 'second']);
  engine.tick(2);
  assert.deepEqual(calls, ['third', 'first', 'second', 'third', 'first', 'second']);

  const chargeFirst = createSyntheticEngine({ order: ['charge', 'collide'] }).tick(50).snapshot();
  const collideFirst = createSyntheticEngine({ order: ['collide', 'charge'] }).tick(50).snapshot();
  assert.ok(maxDisplacement(chargeFirst, collideFirst) > 1);
});

test('each force sees only permitted velocity left by the forces before it', () => {
  const seenBySecondForce = [];
  let observed = [];
  const observer = () => {
    seenBySecondForce.push(observed.map(({ id, vx, vy }) => ({ id, vx, vy })));
  };
  observer.initialize = (initialized) => {
    observed = initialized;
  };
  const engine = new ConstrainedMotionEngine({
    nodes: [
      { id: 'locked', x: 0, y: 0, constraint: { type: 'locked', x: 0, y: 0 } },
      { id: 'axis-x', x: 30, y: 0, constraint: { type: 'axisX', x: 30 } },
      { id: 'ring-top', x: 0, y: 90, constraint: SYNTHETIC_RINGS.inner },
    ],
    forces: [{ name: 'push', force: constantPush(3, 2) }, { name: 'observer', force: observer }],
    velocityDecay: 0,
  });
  engine.tick();

  const [locked, axisX, ringTop] = seenBySecondForce[0];
  assert.deepEqual([locked.vx, locked.vy], [0, 0]);
  assert.deepEqual([axisX.vx, axisX.vy], [0, 2]);
  // At the top of the ring the radial direction is +y, so only the x push remains.
  assert.ok(Math.abs(ringTop.vx - 3) <= TIGHT_TOLERANCE && Math.abs(ringTop.vy) <= TIGHT_TOLERANCE);
});

test('two runs with the same input and seed are identical and never call Math.random', () => {
  const originalRandom = Math.random;
  Math.random = () => {
    throw new Error('Math.random must not be used by the motion engine.');
  };
  try {
    const run = () => {
      const engine = createSyntheticEngine({ seed: 42 });
      engine.tick(250);
      return { states: engine.snapshot(), alpha: engine.alpha, residuals: engine.lastResiduals };
    };
    assert.deepEqual(run(), run());

    // Coincident nodes are the only place D3 draws from the random source.
    const coincident = (seed) => new ConstrainedMotionEngine({
      seed,
      nodes: [
        { id: 'a', x: 0, y: 0, radius: 5, constraint: FREE },
        { id: 'b', x: 0, y: 0, radius: 5, constraint: FREE },
      ],
      forces: d3Forces(),
    }).tick(20).snapshot();
    assert.deepEqual(coincident(1), coincident(1));
    assert.notDeepEqual(coincident(1), coincident(2));
    assert.ok(coincident(1).every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
  } finally {
    Math.random = originalRandom;
  }
});

test('nodes without coordinates are placed deterministically and then projected', () => {
  const unplaced = () => createSyntheticMotionGraph().nodes.map(({ id, radius, constraint }) => ({ id, radius, constraint }));
  const first = new ConstrainedMotionEngine({ nodes: unplaced(), forces: d3Forces() });
  const second = new ConstrainedMotionEngine({ nodes: unplaced(), forces: d3Forces() });

  assert.deepEqual(first.snapshot(), second.snapshot());
  assert.ok(first.snapshot().every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
  assertConstraintsHold(first);
  assert.deepEqual(first.tick(100).snapshot(), second.tick(100).snapshot());
});

test('a node at its ring center gets a reported, deterministic fallback position', () => {
  const ring = SYNTHETIC_RINGS.inner;
  const build = () => new ConstrainedMotionEngine({ nodes: [{ id: 'centered', x: ring.cx, y: ring.cy, constraint: ring }] });
  const engine = build();
  assert.deepEqual(engine.degenerateProjections, [{ nodeId: 'centered', tick: 0 }]);
  assertConstraintsHold(engine);
  assert.deepEqual(engine.snapshot(), build().snapshot());
});

test('alpha cools by the documented rule', () => {
  const engine = createSyntheticEngine();
  const { alphaDecay, alphaMin } = DEFAULT_ENGINE_OPTIONS;
  assert.equal(alphaDecay, 1 - Math.pow(alphaMin, 1 / 300));

  let expected = 1;
  for (let tick = 0; tick < 298; tick += 1) {
    engine.tick();
    expected += (0 - expected) * alphaDecay;
    assert.equal(engine.alpha, expected);
  }
  assert.equal(engine.isCooled(), false);
  engine.tick(3);
  assert.equal(engine.isCooled(), true);

  const held = createSyntheticEngine({ alphaTarget: 0.3 });
  held.tick(1500);
  assert.ok(Math.abs(held.alpha - 0.3) < 1e-9);
  assert.equal(held.isCooled(), false);
  assert.equal(held.isSettled(), false);
});

test('once settled, no node later moves further than settleDistance and the state stays settled', () => {
  const { settleDistance } = DEFAULT_ENGINE_OPTIONS;
  assert.equal(settleDistance, PROPOSED_TOLERANCE);

  for (const order of [['charge', 'collide'], ['collide', 'charge'], ['link', 'charge', 'collide']]) {
    const engine = createSyntheticEngine({ order });
    const overlapsAtStart = engine.measureOverlaps();
    const result = engine.runUntilSettled(2000);

    assert.equal(result.settled, true, order.join('+'));
    assert.ok(result.ticks < 600, `settling took ${result.ticks} ticks`);
    const predicted = engine.predictedRemainingTravel();
    assert.ok(predicted <= settleDistance);

    const settled = engine.snapshot();
    for (let tick = 0; tick < 2000; tick += 1) {
      engine.tick();
      assertConstraintsHold(engine);
      assert.equal(engine.isSettled(), true, `${order.join('+')} became unsettled ${tick + 1} ticks later`);
    }
    // Measured drift is within 2e-6 px of the prediction for all three orders.
    const drift = maxDisplacement(settled, engine.snapshot());
    assert.ok(drift <= settleDistance, `${order.join('+')} drifted ${drift} px after settling`);
    assert.ok(Math.abs(drift - predicted) < 1e-4, `drift ${drift} px, predicted ${predicted} px`);

    const overlapsAtEnd = engine.measureOverlaps();
    assert.ok(overlapsAtStart.pairCount > 0);
    assert.ok(overlapsAtEnd.maxPenetration < 1e-6);
  }
});

test('low speed alone does not count as settled while an alpha-scaled force is still pushing', () => {
  // Regression: settling used to require only maxSpeed <= 0.001 px per tick.
  // That held at tick 372, after which forceManyBody moved nodes another 0.042 px.
  const engine = createSyntheticEngine();
  engine.tick(372);
  assert.equal(engine.isCooled(), true);
  assert.ok(engine.maxSpeed() < 0.001);
  assert.ok(engine.lastForceImpulse > 0);
  assert.equal(engine.isSettled(), false);

  const predicted = engine.predictedRemainingTravel();
  const before = engine.snapshot();
  engine.tick(2000);
  const drift = maxDisplacement(before, engine.snapshot());
  assert.ok(drift > DEFAULT_ENGINE_OPTIONS.settleDistance, `drift ${drift} px`);
  assert.ok(Math.abs(drift - predicted) < 1e-4, `drift ${drift} px, predicted ${predicted} px`);

  // With charge removed, the same velocities only coast: the damping tail is 1.5 x maxSpeed.
  const coasting = createSyntheticEngine({ order: ['collide'] });
  coasting.tick(372);
  const coastingBefore = coasting.snapshot();
  const coastingPrediction = coasting.predictedRemainingTravel();
  coasting.tick(2000);
  assert.ok(maxDisplacement(coastingBefore, coasting.snapshot()) <= coastingPrediction + 1e-9);
});

test('settling is unknown until forces have acted on the current geometry', () => {
  const engine = createSyntheticEngine({ alpha: 0 });
  assert.equal(engine.lastForceImpulse, Infinity);
  assert.equal(engine.isSettled(), false);
  engine.runUntilSettled(2000);
  assert.equal(engine.isSettled(), true);

  const handle = engine.addTemporaryConstraint('free-05', { type: 'locked', x: 0, y: 0 }, 'drag');
  assert.equal(engine.lastForceImpulse, Infinity);
  assert.equal(engine.isSettled(), false);
  engine.removeTemporaryConstraint(handle);
  assert.equal(engine.isSettled(), false);
  engine.tick();
  assert.ok(Number.isFinite(engine.lastForceImpulse));
});

test('locked nodes are stationary obstacles for free and ring nodes', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [
      { id: 'wall', x: 90, y: 0, radius: 10, constraint: { type: 'locked', x: 90, y: 0 } },
      { id: 'wall-twin', x: 95, y: 0, radius: 10, constraint: { type: 'locked', x: 95, y: 0 } },
      { id: 'ringer', x: 89, y: 8, radius: 10, constraint: SYNTHETIC_RINGS.inner },
      { id: 'floater', x: 95, y: -6, radius: 10, constraint: FREE },
    ],
    forces: d3Forces(['collide']),
  });
  engine.tick(300);
  assertConstraintsHold(engine);

  for (const id of ['wall', 'wall-twin']) {
    const state = engine.getNodeState(id);
    assert.deepEqual([state.x, state.y, state.vx, state.vy], [state.descriptor.x, state.descriptor.y, 0, 0]);
  }
  // Two locked nodes cannot be separated, so that overlap is reported, not hidden.
  assert.deepEqual(
    engine.measureOverlaps().pairs.map(({ a, b }) => [a, b]),
    [['wall', 'wall-twin']],
  );
});

test('an over-full ring keeps exact geometry but reports unresolved overlaps and never claims to settle', () => {
  // Twelve nodes of diameter 20 px need 240 px of arc; this ring has about 188 px.
  const ring = { type: 'ring', cx: 0, cy: 0, radius: 30 };
  const nodes = Array.from({ length: 12 }, (_, index) => ({
    id: `crowded-${index}`,
    x: ring.radius * Math.cos(index * 0.5),
    y: ring.radius * Math.sin(index * 0.5),
    radius: 10,
    constraint: ring,
  }));
  const engine = new ConstrainedMotionEngine({ nodes, forces: d3Forces() });

  const result = engine.runUntilSettled(1500);
  assertConstraintsHold(engine);
  assert.ok(engine.measureOverlaps().pairCount > 0);
  assert.equal(engine.isCooled(), true);
  assert.equal(result.settled, false);
});

test('a temporary lock holds a ring node in place and its removal restores the ring exactly', () => {
  const engine = createSyntheticEngine();
  engine.tick(20);
  const id = 'ring-03';
  const ringDescriptor = engine.getEffectiveDescriptor(id);
  const held = engine.getNodeState(id);

  const handle = engine.addTemporaryConstraint(id, { type: 'locked', x: held.x, y: held.y }, 'drag');
  assert.equal(engine.getEffectiveDescriptor(id).type, 'locked');
  assert.equal(engine.getNodeState(id).layers.base, ringDescriptor);

  engine.tick(40);
  const whileHeld = engine.getNodeState(id);
  assert.deepEqual([whileHeld.x, whileHeld.y, whileHeld.vx, whileHeld.vy], [held.x, held.y, 0, 0]);
  assertConstraintsHold(engine);

  engine.removeTemporaryConstraint(handle);
  assert.equal(engine.getEffectiveDescriptor(id), ringDescriptor);
  assert.deepEqual(engine.getNodeState(id).layers.temporaries, []);

  engine.tick(40);
  const released = engine.getNodeState(id);
  assert.ok(Math.hypot(released.x - held.x, released.y - held.y) > 0.01);
  assertConstraintsHold(engine);
});

test('nested temporary constraints unwind to the base descriptor in any removal order', () => {
  const engine = createSyntheticEngine();
  const id = 'free-05';
  const base = engine.getEffectiveDescriptor(id);

  const align = engine.addTemporaryConstraint(id, { type: 'axisY', y: 25 }, 'align');
  assert.equal(engine.getNodeState(id).y, 25);
  const drag = engine.addTemporaryConstraint(id, { type: 'locked', x: -60, y: 25 }, 'drag');
  const dragDescriptor = engine.getEffectiveDescriptor(id);
  engine.tick(30);
  assert.deepEqual([engine.getNodeState(id).x, engine.getNodeState(id).y], [-60, 25]);

  // The older constraint is released first; the newer one must stay in force.
  engine.removeTemporaryConstraint(align);
  assert.equal(engine.getEffectiveDescriptor(id), dragDescriptor);
  engine.tick(30);
  assert.deepEqual([engine.getNodeState(id).x, engine.getNodeState(id).y], [-60, 25]);

  engine.removeTemporaryConstraint(drag);
  assert.equal(engine.getEffectiveDescriptor(id), base);
  engine.tick(30);
  const state = engine.getNodeState(id);
  assert.ok(state.x !== -60 && state.y !== 25);
  assertConstraintsHold(engine);
});

test('a temporary operation displaces a persistent user lock without moving or erasing it', () => {
  const engine = createSyntheticEngine();
  const id = 'axisX-02';
  const start = engine.getNodeState(id);
  engine.setUserConstraint(id, { type: 'locked', x: start.x, y: start.y });
  const userLock = engine.getNodeState(id).layers.user;
  const record = engine.lockStore.getLock(id);

  // A temporary constraint that contradicts the lock is accepted (it is compatible with the layout):
  // the lock yields and stays stored, dormant, at the position the user chose.
  const away = engine.addTemporaryConstraint(id, { type: 'locked', x: start.x, y: start.y + 50 }, 'align', { kind: 'alignment' });
  assert.deepEqual(away.displacedLocks, [record.id]);
  assert.equal(engine.lockStore.getLock(id).status, 'dormant');
  assert.equal(engine.lockStore.getLock(id).dormantReason.code, 'ALIGNMENT_CONFLICT');
  assert.deepEqual(engine.lockStore.getLock(id).position, { x: start.x, y: start.y }, 'the locked position is not changed');
  assert.deepEqual([engine.getNodeState(id).x, engine.getNodeState(id).y], [start.x, start.y + 50]);
  engine.removeTemporaryConstraint(away);
  assert.equal(engine.lockStore.getLock(id).status, 'active');
  assert.deepEqual([engine.getNodeState(id).x, engine.getNodeState(id).y], [start.x, start.y], 'the lock applies again');

  const hold = engine.addTemporaryConstraint(id, { type: 'locked', x: start.x, y: start.y }, 'align');
  engine.tick(100);
  engine.removeTemporaryConstraint(hold);
  engine.tick(100);

  const state = engine.getNodeState(id);
  assert.deepEqual(state.layers.user, userLock);
  assert.equal(state.descriptor, state.layers.user);
  assert.deepEqual([state.x, state.y, state.vx, state.vy], [start.x, start.y, 0, 0]);

  engine.clearUserConstraint(id);
  assert.equal(engine.getEffectiveDescriptor(id), engine.getNodeState(id).layers.base);
  engine.tick(50);
  assert.equal(engine.getNodeState(id).x, SYNTHETIC_AXES.x[0]);
  assert.notEqual(engine.getNodeState(id).y, start.y);
});

test('temporary constraints that contradict the layout are rejected and change nothing', () => {
  const engine = createSyntheticEngine();
  engine.tick(10);
  const before = engine.snapshot();
  const attempts = [
    ['ring-00', { type: 'locked', x: 0, y: 0 }],
    ['axisY-00', { type: 'locked', x: 0, y: 0 }],
    ['locked-01', { type: 'locked', x: 91, y: 0 }],
    ['axisX-00', { type: 'axisX', x: SYNTHETIC_AXES.x[0] + 1 }],
    ['ring-00', { ...SYNTHETIC_RINGS.inner, radius: SYNTHETIC_RINGS.inner.radius / 2 }],
  ];
  for (const [id, descriptor] of attempts) {
    const effective = engine.getEffectiveDescriptor(id);
    assert.throws(
      () => engine.addTemporaryConstraint(id, descriptor, 'operation'),
      (error) => error instanceof ConstraintConflictError && error.code === 'CONSTRAINT_CONFLICT' && error.details.underlyingLayer === 'base',
    );
    assert.equal(engine.getEffectiveDescriptor(id), effective);
    assert.deepEqual(engine.getNodeState(id).layers.temporaries, []);
  }
  assert.deepEqual(engine.snapshot(), before);
  assertConstraintsHold(engine);

  assert.throws(() => engine.addTemporaryConstraint('ring-00', { type: 'locked', x: NaN, y: 0 }, 'drag'), MotionDescriptorError);
  assert.throws(() => engine.addTemporaryConstraint('missing', FREE, 'drag'), (error) => error.code === 'UNKNOWN_NODE');
  assert.throws(() => engine.removeTemporaryConstraint({ nodeId: 'ring-00', token: 99 }), UnknownTemporaryConstraintError);
  assert.throws(() => engine.removeTemporaryConstraint(undefined), TypeError);
});

test('compatible temporary constraints are composed by intersection: free is a no-op, crossing lines pin a point', () => {
  const engine = createSyntheticEngine();
  engine.tick(10);

  // The obsolete narrowing rule rejected these; geometric intersection accepts them.
  const ring = engine.getEffectiveDescriptor('ring-00');
  const noop = engine.addTemporaryConstraint('ring-00', FREE, 'operation');
  assert.equal(engine.getEffectiveDescriptor('ring-00'), ring, 'a free constraint changes nothing');
  engine.removeTemporaryConstraint(noop);

  const crossing = engine.addTemporaryConstraint('axisX-00', { type: 'axisY', y: 33 }, 'operation');
  const state = engine.getNodeState('axisX-00');
  assert.deepEqual([state.x, state.y], [SYNTHETIC_AXES.x[0], 33]);
  assert.equal(engine.getEffectiveDescriptor('axisX-00').type, 'locked');
  assert.equal(engine.describeFreedom('axisX-00').degreesOfFreedom, 0);
  assert.equal(engine.describeConstraints('axisX-00').composition.degenerate.code, 'MOVEMENT_ELIMINATED_BY_INTERSECTION');
  engine.tick(30);
  assert.deepEqual([engine.getNodeState('axisX-00').x, engine.getNodeState('axisX-00').y], [SYNTHETIC_AXES.x[0], 33]);
  engine.removeTemporaryConstraint(crossing);
  assert.equal(engine.getEffectiveDescriptor('axisX-00'), engine.getNodeState('axisX-00').layers.base);
  assertConstraintsHold(engine);
});

test('residuals report deviation from hidden layers and gate the settled state', () => {
  const ring = SYNTHETIC_RINGS.inner;
  const build = (options = {}) => new ConstrainedMotionEngine({
    nodes: [{ id: 'ringed', x: ring.radius, y: 0, constraint: ring }],
    alpha: 0,
    ...options,
  });

  // A lock 5e-7 px off the ring is accepted, and that deviation stays visible.
  const engine = build();
  engine.addTemporaryConstraint('ringed', { type: 'locked', x: ring.radius + 5e-7, y: 0 }, 'drag');
  assert.ok(Math.abs(engine.lastResiduals.maxPositionResidual - 5e-7) < 1e-12);
  assert.equal(engine.lastResiduals.worstPositionNodeId, 'ringed');
  assert.equal(engine.lastResiduals.withinTolerance, true);
  assert.equal(engine.isSettled(), true);

  const strict = build({ positionTolerance: 1e-9 });
  strict.addTemporaryConstraint('ringed', { type: 'locked', x: ring.radius + 5e-7, y: 0 }, 'drag');
  assert.equal(strict.lastResiduals.withinTolerance, false);
  assert.equal(strict.isSettled(), false);
});

test('invalid engine configurations are rejected', () => {
  const node = (overrides) => ({ id: 'n', x: 0, y: 0, constraint: FREE, ...overrides });
  const invalidNodeLists = [
    undefined,
    [],
    [null],
    [node({ id: '' })],
    [node({ id: 7 })],
    [node(), node()],
    [node({ x: NaN })],
    [node({ y: Infinity })],
    [node({ x: undefined })],
    [node({ x: '3' })],
    [node({ vx: NaN })],
    [node({ radius: 0 })],
    [node({ radius: -4 })],
    [node({ constraint: undefined })],
    [node({ fx: 10 })],
  ];
  for (const nodes of invalidNodeLists) {
    assert.throws(
      () => new ConstrainedMotionEngine({ nodes }),
      (error) => error instanceof MotionEngineError && error.code === 'INVALID_ENGINE_CONFIGURATION',
      `expected rejection of ${JSON.stringify(nodes)}`,
    );
  }
  assert.throws(() => new ConstrainedMotionEngine({ nodes: [node({ constraint: { type: 'ring', cx: 0, cy: 0, radius: 0 } })] }), MotionDescriptorError);
  assert.throws(() => new ConstrainedMotionEngine({ nodes: [node({ constraint: { type: 'hinge' } })] }), MotionDescriptorError);

  const invalidOptions = [
    { alpha: 2 },
    { alphaDecay: -0.1 },
    { velocityDecay: NaN },
    { alphaMin: '0.001' },
    { positionTolerance: 0 },
    { settleDistance: -1 },
    { settleSpeed: 0.001 },
    { forces: { charge: forceManyBody() } },
    { forces: [{ name: 'charge' }] },
    { forces: [{ name: '', force: forceManyBody() }] },
    { forces: [{ name: 'charge', force: forceManyBody() }, { name: 'charge', force: forceManyBody() }] },
  ];
  for (const options of invalidOptions) {
    assert.throws(
      () => new ConstrainedMotionEngine({ nodes: [node()], ...options }),
      (error) => error instanceof MotionEngineError && error.code === 'INVALID_ENGINE_CONFIGURATION',
      `expected rejection of ${JSON.stringify(Object.keys(options))}`,
    );
  }
  assert.throws(() => new ConstrainedMotionEngine({ nodes: [node()], seed: 1.5 }), RangeError);

  const engine = new ConstrainedMotionEngine({ nodes: [node()] });
  assert.throws(() => engine.tick(0), RangeError);
  assert.throws(() => engine.tick(1.5), RangeError);
  assert.throws(() => engine.runUntilSettled(), RangeError);
  assert.throws(() => engine.getNodeState('missing'), (error) => error.code === 'UNKNOWN_NODE');
});

test('a force that produces a non-finite velocity stops the tick with an error', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [{ id: 'n', x: 0, y: 0, constraint: FREE }],
    forces: [{ name: 'broken', force: constantPush(NaN, 0) }],
  });
  assert.throws(
    () => engine.tick(),
    (error) => error instanceof MotionEngineError && error.code === 'NON_FINITE_VELOCITY' && /broken/.test(error.message),
  );
});

test('a locked collision partner differs from D3 fx/fy pinning only when charge runs before collision', () => {
  const nodes = [
    { id: 'wall', x: 0, y: 0, radius: 10, constraint: { type: 'locked', x: 0, y: 0 } },
    { id: 'near', x: 12, y: 3, radius: 10, constraint: FREE },
    { id: 'far', x: -40, y: 25, radius: 10, constraint: FREE },
  ];
  const overlap = (a, b) => 20 - Math.hypot(a.x - b.x, a.y - b.y);
  assert.ok(Math.abs(overlap(nodes[0], nodes[1]) - 7.630683) < 1e-6);

  const compare = (order) => {
    const engine = new ConstrainedMotionEngine({ nodes, forces: d3Forces(order) });
    const pinned = nodes.map(({ id, x, y, radius, constraint }) => (
      constraint.type === 'locked' ? { id, x, y, radius, fx: x, fy: y } : { id, x, y, radius }
    ));
    const simulation = forceSimulation(pinned).stop();
    let wallVelocitySeenByCollide = null;
    for (const { name, force } of d3Forces(order)) {
      const observed = (alpha) => {
        if (name === 'collide') wallVelocitySeenByCollide = [pinned[0].vx, pinned[0].vy];
        force(alpha);
      };
      observed.initialize = (initialized, random) => force.initialize(initialized, random);
      simulation.force(name, observed);
    }
    engine.tick();
    simulation.tick();
    const [wall, near] = engine.snapshot();
    return {
      engine,
      wall,
      near,
      wallVelocitySeenByCollide,
      difference: Math.hypot(near.x - pinned[1].x, near.y - pinned[1].y),
      engineOverlap: overlap(wall, near),
      pinnedOverlap: overlap(pinned[0], pinned[1]),
    };
  };

  // Identical whenever the locked node has no velocity when forceCollide runs.
  for (const order of [['collide'], ['charge'], ['collide', 'charge']]) {
    assert.equal(compare(order).difference, 0, order.join('+'));
  }

  const result = compare(['charge', 'collide']);
  // D3 resets a pinned node only after all forces, so forceCollide predicts the
  // wall at (x + vx, y + vy), a place it never reaches.
  assert.ok(Math.abs(result.wallVelocitySeenByCollide[0] + 1.77233) < 1e-5);
  assert.ok(Math.abs(result.wallVelocitySeenByCollide[1] + 0.90425) < 1e-5);
  assert.ok(Math.abs(result.difference - 0.58170) < 1e-5);

  // The engine's locked node stays exactly in place with no velocity.
  assert.deepEqual([result.wall.x, result.wall.y, result.wall.vx, result.wall.vy], [0, 0, 0, 0]);
  assertConstraintsHold(result.engine);

  // Both separate the pair, the engine by more, and both leave overlap because
  // forceCollide assigns the wall half of the correction, which is discarded.
  assert.ok(Math.abs(result.engineOverlap - 4.50573) < 1e-5);
  assert.ok(Math.abs(result.pinnedOverlap - 5.08669) < 1e-5);
  assert.ok(Math.hypot(result.near.x - 12, result.near.y - 3) > 3);
});

test('a temporary constraint restores ownership, not the coordinates the node had before it', () => {
  const ring = SYNTHETIC_RINGS.inner;
  const engine = new ConstrainedMotionEngine({
    nodes: [
      { id: 'on-ring', x: ring.radius, y: 0, constraint: ring },
      { id: 'on-axis', x: -120, y: 10, constraint: { type: 'axisX', x: -120 } },
    ],
  });

  // Each lock lies on the underlying constraint but away from the node's position.
  const ringLock = { type: 'locked', x: 0, y: ring.radius };
  const axisLock = { type: 'locked', x: -120, y: 75 };
  const ringHandle = engine.addTemporaryConstraint('on-ring', ringLock, 'drag');
  const axisHandle = engine.addTemporaryConstraint('on-axis', axisLock, 'drag');
  assert.deepEqual([engine.getNodeState('on-ring').x, engine.getNodeState('on-ring').y], [0, ring.radius]);

  engine.removeTemporaryConstraint(ringHandle);
  engine.removeTemporaryConstraint(axisHandle);

  const ringState = engine.getNodeState('on-ring');
  const axisState = engine.getNodeState('on-axis');
  assert.equal(ringState.descriptor, ringState.layers.base);
  assert.equal(axisState.descriptor, axisState.layers.base);
  // The node stays where the temporary constraint put it, which still satisfies the base.
  assert.deepEqual([ringState.x, ringState.y], [0, ring.radius]);
  assert.deepEqual([axisState.x, axisState.y], [-120, 75]);
  assert.notDeepEqual([ringState.x, ringState.y], [ring.radius, 0]);
  assertConstraintsHold(engine);
});

test('nested temporary constraints over a user lock unwind to the exact earlier layers', () => {
  const engine = createSyntheticEngine();
  const id = 'free-07';
  engine.setUserConstraint(id, { type: 'locked', x: 30, y: -45 });
  const layersBefore = engine.getNodeState(id).layers;

  const handles = [
    engine.addTemporaryConstraint(id, { type: 'axisY', y: -45 }, 'align'),
    engine.addTemporaryConstraint(id, { type: 'locked', x: 30, y: -45 }, 'drag'),
    engine.addTemporaryConstraint(id, { type: 'locked', x: 30, y: -45 }, 'hold'),
  ];
  const state = () => engine.getNodeState(id);
  assert.equal(state().layers.temporaries.length, 3);
  assert.equal(engine.lockStore.getLock(id).status, 'active', 'compatible temporaries leave the lock active');

  // Remove the middle one, then the newest, then the oldest.
  engine.removeTemporaryConstraint(handles[1]);
  assert.deepEqual(state().descriptor, { type: 'locked', x: 30, y: -45 });
  assert.deepEqual(state().layers.temporaries.map(({ owner }) => owner), ['align', 'hold']);
  engine.removeTemporaryConstraint(handles[2]);
  assert.deepEqual(state().descriptor, { type: 'locked', x: 30, y: -45 });
  assert.deepEqual(state().layers.temporaries.map(({ owner }) => owner), ['align']);
  engine.removeTemporaryConstraint(handles[0]);

  const layersAfter = state().layers;
  assert.equal(layersAfter.base, layersBefore.base);
  assert.equal(layersAfter.user, layersBefore.user);
  assert.deepEqual(layersAfter.temporaries, []);
  assert.equal(state().descriptor, layersBefore.user);
  assert.deepEqual([state().x, state().y], [30, -45]);
  assertConstraintsHold(engine);
});

test('a third soft force, forceLink, runs through the same path without weakening hard constraints', () => {
  const withLinks = createSyntheticEngine({ order: ['link', 'charge', 'collide'] });
  const withoutLinks = createSyntheticEngine({ order: ['charge', 'collide'] });
  assert.deepEqual(withLinks.forceOrder, ['link', 'charge', 'collide']);

  for (let tick = 0; tick < 400; tick += 1) {
    withLinks.tick();
    assertConstraintsHold(withLinks);
  }
  withoutLinks.tick(400);
  assert.ok(maxDisplacement(withLinks.snapshot(), withoutLinks.snapshot()) > 10);
  assert.equal(withLinks.runUntilSettled(1000).settled, true);
  assertConstraintsHold(withLinks);
});

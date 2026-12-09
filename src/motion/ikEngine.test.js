import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstrainedMotionEngine } from './constrainedMotionEngine.js';
import { newtonProject } from './chainSolver.js';

const FREE = { type: 'free' };
const pin = (x, y) => ({ type: 'locked', x, y });
const EXACT = 1e-9;

const noise = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
};

/**
 * c0 (pinned at the origin) - c1 - ... - c{links}, links of `length` px, laid out with a gentle bend.
 * Every `hangEvery`-th interior node carries a two-edge subtree h{k} - g{k}.
 */
function articulatedChain({ links = 6, length = 20, hangEvery = 0, forces = [], root = pin(0, 0), seed = 1 } = {}) {
  const nodes = [{ id: 'c0', x: 0, y: 0, radius: 4, constraint: root }];
  const edges = [];
  for (let k = 1; k <= links; k += 1) {
    nodes.push({ id: `c${k}`, x: length * k, y: 3 * Math.sin(k), radius: 4, constraint: FREE });
    edges.push({ id: `e${k}`, parent: `c${k - 1}`, child: `c${k}`, length });
    if (hangEvery > 0 && k % hangEvery === 0 && k < links) {
      nodes.push({ id: `h${k}`, x: length * k, y: 15, radius: 4, constraint: FREE });
      edges.push({ id: `eh${k}`, parent: `c${k}`, child: `h${k}`, length: 15 });
      nodes.push({ id: `g${k}`, x: length * k + 5, y: 27, radius: 4, constraint: FREE });
      edges.push({ id: `eg${k}`, parent: `h${k}`, child: `g${k}`, length: 12 });
    }
  }
  const engine = new ConstrainedMotionEngine({ nodes, edges, forces, nodeOwnership: 'caller', seed });
  return { engine, nodes, edges };
}

const d3Forces = () => [
  { name: 'charge', force: forceManyBody().strength(-30) },
  { name: 'collide', force: forceCollide().radius((node) => node.radius) },
];

function assertExact(engine, message = '') {
  for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual <= EXACT, `${message} ${edge.id} residual ${edge.lengthResidual}`);
  assert.ok(engine.lastResiduals.maxEdgeVelocityResidual <= EXACT, `${message} edge velocity ${engine.lastResiduals.maxEdgeVelocityResidual}`);
  assert.ok(engine.lastResiduals.withinTolerance, `${message} residuals`);
}

const position = (engine, id) => ({ x: engine.getNode(id).x, y: engine.getNode(id).y });

test('an interior lock on a 6-link chain is applied by inverse kinematics; the rest hangs from it', () => {
  const { engine } = articulatedChain({ links: 6 });
  const lock = engine.lockNode('c3', { x: 20, y: 45 });
  assert.equal(lock.status, 'active');
  assert.deepEqual(position(engine, 'c3'), { x: 20, y: 45 });
  const report = engine.articulationReport();
  assert.deepEqual(report.chains.map((chain) => chain.path), [['c0', 'c1', 'c2', 'c3']]);
  assert.equal(report.chains[0].reach.status, 'feasible');
  assert.equal(engine.describeFreedom('c1').kind, 'chain');
  assert.equal(engine.describeFreedom('c1').chainDegreesOfFreedom, 1, 'two free interior nodes, three links');
  assert.equal(engine.describeFreedom('c4').kind, 'articulated');
  assert.equal(engine.describeFreedom('c4').parent, 'c3');
  assertExact(engine);

  // A second lock further out makes a second chain, between the two locks.
  assert.equal(engine.lockNode('c6', { x: 70, y: 40 }).status, 'active');
  assert.deepEqual(engine.articulationReport().chains.map((chain) => chain.path), [['c0', 'c1', 'c2', 'c3'], ['c3', 'c4', 'c5', 'c6']]);
  assertExact(engine);
});

test('locks on one chain resolve by creation order, go dormant with reach details, and return when possible', () => {
  const { engine } = articulatedChain({ links: 6 });
  engine.lockNode('c3', { x: 0, y: 50 });
  // c6 is three 20 px links from c3: at most 60 px away. 70 px is beyond reach.
  const far = engine.lockNode('c6', { x: 70, y: 50 });
  assert.equal(far.status, 'dormant');
  assert.equal(far.dormantReason.code, 'LOCK_CONFLICTS_WITH_EARLIER_LOCK');
  assert.deepEqual(
    { ...far.dormantReason.details, chain: far.dormantReason.details.chain.join() },
    {
      neighborId: 'c3', chain: 'c6,c5,c4,c3', edgeIds: ['e6', 'e5', 'e4'], distance: 70, minReach: 0, maxReach: 60,
      excess: 10, shortfall: 0, neighborFixedBy: 'lock', neighborLockId: engine.lockStore.getLock('c3').id,
    },
  );
  assert.deepEqual(engine.lockStore.getLock('c6').position, { x: 70, y: 50 }, 'never moved to fit');
  assertExact(engine);

  // Removing the earlier lock lets the later one apply: from the pinned root it is 6 links (120 px) away.
  engine.unlockNode('c3');
  assert.equal(engine.lockStore.getLock('c6').status, 'active');
  assert.deepEqual(position(engine, 'c6'), { x: 70, y: 50 });
  assertExact(engine);

  // Locked again at the same place, c3 is now the later lock, and it is beyond the chain from c6.
  const again = engine.lockNode('c3', { x: 0, y: 50 });
  assert.equal(again.status, 'dormant');
  assert.equal(again.dormantReason.code, 'LOCK_CONFLICTS_WITH_EARLIER_LOCK');
  assert.equal(again.dormantReason.details.neighborId, 'c6');
  assertExact(engine);
});

test('a change of temporal scale makes a chain lock unreachable, and restoring the scale reactivates it', () => {
  const { engine, nodes, edges } = articulatedChain({ links: 6 });
  engine.lockNode('c6', { x: 100, y: 30 });
  assert.equal(engine.lockStore.getLock('c6').status, 'active');
  const shrunk = edges.map((edge) => ({ ...edge, length: edge.length * 0.8 }));
  engine.setGraph(nodes, shrunk);
  const lock = engine.lockStore.getLock('c6');
  assert.equal(lock.status, 'dormant');
  assert.equal(lock.dormantReason.code, 'LOCK_UNREACHABLE');
  assert.ok(Math.abs(lock.dormantReason.details.maxReach - 96) < 1e-12);
  assert.ok(Math.abs(lock.dormantReason.details.excess - (Math.hypot(100, 30) - 96)) < 1e-9);
  assertExact(engine, 'shrunk');
  engine.setGraph(nodes, edges);
  assert.equal(engine.lockStore.getLock('c6').status, 'active');
  assert.deepEqual(position(engine, 'c6'), { x: 100, y: 30 });
  assertExact(engine, 'restored');
});

test('chains at the reach boundary are rigid and say why; a two-link chain is always rigid', () => {
  const { engine } = articulatedChain({ links: 6 });
  engine.lockNode('c6', { x: 0, y: 120 });
  assert.equal(engine.lockStore.getLock('c6').status, 'active');
  const freedom = engine.describeFreedom('c3');
  assert.equal(freedom.rigid, true);
  assert.equal(freedom.rigidReason, 'singular-extended');
  assert.equal(freedom.degreesOfFreedom, 0);
  for (let k = 1; k < 6; k += 1) {
    const node = engine.getNode(`c${k}`);
    assert.ok(Math.abs(node.x) < 1e-12 && Math.abs(node.y - 20 * k) < 1e-9, `c${k} on the straight line`);
  }
  engine.unlockNode('c6');
  engine.lockNode('c2', { x: 30, y: 10 });
  assert.equal(engine.describeFreedom('c1').rigidReason, 'two-link');
  assertExact(engine);
});

test('D3 forces keep acting on chain interiors and hanging subtrees; every edge stays exact', () => {
  const { engine } = articulatedChain({ links: 6, hangEvery: 2, forces: d3Forces() });
  engine.lockNode('c6', { x: 80, y: 40 });
  const before = ['c2', 'c4', 'h2', 'g4'].map((id) => position(engine, id));
  engine.reheat(1);
  for (let tick = 0; tick < 200; tick += 1) {
    engine.tick();
    assertExact(engine, `tick ${tick}`);
  }
  const after = ['c2', 'c4', 'h2', 'g4'].map((id) => position(engine, id));
  assert.ok(after.some((point, index) => Math.hypot(point.x - before[index].x, point.y - before[index].y) > 1), 'the forces moved the chain');
  assert.deepEqual(position(engine, 'c6'), { x: 80, y: 40 });
  assert.deepEqual(position(engine, 'c0'), { x: 0, y: 0 });
  assert.deepEqual(engine.edgeConflicts, []);
});

/** Assigns `velocities` to the nodes and projects them; returns the projected velocities. */
function project(engine, velocities) {
  engine.nodes.forEach((node, index) => {
    node.vx = velocities[index].vx;
    node.vy = velocities[index].vy;
  });
  engine.resync();
  return engine.nodes.map((node) => ({ vx: node.vx, vy: node.vy }));
}

const randomVelocities = (count, seed) => {
  const random = noise(seed);
  return Array.from({ length: count }, () => ({ vx: 10 * (random() - 0.5), vy: 10 * (random() - 0.5) }));
};

test('velocity projection with chains is the kinetic-energy projection: no energy gain, orthogonal, exact, idempotent', () => {
  const { engine } = articulatedChain({ links: 6, hangEvery: 2 });
  engine.lockNode('c6', { x: 70, y: 50 });
  for (const seed of [1, 2, 3, 4, 5]) {
    const free = randomVelocities(engine.nodes.length, seed);
    const projected = project(engine, free);
    const energy = (list) => list.reduce((sum, { vx, vy }) => sum + vx * vx + vy * vy, 0);
    assert.ok(energy(projected) <= energy(free) + 1e-12, 'kinetic energy does not increase');
    // Unit masses: the removed part is orthogonal to what is kept (anchors keep zero velocity).
    const cross = projected.reduce((sum, v, i) => sum + (free[i].vx - v.vx) * v.vx + (free[i].vy - v.vy) * v.vy, 0);
    assert.ok(Math.abs(cross) < 1e-9 * energy(free), `orthogonality ${cross}`);
    assert.ok(engine.lastResiduals.maxEdgeVelocityResidual < 1e-12);
    assert.deepEqual([engine.getNode('c0').vx, engine.getNode('c0').vy, engine.getNode('c6').vx, engine.getNode('c6').vy], [0, 0, 0, 0]);
    const again = project(engine, projected);
    again.forEach((v, i) => assert.ok(Math.hypot(v.vx - projected[i].vx, v.vy - projected[i].vy) < 1e-12, 'idempotent'));
  }
});

test('a velocity the chain permits passes through the projection unchanged: the chain is not frozen', () => {
  const { engine } = articulatedChain({ links: 6 });
  engine.lockNode('c6', { x: 70, y: 50 });
  const ids = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
  const xs = Float64Array.from(ids.map((id) => engine.getNode(id).x));
  const ys = Float64Array.from(ids.map((id) => engine.getNode(id).y));
  // A neighbouring configuration with the same anchors: perturb the interior and project it back.
  const step = 1e-6;
  const nx = Float64Array.from(xs);
  const ny = Float64Array.from(ys);
  for (let i = 1; i < 6; i += 1) {
    nx[i] += step * Math.cos(i);
    ny[i] += step * Math.sin(2 * i);
  }
  assert.equal(newtonProject(nx, ny, Array(6).fill(20)).ok, true);
  const tangent = engine.nodes.map((node) => {
    const i = ids.indexOf(node.id);
    return i < 0 ? { vx: 0, vy: 0 } : { vx: (nx[i] - xs[i]) / step, vy: (ny[i] - ys[i]) / step };
  });
  const scale = Math.max(...tangent.map(({ vx, vy }) => Math.hypot(vx, vy)));
  assert.ok(scale > 0.1, 'the neighbouring configuration really moved');
  const projected = project(engine, tangent);
  projected.forEach((v, i) => {
    assert.ok(Math.hypot(v.vx - tangent[i].vx, v.vy - tangent[i].vy) < 1e-4 * scale, `${engine.nodes[i].id} kept its permitted velocity`);
  });
});

test('a piece hanging from one fixed node conserves angular momentum about it; an unanchored tree conserves momentum', () => {
  const angular = (engine, about, velocities) => engine.nodes.reduce(
    (sum, node, i) => sum + (node.x - about.x) * velocities[i].vy - (node.y - about.y) * velocities[i].vx, 0,
  );
  // c3 locked, root free: the whole tree hangs from c3 (edges above it reversed).
  const { engine } = articulatedChain({ links: 6, hangEvery: 2, root: FREE });
  engine.lockNode('c3', { x: 60, y: 0 });
  assert.equal(engine.describeFreedom('c0').parent, 'c1');
  const about = position(engine, 'c3');
  for (const seed of [7, 8, 9]) {
    const free = randomVelocities(engine.nodes.length, seed);
    const projected = project(engine, free);
    assert.ok(Math.abs(angular(engine, about, free) - angular(engine, about, projected)) < 1e-9, 'angular momentum about the fixed node');
  }

  const loose = articulatedChain({ links: 6, hangEvery: 2, root: FREE }).engine;
  for (const seed of [10, 11]) {
    const free = randomVelocities(loose.nodes.length, seed);
    const projected = project(loose, free);
    const sum = (list, key) => list.reduce((total, v) => total + v[key], 0);
    assert.ok(Math.abs(sum(free, 'vx') - sum(projected, 'vx')) < 1e-9);
    assert.ok(Math.abs(sum(free, 'vy') - sum(projected, 'vy')) < 1e-9);
    assert.ok(Math.abs(angular(loose, { x: 0, y: 0 }, free) - angular(loose, { x: 0, y: 0 }, projected)) < 1e-9);
  }
});

test('dragging a chain interior node splits the chain, follows the pointer within both reaches, and clamps beyond them', () => {
  const { engine } = articulatedChain({ links: 6 });
  engine.lockNode('c6', { x: 90, y: 0 });
  const begun = engine.beginInteraction('c3');
  assert.equal(begun.supported, true);
  assert.deepEqual(engine.articulationReport().chains.map((chain) => chain.path), [['c0', 'c1', 'c2', 'c3'], ['c3', 'c4', 'c5', 'c6']]);
  const inside = engine.moveInteraction('c3', 45, 30);
  assert.equal(inside.clamped, false);
  assertExact(engine, 'inside');

  // 60 px from both c0 and c6 at most: (45, 80) is beyond both; the nearest reachable point is where
  // the two reach circles cross, on the near side.
  const beyond = engine.moveInteraction('c3', 45, 80);
  assert.equal(beyond.clamped, true);
  assert.equal(beyond.reason.code, 'CHAIN_REACH');
  assert.deepEqual(beyond.reason.details.chains.map((chain) => chain.neighborId).sort(), ['c0', 'c6']);
  assert.ok(Math.abs(beyond.position.x - 45) < 1e-9);
  assert.ok(Math.abs(beyond.position.y - Math.sqrt(60 * 60 - 45 * 45)) < 1e-9);
  assertExact(engine, 'beyond');
  assert.deepEqual(position(engine, 'c0'), { x: 0, y: 0 });
  assert.deepEqual(position(engine, 'c6'), { x: 90, y: 0 });

  const ended = engine.endInteraction('c3');
  assert.equal(ended.lock, null, 'a drag is not a lock');
  assert.deepEqual(engine.articulationReport().chains.map((chain) => chain.path), [['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6']]);
  assertExact(engine, 'released');
});

test('dragging a node with an anchored descendant: the chain to the descendant limits it by its annulus', () => {
  // Root free; c4 locked. Dragging c0 makes c0 - c1 - c2 - c3 - c4 a chain of reach 80 px.
  const { engine } = articulatedChain({ links: 6, root: FREE });
  engine.lockNode('c4', { x: 80, y: 0 });
  assert.equal(engine.beginInteraction('c0').supported, true);
  const pulled = engine.moveInteraction('c0', -100, 0);
  assert.equal(pulled.reason.code, 'CHAIN_REACH');
  assert.ok(Math.abs(pulled.position.x - 0) < 1e-9 && Math.abs(pulled.position.y) < 1e-9);
  assert.equal(engine.describeFreedom('c2').rigidReason, 'singular-extended');
  const back = engine.moveInteraction('c0', 30, 40);
  assert.equal(back.clamped, false);
  assertExact(engine);
  engine.endInteraction('c0');
});

test('a 40-link chain follows a drag across its whole reach with every link exact, and clamps at the boundary', () => {
  const { engine } = articulatedChain({ links: 40, length: 10 });
  engine.beginInteraction('c40');
  const random = noise(40);
  for (let move = 0; move < 60; move += 1) {
    const angle = 2 * Math.PI * random();
    const radius = 450 * random();
    const result = engine.moveInteraction('c40', radius * Math.cos(angle), radius * Math.sin(angle));
    assert.equal(result.supported, true);
    if (radius > 400) {
      assert.equal(result.reason.code, 'CHAIN_REACH');
      assert.ok(Math.abs(Math.hypot(result.position.x, result.position.y) - 400) < 1e-9);
    } else {
      assert.equal(result.clamped, false, `move ${move} to radius ${radius}`);
    }
    assertExact(engine, `move ${move}`);
  }
  engine.endInteraction('c40');
  assert.deepEqual(engine.edgeConflicts, []);
});

test('2,000 ticks of D3 forces with disturbances, relocks and drags keep every edge within 1e-9 px', () => {
  for (const links of [6, 40]) {
    const { engine } = articulatedChain({ links, length: 15, hangEvery: 3, forces: d3Forces(), seed: links });
    const total = 15 * links;
    engine.lockNode(`c${links}`, { x: 0.6 * total, y: 0.3 * total });
    engine.reheat(1);
    const random = noise(links);
    let worst = 0;
    for (let tick = 0; tick < 2000; tick += 1) {
      if (tick % 300 === 50) engine.reheat(1);
      if (tick % 170 === 90) {
        for (const node of engine.nodes) {
          node.vx += 6 * (random() - 0.5);
          node.vy += 6 * (random() - 0.5);
        }
      }
      if (tick === 700) engine.lockNode(`c${links}`, { x: -0.2 * total, y: 0.5 * total });
      if (tick === 1200) engine.lockNode(`c${Math.floor(links / 2)}`);
      if (tick === 1400) engine.beginInteraction(`c${Math.floor(links / 4)}`);
      if (tick > 1400 && tick < 1600) {
        engine.moveInteraction(`c${Math.floor(links / 4)}`, 50 * Math.cos(tick / 30), 40 + 50 * Math.sin(tick / 30));
      }
      if (tick === 1600) engine.endInteraction(`c${Math.floor(links / 4)}`);
      engine.tick();
      worst = Math.max(worst, engine.lastResiduals.maxEdgeLengthResidual);
      assert.ok(engine.lastResiduals.withinTolerance, `${links} links, tick ${tick}`);
    }
    assert.ok(worst <= EXACT, `${links} links: worst residual ${worst}`);
    assert.deepEqual(engine.edgeConflicts, [], `${links} links`);
    assert.equal(engine.articulationReport().statistics.failures, 0);
  }
});

test('the same IK scenario gives identical positions, velocities and locks every time', () => {
  const run = () => {
    const { engine } = articulatedChain({ links: 6, hangEvery: 2, forces: d3Forces(), seed: 9 });
    engine.lockNode('c6', { x: 70, y: 50 });
    engine.reheat(1);
    engine.tick(80);
    engine.beginInteraction('c3');
    engine.moveInteraction('c3', 10, 60);
    engine.tick(20);
    engine.endInteraction('c3');
    engine.lockNode('c2');
    engine.tick(50);
    return { snapshot: engine.snapshot(), locks: engine.lockStore.locks(), report: engine.articulationReport().chains.map((c) => c.path) };
  };
  assert.deepEqual(run(), run());
});

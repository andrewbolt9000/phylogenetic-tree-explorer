import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstrainedMotionEngine } from './constrainedMotionEngine.js';
import { createProjectionFixture, createProjectionForces, primeLinkForce } from './projectionTestSupport.js';

const FREE = { type: 'free' };

function smallEngine(options = {}) {
  const nodes = [
    { id: 'a', x: 0, y: 0, radius: 6, constraint: { type: 'locked', x: 0, y: 0 } },
    { id: 'b', x: 9, y: 2, radius: 6, constraint: FREE },
    { id: 'c', x: -8, y: 5, radius: 6, constraint: FREE },
    { id: 'd', x: 3, y: -10, radius: 6, constraint: FREE },
  ];
  return new ConstrainedMotionEngine({
    nodes,
    forces: [
      { name: 'charge', force: forceManyBody().strength(-30) },
      { name: 'collide', force: forceCollide().radius((node) => node.radius) },
    ],
    nodeOwnership: 'caller',
    ...options,
  });
}

/** Adds the same velocity to every free node on every tick, whatever alpha is. */
function constantPush() {
  let nodes = [];
  const force = () => { for (const node of nodes) node.vx += 0.5; };
  force.initialize = (initialized) => { nodes = initialized; };
  return force;
}

function runToStop(engine, limit = 20000) {
  let ticks = 0;
  while (engine.running && ticks < limit) {
    engine.tick();
    ticks += 1;
  }
  return ticks;
}

test('a new engine is not running; reheat sets alpha and starts it, stop halts it', () => {
  const engine = smallEngine();
  assert.equal(engine.running, false);
  const events = [];
  engine.on('start', () => events.push('start'));
  engine.on('stop', ({ reason }) => events.push(`stop:${reason}`));

  engine.tick(50);
  assert.ok(engine.alpha < 1);
  engine.reheat(0.7);
  assert.equal(engine.alpha, 0.7);
  assert.equal(engine.running, true);
  engine.reheat();
  assert.equal(engine.alpha, 1, 'reheat() defaults to alpha 1');
  engine.stop();
  engine.stop();
  assert.equal(engine.running, false);
  assert.deepEqual(events, ['start', 'stop:requested'], 'start and stop fire once per transition');
  assert.throws(() => engine.reheat(1.5), RangeError);
  assert.throws(() => engine.reheat(-0.1), RangeError);
  assert.throws(() => engine.reheat(NaN), RangeError);
});

test('resume keeps alpha; reheat marks the forces as unmeasured', () => {
  const engine = smallEngine();
  engine.tick(30);
  const alpha = engine.alpha;
  engine.resume();
  assert.equal(engine.alpha, alpha);
  assert.equal(engine.running, true);
  engine.stop();
  engine.tick(2000);
  assert.equal(engine.isSettled(), true);
  engine.reheat(0.5);
  assert.equal(engine.lastForceImpulse, Infinity);
  assert.equal(engine.isSettled(), false);
});

test('manual ticking works whether or not the engine is running and never changes the numerics', () => {
  const stopped = smallEngine();
  const running = smallEngine();
  running.resume();
  stopped.tick(80);
  for (let i = 0; i < 80; i += 1) running.tick();
  assert.deepEqual(running.snapshot(), stopped.snapshot());
  assert.equal(running.tickCount, 80);

  const batched = smallEngine();
  batched.tick(80);
  assert.deepEqual(batched.snapshot(), stopped.snapshot(), 'tick(n) equals n single ticks');
});

test("a stopped engine's state is kept: stop, tick, reheat gives the same result as an uninterrupted run", () => {
  const interrupted = smallEngine();
  interrupted.reheat(1);
  interrupted.tick(20);
  interrupted.stop();
  interrupted.tick(0 + 1);
  interrupted.resume();
  interrupted.tick(29);
  const straight = smallEngine().tick(50);
  assert.deepEqual(interrupted.snapshot(), straight.snapshot());
});

test('tick notifications fire once per tick, after the state is committed', () => {
  const engine = smallEngine();
  const seen = [];
  const off = engine.on('tick', (event) => {
    seen.push({ ...event, snapshot: engine.snapshot(), counted: engine.tickCount });
  });
  engine.tick(3);
  assert.equal(seen.length, 3);
  assert.deepEqual(seen.map((event) => event.tickCount), [1, 2, 3]);
  assert.deepEqual(seen.map((event) => event.counted), [1, 2, 3]);
  assert.equal(seen[2].alpha, engine.alpha);
  assert.deepEqual(seen[2].snapshot, engine.snapshot());
  off();
  engine.tick();
  assert.equal(seen.length, 3, 'unsubscribed');
});

test('the settled notification fires once per settling, the run stops itself, and reheat re-arms it', () => {
  const engine = smallEngine();
  const log = [];
  engine.on('settled', ({ tickCount }) => log.push(['settled', tickCount]));
  engine.on('stop', ({ reason, tickCount }) => log.push(['stop', reason, tickCount]));
  engine.reheat(1);
  const ticks = runToStop(engine);

  assert.equal(engine.running, false);
  assert.equal(engine.isSettled(), true);
  assert.equal(log.length, 2);
  assert.deepEqual(log[0], ['settled', ticks]);
  assert.deepEqual(log[1], ['stop', 'settled', ticks], 'settled is announced before the stop it causes');

  const settledAt = engine.snapshot();
  engine.tick(50);
  assert.equal(log.length, 2, 'further manual ticks do not announce settling again');
  assert.ok(engine.isSettled());
  const drift = engine.snapshot().reduce((m, s, i) => Math.max(m, Math.hypot(s.x - settledAt[i].x, s.y - settledAt[i].y)), 0);
  assert.ok(drift <= 0.01, `drift after settling ${drift}`);

  engine.reheat(0.9);
  runToStop(engine);
  assert.equal(log.filter(([kind]) => kind === 'settled').length, 2, 'settling is announced again after a reheat');
});

test('an engine that cannot settle stops at its tick limit and reports why', () => {
  const engine = new ConstrainedMotionEngine({
    nodes: [{ id: 'runner', x: 0, y: 0, constraint: FREE }],
    forces: [{ name: 'push', force: constantPush() }],
    nodeOwnership: 'caller',
    alphaTarget: 0.5,
    runTickLimit: 120,
  });
  const stops = [];
  const settled = [];
  engine.on('stop', (event) => stops.push(event));
  engine.on('settled', () => settled.push(true));
  engine.reheat(1);
  const ticks = runToStop(engine);
  assert.equal(ticks, 120);
  assert.equal(engine.running, false);
  assert.deepEqual(stops.map(({ reason }) => reason), ['tick-limit']);
  assert.equal(settled.length, 0);
  assert.equal(engine.isSettled(), false, 'the unresolved condition stays visible');

  engine.reheat(1);
  assert.equal(runToStop(engine), 120, 'the limit counts from each reheat');
});

test('setGraph resets the settled announcement and the run counter', () => {
  const fixture = createProjectionFixture();
  const forces = createProjectionForces();
  const first = fixture.project(new Set(['n0', 'n1', 'n2']));
  primeLinkForce(forces, first.nodes);
  const engine = new ConstrainedMotionEngine({ nodes: first.nodes, forces, nodeOwnership: 'caller' });
  let settledCount = 0;
  engine.on('settled', () => { settledCount += 1; });
  engine.reheat(1);
  runToStop(engine);
  assert.equal(settledCount, 1);

  const grown = fixture.project(new Set(['n0', 'n1', 'n2', 'n3']));
  engine.setGraph(grown.nodes, [], { reheat: 1 });
  assert.equal(engine.running, true);
  runToStop(engine);
  assert.equal(settledCount, 2, 'the new graph settles and is announced again');
  assert.equal(engine.getNode('n7').index, grown.nodes.indexOf(engine.getNode('n7')));
});

test('settling a graph with hard edges after a change keeps edges exact and reports settled', () => {
  const fixture = createProjectionFixture();
  const forces = createProjectionForces();
  const first = fixture.project(new Set(['n0', 'n1', 'n2']));
  primeLinkForce(forces, first.nodes);
  const engine = new ConstrainedMotionEngine({ nodes: first.nodes, edges: first.edges, forces, nodeOwnership: 'caller' });
  engine.reheat(1);
  runToStop(engine);
  const grown = fixture.project(new Set(['n0', 'n1', 'n2', 'n3', 'n5']));
  engine.setGraph(grown.nodes, grown.edges, { reheat: 1 });
  runToStop(engine);
  assert.equal(engine.isSettled(), true);
  for (const edge of engine.edgeReport()) assert.ok(edge.lengthResidual < 1e-9);
  assert.equal(engine.edgeReport().length, grown.edges.length);
});

test('listeners: unknown events and non-functions are rejected, and a throwing listener surfaces after the tick is committed', () => {
  const engine = smallEngine();
  assert.throws(() => engine.on('exploded', () => {}), RangeError);
  assert.throws(() => engine.on('tick', 'nope'), TypeError);
  engine.on('tick', () => { throw new Error('listener failed'); });
  assert.throws(() => engine.tick(), /listener failed/);
  assert.equal(engine.tickCount, 1, 'the tick itself had been committed');
  assert.ok(engine.lastResiduals.withinTolerance);
});

test('a listener may unsubscribe itself while being notified', () => {
  const engine = smallEngine();
  let calls = 0;
  const off = engine.on('tick', () => { calls += 1; off(); });
  engine.on('tick', () => { calls += 10; });
  engine.tick(2);
  assert.equal(calls, 21);
});

test('invalid run options are rejected', () => {
  for (const options of [{ runTickLimit: 0 }, { runTickLimit: 1.5 }, { runTickLimit: -3 }, { nodeOwnership: 'shared' }]) {
    assert.throws(() => smallEngine(options), (error) => error.code === 'INVALID_ENGINE_CONFIGURATION', JSON.stringify(options));
  }
  assert.doesNotThrow(() => smallEngine({ runTickLimit: Infinity }));
});

test('identical graph updates and run control give identical results', () => {
  const run = () => {
    const fixture = createProjectionFixture();
    const forces = createProjectionForces();
    const first = fixture.project(new Set(['n0', 'n1', 'n2']));
    primeLinkForce(forces, first.nodes);
    const engine = new ConstrainedMotionEngine({ nodes: first.nodes, forces, nodeOwnership: 'caller', seed: 9 });
    engine.reheat(1);
    engine.tick(25);
    engine.stop();
    const next = fixture.project(new Set(['n0', 'n1', 'n2', 'n4']));
    engine.setGraph(next.nodes, [], { reheat: 0.7 });
    runToStop(engine);
    return { snapshot: engine.snapshot(), ticks: engine.tickCount, alpha: engine.alpha };
  };
  assert.deepEqual(run(), run());
});

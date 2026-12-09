import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { forceCollide, forceManyBody } from 'd3';
import { ConstrainedMotionEngine } from './constrainedMotionEngine.js';
import { AnimationDriverError, createAnimationDriver, createManualFrameScheduler } from './animationDriver.js';

const FREE = { type: 'free' };

function smallEngine(options = {}) {
  return new ConstrainedMotionEngine({
    nodes: [
      { id: 'a', x: 0, y: 0, radius: 6, constraint: { type: 'locked', x: 0, y: 0 } },
      { id: 'b', x: 9, y: 2, radius: 6, constraint: FREE },
      { id: 'c', x: -8, y: 5, radius: 6, constraint: FREE },
    ],
    forces: [
      { name: 'charge', force: forceManyBody().strength(-30) },
      { name: 'collide', force: forceCollide().radius((node) => node.radius) },
    ],
    nodeOwnership: 'caller',
    ...options,
  });
}

function pumpUntilIdle(scheduler, limit = 20000) {
  let frames = 0;
  while (scheduler.pendingCount > 0 && frames < limit) {
    scheduler.step();
    frames += 1;
  }
  return frames;
}

test('start schedules a frame; each frame ticks the engine; the driver goes idle when the engine settles', () => {
  const engine = smallEngine();
  const scheduler = createManualFrameScheduler();
  const driver = createAnimationDriver(engine, scheduler.driverOptions);
  assert.equal(driver.framePending, false);
  engine.reheat(1);
  assert.equal(scheduler.pendingCount, 1, 'reheat wakes the driver without start()');

  scheduler.step();
  assert.equal(engine.tickCount, 1);
  assert.equal(driver.framePending, true);
  const frames = pumpUntilIdle(scheduler) + 1;

  assert.equal(engine.running, false);
  assert.equal(engine.isSettled(), true);
  assert.equal(scheduler.pendingCount, 0, 'no frame is pending once the engine has settled');
  assert.equal(driver.framePending, false);
  assert.equal(driver.frameCount, frames);
  assert.equal(engine.tickCount, frames);
});

test('driving by frames is bit-for-bit the same as manual ticking', () => {
  for (const ticksPerFrame of [1, 3]) {
    const driven = smallEngine();
    const scheduler = createManualFrameScheduler();
    createAnimationDriver(driven, { ...scheduler.driverOptions, ticksPerFrame });
    driven.reheat(1);
    pumpUntilIdle(scheduler);

    const manual = smallEngine();
    manual.reheat(1);
    manual.tick(driven.tickCount);
    assert.equal(driven.tickCount > 100, true);
    assert.deepEqual(driven.snapshot(), manual.snapshot(), `ticksPerFrame ${ticksPerFrame}`);
  }
});

test('ticksPerFrame ticks run each frame, but never past the engine stopping', () => {
  const engine = smallEngine({ runTickLimit: 7 });
  const scheduler = createManualFrameScheduler();
  createAnimationDriver(engine, { ...scheduler.driverOptions, ticksPerFrame: 5 });
  engine.reheat(1);
  scheduler.step();
  assert.equal(engine.tickCount, 5);
  scheduler.step();
  assert.equal(engine.tickCount, 7, 'the run limit stopped the engine in the middle of the frame');
  assert.equal(scheduler.pendingCount, 0);
});

test('start() resumes without changing alpha; stop() cancels the frame and stops the engine', () => {
  const engine = smallEngine();
  engine.tick(20);
  const alpha = engine.alpha;
  const scheduler = createManualFrameScheduler();
  const driver = createAnimationDriver(engine, scheduler.driverOptions);
  driver.start();
  assert.equal(engine.alpha, alpha);
  assert.equal(engine.running, true);
  assert.equal(scheduler.pendingCount, 1);
  driver.start();
  assert.equal(scheduler.pendingCount, 1, 'start() twice does not queue a second frame');

  driver.stop();
  assert.equal(engine.running, false);
  assert.equal(scheduler.pendingCount, 0);
  assert.equal(driver.framePending, false);
  scheduler.step();
  assert.equal(engine.tickCount, 20, 'no further ticks after stop');
});

test('an engine stopped from outside makes the pending frame a no-op', () => {
  const engine = smallEngine();
  const scheduler = createManualFrameScheduler();
  const driver = createAnimationDriver(engine, scheduler.driverOptions);
  engine.reheat(1);
  engine.stop();
  scheduler.step();
  assert.equal(engine.tickCount, 0);
  assert.equal(driver.framePending, false);
});

test('a graph change with reheat wakes an idle driver', () => {
  const engine = smallEngine();
  const scheduler = createManualFrameScheduler();
  createAnimationDriver(engine, scheduler.driverOptions);
  engine.reheat(1);
  pumpUntilIdle(scheduler);
  assert.equal(scheduler.pendingCount, 0);

  engine.setGraph([...engine.nodes, { id: 'd', x: 4, y: -9, radius: 6, constraint: FREE }], [], { reheat: 1 });
  assert.equal(scheduler.pendingCount, 1);
  pumpUntilIdle(scheduler);
  assert.equal(engine.isSettled(), true);
  assert.equal(engine.nodeIds.length, 4);
});

test('dispose detaches the driver and cancels its frame; the engine keeps its state', () => {
  const engine = smallEngine();
  const scheduler = createManualFrameScheduler();
  const driver = createAnimationDriver(engine, scheduler.driverOptions);
  engine.reheat(1);
  scheduler.step();
  driver.dispose();
  assert.equal(scheduler.pendingCount, 0);
  engine.reheat(1);
  assert.equal(scheduler.pendingCount, 0, 'a disposed driver no longer reacts to the engine');
  assert.throws(() => driver.start(), AnimationDriverError);
  driver.dispose();
  assert.equal(engine.tickCount, 1);
});

test('invalid driver configuration is rejected', () => {
  const engine = smallEngine();
  const scheduler = createManualFrameScheduler();
  assert.throws(() => createAnimationDriver({}, scheduler.driverOptions), AnimationDriverError);
  assert.throws(() => createAnimationDriver(engine, { ...scheduler.driverOptions, ticksPerFrame: 0 }), AnimationDriverError);
  assert.throws(() => createAnimationDriver(engine, { requestFrame: scheduler.requestFrame }), /together/);
  assert.throws(() => createAnimationDriver(engine, { ...scheduler.driverOptions, speed: 2 }), /Unknown/);
});

test('without an injected scheduler the host requestAnimationFrame is used, and its absence is an error', () => {
  assert.equal(typeof globalThis.requestAnimationFrame, 'undefined', 'Node has no requestAnimationFrame');
  assert.throws(() => createAnimationDriver(smallEngine()), /No frame scheduler/);

  const queued = [];
  globalThis.requestAnimationFrame = (callback) => queued.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  try {
    const engine = smallEngine();
    createAnimationDriver(engine);
    engine.reheat(1);
    assert.equal(queued.length, 1);
    queued.shift()(16);
    assert.equal(engine.tickCount, 1);
  } finally {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});

test('the numerical engine and its modules import no DOM, timer or rendering code', () => {
  const directory = path.dirname(fileURLToPath(import.meta.url));
  // Production modules only; the synthetic fixtures and test supports legitimately import d3 and assert.
  const modules = [
    'constrainedMotionEngine.js', 'constraintGeometry.js', 'constraintLayers.js', 'layoutCompiler.js',
    'motionDescriptors.js', 'seededRandom.js', 'animationDriver.js',
  ];
  const present = new Set(readdirSync(directory));
  for (const name of modules) assert.ok(present.has(name), `${name} exists`);
  const browserOnly = /\b(document|window|navigator|localStorage|requestAnimationFrame|cancelAnimationFrame|setTimeout|setInterval|requestIdleCallback)\b/;
  for (const name of modules) {
    const source = readFileSync(path.join(directory, name), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const match of code.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)) {
      assert.ok(match[1].startsWith('./'), `${name} imports ${match[1]}`);
      assert.ok(!/visualization|ui\/|renderer|\.\.\//.test(match[1]), `${name} must not import ${match[1]}`);
    }
    if (name === 'animationDriver.js') {
      // The driver may name the host scheduler only through globalThis, inside defaultScheduler.
      assert.ok(!/\b(document|window|setTimeout|setInterval)\b/.test(code), `${name} touches a DOM or timer global`);
    } else {
      assert.ok(!browserOnly.test(code), `${name} touches a browser or timer global`);
    }
  }
});

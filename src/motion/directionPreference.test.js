import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceManyBody } from 'd3';
import { ConstrainedMotionEngine, MotionEngineError } from './constrainedMotionEngine.js';
import { DirectionError } from './solutionSelection.js';

const FREE = { type: 'free' };
const pin = (x, y) => ({ type: 'locked', x, y });
const UP = { x: 0, y: 1 };
const DOWN = { x: 0, y: -1 };

/** A pinned root at the origin and a child on x = 3 held 5 px from it: positions (3, -4) and (3, 4). */
function lineChild(startY, options = {}) {
  const nodes = [
    { id: 'root', x: 0, y: 0, constraint: pin(0, 0) },
    { id: 'child', x: 3, y: startY, radius: 4, constraint: { type: 'axisX', x: 3 } },
  ];
  const forces = [
    { name: 'charge', force: forceManyBody().strength(-20) },
    { name: 'collide', force: forceCollide().radius((node) => node.radius ?? 1) },
  ];
  return new ConstrainedMotionEngine({
    nodes, edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }], nodeOwnership: 'caller', forces, ...options,
  });
}
const childAt = (engine) => [engine.getNode('child').x, engine.getNode('child').y];

test('without a preference an ambiguous hard edge keeps the existing continuity rule', () => {
  assert.deepEqual(childAt(lineChild(-10)), [3, -4]);
  assert.deepEqual(childAt(lineChild(10)), [3, 4]);
  assert.deepEqual(childAt(lineChild(0)), [3, -4], 'an exact tie goes to the first solution in (x, y) order');
  const [edge] = lineChild(10).edgeReport();
  assert.equal(edge.classification, 'ambiguous');
  assert.equal(edge.selection.policy, 'nearest-to-current-position');
  assert.equal(lineChild(10).getDirectionPreference('child'), null);
});

test('an engine-wide preferDirection decides the hard-edge solution wherever the node starts', () => {
  for (const startY of [-10, 0, 10]) {
    const engine = lineChild(startY, { preferDirection: UP });
    assert.deepEqual(childAt(engine), [3, 4], `start ${startY}`);
  }
  assert.deepEqual(childAt(lineChild(10, { preferDirection: DOWN })), [3, -4]);
  const engine = lineChild(-10, { preferDirection: UP });
  const [edge] = engine.edgeReport();
  assert.equal(edge.selection.policy, 'preferred-direction');
  assert.deepEqual(edge.selection.direction, UP);
  assert.deepEqual(edge.selection.candidates.map(({ x, y, alignment }) => [x, y, alignment]), [[3, -4, -4], [3, 4, 4]]);
  assert.match(edge.selection.reason, /furthest along the direction/);
  assert.deepEqual(engine.getDirectionPreference('child'), { x: 0, y: 1, stickToCurrent: false, source: 'engine' });
});

test('a node preference overrides the engine default, can be removed, and applies immediately', () => {
  const engine = lineChild(-10, { preferDirection: UP });
  assert.deepEqual(childAt(engine), [3, 4]);
  engine.setDirectionPreference('child', DOWN);
  assert.deepEqual(childAt(engine), [3, -4], 'the node preference wins over the default');
  assert.equal(engine.getDirectionPreference('child').source, 'node');
  assert.equal(engine.edgeReport()[0].selection.policy, 'preferred-direction');
  assert.ok(engine.edgeReport()[0].lengthResidual < 1e-9);
  engine.setDirectionPreference('child', null);
  assert.equal(engine.getDirectionPreference('child').source, 'engine');
  assert.deepEqual(childAt(engine), [3, 4]);

  const plain = lineChild(-10);
  plain.setDirectionPreference('child', UP);
  assert.deepEqual(childAt(plain), [3, 4]);
  plain.setDirectionPreference('child', null);
  assert.deepEqual(childAt(plain), [3, 4], 'without a preference the node stays on the solution it is on');
  assert.equal(plain.getDirectionPreference('child'), null);
});

test('the chosen solution is stable while forces act, and the edge stays exact', () => {
  const engine = lineChild(-10, { preferDirection: UP });
  engine.reheat(1);
  for (let tick = 0; tick < 200; tick += 1) {
    engine.tick();
    assert.deepEqual(childAt(engine).map((v) => Math.round(v * 1e6) / 1e6), [3, 4], `tick ${tick}`);
  }
  assert.ok(engine.edgeReport()[0].lengthResidual < 1e-9);
  assert.ok(engine.lastResiduals.withinTolerance);
});

test('stickToCurrent keeps the solution a node is on, but the direction still chooses an initial one', () => {
  const sticky = lineChild(-10);
  sticky.setDirectionPreference('child', UP, { stickToCurrent: true });
  assert.deepEqual(childAt(sticky), [3, -4], 'already on a solution: it stays');
  sticky.tick(30);
  assert.deepEqual(childAt(sticky).map(Math.round), [3, -4]);
  assert.match(sticky.edgeReport()[0].selection.reason, /stickToCurrent/);
  assert.equal(sticky.getDirectionPreference('child').stickToCurrent, true);

  const free = lineChild(-10);
  free.setDirectionPreference('child', UP);
  assert.deepEqual(childAt(free), [3, 4], 'without stickToCurrent the direction flips it');
  assert.throws(() => free.setDirectionPreference('child', UP, { stickToCurrent: 'yes' }), TypeError);
});

test('equally preferred hard-edge solutions fall back to continuity, then (x, y) order', () => {
  const east = { x: 1, y: 0 };
  assert.deepEqual(childAt(lineChild(10, { preferDirection: east })), [3, 4], 'continuity');
  assert.deepEqual(childAt(lineChild(-10, { preferDirection: east })), [3, -4]);
  const tie = lineChild(0, { preferDirection: east });
  assert.deepEqual(childAt(tie), [3, -4]);
  assert.equal(tie.edgeReport()[0].selection.tieBreak, 'nearest-to-current-position');
});

test('preferDirection applies to a ring child meeting its parent circle', () => {
  const build = (options) => new ConstrainedMotionEngine({
    nodes: [
      { id: 'root', x: 6, y: 0, constraint: pin(6, 0) },
      { id: 'child', x: 3, y: -4.1, constraint: { type: 'ring', cx: 0, cy: 0, radius: 5 } },
    ],
    edges: [{ id: 'e', parent: 'root', child: 'child', length: 5 }],
    nodeOwnership: 'caller',
    ...options,
  });
  const upward = build({ preferDirection: UP });
  assert.equal(upward.edgeReport()[0].classification, 'ambiguous');
  assert.deepEqual(childAt(upward).map((v) => Math.round(v * 1e9) / 1e9), [3, 4]);
  assert.deepEqual(childAt(build({})).map((v) => Math.round(v * 1e9) / 1e9), [3, -4], 'continuity keeps the nearer one');
  assert.deepEqual(childAt(build({ preferDirection: { x: 1, y: -5 } })).map((v) => Math.round(v * 1e9) / 1e9), [3, -4]);
});

test('preferDirection applies to a node\'s own layered constraints too', () => {
  const nodes = [{ id: 'n', x: 60, y: 10, constraint: { type: 'axisX', x: 60 } }];
  const engine = new ConstrainedMotionEngine({ nodes, nodeOwnership: 'caller' });
  engine.addTemporaryConstraint('n', { type: 'ring', cx: 0, cy: 0, radius: 100 }, 'ring-tool');
  assert.deepEqual([nodes[0].x, nodes[0].y], [60, 80], 'continuity: the nearer solution');
  assert.equal(engine.describeConstraints('n').composition.selection.policy, 'nearest-to-current-position');

  engine.setDirectionPreference('n', DOWN);
  assert.deepEqual([nodes[0].x, nodes[0].y], [60, -80]);
  const { selection } = engine.describeConstraints('n').composition;
  assert.equal(selection.policy, 'preferred-direction');
  assert.deepEqual(selection.direction, DOWN);
  assert.match(selection.reason, /furthest along the direction/);
  assert.deepEqual(engine.getEffectiveDescriptor('n'), pin(60, -80));
  engine.tick(20);
  assert.deepEqual([nodes[0].x, nodes[0].y], [60, -80]);

  engine.setDirectionPreference('n', UP);
  assert.deepEqual([nodes[0].x, nodes[0].y], [60, 80]);
});

test('a direction preference does not disturb locks: a lock selects its own solution', () => {
  const nodes = [{ id: 'n', x: 60, y: 10, constraint: { type: 'axisX', x: 60 } }];
  const engine = new ConstrainedMotionEngine({ nodes, nodeOwnership: 'caller', preferDirection: UP });
  engine.addTemporaryConstraint('n', { type: 'ring', cx: 0, cy: 0, radius: 100 }, 'ring-tool');
  assert.deepEqual([nodes[0].x, nodes[0].y], [60, 80]);
  const lock = engine.lockNode('n', { x: 60, y: -80 });
  assert.equal(lock.status, 'active', 'the lock names one of the two valid solutions');
  assert.deepEqual([nodes[0].x, nodes[0].y], [60, -80]);
});

test('invalid direction vectors are rejected everywhere they can be given', () => {
  const nodes = () => [{ id: 'n', x: 0, y: 0, constraint: FREE }];
  for (const bad of [{ x: 0, y: 0 }, { x: NaN, y: 1 }, { x: Infinity, y: 0 }, 'up', [1, 0], { x: 1 }]) {
    assert.throws(
      () => new ConstrainedMotionEngine({ nodes: nodes(), preferDirection: bad }),
      (error) => error instanceof MotionEngineError && error.code === 'INVALID_ENGINE_CONFIGURATION' && /preferDirection/.test(error.message),
      JSON.stringify(bad),
    );
    const engine = new ConstrainedMotionEngine({ nodes: nodes() });
    assert.throws(() => engine.setDirectionPreference('n', bad), (error) => error instanceof DirectionError && error.code === 'INVALID_DIRECTION');
    assert.equal(engine.getDirectionPreference('n'), null, 'a rejected preference changes nothing');
  }
  const engine = new ConstrainedMotionEngine({ nodes: nodes() });
  assert.throws(() => engine.setDirectionPreference('missing', UP), (error) => error.code === 'UNKNOWN_NODE');
  assert.throws(() => engine.getDirectionPreference('missing'), (error) => error.code === 'UNKNOWN_NODE');
});

test('a preference belongs to its node: it is dropped when the node leaves the graph', () => {
  const engine = lineChild(-10);
  engine.setDirectionPreference('child', UP);
  const root = engine.getNode('root');
  engine.setGraph([root], []);
  const returning = { id: 'child', x: 3, y: -10, radius: 4, constraint: { type: 'axisX', x: 3 } };
  engine.setGraph([root, returning], [{ id: 'e', parent: 'root', child: 'child', length: 5 }]);
  assert.equal(engine.getDirectionPreference('child'), null);
  assert.deepEqual(childAt(engine), [3, -4]);
});

test('identical configurations give identical solutions', () => {
  const run = () => {
    const engine = lineChild(-10, { preferDirection: { x: 1, y: 7 }, seed: 3 });
    engine.setDirectionPreference('child', UP, { stickToCurrent: true });
    engine.reheat(1);
    engine.tick(60);
    return { snapshot: engine.snapshot(), edges: engine.edgeReport() };
  };
  assert.deepEqual(run(), run());
});

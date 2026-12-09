import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeConstraints } from './constraintComposition.js';
import { intersectCircles, intersectLineCircle } from './constraintGeometry.js';
import {
  DirectionError,
  SELECTION_POLICIES,
  selectSolution,
  validateDirection,
} from './solutionSelection.js';
import { LayoutConfigurationError, compileLayout, createAccessorRegistry } from './layoutCompiler.js';

const RING = { type: 'ring', cx: 0, cy: 0, radius: 100 };
const COLUMN = { type: 'axisX', x: 60 };
const source = (id, descriptor, layer = 'base') => ({ id, layer, descriptor });
const TWO = [{ x: 60, y: -80 }, { x: 60, y: 80 }];

test('direction vectors are validated: zero, non-finite and malformed vectors are rejected', () => {
  const unit = validateDirection({ x: 3, y: 4 });
  assert.deepEqual(unit.unit, { x: 0.6, y: 0.8 });
  assert.deepEqual([unit.x, unit.y], [3, 4]);
  assert.ok(Object.isFrozen(unit));
  for (const bad of [
    { x: 0, y: 0 }, { x: -0, y: 0 }, { x: NaN, y: 1 }, { x: 1, y: Infinity }, { x: 1, y: -Infinity }, { x: '1', y: 0 },
    { x: 1 }, {}, null, undefined, [1, 0], 'up', 5, { x: 1n, y: 0 },
  ]) {
    assert.throws(() => validateDirection(bad), (error) => error instanceof DirectionError && error.code === 'INVALID_DIRECTION', String(JSON.stringify(bad, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))));
  }
  assert.throws(() => validateDirection({ x: 0, y: 0 }, 'config.preferDirection'), /config\.preferDirection must not be the zero vector/);
  assert.doesNotThrow(() => validateDirection({ x: 1e-300, y: 0 }), 'a tiny but nonzero vector still has a direction');
  assert.doesNotThrow(() => validateDirection({ x: 1e300, y: 1e300 }));
});

test('without a direction the existing continuity rule is unchanged', () => {
  assert.equal(selectSolution(TWO).policy, SELECTION_POLICIES.FIRST_IN_XY_ORDER);
  assert.deepEqual(selectSolution(TWO).selected, { x: 60, y: -80 });
  const near = selectSolution(TWO, { preferred: { x: 60, y: 30 } });
  assert.equal(near.policy, SELECTION_POLICIES.NEAREST_TO_CURRENT);
  assert.deepEqual(near.selected, { x: 60, y: 80 });
  const tie = selectSolution(TWO, { preferred: { x: 60, y: 0 } });
  assert.deepEqual(tie.selected, { x: 60, y: -80 });
  assert.equal(tie.explanation.tieBreak, SELECTION_POLICIES.FIRST_IN_XY_ORDER);
  assert.throws(() => selectSolution([]), TypeError);
});

test('preferDirection selects the solution furthest along the direction, whatever the current position', () => {
  const up = selectSolution(TWO, { preferDirection: { x: 0, y: 1 }, preferred: { x: 60, y: -79 } });
  assert.deepEqual(up.selected, { x: 60, y: 80 }, 'direction beats continuity');
  assert.equal(up.policy, SELECTION_POLICIES.PREFERRED_DIRECTION);
  assert.equal(up.explanation.tieBreak, null);
  assert.match(up.explanation.reason, /furthest along the direction/);
  assert.deepEqual(up.explanation.candidates.map((c) => c.alignment), [-80, 80]);
  assert.deepEqual(selectSolution(TWO, { preferDirection: { x: 0, y: -1 } }).selected, { x: 60, y: -80 });
  // An oblique direction, and one that ignores the magnitude of the vector.
  const oblique = selectSolution(TWO, { preferDirection: { x: 5, y: 3 } });
  assert.deepEqual(oblique.selected, { x: 60, y: 80 });
  for (const scale of [1e-6, 1, 7, 1e9]) {
    assert.deepEqual(selectSolution(TWO, { preferDirection: { x: 0, y: -scale } }).selected, { x: 60, y: -80 }, `scale ${scale}`);
  }
});

test('equally preferred solutions are broken by continuity and then by (x, y) order, deterministically', () => {
  // Both solutions have x = 60, so a direction along x does not prefer either.
  const along = { x: 1, y: 0 };
  const byContinuity = selectSolution(TWO, { preferDirection: along, preferred: { x: 60, y: 50 } });
  assert.deepEqual(byContinuity.selected, { x: 60, y: 80 });
  assert.equal(byContinuity.explanation.tieBreak, SELECTION_POLICIES.NEAREST_TO_CURRENT);
  assert.match(byContinuity.explanation.reason, /equally aligned/);
  const byOrder = selectSolution(TWO, { preferDirection: along });
  assert.deepEqual(byOrder.selected, { x: 60, y: -80 });
  assert.equal(byOrder.explanation.tieBreak, SELECTION_POLICIES.FIRST_IN_XY_ORDER);
  const exact = selectSolution(TWO, { preferDirection: along, preferred: { x: 60, y: 0 } });
  assert.deepEqual(exact.selected, { x: 60, y: -80 }, 'an exact continuity tie also goes to the first');
  // Rounding noise in the alignment does not decide: the solutions stay tied.
  const noisy = [{ x: 60, y: 80 + 1e-13 }, { x: 60, y: -80 }];
  assert.equal(selectSolution(noisy, { preferDirection: { x: 1, y: 0 }, preferred: { x: 60, y: 79 } }).explanation.tieBreak, 'nearest-to-current-position');
  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual(selectSolution(TWO, { preferDirection: along, preferred: { x: 60, y: 50 } }), byContinuity);
  }
});

test('stickToCurrent keeps a solution the node is already on, and only then', () => {
  const direction = { x: 0, y: 1 };
  const on = selectSolution(TWO, { preferDirection: direction, preferred: { x: 60, y: -80 }, stickToCurrent: true });
  assert.deepEqual(on.selected, { x: 60, y: -80 });
  assert.match(on.explanation.reason, /stickToCurrent/);
  assert.equal(on.explanation.stickToCurrent, true);
  const away = selectSolution(TWO, { preferDirection: direction, preferred: { x: 60, y: 0 }, stickToCurrent: true });
  assert.deepEqual(away.selected, { x: 60, y: 80 }, 'a node not on a solution follows the direction');
  const unset = selectSolution(TWO, { preferDirection: direction, preferred: { x: 60, y: -80 } });
  assert.deepEqual(unset.selected, { x: 60, y: 80 });
});

test('preferDirection works on every supported ambiguous geometry', () => {
  // A line through a circle.
  const lineCircle = intersectLineCircle(COLUMN, 0, 0, 100).points;
  assert.deepEqual(selectSolution(lineCircle, { preferDirection: { x: 0, y: -1 } }).selected, { x: 60, y: -80 });
  // Two circles.
  const circles = intersectCircles(0, 0, 5, 6, 0, 5).points;
  assert.deepEqual(circles, [{ x: 3, y: -4 }, { x: 3, y: 4 }]);
  assert.deepEqual(selectSolution(circles, { preferDirection: { x: 0, y: 1 } }).selected, { x: 3, y: 4 });
  // An oblique line through a ring.
  const oblique = intersectLineCircle({ type: 'line', px: 0, py: 0, dx: 1, dy: 1 }, 0, 0, 10).points;
  const [first, second] = oblique;
  assert.deepEqual(selectSolution(oblique, { preferDirection: { x: 1, y: 1 } }).selected, second);
  assert.deepEqual(selectSolution(oblique, { preferDirection: { x: -1, y: -1 } }).selected, first);
});

test('composeConstraints applies preferDirection and explains the selection', () => {
  const sources = [source('ring', RING), source('column', COLUMN, 'temporary')];
  const result = composeConstraints(sources, { preferDirection: { x: 0, y: 1 }, preferred: { x: 60, y: -70 } });
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.selected, { x: 60, y: 80 });
  assert.equal(result.selection.policy, SELECTION_POLICIES.PREFERRED_DIRECTION);
  assert.deepEqual(result.selection.direction, { x: 0, y: 1 });
  assert.deepEqual(result.selection.preferred, { x: 60, y: -70 });
  assert.deepEqual(result.selection.candidates.map(({ x, y }) => [x, y]), [[60, -80], [60, 80]]);
  assert.deepEqual(result.effective, { type: 'locked', x: 60, y: 80 });

  const down = composeConstraints(sources, { preferDirection: { x: 0, y: -1 } });
  assert.deepEqual(down.selected, { x: 60, y: -80 });
  // Unique and non-ambiguous results are untouched: there is nothing to choose.
  const unique = composeConstraints([source('column', COLUMN), source('row', { type: 'axisY', y: 3 })], { preferDirection: { x: 1, y: 1 } });
  assert.equal(unique.selection, null);
  // A later pin makes the choice for itself.
  const pinned = composeConstraints([...sources, source('pin', { type: 'locked', x: 60, y: -80 }, 'lock')], { preferDirection: { x: 0, y: 1 } });
  assert.deepEqual(pinned.selected, { x: 60, y: -80 });
  assert.throws(() => composeConstraints(sources, { preferDirection: { x: 0, y: 0 } }), DirectionError);
  assert.throws(() => composeConstraints(sources, { preferDirection: { x: NaN, y: 1 } }), DirectionError);
});

// ---- The layout compiler -------------------------------------------------------------------------

const resolved = (value) => ({ status: 'resolved', value, unit: 'Ma', provenance: { source: 'unit-test' } });
const FRAMES = {
  time: { type: 'cartesian', origin: { x: 0, y: 0 }, axes: { x: { unit: 'Ma', pxPerUnit: 2, direction: -1 } } },
  radial: { type: 'polar', center: { x: -20, y: 0 }, radius: { unit: 'Ma', pxPerUnit: 2 } },
};
function compile(overrides = {}) {
  const ages = { root: resolved(10), a: resolved(20), b: resolved(20), c: resolved(30) };
  const graph = {
    nodes: ['root', 'a', 'b', 'c'].map((id) => ({ id, radius: 4 })),
    treeEdges: [{ id: 'root-a', parent: 'root', child: 'a' }, { id: 'a-b', parent: 'a', child: 'b' }, { id: 'root-c', parent: 'root', child: 'c' }],
    auxiliaryEdges: [],
  };
  const config = {
    version: 1,
    frames: FRAMES,
    nodeMappings: [
      { frame: 'time', coordinate: 'x', accessor: 'node.ageMa', mode: 'hard' },
      { frame: 'radial', coordinate: 'radius', accessor: 'node.ageMa', mode: 'hard' },
    ],
    edgeMappings: [],
    unmapped: ['time.y', 'radial.angle'],
    anchor: { node: 'root', x: -20, y: -20 },
    ambiguousIntersection: 'first',
    forces: [],
    ...overrides,
  };
  return compileLayout({ config, graph, accessors: createAccessorRegistry({ 'node.ageMa': (node) => ages[node.id] }), forceFactories: {} });
}
const yOf = (result, id) => result.engineOptions.nodes.find((node) => node.id === id).constraint.y;

test('the layout compiler honors preferDirection and keeps first, last and reject without it', () => {
  // x = -2 * age and a ring of 2 * age about (-20, 0): node a meets at (-40, -sqrt(...)) and (-40, +sqrt(...)).
  const first = compile({ ambiguousIntersection: 'first' });
  const last = compile({ ambiguousIntersection: 'last', anchor: { node: 'root', x: -20, y: 20 } });
  assert.ok(yOf(first, 'a') < 0 && yOf(last, 'a') > 0, 'the existing rules are unchanged');
  assert.equal(compile({ ambiguousIntersection: 'first' }).report.diagnostics.find((d) => d.code === 'AMBIGUOUS_INTERSECTION').selection, undefined);

  const up = compile({ ambiguousIntersection: 'first', preferDirection: { x: 0, y: 1 }, anchor: { node: 'root', x: -20, y: 20 } });
  assert.ok(yOf(up, 'a') > 0, 'the direction wins over "first"');
  const down = compile({ ambiguousIntersection: 'last', preferDirection: { x: 0, y: -1 } });
  assert.ok(yOf(down, 'a') < 0, 'and over "last"');
  const diagnostic = up.report.diagnostics.find((d) => d.code === 'AMBIGUOUS_INTERSECTION' && d.entity.id === 'a');
  assert.equal(diagnostic.selection.policy, 'preferred-direction');
  assert.deepEqual(diagnostic.selection.direction, { x: 0, y: 1 });
  assert.match(diagnostic.message, /preferred direction/);
  assert.deepEqual(yOf(compile({ preferDirection: { x: 0, y: 1 }, anchor: { node: 'root', x: -20, y: 20 } }), 'a'), yOf(up, 'a'), 'deterministic');

  assert.throws(() => compile({ ambiguousIntersection: 'reject', preferDirection: { x: 0, y: 1 } }), (error) => (
    error instanceof LayoutConfigurationError && /two valid positions/.test(error.message)
  ), 'reject still rejects');
});

test('the layout compiler rejects invalid direction vectors', () => {
  for (const bad of [{ x: 0, y: 0 }, { x: NaN, y: 1 }, { x: 1, y: Infinity }, 'up', null, { x: 1 }]) {
    assert.throws(
      () => compile({ preferDirection: bad }),
      (error) => error instanceof LayoutConfigurationError && /config\.preferDirection/.test(error.message),
      JSON.stringify(bad),
    );
  }
});

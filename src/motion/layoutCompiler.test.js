import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forceCollide, forceLink, forceManyBody } from 'd3';
import {
  LayoutConfigurationError,
  compileLayout,
  createAccessorRegistry,
  createLayout,
  validateResolvedValue,
} from './layoutCompiler.js';

const PROVENANCE = { source: 'unit-test' };
const resolved = (value, unit = 'Ma') => ({ status: 'resolved', value, unit, provenance: { ...PROVENANCE } });
const missing = (status = 'unresolved', extra = {}) => ({
  status, value: null, unit: 'Ma', reason: 'test: not available', provenance: { ...PROVENANCE }, ...extra,
});

const FACTORIES = {
  manyBody: (spec) => forceManyBody().strength(spec.strength),
  collide: () => forceCollide().radius((node) => node.radius),
  link: (spec, { links }) => forceLink(links).id((node) => node.id).distance(spec.distance),
};

/** root -> a -> b, root -> c, with per-node and per-edge records supplied by the test. */
function fixture({ ages = {}, elapsed = {} } = {}) {
  const graph = {
    nodes: [{ id: 'root', radius: 4 }, { id: 'a', radius: 4 }, { id: 'b', radius: 4 }, { id: 'c', radius: 4 }],
    treeEdges: [
      { id: 'root-a', parent: 'root', child: 'a' },
      { id: 'a-b', parent: 'a', child: 'b' },
      { id: 'root-c', parent: 'root', child: 'c' },
    ],
    auxiliaryEdges: [{ id: 'b-c', source: 'b', target: 'c' }],
  };
  const nodeAges = { root: resolved(30), a: resolved(20), b: resolved(0), c: resolved(5), ...ages };
  const edgeElapsed = { 'root-a': resolved(10), 'a-b': resolved(20), 'root-c': resolved(25), ...elapsed };
  const accessors = createAccessorRegistry({
    'node.ageMa': (node) => nodeAges[node.id],
    'edge.elapsedMa': (edge) => edgeElapsed[edge.id],
  });
  return { graph, accessors };
}

function baseConfig(overrides = {}) {
  return {
    version: 1,
    frames: { plane: { type: 'cartesian', origin: { x: 0, y: 0 }, axes: {} } },
    nodeMappings: [],
    edgeMappings: [],
    unmapped: ['plane.x', 'plane.y'],
    anchor: { node: 'root', x: 0, y: 0 },
    ambiguousIntersection: 'reject',
    forces: [{ type: 'manyBody', strength: -30 }, { type: 'collide' }],
    ...overrides,
  };
}

const timeFrame = { type: 'cartesian', origin: { x: 0, y: 0 }, axes: { x: { unit: 'Ma', pxPerUnit: 2, direction: -1 } } };

function rectangular(overrides = {}) {
  return baseConfig({
    frames: { time: timeFrame },
    nodeMappings: [{ frame: 'time', coordinate: 'x', accessor: 'node.ageMa', mode: 'hard' }],
    unmapped: ['time.y'],
    anchor: { node: 'root', x: -60, y: 0 },
    ...overrides,
  });
}

function compile(config, data = fixture()) {
  return compileLayout({ config, graph: data.graph, accessors: data.accessors, forceFactories: FACTORIES });
}

function assertRejected(action, pattern) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof LayoutConfigurationError, `${error?.name}: ${error?.message}`);
    assert.match(error.message, pattern);
    return true;
  });
}

test('resolved value records keep their value, unit, status and provenance, and malformed ones are rejected', () => {
  const record = validateResolvedValue({ ...resolved(12.5), provenance: { source: 'x', refs: ['a'] } });
  assert.deepEqual(record, { status: 'resolved', value: 12.5, unit: 'Ma', provenance: { source: 'x', refs: ['a'] } });
  assert.ok(Object.isFrozen(record) && Object.isFrozen(record.provenance));
  assert.deepEqual(validateResolvedValue(missing('conflicting', { candidates: [4, 9] })).candidates, [4, 9]);

  const malformed = [
    12,
    { ...resolved(12), value: NaN },
    { ...resolved(12), value: '12' },
    { status: 'resolved', value: 12, provenance: {} },
    { status: 'resolved', value: 12, unit: 'Ma' },
    { ...resolved(12), reason: 'extra' },
    { ...resolved(12), status: 'estimated' },
    { ...missing(), value: 0 },
    { ...missing(), reason: '' },
    missing('unresolved', { candidates: [1] }),
    missing('conflicting', { candidates: [1, NaN] }),
    { ...resolved(12), confidence: 0.9 },
  ];
  for (const candidate of malformed) {
    assert.throws(() => validateResolvedValue(candidate), LayoutConfigurationError, JSON.stringify(candidate));
  }
});

test('accessors are named functions that must return resolved value records', () => {
  assertRejected(() => createAccessorRegistry({ age: () => resolved(1) }), /must look like/);
  assertRejected(() => createAccessorRegistry({ 'node.age': 'node.data.age' }), /must be a function/);
  const registry = createAccessorRegistry({ 'node.raw': () => 7 });
  assertRejected(() => registry.resolve('node.raw', { id: 'a' }, {}), /must be an object/);
  assertRejected(() => registry.resolve('node.unknown', { id: 'a' }, {}), /No accessor/);
});

test('a hard X mapping places each node on its age line and keeps every provenance record', () => {
  const { engineOptions, report } = compile(rectangular());
  const constraintOf = (id) => engineOptions.nodes.find((node) => node.id === id).constraint;
  assert.deepEqual(constraintOf('a'), { type: 'axisX', x: -40 });
  assert.deepEqual(constraintOf('b'), { type: 'axisX', x: 0 });
  assert.deepEqual(constraintOf('c'), { type: 'axisX', x: -10 });
  // The anchor lies on the root's age line, so the two are redundant and both accepted.
  assert.deepEqual(constraintOf('root'), { type: 'locked', x: -60, y: 0 });
  assert.deepEqual(report.nodes.root.combinations, [{ sources: 'time.x + anchor', status: 'redundant' }]);
  assert.ok(report.diagnostics.some((item) => item.code === 'REDUNDANT_CONSTRAINT' && item.entity.id === 'root'));
  assert.deepEqual(report.nodes.a.sources[0].record, resolved(20));
  assert.deepEqual(report.summary.mappedNodeCounts, { 'time.x': 4 });
});

test('missing, conflicting and ineligible values leave the coordinate free with a diagnostic', () => {
  const data = fixture({
    ages: {
      a: missing('unresolved'),
      b: missing('conflicting', { candidates: [1, 3] }),
      c: missing('ineligible'),
    },
  });
  const { engineOptions, report } = compile(rectangular(), data);
  for (const id of ['a', 'b', 'c']) {
    assert.deepEqual(engineOptions.nodes.find((node) => node.id === id).constraint, { type: 'free' });
    const diagnostic = report.diagnostics.find((item) => item.entity.id === id);
    assert.equal(diagnostic.code, 'UNRESOLVED_VALUE');
    assert.equal(diagnostic.severity, 'warning');
    assert.equal(diagnostic.record.status, data.accessors.resolve('node.ageMa', { id }, {}).status);
  }
  // Conflicting candidates are kept for inspection, never averaged into a position.
  assert.deepEqual(report.diagnostics.find((item) => item.entity.id === 'b').record.candidates, [1, 3]);
  assert.equal(engineOptions.nodes.length, 4, 'no node is dropped');
});

test('a value in the wrong unit is not mapped', () => {
  const { engineOptions, report } = compile(rectangular(), fixture({ ages: { a: resolved(20000, 'ka') } }));
  assert.deepEqual(engineOptions.nodes.find((node) => node.id === 'a').constraint, { type: 'free' });
  assert.equal(report.diagnostics.find((item) => item.entity.id === 'a').code, 'UNIT_MISMATCH');
});

test('a radius mapping produces rings, and a zero radius at the anchored centre is redundant', () => {
  const config = baseConfig({
    frames: { radial: { type: 'polar', center: { x: 0, y: 0 }, radius: { unit: 'Ma', pxPerUnit: 2 } } },
    nodeMappings: [{ frame: 'radial', coordinate: 'radius', accessor: 'node.ageMa', mode: 'hard' }],
    unmapped: ['radial.angle'],
  });
  const data = fixture({ ages: { root: resolved(0), b: resolved(-3) } });
  const { engineOptions, report } = compile(config, data);
  const constraintOf = (id) => engineOptions.nodes.find((node) => node.id === id).constraint;
  assert.deepEqual(constraintOf('a'), { type: 'ring', cx: 0, cy: 0, radius: 40 });
  assert.deepEqual(constraintOf('root'), { type: 'locked', x: 0, y: 0 });
  assert.equal(report.nodes.root.combinations[0].status, 'redundant');
  assert.deepEqual(constraintOf('b'), { type: 'free' });
  assert.equal(report.diagnostics.find((item) => item.entity.id === 'b').code, 'NEGATIVE_RADIUS');
});

test('an anchor off the mapped geometry is rejected with both sources named', () => {
  assertRejected(() => compile(rectangular({ anchor: { node: 'root', x: -59, y: 0 } })), /Node "root": time\.x \+ anchor cannot all hold/);
});

test('two mappings that meet at one point, at two points, or nowhere are handled explicitly', () => {
  const twoAxes = rectangular({
    frames: { time: { ...timeFrame, axes: { ...timeFrame.axes, y: { unit: 'Ma', pxPerUnit: 1, direction: 1 } } } },
    nodeMappings: [
      { frame: 'time', coordinate: 'x', accessor: 'node.ageMa', mode: 'hard' },
      { frame: 'time', coordinate: 'y', accessor: 'node.ageMa', mode: 'hard' },
    ],
    unmapped: [],
    anchor: { node: 'root', x: -60, y: 30 },
  });
  const independent = compile(twoAxes);
  assert.deepEqual(independent.engineOptions.nodes.find((node) => node.id === 'a').constraint, { type: 'locked', x: -40, y: 20 });
  assert.equal(independent.report.nodes.a.combinations[0].status, 'independent');

  // X = -2 * age and radius = 2 * age about (-20, 0). The root (age 10) gets x = -20 and a 20 px ring,
  // meeting at (-20, -20) and (-20, 20); the anchor names whichever the rule selects.
  // Node a (age 20) gets x = -40 and a 40 px ring: two positions as well.
  const crossing = (rule) => baseConfig({
    frames: { time: timeFrame, radial: { type: 'polar', center: { x: -20, y: 0 }, radius: { unit: 'Ma', pxPerUnit: 2 } } },
    nodeMappings: [
      { frame: 'time', coordinate: 'x', accessor: 'node.ageMa', mode: 'hard' },
      { frame: 'radial', coordinate: 'radius', accessor: 'node.ageMa', mode: 'hard' },
    ],
    unmapped: ['time.y', 'radial.angle'],
    anchor: { node: 'root', x: -20, y: rule === 'last' ? 20 : -20 },
    ambiguousIntersection: rule,
  });
  const data = fixture({ ages: { root: resolved(10), b: resolved(20), c: resolved(30) } });
  assertRejected(() => compile(crossing('reject'), data), /two valid positions/);
  const first = compile(crossing('first'), data);
  const last = compile(crossing('last'), data);
  const yOf = (result) => result.engineOptions.nodes.find((node) => node.id === 'a').constraint.y;
  assert.ok(yOf(first) < 0 && yOf(last) > 0);
  assert.equal(first.engineOptions.nodes.find((node) => node.id === 'a').constraint.x, -40);
  const ambiguity = first.report.diagnostics.find((item) => item.code === 'AMBIGUOUS_INTERSECTION' && item.entity.id === 'a');
  assert.equal(ambiguity.solutions.length, 2);
  assert.equal(ambiguity.rule, 'first');
  assert.equal(first.report.nodes.root.combinations[1].status, 'redundant', 'the anchor confirms the selected root position');

  // Age 5 gives x = -10 and a 10 px ring about (-20, 0): the line touches the ring once.
  const tangent = compile(crossing('first'), fixture({ ages: { root: resolved(10), a: resolved(20), b: resolved(5), c: resolved(30) } }));
  assert.ok(tangent.report.diagnostics.some((item) => item.code === 'TANGENT_INTERSECTION' && item.entity.id === 'b'));

  // Age 0 maps to x = 0 and to the ring centre point (-20, 0): no common position.
  assertRejected(() => compile(crossing('first'), fixture({ ages: { root: resolved(10), a: resolved(20), b: resolved(0), c: resolved(30) } })),
    /Node "b": time\.x \+ radial\.radius cannot all hold/);
});

test('edge lengths compile to hard edges; unresolved or non-positive ones stay soft with a diagnostic', () => {
  const config = baseConfig({
    edgeMappings: [{ property: 'length', accessor: 'edge.elapsedMa', unit: 'Ma', pxPerUnit: 3, mode: 'hard' }],
  });
  const { engineOptions, report } = compile(config, fixture({ elapsed: { 'a-b': missing(), 'root-c': resolved(0) } }));
  assert.deepEqual(engineOptions.edges, [{ id: 'root-a', parent: 'root', child: 'a', length: 30 }]);
  assert.equal(report.edges['a-b'].hard, false);
  assert.equal(report.diagnostics.find((item) => item.entity.id === 'a-b').code, 'UNRESOLVED_VALUE');
  assert.equal(report.diagnostics.find((item) => item.entity.id === 'root-c').code, 'NON_POSITIVE_LENGTH');
  assert.equal(report.summary.treeEdgeCount, 3);
  assert.equal(report.summary.hardEdgeCount, 1);
});

test('edge-only soft links leave hard edges out when asked', () => {
  const seen = [];
  const factories = { ...FACTORIES, link: (spec, { links }) => { seen.push(links.map((link) => link.id)); return FACTORIES.link(spec, { links }); } };
  const data = fixture();
  compileLayout({
    config: baseConfig({
      edgeMappings: [{ property: 'length', accessor: 'edge.elapsedMa', unit: 'Ma', pxPerUnit: 3, mode: 'hard' }],
      forces: [
        { type: 'link', name: 'all', distance: 30, edgeSets: ['tree', 'auxiliary'] },
        { type: 'link', name: 'soft-only', distance: 30, edgeSets: ['treeWithoutHardLength', 'auxiliary'] },
      ],
    }),
    graph: data.graph,
    accessors: createAccessorRegistry({
      'node.ageMa': () => resolved(1),
      'edge.elapsedMa': (edge) => (edge.id === 'a-b' ? missing() : resolved(10)),
    }),
    forceFactories: factories,
  });
  assert.deepEqual(seen, [['root-a', 'a-b', 'root-c', 'b-c'], ['a-b', 'b-c']]);
});

test('edge geometry is checked against locked parents and impossible combinations are rejected', () => {
  // Root locked at (-60, 0); child a on x = -40 must be 25 px away: two positions, (−40, ±15).
  const config = (rule, pxPerUnit = 2.5) => rectangular({
    edgeMappings: [{ property: 'length', accessor: 'edge.elapsedMa', unit: 'Ma', pxPerUnit, mode: 'hard' }],
    ambiguousIntersection: rule,
  });
  assertRejected(() => compile(config('reject')), /Edge "root-a" has two valid positions/);
  const chosen = compile(config('last'));
  assert.deepEqual(chosen.engineOptions.nodes.find((node) => node.id === 'a'), { id: 'a', constraint: { type: 'axisX', x: -40 }, x: -40, y: 15, radius: 4 });
  assert.ok(chosen.report.diagnostics.some((item) => item.code === 'RUNTIME_EDGE_INTERSECTION' && item.entity.id === 'a-b'));

  const { engine } = createLayout({ config: config('last'), graph: fixture().graph, accessors: fixture().accessors, forceFactories: FACTORIES });
  assert.equal(engine.getNodeState('a').y, 15);
  assert.equal(engine.edgeReport().find((edge) => edge.id === 'root-a').classification, 'ambiguous');

  // 10 Ma at 1.5 px/Ma is 15 px, shorter than the 20 px gap between x = -60 and x = -40.
  assertRejected(() => compile(config('first', 1.5)), /Edge "root-a": node "a" has no position on its axisX constraint/);
});

test('invalid configurations are rejected with explanations', () => {
  const cases = [
    [{ ...baseConfig(), version: 2 }, /version must be 1/],
    [{ ...baseConfig(), extra: true }, /unsupported field "extra"/],
    [(() => { const config = baseConfig(); delete config.anchor; return config; })(), /requires the field "anchor"/],
    [baseConfig({ unmapped: ['plane.x'] }), /"plane\.y" is neither mapped nor listed/],
    [rectangular({ unmapped: ['time.y', 'time.x'] }), /"time\.x" is listed as unmapped but is also mapped/],
    [baseConfig({ unmapped: ['plane.x', 'plane.y', 'plane.z'] }), /is not a coordinate of a declared frame/],
    [rectangular({ nodeMappings: [{ frame: 'time', coordinate: 'x', accessor: 'node.ageMa', mode: 'soft' }] }), /soft mappings are not part of Phase 1/],
    [rectangular({ nodeMappings: [{ frame: 'clock', coordinate: 'x', accessor: 'node.ageMa', mode: 'hard' }] }), /unknown frame/],
    [rectangular({ nodeMappings: [{ frame: 'time', coordinate: 'x', accessor: 'node.depth', mode: 'hard' }] }), /not a registered node accessor/],
    [rectangular({ nodeMappings: [{ frame: 'time', coordinate: 'x', accessor: 'edge.elapsedMa', mode: 'hard' }] }), /not a registered node accessor/],
    [rectangular({ nodeMappings: [{ frame: 'time', coordinate: 'y', accessor: 'node.ageMa', mode: 'hard' }], unmapped: ['time.x'] }), /defines no "y" axis scale/],
    [baseConfig({
      frames: { radial: { type: 'polar', center: { x: 0, y: 0 }, radius: { unit: 'Ma', pxPerUnit: 1 } } },
      nodeMappings: [{ frame: 'radial', coordinate: 'angle', accessor: 'node.ageMa', mode: 'hard' }],
      unmapped: ['radial.radius'],
    }), /"angle" coordinate is not supported in Phase 1/],
    [baseConfig({ frames: { plane: { type: 'skewed', origin: { x: 0, y: 0 } } } }), /must be "cartesian" or "polar"/],
    [baseConfig({ frames: { time: { ...timeFrame, axes: { x: { unit: 'Ma', pxPerUnit: 0, direction: -1 } } } }, unmapped: ['time.x', 'time.y'] }), /greater than zero/],
    [baseConfig({ frames: { time: { ...timeFrame, axes: { x: { unit: 'Ma', pxPerUnit: 1, direction: 0 } } } }, unmapped: ['time.x', 'time.y'] }), /direction must be 1 or -1/],
    [baseConfig({ edgeMappings: [
      { property: 'length', accessor: 'edge.elapsedMa', unit: 'Ma', pxPerUnit: 1, mode: 'hard' },
      { property: 'length', accessor: 'edge.elapsedMa', unit: 'Ma', pxPerUnit: 2, mode: 'hard' },
    ] }), /at most one length mapping/],
    [baseConfig({ edgeMappings: [{ property: 'direction', accessor: 'edge.elapsedMa', unit: 'Ma', pxPerUnit: 1, mode: 'hard' }] }), /property must be "length"/],
    [baseConfig({ anchor: { node: 'a', x: 0, y: 0 } }), /must be the tree root "root"/],
    [baseConfig({ ambiguousIntersection: 'nearest' }), /ambiguousIntersection must be one of/],
    [baseConfig({ forces: [{ type: 'gravity' }] }), /no registered force factory/],
    [baseConfig({ forces: [{ type: 'link', distance: 30, edgeSets: ['tree', 'treeWithoutHardLength'] }] }), /not both/],
    [baseConfig({ engine: { nodes: [] } }), /must not set "nodes"/],
  ];
  for (const [config, pattern] of cases) assertRejected(() => compile(config), pattern);

  assertRejected(() => compile(baseConfig(), { ...fixture(), graph: { ...fixture().graph, treeEdges: fixture().graph.treeEdges.slice(1) } }),
    /exactly one root/);
  const twoParents = fixture();
  twoParents.graph.treeEdges.push({ id: 'c-b', parent: 'c', child: 'b' });
  assertRejected(() => compile(baseConfig(), twoParents), /more than one tree parent/);
  assert.throws(() => createLayout({
    config: baseConfig({ engine: { settleSpeed: 0.001 } }),
    graph: fixture().graph,
    accessors: fixture().accessors,
    forceFactories: FACTORIES,
  }), /Unknown engine option/);
});

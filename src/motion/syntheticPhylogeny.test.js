import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAccessorRegistry } from './layoutCompiler.js';
import {
  SYNTHETIC_PX_PER_MA,
  SYNTHETIC_ROOT_AGE_MA,
  createSyntheticAccessorDefinitions,
  createSyntheticLayoutConfigs,
  createSyntheticPhylogeny,
} from './syntheticPhylogeny.js';

test('the synthetic phylogeny is a single tree of about 200 nodes with uneven clades and ages', () => {
  const { graph, rootId, trueAges } = createSyntheticPhylogeny();
  assert.ok(graph.nodes.length >= 180 && graph.nodes.length <= 220, `${graph.nodes.length} nodes`);
  assert.equal(graph.treeEdges.length, graph.nodes.length - 1);
  assert.equal(rootId, 'n000');

  const children = new Map(graph.nodes.map((node) => [node.id, []]));
  for (const edge of graph.treeEdges) children.get(edge.parent).push(edge.child);
  const leafCount = (id) => (children.get(id).length === 0 ? 1 : children.get(id).reduce((sum, child) => sum + leafCount(child), 0));
  assert.equal(leafCount(rootId), 100);
  const cladeSizes = children.get(rootId).map(leafCount);
  assert.ok(Math.max(...cladeSizes) >= 3 * Math.min(...cladeSizes), `root clades ${cladeSizes}`);
  assert.ok([...children.values()].some((list) => list.length === 3), 'some three-way splits');

  const depth = (id) => (children.get(id).length === 0 ? 0 : 1 + Math.max(...children.get(id).map(depth)));
  assert.ok(depth(rootId) >= 10, 'deep, comb-like clades exist');

  const leaves = graph.nodes.filter((node) => children.get(node.id).length === 0);
  const extinct = leaves.filter((node) => trueAges.get(node.id) > 0);
  assert.ok(extinct.length > 0 && extinct.length < leaves.length / 2);
  const internalNodes = graph.nodes.filter((node) => children.get(node.id).length > 0);
  const internalAges = new Set(internalNodes.map((node) => trueAges.get(node.id)));
  assert.ok(internalAges.size >= 0.8 * internalNodes.length, 'internal ages are spread, not on a few levels');
  assert.equal(trueAges.get(rootId), SYNTHETIC_ROOT_AGE_MA);
  for (const edge of graph.treeEdges) assert.ok(trueAges.get(edge.parent) - trueAges.get(edge.child) >= 3 - 1e-9);
});

test('the synthetic records keep absolute ages, elapsed durations and missing values distinct', () => {
  const phylogeny = createSyntheticPhylogeny();
  const ages = [...phylogeny.ageRecords.values()];
  const durations = [...phylogeny.elapsedRecords.values()];
  const count = (records, status) => records.filter((record) => record.status === status).length;
  assert.deepEqual([count(ages, 'unresolved'), count(ages, 'conflicting'), count(ages, 'ineligible')], [3, 1, 1]);
  assert.equal(count(durations, 'unresolved'), 3);
  assert.ok(ages.filter((record) => record.status === 'resolved').every((record) => record.provenance.quantity === 'absolute node age'));
  assert.ok(durations.filter((record) => record.status === 'resolved').every((record) => record.provenance.quantity === 'elapsed branch duration'));
  assert.ok([...ages, ...durations].every((record) => record.provenance.source === 'synthetic-phase1'));
  const resolvedDurations = durations.filter((record) => record.status === 'resolved').map((record) => record.value);
  assert.ok(Math.min(...resolvedDurations) >= 3 && Math.max(...resolvedDurations) > 50);
  const conflicting = ages.find((record) => record.status === 'conflicting');
  assert.equal(conflicting.candidates.length, 2);
  assert.equal(conflicting.value, null);
});

test('time since root is derived from two age records and is unresolved when either is', () => {
  const phylogeny = createSyntheticPhylogeny();
  const accessors = createAccessorRegistry(createSyntheticAccessorDefinitions(phylogeny));
  const leaf = phylogeny.graph.nodes.find((node) => phylogeny.ageRecords.get(node.id).status === 'resolved' && phylogeny.trueAges.get(node.id) === 0);
  const derived = accessors.resolve('node.timeSinceRootMa', leaf, {});
  assert.equal(derived.value, SYNTHETIC_ROOT_AGE_MA);
  assert.deepEqual(derived.provenance.derivedFrom, [`node.ageMa:${phylogeny.rootId}`, `node.ageMa:${leaf.id}`]);

  const missing = phylogeny.graph.nodes.find((node) => phylogeny.ageRecords.get(node.id).status === 'unresolved');
  const blocked = accessors.resolve('node.timeSinceRootMa', missing, {});
  assert.equal(blocked.status, 'unresolved');
  assert.equal(blocked.value, null);
});

test('generation is deterministic', () => {
  const first = createSyntheticPhylogeny();
  const second = createSyntheticPhylogeny();
  assert.deepEqual(first.graph, second.graph);
  assert.deepEqual([...first.ageRecords], [...second.ageRecords]);
  assert.deepEqual([...first.elapsedRecords], [...second.elapsedRecords]);
});

test('the four layouts are plain configuration documents that share every force', () => {
  const configs = createSyntheticLayoutConfigs('n000');
  assert.deepEqual(Object.keys(configs), ['forceDirected', 'rectangularTime', 'radialTime', 'temporalEdgeLength']);
  for (const config of Object.values(configs)) {
    assert.deepEqual(JSON.parse(JSON.stringify(config)), config, `${config.name} is plain data`);
    assert.deepEqual(config.forces, configs.forceDirected.forces);
    assert.equal(config.anchor.node, 'n000');
  }
  assert.deepEqual(configs.rectangularTime.frames.time.axes.x, { unit: 'Ma', pxPerUnit: SYNTHETIC_PX_PER_MA, direction: -1 });
  assert.equal(configs.radialTime.frames.radial.radius.pxPerUnit, SYNTHETIC_PX_PER_MA);
  assert.equal(configs.temporalEdgeLength.edgeMappings[0].pxPerUnit, SYNTHETIC_PX_PER_MA);
  assert.equal(configs.rectangularTime.nodeMappings[0].accessor, 'node.ageMa');
  assert.equal(configs.radialTime.nodeMappings[0].accessor, 'node.timeSinceRootMa');
  assert.equal(configs.temporalEdgeLength.edgeMappings[0].accessor, 'edge.elapsedMa');
});

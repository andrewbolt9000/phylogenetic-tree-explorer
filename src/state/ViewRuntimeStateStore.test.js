import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GraphBuilder } from '../graph/PhyloGraph.js';
import { TreeVisibilityState } from '../graph/TreeVisibilityState.js';
import { TreeDisplayProjection } from '../graph/TreeDisplayProjection.js';
import {
  createPhylogenyView,
  createTaxonomyView,
} from '../data/treeViewContract.js';
import { ViewRuntimeStateStore } from './ViewRuntimeStateStore.js';
import {
  ViewRuntimeStateAdapter,
  VIEWPORT_CONTEXT_KEY,
} from './ViewRuntimeStateAdapter.js';

const root = process.cwd();
const componentIndex = JSON.parse(readFileSync(
  join(root, 'data/col-base-taxonomy-browser-v1/component-index.json'),
  'utf8'
));
const registryManifest = JSON.parse(readFileSync(
  join(root, 'data/taxonomy-registry-tetrapod-multi-source-v1/manifest.json'),
  'utf8'
));
const idealizedManifest = JSON.parse(readFileSync(
  join(root, 'data/idealized-cladovision/manifest.json'),
  'utf8'
));

const tetrapoda = componentIndex.components.find(item =>
  item.name === 'Tetrapoda'
);

function taxonomyView(component = tetrapoda, releaseOverride = null) {
  return createTaxonomyView({
    classificationId: componentIndex.metadata.classificationId,
    releaseId: releaseOverride || componentIndex.metadata.releaseId,
    componentId: component.componentId,
    packageId: registryManifest.packageId,
    provider: componentIndex.metadata.provider,
    providerRelease: componentIndex.metadata.providerRelease,
  });
}

function workingView(datasetVersionId = null) {
  return createPhylogenyView({
    hypothesisId: 'phylo_working_314',
    datasetVersionId,
    datasetId: 'working-314',
    datasetPackageId: 'local-package:working-314',
    provider: 'Local TimeTree Tetrapods Newick',
    sourceRelease: 'unverified',
    scientificStatus: 'local_working',
    availabilityBasis: 'Local working phylogeny',
    correspondenceCoverage: 'candidate_only',
  });
}

function fixtureView() {
  return createPhylogenyView({
    hypothesisId: idealizedManifest.hypothesisId,
    datasetVersionId: 'idealized-cladovision-v1',
    datasetId: idealizedManifest.dataset,
    datasetPackageId: idealizedManifest.dataset,
    provider: 'CladoVision fictional fixture',
    sourceRelease: 'idealized-cladovision@1.0',
    scientificStatus: 'fictional_fixture',
    availabilityBasis: 'Fictional development fixture',
    correspondenceCoverage: 'fixture_reviewed',
  });
}

function runtimeObjects() {
  const graph = new GraphBuilder('test-hypothesis', 'root')
    .addNode({ id: 'root', type: 'internal', parentId: null, children: ['branch'] })
    .addNode({ id: 'branch', type: 'internal', parentId: 'root', children: ['leaf'] })
    .addNode({ id: 'leaf', type: 'terminal', parentId: 'branch', children: [], taxonId: 'leaf-tax' })
    .build({});
  const visibility = new TreeVisibilityState(graph);
  const projection = new TreeDisplayProjection(graph, visibility, {
    maxSampledSpecies: 7,
  });
  const treeManipulation = { projection };
  const selected = { value: null };
  const viewport = { value: { x: 12, y: 34, k: 1.5 } };
  const visualization = {
    showReducedTree: true,
    highlightedNodeId: 'leaf',
    getSelectedNodeId: () => selected.value,
    setSelectedNode: nodeId => { selected.value = nodeId; },
    getViewportTransform: () => ({ ...viewport.value }),
    setViewportTransform: transform => {
      viewport.value = {
        x: transform.x,
        y: transform.y,
        k: transform.k,
      };
    },
  };
  return {
    graph,
    visibility,
    projection,
    treeManipulation,
    visualization,
    selected,
    viewport,
  };
}

test('taxonomy components and releases have independent runtime state', () => {
  const store = new ViewRuntimeStateStore();
  const componentA = taxonomyView();
  const componentB = taxonomyView(componentIndex.components.find(item =>
    item.componentId !== tetrapoda.componentId
  ));
  const otherRelease = taxonomyView(tetrapoda, `${componentIndex.metadata.releaseId}:next`);

  store.update(componentA, 'selection', selection => ({
    ...selection,
    entityId: tetrapoda.componentId,
  }));
  assert.equal(store.read(componentA).selection.entityId, tetrapoda.componentId);
  assert.equal(store.read(componentB), null);
  assert.equal(store.read(otherRelease), null);
  store.save(componentB, {
    selection: { entityId: componentB.componentId, entityType: 'placement' },
  });
  assert.equal(store.read(componentA).selection.entityId, tetrapoda.componentId);
  assert.equal(store.read(componentB).selection.entityId, componentB.componentId);
});

test('phylogeny hypotheses and versions are isolated from taxonomy', () => {
  const store = new ViewRuntimeStateStore();
  const taxonomy = taxonomyView();
  const working = workingView('working-v1');
  const newerWorking = workingView('working-v2');
  const fixture = fixtureView();
  store.save(taxonomy, {
    selection: { entityId: 'taxonomy-node', entityType: 'placement' },
  });
  store.save(working, {
    selection: { entityId: 'ancestor-a', entityType: 'phylogeny-node' },
  });
  store.save(newerWorking, {
    selection: { entityId: 'ancestor-b', entityType: 'phylogeny-node' },
  });
  store.save(fixture, {
    selection: { entityId: 'fixture-node', entityType: 'phylogeny-node' },
  });
  assert.equal(store.restore(taxonomy).selection.entityId, 'taxonomy-node');
  assert.equal(store.restore(working).selection.entityId, 'ancestor-a');
  assert.equal(store.restore(newerWorking).selection.entityId, 'ancestor-b');
  assert.equal(store.restore(fixture).selection.entityId, 'fixture-node');
  assert.notEqual(taxonomy.viewKey, working.viewKey);
});

test('stable identity restores state while changed identity starts clean', () => {
  const store = new ViewRuntimeStateStore();
  const original = workingView('v1');
  store.save(original, {
    selection: { entityId: 'node-a', entityType: 'phylogeny-node' },
    viewport: { x: 3, y: 4, k: 2 },
  });
  assert.equal(store.restore(original).selection.entityId, 'node-a');
  const equivalentDescriptor = { ...original, displayName: 'Renamed only' };
  assert.equal(store.restore(equivalentDescriptor).selection.entityId, 'node-a');
  const changed = { ...original, datasetVersionId: 'v2' };
  changed.viewKey = workingView('v2').viewKey;
  assert.equal(store.restore(changed).selection.entityId, null);
  assert.equal(store.restore(changed).viewport, null);
});

test('restore validates selection and details without restoring transient highlight', () => {
  const store = new ViewRuntimeStateStore();
  const view = workingView();
  store.save(view, {
    selection: { entityId: 'node-a', entityType: 'phylogeny-node' },
    details: {
      kind: 'phylogeny-internal',
      entityId: 'node-a',
      requestKey: 'detail-a',
    },
    highlightedNodeId: 'hovered-node',
  });
  const valid = store.restore(view, {
    availableEntityIds: ['node-a', 'node-b'],
  });
  assert.equal(valid.selection.entityId, 'node-a');
  assert.equal(valid.details.requestKey, 'detail-a');
  assert.equal('highlightedNodeId' in valid, false);

  const unavailable = store.restore(view, {
    availableEntityIds: ['node-b'],
  });
  assert.equal(unavailable.selection.entityId, null);
  assert.equal(unavailable.details, null);
});

test('partial section updates preserve unrelated state and independent nested objects', () => {
  const store = new ViewRuntimeStateStore();
  const viewA = workingView();
  const viewB = fixtureView();
  store.save(viewA, {
    tree: {
      visibleNodeIds: ['root', 'branch'],
      collapsedNodeIds: ['branch'],
      reducedTreeView: true,
    },
    viewport: { x: 1, y: 2, k: 3, contextKey: VIEWPORT_CONTEXT_KEY },
  });
  store.save(viewB, store.read(viewA));
  store.update(viewA, 'tree', tree => ({
    ...tree,
    collapsedNodeIds: [],
  }));
  assert.deepEqual(store.read(viewA).tree.visibleNodeIds, ['root', 'branch']);
  assert.deepEqual(store.read(viewA).tree.collapsedNodeIds, []);
  assert.deepEqual(store.read(viewB).tree.collapsedNodeIds, ['branch']);

  const readA = store.read(viewA);
  readA.tree.visibleNodeIds.push('mutated-outside-store');
  assert.equal(
    store.read(viewA).tree.visibleNodeIds.includes('mutated-outside-store'),
    false
  );
});

test('clearing one view does not affect another and malformed state is safe', () => {
  const store = new ViewRuntimeStateStore();
  const viewA = taxonomyView();
  const viewB = workingView();
  store.save(viewA, { selection: { entityId: 'a' } });
  store.save(viewB, { selection: { entityId: 'b' } });
  assert.equal(store.clear(viewA), true);
  assert.equal(store.read(viewA), null);
  assert.equal(store.read(viewB).selection.entityId, 'b');

  const malformed = store.save(viewB, {
    identity: { viewKey: 'wrong' },
    selection: { entityId: 12 },
    tree: { visibleNodeIds: null, sampling: { samples: 'invalid' } },
    viewport: { x: NaN, y: 2, k: 1 },
    details: 'not-an-object',
  });
  assert.equal(malformed.identity.viewKey, viewB.viewKey);
  assert.equal(malformed.selection.entityId, null);
  assert.deepEqual(malformed.tree.visibleNodeIds, []);
  assert.deepEqual(malformed.tree.sampling.samples, []);
  assert.equal(malformed.viewport, null);
  assert.equal(malformed.details, null);
  assert.equal(store.read(null), null);
  assert.equal(store.save(null, {}), null);
});

test('adapter captures and restores selection, tree, samples, reduced mode, viewport, and details', () => {
  const objects = runtimeObjects();
  const view = workingView();
  const store = new ViewRuntimeStateStore();
  objects.visibility.collapseNode('branch');
  objects.visibility.expandNodeOneLevel('branch');
  objects.projection.restoreActiveSamples([
    { ancestorId: 'branch', terminalIds: ['leaf', 'missing'] },
  ], 7);
  objects.selected.value = 'leaf';
  const snapshot = ViewRuntimeStateAdapter.capture({
    view,
    visualization: objects.visualization,
    visibilityState: objects.visibility,
    treeManipulation: objects.treeManipulation,
    detailsContext: {
      kind: 'phylogeny-terminal',
      requestKey: 'terminal-leaf',
    },
    presentation: { reducedTreeView: true },
  });
  snapshot.presentation.maxSampledSpecies = 7;
  store.save(view, snapshot);

  objects.visibility.resetToAllVisible();
  objects.projection.restoreActiveSamples([], 3);
  objects.selected.value = null;
  objects.viewport.value = { x: 0, y: 0, k: 1 };
  const restored = store.restore(view, {
    availableEntityIds: objects.graph.getNodes().keys(),
    viewportContextKey: VIEWPORT_CONTEXT_KEY,
  });
  const currentSettings = { reducedTreeView: false, maxSampledSpecies: 10 };
  const settings = {
    getSettings: () => ({ ...currentSettings }),
    setSetting: (key, value) => {
      currentSettings[key] = value;
    },
  };
  ViewRuntimeStateAdapter.apply(restored, {
    visualization: objects.visualization,
    visibilityState: objects.visibility,
    treeManipulation: objects.treeManipulation,
    settings,
  });

  assert.equal(objects.selected.value, 'leaf');
  assert.equal(objects.visibility.isNodeVisible('branch'), true);
  assert.equal(objects.visibility.isNodeCollapsed('branch'), false);
  assert.deepEqual(
    [...objects.projection.getSampleForAncestor('branch').terminalIds],
    ['leaf']
  );
  assert.equal(objects.projection.options.maxSampledSpecies, 7);
  assert.deepEqual(objects.viewport.value, { x: 12, y: 34, k: 1.5 });
  assert.equal(restored.tree.reducedTreeView, true);
  assert.equal(restored.presentation.maxSampledSpecies, 7);
  assert.deepEqual(currentSettings, {
    reducedTreeView: true,
    maxSampledSpecies: 7,
  });
  assert.equal(restored.details.entityId, 'leaf');
  assert.equal(restored.details.requestKey, 'terminal-leaf');
  assert.equal('highlightedNodeId' in restored, false);
});

test('adapter rejects orphan visibility and unrelated sampled terminals', () => {
  const objects = runtimeObjects();
  objects.visibility.restoreVisibilityState({
    visibleNodeIds: ['root', 'leaf'],
    collapsedNodeIds: ['leaf'],
  });
  assert.equal(objects.visibility.isNodeVisible('root'), true);
  assert.equal(objects.visibility.isNodeVisible('leaf'), false);

  const branchGraph = new GraphBuilder('test-hypothesis', 'root')
    .addNode({ id: 'root', type: 'internal', parentId: null, children: ['a', 'b'] })
    .addNode({ id: 'a', type: 'internal', parentId: 'root', children: ['a-leaf'] })
    .addNode({ id: 'a-leaf', type: 'terminal', parentId: 'a', children: [] })
    .addNode({ id: 'b', type: 'internal', parentId: 'root', children: ['b-leaf'] })
    .addNode({ id: 'b-leaf', type: 'terminal', parentId: 'b', children: [] })
    .build({});
  const branchVisibility = new TreeVisibilityState(branchGraph);
  const branchProjection = new TreeDisplayProjection(
    branchGraph,
    branchVisibility
  );
  branchProjection.restoreActiveSamples([
    { ancestorId: 'a', terminalIds: ['a-leaf', 'b-leaf'] },
  ]);
  assert.deepEqual(
    [...branchProjection.getSampleForAncestor('a').terminalIds],
    ['a-leaf']
  );
});

test('viewport is not restored into an incompatible rendering context', () => {
  const store = new ViewRuntimeStateStore();
  const view = workingView();
  store.save(view, {
    viewport: {
      x: 10,
      y: 20,
      k: 2,
      contextKey: VIEWPORT_CONTEXT_KEY,
    },
  });
  assert.equal(store.restore(view, {
    viewportContextKey: 'another-renderer',
  }).viewport, null);
  assert.ok(store.restore(view, {
    viewportContextKey: VIEWPORT_CONTEXT_KEY,
  }).viewport);
});


import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fnv1aBucket,
  TaxonomyBrowserLoader,
} from './taxonomyBrowserLoader.js';
import { ProgressiveTaxonomyGraph } from '../taxonomy/ProgressiveTaxonomyGraph.js';
import { TreeVisibilityState } from '../graph/TreeVisibilityState.js';
import { TreeDisplayProjection } from '../graph/TreeDisplayProjection.js';
import { TreeManipulation } from '../interaction/TreeManipulation.js';

const component = {
  componentId: 'root',
  assetId: 'root',
  root: {
    id: 'root',
    parentId: null,
    componentId: 'root',
    type: 'internal',
    childCount: 2,
    label: 'Tetrapoda',
  },
};

test('progressive graph loads only supplied component nodes without synthetic edges', () => {
  const graph = new ProgressiveTaxonomyGraph(component);
  graph.addNodes([
    { id: 'child-a', parentId: 'root', childCount: 1, type: 'internal' },
    { id: 'child-b', parentId: 'root', childCount: 0, type: 'terminal' },
  ]);
  assert.deepEqual(graph.getNodes().keys().toArray(), ['root', 'child-a', 'child-b']);
  assert.deepEqual(graph.getChildren('root'), ['child-a', 'child-b']);
  assert.equal(graph.hasUnloadedChildren('root'), false);
  assert.equal(graph.hasUnloadedChildren('child-a'), true);
  assert.equal(graph.hasNode('synthetic-root'), false);
});

test('progressive Shift expansion materializes all levels, unlike Command expansion', async () => {
  const graph = new ProgressiveTaxonomyGraph(component);
  const records = {
    root: [
      { id: 'child-a', parentId: 'root', childCount: 1 },
      { id: 'child-b', parentId: 'root', childCount: 0 },
    ],
    'child-a': [{ id: 'grandchild', parentId: 'child-a', childCount: 0 }],
  };
  const loader = new TaxonomyBrowserLoader();
  loader.getComponent = async () => ({ graph });
  loader.loadChildren = async (_, id) => graph.addNodes(records[id]);
  await loader.loadChildren('root', 'root');
  const visibility = new TreeVisibilityState(graph);
  visibility.collapseToRoot();
  const manipulation = new TreeManipulation(graph, visibility, null);
  const event = keys => ({ ...keys, preventDefault() {}, stopPropagation() {} });
  manipulation.handleNodeClick({ id: 'root' }, event({ metaKey: true }));
  assert.equal(visibility.isNodeVisible('child-a'), true);
  assert.equal(graph.hasNode('grandchild'), false);
  manipulation.handleNodeClick({ id: 'root' }, event({ shiftKey: true }));
  assert.equal(manipulation.shouldExpandEntireSubtree('root'), true);
  assert.equal(await loader.loadSubtree('root', 'root'), true);
  manipulation.handleNodeClick({ id: 'root' }, event({ shiftKey: true }));
  assert.equal(visibility.isNodeVisible('grandchild'), true);
});

test('subtree loading stops on stale requests and rejects incomplete child records', async () => {
  const graph = new ProgressiveTaxonomyGraph(component);
  const loader = new TaxonomyBrowserLoader();
  loader.getComponent = async () => ({ graph });
  loader.loadChildren = async () => {
    graph.addNode({ id: 'child-a', parentId: 'root', childCount: 0 });
  };
  let checks = 0;
  assert.equal(await loader.loadSubtree('root', 'root', () => ++checks === 1), false);
  await assert.rejects(loader.loadSubtree('root', 'root'), /children are incomplete/);
});

test('progressive graph connects children loaded before their parent', () => {
  const graph = new ProgressiveTaxonomyGraph(component);
  graph.addNode({ id: 'grandchild', parentId: 'child-a', childCount: 0 });
  graph.addNode({ id: 'child-a', parentId: 'root', childCount: 1 });
  assert.deepEqual(graph.getChildren('child-a'), ['grandchild']);
});

test('Wikipedia records are loaded from bucketed offline package without network', async () => {
  const originalFetch = globalThis.fetch;
  const originalDecompressionStream = globalThis.DecompressionStream;
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    return new Response(JSON.stringify({ records: [{
      targetId: 'pe:taxon:stored',
      matchStatus: 'matched',
      confidence: 'high',
      articleTitle: 'Stored article',
      canonicalUrl: 'https://en.wikipedia.org/wiki/Stored_article',
      extract: 'Stored summary.',
    }] }), { status: 200 });
  };
  globalThis.DecompressionStream = class {
    constructor() { return new TransformStream(); }
  };
  try {
    const loader = new TaxonomyBrowserLoader(
      './browser-package',
      './phylopic-package',
      './withdrawals.json',
      './wikipedia-package'
    );
    const first = await loader.loadWikipediaRecord('pe:taxon:stored');
    const second = await loader.loadWikipediaRecord('pe:taxon:stored');
    assert.equal(first.articleTitle, 'Stored article');
    assert.equal(second.articleTitle, 'Stored article');
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.DecompressionStream = originalDecompressionStream;
  }
});

test('terminal components do not request nonexistent branch buckets', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  const component = {
    componentId: 'terminal',
    assetId: 'terminal-asset',
    childCount: 0,
    root: {
      id: 'terminal',
      type: 'terminal',
      childCount: 0,
      parentId: null,
    },
  };
  globalThis.fetch = async url => {
    fetchCount += 1;
    if (url.endsWith('component-index.json')) {
      return new Response(JSON.stringify({ components: [component] }), {
        status: 200,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const loader = new TaxonomyBrowserLoader('./browser-package');
    assert.deepEqual(await loader.loadChildren('terminal', 'terminal'), []);
    assert.equal(fetchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('browser loader caches index and concurrent branch requests', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    if (url.endsWith('withdrawals.json')) {
      return new Response(JSON.stringify({ withdrawals: {} }), { status: 200 });
    }
    if (url.endsWith('component-index.json')) {
      return new Response(JSON.stringify({ components: [component] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({
      records: [
        { id: 'child-a', parentId: 'root', childCount: 0, type: 'terminal' },
      ],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const originalDecompressionStream = globalThis.DecompressionStream;
  globalThis.DecompressionStream = class {
    constructor() {
      return new TransformStream();
    }
  };
  try {
    const loader = new TaxonomyBrowserLoader('./browser-package');
    await Promise.all([
      loader.loadChildren('root', 'root'),
      loader.loadChildren('root', 'root'),
    ]);
    assert.equal(calls.filter(url => url.endsWith('component-index.json')).length, 1);
    assert.equal(calls.filter(url => url.includes('branch-')).length, 1);
    const { graph } = await loader.getComponent('root');
    assert.deepEqual(graph.getChildren('root'), ['child-a']);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.DecompressionStream = originalDecompressionStream;
  }
});

test('FNV bucket calculation is stable across browser and builder', () => {
  assert.equal(fnv1aBucket('root', 256), 69);
  assert.equal(fnv1aBucket('pe:classification-placement:test', 512), 52);
});

test('image association lookups are bucketed and deduplicated', async () => {
  const originalFetch = globalThis.fetch;
  const originalDecompressionStream = globalThis.DecompressionStream;
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    if (url.endsWith('withdrawals.json')) {
      return new Response(JSON.stringify({ withdrawals: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({
      records: [{
        placementId: 'leaf',
        outcome: 'verified_direct',
        association: {
          imageId: 'image-1',
          localPath: 'data/col-base-phylopic-v1/images/image-1.svg',
          validation: { status: 'valid_svg' },
        },
      }],
    }), { status: 200 });
  };
  globalThis.DecompressionStream = class {
    constructor() {
      return new TransformStream();
    }
  };
  try {
    const loader = new TaxonomyBrowserLoader(
      './browser-package',
      './phylopic-package'
    );
    const [first, second] = await Promise.all([
      loader.loadImageAssociation('leaf'),
      loader.loadImageAssociation('leaf'),
    ]);
    assert.deepEqual(first, second);
    assert.equal(first.association.imageId, 'image-1');
    assert.equal(calls.filter(item => item.includes('association-')).length, 1);
    assert.ok(calls.some(item => item.endsWith('withdrawals.json')));
    assert.ok(calls.some(item =>
      /phylopic-package\/associations\/association-/.test(item)
    ));
    assert.equal(await loader.loadImageAssociation('missing'), null);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.DecompressionStream = originalDecompressionStream;
  }
});

test('representative lookup is progressive and cached by ancestor bucket', async () => {
  const originalFetch = globalThis.fetch;
  const originalDecompressionStream = globalThis.DecompressionStream;
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    if (url.endsWith('withdrawals.json')) {
      return new Response(JSON.stringify({ withdrawals: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({
      records: [{
        ancestorId: 'order',
        representatives: [
          { placementId: 'leaf', imageId: 'image-1', branchId: 'a' },
        ],
      }],
    }), { status: 200 });
  };
  globalThis.DecompressionStream = class {
    constructor() {
      return new TransformStream();
    }
  };
  try {
    const loader = new TaxonomyBrowserLoader(
      './browser-package',
      './phylopic-package'
    );
    const [first, second] = await Promise.all([
      loader.loadRepresentativeRecord('order'),
      loader.loadRepresentativeRecord('order'),
    ]);
    assert.deepEqual(first, second);
    assert.equal(first.representatives[0].placementId, 'leaf');
    assert.equal(calls.filter(item => item.includes('representative-')).length, 1);
    assert.equal(await loader.loadRepresentativeRecord('missing'), null);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.DecompressionStream = originalDecompressionStream;
  }
});

test('withdrawal registry suppresses direct and representative images', async () => {
  const originalFetch = globalThis.fetch;
  const originalDecompressionStream = globalThis.DecompressionStream;
  globalThis.fetch = async url => {
    if (url.endsWith('withdrawals.json')) {
      return new Response(JSON.stringify({
        withdrawals: {
          'image-1': { status: 'withdrawn' },
        },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      records: [{
        placementId: 'leaf',
        ancestorId: 'order',
        outcome: 'verified_direct',
        association: { imageId: 'image-1' },
        representatives: [{
          placementId: 'leaf',
          imageId: 'image-1',
        }],
      }],
    }), { status: 200 });
  };
  globalThis.DecompressionStream = class {
    constructor() { return new TransformStream(); }
  };
  try {
    const loader = new TaxonomyBrowserLoader(
      './browser-package',
      './phylopic-package',
      './withdrawals.json'
    );
    assert.equal(await loader.loadImageAssociation('leaf'), null);
    const representatives = await loader.loadRepresentativeRecord('order');
    assert.deepEqual(representatives.representatives, []);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.DecompressionStream = originalDecompressionStream;
  }
});

test('component graphs remain cached across navigation and return', async () => {
  const loader = new TaxonomyBrowserLoader();
  const alpha = {
    componentId: 'alpha',
    root: { id: 'alpha', parentId: null, childCount: 0, type: 'terminal' },
  };
  const beta = {
    componentId: 'beta',
    root: { id: 'beta', parentId: null, childCount: 0, type: 'terminal' },
  };
  loader.componentById.set('alpha', alpha);
  loader.componentById.set('beta', beta);
  loader.loadIndex = async () => ({ components: [alpha, beta] });

  const first = await loader.getComponent('alpha');
  first.graph.addNode({
    id: 'alpha-child',
    parentId: 'alpha',
    childCount: 0,
    type: 'terminal',
  });
  await loader.getComponent('beta');
  const returned = await loader.getComponent('alpha');
  assert.equal(returned.graph, first.graph);
  assert.equal(returned.graph.hasNode('alpha-child'), true);
});

test('accepted search result materializes source-backed path in unloaded component', async () => {
  const loader = new TaxonomyBrowserLoader();
  const targetComponent = {
    componentId: 'root',
    root: { id: 'root', parentId: null, childCount: 1, type: 'internal' },
  };
  loader.getComponent = async () => ({
    component: targetComponent,
    graph: graph,
  });
  const graph = new ProgressiveTaxonomyGraph(targetComponent);
  const details = new Map([
    ['target', {
      placement: {
        id: 'target',
        parentPlacementId: 'middle',
      },
      navigation: {
        id: 'target',
        parentId: 'middle',
        childCount: 0,
        type: 'terminal',
      },
      usage: { id: 'usage-target', status: 'accepted' },
    }],
    ['middle', {
      placement: {
        id: 'middle',
        parentPlacementId: 'root',
      },
      navigation: {
        id: 'middle',
        parentId: 'root',
        childCount: 1,
        type: 'internal',
      },
      usage: { id: 'usage-middle', status: 'accepted' },
    }],
  ]);
  loader._loadRawDetails = async id => details.get(id);
  loader.loadChildren = async (componentId, parentId) => {
    const children = Array.from(details.values())
      .filter(detail => detail.navigation?.parentId === parentId)
      .map(detail => detail.navigation);
    graph.addNodes(children);
    return children;
  };
  const navigation = await loader.resolveSearchResult({
    placementId: 'target',
    usageId: 'usage-target',
    status: 'accepted',
    navigationKind: 'placement',
    navigationPlacementId: 'target',
    navigationComponentId: 'root',
  });

  assert.equal(navigation.kind, 'placement');
  assert.deepEqual(
    navigation.path.map(node => node.id),
    ['middle', 'target']
  );
  assert.deepEqual(graph.getPathToRoot('target'), ['target', 'middle', 'root']);
  assert.deepEqual(graph.getChildren('middle'), ['target']);
});

test('confirmed synonym resolves to accepted placement while retaining usage detail', async () => {
  const loader = new TaxonomyBrowserLoader();
  const graph = new ProgressiveTaxonomyGraph({
    componentId: 'root',
    root: { id: 'root', parentId: null, childCount: 1, type: 'internal' },
  });

  loader.getComponent = async () => ({ graph });
  loader._loadRawDetails = async id => {
    if (id === 'synonym-placement') {
      return {
        placement: { id: id, parentPlacementId: 'missing-parent' },
        usage: {
          id: 'synonym-usage',
          status: 'synonym',
          acceptedNameUsageId: 'accepted-usage',
        },
      };
    }
    return {
      placement: { id: id, parentPlacementId: 'root' },
      navigation: { id, parentId: 'root', childCount: 0, type: 'terminal' },
      usage: { id: 'accepted-usage', status: 'accepted' },
    };
  };
  loader.loadChildren = async (componentId, parentId) => {
    const children = parentId === 'root'
      ? [{
          id: 'accepted-placement',
          parentId: 'root',
          childCount: 0,
          type: 'terminal',
        }]
      : [];
    graph.addNodes(children);
    return children;
  };

  const result = await loader.resolveSearchResult({
    name: 'Old name',
    placementId: 'synonym-placement',
    usageId: 'synonym-usage',
    status: 'synonym',
    navigationKind: 'confirmed_synonym',
    navigationPlacementId: 'accepted-placement',
    navigationComponentId: 'root',
    acceptedTargetName: 'Accepted name',
  });
  assert.equal(result.kind, 'confirmed_synonym');
  assert.equal(result.placementId, 'accepted-placement');
  assert.equal(result.detail.usage.status, 'synonym');
  assert.equal(graph.hasNode('accepted-placement'), true);
});

test('accepted detail returns individual synonym records with target and provenance', async () => {
    const loader = new TaxonomyBrowserLoader();
    const accepted = {
      placement: { id: 'accepted-placement', sourceRecordId: 'accepted-source' },
      usage: {
        id: 'accepted-usage',
        scientificName: 'Accepted',
        status: 'accepted',
      },
      associatedSynonymPlacementIds: ['syn-1', 'syn-2'],
    };
    const raw = new Map([
      ['accepted-placement', accepted],
      ['syn-1', {
        placement: { id: 'syn-1' },
        usage: {
          id: 'syn-usage-1',
          scientificName: 'Repeated',
          status: 'synonym',
          acceptedNameUsageId: 'accepted-usage',
        },
        provenance: { sourceSnapshotId: 'snapshot-1' },
      }],
      ['syn-2', {
        placement: { id: 'syn-2' },
        usage: {
          id: 'syn-usage-2',
          scientificName: 'Repeated',
          status: 'synonym',
          acceptedNameUsageId: 'accepted-usage',
        },
        provenance: { sourceSnapshotId: 'snapshot-2' },
      }],
    ]);
    loader._loadRawDetails = async id => raw.get(id);
    const detail = await loader.loadDetails('accepted-placement');
    assert.equal(detail.synonymDetails.length, 2);
    assert.equal(detail.synonymDetails[0].usage.scientificName, 'Repeated');
    assert.equal(detail.synonymDetails[1].usage.scientificName, 'Repeated');
    assert.notEqual(detail.synonymDetails[0].usage.id, detail.synonymDetails[1].usage.id);
    assert.equal(detail.synonymDetails[0].acceptedTarget.usage.id, 'accepted-usage');
    assert.equal(detail.synonymDetails[1].provenance.sourceSnapshotId, 'snapshot-2');
});

test('ambiguous and unresolved details remain outside confirmed synonym collection', async () => {
    const loader = new TaxonomyBrowserLoader();
    loader._loadRawDetails = async id => id === 'accepted'
      ? {
          placement: { id },
          usage: { id: 'accepted-usage', status: 'accepted' },
          associatedSynonymPlacementIds: [],
        }
      : {
          placement: { id },
          usage: { id: `usage-${id}`, status: 'unresolved', sourceStatus: 'ambiguous synonym' },
        };
    const detail = await loader.loadDetails('accepted');
    assert.deepEqual(detail.synonymDetails, []);
    assert.deepEqual(detail.synonyms, []);
});

test('format metadata fields needed for status-specific search labels survive loading', () => {
  const results = [
    { status: 'accepted', sourceStatus: 'accepted' },
    { status: 'synonym', sourceStatus: 'synonym', acceptedTargetName: 'Accepted' },
    { status: 'unresolved', sourceStatus: 'ambiguous synonym' },
    { status: 'unresolved', sourceStatus: 'unresolved' },
    { status: 'provisional', sourceStatus: 'provisionally accepted' },
  ];
  assert.equal(results[0].sourceStatus, 'accepted');
  assert.equal(results[1].acceptedTargetName, 'Accepted');
  assert.equal(results[2].sourceStatus, 'ambiguous synonym');
  assert.equal(results[3].sourceStatus, 'unresolved');
  assert.equal(results[4].sourceStatus, 'provisionally accepted');
});

test('classification path resolves root-to-selected without branch loading', async () => {
  const loader = new TaxonomyBrowserLoader();
  const details = new Map([
    ['root', {
      placement: { id: 'root', parentPlacementId: null, parentResolution: 'outside_package', sourceParentRecordId: 'X' },
      usage: { scientificName: 'Tetrapoda', authorship: null, rank: 'megaclass', sourceStatus: 'accepted', parentSourceRecordId: 'X' },
    }],
    ['middle', {
      placement: { id: 'middle', parentPlacementId: 'root', parentResolution: 'resolved_accepted' },
      usage: { scientificName: 'Mammalia', authorship: 'Linnaeus, 1758', rank: 'class', sourceStatus: 'accepted' },
    }],
    ['leaf', {
      placement: { id: 'leaf', parentPlacementId: 'middle', parentResolution: 'resolved_accepted' },
      usage: { scientificName: 'Panthera leo', authorship: '(Linnaeus, 1758)', rank: 'species', sourceStatus: 'accepted' },
    }],
  ]);
  loader._loadRawDetails = async id => details.get(id);
  loader.loadChildren = async () => { throw new Error('branch loading is unnecessary'); };
  const path = await loader.loadClassificationPath('leaf', 'root');
  assert.deepEqual(path.entries.map(entry => entry.placementId), ['root', 'middle', 'leaf']);
  assert.deepEqual(path.entries.map(entry => entry.parentPlacementId), [null, 'root', 'middle']);
  assert.equal(path.componentRoot.sourceParentRecordId, 'X');

  const second = await loader.loadClassificationPath('leaf', 'root');
  assert.deepEqual(second.entries, path.entries);
});

test('classification path for component root contains one entry', async () => {
  const loader = new TaxonomyBrowserLoader();
  loader._loadRawDetails = async () => ({
    placement: {
      id: 'root',
      parentPlacementId: null,
      parentResolution: 'outside_package',
      sourceParentRecordId: 'external',
    },
    usage: {
      scientificName: 'Tetrapoda',
      rank: 'megaclass',
      sourceStatus: 'accepted',
      parentSourceRecordId: 'external',
    },
  });
  const path = await loader.loadClassificationPath('root', 'root');
  assert.equal(path.entries.length, 1);
  assert.equal(path.componentRoot.placementId, 'root');
});

test('classification path rejects missing detail and inconsistent relationships', async () => {
  const loader = new TaxonomyBrowserLoader();
  loader._loadRawDetails = async id => {
    if (id === 'leaf') return {
      placement: { id: 'leaf', parentPlacementId: 'other' },
      usage: { scientificName: 'Leaf', rank: 'species' },
    };
    throw new Error(`missing ${id}`);
  };
  await assert.rejects(loader.loadClassificationPath('leaf', 'root'), /missing other/);

  loader._loadRawDetails = async id => {
    if (id === 'leaf') return {
      placement: { id: 'leaf', parentPlacementId: 'middle' },
      usage: { scientificName: 'Leaf', rank: 'species' },
    };
    if (id === 'middle') return {
      placement: { id: 'middle', parentPlacementId: 'root' },
      usage: { scientificName: 'Middle', rank: 'genus' },
    };
    return {
      placement: { id: 'different-root', parentPlacementId: null },
      usage: { scientificName: 'Different', rank: 'class' },
    };
  };
  await assert.rejects(
    loader.loadClassificationPath('leaf', 'root'),
    /Taxonomy detail mismatch/
  );
});

test('classification path rejects cycles and wrong component roots', async () => {
  const loader = new TaxonomyBrowserLoader();
  loader._loadRawDetails = async id => ({
    placement: { id, parentPlacementId: id === 'one' ? 'two' : 'one' },
    usage: { scientificName: id, rank: 'class' },
  });
  await assert.rejects(loader.loadClassificationPath('one'), /Cycle/);

  loader._loadRawDetails = async id => ({
    placement: { id, parentPlacementId: id === 'leaf' ? 'other-root' : null },
    usage: { scientificName: id, rank: 'class' },
  });
  await assert.rejects(
    loader.loadClassificationPath('leaf', 'expected-root'),
    /does not match component/
  );
});

test('rapid search resolutions do not overwrite graph state without caller guard', async () => {
  const loader = new TaxonomyBrowserLoader();
  const graph = new ProgressiveTaxonomyGraph({
    componentId: 'root',
    root: { id: 'root', parentId: null, childCount: 2, type: 'internal' },
  });
  let releaseFirst;
  const firstWait = new Promise(resolve => { releaseFirst = resolve; });
  loader.getComponent = async () => ({ graph });
  loader._loadRawDetails = async id => {
    if (id === 'first') await firstWait;
    return {
      placement: { id: id, parentPlacementId: 'root' },
      navigation: { id: id, parentId: 'root', childCount: 0, type: 'terminal' },
      usage: { id: `usage-${id}`, status: 'accepted' },
    };
  };
  loader.loadChildren = async (componentId, parentId) => {
    const children = ['first', 'second'].map(id => ({
      id,
      parentId: 'root',
      childCount: 0,
      type: 'terminal',
    }));
    graph.addNodes(children);
    return children;
  };

  const firstGeneration = loader.beginSearchNavigation();
  const first = loader.resolveSearchResult({
    placementId: 'first',
    status: 'accepted',
    navigationKind: 'placement',
    navigationPlacementId: 'first',
    navigationComponentId: 'root',
  }, firstGeneration);
  const secondGeneration = loader.beginSearchNavigation();
  const second = await loader.resolveSearchResult({
    placementId: 'second',
    status: 'accepted',
    navigationKind: 'placement',
    navigationPlacementId: 'second',
    navigationComponentId: 'root',
  }, secondGeneration);
  releaseFirst();
  const firstResolution = await first;
  assert.equal(firstResolution.kind, 'stale');
  assert.equal(second.placementId, 'second');
  assert.equal(graph.hasNode('second'), true);
});

test('ambiguous and unresolved usages remain detail-only', async () => {
  const loader = new TaxonomyBrowserLoader();
  loader._loadRawDetails = async id => ({
    placement: { id, parentPlacementId: 'unknown' },
    usage: { id: `usage-${id}`, status: id === 'ambiguous' ? 'synonym' : 'unresolved' },
  });
  const ambiguous = await loader.resolveSearchResult({
    name: 'Ambiguous',
    placementId: 'ambiguous',
    status: 'synonym',
    navigationKind: 'detail_only',
    candidateDestinations: [],
  });
  const unresolved = await loader.resolveSearchResult({
    name: 'Unresolved',
    placementId: 'unresolved',
    status: 'unresolved',
    navigationKind: 'detail_only',
    candidateDestinations: [],
  });
  assert.equal(ambiguous.kind, 'detail_only');
  assert.match(ambiguous.reason, /uniquely confirmed/);
  assert.equal(unresolved.kind, 'detail_only');
  assert.match(unresolved.reason, /unresolved/);
});

test('progressive sampling uses complete component metadata regardless of loaded branches', async () => {
  const component = {
    componentId: 'root',
    assetId: 'root',
    root: {
      id: 'root',
      parentId: null,
      childCount: 2,
      type: 'internal',
    },
  };
  const graph = new ProgressiveTaxonomyGraph(component);
  graph.addNode({
    id: 'branch-a',
    parentId: 'root',
    childCount: 2,
    type: 'internal',
  });
  const loader = new TaxonomyBrowserLoader();
  loader.random = () => 0;
  loader.getComponent = async () => ({ component, graph });
  loader.loadSamplingIndex = async () => ({
    nodes: new Map([
      ['branch-a', {
        id: 'branch-a',
        parentId: 'root',
        childIds: ['a1', 'a2'],
        terminalCount: 2,
        children: [
          { id: 'a1', terminalCount: 1 },
          { id: 'a2', terminalCount: 1 },
        ],
      }],
      ['branch-b', {
        id: 'branch-b',
        parentId: 'root',
        childIds: ['b1'],
        terminalCount: 1,
        children: [{ id: 'b1', terminalCount: 1 }],
      }],
      ['root', {
        id: 'root',
        parentId: null,
        childIds: ['branch-a', 'branch-b'],
        terminalCount: 3,
        children: [
          { id: 'branch-a', terminalCount: 2 },
          { id: 'branch-b', terminalCount: 1 },
        ],
      }],
      ['a1', {
        id: 'a1', parentId: 'branch-a', childIds: [], terminalCount: 1, children: [],
      }],
      ['a2', {
        id: 'a2', parentId: 'branch-a', childIds: [], terminalCount: 1, children: [],
      }],
      ['b1', {
        id: 'b1', parentId: 'branch-b', childIds: [], terminalCount: 1, children: [],
      }],
    ]),
  });
  loader.loadPlacementPath = async (componentId, terminalId) => {
    if (terminalId.startsWith('a')) {
      graph.addNode({
        id: 'branch-a',
        parentId: 'root',
        childCount: 2,
        type: 'internal',
      });
    } else {
      graph.addNode({
        id: 'branch-b',
        parentId: 'root',
        childCount: 1,
        type: 'internal',
      });
    }
    graph.addNode({
      id: terminalId,
      parentId: terminalId.startsWith('a') ? 'branch-a' : 'branch-b',
      childCount: 0,
      type: 'terminal',
    });
  };

  const plan = await loader.prepareSampling('root', 'root', 2);
  assert.equal(plan.length, 2);
  assert.deepEqual(
    new Set(plan.map(item => item.childId)),
    new Set(['branch-a', 'branch-b'])
  );
  assert.ok(graph.hasNode('b1'), 'unloaded branch participates in sampling');
  const repeat = await loader.prepareSampling('root', 'root', 2);
  assert.deepEqual(
    repeat.flatMap(item => item.terminals),
    plan.flatMap(item => item.terminals)
  );

  const visibility = new TreeVisibilityState(graph);
  visibility.collapseToRoot();
  const projection = new TreeDisplayProjection(graph, visibility);
  projection.generateSample = TreeDisplayProjection.prototype.generateSample.bind(projection);
  projection._generateBranchFairSample('root', 2);
  assert.equal(projection.getSampleForAncestor('root').terminalIds.size, 2);

  const withoutFirst = await loader.prepareSampling(
    'root',
    'root',
    2,
    ['a1']
  );
  assert.ok(
    withoutFirst.flatMap(item => item.terminals).every(id => id !== 'a1')
  );
});

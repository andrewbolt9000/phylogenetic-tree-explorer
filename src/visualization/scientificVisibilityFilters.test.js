import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isUsableDirectPhyloPicAssociation,
  isUsableWikipediaSummary,
  isAcceptedExactCorrespondence,
  classifySharedRepresentation,
  intersectTargetSets,
  buildAncestorClosure,
  projectScientificVisibility,
} from './scientificVisibilityFilters.js';

test('direct PhyloPic qualification excludes substitutes, broken and withdrawn assets', () => {
  const withdrawals = new Set(['withdrawn-image']);
  assert.equal(isUsableDirectPhyloPicAssociation({
    directImageAssociations: [{
      type: 'direct',
      imageId: 'valid-image',
      localPath: 'data/image.svg',
      rightsAssessment: { status: 'included' },
    }],
  }), true);
  assert.equal(isUsableDirectPhyloPicAssociation({
    directImageAssociations: [{
      type: 'representative',
      imageId: 'valid-image',
      localPath: 'data/image.svg',
      rightsAssessment: { status: 'included' },
    }],
  }), false);
  assert.equal(isUsableDirectPhyloPicAssociation({
    directImageAssociations: [{
      type: 'direct',
      imageId: 'withdrawn-image',
      localPath: 'data/image.svg',
      rightsAssessment: { status: 'included' },
    }],
  }, withdrawals), false);
  assert.equal(isUsableDirectPhyloPicAssociation({
    directImageAssociations: [{ type: 'direct', imageId: 'missing', localPath: null }],
  }), false);
});

test('Wikipedia qualification requires matched, resolved, non-empty extract', () => {
  const usable = {
    matchStatus: 'matched',
    extract: 'A usable scientific summary.',
    canonicalUrl: 'https://en.wikipedia.org/wiki/Example',
    matchEvidence: { disambiguation: false },
  };
  assert.equal(isUsableWikipediaSummary(usable), true);
  assert.equal(isUsableWikipediaSummary({ ...usable, canonicalUrl: null, sourceUrl: null }), false);
  assert.equal(isUsableWikipediaSummary({ ...usable, extract: '' }), false);
  assert.equal(isUsableWikipediaSummary({ ...usable, matchStatus: 'review_required' }), false);
  assert.equal(isUsableWikipediaSummary({ ...usable, matchEvidence: { disambiguation: true } }), false);
});

test('only accepted exact correspondences qualify for shared representation', () => {
  const exact = {
    exact: true,
    status: 'accepted',
    relationship_type: 'terminal_representation',
    taxonomyPlacementId: 'taxonomy-a',
    phylogenyNodeId: 'phylogeny-a',
  };
  assert.equal(isAcceptedExactCorrespondence(exact), true);
  for (const changed of [
    { ...exact, exact: false },
    { ...exact, status: 'provisional' },
    { ...exact, status: 'rejected' },
    { ...exact, status: 'unresolved' },
  ]) {
    assert.equal(isAcceptedExactCorrespondence(changed), false);
  }
});

test('active filter sets use AND intersection and ancestor closure', () => {
  assert.deepEqual(
    [...intersectTargetSets([
      new Set(['a', 'b']),
      new Set(['b', 'c']),
      new Set(['b']),
    ])],
    ['b']
  );
  const nodes = new Map([
    ['root', {}], ['a', {}], ['b', {}], ['leaf-b', {}], ['other', {}],
  ]);
  const graph = {
    getNodes: () => nodes,
    getParent: id => ({
      'leaf-b': 'b',
      b: 'a',
      a: 'root',
      other: 'root',
    }[id] || null),
  };
  const projected = projectScientificVisibility(graph, [
    new Set(['leaf-b']),
  ]);
  assert.deepEqual(
    [...projected.visibleNodeIds].sort(),
    ['a', 'b', 'leaf-b', 'root']
  );
  assert.deepEqual(
    [...projected.qualifyingTargetIds],
    ['leaf-b']
  );
  assert.deepEqual([...projected.ancestorOnlyIds].sort(), ['a', 'b', 'root']);
  assert.equal(projected.empty, false);

  const empty = projectScientificVisibility(graph, [
    new Set(['leaf-b']),
    new Set(['other']),
  ]);
  assert.equal(empty.empty, true);
  assert.equal(empty.visibleNodeIds.size, 0);
});

test('shared representation accounting separates accepted, unresolved, absent and unknown', () => {
  const records = [
    {
      exact: true,
      status: 'accepted',
      relationship_type: 'terminal_representation',
      phylogenyNodeId: 'accepted',
      taxonomyPlacementId: 'placement-accepted',
    },
    {
      status: 'unreviewed',
      phylogenyNodeId: 'unresolved',
    },
  ];
  const result = classifySharedRepresentation({
    terminalIds: ['accepted', 'unresolved', 'absent'],
    records,
    coverageComplete: true,
    viewType: 'phylogeny',
  });
  assert.deepEqual([...result.acceptedTargetIds], ['accepted']);
  assert.deepEqual([...result.unresolvedTargetIds], ['unresolved']);
  assert.deepEqual([...result.absentTargetIds].sort(), ['absent']);
  assert.deepEqual([...result.unknownTargetIds].sort(), []);

  const incomplete = classifySharedRepresentation({
    terminalIds: ['unknown'],
    records: [],
    coverageComplete: false,
    viewType: 'phylogeny',
  });
  assert.deepEqual([...incomplete.unknownTargetIds], ['unknown']);
  assert.equal(incomplete.acceptedTargetIds.size, 0);
});

test('no filters enabled preserves the unfiltered projection', () => {
  const graph = { getNodes: () => new Map([['root', {}]]), getParent: () => null };
  const projected = projectScientificVisibility(graph, []);
  assert.equal(projected.enabled, false);
  assert.equal(projected.visibleNodeIds, null);
  assert.equal(projected.empty, false);
});

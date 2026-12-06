import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTaxonomyLabel,
  getDefensibleAdjustedAgeLabel,
  buildUnaryCompressionProjection,
  buildReducedGraphProjection,
  projectVisibleReducedGraph,
  getNodeTemporalLabel,
  getAttachedLabelPosition,
} from './displayProjection.js';

test('taxonomy labels preserve accepted, provisional, candidate, rejected and conflicting states', () => {
  assert.equal(getTaxonomyLabel([{ evidence_id: '1', review_status: 'accepted', name: 'Mammalia', rank: 'class' }], [
    { evidence_id: '1', review_status: 'accepted', decision_id: 'D1' }
  ]).text, 'Mammalia');
  assert.match(getTaxonomyLabel([{ review_status: 'provisional', name: 'Primates', rank: 'order' }]).text, /\[Provisional\]/);
  assert.match(getTaxonomyLabel([{ review_status: 'candidate', name: 'Mammalia', rank: 'class' }]).text, /\[Candidate\]/);
  assert.equal(getTaxonomyLabel([{ review_status: 'rejected', name: 'Mammalia' }]), null);
  assert.equal(getTaxonomyLabel([{ review_status: 'unresolved', name: 'Mammalia' }]), null);
  assert.equal(getTaxonomyLabel([
    { review_status: 'candidate', name: 'Artiodactyla', rank: 'order' },
    { review_status: 'candidate', name: 'Cetartiodactyla', rank: 'order' },
  ]).conflict, true);
});

test('accepted scoped node associations use visible qualification and rejected associations are suppressed', () => {
  const acceptedScoped = getTaxonomyLabel([{
    evidence_id: 'scoped',
    review_status: 'accepted',
    relationship_type: 'node_association',
    name: 'Cetacea',
    rank: 'order',
  }], [{ evidence_id: 'scoped', review_status: 'accepted' }]);
  assert.equal(acceptedScoped.text, '[Scoped] Cetacea');
  assert.match(acceptedScoped.resolved.interpretation.qualification, /Scoped node association/);
  assert.equal(getTaxonomyLabel([{
    evidence_id: 'rejected',
    review_status: 'rejected',
    relationship_type: 'clade_correspondence',
    name: 'Artiodactyla',
    rank: 'order',
  }]), null);
});

test('only exact-sampled adjusted-age estimates produce rounded default labels', () => {
  assert.equal(getDefensibleAdjustedAgeLabel([{
    estimateType: 'adjusted_age',
    centralEstimate: 19.6,
    correspondence: { grade: 'exact_sampled_node' },
  }]).text, '~20 Ma');
  assert.equal(getDefensibleAdjustedAgeLabel([{
    estimateType: 'adjusted_age',
    centralEstimate: 20,
    correspondence: { grade: 'partial' },
  }]), null);
  assert.equal(getDefensibleAdjustedAgeLabel([{
    estimateType: 'precomputed_age',
    centralEstimate: 20,
    correspondence: { grade: 'exact_sampled_node' },
  }]), null);
});

test('unary chains retain originals and expose safe taxonomy transitions', () => {
  const hypothesis = {
    nodes: [
      { id: 'a', type: 'internal', parentId: null, children: ['b'] },
      { id: 'b', type: 'internal', parentId: 'a', children: ['c'] },
      { id: 'c', type: 'internal', parentId: 'b', children: ['d'] },
      { id: 'd', type: 'terminal', parentId: 'c', children: [] },
    ],
  };
  const correspondences = {
    review_decisions: [],
    nodes: {
      a: { correspondences: [{ evidence_id: '1', review_status: 'accepted', name: 'Mammalia', rank: 'class' }] },
      b: { correspondences: [{ evidence_id: '2', review_status: 'accepted', name: 'Homininae', rank: 'subfamily' }] },
    },
  };
  const projections = buildUnaryCompressionProjection(hypothesis, correspondences);
  assert.equal(projections.length, 1);
  assert.deepEqual(projections[0].originalNodeIds, ['a', 'b', 'c', 'd']);
  assert.deepEqual(projections[0].compressedNodeIds, ['b', 'c']);
  assert.ok(projections[0].reversible);
  assert.equal(projections[0].originalEdges.length, 3);
});

test('branching anchors are preserved while each unary child chain is compressed', () => {
  const hypothesis = {
    nodes: [
      { id: 'root', type: 'internal', children: ['left', 'right'] },
      { id: 'left', type: 'internal', parentId: 'root', children: ['leaf'] },
      { id: 'right', type: 'internal', parentId: 'root', children: ['leaf2'] },
      { id: 'leaf', type: 'terminal', parentId: 'left', children: [] },
      { id: 'leaf2', type: 'terminal', parentId: 'right', children: [] },
    ],
  };
  const projections = buildUnaryCompressionProjection(hypothesis);
  assert.equal(projections.length, 2);
  assert.deepEqual(
    projections.map(segment => [segment.startId, segment.destinationId]),
    [['root', 'leaf'], ['root', 'leaf2']]
  );
});

test('attached label positions track changing node coordinates', () => {
  const node = { x: 10, y: 20 };
  assert.deepEqual(getAttachedLabelPosition(node, 'taxonomy'), { x: 10, y: 2 });
  assert.deepEqual(getAttachedLabelPosition(node, 'temporal'), { x: 10, y: -10 });
  node.x = 35;
  node.y = 80;
  assert.deepEqual(getAttachedLabelPosition(node, 'taxonomy'), { x: 35, y: 62 });
  assert.deepEqual(getAttachedLabelPosition(node, 'conditional'), { x: 35, y: 75 });
});

test('source-backed adjusted age takes precedence over node metrics', () => {
  const label = getNodeTemporalLabel('full-1', {
    nodeMetrics: {
      entries: [{ persistent_id: 'full-1', conditional_age_position_raw: 44.25, conditional_age_status: 'derived_under_unverified_assumptions' }],
    },
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: 'working-1',
        directSourcePathMapping: { fullTreePersistentNodeId: 'full-1' },
      }],
    },
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          'working-1': [{
            sourceId: 'test:adjusted_age',
            centralEstimate: 19.6,
            correspondence: { grade: 'exact_sampled_node' },
            uncertaintyLower: 18,
            uncertaintyUpper: 21,
          }],
        },
      },
    },
  });
  assert.equal(label.kind, 'source-backed');
  assert.equal(label.text, '~20 Ma');
  assert.equal(label.uncertaintyLower, 18);
});

test('working-node IDs resolve to full-tree metric IDs', () => {
  const label = getNodeTemporalLabel('ancestor_working_root', {
    nodeMetrics: {
      entries: [{
        persistent_id: 'full-root',
        conditional_age_position_raw: 352,
        conditional_age_status: 'derived_under_unverified_assumptions',
      }],
    },
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: 'ancestor_working_root',
        directSourcePathMapping: { fullTreePersistentNodeId: 'full-root' },
      }],
    },
  });
  assert.equal(label.kind, 'conditional');
  assert.equal(label.text, 'Conditional position: 352');
});

test('selected conditional interpretation uses exact source-path value in the ancestor label', () => {
  const label = getNodeTemporalLabel('ancestor_working_test', {
    interpretation: 'conditional_position',
    nodeMetrics: {
      entries: [{
        persistent_id: 'pe:phylogeny-node:test',
        structural_source_path: 'root/1',
        source_key: 'tt6:abc123:root/1',
        conditional_age_position_raw: 44.25,
        conditional_age_status: 'derived_under_unverified_assumptions',
      }],
    },
    sourceNodeMap: {
      tree_sha256: 'abc123',
      nodes: [{ working_node_id: 'ancestor_working_test', source_path: 'root/1' }],
    },
  });

  assert.equal(label.kind, 'conditional');
  assert.equal(label.originalValue, 44.25);
  assert.equal(label.text, 'Conditional position: 44.25');
  assert.match(label.qualification, /Not geological Ma/i);
  assert.equal(label.resolved.result.value, 44.25);
  assert.equal(label.resolved.interpretation.units, 'unverified_source_units');
});

test('missing or partial adjusted age falls back only to qualified conditional metric', () => {
  const conditional = getNodeTemporalLabel('full-2', {
    nodeMetrics: {
      entries: [{ persistent_id: 'full-2', conditional_age_position_raw: 12.345, conditional_age_status: 'derived_under_unverified_assumptions' }],
    },
  });
  assert.equal(conditional.kind, 'conditional');
  assert.equal(conditional.text, 'Conditional position: 12.345');
  assert.match(conditional.qualification, /Not geological Ma/);

  const missing = getNodeTemporalLabel('full-3', {
    nodeMetrics: { entries: [{ persistent_id: 'full-3', conditional_age_position_raw: null }] },
  });
  assert.equal(missing, null);

  const rawMetricOnly = getNodeTemporalLabel('full-4', {
    nodeMetrics: { entries: [{ persistent_id: 'full-4', root_to_node_raw: 123, node_to_tip_raw_min: 10 }] },
  });
  assert.equal(rawMetricOnly, null);
});

test('reduced projection preserves source paths, metrics, edges, evidence and ages', () => {
  const hypothesis = {
    nodes: [
      { id: 'start', type: 'internal', parentId: null, children: ['middle'], branch_length: 1 },
      { id: 'middle', type: 'internal', parentId: 'start', children: ['dest'], branch_length: 2 },
      { id: 'dest', type: 'internal', parentId: 'middle', children: ['a', 'b'], branch_length: 3 },
      { id: 'a', type: 'terminal', parentId: 'dest', children: [] },
      { id: 'b', type: 'terminal', parentId: 'dest', children: [] },
    ],
  };
  const correspondenceEvidence = {
    review_decisions: [],
    nodes: {
      start: { correspondences: [{ evidence_id: '1', review_status: 'candidate', name: 'Mammalia', rank: 'class' }] },
      middle: { correspondences: [{ evidence_id: '2', review_status: 'candidate', name: 'Primates', rank: 'order' }] },
      dest: { correspondences: [{ evidence_id: '3', review_status: 'accepted', name: 'Hominidae', rank: 'family' }] },
    },
  };
  const projection = buildReducedGraphProjection({
    hypothesis,
    correspondenceEvidence,
    reconciliation: {
      internalNodeRecords: [
        { workingNodeId: 'start', directSourcePathMapping: { fullTreePersistentNodeId: 'p1', sourcePath: 'root/0' }, taxonomyEvidenceRefs: ['tax:1'], estimateEvidenceRefs: ['age:1'] },
        { workingNodeId: 'middle', directSourcePathMapping: { fullTreePersistentNodeId: 'p2', sourcePath: 'root/0/0' }, taxonomyEvidenceRefs: ['tax:2'], estimateEvidenceRefs: [] },
      ],
    },
    nodeMetrics: { entries: [
      { persistent_id: 'p1', root_to_node_raw: 1 },
      { persistent_id: 'p2', root_to_node_raw: 3 },
    ] },
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          start: [{ sourceId: 'x:adjusted_age', centralEstimate: 20.4, correspondence: { grade: 'exact_sampled_node' } }],
        },
      },
    },
  });
  assert.equal(projection.nodesToHide.has('middle'), true);
  assert.equal(projection.links.length, 1);
  assert.deepEqual(projection.links[0].compressedSegment.originalNodeIds, ['start', 'middle', 'dest']);
  assert.deepEqual(projection.links[0].compressedSegment.sourcePaths, ['root/0', 'root/0/0', null]);
  assert.equal(projection.links[0].compressedSegment.originalEdges.length, 2);
  assert.equal(projection.links[0].compressedSegment.startAge, '~20 Ma');
  assert.equal(projection.links[0].compressedSegment.orderedAges.length, 3);
  assert.equal(projection.links[0].compressedSegment.orderedAges[0].kind, 'source-backed');
});

test('visible reduction compresses a partially expanded unary chain to its branching destination', () => {
  const hypothesis = {
    nodes: [
      { id: 'root', type: 'internal', children: ['start', 'side'] },
      { id: 'start', type: 'internal', parentId: 'root', children: ['middle'] },
      { id: 'middle', type: 'internal', parentId: 'start', children: ['branch'] },
      { id: 'branch', type: 'internal', parentId: 'middle', children: ['a', 'b'] },
      { id: 'side', type: 'terminal', parentId: 'root', children: [] },
      { id: 'a', type: 'terminal', parentId: 'branch', children: [] },
      { id: 'b', type: 'terminal', parentId: 'branch', children: [] },
    ],
  };
  const links = [
    ['root', 'start'],
    ['start', 'middle'],
    ['middle', 'branch'],
    ['root', 'side'],
    ['branch', 'a'],
    ['branch', 'b'],
  ].map(([sourceId, targetId]) => ({ sourceId, targetId }));
  const reducedProjection = buildReducedGraphProjection({ hypothesis });

  const partial = projectVisibleReducedGraph({
    nodes: hypothesis.nodes,
    links,
    visibleNodeIds: new Set(['root', 'start', 'middle', 'side']),
    reducedProjection,
  });

  assert.deepEqual(
    partial.links.map(link => `${link.sourceId}-${link.targetId}:${link.type || 'biological'}`),
    ['root-side:biological', 'root-branch:compressed']
  );
  assert.equal(partial.links.filter(link => link.type === 'compressed').length, 1);
  assert.deepEqual(
    [...partial.visibleNodeIds],
    ['root', 'side', 'branch']
  );

  const complete = projectVisibleReducedGraph({
    nodes: hypothesis.nodes,
    links,
    visibleNodeIds: new Set(['root', 'start', 'middle', 'branch', 'side']),
    reducedProjection,
  });

  assert.deepEqual([...complete.visibleNodeIds], ['root', 'branch', 'side']);
  assert.deepEqual(
    complete.links.map(link => `${link.sourceId}-${link.targetId}:${link.type || 'biological'}`),
    ['root-side:biological', 'root-branch:compressed']
  );
  assert.deepEqual(
    complete.links.find(link => link.type === 'compressed').compressedSegment.originalEdges
      .map(edge => `${edge.sourceId}-${edge.targetId}`),
    ['root-start', 'start-middle', 'middle-branch']
  );
});

test('visible reduction is deterministic and does not duplicate links when rebuilt', () => {
  const hypothesis = {
    nodes: [
      { id: 'root', type: 'internal', children: ['a'] },
      { id: 'a', type: 'internal', parentId: 'root', children: ['b'] },
      { id: 'b', type: 'internal', parentId: 'a', children: ['leaf'] },
      { id: 'leaf', type: 'terminal', parentId: 'b', children: [] },
    ],
  };
  const links = [
    { sourceId: 'root', targetId: 'a' },
    { sourceId: 'a', targetId: 'b' },
    { sourceId: 'b', targetId: 'leaf' },
  ];
  const reducedProjection = buildReducedGraphProjection({ hypothesis });
  const args = {
    nodes: hypothesis.nodes,
    links,
    visibleNodeIds: new Set(hypothesis.nodes.map(node => node.id)),
    reducedProjection,
  };

  const first = projectVisibleReducedGraph(args);
  const second = projectVisibleReducedGraph(args);
  const keys = projection => projection.links.map(link =>
    `${link.sourceId}|${link.targetId}|${link.type || 'biological'}`
  );

  assert.deepEqual(keys(second), keys(first));
  assert.equal(new Set(keys(second)).size, second.links.length);
  assert.equal(second.links.find(link => link.sourceId === 'root').targetId, 'leaf');
});

test('complete unary chains stop at leaves and polytomies while preserving ordered paths', () => {
  const hypothesis = {
    nodes: [
      { id: 'root', type: 'internal', parentId: null, children: ['u1', 'p1'] },
      { id: 'u1', type: 'internal', parentId: 'root', children: ['u2'] },
      { id: 'u2', type: 'internal', parentId: 'u1', children: ['u3'] },
      { id: 'u3', type: 'internal', parentId: 'u2', children: ['leaf'] },
      { id: 'leaf', type: 'terminal', parentId: 'u3', children: [] },
      { id: 'p1', type: 'internal', parentId: 'root', children: ['p2'] },
      { id: 'p2', type: 'internal', parentId: 'p1', children: ['poly'] },
      { id: 'poly', type: 'internal', parentId: 'p2', children: ['a', 'b', 'c'] },
      { id: 'a', type: 'terminal', parentId: 'poly', children: [] },
      { id: 'b', type: 'terminal', parentId: 'poly', children: [] },
      { id: 'c', type: 'terminal', parentId: 'poly', children: [] },
    ],
  };
  const correspondenceEvidence = {
    nodes: {
      root: { correspondences: [{ evidence_id: 'root', review_status: 'candidate', name: 'Root' }] },
      u1: { correspondences: [{ evidence_id: 'u1', review_status: 'candidate', name: 'U1' }] },
      u2: { correspondences: [{ evidence_id: 'u2', review_status: 'candidate', name: 'U2' }] },
      u3: { correspondences: [{ evidence_id: 'u3', review_status: 'candidate', name: 'U3' }] },
      leaf: { correspondences: [{ evidence_id: 'leaf', review_status: 'candidate', name: 'Leaf' }] },
      p1: { correspondences: [{ evidence_id: 'p1', review_status: 'candidate', name: 'P1' }] },
      p2: { correspondences: [{ evidence_id: 'p2', review_status: 'candidate', name: 'P2' }] },
      poly: { correspondences: [{ evidence_id: 'poly', review_status: 'candidate', name: 'Poly' }] },
    },
  };
  const reduced = buildReducedGraphProjection({ hypothesis, correspondenceEvidence });
  const leafSegment = reduced.segments.find(segment => segment.destinationId === 'leaf');
  const polySegment = reduced.segments.find(segment => segment.destinationId === 'poly');

  assert.deepEqual(leafSegment.originalNodeIds, ['root', 'u1', 'u2', 'u3', 'leaf']);
  assert.deepEqual(leafSegment.compressedNodeIds, ['u1', 'u2', 'u3']);
  assert.deepEqual(polySegment.originalNodeIds, ['root', 'p1', 'p2', 'poly']);
  assert.deepEqual(polySegment.compressedNodeIds, ['p1', 'p2']);
  assert.deepEqual(
    leafSegment.taxonomicSequence.map(item => item.nodeId),
    ['root', 'u1', 'u2', 'u3', 'leaf']
  );
  assert.deepEqual(
    polySegment.originalEdges.map(edge => `${edge.sourceId}-${edge.targetId}`),
    ['root-p1', 'p1-p2', 'p2-poly']
  );

  const canonicalLinks = hypothesis.nodes.flatMap(node =>
    (node.children || []).map(childId => ({ sourceId: node.id, targetId: childId }))
  );
  const projected = projectVisibleReducedGraph({
    nodes: hypothesis.nodes,
    links: canonicalLinks,
    visibleNodeIds: new Set(['root', 'p1', 'poly', 'a', 'b', 'c']),
    reducedProjection: reduced,
  });
  assert.deepEqual(
    [...projected.visibleNodeIds],
    ['root', 'poly', 'a', 'b', 'c']
  );
  assert.deepEqual(
    projected.links.filter(link => link.sourceId === 'poly')
      .map(link => link.targetId),
    ['a', 'b', 'c']
  );
});

test('unary traversal uses children to select the actual terminal destination', () => {
  const hypothesis = {
    nodes: [
      { id: 'root', type: 'internal', parentId: null, children: ['u1'] },
      { id: 'u1', type: 'terminal', parentId: 'root', children: ['u2'] },
      { id: 'u2', type: 'internal', parentId: 'u1', children: ['leaf'] },
      { id: 'leaf', type: 'internal', parentId: 'u2', children: [] },
    ],
  };
  const [segment] = buildUnaryCompressionProjection(hypothesis);

  assert.equal(segment.destinationId, 'leaf');
  assert.deepEqual(segment.originalNodeIds, ['root', 'u1', 'u2', 'leaf']);
  assert.deepEqual(segment.compressedNodeIds, ['u1', 'u2']);
  assert.deepEqual(
    segment.originalEdges.map(edge => `${edge.sourceId}-${edge.targetId}`),
    ['root-u1', 'u1-u2', 'u2-leaf']
  );
});

test('repeated partial expansion and collapse always yield the same complete reduced chain', () => {
  const hypothesis = {
    nodes: [
      { id: 'root', type: 'internal', parentId: null, children: ['u1'] },
      { id: 'u1', type: 'internal', parentId: 'root', children: ['u2'] },
      { id: 'u2', type: 'internal', parentId: 'u1', children: ['branch'] },
      { id: 'branch', type: 'internal', parentId: 'u2', children: ['a', 'b'] },
      { id: 'a', type: 'terminal', parentId: 'branch', children: [] },
      { id: 'b', type: 'terminal', parentId: 'branch', children: [] },
    ],
  };
  const canonicalLinks = [
    ['root', 'u1'],
    ['u1', 'u2'],
    ['u2', 'branch'],
    ['branch', 'a'],
    ['branch', 'b'],
  ].map(([sourceId, targetId]) => ({ sourceId, targetId }));
  const reduced = buildReducedGraphProjection({ hypothesis });
  const project = visibleNodeIds => projectVisibleReducedGraph({
    nodes: hypothesis.nodes,
    links: canonicalLinks,
    visibleNodeIds,
    reducedProjection: reduced,
  });

  for (const visibleIds of [
    ['root', 'u1'],
    ['root', 'u1', 'u2'],
    ['root', 'u1', 'u2', 'branch'],
    ['root', 'u1', 'u2', 'branch', 'a', 'b'],
  ]) {
    const projected = project(new Set(visibleIds));
    assert.deepEqual([...projected.visibleNodeIds], ['root', ...(visibleIds.includes('a') ? ['branch', 'a', 'b'] : ['branch'])]);
    assert.ok(projected.links.some(link =>
      link.type === 'compressed'
      && link.sourceId === 'root'
      && link.targetId === 'branch'
    ));
  }

  assert.deepEqual([...project(new Set(['root'])).visibleNodeIds], ['root']);
  assert.deepEqual([...project(new Set(['root', 'u1'])).visibleNodeIds], ['root', 'branch']);
});

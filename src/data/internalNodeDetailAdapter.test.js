import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInternalNodeDetail } from './internalNodeDetailAdapter.js';

const sourceNodeMap = {
  nodes: [
    { working_node_id: 'pan', source_path: 'root/pan' },
    { working_node_id: 'internal-1', source_path: 'root/test' },
  ],
};

function fixture(overrides = {}) {
  return {
    workingNodeId: 'internal-1',
    workingNode: { id: 'internal-1', type: 'internal', children: ['a', 'b'] },
    sourceNodeMap,
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: 'internal-1',
        directSourcePathMapping: {
          fullTreePersistentNodeId: 'full-1',
          sourcePath: 'root/test',
        },
      }],
    },
    nodeMetrics: {
      entries: [
        {
          persistent_id: 'full-1',
          source_key: 'tt6:test:root/test',
          descendant_terminal_count: 2,
          root_to_node_raw: 100,
          node_to_tip_raw_min: 10,
          node_to_tip_raw_max: 10,
          conditional_age_position_raw: 110,
        },
      ],
    },
    correspondenceEvidence: null,
    divergenceData: null,
    ...overrides,
  };
}

test('ordinary unnamed internal node exposes metrics only', () => {
  const detail = buildInternalNodeDetail(fixture());
  assert.equal(detail.descendantTerminalCount, 2);
  assert.equal(detail.immediateChildren, 2);
  assert.equal(detail.isPolytomy, false);
  assert.equal(detail.rootToNodeRaw, 100);
  assert.equal(detail.nodeToTipRawMin, 10);
  assert.equal(detail.conditionalAgePositionRaw, 110);
  assert.equal(detail.reconciliation, null);
  assert.equal(detail.taxonomyCandidates.length, 0);
  assert.equal(detail.estimates.length, 0);
});

test('general taxonomic treatment adds concept path, scope, and alternatives', () => {
  const detail = buildInternalNodeDetail({
    ...fixture(),
    workingNodeId: 'ancestor_ideal_cetacea',
    workingNode: { id: 'ancestor_ideal_cetacea', type: 'internal', children: ['tax_ideal_orca'] },
    taxonomicConceptData: {
      concepts: [
        { concept_id: 'tax_ideal_root', name: 'Tetrapoda', rank: 'superclass', parent_concept_id: null },
        { concept_id: 'tax_ideal_placentalia', name: 'Placentalia', rank: 'infraclass', parent_concept_id: 'tax_ideal_root' },
        { concept_id: 'tax_ideal_cetacea', name: 'Cetacea', rank: 'order', parent_concept_id: 'tax_ideal_placentalia' },
      ],
    },
    nodeTaxonomicTreatmentData: {
      nodes: {
        ancestor_ideal_cetacea: {
          treatment: 'scoped_association',
          concept_id: 'tax_ideal_cetacea',
          relationship_type: 'node_association',
          review_status: 'provisional',
          scope: 'Cetacea association; crown/scope remains scoped',
        },
      },
    },
    taxonomyMappingData: {
      mappings: [{
        target_node_id: 'ancestor_ideal_cetacea',
        mapping_id: 'mapping-cetacea',
        relationship_type: 'node_association',
        review_status: 'provisional',
        concept: { rank: 'order', name: 'Cetacea' },
        scope: 'Scoped fictional association',
      }],
    },
    alternativeClassificationData: {
      providers: {
        provider_alt: {
          release: 'ALT-IDEAL-2026',
          disagreements: [{
            taxon_id: 'ancestor_ideal_cetacea',
            kind: 'equivalent_rank_disagreement',
            reference: { rank: 'order', name: 'Cetacea' },
            alternative: { rank: 'order', name: 'Artiodactyla' },
            qualification: 'Provider disagreement retained',
          }],
        },
      },
    },
  });
  assert.equal(detail.taxonomicTreatment.treatment, 'scoped_association');
  assert.equal(detail.taxonomicTreatment.concept.name, 'Cetacea');
  assert.deepEqual(
    detail.taxonomicTreatment.conceptPath.map(item => item.name),
    ['Tetrapoda', 'Placentalia', 'Cetacea']
  );
  assert.equal(detail.taxonomicTreatment.reviewStatus, 'provisional');
  assert.equal(detail.taxonomicTreatment.alternatives[0].alternative.name, 'Artiodactyla');
});

test('exact sampled-descendant-set match remains a candidate relationship', () => {
  const detail = buildInternalNodeDetail(fixture({
    reconciliation: {
      internalNodeRecords: [
        {
          workingNodeId: 'internal-1',
          directSourcePathMapping: {
            fullTreePersistentNodeId: 'full-1',
            sourcePath: 'root/pan',
            mappingStatus: 'exact_source_path',
          },
          sampledMrcaRelationship: {
            fullTreeMrcaPersistentNodeId: 'full-1',
            workingSampledDescendantCount: 2,
            fullTreeMrcaDescendantCount: 2,
            additionalFullTreeDescendantCount: 0,
            relationshipClass: 'exact_descendant_set_match',
            limitation: 'Sampled descendants only.',
          },
          exactDescendantSetMatches: [{
            fullTreePersistentNodeId: 'full-1',
            matchingDescendantCount: 2,
            relationshipClass: 'exact_descendant_set_match',
          }],
        },
      ],
    },
  }));
  assert.equal(detail.reconciliation.relationshipClass, 'exact_descendant_set_match');
  assert.equal(detail.reconciliation.additionalFullTreeDescendantCount, 0);
  assert.equal(detail.reconciliation.exactMatches[0].fullTreePersistentNodeId, 'full-1');
});

test('MRCA with extras reports working and full descendant counts', () => {
  const detail = buildInternalNodeDetail(fixture({
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: 'internal-1',
        directSourcePathMapping: { fullTreePersistentNodeId: 'full-1', sourcePath: 'root/mrca' },
        sampledMrcaRelationship: {
          fullTreeMrcaPersistentNodeId: 'full-1',
          workingSampledDescendantCount: 2,
          fullTreeMrcaDescendantCount: 12,
          additionalFullTreeDescendantCount: 10,
          relationshipClass: 'full_tree_mrca_with_extra_descendants',
          limitation: 'MRCA of sampled descendants only.',
        },
        exactDescendantSetMatches: [],
      }],
    },
  }));
  assert.equal(detail.reconciliation.workingSampledDescendantCount, 2);
  assert.equal(detail.reconciliation.fullTreeMrcaDescendantCount, 12);
  assert.equal(detail.reconciliation.additionalFullTreeDescendantCount, 10);
});

test('taxonomy evidence is candidate-only and preserves provider provenance', () => {
  const detail = buildInternalNodeDetail(fixture({
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: 'internal-1',
        directSourcePathMapping: { fullTreePersistentNodeId: 'full-1', sourcePath: 'root/test' },
        taxonomyEvidenceRefs: ['node-correspondence-evidence.json::corr:NCBI:order:Crocodylia'],
        sampledMrcaRelationship: {
          fullTreeMrcaPersistentNodeId: 'full-1',
          workingSampledDescendantCount: 8,
          fullTreeMrcaDescendantCount: 25,
          additionalFullTreeDescendantCount: 17,
          relationshipClass: 'full_tree_mrca_with_extra_descendants',
          limitation: 'Sampled descendants only.',
        },
        exactDescendantSetMatches: [],
      }],
    },
    correspondenceEvidence: {
      nodes: {
        'internal-1': {
          correspondences: [{
            evidence_id: 'corr:NCBI:order:Crocodylia',
            provider: 'NCBI',
            release: 'Taxdump snapshot',
            rank: 'order',
            name: 'Crocodylia',
            review_status: 'candidate',
            member_terminal_count: 8,
            diagnostics: [],
          }],
        },
      },
    },
  }));
  assert.equal(detail.taxonomyCandidates.length, 1);
  assert.equal(detail.taxonomyCandidates[0].reviewStatus, 'candidate');
  assert.equal(detail.taxonomyCandidates[0].name, 'Crocodylia');
});

test('multiple estimates and uncertainty remain separate candidate evidence', () => {
  const detail = buildInternalNodeDetail(fixture({
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: 'internal-1',
        directSourcePathMapping: { fullTreePersistentNodeId: 'full-1', sourcePath: 'root/mrca' },
        sampledMrcaRelationship: {
          fullTreeMrcaPersistentNodeId: 'full-1',
          workingSampledDescendantCount: 2,
          fullTreeMrcaDescendantCount: 2,
          additionalFullTreeDescendantCount: 0,
          relationshipClass: 'exact_descendant_set_match',
          limitation: 'Sampled descendants only.',
        },
        exactDescendantSetMatches: [],
      }],
    },
    divergenceData: {
      estimates: {
        'phylo_working_314:internal-1': {
          estimates: [
            {
              sourceId: 'study:1',
              centralEstimate: 10,
              unit: 'Ma',
              uncertaintyLower: 8,
              uncertaintyUpper: 12,
              uncertaintyType: 'source-specific',
              source: 'Published study',
              statisticDetail: 'study estimate',
              interpretation: 'published_study_estimate',
              correspondence: {},
              preferred: false,
            },
            {
              sourceId: 'timetree:adjusted',
              centralEstimate: 11,
              unit: 'Ma',
              source: 'TimeTree',
              statisticDetail: 'TimeTree adjusted age',
              interpretation: 'synthesized',
              preferred: true,
            },
          ],
        },
      },
    },
  }));
  assert.equal(detail.estimates.length, 2);
  assert.equal(detail.estimates[0].uncertaintyLower, 8);
  assert.equal(detail.estimates[0].uncertaintyUpper, 12);
  assert.equal(detail.estimates[0].candidateStatus, 'candidate');
  assert.equal(detail.estimates.every(e => e.preferred || e.preferred === false), true);
  assert.equal(detail.estimates[0].unit, 'Ma');
  assert.equal(detail.estimates[1].estimateType, 'adjusted_age');
});

test('no estimate evidence and terminal behavior remain represented', () => {
  const internal = buildInternalNodeDetail(fixture());
  assert.equal(internal.estimates.length, 0);
  assert.equal(internal.rawBranchLengthUnits, 'unverified');
  assert.equal(internal.temporalStatus, 'raw_temporal_context');
});

test('summary exposes rounded exact adjusted age and candidate taxonomy qualification', () => {
  const detail = buildInternalNodeDetail(fixture({
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: 'internal-1',
        directSourcePathMapping: { fullTreePersistentNodeId: 'full-1', sourcePath: 'root/test' },
        taxonomyEvidenceRefs: ['node-correspondence-evidence.json::corr:NCBI:order:Crocodylia'],
        sampledMrcaRelationship: {
          fullTreeMrcaPersistentNodeId: 'full-1',
          workingSampledDescendantCount: 8,
          fullTreeMrcaDescendantCount: 25,
          additionalFullTreeDescendantCount: 17,
          relationshipClass: 'full_tree_mrca_with_extra_descendants',
          limitation: 'Sampled descendants only.',
        },
        exactDescendantSetMatches: [],
      }],
    },
    correspondenceEvidence: {
      nodes: {
        'internal-1': {
          correspondences: [{
            evidence_id: 'corr:NCBI:order:Crocodylia',
            provider: 'NCBI',
            release: 'Taxdump',
            rank: 'order',
            name: 'Crocodylia',
            review_status: 'candidate',
            member_terminal_count: 8,
            diagnostics: [],
          }],
        },
      },
    },
    divergenceData: {
      estimates: {
        'phylo_working_314:internal-1': {
          estimates: [{
            sourceId: 'timetree:adjusted_age',
            centralEstimate: 19.6,
            unit: 'Ma',
            estimateType: 'adjusted_age',
            correspondence: { grade: 'exact_sampled_node' },
            preferred: true,
          }],
        },
      },
    },
  }));
  assert.equal(detail.summary.defaultAge, '~20 Ma');
  assert.equal(detail.summary.taxonomicStatus, 'Candidate');
  assert.deepEqual(detail.summary.taxonomicPath, ['Crocodylia']);
  assert.match(detail.summary.qualification, /additional descendants/);
});

test('Pan unary node keeps direct and exact relationships separate', () => {
  const panId = 'ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0_1';
  const detail = buildInternalNodeDetail(fixture({
    workingNodeId: panId,
    workingNode: { id: panId, type: 'internal', children: ['pan-child'] },
    reconciliation: {
      internalNodeRecords: [{
        workingNodeId: panId,
        directSourcePathMapping: {
          fullTreePersistentNodeId: 'pe:phylogeny-node:d91766be-cfd7-4fca-9559-7e46328b3bf8',
          sourcePath: 'root/pan',
        },
        sampledMrcaRelationship: {
          fullTreeMrcaPersistentNodeId: 'pe:phylogeny-node:40c6e9a8-b825-4ef0-8d2a-f9a7b6dd17f9',
          workingSampledDescendantCount: 2,
          fullTreeMrcaDescendantCount: 2,
          additionalFullTreeDescendantCount: 0,
          relationshipClass: 'exact_descendant_set_match',
          limitation: 'Sampled descendants only.',
        },
        exactDescendantSetMatches: [{
          fullTreePersistentNodeId: 'pe:phylogeny-node:40c6e9a8-b825-4ef0-8d2a-f9a7b6dd17f9',
          matchingDescendantCount: 2,
          relationshipClass: 'exact_descendant_set_match',
        }],
      }],
    },
  }));
  assert.equal(
    detail.fullTreePersistentNodeId,
    'pe:phylogeny-node:d91766be-cfd7-4fca-9559-7e46328b3bf8'
  );
  assert.equal(
    detail.reconciliation.exactMatches[0].fullTreePersistentNodeId,
    'pe:phylogeny-node:40c6e9a8-b825-4ef0-8d2a-f9a7b6dd17f9'
  );
  assert.notEqual(
    detail.fullTreePersistentNodeId,
    detail.reconciliation.exactMatches[0].fullTreePersistentNodeId
  );
});

test('candidate, provisional, rejected, unresolved, and traceable accepted statuses remain distinct', () => {
  const baseItem = {
    evidence_id: 'corr:test',
    provider: 'TEST',
    release: 'test release',
    rank: 'order',
    name: 'Testus',
  };
  const correspondenceEvidence = {
    nodes: {
      'internal-1': {
        correspondences: [
          { ...baseItem, evidence_id: 'corr:candidate', review_status: 'candidate' },
          { ...baseItem, evidence_id: 'corr:provisional', review_status: 'provisional' },
          { ...baseItem, evidence_id: 'corr:rejected', review_status: 'rejected' },
          { ...baseItem, evidence_id: 'corr:unresolved', review_status: 'unresolved' },
          { ...baseItem, evidence_id: 'corr:accepted', review_status: 'candidate' },
        ],
      },
    },
    review_decisions: [{
      decision_id: 'decision:accepted:1',
      evidence_id: 'corr:accepted',
      node_id: 'internal-1',
      provider: 'TEST',
      release: 'test release',
      rank: 'order',
      name: 'Testus',
      review_status: 'accepted',
    }],
  };
  const reconciliation = {
    internalNodeRecords: [{
      workingNodeId: 'internal-1',
      directSourcePathMapping: { fullTreePersistentNodeId: 'full-1', sourcePath: 'root/test' },
      taxonomyEvidenceRefs: [
        'node-correspondence-evidence.json::corr:candidate',
        'node-correspondence-evidence.json::corr:provisional',
        'node-correspondence-evidence.json::corr:rejected',
        'node-correspondence-evidence.json::corr:unresolved',
        'node-correspondence-evidence.json::corr:accepted',
      ],
      sampledMrcaRelationship: {
        fullTreeMrcaPersistentNodeId: 'full-1',
        workingSampledDescendantCount: 2,
        fullTreeMrcaDescendantCount: 2,
        additionalFullTreeDescendantCount: 0,
        relationshipClass: 'exact_descendant_set_match',
        limitation: 'Sampled descendants only.',
      },
      exactDescendantSetMatches: [],
    }],
  };
  const detail = buildInternalNodeDetail({
    ...fixture({
      correspondenceEvidence,
      reconciliation,
    }),
  });
  const statuses = new Map(detail.taxonomyCandidates.map(item => [item.evidenceId, item]));
  assert.equal(statuses.get('corr:candidate').reviewStatus, 'candidate');
  assert.equal(statuses.get('corr:provisional').reviewStatus, 'provisional');
  assert.equal(statuses.get('corr:rejected').reviewStatus, 'rejected');
  assert.equal(statuses.get('corr:unresolved').reviewStatus, 'unresolved');
  assert.equal(statuses.get('corr:accepted').reviewStatus, 'accepted');
  assert.equal(statuses.get('corr:accepted').traceableDecisionId, 'decision:accepted:1');
});

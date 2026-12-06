import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePersistentNodeIdentity,
  resolveNodeAgeLabel,
  resolveNodeTaxonomyLabel,
  resolveNodeLinkTemporalDistance,
  resolveNodeTemporalPosition,
  scaleTemporalDistance,
  TEMPORAL_DISTANCE_BINDING,
  RESOLUTION_STATES,
  AGE_LABEL_BINDING,
  TAXONOMY_LABEL_BINDING,
} from './ResolvedScientificInputs.js';
import { getNodeTemporalLabel } from '../visualization/displayProjection.js';
import { getTaxonomyLabel } from '../visualization/displayProjection.js';

const reconciliationFixture = workingNodeId => ({
  internalNodeRecords: [{
    workingNodeId,
    directSourcePathMapping: {
      fullTreePersistentNodeId: 'pe:phylogeny-node:full-1',
      sourcePath: 'root/1',
    },
  }],
});

test('age-label binding exposes a stable minimal contract', () => {
  assert.equal(AGE_LABEL_BINDING.bindingId, 'node.ageLabel');
  assert.equal(AGE_LABEL_BINDING.targetProperty, 'node.ageLabel');
  assert.ok(RESOLUTION_STATES.includes('resolved'));
  assert.ok(RESOLUTION_STATES.includes('conflict'));
  assert.deepEqual(AGE_LABEL_BINDING.eligibleCorrespondenceGrades, ['exact_sampled_node']);
});

test('stored node.age_ma is source-reported and formatted exactly', () => {
  const resolved = resolveNodeAgeLabel({ nodeId: 'root', legacyAgeMa: 352.08192 });
  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.interpretation.kind, 'source_reported');
  assert.equal(resolved.result.value, 352.08192);
  assert.equal(resolved.result.text, '~352 Ma');
  assert.equal(resolved.result.unit, 'Ma');
});

test('exact single adjusted age resolves as adjusted with provenance', () => {
  const resolved = resolveNodeAgeLabel({
    nodeId: 'ancestor_working_root',
    reconciliation: reconciliationFixture('ancestor_working_root'),
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          ancestor_working_root: [{
            sourceId: 'andrias:pairwise:adjusted_age',
            centralEstimate: 19.6,
            sourceDatasetRef: 'estimate_inventory.jsonl',
            correspondence: { grade: 'exact_sampled_node', limitations: 'qualified' },
          }],
        },
      },
    },
  });
  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.interpretation.kind, 'adjusted');
  assert.equal(resolved.result.value, 19.6);
  assert.equal(resolved.result.text, '~20 Ma');
  assert.equal(resolved.interpretation.inputSourceRefs[0].sourceId, 'andrias:pairwise:adjusted_age');
  assert.equal(resolved.interpretation.mappingRefs[0].persistentNodeId, 'pe:phylogeny-node:full-1');
});

test('multiple qualifying adjusted ages remain a conflict', () => {
  const resolved = resolveNodeAgeLabel({
    nodeId: 'ancestor_working_root',
    reconciliation: reconciliationFixture('ancestor_working_root'),
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          ancestor_working_root: [
            { sourceId: 'a:adjusted_age', centralEstimate: 10, correspondence: { grade: 'exact_sampled_node' } },
            { sourceId: 'b:adjusted_age', centralEstimate: 20, correspondence: { grade: 'exact_sampled_node' } },
          ],
        },
      },
    },
  });
  assert.equal(resolved.diagnostic.state, 'conflict');
  assert.equal(resolved.result, null);
  assert.equal(resolved.interpretation.kind, 'adjusted');
  assert.equal(resolved.interpretation.inputSourceRefs.length, 2);
});

test('non-exact correspondence is not eligible for adjusted-age selection', () => {
  const resolved = resolveNodeAgeLabel({
    nodeId: 'working-1',
    reconciliation: reconciliationFixture('working-1'),
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          'working-1': [{
            sourceId: 'a:adjusted_age',
            centralEstimate: 10,
            correspondence: { grade: 'partial' },
          }],
        },
      },
    },
  });
  assert.equal(resolved.diagnostic.state, 'missing');
  assert.equal(resolved.result, null);
});

test('conditional position remains separate and qualified', () => {
  const resolved = resolveNodeAgeLabel({
    nodeId: 'working-1',
    reconciliation: reconciliationFixture('working-1'),
    nodeMetrics: {
      entries: [{
        persistent_id: 'pe:phylogeny-node:full-1',
        conditional_age_position_raw: 44.25,
        conditional_age_status: 'derived_under_unverified_assumptions',
      }],
    },
  });
  assert.equal(resolved.interpretation.kind, 'conditional_position');
  assert.equal(resolved.result.unit, 'unverified_source_units');
  assert.equal(resolved.result.text, 'Conditional position: 44.25');
  assert.match(resolved.interpretation.qualification, /Not geological Ma/);
});

test('missing temporal information is explicitly missing', () => {
  const resolved = resolveNodeAgeLabel({ nodeId: 'missing-node' });
  assert.equal(resolved.diagnostic.state, 'missing');
  assert.equal(resolved.result, null);
});

test('rejected, unresolved, and provisional mappings have distinct diagnostics', () => {
  const rejected = resolveNodeAgeLabel({
    nodeId: 'node',
    mapping: { reviewStatus: 'rejected' },
  });
  const unresolved = resolveNodeAgeLabel({
    nodeId: 'node',
    mapping: { reviewStatus: 'unresolved' },
  });
  const provisional = resolveNodeAgeLabel({
    nodeId: 'node',
    mapping: { reviewStatus: 'provisional' },
  });
  assert.equal(rejected.diagnostic.state, 'rejected');
  assert.equal(unresolved.diagnostic.state, 'unmapped');
  assert.equal(provisional.diagnostic.state, 'provisional');
});

test('invalid and non-finite values are invalid or missing, never displayed', () => {
  const invalid = resolveNodeAgeLabel({
    nodeId: 'ancestor',
    reconciliation: reconciliationFixture('ancestor'),
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          ancestor: [{
            sourceId: 'a:adjusted_age',
            centralEstimate: Infinity,
            correspondence: { grade: 'exact_sampled_node' },
          }],
        },
      },
    },
  });
  assert.equal(invalid.diagnostic.state, 'missing');
});

test('working-node identities resolve to persistent full-tree targets', () => {
  const identity = resolvePersistentNodeIdentity(
    'ancestor_working_root',
    reconciliationFixture('ancestor_working_root')
  );
  assert.equal(identity.workingNodeId, 'ancestor_working_root');
  assert.equal(identity.persistentNodeId, 'pe:phylogeny-node:full-1');
});

function legacyAndNew({ nodeId, legacyAgeMa, nodeMetrics, reconciliation, divergenceData, mapping }) {
  const legacy = getNodeTemporalLabel(nodeId, {
    legacyAgeMa,
    nodeMetrics,
    reconciliation,
    divergenceData,
  });
  const resolved = resolveNodeAgeLabel({
    nodeId,
    legacyAgeMa,
    nodeMetrics,
    reconciliation,
    divergenceData,
    mapping,
  });
  return { legacy, resolved };
}

test('shadow: stored age_ma old and resolved outputs are behavior-equivalent', () => {
  const { legacy, resolved } = legacyAndNew({ nodeId: 'root', legacyAgeMa: 352.08192 });
  assert.equal(resolved.result.text, legacy.text);
  assert.equal(resolved.result.value, legacy.originalValue);
  assert.equal(resolved.interpretation.kind === 'source_reported', legacy.kind === 'source-backed');
  assert.equal(resolved.interpretation.units, 'Ma');
  assert.equal(resolved.interpretation.qualification, legacy.qualification);
});

test('shadow: adjusted age old and resolved outputs are behavior-equivalent', () => {
  const context = {
    nodeId: 'working-1',
    reconciliation: reconciliationFixture('working-1'),
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          'working-1': [{
            sourceId: 'test:adjusted_age',
            centralEstimate: 19.6,
            sourceDatasetRef: 'inventory',
            correspondence: { grade: 'exact_sampled_node', limitations: 'qualified' },
          }],
        },
      },
    },
  };
  const { legacy, resolved } = legacyAndNew(context);
  assert.equal(resolved.result.text, legacy.text);
  assert.equal(resolved.result.value, legacy.originalValue);
  assert.equal(resolved.interpretation.kind, 'adjusted');
  assert.equal(legacy.kind, 'source-backed');
  assert.equal(resolved.interpretation.mappingRefs.length, 1);
  assert.equal(resolved.interpretation.mappingRefs[0].persistentNodeId, 'pe:phylogeny-node:full-1');
});

test('shadow: conditional position old and resolved outputs are behavior-equivalent', () => {
  const nodeMetrics = {
    entries: [{
      persistent_id: 'pe:phylogeny-node:full-1',
      conditional_age_position_raw: 44.25,
      conditional_age_status: 'derived_under_unverified_assumptions',
    }],
  };
  const reconciliation = reconciliationFixture('working-1');
  const { legacy, resolved } = legacyAndNew({
    nodeId: 'pe:phylogeny-node:full-1',
    nodeMetrics,
    reconciliation,
  });
  assert.equal(resolved.result.text, legacy.text);
  assert.equal(resolved.result.value, legacy.originalValue);
  assert.equal(resolved.interpretation.kind, 'conditional_position');
  assert.equal(resolved.result.unit, 'unverified_source_units');
  assert.equal(resolved.interpretation.qualification, legacy.qualification);
  assert.equal(legacy.kind, 'conditional');
});

test('shadow: missing and multiple adjusted-age old/new behavior stays suppressed', () => {
  const base = {
    nodeId: 'working-1',
    reconciliation: reconciliationFixture('working-1'),
  };
  for (const estimates of [
    [],
    [
      { sourceId: 'a:adjusted_age', centralEstimate: 10, correspondence: { grade: 'exact_sampled_node' } },
      { sourceId: 'b:adjusted_age', centralEstimate: 20, correspondence: { grade: 'exact_sampled_node' } },
    ],
  ]) {
    const divergenceData = {
      divergenceEstimates: {
        phylo_working_314: { 'working-1': estimates },
      },
    };
    const { legacy, resolved } = legacyAndNew({ ...base, divergenceData });
    if (estimates.length === 0) {
      assert.equal(resolved.result, null);
      assert.equal(legacy, null);
      assert.equal(resolved.diagnostic.state, 'missing');
    } else {
      assert.equal(resolved.result, null);
      assert.equal(legacy, null);
      assert.equal(resolved.diagnostic.state, 'conflict');
    }
  }
});

test('taxonomy-label binding exposes provider, release, mapping, and formatting policy', () => {
  assert.equal(TAXONOMY_LABEL_BINDING.bindingId, 'node.taxonomyLabel');
  assert.equal(TAXONOMY_LABEL_BINDING.targetProperty, 'node.taxonomyLabel');
  assert.equal(TAXONOMY_LABEL_BINDING.sourceSelection.provider, 'col_base');
  assert.ok(TAXONOMY_LABEL_BINDING.eligibleMappingTypes.includes('terminal_representation'));
  assert.ok(TAXONOMY_LABEL_BINDING.eligibleMappingTypes.includes('clade_correspondence'));
  assert.ok(TAXONOMY_LABEL_BINDING.eligibleMappingTypes.includes('node_association'));
});

test('terminal provider classification resolves only for the selected provider', () => {
  const resolved = resolveNodeTaxonomyLabel({
    nodeId: 'tax_working_1',
    taxonId: 'tax_working_1',
    nodeType: 'terminal',
    terminalClassifications: {
      terminals: {
        tax_working_1: {
          sources: {
            col_base: {
              release: 'COL26.10, dataset 316595, issued 2026-10-14',
              path: [
                { rank: 'class', name: 'Mammalia' },
                { rank: 'order', name: 'Primates' },
              ],
            },
            NCBI: {
              release: 'NCBI test release',
              path: [{ rank: 'order', name: 'NCBI Primates' }],
            },
          },
        },
      },
    },
  });
  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.result.name, 'Primates');
  assert.equal(resolved.result.rank, 'order');
  assert.equal(resolved.result.provider, 'col_base');
  assert.equal(resolved.interpretation.kind, 'terminal_representation');
  assert.equal(resolved.interpretation.mappingRefs.length, 0);
});

test('terminal with no selected-provider classification is missing, not substituted', () => {
  const resolved = resolveNodeTaxonomyLabel({
    nodeId: 'tax_working_2',
    taxonId: 'tax_working_2',
    nodeType: 'terminal',
    terminalClassifications: {
      terminals: {
        tax_working_2: {
          sources: {
            NCBI: {
              path: [{ rank: 'order', name: 'NCBI Order' }],
            },
          },
        },
      },
    },
  });
  assert.equal(resolved.diagnostic.state, 'missing');
  assert.equal(resolved.result, null);
});

test('accepted exact sampled-descendant correspondence resolves plainly', () => {
  const resolved = resolveNodeTaxonomyLabel({
    nodeId: 'node-1',
    nodeType: 'internal',
    correspondenceEvidence: {
      review_decisions: [{
        evidence_id: 'corr:1',
        decision_id: 'decision:1',
        review_status: 'accepted',
      }],
      nodes: {
        'node-1': {
          correspondences: [{
            evidence_id: 'corr:1',
            reviewed_by_decision_id: 'decision:1',
            provider: 'col_base',
            release: 'COL26.10, dataset 316595, issued 2026-10-14',
            rank: 'order',
            name: 'Primates',
            review_status: 'candidate',
            method: 'exact_selected_descendant_set_match',
          }],
        },
      },
    },
  });
  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.result.text, 'Primates');
  assert.equal(resolved.interpretation.correspondenceGrade, 'exact_descendant_set_match');
  assert.equal(resolved.interpretation.reviewStatus, 'accepted');
});

test('MRCA with additional descendants is qualified and not exact', () => {
  const resolved = resolveNodeTaxonomyLabel({
    nodeId: 'node-1',
    nodeType: 'internal',
    correspondenceEvidence: {
      nodes: {
        'node-1': {
          correspondences: [{
            evidence_id: 'corr:2',
            provider: 'col_base',
            release: 'COL26.10, dataset 316595, issued 2026-10-14',
            rank: 'order',
            name: 'Artiodactyla',
            review_status: 'candidate',
            finding: 'non_exact_mrca_span',
            extra_terminal_count: 2,
          }],
        },
      },
    },
  });
  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.interpretation.correspondenceGrade, 'non_exact');
  assert.match(resolved.result.text, /\[Candidate\]/);
  assert.match(resolved.interpretation.qualification, /not an exact/i);
});

test('provisional, candidate, rejected, and unresolved mappings remain distinct', () => {
  const provisional = resolveNodeTaxonomyLabel({
    nodeId: 'node-p',
    nodeType: 'internal',
    correspondenceEvidence: {
      nodes: { 'node-p': { correspondences: [{
        evidence_id: 'corr-p',
        provider: 'col_base',
        release: 'COL26.10, dataset 316595, issued 2026-10-14',
        rank: 'order',
        name: 'Primates',
        review_status: 'provisional',
      }] } },
    },
  });
  const candidate = resolveNodeTaxonomyLabel({
    nodeId: 'node-c',
    nodeType: 'internal',
    correspondenceEvidence: {
      nodes: { 'node-c': { correspondences: [{
        evidence_id: 'corr-c',
        provider: 'col_base',
        release: 'COL26.10, dataset 316595, issued 2026-10-14',
        rank: 'order',
        name: 'Primates',
        review_status: 'candidate',
      }] } },
    },
  });
  const rejected = resolveNodeTaxonomyLabel({
    nodeId: 'node-r',
    nodeType: 'internal',
    correspondenceEvidence: { nodes: { 'node-r': { correspondences: [{
      evidence_id: 'corr-r',
      provider: 'col_base',
      rank: 'order',
      name: 'Primates',
      review_status: 'rejected',
    }] } } },
  });
  const unresolved = resolveNodeTaxonomyLabel({
    nodeId: 'node-u',
    nodeType: 'internal',
    correspondenceEvidence: { nodes: { 'node-u': { correspondences: [{
      evidence_id: 'corr-u',
      provider: 'col_base',
      rank: 'order',
      name: 'Primates',
      review_status: 'unresolved',
    }] } } },
  });
  assert.equal(provisional.diagnostic.state, 'provisional');
  assert.equal(provisional.result.text, '[Provisional] Primates');
  assert.equal(candidate.diagnostic.state, 'resolved');
  assert.equal(candidate.result.text, '[Candidate] Primates');
  assert.equal(rejected.diagnostic.state, 'rejected');
  assert.equal(unresolved.diagnostic.state, 'unmapped');
});

test('selected-provider incompatible classifications and provider disagreements are conflicts', () => {
  const conflict = resolveNodeTaxonomyLabel({
    nodeId: 'node-conflict',
    nodeType: 'internal',
    correspondenceEvidence: {
      nodes: { 'node-conflict': { correspondences: [
        { evidence_id: 'a', provider: 'col_base', rank: 'order', name: 'Artiodactyla', review_status: 'candidate' },
        { evidence_id: 'b', provider: 'col_base', rank: 'order', name: 'Cetacea', review_status: 'candidate' },
      ] } },
    },
  });
  assert.equal(conflict.diagnostic.state, 'conflict');
  assert.equal(conflict.result, null);
  assert.equal(conflict.diagnostic.sourceRefs.length, 2);

  const acrossProviders = resolveNodeTaxonomyLabel({
    nodeId: 'node-provider-conflict',
    nodeType: 'internal',
    correspondenceEvidence: {
      nodes: { 'node-provider-conflict': { correspondences: [
        { evidence_id: 'a', provider: 'col_base', rank: 'order', name: 'Artiodactyla', review_status: 'candidate' },
        { evidence_id: 'b', provider: 'NCBI', rank: 'order', name: 'Cetacea', review_status: 'candidate' },
      ] } },
    },
  });
  assert.equal(acrossProviders.diagnostic.state, 'conflict');
});

test('missing, unmapped, invalid, and stale taxonomy evidence is explicit', () => {
  const missing = resolveNodeTaxonomyLabel({ nodeId: 'missing', nodeType: 'internal' });
  assert.equal(missing.diagnostic.state, 'missing');
  const invalid = resolveNodeTaxonomyLabel({
    nodeId: 'invalid',
    nodeType: 'internal',
    correspondenceEvidence: { nodes: { invalid: { correspondences: [{
      evidence_id: 'invalid',
      provider: 'col_base',
      rank: '',
      name: '',
      review_status: 'accepted',
    }] } } },
  });
  assert.equal(invalid.diagnostic.state, 'invalid');
  const stale = resolveNodeTaxonomyLabel({
    nodeId: 'stale',
    nodeType: 'internal',
    reconciliation: { internalNodeRecords: [{
      workingNodeId: 'stale',
      directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:old' },
    }] },
  });
  assert.equal(stale.diagnostic.state, 'missing');
});

test('Working 314 and full-tree identities both reach persistent mapping references', () => {
  const reconciliation = reconciliationFixture('ancestor_working_root');
  const working = resolveNodeTaxonomyLabel({
    nodeId: 'ancestor_working_root',
    nodeType: 'internal',
    reconciliation,
    mapping: { reviewStatus: 'provisional' },
  });
  assert.equal(working.diagnostic.state, 'provisional');
  assert.equal(working.diagnostic.mappingRefs[0].workingNodeId, 'ancestor_working_root');
  assert.equal(working.diagnostic.mappingRefs[0].persistentNodeId, 'pe:phylogeny-node:full-1');

  const full = resolveNodeTaxonomyLabel({
    nodeId: 'pe:phylogeny-node:full-1',
    nodeType: 'internal',
    reconciliation,
  });
  assert.equal(full.diagnostic.mappingRefs[0].persistentNodeId, 'pe:phylogeny-node:full-1');
});

test('taxonomy shadow comparison preserves scientifically valid old display text', () => {
  const provisional = [{
    evidence_id: 'p',
    review_status: 'provisional',
    rank: 'order',
    name: 'Primates',
  }];
  const candidate = [{
    evidence_id: 'c',
    review_status: 'candidate',
    rank: 'order',
    name: 'Primates',
  }];
  const accepted = [{
    evidence_id: 'a',
    review_status: 'candidate',
    rank: 'order',
    name: 'Primates',
  }];
  const legacyProvisional = getTaxonomyLabel(provisional);
  const resolvedProvisional = resolveNodeTaxonomyLabel({
    nodeId: 'p',
    nodeType: 'internal',
    correspondenceEvidence: { nodes: { p: { correspondences: provisional } } },
  });
  assert.equal(resolvedProvisional.result.text, legacyProvisional.text);

  const legacyCandidate = getTaxonomyLabel(candidate);
  const resolvedCandidate = resolveNodeTaxonomyLabel({
    nodeId: 'c',
    nodeType: 'internal',
    correspondenceEvidence: { nodes: { c: { correspondences: candidate } } },
  });
  assert.equal(resolvedCandidate.result.text, legacyCandidate.text);

  const legacyAccepted = getTaxonomyLabel(accepted, [{
    evidence_id: 'a',
    review_status: 'accepted',
  }]);
  const resolvedAccepted = resolveNodeTaxonomyLabel({
    nodeId: 'a',
    nodeType: 'internal',
    correspondenceEvidence: {
      review_decisions: [{ evidence_id: 'a', decision_id: 'd-a', review_status: 'accepted' }],
      nodes: { a: { correspondences: [{ ...accepted[0], reviewed_by_decision_id: 'd-a' }] } },
    },
  });
  assert.equal(resolvedAccepted.result.text, legacyAccepted.text);
});

test('temporal-distance binding exposes its independent adjusted-age contract', () => {
  assert.equal(TEMPORAL_DISTANCE_BINDING.bindingId, 'link.temporalDistance');
  assert.equal(TEMPORAL_DISTANCE_BINDING.targetProperty, 'link.temporalDistance');
  assert.deepEqual(TEMPORAL_DISTANCE_BINDING.eligibleCorrespondenceGrades, ['exact_sampled_node']);
  assert.equal(TEMPORAL_DISTANCE_BINDING.sourceSelection.interpretation, 'adjusted');
});

test('node temporal position preserves selected interpretation provenance and eligibility', () => {
  const divergenceData = {
    estimates: {
      phylo_working_314: {
        ancestor: [{
          centralEstimate: 12.3456789,
          uncertaintyLower: 10,
          uncertaintyUpper: 15,
          unit: 'Ma',
          sourceId: 'adjusted_age:test',
          interpretation: 'adjusted_age',
          correspondence: { grade: 'exact_sampled_node' },
        }],
      },
    },
  };
  const reconciliation = {
    internalNodeRecords: [{
      workingNodeId: 'ancestor',
      directSourcePathMapping: {
        fullTreePersistentNodeId: 'pe:phylogeny-node:ancestor',
      },
    }],
  };

  const resolved = resolveNodeTemporalPosition({
    nodeId: 'ancestor',
    reconciliation,
    divergenceData,
  });
  assert.equal(resolved.result.value, 12.3456789);
  assert.equal(resolved.result.interpretation, 'adjusted');
  assert.equal(resolved.interpretation.inputSourceRefs.length, 1);
  assert.equal(resolved.interpretation.mappingRefs.length, 1);

  const ineligible = resolveNodeTemporalPosition({
    nodeId: 'ancestor',
    reconciliation,
    divergenceData: {
      estimates: {
        phylo_working_314: {
          ancestor: [{
            centralEstimate: 12,
            unit: 'Ma',
            sourceId: 'adjusted_age:test',
            correspondence: { grade: 'approximate' },
          }],
        },
      },
    },
  });
  assert.equal(ineligible.result, null);
  assert.equal(ineligible.diagnostic.state, 'missing');
});

test('exact source-path mappings resolve conditional positions for internal and terminal nodes', () => {
  const sourceNodeMap = {
    tree_sha256: 'abc123',
    nodes: [
      { working_node_id: 'ancestor', source_path: 'root/1' },
      { working_node_id: 'tax_terminal', source_path: 'root/1/0' },
    ],
  };
  const nodeMetrics = {
    entries: [
      {
        persistent_id: 'pe:phylogeny-node:ancestor',
        structural_source_path: 'root/1',
        source_key: 'tt6:abc123:root/1',
        conditional_age_position_raw: 44.25,
        conditional_age_status: 'derived_under_unverified_assumptions',
      },
      {
        persistent_id: 'pe:phylogeny-node:terminal',
        structural_source_path: 'root/1/0',
        source_key: 'tt6:abc123:root/1/0',
        conditional_age_position_raw: 0,
        conditional_age_status: 'derived_under_unverified_assumptions',
      },
    ],
  };
  const binding = {
    ...TEMPORAL_DISTANCE_BINDING,
    sourceSelection: {
      ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
      interpretation: 'conditional_position',
    },
  };

  const ancestor = resolveNodeTemporalPosition({
    nodeId: 'ancestor',
    nodeMetrics,
    sourceNodeMap,
    binding,
  });
  const terminal = resolveNodeTemporalPosition({
    nodeId: 'tax_terminal',
    nodeMetrics,
    sourceNodeMap,
    binding,
  });

  assert.equal(ancestor.result.value, 44.25);
  assert.equal(ancestor.interpretation.units, 'unverified_source_units');
  assert.equal(ancestor.interpretation.mappingRefs[0].method, 'exact_source_path_mapping');
  assert.equal(terminal.result.value, 0);
  assert.equal(terminal.result.zero, true);
});

test('exact source-path conditional resolution rejects snapshot checksum mismatch', () => {
  const resolved = resolveNodeTemporalPosition({
    nodeId: 'ancestor',
    nodeMetrics: {
      entries: [{
        persistent_id: 'pe:phylogeny-node:ancestor',
        structural_source_path: 'root/1',
        source_key: 'tt6:different:root/1',
        conditional_age_position_raw: 44.25,
        conditional_age_status: 'derived_under_unverified_assumptions',
      }],
    },
    sourceNodeMap: {
      tree_sha256: 'abc123',
      nodes: [{ working_node_id: 'ancestor', source_path: 'root/1' }],
    },
    binding: {
      ...TEMPORAL_DISTANCE_BINDING,
      sourceSelection: {
        ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
        interpretation: 'conditional_position',
      },
    },
  });

  assert.equal(resolved.result, null);
  assert.equal(resolved.diagnostic.state, 'invalid');
  assert.match(resolved.diagnostic.reason, /checksum/i);
});

test('source-path conditional resolution diagnoses missing, duplicate, and conflicting paths', () => {
  const binding = {
    ...TEMPORAL_DISTANCE_BINDING,
    sourceSelection: {
      ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
      interpretation: 'conditional_position',
    },
  };
  const nodeMetrics = {
    entries: [{
      persistent_id: 'pe:phylogeny-node:ancestor',
      structural_source_path: 'root/1',
      source_key: 'tt6:abc123:root/1',
      conditional_age_position_raw: 44.25,
      conditional_age_status: 'derived_under_unverified_assumptions',
    }],
  };

  const missing = resolveNodeTemporalPosition({
    nodeId: 'not_mapped',
    nodeMetrics,
    sourceNodeMap: { tree_sha256: 'abc123', nodes: [] },
    binding,
  });
  assert.equal(missing.diagnostic.state, 'missing');

  const duplicate = resolveNodeTemporalPosition({
    nodeId: 'ancestor',
    nodeMetrics,
    sourceNodeMap: {
      tree_sha256: 'abc123',
      nodes: [
        { working_node_id: 'ancestor', source_path: 'root/1' },
        { working_node_id: 'ancestor', source_path: 'root/2' },
      ],
    },
    binding,
  });
  assert.equal(duplicate.diagnostic.state, 'conflict');

  const metricConflict = resolveNodeTemporalPosition({
    nodeId: 'ancestor',
    nodeMetrics: {
      entries: [
        nodeMetrics.entries[0],
        { ...nodeMetrics.entries[0], persistent_id: 'pe:phylogeny-node:other' },
      ],
    },
    sourceNodeMap: {
      tree_sha256: 'abc123',
      nodes: [{ working_node_id: 'ancestor', source_path: 'root/1' }],
    },
    binding,
  });
  assert.equal(metricConflict.diagnostic.state, 'conflict');
});

test('strict adjusted-age resolution remains unchanged when source-node-map is supplied', () => {
  const reconciliation = {
    internalNodeRecords: [{
      workingNodeId: 'ancestor',
      directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:ancestor' },
    }],
  };
  const divergenceData = {
    divergenceEstimates: {
      phylo_working_314: {
        ancestor: [{
          sourceId: 'ancestor:adjusted_age',
          centralEstimate: 12.3456789,
          unit: 'Ma',
          correspondence: { grade: 'exact_sampled_node' },
        }],
      },
    },
  };
  const resolved = resolveNodeTemporalPosition({
    nodeId: 'ancestor',
    reconciliation,
    divergenceData,
    sourceNodeMap: {
      tree_sha256: 'abc123',
      nodes: [{ working_node_id: 'ancestor', source_path: 'root/1' }],
    },
  });

  assert.equal(resolved.result.value, 12.3456789);
  assert.equal(resolved.result.interpretation, 'adjusted');
});

test('resolved adjusted-age difference preserves unrounded distance and provenance', () => {
  const reconciliation = {
    internalNodeRecords: [
      { workingNodeId: 'parent', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:p' } },
      { workingNodeId: 'child', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:c' } },
    ],
  };
  const divergenceData = {
    divergenceEstimates: {
      phylo_working_314: {
        parent: [{ sourceId: 'p:adjusted_age', centralEstimate: 20.25, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } }],
        child: [{ sourceId: 'c:adjusted_age', centralEstimate: 11.125, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } }],
      },
    },
  };
  const resolved = resolveNodeLinkTemporalDistance({
    parentId: 'parent',
    childId: 'child',
    reconciliation,
    divergenceData,
  });
  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.interpretation.kind, 'derived');
  assert.equal(resolved.result.value, 9.125);
  assert.equal(resolved.result.unit, 'Ma');
  assert.equal(resolved.parentPersistentNodeId, 'pe:phylogeny-node:p');
  assert.equal(resolved.childPersistentNodeId, 'pe:phylogeny-node:c');
});

test('temporal distance rejects missing endpoints and multiple qualifying estimates', () => {
  const reconciliation = {
    internalNodeRecords: [
      { workingNodeId: 'parent', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:p' } },
      { workingNodeId: 'child', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:c' } },
    ],
  };
  const missing = resolveNodeLinkTemporalDistance({
    parentId: 'parent',
    childId: 'child',
    reconciliation,
    divergenceData: { divergenceEstimates: { phylo_working_314: {} } },
  });
  assert.equal(missing.diagnostic.state, 'missing');

  const conflict = resolveNodeLinkTemporalDistance({
    parentId: 'parent',
    childId: 'child',
    reconciliation,
    divergenceData: {
      divergenceEstimates: {
        phylo_working_314: {
          parent: [
            { sourceId: 'a:adjusted_age', centralEstimate: 20, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } },
            { sourceId: 'b:adjusted_age', centralEstimate: 21, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } },
          ],
          child: [{ sourceId: 'c:adjusted_age', centralEstimate: 10, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } }],
        },
      },
    },
  });
  assert.equal(conflict.diagnostic.state, 'conflict');
  assert.equal(conflict.result, null);
});

test('temporal distance rejects non-exact, candidate, rejected, unresolved, and provisional mappings', () => {
  const reconciliation = {
    internalNodeRecords: [
      { workingNodeId: 'parent', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:p' } },
      { workingNodeId: 'child', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:c' } },
    ],
  };
  const divergenceData = {
    divergenceEstimates: {
      phylo_working_314: {
        parent: [{ sourceId: 'p:adjusted_age', centralEstimate: 20, unit: 'Ma', correspondence: { grade: 'partial' } }],
        child: [{ sourceId: 'c:adjusted_age', centralEstimate: 10, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } }],
      },
    },
  };
  const nonExact = resolveNodeLinkTemporalDistance({ parentId: 'parent', childId: 'child', reconciliation, divergenceData });
  assert.equal(nonExact.diagnostic.state, 'missing');

  const candidate = resolveNodeLinkTemporalDistance({
    parentId: 'parent',
    childId: 'child',
    reconciliation,
    divergenceData,
    parentMapping: { reviewStatus: 'candidate' },
  });
  assert.equal(candidate.diagnostic.state, 'unmapped');

  for (const status of ['rejected', 'unresolved', 'provisional']) {
    const exactDivergenceData = {
      divergenceEstimates: {
        phylo_working_314: {
          parent: [{ sourceId: 'p:adjusted_age', centralEstimate: 20, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } }],
          child: [{ sourceId: 'c:adjusted_age', centralEstimate: 10, unit: 'Ma', correspondence: { grade: 'exact_sampled_node' } }],
        },
      },
    };
    const resolved = resolveNodeLinkTemporalDistance({
      parentId: 'parent',
      childId: 'child',
      reconciliation,
      divergenceData: exactDivergenceData,
      parentMapping: { reviewStatus: status },
    });
    assert.ok(['rejected', 'unmapped', 'provisional'].includes(resolved.diagnostic.state));
  }
});

test('conditional-position difference requires compatible unverified source provenance', () => {
  const reconciliation = {
    internalNodeRecords: [
      { workingNodeId: 'parent', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:p' } },
      { workingNodeId: 'child', directSourcePathMapping: { fullTreePersistentNodeId: 'pe:phylogeny-node:c' } },
    ],
  };
  const nodeMetrics = {
    entries: [
      { persistent_id: 'pe:phylogeny-node:p', conditional_age_position_raw: 20, conditional_age_status: 'derived_under_unverified_assumptions', source_key: 'tt6:same' },
      { persistent_id: 'pe:phylogeny-node:c', conditional_age_position_raw: 11.5, conditional_age_status: 'derived_under_unverified_assumptions', source_key: 'tt6:same' },
    ],
  };
  const binding = { ...TEMPORAL_DISTANCE_BINDING, sourceSelection: { ...TEMPORAL_DISTANCE_BINDING.sourceSelection, interpretation: 'conditional_position' } };
  const resolved = resolveNodeLinkTemporalDistance({
    parentId: 'pe:phylogeny-node:p',
    childId: 'pe:phylogeny-node:c',
    reconciliation,
    nodeMetrics,
    binding,
  });
  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.interpretation.kind, 'conditional_position');
  assert.equal(resolved.result.value, 8.5);
  assert.equal(resolved.result.unit, 'unverified_source_units');

  nodeMetrics.entries[1].source_key = 'tt6:different';
  const incompatible = resolveNodeLinkTemporalDistance({
    parentId: 'pe:phylogeny-node:p',
    childId: 'pe:phylogeny-node:c',
    reconciliation,
    nodeMetrics,
    binding,
  });
  assert.equal(incompatible.diagnostic.state, 'invalid');
});

test('conditional link differences resolve through exact source-path mappings', () => {
  const sourceNodeMap = {
    tree_sha256: 'abc123',
    nodes: [
      { working_node_id: 'parent', source_path: 'root/1' },
      { working_node_id: 'child', source_path: 'root/1/0' },
    ],
  };
  const nodeMetrics = {
    entries: [
      {
        persistent_id: 'pe:phylogeny-node:parent',
        structural_source_path: 'root/1',
        source_key: 'tt6:abc123:root/1',
        conditional_age_position_raw: 44.25,
        conditional_age_status: 'derived_under_unverified_assumptions',
      },
      {
        persistent_id: 'pe:phylogeny-node:child',
        structural_source_path: 'root/1/0',
        source_key: 'tt6:abc123:root/1/0',
        conditional_age_position_raw: 11.5,
        conditional_age_status: 'derived_under_unverified_assumptions',
      },
    ],
  };
  const binding = {
    ...TEMPORAL_DISTANCE_BINDING,
    sourceSelection: {
      ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
      interpretation: 'conditional_position',
    },
  };

  const resolved = resolveNodeLinkTemporalDistance({
    parentId: 'parent',
    childId: 'child',
    nodeMetrics,
    sourceNodeMap,
    binding,
  });

  assert.equal(resolved.diagnostic.state, 'resolved');
  assert.equal(resolved.result.value, 32.75);
  assert.equal(resolved.result.unit, 'unverified_source_units');
  assert.equal(resolved.interpretation.qualification.includes('not geological Ma'), true);
});

test('temporal scaling applies scale, bounds, zero policy, and invalid guards', () => {
  assert.equal(scaleTemporalDistance(10, { pixelsPerUnit: 2, minimumPixels: 5, maximumPixels: 50 }), 20);
  assert.equal(scaleTemporalDistance(100, { pixelsPerUnit: 2, minimumPixels: 5, maximumPixels: 50 }), 50);
  assert.equal(scaleTemporalDistance(0, { pixelsPerUnit: 2, minimumPixels: 5, maximumPixels: 50, zeroPolicy: 'useMinimumNumericalConstraint' }), 5);
  assert.equal(scaleTemporalDistance(0, { pixelsPerUnit: 2, minimumPixels: 5, maximumPixels: 50, zeroPolicy: 'preserveZero' }), 0);
  assert.equal(scaleTemporalDistance(-1, { pixelsPerUnit: 2, minimumPixels: 5, maximumPixels: 50 }), null);
  assert.equal(scaleTemporalDistance(Infinity, { pixelsPerUnit: 2, minimumPixels: 5, maximumPixels: 50 }), null);
});

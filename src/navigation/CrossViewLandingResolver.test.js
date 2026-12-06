import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GraphBuilder } from '../graph/PhyloGraph.js';
import {
  buildPhylogenyLandingCandidates,
  buildTaxonomyLandingCandidates,
  derivePhylogenySelection,
  resolveCrossViewLanding,
} from './CrossViewLandingResolver.js';

const root = process.cwd();
const readJson = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const taxonomyView = {
  viewKey:
    'taxonomy:pe%3Aclassification%3Acol:pe%3Aclassification-release%3Acol:component',
  viewType: 'taxonomy',
  classificationId: 'pe:classification:col',
  releaseId: 'pe:classification-release:col',
  componentId: 'component',
};
const phylogenyView = {
  viewKey: 'phylogeny:phylo_working_314:working-314',
  viewType: 'phylogeny',
  hypothesisId: 'phylo_working_314',
  datasetVersionId: null,
};

const correspondenceContext = {
  taxonomyViewKey: taxonomyView.viewKey,
  phylogenyViewKey: phylogenyView.viewKey,
  classificationId: taxonomyView.classificationId,
  releaseId: taxonomyView.releaseId,
  componentId: taxonomyView.componentId,
  hypothesisId: phylogenyView.hypothesisId,
};

test('accepted exact correspondence has highest priority', () => {
  const record = {
    mapping_id: 'accepted-exact',
    concept_id: 'taxonomy-node',
    target_node_id: 'phylogeny-node',
    relationship_type: 'clade_correspondence',
    review_status: 'accepted',
    evidence: { supporting: ['source'] },
  };
  const result = resolveCrossViewLanding({
    sourceView: taxonomyView,
    targetView: phylogenyView,
    sourceSelection: {
      nodeId: 'taxonomy-node',
      placementId: 'taxonomy-node',
      scientificName: 'Crocodylia',
      rank: 'order',
    },
    targetCandidates: [{
      nodeId: 'phylogeny-node',
      scientificName: 'Crocodylia',
      rank: 'order',
    }],
    correspondenceRecords: [record],
    correspondenceContext,
  });
  assert.equal(result.kind, 'exact');
  assert.equal(result.nodeId, 'phylogeny-node');
  assert.equal(result.method, 'accepted_exact_correspondence');
});

test('multiple accepted exact correspondences remain ambiguous', () => {
  const records = ['node-a', 'node-b'].map(nodeId => ({
    mapping_id: `accepted-${nodeId}`,
    concept_id: 'taxonomy-node',
    target_node_id: nodeId,
    relationship_type: 'clade_correspondence',
    review_status: 'accepted',
  }));
  const result = resolveCrossViewLanding({
    sourceView: taxonomyView,
    targetView: phylogenyView,
    sourceSelection: {
      placementId: 'taxonomy-node',
      scientificName: 'Example',
      rank: 'order',
    },
    targetCandidates: records.map(record => ({
      nodeId: record.target_node_id,
      scientificName: 'Example',
      rank: 'order',
    })),
    correspondenceRecords: records,
    correspondenceContext,
  });
  assert.equal(result.kind, 'ambiguous');
  assert.equal(result.ambiguousCandidates.length, 2);
});

test('candidate, node association, and explicit non-exact records do not qualify as exact', () => {
  for (const record of [
    {
      mapping_id: 'candidate',
      concept_id: 'taxonomy-node',
      target_node_id: 'phylogeny-node',
      relationship_type: 'clade_correspondence',
      review_status: 'candidate',
    },
    {
      mapping_id: 'association',
      concept_id: 'taxonomy-node',
      target_node_id: 'phylogeny-node',
      relationship_type: 'node_association',
      review_status: 'accepted',
    },
    {
      mapping_id: 'non-exact',
      concept_id: 'taxonomy-node',
      target_node_id: 'phylogeny-node',
      relationship_type: 'clade_correspondence',
      review_status: 'accepted',
      exact: false,
    },
  ]) {
    const result = resolveCrossViewLanding({
      sourceView: taxonomyView,
      targetView: phylogenyView,
      sourceSelection: {
        placementId: 'taxonomy-node',
        scientificName: 'Different source',
        rank: 'order',
      },
      targetCandidates: [{
        nodeId: 'phylogeny-node',
        scientificName: 'Different target',
        rank: 'order',
      }],
      correspondenceRecords: [record],
      correspondenceContext,
    });
    assert.notEqual(result.kind, 'exact');
  }
});

test('Working 314 CoL clade candidate resolves approximately before descendant fallback', () => {
  const hypothesis = readJson('data/working-314/hypothesis.json');
  const terminalClassifications = readJson(
    'data/working-314/terminal-classifications.json'
  );
  const evidence = readJson(
    'data/working-314/node-correspondence-evidence.json'
  );
  const candidates = buildPhylogenyLandingCandidates({
    hypothesis,
    terminalClassifications,
    correspondenceEvidence: evidence,
  });
  const result = resolveCrossViewLanding({
    sourceView: taxonomyView,
    targetView: phylogenyView,
    sourceSelection: {
      placementId: 'taxonomy-crocodylia',
      scientificName: 'Crocodylia',
      rank: 'order',
    },
    targetCandidates: candidates,
  });
  assert.equal(result.kind, 'approximate');
  assert.equal(result.nodeId, 'ancestor_working_1_1_1_0_0');
  assert.equal(result.method, 'exact_scientific_name_and_rank');
  assert.equal(result.evidence.provenance.reviewStatus, 'candidate');
});

test('higher taxon without a clade candidate lands deterministically on a descendant species', () => {
  const candidates = ['Zulu', 'Alpha', 'Beta'].map((name, index) => ({
    nodeId: `terminal-${index}`,
    nodeType: 'terminal',
    scientificName: `${name} species`,
    rank: 'species',
    classificationPath: [
      { rank: 'order', name: 'Example order' },
      { rank: 'species', name: `${name} species` },
    ],
  }));
  const result = resolveCrossViewLanding({
    sourceView: taxonomyView,
    targetView: phylogenyView,
    sourceSelection: {
      placementId: 'taxonomy-order',
      scientificName: 'Example order',
      rank: 'order',
    },
    targetCandidates: candidates,
  });
  assert.equal(result.kind, 'approximate');
  assert.equal(result.nodeId, 'terminal-1');
  assert.equal(result.method, 'deterministic_descendant_terminal');
  assert.equal(result.evidence.candidateCount, 3);
});

test('stable provider identity and documented synonym precede descendant fallback', () => {
  const target = {
    nodeId: 'terminal',
    nodeType: 'terminal',
    scientificName: 'Accepted name',
    rank: 'species',
    identifiers: [{
      provider: 'col_base',
      type: 'provider-source-record-id',
      value: 'ABC123',
    }],
  };
  const stable = resolveCrossViewLanding({
    sourceView: taxonomyView,
    targetView: phylogenyView,
    sourceSelection: {
      placementId: 'taxonomy',
      scientificName: 'Unrelated display name',
      rank: 'species',
      identifiers: target.identifiers,
    },
    targetCandidates: [target],
  });
  assert.equal(stable.method, 'shared_stable_identifier');

  const synonym = resolveCrossViewLanding({
    sourceView: taxonomyView,
    targetView: phylogenyView,
    sourceSelection: {
      placementId: 'taxonomy',
      scientificName: 'Older name',
      rank: 'species',
      synonyms: [{
        scientificName: 'Accepted name',
        rank: 'species',
        acceptedTarget: true,
        provenance: { source: 'CoL' },
      }],
    },
    targetCandidates: [target],
  });
  assert.equal(synonym.method, 'documented_accepted_synonym');
});

test('multiple same-name same-rank destinations remain ambiguous', () => {
  const result = resolveCrossViewLanding({
    sourceView: taxonomyView,
    targetView: phylogenyView,
    sourceSelection: {
      placementId: 'taxonomy',
      scientificName: 'Same name',
      rank: 'species',
    },
    targetCandidates: [
      { nodeId: 'a', scientificName: 'Same name', rank: 'species' },
      { nodeId: 'b', scientificName: 'Same name', rank: 'species' },
    ],
  });
  assert.equal(result.kind, 'ambiguous');
  assert.equal(result.method, 'exact_scientific_name_and_rank');
});

test('phylogeny terminal derives CoL identifiers and can land on taxonomy search result', () => {
  const hypothesis = readJson('data/working-314/hypothesis.json');
  const terminalClassifications = readJson(
    'data/working-314/terminal-classifications.json'
  );
  const graph = new GraphBuilder(
    hypothesis.hypothesisId,
    hypothesis.rootNodeId
  );
  for (const node of hypothesis.nodes) graph.addNode(node);
  const phylogenySelection = derivePhylogenySelection({
    nodeId: 'tax_working_321',
    graph: graph.build({}),
    hypothesis,
    terminalClassifications,
  });
  const taxonomyCandidates = buildTaxonomyLandingCandidates([{
    status: 'accepted',
    sourceStatus: 'accepted',
    navigationPlacementId: 'placement-crocodylus-niloticus',
    navigationComponentId: 'component-tetrapoda',
    name: 'Crocodylus niloticus',
    rank: 'species',
    sourceRecordId: 'ZKNK',
  }]);
  const result = resolveCrossViewLanding({
    sourceView: phylogenyView,
    targetView: taxonomyView,
    sourceSelection: phylogenySelection,
    targetCandidates: taxonomyCandidates,
  });
  assert.equal(result.kind, 'approximate');
  assert.equal(result.method, 'shared_stable_identifier');
  assert.equal(result.placementId, 'placement-crocodylus-niloticus');
});

test('unavailable and malformed requests do not fabricate a destination', () => {
  const result = resolveCrossViewLanding({
    sourceView: phylogenyView,
    targetView: taxonomyView,
    sourceSelection: {
      nodeId: 'unknown',
      scientificName: 'No match',
      rank: 'species',
    },
    targetCandidates: [],
  });
  assert.equal(result.kind, 'unavailable');
  assert.equal(result.nodeId, null);
  assert.equal(resolveCrossViewLanding({}).kind, 'unavailable');
});


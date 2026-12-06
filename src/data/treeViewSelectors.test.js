import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createColBaseTaxonomyViews,
  createPhylogenyView,
  createTaxonomyView,
  createViewRelationship,
} from './treeViewContract.js';
import {
  selectExactNodeCorrespondences,
  selectViewRelationships,
} from './treeViewSelectors.js';
import { getViewProductSupport } from './treeViewSupport.js';

const root = process.cwd();
const readJson = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const componentIndex = readJson(
  'data/col-base-taxonomy-browser-v1/component-index.json'
);
const registryManifest = readJson(
  'data/taxonomy-registry-tetrapod-multi-source-v1/manifest.json'
);
const idealizedManifest = readJson(
  'data/idealized-cladovision/manifest.json'
);
const idealizedTaxonomy = readJson(
  'data/idealized-cladovision/taxonomy.json'
);
const idealizedMappings = readJson(
  'data/idealized-cladovision/taxonomy-phylogeny-mappings.json'
);
const workingHypothesis = readJson('data/working-314/hypothesis.json');
const workingMetadata = readJson('data/working-314/metadata.json');
const workingEvidence = readJson(
  'data/working-314/node-correspondence-evidence.json'
);

const colViews = createColBaseTaxonomyViews(componentIndex, registryManifest);
const colTetrapoda = colViews.find(view =>
  view.componentId ===
  'pe:classification-placement:1588d506-4fae-49a7-9d9d-7e61618e2bed'
);

function fixtureViews() {
  const rootTaxon = idealizedTaxonomy.taxonomy.find(item =>
    item.id === 'tax_ideal_root'
  );
  const taxonomyView = createTaxonomyView({
    classificationId: 'fixture:idealized-cladovision:classification',
    releaseId: idealizedMappings.reference_release,
    componentId: rootTaxon.sourceId,
    packageId: idealizedManifest.dataset,
    provider: 'CladoVision fictional fixture',
    providerRelease: idealizedMappings.reference_release,
    displayName: 'Tetrapoda (fictional fixture)',
    scientificStatus: 'fictional_fixture',
    availabilityBasis: 'Explicit fictional taxonomy fixture',
    correspondenceCoverage: 'fixture_reviewed',
  });
  const phylogenyView = createPhylogenyView({
    hypothesisId: idealizedManifest.hypothesisId,
    datasetVersionId: 'idealized-cladovision-v1',
    datasetId: idealizedManifest.dataset,
    datasetPackageId: idealizedManifest.dataset,
    provider: 'CladoVision fictional fixture',
    sourceRelease: 'idealized-cladovision@1.0',
    scientificStatus: 'fictional_fixture',
    availabilityBasis: 'Explicit fictional phylogeny fixture',
    correspondenceCoverage: 'fixture_reviewed',
  });
  return { taxonomyView, phylogenyView };
}

function fixtureRelationship(taxonomyView, phylogenyView, overrides = {}) {
  return {
    ...createViewRelationship({
      relationshipId: 'fixture:view-relationship:tetrapoda-ideal',
      taxonomyView,
      phylogenyView,
      scope: 'Fictional Tetrapoda fixture integration only',
      basis: 'Explicit idealized fixture manifest and reviewed fixture mappings',
      mappingSetRef:
        'data/idealized-cladovision/taxonomy-phylogeny-mappings.json',
      reviewStatus: 'accepted',
      scientificStatus: 'fictional_fixture',
    }),
    ...overrides,
  };
}

function fixtureContext(taxonomyView, phylogenyView) {
  return {
    taxonomyViewKey: taxonomyView.viewKey,
    phylogenyViewKey: phylogenyView.viewKey,
    classificationId: taxonomyView.classificationId,
    releaseId: taxonomyView.releaseId,
    componentId: taxonomyView.componentId,
    hypothesisId: phylogenyView.hypothesisId,
    datasetVersionId: phylogenyView.datasetVersionId,
  };
}

function workingView() {
  return createPhylogenyView({
    hypothesisId: workingHypothesis.hypothesisId,
    datasetId: 'working-314',
    datasetPackageId: 'local-package:working-314',
    provider: 'Local TimeTree Tetrapods Newick',
    sourceRelease: workingMetadata.source_tree_release,
    scientificStatus: 'local_working',
    availabilityBasis: 'Officially supported product hypothesis dataset',
    correspondenceCoverage: 'candidate_only',
  });
}

test('view relationships require exact endpoint identity and remain separate from availability', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const relationship = fixtureRelationship(taxonomyView, phylogenyView);
  const exact = selectViewRelationships(
    taxonomyView,
    phylogenyView,
    [relationship]
  );
  assert.equal(exact.matchState, 'unique');
  assert.equal(exact.eligible, true);
  assert.equal(exact.navigationEligible, false);
  assert.equal(exact.matches[0], relationship);
  assert.equal(
    selectViewRelationships(phylogenyView, taxonomyView, [relationship]).eligible,
    true
  );

  const mismatched = {
    ...taxonomyView,
    componentId: 'fixture:other-component',
    viewKey: `${taxonomyView.viewKey}:other`,
    availability: { ...taxonomyView.availability, correspondenceCoverage: 'none' },
  };
  const noMatch = selectViewRelationships(
    mismatched,
    phylogenyView,
    [relationship]
  );
  assert.equal(noMatch.matchState, 'none');
  assert.equal(noMatch.count, 0);
});

test('only accepted relationships with explicit scope and basis qualify', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const accepted = fixtureRelationship(taxonomyView, phylogenyView);
  const invalid = [
    { ...accepted, reviewStatus: 'provisional' },
    { ...accepted, reviewStatus: 'unresolved' },
    { ...accepted, reviewStatus: 'rejected' },
    { ...accepted, reviewStatus: undefined },
    { ...accepted, scope: '' },
    { ...accepted, basis: '   ' },
    { ...accepted, scientificStatus: undefined },
    null,
  ];
  assert.equal(
    selectViewRelationships(taxonomyView, phylogenyView, invalid).count,
    0
  );
});

test('multiple explicit view relationships are preserved', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const relationships = [
    fixtureRelationship(taxonomyView, phylogenyView, {
      relationshipId: 'fixture:relationship:one',
    }),
    fixtureRelationship(taxonomyView, phylogenyView, {
      relationshipId: 'fixture:relationship:two',
      basis: 'Second independently declared fixture relationship',
    }),
  ];
  const result = selectViewRelationships(
    taxonomyView,
    phylogenyView,
    relationships
  );
  assert.equal(result.matchState, 'multiple');
  assert.deepEqual(
    result.matches.map(item => item.relationshipId),
    ['fixture:relationship:one', 'fixture:relationship:two']
  );
});

test('view availability does not depend on node correspondence coverage', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const relationship = fixtureRelationship(taxonomyView, phylogenyView);
  taxonomyView.availability.correspondenceCoverage = 'none';
  phylogenyView.availability.correspondenceCoverage = 'none';
  assert.equal(
    selectViewRelationships(taxonomyView, phylogenyView, [relationship]).eligible,
    true
  );
});

test('accepted exact terminal and clade fixture mappings are uniquely eligible', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const context = fixtureContext(taxonomyView, phylogenyView);
  const terminal = idealizedMappings.mappings.find(item =>
    item.relationship_type === 'terminal_representation'
  );
  const clade = idealizedMappings.mappings.find(item =>
    item.relationship_type === 'clade_correspondence'
  );
  for (const mapping of [terminal, clade]) {
    const record = mapping;
    const result = selectExactNodeCorrespondences({
      taxonomyView,
      phylogenyView,
      taxonomyPlacementId: mapping.concept_id,
      phylogenyNodeId: mapping.target_node_id,
      records: [record],
      context,
    });
    assert.equal(result.matchState, 'unique');
    assert.equal(result.eligible, true);
    assert.equal(result.match.recordId, mapping.mapping_id);
    assert.equal(result.match.record, record);
    assert.ok(result.match.provenance);
  }
});

test('node association, explicit non-exact, and unreviewed records never qualify', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const context = fixtureContext(taxonomyView, phylogenyView);
  const mapping = idealizedMappings.mappings.find(item =>
    item.relationship_type === 'clade_correspondence' &&
    item.review_status === 'accepted'
  );
  const variants = [
    { ...mapping, exact: true, relationship_type: 'node_association' },
    { ...mapping, exact: false },
    { ...mapping, exact: true, review_status: 'candidate' },
    { ...mapping, exact: true, review_status: 'provisional' },
    { ...mapping, exact: true, review_status: 'unresolved' },
    { ...mapping, exact: true, review_status: 'rejected' },
  ];
  for (const record of variants) {
    const result = selectExactNodeCorrespondences({
      taxonomyView,
      phylogenyView,
      taxonomyPlacementId: mapping.concept_id,
      phylogenyNodeId: mapping.target_node_id,
      records: [record],
      context,
    });
    assert.equal(result.matchState, 'none');
  }
});

test('mismatched or malformed correspondence endpoints do not qualify', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const context = fixtureContext(taxonomyView, phylogenyView);
  const mapping = {
    ...idealizedMappings.mappings.find(item =>
      item.relationship_type === 'terminal_representation'
    ),
  };
  const request = {
    taxonomyView,
    phylogenyView,
    taxonomyPlacementId: mapping.concept_id,
    phylogenyNodeId: mapping.target_node_id,
    records: [mapping],
    context,
  };
  const mismatches = [
    { ...request, taxonomyPlacementId: 'tax:other' },
    { ...request, phylogenyNodeId: 'ancestor:other' },
    { ...request, context: { ...context, taxonomyViewKey: 'taxonomy:other' } },
    { ...request, context: { ...context, phylogenyViewKey: 'phylogeny:other' } },
    { ...request, context: { ...context, componentId: 'fixture:other' } },
    { ...request, context: { ...context, hypothesisId: 'phylo_other' } },
    { ...request, records: [{ ...mapping, concept_id: null }] },
    { ...request, records: [{ ...mapping, target_node_id: null }] },
    { ...request, records: [{ ...mapping, concept_id: undefined }] },
    { ...request, records: [{ ...mapping, target_node_id: undefined }] },
    { ...request, records: [{ ...mapping, mapping_id: undefined }] },
  ];
  for (const candidate of mismatches) {
    assert.equal(
      selectExactNodeCorrespondences(candidate).matchState,
      'none'
    );
  }
});

test('embedded endpoint identities must match their supplied view identities', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const mapping = {
    ...idealizedMappings.mappings.find(item =>
      item.relationship_type === 'terminal_representation'
    ),
    exact: true,
    taxonomyViewKey: taxonomyView.viewKey,
    phylogenyViewKey: phylogenyView.viewKey,
    componentId: taxonomyView.componentId,
    hypothesisId: phylogenyView.hypothesisId,
  };
  const request = {
    taxonomyView,
    phylogenyView,
    taxonomyPlacementId: mapping.concept_id,
    phylogenyNodeId: mapping.target_node_id,
    records: [mapping],
  };
  assert.equal(selectExactNodeCorrespondences(request).matchState, 'unique');
  assert.equal(selectExactNodeCorrespondences({
    ...request,
    records: [{ ...mapping, componentId: 'fixture:mismatched-component' }],
  }).matchState, 'none');
  assert.equal(selectExactNodeCorrespondences({
    ...request,
    records: [{ ...mapping, hypothesisId: 'phylo_mismatched' }],
  }).matchState, 'none');
});

test('no, unique, and multiple exact correspondence results are distinct', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const context = fixtureContext(taxonomyView, phylogenyView);
  const mapping = {
    ...idealizedMappings.mappings.find(item =>
      item.relationship_type === 'terminal_representation'
    ),
  };
  const request = {
    taxonomyView,
    phylogenyView,
    taxonomyPlacementId: mapping.concept_id,
    phylogenyNodeId: mapping.target_node_id,
    context,
  };
  assert.equal(selectExactNodeCorrespondences({
    ...request,
    records: [],
  }).matchState, 'none');
  assert.equal(selectExactNodeCorrespondences({
    ...request,
    records: [mapping],
  }).matchState, 'unique');
  const ambiguous = selectExactNodeCorrespondences({
    ...request,
    records: [
      mapping,
      { ...mapping, mapping_id: `${mapping.mapping_id}:alternative` },
    ],
  });
  assert.equal(ambiguous.matchState, 'multiple');
  assert.equal(ambiguous.eligible, false);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.match, null);
  assert.equal(ambiguous.matches.length, 2);
});

test('Working 314 candidate evidence never becomes navigation eligible', () => {
  const phylogenyView = workingView();
  const context = {
    taxonomyViewKey: colTetrapoda.viewKey,
    phylogenyViewKey: phylogenyView.viewKey,
    classificationId: colTetrapoda.classificationId,
    releaseId: colTetrapoda.releaseId,
    componentId: colTetrapoda.componentId,
    hypothesisId: phylogenyView.hypothesisId,
  };
  const candidates = Object.values(workingEvidence.nodes)
    .flatMap(node => node.correspondences || []);
  assert.equal(candidates.length, 584);
  const allIneligible = candidates.every(candidate =>
    selectExactNodeCorrespondences({
      taxonomyView: colTetrapoda,
      phylogenyView,
      taxonomyPlacementId: candidate.source_concept_ids?.[0] || 'unresolved',
      phylogenyNodeId: candidate.mrca_node_id,
      records: [{ ...candidate, exact: true }],
      context,
    }).matchState === 'none'
  );
  assert.equal(allIneligible, true);
});

test('idealized fixture relationships remain test-only while Working 314 is official', () => {
  const { taxonomyView, phylogenyView } = fixtureViews();
  const working = workingView();
  assert.deepEqual(getViewProductSupport(taxonomyView), {
    officiallySupported: false,
    supportState: 'development_fixture',
    technicalAvailability: true,
    policyId: null,
  });
  assert.equal(getViewProductSupport(phylogenyView).supportState,
    'development_fixture');
  assert.equal(getViewProductSupport(working).officiallySupported, true);
  assert.equal(getViewProductSupport(working).supportState, 'official');
  assert.equal(getViewProductSupport(colTetrapoda).officiallySupported, true);
  assert.equal(getViewProductSupport({
    ...working,
    datasetId: 'other-dataset',
    viewKey: 'phylogeny:other',
  }).officiallySupported, false);
});


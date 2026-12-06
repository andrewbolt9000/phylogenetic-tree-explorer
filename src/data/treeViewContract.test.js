import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SchemaValidator } from './schemaValidator.js';
import {
  correspondenceSupportsExactNavigation,
  createColBaseTaxonomyViews,
  createPhylogenyView,
  createTaxonomyView,
  createViewRelationship,
  validateTreeViewContract,
} from './treeViewContract.js';

const root = process.cwd();
const schema = JSON.parse(readFileSync(
  join(root, 'data/schemas/tree-view-contract.schema.json'),
  'utf8'
));
const registry = JSON.parse(readFileSync(
  join(root, 'data/taxonomy-registry-tetrapod-multi-source-v1/manifest.json'),
  'utf8'
));
const componentIndex = JSON.parse(readFileSync(
  join(root, 'data/col-base-taxonomy-browser-v1/component-index.json'),
  'utf8'
));
const workingHypothesis = JSON.parse(readFileSync(
  join(root, 'data/working-314/hypothesis.json'),
  'utf8'
));
const workingMetadata = JSON.parse(readFileSync(
  join(root, 'data/working-314/metadata.json'),
  'utf8'
));
const workingEvidence = JSON.parse(readFileSync(
  join(root, 'data/working-314/node-correspondence-evidence.json'),
  'utf8'
));
const idealizedManifest = JSON.parse(readFileSync(
  join(root, 'data/idealized-cladovision/manifest.json'),
  'utf8'
));
const idealizedTaxonomy = JSON.parse(readFileSync(
  join(root, 'data/idealized-cladovision/taxonomy.json'),
  'utf8'
));
const idealizedMappings = JSON.parse(readFileSync(
  join(root, 'data/idealized-cladovision/taxonomy-phylogeny-mappings.json'),
  'utf8'
));
const idealizedTreatments = JSON.parse(readFileSync(
  join(root, 'data/idealized-cladovision/node-taxonomic-treatments.json'),
  'utf8'
));

function colTaxonomyView(component) {
  return createTaxonomyView({
    classificationId: componentIndex.metadata.classificationId,
    releaseId: componentIndex.metadata.releaseId,
    componentId: component.componentId,
    packageId: registry.packageId,
    provider: componentIndex.metadata.provider,
    providerRelease: componentIndex.metadata.providerRelease,
    displayName: component.name,
  });
}

function workingView() {
  return createPhylogenyView({
    hypothesisId: workingHypothesis.hypothesisId,
    datasetId: 'working-314',
    datasetPackageId: 'local-package:working-314',
    provider: 'Local TimeTree Tetrapods Newick',
    sourceRelease: workingMetadata.source_tree_release,
    displayName: workingHypothesis.hypothesisName,
    scientificStatus: 'local_working',
    availabilityBasis:
      'Local working dataset is independently renderable; source release and redistribution are unverified',
    correspondenceCoverage: 'candidate_only',
  });
}

test('view keys distinguish release and component identities, not names', () => {
  const component = componentIndex.components.find(item =>
    item.name === 'Tetrapoda'
  );
  const original = colTaxonomyView(component);
  const renamed = colTaxonomyView({ ...component, name: 'Display-only rename' });
  const otherRelease = createTaxonomyView({
    ...original,
    releaseId: `${original.releaseId}:next`,
  });
  const otherComponent = createTaxonomyView({
    ...original,
    componentId: 'pe:classification-placement:other',
  });
  assert.equal(original.viewKey, renamed.viewKey);
  assert.notEqual(original.viewKey, otherRelease.viewKey);
  assert.notEqual(original.viewKey, otherComponent.viewKey);
});

test('all retained CoL Base components receive stable taxonomy descriptors', () => {
  const views = createColBaseTaxonomyViews(componentIndex, registry);
  assert.equal(views.length, componentIndex.metadata.componentCount);
  assert.equal(new Set(views.map(view => view.viewKey)).size, views.length);
  assert.ok(views.every(view =>
    view.classificationId === componentIndex.metadata.classificationId &&
    view.releaseId === componentIndex.metadata.releaseId &&
    view.packageId === registry.packageId
  ));
});

test('taxonomy and phylogeny descriptors remain distinct types', () => {
  const taxonomy = colTaxonomyView(componentIndex.components[0]);
  const phylogeny = workingView();
  assert.equal(taxonomy.viewType, 'taxonomy');
  assert.equal(phylogeny.viewType, 'phylogeny');
  assert.notEqual(taxonomy.viewKey, phylogeny.viewKey);
  assert.doesNotThrow(() =>
    new SchemaValidator(schema).validate({
      schemaVersion: '1.0',
      views: [taxonomy, phylogeny],
      relationships: [],
    })
  );
});

test('view availability does not depend on complete correspondence coverage', () => {
  const phylogeny = workingView();
  assert.equal(phylogeny.availability.presentable, true);
  assert.equal(phylogeny.availability.correspondenceCoverage, 'candidate_only');
});

test('view relationship requires explicit endpoints, scope, and accepted review', () => {
  const taxonomy = colTaxonomyView(componentIndex.components[0]);
  const phylogeny = workingView();
  for (const reviewStatus of ['candidate', 'provisional', 'unresolved', 'rejected']) {
    assert.throws(() => createViewRelationship({
      relationshipId: 'invalid',
      taxonomyView: taxonomy,
      phylogenyView: phylogeny,
      scope: 'declared scope',
      basis: 'declared basis',
      reviewStatus,
      scientificStatus: 'local_working',
    }), /explicitly declared and accepted/);
  }
  assert.throws(() => createViewRelationship({
    relationshipId: 'invalid',
    taxonomyView: taxonomy,
    phylogenyView: phylogeny,
    scope: '',
    basis: '',
    reviewStatus: 'accepted',
    scientificStatus: 'local_working',
  }), /scope and basis/);
});

test('candidate correspondences cannot create a CoL/Working 314 relationship', () => {
  assert.equal(workingEvidence.review_decisions.length, 0);
  const candidates = Object.values(workingEvidence.nodes)
    .flatMap(record => record.correspondences || []);
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every(item => item.review_status === 'candidate'));
  assert.equal(
    candidates.filter(correspondenceSupportsExactNavigation).length,
    0
  );
});

test('provisional, unresolved, rejected, and node_association are not exact navigation', () => {
  const base = { exact: true, relationship_type: 'terminal_representation' };
  for (const review_status of ['provisional', 'unresolved', 'rejected', 'candidate']) {
    assert.equal(correspondenceSupportsExactNavigation({
      ...base,
      review_status,
    }), false);
  }
  assert.equal(correspondenceSupportsExactNavigation({
    exact: true,
    review_status: 'accepted',
    relationship_type: 'node_association',
  }), false);
  assert.equal(correspondenceSupportsExactNavigation({
    exact: true,
    review_status: 'accepted',
    relationship_type: 'clade_correspondence',
  }), true);
  assert.equal(correspondenceSupportsExactNavigation({
    exact: false,
    review_status: 'accepted',
    relationship_type: 'clade_correspondence',
  }), false);
});

test('idealized fixture can declare its fictional relationship without production status', () => {
  const tetrapoda = idealizedTaxonomy.taxonomy.find(item =>
    item.id === 'tax_ideal_root'
  );
  const taxonomy = createTaxonomyView({
    classificationId: 'fixture:idealized-cladovision:classification',
    releaseId: idealizedMappings.reference_release,
    componentId: tetrapoda.sourceId,
    packageId: idealizedManifest.dataset,
    provider: 'CladoVision fictional fixture',
    providerRelease: idealizedMappings.reference_release,
    displayName: 'Tetrapoda (fictional fixture)',
    scientificStatus: 'fictional_fixture',
    availabilityBasis: 'Explicit fictional taxonomy fixture',
    correspondenceCoverage: 'fixture_reviewed',
  });
  const phylogeny = createPhylogenyView({
    hypothesisId: idealizedManifest.hypothesisId,
    datasetId: idealizedManifest.dataset,
    datasetPackageId: idealizedManifest.dataset,
    provider: 'CladoVision fictional fixture',
    sourceRelease: 'idealized-cladovision@1.0',
    displayName: idealizedManifest.dataset,
    scientificStatus: 'fictional_fixture',
    availabilityBasis: 'Explicit fictional phylogeny fixture',
    correspondenceCoverage: 'fixture_reviewed',
  });
  const relationship = createViewRelationship({
    relationshipId: 'fixture:view-relationship:tetrapoda-ideal',
    taxonomyView: taxonomy,
    phylogenyView: phylogeny,
    scope: 'Fictional Tetrapoda fixture integration only',
    basis: 'Explicit idealized fixture manifest and reviewed fixture mappings',
    mappingSetRef: 'data/idealized-cladovision/taxonomy-phylogeny-mappings.json',
    reviewStatus: 'accepted',
    scientificStatus: 'fictional_fixture',
  });
  const document = {
    schemaVersion: '1.0',
    views: [taxonomy, phylogeny],
    relationships: [relationship],
  };
  assert.deepEqual(validateTreeViewContract(document, schema), {
    valid: true,
    viewCount: 2,
  });
  assert.equal(relationship.scientificStatus, 'fictional_fixture');
  assert.equal('providesExactNavigation' in relationship, false);
  assert.equal(
    idealizedMappings.mappings.filter(item =>
      item.review_status === 'accepted' &&
      item.relationship_type === 'terminal_representation'
    ).length,
    idealizedTreatments.taxonomyCounts?.terminalNodes || 27
  );
  assert.ok(idealizedMappings.mappings
    .filter(item => item.review_status === 'accepted' &&
      item.relationship_type !== 'node_association')
    .every(correspondenceSupportsExactNavigation));
});

test('CoL Base and Working 314 have descriptors but no invented relationship', () => {
  const tetrapoda = colTaxonomyView(
    componentIndex.components.find(item => item.name === 'Tetrapoda')
  );
  const working = workingView();
  const document = {
    schemaVersion: '1.0',
    views: [tetrapoda, working],
    relationships: [],
  };
  assert.equal(validateTreeViewContract(document, schema).valid, true);
  assert.equal(document.relationships.length, 0);
});

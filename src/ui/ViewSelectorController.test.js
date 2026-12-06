import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createColBaseTaxonomyViews, createPhylogenyView } from '../data/treeViewContract.js';
import {
  buildOfficialViewChoices,
  ViewSelectorController,
} from './ViewSelectorController.js';

const root = process.cwd();
const readJson = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const componentIndex = readJson(
  'data/col-base-taxonomy-browser-v1/component-index.json'
);
const registry = readJson(
  'data/taxonomy-registry-tetrapod-multi-source-v1/manifest.json'
);

function catalog() {
  const taxonomyViews = createColBaseTaxonomyViews(componentIndex, registry);
  const working = createPhylogenyView({
    hypothesisId: 'phylo_working_314',
    datasetId: 'working-314',
    datasetPackageId: 'local-package:working-314',
    provider: 'Local TimeTree Tetrapods Newick',
    sourceRelease: 'unverified',
    scientificStatus: 'local_working',
    availabilityBasis: 'Officially supported local Working 314 dataset',
    correspondenceCoverage: 'candidate_only',
  });
  const idealized = createPhylogenyView({
    hypothesisId: 'phylo_idealized_cladovision_v1',
    datasetId: 'idealized-cladovision',
    datasetPackageId: 'idealized-cladovision',
    provider: 'CladoVision fictional fixture',
    sourceRelease: 'idealized-v1',
    scientificStatus: 'fictional_fixture',
    availabilityBasis: 'Development fixture',
    correspondenceCoverage: 'fixture_reviewed',
  });
  return { taxonomyViews, phylogenyViews: [working, idealized] };
}

test('official choices contain CoL components and Working 314 only', () => {
  const choices = buildOfficialViewChoices(catalog());
  assert.equal(choices.taxonomy.length, 349);
  assert.ok(choices.taxonomy.every(view =>
    view.classificationId === componentIndex.metadata.classificationId
  ));
  assert.deepEqual(
    choices.phylogeny.map(view => view.datasetId),
    ['working-314']
  );
  assert.equal(
    choices.phylogeny.some(view =>
      view.datasetId === 'idealized-cladovision'
    ),
    false
  );
});

test('dataset selection activates its view without changing the other choice', () => {
  const choices = buildOfficialViewChoices(catalog());
  const controller = new ViewSelectorController({
    taxonomyChoices: [{
      datasetId: 'col-base-taxonomy',
      viewType: 'taxonomy',
    }],
    phylogenyChoices: choices.phylogeny.map(view => ({
      datasetId: view.datasetId,
      viewType: view.viewType,
    })),
  });
  let state = controller.selectDataset('phylogeny', 'working-314');
  assert.equal(state.activeViewType, 'phylogeny');
  assert.equal(state.taxonomyDatasetId, 'col-base-taxonomy');
  assert.equal(state.phylogenyDatasetId, 'working-314');
  state = controller.selectDataset('taxonomy', 'col-base-taxonomy');
  assert.equal(state.activeViewType, 'taxonomy');
  assert.equal(state.phylogenyDatasetId, 'working-314');
});

test('manual switching preserves both selected datasets', () => {
  const controller = new ViewSelectorController({
    taxonomyChoices: [{ datasetId: 'col-base-taxonomy' }],
    phylogenyChoices: [{ datasetId: 'working-314' }],
  });
  const phylogeny = controller.setActiveView('phylogeny');
  assert.equal(phylogeny.taxonomyDatasetId, 'col-base-taxonomy');
  assert.equal(phylogeny.phylogenyDatasetId, 'working-314');
  const taxonomy = controller.setActiveView('taxonomy');
  assert.equal(taxonomy.taxonomyDatasetId, 'col-base-taxonomy');
  assert.equal(taxonomy.phylogenyDatasetId, 'working-314');
});

test('unavailable datasets fail clearly without substitution', () => {
  const controller = new ViewSelectorController({
    taxonomyChoices: [{ datasetId: 'col-base-taxonomy' }],
    phylogenyChoices: [{ datasetId: 'working-314' }],
  });
  const before = controller.snapshot();
  assert.throws(
    () => controller.selectDataset('phylogeny', 'idealized-cladovision'),
    /Unavailable phylogeny dataset/
  );
  assert.deepEqual(controller.snapshot(), before);
});

test('load generations prevent stale selections from becoming current', () => {
  const controller = new ViewSelectorController({
    taxonomyChoices: [{ datasetId: 'col-base-taxonomy' }],
    phylogenyChoices: [{ datasetId: 'working-314' }],
  });
  const stale = controller.setActiveView('phylogeny');
  const current = controller.setActiveView('taxonomy');
  assert.equal(controller.isCurrent(stale), false);
  assert.equal(controller.isCurrent(current), true);
});

test('only a current load may activate an observable renderer state', () => {
  const controller = new ViewSelectorController({
    taxonomyChoices: [{ datasetId: 'col-base-taxonomy' }],
    phylogenyChoices: [{ datasetId: 'working-314' }],
  });
  const phylogeny = controller.setActiveView('phylogeny');
  controller.markRendererActivated(phylogeny);
  assert.equal(controller.activeRendererViewType, 'phylogeny');

  const taxonomy = controller.setActiveView('taxonomy');
  controller.deactivateRenderer();
  assert.equal(controller.activeRendererViewType, null);
  assert.equal(controller.markRendererActivated(phylogeny), false);
  assert.equal(controller.activeRendererViewType, null);
  assert.equal(controller.markRendererActivated(taxonomy), true);
  assert.equal(controller.activeRendererViewType, 'taxonomy');
});


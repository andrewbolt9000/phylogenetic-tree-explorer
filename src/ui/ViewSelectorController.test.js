import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createColBaseTaxonomyViews, createPhylogenyView } from '../data/treeViewContract.js';
import {
  getDatasetDirectory,
  TAXONOMY_DATASET_IDS,
  PHYLOGENY_DATASET_IDS,
} from '../data/datasetCatalog.js';
import { TaxonomyBrowserLoader } from '../data/taxonomyBrowserLoader.js';
import { HypothesisLoader, fsReadyPromise } from '../data/hypothesisLoader.js';
import { VisualizationSettings } from '../settings/VisualizationSettings.js';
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
  const filtered = createPhylogenyView({
    hypothesisId: 'phylo_tetrapods_col_filtered_tt6',
    datasetId: 'taxonomy-filtered-tetrapod-tt6',
    datasetPackageId: 'local-package:taxonomy-filtered-tetrapod-tt6',
    provider: 'TimeTree TT6 Tetrapods',
    sourceRelease: 'unverified',
    scientificStatus: 'source_hypothesis',
    availabilityBasis: 'CoL-filtered TT6 tetrapod hypothesis',
    correspondenceCoverage: 'partial',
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
  return { taxonomyViews, phylogenyViews: [working, filtered, idealized] };
}

test('official choices contain CoL components and supported phylogenies', () => {
  const choices = buildOfficialViewChoices(catalog());
  assert.equal(choices.taxonomy.length, 349);
  assert.ok(choices.taxonomy.every(view =>
    view.classificationId === componentIndex.metadata.classificationId
  ));
  assert.deepEqual(
    choices.phylogeny.map(view => view.datasetId),
    ['working-314', 'taxonomy-filtered-tetrapod-tt6']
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

test('atomic restoration preserves independent choices and invalidates only changed active loads', () => {
  const controller = new ViewSelectorController({
    taxonomyChoices: [
      { datasetId: 'col-base-taxonomy' },
      { datasetId: 'phylopic-filtered-col-tetrapod-pruned' },
    ],
    phylogenyChoices: [
      { datasetId: 'working-314' },
      { datasetId: 'working-314-pruned' },
    ],
  });

  const original = controller.beginLoad();
  assert.equal(controller.restoreSelections({
    taxonomyDatasetId: 'col-base-taxonomy',
    phylogenyDatasetId: 'working-314-pruned',
    activeViewType: 'taxonomy',
  }), false);
  assert.equal(controller.isCurrent(original), true);
  assert.equal(controller.restoreSelections({
    taxonomyDatasetId: 'phylopic-filtered-col-tetrapod-pruned',
    phylogenyDatasetId: 'working-314-pruned',
    activeViewType: 'phylogeny',
  }), true);
  assert.equal(controller.isCurrent(original), false);
  assert.equal(controller.snapshot().datasetId, 'working-314-pruned');
  const before = controller.snapshot();
  assert.throws(() => controller.restoreSelections({
    taxonomyDatasetId: 'missing',
    phylogenyDatasetId: 'working-314',
    activeViewType: 'taxonomy',
  }), /Unavailable taxonomy dataset/);
  assert.deepEqual(controller.snapshot(), before);
  assert.equal(controller.setActiveView('taxonomy').datasetId, 'phylopic-filtered-col-tetrapod-pruned');
});

test('imported selections resolve to the actual taxonomy and hypothesis packages', async () => {
  await fsReadyPromise;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => new Response(readFileSync(join(root, url)));
  try {
    const hypothesisLoader = new HypothesisLoader(join(root, 'data/schemas/hypothesis.schema.json'));
    for (const [taxonomyDatasetId, expectedDescendants] of [
      ['col-base-taxonomy', 73574],
      ['phylopic-filtered-col-tetrapod-unpruned', 2155],
      ['phylopic-filtered-col-tetrapod-pruned', 2130],
    ]) {
      for (const [phylogenyDatasetId, hypothesisId, nodeCount] of [
        ['working-314', 'phylo_working_314', 2376],
        ['working-314-pruned', 'phylo_working_314_pruned', 628],
      ]) {
        const source = new VisualizationSettings();
        source.updateSettings({ taxonomyDatasetId, phylogenyDatasetId, activeViewType: 'phylogeny' });
        const imported = new VisualizationSettings();
        imported.loadFromYAML(source.toYAML());
        const controller = new ViewSelectorController({
          taxonomyChoices: TAXONOMY_DATASET_IDS.map(datasetId => ({ datasetId })),
          phylogenyChoices: PHYLOGENY_DATASET_IDS.map(datasetId => ({ datasetId })),
        });
        controller.restoreSelections(imported.getSettings());
        const hypothesis = hypothesisLoader.load(
          join(root, getDatasetDirectory(controller.getActiveDatasetId()), 'hypothesis.json'), {}
        );
        assert.equal(hypothesis.hypothesisId, hypothesisId);
        assert.equal(hypothesis.nodes.length, nodeCount);
        controller.setActiveView('taxonomy');
        const index = await new TaxonomyBrowserLoader(
          getDatasetDirectory(controller.getActiveDatasetId())
        ).loadIndex();
        assert.equal(index.components.find(component => component.name === 'Tetrapoda')
          .acceptedDescendantCount, expectedDescendants);
        assert.equal(controller.phylogenyDatasetId, phylogenyDatasetId);
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildFilteredTetrapodLandingCandidates,
  derivePhylogenySelection,
  resolveCrossViewLanding,
} from './CrossViewLandingResolver.js';
import { VisualizationSettings } from '../settings/VisualizationSettings.js';

const root = process.cwd();
const readJson = path =>
  JSON.parse(readFileSync(`${root}/${path}`, 'utf8'));

test('filtered tetrapod dataset is registered and loads exact counts', () => {
  assert.ok(
    VisualizationSettings.DATASET_IDS.includes(
      'taxonomy-filtered-tetrapod-tt6'
    )
  );
  const hypothesis = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/hypothesis.json'
  );
  const taxonomy = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/taxonomy.json'
  );
  const summary = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/coverage-summary.json'
  );
  assert.equal(hypothesis.nodes.filter(node => node.type === 'terminal').length, 22279);
  assert.equal(hypothesis.nodes.length, 46274);
  assert.equal(summary.unionTerminalCount, 22279);
  assert.equal(summary.edgeCount, 46273);
  assert.equal(taxonomy.taxonomy.length, 22587);
  assert.equal(
    hypothesis.nodes.filter(node =>
      node.type === 'terminal' && /^tax_working_/.test(node.id)
    ).length,
    6
  );
});

test('formal correspondence index has 22273 accepted records', () => {
  const index = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/cross-view-correspondences.json'
  );
  assert.equal(index.records.length, 22273);
  assert.ok(index.records.every(record =>
    record.status === 'accepted' &&
    record.relationship_type === 'terminal_representation'
  ));
});

test('taxonomy and phylogeny landing candidates use accepted correspondence index', () => {
  const hypothesis = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/hypothesis.json'
  );
  const taxonomy = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/taxonomy.json'
  );
  const correspondence = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/cross-view-correspondences.json'
  );
  const candidates = buildFilteredTetrapodLandingCandidates({
    hypothesis,
    taxonomy,
    correspondenceIndex: correspondence,
  });
  assert.equal(candidates.length, 22273);
  const record = correspondence.records[0];
  const result = resolveCrossViewLanding({
    sourceView: {
      viewType: 'taxonomy',
      viewKey: 'taxonomy:test',
      classificationId: 'pe:classification:test',
      releaseId: 'pe:classification-release:test',
      componentId: 'test-component',
    },
    targetView: {
      viewType: 'phylogeny',
      viewKey: 'phylogeny:test',
      hypothesisId: 'phylo_col_tetrapods_tt6',
      datasetId: 'taxonomy-filtered-tetrapod-tt6',
    },
    sourceSelection: {
      placementId: record.taxonomyPlacementId,
      scientificName: record.provenance.scientificName,
      rank: 'species',
      identifiers: [{
        provider: 'col_base',
        type: 'provider-source-record-id',
        value: record.provenance.providerRecordId,
      }],
    },
    targetCandidates: candidates,
  });
  assert.equal(result.nodeId, record.phylogenyNodeId);
});

test('reverse phylogeny terminal selection identifies accepted CoL taxon', () => {
  const hypothesis = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/hypothesis.json'
  );
  const taxonomy = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/taxonomy.json'
  );
  const correspondence = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/cross-view-correspondences.json'
  );
  const record = correspondence.records[0];
  const node = hypothesis.nodes.find(
    node => node.id === record.phylogenyNodeId
  );
  const selection = derivePhylogenySelection({
    nodeId: node.id,
    graph: null,
    hypothesis,
    taxonomyData: Object.fromEntries(
      taxonomy.taxonomy.map(taxon => [taxon.id, taxon])
    ),
    correspondenceIndex: correspondence,
  });
  assert.equal(selection.scientificName, record.provenance.scientificName);
  assert.equal(selection.placementId, record.taxonomyPlacementId);
  assert.equal(selection.identifiers[0].value, record.provenance.providerRecordId);
});

test('Working314-only terminals have no fabricated CoL destination', () => {
  const hypothesis = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/hypothesis.json'
  );
  const correspondence = readJson(
    'data/taxonomy-filtered-tetrapod-tt6-v1/cross-view-correspondences.json'
  );
  const node = hypothesis.nodes.find(
    node => node.type === 'terminal' && /^tax_working_/.test(node.id)
  );
  assert.ok(node);
  assert.equal(
    correspondence.records.some(record =>
      record.phylogenyNodeId === node.id
    ),
    false
  );
});

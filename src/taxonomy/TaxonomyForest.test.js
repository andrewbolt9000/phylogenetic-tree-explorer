import test from 'node:test';
import assert from 'node:assert/strict';
import { TaxonomyForest } from './TaxonomyForest.js';

function fixture() {
  const placements = [
    {
      id: 'top',
      parentPlacementId: null,
      rank: 'class',
      displayName: 'Tetrapoda',
      sourceRecordId: 'top-source',
      sourceParentRecordId: '8VVWB',
      parentResolution: 'outside_package',
    },
    {
      id: 'context',
      parentPlacementId: 'top',
      rank: 'order',
      displayName: 'Contextual order',
      sourceRecordId: 'context-source',
      parentResolution: 'resolved_accepted',
    },
    {
      id: 'accepted',
      parentPlacementId: 'context',
      rank: 'species',
      displayName: 'Accepted species',
      sourceRecordId: 'accepted-source',
      parentResolution: 'resolved_accepted',
    },
    {
      id: 'provisional',
      parentPlacementId: 'top',
      rank: 'species',
      displayName: 'Provisional species',
      sourceRecordId: 'provisional-source',
      parentResolution: 'resolved',
    },
  ];
  const nameUsages = [
    {
      id: 'usage-top',
      classificationPlacementId: 'top',
      scientificName: 'Tetrapoda',
      rank: 'class',
      status: 'accepted',
      sourceStatus: 'accepted',
      sourceParentRecordId: '8VVWB',
      sourceRecordOccurrenceId: 'occ-top',
    },
    {
      id: 'usage-context',
      classificationPlacementId: 'context',
      scientificName: 'Contextual order',
      rank: 'order',
      status: 'synonym',
      sourceStatus: 'synonym',
      sourceRecordOccurrenceId: 'occ-context',
      mappingStatus: 'provisional',
    },
    {
      id: 'usage-accepted',
      classificationPlacementId: 'accepted',
      scientificName: 'Accepted species',
      rank: 'species',
      status: 'accepted',
      sourceStatus: 'accepted',
      sourceRecordOccurrenceId: 'occ-accepted',
      mappingStatus: 'provisional',
    },
    {
      id: 'usage-provisional',
      classificationPlacementId: 'provisional',
      scientificName: 'Provisional species',
      rank: 'species',
      status: 'provisional',
      sourceStatus: 'provisionally accepted',
      sourceRecordOccurrenceId: 'occ-provisional',
      mappingStatus: 'unresolved',
    },
    {
      id: 'usage-synonym',
      classificationPlacementId: 'synonym-placement',
      acceptedNameUsageId: 'usage-accepted',
      scientificName: 'Former name',
      rank: 'species',
      status: 'synonym',
      sourceStatus: 'synonym',
      sourceRecordOccurrenceId: 'occ-synonym',
    },
  ];
  return new TaxonomyForest({
    classificationId: 'classification',
    releaseId: 'release',
    placements,
    nameUsages,
  });
}

test('taxonomy forest builds disconnected components without a synthetic root', () => {
  const forest = fixture();
  forest.placements.set('other', {
    id: 'other',
    parentPlacementId: null,
    rank: 'order',
    displayName: 'Galliformes',
  });
  forest.usageByPlacementId.set('other', {
    id: 'usage-other',
    classificationPlacementId: 'other',
    scientificName: 'Galliformes',
    rank: 'order',
    status: 'accepted',
  });
  const rebuilt = new TaxonomyForest({
    classificationId: forest.classificationId,
    releaseId: forest.releaseId,
    placements: Array.from(forest.placements.values()),
    nameUsages: Array.from(forest.usageById.values()),
  });
  const components = rebuilt.getComponents();
  assert.equal(components.length, 2);
  assert.equal(components.some(component => component.name === 'Tetrapoda'), true);
  assert.equal(components.some(component => component.name === 'Galliformes'), true);
  assert.equal(rebuilt.getComponent('synthetic-root'), null);
});

test('component projection preserves parent-child edges and contextual ancestors', () => {
  const forest = fixture();
  const projection = forest.buildComponentProjection('top');
  const ids = new Set(projection.nodes.map(node => node.id));
  assert.equal(ids.has('top'), true);
  assert.equal(ids.has('context'), true);
  assert.equal(ids.has('accepted'), true);
  assert.equal(ids.has('provisional'), true);
  assert.equal(projection.nodes.find(node => node.id === 'context').contextual, true);
  assert.ok(projection.links.some(link =>
    link.sourceId === 'context' && link.targetId === 'accepted'
  ));
  assert.equal(projection.links.some(link => link.sourceId === 'top' &&
    link.targetId === 'accepted'), false);
});

test('synonyms stay on accepted placement detail and source status remains distinct', () => {
  const forest = fixture();
  const details = forest.getPlacementDetails('accepted');
  assert.equal(details.usage.status, 'accepted');
  assert.equal(details.usage.sourceStatus, 'accepted');
  assert.equal(details.usage.mappingStatus, 'provisional');
  assert.equal(details.synonyms.length, 1);
  assert.equal(details.synonyms[0].scientificName, 'Former name');
});

test('stable placement identity and missing parent context are retained', () => {
  const forest = fixture();
  const component = forest.getComponent('top');
  assert.equal(component.componentTopPlacementId, 'top');
  assert.equal(component.sourceParentRecordId, '8VVWB');
  assert.equal(component.parentResolution, 'outside_package');
  assert.equal(component.outsideRetainedPackage, true);
});

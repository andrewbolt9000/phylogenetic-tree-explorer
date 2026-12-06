import test from 'node:test';
import assert from 'node:assert/strict';

import { ImagePreferenceStore } from './ImagePreferenceStore.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
  };
}

test('human image preference persists and is scoped by provisional source identity', () => {
  const storage = memoryStorage();
  const store = new ImagePreferenceStore(storage);
  const identity = {
    kind: 'provisional',
    specificNodeUuid: 'node-uuid-1',
    workingTaxonId: 'tax_working_1',
    sourceProvider: 'cladovision-candidate',
    sourceTaxonId: '1',
    scientificName: 'Ornithorhynchus anatinus',
  };
  const image = {
    imageUuid: 'image-1',
    attribution: 'Test Creator',
    contributor: 'Test Contributor',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    sourceUrl: 'https://api.phylopic.org/images/image-1',
  };
  store.set(identity, image, new Date('2026-11-21T20:00:00.000Z'));
  const reloaded = new ImagePreferenceStore(storage);
  const saved = reloaded.get(identity);
  assert.equal(saved.imageUuid, 'image-1');
  assert.equal(saved.humanSelected, true);
  assert.equal(saved.identity.kind, 'provisional');
  assert.equal(saved.identity.specificNodeUuid, 'node-uuid-1');
});

test('canonical preference does not merge different provisional identities', () => {
  const store = new ImagePreferenceStore(memoryStorage());
  const canonical = { kind: 'canonical', canonicalTaxonId: 'pe:taxon:11111111-1111-4111-8111-111111111111' };
  const provisionalA = { kind: 'provisional', specificNodeUuid: 'node-a', workingTaxonId: 'tax_working_1' };
  const provisionalB = { kind: 'provisional', specificNodeUuid: 'node-b', workingTaxonId: 'tax_working_2' };
  store.set(canonical, { imageUuid: 'canonical-image' });
  assert.equal(store.get(canonical).imageUuid, 'canonical-image');
  assert.equal(store.get(provisionalA), null);
  assert.equal(store.get(provisionalB), null);
  store.set(provisionalA, { imageUuid: 'image-a' });
  store.set(provisionalB, { imageUuid: 'image-b' });
  assert.equal(store.get(provisionalA).imageUuid, 'image-a');
  assert.equal(store.get(provisionalB).imageUuid, 'image-b');
});

test('browsing is not part of storage: a saved preference remains until explicit set', () => {
  const store = new ImagePreferenceStore(memoryStorage());
  const identity = { kind: 'provisional', workingTaxonId: 'tax_working_1', specificNodeUuid: 'node-1' };
  store.set(identity, { imageUuid: 'saved-image' });
  assert.equal(store.get(identity).imageUuid, 'saved-image');
  assert.equal(store.get(identity).humanSelected, true);
});

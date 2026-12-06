import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTaxonomySearchResult,
  taxonomySearchResultType,
} from './searchResultPresentation.js';

const base = {
  name: 'Exampleus testus',
  rank: 'species',
  componentName: 'Tetrapoda',
};

test('accepted result identifies placement and rank', () => {
  const result = { ...base, status: 'accepted', sourceStatus: 'accepted' };
  assert.equal(taxonomySearchResultType(result), 'accepted');
  assert.equal(
    formatTaxonomySearchResult(result),
    'Exampleus testus — species — Accepted placement in CoL Base — Tetrapoda'
  );
});

test('confirmed synonym identifies source name and accepted destination', () => {
  const result = {
    ...base,
    status: 'synonym',
    sourceStatus: 'synonym',
    acceptedTargetName: 'Acceptedus testus',
  };
  const label = formatTaxonomySearchResult(result);
  assert.equal(taxonomySearchResultType(result), 'synonym');
  assert.match(label, /Synonym → accepted placement: Acceptedus testus/);
  assert.match(label, /select to navigate/);
});

test('ambiguous usage is distinguished and has no destination claim', () => {
  const result = {
    ...base,
    status: 'unresolved',
    sourceStatus: 'ambiguous synonym',
  };
  const label = formatTaxonomySearchResult(result);
  assert.equal(taxonomySearchResultType(result), 'ambiguous');
  assert.match(label, /Ambiguous synonym/);
  assert.match(label, /no verified destination/);
  assert.doesNotMatch(label, /accepted placement:/);
});

test('unresolved usage remains detail-only without destination', () => {
  const result = {
    ...base,
    status: 'unresolved',
    sourceStatus: 'unresolved',
  };
  const label = formatTaxonomySearchResult(result);
  assert.equal(taxonomySearchResultType(result), 'unresolved');
  assert.match(label, /Unresolved usage/);
  assert.match(label, /source detail only/);
});

test('provisional source status is not labeled accepted or as correspondence review', () => {
  const result = {
    ...base,
    status: 'provisional',
    sourceStatus: 'provisionally accepted',
    mappingStatus: 'unresolved',
  };
  const label = formatTaxonomySearchResult(result);
  assert.equal(taxonomySearchResultType(result), 'provisional');
  assert.match(label, /Provisional source usage; not accepted in CoL Base/);
  assert.doesNotMatch(label, /Accepted placement/);
  assert.doesNotMatch(label, /correspondence/);
});

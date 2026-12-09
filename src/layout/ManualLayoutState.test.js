import test from 'node:test';
import assert from 'node:assert/strict';
import { ManualLayoutState } from './ManualLayoutState.js';

test('manual layout records isolate view, dataset and node identifiers', () => {
  const state = new ManualLayoutState();
  assert.equal(state.set('taxonomy', 'col-base-taxonomy', 'node-a', {
    x: 10,
    y: 20,
    locked: true,
  }), true);
  state.set('taxonomy', 'phylopic-filtered-col-tetrapod-pruned', 'node-a', {
    x: 30,
    y: 40,
    locked: false,
  });
  state.set('phylogeny', 'working-314', 'node-a', {
    x: 50,
    y: 60,
    locked: true,
  });

  assert.deepEqual(
    state.get('taxonomy', 'col-base-taxonomy', 'node-a'),
    { x: 10, y: 20, locked: true }
  );
  assert.deepEqual(
    state.get('taxonomy', 'phylopic-filtered-col-tetrapod-pruned', 'node-a'),
    { x: 30, y: 40, locked: false }
  );
  assert.deepEqual(
    state.get('phylogeny', 'working-314', 'node-a'),
    { x: 50, y: 60, locked: true }
  );
  assert.equal(state.get('phylogeny', 'working-314-pruned', 'node-a'), null);
});

test('manual layout serialization round-trips and rejects malformed records', () => {
  const state = new ManualLayoutState();
  state.set('taxonomy', 'col-base-taxonomy', 'node-a', {
    x: 12.5,
    y: -20,
    locked: true,
  });
  const restored = new ManualLayoutState(state.serialize());
  assert.deepEqual(
    restored.get('taxonomy', 'col-base-taxonomy', 'node-a'),
    { x: 12.5, y: -20, locked: true }
  );
  assert.throws(
    () => new ManualLayoutState('{bad json'),
    /valid JSON/
  );
});

test('unlock preserves record coordinates and clearing dataset is isolated', () => {
  const state = new ManualLayoutState();
  state.set('taxonomy', 'col-base-taxonomy', 'node-a', {
    x: 12,
    y: 34,
    locked: true,
  });
  state.set('phylogeny', 'working-314', 'node-a', {
    x: 56,
    y: 78,
    locked: true,
  });
  assert.equal(state.setLocked('taxonomy', 'col-base-taxonomy', 'node-a', false), true);
  assert.deepEqual(
    state.get('taxonomy', 'col-base-taxonomy', 'node-a'),
    { x: 12, y: 34, locked: false }
  );
  state.clearDataset('taxonomy', 'col-base-taxonomy');
  assert.equal(state.get('taxonomy', 'col-base-taxonomy', 'node-a'), null);
  assert.ok(state.get('phylogeny', 'working-314', 'node-a'));
});

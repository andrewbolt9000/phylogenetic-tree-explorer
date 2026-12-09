import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCK_REASON, UserLockRegistry, UserLockStore, UserLockStoreError } from './userLockStore.js';

const store = () => new UserLockStore({ viewType: 'taxonomy', datasetId: 'dataset-a' });

test('a lock records view type, dataset, node, position, creation order and status', () => {
  const locks = store();
  const record = locks.setLock('n1', { x: 10, y: -5 });
  assert.deepEqual(
    { ...record, dormantReason: record.dormantReason.code },
    {
      id: 'taxonomy:dataset-a:n1', viewType: 'taxonomy', datasetId: 'dataset-a', nodeId: 'n1',
      position: { x: 10, y: -5 }, order: 1, status: 'dormant', dormantReason: 'NOT_EVALUATED',
    },
  );
  assert.ok(Object.isFrozen(record) && Object.isFrozen(record.position));
  assert.equal(locks.getLock('n1'), record);
  assert.equal(locks.size, 1);
});

test('locks are kept in creation order and a replaced lock takes a new, later order', () => {
  const locks = store();
  locks.setLock('a', { x: 0, y: 0 });
  locks.setLock('b', { x: 1, y: 1 });
  locks.setLock('c', { x: 2, y: 2 });
  assert.deepEqual(locks.locks().map((l) => [l.nodeId, l.order]), [['a', 1], ['b', 2], ['c', 3]]);
  locks.setLock('a', { x: 9, y: 9 });
  assert.deepEqual(locks.locks().map((l) => [l.nodeId, l.order]), [['b', 2], ['c', 3], ['a', 4]]);
  assert.deepEqual(locks.getLock('a').position, { x: 9, y: 9 });
  assert.equal(locks.size, 3);
  assert.equal(locks.removeLock('b').nodeId, 'b');
  assert.equal(locks.removeLock('b'), null);
  locks.setLock('d', { x: 0, y: 0 });
  assert.equal(locks.getLock('d').order, 5, 'orders are never reused');
});

test('invalid locks are rejected', () => {
  const locks = store();
  for (const [id, position] of [['', { x: 0, y: 0 }], ['n', { x: NaN, y: 0 }], ['n', { x: 0 }], ['n', null], [7, { x: 0, y: 0 }]]) {
    assert.throws(() => locks.setLock(id, position), UserLockStoreError, JSON.stringify([id, position]));
  }
  assert.throws(() => new UserLockStore({ viewType: '', datasetId: 'x' }), UserLockStoreError);
  assert.throws(() => new UserLockStore({ viewType: 'taxonomy' }), UserLockStoreError);
  assert.equal(locks.size, 0);
});

test('change events fire per change, once per transaction, and unsubscribe', () => {
  const locks = store();
  const events = [];
  const off = locks.on('change', (event) => events.push(event.type));
  locks.setLock('a', { x: 0, y: 0 });
  locks.removeLock('a');
  locks.removeLock('a');
  assert.deepEqual(events, ['set', 'remove'], 'removing nothing is not a change');
  events.length = 0;
  locks.transaction((s) => {
    s.setLock('a', { x: 0, y: 0 });
    s.setLock('b', { x: 1, y: 1 });
    s.removeLock('a');
  });
  assert.deepEqual(events, ['batch']);
  locks.transaction(() => {});
  assert.deepEqual(events, ['batch'], 'an empty transaction notifies nothing');
  assert.equal(locks.clear().length, 1);
  assert.deepEqual(events, ['batch', 'clear']);
  off();
  locks.setLock('z', { x: 0, y: 0 });
  assert.equal(events.length, 2);
  assert.throws(() => locks.on('exploded', () => {}), RangeError);
  assert.throws(() => locks.on('change', 5), TypeError);
});

test('recording an evaluation changes only status and reason, and reports only real changes', () => {
  const locks = store();
  const record = locks.setLock('a', { x: 3, y: 4 });
  const statusEvents = [];
  locks.on('status', (event) => statusEvents.push(event.changed));
  const reason = { code: LOCK_REASON.LOCK_UNREACHABLE, message: 'too far', details: { distance: 50 } };

  assert.deepEqual(locks.recordEvaluation([{ nodeId: 'a', status: 'dormant', reason }]), [record.id]);
  const dormant = locks.getLock('a');
  assert.equal(dormant.status, 'dormant');
  assert.equal(dormant.dormantReason.code, 'LOCK_UNREACHABLE');
  assert.deepEqual(dormant.dormantReason.details, { distance: 50 });
  assert.deepEqual(dormant.position, { x: 3, y: 4 });
  assert.equal(dormant.order, record.order);

  assert.deepEqual(locks.recordEvaluation([{ nodeId: 'a', status: 'dormant', reason }]), [], 'an identical outcome is not a change');
  assert.deepEqual(locks.recordEvaluation([{ nodeId: 'missing', status: 'active', reason: null }]), []);
  locks.recordEvaluation([{ nodeId: 'a', status: 'active', reason: null }]);
  assert.equal(locks.getLock('a').status, 'active');
  assert.equal(locks.getLock('a').dormantReason, null);
  assert.deepEqual(statusEvents, [[record.id], [record.id]]);

  locks.resetEvaluation();
  assert.equal(locks.getLock('a').dormantReason.code, 'NOT_EVALUATED');
});

test('reason codes include the required structured set', () => {
  for (const code of [
    'LOCK_OFF_BASE_GEOMETRY', 'LOCK_CONFLICTS_WITH_EARLIER_LOCK', 'LOCK_UNREACHABLE', 'LOCK_TOO_CLOSE',
    'ALIGNMENT_CONFLICT', 'IK_TOPOLOGY_UNSUPPORTED', 'IK_NOT_AVAILABLE',
  ]) {
    assert.equal(LOCK_REASON[code], code);
  }
  assert.ok(Object.isFrozen(LOCK_REASON));
});

test('remembered positions are placement hints and never locks', () => {
  const locks = store();
  locks.rememberPosition('a', { x: 4, y: 5 });
  assert.equal(locks.size, 0);
  assert.equal(locks.getLock('a'), null);
  assert.equal(locks.hasLock('a'), false);
  assert.deepEqual(locks.recallPosition('a'), { x: 4, y: 5 });
  assert.deepEqual(locks.placementHints(['a', 'b']), { a: { x: 4, y: 5 } });
  locks.setLock('b', { x: 0, y: 0 });
  assert.equal(locks.recallPosition('b'), null, 'a lock is not a remembered position either');
  assert.equal(locks.forgetPosition('a'), true);
  assert.equal(locks.recallPosition('a'), null);
  assert.throws(() => locks.rememberPosition('a', { x: Infinity, y: 0 }), UserLockStoreError);
});

test('a store serializes to plain data and restores with every lock awaiting evaluation', () => {
  const locks = store();
  locks.setLock('a', { x: 1, y: 2 });
  locks.setLock('b', { x: 3, y: 4 });
  locks.removeLock('a');
  locks.setLock('c', { x: 5, y: 6 });
  locks.rememberPosition('z', { x: 9, y: 9 });
  locks.recordEvaluation([{ nodeId: 'b', status: 'active', reason: null }]);

  const data = JSON.parse(JSON.stringify(locks.serialize()));
  assert.deepEqual(data.locks.map((l) => [l.nodeId, l.order]), [['b', 2], ['c', 3]]);
  assert.ok(!JSON.stringify(data).includes('status'), 'evaluation results are derived, not stored');

  const restored = UserLockStore.restore(data);
  assert.deepEqual(restored.locks().map((l) => [l.nodeId, l.order, l.position]), [['b', 2, { x: 3, y: 4 }], ['c', 3, { x: 5, y: 6 }]]);
  assert.equal(restored.getLock('b').dormantReason.code, 'NOT_EVALUATED');
  assert.deepEqual(restored.recallPosition('z'), { x: 9, y: 9 });
  assert.equal(restored.setLock('d', { x: 0, y: 0 }).order, 4, 'creation order continues where it stopped');
});

test('invalid persisted data is rejected', () => {
  const good = (() => { const s = store(); s.setLock('a', { x: 0, y: 0 }); return s.serialize(); })();
  const bad = [
    null, { ...good, version: 2 }, { ...good, locks: 'x' }, { ...good, viewType: '' },
    { ...good, locks: [{ nodeId: 'a', x: 0, y: 0, order: 1 }, { nodeId: 'a', x: 1, y: 1, order: 2 }] },
    { ...good, locks: [{ nodeId: 'a', x: 0, y: 0, order: 1 }, { nodeId: 'b', x: 1, y: 1, order: 1 }] },
    { ...good, locks: [{ nodeId: 'a', x: NaN, y: 0, order: 1 }] },
    { ...good, locks: [{ nodeId: 'a', x: 0, y: 0, order: 0 }] },
  ];
  for (const data of bad) assert.throws(() => UserLockStore.restore(data), UserLockStoreError, JSON.stringify(data));
});

test('each view type and dataset has its own independent store', () => {
  const registry = new UserLockRegistry();
  const taxonomyA = registry.get('taxonomy', 'dataset-a');
  const phylogenyA = registry.get('phylogeny', 'dataset-a');
  const taxonomyB = registry.get('taxonomy', 'dataset-b');
  assert.equal(new Set([taxonomyA, phylogenyA, taxonomyB]).size, 3);
  assert.equal(registry.get('taxonomy', 'dataset-a'), taxonomyA, 'the same view and dataset returns the same store');
  assert.equal(registry.has('taxonomy', 'dataset-a'), true);
  assert.equal(registry.has('taxonomy', 'dataset-z'), false);

  taxonomyA.setLock('n1', { x: 1, y: 1 });
  phylogenyA.setLock('n1', { x: 2, y: 2 });
  assert.equal(taxonomyB.getLock('n1'), null);
  assert.deepEqual(taxonomyA.getLock('n1').position, { x: 1, y: 1 });
  assert.deepEqual(phylogenyA.getLock('n1').position, { x: 2, y: 2 });
  assert.notEqual(taxonomyA.getLock('n1').id, phylogenyA.getLock('n1').id);
  taxonomyA.clear();
  assert.equal(phylogenyA.size, 1, 'clearing one store leaves the others');

  // Ids that look like each other do not collide.
  const odd = registry.get('a', 'b:c');
  const other = registry.get('a:b', 'c');
  assert.notEqual(odd, other);
});

test('a registry serializes and restores every store', () => {
  const registry = new UserLockRegistry();
  registry.get('taxonomy', 'a').setLock('n1', { x: 1, y: 2 });
  registry.get('phylogeny', 'a').setLock('n2', { x: 3, y: 4 });
  const restored = UserLockRegistry.restore(JSON.parse(JSON.stringify(registry.serialize())));
  assert.deepEqual(restored.get('taxonomy', 'a').getLock('n1').position, { x: 1, y: 2 });
  assert.deepEqual(restored.get('phylogeny', 'a').getLock('n2').position, { x: 3, y: 4 });
  assert.equal(restored.stores().length, 2);
  assert.throws(() => UserLockRegistry.restore({ version: 1, stores: [registry.get('taxonomy', 'a').serialize(), registry.get('taxonomy', 'a').serialize()] }), UserLockStoreError);
  assert.throws(() => UserLockRegistry.restore({ version: 9, stores: [] }), UserLockStoreError);
});

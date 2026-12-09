/**
 * Phase A2 persistent user-lock store.
 *
 * A user lock is a decision: "this node stays at this position". It belongs to a
 * view type and a dataset, not to a layout configuration or to an engine, so it
 * survives graph expansion and collapse, a node leaving the visible graph, a
 * layout change, and rebuilding the view for the same view type and dataset.
 *
 * The store holds only the decisions. Whether a lock can be applied right now is
 * the engine's evaluation, written back as `status` and `dormantReason`. A lock
 * the engine cannot apply stays here, dormant, with the reason; it is never
 * deleted and its position is never changed to make it fit.
 *
 * A *remembered position* is different and is kept apart: it records where a node
 * last rested and may only seed the initial position of a node that has none. It
 * never constrains anything and never appears as a lock.
 *
 * No DOM, engine or settings code is used here. `serialize()` returns plain data
 * for a future persistence layer.
 */

export class UserLockStoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'UserLockStoreError';
    this.code = code;
  }
}

/** Machine-readable reasons a lock is dormant. */
export const LOCK_REASON = Object.freeze({
  NOT_EVALUATED: 'NOT_EVALUATED',
  NODE_NOT_IN_GRAPH: 'NODE_NOT_IN_GRAPH',
  LOCK_OFF_BASE_GEOMETRY: 'LOCK_OFF_BASE_GEOMETRY',
  LOCK_CONFLICTS_WITH_ANCHOR: 'LOCK_CONFLICTS_WITH_ANCHOR',
  LOCK_CONFLICTS_WITH_EARLIER_LOCK: 'LOCK_CONFLICTS_WITH_EARLIER_LOCK',
  LOCK_UNREACHABLE: 'LOCK_UNREACHABLE',
  LOCK_TOO_CLOSE: 'LOCK_TOO_CLOSE',
  ALIGNMENT_CONFLICT: 'ALIGNMENT_CONFLICT',
  TEMPORARY_CONSTRAINT_CONFLICT: 'TEMPORARY_CONSTRAINT_CONFLICT',
  IK_TOPOLOGY_UNSUPPORTED: 'IK_TOPOLOGY_UNSUPPORTED',
  IK_NOT_AVAILABLE: 'IK_NOT_AVAILABLE',
});

const STORE_FORMAT_VERSION = 1;
const STORE_EVENTS = new Set(['change', 'status']);

function requireText(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new UserLockStoreError('INVALID_LOCK', `${label} must be a non-empty string; received ${JSON.stringify(value)}.`);
  }
  return value;
}

function requirePosition(position, label) {
  if (position === null || typeof position !== 'object' || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    throw new UserLockStoreError('INVALID_LOCK', `${label} needs finite x and y; received ${JSON.stringify(position)}.`);
  }
  return Object.freeze({ x: position.x, y: position.y });
}

function sameReason(a, b) {
  return (a === null && b === null)
    || (a !== null && b !== null && a.code === b.code && JSON.stringify(a.details) === JSON.stringify(b.details));
}

const NOT_EVALUATED_REASON = Object.freeze({
  code: LOCK_REASON.NOT_EVALUATED,
  message: 'No engine has evaluated this lock yet.',
  details: Object.freeze({}),
});

export class UserLockStore {
  constructor({ viewType, datasetId } = {}) {
    this._viewType = requireText(viewType, 'viewType');
    this._datasetId = requireText(datasetId, 'datasetId');
    this._locks = new Map();
    this._remembered = new Map();
    this._nextOrder = 1;
    this._listeners = new Map([...STORE_EVENTS].map((name) => [name, new Set()]));
    this._batchDepth = 0;
    this._batchChanged = false;
  }

  get viewType() {
    return this._viewType;
  }

  get datasetId() {
    return this._datasetId;
  }

  get size() {
    return this._locks.size;
  }

  /** Every lock in creation order. */
  locks() {
    return [...this._locks.values()].sort((a, b) => a.order - b.order);
  }

  getLock(nodeId) {
    return this._locks.get(nodeId) ?? null;
  }

  hasLock(nodeId) {
    return this._locks.has(nodeId);
  }

  /**
   * Creates the lock for a node, or replaces its position. A lock that is created
   * or replaced takes the next creation order, so a later decision never outranks
   * an earlier lock on another node.
   */
  setLock(nodeId, position) {
    requireText(nodeId, 'nodeId');
    const record = Object.freeze({
      id: `${this._viewType}:${this._datasetId}:${nodeId}`,
      viewType: this._viewType,
      datasetId: this._datasetId,
      nodeId,
      position: requirePosition(position, `The lock on "${nodeId}"`),
      order: this._nextOrder,
      status: 'dormant',
      dormantReason: NOT_EVALUATED_REASON,
    });
    this._nextOrder += 1;
    this._locks.set(nodeId, record);
    this._changed({ type: 'set', nodeId });
    return record;
  }

  /** Removes a lock and returns it, or null when the node had none. */
  removeLock(nodeId) {
    const record = this._locks.get(nodeId) ?? null;
    if (record === null) return null;
    this._locks.delete(nodeId);
    this._changed({ type: 'remove', nodeId });
    return record;
  }

  /** Removes every lock and returns them in creation order. */
  clear() {
    const removed = this.locks();
    if (removed.length === 0) return removed;
    this._locks.clear();
    this._changed({ type: 'clear' });
    return removed;
  }

  /** Runs `action` and notifies 'change' once afterwards, however many locks it changed. */
  transaction(action) {
    this._batchDepth += 1;
    try {
      return action(this);
    } finally {
      this._batchDepth -= 1;
      if (this._batchDepth === 0 && this._batchChanged) {
        this._batchChanged = false;
        this._emit('change', { type: 'batch' });
      }
    }
  }

  /**
   * Called by an engine after it evaluates the locks. Only `status` and
   * `dormantReason` change; position and creation order never do. Emits 'status'
   * with the ids whose outcome changed.
   * @param {Array<{nodeId: string, status: 'active'|'dormant', reason: object|null}>} results
   */
  recordEvaluation(results) {
    const changed = [];
    for (const { nodeId, status, reason } of results) {
      const record = this._locks.get(nodeId);
      if (!record) continue;
      const dormantReason = status === 'active' ? null : Object.freeze({
        code: reason.code, message: reason.message, details: Object.freeze({ ...(reason.details ?? {}) }),
      });
      if (record.status === status && sameReason(record.dormantReason, dormantReason)) continue;
      this._locks.set(nodeId, Object.freeze({ ...record, status, dormantReason }));
      changed.push(record.id);
    }
    if (changed.length > 0) this._emit('status', { changed });
    return changed;
  }

  /** Marks every lock as not evaluated, for when an engine lets go of the store. */
  resetEvaluation() {
    const results = this.locks().map((record) => ({ nodeId: record.nodeId, status: 'dormant', reason: NOT_EVALUATED_REASON }));
    return this.recordEvaluation(results);
  }

  // Remembered positions: placement hints, deliberately not constraints.

  rememberPosition(nodeId, position) {
    requireText(nodeId, 'nodeId');
    this._remembered.set(nodeId, requirePosition(position, `The remembered position of "${nodeId}"`));
  }

  recallPosition(nodeId) {
    return this._remembered.get(nodeId) ?? null;
  }

  forgetPosition(nodeId) {
    return this._remembered.delete(nodeId);
  }

  /** `{ [id]: {x, y} }` for the ids that have a remembered position, for seeding new nodes. */
  placementHints(nodeIds) {
    const hints = {};
    for (const id of nodeIds) {
      const position = this._remembered.get(id);
      if (position) hints[id] = { x: position.x, y: position.y };
    }
    return hints;
  }

  on(event, listener) {
    if (!STORE_EVENTS.has(event)) {
      throw new RangeError(`Unknown lock store event "${String(event)}"; expected one of ${[...STORE_EVENTS].join(', ')}.`);
    }
    if (typeof listener !== 'function') throw new TypeError('A lock store listener must be a function.');
    this._listeners.get(event).add(listener);
    return () => this._listeners.get(event).delete(listener);
  }

  /** Plain data for persistence. Status is derived by evaluation and is not stored. */
  serialize() {
    return {
      version: STORE_FORMAT_VERSION,
      viewType: this._viewType,
      datasetId: this._datasetId,
      nextOrder: this._nextOrder,
      locks: this.locks().map(({ nodeId, position, order }) => ({ nodeId, x: position.x, y: position.y, order })),
      remembered: [...this._remembered].map(([nodeId, position]) => ({ nodeId, x: position.x, y: position.y })),
    };
  }

  /** Rebuilds a store from `serialize()` output; every lock starts as not evaluated. */
  static restore(data) {
    if (data === null || typeof data !== 'object' || data.version !== STORE_FORMAT_VERSION) {
      throw new UserLockStoreError('INVALID_STORE_DATA', `Lock store data must have version ${STORE_FORMAT_VERSION}.`);
    }
    const store = new UserLockStore({ viewType: data.viewType, datasetId: data.datasetId });
    if (!Array.isArray(data.locks) || !Array.isArray(data.remembered ?? [])) {
      throw new UserLockStoreError('INVALID_STORE_DATA', 'Lock store data needs a locks array.');
    }
    const orders = new Set();
    let highest = 0;
    for (const entry of data.locks) {
      const nodeId = requireText(entry?.nodeId, 'A stored lock nodeId');
      if (store._locks.has(nodeId)) throw new UserLockStoreError('INVALID_STORE_DATA', `Node "${nodeId}" has two stored locks.`);
      if (!Number.isInteger(entry.order) || entry.order < 1 || orders.has(entry.order)) {
        throw new UserLockStoreError('INVALID_STORE_DATA', `The lock on "${nodeId}" has an invalid or repeated creation order.`);
      }
      orders.add(entry.order);
      highest = Math.max(highest, entry.order);
      store._locks.set(nodeId, Object.freeze({
        id: `${store._viewType}:${store._datasetId}:${nodeId}`,
        viewType: store._viewType,
        datasetId: store._datasetId,
        nodeId,
        position: requirePosition(entry, `The stored lock on "${nodeId}"`),
        order: entry.order,
        status: 'dormant',
        dormantReason: NOT_EVALUATED_REASON,
      }));
    }
    store._nextOrder = Math.max(highest + 1, Number.isInteger(data.nextOrder) ? data.nextOrder : 1);
    for (const entry of data.remembered ?? []) store.rememberPosition(entry.nodeId, entry);
    return store;
  }

  _changed(event) {
    if (this._batchDepth > 0) {
      this._batchChanged = true;
      return;
    }
    this._emit('change', event);
  }

  _emit(event, payload) {
    for (const listener of [...this._listeners.get(event)]) listener(payload);
  }
}

/**
 * One independent store for each (view type, dataset). Rebuilding a view for the
 * same view type and dataset returns the same store, so its locks come back.
 */
export class UserLockRegistry {
  constructor() {
    this._stores = new Map();
  }

  /** The store for a view type and dataset, created empty on first use. */
  get(viewType, datasetId) {
    requireText(viewType, 'viewType');
    requireText(datasetId, 'datasetId');
    const key = JSON.stringify([viewType, datasetId]);
    if (!this._stores.has(key)) this._stores.set(key, new UserLockStore({ viewType, datasetId }));
    return this._stores.get(key);
  }

  has(viewType, datasetId) {
    return this._stores.has(JSON.stringify([viewType, datasetId]));
  }

  stores() {
    return [...this._stores.values()];
  }

  serialize() {
    return { version: STORE_FORMAT_VERSION, stores: this.stores().map((store) => store.serialize()) };
  }

  static restore(data) {
    if (data === null || typeof data !== 'object' || data.version !== STORE_FORMAT_VERSION || !Array.isArray(data.stores)) {
      throw new UserLockStoreError('INVALID_STORE_DATA', `Lock registry data must have version ${STORE_FORMAT_VERSION} and a stores array.`);
    }
    const registry = new UserLockRegistry();
    for (const entry of data.stores) {
      const store = UserLockStore.restore(entry);
      const key = JSON.stringify([store.viewType, store.datasetId]);
      if (registry._stores.has(key)) {
        throw new UserLockStoreError('INVALID_STORE_DATA', `The registry data repeats ${store.viewType}/${store.datasetId}.`);
      }
      registry._stores.set(key, store);
    }
    return registry;
  }
}

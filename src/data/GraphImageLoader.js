/**
 * GraphImageLoader
 *
 * Coordinates visibility-driven loading of taxon-detail records used for
 * tree-node silhouettes, adding bounded retries for transient fetch failures.
 *
 * Behavior:
 * - One in-flight or scheduled attempt per candidate; repeated visibility
 *   changes never create duplicate concurrent requests.
 * - A failed fetch is retried a bounded number of times with exponential
 *   backoff. There is no continuous background polling.
 * - A scheduled retry for a node that is no longer visible is deferred; the
 *   next visibility change that includes the node resumes it without
 *   consuming an extra attempt.
 * - After the attempt budget is exhausted the candidate is not retried again.
 * - markLoaded() records an external success (for example, the detail panel
 *   resolving the same record) and cancels any pending retry.
 * - Logging: the first failure and the final exhausted failure are warned
 *   once each; intermediate retries stay quiet to avoid console flooding.
 */

const IDLE = 'idle';
const PENDING = 'pending';
const SCHEDULED = 'scheduled';
const DEFERRED = 'deferred';
const LOADED = 'loaded';
const EXHAUSTED = 'exhausted';

class GraphImageLoader {
  /**
   * @param {Object} options
   * @param {function(string): Promise<Object>} options.loadDetail - Fetches a taxon-detail record (shared cache lives in the caller).
   * @param {function(Object): void} options.applyDetail - Applies a loaded detail record to the tree.
   * @param {number} [options.maxAttempts=3] - Total attempt budget per candidate.
   * @param {number} [options.baseDelayMs=2000] - Delay before the first retry; doubles per retry.
   * @param {Function} [options.setTimeoutFn] - Injectable timer for tests.
   * @param {Function} [options.clearTimeoutFn] - Injectable timer cancel for tests.
   * @param {{warn: Function}} [options.log] - Injectable logger for tests.
   */
  constructor({
    loadDetail,
    applyDetail,
    maxAttempts = 3,
    baseDelayMs = 2000,
    setTimeoutFn = (fn, delay) => setTimeout(fn, delay),
    clearTimeoutFn = id => clearTimeout(id),
    log = console
  } = {}) {
    if (typeof loadDetail !== 'function' || typeof applyDetail !== 'function') {
      throw new Error('GraphImageLoader requires loadDetail and applyDetail functions');
    }
    this.loadDetail = loadDetail;
    this.applyDetail = applyDetail;
    this.maxAttempts = maxAttempts;
    this.baseDelayMs = baseDelayMs;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.log = log;
    this.states = new Map(); // candidateId -> { status, attempts, timer }
    this.visibleIds = new Set();
    this.disposed = false;
  }

  /**
   * Report the currently visible candidate IDs and request their images.
   * Already loaded, in-flight, retry-pending, and exhausted candidates are skipped.
   * @param {Iterable<string>} candidateIds
   */
  requestVisible(candidateIds) {
    if (this.disposed) return;
    this.visibleIds = new Set(candidateIds);
    for (const candidateId of this.visibleIds) {
      this._request(candidateId);
    }
  }

  /**
   * Record that the candidate's detail was successfully resolved through
   * another path (for example, the detail panel). Cancels any pending retry.
   * Must only be called for an actual successful resolution.
   * @param {string} candidateId
   */
  markLoaded(candidateId) {
    const state = this._state(candidateId);
    if (state.timer !== null) {
      this.clearTimeoutFn(state.timer);
      state.timer = null;
    }
    state.status = LOADED;
  }

  invalidate(candidateId) {
    const state = this._state(candidateId);
    if (state.timer !== null) {
      this.clearTimeoutFn(state.timer);
      state.timer = null;
    }
    if (state.status === PENDING) {
      state.refreshAfterPending = true;
      return;
    }
    state.status = IDLE;
    state.attempts = 0;
    state.refreshAfterPending = false;
    if (this.visibleIds.has(candidateId)) {
      this._request(candidateId);
    }
  }

  /** Cancel all pending retries and stop future work (e.g., on dataset switch). */
  dispose() {
    this.disposed = true;
    for (const state of this.states.values()) {
      if (state.timer !== null) {
        this.clearTimeoutFn(state.timer);
        state.timer = null;
      }
    }
  }

  _state(candidateId) {
    let state = this.states.get(candidateId);
    if (!state) {
      state = {
        status: IDLE,
        attempts: 0,
        timer: null,
        refreshAfterPending: false,
      };
      this.states.set(candidateId, state);
    }
    return state;
  }

  _request(candidateId) {
    const state = this._state(candidateId);
    // PENDING/SCHEDULED: an attempt or retry is already underway - no duplicates.
    // LOADED/EXHAUSTED: nothing further to do.
    if (state.status === IDLE || state.status === DEFERRED) {
      this._attempt(candidateId, state);
    }
  }

  _attempt(candidateId, state) {
    if (this.disposed) return;
    state.status = PENDING;
    state.attempts += 1;
    this.loadDetail(candidateId).then(detail => {
      if (this.disposed) return;
      try {
        this.applyDetail(detail);
        state.status = LOADED;
      } catch (error) {
        state.status = PENDING;
        this._onFailure(candidateId, state, error);
        return;
      }
      if (state.refreshAfterPending) {
        state.refreshAfterPending = false;
        state.attempts = 0;
        state.status = IDLE;
        if (this.visibleIds.has(candidateId)) this._request(candidateId);
      }
    }).catch(error => {
      if (this.disposed) return;
      this._onFailure(candidateId, state, error);
    });
  }

  _onFailure(candidateId, state, error) {
    // Another path (markLoaded) already succeeded while this attempt was in flight.
    if (state.status === LOADED) return;

    if (state.attempts >= this.maxAttempts) {
      state.status = EXHAUSTED;
      this.log.warn(
        `[PhyloExplorer] Graph image detail for candidate ${candidateId} failed after ${state.attempts} attempts; giving up:`,
        error
      );
      return;
    }

    if (state.attempts === 1) {
      this.log.warn(
        `[PhyloExplorer] Graph image detail for candidate ${candidateId} could not be loaded; will retry:`,
        error
      );
    }

    state.status = SCHEDULED;
    const delay = this.baseDelayMs * 2 ** (state.attempts - 1);
    state.timer = this.setTimeoutFn(() => {
      state.timer = null;
      if (this.disposed || state.status !== SCHEDULED) return;
      if (!this.visibleIds.has(candidateId)) {
        // Node is no longer visible; resume on the next visibility change instead.
        state.status = DEFERRED;
        return;
      }
      this._attempt(candidateId, state);
    }, delay);
  }
}

export { GraphImageLoader };

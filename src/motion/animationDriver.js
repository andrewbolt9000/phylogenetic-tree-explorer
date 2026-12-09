/**
 * Frame-based tick driver for a ConstrainedMotionEngine.
 *
 * The engine is a pure numerical object: it never schedules anything. This module
 * is the only place a frame scheduler appears, and the scheduler is injected, so
 * Node tests drive it with a manual scheduler and the browser passes
 * `requestAnimationFrame`. It imports no DOM or rendering code and touches no
 * global at import time.
 *
 * The driver only calls `engine.tick()`. Running N frames with `ticksPerFrame`
 * ticks each is therefore bit-for-bit the same as calling `engine.tick(N * k)`.
 * A frame is scheduled whenever the engine is running, and the engine decides when
 * it stops (settled, tick limit, or `stop()`), so the driver stays idle, with no
 * pending frame, whenever nothing is moving.
 */

export class AnimationDriverError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AnimationDriverError';
    this.code = 'INVALID_ANIMATION_DRIVER';
  }
}

/**
 * Uses the host's `requestAnimationFrame` / `cancelAnimationFrame`, looked up when the
 * driver is created, so importing this module is safe anywhere.
 */
function defaultScheduler() {
  const host = globalThis;
  if (typeof host.requestAnimationFrame !== 'function' || typeof host.cancelAnimationFrame !== 'function') {
    throw new AnimationDriverError(
      'No frame scheduler is available; pass { requestFrame, cancelFrame } when not running in a browser.',
    );
  }
  return {
    requestFrame: (callback) => host.requestAnimationFrame(callback),
    cancelFrame: (handle) => host.cancelAnimationFrame(handle),
  };
}

/**
 * @param {import('./constrainedMotionEngine.js').ConstrainedMotionEngine} engine
 * @param {object} [options]
 * @param {(callback: (time: number) => void) => unknown} [options.requestFrame]
 * @param {(handle: unknown) => void} [options.cancelFrame]
 * @param {number} [options.ticksPerFrame] ticks run per frame while the engine is running
 * @returns {{start(): void, stop(): void, dispose(): void, readonly framePending: boolean, readonly frameCount: number}}
 */
export function createAnimationDriver(engine, options = {}) {
  if (engine === null || typeof engine !== 'object' || typeof engine.tick !== 'function' || typeof engine.on !== 'function') {
    throw new AnimationDriverError('createAnimationDriver() requires a motion engine.');
  }
  for (const name of Object.keys(options)) {
    if (!['requestFrame', 'cancelFrame', 'ticksPerFrame'].includes(name)) {
      throw new AnimationDriverError(`Unknown animation driver option "${name}".`);
    }
  }
  const { ticksPerFrame = 1 } = options;
  if (!Number.isInteger(ticksPerFrame) || ticksPerFrame < 1) {
    throw new AnimationDriverError(`ticksPerFrame must be a positive integer; received ${String(ticksPerFrame)}.`);
  }
  if ((options.requestFrame === undefined) !== (options.cancelFrame === undefined)) {
    throw new AnimationDriverError('requestFrame and cancelFrame must be supplied together.');
  }
  const scheduler = options.requestFrame === undefined
    ? defaultScheduler()
    : { requestFrame: options.requestFrame, cancelFrame: options.cancelFrame };

  let pending = null;
  let disposed = false;
  let frames = 0;

  const schedule = () => {
    if (disposed || pending !== null) return;
    pending = { handle: scheduler.requestFrame(frame) };
  };

  function frame() {
    pending = null;
    if (disposed || !engine.running) return;
    frames += 1;
    for (let i = 0; i < ticksPerFrame && engine.running; i += 1) engine.tick();
    if (engine.running) schedule();
  }

  // Reheat, resume or setGraph({ reheat }) on the engine wakes an idle driver.
  const offStart = engine.on('start', schedule);

  return {
    /** Runs the engine from its current alpha; idle when nothing remains to simulate. */
    start() {
      if (disposed) throw new AnimationDriverError('This animation driver was disposed.');
      engine.resume();
      schedule();
    },
    /** Stops the engine and cancels the pending frame. */
    stop() {
      engine.stop();
      if (pending !== null) {
        scheduler.cancelFrame(pending.handle);
        pending = null;
      }
    },
    /** Detaches from the engine and cancels the pending frame; the engine keeps its state. */
    dispose() {
      if (disposed) return;
      disposed = true;
      offStart();
      if (pending !== null) {
        scheduler.cancelFrame(pending.handle);
        pending = null;
      }
    },
    get framePending() {
      return pending !== null;
    },
    get frameCount() {
      return frames;
    },
  };
}

/**
 * Deterministic frame scheduler for tests and tooling: frames run only when
 * `step()` is called, never on a timer.
 */
export function createManualFrameScheduler() {
  let nextHandle = 1;
  const queued = new Map();
  const requestFrame = (callback) => {
    const handle = nextHandle;
    nextHandle += 1;
    queued.set(handle, callback);
    return handle;
  };
  const cancelFrame = (handle) => {
    queued.delete(handle);
  };
  return {
    /** Pass as the options of createAnimationDriver(). */
    driverOptions: Object.freeze({ requestFrame, cancelFrame }),
    requestFrame(callback) {
      const handle = nextHandle;
      nextHandle += 1;
      queued.set(handle, callback);
      return handle;
    },
    cancelFrame(handle) {
      queued.delete(handle);
    },
    get pendingCount() {
      return queued.size;
    },
    /** Runs every frame queued right now (not frames they queue) and returns how many ran. */
    step(time = 0) {
      const due = [...queued];
      queued.clear();
      for (const [, callback] of due) callback(time);
      return due.length;
    },
  };
}

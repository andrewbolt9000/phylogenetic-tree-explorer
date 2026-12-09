/**
 * Phase A2 per-node constraint ownership with geometric composition.
 *
 * Four kinds of constraint are stored separately and never overwrite each other:
 *
 *   1. the base constraint from the active layout (a scientific data mapping);
 *   2. system anchors, such as the optional root anchor, each under its own name;
 *   3. temporary constraints held by operations (alignment, dragging), in the
 *      order they were added;
 *   4. the active persistent user lock, supplied by the engine from the lock store.
 *
 * Precedence is in that order. Layers 1 to 3 are validated when they are added: a
 * constraint that cannot coexist with the layers above it is rejected with the
 * offending source named, and nothing changes. The user lock has the lowest
 * precedence, so a lock that conflicts is the one that yields; the engine then
 * keeps it dormant in the lock store rather than deleting it. A user interaction
 * can therefore never overwrite a data mapping.
 *
 * The effective descriptor is the geometric intersection of every active layer
 * (see `constraintComposition.js`), not the narrowest layer.
 */

import { ConstraintConflictError, UnknownTemporaryConstraintError } from './constraintLayers.js';
import { composeConstraints, findConflictingSource } from './constraintComposition.js';
import { validateMotionDescriptor } from './motionDescriptors.js';

export const TEMPORARY_KINDS = Object.freeze(['alignment', 'interaction', 'operation']);

function sameDescriptor(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

export class ComposedNodeLayers {
  constructor(baseDescriptor) {
    this._base = validateMotionDescriptor(baseDescriptor);
    this._anchors = new Map();
    this._temporaries = [];
    this._lock = null;
    this._nextToken = 1;
    this._cache = null;
    this._activeList = null;
    this._effective = null;
    this._composition = null;
  }

  get base() {
    return this._base;
  }

  /** The active persistent lock as a `locked` descriptor, or null when none applies. */
  get user() {
    return this._lock;
  }

  get lock() {
    return this._lock;
  }

  get anchors() {
    return [...this._anchors].map(([name, descriptor]) => Object.freeze({ name, descriptor }));
  }

  get temporaries() {
    return this._temporaries.slice();
  }

  /** The intersection of every active layer, from the latest `recompose()`. */
  get effective() {
    if (this._effective === null) this.recompose();
    return this._effective;
  }

  /** The composition behind `effective`, with the step-by-step outcome of each source. */
  get composition() {
    if (this._composition === null) this.recompose();
    return this._composition;
  }

  /** Sources of layers 1 to 3 in precedence order. */
  sources() {
    return [
      { id: 'base', layer: 'base', descriptor: this._base },
      ...[...this._anchors].map(([name, descriptor]) => ({ id: `anchor:${name}`, layer: 'anchor', descriptor })),
      ...this._temporaries.map((entry) => ({
        id: `temporary:${entry.token}`, layer: 'temporary', token: entry.token, kind: entry.kind, owner: entry.owner,
        descriptor: entry.descriptor,
      })),
    ];
  }

  /** Every active source, the lock last. */
  activeSources() {
    const sources = this.sources();
    if (this._lock) sources.push({ id: 'lock', layer: 'lock', descriptor: this._lock });
    return sources;
  }

  /** Every constraint in force, from the base upwards. */
  activeDescriptors() {
    return this.activeSources().map((source) => ({
      layer: source.layer, descriptor: source.descriptor, token: source.token, owner: source.owner,
    }));
  }

  activeDescriptorList() {
    if (this._activeList === null) this._activeList = Object.freeze(this.activeSources().map((source) => source.descriptor));
    return this._activeList;
  }

  /** True when the base constraint is the only layer 1 to 3 source, so it is also their composition. */
  get baseOnly() {
    return this._anchors.size === 0 && this._temporaries.length === 0;
  }

  /** Composition of layers 1 to 3 only, i.e. what is fixed before any user lock is considered. */
  composeNonLock(preferred, selection = {}) {
    return composeConstraints(this.sources(), { preferred, ...selection });
  }

  /**
   * Recomputes `effective` for the node's current position (used only to choose
   * between two valid intersection points). `selection` may add `preferDirection`
   * and `stickToCurrent` (see `solutionSelection.js`). Returns true when the
   * effective descriptor changed.
   */
  recompose(preferred, selection = {}) {
    const composition = composeConstraints(this.activeSources(), { preferred, ...selection });
    if (!composition.ok) {
      // Unreachable through the public API, which validates every change; kept explicit.
      throw new ConstraintConflictError('The active constraint layers have no common position.', {
        underlyingLayer: composition.failedAt.layer, reason: composition.failedAt.reason, composition,
      });
    }
    const previous = this._effective;
    this._composition = composition;
    this._activeList = null;
    // The effective descriptor is the layer's own object whenever a layer states it exactly, so
    // removing the layers above it gives back the identical object the layer below always held.
    const owner = this.activeSources().find((source) => sameDescriptor(source.descriptor, composition.effective));
    const effective = owner ? owner.descriptor : composition.effective;
    if (previous !== null && sameDescriptor(previous, effective)) {
      this._effective = owner && previous !== effective ? effective : previous;
      return false;
    }
    this._effective = effective;
    return true;
  }

  /** Sets or clears the active lock. The lock store, not this class, decides whether a lock may apply. */
  setLock(descriptor) {
    this._lock = descriptor === null ? null : validateMotionDescriptor(descriptor);
    this._activeList = null;
  }

  /** A copy with a different base, or a ConstraintConflictError when the other layers cannot coexist with it. */
  cloneWithBase(descriptor) {
    const clone = this._copy();
    clone._base = validateMotionDescriptor(descriptor);
    clone._assertCoherent('base', 'the replacement base constraint');
    // The lock is not carried over: the engine re-evaluates every lock against the new base. The
    // effective descriptor is left unset so the engine's first recompose() reports the change.
    return clone;
  }

  setAnchor(name, descriptor) {
    if (typeof name !== 'string' || name.length === 0) throw new TypeError('A system anchor requires a non-empty name.');
    const candidate = validateMotionDescriptor(descriptor);
    const previous = this._anchors.get(name);
    this._anchors.set(name, candidate);
    try {
      this._assertCoherent('anchor', `the system anchor "${name}"`);
    } catch (error) {
      if (previous === undefined) this._anchors.delete(name);
      else this._anchors.set(name, previous);
      throw error;
    }
    this._activeList = null;
  }

  clearAnchor(name) {
    const removed = this._anchors.delete(name);
    this._activeList = null;
    return removed;
  }

  /**
   * Registers a temporary constraint. It must be compatible with the base, the
   * anchors and the temporaries already held. It need not be compatible with the
   * user lock: the lock yields (and the engine reports it dormant).
   */
  addTemporary(descriptor, owner, kind = 'operation') {
    if (typeof owner !== 'string' || owner.length === 0) {
      throw new TypeError('A temporary constraint requires a non-empty owner label.');
    }
    if (!TEMPORARY_KINDS.includes(kind)) {
      throw new TypeError(`A temporary constraint kind must be one of ${TEMPORARY_KINDS.join(', ')}; received ${String(kind)}.`);
    }
    const candidate = validateMotionDescriptor(descriptor);
    const conflict = findConflictingSource(this.sources(), { id: `temporary:${this._nextToken}`, layer: 'temporary', descriptor: candidate });
    if (conflict) {
      throw new ConstraintConflictError(
        `The temporary constraint requested by "${owner}" has no common position with the ${conflict.source.layer} constraint `
        + `"${conflict.source.id}": ${conflict.composition.failedAt.reason}`,
        {
          underlyingLayer: conflict.source.layer,
          underlyingSource: conflict.source.id,
          reason: conflict.composition.failedAt.reason,
          composition: conflict.composition,
        },
      );
    }
    const token = this._nextToken;
    this._nextToken += 1;
    this._temporaries.push(Object.freeze({ token, owner, kind, descriptor: candidate }));
    this._activeList = null;
    return token;
  }

  /**
   * Changes the descriptor of a temporary constraint in place, keeping its token, owner,
   * kind and position among the temporaries (an interaction pin follows the pointer this way).
   * It must be compatible with every other layer except the lock; otherwise nothing changes.
   */
  replaceTemporary(token, descriptor) {
    const position = this._temporaries.findIndex((temporary) => temporary.token === token);
    if (position === -1) throw new UnknownTemporaryConstraintError(token);
    const candidate = validateMotionDescriptor(descriptor);
    const previous = this._temporaries[position];
    const replaced = Object.freeze({ ...previous, descriptor: candidate });
    const next = this._temporaries.slice();
    next[position] = replaced;
    const probe = this._copy();
    probe._temporaries = next;
    const composition = composeConstraints(probe.sources());
    if (!composition.ok) {
      throw new ConstraintConflictError(
        `The new constraint requested by "${previous.owner}" has no common position with the other constraints on this node: `
        + composition.failedAt.reason,
        { underlyingLayer: composition.failedAt.layer, underlyingSource: composition.failedAt.sourceId, reason: composition.failedAt.reason, composition },
      );
    }
    this._temporaries = next;
    this._activeList = null;
  }

  /** A copy without the given temporary constraints (and with the same lock), for validating a change. */
  cloneWithoutTemporaries(tokens) {
    const drop = new Set(tokens);
    const clone = this._copy();
    clone._temporaries = this._temporaries.filter((temporary) => !drop.has(temporary.token));
    clone._lock = this._lock;
    return clone;
  }

  temporary(token) {
    return this._temporaries.find((temporary) => temporary.token === token) ?? null;
  }

  removeTemporary(token) {
    const position = this._temporaries.findIndex((temporary) => temporary.token === token);
    if (position === -1) throw new UnknownTemporaryConstraintError(token);
    this._temporaries.splice(position, 1);
    this._activeList = null;
  }

  _copy() {
    const clone = new ComposedNodeLayers(this._base);
    clone._anchors = new Map(this._anchors);
    clone._temporaries = this._temporaries.slice();
    clone._nextToken = this._nextToken;
    return clone;
  }

  _assertCoherent(layer, label) {
    const composition = composeConstraints(this.sources());
    if (!composition.ok) {
      throw new ConstraintConflictError(
        `${label} has no common position with the other constraints on this node: ${composition.failedAt.reason}`,
        {
          underlyingLayer: composition.failedAt.layer, underlyingSource: composition.failedAt.sourceId,
          reason: composition.failedAt.reason, composition, requestedLayer: layer,
        },
      );
    }
  }
}

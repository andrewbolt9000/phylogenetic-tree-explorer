/**
 * Error types for constraint layers.
 *
 * Per-node layer ownership and composition live in `composedLayers.js`; this module only
 * holds the errors they raise, which the engine and its callers also use.
 */

/** A constraint cannot coexist with the layers or hard edges it was combined with. */
export class ConstraintConflictError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'ConstraintConflictError';
    this.code = 'CONSTRAINT_CONFLICT';
    this.details = Object.freeze({ ...details });
  }
}

export class UnknownTemporaryConstraintError extends Error {
  constructor(token) {
    super(`No temporary constraint is registered for token ${String(token)}.`);
    this.name = 'UnknownTemporaryConstraintError';
    this.code = 'UNKNOWN_TEMPORARY_CONSTRAINT';
  }
}

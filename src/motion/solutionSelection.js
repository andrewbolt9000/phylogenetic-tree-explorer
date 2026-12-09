/**
 * Phase A3 selection among several valid positions.
 *
 * Several geometric combinations leave a node with more than one valid position:
 * a line through a circle, two circles, an edge circle meeting a line or ring.
 * This module chooses one of them by a stated policy and explains the choice, so
 * node composition, hard-edge placement and the layout compiler all select and
 * report the same way.
 *
 * Policies, in the order they apply:
 *
 *  1. `preferred-direction` when a direction is configured. The solution whose
 *     position is furthest along the direction wins, i.e. the largest dot
 *     product with the unit direction. (Relative to any fixed origin this is the
 *     same ordering, so the origin does not need to be named.)
 *  2. `nearest-to-current-position` when the node's position is known. This is
 *     the Phase 1 continuity rule, so a node does not jump between solutions. It
 *     is the whole policy with no direction, and it breaks exact direction ties.
 *  3. `first-in-x-y-order` otherwise: ascending x, then ascending y.
 *
 * `stickToCurrent` makes continuity win over the direction while the node is
 * already on one of the solutions, so the direction decides an initial choice but
 * never flips a node that has already settled on a valid solution.
 *
 * Nothing here is random, and the result depends only on the arguments.
 */

import { sortSolutions } from './constraintGeometry.js';

export const SELECTION_POLICIES = Object.freeze({
  PREFERRED_DIRECTION: 'preferred-direction',
  NEAREST_TO_CURRENT: 'nearest-to-current-position',
  FIRST_IN_XY_ORDER: 'first-in-x-y-order',
});

/** Two alignments closer than this (relative to their size) count as equally preferred. */
export const ALIGNMENT_TOLERANCE = 1e-9;

/** A position this close, in px, to a solution is "on" it for `stickToCurrent`. */
export const STICK_TOLERANCE = 1e-6;

export class DirectionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DirectionError';
    this.code = 'INVALID_DIRECTION';
  }
}

/**
 * Validates a direction vector `{ x, y }` and returns it with its unit vector.
 * Zero-length, non-finite and malformed vectors are rejected; nothing is defaulted.
 */
export function validateDirection(vector, label = 'The direction') {
  if (vector === null || typeof vector !== 'object' || Array.isArray(vector)) {
    throw new DirectionError(`${label} must be an object { x, y }; received ${JSON.stringify(vector)}.`);
  }
  const { x, y } = vector;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new DirectionError(`${label} needs finite numeric x and y; received (${String(x)}, ${String(y)}).`);
  }
  const length = Math.hypot(x, y);
  // hypot underflows to 0 only for a vector with no usable direction.
  if (!(length > 0)) throw new DirectionError(`${label} must not be the zero vector.`);
  return Object.freeze({ x, y, unit: Object.freeze({ x: x / length, y: y / length }) });
}

function isPosition(point) {
  return point !== null && typeof point === 'object' && Number.isFinite(point.x) && Number.isFinite(point.y);
}

/**
 * Chooses one of `points` and says why.
 *
 * @param {Array<{x: number, y: number}>} points at least one valid position
 * @param {object} [options]
 * @param {{x: number, y: number}} [options.preferred] the node's current position
 * @param {object} [options.preferDirection] a validated direction (see `validateDirection`) or a raw `{ x, y }`
 * @param {boolean} [options.stickToCurrent] keep a solution the node is already on
 * @returns {{selected: object, index: number, policy: string, explanation: object}}
 */
export function selectSolution(points, { preferred, preferDirection, stickToCurrent = false } = {}) {
  if (!Array.isArray(points) || points.length === 0) throw new TypeError('selectSolution() requires at least one solution.');
  const sorted = sortSolutions(points);
  const direction = preferDirection ? (preferDirection.unit ? preferDirection : validateDirection(preferDirection)) : null;
  const known = isPosition(preferred) ? preferred : null;
  const distances = known ? sorted.map((point) => Math.hypot(point.x - known.x, point.y - known.y)) : null;
  const alignments = direction ? sorted.map((point) => point.x * direction.unit.x + point.y * direction.unit.y) : null;

  const nearestAmong = (candidates) => {
    let best = candidates[0];
    for (const index of candidates.slice(1)) if (distances[index] < distances[best]) best = index;
    return best;
  };
  const all = sorted.map((_, index) => index);

  let index;
  let policy;
  let tieBreak = null;
  let because;
  if (direction && known && stickToCurrent && Math.min(...distances) <= STICK_TOLERANCE) {
    index = nearestAmong(all);
    policy = SELECTION_POLICIES.NEAREST_TO_CURRENT;
    because = 'The node is already on this solution and stickToCurrent keeps it there.';
  } else if (direction) {
    const best = Math.max(...alignments);
    const tolerance = ALIGNMENT_TOLERANCE * Math.max(1, Math.abs(best));
    const tied = all.filter((candidate) => best - alignments[candidate] <= tolerance);
    policy = SELECTION_POLICIES.PREFERRED_DIRECTION;
    if (tied.length === 1) {
      index = tied[0];
      because = `This solution lies furthest along the direction (${direction.unit.x}, ${direction.unit.y}).`;
    } else if (known) {
      index = nearestAmong(tied);
      tieBreak = SELECTION_POLICIES.NEAREST_TO_CURRENT;
      because = `${tied.length} solutions are equally aligned with the direction; the one nearest the current position was kept.`;
    } else {
      index = tied[0];
      tieBreak = SELECTION_POLICIES.FIRST_IN_XY_ORDER;
      because = `${tied.length} solutions are equally aligned with the direction and no current position is known; the first in (x, y) order was used.`;
    }
  } else if (known) {
    index = nearestAmong(all);
    policy = SELECTION_POLICIES.NEAREST_TO_CURRENT;
    const nearest = distances[index];
    const equal = all.filter((candidate) => distances[candidate] === nearest);
    because = equal.length > 1
      ? 'Several solutions are equally near the current position; the first in (x, y) order was used.'
      : 'This solution is nearest the current position.';
    if (equal.length > 1) tieBreak = SELECTION_POLICIES.FIRST_IN_XY_ORDER;
  } else {
    index = 0;
    policy = SELECTION_POLICIES.FIRST_IN_XY_ORDER;
    because = 'No direction or current position was given; the first solution in (x, y) order was used.';
  }

  const selected = Object.freeze({ x: sorted[index].x, y: sorted[index].y });
  const explanation = Object.freeze({
    policy,
    preferred: known ? Object.freeze({ x: known.x, y: known.y }) : null,
    direction: direction ? Object.freeze({ x: direction.x, y: direction.y }) : null,
    stickToCurrent: direction ? stickToCurrent === true : false,
    tieBreak,
    selectedIndex: index,
    candidates: Object.freeze(sorted.map((point, candidate) => Object.freeze({
      x: point.x,
      y: point.y,
      ...(alignments ? { alignment: alignments[candidate] } : {}),
      ...(distances ? { distanceFromCurrent: distances[candidate] } : {}),
    }))),
    reason: because,
  });
  return { selected, index, policy, explanation };
}

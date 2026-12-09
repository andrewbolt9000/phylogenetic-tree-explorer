/**
 * Phase A2 constraint composition by geometric intersection.
 *
 * Several constraints on one node (the layout's base constraint, system anchors,
 * temporary operation constraints and a persistent user lock) are folded, in
 * precedence order, into the set of positions that satisfies all of them. The
 * Phase 1 geometry (`combineDescriptors`, line and circle intersections) does the
 * work; this module adds the bookkeeping that makes the outcome inspectable.
 *
 * Compatibility is decided by geometry, never by counting degrees of freedom:
 * two one-degree-of-freedom constraints can be redundant (the same line), leave
 * one position (crossing lines), leave two (a line through a circle), or leave
 * none (parallel lines), and all four are distinguished.
 *
 * Every step of the fold is reported with the source it came from, so a caller
 * can tell which constraint narrowed the node, which added nothing and which
 * contradicted the rest.
 */

import {
  COMPATIBILITY_TOLERANCE,
  describeRestrictionConflict,
  degreesOfFreedom,
  positionResidual,
  validateMotionDescriptor,
} from './motionDescriptors.js';
import { combineDescriptors, sortSolutions } from './constraintGeometry.js';
import { SELECTION_POLICIES, selectSolution, validateDirection } from './solutionSelection.js';

export { SELECTION_POLICIES };

/**
 * What one constraint did to the positions already permitted.
 *
 * - `redundant`: it permits everything already permitted, so it changes nothing.
 * - `compatible`: it is strictly narrower and lies within the permitted set.
 * - `independent`: it meets the permitted set in exactly one position.
 * - `ambiguous`: it meets the permitted set in two positions.
 * - `inconsistent`: no position satisfies both.
 */
export const COMPOSITION_OUTCOMES = Object.freeze({
  REDUNDANT: 'redundant',
  COMPATIBLE: 'compatible',
  INDEPENDENT: 'independent',
  AMBIGUOUS: 'ambiguous',
  INCONSISTENT: 'inconsistent',
});

export const DEGENERATE_CODE = 'MOVEMENT_ELIMINATED_BY_INTERSECTION';

function freezeSolutions(points) {
  return Object.freeze(points.map((point) => Object.freeze({ x: point.x, y: point.y })));
}

function lockedAt(point) {
  return Object.freeze({ type: 'locked', x: point.x, y: point.y });
}

function validateSources(sources) {
  if (!Array.isArray(sources)) throw new TypeError('composeConstraints() requires an array of sources.');
  const ids = new Set();
  return sources.map((source, position) => {
    if (source === null || typeof source !== 'object') throw new TypeError(`Constraint source ${position} must be an object.`);
    if (typeof source.id !== 'string' || source.id.length === 0) {
      throw new TypeError(`Constraint source ${position} requires a non-empty string id.`);
    }
    if (ids.has(source.id)) throw new TypeError(`Constraint source id "${source.id}" is used more than once.`);
    ids.add(source.id);
    // Extra fields (kind, owner, token) travel with the source so a conflict can be attributed to it.
    return { ...source, layer: source.layer ?? 'unspecified', descriptor: validateMotionDescriptor(source.descriptor) };
  });
}

/** Combines the positions still permitted (a region) with one more descriptor. */
function combineRegion(region, descriptor, tolerance) {
  if (describeRestrictionConflict(descriptor, region, tolerance) === null) {
    return { outcome: COMPOSITION_OUTCOMES.REDUNDANT, region };
  }
  if (describeRestrictionConflict(region, descriptor, tolerance) === null) {
    return { outcome: COMPOSITION_OUTCOMES.COMPATIBLE, region: descriptor };
  }
  const combined = combineDescriptors(region, descriptor, tolerance);
  if (combined.status === 'independent') {
    return {
      outcome: COMPOSITION_OUTCOMES.INDEPENDENT,
      points: [{ x: combined.descriptor.x, y: combined.descriptor.y }],
      tangent: combined.tangent === true,
    };
  }
  if (combined.status === 'ambiguous') {
    return { outcome: COMPOSITION_OUTCOMES.AMBIGUOUS, points: combined.solutions.map((point) => ({ ...point })) };
  }
  return { outcome: COMPOSITION_OUTCOMES.INCONSISTENT, reason: combined.reason };
}

/**
 * Folds `sources` (highest precedence first) into the positions that satisfy all.
 *
 * @param {Array<{id: string, layer?: string, descriptor: object}>} sources
 * @param {{preferred?: {x: number, y: number}, preferDirection?: {x: number, y: number},
 *   stickToCurrent?: boolean, tolerance?: number}} [options]
 *   `preferred` is the node's current position. When two positions remain, the one
 *   nearest it is kept, so an ambiguous node does not jump between solutions; with
 *   no preferred position the first solution in (x, y) order is used. Ties go to
 *   the first in that order. `preferDirection` makes the solution furthest along
 *   that direction win instead (a zero or non-finite vector is rejected), with the
 *   current position and then (x, y) order breaking exact ties; `stickToCurrent`
 *   keeps a solution the node is already on. `selection` explains the choice.
 * @returns {object} `ok: false` with `failedAt` when no position satisfies every
 *   source. Otherwise `status` is `free`, `region`, `unique` or `ambiguous` and
 *   `effective` is a motion descriptor the engine can use directly.
 */
export function composeConstraints(
  sources,
  { preferred, preferDirection, stickToCurrent = false, tolerance = COMPATIBILITY_TOLERANCE } = {},
) {
  const checked = validateSources(sources);
  const direction = preferDirection === undefined || preferDirection === null ? null : validateDirection(preferDirection);
  let region = Object.freeze({ type: 'free' });
  let points = null;
  let tangent = false;
  const contributors = [];
  const steps = [];

  for (const [index, source] of checked.entries()) {
    const step = { index, sourceId: source.id, layer: source.layer, descriptor: source.descriptor };
    if (points !== null) {
      const remaining = points.filter((point) => positionResidual(source.descriptor, point.x, point.y) <= tolerance);
      if (remaining.length === 0) {
        steps.push(Object.freeze({
          ...step,
          outcome: COMPOSITION_OUTCOMES.INCONSISTENT,
          reason: `None of the ${points.length} remaining position(s) satisfies the ${source.descriptor.type} constraint.`,
          candidates: freezeSolutions(points),
        }));
        return Object.freeze({
          ok: false,
          failedAt: steps[steps.length - 1],
          steps: Object.freeze(steps),
          contributors: Object.freeze(contributors.slice()),
        });
      }
      if (remaining.length === points.length) {
        steps.push(Object.freeze({ ...step, outcome: COMPOSITION_OUTCOMES.REDUNDANT }));
      } else {
        points = remaining;
        contributors.push(source.id);
        steps.push(Object.freeze({
          ...step, outcome: COMPOSITION_OUTCOMES.COMPATIBLE, eliminated: points.length === 1 ? 'ambiguity resolved' : 'solutions removed',
        }));
      }
      continue;
    }

    const result = combineRegion(region, source.descriptor, tolerance);
    if (result.outcome === COMPOSITION_OUTCOMES.INCONSISTENT) {
      steps.push(Object.freeze({ ...step, outcome: result.outcome, reason: result.reason }));
      return Object.freeze({
        ok: false,
        failedAt: steps[steps.length - 1],
        steps: Object.freeze(steps),
        contributors: Object.freeze(contributors.slice()),
      });
    }
    if (result.outcome !== COMPOSITION_OUTCOMES.REDUNDANT) contributors.push(source.id);
    if (result.points) {
      points = sortSolutions(result.points);
      tangent = result.tangent === true;
      steps.push(Object.freeze({
        ...step,
        outcome: result.outcome,
        solutions: freezeSolutions(points),
        ...(result.outcome === COMPOSITION_OUTCOMES.INDEPENDENT ? { tangent } : {}),
      }));
    } else {
      region = result.region;
      steps.push(Object.freeze({ ...step, outcome: result.outcome }));
    }
  }

  const base = { ok: true, steps: Object.freeze(steps), contributors: Object.freeze(contributors) };
  if (points === null) {
    const status = region.type === 'free' ? 'free' : 'region';
    return Object.freeze({
      ...base, status, effective: region, solutions: null, selected: null, selection: null,
      degenerate: null, tangent: false, degreesOfFreedom: degreesOfFreedom(region),
    });
  }

  const ambiguous = points.length > 1;
  const choice = ambiguous ? selectSolution(points, { preferred, preferDirection: direction, stickToCurrent }) : null;
  const selected = choice ? choice.selected : points[0];
  const explicitPoint = contributors.some((id) => checked.find((source) => source.id === id).descriptor.type === 'locked');
  const degenerate = explicitPoint ? null : Object.freeze({
    code: DEGENERATE_CODE,
    message: ambiguous
      ? 'The constraints intersect in several positions and leave no movement once one is chosen.'
      : tangent
        ? 'The constraints touch in a single tangent position, which removes all movement.'
        : 'The constraints cross in a single position, which removes all movement.',
    sources: Object.freeze(contributors.slice()),
    tangent,
  });
  return Object.freeze({
    ...base,
    status: ambiguous ? 'ambiguous' : 'unique',
    effective: lockedAt(selected),
    solutions: freezeSolutions(points),
    selected: Object.freeze({ x: selected.x, y: selected.y }),
    selection: choice ? choice.explanation : null,
    degenerate,
    tangent,
    degreesOfFreedom: 0,
  });
}

/**
 * Finds the highest-precedence source whose addition makes `candidate` impossible:
 * the first source such that sources[0..k] together with the candidate have no
 * solution. Returns null when the candidate is compatible with every source.
 */
export function findConflictingSource(sources, candidate, options = {}) {
  const checked = validateSources(sources);
  for (let k = 0; k < checked.length; k += 1) {
    const composition = composeConstraints([...checked.slice(0, k + 1), candidate], options);
    if (!composition.ok) return { source: checked[k], composition };
  }
  return null;
}

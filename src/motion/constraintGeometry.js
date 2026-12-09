/**
 * Phase 1 intersection geometry for the experimental motion engine.
 *
 * Only the shapes this phase needs are covered: lines, circles and points.
 * Results are classified rather than reduced to a degree-of-freedom count, so
 * redundant, independent, ambiguous and inconsistent combinations stay distinct.
 */

import {
  COMPATIBILITY_TOLERANCE,
  PARALLEL_TOLERANCE,
  describeRestrictionConflict,
  isLineLike,
  lineGeometry,
  positionResidual,
} from './motionDescriptors.js';

/** Solutions are always listed in this order: ascending x, then ascending y. */
export function sortSolutions(points) {
  return points.slice().sort((a, b) => (a.x - b.x) || (a.y - b.y));
}

/**
 * Points where a line-like descriptor meets the circle (cx, cy, radius).
 * A circle within `tolerance` of tangency yields its single tangent point.
 */
export function intersectLineCircle(lineDescriptor, cx, cy, radius, tolerance = COMPATIBILITY_TOLERANCE) {
  const line = lineGeometry(lineDescriptor);
  const along = (cx - line.px) * line.ux + (cy - line.py) * line.uy;
  const footX = line.ux === 0 ? line.px : line.px + along * line.ux;
  const footY = line.uy === 0 ? line.py : line.py + along * line.uy;
  const separation = Math.hypot(cx - footX, cy - footY);
  if (separation > radius + tolerance) return { points: [], tangent: false, separation };
  if (Math.abs(separation - radius) <= tolerance) {
    return { points: [{ x: footX, y: footY }], tangent: true, separation };
  }
  const half = Math.sqrt(radius * radius - separation * separation);
  const points = [-half, half].map((offset) => ({
    x: line.ux === 0 ? line.px : footX + offset * line.ux,
    y: line.uy === 0 ? line.py : footY + offset * line.uy,
  }));
  return { points: sortSolutions(points), tangent: false, separation };
}

/**
 * Points shared by two circles. Concentric circles of equal radius are
 * `coincident`; every other concentric pair has no shared point.
 */
export function intersectCircles(ax, ay, aRadius, bx, by, bRadius, tolerance = COMPATIBILITY_TOLERANCE) {
  const distance = Math.hypot(bx - ax, by - ay);
  if (distance <= tolerance) {
    return { points: [], tangent: false, coincident: Math.abs(aRadius - bRadius) <= tolerance };
  }
  const outerGap = distance - (aRadius + bRadius);
  const innerGap = Math.abs(aRadius - bRadius) - distance;
  if (outerGap > tolerance || innerGap > tolerance) return { points: [], tangent: false, coincident: false };

  const ux = (bx - ax) / distance;
  const uy = (by - ay) / distance;
  const along = (distance * distance + aRadius * aRadius - bRadius * bRadius) / (2 * distance);
  if (Math.abs(outerGap) <= tolerance || Math.abs(innerGap) <= tolerance) {
    return { points: [{ x: ax + along * ux, y: ay + along * uy }], tangent: true, coincident: false };
  }
  const half = Math.sqrt(Math.max(0, aRadius * aRadius - along * along));
  const baseX = ax + along * ux;
  const baseY = ay + along * uy;
  const points = [
    { x: baseX - half * uy, y: baseY + half * ux },
    { x: baseX + half * uy, y: baseY - half * ux },
  ];
  return { points: sortSolutions(points), tangent: false, coincident: false };
}

/**
 * How a child's own descriptor combines with `distance(parent, child) = length`
 * for a parent at (parentX, parentY).
 *
 * - `articulated`: a free child keeps one degree of freedom, its angle about the parent.
 * - `redundant`: the child's own constraint already satisfies the edge.
 * - `unique`: exactly one position satisfies both (a tangent line or circle).
 * - `ambiguous`: two discrete positions satisfy both.
 * - `inconsistent`: no position satisfies both.
 */
export function classifyEdgeGeometry(child, parentX, parentY, length, tolerance = COMPATIBILITY_TOLERANCE) {
  if (child.type === 'free') {
    return { classification: 'articulated', degreesOfFreedom: 1, solutions: [] };
  }
  if (child.type === 'locked') {
    const residual = Math.abs(Math.hypot(child.x - parentX, child.y - parentY) - length);
    return residual <= tolerance
      ? { classification: 'redundant', degreesOfFreedom: 0, solutions: [{ x: child.x, y: child.y }], residual }
      : { classification: 'inconsistent', degreesOfFreedom: 0, solutions: [], residual };
  }
  let result;
  if (isLineLike(child)) {
    result = intersectLineCircle(child, parentX, parentY, length, tolerance);
  } else if (child.type === 'ring') {
    result = intersectCircles(child.cx, child.cy, child.radius, parentX, parentY, length, tolerance);
    if (result.coincident) return { classification: 'redundant', degreesOfFreedom: 1, solutions: [] };
  } else {
    throw new TypeError(`Unsupported descriptor type "${child.type}" for an edge child.`);
  }
  const classification = ['inconsistent', 'unique', 'ambiguous'][result.points.length];
  return { classification, degreesOfFreedom: 0, solutions: result.points, tangent: result.tangent };
}

/**
 * Position on the child's own descriptor that comes closest to satisfying the
 * edge length, used only when no position satisfies both.
 */
export function closestEdgeApproach(child, parentX, parentY, length) {
  if (child.type === 'locked') return { x: child.x, y: child.y };
  if (isLineLike(child)) {
    const line = lineGeometry(child);
    const along = (parentX - line.px) * line.ux + (parentY - line.py) * line.uy;
    return {
      x: line.ux === 0 ? line.px : line.px + along * line.ux,
      y: line.uy === 0 ? line.py : line.py + along * line.uy,
    };
  }
  if (child.type === 'ring') {
    const dx = parentX - child.cx;
    const dy = parentY - child.cy;
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return { x: child.cx + child.radius, y: child.cy };
    const ux = dx / distance;
    const uy = dy / distance;
    const nearGap = Math.abs(Math.abs(distance - child.radius) - length);
    const farGap = Math.abs(distance + child.radius - length);
    const sign = nearGap <= farGap ? 1 : -1;
    return { x: child.cx + sign * child.radius * ux, y: child.cy + sign * child.radius * uy };
  }
  throw new TypeError(`Unsupported descriptor type "${child.type}" for an edge child.`);
}

function lineLineIntersection(a, b) {
  if (a.type === 'axisX' && b.type === 'axisY') return { x: a.x, y: b.y };
  if (a.type === 'axisY' && b.type === 'axisX') return { x: b.x, y: a.y };
  const first = lineGeometry(a);
  const second = lineGeometry(b);
  const cross = first.ux * second.uy - first.uy * second.ux;
  const t = ((second.px - first.px) * second.uy - (second.py - first.py) * second.ux) / cross;
  return { x: first.px + t * first.ux, y: first.py + t * first.uy };
}

/**
 * Combines two static node descriptors.
 *
 * - `redundant`: one already implies the other; `descriptor` is the narrower one.
 * - `independent`: they meet in exactly one point; `descriptor` locks it.
 * - `ambiguous`: they meet in two points, listed in `solutions`.
 * - `inconsistent`: no position satisfies both; `reason` explains why.
 */
export function combineDescriptors(a, b, tolerance = COMPATIBILITY_TOLERANCE) {
  if (describeRestrictionConflict(a, b, tolerance) === null) return { status: 'redundant', descriptor: b };
  if (describeRestrictionConflict(b, a, tolerance) === null) return { status: 'redundant', descriptor: a };

  const pointResult = (point) => ({
    status: 'independent',
    descriptor: Object.freeze({ type: 'locked', x: point.x, y: point.y }),
  });
  if (a.type === 'locked' || b.type === 'locked') {
    const [lock, other] = a.type === 'locked' ? [a, b] : [b, a];
    return {
      status: 'inconsistent',
      reason: `The point (${lock.x}, ${lock.y}) is ${positionResidual(other, lock.x, lock.y)} px off the ${other.type} constraint.`,
    };
  }
  if (isLineLike(a) && isLineLike(b)) {
    const first = lineGeometry(a);
    const second = lineGeometry(b);
    if (Math.abs(first.ux * second.uy - first.uy * second.ux) <= PARALLEL_TOLERANCE) {
      return { status: 'inconsistent', reason: 'The two lines are parallel and distinct.' };
    }
    return pointResult(lineLineIntersection(a, b));
  }
  let result;
  if (isLineLike(a) || isLineLike(b)) {
    const [line, ring] = isLineLike(a) ? [a, b] : [b, a];
    result = intersectLineCircle(line, ring.cx, ring.cy, ring.radius, tolerance);
  } else {
    result = intersectCircles(a.cx, a.cy, a.radius, b.cx, b.cy, b.radius, tolerance);
  }
  if (result.points.length === 0) {
    return { status: 'inconsistent', reason: `The ${a.type} and ${b.type} constraints do not intersect.` };
  }
  if (result.points.length === 1) return { ...pointResult(result.points[0]), tangent: true };
  return { status: 'ambiguous', solutions: result.points };
}

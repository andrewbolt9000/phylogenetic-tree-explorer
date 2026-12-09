/**
 * Experimental motion descriptors (Phase 0, extended in Phase 1).
 *
 * A descriptor states which positions a node may occupy. This module is not
 * connected to either production visualization.
 */

/** The Phase 0 descriptor types. Kept unchanged for compatibility. */
export const MOTION_TYPES = Object.freeze(['free', 'axisX', 'axisY', 'ring', 'locked']);

/**
 * Every supported descriptor type. Phase 1 adds `line`, a straight line through
 * (px, py) with direction (dx, dy); `axisX` and `axisY` are its axis-aligned cases.
 */
export const SUPPORTED_MOTION_TYPES = Object.freeze([...MOTION_TYPES, 'line']);

/** Two unit directions whose cross product is within this are treated as parallel. */
export const PARALLEL_TOLERANCE = 1e-12;

/** Largest disagreement, in px, accepted when one descriptor must restrict another. */
export const COMPATIBILITY_TOLERANCE = 1e-6;

/** Closer than this to a ring center, in px, the radial direction is undefined. */
const RING_CENTER_EPSILON = 1e-9;

/**
 * A point whose distance from the ring center is within this relative rounding
 * error of the radius is already on the ring. Leaving it untouched keeps an
 * idle ring node exactly stationary instead of re-rounding it on every tick.
 */
const RING_ROUNDING_EPSILON = 16 * Number.EPSILON;

const REQUIRED_FIELDS = Object.freeze({
  free: Object.freeze([]),
  axisX: Object.freeze(['x']),
  axisY: Object.freeze(['y']),
  ring: Object.freeze(['cx', 'cy', 'radius']),
  locked: Object.freeze(['x', 'y']),
  line: Object.freeze(['px', 'py', 'dx', 'dy']),
});

const DEGREES_OF_FREEDOM = Object.freeze({ free: 2, axisX: 1, axisY: 1, ring: 1, locked: 0, line: 1 });

/** True for `line` and for its axis-aligned special cases `axisX` and `axisY`. */
export function isLineLike(descriptor) {
  return descriptor.type === 'line' || descriptor.type === 'axisX' || descriptor.type === 'axisY';
}

/**
 * Point and unit direction of a line-like descriptor. `axisX` is the line
 * through (x, 0) with direction (0, 1), and `axisY` the line through (0, y)
 * with direction (1, 0).
 */
export function lineGeometry(descriptor) {
  switch (descriptor.type) {
    case 'axisX':
      return { px: descriptor.x, py: 0, ux: 0, uy: 1 };
    case 'axisY':
      return { px: 0, py: descriptor.y, ux: 1, uy: 0 };
    case 'line': {
      const length = Math.hypot(descriptor.dx, descriptor.dy);
      return { px: descriptor.px, py: descriptor.py, ux: descriptor.dx / length, uy: descriptor.dy / length };
    }
    default:
      throw new MotionDescriptorError(`A "${descriptor.type}" descriptor is not a line.`);
  }
}

// A zero direction component contributes exactly +0, so a line parallel to an
// axis reproduces axisX or axisY bit for bit, including the sign of zero.
function scale(value, component) {
  return component === 0 ? 0 : value * component;
}

function lineOffset(line, x, y) {
  return scale(x - line.px, line.ux) + scale(y - line.py, line.uy);
}

function lineDistance(line, x, y) {
  return Math.abs(scale(y - line.py, line.ux) - scale(x - line.px, line.uy));
}

function lineRoundingTolerance(line, x, y) {
  return 16 * Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(y), Math.abs(line.px), Math.abs(line.py));
}

export class MotionDescriptorError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MotionDescriptorError';
    this.code = 'INVALID_MOTION_DESCRIPTOR';
  }
}

/**
 * Returns a frozen copy of a valid descriptor and throws for anything else.
 * Nothing is defaulted or coerced: every required field must be a finite number.
 */
export function validateMotionDescriptor(descriptor) {
  if (descriptor === null || typeof descriptor !== 'object' || Array.isArray(descriptor)) {
    throw new MotionDescriptorError('A motion descriptor must be an object with a "type" field.');
  }
  const { type } = descriptor;
  if (typeof type !== 'string' || !Object.hasOwn(REQUIRED_FIELDS, type)) {
    throw new MotionDescriptorError(
      `Unknown motion descriptor type ${JSON.stringify(type)}; expected one of ${SUPPORTED_MOTION_TYPES.join(', ')}.`,
    );
  }

  const required = REQUIRED_FIELDS[type];
  const validated = { type };
  for (const field of required) {
    if (!Object.hasOwn(descriptor, field)) {
      throw new MotionDescriptorError(`A "${type}" descriptor requires the field "${field}".`);
    }
    const value = descriptor[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new MotionDescriptorError(
        `The "${field}" field of a "${type}" descriptor must be a finite number; received ${String(value)}.`,
      );
    }
    validated[field] = value;
  }
  for (const field of Object.keys(descriptor)) {
    if (field !== 'type' && !required.includes(field)) {
      throw new MotionDescriptorError(`A "${type}" descriptor does not accept the field "${field}".`);
    }
  }
  if (type === 'ring' && !(validated.radius > 0)) {
    throw new MotionDescriptorError(`A ring radius must be greater than zero; received ${validated.radius}.`);
  }
  if (type === 'line' && !(Math.hypot(validated.dx, validated.dy) > 0)) {
    throw new MotionDescriptorError('A line direction (dx, dy) must not be the zero vector.');
  }
  return Object.freeze(validated);
}

export function degreesOfFreedom(descriptor) {
  return DEGREES_OF_FREEDOM[descriptor.type];
}

/**
 * Nearest permitted position to (x, y).
 *
 * A point at a ring's center has no nearest ring point. The caller must then
 * supply `degenerateAngle`; the result is flagged so the choice can be reported.
 */
export function projectPosition(descriptor, x, y, degenerateAngle) {
  switch (descriptor.type) {
    case 'free':
      return { x, y, degenerate: false };
    case 'axisX':
      return { x: descriptor.x, y, degenerate: false };
    case 'axisY':
      return { x, y: descriptor.y, degenerate: false };
    case 'locked':
      return { x: descriptor.x, y: descriptor.y, degenerate: false };
    case 'ring': {
      const dx = x - descriptor.cx;
      const dy = y - descriptor.cy;
      const distance = Math.hypot(dx, dy);
      if (distance < RING_CENTER_EPSILON) {
        if (!Number.isFinite(degenerateAngle)) {
          throw new MotionDescriptorError(
            'A point at the ring center has no radial direction and no fallback angle was supplied.',
          );
        }
        return {
          x: descriptor.cx + descriptor.radius * Math.cos(degenerateAngle),
          y: descriptor.cy + descriptor.radius * Math.sin(degenerateAngle),
          degenerate: true,
        };
      }
      if (Math.abs(distance - descriptor.radius) <= RING_ROUNDING_EPSILON * descriptor.radius) {
        return { x, y, degenerate: false };
      }
      const factor = descriptor.radius / distance;
      return { x: descriptor.cx + dx * factor, y: descriptor.cy + dy * factor, degenerate: false };
    }
    case 'line': {
      const line = lineGeometry(descriptor);
      // An on-line point is left untouched so an idle node does not re-round every tick.
      if (lineDistance(line, x, y) <= lineRoundingTolerance(line, x, y)) return { x, y, degenerate: false };
      const offset = lineOffset(line, x, y);
      return { x: line.px + scale(offset, line.ux), y: line.py + scale(offset, line.uy), degenerate: false };
    }
    default:
      throw new MotionDescriptorError(`Unknown motion descriptor type ${JSON.stringify(descriptor.type)}.`);
  }
}

/** Component of (vx, vy) along the directions permitted at the on-constraint point (x, y). */
export function projectVelocity(descriptor, x, y, vx, vy) {
  switch (descriptor.type) {
    case 'free':
      return { vx, vy };
    case 'axisX':
      return { vx: 0, vy };
    case 'axisY':
      return { vx, vy: 0 };
    case 'locked':
      return { vx: 0, vy: 0 };
    case 'ring': {
      const dx = x - descriptor.cx;
      const dy = y - descriptor.cy;
      const distance = Math.hypot(dx, dy);
      if (distance < RING_CENTER_EPSILON) {
        throw new MotionDescriptorError('Ring velocity cannot be projected at the ring center.');
      }
      const tangentX = -dy / distance;
      const tangentY = dx / distance;
      const speed = vx * tangentX + vy * tangentY;
      return { vx: speed * tangentX, vy: speed * tangentY };
    }
    case 'line': {
      const line = lineGeometry(descriptor);
      const speed = scale(vx, line.ux) + scale(vy, line.uy);
      return { vx: scale(speed, line.ux), vy: scale(speed, line.uy) };
    }
    default:
      throw new MotionDescriptorError(`Unknown motion descriptor type ${JSON.stringify(descriptor.type)}.`);
  }
}

/**
 * One tick of a ring node, written into `node` without allocating: exactly `stepAlongConstraint`
 * followed by `projectPosition` and `projectVelocity` for a ring, in the same operations and order, so
 * the result is bit for bit the same. `vx` and `vy` are the already damped velocity. Returns true when
 * the point was at the ring center and `degenerateAngle` placed it.
 */
export function stepRingInPlace(descriptor, node, vx, vy, degenerateAngle) {
  const { cx, cy, radius } = descriptor;
  const angle = Math.atan2(node.y - cy, node.x - cx);
  const speed = -vx * Math.sin(angle) + vy * Math.cos(angle);
  let stepX = node.x;
  let stepY = node.y;
  let stepVx = 0;
  let stepVy = 0;
  if (speed !== 0) {
    const nextAngle = angle + speed / radius;
    const cos = Math.cos(nextAngle);
    const sin = Math.sin(nextAngle);
    stepX = cx + radius * cos;
    stepY = cy + radius * sin;
    stepVx = -speed * sin;
    stepVy = speed * cos;
  }
  let x;
  let y;
  let degenerate = false;
  const dx = stepX - cx;
  const dy = stepY - cy;
  const distance = Math.hypot(dx, dy);
  if (distance < RING_CENTER_EPSILON) {
    if (!Number.isFinite(degenerateAngle)) {
      throw new MotionDescriptorError(
        'A point at the ring center has no radial direction and no fallback angle was supplied.',
      );
    }
    x = cx + radius * Math.cos(degenerateAngle);
    y = cy + radius * Math.sin(degenerateAngle);
    degenerate = true;
  } else if (Math.abs(distance - radius) <= RING_ROUNDING_EPSILON * radius) {
    x = stepX;
    y = stepY;
  } else {
    const factor = radius / distance;
    x = cx + dx * factor;
    y = cy + dy * factor;
  }
  projectRingVelocityInPlace(descriptor, x, y, stepVx, stepVy, node);
  node.x = x;
  node.y = y;
  return degenerate;
}

/** `projectVelocity` for a ring at (x, y), assigned to `node.vx` and `node.vy` without allocating. */
export function projectRingVelocityInPlace(descriptor, x, y, vx, vy, node) {
  const dx = x - descriptor.cx;
  const dy = y - descriptor.cy;
  const distance = Math.hypot(dx, dy);
  if (distance < RING_CENTER_EPSILON) {
    throw new MotionDescriptorError('Ring velocity cannot be projected at the ring center.');
  }
  const tangentX = -dy / distance;
  const tangentY = dx / distance;
  const speed = vx * tangentX + vy * tangentY;
  node.vx = speed * tangentX;
  node.vy = speed * tangentY;
}

/** Distance, in px, between (x, y) and the nearest permitted position. */
export function positionResidual(descriptor, x, y) {
  switch (descriptor.type) {
    case 'free':
      return 0;
    case 'axisX':
      return Math.abs(x - descriptor.x);
    case 'axisY':
      return Math.abs(y - descriptor.y);
    case 'locked':
      return Math.hypot(x - descriptor.x, y - descriptor.y);
    case 'ring':
      return Math.abs(Math.hypot(x - descriptor.cx, y - descriptor.cy) - descriptor.radius);
    case 'line':
      return lineDistance(lineGeometry(descriptor), x, y);
    default:
      throw new MotionDescriptorError(`Unknown motion descriptor type ${JSON.stringify(descriptor.type)}.`);
  }
}

/** Magnitude, in px per tick, of the forbidden component of (vx, vy) at (x, y). */
export function velocityResidual(descriptor, x, y, vx, vy) {
  switch (descriptor.type) {
    case 'free':
      return 0;
    case 'axisX':
      return Math.abs(vx);
    case 'axisY':
      return Math.abs(vy);
    case 'locked':
      return Math.hypot(vx, vy);
    case 'ring': {
      const dx = x - descriptor.cx;
      const dy = y - descriptor.cy;
      const distance = Math.hypot(dx, dy);
      if (distance < RING_CENTER_EPSILON) return Math.hypot(vx, vy);
      return Math.abs((vx * dx + vy * dy) / distance);
    }
    case 'line': {
      const line = lineGeometry(descriptor);
      return Math.abs(scale(vy, line.ux) - scale(vx, line.uy));
    }
    default:
      throw new MotionDescriptorError(`Unknown motion descriptor type ${JSON.stringify(descriptor.type)}.`);
  }
}

/**
 * Generalized coordinates and velocities of an on-constraint state.
 *
 * `axisX` exposes y, `axisY` exposes x, `line` exposes the signed distance
 * from its point along its direction, `ring` exposes the angle about its
 * center, `free` keeps both Cartesian coordinates and `locked` has none.
 */
export function generalizedState(descriptor, x, y, vx, vy) {
  switch (descriptor.type) {
    case 'free':
      return { coordinates: { x, y }, velocity: { vx, vy } };
    case 'axisX':
      return { coordinates: { y }, velocity: { vy } };
    case 'axisY':
      return { coordinates: { x }, velocity: { vx } };
    case 'locked':
      return { coordinates: {}, velocity: {} };
    case 'ring': {
      const angle = Math.atan2(y - descriptor.cy, x - descriptor.cx);
      const tangentialSpeed = -vx * Math.sin(angle) + vy * Math.cos(angle);
      return {
        coordinates: { angle },
        velocity: { tangentialSpeed, angularVelocity: tangentialSpeed / descriptor.radius },
      };
    }
    case 'line': {
      const line = lineGeometry(descriptor);
      return {
        coordinates: { offset: lineOffset(line, x, y) },
        velocity: { speed: scale(vx, line.ux) + scale(vy, line.uy) },
      };
    }
    default:
      throw new MotionDescriptorError(`Unknown motion descriptor type ${JSON.stringify(descriptor.type)}.`);
  }
}

/**
 * Advances an on-constraint state by one tick along its generalized coordinate.
 *
 * A ring node moves along the arc, so its tangential speed is carried to the
 * new tangent direction instead of being re-projected and shortened.
 */
export function stepAlongConstraint(descriptor, x, y, vx, vy) {
  switch (descriptor.type) {
    case 'free':
      return { x: x + vx, y: y + vy, vx, vy };
    case 'axisX':
      return { x: descriptor.x, y: y + vy, vx: 0, vy };
    case 'axisY':
      return { x: x + vx, y: descriptor.y, vx, vy: 0 };
    case 'locked':
      return { x: descriptor.x, y: descriptor.y, vx: 0, vy: 0 };
    case 'ring': {
      const angle = Math.atan2(y - descriptor.cy, x - descriptor.cx);
      const speed = -vx * Math.sin(angle) + vy * Math.cos(angle);
      if (speed === 0) return { x, y, vx: 0, vy: 0 };
      const nextAngle = angle + speed / descriptor.radius;
      const cos = Math.cos(nextAngle);
      const sin = Math.sin(nextAngle);
      return {
        x: descriptor.cx + descriptor.radius * cos,
        y: descriptor.cy + descriptor.radius * sin,
        vx: -speed * sin,
        vy: speed * cos,
      };
    }
    case 'line': {
      const line = lineGeometry(descriptor);
      const speed = scale(vx, line.ux) + scale(vy, line.uy);
      return {
        x: x + scale(speed, line.ux),
        y: y + scale(speed, line.uy),
        vx: scale(speed, line.ux),
        vy: scale(speed, line.uy),
      };
    }
    default:
      throw new MotionDescriptorError(`Unknown motion descriptor type ${JSON.stringify(descriptor.type)}.`);
  }
}

function differs(a, b, tolerance) {
  return Math.abs(a - b) > tolerance;
}

/**
 * Explains why `candidate` permits a position that `underlying` forbids, or
 * returns null when every position permitted by `candidate` is also permitted
 * by `underlying`.
 */
export function describeRestrictionConflict(underlying, candidate, tolerance = COMPATIBILITY_TOLERANCE) {
  if (underlying.type !== 'free' && (underlying.type === 'line' || candidate.type === 'line')) {
    return describeLineRestrictionConflict(underlying, candidate, tolerance);
  }
  switch (underlying.type) {
    case 'free':
      return null;
    case 'axisX':
      if (candidate.type !== 'axisX' && candidate.type !== 'locked') {
        return `"${candidate.type}" motion is not contained in the axisX line x=${underlying.x}.`;
      }
      return differs(candidate.x, underlying.x, tolerance)
        ? `x=${candidate.x} is off the axisX line x=${underlying.x}.`
        : null;
    case 'axisY':
      if (candidate.type !== 'axisY' && candidate.type !== 'locked') {
        return `"${candidate.type}" motion is not contained in the axisY line y=${underlying.y}.`;
      }
      return differs(candidate.y, underlying.y, tolerance)
        ? `y=${candidate.y} is off the axisY line y=${underlying.y}.`
        : null;
    case 'ring': {
      if (candidate.type === 'ring') {
        const sameRing = !differs(candidate.cx, underlying.cx, tolerance)
          && !differs(candidate.cy, underlying.cy, tolerance)
          && !differs(candidate.radius, underlying.radius, tolerance);
        return sameRing ? null : 'The candidate ring is not the underlying ring.';
      }
      if (candidate.type === 'locked') {
        const residual = positionResidual(underlying, candidate.x, candidate.y);
        return residual > tolerance
          ? `The lock point (${candidate.x}, ${candidate.y}) is ${residual} px off the underlying ring.`
          : null;
      }
      return `"${candidate.type}" motion is not contained in the underlying ring.`;
    }
    case 'locked': {
      if (candidate.type !== 'locked') {
        return `"${candidate.type}" motion would release a node locked at (${underlying.x}, ${underlying.y}).`;
      }
      const moved = differs(candidate.x, underlying.x, tolerance) || differs(candidate.y, underlying.y, tolerance);
      return moved
        ? `The lock point (${candidate.x}, ${candidate.y}) differs from the existing lock at (${underlying.x}, ${underlying.y}).`
        : null;
    }
    default:
      throw new MotionDescriptorError(`Unknown motion descriptor type ${JSON.stringify(underlying.type)}.`);
  }
}

/** Restriction check used whenever either descriptor is a general `line`. */
function describeLineRestrictionConflict(underlying, candidate, tolerance) {
  if (!isLineLike(underlying)) {
    return underlying.type === 'locked'
      ? `"${candidate.type}" motion would release a node locked at (${underlying.x}, ${underlying.y}).`
      : `"${candidate.type}" motion is not contained in the underlying ${underlying.type}.`;
  }
  const base = lineGeometry(underlying);
  if (candidate.type === 'locked') {
    const residual = lineDistance(base, candidate.x, candidate.y);
    return residual > tolerance
      ? `The lock point (${candidate.x}, ${candidate.y}) is ${residual} px off the underlying line.`
      : null;
  }
  if (!isLineLike(candidate)) {
    return `"${candidate.type}" motion is not contained in the underlying line.`;
  }
  const other = lineGeometry(candidate);
  const cross = Math.abs(base.ux * other.uy - base.uy * other.ux);
  if (cross > PARALLEL_TOLERANCE) return 'The candidate line is not parallel to the underlying line.';
  const offset = lineDistance(base, other.px, other.py);
  return offset > tolerance ? `The candidate line is a parallel line ${offset} px away.` : null;
}

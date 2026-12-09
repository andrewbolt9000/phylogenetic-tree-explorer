/**
 * Phase A4 (IK-1): planar chains of fixed-length links between two fixed anchors.
 *
 * A chain is nodes p_0..p_n joined by links of lengths L_0..L_{n-1}; p_0 = A and p_n = B
 * are fixed and the n - 1 interior nodes are free. This module answers three questions
 * without touching an engine:
 *
 *   - Can the anchors be D apart at all? (`classifyChainDistance`: the polygon inequality
 *     max(0, 2 L_max - sum L) <= D <= sum L, with singular boundaries reported.)
 *   - Where should the interior nodes go so that every link has its exact length? (`solveChain`:
 *     continuation from the current configuration, damped Newton, analytic cases.)
 *   - What velocity can the interior move with? (`solveLinkSystem`, used by the engine with
 *     the effective inertia of whatever hangs from each node.)
 *
 * Mathematics. The link constraints are c_k(p) = |p_{k+1} - p_k| - L_k, with unit direction
 * u_k = (p_{k+1} - p_k) / |p_{k+1} - p_k|. Their Jacobian J has, in row k, u_k at node k + 1 and
 * -u_k at node k. For any symmetric positive definite node metric M (identity for positions,
 * the effective inertia for velocities) a correction of the form d_i = M_i^-1 (lambda_{i-1}
 * u_{i-1} - lambda_i u_i) on interior node i satisfies J d = r exactly when
 *
 *     (J M^-1 J^T) lambda = r,
 *
 * and J M^-1 J^T is a symmetric tridiagonal n x n matrix (each node touches two links). It is
 * solved by the Thomas algorithm in O(n), with no dense matrix. Anchors contribute nothing
 * (their M^-1 is zero). The matrix is singular exactly when the links are collinear, which for
 * a feasible distance happens only at the reach boundaries; those are recognised analytically
 * and never handed to the linear solver.
 *
 * Positions: damped Newton on c(p) = 0 in the Euclidean metric, d = -J^T (J J^T)^-1 c, with a
 * backtracking (Armijo) line search on sum c_k^2. Each step is the smallest change that removes
 * the linearised error, so from a nearby start it converges, quadratically, to the nearby
 * solution: the current branch is kept. Large anchor moves use continuation: the anchor
 * separation is moved from what the current configuration realises to the target in small
 * steps (in polar form, so the distance never leaves the feasible interval), with a rigid
 * rotation as each warm start and step halving when a step fails. Collinear starts, from which
 * Newton cannot choose a side, are bent onto a circular arc on a deterministic side. FABRIK
 * is the last resort. A result is reported as solved only when every link is within the edge
 * tolerance.
 */

import { intersectCircles } from './constraintGeometry.js';
import { selectSolution } from './solutionSelection.js';

const EPS = Number.EPSILON;

export const CHAIN_LIMITS = Object.freeze({
  /** Target hard-edge residual, px. Raised only where float spacing makes it impossible (see edgeTolerance). */
  edgeResidual: 1e-9,
  /** Within this fraction of the total length from a reach bound the chain is treated as rigid. */
  nearSingular: 1e-6,
  newtonIterations: 60,
  lineSearchHalvings: 50,
  /** Continuation step limits: angle (rad) and separation change (fraction of the total length). */
  continuationAngle: Math.PI / 12,
  continuationDistance: 0.05,
  /** Each failed continuation step may be halved this many times. */
  continuationHalvings: 16,
  fabrikIterations: 5000,
});

export class ChainError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ChainError';
    this.code = 'INVALID_CHAIN';
  }
}

/**
 * The hard-edge tolerance for coordinates of magnitude `scale`. It is 1e-9 px unless the spacing
 * of double-precision numbers there is too coarse to represent that (beyond about 1e5 px).
 */
export function edgeTolerance(scale) {
  return Math.max(CHAIN_LIMITS.edgeResidual, 64 * EPS * Math.abs(scale));
}

function validateLengths(lengths) {
  if (!Array.isArray(lengths) || lengths.length === 0) throw new ChainError('A chain needs at least one link length.');
  for (const length of lengths) {
    if (typeof length !== 'number' || !Number.isFinite(length) || !(length > 0)) {
      throw new ChainError(`Chain link lengths must be finite and greater than zero; received ${String(length)}.`);
    }
  }
}

/** Total length, longest link and the reach interval [minReach, maxReach] of a chain. */
export function chainReach(lengths) {
  validateLengths(lengths);
  let total = 0;
  let longest = 0;
  let longestIndex = 0;
  lengths.forEach((length, index) => {
    total += length;
    if (length > longest) {
      longest = length;
      longestIndex = index;
    }
  });
  return { links: lengths.length, total, longest, longestIndex, minReach: Math.max(0, 2 * longest - total), maxReach: total };
}

/**
 * Whether the anchors of a chain can be `distance` apart, by the polygon inequality, and how
 * close that is to a singular (collinear) configuration.
 *
 * `singular` is 'extended' at the maximum reach, 'folded' at a positive minimum reach (or at
 * zero when 2 L_max equals the total), and 'coincident' for two equal links with coincident
 * anchors. `nearSingular` marks a distance within CHAIN_LIMITS.nearSingular of a bound.
 */
export function classifyChainDistance(lengths, distance, { tolerance } = {}) {
  const reach = chainReach(lengths);
  if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0) {
    throw new ChainError(`A chain distance must be a finite non-negative number; received ${String(distance)}.`);
  }
  const tol = tolerance ?? edgeTolerance(Math.max(reach.total, distance));
  const rawMinimum = 2 * reach.longest - reach.total;
  let status = 'feasible';
  if (distance > reach.maxReach + tol) status = 'unreachable';
  else if (distance < reach.minReach - tol) status = 'too-close';
  const feasible = status === 'feasible';
  const slackHigh = reach.maxReach - distance;
  const foldable = rawMinimum >= -tol;
  const slackLow = foldable ? distance - Math.max(0, rawMinimum) : Infinity;
  const nearBand = CHAIN_LIMITS.nearSingular * reach.total;
  let singular = null;
  let nearSingular = null;
  if (feasible) {
    if (reach.links === 2 && Math.abs(lengths[0] - lengths[1]) <= tol && distance <= tol) singular = 'coincident';
    else if (slackHigh <= tol) singular = 'extended';
    else if (slackLow <= tol) singular = 'folded';
    else if (slackHigh <= nearBand) nearSingular = 'extended';
    else if (slackLow <= nearBand) nearSingular = 'folded';
  }
  return {
    status,
    feasible,
    distance,
    ...reach,
    tolerance: tol,
    excess: Math.max(0, distance - reach.maxReach),
    shortfall: Math.max(0, reach.minReach - distance),
    slack: Math.min(Math.abs(slackHigh), Math.abs(slackLow)),
    singular,
    nearSingular,
  };
}

/**
 * Solves the symmetric tridiagonal system with sub-diagonal `lower` (lower[0] unused), diagonal
 * `diag` and super-diagonal `upper` (upper[n - 1] unused) by the Thomas algorithm. Returns false
 * when a pivot vanishes. `work` must hold n entries.
 */
function thomas(n, lower, diag, upper, rhs, out, work) {
  let pivot = diag[0];
  if (!(Math.abs(pivot) > 1e-300)) return false;
  work[0] = upper[0] / pivot;
  out[0] = rhs[0] / pivot;
  for (let k = 1; k < n; k += 1) {
    pivot = diag[k] - lower[k] * work[k - 1];
    if (!(Math.abs(pivot) > 1e-300) || !Number.isFinite(pivot)) return false;
    work[k] = upper[k] / pivot;
    out[k] = (rhs[k] - lower[k] * out[k - 1]) / pivot;
  }
  for (let k = n - 2; k >= 0; k -= 1) out[k] -= work[k] * out[k + 1];
  return true;
}

/** q_i(a, b) = a^T M_i^-1 b for interior node i (minv holds [m00, m01, m11] per node), else 0. */
function quad(minv, i, ax, ay, bx, by) {
  const o = 3 * i;
  return ax * (minv[o] * bx + minv[o + 1] * by) + ay * (minv[o + 1] * bx + minv[o + 2] * by);
}

/**
 * Solves (J M^-1 J^T) lambda = rhs for a chain whose link unit vectors are (ux, uy) and whose node
 * inverse metrics are `minv` (3 numbers per node, zero for the anchors 0 and n). One step of
 * iterative refinement is applied. Returns false when the system is singular.
 */
export function solveLinkSystem(n, ux, uy, minv, rhs, lambda, scratch) {
  const { lower, diag, upper, work, residual, correction } = scratch;
  for (let k = 0; k < n; k += 1) {
    diag[k] = quad(minv, k + 1, ux[k], uy[k], ux[k], uy[k]) + quad(minv, k, ux[k], uy[k], ux[k], uy[k]);
    lower[k] = k > 0 ? -quad(minv, k, ux[k], uy[k], ux[k - 1], uy[k - 1]) : 0;
    upper[k] = k < n - 1 ? -quad(minv, k + 1, ux[k], uy[k], ux[k + 1], uy[k + 1]) : 0;
  }
  if (!thomas(n, lower, diag, upper, rhs, lambda, work)) return false;
  for (let k = 0; k < n; k += 1) {
    residual[k] = rhs[k] - diag[k] * lambda[k]
      - (k > 0 ? lower[k] * lambda[k - 1] : 0) - (k < n - 1 ? upper[k] * lambda[k + 1] : 0);
  }
  if (thomas(n, lower, diag, upper, residual, correction, work)) {
    for (let k = 0; k < n; k += 1) lambda[k] += correction[k];
  }
  return lambda.every(Number.isFinite);
}

export function createChainScratch(n) {
  const array = () => new Float64Array(Math.max(1, n));
  return {
    lower: array(), diag: array(), upper: array(), work: array(), residual: array(), correction: array(),
  };
}

/** Link directions, lengths and constraint errors of the configuration (xs, ys). */
function linkState(xs, ys, lengths, ux, uy, c) {
  const n = lengths.length;
  let merit = 0;
  let worst = 0;
  for (let k = 0; k < n; k += 1) {
    const dx = xs[k + 1] - xs[k];
    const dy = ys[k + 1] - ys[k];
    const length = Math.hypot(dx, dy);
    if (length > 0) {
      ux[k] = dx / length;
      uy[k] = dy / length;
    } else {
      // Coincident neighbors have no direction; any fixed one lets Newton separate them.
      ux[k] = Math.cos(k * 2.399963229728653);
      uy[k] = Math.sin(k * 2.399963229728653);
    }
    c[k] = length - lengths[k];
    merit += c[k] * c[k];
    worst = Math.max(worst, Math.abs(c[k]));
  }
  return { merit, worst };
}

function chainScale(xs, ys, total) {
  let scale = total;
  for (let i = 0; i < xs.length; i += 1) scale = Math.max(scale, Math.abs(xs[i]), Math.abs(ys[i]));
  return scale;
}

/**
 * Damped Newton projection of the interior nodes onto the link constraints, endpoints fixed.
 * Modifies xs and ys in place only on success. Returns { ok, iterations, residual }.
 */
export function newtonProject(xs, ys, lengths, { maxIterations = CHAIN_LIMITS.newtonIterations, tolerance } = {}) {
  const n = lengths.length;
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const scale = chainScale(xs, ys, total);
  const accept = tolerance ?? edgeTolerance(scale);
  // Aim well below the acceptance tolerance; stop early only when rounding prevents progress.
  const goal = Math.max(1e-3 * accept, 16 * EPS * scale);
  const ux = new Float64Array(n);
  const uy = new Float64Array(n);
  const c = new Float64Array(n);
  const lambda = new Float64Array(n);
  const rhs = new Float64Array(n);
  const minv = new Float64Array(3 * (n + 1));
  for (let i = 1; i < n; i += 1) {
    minv[3 * i] = 1;
    minv[3 * i + 2] = 1;
  }
  const scratch = createChainScratch(n);
  const trialX = Float64Array.from(xs);
  const trialY = Float64Array.from(ys);
  const tux = new Float64Array(n);
  const tuy = new Float64Array(n);
  const tc = new Float64Array(n);
  const dx = new Float64Array(n + 1);
  const dy = new Float64Array(n + 1);

  const workX = Float64Array.from(xs);
  const workY = Float64Array.from(ys);
  let { merit, worst } = linkState(workX, workY, lengths, ux, uy, c);
  let iterations = 0;
  while (worst > goal && iterations < maxIterations) {
    iterations += 1;
    for (let k = 0; k < n; k += 1) rhs[k] = -c[k];
    if (!solveLinkSystem(n, ux, uy, minv, rhs, lambda, scratch)) break;
    for (let i = 1; i < n; i += 1) {
      dx[i] = lambda[i - 1] * ux[i - 1] - lambda[i] * ux[i];
      dy[i] = lambda[i - 1] * uy[i - 1] - lambda[i] * uy[i];
    }
    let alpha = 1;
    let accepted = false;
    for (let halving = 0; halving <= CHAIN_LIMITS.lineSearchHalvings; halving += 1) {
      for (let i = 1; i < n; i += 1) {
        trialX[i] = workX[i] + alpha * dx[i];
        trialY[i] = workY[i] + alpha * dy[i];
      }
      const trial = linkState(trialX, trialY, lengths, tux, tuy, tc);
      if (trial.merit <= merit * (1 - 2e-4 * alpha) || trial.worst <= goal) {
        for (let i = 1; i < n; i += 1) {
          workX[i] = trialX[i];
          workY[i] = trialY[i];
        }
        ({ merit, worst } = linkState(workX, workY, lengths, ux, uy, c));
        accepted = true;
        break;
      }
      alpha /= 2;
    }
    if (!accepted) break;
  }
  const ok = worst <= accept && Number.isFinite(worst);
  if (ok) {
    for (let i = 1; i < n; i += 1) {
      xs[i] = workX[i];
      ys[i] = workY[i];
    }
  }
  return { ok, iterations, residual: worst };
}

/** Signed side of the interior relative to the line A -> B: +1, -1, or 0 when (nearly) collinear. */
export function bendSide(xs, ys, total) {
  const n = xs.length - 1;
  const ax = xs[0];
  const ay = ys[0];
  let ex = xs[n] - ax;
  let ey = ys[n] - ay;
  const d = Math.hypot(ex, ey);
  if (!(d > 0)) return 0;
  ex /= d;
  ey /= d;
  let side = 0;
  for (let i = 1; i < n; i += 1) side += ex * (ys[i] - ay) - ey * (xs[i] - ax);
  const scale = Math.max(1, total) * n;
  if (Math.abs(side) <= 1e-9 * scale) return 0;
  return side > 0 ? 1 : -1;
}

/**
 * Exact collinear placement at a singular reach. Extended: every link points from A to B, scaled
 * by D / total (the residual is at most the slack). Folded: the longest link points toward B and
 * the others back; the slack is taken up by the longest link. Coincident anchors use `direction`.
 */
function collinear(xs, ys, lengths, reach, direction) {
  const n = lengths.length;
  let ux = xs[n] - xs[0];
  let uy = ys[n] - ys[0];
  const d = Math.hypot(ux, uy);
  if (d > 0) {
    ux /= d;
    uy /= d;
  } else {
    ({ x: ux, y: uy } = direction);
  }
  if (reach.singular === 'extended') {
    const factor = d / reach.total;
    let along = 0;
    for (let k = 0; k < n - 1; k += 1) {
      along += lengths[k] * factor;
      xs[k + 1] = xs[0] + along * ux;
      ys[k + 1] = ys[0] + along * uy;
    }
    return;
  }
  const rawMinimum = 2 * reach.longest - reach.total;
  const stretch = d - Math.max(0, rawMinimum);
  let along = 0;
  for (let k = 0; k < n - 1; k += 1) {
    along += k === reach.longestIndex ? lengths[k] + stretch : -lengths[k];
    xs[k + 1] = xs[0] + along * ux;
    ys[k + 1] = ys[0] + along * uy;
  }
}

/**
 * A circular arc from A to B with arc length equal to the chain's total length, bulging to
 * `side`, with each interior node at its cumulative length along the arc. Not exact for unequal
 * links (chords are shorter than arcs), but on the requested side and close enough for Newton.
 */
function arcGuess(xs, ys, lengths, total, side) {
  const n = lengths.length;
  const ax = xs[0];
  const ay = ys[0];
  let ex = xs[n] - ax;
  let ey = ys[n] - ay;
  const d = Math.hypot(ex, ey);
  if (d > 0) {
    ex /= d;
    ey /= d;
  } else {
    ex = 1;
    ey = 0;
  }
  const nx = -side * ey;
  const ny = side * ex;
  const ratio = Math.min(1, d / total);
  if (ratio >= 1 - 1e-12) return false;
  // Solve sin(t / 2) / (t / 2) = ratio for the central angle t in (0, 2 pi) by bisection.
  let low = 0;
  let high = 2 * Math.PI;
  for (let iteration = 0; iteration < 200; iteration += 1) {
    const middle = (low + high) / 2;
    const value = Math.sin(middle / 2) / (middle / 2);
    if (value > ratio) low = middle;
    else high = middle;
  }
  const theta = (low + high) / 2;
  const radius = total / theta;
  const mx = ax + (d / 2) * ex;
  const my = ay + (d / 2) * ey;
  const cx = mx - nx * radius * Math.cos(theta / 2);
  const cy = my - ny * radius * Math.cos(theta / 2);
  const start = Math.atan2(ay - cy, ax - cx);
  // Turn toward the bulge: the midpoint of the arc must lie on the `side` of the chord.
  const midAngle = start + theta / 2;
  const sense = ((cx + radius * Math.cos(midAngle) - mx) * nx + (cy + radius * Math.sin(midAngle) - my) * ny) > 0 ? 1 : -1;
  let along = 0;
  for (let k = 0; k < n - 1; k += 1) {
    along += lengths[k];
    const angle = start + sense * (along / radius);
    xs[k + 1] = cx + radius * Math.cos(angle);
    ys[k + 1] = cy + radius * Math.sin(angle);
  }
  return true;
}

/** FABRIK: alternate reaching from B and from A. Robust far from a solution, slow to finish. */
function fabrik(xs, ys, lengths, total) {
  const n = lengths.length;
  const bx = xs[n];
  const by = ys[n];
  const ax = xs[0];
  const ay = ys[0];
  const place = (i, from, length) => {
    let dx = xs[i] - xs[from];
    let dy = ys[i] - ys[from];
    let d = Math.hypot(dx, dy);
    if (!(d > 0)) {
      dx = Math.cos(i);
      dy = Math.sin(i);
      d = 1;
    }
    xs[i] = xs[from] + (length * dx) / d;
    ys[i] = ys[from] + (length * dy) / d;
  };
  for (let iteration = 0; iteration < CHAIN_LIMITS.fabrikIterations; iteration += 1) {
    xs[n] = bx;
    ys[n] = by;
    for (let i = n - 1; i >= 1; i -= 1) place(i, i + 1, lengths[i]);
    xs[0] = ax;
    ys[0] = ay;
    for (let i = 1; i < n; i += 1) place(i, i - 1, lengths[i - 1]);
    xs[n] = bx;
    ys[n] = by;
    const last = Math.abs(Math.hypot(xs[n] - xs[n - 1], ys[n] - ys[n - 1]) - lengths[n - 1]);
    if (last <= 1e-7 * total) return true;
  }
  return false;
}

function wrapAngle(angle) {
  let wrapped = angle;
  while (wrapped > Math.PI) wrapped -= 2 * Math.PI;
  while (wrapped <= -Math.PI) wrapped += 2 * Math.PI;
  return wrapped;
}

/**
 * Moves a valid configuration, whose endpoints are (xs[0], ys[0]) and (xs[n], ys[n]), so that
 * its endpoints reach A and B, in steps small enough for Newton to stay on the same branch.
 */
function continuation(xs, ys, lengths, total, A, B, stats) {
  const n = lengths.length;
  const va = { x: xs[0], y: ys[0] };
  const r0 = { x: xs[n] - va.x, y: ys[n] - va.y };
  const r1 = { x: B.x - A.x, y: B.y - A.y };
  const d0 = Math.hypot(r0.x, r0.y);
  const d1 = Math.hypot(r1.x, r1.y);
  const tiny = 1e-9 * total;
  const polar = d0 > tiny && d1 > tiny;
  const t0 = Math.atan2(r0.y, r0.x);
  const turn = polar ? wrapAngle(Math.atan2(r1.y, r1.x) - t0) : 0;
  const base = polar
    ? Math.max(1, Math.ceil(Math.abs(turn) / CHAIN_LIMITS.continuationAngle),
      Math.ceil(Math.abs(d1 - d0) / (CHAIN_LIMITS.continuationDistance * total)))
    : Math.max(1, Math.ceil(Math.hypot(r1.x - r0.x, r1.y - r0.y) / (CHAIN_LIMITS.continuationDistance * total)));
  const endpoint = (t) => {
    const ex = va.x + t * (A.x - va.x);
    const ey = va.y + t * (A.y - va.y);
    const rx = polar ? (d0 + t * (d1 - d0)) * Math.cos(t0 + t * turn) : r0.x + t * (r1.x - r0.x);
    const ry = polar ? (d0 + t * (d1 - d0)) * Math.sin(t0 + t * turn) : r0.y + t * (r1.y - r0.y);
    return { ax: ex, ay: ey, bx: ex + rx, by: ey + ry, angle: t0 + t * turn };
  };
  const minimum = 1 / base / 2 ** CHAIN_LIMITS.continuationHalvings;
  let t = 0;
  let h = 1 / base;
  let current = endpoint(0);
  const trialX = Float64Array.from(xs);
  const trialY = Float64Array.from(ys);
  while (t < 1) {
    const next = Math.min(1, t + h);
    const target = endpoint(next);
    // Warm start: rotate rigidly about the first endpoint and translate; links stay exact.
    const rotation = polar ? target.angle - current.angle : 0;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    for (let i = 0; i <= n; i += 1) {
      const rx = xs[i] - current.ax;
      const ry = ys[i] - current.ay;
      trialX[i] = target.ax + cos * rx - sin * ry;
      trialY[i] = target.ay + sin * rx + cos * ry;
    }
    trialX[0] = target.ax;
    trialY[0] = target.ay;
    trialX[n] = target.bx;
    trialY[n] = target.by;
    const result = newtonProject(trialX, trialY, lengths);
    stats.iterations += result.iterations;
    if (result.ok) {
      xs.set(trialX);
      ys.set(trialY);
      t = next;
      current = target;
      stats.steps += 1;
      h = Math.min(1 / base, h * 2);
    } else {
      h /= 2;
      stats.halvings += 1;
      if (h < minimum) return false;
    }
  }
  xs[0] = A.x;
  ys[0] = A.y;
  xs[n] = B.x;
  ys[n] = B.y;
  return true;
}

/**
 * Places the interior of a chain between fixed anchors.
 *
 * @param {object} input
 * @param {{x: number, y: number}} input.anchorA
 * @param {{x: number, y: number}} input.anchorB
 * @param {number[]} input.lengths link lengths L_0..L_{n-1}, n >= 2
 * @param {Array<{x: number, y: number}>} input.current the n - 1 interior positions now (the warm start)
 * @param {object} [input.selection] for two links: `preferDirection` and `stickToCurrent` (see solutionSelection)
 * @param {number|null} [input.bendSign] the side (+1 or -1) to bend to when the start gives no side
 * @returns {object} { ok, positions, method, reach, iterations, steps, residual, bendSign, selection?, code?, message? }
 */
export function solveChain({ anchorA, anchorB, lengths, current, selection = {}, bendSign = null }) {
  validateLengths(lengths);
  const n = lengths.length;
  if (n < 2) throw new ChainError('solveChain() needs at least two links; a single link has no interior node.');
  if (!Array.isArray(current) || current.length !== n - 1) {
    throw new ChainError(`solveChain() needs ${n - 1} current interior positions.`);
  }
  const xs = new Float64Array(n + 1);
  const ys = new Float64Array(n + 1);
  xs[0] = anchorA.x;
  ys[0] = anchorA.y;
  xs[n] = anchorB.x;
  ys[n] = anchorB.y;
  current.forEach((point, index) => {
    xs[index + 1] = point.x;
    ys[index + 1] = point.y;
  });
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const distance = Math.hypot(anchorB.x - anchorA.x, anchorB.y - anchorA.y);
  const scale = chainScale(xs, ys, total);
  const reach = classifyChainDistance(lengths, distance, { tolerance: edgeTolerance(scale) });
  const stats = { iterations: 0, steps: 0, halvings: 0 };
  const finish = (method, extra = {}) => {
    const ux = new Float64Array(n);
    const uy = new Float64Array(n);
    const c = new Float64Array(n);
    const { worst } = linkState(xs, ys, lengths, ux, uy, c);
    const tolerance = edgeTolerance(chainScale(xs, ys, total));
    const side = bendSide(xs, ys, total);
    const positions = [];
    for (let i = 1; i < n; i += 1) positions.push({ x: xs[i], y: ys[i] });
    const ok = worst <= tolerance;
    return {
      ok,
      positions,
      method,
      reach,
      iterations: stats.iterations,
      steps: stats.steps,
      halvings: stats.halvings,
      residual: worst,
      tolerance,
      bendSign: side !== 0 ? side : bendSign,
      ...extra,
      ...(ok ? {} : {
        code: 'IK_NOT_CONVERGED',
        message: `The chain solver left a link ${worst} px from its length, above the ${tolerance} px tolerance.`,
      }),
    };
  };

  if (!reach.feasible) {
    return {
      ok: false,
      positions: current.map((point) => ({ x: point.x, y: point.y })),
      method: 'none',
      reach,
      iterations: 0,
      steps: 0,
      halvings: 0,
      residual: Infinity,
      bendSign,
      code: reach.status === 'unreachable' ? 'UNREACHABLE' : 'TOO_CLOSE',
      message: reach.status === 'unreachable'
        ? `The anchors are ${distance} px apart, beyond the chain's maximum reach of ${reach.maxReach} px.`
        : `The anchors are ${distance} px apart, closer than the chain's minimum reach of ${reach.minReach} px.`,
    };
  }

  const direction = selection.preferDirection
    ? { x: selection.preferDirection.unit?.x ?? selection.preferDirection.x, y: selection.preferDirection.unit?.y ?? selection.preferDirection.y }
    : null;
  const preferredSide = () => {
    const side = bendSide(xs, ys, total);
    if (side !== 0) return side;
    if (bendSign === 1 || bendSign === -1) return bendSign;
    if (direction) {
      const cross = (anchorB.x - anchorA.x) * direction.y - (anchorB.y - anchorA.y) * direction.x;
      if (cross !== 0) return cross > 0 ? 1 : -1;
    }
    return 1;
  };

  if (reach.singular === 'coincident') {
    // Two equal links with coincident anchors: the middle node may be anywhere on the circle.
    let dx = xs[1] - xs[0];
    let dy = ys[1] - ys[0];
    let d = Math.hypot(dx, dy);
    if (!(d > 0)) {
      dx = direction?.x ?? 1;
      dy = direction?.y ?? 0;
      d = Math.hypot(dx, dy);
    }
    xs[1] = xs[0] + (lengths[0] * dx) / d;
    ys[1] = ys[0] + (lengths[0] * dy) / d;
    return finish('singular', { singular: 'coincident' });
  }
  if (reach.singular) {
    const longest = reach.longestIndex;
    const fallback = { x: xs[longest + 1] - xs[longest], y: ys[longest + 1] - ys[longest] };
    const length = Math.hypot(fallback.x, fallback.y);
    collinear(xs, ys, lengths, reach, length > 0 ? { x: fallback.x / length, y: fallback.y / length } : { x: 1, y: 0 });
    return finish('singular', { singular: reach.singular });
  }

  if (n === 2) {
    const { points } = intersectCircles(anchorA.x, anchorA.y, lengths[0], anchorB.x, anchorB.y, lengths[1], reach.tolerance);
    if (points.length === 0) return finish('two-link');
    const side = bendSide(xs, ys, total);
    let chosen;
    let explanation;
    if (points.length === 2 && !direction && side === 0 && (bendSign === 1 || bendSign === -1)) {
      // A straight start has no nearer solution; keep the side it was bent to before.
      const sideOf = (point) => Math.sign((anchorB.x - anchorA.x) * (point.y - anchorA.y) - (anchorB.y - anchorA.y) * (point.x - anchorA.x));
      chosen = points.find((point) => sideOf(point) === bendSign) ?? points[0];
      explanation = { policy: 'remembered-bend-side', bendSign, candidates: points, reason: 'The start was straight; the side it was last bent to was kept.' };
    } else {
      const choice = selectSolution(points, { preferred: { x: xs[1], y: ys[1] }, ...selection });
      chosen = choice.selected;
      explanation = choice.explanation;
    }
    xs[1] = chosen.x;
    ys[1] = chosen.y;
    return finish('two-link', { selection: explanation });
  }

  // Already exact: nothing to do.
  const probe = linkState(xs, ys, lengths, new Float64Array(n), new Float64Array(n), new Float64Array(n));
  if (probe.worst <= 1e-3 * edgeTolerance(scale)) return finish('unchanged');

  // Close to a solution: one Newton projection keeps the branch.
  const nearX = Float64Array.from(xs);
  const nearY = Float64Array.from(ys);
  if (probe.worst <= 0.05 * Math.min(...lengths)) {
    const direct = newtonProject(nearX, nearY, lengths);
    stats.iterations += direct.iterations;
    if (direct.ok) {
      xs.set(nearX);
      ys.set(nearY);
      return finish('newton');
    }
  }

  // Continuation from the anchors the current interior realises (virtual endpoints).
  const startX = Float64Array.from(xs);
  const startY = Float64Array.from(ys);
  const toward = (i, target, length) => {
    const dx = target.x - startX[i];
    const dy = target.y - startY[i];
    const d = Math.hypot(dx, dy);
    return d > 0 ? { x: startX[i] + (length * dx) / d, y: startY[i] + (length * dy) / d } : null;
  };
  const virtualA = toward(1, anchorA, lengths[0]);
  const virtualB = toward(n - 1, anchorB, lengths[n - 1]);
  if (virtualA && virtualB) {
    startX[0] = virtualA.x;
    startY[0] = virtualA.y;
    startX[n] = virtualB.x;
    startY[n] = virtualB.y;
    let interiorValid = true;
    for (let k = 1; k < n - 1; k += 1) {
      if (Math.abs(Math.hypot(startX[k + 1] - startX[k], startY[k + 1] - startY[k]) - lengths[k]) > 1e-6 * total) interiorValid = false;
    }
    const virtualDistance = Math.hypot(virtualB.x - virtualA.x, virtualB.y - virtualA.y);
    const startSide = bendSide(startX, startY, total);
    const startReach = classifyChainDistance(lengths, virtualDistance);
    if (interiorValid && startSide !== 0 && !startReach.singular) {
      const workX = Float64Array.from(startX);
      const workY = Float64Array.from(startY);
      if (continuation(workX, workY, lengths, total, anchorA, anchorB, stats)) {
        xs.set(workX);
        ys.set(workY);
        const result = finish('continuation');
        if (result.ok) return result;
      }
    }
  }

  // No usable warm start (straight, invalid or failed): bend onto an arc on a deterministic side.
  const side = preferredSide();
  for (const tried of [side, -side]) {
    const workX = Float64Array.from(xs);
    const workY = Float64Array.from(ys);
    if (!arcGuess(workX, workY, lengths, total, tried)) continue;
    const result = newtonProject(workX, workY, lengths);
    stats.iterations += result.iterations;
    if (result.ok) {
      xs.set(workX);
      ys.set(workY);
      return finish('arc');
    }
  }

  const workX = Float64Array.from(xs);
  const workY = Float64Array.from(ys);
  arcGuess(workX, workY, lengths, total, side);
  fabrik(workX, workY, lengths, total);
  const polished = newtonProject(workX, workY, lengths);
  stats.iterations += polished.iterations;
  xs.set(workX);
  ys.set(workY);
  return finish('fabrik');
}

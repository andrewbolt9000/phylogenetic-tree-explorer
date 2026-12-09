import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAIN_LIMITS, ChainError, bendSide, chainReach, classifyChainDistance, createChainScratch, edgeTolerance,
  newtonProject, solveChain, solveLinkSystem,
} from './chainSolver.js';

const noise = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
};

/** Link lengths between 8 and 22 px, deterministic per seed. */
const lengthsFor = (links, seed = 1) => {
  const random = noise(seed);
  return Array.from({ length: links }, () => 8 + 14 * random());
};

/** A valid, gently bent configuration from the origin: returns all n + 1 points. */
function bentChain(lengths, bend = 0.4, seed = 2) {
  const random = noise(seed);
  const points = [{ x: 0, y: 0 }];
  let angle = 0;
  for (const length of lengths) {
    angle += bend * (random() - 0.5);
    const last = points[points.length - 1];
    points.push({ x: last.x + length * Math.cos(angle), y: last.y + length * Math.sin(angle) });
  }
  return points;
}

const maxLinkResidual = (anchorA, positions, anchorB, lengths) => {
  const points = [anchorA, ...positions, anchorB];
  let worst = 0;
  lengths.forEach((length, k) => {
    worst = Math.max(worst, Math.abs(Math.hypot(points[k + 1].x - points[k].x, points[k + 1].y - points[k].y) - length));
  });
  return worst;
};

test('reach is the polygon inequality: max(0, 2 L_max - sum L) <= D <= sum L', () => {
  assert.deepEqual(chainReach([3, 4, 5]), { links: 3, total: 12, longest: 5, longestIndex: 2, minReach: 0, maxReach: 12 });
  assert.equal(chainReach([30, 10]).minReach, 20);
  assert.equal(chainReach([10, 30, 5]).minReach, 15);
  assert.throws(() => chainReach([]), ChainError);
  assert.throws(() => chainReach([1, 0]), ChainError);
  assert.throws(() => chainReach([1, Number.NaN]), ChainError);
  assert.throws(() => classifyChainDistance([1, 1], -1), ChainError);
});

test('feasibility matches the polygon inequality for 2, 6 and 40 links at, near and beyond both bounds', () => {
  for (const links of [2, 6, 40]) {
    for (const lengths of [lengthsFor(links, links), [...lengthsFor(links - 1, 7), 1000]]) {
      const { minReach, maxReach, total } = chainReach(lengths);
      const tolerance = edgeTolerance(total);
      const cases = [
        [maxReach, 'feasible', 'extended'],
        [maxReach - 1e-6 * total, 'feasible', null],
        [maxReach + 1e-7, 'unreachable', null],
        [maxReach + 10, 'unreachable', null],
        [(minReach + maxReach) / 2, 'feasible', null],
      ];
      if (minReach > 0) {
        cases.push(
          [minReach, 'feasible', 'folded'],
          [minReach + 1e-6 * total, 'feasible', null],
          [minReach - 1e-7, 'too-close', null],
          [0, 'too-close', null],
        );
      } else {
        cases.push([0, 'feasible', null]);
      }
      for (const [distance, status, singular] of cases) {
        const result = classifyChainDistance(lengths, distance);
        assert.equal(result.status, status, `${links} links, D=${distance}, [${minReach}, ${maxReach}]`);
        if (singular) assert.equal(result.singular, singular);
        if (status === 'unreachable') assert.ok(Math.abs(result.excess - (distance - maxReach)) <= tolerance);
        if (status === 'too-close') assert.ok(Math.abs(result.shortfall - (minReach - distance)) <= tolerance);
      }
    }
  }
});

test('solveChain meets every link to 1e-9 px for 2, 6 and 40 links across the reach, and fails explicitly beyond it', () => {
  for (const links of [2, 6, 40]) {
    const lengths = lengthsFor(links, 11 * links);
    const start = bentChain(lengths);
    const { minReach, maxReach } = chainReach(lengths);
    const interior = start.slice(1, links);
    const fractions = [0, 0.001, 0.25, 0.5, 0.9, 0.999, 1 - 1e-7, 1 - 1e-12, 1];
    for (const fraction of fractions) {
      const distance = minReach + fraction * (maxReach - minReach);
      for (const angle of [0, 1.3, -2.6]) {
        const anchorB = { x: distance * Math.cos(angle), y: distance * Math.sin(angle) };
        const result = solveChain({ anchorA: { x: 0, y: 0 }, anchorB, lengths, current: interior });
        assert.equal(result.ok, true, `${links} links at ${fraction}: ${result.message}`);
        const residual = maxLinkResidual({ x: 0, y: 0 }, result.positions, anchorB, lengths);
        assert.ok(residual <= CHAIN_LIMITS.edgeResidual, `${links} links at ${fraction}: residual ${residual}`);
        assert.equal(result.residual, residual);
      }
    }
    for (const beyond of [maxReach + 1e-6, maxReach * 2]) {
      const result = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: beyond, y: 0 }, lengths, current: interior });
      assert.equal(result.ok, false);
      assert.equal(result.code, 'UNREACHABLE');
      assert.deepEqual(result.positions, interior, 'nothing is moved when the anchors are out of reach');
    }
  }
});

test('a dominant link folds the chain back: minimum reach is exact, inside it is too close', () => {
  const lengths = [10, 40, 5, 8];
  const { minReach } = chainReach(lengths);
  assert.equal(minReach, 17);
  const current = bentChain(lengths).slice(1, 4);
  const folded = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 17 }, lengths, current });
  assert.equal(folded.ok, true);
  assert.equal(folded.method, 'singular');
  assert.equal(folded.singular, 'folded');
  assert.ok(folded.residual <= 1e-9);
  const close = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 16 }, lengths, current });
  assert.equal(close.ok, false);
  assert.equal(close.code, 'TOO_CLOSE');
  assert.equal(close.reach.shortfall, 1);
});

test('singular configurations are placed analytically and flagged; near-singular ones are flagged too', () => {
  const lengths = [10, 20, 30];
  const current = bentChain(lengths).slice(1, 3);
  const extended = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 60 }, lengths, current });
  assert.equal(extended.singular, 'extended');
  assert.deepEqual(extended.positions.map(({ x, y }) => [Math.abs(x) < 1e-12, y]), [[true, 10], [true, 30]]);
  const nearly = classifyChainDistance(lengths, 60 - 1e-6);
  assert.equal(nearly.singular, null);
  assert.equal(nearly.nearSingular, 'extended');
  const coincident = solveChain({ anchorA: { x: 5, y: 5 }, anchorB: { x: 5, y: 5 }, lengths: [7, 7], current: [{ x: 5, y: 9 }] });
  assert.equal(coincident.singular, 'coincident');
  assert.deepEqual(coincident.positions, [{ x: 5, y: 12 }], 'the direction of the current position is kept');
});

test('two links: the elbow side follows continuity, then a direction preference, then the remembered bend', () => {
  const lengths = [30, 30];
  const anchorA = { x: 0, y: 0 };
  const anchorB = { x: 40, y: 0 };
  const up = solveChain({ anchorA, anchorB, lengths, current: [{ x: 20, y: 5 }] });
  assert.ok(up.positions[0].y > 0, 'nearest to the current position');
  assert.equal(up.bendSign, 1);
  const preferred = solveChain({ anchorA, anchorB, lengths, current: [{ x: 20, y: 5 }], selection: { preferDirection: { x: 0, y: -1 } } });
  assert.ok(preferred.positions[0].y < 0, 'a direction preference wins over continuity');
  assert.equal(preferred.selection.policy, 'preferred-direction');
  const straight = solveChain({ anchorA, anchorB, lengths, current: [{ x: 20, y: 0 }], bendSign: -1 });
  assert.ok(straight.positions[0].y < 0, 'a straight start keeps the side it was bent to before');
  assert.equal(straight.selection.policy, 'remembered-bend-side');
});

test('small anchor moves keep the branch: the chain does not flip between solutions', () => {
  const lengths = lengthsFor(6, 5);
  let positions = bentChain(lengths, 0.8, 9);
  const anchorB0 = positions[6];
  let interior = positions.slice(1, 6);
  const side = bendSide([0, ...interior.map((p) => p.x), anchorB0.x], [0, ...interior.map((p) => p.y), anchorB0.y], 1);
  for (let step = 1; step <= 50; step += 1) {
    const anchorB = { x: anchorB0.x * (1 - 0.004 * step), y: anchorB0.y + 0.1 * step };
    const result = solveChain({ anchorA: { x: 0, y: 0 }, anchorB, lengths, current: interior });
    assert.equal(result.ok, true);
    const moved = Math.max(...result.positions.map((p, i) => Math.hypot(p.x - interior[i].x, p.y - interior[i].y)));
    assert.ok(moved < 2, `step ${step} moved the interior ${moved} px for a 0.1 px anchor move`);
    interior = result.positions;
    positions = [{ x: 0, y: 0 }, ...interior, anchorB];
    assert.equal(bendSide(positions.map((p) => p.x), positions.map((p) => p.y), 1), side);
  }
});

test('large anchor moves use continuation from the configuration the interior realises, and stay exact', () => {
  const lengths = lengthsFor(40, 3);
  const start = bentChain(lengths, 0.3, 4);
  const total = chainReach(lengths).total;
  const result = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: -0.2 * total, y: 0.5 * total }, lengths, current: start.slice(1, 40) });
  assert.equal(result.ok, true);
  assert.equal(result.method, 'continuation');
  assert.ok(result.steps > 1);
  assert.ok(result.residual <= 1e-9);
  // A collinear start cannot pick a side; the arc fallback bends it to a deterministic one.
  const straight = lengths.reduce((points, length) => [...points, { x: points[points.length - 1].x + length, y: 0 }], [{ x: 0, y: 0 }]);
  const bent = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: 0.5 * total, y: 0 }, lengths, current: straight.slice(1, 40) });
  assert.equal(bent.ok, true);
  assert.equal(bent.method, 'arc');
  assert.equal(bent.bendSign, 1);
  const again = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: 0.5 * total, y: 0 }, lengths, current: straight.slice(1, 40) });
  assert.deepEqual(again.positions, bent.positions, 'deterministic');
  const other = solveChain({ anchorA: { x: 0, y: 0 }, anchorB: { x: 0.5 * total, y: 0 }, lengths, current: straight.slice(1, 40), bendSign: -1 });
  assert.equal(other.bendSign, -1);
});

test('Newton projection keeps endpoints and converges quadratically from a nearby start', () => {
  const lengths = lengthsFor(6, 21);
  const points = bentChain(lengths, 0.7, 22);
  const xs = Float64Array.from(points.map((p) => p.x));
  const ys = Float64Array.from(points.map((p) => p.y));
  for (let i = 1; i < 6; i += 1) {
    xs[i] += 0.3 * Math.sin(i);
    ys[i] -= 0.2 * Math.cos(i);
  }
  const [x0, y0, x6, y6] = [xs[0], ys[0], xs[6], ys[6]];
  const result = newtonProject(xs, ys, lengths);
  assert.equal(result.ok, true);
  assert.ok(result.iterations <= 6, `${result.iterations} iterations`);
  assert.deepEqual([xs[0], ys[0], xs[6], ys[6]], [x0, y0, x6, y6]);
});

test('the tridiagonal link system matches a dense solve of J M^-1 J^T', () => {
  const random = noise(77);
  const links = 7;
  const ux = new Float64Array(links);
  const uy = new Float64Array(links);
  for (let k = 0; k < links; k += 1) {
    const angle = 2 * Math.PI * random();
    ux[k] = Math.cos(angle);
    uy[k] = Math.sin(angle);
  }
  const minv = new Float64Array(3 * (links + 1));
  for (let i = 1; i < links; i += 1) {
    // A random symmetric positive definite 2x2 inverse inertia.
    const a = 0.2 + random();
    const c = 0.2 + random();
    const b = (random() - 0.5) * Math.sqrt(a * c);
    minv.set([a, b, c], 3 * i);
  }
  const rhs = Float64Array.from({ length: links }, () => random() - 0.5);
  const lambda = new Float64Array(links);
  assert.equal(solveLinkSystem(links, ux, uy, minv, rhs, lambda, createChainScratch(links)), true);
  // J M^-1 J^T lambda, assembled directly from the node corrections.
  const dx = new Float64Array(links + 1);
  const dy = new Float64Array(links + 1);
  for (let i = 1; i < links; i += 1) {
    const gx = lambda[i - 1] * ux[i - 1] - lambda[i] * ux[i];
    const gy = lambda[i - 1] * uy[i - 1] - lambda[i] * uy[i];
    dx[i] = minv[3 * i] * gx + minv[3 * i + 1] * gy;
    dy[i] = minv[3 * i + 1] * gx + minv[3 * i + 2] * gy;
  }
  for (let k = 0; k < links; k += 1) {
    const applied = ux[k] * (dx[k + 1] - dx[k]) + uy[k] * (dy[k + 1] - dy[k]);
    assert.ok(Math.abs(applied - rhs[k]) < 1e-13, `row ${k}: ${applied} vs ${rhs[k]}`);
  }
  // Collinear links with every node free are singular; the solver says so.
  const flatX = new Float64Array(links).fill(1);
  const flatY = new Float64Array(links);
  assert.equal(solveLinkSystem(links, flatX, flatY, new Float64Array(3 * (links + 1)), rhs, new Float64Array(links), createChainScratch(links)), false);
});

test('the edge tolerance is 1e-9 px except where double precision cannot represent it', () => {
  assert.equal(edgeTolerance(1000), 1e-9);
  assert.equal(edgeTolerance(-1e4), 1e-9);
  assert.ok(edgeTolerance(1e9) > 1e-9);
  assert.equal(edgeTolerance(1e9), 64 * Number.EPSILON * 1e9);
});

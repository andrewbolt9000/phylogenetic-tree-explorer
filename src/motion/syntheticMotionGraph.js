/**
 * Deterministic synthetic graph for the Phase 0 motion-engine tests.
 *
 * Every value is invented for the harness. It contains no scientific data and
 * is not derived from any project dataset.
 */

import { createSeededRandom } from './seededRandom.js';

export const SYNTHETIC_RINGS = Object.freeze({
  inner: Object.freeze({ type: 'ring', cx: 0, cy: 0, radius: 90 }),
  outer: Object.freeze({ type: 'ring', cx: 40, cy: -30, radius: 190 }),
});

export const SYNTHETIC_AXES = Object.freeze({
  x: Object.freeze([-120, 150]),
  y: Object.freeze([-160, 170]),
});

// Stationary obstacles, including one on the inner ring and one on an axisX line.
const LOCKED_POINTS = Object.freeze([[0, 0], [90, 0], [-120, 0], [60, -140]]);

const COUNTS = Object.freeze({ free: 20, perAxisLine: 4, innerRing: 6, outerRing: 4 });

/**
 * Builds 50 nodes: 20 free, 8 axisX, 8 axisY, 10 ring and 4 locked, joined by a
 * ternary tree of links. Constrained nodes deliberately start off their
 * constraints so that initialization has to project them.
 */
export function createSyntheticMotionGraph(seed = 20261208) {
  const random = createSeededRandom(seed);
  const between = (low, high) => low + (high - low) * random();
  const nodes = [];
  const add = (group, x, y, constraint) => {
    const ordinal = nodes.filter((node) => node.id.startsWith(`${group}-`)).length;
    nodes.push({
      id: `${group}-${String(ordinal).padStart(2, '0')}`,
      x,
      y,
      radius: 6 + (nodes.length % 3) * 2,
      constraint,
    });
  };

  for (let i = 0; i < COUNTS.free; i += 1) {
    add('free', between(-200, 200), between(-200, 200), { type: 'free' });
  }
  for (const x of SYNTHETIC_AXES.x) {
    for (let i = 0; i < COUNTS.perAxisLine; i += 1) {
      add('axisX', x + between(-25, 25), between(-150, 150), { type: 'axisX', x });
    }
  }
  for (const y of SYNTHETIC_AXES.y) {
    for (let i = 0; i < COUNTS.perAxisLine; i += 1) {
      add('axisY', between(-150, 150), y + between(-25, 25), { type: 'axisY', y });
    }
  }
  for (const [ring, count] of [[SYNTHETIC_RINGS.inner, COUNTS.innerRing], [SYNTHETIC_RINGS.outer, COUNTS.outerRing]]) {
    for (let i = 0; i < count; i += 1) {
      const angle = between(0, 2 * Math.PI);
      const distance = ring.radius * between(0.6, 1.4);
      add('ring', ring.cx + distance * Math.cos(angle), ring.cy + distance * Math.sin(angle), { ...ring });
    }
  }
  for (const [x, y] of LOCKED_POINTS) {
    add('locked', x, y, { type: 'locked', x, y });
  }

  const links = [];
  for (let i = 1; i < nodes.length; i += 1) {
    links.push({ source: nodes[Math.floor((i - 1) / 3)].id, target: nodes[i].id });
  }
  return { nodes, links };
}

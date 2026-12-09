/**
 * Deterministic synthetic trees and benchmark scenarios of any size (Phase A5).
 *
 * Every age, duration and size here is invented for the benchmark. Nothing is
 * scientific data. The same (size, seed) always gives the same tree, positions,
 * constraints, locks and forces.
 */

import { forceCollide, forceLink, forceManyBody } from 'd3';
import { createSeededRandom } from '../seededRandom.js';

export const SCALE_ROOT_AGE_MA = 100;
const MIN_PX_PER_MA = 4;
const LEAF_SPACING_PX = 14;
const LEAF_RADIUS = 5;
const INTERNAL_RADIUS = 4;
const EXTANT_SHARE = 0.85;
const FREE = Object.freeze({ type: 'free' });

export const SCENARIOS = Object.freeze([
  'force', 'cartesian', 'radial', 'temporal', 'locks', 'chains', 'mixed',
]);

/**
 * A Yule-like random binary tree of `size` nodes (rounded up to an odd number), with node ages in
 * Ma, a leaf order, and the geometry scale. Node ids are `t<ordinal>`; the root is `t0`.
 */
export function createScaleTree(size, seed = 20261208) {
  if (!Number.isInteger(size) || size < 3) throw new RangeError(`A tree needs at least 3 nodes; received ${String(size)}.`);
  const random = createSeededRandom(seed);
  const parent = [-1];
  const children = [[]];
  const leaves = [0];
  while (parent.length < size) {
    const pick = Math.floor(random() * leaves.length);
    const id = leaves[pick];
    leaves[pick] = leaves[leaves.length - 1];
    leaves.pop();
    for (let k = 0; k < 2; k += 1) {
      const child = parent.length;
      parent.push(id);
      children.push([]);
      children[id].push(child);
      leaves.push(child);
    }
  }
  const count = parent.length;

  // Children always have larger ordinals than their parents, so one reverse pass gives heights.
  const height = new Int32Array(count);
  for (let id = count - 1; id > 0; id -= 1) height[parent[id]] = Math.max(height[parent[id]], height[id] + 1);
  const minDuration = (SCALE_ROOT_AGE_MA * 0.5) / height[0];
  const age = new Float64Array(count);
  age[0] = SCALE_ROOT_AGE_MA;
  for (let id = 1; id < count; id += 1) {
    const oldest = age[parent[id]] - minDuration;
    const youngest = minDuration * height[id];
    let value;
    if (children[id].length > 0) value = youngest + (oldest - youngest) * random();
    else value = random() < EXTANT_SHARE ? 0 : oldest * random();
    age[id] = Math.round(value * 100) / 100;
  }

  // Depth-first leaf order and sector angles: a tidy radial layout, used for starting positions.
  const leafIndex = new Int32Array(count).fill(-1);
  const angle = new Float64Array(count);
  const span = new Float64Array(count);
  const stack = [0];
  let nextLeaf = 0;
  const order = [];
  while (stack.length > 0) {
    const id = stack.pop();
    order.push(id);
    if (children[id].length === 0) {
      leafIndex[id] = nextLeaf;
      nextLeaf += 1;
    } else for (let k = children[id].length - 1; k >= 0; k -= 1) stack.push(children[id][k]);
  }
  const leafCount = nextLeaf;
  const lo = new Float64Array(count);
  const hi = new Float64Array(count);
  for (let id = count - 1; id >= 0; id -= 1) {
    if (children[id].length === 0) {
      lo[id] = leafIndex[id];
      hi[id] = leafIndex[id];
    } else {
      lo[id] = Math.min(...children[id].map((child) => lo[child]));
      hi[id] = Math.max(...children[id].map((child) => hi[child]));
    }
    span[id] = hi[id] - lo[id] + 1;
    angle[id] = (2 * Math.PI * ((lo[id] + hi[id]) / 2 + 0.5)) / leafCount;
  }

  // The tips of the oldest clade sit on a ring with LEAF_SPACING_PX between neighbors.
  const tipRadius = Math.max((SCALE_ROOT_AGE_MA * MIN_PX_PER_MA), (leafCount * LEAF_SPACING_PX) / (2 * Math.PI));
  const pxPerMa = tipRadius / SCALE_ROOT_AGE_MA;
  return {
    size: count, seed, parent, children, age, height, leafIndex, leafCount, angle, order, pxPerMa, tipRadius,
    isLeaf: (id) => children[id].length === 0,
    idOf: (ordinal) => `t${ordinal}`,
  };
}

function hash(ordinal, seed) {
  let h = (Math.imul(ordinal + 1, 2654435761) ^ Math.imul(seed + 1, 40503)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Link, many-body and collision forces like the production layouts use. Fresh D3 objects each call. */
export function createScaleForces(nodesOrLinks, {
  link = true, charge = true, collide = true, theta = null, distanceMax = null, collideIterations = null,
} = {}) {
  const forces = [];
  if (charge) {
    const many = forceManyBody().strength(-30);
    if (theta !== null) many.theta(theta);
    if (distanceMax !== null) many.distanceMax(distanceMax);
    forces.push({ name: 'charge', force: many });
  }
  if (collide) {
    const hit = forceCollide().radius((node) => node.radius);
    if (collideIterations !== null) hit.iterations(collideIterations);
    forces.push({ name: 'collide', force: hit });
  }
  if (link) {
    const linkForce = forceLink(nodesOrLinks).id((node) => node.id).distance(30);
    forces.push({ name: 'link', force: linkForce, graphChanged: ({ nodes }) => linkForce.links(softLinksFor(nodes)) });
  }
  return forces;
}

/** Soft tree links among the given nodes, which must carry `parentId`. */
export function softLinksFor(nodes, skip = null) {
  const ids = new Set(nodes.map((node) => node.id));
  const links = [];
  for (const node of nodes) {
    if (node.parentId === null || !ids.has(node.parentId)) continue;
    if (skip !== null && skip.has(node.id)) continue;
    links.push({ source: node.parentId, target: node.id });
  }
  return links;
}

/** The node records of the whole tree with a starting position and a constraint chosen by `constraintOf`. */
function nodePool(tree, constraintOf, positionOf) {
  const nodes = new Array(tree.size);
  for (let ordinal = 0; ordinal < tree.size; ordinal += 1) {
    const position = positionOf(ordinal);
    nodes[ordinal] = {
      id: tree.idOf(ordinal),
      parentId: ordinal === 0 ? null : tree.idOf(tree.parent[ordinal]),
      depth: 0,
      age: tree.age[ordinal],
      radius: tree.isLeaf(ordinal) ? LEAF_RADIUS : INTERNAL_RADIUS,
      x: position.x,
      y: position.y,
      constraint: constraintOf(ordinal),
    };
  }
  for (let ordinal = 1; ordinal < tree.size; ordinal += 1) nodes[ordinal].depth = nodes[tree.parent[ordinal]].depth + 1;
  return nodes;
}

const sinceRoot = (tree, ordinal) => (SCALE_ROOT_AGE_MA - tree.age[ordinal]) * tree.pxPerMa;
const radialPosition = (tree) => (ordinal) => ({
  x: sinceRoot(tree, ordinal) * Math.cos(tree.angle[ordinal]),
  y: sinceRoot(tree, ordinal) * Math.sin(tree.angle[ordinal]),
});

function hardEdge(tree, ordinal, length) {
  const parent = tree.parent[ordinal];
  return { id: `e:${tree.idOf(parent)}>${tree.idOf(ordinal)}`, parent: tree.idOf(parent), child: tree.idOf(ordinal), length };
}

const edgeLengthOf = (tree, ordinal) => Math.max(1, (tree.age[tree.parent[ordinal]] - tree.age[ordinal]) * tree.pxPerMa);

/**
 * Locks every `step`-th node along root-to-leaf paths, one through each of the first `paths` children
 * of the root. With the root pinned, locks on such a spine give pieces with at most two fixed nodes:
 * chains of `step` links, with every other branch hanging from them. (Locks in two branches of one free
 * node would join three fixed nodes, which IK-1 does not solve.)
 */
function spineLockIds(tree, { paths, step }) {
  const ids = [];
  for (const start of tree.children[0].slice(0, paths)) {
    // Follow the taller child to get a long path.
    const path = [];
    let id = start;
    while (true) {
      path.push(id);
      if (tree.children[id].length === 0) break;
      id = tree.children[id].reduce((best, child) => (tree.height[child] > tree.height[best] ? child : best));
    }
    for (let index = step - 1; index < path.length; index += step) ids.push(tree.idOf(path[index]));
  }
  return ids;
}

/**
 * One benchmark scenario for a tree. Returns { name, description, edges, locks, build() }; `build()` makes
 * fresh node objects and D3 forces, so each engine owns its own.
 */
export function createScenario(name, tree, { lockShare = 0.05, spinePaths = 2, spineStep = 4 } = {}) {
  if (!SCENARIOS.includes(name)) throw new RangeError(`Unknown scenario "${name}"; expected one of ${SCENARIOS.join(', ')}.`);
  const rootLocked = { type: 'locked', x: 0, y: 0 };
  const px = tree.pxPerMa;
  const radial = radialPosition(tree);
  let nodes;
  let edges = [];
  let locks = [];
  let softSkip = null;
  let useLink = true;
  let description;
  const treeEdgeOrdinals = Array.from({ length: tree.size - 1 }, (_, index) => index + 1);

  switch (name) {
    case 'force':
      nodes = nodePool(tree, (o) => (o === 0 ? rootLocked : FREE), radial);
      description = 'Root locked at the origin, every other node free; soft tree links, charge and collision.';
      break;
    case 'cartesian': {
      const rows = (o) => ({ x: -px * tree.age[o], y: (tree.leafIndex[o] >= 0 ? tree.leafIndex[o] : (tree.angle[o] * tree.leafCount) / (2 * Math.PI)) * LEAF_SPACING_PX });
      nodes = nodePool(tree, (o) => (o === 0 ? { type: 'locked', x: -px * SCALE_ROOT_AGE_MA, y: 0 } : { type: 'axisX', x: -px * tree.age[o] }), rows);
      description = 'Rectangular time: x fixed by node age (axisX), y free; root locked; soft tree links, charge and collision.';
      break;
    }
    case 'radial':
      nodes = nodePool(tree, (o) => (o === 0 ? rootLocked : { type: 'ring', cx: 0, cy: 0, radius: sinceRoot(tree, o) }), radial);
      description = 'Radial time: each node on a ring of radius time-since-root, angle free; root locked; soft tree links, charge and collision.';
      break;
    case 'temporal':
      nodes = nodePool(tree, (o) => (o === 0 ? rootLocked : FREE), radial);
      edges = treeEdgeOrdinals.map((o) => hardEdge(tree, o, edgeLengthOf(tree, o)));
      useLink = false;
      description = 'Temporal edge length: every tree edge is a hard edge of elapsed duration; nodes free; root locked; charge and collision.';
      break;
    case 'locks': {
      nodes = nodePool(tree, (o) => (o === 0 ? rootLocked : FREE), radial);
      locks = treeEdgeOrdinals.filter((o) => hash(o, tree.seed) < lockShare).map((o) => tree.idOf(o));
      description = `Force-directed with ${Math.round(lockShare * 100)}% of nodes (${locks.length}) holding persistent position locks.`;
      break;
    }
    case 'chains': {
      nodes = nodePool(tree, (o) => (o === 0 ? rootLocked : FREE), radial);
      edges = treeEdgeOrdinals.map((o) => hardEdge(tree, o, edgeLengthOf(tree, o)));
      locks = spineLockIds(tree, { paths: spinePaths, step: spineStep });
      useLink = false;
      description = `Temporal edge lengths with ${locks.length} locks along ${spinePaths} root-to-leaf spines: IK chains between locks, hanging subtrees off them.`;
      break;
    }
    case 'mixed': {
      // Ages resolved for 90% of nodes (ring), unresolved for 10% (free). Every fourth tree edge is hard where its
      // ends allow it; the rest keep soft links. A few ring nodes are locked.
      const free = (o) => o !== 0 && hash(o, tree.seed + 1) < 0.1;
      nodes = nodePool(tree, (o) => (o === 0 ? rootLocked : free(o) ? FREE : { type: 'ring', cx: 0, cy: 0, radius: sinceRoot(tree, o) }), radial);
      const hardSet = new Set();
      for (const o of treeEdgeOrdinals) {
        if (o % 4 !== 0) continue;
        const p = tree.parent[o];
        if (free(p)) continue;
        const rp = p === 0 ? 0 : sinceRoot(tree, p);
        const rc = sinceRoot(tree, o);
        const diff = rc - rp;
        let length;
        if (free(o)) length = 30 + (o % 20);
        else if (rp === 0) length = rc;
        else length = diff * (1 + 0.6 * Math.min(1, rp / rc));
        if (!(length > 0)) continue;
        edges.push(hardEdge(tree, o, length));
        hardSet.add(tree.idOf(o));
      }
      softSkip = hardSet;
      locks = treeEdgeOrdinals.filter((o) => !free(o) && !hardSet.has(tree.idOf(o)) && hash(o, tree.seed + 2) < 0.03).map((o) => tree.idOf(o));
      description = `Mixed: 90% ring nodes (radial time), 10% free; ${edges.length} hard edges (every fourth tree edge); ${locks.length} locks; the rest soft links.`;
      break;
    }
    default:
      throw new Error('unreachable');
  }
  const template = nodes;
  return {
    name, description, tree, edges, locks, useLink,
    /** A fresh, independent copy of the node objects, forces and (shared, immutable) edges: one per engine. */
    build() {
      const pool = template.map((node) => ({ ...node }));
      const links = useLink ? softLinksFor(pool, softSkip) : [];
      return { nodes: pool, edges, locks, forces: createScaleForces(links, { link: useLink }), softSkip };
    },
  };
}

/**
 * A pool-based expand/collapse projection of a tree: the nodes visible when the ids in `collapsed`
 * are collapsed (their descendants hidden). Mirrors how production selects a visible subset.
 */
export function createProjection(scenario, built = scenario.build()) {
  const { tree } = scenario;
  const pool = built.nodes;
  const hardByChild = new Map(scenario.edges.map((edge) => [edge.child, edge]));
  const kids = tree.children;
  function project(collapsed) {
    const visible = [];
    const stack = [0];
    while (stack.length > 0) {
      const ordinal = stack.pop();
      visible.push(pool[ordinal]);
      if (collapsed.has(ordinal)) continue;
      for (let k = kids[ordinal].length - 1; k >= 0; k -= 1) stack.push(kids[ordinal][k]);
    }
    const ids = new Set(visible.map((node) => node.id));
    const edges = [];
    for (const node of visible) {
      const edge = hardByChild.get(node.id);
      if (edge && ids.has(edge.parent)) edges.push(edge);
    }
    return { nodes: visible, edges };
  }
  return { project, pool, tree, built };
}

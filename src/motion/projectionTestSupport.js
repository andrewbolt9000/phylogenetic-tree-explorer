/**
 * Synthetic expand/collapse projections for the Phase A1 dynamic-graph tests.
 *
 * Every value is invented for the harness; nothing here is scientific data.
 * The fixture mimics how the production renderer uses the engine: one persistent
 * pool of node objects that carry application fields, from which the tree
 * system picks the currently visible subset.
 */

import { forceCollide, forceLink, forceManyBody } from 'd3';

const FREE = Object.freeze({ type: 'free' });

/** A complete binary tree of `count` nodes: n0 is the root and node i has children 2i+1 and 2i+2. */
export function createProjectionFixture({ count = 63, edgeLength = (depth) => 24 + 3 * depth } = {}) {
  const pool = new Map();
  const depthOf = (i) => Math.floor(Math.log2(i + 1));
  for (let i = 0; i < count; i += 1) {
    pool.set(`n${i}`, {
      id: `n${i}`,
      parentId: i === 0 ? null : `n${Math.floor((i - 1) / 2)}`,
      depth: depthOf(i),
      label: `Synthetic taxon ${i}`,
      radius: 5 + (i % 3),
      constraint: i === 0 ? { type: 'locked', x: 0, y: 0 } : FREE,
    });
  }
  const children = (id) => [...pool.values()].filter((node) => node.parentId === id).map((node) => node.id);

  /** Visible nodes (pool objects) and tree edges when exactly the ids in `expanded` are expanded. */
  function project(expanded) {
    const visible = [];
    const queue = ['n0'];
    while (queue.length > 0) {
      const id = queue.shift();
      visible.push(pool.get(id));
      if (expanded.has(id)) queue.push(...children(id));
    }
    const ids = new Set(visible.map((node) => node.id));
    const edges = visible.filter((node) => node.parentId !== null && ids.has(node.parentId)).map((node) => ({
      id: `e:${node.parentId}>${node.id}`,
      parent: node.parentId,
      child: node.id,
      length: edgeLength(node.depth),
    }));
    return { nodes: visible, edges };
  }

  return { pool, children, project };
}

/**
 * The soft forces of a production-like layout: many-body, collision, and a D3 link
 * force whose links follow whichever nodes are currently in the graph.
 */
export function createProjectionForces() {
  const link = forceLink([]).id((node) => node.id).distance(30);
  const softLinks = (nodes) => {
    const ids = new Set(nodes.map((node) => node.id));
    return nodes.filter((node) => node.parentId !== null && ids.has(node.parentId))
      .map((node) => ({ source: node.parentId, target: node.id }));
  };
  return [
    // The strength depends on the node, so a stale per-index cache would be visible.
    { name: 'charge', force: forceManyBody().strength((node) => -20 - 3 * (node.depth ?? 0)) },
    { name: 'collide', force: forceCollide().radius((node) => node.radius) },
    // forceLink resolves links against the nodes of its last initialize(); the engine
    // initializes it first and then hands over the new graph.
    { name: 'link', force: link, graphChanged: ({ nodes }) => { link.links(softLinks(nodes)); } },
  ];
}

/** Starts the link force with the links of the initial node list (constructor time). */
export function primeLinkForce(forces, nodes) {
  const link = forces.find(({ name }) => name === 'link').force;
  const ids = new Set(nodes.map((node) => node.id));
  link.links(nodes.filter((node) => node.parentId !== null && ids.has(node.parentId))
    .map((node) => ({ source: node.parentId, target: node.id })));
}

/** Plain copy of position and velocity for each node, keyed by id. */
export function stateById(engine) {
  return new Map(engine.snapshot().map((state) => [state.id, state]));
}

/** Deterministic pseudo-random sequence (independent of the engine's own). */
export function makeSequence(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

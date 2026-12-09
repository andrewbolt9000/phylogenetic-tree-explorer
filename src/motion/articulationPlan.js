/**
 * Phase A4 (IK-1): how the hard-edge forest moves once some of its nodes are pinned.
 *
 * Pinned nodes (anchors) cut the forest into pieces: a piece is a maximal set of edges joined
 * through unpinned nodes, together with the anchors at its border. What a piece can do depends
 * only on how many anchors it has:
 *
 *   0 anchors  every node hangs from the piece's root, as before (original orientation).
 *   1 anchor   the piece hangs from its anchor: edges are oriented away from it, so a locked
 *              leaf carries its ancestors as a pendulum instead of needing them fixed.
 *   2 anchors  the path between the anchors is an articulated chain solved by inverse kinematics
 *              (chainSolver.js); everything else in the piece hangs from that path. A path of one
 *              edge has no interior: its two ends are simply checked against the edge length.
 *   3 or more  unsupported (IK_TOPOLOGY_UNSUPPORTED): that needs a junction solver.
 *
 * A chain whose interior node is itself constrained to a line or ring is not handled by IK-1
 * (IK_NOT_AVAILABLE). An orientation never changes the tree: it says only which end of an edge
 * is placed from the other.
 *
 * Everything here is pure: callers say which nodes are anchors and which are free.
 */

import { chainReach } from './chainSolver.js';

/** Edges incident to each node: Map id -> Array<{ edge, other }>, in edge order. */
export function buildAdjacency(edges) {
  const adjacency = new Map();
  const add = (id, entry) => {
    if (!adjacency.has(id)) adjacency.set(id, []);
    adjacency.get(id).push(entry);
  };
  for (const edge of edges) {
    add(edge.parent, { edge, other: edge.child });
    add(edge.child, { edge, other: edge.parent });
  }
  return adjacency;
}

/**
 * The piece that contains `startEdge`: its edges, unpinned nodes and anchors. The search crosses
 * unpinned nodes only, so an anchor ends it.
 */
export function collectPiece(startEdge, adjacency, isAnchor) {
  const edges = [];
  const nodes = [];
  const anchors = [];
  const seenEdges = new Set([startEdge.id]);
  const seenNodes = new Set();
  const queue = [];
  edges.push(startEdge);
  const visit = (id) => {
    if (seenNodes.has(id)) return;
    seenNodes.add(id);
    if (isAnchor(id)) anchors.push(id);
    else {
      nodes.push(id);
      queue.push(id);
    }
  };
  visit(startEdge.parent);
  visit(startEdge.child);
  for (let head = 0; head < queue.length; head += 1) {
    for (const { edge, other } of adjacency.get(queue[head]) ?? []) {
      if (seenEdges.has(edge.id)) continue;
      seenEdges.add(edge.id);
      edges.push(edge);
      visit(other);
    }
  }
  return { edges, nodes, anchors };
}

/**
 * The pieces that meet at `nodeId` when it is an anchor, one per incident edge, in edge order.
 * `nodeId` is listed first among each piece's anchors, so paths are read from it outward.
 */
export function piecesAround(nodeId, adjacency, isAnchor) {
  const anchor = (id) => id === nodeId || isAnchor(id);
  return (adjacency.get(nodeId) ?? []).map(({ edge }) => {
    const piece = collectPiece(edge, adjacency, anchor);
    piece.anchors = [nodeId, ...piece.anchors.filter((id) => id !== nodeId)];
    return piece;
  });
}

/** The nodes and edges on the path from `from` to `to` within a piece (a tree), or null. */
export function piecePath(piece, from, to) {
  const local = buildAdjacency(piece.edges);
  const previous = new Map([[from, null]]);
  const queue = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head];
    if (id === to) break;
    // Anchors other than the start end the search: the path may not cross them.
    if (id !== from && piece.anchors.includes(id)) continue;
    for (const { edge, other } of local.get(id) ?? []) {
      if (previous.has(other)) continue;
      previous.set(other, { id, edge });
      queue.push(other);
    }
  }
  if (!previous.has(to)) return null;
  const nodes = [to];
  const edges = [];
  let current = to;
  while (previous.get(current) !== null) {
    const step = previous.get(current);
    edges.push(step.edge);
    nodes.push(step.id);
    current = step.id;
  }
  return { nodes: nodes.reverse(), edges: edges.reverse() };
}

/**
 * Orients the edges of a piece away from `sources` (breadth first), skipping `skip` edge ids.
 * Returns oriented edges { id, parent, child, length, edge, reversed } in discovery order.
 */
function orientAway(piece, sources, skip) {
  const local = buildAdjacency(piece.edges);
  const seen = new Set(sources);
  const queue = [...sources];
  const oriented = [];
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head];
    for (const { edge, other } of local.get(id) ?? []) {
      if (skip.has(edge.id) || seen.has(other)) continue;
      seen.add(other);
      oriented.push(orientedEdge(edge, id, other));
      // An anchor reached from elsewhere is placed from this edge but does not carry the piece on.
      if (!piece.anchors.includes(other)) queue.push(other);
    }
  }
  return oriented;
}

function orientedEdge(edge, from, to) {
  return Object.freeze({ id: edge.id, parent: from, child: to, length: edge.length, edge, reversed: edge.parent !== from });
}

/**
 * The analysis of one piece. `isFree(id)` says whether an unpinned node is otherwise
 * unconstrained (a chain interior must be).
 * @returns {{ anchors: string[], kind: 'hanging'|'anchored'|'link'|'chain'|'unsupported',
 *   problem: object|null, path?: object, oriented: object[]|null }}
 */
export function analyzePiece(piece, isFree) {
  const { anchors } = piece;
  if (anchors.length === 0) return { anchors, kind: 'hanging', problem: null, oriented: null };
  if (anchors.length === 1) return { anchors, kind: 'anchored', problem: null, oriented: orientAway(piece, anchors, new Set()) };
  if (anchors.length > 2) {
    return {
      anchors,
      kind: 'unsupported',
      problem: {
        code: 'IK_TOPOLOGY_UNSUPPORTED',
        message: `${anchors.length} fixed nodes (${anchors.join(', ')}) are joined through movable nodes by hard edges. `
          + 'IK-1 solves a chain between two fixed nodes; a junction between three or more needs a branched solver.',
        details: { anchors: anchors.slice(), nodes: piece.nodes.slice(), edgeIds: piece.edges.map((edge) => edge.id) },
      },
      oriented: null,
    };
  }
  const path = piecePath(piece, anchors[0], anchors[1]);
  if (path.edges.length === 1) return { anchors, kind: 'link', problem: null, path, oriented: null };
  const interior = path.nodes.slice(1, -1);
  const constrained = interior.filter((id) => !isFree(id));
  if (constrained.length > 0) {
    return {
      anchors,
      kind: 'unsupported',
      path,
      problem: {
        code: 'IK_NOT_AVAILABLE',
        message: `The chain ${path.nodes.join(' - ')} between two fixed nodes passes through ${constrained.join(', ')}, `
          + 'which a layout line or ring already constrains. IK-1 solves chains of unconstrained nodes only.',
        details: { anchors: anchors.slice(), chain: path.nodes.slice(), edgeIds: path.edges.map((edge) => edge.id), constrained },
      },
      oriented: null,
    };
  }
  const skip = new Set(path.edges.map((edge) => edge.id));
  return { anchors, kind: 'chain', problem: null, path, oriented: orientAway(piece, path.nodes, skip) };
}

// ---- Light analysis (Phase A5) ------------------------------------------------------------------
//
// `collectPiece` and `analyzePiece` walk a whole piece, hanging subtrees included, and build Maps over
// it. To answer "how many fixed nodes does this piece have, and what chain joins them" that is wasted
// work: a subtree with no fixed node in it cannot change the answer. The light analysis keeps, for the
// rooted forest, a count of fixed nodes in every subtree, climbs to the top of the free component and
// descends only toward fixed nodes, so its cost follows the paths between fixed nodes rather than the
// size of the piece. Whenever a problem has to be reported (three or more fixed nodes, a constrained
// chain interior) callers use the full analysis, so messages and details are unchanged.

/** The edges of a validated forest indexed by parent, child and depth, for the light analysis. */
export function buildForestIndex(edges) {
  const parentEdge = new Map();
  const childEdges = new Map();
  for (const edge of edges) {
    parentEdge.set(edge.child, edge);
    if (!childEdges.has(edge.parent)) childEdges.set(edge.parent, []);
    childEdges.get(edge.parent).push(edge);
  }
  const depth = new Map();
  const depthOf = (id) => {
    if (depth.has(id)) return depth.get(id);
    const chain = [];
    let current = id;
    while (!depth.has(current) && parentEdge.has(current)) {
      chain.push(current);
      current = parentEdge.get(current).parent;
    }
    let value = depth.has(current) ? depth.get(current) : 0;
    if (!depth.has(current)) depth.set(current, 0);
    while (chain.length > 0) {
      value += 1;
      depth.set(chain.pop(), value);
    }
    return depth.get(id);
  };
  const nodeIds = new Set();
  for (const edge of edges) {
    nodeIds.add(edge.parent);
    nodeIds.add(edge.child);
  }
  for (const id of nodeIds) depthOf(id);
  return { edges, parentEdge, childEdges, depth, nodeIds: [...nodeIds], adjacency: buildAdjacency(edges) };
}

/** A set of fixed nodes with the number of fixed nodes in every subtree of the forest. */
export class AnchorSet {
  constructor(forest) {
    this.forest = forest;
    this._members = new Set();
    this._below = new Map();
  }

  has(id) {
    return this._members.has(id);
  }

  /** Fixed nodes in the subtree of `id`, itself included. */
  count(id) {
    return this._below.get(id) ?? 0;
  }

  add(id) {
    if (this._members.has(id)) return false;
    this._members.add(id);
    for (let node = id; node !== undefined; node = this.forest.parentEdge.get(node)?.parent) {
      this._below.set(node, (this._below.get(node) ?? 0) + 1);
    }
    return true;
  }

  remove(id) {
    if (!this._members.delete(id)) return false;
    for (let node = id; node !== undefined; node = this.forest.parentEdge.get(node)?.parent) {
      this._below.set(node, this._below.get(node) - 1);
    }
    return true;
  }
}

/** The tree path between two nodes: { nodes, edges } from `from` to `to`. */
export function forestPath(forest, from, to) {
  const up = [from];
  const down = [to];
  let a = from;
  let b = to;
  let da = forest.depth.get(a);
  let db = forest.depth.get(b);
  while (da > db) {
    a = forest.parentEdge.get(a).parent;
    up.push(a);
    da -= 1;
  }
  while (db > da) {
    b = forest.parentEdge.get(b).parent;
    down.push(b);
    db -= 1;
  }
  while (a !== b) {
    a = forest.parentEdge.get(a).parent;
    b = forest.parentEdge.get(b).parent;
    up.push(a);
    down.push(b);
  }
  down.pop();
  const nodes = [...up, ...down.reverse()];
  const edges = [];
  for (let k = 0; k + 1 < nodes.length; k += 1) {
    const upper = forest.parentEdge.get(nodes[k]);
    edges.push(upper && upper.parent === nodes[k + 1] ? upper : forest.parentEdge.get(nodes[k + 1]));
  }
  return { nodes, edges };
}

/**
 * The fixed nodes bordering the piece that contains `startEdge`, each with the edge and the free node
 * through which it touches the piece: `{ anchor, neighbor, edge }`. A piece of one edge between two
 * fixed nodes has `link: true` and no free node.
 */
export function pieceBorders(startEdge, forest, anchors) {
  const parentFixed = anchors.has(startEdge.parent);
  const childFixed = anchors.has(startEdge.child);
  if (parentFixed && childFixed) {
    return { link: true, borders: [{ anchor: startEdge.parent, neighbor: startEdge.child, edge: startEdge }, { anchor: startEdge.child, neighbor: startEdge.parent, edge: startEdge }] };
  }
  const borders = [];
  let top = parentFixed ? startEdge.child : startEdge.parent;
  if (parentFixed) borders.push({ anchor: startEdge.parent, neighbor: startEdge.child, edge: startEdge });
  else {
    for (;;) {
      const above = forest.parentEdge.get(top);
      if (!above) break;
      if (anchors.has(above.parent)) {
        borders.push({ anchor: above.parent, neighbor: top, edge: above });
        break;
      }
      top = above.parent;
    }
  }
  const stack = [top];
  while (stack.length > 0) {
    const node = stack.pop();
    for (const edge of forest.childEdges.get(node) ?? []) {
      if (anchors.has(edge.child)) borders.push({ anchor: edge.child, neighbor: node, edge });
      else if (anchors.count(edge.child) > 0) stack.push(edge.child);
    }
  }
  return { link: false, borders };
}

/**
 * The analysis of the piece through `startEdge`, as `analyzePiece` would give it, whenever the piece
 * is solvable (at most two fixed nodes, a chain through free nodes); `null` otherwise, in which case
 * the caller uses the full analysis to report the problem.
 *
 * `first`, when given, is listed first among the anchors (the node being locked or dragged).
 * `oriented` holds only the edges that touch a fixed node, the only ones callers inspect.
 */
export function lightAnalysis(startEdge, forest, anchors, isFree, first = null) {
  const found = pieceBorders(startEdge, forest, anchors);
  const order = (list) => (first !== null && list.includes(first) ? [first, ...list.filter((id) => id !== first)] : list);
  if (found.link) {
    const ends = order([startEdge.parent, startEdge.child]);
    return { anchors: ends, kind: 'link', problem: null, path: { nodes: ends.slice(), edges: [startEdge] }, oriented: null, borders: found.borders };
  }
  const { borders } = found;
  if (borders.length === 0) return { anchors: [], kind: 'hanging', problem: null, oriented: null, borders };
  if (borders.length === 1) {
    const [{ anchor, neighbor, edge }] = borders;
    return {
      anchors: [anchor], kind: 'anchored', problem: null, borders,
      oriented: [orientedEdge(edge, anchor, neighbor)],
    };
  }
  if (borders.length > 2) return null;
  const ends = order(borders.map((border) => border.anchor));
  const path = forestPath(forest, ends[0], ends[1]);
  for (const id of path.nodes.slice(1, -1)) if (!isFree(id)) return null;
  return { anchors: ends, kind: 'chain', problem: null, path, oriented: [], borders };
}

/**
 * The light analyses of the pieces that meet at `nodeId` when it is fixed, one per incident edge, in
 * edge order: `{ startEdge, analysis }` with `analysis` null where only the full analysis can say
 * (see `lightAnalysis`). `anchors` is not left changed.
 */
export function lightPiecesAround(nodeId, forest, anchors, isFree) {
  const added = anchors.add(nodeId);
  try {
    return (forest.adjacency.get(nodeId) ?? []).map(({ edge }) => ({
      startEdge: edge, analysis: lightAnalysis(edge, forest, anchors, isFree, nodeId),
    }));
  } finally {
    if (added) anchors.remove(nodeId);
  }
}

/**
 * The plan for a whole graph.
 *
 * @param {object} input
 * @param {Array} input.edges validated hard edges ({ id, parent, child, length })
 * @param {Array} input.sweep the same edges sorted parents first (child depth, then node index)
 * @param {(id: string) => number} input.indexOf node index, for deterministic ordering
 * @param {(id: string) => boolean} input.isAnchor whether a node is pinned
 * @param {(id: string) => boolean} input.isFree whether a node is otherwise unconstrained
 * @param {Map} [input.adjacency] `buildAdjacency(edges)`, when the caller already has it
 * @returns {{ trivial: boolean, sweep: object[], placement: Map, chains: object[], chainOf: Map,
 *   problems: object[], signature: string }}
 *   `sweep` holds oriented edges, each placed from `parent` to `child` after every chain is solved.
 *   With no chain and no reversed edge, `sweep` is the input sweep itself (`trivial`).
 */
export function buildArticulationPlan({ edges, sweep, indexOf, isAnchor, isFree, adjacency = buildAdjacency(edges) }) {
  const assigned = new Set();
  const orientedById = new Map();
  const chains = [];
  const problems = [];
  for (const edge of sweep) {
    if (assigned.has(edge.id)) continue;
    const piece = collectPiece(edge, adjacency, isAnchor);
    for (const member of piece.edges) assigned.add(member.id);
    const analysis = analyzePiece(piece, isFree);
    if (analysis.problem) problems.push(analysis.problem);
    if (analysis.kind === 'chain') {
      const { path } = analysis;
      const lengths = path.edges.map((link) => link.length);
      const links = path.edges.map((link, k) => orientedEdge(link, path.nodes[k], path.nodes[k + 1]));
      chains.push(Object.freeze({
        id: `chain:${path.edges.map((link) => link.id).join('|')}`,
        anchors: Object.freeze([path.nodes[0], path.nodes[path.nodes.length - 1]]),
        path: Object.freeze(path.nodes.slice()),
        interior: Object.freeze(path.nodes.slice(1, -1)),
        links: Object.freeze(links),
        lengths: Object.freeze(lengths),
        reach: Object.freeze(chainReach(lengths)),
      }));
    }
    if (analysis.oriented) for (const oriented of analysis.oriented) orientedById.set(oriented.id, oriented);
  }

  const chainOf = new Map();
  for (const chain of chains) for (const id of chain.interior) chainOf.set(id, chain);
  const reversed = [...orientedById.values()].some((oriented) => oriented.reversed);
  if (chains.length === 0 && !reversed) {
    const placement = new Map(sweep.map((edge) => [edge.child, edge]));
    return { trivial: true, sweep, placement, chains, chainOf, problems, signature: '' };
  }

  // Every edge not in a chain, oriented; unanalysed pieces keep their original direction.
  const chainLinks = new Set(chains.flatMap((chain) => chain.links.map((link) => link.id)));
  const oriented = [];
  for (const edge of edges) {
    if (chainLinks.has(edge.id)) continue;
    oriented.push(orientedById.get(edge.id) ?? orientedEdge(edge, edge.parent, edge.child));
  }
  const placement = new Map(oriented.map((edge) => [edge.child, edge]));
  const depth = new Map();
  const depthOf = (id) => {
    if (depth.has(id)) return depth.get(id);
    // Iterative, to keep deep trees off the call stack.
    const stack = [];
    let current = id;
    while (!depth.has(current) && placement.has(current)) {
      stack.push(current);
      current = placement.get(current).parent;
    }
    let value = depth.get(current) ?? 0;
    if (!depth.has(current)) depth.set(current, 0);
    while (stack.length > 0) {
      value += 1;
      depth.set(stack.pop(), value);
    }
    return depth.get(id);
  };
  oriented.sort((a, b) => depthOf(a.child) - depthOf(b.child) || indexOf(a.child) - indexOf(b.child));
  const signature = [
    ...chains.map((chain) => chain.path.join('>')),
    ...oriented.filter((edge) => edge.reversed).map((edge) => `${edge.id}^`),
  ].join(';');
  return { trivial: false, sweep: oriented, placement, chains, chainOf, problems, signature };
}

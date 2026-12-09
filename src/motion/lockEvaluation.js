/**
 * Lock evaluation (Phase A2, chain-aware since Phase A4).
 *
 * Decides, for a set of persistent user locks, which can be applied to the
 * current graph and why the others cannot. It is a pure function of its input:
 * the same locks, layers, edges and positions always give the same answer, and
 * no lock is changed or removed. The engine applies the result.
 *
 * Locks are processed in creation order, and a lock is applied only when it is
 * compatible with everything already in force:
 *
 *   1. the node's layout constraints, system anchors and temporary constraints
 *      (layers that outrank any user lock): a lock that cannot coexist with
 *      them is dormant;
 *   2. the hard edges. Every node fixed so far (by the layout, an alignment, or
 *      an earlier-applied lock) together with the new lock cuts the hard-edge
 *      forest into pieces (articulationPlan.js), and every piece that meets the
 *      lock must still be solvable with every edge exact:
 *        - a single edge to another fixed node must be exactly its length;
 *        - a chain to another fixed node must be able to span the distance:
 *          max(0, 2 L_max - sum L) <= D <= sum L (inverse kinematics, IK-1);
 *        - a piece with no other fixed node hangs from the lock, and each
 *          line- or ring-constrained neighbor must be able to sit at the edge
 *          length from it;
 *        - three or more fixed nodes in one piece (IK_TOPOLOGY_UNSUPPORTED) and
 *          a chain through a constrained node (IK_NOT_AVAILABLE) are beyond IK-1.
 *
 * An earlier compatible lock therefore takes precedence over a later
 * conflicting one: the later lock is dormant with LOCK_CONFLICTS_WITH_EARLIER_LOCK.
 * A lock held back only by topology is retried after every other lock (a lock
 * applied later can split a junction into chains); what is still held back at
 * the end is dormant with IK_TOPOLOGY_UNSUPPORTED.
 *
 * Reasons carry the codes in `LOCK_REASON` and a `details` object naming the
 * sources and distances involved. Chain reasons report the requested distance,
 * the reach limits and the shortfall or excess.
 */

import { COMPATIBILITY_TOLERANCE, positionResidual } from './motionDescriptors.js';
import { findConflictingSource } from './constraintComposition.js';
import { classifyEdgeGeometry, closestEdgeApproach } from './constraintGeometry.js';
import {
  AnchorSet, analyzePiece, buildForestIndex, collectPiece, lightPiecesAround,
} from './articulationPlan.js';
import { classifyChainDistance } from './chainSolver.js';
import { LOCK_REASON } from './userLockStore.js';

function reason(code, message, details) {
  return { code, message, details: details ?? {} };
}

/**
 * @param {object} input
 * @param {Array} input.locks lock records ({ id, nodeId, position, order })
 * @param {(nodeId: string) => boolean} input.hasNode whether the node is in the current graph
 * @param {(nodeId: string) => Array} input.sourcesOf the node's layout, anchor and temporary sources, in precedence order
 * @param {(nodeId: string) => object} input.composeOf their composition (`composeConstraints` result)
 * @param {(nodeId: string) => ({x: number, y: number}|undefined)} [input.preferredOf] current position, to pick between two intersection points
 * @param {Array<{id: string, parent: string, child: string, length: number}>} input.edges hard edges
 * @param {number} [input.tolerance]
 * @param {(nodeId: string) => (string|null)} [input.layoutTypeOf] the descriptor type of a node whose only
 *   layout source is its base constraint (so composing is unnecessary), else null
 * @param {object} [input.forest] `buildForestIndex(edges)`, when the caller keeps one (it is built otherwise)
 */
export function evaluateLocks({
  locks, hasNode, sourcesOf, composeOf, preferredOf = () => undefined, edges, tolerance = COMPATIBILITY_TOLERANCE,
  layoutTypeOf = () => null, forest = null,
}) {
  const ordered = locks.slice().sort((a, b) => a.order - b.order);
  const index = forest ?? buildForestIndex(edges);
  const parentEdge = index.parentEdge;

  const accepted = new Map();
  const layoutFixed = new Map();
  const compositions = new Map();
  const compositionOf = (nodeId) => {
    if (!compositions.has(nodeId)) compositions.set(nodeId, composeOf(nodeId));
    return compositions.get(nodeId);
  };

  /** Where the layout alone (base, anchors, temporaries) pins a node, if it does. */
  const layoutPosition = (nodeId) => {
    if (!layoutFixed.has(nodeId)) {
      let fixed = null;
      // A node whose only layer is a base constraint that is not a point is not fixed: no composition needed.
      const quickType = hasNode(nodeId) ? layoutTypeOf(nodeId) : null;
      if (hasNode(nodeId) && (quickType === null || quickType === 'locked')) {
        const composition = compositionOf(nodeId);
        if (composition.ok && composition.effective.type === 'locked') {
          const layers = new Map(sourcesOf(nodeId).map((source) => [source.id, source]));
          const contributing = composition.contributors.map((id) => layers.get(id));
          const alignment = contributing.some((source) => source.layer === 'temporary' && source.kind === 'alignment');
          const temporary = contributing.some((source) => source.layer === 'temporary');
          const anchor = contributing.some((source) => source.layer === 'anchor');
          fixed = {
            x: composition.effective.x,
            y: composition.effective.y,
            source: alignment ? 'alignment' : temporary ? 'temporary' : anchor ? 'anchor' : 'base',
          };
        }
      }
      layoutFixed.set(nodeId, fixed);
    }
    return layoutFixed.get(nodeId);
  };

  const fixedPosition = (nodeId) => {
    const lock = accepted.get(nodeId);
    if (lock) return { x: lock.position.x, y: lock.position.y, source: 'lock', lock };
    return layoutPosition(nodeId);
  };
  const isFree = (nodeId) => {
    const quickType = layoutTypeOf(nodeId);
    if (quickType !== null) return quickType === 'free';
    const composition = compositionOf(nodeId);
    return composition.ok && composition.effective.type === 'free';
  };

  /** The reason a fixed neighbor makes a lock unusable, by who fixed the neighbor. */
  const neighborReason = (lock, neighbor, tooFar, messages, details) => {
    if (neighbor.source === 'lock' && neighbor.lock.order < lock.order) {
      return reason(LOCK_REASON.LOCK_CONFLICTS_WITH_EARLIER_LOCK, messages.earlier, details);
    }
    if (neighbor.source === 'alignment') return reason(LOCK_REASON.ALIGNMENT_CONFLICT, messages.alignment, details);
    return tooFar
      ? reason(LOCK_REASON.LOCK_UNREACHABLE, messages.unreachable, details)
      : reason(LOCK_REASON.LOCK_TOO_CLOSE, messages.tooClose, details);
  };

  const checkEdge = (lock, edge, neighborId, neighbor) => {
    const distance = Math.hypot(lock.position.x - neighbor.x, lock.position.y - neighbor.y);
    if (Math.abs(distance - edge.length) <= tolerance) return null;
    const details = {
      edgeId: edge.id, neighborId, distance, requiredLength: edge.length,
      neighborFixedBy: neighbor.source, ...(neighbor.lock ? { neighborLockId: neighbor.lock.id } : {}),
    };
    return neighborReason(lock, neighbor, distance > edge.length, {
      earlier: `The lock is ${distance} px from the earlier lock on "${neighborId}", but the hard edge "${edge.id}" fixes that distance at ${edge.length} px.`,
      alignment: `The active alignment fixes "${neighborId}" ${distance} px from this lock, but the hard edge "${edge.id}" requires ${edge.length} px.`,
      unreachable: `The lock is ${distance} px from "${neighborId}", beyond the ${edge.length} px the hard edge "${edge.id}" allows.`,
      tooClose: `The lock is ${distance} px from "${neighborId}", closer than the ${edge.length} px the hard edge "${edge.id}" requires.`,
    }, details);
  };

  const checkChain = (lock, analysis, neighborId, neighbor) => {
    const lengths = analysis.path.edges.map((edge) => edge.length);
    const distance = Math.hypot(lock.position.x - neighbor.x, lock.position.y - neighbor.y);
    const reach = classifyChainDistance(lengths, distance);
    if (reach.feasible) return null;
    const chain = analysis.path.nodes.slice();
    const details = {
      neighborId, chain, edgeIds: analysis.path.edges.map((edge) => edge.id), distance,
      minReach: reach.minReach, maxReach: reach.maxReach, excess: reach.excess, shortfall: reach.shortfall,
      neighborFixedBy: neighbor.source, ...(neighbor.lock ? { neighborLockId: neighbor.lock.id } : {}),
    };
    const span = `the hard-edge chain ${chain.join(' - ')} spans ${reach.minReach} to ${reach.maxReach} px`;
    return neighborReason(lock, neighbor, reach.status === 'unreachable', {
      earlier: `The lock is ${distance} px from the earlier lock on "${neighborId}", but ${span}.`,
      alignment: `The active alignment fixes "${neighborId}" ${distance} px from this lock, but ${span}.`,
      unreachable: `The lock is ${distance} px from "${neighborId}", ${reach.excess} px beyond what ${span} can reach.`,
      tooClose: `The lock is ${distance} px from "${neighborId}", ${reach.shortfall} px closer than ${span} allows.`,
    }, details);
  };

  /** A line- or ring-constrained node hanging from the lock must be able to sit at the edge length from it. */
  const checkHanging = (lock, edge, neighborId) => {
    const descriptor = compositionOf(neighborId).effective;
    const geometry = classifyEdgeGeometry(descriptor, lock.position.x, lock.position.y, edge.length, tolerance);
    if (geometry.classification !== 'inconsistent') return null;
    const approach = closestEdgeApproach(descriptor, lock.position.x, lock.position.y, edge.length);
    const distance = Math.hypot(approach.x - lock.position.x, approach.y - lock.position.y);
    const details = { edgeId: edge.id, neighborId, distance, requiredLength: edge.length, neighborConstraint: descriptor.type };
    return distance > edge.length
      ? reason(LOCK_REASON.LOCK_UNREACHABLE, `"${neighborId}" is held to its ${descriptor.type}, at least ${distance} px from the lock, beyond the ${edge.length} px the hard edge "${edge.id}" allows.`, details)
      : reason(LOCK_REASON.LOCK_TOO_CLOSE, `"${neighborId}" is held to its ${descriptor.type}, within ${distance} px of the lock, closer than the ${edge.length} px the hard edge "${edge.id}" requires.`, details);
  };

  /** { ok }, { conflict } or { topology } (only the number of fixed nodes in a piece stands in the way). */
  const attempt = (lock) => {
    const { nodeId } = lock;
    const candidate = { id: 'lock', layer: 'lock', descriptor: { type: 'locked', x: lock.position.x, y: lock.position.y } };
    const conflict = findConflictingSource(sourcesOf(nodeId), candidate, { preferred: preferredOf(nodeId), tolerance });
    if (conflict) {
      const { source, composition } = conflict;
      const details = {
        sourceId: source.id, layer: source.layer, sourceType: source.descriptor.type,
        residual: positionResidual(source.descriptor, lock.position.x, lock.position.y),
        ...(source.owner ? { owner: source.owner } : {}),
      };
      if (source.layer === 'base') {
        return { conflict: reason(
          LOCK_REASON.LOCK_OFF_BASE_GEOMETRY,
          `The lock position is not on the layout's ${source.descriptor.type} constraint, which a user lock cannot override: ${composition.failedAt.reason}`,
          details,
        ) };
      }
      if (source.layer === 'anchor') {
        return { conflict: reason(LOCK_REASON.LOCK_CONFLICTS_WITH_ANCHOR, `The lock conflicts with the system anchor "${source.id}": ${composition.failedAt.reason}`, details) };
      }
      return { conflict: reason(
        source.kind === 'alignment' ? LOCK_REASON.ALIGNMENT_CONFLICT : LOCK_REASON.TEMPORARY_CONSTRAINT_CONFLICT,
        `The lock conflicts with the temporary ${source.kind ?? 'operation'} constraint held by "${source.owner}": ${composition.failedAt.reason}`,
        details,
      ) };
    }

    const anchors = anchorsNow();
    const pieces = lightPiecesAround(nodeId, index, anchors, isFree);
    // The piece through the node's own parent edge first, then those through its child edges.
    const ownParent = parentEdge.get(nodeId);
    pieces.sort((p, q) => Number(q.startEdge === ownParent) - Number(p.startEdge === ownParent));
    let topology = null;
    for (const { startEdge, analysis: light } of pieces) {
      let analysis = light;
      if (analysis === null) {
        // Only the full analysis can say what is wrong, with its anchors, nodes and edges.
        const piece = collectPiece(startEdge, index.adjacency, (id) => id === nodeId || anchors.has(id));
        piece.anchors = [nodeId, ...piece.anchors.filter((id) => id !== nodeId)];
        analysis = analyzePiece(piece, isFree);
      }
      if (analysis.problem) {
        if (analysis.problem.code === 'IK_TOPOLOGY_UNSUPPORTED') {
          topology ??= reason(
            LOCK_REASON.IK_TOPOLOGY_UNSUPPORTED,
            `With this lock, ${analysis.problem.message}`,
            { requires: 'inverse-kinematics', ...analysis.problem.details },
          );
          continue;
        }
        return { conflict: reason(
          LOCK_REASON.IK_NOT_AVAILABLE,
          `With this lock, ${analysis.problem.message}`,
          { requires: 'inverse-kinematics', ...analysis.problem.details },
        ) };
      }
      if (analysis.kind === 'link' || analysis.kind === 'chain') {
        const neighborId = analysis.anchors.find((id) => id !== nodeId);
        const neighbor = fixedPosition(neighborId);
        const failure = analysis.kind === 'link'
          ? checkEdge(lock, analysis.path.edges[0], neighborId, neighbor)
          : checkChain(lock, analysis, neighborId, neighbor);
        if (failure) return { conflict: failure };
      }
      for (const oriented of analysis.oriented ?? []) {
        if (oriented.parent !== nodeId || analysis.anchors.includes(oriented.child)) continue;
        const failure = checkHanging(lock, oriented.edge, oriented.child);
        if (failure) return { conflict: failure };
      }
    }
    return topology ? { topology } : { ok: true };
  };

  const results = new Map();
  const dormant = (lock, why) => results.set(lock.id, { lockId: lock.id, nodeId: lock.nodeId, order: lock.order, status: 'dormant', reason: why });
  let anchorSet = null;
  /** Every node fixed so far: by the layout, an alignment or an applied lock. Built on first use. */
  const anchorsNow = () => {
    if (anchorSet === null) {
      anchorSet = new AnchorSet(index);
      for (const id of index.nodeIds) if (hasNode(id) && fixedPosition(id) !== null) anchorSet.add(id);
    }
    return anchorSet;
  };
  const active = (lock) => {
    accepted.set(lock.nodeId, lock);
    if (anchorSet !== null) anchorSet.add(lock.nodeId);
    results.set(lock.id, { lockId: lock.id, nodeId: lock.nodeId, order: lock.order, status: 'active', reason: null });
  };

  let pending = [];
  for (const lock of ordered) {
    if (!hasNode(lock.nodeId)) {
      dormant(lock, reason(LOCK_REASON.NODE_NOT_IN_GRAPH, 'The node is not in the current graph; the lock is kept and applies when it returns.', { nodeId: lock.nodeId }));
      continue;
    }
    const outcome = attempt(lock);
    if (outcome.ok) active(lock);
    else if (outcome.conflict) dormant(lock, outcome.conflict);
    else pending.push({ lock, topology: outcome.topology });
  }

  // A lock applied later can split a junction into chains; retry until nothing changes.
  let progressed = pending.length > 0;
  while (progressed) {
    progressed = false;
    const stillPending = [];
    for (const entry of pending) {
      const outcome = attempt(entry.lock);
      if (outcome.ok) {
        active(entry.lock);
        progressed = true;
      } else if (outcome.conflict) {
        dormant(entry.lock, outcome.conflict);
        progressed = true;
      } else {
        stillPending.push({ lock: entry.lock, topology: outcome.topology });
      }
    }
    pending = stillPending;
  }
  for (const { lock, topology } of pending) dormant(lock, topology);

  return {
    results: ordered.map((lock) => results.get(lock.id)),
    accepted,
  };
}

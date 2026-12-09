/**
 * Experimental Phase 0 constrained-motion engine.
 *
 * A small custom integrator that owns positions, velocities and hard geometric
 * constraints, and calls injected soft forces (for example D3's
 * `forceManyBody` and `forceCollide`) directly instead of running a D3
 * `forceSimulation`. It has no DOM dependency and is not connected to either
 * production visualization.
 *
 * One tick performs, in this order:
 *   1. alpha += (alphaTarget - alpha) * alphaDecay
 *   2. for each force, in the configured order: force(alpha), then remove every
 *      forbidden velocity component so the next force sees permitted motion only
 *   3. velocity *= 1 - velocityDecay
 *   4. advance each node along its generalized coordinate
 *   5. project each position onto its constraint
 *   6. project each velocity at the resulting position
 *   7. measure constraint residuals and the net velocity the forces added
 *
 * Phase 1 adds hard parent-child edges, `distance(parent, child) = length`, on
 * a forest. Edges are processed in a fixed root-to-leaf order. A free child is
 * articulated: it keeps its angle about the parent and follows the parent
 * kinematically. A child with its own line, ring or lock is placed at an
 * intersection with the parent's circle. Without edges, every step is
 * identical to Phase 0.
 *
 * Phase A1 makes the engine operate on caller-owned node objects (no copies),
 * lets the graph change while it runs (`setGraph`), and adds run control
 * (`reheat`, `stop`, `resume`), tick/settled notifications and a manual or
 * driver-supplied tick loop. Browser scheduling lives in `animationDriver.js`;
 * this module never touches a DOM or a timer.
 *
 * Phase A2 composes every node's constraints by geometric intersection (base, system
 * anchors, temporary constraints, then a persistent user lock that may be dormant). There
 * is one composition rule and no mode option; see `composedLayers.js` and `lockEvaluation.js`.
 *
 * Phase A3 adds interactive dragging (`beginInteraction`, `moveInteraction`, `endInteraction`) as a
 * temporary constraint inside that ownership model, with reach clamping and explicit reports, and
 * `preferDirection` for choosing between several valid positions (`solutionSelection.js`). A drag that
 * would need inverse kinematics is reported as unsupported, never carried out by breaking an edge.
 */

import { ConstraintConflictError } from './constraintLayers.js';
import { ComposedNodeLayers } from './composedLayers.js';
import { composeConstraints } from './constraintComposition.js';
import { evaluateLocks } from './lockEvaluation.js';
import { UserLockStore } from './userLockStore.js';
import { DirectionError, selectSolution, validateDirection } from './solutionSelection.js';
import { classifyEdgeGeometry, closestEdgeApproach, intersectCircles, intersectLineCircle, sortSolutions } from './constraintGeometry.js';
import {
  classifyChainDistance, createChainScratch, edgeTolerance, solveChain, solveLinkSystem,
} from './chainSolver.js';
import {
  AnchorSet, analyzePiece, buildArticulationPlan, buildForestIndex, collectPiece, forestPath, lightPiecesAround, pieceBorders,
} from './articulationPlan.js';
import {
  COMPATIBILITY_TOLERANCE,
  degreesOfFreedom,
  generalizedState,
  isLineLike,
  lineGeometry,
  positionResidual,
  projectPosition,
  projectRingVelocityInPlace,
  projectVelocity,
  stepAlongConstraint,
  stepRingInPlace,
  validateMotionDescriptor,
  velocityResidual,
} from './motionDescriptors.js';
import { createSeededRandom } from './seededRandom.js';

const D3_ALPHA_MIN = 0.001;

/** Values used for options that are omitted. Supplied values are never replaced. */
export const DEFAULT_ENGINE_OPTIONS = Object.freeze({
  seed: 1,
  alpha: 1,
  alphaMin: D3_ALPHA_MIN,
  alphaDecay: 1 - Math.pow(D3_ALPHA_MIN, 1 / 300),
  alphaTarget: 0,
  velocityDecay: 0.4,
  positionTolerance: 0.01,
  velocityTolerance: 0.01,
  settleDistance: 0.01,
  // Ticks a running engine may spend after reheat() or resume() before it stops
  // itself because it has not settled (for example an infeasible packing).
  runTickLimit: 5000,
  // 'copy' (the Phase 0/1 contract): the engine keeps its own node objects, so the supplied
  // ones are never written. 'caller': the supplied objects ARE the engine's nodes; x, y, vx, vy
  // and index are written onto them in place and they keep their identity across setGraph().
  nodeOwnership: 'copy',
  // The lock store to use for persistent user locks. Omitted, the engine makes its own.
  lockStore: null,
  // When setGraph() adds nodes, lock the nodes that already existed.
  lockExistingOnExpansion: false,
  // A direction `{ x, y }` that decides between several valid positions of an intersection (a node's
  // layers, or a hard edge): the solution furthest along it wins. Null keeps continuity (nearest the
  // current position). Individual nodes can override it with setDirectionPreference().
  preferDirection: null,
});
const NODE_OWNERSHIPS = new Set(['copy', 'caller']);

// A requested interaction position closer than this, in px, to the one used counts as met.
const CLAMP_TOLERANCE = 1e-9;
// An edge a drag would leave longer or shorter than this, in px, counts as broken. Edge classification
// accepts a line within 1e-6 px of tangent as touching; a drag must not stop there, so it asks for more.
const EDGE_EXACTNESS = 1e-9;
// The path from a drag's current position to its target is scanned in this many steps, and the first
// step that breaks a hard edge is refined by this many bisections.
const PATH_STEPS = 32;
const PATH_BISECTIONS = 40;

const UNIT_INTERVAL_OPTIONS = ['alpha', 'alphaMin', 'alphaDecay', 'alphaTarget', 'velocityDecay'];
const POSITIVE_OPTIONS = ['positionTolerance', 'velocityTolerance', 'settleDistance'];
// D3 pins a node with fx/fy after every force has run. Here a pin is a constraint, so a pin
// field on a caller-owned node would be a second, competing source of positional truth.
const PIN_FIELDS = ['fx', 'fy'];
const ENGINE_EVENTS = new Set(['tick', 'settled', 'start', 'stop', 'graph', 'locks', 'interaction']);
const EDGE_FIELDS = new Set(['id', 'parent', 'child', 'length']);

// Same phyllotaxis placement D3 uses for nodes without coordinates.
const INITIAL_RADIUS = 10;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export class MotionEngineError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MotionEngineError';
    this.code = code;
  }
}

function invalidConfiguration(message) {
  return new MotionEngineError('INVALID_ENGINE_CONFIGURATION', message);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function sameDescriptor(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

/** Unit direction of motion permitted by a one-degree-of-freedom descriptor at (x, y). */
function permittedDirection(descriptor, x, y) {
  if (isLineLike(descriptor)) {
    const { ux, uy } = lineGeometry(descriptor);
    return [ux, uy];
  }
  if (descriptor.type === 'ring') {
    const dx = x - descriptor.cx;
    const dy = y - descriptor.cy;
    const distance = Math.hypot(dx, dy);
    return [-dy / distance, dx / distance];
  }
  throw new MotionEngineError('UNSUPPORTED_DESCRIPTOR', `"${descriptor.type}" does not have one permitted direction.`);
}

function resolveOptions(options) {
  for (const name of Object.keys(options)) {
    if (!Object.hasOwn(DEFAULT_ENGINE_OPTIONS, name)) {
      throw invalidConfiguration(`Unknown engine option "${name}".`);
    }
  }
  const resolved = {};
  for (const [name, fallback] of Object.entries(DEFAULT_ENGINE_OPTIONS)) {
    resolved[name] = options[name] === undefined ? fallback : options[name];
  }
  for (const name of UNIT_INTERVAL_OPTIONS) {
    if (!isFiniteNumber(resolved[name]) || resolved[name] < 0 || resolved[name] > 1) {
      throw invalidConfiguration(`Option "${name}" must be a number in [0, 1]; received ${String(resolved[name])}.`);
    }
  }
  for (const name of POSITIVE_OPTIONS) {
    if (!isFiniteNumber(resolved[name]) || resolved[name] <= 0) {
      throw invalidConfiguration(`Option "${name}" must be a positive number; received ${String(resolved[name])}.`);
    }
  }
  if (resolved.lockStore !== null && !(resolved.lockStore instanceof UserLockStore)) {
    throw invalidConfiguration('Option "lockStore" must be a UserLockStore.');
  }
  if (resolved.preferDirection !== null) {
    try {
      validateDirection(resolved.preferDirection);
    } catch (error) {
      if (error instanceof DirectionError) throw invalidConfiguration(`Option "preferDirection": ${error.message}`);
      throw error;
    }
  }
  if (typeof resolved.lockExistingOnExpansion !== 'boolean') {
    throw invalidConfiguration('Option "lockExistingOnExpansion" must be a boolean.');
  }
  if (!NODE_OWNERSHIPS.has(resolved.nodeOwnership)) {
    throw invalidConfiguration(`Option "nodeOwnership" must be "copy" or "caller"; received ${String(resolved.nodeOwnership)}.`);
  }
  if (!(Number.isInteger(resolved.runTickLimit) && resolved.runTickLimit >= 1) && resolved.runTickLimit !== Infinity) {
    throw invalidConfiguration(`Option "runTickLimit" must be a positive integer or Infinity; received ${String(resolved.runTickLimit)}.`);
  }
  return resolved;
}

function validateForces(forces) {
  if (!Array.isArray(forces)) {
    throw invalidConfiguration('Forces must be an array of { name, force } entries so their order is explicit.');
  }
  const names = new Set();
  return forces.map((entry, position) => {
    if (entry === null || typeof entry !== 'object') {
      throw invalidConfiguration(`Force entry ${position} must be an object with "name" and "force".`);
    }
    if (typeof entry.name !== 'string' || entry.name.length === 0) {
      throw invalidConfiguration(`Force entry ${position} requires a non-empty name.`);
    }
    if (names.has(entry.name)) {
      throw invalidConfiguration(`Force name "${entry.name}" is used more than once.`);
    }
    if (typeof entry.force !== 'function') {
      throw invalidConfiguration(`Force "${entry.name}" must be a function called with the current alpha.`);
    }
    names.add(entry.name);
    if (entry.graphChanged !== undefined && typeof entry.graphChanged !== 'function') {
      throw invalidConfiguration(`Force "${entry.name}" has a graphChanged that is not a function.`);
    }
    return Object.freeze({ name: entry.name, force: entry.force, graphChanged: entry.graphChanged });
  });
}

/**
 * Checks a caller-owned node. Fields the engine does not use are left alone, because
 * production nodes carry application data. `constraint` is read only when a node is
 * admitted; afterwards the engine's constraint layers are the single source of truth.
 */
function validateNodeInput(node, position, { constraintRequired = true } = {}) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw invalidConfiguration(`Node ${position} must be an object.`);
  }
  if (typeof node.id !== 'string' || node.id.length === 0) {
    throw invalidConfiguration(`Node ${position} requires a non-empty string id.`);
  }
  for (const field of PIN_FIELDS) {
    if (node[field] !== undefined && node[field] !== null) {
      throw invalidConfiguration(
        `Node "${node.id}" sets "${field}", which would pin it outside the constraint system; use a locked or axis constraint.`,
      );
    }
  }
  const unplaced = node.x === undefined && node.y === undefined;
  if (!unplaced && !(isFiniteNumber(node.x) && isFiniteNumber(node.y))) {
    throw invalidConfiguration(
      `Node "${node.id}" needs finite x and y, or neither; received (${String(node.x)}, ${String(node.y)}).`,
    );
  }
  for (const field of ['vx', 'vy']) {
    if (node[field] !== undefined && !isFiniteNumber(node[field])) {
      throw invalidConfiguration(`Node "${node.id}" has a non-finite ${field}: ${String(node[field])}.`);
    }
  }
  if (node.radius !== undefined && !(isFiniteNumber(node.radius) && node.radius > 0)) {
    throw invalidConfiguration(`Node "${node.id}" has an invalid radius: ${String(node.radius)}.`);
  }
  if (constraintRequired && node.constraint === undefined) {
    throw invalidConfiguration(`Node "${node.id}" has no constraint; use { type: 'free' } for unconstrained motion.`);
  }
  return unplaced;
}

/**
 * Validates hard parent-child edges. They must form a forest: each node has at
 * most one parent edge and no chain of parents returns to its start.
 */
function validateEdges(edges, nodeIndexById) {
  if (!Array.isArray(edges)) {
    throw invalidConfiguration('Edges must be an array of { id, parent, child, length } entries.');
  }
  const ids = new Set();
  const parentOf = new Map();
  const validated = edges.map((edge, position) => {
    if (edge === null || typeof edge !== 'object' || Array.isArray(edge)) {
      throw invalidConfiguration(`Edge ${position} must be an object.`);
    }
    for (const field of Object.keys(edge)) {
      if (!EDGE_FIELDS.has(field)) throw invalidConfiguration(`Edge ${position} has the unsupported field "${field}".`);
    }
    if (typeof edge.id !== 'string' || edge.id.length === 0) {
      throw invalidConfiguration(`Edge ${position} requires a non-empty string id.`);
    }
    if (ids.has(edge.id)) throw invalidConfiguration(`Edge id "${edge.id}" is used more than once.`);
    ids.add(edge.id);
    for (const end of ['parent', 'child']) {
      if (!nodeIndexById.has(edge[end])) {
        throw invalidConfiguration(`Edge "${edge.id}" refers to an unknown ${end} node ${JSON.stringify(edge[end])}.`);
      }
    }
    if (edge.parent === edge.child) throw invalidConfiguration(`Edge "${edge.id}" connects a node to itself.`);
    if (!(isFiniteNumber(edge.length) && edge.length > 0)) {
      throw invalidConfiguration(`Edge "${edge.id}" needs a finite length greater than zero; received ${String(edge.length)}.`);
    }
    if (parentOf.has(edge.child)) {
      throw invalidConfiguration(
        `Node "${edge.child}" would have two hard parent edges ("${parentOf.get(edge.child).id}" and "${edge.id}"); `
        + 'hard edges must form a tree. Use a soft force for additional connections.',
      );
    }
    const frozen = Object.freeze({ id: edge.id, parent: edge.parent, child: edge.child, length: edge.length });
    parentOf.set(edge.child, frozen);
    return frozen;
  });

  // Depth of every node by climbing its parents, without recursion. The first node met twice on one
  // climb is on a cycle.
  const depth = new Map();
  for (const edge of validated) {
    const climbed = [];
    const onClimb = new Set();
    let current = edge.child;
    while (!depth.has(current)) {
      if (onClimb.has(current)) {
        throw invalidConfiguration(`Hard edges form a cycle through node "${current}"; cyclic rigid constraints are not supported.`);
      }
      onClimb.add(current);
      climbed.push(current);
      const above = parentOf.get(current);
      if (!above) {
        depth.set(current, 0);
        climbed.pop();
        break;
      }
      current = above.parent;
    }
    let value = depth.get(current);
    while (climbed.length > 0) {
      value += 1;
      depth.set(climbed.pop(), value);
    }
  }

  // Parents always precede their children; ties follow node order. The pair (depth, node order) is
  // unique for every edge, so the order does not depend on the sort algorithm.
  const keyed = validated.map((edge) => ({ edge, depth: depth.get(edge.child), index: nodeIndexById.get(edge.child) }));
  keyed.sort((a, b) => (a.depth - b.depth) || (a.index - b.index));
  const sweep = keyed.map(({ edge }) => edge);
  return { edges: validated, sweep, parentOf };
}

export class ConstrainedMotionEngine {
  constructor({ nodes, forces = [], edges = [], ...options } = {}) {
    if (!Array.isArray(nodes) || nodes.length === 0) {
      throw invalidConfiguration('The engine requires a non-empty array of nodes.');
    }
    const resolved = resolveOptions(options);
    this._random = createSeededRandom(resolved.seed);
    this._alpha = resolved.alpha;
    this._alphaMin = resolved.alphaMin;
    this._alphaDecay = resolved.alphaDecay;
    this._alphaTarget = resolved.alphaTarget;
    this._damping = 1 - resolved.velocityDecay;
    this._positionTolerance = resolved.positionTolerance;
    this._velocityTolerance = resolved.velocityTolerance;
    this._settleDistance = resolved.settleDistance;
    this._runTickLimit = resolved.runTickLimit;
    this._ownership = resolved.nodeOwnership;
    this._lockStore = null;
    this._unsubscribeLockStore = null;
    this._suspendLockEvaluation = 0;
    this._lockEvaluationPending = false;
    this._lockExistingOnExpansion = resolved.lockExistingOnExpansion;
    this._defaultDirection = resolved.preferDirection === null ? null : validateDirection(resolved.preferDirection);
    this._directionPrefs = new Map();
    this._interactions = new Map();
    this._checkingInteractions = false;
    this._tickCount = 0;
    this._degenerateProjections = [];
    this._running = false;
    this._runTicks = 0;
    this._settledReported = false;
    this._listeners = new Map([...ENGINE_EVENTS].map((name) => [name, new Set()]));

    this._forces = validateForces(forces);
    // Unknown until a tick has measured it, unless there is no force at all.
    this._lastForceImpulse = this._forces.length === 0 ? 0 : Infinity;
    this._simNodes = [];
    this._records = new Map();
    nodes.forEach((node, index) => this._addNode(node, index));
    this._rebuildRecordList();
    // Phyllotaxis slot for the next node admitted by setGraph(); never reused.
    this._admitted = nodes.length;

    const nodeIndexById = new Map(this._simNodes.map((node) => [node.id, node.index]));
    const { edges: validatedEdges, sweep, parentOf } = validateEdges(edges, nodeIndexById);
    this._edges = validatedEdges;
    this._sweep = sweep;
    this._parentEdgeByChild = parentOf;
    this._edgeStates = new Map();
    this._edgeConflictEvents = [];
    this._plan = null;
    this._planKey = null;
    this._chainStates = new Map();
    this._ikStatistics = { solves: 0, iterations: 0, maxIterations: 0, steps: 0, maxResidual: 0, failures: 0, rigid: 0 };
    this._assertPlanRules((id) => this._records.get(id).layers, null, this._edges);
    this._refreshPlan();

    // Constraints hold before any force is evaluated.
    for (const record of this._records.values()) this._applyEffectiveDescriptor(record);
    this._projectEdges();
    this._attachLockStoreInternal(resolved.lockStore ?? new UserLockStore({ viewType: 'engine', datasetId: 'default' }));
    for (const { force } of this._forces) {
      if (typeof force.initialize === 'function') force.initialize(this._simNodes, this._random);
    }
    this._lastResiduals = this.measureResiduals();
  }

  get alpha() {
    return this._alpha;
  }

  get tickCount() {
    return this._tickCount;
  }

  /** Force names in the order they are evaluated on every tick. */
  get forceOrder() {
    return this._forces.map(({ name }) => name);
  }

  get nodeIds() {
    return this._simNodes.map((node) => node.id);
  }

  /** The caller-owned object for a node id: the engine's only copy of that node's state. */
  getNode(nodeId) {
    return this._record(nodeId).node;
  }

  /** The caller-owned node objects in index order. */
  get nodes() {
    return this._simNodes.slice();
  }

  get running() {
    return this._running;
  }

  /** Residuals measured at the end of the latest tick or constraint change. */
  get lastResiduals() {
    return this._lastResiduals;
  }

  /**
   * Largest net permitted velocity, in px per tick, that all forces together
   * added to any node during the latest tick. Infinity when not yet measured.
   */
  get lastForceImpulse() {
    return this._lastForceImpulse;
  }

  /** Nodes that sat on a ring center and were placed at a deterministic fallback angle. */
  get degenerateProjections() {
    return this._degenerateProjections.slice();
  }

  tick(iterations = 1) {
    if (!Number.isInteger(iterations) || iterations < 1) {
      throw new RangeError(`tick() requires a positive integer iteration count; received ${String(iterations)}.`);
    }
    const count = this._simNodes.length;
    if (!this._tickBuffers) {
      this._tickBuffers = {
        vx: new Float64Array(count), vy: new Float64Array(count),
        px: new Float64Array(count), py: new Float64Array(count),
        pvx: new Float64Array(count), pvy: new Float64Array(count),
      };
    }
    const buffers = this._tickBuffers;
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      this._alpha += (this._alphaTarget - this._alpha) * this._alphaDecay;

      for (const node of this._simNodes) {
        buffers.vx[node.index] = node.vx;
        buffers.vy[node.index] = node.vy;
      }
      for (const { name, force } of this._forces) {
        force(this._alpha);
        this._projectVelocitiesAfterForce(name);
      }
      let impulse = 0;
      for (const node of this._simNodes) {
        impulse = Math.max(impulse, Math.hypot(node.vx - buffers.vx[node.index], node.vy - buffers.vy[node.index]));
      }
      this._lastForceImpulse = impulse;

      const hasEdges = this._edges.length > 0;
      if (hasEdges) {
        for (const node of this._simNodes) {
          buffers.px[node.index] = node.x;
          buffers.py[node.index] = node.y;
          buffers.pvx[node.index] = node.vx * this._damping;
          buffers.pvy[node.index] = node.vy * this._damping;
        }
      }
      const plan = this._plan;
      const order = this._integrationOrder;
      const sourceCount = this._sourceCount;
      const damping = this._damping;
      const recordList = this._recordList;
      for (let position = 0; position < order.length; position += 1) {
        // Chains are solved once their anchors and free interior have stepped, before anything hangs from them.
        if (position === sourceCount && plan.chains.length > 0) this._projectChains(true);
        const node = order[position];
        if (position >= sourceCount) {
          this._stepEdgeChild(plan.sweep[position - sourceCount], position - sourceCount, buffers);
          continue;
        }
        const descriptor = recordList[node.index].layers.effective;
        const dvx = node.vx * damping;
        const dvy = node.vy * damping;
        // The four cheapest descriptor types are stepped in place; the results equal
        // stepAlongConstraint followed by projection, without allocating two objects per node.
        switch (descriptor.type) {
          case 'free':
            node.x += dvx;
            node.y += dvy;
            node.vx = dvx;
            node.vy = dvy;
            continue;
          case 'axisX':
            node.x = descriptor.x;
            node.y += dvy;
            node.vx = 0;
            node.vy = dvy;
            continue;
          case 'axisY':
            node.x += dvx;
            node.y = descriptor.y;
            node.vx = dvx;
            node.vy = 0;
            continue;
          case 'locked':
            node.x = descriptor.x;
            node.y = descriptor.y;
            node.vx = 0;
            node.vy = 0;
            continue;
          case 'ring':
            if (stepRingInPlace(descriptor, node, dvx, dvy, node.index * GOLDEN_ANGLE)) {
              this._degenerateProjections.push({ nodeId: node.id, tick: this._tickCount });
            }
            continue;
          default: {
            const stepped = stepAlongConstraint(descriptor, node.x, node.y, dvx, dvy);
            this._assignProjectedState(node, descriptor, stepped.x, stepped.y, stepped.vx, stepped.vy);
          }
        }
      }
      if (plan.chains.length > 0) {
        if (this._sourceCount === order.length) this._projectChains(true);
        // The step moved the chains to new positions; their velocities are projected onto the new tangent space.
        this._solveEdgeVelocities();
      }

      this._tickCount += 1;
      this._lastResiduals = this.measureResiduals();
      this._afterTick();
    }
    return this;
  }

  /**
   * Notifications, auto-stop and the settled edge for one finished tick. Everything
   * the tick changes has been committed first, so a listener sees a consistent engine.
   */
  _afterTick() {
    let settledNow = false;
    if (this.isCooled()) {
      settledNow = this.isSettled();
    }
    const newlySettled = settledNow && !this._settledReported;
    this._settledReported = settledNow;
    if (this._running) this._runTicks += 1;
    this._emit('tick', { tickCount: this._tickCount, alpha: this._alpha, settled: settledNow });
    if (newlySettled) this._emit('settled', { tickCount: this._tickCount, alpha: this._alpha });
    if (this._running) {
      if (settledNow) this._halt('settled');
      else if (this._runTicks >= this._runTickLimit) this._halt('tick-limit');
    }
  }

  /**
   * Subscribes to 'tick', 'settled' (once each time the engine becomes settled),
   * 'start', 'stop' ({ reason }) or 'graph' (the setGraph report). Returns the
   * function that unsubscribes. Listeners run synchronously; one that throws
   * propagates to the caller of tick()/setGraph() after state is committed.
   */
  on(event, listener) {
    if (!ENGINE_EVENTS.has(event)) {
      throw new RangeError(`Unknown engine event "${String(event)}"; expected one of ${[...ENGINE_EVENTS].join(', ')}.`);
    }
    if (typeof listener !== 'function') throw new TypeError('An engine listener must be a function.');
    this._listeners.get(event).add(listener);
    return () => this._listeners.get(event).delete(listener);
  }

  _emit(event, payload) {
    const listeners = this._listeners.get(event);
    if (listeners.size === 0) return;
    for (const listener of [...listeners]) listener(payload);
  }

  /**
   * Sets alpha (default 1) and starts the run, like D3's `alpha(a).restart()`.
   * Forces are treated as unmeasured until the next tick.
   */
  reheat(alpha = 1) {
    if (!isFiniteNumber(alpha) || alpha < 0 || alpha > 1) {
      throw new RangeError(`reheat() requires an alpha in [0, 1]; received ${String(alpha)}.`);
    }
    this._alpha = alpha;
    this._settledReported = false;
    if (this._forces.length > 0) this._lastForceImpulse = Infinity;
    this._begin();
    return this;
  }

  /** Starts the run without changing alpha. */
  resume() {
    this._begin();
    return this;
  }

  /** Stops the run. Manual tick() calls still work; no state is discarded. */
  stop() {
    if (this._running) this._halt('requested');
    return this;
  }

  _begin() {
    this._runTicks = 0;
    if (this._running) return;
    this._running = true;
    this._emit('start', { tickCount: this._tickCount, alpha: this._alpha });
  }

  _halt(reason) {
    this._running = false;
    this._emit('stop', { reason, tickCount: this._tickCount, alpha: this._alpha });
  }

  /** Ticks until `isSettled()` or until `maxTicks` further ticks have run. */
  runUntilSettled(maxTicks) {
    if (!Number.isInteger(maxTicks) || maxTicks < 1) {
      throw new RangeError(`runUntilSettled() requires a positive integer tick limit; received ${String(maxTicks)}.`);
    }
    let ticks = 0;
    while (ticks < maxTicks && !this.isSettled()) {
      this.tick();
      ticks += 1;
    }
    return { ticks, settled: this.isSettled(), alpha: this._alpha };
  }

  isCooled() {
    return this._alpha < this._alphaMin;
  }

  /**
   * Estimated upper bound, in px, on how much further any node will travel if
   * nothing external changes.
   *
   * Speeds evolve as s' = d (s + a), with damping d = 1 - velocityDecay. The
   * latest force impulse a is assumed to shrink with alpha, i.e. by
   * q = 1 - alphaDecay per tick, so the remaining travel sums to
   * d / (1 - d) * (maxSpeed + a q / (1 - q)).
   *
   * This is exact for the damping tail and for forces proportional to alpha,
   * such as `forceManyBody`. It is an estimate, not a guarantee, for forces that
   * ignore alpha, such as `forceCollide`: while such a force still adds
   * velocity, the impulse stays large and the bound stays large with it. When
   * alpha cannot decay to zero, any remaining impulse makes the bound infinite.
   */
  predictedRemainingTravel() {
    const speedTerm = this.maxSpeed();
    let impulseTerm = 0;
    if (this._lastForceImpulse > 0) {
      const decaysToZero = this._alphaTarget === 0 && this._alphaDecay > 0;
      impulseTerm = decaysToZero
        ? this._lastForceImpulse * (1 - this._alphaDecay) / this._alphaDecay
        : Infinity;
    }
    if (this._damping === 0) return 0;
    if (this._damping === 1) return speedTerm + impulseTerm > 0 ? Infinity : 0;
    return this._damping / (1 - this._damping) * (speedTerm + impulseTerm);
  }

  /**
   * Cooled, within both residual tolerances, and not expected to move any node
   * further than `settleDistance` (by default the 0.01 px position tolerance).
   */
  isSettled() {
    return this.isCooled()
      && this._lastResiduals.withinTolerance
      && this.predictedRemainingTravel() <= this._settleDistance;
  }

  maxSpeed() {
    let maximum = 0;
    for (const node of this._simNodes) maximum = Math.max(maximum, Math.hypot(node.vx, node.vy));
    return maximum;
  }

  getEffectiveDescriptor(nodeId) {
    return this._record(nodeId).layers.effective;
  }

  getNodeState(nodeId) {
    const { node, layers } = this._record(nodeId);
    const descriptor = layers.effective;
    const parentEdge = this._parentEdgeByChild.get(nodeId);
    return {
      id: node.id,
      index: node.index,
      x: node.x,
      y: node.y,
      vx: node.vx,
      vy: node.vy,
      radius: node.radius,
      descriptor,
      generalized: generalizedState(descriptor, node.x, node.y, node.vx, node.vy),
      layers: {
        base: layers.base,
        user: layers.user,
        temporaries: layers.temporaries,
        anchors: layers.anchors,
      },
      lock: this._lockStore?.getLock(nodeId) ?? null,
      parentEdge: parentEdge ? { ...parentEdge, ...this._edgeStates.get(parentEdge.id) } : null,
      freedom: this.describeFreedom(nodeId),
    };
  }

  /**
   * The motion still available to a node. Freedom is read from the actual
   * geometric combination, not from subtracting constraint counts.
   */
  describeFreedom(nodeId) {
    const { layers } = this._record(nodeId);
    const descriptor = layers.effective;
    const chain = this._plan.chainOf.get(nodeId);
    if (chain) {
      const state = this._chainStates.get(chain.id);
      const rigid = state?.rigid ?? true;
      return {
        nodeId,
        degreesOfFreedom: rigid ? 0 : 1,
        kind: 'chain',
        chainId: chain.id,
        anchors: chain.anchors.slice(),
        chainDegreesOfFreedom: rigid ? 0 : chain.interior.length - 1,
        rigid,
        ...(state?.rigidReason ? { rigidReason: state.rigidReason } : {}),
      };
    }
    const edge = this._plan.placement.get(nodeId);
    if (!edge) {
      return { nodeId, degreesOfFreedom: degreesOfFreedom(descriptor), kind: descriptor.type };
    }
    const reversed = edge.reversed ? { reversed: true } : {};
    const state = this._edgeStates.get(edge.id);
    if (state.classification === 'articulated') {
      return { nodeId, degreesOfFreedom: 1, kind: 'articulated', parent: edge.parent, edgeId: edge.id, ...reversed };
    }
    if (state.classification === 'redundant' && descriptor.type === 'ring') {
      return { nodeId, degreesOfFreedom: 1, kind: 'ring', parent: edge.parent, edgeId: edge.id, edgeRedundant: true, ...reversed };
    }
    return {
      nodeId,
      degreesOfFreedom: 0,
      kind: 'edge-determined',
      parent: edge.parent,
      edgeId: edge.id,
      classification: state.classification,
      solutionCount: state.solutionCount,
      ...reversed,
    };
  }

  /**
   * How the hard edges currently articulate (Phase A4): every inverse-kinematics chain with its
   * anchors, reach, current anchor distance and the latest solve, every edge that is placed against
   * its original parent-to-child direction, any piece the engine cannot solve, and running solver
   * statistics.
   */
  articulationReport() {
    const chains = this._plan.chains.map((chain) => {
      const [a, b] = chain.anchors.map((id) => this._records.get(id).node);
      const distance = Math.hypot(b.x - a.x, b.y - a.y);
      const state = this._chainStates.get(chain.id) ?? null;
      return {
        id: chain.id,
        anchors: chain.anchors.slice(),
        path: chain.path.slice(),
        interior: chain.interior.slice(),
        edgeIds: chain.links.map((link) => link.id),
        lengths: chain.lengths.slice(),
        distance,
        reach: classifyChainDistance(chain.lengths, distance),
        rigid: state?.rigid ?? null,
        rigidReason: state?.rigidReason ?? null,
        lastSolve: state?.lastSolve ?? null,
      };
    });
    return {
      chains,
      reversedEdges: this._plan.sweep.filter((edge) => edge.reversed).map((edge) => ({ edgeId: edge.id, placedFrom: edge.parent, placed: edge.child })),
      problems: this._plan.problems.map((problem) => ({ ...problem })),
      statistics: { ...this._ikStatistics },
    };
  }

  /** Number of nodes by remaining degrees of freedom and by kind of motion. */
  freedomSummary() {
    const byDegreesOfFreedom = { 0: 0, 1: 0, 2: 0 };
    const byKind = {};
    for (const node of this._simNodes) {
      const freedom = this.describeFreedom(node.id);
      byDegreesOfFreedom[freedom.degreesOfFreedom] += 1;
      byKind[freedom.kind] = (byKind[freedom.kind] ?? 0) + 1;
    }
    return { byDegreesOfFreedom, byKind };
  }

  /** Current state of every hard edge, in sweep order. */
  edgeReport() {
    return this._sweep.map((edge) => {
      const parent = this._records.get(edge.parent).node;
      const child = this._records.get(edge.child).node;
      const actualLength = Math.hypot(child.x - parent.x, child.y - parent.y);
      return {
        ...edge,
        ...this._edgeStates.get(edge.id),
        actualLength,
        lengthResidual: Math.abs(actualLength - edge.length),
      };
    });
  }

  /** Every tick at which an edge could not be satisfied, oldest first. */
  get edgeConflicts() {
    return this._edgeConflictEvents.slice();
  }

  /** Plain position and velocity of every node, in node order. */
  snapshot() {
    return this._simNodes.map(({ id, x, y, vx, vy }) => ({ id, x, y, vx, vy }));
  }

  /**
   * Largest position and velocity residuals over every constraint in force,
   * including base and user constraints hidden beneath a temporary one.
   */
  measureResiduals() {
    let maxPositionResidual = 0;
    let maxVelocityResidual = 0;
    let worstPositionNodeId = null;
    let worstVelocityNodeId = null;
    const recordList = this._recordList;
    for (let r = 0; r < recordList.length; r += 1) {
      const { node, layers } = recordList[r];
      const descriptors = layers.activeDescriptorList();
      for (let d = 0; d < descriptors.length; d += 1) {
        const descriptor = descriptors[d];
        // A free node has no constraint to violate; its residuals are exactly zero.
        if (descriptor.type === 'free') continue;
        const position = positionResidual(descriptor, node.x, node.y);
        const velocity = velocityResidual(descriptor, node.x, node.y, node.vx, node.vy);
        // The negated comparisons also catch a NaN residual.
        if (!(position <= maxPositionResidual)) {
          maxPositionResidual = position;
          worstPositionNodeId = node.id;
        }
        if (!(velocity <= maxVelocityResidual)) {
          maxVelocityResidual = velocity;
          worstVelocityNodeId = node.id;
        }
      }
    }

    // Edge velocity residuals apply to articulated children only: a child
    // fixed by an intersection is re-placed from its parent every tick.
    let maxEdgeLengthResidual = 0;
    let maxEdgeVelocityResidual = 0;
    let worstEdgeId = null;
    const edges = this._edges;
    const endIdx = this._edgeEndIdx;
    const nodes = this._simNodes;
    for (let e = 0; e < edges.length; e += 1) {
      const edge = edges[e];
      const parent = nodes[endIdx[2 * e]];
      const child = nodes[endIdx[2 * e + 1]];
      const dx = child.x - parent.x;
      const dy = child.y - parent.y;
      const actual = Math.hypot(dx, dy);
      const lengthResidual = Math.abs(actual - edge.length);
      if (!(lengthResidual <= maxEdgeLengthResidual)) {
        maxEdgeLengthResidual = lengthResidual;
        worstEdgeId = edge.id;
      }
      const classification = this._edgeStates.get(edge.id)?.classification;
      if ((classification === 'articulated' || classification === 'chain') && actual > 0) {
        const radialSpeed = Math.abs(((child.vx - parent.vx) * dx + (child.vy - parent.vy) * dy) / actual);
        if (!(radialSpeed <= maxEdgeVelocityResidual)) maxEdgeVelocityResidual = radialSpeed;
      }
    }

    return Object.freeze({
      maxPositionResidual,
      maxVelocityResidual,
      worstPositionNodeId,
      worstVelocityNodeId,
      maxEdgeLengthResidual,
      maxEdgeVelocityResidual,
      worstEdgeId,
      positionTolerance: this._positionTolerance,
      velocityTolerance: this._velocityTolerance,
      withinTolerance: maxPositionResidual <= this._positionTolerance
        && maxVelocityResidual <= this._velocityTolerance
        && maxEdgeLengthResidual <= this._positionTolerance
        && maxEdgeVelocityResidual <= this._velocityTolerance,
    });
  }

  /**
   * Overlapping pairs among nodes that declare a radius, deepest first (equal penetrations in node
   * order). A uniform grid with cells as wide as the largest pair of radii finds the candidates, so the
   * cost is linear in the number of nodes plus the overlaps instead of quadratic; the result is exactly
   * what comparing every pair would give. Without usable radii or coordinates it compares every pair.
   */
  measureOverlaps() {
    const sized = this._simNodes.filter((node) => node.radius !== undefined);
    const pairs = [];
    const record = (i, j) => {
      const penetration = sized[i].radius + sized[j].radius
        - Math.hypot(sized[i].x - sized[j].x, sized[i].y - sized[j].y);
      if (penetration > 0) pairs.push({ a: sized[i].id, b: sized[j].id, penetration, i, j });
    };
    let largest = 0;
    let usable = true;
    for (const node of sized) {
      if (!(node.radius > 0) || !Number.isFinite(node.radius) || !Number.isFinite(node.x) || !Number.isFinite(node.y)) usable = false;
      largest = Math.max(largest, node.radius);
    }
    if (!usable || sized.length < 64) {
      for (let i = 0; i < sized.length; i += 1) for (let j = i + 1; j < sized.length; j += 1) record(i, j);
    } else {
      const cell = 2 * largest;
      const grid = new Map();
      const keyOf = (cx, cy) => cx * 4194304 + cy;
      const cellsX = sized.map((node) => Math.floor(node.x / cell));
      const cellsY = sized.map((node) => Math.floor(node.y / cell));
      for (let i = 0; i < sized.length; i += 1) {
        const key = keyOf(cellsX[i], cellsY[i]);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
      for (let i = 0; i < sized.length; i += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          for (let dy = -1; dy <= 1; dy += 1) {
            const members = grid.get(keyOf(cellsX[i] + dx, cellsY[i] + dy));
            if (members) for (const j of members) if (j > i) record(i, j);
          }
        }
      }
    }
    pairs.sort((first, second) => second.penetration - first.penetration || first.i - second.i || first.j - second.j);
    const result = pairs.map(({ a, b, penetration }) => ({ a, b, penetration }));
    return { pairCount: result.length, maxPenetration: result.length > 0 ? result[0].penetration : 0, pairs: result };
  }

  /**
   * Persistent user constraints are position locks held in the lock store: this is
   * `lockNode` with a `locked` descriptor, and any other descriptor type is rejected.
   * Returns the lock record, which may be dormant.
   */
  setUserConstraint(nodeId, descriptor) {
    return this._setLockFromDescriptor(nodeId, descriptor);
  }

  /** Removes the node's lock (see `unlockNode`). */
  clearUserConstraint(nodeId) {
    this._record(nodeId);
    return this.unlockNode(nodeId);
  }

  /**
   * Returns the handle required by `removeTemporaryConstraint`. `options.kind` is
   * 'alignment', 'interaction' or 'operation' (default). The handle lists the
   * `displacedLocks` that went dormant because of it. The call is rejected, changing
   * nothing, if the constraint cannot coexist with the layout, an anchor or another
   * temporary constraint.
   */
  addTemporaryConstraint(nodeId, descriptor, owner, options = {}) {
    return this._addComposedTemporary(nodeId, descriptor, owner, options.kind);
  }

  removeTemporaryConstraint(handle) {
    if (handle === null || typeof handle !== 'object') {
      throw new TypeError('removeTemporaryConstraint() requires the handle returned by addTemporaryConstraint().');
    }
    const record = this._record(handle.nodeId);
    record.layers.removeTemporary(handle.token);
    return this._reevaluateLocks([handle.nodeId]);
  }

  /**
   * Replaces the graph the engine positions, keeping what survives.
   *
   * The caller (the tree system) decides which nodes and edges exist; the engine only
   * positions them. Nodes are matched by id:
   *   - A surviving node keeps its position, velocity, base constraint, user
   *     constraint and temporary constraints. Its entry may omit `constraint`; if it
   *     gives one it must equal the existing base constraint, because replacing a
   *     base constraint is not part of this operation.
   *   - A new node must give a `constraint`. It starts with no user lock, takes the
   *     supplied x and y or a deterministic phyllotaxis position, and then its
   *     constraints and edge are applied like any node at construction.
   *   - A removed node leaves the simulation; its user and temporary constraints go
   *     with it and are returned in `removed` so the caller can keep any it needs.
   * With `nodeOwnership: 'caller'` a surviving id supplied as a different object is
   * adopted: the engine's x, y, vx and vy are copied onto it and the old object is
   * released. Node order is the supplied order, so node indexes may change; every
   * force is re-initialized against the new array.
   *
   * Edges are replaced as a whole. Everything is validated before anything changes, so a
   * rejected graph (invalid input, a hard-edge cycle, or an edge that contradicts a
   * surviving node's user or temporary constraint) leaves the engine exactly as it was.
   * Edges whose definition is unchanged and whose parent did not move are not
   * re-placed; positions are re-derived (`edges.rederived`) only for added or
   * changed edges and the edges below them.
   *
   * @param {Array} nodes
   * @param {Array} edges
   * @param {{reheat?: number}} [options] reheat: alpha to restart with after the change
   */
  setGraph(nodes, edges = [], options = {}) {
    if (options === null || typeof options !== 'object') throw invalidConfiguration('setGraph() options must be an object.');
    for (const name of Object.keys(options)) {
      if (name !== 'reheat' && name !== 'lockExisting') throw invalidConfiguration(`Unknown setGraph option "${name}".`);
    }
    const { reheat } = options;
    const lockExisting = options.lockExisting ?? this._lockExistingOnExpansion;
    if (typeof lockExisting !== 'boolean') throw invalidConfiguration('setGraph option "lockExisting" must be a boolean.');
    if (reheat !== undefined && !(isFiniteNumber(reheat) && reheat >= 0 && reheat <= 1)) {
      throw invalidConfiguration(`setGraph option "reheat" must be an alpha in [0, 1]; received ${String(reheat)}.`);
    }
    if (!Array.isArray(nodes) || nodes.length === 0) {
      throw invalidConfiguration('setGraph() requires a non-empty array of nodes.');
    }

    // ---- 1. Validate everything without touching engine or caller state.
    const nextIds = new Set();
    const plan = nodes.map((input, position) => {
      const existing = this._records.get(input?.id) ?? null;
      const unplaced = validateNodeInput(input, position, { constraintRequired: existing === null });
      if (nextIds.has(input.id)) throw invalidConfiguration(`Node id "${input.id}" is used more than once.`);
      nextIds.add(input.id);
      if (existing === null) {
        return { input, existing, unplaced, layers: this._newLayers(input.constraint) };
      }
      if (this._ownership === 'caller' && input === existing.node && unplaced) {
        throw invalidConfiguration(`Surviving node "${input.id}" lost its coordinates; the engine's x and y live on that object.`);
      }
      // A graph change ends every interaction, so the pin of a dragged node is not part of what the
      // new graph must be compatible with. The layers are copied without it; the original is untouched
      // until the whole graph has been accepted.
      const session = this._interactions.get(input.id);
      const held = session && session.token !== null ? existing.layers.cloneWithoutTemporaries([session.token]) : existing.layers;
      if (input.constraint !== undefined
        && !sameDescriptor(validateMotionDescriptor(input.constraint), existing.layers.base)) {
        // A different base is a layout change: it replaces the base (checked against the anchors
        // and temporaries held) and every lock is re-evaluated.
        return { input, existing, unplaced, layers: held.cloneWithBase(input.constraint), baseReplaced: true, endsInteraction: Boolean(session) };
      }
      return { input, existing, unplaced, layers: held, endsInteraction: Boolean(session) };
    });

    const nodeIndexById = new Map(plan.map(({ input }, index) => [input.id, index]));
    const { edges: nextEdges, sweep, parentOf } = validateEdges(edges, nodeIndexById);
    const layersById = new Map(plan.map(({ input, layers }) => [input.id, layers]));
    this._assertPlanRules((id) => layersById.get(id), null, nextEdges);

    // ---- 2. Commit.
    const previousEdges = new Map(this._edges.map((edge) => [edge.id, edge]));
    const previousStates = this._edgeStates;
    const report = { added: [], retained: [], adopted: [], baseReplaced: [], removed: [], locks: null, interactions: null, edges: { added: [], removed: [], changed: [], retained: [], rederived: [] } };

    const nextRecords = new Map();
    const nextNodes = [];
    const placedNew = [];
    const reapplied = [];
    plan.forEach(({ input, existing, unplaced, layers, baseReplaced, endsInteraction }, index) => {
      let node;
      if (existing === null) {
        node = this._nodeObjectFor(input);
        this._initializeNodeObject(node, index, unplaced, input.vx ?? 0, input.vy ?? 0, this._admitted);
        this._admitted += 1;
        placedNew.push(node.id);
        report.added.push(node.id);
      } else {
        report.retained.push(input.id);
        if (baseReplaced) report.baseReplaced.push(input.id);
        if (baseReplaced || endsInteraction) reapplied.push(input.id);
        if (this._ownership === 'caller' && input !== existing.node) {
          const old = existing.node;
          input.x = old.x;
          input.y = old.y;
          input.vx = old.vx;
          input.vy = old.vy;
          node = input;
          report.adopted.push(input.id);
        } else {
          node = existing.node;
        }
        if (this._ownership === 'copy') {
          if (input.radius !== undefined) node.radius = input.radius;
          else delete node.radius;
        }
        node.index = index;
      }
      nextNodes.push(node);
      nextRecords.set(node.id, { node, layers });
    });
    for (const [id, record] of this._records) {
      if (nextRecords.has(id)) continue;
      report.removed.push({
        id,
        userConstraint: record.layers.user,
        lock: this._lockStore?.getLock(id) ?? null,
        temporaryOwners: record.layers.temporaries.map((temporary) => temporary.owner),
      });
    }

    const endedInteractions = [...this._interactions.keys()].map((nodeId) => ({
      nodeId, reason: nextRecords.has(nodeId) ? 'GRAPH_CHANGED' : 'NODE_REMOVED',
    }));
    this._interactions.clear();
    for (const nodeId of [...this._directionPrefs.keys()]) if (!nextRecords.has(nodeId)) this._directionPrefs.delete(nodeId);
    report.interactions = { ended: endedInteractions };

    this._simNodes = nextNodes;
    this._records = nextRecords;
    this._rebuildRecordList();
    this._edges = nextEdges;
    this._sweep = sweep;
    this._parentEdgeByChild = parentOf;
    this._tickBuffers = null;
    this._edgeSolveBuffers = null;
    this._refreshPlan();

    // Re-derive positions only where the hard edges changed, and below those edges.
    const moved = new Set(placedNew);
    const dirtyEdges = new Set();
    const nextEdgeIds = new Set();
    for (const edge of sweep) {
      nextEdgeIds.add(edge.id);
      const old = previousEdges.get(edge.id);
      const sameDefinition = old !== undefined && old.parent === edge.parent && old.child === edge.child
        && old.length === edge.length;
      if (old === undefined) report.edges.added.push(edge.id);
      else if (sameDefinition) report.edges.retained.push(edge.id);
      else report.edges.changed.push(edge.id);
      if (sameDefinition && !moved.has(edge.parent) && !moved.has(edge.child)) continue;
      dirtyEdges.add(edge.id);
      report.edges.rederived.push(edge.id);
      moved.add(edge.child);
    }
    for (const id of previousEdges.keys()) if (!nextEdgeIds.has(id)) report.edges.removed.push(id);
    this._edgeStates = new Map([...previousStates].filter(([id]) => nextEdgeIds.has(id) && !dirtyEdges.has(id)));

    for (const id of [...placedNew, ...reapplied]) this._applyEffectiveDescriptor(this._records.get(id));
    this._projectEdges(dirtyEdges);

    // Locks are decisions about nodes, not about this graph: they are kept for nodes that left, and
    // evaluated against the new graph for nodes that are here. Existing nodes can be locked first.
    const created = [];
    this._suspendLockEvaluation += 1;
    try {
      if (lockExisting && report.added.length > 0) {
        const survivors = new Set(report.retained);
        this._lockStore.transaction((store) => {
          for (const node of this._integrationOrder) {
            if (!survivors.has(node.id) || store.hasLock(node.id)) continue;
            store.setLock(node.id, { x: node.x, y: node.y });
            created.push(node.id);
          }
        });
      }
    } finally {
      this._suspendLockEvaluation -= 1;
    }
    this._lockEvaluationPending = false;
    const evaluated = this._reevaluateLocks([...placedNew, ...reapplied]);
    report.locks = { created, active: evaluated.active.length, dormant: evaluated.dormant.length };

    // Every force is initialized against the new node array, so none keeps an index, a radius or
    // a strength computed for the old one. A force that owns graph-shaped data (D3's forceLink)
    // is then handed the new graph, after its own initialize, which is what lets it resolve links.
    for (const { force } of this._forces) {
      if (typeof force.initialize === 'function') force.initialize(this._simNodes, this._random);
    }
    const graph = Object.freeze({ nodes: this._simNodes.slice(), edges: Object.freeze(nextEdges.slice()), report });
    for (const { graphChanged } of this._forces) {
      if (graphChanged) graphChanged(graph);
    }

    this._lastResiduals = this.measureResiduals();
    if (this._forces.length > 0) this._lastForceImpulse = Infinity;
    this._settledReported = false;
    this._runTicks = 0;
    if (reheat !== undefined) this.reheat(reheat);
    for (const ended of endedInteractions) this._emit('interaction', { type: 'end', ...ended, supported: null });
    this._emit('graph', report);
    return report;
  }

  /**
   * Re-applies every constraint and hard edge to the nodes' current coordinates. Call it
   * after writing x or y on a caller-owned node directly (for example while dragging);
   * ticks and setGraph() already do the same work as they go.
   */
  resync() {
    for (const record of this._records.values()) this._applyEffectiveDescriptor(record);
    this._projectEdges();
    this._lastResiduals = this.measureResiduals();
    this._settledReported = false;
    if (this._forces.length > 0) this._lastForceImpulse = Infinity;
    return this._lastResiduals;
  }

  // ---- Constraint composition and persistent user locks (Phase A2) ----

  _newLayers(baseDescriptor) {
    return new ComposedNodeLayers(baseDescriptor);
  }

  /**
   * Edge rules for the layers that cannot be dormant (layout, anchors, temporaries). Locks are not
   * checked here: an unusable lock is dormant, not an error. The nodes those layers pin cut the
   * hard-edge forest into pieces (articulationPlan.js), and each piece must be solvable: at most two
   * pinned nodes, a chain between two of them made of unconstrained nodes and within its reach, a
   * single edge between two of them exactly its length, and every constrained node next to a pinned
   * one able to sit at the edge length from it.
   * @param {(id: string) => object} layersOf
   * @param {string[]|null} around only the pieces that touch these nodes (null: the whole graph)
   * @param {Array} edges the hard edges to check
   */
  _assertPlanRules(layersOf, around, edges) {
    if (edges.length === 0) return;
    const effective = new Map();
    const effectiveOf = (id) => {
      if (!effective.has(id)) {
        const layers = layersOf(id);
        effective.set(id, layers.baseOnly ? layers.base : layers.composeNonLock().effective);
      }
      return effective.get(id);
    };
    const isAnchor = (id) => effectiveOf(id).type === 'locked';
    const isFree = (id) => effectiveOf(id).type === 'free';
    // A piece with nothing wrong is found without walking its hanging subtrees; anything else is
    // handed to the full analysis below, which reports it.
    if (this._piecesAreSolvable(around, edges, effectiveOf)) return;
    const adjacency = this._forestFor(edges).adjacency;
    const pieces = [];
    const seen = new Set();
    const addPiece = (edge) => {
      if (seen.has(edge.id)) return;
      const piece = collectPiece(edge, adjacency, isAnchor);
      for (const member of piece.edges) seen.add(member.id);
      pieces.push(piece);
    };
    if (around === null) {
      for (const edge of edges) addPiece(edge);
    } else {
      for (const nodeId of around) for (const { edge } of adjacency.get(nodeId) ?? []) addPiece(edge);
    }
    for (const piece of pieces) this._assertPieceRules(piece, analyzePiece(piece, isFree), effectiveOf);
  }

  /** The index of the hard-edge forest for an edge list, built once per list (setGraph asks for the new list twice). */
  _forestFor(edges) {
    if (this._forest === undefined || this._forest.edges !== edges) this._forest = buildForestIndex(edges);
    return this._forest;
  }

  _forestIndex() {
    return this._forestFor(this._edges);
  }

  /**
   * True only when every piece touching `around` passes the rules `_assertPieceRules` enforces: it
   * never says yes for a piece the full analysis would reject (it says no whenever unsure).
   */
  _piecesAreSolvable(around, edges, effectiveOf) {
    const forest = this._forestFor(edges);
    const anchors = new AnchorSet(forest);
    for (const id of forest.nodeIds) if (effectiveOf(id).type === 'locked') anchors.add(id);
    // Whole graph: every piece with a fixed node borders one, and a piece without any needs no check.
    if (around === null) around = forest.nodeIds.filter((id) => anchors.has(id));
    const consistent = (edge, anchorId, neighborId) => {
      const anchor = effectiveOf(anchorId);
      return classifyEdgeGeometry(effectiveOf(neighborId), anchor.x, anchor.y, edge.length, COMPATIBILITY_TOLERANCE).classification !== 'inconsistent';
    };
    for (const nodeId of around) {
      for (const { edge: start } of forest.adjacency.get(nodeId) ?? []) {
        const { link, borders } = pieceBorders(start, forest, anchors);
        if (link) {
          if (!consistent(start, start.parent, start.child)) return false;
        } else if (borders.length === 1) {
          const [{ anchor, neighbor, edge }] = borders;
          if (!consistent(edge, anchor, neighbor)) return false;
        } else if (borders.length === 2) {
          const [first, second] = borders;
          const path = forestPath(forest, first.anchor, second.anchor);
          if (!path.nodes.slice(1, -1).every((id) => effectiveOf(id).type === 'free')) return false;
          const a = effectiveOf(first.anchor);
          const b = effectiveOf(second.anchor);
          const reach = classifyChainDistance(path.edges.map((edge) => edge.length), Math.hypot(b.x - a.x, b.y - a.y));
          if (!reach.feasible) return false;
        } else if (borders.length > 2) {
          return false;
        }
      }
    }
    return true;
  }

  _assertPieceRules(piece, analysis, effectiveOf) {
    if (analysis.problem) {
      const { code, message, details } = analysis.problem;
      throw new ConstraintConflictError(
        `${message} The layout, anchors and temporary constraints may not pin nodes this way.`,
        { underlyingLayer: 'edge', reason: code === 'IK_NOT_AVAILABLE' ? 'constrained chain interior' : 'unsupported topology', code, ...details },
      );
    }
    const pinnedEdge = (edge, from, to) => {
      const child = effectiveOf(to);
      const parent = effectiveOf(from);
      const classification = classifyEdgeGeometry(child, parent.x, parent.y, edge.length, COMPATIBILITY_TOLERANCE);
      if (classification.classification === 'inconsistent') {
        throw new ConstraintConflictError(
          `Node "${to}" has no position that satisfies both its ${child.type} constraint and the edge "${edge.id}" `
          + `of length ${edge.length} from the pinned ${from === edge.parent ? 'parent' : 'neighbor'} at (${parent.x}, ${parent.y}).`,
          { underlyingLayer: 'edge', edgeId: edge.id, reason: 'no intersection', residual: classification.residual },
        );
      }
    };
    if (analysis.kind === 'link') {
      const [edge] = analysis.path.edges;
      pinnedEdge(edge, edge.parent, edge.child);
      return;
    }
    if (analysis.kind === 'chain') {
      const [a, b] = analysis.anchors.map(effectiveOf);
      const lengths = analysis.path.edges.map((edge) => edge.length);
      const reach = classifyChainDistance(lengths, Math.hypot(b.x - a.x, b.y - a.y));
      if (!reach.feasible) {
        throw new ConstraintConflictError(
          `The pinned nodes "${analysis.anchors[0]}" and "${analysis.anchors[1]}" are ${reach.distance} px apart, but the hard-edge chain `
          + `${analysis.path.nodes.join(' - ')} between them reaches only ${reach.minReach} to ${reach.maxReach} px.`,
          {
            underlyingLayer: 'edge', reason: reach.status === 'unreachable' ? 'chain unreachable' : 'chain too close',
            code: reach.status === 'unreachable' ? 'LOCK_UNREACHABLE' : 'LOCK_TOO_CLOSE',
            anchors: analysis.anchors.slice(), chain: analysis.path.nodes.slice(), edgeIds: analysis.path.edges.map((edge) => edge.id),
            distance: reach.distance, minReach: reach.minReach, maxReach: reach.maxReach, excess: reach.excess, shortfall: reach.shortfall,
          },
        );
      }
    }
    for (const oriented of analysis.oriented ?? []) {
      if (piece.anchors.includes(oriented.parent) && !piece.anchors.includes(oriented.child)) {
        pinnedEdge(oriented.edge, oriented.parent, oriented.child);
      }
    }
  }

  _assertEdgeRulesAround(nodeId) {
    this._assertPlanRules((id) => this._records.get(id).layers, [nodeId], this._edges);
  }

  /** The lock store this engine evaluates. */
  get lockStore() {
    return this._lockStore;
  }

  /**
   * Evaluates a different lock store, for example when the view or dataset changes. Locks in
   * the store the engine lets go of are kept and marked as not evaluated.
   */
  attachLockStore(store) {
    if (!(store instanceof UserLockStore)) throw new TypeError('attachLockStore() requires a UserLockStore.');
    if (store === this._lockStore) return store;
    this._attachLockStoreInternal(store);
    return store;
  }

  _attachLockStoreInternal(store) {
    const previous = this._lockStore;
    if (this._unsubscribeLockStore) this._unsubscribeLockStore();
    if (previous) previous.resetEvaluation();
    this._lockStore = store;
    this._unsubscribeLockStore = store.on('change', () => {
      if (this._suspendLockEvaluation > 0) {
        this._lockEvaluationPending = true;
        return;
      }
      this._reevaluateLocks();
    });
    this._reevaluateLocks();
  }

  /**
   * Evaluates every lock in the store against the current graph and layers, records the outcome
   * in the store, and applies the locks that can apply. It runs by itself whenever a trigger
   * occurs (store change, graph change, base or anchor change, a temporary constraint added or
   * removed); call it directly only after changing something the engine cannot observe.
   * @param {string[]} [alsoChanged] nodes whose layers changed, so their effective constraint is recomputed
   */
  _reevaluateLocks(alsoChanged = []) {
    const store = this._lockStore;
    const before = new Map(store.locks().map((lock) => [lock.nodeId, lock.status]));
    const current = (nodeId) => {
      const { node } = this._records.get(nodeId);
      return { x: node.x, y: node.y };
    };
    const evaluation = evaluateLocks({
      locks: store.locks(),
      hasNode: (nodeId) => this._records.has(nodeId),
      sourcesOf: (nodeId) => this._records.get(nodeId).layers.sources(),
      composeOf: (nodeId) => this._records.get(nodeId).layers.composeNonLock(current(nodeId), this._selectionFor(nodeId)),
      layoutTypeOf: (nodeId) => {
        const { layers } = this._records.get(nodeId);
        return layers.baseOnly ? layers.base.type : null;
      },
      forest: this._forestIndex(),
      preferredOf: current,
      edges: this._edges,
    });
    store.recordEvaluation(evaluation.results);

    const changed = new Set(alsoChanged.filter((id) => this._records.has(id)));
    for (const [nodeId, record] of this._records) {
      const lock = evaluation.accepted.get(nodeId);
      const descriptor = lock ? { type: 'locked', x: lock.position.x, y: lock.position.y } : null;
      const existing = record.layers.lock;
      const same = existing === null ? descriptor === null : descriptor !== null && sameDescriptor(existing, descriptor);
      if (!same) {
        record.layers.setLock(descriptor);
        changed.add(nodeId);
      }
    }
    this._applyComposedChanges(changed);

    const summary = { active: [], dormant: [], activated: [], displaced: [], results: evaluation.results };
    for (const result of evaluation.results) {
      (result.status === 'active' ? summary.active : summary.dormant).push(result.lockId);
      const was = before.get(result.nodeId);
      if (result.status === 'active' && was !== 'active') summary.activated.push(result.lockId);
      if (result.status === 'dormant' && was === 'active') summary.displaced.push(result.lockId);
    }
    if (summary.activated.length > 0 || summary.displaced.length > 0) {
      this._emit('locks', { activated: summary.activated, displaced: summary.displaced, dormant: summary.dormant });
    }
    this._suspendUnsupportedInteractions();
    return summary;
  }

  /** Recomputes the effective constraint of the nodes whose layers changed and re-derives what depends on them. */
  /** The ambiguity policy for a node: its own direction preference, else the engine's, else continuity. */
  _selectionFor(nodeId) {
    const own = this._directionPrefs.get(nodeId);
    if (own) return { preferDirection: own.direction, stickToCurrent: own.stickToCurrent };
    if (this._defaultDirection) return { preferDirection: this._defaultDirection, stickToCurrent: false };
    return {};
  }

  /**
   * Chooses how an ambiguous intersection for one node is resolved: the solution furthest along
   * `direction` wins (a zero or non-finite vector throws `DirectionError`). Pass null to remove the
   * node's own preference. `stickToCurrent` keeps a solution the node is already on. The change is
   * applied at once, to the node's layered constraints and to its hard parent edge.
   */
  setDirectionPreference(nodeId, direction, { stickToCurrent = false } = {}) {
    this._record(nodeId);
    if (typeof stickToCurrent !== 'boolean') throw new TypeError('stickToCurrent must be a boolean.');
    if (direction === null) this._directionPrefs.delete(nodeId);
    else this._directionPrefs.set(nodeId, Object.freeze({ direction: validateDirection(direction), stickToCurrent }));
    this._reevaluateLocks([nodeId]);
    this._rederiveEdgesFrom(new Set([nodeId]));
    return this.getDirectionPreference(nodeId);
  }

  /** The direction preference in force for a node, or null when ambiguity is resolved by continuity. */
  getDirectionPreference(nodeId) {
    this._record(nodeId);
    const own = this._directionPrefs.get(nodeId);
    if (own) return { x: own.direction.x, y: own.direction.y, stickToCurrent: own.stickToCurrent, source: 'node' };
    if (this._defaultDirection) return { x: this._defaultDirection.x, y: this._defaultDirection.y, stickToCurrent: false, source: 'engine' };
    return null;
  }

  _applyComposedChanges(nodeIds) {
    const moved = new Set();
    for (const nodeId of nodeIds) {
      const record = this._records.get(nodeId);
      if (!record) continue;
      const { node, layers } = record;
      if (layers.recompose({ x: node.x, y: node.y }, this._selectionFor(nodeId))) {
        this._assignProjectedState(node, layers.effective, node.x, node.y, node.vx, node.vy);
        moved.add(nodeId);
      }
    }
    this._rederiveEdgesFrom(moved);
  }

  /** Re-places the edges at and below the given nodes (parents first), then re-measures. */
  _rederiveEdgesFrom(moved) {
    if (moved.size === 0) return;
    this._refreshPlan();
    const dirty = new Set();
    for (const edge of this._plan.sweep) {
      if (!moved.has(edge.child) && !moved.has(edge.parent)) continue;
      dirty.add(edge.id);
      moved.add(edge.child);
    }
    this._projectEdges(dirty);
    this._lastResiduals = this.measureResiduals();
    this._settledReported = false;
    if (this._forces.length > 0) this._lastForceImpulse = Infinity;
  }

  _setLockFromDescriptor(nodeId, descriptor) {
    const validated = validateMotionDescriptor(descriptor);
    if (validated.type !== 'locked') {
      throw new MotionEngineError(
        'USER_CONSTRAINT_MUST_BE_LOCK',
        `A persistent user constraint is a position lock; received "${validated.type}".`,
      );
    }
    return this.lockNode(nodeId, { x: validated.x, y: validated.y });
  }

  _addComposedTemporary(nodeId, descriptor, owner, kind) {
    const record = this._record(nodeId);
    const token = record.layers.addTemporary(descriptor, owner, kind);
    try {
      this._assertEdgeRulesAround(nodeId);
    } catch (error) {
      record.layers.removeTemporary(token);
      throw error;
    }
    const summary = this._reevaluateLocks([nodeId]);
    return Object.freeze({
      nodeId, token, kind: kind ?? 'operation', displacedLocks: Object.freeze(summary.displaced.slice()),
    });
  }

  /**
   * Locks a node at `position` (default: where it is now) through the lock store, so the lock is
   * persistent, ordered, and evaluated like any other. The returned record says whether it is
   * active or dormant and why. This is the call behind a Cmd+Option+Click or a lock button.
   */
  lockNode(nodeId, position) {
    const { node } = this._record(nodeId);
    this._lockStore.setLock(nodeId, position ?? { x: node.x, y: node.y });
    return this._lockStore.getLock(nodeId);
  }

  /** Removes the node's lock. The node keeps its position. Returns the removed record or null. */
  unlockNode(nodeId) {
    return this._lockStore.removeLock(nodeId);
  }

  /** Locks an unlocked node and unlocks a locked one (dormant or active). */
  toggleNodeLock(nodeId) {
    this._record(nodeId);
    if (this._lockStore.hasLock(nodeId)) return { locked: false, lock: this._lockStore.removeLock(nodeId) };
    return { locked: true, lock: this.lockNode(nodeId) };
  }

  /**
   * Locks every node in the graph that has no lock, parents before children so that child locks
   * find their parents already fixed. One evaluation covers the whole batch.
   */
  lockAllNodes() {
    const created = [];
    const skipped = [];
    this._lockStore.transaction((store) => {
      for (const node of this._integrationOrder) {
        if (store.hasLock(node.id)) {
          skipped.push(node.id);
        } else {
          store.setLock(node.id, { x: node.x, y: node.y });
          created.push(node.id);
        }
      }
    });
    return { created, skipped, locks: created.map((id) => this._lockStore.getLock(id)) };
  }

  /**
   * Removes locks. `scope: 'all'` (default) clears the whole store, including locks on nodes that are
   * not currently in the graph; `'present'` removes only the locks of nodes that are.
   */
  unlockAllNodes({ scope = 'all' } = {}) {
    if (scope !== 'all' && scope !== 'present') throw new RangeError(`unlockAllNodes() scope must be "all" or "present"; received ${String(scope)}.`);
    const removed = [];
    this._lockStore.transaction((store) => {
      for (const lock of store.locks()) {
        if (scope === 'present' && !this._records.has(lock.nodeId)) continue;
        removed.push(store.removeLock(lock.nodeId));
      }
    });
    return removed;
  }

  /** Whether `lockExistingOnExpansion` applies to later setGraph() calls (can be overridden per call). */
  setLockExistingOnExpansion(enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('setLockExistingOnExpansion() requires a boolean.');
    this._lockExistingOnExpansion = enabled;
  }

  /** Locks split into active and dormant, in creation order, each with its reason. */
  lockReport() {
    const locks = this._lockStore.locks();
    return {
      active: locks.filter((lock) => lock.status === 'active'),
      dormant: locks.filter((lock) => lock.status !== 'active'),
    };
  }

  /**
   * Replaces layout (base) constraints without touching user locks, anchors or temporaries. All
   * replacements are checked first (against anchors, temporaries and hard edges); if any fails
   * nothing changes. Every lock is then re-evaluated: a lock the new layout makes impossible
   * goes dormant, and one it makes possible again becomes active.
   * @param {Map<string, object>|Array<[string, object]>|Record<string, object>} assignments node id to descriptor
   */
  setBaseConstraints(assignments) {
    const entries = assignments instanceof Map ? [...assignments]
      : Array.isArray(assignments) ? assignments
        : Object.entries(assignments ?? {});
    const candidates = new Map();
    const unchanged = [];
    for (const [nodeId, descriptor] of entries) {
      const record = this._record(nodeId);
      if (sameDescriptor(validateMotionDescriptor(descriptor), record.layers.base)) {
        unchanged.push(nodeId);
        continue;
      }
      candidates.set(nodeId, record.layers.cloneWithBase(descriptor));
    }
    const layersOf = (id) => candidates.get(id) ?? this._records.get(id).layers;
    this._assertPlanRules(layersOf, [...candidates.keys()], this._edges);
    for (const [nodeId, layers] of candidates) this._records.get(nodeId).layers = layers;
    const locks = this._reevaluateLocks([...candidates.keys()]);
    return { replaced: [...candidates.keys()], unchanged, locks: { active: locks.active.length, dormant: locks.dormant.length } };
  }

  setBaseConstraint(nodeId, descriptor) {
    return this.setBaseConstraints([[nodeId, descriptor]]);
  }

  /**
   * Sets a named system anchor on a node (for example the optional root anchor). Anchors outrank
   * user locks and temporary constraints but not the layout, so one that contradicts the layout is
   * rejected, changing nothing. A lock that conflicts with an anchor goes dormant.
   */
  setSystemAnchor(nodeId, name, descriptor) {
    const record = this._record(nodeId);
    const previous = record.layers.anchors.find((anchor) => anchor.name === name)?.descriptor;
    record.layers.setAnchor(name, descriptor);
    try {
      this._assertEdgeRulesAround(nodeId);
    } catch (error) {
      if (previous === undefined) record.layers.clearAnchor(name);
      else record.layers.setAnchor(name, previous);
      throw error;
    }
    return this._reevaluateLocks([nodeId]);
  }

  clearSystemAnchor(nodeId, name) {
    const record = this._record(nodeId);
    const removed = record.layers.clearAnchor(name);
    if (removed) this._reevaluateLocks([nodeId]);
    return removed;
  }

  /**
   * Every constraint on a node and what each did: its sources in precedence order (a dormant lock
   * is listed with its reason), the composition outcome of each step (redundant, compatible,
   * independent, ambiguous or inconsistent), any ambiguity and how it was resolved, any
   * degenerate result, and the motion still available.
   */
  describeConstraints(nodeId) {
    const { layers } = this._record(nodeId);
    const lock = this._lockStore.getLock(nodeId);
    const sources = layers.sources().map((source) => ({ ...source, status: 'active', reason: null }));
    if (lock) {
      sources.push({
        id: 'lock',
        layer: 'lock',
        descriptor: Object.freeze({ type: 'locked', x: lock.position.x, y: lock.position.y }),
        status: lock.status,
        reason: lock.dormantReason,
        order: lock.order,
      });
    }
    const composition = layers.composition;
    return {
      nodeId,
      sources,
      effective: layers.effective,
      composition: {
        status: composition.status,
        steps: composition.steps,
        solutions: composition.solutions,
        selected: composition.selected,
        selection: composition.selection,
        degenerate: composition.degenerate,
        tangent: composition.tangent,
      },
      lock,
      freedom: this.describeFreedom(nodeId),
    };
  }

  // ---- Interactive constraints (Phase A3) ----

  /**
   * A drag of a child is only supported while its parent is fixed. When that stops being true (the
   * parent's own interaction ended, or its lock was removed), the child's pin is removed and its
   * interaction becomes unsupported, reporting the limitation, rather than leaving a pinned child
   * under a parent that can move. Cascades to the child's own dragged descendants.
   * @returns {string[]} the nodes whose interaction became unsupported
   */
  _suspendUnsupportedInteractions() {
    if (this._checkingInteractions) return [];
    this._checkingInteractions = true;
    const suspended = [];
    try {
      let again = true;
      while (again) {
        again = false;
        for (const session of this._interactions.values()) {
          if (!session.supported || session.token === null) continue;
          const { limitation } = this._interactionLimits(session.nodeId, session);
          if (!limitation) continue;
          this._records.get(session.nodeId).layers.removeTemporary(session.token);
          session.token = null;
          session.supported = false;
          session.limitation = limitation;
          suspended.push(session.nodeId);
          this._reevaluateLocks([session.nodeId]);
          this._emit('interaction', { type: 'unsupported', nodeId: session.nodeId, reason: 'SUPPORT_LOST', limitation });
          again = true;
          break;
        }
      }
    } finally {
      this._checkingInteractions = false;
    }
    return suspended;
  }

  /** Ids of the nodes with an interaction in progress. */
  get activeInteractions() {
    return [...this._interactions.keys()];
  }

  /** Where the layout, an anchor, a temporary constraint or an applied lock pins a node. Null when it can still move. */
  _fixedPoint(nodeId) {
    const record = this._records.get(nodeId);
    if (!record) return null;
    const { node, layers } = record;
    if (layers.lock) return { x: layers.lock.x, y: layers.lock.y, source: 'lock' };
    const composition = layers.composeNonLock({ x: node.x, y: node.y }, this._selectionFor(nodeId));
    if (composition.ok && composition.effective.type === 'locked') {
      return { x: composition.effective.x, y: composition.effective.y, source: 'layout' };
    }
    return null;
  }

  /**
   * What limits where a node can go while it is dragged: its layout, anchors and the temporary
   * constraints of other operations, its applied lock, and the hard edges. The dragged node is held,
   * so it is an anchor of every piece of the hard-edge forest it touches (articulationPlan.js):
   *
   *   - a single edge to another fixed node keeps it on the circle of the edge length around that node;
   *   - a chain to another fixed node keeps it in the annulus minReach <= distance <= maxReach around
   *     that node, and the chain follows by inverse kinematics;
   *   - a piece with no other fixed node hangs from it and follows;
   *   - three or more fixed nodes in one piece, or a chain through a node a line or ring constrains,
   *     cannot be solved by IK-1, so the drag is unsupported and reports why.
   */
  _interactionLimits(nodeId, session) {
    const { layers } = this._records.get(nodeId);
    const sources = layers.sources().filter((source) => source.token === undefined || source.token !== session.token);
    if (layers.lock) sources.push({ id: 'lock', layer: 'lock', descriptor: layers.lock });
    const annuli = [];
    let limitation = null;
    if (this._edges.length === 0) return { sources, annuli, limitation };
    const fixed = (id) => this._records.get(id).layers.effective;
    const isFree = (id) => fixed(id).type === 'free';
    const parentEdge = this._parentEdgeByChild.get(nodeId);
    const forest = this._forestIndex();
    const anchors = new AnchorSet(forest);
    for (const id of forest.nodeIds) if (id !== nodeId && fixed(id).type === 'locked') anchors.add(id);
    const pieces = lightPiecesAround(nodeId, forest, anchors, isFree);
    // The piece through the original parent edge first, as for locks.
    pieces.sort((p, q) => Number(q.startEdge === parentEdge) - Number(p.startEdge === parentEdge));
    for (const { startEdge, analysis: light } of pieces) {
      let analysis = light;
      if (analysis === null) {
        const piece = collectPiece(startEdge, forest.adjacency, (id) => id === nodeId || anchors.has(id));
        piece.anchors = [nodeId, ...piece.anchors.filter((id) => id !== nodeId)];
        analysis = analyzePiece(piece, isFree);
      }
      if (analysis.problem) {
        limitation ??= {
          code: analysis.problem.code,
          message: `Dragging "${nodeId}" would hold it fixed while it is joined by hard edges to a piece IK-1 cannot solve: `
            + `${analysis.problem.message} No edge was changed and nothing was moved.`,
          details: { requires: 'inverse-kinematics', ...analysis.problem.details },
        };
        continue;
      }
      if (analysis.kind === 'link') {
        const [edge] = analysis.path.edges;
        const neighborId = analysis.anchors.find((id) => id !== nodeId);
        const neighbor = fixed(neighborId);
        sources.push({
          id: `edge:${edge.id}`, layer: 'edge', edgeId: edge.id, neighborId,
          descriptor: { type: 'ring', cx: neighbor.x, cy: neighbor.y, radius: edge.length },
        });
      } else if (analysis.kind === 'chain') {
        const neighborId = analysis.anchors.find((id) => id !== nodeId);
        const neighbor = fixed(neighborId);
        const lengths = analysis.path.edges.map((edge) => edge.length);
        const reach = classifyChainDistance(lengths, 0);
        const path = analysis.path.nodes.slice();
        annuli.push({
          id: `chain:${analysis.path.edges.map((edge) => edge.id).join('|')}`,
          neighborId, cx: neighbor.x, cy: neighbor.y, lengths,
          minReach: reach.minReach, maxReach: reach.maxReach,
          chain: path, edgeIds: analysis.path.edges.map((edge) => edge.id),
        });
      }
    }
    return { sources, annuli, limitation };
  }

  /** The feasible position nearest `target`, for a composition of the limits. */
  _nearestFeasible(composition, target, node) {
    if (composition.status === 'free') return { point: { x: target.x, y: target.y }, kind: 'free', degreesOfFreedom: 2 };
    if (composition.status === 'region') {
      const descriptor = composition.effective;
      const angle = descriptor.type === 'ring' ? Math.atan2(node.y - descriptor.cy, node.x - descriptor.cx) : node.index * GOLDEN_ANGLE;
      const projected = projectPosition(descriptor, target.x, target.y, angle);
      const kind = descriptor.type === 'ring' ? 'ring' : descriptor.type === 'locked' ? 'point' : 'line';
      return {
        point: { x: projected.x, y: projected.y }, kind, degreesOfFreedom: kind === 'point' ? 0 : 1,
        ...(projected.degenerate ? { degenerate: {
          code: 'REQUEST_AT_RING_CENTER',
          message: 'The requested position is at the center of the ring, which has no nearest point; the direction of the current position was used.',
        } } : {}),
      };
    }
    let best = 0;
    const distances = composition.solutions.map((point) => Math.hypot(point.x - target.x, point.y - target.y));
    for (let index = 1; index < distances.length; index += 1) if (distances[index] < distances[best]) best = index;
    const tied = distances.filter((distance) => distance === distances[best]).length > 1;
    return {
      point: { x: composition.solutions[best].x, y: composition.solutions[best].y },
      kind: 'points',
      degreesOfFreedom: 0,
      selection: {
        policy: 'nearest-to-requested-position',
        solutions: composition.solutions.map((point) => ({ x: point.x, y: point.y })),
        selectedIndex: best,
        tieBreak: tied ? 'first-in-x-y-order' : null,
      },
    };
  }

  /**
   * Whether moving the node to `point` keeps every hard edge placed from it satisfiable, without
   * moving anything. Edges are followed in the plan's orientation, so a piece that hangs from the
   * dragged node is checked whichever way its edges originally pointed. Chains are checked by their
   * reach annulus instead (see _nearestReachable).
   */
  _subtreeCheck(nodeId, point) {
    const plan = this._plan;
    if (!plan.childEdges) {
      // Edges placed from each node, and each edge's place in the sweep, indexed once per plan.
      plan.childEdges = new Map();
      plan.sweepRank = new Map();
      plan.sweep.forEach((edge, rank) => {
        plan.sweepRank.set(edge.id, rank);
        if (!plan.childEdges.has(edge.parent)) plan.childEdges.set(edge.parent, []);
        plan.childEdges.get(edge.parent).push(edge);
      });
    }
    // Only the edges below the node can change, and they are checked in sweep order (parents first).
    const below = [];
    const stack = [nodeId];
    while (stack.length > 0) {
      for (const edge of plan.childEdges.get(stack.pop()) ?? []) {
        below.push(edge);
        stack.push(edge.child);
      }
    }
    below.sort((a, b) => plan.sweepRank.get(a.id) - plan.sweepRank.get(b.id));
    const positions = new Map([[nodeId, point]]);
    for (const edge of below) {
      const parent = positions.get(edge.parent);
      if (!parent) continue;
      const record = this._records.get(edge.child);
      const placement = this._edgePlacement(edge, parent.x, parent.y, record, record.node.x, record.node.y);
      const residual = Math.abs(Math.hypot(placement.x - parent.x, placement.y - parent.y) - edge.length);
      if (placement.kind === 'conflict' || residual > EDGE_EXACTNESS) return { ok: false, edgeId: edge.id, childId: edge.child, residual };
      positions.set(edge.child, { x: placement.x, y: placement.y });
    }
    return { ok: true };
  }

  /** Whether `point` lies in every chain annulus, within the edge tolerance. */
  _withinAnnuli(point, annuli) {
    return annuli.every((annulus) => {
      const distance = Math.hypot(point.x - annulus.cx, point.y - annulus.cy);
      const tolerance = edgeTolerance(Math.max(Math.abs(point.x), Math.abs(point.y), annulus.maxReach));
      return distance >= annulus.minReach - tolerance && distance <= annulus.maxReach + tolerance;
    });
  }

  /**
   * The position nearest `target` that the composition of the limits allows and that lies in every
   * chain annulus, or null when there is none. Without annuli this is _nearestFeasible. Otherwise the
   * nearest point is the unconstrained nearest point if it is inside, or lies on an annulus boundary:
   * candidates are the projections of the target onto each boundary circle (for a free node), the
   * intersections of the node's line or ring with each boundary circle, and the pairwise intersections
   * of boundary circles. Candidates outside any limit are discarded; ties go to the first in (x, y) order.
   */
  _nearestReachable(composition, target, node, annuli) {
    const base = this._nearestFeasible(composition, target, node);
    if (annuli.length === 0 || this._withinAnnuli(base.point, annuli)) return { ...base, reachLimited: false };
    const circles = annuli.flatMap((annulus) => [annulus.maxReach, annulus.minReach]
      .filter((radius) => radius > 0)
      .map((radius) => ({ cx: annulus.cx, cy: annulus.cy, radius })));
    let candidates = [];
    const status = composition.status;
    const descriptor = composition.effective;
    if (status === 'free') {
      for (const circle of circles) {
        let dx = target.x - circle.cx;
        let dy = target.y - circle.cy;
        let distance = Math.hypot(dx, dy);
        if (!(distance > 0)) {
          dx = node.x - circle.cx;
          dy = node.y - circle.cy;
          distance = Math.hypot(dx, dy);
          if (!(distance > 0)) {
            dx = Math.cos(node.index * GOLDEN_ANGLE);
            dy = Math.sin(node.index * GOLDEN_ANGLE);
            distance = 1;
          }
        }
        candidates.push({ x: circle.cx + (circle.radius * dx) / distance, y: circle.cy + (circle.radius * dy) / distance });
      }
      for (let i = 0; i < circles.length; i += 1) {
        for (let j = i + 1; j < circles.length; j += 1) {
          const a = circles[i];
          const b = circles[j];
          candidates.push(...intersectCircles(a.cx, a.cy, a.radius, b.cx, b.cy, b.radius).points);
        }
      }
    } else if (status === 'region' && descriptor.type === 'line') {
      for (const circle of circles) candidates.push(...intersectLineCircle(descriptor, circle.cx, circle.cy, circle.radius).points);
    } else if (status === 'region' && descriptor.type === 'ring') {
      for (const circle of circles) {
        candidates.push(...intersectCircles(descriptor.cx, descriptor.cy, descriptor.radius, circle.cx, circle.cy, circle.radius).points);
      }
    } else if (status === 'points') {
      candidates = composition.solutions.map((point) => ({ x: point.x, y: point.y }));
    }
    const allowed = (point) => {
      if (!this._withinAnnuli(point, annuli)) return false;
      if (status === 'region') return positionResidual(descriptor, point.x, point.y) <= CLAMP_TOLERANCE * Math.max(1, Math.abs(point.x), Math.abs(point.y));
      return true;
    };
    const feasible = sortSolutions(candidates.filter(allowed));
    if (feasible.length === 0) return null;
    let best = feasible[0];
    let bestDistance = Math.hypot(best.x - target.x, best.y - target.y);
    for (const point of feasible.slice(1)) {
      const distance = Math.hypot(point.x - target.x, point.y - target.y);
      if (distance < bestDistance) {
        best = point;
        bestDistance = distance;
      }
    }
    return {
      point: { x: best.x, y: best.y },
      kind: status === 'free' ? 'chain-reach' : base.kind,
      degreesOfFreedom: Math.max(0, base.degreesOfFreedom - 1),
      reachLimited: true,
    };
  }

  /** Pins the node at `point` with the session's interaction constraint, creating it on first use. */
  _setInteractionPin(session, point) {
    const { layers } = this._records.get(session.nodeId);
    const descriptor = { type: 'locked', x: point.x, y: point.y };
    const hadToken = session.token !== null;
    const previous = hadToken ? layers.temporary(session.token).descriptor : null;
    if (hadToken) layers.replaceTemporary(session.token, descriptor);
    else session.token = layers.addTemporary(descriptor, 'interaction', 'interaction');
    try {
      this._assertEdgeRulesAround(session.nodeId);
    } catch (error) {
      if (hadToken) layers.replaceTemporary(session.token, previous);
      else {
        layers.removeTemporary(session.token);
        session.token = null;
      }
      throw error;
    }
    this._reevaluateLocks([session.nodeId]);
  }

  /**
   * Starts dragging a node. The node is held (pinned by a temporary 'interaction' constraint) where
   * it is, so forces stop moving it, and everything else about its constraints is kept. Returns
   * `{ supported, limitation, position, freedom }`. A node whose parent can still move cannot be
   * dragged without inverse kinematics (Phase A4): `supported` is false with the reason, no
   * constraint is added, and later moves report the same limitation and change nothing.
   */
  beginInteraction(nodeId) {
    const record = this._record(nodeId);
    if (this._interactions.has(nodeId)) {
      throw new MotionEngineError('INTERACTION_ACTIVE', `"${nodeId}" already has an interaction in progress.`);
    }
    const { node } = record;
    const session = { nodeId, token: null, startTick: this._tickCount, start: { x: node.x, y: node.y }, moves: 0, supported: true, limitation: null };
    const limits = this._interactionLimits(nodeId, session);
    let freedom = null;
    if (limits.limitation) {
      session.supported = false;
      session.limitation = limits.limitation;
    } else {
      const composition = composeConstraints(limits.sources, { preferred: { x: node.x, y: node.y } });
      const nearest = composition.ok ? this._nearestReachable(composition, node, node, limits.annuli) : null;
      if (nearest) {
        freedom = { kind: nearest.kind, degreesOfFreedom: nearest.degreesOfFreedom };
        try {
          this._interactions.set(nodeId, session);
          this._setInteractionPin(session, nearest.point);
        } catch (error) {
          this._interactions.delete(nodeId);
          session.supported = false;
          session.limitation = { code: 'NO_FEASIBLE_POSITION', message: error.message, details: {} };
        }
      } else {
        session.supported = false;
        session.limitation = composition.ok
          ? {
            code: 'NO_FEASIBLE_POSITION',
            message: `No position allowed by the constraints on "${nodeId}" is within reach of every hard-edge chain it anchors.`,
            details: { chains: limits.annuli.map((annulus) => annulus.id) },
          }
          : {
            code: 'NO_FEASIBLE_POSITION',
            message: `The constraints on "${nodeId}" have no common position: ${composition.failedAt.reason}`,
            details: { failedAt: composition.failedAt.sourceId },
          };
      }
    }
    this._interactions.set(nodeId, session);
    const result = {
      nodeId, supported: session.supported, limitation: session.limitation, position: { x: node.x, y: node.y }, freedom,
    };
    this._emit('interaction', { type: 'begin', ...result });
    return result;
  }

  /**
   * Moves a dragged node toward (x, y) and says where it actually went. The requested position is
   * projected onto what the node may reach: its line or ring, the circle of a hard edge to a fixed
   * neighbor, or the point its lock pins it to, whichever apply together. If moving there would make a
   * hard edge below it impossible, the node stops at the furthest position along the path that keeps
   * every edge exact. Hard edges, layout constraints and locks are never broken to follow the pointer.
   *
   * @returns {{nodeId: string, supported: boolean, moved: boolean, requested: object, position: object,
   *   clamped: boolean, distance: number, reason: object|null, freedom: object|null, selection?: object,
   *   degenerate?: object}} `reason` is null when the request was met, else { code, message, limitedBy,
   *   details } with code USER_LOCK, LAYOUT_CONSTRAINT, EDGE_LENGTH, CHAIN_REACH, DESCENDANT_EDGE or NO_FEASIBLE_POSITION.
   *   When `supported` is false the reason is the inverse-kinematics limitation and nothing moved.
   */
  moveInteraction(nodeId, x, y) {
    const record = this._record(nodeId);
    const session = this._interactions.get(nodeId);
    if (!session) throw new MotionEngineError('NO_INTERACTION', `"${nodeId}" has no interaction in progress; call beginInteraction() first.`);
    if (!Number.isFinite(x) || !Number.isFinite(y) || typeof x !== 'number' || typeof y !== 'number') {
      throw new TypeError(`moveInteraction() requires finite numeric x and y; received (${String(x)}, ${String(y)}).`);
    }
    const { node } = record;
    const requested = { x, y };
    const before = { x: node.x, y: node.y };
    const result = (extra) => {
      const position = { x: node.x, y: node.y };
      const distance = Math.hypot(position.x - requested.x, position.y - requested.y);
      const report = {
        nodeId, supported: true, moved: Math.hypot(position.x - before.x, position.y - before.y) > 1e-12,
        requested, position, clamped: distance > CLAMP_TOLERANCE, distance, reason: null, freedom: null, ...extra,
      };
      session.moves += 1;
      this._emit('interaction', { type: 'move', ...report });
      return report;
    };

    const limits = this._interactionLimits(nodeId, session);
    if (limits.limitation || !session.supported) {
      const limitation = limits.limitation ?? session.limitation;
      return result({
        supported: false, clamped: false, reason: limitation, distance: Math.hypot(before.x - x, before.y - y),
      });
    }
    const composition = composeConstraints(limits.sources, { preferred: before });
    if (!composition.ok) {
      return result({
        clamped: true,
        reason: {
          code: 'NO_FEASIBLE_POSITION',
          message: `The constraints on "${nodeId}" have no common position, so it stays where it is: ${composition.failedAt.reason}`,
          limitedBy: [], details: { failedAt: composition.failedAt.sourceId },
        },
      });
    }

    let nearest = this._nearestReachable(composition, requested, node, limits.annuli);
    if (!nearest) {
      return result({
        clamped: true,
        reason: {
          code: 'NO_FEASIBLE_POSITION',
          message: `No position allowed by the constraints on "${nodeId}" is within reach of every hard-edge chain it anchors, so it stays where it is.`,
          limitedBy: [], details: { chains: limits.annuli.map((annulus) => annulus.id) },
        },
      });
    }
    const reachLimited = nearest.reachLimited;
    let check = this._subtreeCheck(nodeId, nearest.point);
    let descendant = null;
    if (!check.ok) {
      // Walk from where the node is toward the target: a coarse scan finds the first step that breaks
      // an edge below it, and bisection refines the last position that does not.
      const lerp = (t) => ({ x: before.x + (x - before.x) * t, y: before.y + (y - before.y) * t });
      const attempt = (t) => {
        const candidate = this._nearestReachable(composition, lerp(t), node, limits.annuli);
        if (!candidate) return { t, candidate, check: { ok: false, edgeId: null, childId: null, residual: Infinity } };
        return { t, candidate, check: this._subtreeCheck(nodeId, candidate.point) };
      };
      let good = attempt(0);
      let bad = { check };
      if (good.check.ok) {
        for (let step = 1; step <= PATH_STEPS; step += 1) {
          const tried = attempt(step / PATH_STEPS);
          if (tried.check.ok) good = tried;
          else {
            bad = tried;
            break;
          }
        }
        let low = good.t;
        let high = bad.t ?? 1;
        for (let iteration = 0; iteration < PATH_BISECTIONS; iteration += 1) {
          const middle = (low + high) / 2;
          const tried = attempt(middle);
          if (tried.check.ok) {
            low = middle;
            good = tried;
          } else {
            high = middle;
            bad = tried;
          }
        }
        nearest = good.candidate;
      } else {
        nearest = { ...nearest, point: { x: before.x, y: before.y } };
      }
      descendant = bad.check;
    }

    const violated = limits.sources
      .map((source) => ({ source, residual: positionResidual(source.descriptor, x, y) }))
      .filter(({ residual }) => residual > CLAMP_TOLERANCE);
    const limitedBy = violated.map(({ source, residual }) => ({
      id: source.id, layer: source.layer, type: source.descriptor.type, residual,
      ...(source.edgeId ? { edgeId: source.edgeId, neighborId: source.neighborId } : {}),
    }));
    const reachViolated = limits.annuli
      .map((annulus) => {
        const distance = Math.hypot(x - annulus.cx, y - annulus.cy);
        return { annulus, distance, excess: Math.max(0, distance - annulus.maxReach), shortfall: Math.max(0, annulus.minReach - distance) };
      })
      .filter(({ excess, shortfall }) => excess > CLAMP_TOLERANCE || shortfall > CLAMP_TOLERANCE);
    for (const { annulus, distance, excess, shortfall } of reachViolated) {
      limitedBy.push({
        id: annulus.id, layer: 'chain', type: 'annulus', residual: Math.max(excess, shortfall),
        neighborId: annulus.neighborId, edgeIds: annulus.edgeIds.slice(), distance,
      });
    }
    const layersViolated = new Set(limitedBy.map((entry) => entry.layer));
    const point = nearest.point;
    const clamped = Math.hypot(point.x - x, point.y - y) > CLAMP_TOLERANCE;
    let reason = null;
    if (descendant) {
      reason = {
        code: 'DESCENDANT_EDGE',
        message: `Moving "${nodeId}" further would make the hard edge "${descendant.edgeId}" to "${descendant.childId}" impossible, `
          + 'so it stopped at the last position that keeps every edge exact.',
        limitedBy, details: { edgeId: descendant.edgeId, childId: descendant.childId },
      };
    } else if (clamped) {
      const code = layersViolated.has('lock') ? 'USER_LOCK'
        : (layersViolated.has('base') || layersViolated.has('anchor') || layersViolated.has('temporary')) ? 'LAYOUT_CONSTRAINT'
          : layersViolated.has('edge') || !reachLimited ? 'EDGE_LENGTH' : 'CHAIN_REACH';
      const message = {
        USER_LOCK: `"${nodeId}" is locked, so it stays at its locked position.`,
        LAYOUT_CONSTRAINT: `"${nodeId}" can only move where its layout constraints, anchors and other operations allow.`,
        EDGE_LENGTH: `"${nodeId}" is held at the hard edge length from its fixed neighbor, so the request was projected onto that circle.`,
        CHAIN_REACH: `"${nodeId}" anchors a hard-edge chain that cannot reach the requested position, so it stopped at the nearest position `
          + 'the chain can reach with every edge exact.',
      }[code];
      const details = code !== 'CHAIN_REACH' ? {} : {
        chains: reachViolated.map(({ annulus, distance, excess, shortfall }) => ({
          chainId: annulus.id, neighborId: annulus.neighborId, chain: annulus.chain.slice(), edgeIds: annulus.edgeIds.slice(),
          requestedDistance: distance, minReach: annulus.minReach, maxReach: annulus.maxReach, excess, shortfall,
          status: excess > 0 ? 'unreachable' : 'too-close',
        })),
      };
      reason = { code, message, limitedBy, details };
    }

    if (point.x !== node.x || point.y !== node.y || session.token === null) {
      try {
        this._setInteractionPin(session, point);
      } catch (error) {
        return result({
          clamped: true,
          reason: { code: 'NO_FEASIBLE_POSITION', message: error.message, limitedBy, details: { rejected: error.code ?? error.name } },
        });
      }
    }
    return result({
      reason, freedom: { kind: nearest.kind, degreesOfFreedom: nearest.degreesOfFreedom },
      ...(nearest.selection ? { selection: nearest.selection } : {}),
      ...(nearest.degenerate ? { degenerate: nearest.degenerate } : {}),
    });
  }

  /**
   * Ends a drag. The interaction constraint is removed and nothing else is touched: the base, anchors,
   * other temporary constraints and the lock are exactly as they were. The node stays where it was
   * dropped, which satisfies them all. Locks are re-evaluated; one the drag had held back applies now.
   * Ownership is restored, not coordinates.
   */
  endInteraction(nodeId) {
    const record = this._record(nodeId);
    const session = this._interactions.get(nodeId);
    if (!session) throw new MotionEngineError('NO_INTERACTION', `"${nodeId}" has no interaction in progress.`);
    const { node, layers } = record;
    if (session.token !== null) layers.removeTemporary(session.token);
    this._interactions.delete(nodeId);
    const before = new Set([...this._interactions.values()].filter((other) => other.token !== null).map((other) => other.nodeId));
    const locks = this._reevaluateLocks([nodeId]);
    const suspended = [...before].filter((id) => this._interactions.get(id)?.token === null);
    const result = {
      nodeId,
      supported: session.supported,
      moves: session.moves,
      dependentsSuspended: suspended,
      position: { x: node.x, y: node.y },
      lock: this._lockStore.getLock(nodeId),
      locks: { activated: locks.activated, displaced: locks.displaced },
    };
    this._emit('interaction', { type: 'end', reason: 'ENDED', ...result });
    return result;
  }

  _addNode(input, index) {
    const unplaced = validateNodeInput(input, index);
    if (this._records.has(input.id)) {
      throw invalidConfiguration(`Node id "${input.id}" is used more than once.`);
    }
    const layers = this._newLayers(input.constraint);
    const node = this._nodeObjectFor(input);
    this._initializeNodeObject(node, index, unplaced, input.vx ?? 0, input.vy ?? 0, index);
    this._simNodes.push(node);
    this._records.set(node.id, { node, layers });
  }

  /** The caller's own object, or an engine-owned copy of its engine-relevant fields. */
  _nodeObjectFor(input) {
    if (this._ownership === 'caller') return input;
    const copy = { id: input.id, x: input.x, y: input.y };
    if (input.radius !== undefined) copy.radius = input.radius;
    return copy;
  }

  /** Writes the engine-owned fields; an unplaced node gets the phyllotaxis position of `slot`. */
  _initializeNodeObject(node, index, unplaced, vx, vy, slot) {
    node.index = index;
    node.vx = vx;
    node.vy = vy;
    if (unplaced) {
      const radius = INITIAL_RADIUS * Math.sqrt(0.5 + slot);
      node.x = radius * Math.cos(slot * GOLDEN_ANGLE);
      node.y = radius * Math.sin(slot * GOLDEN_ANGLE);
    }
  }

  _record(nodeId) {
    const record = this._records.get(nodeId);
    if (!record) throw new MotionEngineError('UNKNOWN_NODE', `No node has the id ${JSON.stringify(nodeId)}.`);
    return record;
  }

  /** Re-places every edge child, parents first, and projects all velocities. */
  _projectEdges(only = null) {
    this._refreshPlan();
    // After the plan changes, or while chains are present, everything is re-placed: an orientation
    // change can make any edge's placement depend on a different end.
    const all = only === null || this._planDirty || !this._plan.trivial;
    this._planDirty = false;
    if (all) this._projectChains(false);
    const sweep = this._plan.sweep;
    for (let slot = 0; slot < sweep.length; slot += 1) {
      const edge = sweep[slot];
      if (!all && !only.has(edge.id)) continue;
      const child = this._simNodes[this._sweepChildIdx[slot]];
      this._placeEdgeChild(edge, child.x, child.y, slot);
    }
    if (this._edges.length > 0) this._solveEdgeVelocities();
  }

  /**
   * Rebuilds the articulation plan from the nodes pinned now (layout, anchors, temporaries and
   * applied locks). Returns whether the plan's shape changed.
   *
   * The plan depends only on the edges, the node order and which nodes are pinned or free, never on
   * where they are, so a move of a pin that is already in place (a drag) reuses the previous plan.
   */
  _refreshPlan() {
    const nodes = this._simNodes;
    const count = nodes.length;
    const recordList = this._recordList;
    const states = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      const type = recordList[i].layers.effective.type;
      states[i] = type === 'locked' ? 1 : type === 'free' ? 2 : 0;
    }
    const key = this._planKey;
    if (key !== null && key.edges === this._edges && key.nodes === nodes && key.states.length === count) {
      let same = true;
      for (let i = 0; i < count; i += 1) {
        if (key.states[i] !== states[i]) {
          same = false;
          break;
        }
      }
      if (same) return false;
    }
    const plan = buildArticulationPlan({
      edges: this._edges,
      adjacency: this._forestIndex().adjacency,
      sweep: this._sweep,
      indexOf: (id) => this._records.get(id).node.index,
      isAnchor: (id) => this._records.get(id).layers.effective.type === 'locked',
      isFree: (id) => this._records.get(id).layers.effective.type === 'free',
    });
    const previous = this._plan;
    const changed = previous === null || previous.trivial !== plan.trivial || previous.signature !== plan.signature;
    this._plan = plan;
    this._planKey = { edges: this._edges, nodes, states };
    if (changed) {
      this._planDirty = true;
      const live = new Set(plan.chains.map((chain) => chain.id));
      for (const id of [...this._chainStates.keys()]) if (!live.has(id)) this._chainStates.delete(id);
    }
    this._indexPlan();
    this._rebuildIntegrationOrder();
    return changed;
  }

  /** Node indices of every oriented edge, and the edge slot and chain membership of every node, so hot loops need no id lookups. */
  _indexPlan() {
    const count = this._simNodes.length;
    const sweep = this._plan.sweep;
    this._sweepParentIdx = new Int32Array(sweep.length);
    this._sweepChildIdx = new Int32Array(sweep.length);
    this._slotOfIndex = new Int32Array(count).fill(-1);
    for (let slot = 0; slot < sweep.length; slot += 1) {
      this._sweepParentIdx[slot] = this._records.get(sweep[slot].parent).node.index;
      this._sweepChildIdx[slot] = this._records.get(sweep[slot].child).node.index;
      this._slotOfIndex[this._sweepChildIdx[slot]] = slot;
    }
    this._chainOfIndex = new Uint8Array(count);
    for (const id of this._plan.chainOf.keys()) this._chainOfIndex[this._records.get(id).node.index] = 1;
    const edges = this._edges;
    this._edgeEndIdx = new Int32Array(2 * edges.length);
    for (let e = 0; e < edges.length; e += 1) {
      this._edgeEndIdx[2 * e] = this._records.get(edges[e].parent).node.index;
      this._edgeEndIdx[2 * e + 1] = this._records.get(edges[e].child).node.index;
    }
  }

  _rebuildRecordList() {
    this._recordList = this._simNodes.map((node) => this._records.get(node.id));
  }

  _rebuildIntegrationOrder() {
    const sources = [];
    for (let i = 0; i < this._simNodes.length; i += 1) if (this._slotOfIndex[i] < 0) sources.push(this._simNodes[i]);
    this._sourceCount = sources.length;
    for (let slot = 0; slot < this._sweepChildIdx.length; slot += 1) sources.push(this._simNodes[this._sweepChildIdx[slot]]);
    this._integrationOrder = sources;
  }

  /** Solves every chain for its anchors' current positions. In a tick, the interior has just stepped freely. */
  _projectChains(inTick) {
    for (const chain of this._plan.chains) this._solveChainPositions(chain, inTick);
  }

  /**
   * Places a chain's interior between its anchors with every link exact (chainSolver.js), starting
   * from where the interior is now. A chain at, or within CHAIN_LIMITS.nearSingular of, a reach
   * bound, and a chain of two links (one interior node, two constraints), cannot move while its
   * anchors stay where they are: it is marked rigid and its interior velocity is zero. A failed
   * solve is recorded as an edge conflict for every link; it is never reported as satisfied.
   */
  _solveChainPositions(chain, inTick) {
    const [a, b] = chain.anchors.map((id) => this._records.get(id).node);
    const interior = chain.interior.map((id) => this._records.get(id).node);
    const previous = this._chainStates.get(chain.id);
    const result = solveChain({
      anchorA: { x: a.x, y: a.y },
      anchorB: { x: b.x, y: b.y },
      lengths: chain.lengths,
      current: interior.map((node) => ({ x: node.x, y: node.y })),
      selection: interior.length === 1 ? this._selectionFor(interior[0].id) : {},
      bendSign: previous?.bendSign ?? null,
    });
    const statistics = this._ikStatistics;
    statistics.solves += 1;
    statistics.iterations += result.iterations;
    statistics.steps += result.steps;
    statistics.maxIterations = Math.max(statistics.maxIterations, result.iterations);
    if (result.ok) statistics.maxResidual = Math.max(statistics.maxResidual, result.residual);
    else statistics.failures += 1;

    result.positions.forEach((point, index) => {
      interior[index].x = point.x;
      interior[index].y = point.y;
    });
    const reach = result.reach;
    const rigidReason = !result.ok ? 'unsolved'
      : reach.singular ? `singular-${reach.singular}`
        : interior.length === 1 ? 'two-link'
          : reach.nearSingular ? `near-singular-${reach.nearSingular}` : null;
    if (rigidReason) statistics.rigid += 1;
    const lastSolve = Object.freeze({
      ok: result.ok, method: result.method, iterations: result.iterations, steps: result.steps, halvings: result.halvings,
      residual: result.residual, tick: this._tickCount, inTick,
      ...(result.code ? { code: result.code, message: result.message } : {}),
      ...(result.selection ? { selection: result.selection } : {}),
    });
    this._chainStates.set(chain.id, { bendSign: result.bendSign, rigid: rigidReason !== null, rigidReason, lastSolve });
    for (const link of chain.links) {
      this._edgeStates.set(link.id, Object.freeze({
        classification: 'chain', chainId: chain.id, solutionCount: null, conflict: !result.ok,
      }));
      if (!result.ok) {
        const from = this._records.get(link.parent).node;
        const to = this._records.get(link.child).node;
        this._edgeConflictEvents.push({
          edgeId: link.id,
          tick: this._tickCount,
          residual: Math.abs(Math.hypot(to.x - from.x, to.y - from.y) - link.length),
          chainId: chain.id,
          code: result.code,
        });
      }
    }
  }

  /**
   * Places an edge child relative to its parent's current position. Among
   * several solutions, the one nearest (preferredX, preferredY) wins; ties go
   * to the first in (x, y) order. With no solution, the child stays on its own
   * constraint at the closest approach and the conflict is recorded.
   */
  _placeEdgeChild(edge, preferredX, preferredY, slot = -1) {
    const parent = slot >= 0 ? this._simNodes[this._sweepParentIdx[slot]] : this._records.get(edge.parent).node;
    const childRecord = slot >= 0 ? this._recordList[this._sweepChildIdx[slot]] : this._records.get(edge.child);
    const child = childRecord.node;
    const placement = this._edgePlacement(edge, parent.x, parent.y, childRecord, preferredX, preferredY);

    if (placement.kind === 'articulated') {
      if (placement.degenerate) this._degenerateProjections.push({ nodeId: child.id, tick: this._tickCount, edgeId: edge.id });
      child.x = placement.x;
      child.y = placement.y;
    } else if (placement.kind === 'ring-redundant') {
      this._assignProjectedState(child, placement.descriptor, preferredX, preferredY, child.vx, child.vy);
    } else {
      child.x = placement.x;
      child.y = placement.y;
      child.vx = 0;
      child.vy = 0;
      if (placement.kind === 'conflict') {
        this._edgeConflictEvents.push({
          edgeId: edge.id,
          tick: this._tickCount,
          residual: Math.abs(Math.hypot(child.x - parent.x, child.y - parent.y) - edge.length),
        });
      }
    }
    this._edgeStates.set(edge.id, Object.freeze(placement.state));
  }

  /**
   * Where an edge child goes for a parent at (parentX, parentY), without changing anything, so an
   * interaction can try a move before making it. `kind` is 'articulated', 'ring-redundant' (the
   * child's ring already satisfies the edge), 'solution' or 'conflict' (no position satisfies both).
   * With several solutions the child's direction preference (if any) decides, then continuity.
   */
  _edgePlacement(edge, parentX, parentY, childRecord, preferredX, preferredY) {
    const child = childRecord.node;
    const descriptor = childRecord.layers.effective;
    const result = classifyEdgeGeometry(descriptor, parentX, parentY, edge.length, COMPATIBILITY_TOLERANCE);
    const state = { classification: result.classification, solutionCount: result.solutions.length, conflict: false };

    if (result.classification === 'articulated') {
      let dx = preferredX - parentX;
      let dy = preferredY - parentY;
      let distance = Math.hypot(dx, dy);
      let degenerate = false;
      if (distance === 0) {
        const angle = child.index * GOLDEN_ANGLE;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        distance = 1;
        degenerate = true;
      }
      return {
        kind: 'articulated', descriptor, state, degenerate,
        x: parentX + edge.length * (dx / distance), y: parentY + edge.length * (dy / distance),
      };
    }
    if (result.classification === 'redundant' && descriptor.type === 'ring') {
      const projected = projectPosition(descriptor, preferredX, preferredY, child.index * GOLDEN_ANGLE);
      return { kind: 'ring-redundant', descriptor, state, degenerate: projected.degenerate, x: projected.x, y: projected.y };
    }
    if (result.solutions.length > 0) {
      let chosen = result.solutions[0];
      if (result.solutions.length > 1) {
        const choice = selectSolution(result.solutions, { preferred: { x: preferredX, y: preferredY }, ...this._selectionFor(child.id) });
        chosen = choice.selected;
        state.selection = choice.explanation;
      }
      return { kind: 'solution', descriptor, state, degenerate: false, x: chosen.x, y: chosen.y };
    }
    const approach = closestEdgeApproach(descriptor, parentX, parentY, edge.length);
    state.conflict = true;
    return { kind: 'conflict', descriptor, state, degenerate: false, x: approach.x, y: approach.y };
  }

  /** Removes each articulated child's radial velocity relative to its parent (`articulated[i]` is 1 for such children). */
  _projectEdgeVelocities(articulated) {
    const sweep = this._plan.sweep;
    const nodes = this._simNodes;
    for (let slot = 0; slot < sweep.length; slot += 1) {
      const childIndex = this._sweepChildIdx[slot];
      if (articulated[childIndex] === 0) continue;
      const parent = nodes[this._sweepParentIdx[slot]];
      const child = nodes[childIndex];
      const length = sweep[slot].length;
      const nx = (child.x - parent.x) / length;
      const ny = (child.y - parent.y) / length;
      const radial = (child.vx - parent.vx) * nx + (child.vy - parent.vy) * ny;
      child.vx -= radial * nx;
      child.vy -= radial * ny;
    }
  }

  /**
   * One integration step for an edge child. An articulated child turns about
   * its parent by (relative tangential speed / length) and is re-placed at the
   * edge length from the parent's new position, so its angle is always derived
   * from the current geometry rather than accumulated.
   */
  _stepEdgeChild(edge, slot, before) {
    const parent = this._simNodes[this._sweepParentIdx[slot]];
    const childRecord = this._recordList[this._sweepChildIdx[slot]];
    const child = childRecord.node;
    const descriptor = childRecord.layers.effective;
    if (descriptor.type === 'free' && this._edgeStates.get(edge.id).classification === 'articulated') {
      const c = child.index;
      const p = parent.index;
      const angle = Math.atan2(before.py[c] - before.py[p], before.px[c] - before.px[p]);
      const speed = -(before.pvx[c] - before.pvx[p]) * Math.sin(angle) + (before.pvy[c] - before.pvy[p]) * Math.cos(angle);
      const nextAngle = angle + speed / edge.length;
      const cos = Math.cos(nextAngle);
      const sin = Math.sin(nextAngle);
      child.x = parent.x + edge.length * cos;
      child.y = parent.y + edge.length * sin;
      child.vx = parent.vx - speed * sin;
      child.vy = parent.vy + speed * cos;
      return;
    }
    const stepped = stepAlongConstraint(descriptor, child.x, child.y, before.pvx[child.index], before.pvy[child.index]);
    this._assignProjectedState(child, descriptor, stepped.x, stepped.y, stepped.vx, stepped.vy);
    this._placeEdgeChild(edge, child.x, child.y, slot);
  }

  _applyEffectiveDescriptor({ node, layers }) {
    // Composed layers pick between two intersection points by the node's current position.
    layers.recompose({ x: node.x, y: node.y }, this._selectionFor(node.id));
    this._assignProjectedState(node, layers.effective, node.x, node.y, node.vx, node.vy);
  }

  _assignProjectedState(node, descriptor, x, y, vx, vy) {
    const position = projectPosition(descriptor, x, y, node.index * GOLDEN_ANGLE);
    if (position.degenerate) this._degenerateProjections.push({ nodeId: node.id, tick: this._tickCount });
    const velocity = projectVelocity(descriptor, position.x, position.y, vx, vy);
    node.x = position.x;
    node.y = position.y;
    node.vx = velocity.vx;
    node.vy = velocity.vy;
  }

  _projectVelocitiesAfterForce(forceName) {
    const nodes = this._simNodes;
    const recordList = this._recordList;
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!Number.isFinite(node.vx) || !Number.isFinite(node.vy)) {
        throw new MotionEngineError(
          'NON_FINITE_VELOCITY',
          `Force "${forceName}" left node "${node.id}" with a non-finite velocity (${node.vx}, ${node.vy}).`,
        );
      }
      const descriptor = recordList[i].layers.effective;
      switch (descriptor.type) {
        case 'free':
          break;
        case 'axisX':
          node.vx = 0;
          break;
        case 'axisY':
          node.vy = 0;
          break;
        case 'locked':
          node.vx = 0;
          node.vy = 0;
          break;
        case 'ring':
          projectRingVelocityInPlace(descriptor, node.x, node.y, node.vx, node.vy, node);
          break;
        default: {
          const velocity = projectVelocity(descriptor, node.x, node.y, node.vx, node.vy);
          node.vx = velocity.vx;
          node.vy = velocity.vy;
        }
      }
    }
    if (this._edges.length > 0) this._solveEdgeVelocities();
  }

  /**
   * Exact velocity projection for the hard-edge forest.
   *
   * Every node has unit mass, and each articulated edge is a rigid rod that
   * can push or pull only along itself. The result is the permitted velocity
   * closest in kinetic energy to the forces' result (Gauss's principle), so
   * momentum exchanged between parent and child is conserved instead of
   * propelling the subtree, and tangential motion is never altered.
   *
   * A leaf-to-root pass gives each subtree a 2x2 effective inertia and
   * momentum as seen from its root; a root-to-leaf pass then applies the rod
   * impulses. A child fixed by an intersection, a locked node, and every node
   * without an articulated parent edge start their own subtree, with velocity
   * restricted to their own constraint. "Parent" here is the end an edge is
   * placed from in the articulation plan, which for a re-rooted piece is the
   * original child.
   *
   * Chain interiors (Phase A4) are solved together between the passes: with
   * M_i the effective inertia of interior node i and everything hanging from
   * it, and v_free_i = M_i^-1 p_i, the permitted velocity is
   * v = v_free + M^-1 J^T lambda with (J M^-1 J^T) lambda = -J v_free, where
   * row k of J is u_k . (v_{k+1} - v_k) and anchors have v = 0. That system
   * is tridiagonal (chainSolver.solveLinkSystem). A rigid chain has v = 0.
   */
  _solveEdgeVelocities() {
    const nodes = this._simNodes;
    const count = nodes.length;
    if (!this._edgeSolveBuffers || this._edgeSolveBuffers.mxx.length !== count) {
      this._edgeSolveBuffers = {
        mxx: new Float64Array(count), mxy: new Float64Array(count), myy: new Float64Array(count),
        px: new Float64Array(count), py: new Float64Array(count),
        stiffness: new Float64Array(count), free: new Float64Array(count),
        nx: new Float64Array(count), ny: new Float64Array(count),
        cvx: new Float64Array(count), cvy: new Float64Array(count),
        articulated: new Uint8Array(count),
      };
    }
    const { mxx, mxy, myy, px, py, stiffness, free, nx, ny, cvx, cvy, articulated } = this._edgeSolveBuffers;
    const { sweep, chains } = this._plan;
    const sweepParent = this._sweepParentIdx;
    const sweepChild = this._sweepChildIdx;
    const sourceCount = this._sourceCount;
    for (let i = 0; i < count; i += 1) {
      const node = nodes[i];
      mxx[i] = 1;
      mxy[i] = 0;
      myy[i] = 1;
      px[i] = node.vx;
      py[i] = node.vy;
      articulated[i] = 0;
    }
    for (let slot = 0; slot < sweep.length; slot += 1) {
      if (this._edgeStates.get(sweep[slot].id).classification === 'articulated') articulated[sweepChild[slot]] = 1;
    }

    // Leaf-to-root: the integration order is the sources, then the edge children parents first.
    for (let slot = sweep.length - 1; slot >= 0; slot -= 1) {
      const i = sweepChild[slot];
      if (articulated[i] === 0) continue;
      const node = nodes[i];
      const parent = nodes[sweepParent[slot]];
      const length = sweep[slot].length;
      const ux = (node.x - parent.x) / length;
      const uy = (node.y - parent.y) / length;
      const det = mxx[i] * myy[i] - mxy[i] * mxy[i];
      const ax = (myy[i] * ux - mxy[i] * uy) / det;
      const ay = (mxx[i] * uy - mxy[i] * ux) / det;
      const fx = (myy[i] * px[i] - mxy[i] * py[i]) / det;
      const fy = (mxx[i] * py[i] - mxy[i] * px[i]) / det;
      const k = 1 / (ux * ax + uy * ay);
      const u = ux * fx + uy * fy;
      nx[i] = ux;
      ny[i] = uy;
      stiffness[i] = k;
      free[i] = u;
      const p = parent.index;
      mxx[p] += k * ux * ux;
      mxy[p] += k * ux * uy;
      myy[p] += k * uy * uy;
      px[p] += k * u * ux;
      py[p] += k * u * uy;
    }

    if (chains.length > 0) {
      const solve = (index, bx, by) => {
        const det = mxx[index] * myy[index] - mxy[index] * mxy[index];
        return [(myy[index] * bx - mxy[index] * by) / det, (mxx[index] * by - mxy[index] * bx) / det];
      };
      for (const chain of chains) this._solveChainVelocities(chain, solve, cvx, cvy);
    }

    const order = this._integrationOrder;
    const chainOfIndex = this._chainOfIndex;
    const recordList = this._recordList;
    for (let position = 0; position < order.length; position += 1) {
      const node = order[position];
      const i = node.index;
      if (articulated[i] === 1) {
        const parent = nodes[sweepParent[position - sourceCount]];
        const impulse = stiffness[i] * (parent.vx * nx[i] + parent.vy * ny[i] - free[i]);
        const bx = px[i] + impulse * nx[i];
        const by = py[i] + impulse * ny[i];
        const det = mxx[i] * myy[i] - mxy[i] * mxy[i];
        node.vx = (myy[i] * bx - mxy[i] * by) / det;
        node.vy = (mxx[i] * by - mxy[i] * bx) / det;
        continue;
      }
      if (chainOfIndex[i] === 1) {
        node.vx = cvx[i];
        node.vy = cvy[i];
        continue;
      }
      const descriptor = recordList[i].layers.effective;
      let fixedByEdge = false;
      if (position >= sourceCount) {
        const state = this._edgeStates.get(sweep[position - sourceCount].id);
        fixedByEdge = !(state.classification === 'redundant' && descriptor.type === 'ring');
      }
      if (descriptor.type === 'locked' || fixedByEdge) {
        node.vx = 0;
        node.vy = 0;
      } else if (descriptor.type === 'free') {
        const det = mxx[i] * myy[i] - mxy[i] * mxy[i];
        node.vx = (myy[i] * px[i] - mxy[i] * py[i]) / det;
        node.vy = (mxx[i] * py[i] - mxy[i] * px[i]) / det;
      } else {
        // One permitted direction t: the subtree moves as s * t.
        const [tx, ty] = permittedDirection(descriptor, node.x, node.y);
        const inertia = tx * (mxx[i] * tx + mxy[i] * ty) + ty * (mxy[i] * tx + myy[i] * ty);
        const speed = (tx * px[i] + ty * py[i]) / inertia;
        node.vx = speed * tx;
        node.vy = speed * ty;
      }
    }
    // Clears rounding so each articulated edge has no radial relative velocity.
    this._projectEdgeVelocities(articulated);
  }

  /** The permitted velocity of a chain's interior, written to (cvx, cvy) by node index. */
  _solveChainVelocities(chain, solve, cvx, cvy) {
    const { mxx, mxy, myy, px, py } = this._edgeSolveBuffers;
    const nodes = chain.path.map((id) => this._records.get(id).node);
    const links = chain.links.length;
    const state = this._chainStates.get(chain.id);
    const zero = () => {
      for (let k = 1; k < links; k += 1) {
        cvx[nodes[k].index] = 0;
        cvy[nodes[k].index] = 0;
      }
    };
    if (!state || state.rigid) {
      zero();
      return;
    }
    if (!this._chainBuffers || this._chainBuffers.size < links) {
      const size = Math.max(links, 2 * (this._chainBuffers?.size ?? 0));
      this._chainBuffers = {
        size,
        ux: new Float64Array(size), uy: new Float64Array(size), rhs: new Float64Array(size), lambda: new Float64Array(size),
        minv: new Float64Array(3 * (size + 1)), fx: new Float64Array(size + 1), fy: new Float64Array(size + 1),
        scratch: createChainScratch(size),
      };
    }
    const { ux, uy, rhs, lambda, minv, fx, fy, scratch } = this._chainBuffers;
    for (let k = 0; k < links; k += 1) {
      const dx = nodes[k + 1].x - nodes[k].x;
      const dy = nodes[k + 1].y - nodes[k].y;
      const length = Math.hypot(dx, dy);
      ux[k] = dx / length;
      uy[k] = dy / length;
    }
    for (const end of [0, links]) {
      minv[3 * end] = 0;
      minv[3 * end + 1] = 0;
      minv[3 * end + 2] = 0;
      fx[end] = 0;
      fy[end] = 0;
    }
    for (let k = 1; k < links; k += 1) {
      const i = nodes[k].index;
      const det = mxx[i] * myy[i] - mxy[i] * mxy[i];
      minv[3 * k] = myy[i] / det;
      minv[3 * k + 1] = -mxy[i] / det;
      minv[3 * k + 2] = mxx[i] / det;
      [fx[k], fy[k]] = solve(i, px[i], py[i]);
    }
    for (let k = 0; k < links; k += 1) rhs[k] = -(ux[k] * (fx[k + 1] - fx[k]) + uy[k] * (fy[k + 1] - fy[k]));
    // Views of the shared buffers sized to this chain.
    const view = (array) => array.subarray(0, links);
    const ok = solveLinkSystem(links, view(ux), view(uy), minv.subarray(0, 3 * (links + 1)), view(rhs), view(lambda), {
      lower: scratch.lower.subarray(0, links), diag: scratch.diag.subarray(0, links), upper: scratch.upper.subarray(0, links),
      work: scratch.work.subarray(0, links), residual: scratch.residual.subarray(0, links), correction: scratch.correction.subarray(0, links),
    });
    if (!ok) {
      state.rigid = true;
      state.rigidReason = 'singular-velocity-system';
      zero();
      return;
    }
    for (let k = 1; k < links; k += 1) {
      const gx = lambda[k - 1] * ux[k - 1] - lambda[k] * ux[k];
      const gy = lambda[k - 1] * uy[k - 1] - lambda[k] * uy[k];
      const o = 3 * k;
      cvx[nodes[k].index] = fx[k] + minv[o] * gx + minv[o + 1] * gy;
      cvy[nodes[k].index] = fy[k] + minv[o + 1] * gx + minv[o + 2] * gy;
    }
  }
}

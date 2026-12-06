const DEFAULT_ITERATIONS = 32;
const DEFAULT_TOLERANCE = 0.01;
const GEOMETRY_EPSILON = 1e-9;

function finiteCoordinate(value) {
  return Number.isFinite(value) ? value : 0;
}

function nodeMobility(node, lockedXNodes = new Map()) {
  return {
    x: Number.isFinite(node.fx) || lockedXNodes.has(node.id) ? 0 : 1,
    y: Number.isFinite(node.fy) ? 0 : 1,
  };
}

function constraintEndpoints(constraint, nodeById) {
  const source = typeof constraint.source === 'object'
    ? constraint.source
    : nodeById.get(constraint.sourceId ?? constraint.source);
  const target = typeof constraint.target === 'object'
    ? constraint.target
    : nodeById.get(constraint.targetId ?? constraint.target);
  return { source, target };
}

function fixedXEndpoint(constraint, nodeById) {
  return typeof constraint.node === 'object'
    ? constraint.node
    : nodeById.get(constraint.nodeId);
}

function endpointDistance(source, target) {
  return Math.hypot(
    finiteCoordinate(target.x) - finiteCoordinate(source.x),
    finiteCoordinate(target.y) - finiteCoordinate(source.y),
  );
}

function constraintNormal(source, target, lockedXNodes) {
  const dx = finiteCoordinate(target.x) - finiteCoordinate(source.x);
  const dy = finiteCoordinate(target.y) - finiteCoordinate(source.y);
  const distance = Math.hypot(dx, dy);
  if (distance > GEOMETRY_EPSILON) {
    return { x: dx / distance, y: dy / distance, distance };
  }

  const sourceMobility = nodeMobility(source, lockedXNodes);
  const targetMobility = nodeMobility(target, lockedXNodes);
  const xMobility = sourceMobility.x + targetMobility.x;
  return {
    x: xMobility > 0 ? 1 : 0,
    y: xMobility > 0 ? 0 : 1,
    distance,
  };
}

function projectFixedX(constraint, nodeById, tolerance) {
  const node = fixedXEndpoint(constraint, nodeById);
  if (!node) return { corrected: false };
  if (Number.isFinite(node.fx) && Math.abs(node.fx - constraint.targetX) > tolerance) {
    return { corrected: false };
  }
  const error = Math.abs(finiteCoordinate(node.x) - constraint.targetX);
  if (error > tolerance) node.x = constraint.targetX;
  node.vx = 0;
  return { corrected: error > tolerance };
}

function projectRigidDistance(constraint, nodeById, tolerance, lockedXNodes) {
  const { source, target } = constraintEndpoints(constraint, nodeById);
  if (!source || !target) return { corrected: false };

  const sourceMobility = nodeMobility(source, lockedXNodes);
  const targetMobility = nodeMobility(target, lockedXNodes);
  let normal = constraintNormal(source, target, lockedXNodes);
  let denominator =
    sourceMobility.x * normal.x ** 2 +
    sourceMobility.y * normal.y ** 2 +
    targetMobility.x * normal.x ** 2 +
    targetMobility.y * normal.y ** 2;
  if (denominator <= GEOMETRY_EPSILON
    && normal.distance < constraint.targetLength
    && sourceMobility.y + targetMobility.y > 0) {
    normal = { ...normal, x: 0, y: 1 };
    denominator = sourceMobility.y + targetMobility.y;
  }

  const error = normal.distance - constraint.targetLength;
  if (Math.abs(error) <= tolerance || (normal.distance === 0 && constraint.targetLength === 0)) {
    return { corrected: false };
  }
  if (denominator <= GEOMETRY_EPSILON) return { corrected: false };

  const sourceX = error * sourceMobility.x * normal.x / denominator;
  const sourceY = error * sourceMobility.y * normal.y / denominator;
  const targetX = -error * targetMobility.x * normal.x / denominator;
  const targetY = -error * targetMobility.y * normal.y / denominator;

  source.x = finiteCoordinate(source.x) + sourceX;
  source.y = finiteCoordinate(source.y) + sourceY;
  target.x = finiteCoordinate(target.x) + targetX;
  target.y = finiteCoordinate(target.y) + targetY;
  if (Number.isFinite(source.fx)) source.x = source.fx;
  if (Number.isFinite(source.fy)) source.y = source.fy;
  if (Number.isFinite(target.fx)) target.x = target.fx;
  if (Number.isFinite(target.fy)) target.y = target.fy;
  return { corrected: true };
}

function correctRigidVelocity(constraint, nodeById, lockedXNodes) {
  const { source, target } = constraintEndpoints(constraint, nodeById);
  if (!source || !target) return;
  const normal = constraintNormal(source, target, lockedXNodes);
  if (normal.distance <= GEOMETRY_EPSILON) return;
  const sourceMobility = nodeMobility(source, lockedXNodes);
  const targetMobility = nodeMobility(target, lockedXNodes);
  const denominator =
    sourceMobility.x * normal.x ** 2 +
    sourceMobility.y * normal.y ** 2 +
    targetMobility.x * normal.x ** 2 +
    targetMobility.y * normal.y ** 2;
  if (denominator <= GEOMETRY_EPSILON) return;

  const relativeNormalVelocity =
    ((Number.isFinite(target.vx) ? target.vx : 0) - (Number.isFinite(source.vx) ? source.vx : 0)) * normal.x +
    ((Number.isFinite(target.vy) ? target.vy : 0) - (Number.isFinite(source.vy) ? source.vy : 0)) * normal.y;
  source.vx = (Number.isFinite(source.vx) ? source.vx : 0)
    + relativeNormalVelocity * sourceMobility.x * normal.x / denominator;
  source.vy = (Number.isFinite(source.vy) ? source.vy : 0)
    + relativeNormalVelocity * sourceMobility.y * normal.y / denominator;
  target.vx = (Number.isFinite(target.vx) ? target.vx : 0)
    - relativeNormalVelocity * targetMobility.x * normal.x / denominator;
  target.vy = (Number.isFinite(target.vy) ? target.vy : 0)
    - relativeNormalVelocity * targetMobility.y * normal.y / denominator;
}

function normalizedConstraint(constraint, index) {
  const type = constraint.type;
  const nodeIds = type === 'fixedX'
    ? [constraint.nodeId]
    : [constraint.sourceId, constraint.targetId];
  const fallbackId = type === 'fixedX'
    ? `fixedX:${constraint.nodeId}:${index}`
    : `rigidDistance:${constraint.sourceId}:${constraint.targetId}:${index}`;
  return {
    ...constraint,
    id: constraint.id || fallbackId,
    nodeIds,
    tolerance: Number.isFinite(constraint.tolerance)
      ? Math.max(0, constraint.tolerance)
      : DEFAULT_TOLERANCE,
    provenance: constraint.provenance || null,
  };
}

function baseDiagnostic(constraint, status, reason, actualValue, absoluteError, conflictIds = []) {
  const prescribed = constraint.type === 'fixedX'
    ? { targetX: constraint.targetX }
    : { targetLength: constraint.targetLength };
  return {
    id: constraint.id,
    type: constraint.type,
    nodeIds: [...constraint.nodeIds],
    prescribed,
    actualValue,
    absoluteError,
    tolerance: constraint.tolerance,
    status,
    reason,
    conflictConstraintIds: [...conflictIds],
    scientificResolution: {
      status: constraint.status === 'unresolved' ? 'unresolved' : 'resolved',
      reason: constraint.status === 'unresolved' ? constraint.reason || null : null,
      provenance: constraint.provenance || null,
    },
    sourceId: constraint.sourceId,
    targetId: constraint.targetId,
    nodeId: constraint.nodeId,
    resolvedTemporalDifference: constraint.resolvedTemporalDifference,
    resolvedTemporalValue: constraint.resolvedTemporalValue,
    temporalUnit: constraint.temporalUnit,
    treeMaintenanceEligible: constraint.treeMaintenanceEligible === true,
    interpretation: constraint.interpretation,
    provenance: constraint.provenance,
    referenceTime: constraint.referenceTime,
    pixelsPerTemporalUnit: constraint.pixelsPerTemporalUnit,
    xOrigin: constraint.xOrigin,
    targetLength: constraint.targetLength,
    targetX: constraint.targetX,
  };
}

export class GeometricConstraintSolver {
  constructor({
    iterations = DEFAULT_ITERATIONS,
    tolerance = DEFAULT_TOLERANCE,
  } = {}) {
    this.iterations = Math.max(1, Math.floor(iterations));
    this.tolerance = Math.max(0, Number(tolerance));
    this.constraints = [];
    this.diagnostics = [];
    this.summary = null;
    this.solveCount = 0;
    this.rigidTreeInitialized = false;
    this.initializationPasses = 0;
    this.maintenancePasses = 0;
  }

  setConstraints(constraints = []) {
    this.constraints = constraints.map((constraint, index) => ({
      ...normalizedConstraint(constraint, index),
      tolerance: Number.isFinite(constraint.tolerance)
        ? Math.max(0, constraint.tolerance)
        : this.tolerance,
    }));
    this.diagnostics = [];
    this.summary = null;
    this.rigidTreeInitialized = false;
    return this;
  }

  solve(nodes = []) {
    this.solveCount++;
    const nodeById = new Map(nodes.map(node => [node.id, node]));
    const validation = this._validateConstraints(nodeById);
    const activeConstraints = validation.activeConstraints;
    const lockedXNodes = validation.lockedXNodes;

    const rigidConstraints = activeConstraints.filter(item => item.type === 'rigidDistance');
    if (rigidConstraints.length > 0 && this._isRigidConstraintForest(rigidConstraints, nodeById)) {
      if (!this.rigidTreeInitialized) {
        this._initializeRigidArmature(rigidConstraints, nodeById);
      }
      for (const constraint of activeConstraints.filter(item => item.type === 'fixedX')) {
        projectFixedX(constraint, nodeById, this.tolerance);
      }
      const traversal = this._maintainRigidTree(rigidConstraints, nodeById, lockedXNodes);
      for (const constraint of activeConstraints.filter(item => item.type === 'fixedX')) {
        projectFixedX(constraint, nodeById, this.tolerance);
      }
      for (const constraint of rigidConstraints) {
        correctRigidVelocity(constraint, nodeById, lockedXNodes);
      }
      const diagnosticById = new Map(
        validation.diagnostics.map(diagnostic => [diagnostic.id, diagnostic])
      );
      for (const constraint of activeConstraints) {
        const error = this._constraintError(constraint, nodeById);
        const satisfied = error !== null && error <= constraint.tolerance;
        diagnosticById.set(constraint.id, this._finalDiagnostic(
          constraint,
          nodeById,
          satisfied ? 'satisfied' : 'unsatisfied',
          error,
          satisfied ? null : 'Rigid tree maintenance did not converge within its numerical tolerance.'
        ));
      }
      this.diagnostics = this.constraints.map(constraint =>
        diagnosticById.get(constraint.id)
      );
      const converged = activeConstraints.every(constraint =>
        this._constraintError(constraint, nodeById) <= constraint.tolerance
      );
      this.summary = this._buildSummary(traversal.traversalCount, converged);
      return this.constraints.some(constraint => constraint.type === 'fixedX')
        ? this.getCombinedDiagnostics()
        : this.getRigidDistanceDiagnostics();
    }
    let iterationCount = 0;
    let converged = activeConstraints.length === 0
      ? validation.diagnostics.every(diagnostic => diagnostic.status === 'unresolved')
      : false;

    for (; iterationCount < this.iterations; iterationCount++) {
      let corrected = false;
      for (const constraint of activeConstraints.filter(item => item.type === 'fixedX')) {
        const result = projectFixedX(constraint, nodeById, this.tolerance);
        corrected ||= result.corrected;
      }
      for (const constraint of activeConstraints.filter(item => item.type === 'rigidDistance')) {
        const result = projectRigidDistance(
          constraint, nodeById, this.tolerance, lockedXNodes
        );
        corrected ||= result.corrected;
      }
      for (const constraint of activeConstraints) {
        if (constraint.type === 'fixedX') {
          projectFixedX(constraint, nodeById, this.tolerance);
        }
      }
      const solved = activeConstraints.every(constraint =>
        this._constraintError(constraint, nodeById) <= constraint.tolerance
      );
      if (solved && !corrected) {
        converged = true;
        iterationCount++;
        break;
      }
      if (solved) {
        converged = true;
        iterationCount++;
        break;
      }
    }

    for (const constraint of activeConstraints) {
      if (constraint.type === 'rigidDistance') {
        correctRigidVelocity(constraint, nodeById, lockedXNodes);
      }
    }

    const diagnosticById = new Map(
      validation.diagnostics.map(diagnostic => [diagnostic.id, diagnostic])
    );
    for (const constraint of activeConstraints) {
      const error = this._constraintError(constraint, nodeById);
      const satisfied = error !== null && error <= constraint.tolerance;
      diagnosticById.set(constraint.id, this._finalDiagnostic(
        constraint, nodeById, satisfied ? 'satisfied' : 'unsatisfied', error,
        satisfied ? null : 'Constraint did not converge within its numerical tolerance.'
      ));
    }

    this.diagnostics = this.constraints.map(constraint => diagnosticById.get(constraint.id));
    this.summary = this._buildSummary(iterationCount, converged);
    return this.constraints.some(constraint => constraint.type === 'fixedX')
      ? this.getCombinedDiagnostics()
      : this.getRigidDistanceDiagnostics();
  }

  _isRigidConstraintForest(rigidConstraints, nodeById) {
    if (!rigidConstraints.every(constraint => constraint.treeMaintenanceEligible === true)) {
      return false;
    }
    const adjacency = new Map();
    for (const constraint of rigidConstraints) {
      const { source, target } = constraintEndpoints(constraint, nodeById);
      if (!source || !target) return false;
      if (!adjacency.has(source.id)) adjacency.set(source.id, new Set());
      if (!adjacency.has(target.id)) adjacency.set(target.id, new Set());
      adjacency.get(source.id).add(target.id);
      adjacency.get(target.id).add(source.id);
    }

    const visited = new Set();
    let componentCount = 0;
    let componentNodes = 0;
    let componentEdges = 0;
    for (const start of adjacency.keys()) {
      if (visited.has(start)) continue;
      componentCount++;
      let nodesInComponent = 0;
      let edgesInComponent = 0;
      const stack = [[start, null]];
      while (stack.length) {
        const [id, parent] = stack.pop();
        if (visited.has(id)) continue;
        visited.add(id);
        nodesInComponent++;
        for (const neighbor of adjacency.get(id) || []) {
          if (neighbor === parent) continue;
          edgesInComponent++;
          stack.push([neighbor, id]);
        }
      }
      componentNodes += nodesInComponent;
      componentEdges += edgesInComponent;
      if (edgesInComponent !== nodesInComponent - 1) return false;
    }
    return componentCount >= 1
      && rigidConstraints.length === componentEdges;
  }

  _initializeRigidArmature(rigidConstraints, nodeById) {
    if (this.rigidTreeInitialized) return 0;
    let initialized = 0;
    for (const constraint of rigidConstraints) {
      const { source, target } = constraintEndpoints(constraint, nodeById);
      if (!source || !target) continue;
      const sourceConditional = Number.isFinite(source.temporalConditionalPosition)
        ? source.temporalConditionalPosition
        : null;
      const targetConditional = Number.isFinite(target.temporalConditionalPosition)
        ? target.temporalConditionalPosition
        : null;
      if (sourceConditional !== null && !Number.isFinite(source.fx)) {
        source.x = -sourceConditional;
        source.y = 0;
        initialized++;
      }
      if (targetConditional !== null && !Number.isFinite(target.fx)) {
        target.x = -targetConditional;
        target.y = 0;
        initialized++;
      }
    }
    this.rigidTreeInitialized = true;
    this.initializationPasses = 1;
    return initialized;
  }

  _maintainRigidTree(rigidConstraints, nodeById, lockedXNodes) {
    const adjacency = new Map();
    for (const constraint of rigidConstraints) {
      const { source, target } = constraintEndpoints(constraint, nodeById);
      if (!source || !target) continue;
      if (!adjacency.has(source.id)) adjacency.set(source.id, []);
      if (!adjacency.has(target.id)) adjacency.set(target.id, []);
      adjacency.get(source.id).push({ node: target, constraint });
      adjacency.get(target.id).push({ node: source, constraint });
    }

    const visited = new Set();
    let traversalCount = 0;
    for (const startId of adjacency.keys()) {
      if (visited.has(startId)) continue;
      const stack = [[nodeById.get(startId), null]];
      while (stack.length) {
        const [node, parent] = stack.pop();
        if (!node || visited.has(node.id)) continue;
        visited.add(node.id);
        for (const edge of adjacency.get(node.id) || []) {
          const child = edge.node;
          if (visited.has(child.id)) continue;
          const targetLength = edge.constraint.targetLength;
          if (!Number.isFinite(targetLength) || targetLength < 0) continue;
          if (targetLength === 0) {
            if (!Number.isFinite(child.fx) && !lockedXNodes.has(child.id)) {
              child.x = node.x;
            }
            if (!Number.isFinite(child.fy)) child.y = node.y;
            traversalCount++;
          } else {
            const dx = finiteCoordinate(child.x) - finiteCoordinate(node.x);
            const dy = finiteCoordinate(child.y) - finiteCoordinate(node.y);
            const currentDistance = Math.hypot(dx, dy);
            let ux;
            let uy;
            if (currentDistance > GEOMETRY_EPSILON) {
              ux = dx / currentDistance;
              uy = dy / currentDistance;
            } else {
              ux = 1;
              uy = 0;
            }
            const nextX = finiteCoordinate(node.x) + ux * targetLength;
            const nextY = finiteCoordinate(node.y) + uy * targetLength;
            if (!Number.isFinite(child.fx)) child.x = nextX;
            if (!Number.isFinite(child.fy)) child.y = nextY;
            if (lockedXNodes.has(child.id)) child.x = lockedXNodes.get(child.id);
            traversalCount++;
          }
          stack.push([child, node]);
        }
      }
    }
    this.maintenancePasses = 1;
    return { traversalCount, traversalPasses: 1 };
  }

  getDiagnostics() {
    if (!this.summary) this.summary = this._buildSummary(0, true);
    return this.summary;
  }

  getCombinedDiagnostics() {
    const summary = this.getDiagnostics();
    const rigidDistance = this.getRigidDistanceDiagnostics();
    return {
      ...rigidDistance,
      ...summary,
      edges: rigidDistance.edges,
      rigidDistance,
      fixedX: this.getFixedXDiagnostics(),
    };
  }

  getRigidDistanceDiagnostics() {
    const summary = this.getDiagnostics();
    const edges = summary.constraints.filter(constraint => constraint.type === 'rigidDistance')
      .map(constraint => ({
        ...constraint,
        actualLength: constraint.actualValue,
        absoluteError: constraint.absoluteError,
      }));
    return {
      tolerance: this.tolerance,
      solveCount: this.solveCount,
      initializationPasses: this.initializationPasses,
      maintenancePasses: this.maintenancePasses,
      initializationPasses: this.initializationPasses,
      maintenancePasses: this.maintenancePasses,
      iterations: summary.iterations,
      constrainedEdgeCount: edges.filter(edge =>
        edge.status === 'satisfied' || edge.status === 'unsatisfied'
      ).length,
      unresolvedEdgeCount: edges.filter(edge => edge.status === 'unresolved').length,
      satisfiedConstraintCount: edges.filter(edge => edge.status === 'satisfied').length,
      unsatisfiedConstraintCount: edges.filter(edge =>
        edge.status === 'unsatisfied' || edge.status === 'invalid' || edge.status === 'incompatible'
      ).length,
      maximumError: Math.max(0, ...edges.map(edge => edge.absoluteError).filter(Number.isFinite)),
      representativeErrors: edges.filter(edge => edge.status !== 'satisfied' && edge.status !== 'unresolved')
        .sort((a, b) => (b.absoluteError ?? 0) - (a.absoluteError ?? 0))
        .slice(0, 5)
        .map(edge => ({
          id: edge.id,
          sourceId: edge.sourceId,
          targetId: edge.targetId,
          absoluteError: edge.absoluteError,
          status: edge.status,
          reason: edge.reason,
        })),
      converged: summary.converged,
      iterationLimitReached: summary.iterationLimitReached,
      edges,
    };
  }

  getFixedXDiagnostics() {
    const summary = this.getDiagnostics();
    const nodes = summary.constraints.filter(constraint => constraint.type === 'fixedX')
      .map(constraint => ({
        ...constraint,
        actualX: constraint.actualValue,
        absoluteXError: constraint.absoluteError,
      }));
    const constrained = nodes.filter(node => node.status !== 'unresolved' && node.status !== 'invalid');
    return {
      tolerance: this.tolerance,
      iterations: summary.iterations,
      totalEligibleNodeCount: constrained.length,
      constrainedNodeCount: constrained.length,
      unresolvedNodeCount: nodes.filter(node => node.status === 'unresolved').length,
      satisfiedNodeCount: nodes.filter(node => node.status === 'satisfied').length,
      unsatisfiedNodeCount: nodes.filter(node =>
        node.status === 'unsatisfied' || node.status === 'invalid' || node.status === 'incompatible'
      ).length,
      maximumCoordinateError: Math.max(0, ...nodes.map(node => node.absoluteXError).filter(Number.isFinite)),
      converged: summary.converged,
      iterationLimitReached: summary.iterationLimitReached,
      nodes,
    };
  }

  _validateConstraints(nodeById) {
    const diagnostics = [];
    const activeConstraints = [];
    const lockedXNodes = new Map();
    const statusByNode = new Map();
    const fixedXByNode = new Map();
    const rigidByEndpoints = new Map();

    for (const constraint of this.constraints) {
      if (constraint.type !== 'rigidDistance' && constraint.type !== 'fixedX') {
        diagnostics.push(baseDiagnostic(
          constraint, 'invalid', `Unsupported constraint type: ${constraint.type}.`,
          null, null
        ));
      } else if (constraint.status === 'unresolved') {
        diagnostics.push(this._finalDiagnostic(
          constraint, nodeById, 'unresolved',
          null, constraint.reason || 'Scientific input is unresolved.'
        ));
      } else if (constraint.type === 'fixedX'
        && (!Number.isFinite(constraint.targetX) || !constraint.nodeId)) {
        diagnostics.push(baseDiagnostic(
          constraint, 'invalid', 'Fixed-X constraint requires a node and finite target X.',
          null, null
        ));
      } else if (constraint.type === 'rigidDistance'
        && (!constraint.sourceId || !constraint.targetId
          || !Number.isFinite(constraint.targetLength)
          || constraint.targetLength < 0)) {
        diagnostics.push(baseDiagnostic(
          constraint, 'invalid', 'Rigid-distance constraint requires endpoints and a finite non-negative target length.',
          null, null
        ));
      } else {
        const endpointMissing = constraint.nodeIds.some(nodeId => !nodeById.has(nodeId));
        if (endpointMissing) {
          diagnostics.push(baseDiagnostic(
            constraint, 'invalid', 'One or more affected nodes are absent from the active simulation.',
            null, null
          ));
        } else {
          activeConstraints.push(constraint);
          if (constraint.type === 'fixedX') {
            const list = fixedXByNode.get(constraint.nodeId) || [];
            list.push(constraint);
            fixedXByNode.set(constraint.nodeId, list);
          } else {
            const key = [...constraint.nodeIds].sort().join('|');
            const list = rigidByEndpoints.get(key) || [];
            list.push(constraint);
            rigidByEndpoints.set(key, list);
          }
        }
      }
    }

    const incompatibleIds = new Map();
    for (const [nodeId, constraints] of fixedXByNode) {
      const distinctTargets = [...new Set(constraints.map(constraint => constraint.targetX))];
      if (distinctTargets.length > 1) {
        for (const constraint of constraints) {
          incompatibleIds.set(constraint.id, {
            reason: `Node ${nodeId} has conflicting fixed-X targets: ${distinctTargets.join(', ')}.`,
            conflictIds: constraints.map(item => item.id),
          });
        }
      }
    }
    for (const constraints of rigidByEndpoints.values()) {
      const distinctLengths = [...new Set(constraints.map(constraint => constraint.targetLength))];
      if (distinctLengths.length > 1) {
        for (const constraint of constraints) {
          incompatibleIds.set(constraint.id, {
            reason: `The same endpoint pair has conflicting rigid lengths: ${distinctLengths.join(', ')}.`,
            conflictIds: constraints.map(item => item.id),
          });
        }
      }
    }
    for (const constraint of activeConstraints.filter(item => item.type === 'fixedX')) {
      const node = fixedXEndpoint(constraint, nodeById);
      if (!incompatibleIds.has(constraint.id)
        && Number.isFinite(node.fx)
        && Math.abs(node.fx - constraint.targetX) > constraint.tolerance) {
        incompatibleIds.set(constraint.id, {
          reason: `Pinned X ${node.fx} conflicts with temporal X ${constraint.targetX}.`,
          conflictIds: [constraint.id],
        });
      }
      statusByNode.set(constraint.nodeId, constraint);
    }

    for (const constraint of activeConstraints.filter(item => item.type === 'fixedX')) {
      if (!incompatibleIds.has(constraint.id)) {
        lockedXNodes.set(constraint.nodeId, constraint.targetX);
      }
    }

    for (const constraint of activeConstraints.filter(item => item.type === 'rigidDistance')) {
      const { source, target } = constraintEndpoints(constraint, nodeById);
      const sourceX = lockedXNodes.get(source.id);
      const targetX = lockedXNodes.get(target.id);
      if (Number.isFinite(sourceX) && Number.isFinite(targetX)
        && Math.abs(sourceX - targetX) > constraint.targetLength + constraint.tolerance) {
        const conflictIds = [
          constraint.id,
          statusByNode.get(source.id)?.id,
          statusByNode.get(target.id)?.id,
        ].filter(Boolean);
        incompatibleIds.set(constraint.id, {
          reason: 'Fixed X coordinates have horizontal separation greater than the rigid edge length.',
          conflictIds,
        });
      }
      if (Number.isFinite(source.fx) && Number.isFinite(source.fy)
        && Number.isFinite(target.fx) && Number.isFinite(target.fy)) {
        const actual = endpointDistance(source, target);
        if (Math.abs(actual - constraint.targetLength) > constraint.tolerance) {
          incompatibleIds.set(constraint.id, {
            reason: 'Both endpoints are pinned at an incompatible separation.',
            conflictIds: [constraint.id],
          });
        }
      }
    }

    const solvableConstraints = [];
    for (const constraint of activeConstraints) {
      const conflict = incompatibleIds.get(constraint.id);
      if (conflict) {
        diagnostics.push(baseDiagnostic(
          constraint, 'incompatible', conflict.reason,
          this._actualValue(constraint, nodeById),
          this._constraintError(constraint, nodeById),
          conflict.conflictIds
        ));
      } else {
        solvableConstraints.push(constraint);
      }
    }
    return { activeConstraints: solvableConstraints, lockedXNodes, diagnostics };
  }

  _constraintError(constraint, nodeById) {
    if (constraint.type === 'fixedX') {
      const node = fixedXEndpoint(constraint, nodeById);
      return node ? Math.abs(finiteCoordinate(node.x) - constraint.targetX) : null;
    }
    const { source, target } = constraintEndpoints(constraint, nodeById);
    return source && target
      ? Math.abs(endpointDistance(source, target) - constraint.targetLength)
      : null;
  }

  _actualValue(constraint, nodeById) {
    if (constraint.type === 'fixedX') {
      return fixedXEndpoint(constraint, nodeById)?.x ?? null;
    }
    const { source, target } = constraintEndpoints(constraint, nodeById);
    return source && target ? endpointDistance(source, target) : null;
  }

  _finalDiagnostic(constraint, nodeById, status, error, reason) {
    const actualValue = this._actualValue(constraint, nodeById);
    const diagnostic = baseDiagnostic(
      constraint, status, reason, actualValue, error, []
    );
    if (constraint.type === 'fixedX') {
      diagnostic.actualX = actualValue;
      diagnostic.absoluteXError = error;
    } else {
      diagnostic.actualLength = actualValue;
    }
    return diagnostic;
  }

  _buildSummary(iterationCount, converged) {
    const counts = {
      activeConstraintCount: 0,
      satisfiedConstraintCount: 0,
      unresolvedConstraintCount: 0,
      invalidConstraintCount: 0,
      incompatibleConstraintCount: 0,
      unsatisfiedConstraintCount: 0,
    };
    const byType = {};
    for (const constraint of this.diagnostics) {
      byType[constraint.type] ||= {
        total: 0, active: 0, satisfied: 0, unresolved: 0,
        invalid: 0, incompatible: 0, unsatisfied: 0,
      };
      byType[constraint.type].total++;
      if (constraint.status === 'satisfied'
        || constraint.status === 'unsatisfied'
        || constraint.status === 'incompatible') {
        byType[constraint.type].active++;
      }
      if (constraint.status === 'satisfied') byType[constraint.type].satisfied++;
      if (constraint.status === 'unresolved') byType[constraint.type].unresolved++;
      if (constraint.status === 'invalid') byType[constraint.type].invalid++;
      if (constraint.status === 'incompatible') byType[constraint.type].incompatible++;
      if (constraint.status === 'unsatisfied') byType[constraint.type].unsatisfied++;
    }
    for (const diagnostic of this.diagnostics) {
      if (diagnostic.status !== 'unresolved' && diagnostic.status !== 'invalid') {
        counts.activeConstraintCount++;
      }
      if (diagnostic.status === 'satisfied') counts.satisfiedConstraintCount++;
      if (diagnostic.status === 'unresolved') counts.unresolvedConstraintCount++;
      if (diagnostic.status === 'invalid') counts.invalidConstraintCount++;
      if (diagnostic.status === 'incompatible') counts.incompatibleConstraintCount++;
      if (diagnostic.status === 'unsatisfied') counts.unsatisfiedConstraintCount++;
    }
    const maximumError = Math.max(
      0,
      ...this.diagnostics.map(item => item.absoluteError).filter(Number.isFinite)
    );
    return {
      tolerance: this.tolerance,
      solveCount: this.solveCount,
      iterationLimit: this.iterations,
      iterations: iterationCount,
      iterationLimitReached: iterationCount >= this.iterations
        && !converged,
      converged,
      maximumError,
      maximumConstraintError: maximumError,
      ...counts,
      activeConstraintsByType: Object.fromEntries(
        Object.entries(byType).map(([type, countsByStatus]) => [type, countsByStatus.active])
      ),
      statusCountsByType: byType,
      constraints: this.diagnostics.map(item => ({ ...item })),
    };
  }
}

export {
  DEFAULT_TOLERANCE as GEOMETRIC_CONSTRAINT_TOLERANCE,
};

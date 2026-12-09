export class ProgressiveTaxonomyGraph {
  constructor(component) {
    this.componentId = component.componentId;
    this.rootNodeId = component.componentId;
    this.hypothesisId = component.componentId;
    this.nodeMap = new Map();
    this.edgeMap = new Map();
    this.pendingChildren = new Map();
    this.samplingPlans = new Map();
    this.addNode(component.root);
  }

  addNode(node) {
    if (!node?.id) throw new Error('Progressive taxonomy node requires an ID');
    const existing = this.nodeMap.get(node.id);
    if (existing) {
      return existing;
    }
    const copy = {
      ...node,
      children: [],
      childCount: Number(node.childCount) || 0,
    };
    this.nodeMap.set(copy.id, copy);
    this.edgeMap.set(copy.id, []);
    if (copy.parentId && this.nodeMap.has(copy.parentId)) {
      const siblings = this.edgeMap.get(copy.parentId);
      if (!siblings.includes(copy.id)) siblings.push(copy.id);
    } else if (copy.parentId) {
      if (!this.pendingChildren.has(copy.parentId)) {
        this.pendingChildren.set(copy.parentId, []);
      }
      this.pendingChildren.get(copy.parentId).push(copy.id);
    }
    this.edgeMap.get(copy.id).push(...(this.pendingChildren.get(copy.id) || []));
    this.pendingChildren.delete(copy.id);
    return copy;
  }

  addNodes(nodes) {
    for (const node of nodes) this.addNode(node);
  }

  getNode(nodeId) {
    const node = this.nodeMap.get(nodeId);
    if (!node) throw new Error(`Node not found: ${nodeId}`);
    return { ...node, children: [...node.children] };
  }

  hasNode(nodeId) {
    return this.nodeMap.has(nodeId);
  }

  getNodes() {
    return new Map(Array.from(this.nodeMap, ([id, node]) => [
      id,
      { ...node, children: [...node.children] },
    ]));
  }

  getParent(nodeId) {
    if (!this.nodeMap.has(nodeId)) throw new Error(`Node not found: ${nodeId}`);
    return this.nodeMap.get(nodeId).parentId || null;
  }

  getChildren(nodeId) {
    if (!this.nodeMap.has(nodeId)) throw new Error(`Node not found: ${nodeId}`);
    return [...(this.edgeMap.get(nodeId) || [])];
  }

  getRoot() {
    return this.rootNodeId;
  }

  hasUnloadedChildren(nodeId) {
    const node = this.nodeMap.get(nodeId);
    return Boolean(node && this.getChildren(nodeId).length < node.childCount);
  }

  setSamplingBranchTerminals(ancestorId, branchTerminals) {
    this.samplingPlans.set(ancestorId, branchTerminals.map(branch => ({
      childId: branch.childId,
      terminals: [...branch.terminals],
    })));
  }

  getSamplingBranchTerminals(ancestorId) {
    const plan = this.samplingPlans.get(ancestorId);
    if (!plan) return null;
    return plan.map(branch => ({
      childId: branch.childId,
      terminals: [...branch.terminals],
    }));
  }

  getPathToRoot(nodeId) {
    if (!this.nodeMap.has(nodeId)) throw new Error(`Node not found: ${nodeId}`);
    const path = [];
    let current = nodeId;
    const visited = new Set();
    while (current && !visited.has(current)) {
      visited.add(current);
      path.push(current);
      current = this.nodeMap.get(current)?.parentId || null;
    }
    return path;
  }
}

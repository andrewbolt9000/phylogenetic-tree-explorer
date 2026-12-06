/**
 * Source-faithful projection of the CoL Base tetrapod classification.
 *
 * This model is intentionally separate from PhyloGraph and phylogenetic
 * hypotheses. It preserves a forest and creates component projections only
 * when a component is opened.
 */
export class TaxonomyForest {
  constructor({ classificationId, releaseId, placements, nameUsages }) {
    this.classificationId = classificationId;
    this.releaseId = releaseId;
    this.placements = new Map();
    this.usageByPlacementId = new Map();
    this.usageById = new Map();
    this.childrenByPlacementId = new Map();

    for (const usage of nameUsages) {
      this.usageById.set(usage.id, usage);
      if (usage.classificationPlacementId) {
        this.usageByPlacementId.set(usage.classificationPlacementId, usage);
      }
    }

    for (const placement of placements) {
      this.placements.set(placement.id, { ...placement });
      this.childrenByPlacementId.set(placement.id, []);
    }
    for (const placement of placements) {
      if (placement.parentPlacementId &&
          this.childrenByPlacementId.has(placement.parentPlacementId)) {
        this.childrenByPlacementId
          .get(placement.parentPlacementId)
          .push(placement.id);
      }
    }

    this.componentMap = this._buildComponents();
  }

  _buildComponents() {
    const components = new Map();
    for (const placement of this.placements.values()) {
      if (placement.parentPlacementId !== null &&
          placement.parentPlacementId !== undefined) {
        continue;
      }
      const descendants = this._collectSubtree(placement.id);
      const usage = this.usageByPlacementId.get(placement.id);
      const acceptedDescendants = descendants.filter(id => {
        if (id === placement.id) return false;
        const usage = this.usageByPlacementId.get(id);
        return usage?.status === 'accepted';
      }).length;
      const parentResolution = placement.parentResolution ||
        (placement.parentPlacementId ? 'resolved' : 'outside_package');
      components.set(placement.id, {
        componentId: placement.id,
        componentTopPlacementId: placement.id,
        name: usage?.scientificName || placement.displayName || 'Unnamed component',
        rank: usage?.rank || placement.rank || null,
        sourceRecordId: placement.sourceRecordId || null,
        sourceParentRecordId: usage?.sourceParentRecordId ||
          placement.sourceParentRecordId || null,
        parentResolution,
        placementCount: descendants.length,
        acceptedDescendantCount: acceptedDescendants,
        knownMissingParent:
          placement.sourceParentRecordId === 'V2' ||
          usage?.sourceParentRecordId === 'V2'
            ? 'V2'
            : null,
        outsideRetainedPackage:
          parentResolution === 'outside_package' ||
          placement.sourceParentRecordId === '8VVWB',
      });
    }
    return components;
  }

  getComponents() {
    return Array.from(this.componentMap.values())
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getComponent(componentId) {
    return this.componentMap.get(componentId) || null;
  }

  _collectSubtree(topId) {
    const result = [];
    const stack = [topId];
    const seen = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      result.push(id);
      for (const childId of this.childrenByPlacementId.get(id) || []) {
        stack.push(childId);
      }
    }
    return result;
  }

  _isNavigableUsage(usage) {
    return usage?.status === 'accepted' || usage?.status === 'provisional';
  }

  buildComponentProjection(componentId) {
    const component = this.componentMap.get(componentId);
    if (!component) {
      throw new Error(`Unknown CoL component: ${componentId}`);
    }

    const componentIds = new Set(this._collectSubtree(componentId));
    const navigable = new Set();

    for (const id of componentIds) {
      const usage = this.usageByPlacementId.get(id);
      if (this._isNavigableUsage(usage)) {
        navigable.add(id);
        let current = this.placements.get(id)?.parentPlacementId;
        while (current && componentIds.has(current)) {
          navigable.add(current);
          current = this.placements.get(current)?.parentPlacementId;
        }
      }
    }

    const nodes = [];
    const links = [];
    for (const id of navigable) {
      const placement = this.placements.get(id);
      const usage = this.usageByPlacementId.get(id);
      if (!placement || !usage) continue;

      const acceptedChildren = (this.childrenByPlacementId.get(id) || [])
        .filter(childId => navigable.has(childId));
      const contextual =
        usage.status !== 'accepted' && usage.status !== 'provisional';
      nodes.push({
        id,
        type: acceptedChildren.length ? 'internal' : 'terminal',
        parentId: placement.parentPlacementId || null,
        taxonId: usage.mappedConceptId || usage.id,
        label: usage.scientificName || placement.displayName,
        scientificName: usage.scientificName || placement.displayName,
        commonName: null,
        rank: usage.rank || placement.rank,
        sourceStatus: usage.sourceStatus || usage.status,
        cladoVisionStatus: usage.status,
        contextual,
        taxonomyKind: 'classification-placement',
        placement,
        usage,
      });
    }

    for (const node of nodes) {
      if (node.parentId && navigable.has(node.parentId)) {
        links.push({
          sourceId: node.parentId,
          targetId: node.id,
          source: node.parentId,
          target: node.id,
        });
      }
    }

    const byId = new Map(nodes.map(node => [node.id, node]));
    for (const usage of this.usageById.values()) {
      if (usage.status !== 'synonym' || !usage.acceptedNameUsageId) continue;
      const acceptedUsage = this.usageById.get(usage.acceptedNameUsageId);
      const placementId = acceptedUsage?.classificationPlacementId;
      if (!placementId || !byId.has(placementId)) continue;
      const node = byId.get(placementId);
      node.synonyms = [...(node.synonyms || []), usage];
    }

    return {
      component,
      nodes,
      links,
      forestPlacementCount: this.placements.size,
    };
  }

  getPlacementDetails(placementId) {
    const placement = this.placements.get(placementId);
    if (!placement) return null;
    const usage = this.usageByPlacementId.get(placementId);
    const synonyms = [];
    if (usage) {
      for (const candidate of this.usageById.values()) {
        if (candidate.status === 'synonym' &&
            candidate.acceptedNameUsageId === usage.id) {
          synonyms.push(candidate);
        }
      }
    }
    return { placement, usage: usage || null, synonyms };
  }
}

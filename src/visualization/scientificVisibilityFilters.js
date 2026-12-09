function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isUsableDirectPhyloPicAssociation(record, withdrawals = new Set()) {
  const associations = record?.directImageAssociations
    || (Array.isArray(record) ? record : []);
  return associations.some(association =>
    association?.type === 'direct' &&
    association?.rightsAssessment?.status === 'included' &&
    isNonEmptyString(association?.localPath) &&
    !withdrawals.has(association.imageId)
  );
}

export function isUsableWikipediaSummary(record) {
  if (!record || typeof record !== 'object') return false;
  if (record.matchStatus !== 'matched') return false;
  if (record.matchEvidence?.disambiguation === true) return false;
  return isNonEmptyString(record.extract) &&
    isNonEmptyString(record.canonicalUrl || record.sourceUrl);
}

export function isAcceptedExactCorrespondence(record) {
  if (!record || typeof record !== 'object') return false;
  const status = record.review_status ?? record.reviewStatus ?? record.status;
  const relationshipType =
    record.relationship_type ?? record.relationshipType;
  return record.exact === true &&
    status === 'accepted' &&
    (
      relationshipType === 'terminal_representation' ||
      relationshipType === 'clade_correspondence'
    ) &&
    isNonEmptyString(record.taxonomyPlacementId ?? record.taxonomy_placement_id) &&
    isNonEmptyString(record.phylogenyNodeId ?? record.phylogeny_node_id);
}

export function classifySharedRepresentation({
  terminalIds = [],
  records = [],
  coverageComplete = false,
  viewType,
}) {
  const acceptedTargetIds = new Set();
  const unresolvedTargetIds = new Set();
  const absentTargetIds = new Set();
  const unknownTargetIds = new Set();
  const recordsByTarget = new Map();

  for (const record of records) {
    const targetId = viewType === 'taxonomy'
      ? record.taxonomyPlacementId ?? record.taxonomy_placement_id
      : record.phylogenyNodeId ?? record.phylogeny_node_id;
    if (!isNonEmptyString(targetId)) continue;
    if (!recordsByTarget.has(targetId)) recordsByTarget.set(targetId, []);
    recordsByTarget.get(targetId).push(record);
  }

  for (const terminalId of terminalIds) {
    const matching = recordsByTarget.get(terminalId) || [];
    if (matching.some(record => isAcceptedExactCorrespondence(record))) {
      acceptedTargetIds.add(terminalId);
      continue;
    }
    if (matching.some(record => {
      const status =
        record.review_status ?? record.reviewStatus ?? record.status;
      return ['unreviewed', 'candidate', 'provisional', 'unresolved', 'pending']
        .includes(status);
    })) {
      unresolvedTargetIds.add(terminalId);
      continue;
    }
    if (matching.some(record => {
      const status =
        record.review_status ?? record.reviewStatus ?? record.status;
      return status === 'rejected';
    })) {
      absentTargetIds.add(terminalId);
      continue;
    }
    if (coverageComplete) {
      absentTargetIds.add(terminalId);
    } else {
      unknownTargetIds.add(terminalId);
    }
  }

  return {
    acceptedTargetIds,
    unresolvedTargetIds,
    absentTargetIds,
    unknownTargetIds,
  };
}

export function intersectTargetSets(targetSets) {
  const active = targetSets.filter(set => set instanceof Set);
  if (active.length === 0) return new Set();
  const smallest = active.reduce((left, right) =>
    left.size <= right.size ? left : right
  );
  return new Set([...smallest].filter(nodeId =>
    active.every(set => set.has(nodeId))
  ));
}

export function buildAncestorClosure(graph, targetNodeIds) {
  const visible = new Set();
  for (const targetId of targetNodeIds || []) {
    if (!graph?.getNodes?.().has(targetId)) continue;
    let currentId = targetId;
    while (currentId) {
      visible.add(currentId);
      currentId = graph.getParent(currentId);
    }
  }
  return visible;
}

export function projectScientificVisibility(graph, activeTargetSets) {
  const qualifyingTargets = activeTargetSets.length === 0
    ? null
    : intersectTargetSets(activeTargetSets);
  if (qualifyingTargets === null) {
    return {
      enabled: false,
      qualifyingTargetIds: null,
      visibleNodeIds: null,
      ancestorOnlyIds: new Set(),
      empty: false,
    };
  }
  const visibleNodeIds = buildAncestorClosure(graph, qualifyingTargets);
  return {
    enabled: true,
    qualifyingTargetIds: new Set(qualifyingTargets),
    visibleNodeIds,
    ancestorOnlyIds: new Set(
      [...visibleNodeIds].filter(nodeId => !qualifyingTargets.has(nodeId))
    ),
    empty: qualifyingTargets.size === 0,
  };
}

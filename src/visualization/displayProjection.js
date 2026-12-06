/**
 * Display-only helpers for taxonomy labels, adjusted ages, and unary-chain
 * projections. These helpers never modify the scientific graph or data records.
 */

import {
  resolveNodeAgeLabel,
  resolvePersistentNodeIdentity,
  resolveNodeTaxonomyLabel,
  resolveNodeTemporalPosition,
  TEMPORAL_DISTANCE_BINDING,
  TAXONOMY_LABEL_BINDING,
} from '../scientific/ResolvedScientificInputs.js';

export function getTaxonomyLabel(
  correspondences = [],
  reviewDecisions = [],
  nodeId = 'taxonomy-label',
  selectedSource = null
) {
  const normalizedCorrespondences = (correspondences || []).map(item => ({
    ...item,
    rank: typeof item?.rank === 'string' && item.rank.trim() ? item.rank : 'unranked',
    concept: item?.concept || (item?.provider && item?.release
      ? {
          kind: 'provider_name_usage',
          provider: item.provider,
          source_release: item.release,
          rank: typeof item?.rank === 'string' && item.rank.trim() ? item.rank : 'unranked',
          name: typeof item?.name === 'string' ? item.name : null,
        }
      : null),
  }));
  const resolved = resolveNodeTaxonomyLabel({
    nodeId,
    nodeType: 'internal',
    correspondenceEvidence: {
      nodes: {
        [nodeId]: { correspondences: normalizedCorrespondences },
      },
      review_decisions: reviewDecisions,
    },
    binding: selectedSource?.key
      ? {
          ...TAXONOMY_LABEL_BINDING,
          sourceSelection: {
            provider: selectedSource.key,
            release: selectedSource.release,
          },
        }
      : TAXONOMY_LABEL_BINDING,
  });
  if (!resolved.result) {
    if (resolved.diagnostic.state === 'conflict') {
      return { text: null, status: 'conflicting', conflict: true, resolved };
    }
    return null;
  }
  return {
    text: resolved.result.text,
    status: resolved.interpretation.reviewStatus,
    rank: resolved.result.rank,
    conflict: false,
    resolved,
  };
}

export function getNodeTaxonomyLabel(nodeId, {
  nodeType,
  taxonId,
  terminalClassifications,
  correspondenceEvidence,
  reconciliation,
  mapping,
  selectedSource,
} = {}) {
  const binding = selectedSource?.key
    ? {
        ...TAXONOMY_LABEL_BINDING,
        sourceSelection: {
          provider: selectedSource.key,
          release: selectedSource.release,
        },
      }
    : TAXONOMY_LABEL_BINDING;
  const resolved = resolveNodeTaxonomyLabel({
    nodeId,
    nodeType,
    taxonId,
    terminalClassifications,
    correspondenceEvidence,
    reconciliation,
    mapping,
    binding,
  });
  if (!resolved.result) return null;
  return {
    text: resolved.result.text,
    rank: resolved.result.rank,
    name: resolved.result.name,
    status: resolved.interpretation.reviewStatus,
    provider: resolved.result.provider,
    release: resolved.result.release,
    conflict: false,
    resolved,
  };
}

/**
 * Resolve a general node-taxonomy treatment for display or detail consumers.
 * This is shared across datasets; it adds no idealized-specific branches.
 */
export function resolveNodeTaxonomicTreatment(nodeId, {
  nodeType,
  taxonId,
  terminalClassifications,
  correspondenceEvidence,
  mapping,
  taxonomicConceptData,
  nodeTaxonomicTreatmentData,
  alternativeClassificationData,
} = {}) {
  const treatment =
    nodeTaxonomicTreatmentData?.nodes?.[nodeId] || null;
  const concepts = taxonomicConceptData?.concepts || [];
  const concept = treatment?.concept_id
    ? concepts.find(entry => entry.concept_id === treatment.concept_id) || null
    : null;

  const label = getNodeTaxonomyLabel(nodeId, {
    nodeType,
    taxonId,
    terminalClassifications,
    correspondenceEvidence,
    mapping,
    selectedSource: correspondenceEvidence?.default_selected_source,
  });

  const mappingRecord = (mapping?.mappings || [])
    .find(item => item.target_node_id === nodeId) || null;
  const alternatives = [];
  for (const [provider, providerData] of Object.entries(
    alternativeClassificationData?.providers || {}
  )) {
    const disagreement = (providerData.disagreements || [])
      .find(item => item.taxon_id === nodeId);
    if (disagreement) {
      alternatives.push({
        provider,
        release: providerData.release,
        ...disagreement,
      });
    }
  }

  if (!treatment) {
    return {
      state: 'missing',
      nodeId,
      treatment: null,
      concept: null,
      label: label || null,
      mapping: mappingRecord,
      alternatives,
    };
  }

  return {
    state: treatment.review_status === 'accepted'
      ? 'resolved'
      : treatment.review_status,
    nodeId,
    treatment,
    concept,
    label: label || null,
    mapping: mappingRecord,
    alternatives,
  };
}

export function getAttachedLabelPosition(node, labelKind = 'temporal') {
  const x = typeof node?.x === 'number' ? node.x : 0;
  const y = typeof node?.y === 'number' ? node.y : 0;
  if (labelKind === 'taxonomy') return { x, y: y - 18 };
  if (labelKind === 'conditional') return { x, y: y - 5 };
  return { x, y: y - 30 };
}

export function getDefensibleAdjustedAgeLabel(estimates = []) {
  const adjusted = estimates.filter(estimate =>
    estimate?.estimateType === 'adjusted_age'
    && estimate.correspondence?.grade === 'exact_sampled_node'
    && typeof estimate.centralEstimate === 'number'
    && Number.isFinite(estimate.centralEstimate)
  );
  if (adjusted.length === 0) return null;
  if (adjusted.length > 1) return { conflict: true, text: null };
  return {
    conflict: false,
    text: `~${Math.round(adjusted[0].centralEstimate)} Ma`,
  };
}

export function getNodeTemporalLabel(nodeId, {
  nodeMetrics,
  reconciliation,
  divergenceData,
  legacyAgeMa,
  mapping,
  interpretation,
  sourceNodeMap,
} = {}) {
  if (interpretation) {
    const binding = {
      ...TEMPORAL_DISTANCE_BINDING,
      sourceSelection: {
        ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
        interpretation,
      },
    };
    const selectedResolved = resolveNodeTemporalPosition({
      nodeId,
      nodeAgeMa: legacyAgeMa,
      nodeMetrics,
      reconciliation,
      divergenceData,
      mapping,
      sourceNodeMap,
      binding,
    });
    if (!selectedResolved.result) return null;
    if (selectedResolved.result.interpretation === 'conditional_position') {
      return {
        kind: 'conditional',
        text: `Conditional position: ${selectedResolved.result.value}`,
        originalValue: selectedResolved.result.value,
        rootToNodeRaw: null,
        nodeToTipRawMin: null,
        nodeToTipRawMax: null,
        qualification: 'Derived from the source tree under unverified assumptions; unverified source units, not geological Ma.',
        resolved: selectedResolved,
      };
    }
    return {
      kind: 'source-backed',
      text: `~${Math.round(selectedResolved.result.value)} Ma`,
      originalValue: selectedResolved.result.value,
      uncertaintyLower: null,
      uncertaintyUpper: null,
      uncertaintyType: null,
      sourceReference: selectedResolved.interpretation.inputSourceRefs?.[0]?.sourceId || null,
      qualification: selectedResolved.result.qualification || selectedResolved.interpretation.qualification || null,
      resolved: selectedResolved,
    };
  }

  const resolved = resolveNodeAgeLabel({
    nodeId,
    legacyAgeMa,
    nodeMetrics,
    reconciliation,
    divergenceData,
    mapping,
  });

  if (!resolved.result) return null;

  const resolvedInterpretation = resolved.interpretation;
  const result = resolved.result;
  const primarySource = resolvedInterpretation.inputSourceRefs?.[0] || null;

  if (resolvedInterpretation.kind === 'conditional_position') {
    const identity = resolvePersistentNodeIdentity(nodeId, reconciliation);
    const persistentNodeId = identity.persistentNodeId || nodeId;
    const metricRecord = (nodeMetrics?.entries || []).find(record =>
      record.persistent_id === persistentNodeId
    );
    return {
      kind: 'conditional',
      text: result.text,
      originalValue: result.value,
      rootToNodeRaw: metricRecord?.root_to_node_raw ?? null,
      nodeToTipRawMin: metricRecord?.node_to_tip_raw_min ?? null,
      nodeToTipRawMax: metricRecord?.node_to_tip_raw_max ?? null,
      qualification: resolvedInterpretation.qualification,
      resolved,
    };
  }

  return {
    kind: 'source-backed',
    text: result.text,
    originalValue: result.value,
    uncertaintyLower: primarySource?.uncertaintyLower ?? null,
    uncertaintyUpper: primarySource?.uncertaintyUpper ?? null,
    uncertaintyType: primarySource?.uncertaintyType ?? null,
    sourceReference: primarySource?.datasetRef
      || primarySource?.queryUrl
      || primarySource?.source
      || null,
    qualification: resolvedInterpretation.qualification,
    resolved,
  };
}

/**
 * Identifies maximal consecutive unary chains. A chain is only eligible when
 * every node before the destination is internal and has exactly one child.
 * It retains every original ID, edge, and evidence reference for traceability.
 */
export function buildUnaryCompressionProjection(hypothesis, correspondenceEvidence = null) {
  const nodes = new Map((hypothesis?.nodes || []).map(node => [node.id, node]));
  const correspondencesByNode =
    correspondenceEvidence?.nodes
    || correspondenceEvidence?.nodeCorrespondences
    || {};
  const projections = [];
  const originalNodes = new Set();

  for (const node of nodes.values()) {
    if (originalNodes.has(node.id) || node.children?.length !== 1) continue;
    let destination = nodes.get(node.children[0]);
    if (!destination) continue;

    const chain = [node];
    while (destination?.children?.length === 1) {
      chain.push(destination);
      destination = nodes.get(destination.children[0]);
    }
    const parent = nodes.get(node.parentId);
    const hasVisibleAnchor = Boolean(
      parent && parent.children?.length !== 1
    );
    const start = hasVisibleAnchor ? parent : node;
    const path = hasVisibleAnchor ? [start, ...chain, destination] : [start, ...chain.slice(1), destination];
    if (!destination || path.length < 3) continue;
    for (const item of chain) originalNodes.add(item.id);

    const taxonomicSequence = path.map(original => {
      const record = correspondencesByNode[original.id];
      const items = record?.correspondences || [];
      const label = getTaxonomyLabel(
        items,
        correspondenceEvidence?.review_decisions,
        original.id,
        correspondenceEvidence?.default_selected_source
      );
      return label ? {
        nodeId: original.id,
        name: label.text,
        rank: label.rank,
        status: label.status,
      } : null;
    }).filter(Boolean);

    const certainties = taxonomicSequence.map(item => item.status);
    const hasConflict = taxonomicSequence.some(item => item.status === 'conflicting');
    const uncertain = certainties.some(status => status !== 'accepted');
    const names = taxonomicSequence.map(item => item.name);
    let transition = null;
    if (!hasConflict && names.length >= 2 && !uncertain) {
      transition = `${names[0]} -> ${names[names.length - 1]}`;
    } else if (!hasConflict && names.length >= 2) {
      transition = null;
    }

    projections.push({
      startId: start.id,
      destinationId: destination.id,
      compressedNodeIds: chain.map(item => item.id).filter(id => id !== start.id),
      originalNodeIds: path.map(item => item.id),
      originalEdges: path.slice(0, -1).map((item, index) => ({
        sourceId: item.id,
        targetId: path[index + 1].id,
        sourceNode: { ...item },
        targetNode: { ...path[index + 1] },
      })),
      taxonomicSequence,
      transition,
      reversible: true,
    });
  }

  return projections;
}

export function buildReducedGraphProjection({
  hypothesis,
  correspondenceEvidence,
  divergenceData,
  reconciliation,
  nodeMetrics,
}) {
  if (!hypothesis) return { segments: [], nodesToHide: new Set(), links: [] };
  const segments = buildUnaryCompressionProjection(hypothesis, correspondenceEvidence);
  const nodesToHide = new Set();
  const links = [];
  const nodesById = new Map((hypothesis.nodes || []).map(node => [node.id, node]));
  const reconciliationRecords = reconciliation?.internalNodeRecords || [];
  const metricEntries = nodeMetrics?.entries || [];
  const estimatesByNode =
    divergenceData?.divergenceEstimates?.phylo_working_314
    || divergenceData?.estimates?.divergenceEstimates?.phylo_working_314
    || {};

  for (const segment of segments) {
    const intermediates = segment.compressedNodeIds;
    for (const nodeId of intermediates) nodesToHide.add(nodeId);

    const orderedSourcePaths = segment.originalNodeIds.map(nodeId => {
      const record = reconciliationRecords.find(item => item.workingNodeId === nodeId);
      return record?.directSourcePathMapping?.sourcePath || null;
    });
    const orderedMetrics = segment.originalNodeIds.map(nodeId => {
      const node = nodesById.get(nodeId);
      const record = reconciliationRecords.find(item => item.workingNodeId === nodeId);
      const persistentId =
        record?.directSourcePathMapping?.fullTreePersistentNodeId
        || null;
      return metricEntries.find(metric => metric.persistent_id === persistentId) || null;
    });
    const orderedEvidence = segment.originalNodeIds.map(nodeId => {
      const record = reconciliationRecords.find(item => item.workingNodeId === nodeId);
      return {
        nodeId,
        taxonomyEvidenceRefs: record?.taxonomyEvidenceRefs || [],
        estimateEvidenceRefs: record?.estimateEvidenceRefs || [],
        correspondenceEvidence:
          correspondenceEvidence?.nodes?.[nodeId]?.correspondences || [],
      };
    });
    const orderedAges = segment.originalNodeIds.map(nodeId =>
      getNodeTemporalLabel(
        reconciliationRecords.find(record => record.workingNodeId === nodeId)
          ?.directSourcePathMapping?.fullTreePersistentNodeId
          || nodeId,
        {
          nodeMetrics,
          reconciliation,
          divergenceData,
        }
      )
    );

    segment.sourcePaths = orderedSourcePaths;
    segment.originalMetrics = orderedMetrics;
    segment.originalEvidence = orderedEvidence;
    segment.startAge = orderedAges[0]?.text || null;
    segment.destinationAge = orderedAges[orderedAges.length - 1]?.text || null;
    segment.orderedAges = orderedAges;

    links.push({
      sourceId: segment.startId,
      targetId: segment.destinationId,
      type: 'compressed',
      compressedSegment: segment,
    });
  }
  return { segments, nodesToHide, links };
}

/**
 * Apply a unary-chain projection to a normal visibility projection.
 *
 * Once a chain's meaningful start is visible, the complete chain is projected
 * to its branching or terminal destination. Expansion state cannot leave a
 * partially opened unary suffix visible.
 */
export function projectVisibleReducedGraph({
  nodes = [],
  links = [],
  abbreviatedLinks = [],
  visibleNodeIds,
  reducedProjection,
}) {
  const visibleIds = new Set(visibleNodeIds || []);
  const activeSegments = (reducedProjection?.segments || []).filter(segment =>
    visibleIds.has(segment.startId)
    && visibleIds.has(segment.compressedNodeIds[0])
  );
  const hiddenIds = new Set();
  for (const segment of activeSegments) {
    visibleIds.add(segment.destinationId);
    for (const nodeId of segment.compressedNodeIds) {
      hiddenIds.add(nodeId);
    }
  }

  const projectedVisibleIds = new Set(
    [...visibleIds].filter(nodeId => !hiddenIds.has(nodeId))
  );
  const projectedNodes = nodes.filter(node => projectedVisibleIds.has(node.id));
  const projectedLinks = links.filter(link =>
    projectedVisibleIds.has(link.sourceId)
    && projectedVisibleIds.has(link.targetId)
  );
  const projectedAbbreviatedLinks = abbreviatedLinks.filter(link =>
    projectedVisibleIds.has(link.sourceId)
    && projectedVisibleIds.has(link.targetId)
  );

  const compressedLinks = (reducedProjection?.links || []).filter(link => {
    const segment = activeSegments.find(item =>
      item.startId === link.sourceId && item.destinationId === link.targetId
    );
    return Boolean(
      segment
      && projectedVisibleIds.has(link.sourceId)
      && projectedVisibleIds.has(link.targetId)
    );
  });

  return {
    visibleNodeIds: projectedVisibleIds,
    nodes: projectedNodes,
    links: [...projectedLinks, ...compressedLinks],
    abbreviatedLinks: projectedAbbreviatedLinks,
  };
}

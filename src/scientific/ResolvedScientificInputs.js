import { DEFAULT_CLASSIFICATION_SOURCE } from '../annotation/annotationResolver.js';

export const RESOLUTION_STATES = Object.freeze([
  'resolved',
  'missing',
  'unmapped',
  'provisional',
  'conflict',
  'rejected',
  'invalid',
  'stale',
]);

export const TAXONOMY_LABEL_BINDING = Object.freeze({
  bindingId: 'node.taxonomyLabel',
  targetProperty: 'node.taxonomyLabel',
  sourceSelection: {
    provider: DEFAULT_CLASSIFICATION_SOURCE.key,
    release: DEFAULT_CLASSIFICATION_SOURCE.release,
  },
  eligibleMappingTypes: [
    'terminal_representation',
    'clade_correspondence',
    'node_association',
  ],
  eligibleMappingStatuses: ['accepted', 'provisional', 'candidate'],
  eligibleCorrespondenceStatuses: ['accepted', 'provisional', 'candidate'],
  conflictBehavior: 'suppress',
  missingBehavior: 'suppress',
  outputType: 'label',
  outputUnits: null,
  formatting: {
    accepted: '{name}',
    provisional: '[Provisional] {name}',
    candidate: '[Candidate] {name}',
  },
});

export const AGE_LABEL_BINDING = Object.freeze({
  bindingId: 'node.ageLabel',
  targetProperty: 'node.ageLabel',
  interpretationKinds: ['source_reported', 'adjusted', 'conditional_position'],
  eligibleMappingStatuses: ['accepted', 'provisional'],
  eligibleCorrespondenceGrades: ['exact_sampled_node'],
  missingBehavior: 'conditional_position_or_suppress',
  conflictBehavior: 'suppress',
  outputType: 'label',
  outputUnit: 'Ma',
  formatting: {
    sourceReported: '~{rounded} Ma',
    adjusted: '~{rounded} Ma',
  },
});

export const TEMPORAL_DISTANCE_BINDING = Object.freeze({
  bindingId: 'link.temporalDistance',
  targetProperty: 'link.temporalDistance',
  sourceSelection: {
    interpretation: 'adjusted',
    provider: 'TimeTree',
  },
  eligibleMappingStatuses: ['accepted'],
  eligibleCorrespondenceGrades: ['exact_sampled_node'],
  conflictBehavior: 'suppress',
  missingBehavior: 'preserve_topology',
  outputType: 'number',
  outputUnit: 'Ma',
  formatting: {
    adjusted: '{distance} Ma',
  },
});

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function sourceRefForEstimate(estimate = {}, nodeId) {
  return {
    sourceId: estimate.sourceId || null,
    datasetRef: estimate.sourceDatasetRef || null,
    queryUrl: estimate.queryUrl || null,
    source: estimate.source || null,
    uncertaintyLower: estimate.uncertaintyLower ?? null,
    uncertaintyUpper: estimate.uncertaintyUpper ?? null,
    uncertaintyType: estimate.uncertaintyType ?? null,
    nodeId,
  };
}

function effectiveMappingStatus(mapping) {
  if (!mapping) return 'accepted';
  const status = mapping.reviewStatus || mapping.review_status;
  if (status === 'rejected') return 'rejected';
  if (status === 'unresolved') return 'unresolved';
  if (status === 'provisional') return 'provisional';
  if (status === 'accepted') return 'accepted';
  if (status === 'candidate') return 'accepted';
  return 'accepted';
}

export function resolvePersistentNodeIdentity(nodeId, reconciliation = null) {
  const records = reconciliation?.internalNodeRecords || [];
  const record = records.find(item =>
    item.workingNodeId === nodeId
    || item.directSourcePathMapping?.fullTreePersistentNodeId === nodeId
    || item.sampledMrcaRelationship?.fullTreeMrcaPersistentNodeId === nodeId
  ) || null;
  return {
    workingNodeId: record?.workingNodeId
      || (typeof nodeId === 'string' && /^ancestor(?:_|$)/.test(nodeId) ? nodeId : null),
    persistentNodeId:
      record?.directSourcePathMapping?.fullTreePersistentNodeId
      || (typeof nodeId === 'string' && nodeId.startsWith('pe:phylogeny-node:')
        ? nodeId
        : null),
    reconciliationRecord: record,
  };
}

function resolveExactSourcePathIdentity({
  nodeId,
  sourceNodeMap,
  nodeMetrics,
}) {
  if (!sourceNodeMap?.tree_sha256
    || !Array.isArray(sourceNodeMap.nodes)
    || !Array.isArray(nodeMetrics?.entries)) {
    return null;
  }

  const mappedRows = sourceNodeMap.nodes.filter(row =>
    row.working_node_id === nodeId
  );
  if (mappedRows.length !== 1) {
    return {
      state: mappedRows.length === 0 ? 'missing' : 'conflict',
      reason: mappedRows.length === 0
        ? 'No exact Working 314 source-path mapping exists.'
        : 'Multiple Working 314 source-path mappings exist for the node.',
    };
  }

  const row = mappedRows[0];
  const sourcePath = row.source_path;
  if (typeof sourcePath !== 'string' || !sourcePath) {
    return { state: 'invalid', reason: 'The source-path mapping is missing or invalid.' };
  }

  const metricMatches = nodeMetrics.entries.filter(metric =>
    metric.structural_source_path === sourcePath
  );
  if (metricMatches.length !== 1) {
    return {
      state: metricMatches.length === 0 ? 'missing' : 'conflict',
      reason: metricMatches.length === 0
        ? 'No source-node metric exists for the exact source path.'
        : 'Multiple source-node metrics exist for the exact source path.',
    };
  }

  const metric = metricMatches[0];
  const sourcePrefix = `tt6:${sourceNodeMap.tree_sha256}:`;
  if (typeof metric.source_key !== 'string'
    || !metric.source_key.startsWith(sourcePrefix)) {
    return {
      state: 'invalid',
      reason: 'Source-node metric snapshot checksum does not match the source-node map tree checksum.',
    };
  }
  if (metric.structural_source_path !== sourcePath) {
    return { state: 'invalid', reason: 'Source-path identity and metric structural path disagree.' };
  }

  return {
    state: 'resolved',
    workingNodeId: nodeId,
    sourcePath,
    sourceTreeSha256: sourceNodeMap.tree_sha256,
    persistentNodeId: metric.persistent_id || null,
    metric,
  };
}

export function resolveNodeAgeLabel({
  nodeId,
  legacyAgeMa,
  nodeMetrics = null,
  reconciliation = null,
  divergenceData = null,
  mapping = null,
  binding = AGE_LABEL_BINDING,
} = {}) {
  const diagnosticRefs = [];

  if (finiteNumber(legacyAgeMa)) {
    return {
      bindingId: binding.bindingId,
      targetProperty: binding.targetProperty,
      result: {
        value: legacyAgeMa,
        unit: 'Ma',
        dataType: 'number',
        text: `~${Math.round(legacyAgeMa)} Ma`,
      },
      interpretation: {
        kind: 'source_reported',
        inputSourceRefs: [],
        mappingRefs: [],
        originalValue: legacyAgeMa,
        normalizedValue: legacyAgeMa,
        units: 'Ma',
        method: 'stored_node_age_ma',
        qualification: 'Stored source-backed/display age',
        state: 'resolved',
      },
      diagnostic: {
        state: 'resolved',
        reason: 'Stored node age_ma is available.',
        sourceRefs: [],
        mappingRefs: [],
      },
    };
  }

  const identity = resolvePersistentNodeIdentity(nodeId, reconciliation);
  const mappingStatus = effectiveMappingStatus(mapping);
  if (mappingStatus === 'rejected') {
    return missingAgeDiagnostic('rejected', 'Explicit mapping status is rejected.', identity);
  }
  if (mappingStatus === 'unresolved') {
    return missingAgeDiagnostic('unmapped', 'Explicit mapping status is unresolved.', identity);
  }
  const estimateMap =
    divergenceData?.divergenceEstimates?.phylo_working_314
    || divergenceData?.estimates?.phylo_working_314
    || null;
  if (identity.workingNodeId && estimateMap) {
    const estimates = estimateMap[identity.workingNodeId] || [];
    const qualifying = estimates.filter(estimate =>
      estimate?.sourceId?.includes('adjusted_age')
      && estimate?.correspondence?.grade === 'exact_sampled_node'
      && finiteNumber(estimate.centralEstimate)
    );
    if (qualifying.length === 1) {
      const estimate = qualifying[0];
      const sourceRefs = [sourceRefForEstimate(estimate, identity.workingNodeId)];
      const mappingRefs = [];
      if (identity.reconciliationRecord) {
        mappingRefs.push({
          workingNodeId: identity.workingNodeId,
          persistentNodeId: identity.persistentNodeId,
          correspondence: estimate.correspondence || null,
        });
      }
      return {
        bindingId: binding.bindingId,
        targetProperty: binding.targetProperty,
        result: {
          value: estimate.centralEstimate,
          unit: 'Ma',
          dataType: 'number',
          text: `~${Math.round(estimate.centralEstimate)} Ma`,
        },
        interpretation: {
          kind: 'adjusted',
          inputSourceRefs: sourceRefs,
          mappingRefs,
          originalValue: estimate.centralEstimate,
          normalizedValue: estimate.centralEstimate,
          units: 'Ma',
          method: 'timetree_adjusted_age_exact_sampled_node',
          qualification: estimate.correspondence?.limitations
            || estimate.notes
            || null,
          state: mappingStatus === 'provisional' ? 'provisional' : 'resolved',
        },
        diagnostic: {
          state: mappingStatus === 'provisional' ? 'provisional' : 'resolved',
          reason: mappingStatus === 'provisional'
            ? 'Exactly one adjusted-age estimate is eligible, but its mapping is provisional.'
            : 'Exactly one adjusted-age estimate is eligible.',
          sourceRefs,
          mappingRefs,
        },
      };
    }
    if (qualifying.length > 1) {
      const sourceRefs = qualifying.map(estimate =>
        sourceRefForEstimate(estimate, identity.workingNodeId)
      );
      return {
        bindingId: binding.bindingId,
        targetProperty: binding.targetProperty,
        result: null,
        interpretation: {
          kind: 'adjusted',
          inputSourceRefs: sourceRefs,
          mappingRefs: [],
          originalValue: null,
          normalizedValue: null,
          units: 'Ma',
          method: 'timetree_adjusted_age_exact_sampled_node',
          qualification: 'Multiple qualifying adjusted-age estimates remain in conflict.',
          state: 'conflict',
        },
        diagnostic: {
          state: 'conflict',
          reason: 'Multiple adjusted-age estimates qualify; no estimate was silently selected.',
          sourceRefs,
          mappingRefs: [],
        },
      };
    }
  }

  const persistentNodeId = identity.persistentNodeId || nodeId;
  const metricRecord = (nodeMetrics?.entries || []).find(record =>
    record.persistent_id === persistentNodeId
  );
  if (metricRecord
    && finiteNumber(metricRecord.conditional_age_position_raw)
    && metricRecord.conditional_age_status === 'derived_under_unverified_assumptions') {
    const value = metricRecord.conditional_age_position_raw;
    const sourceRefs = [{
      sourceId: metricRecord.source_key || null,
      persistentNodeId,
      structuralSourcePath: metricRecord.structural_source_path || null,
    }];
    return {
      bindingId: binding.bindingId,
      targetProperty: binding.targetProperty,
      result: {
        value,
        unit: 'unverified_source_units',
        dataType: 'number',
        text: `Conditional position: ${value}`,
      },
      interpretation: {
        kind: 'conditional_position',
        inputSourceRefs: sourceRefs,
        mappingRefs: identity.reconciliationRecord
          ? [{ workingNodeId: identity.workingNodeId, persistentNodeId }]
          : [],
        originalValue: value,
        normalizedValue: value,
        units: 'unverified_source_units',
        method: 'root_to_tip_raw_max_minus_root_to_node_raw',
        qualification:
          'Derived only under unverified assumptions: root-to-tip scale represents elapsed time, tips are contemporaneous at zero-age. Not geological Ma.',
        state: 'resolved',
      },
      diagnostic: {
        state: 'resolved',
        reason: 'No eligible adjusted-age interpretation is available; a qualified conditional position is available.',
        sourceRefs,
        mappingRefs: identity.reconciliationRecord
          ? [{ workingNodeId: identity.workingNodeId, persistentNodeId }]
          : [],
      },
    };
  }

  if (mappingStatus === 'provisional') {
    return missingAgeDiagnostic(
      'provisional',
      'No resolved age interpretation is available for this provisional mapping.',
      identity
    );
  }

  return missingAgeDiagnostic(
    'missing',
    'No eligible adjusted-age estimate or qualified conditional position is available.',
    identity
  );
}

export function missingAgeDiagnostic(state, reason, identity = {}) {
  return {
    bindingId: AGE_LABEL_BINDING.bindingId,
    targetProperty: AGE_LABEL_BINDING.targetProperty,
    result: null,
    interpretation: {
      kind: null,
      inputSourceRefs: [],
      mappingRefs: identity.reconciliationRecord
        ? [{
            workingNodeId: identity.workingNodeId,
            persistentNodeId: identity.persistentNodeId,
          }]
        : [],
      originalValue: null,
      normalizedValue: null,
      units: null,
      method: null,
      qualification: null,
      state,
    },
    diagnostic: {
      state,
      reason,
      sourceRefs: [],
      mappingRefs: identity.reconciliationRecord
        ? [{
            workingNodeId: identity.workingNodeId,
            persistentNodeId: identity.persistentNodeId,
          }]
        : [],
    },
  };
}

export function resolveAgeLabelContext(context = {}) {
  return resolveNodeAgeLabel(context);
}

function temporalEndpoint({
  nodeId,
  interpretation,
  nodeAgeMa,
  nodeMetrics,
  reconciliation,
  divergenceData,
  mapping,
  sourceNodeMap,
}) {
  if (interpretation === 'stored_age_ma') {
    if (finiteNumber(nodeAgeMa)) {
      return {
        state: 'resolved',
        kind: 'source_reported',
        value: nodeAgeMa,
        unit: 'Ma',
        sourceRefs: [{ sourceId: 'node.age_ma', nodeId }],
        mappingRefs: [],
        correspondenceGrade: null,
        uncertainty: null,
        qualification: 'Stored source-backed/display age.',
      };
    }
    return { state: 'missing', kind: null, value: null, unit: null, sourceRefs: [], mappingRefs: [], correspondenceGrade: null };
  }

  if (interpretation === 'conditional_position') {
    const directSourceIdentity = resolveExactSourcePathIdentity({
      nodeId,
      sourceNodeMap,
      nodeMetrics,
    });
    if (directSourceIdentity?.state === 'resolved') {
      const metric = directSourceIdentity.metric;
      if (finiteNumber(metric.conditional_age_position_raw)
        && metric.conditional_age_status === 'derived_under_unverified_assumptions') {
        return {
          state: 'resolved',
          kind: 'conditional_position',
          value: metric.conditional_age_position_raw,
          unit: 'unverified_source_units',
          sourceRefs: [{
            sourceId: `tt6:${directSourceIdentity.sourceTreeSha256}`,
            persistentNodeId: directSourceIdentity.persistentNodeId,
            structuralSourcePath: directSourceIdentity.sourcePath,
            datasetRef: 'data/full-tree/node-metrics/node-metrics.json',
          }],
          mappingRefs: [{
            workingNodeId: directSourceIdentity.workingNodeId,
            sourcePath: directSourceIdentity.sourcePath,
            sourceTreeSha256: directSourceIdentity.sourceTreeSha256,
            method: 'exact_source_path_mapping',
          }],
          correspondenceGrade: null,
          uncertainty: null,
          qualification: 'Derived only under unverified assumptions; not geological Ma.',
        };
      }
      return {
        state: 'missing',
        kind: null,
        value: null,
        unit: null,
        sourceRefs: [{
          sourceId: `tt6:${directSourceIdentity.sourceTreeSha256}`,
          persistentNodeId: directSourceIdentity.persistentNodeId,
          structuralSourcePath: directSourceIdentity.sourcePath,
          datasetRef: 'data/full-tree/node-metrics/node-metrics.json',
        }],
        mappingRefs: [{
          workingNodeId: directSourceIdentity.workingNodeId,
          sourcePath: directSourceIdentity.sourcePath,
          sourceTreeSha256: directSourceIdentity.sourceTreeSha256,
          method: 'exact_source_path_mapping',
        }],
        correspondenceGrade: null,
      };
    }
    if (directSourceIdentity?.state === 'conflict') {
      return {
        state: 'conflict',
        kind: null,
        value: null,
        unit: null,
        sourceRefs: [],
        mappingRefs: [],
        correspondenceGrade: null,
        qualification: directSourceIdentity.reason,
      };
    }
    if (directSourceIdentity?.state === 'invalid') {
      return {
        state: 'invalid',
        kind: null,
        value: null,
        unit: null,
        sourceRefs: [],
        mappingRefs: [],
        correspondenceGrade: null,
        qualification: directSourceIdentity.reason,
      };
    }

    const identity = resolvePersistentNodeIdentity(nodeId, reconciliation);
    const persistentNodeId = identity.persistentNodeId || nodeId;
    const metric = (nodeMetrics?.entries || []).find(record =>
      record.persistent_id === persistentNodeId
    );
    if (metric
      && finiteNumber(metric.conditional_age_position_raw)
      && metric.conditional_age_status === 'derived_under_unverified_assumptions') {
      return {
        state: 'resolved',
        kind: 'conditional_position',
        value: metric.conditional_age_position_raw,
        unit: 'unverified_source_units',
        sourceRefs: [{
          sourceId: metric.source_key || null,
          persistentNodeId,
          structuralSourcePath: metric.structural_source_path || null,
          datasetRef: 'data/full-tree/node-metrics/node-metrics.json',
        }],
        mappingRefs: identity.reconciliationRecord
          ? [{ workingNodeId: identity.workingNodeId, persistentNodeId }]
          : [],
        correspondenceGrade: null,
        uncertainty: null,
        qualification: 'Derived only under unverified assumptions; not geological Ma.',
      };
    }
    return { state: 'missing', kind: null, value: null, unit: null, sourceRefs: [], mappingRefs: [], correspondenceGrade: null };
  }

  if (interpretation === 'source_reported') {
    if (finiteNumber(nodeAgeMa)) {
      return {
        state: 'resolved',
        kind: 'source_reported',
        value: nodeAgeMa,
        unit: 'Ma',
        sourceRefs: [{ sourceId: 'node.age_ma', nodeId }],
        mappingRefs: [],
        correspondenceGrade: null,
        uncertainty: null,
        qualification: 'Stored source-backed/display age.',
      };
    }
  }

  const identity = resolvePersistentNodeIdentity(nodeId, reconciliation);
  const mappingStatus = effectiveMappingStatus(mapping);
  const rawMappingStatus = mapping?.reviewStatus || mapping?.review_status || null;
  if (rawMappingStatus === 'candidate') {
    return { state: 'unmapped', kind: null, value: null, unit: null, sourceRefs: [], mappingRefs: identity.reconciliationRecord ? [identity.reconciliationRecord] : [] };
  }
  if (mappingStatus === 'rejected') {
    return { state: 'rejected', kind: null, value: null, unit: null, sourceRefs: [], mappingRefs: identity.reconciliationRecord ? [identity.reconciliationRecord] : [] };
  }
  if (mappingStatus === 'unresolved') {
    return { state: 'unmapped', kind: null, value: null, unit: null, sourceRefs: [], mappingRefs: identity.reconciliationRecord ? [identity.reconciliationRecord] : [] };
  }
  if (mappingStatus === 'provisional') {
    // Eligible only when the binding explicitly permits provisional mappings.
  }

  const divergenceEstimates =
    divergenceData?.divergenceEstimates
    || divergenceData?.estimates
    || null;
  let estimateMap = null;
  if (divergenceEstimates) {
    for (const hypothesisRecords of Object.values(divergenceEstimates)) {
      if (hypothesisRecords && typeof hypothesisRecords === 'object'
        && Object.prototype.hasOwnProperty.call(hypothesisRecords, nodeId)) {
        estimateMap = hypothesisRecords;
        break;
      }
    }
  }
  if (!identity.workingNodeId || !estimateMap) {
    return { state: 'missing', kind: null, value: null, unit: null, sourceRefs: [], mappingRefs: identity.reconciliationRecord ? [identity.reconciliationRecord] : [] };
  }

  const estimates = estimateMap[identity.workingNodeId] || [];
  const candidates = estimates.filter(estimate => {
    if (!finiteNumber(estimate.centralEstimate)) return false;
    if (estimate.unit !== 'Ma') return false;
    if (estimate.correspondence?.grade !== 'exact_sampled_node') return false;
    if (interpretation === 'adjusted') {
      return typeof estimate.sourceId === 'string' && estimate.sourceId.includes('adjusted_age');
    }
    if (interpretation === 'source_reported') {
      return typeof estimate.sourceId === 'string'
        && !estimate.sourceId.includes('adjusted_age')
        && !estimate.sourceId.includes('precomputed_age')
        && !estimate.sourceId.includes('sum_median_time')
        && estimate.interpretation === 'published_study_estimate_via_timetree_pair_matching';
    }
    return false;
  });
  if (candidates.length === 0) {
    return { state: 'missing', kind: null, value: null, unit: null, sourceRefs: estimates.map(estimate => sourceRefForEstimate(estimate, identity.workingNodeId)), mappingRefs: identity.reconciliationRecord ? [identity.reconciliationRecord] : [] };
  }
  if (candidates.length > 1) {
    return {
      state: 'conflict',
      kind: interpretation === 'adjusted' ? 'adjusted' : 'source_reported',
      value: null,
      unit: 'Ma',
      sourceRefs: candidates.map(estimate => sourceRefForEstimate(estimate, identity.workingNodeId)),
      mappingRefs: identity.reconciliationRecord ? [identity.reconciliationRecord] : [],
    };
  }
  const estimate = candidates[0];
  return {
    state: mappingStatus === 'provisional' ? 'provisional' : 'resolved',
    kind: interpretation === 'adjusted' ? 'adjusted' : 'source_reported',
    value: estimate.centralEstimate,
    unit: 'Ma',
    sourceRefs: [sourceRefForEstimate(estimate, identity.workingNodeId)],
    mappingRefs: identity.reconciliationRecord
      ? [{ workingNodeId: identity.workingNodeId, persistentNodeId: identity.persistentNodeId, correspondence: estimate.correspondence }]
      : [],
    correspondenceGrade: estimate.correspondence?.grade || null,
    uncertainty: {
      lower: estimate.uncertaintyLower ?? null,
      upper: estimate.uncertaintyUpper ?? null,
      type: estimate.uncertaintyType ?? null,
    },
    qualification: estimate.correspondence?.limitations || estimate.notes || null,
  };
}

export function resolveNodeTemporalPosition({
  nodeId,
  nodeAgeMa,
  nodeMetrics = null,
  reconciliation = null,
  divergenceData = null,
  mapping = null,
  sourceNodeMap = null,
  binding = TEMPORAL_DISTANCE_BINDING,
} = {}) {
  const endpoint = temporalEndpoint({
    nodeId,
    nodeAgeMa,
    nodeMetrics,
    reconciliation,
    divergenceData,
    mapping,
    sourceNodeMap,
    interpretation: binding.sourceSelection?.interpretation || 'adjusted',
  });
  return {
    bindingId: binding.bindingId,
    result: endpoint.state === 'resolved' || endpoint.state === 'provisional'
      ? {
          value: endpoint.value,
          unit: endpoint.unit,
          dataType: 'number',
          interpretation: endpoint.kind,
          zero: endpoint.value === 0,
          qualification: endpoint.qualification,
        }
      : null,
    interpretation: {
      kind: endpoint.kind,
      inputSourceRefs: endpoint.sourceRefs,
      mappingRefs: endpoint.mappingRefs,
      originalValue: endpoint.value,
      normalizedValue: endpoint.value,
      units: endpoint.unit,
      method: null,
      qualification: endpoint.qualification || null,
      state: endpoint.state,
    },
    diagnostic: {
      state: endpoint.state,
      reason: endpoint.state === 'missing'
        ? 'The node has no eligible temporal position for the selected interpretation.'
        : endpoint.state === 'conflict'
          ? 'The node has conflicting qualifying temporal positions.'
          : endpoint.state === 'invalid'
            ? (endpoint.qualification || 'The node temporal position is invalid.')
          : endpoint.state === 'unresolved'
            || endpoint.state === 'unmapped'
            || endpoint.state === 'rejected'
            ? `The node temporal position is ${endpoint.state}.`
            : null,
      sourceRefs: endpoint.sourceRefs,
      mappingRefs: endpoint.mappingRefs,
    },
  };
}

export function resolveNodeLinkTemporalDistance({
  parentId,
  childId,
  parentNodeAgeMa,
  childNodeAgeMa,
  nodeMetrics = null,
  reconciliation = null,
  divergenceData = null,
  parentMapping = null,
  childMapping = null,
  sourceNodeMap = null,
  binding = TEMPORAL_DISTANCE_BINDING,
} = {}) {
  const interpretation = binding.sourceSelection?.interpretation || 'adjusted';
  const parentIdentity = resolvePersistentNodeIdentity(parentId, reconciliation);
  const childIdentity = resolvePersistentNodeIdentity(childId, reconciliation);
  const parent = temporalEndpoint({
    nodeId: parentId,
    interpretation,
    nodeAgeMa: parentNodeAgeMa,
    nodeMetrics,
    reconciliation,
    divergenceData,
    mapping: parentMapping,
    sourceNodeMap,
  });
  const child = temporalEndpoint({
    nodeId: childId,
    interpretation,
    nodeAgeMa: childNodeAgeMa,
    nodeMetrics,
    reconciliation,
    divergenceData,
    mapping: childMapping,
    sourceNodeMap,
  });
  const sourceRefs = [...parent.sourceRefs, ...child.sourceRefs];
  const mappingRefs = [...parent.mappingRefs, ...child.mappingRefs];
  const noResolution = [parent, child].find(endpoint => endpoint.state !== 'resolved');
  if (noResolution) {
    return {
      bindingId: binding.bindingId,
      targetProperty: binding.targetProperty,
      result: null,
      interpretation: {
        kind: noResolution.kind,
        inputSourceRefs: sourceRefs,
        mappingRefs,
        originalValue: null,
        normalizedValue: null,
        units: noResolution.unit,
        method: null,
        qualification: noResolution.qualification || null,
        state: noResolution.state,
      },
      diagnostic: {
        state: noResolution.state,
        reason: noResolution.state === 'conflict'
          ? 'One or both temporal endpoints has conflicting qualifying estimates.'
          : noResolution.state === 'missing'
            ? 'One or both link endpoints has no eligible temporal value.'
            : `Temporal endpoint is ${noResolution.state}.`,
        sourceRefs,
        mappingRefs,
      },
      parentPersistentNodeId: parentIdentity.persistentNodeId,
      childPersistentNodeId: childIdentity.persistentNodeId,
    };
  }
  if (parent.unit !== child.unit) {
    return {
      bindingId: binding.bindingId,
      targetProperty: binding.targetProperty,
      result: null,
      interpretation: { kind: null, inputSourceRefs: sourceRefs, mappingRefs, originalValue: null, normalizedValue: null, units: null, method: null, qualification: null, state: 'invalid' },
      diagnostic: { state: 'invalid', reason: 'Endpoint interpretations or units are incompatible.', sourceRefs, mappingRefs },
      parentPersistentNodeId: parentIdentity.persistentNodeId,
      childPersistentNodeId: childIdentity.persistentNodeId,
    };
  }
  if (parent.kind !== child.kind) {
    return {
      bindingId: binding.bindingId,
      targetProperty: binding.targetProperty,
      result: null,
      interpretation: { kind: null, inputSourceRefs: sourceRefs, mappingRefs, originalValue: null, normalizedValue: null, units: null, method: null, qualification: null, state: 'invalid' },
      diagnostic: { state: 'invalid', reason: 'Endpoint interpretation kinds are incompatible.', sourceRefs, mappingRefs },
      parentPersistentNodeId: parentIdentity.persistentNodeId,
      childPersistentNodeId: childIdentity.persistentNodeId,
    };
  }
  if (parent.kind === 'conditional_position') {
    const parentSource = parent.sourceRefs?.[0]?.sourceId || null;
    const childSource = child.sourceRefs?.[0]?.sourceId || null;
    if (!parentSource || !childSource || parentSource !== childSource) {
      return {
        bindingId: binding.bindingId,
        targetProperty: binding.targetProperty,
        result: null,
        interpretation: { kind: 'conditional_position', inputSourceRefs: sourceRefs, mappingRefs, originalValue: null, normalizedValue: null, units: 'unverified_source_units', method: null, qualification: null, state: 'invalid' },
        diagnostic: { state: 'invalid', reason: 'Conditional endpoints do not share compatible source provenance.', sourceRefs, mappingRefs },
        parentPersistentNodeId: parentIdentity.persistentNodeId,
        childPersistentNodeId: childIdentity.persistentNodeId,
      };
    }
  }
  const distance = Math.abs(parent.value - child.value);
  const kind = parent.kind === 'adjusted'
    ? 'derived'
    : parent.kind;
  const method = parent.kind === 'adjusted'
    ? 'absolute_difference_of_selected_adjusted_node_ages'
    : parent.kind === 'source_reported'
      ? 'absolute_difference_of_source_reported_node_ages'
      : 'absolute_difference_of_compatible_conditional_positions';
  const unit = parent.unit;
  return {
    bindingId: binding.bindingId,
    targetProperty: binding.targetProperty,
    result: {
      value: distance,
      unit,
      dataType: 'number',
      text: kind === 'derived'
        ? `${distance} Ma adjusted-age difference`
        : kind === 'source_reported'
          ? `${distance} Ma source-reported difference`
          : `${distance} unverified relative units`,
      parentValue: parent.value,
      childValue: child.value,
      zero: distance === 0,
    },
    interpretation: {
      kind,
      inputSourceRefs: sourceRefs,
      mappingRefs,
      originalValue: [parent.value, child.value],
      normalizedValue: distance,
      units: unit,
      method,
      qualification: parent.kind === 'conditional_position'
        ? 'Both endpoints use compatible conditional-position provenance; not geological Ma.'
        : parent.qualification,
      correspondenceGrades: [
        parent.correspondenceGrade,
        child.correspondenceGrade,
      ].filter(Boolean),
      uncertainty: {
        parent: parent.uncertainty,
        child: child.uncertainty,
      },
      state: 'resolved',
    },
    diagnostic: {
      state: 'resolved',
      reason: kind === 'derived'
        ? 'Two exactly eligible adjusted ages produced an adjusted-age difference.'
        : 'Two compatible endpoint values produced a temporal difference.',
      sourceRefs,
      mappingRefs,
    },
    parentPersistentNodeId: parentIdentity.persistentNodeId,
    childPersistentNodeId: childIdentity.persistentNodeId,
  };
}

export function scaleTemporalDistance(distance, {
  pixelsPerUnit = 1,
  minimumPixels = 1,
  maximumPixels = 500,
  zeroPolicy = 'useMinimumNumericalConstraint',
} = {}) {
  if (!finiteNumber(distance) || distance < 0) return null;
  if (!finiteNumber(pixelsPerUnit) || !finiteNumber(minimumPixels) || !finiteNumber(maximumPixels)) return null;
  const scaled = distance * pixelsPerUnit;
  if (distance === 0 && zeroPolicy === 'preserveZero') return 0;
  return Math.min(maximumPixels, Math.max(minimumPixels, scaled));
}

function taxonomyBindingDiagnostic({
  state,
  reason,
  identity,
  sourceRefs = [],
  mappingRefs = [],
}) {
  return {
    bindingId: TAXONOMY_LABEL_BINDING.bindingId,
    targetProperty: TAXONOMY_LABEL_BINDING.targetProperty,
    result: null,
    interpretation: {
      kind: null,
      inputSourceRefs: sourceRefs,
      mappingRefs,
      originalValue: null,
      normalizedValue: null,
      units: null,
      method: null,
      qualification: null,
      state,
    },
    diagnostic: {
      state,
      reason,
      sourceRefs,
      mappingRefs,
    },
  };
}

function validTaxonomyName(item) {
  return item
    && typeof item.name === 'string'
    && item.name.trim().length > 0
    && typeof item.rank === 'string'
    && item.rank.trim().length > 0;
}

function correspondenceReviewStatus(item, reviewDecisions = []) {
  const evidenceId = item?.evidence_id || null;
  const decisionId = item?.reviewed_by_decision_id || null;
  const decision = (reviewDecisions || []).find(record =>
    (evidenceId && record.evidence_id === evidenceId)
    || (decisionId && record.decision_id === decisionId)
  );
  if (item?.review_status === 'rejected') return 'rejected';
  if (item?.review_status === 'unresolved') return 'unresolved';
  if (item?.review_status === 'provisional') return 'provisional';
  if (decision?.review_status) return decision.review_status;
  if (item?.review_status === 'accepted') return 'accepted';
  if (item?.review_status === 'candidate') return 'candidate';
  return 'candidate';
}

function terminalClassificationEntries({
  terminalClassifications,
  taxonId,
  nodeId,
  binding,
}) {
  if (!terminalClassifications) return [];
  const terminalId = taxonId || nodeId;
  let bySource = null;
  if (terminalClassifications.terminals?.[terminalId]?.sources) {
    bySource = {};
    for (const [provider, entry] of Object.entries(
      terminalClassifications.terminals[terminalId].sources
    )) {
      if (entry?.path?.length) {
        bySource[provider] = entry.path.map(item => ({
          rank: item.rank,
          name: item.name,
          provider,
          release: entry.release || terminalClassifications.source_releases?.[provider] || null,
        }));
      }
    }
  } else if (terminalClassifications[terminalId]) {
    bySource = terminalClassifications[terminalId];
  }
  if (!bySource) return [];
  const provider = binding.sourceSelection.provider;
  const release = binding.sourceSelection.release;
  return (bySource[provider] || []).map(item => ({
    ...item,
    provider,
    release: item.release || release,
  }));
}

export function resolveNodeTaxonomyLabel({
  nodeId,
  nodeType = null,
  taxonId = null,
  terminalClassifications = null,
  correspondenceEvidence = null,
  reconciliation = null,
  mapping = null,
  binding = TAXONOMY_LABEL_BINDING,
} = {}) {
  const identity = resolvePersistentNodeIdentity(nodeId, reconciliation);
  const identityRefs = identity.reconciliationRecord
    ? [{
        workingNodeId: identity.workingNodeId,
        persistentNodeId: identity.persistentNodeId,
      }]
    : [];
  if (mapping?.reviewStatus === 'stale') {
    return taxonomyBindingDiagnostic({
      state: 'stale',
      reason: 'The explicit taxonomy mapping is stale or invalid for the current identity/release.',
      identity,
      mappingRefs: identityRefs,
    });
  }

  if (nodeType === 'terminal' || (!nodeType && taxonId)) {
    const entries = terminalClassificationEntries({
      terminalClassifications,
      taxonId,
      nodeId,
      binding,
    });
    if (!entries.length) {
      return taxonomyBindingDiagnostic({
        state: 'missing',
        reason: 'No classification is available for the selected provider and release.',
        identity,
      });
    }
    const leaf = entries[entries.length - 1];
    if (leaf.release
      && leaf.release !== binding.sourceSelection.release) {
      return taxonomyBindingDiagnostic({
        state: 'stale',
        reason: 'Terminal classification release does not match the selected provider release.',
        identity,
        sourceRefs: entries.map(item => ({
          provider: item.provider,
          release: item.release,
          rank: item.rank,
          name: item.name,
        })),
      });
    }
    if (!validTaxonomyName(leaf)) {
      return taxonomyBindingDiagnostic({
        state: 'invalid',
        reason: 'The selected classification has an invalid rank or name.',
        identity,
        sourceRefs: [{
          provider: leaf.provider,
          release: leaf.release,
          originalValue: leaf,
        }],
      });
    }
    const sourceRefs = entries.map(item => ({
      provider: item.provider,
      release: item.release,
      rank: item.rank,
      name: item.name,
    }));
    return {
      bindingId: binding.bindingId,
      targetProperty: binding.targetProperty,
      result: {
        value: leaf.name,
        rank: leaf.rank,
        name: leaf.name,
        text: leaf.name,
        provider: leaf.provider,
        release: leaf.release,
        dataType: 'string',
      },
      interpretation: {
        kind: 'terminal_representation',
        inputSourceRefs: sourceRefs,
        mappingRefs: identityRefs,
        originalValue: leaf.name,
        normalizedValue: leaf.name,
        units: null,
        method: 'selected_provider_terminal_classification_leaf',
        qualification: null,
        correspondenceGrade: null,
        reviewStatus: 'accepted',
        state: 'resolved',
      },
      diagnostic: {
        state: 'resolved',
        reason: 'The selected provider supplies a terminal classification.',
        sourceRefs,
        mappingRefs: identityRefs,
      },
    };
  }

  const record = correspondenceEvidence?.nodes?.[nodeId];
  const items = record?.correspondences || [];
  if (!items.length) {
    if (mapping?.reviewStatus === 'rejected') {
      return taxonomyBindingDiagnostic({
        state: 'rejected',
        reason: 'The explicit taxonomy mapping is rejected.',
        identity,
        mappingRefs: identityRefs,
      });
    }
    if (mapping?.reviewStatus === 'unresolved') {
      return taxonomyBindingDiagnostic({
        state: 'unmapped',
        reason: 'The explicit taxonomy mapping is unresolved.',
        identity,
        mappingRefs: identityRefs,
      });
    }
    if (mapping?.reviewStatus === 'provisional') {
      return taxonomyBindingDiagnostic({
        state: 'provisional',
        reason: 'No eligible classification is available for this provisional mapping.',
        identity,
        mappingRefs: identityRefs,
      });
    }
    return taxonomyBindingDiagnostic({
      state: 'missing',
      reason: 'No internal-node correspondence evidence is available.',
      identity,
      mappingRefs: identityRefs,
    });
  }

  const selectedProvider = binding.sourceSelection.provider;
  const selectedRelease = binding.sourceSelection.release;
  const selected = items.filter(item =>
    (!item?.provider || item.provider === selectedProvider)
    && (!item?.release || item.release === selectedRelease)
  );
  const otherProviderClassifications = items.filter(item =>
    item?.provider
    && item.provider !== selectedProvider
    && validTaxonomyName(item)
    && !['rejected', 'unresolved'].includes(
      correspondenceReviewStatus(item, correspondenceEvidence?.review_decisions)
    )
  );
  if (otherProviderClassifications.length) {
    const selectedNames = new Set(selected.map(item => `${item.rank}::${item.name}`));
    const conflictingOtherNames = new Set(
      otherProviderClassifications
        .filter(item => !selectedNames.has(`${item.rank}::${item.name}`))
        .map(item => `${item.rank}::${item.name}`)
    );
    if (conflictingOtherNames.size > 0 && selected.length > 0) {
      return taxonomyBindingDiagnostic({
        state: 'conflict',
        reason: 'Selected-provider classification disagrees with another provider; providers are not merged.',
        identity,
        sourceRefs: [
          ...selected,
          ...otherProviderClassifications,
        ].map(item => ({
          provider: item.provider,
          release: item.release,
          rank: item.rank,
          name: item.name,
          evidenceId: item.evidence_id,
          reviewStatus: item.review_status || 'candidate',
        })),
        mappingRefs: identityRefs,
      });
    }
  }
  if (!selected.length) {
    return taxonomyBindingDiagnostic({
      state: 'missing',
      reason: 'The selected provider/release has no eligible internal-node correspondence.',
      identity,
      mappingRefs: identityRefs,
    });
  }

  const eligible = selected.filter(validTaxonomyName).map(item => ({
    item,
    reviewStatus: correspondenceReviewStatus(item, correspondenceEvidence?.review_decisions),
  }));
  if (eligible.length !== selected.length) {
    return taxonomyBindingDiagnostic({
      state: 'invalid',
      reason: 'An eligible selected-provider correspondence has an invalid rank or name.',
      identity,
      sourceRefs: selected.map(item => ({
        provider: item.provider,
        release: item.release,
        rank: item.rank,
        name: item.name,
        evidenceId: item.evidence_id,
      })),
      mappingRefs: identityRefs,
    });
  }

  const rejected = eligible.filter(entry => entry.reviewStatus === 'rejected');
  if (rejected.length === eligible.length) {
    return taxonomyBindingDiagnostic({
      state: 'rejected',
      reason: 'All selected-provider correspondences are rejected.',
      identity,
      sourceRefs: rejected.map(entry => ({
        provider: entry.item.provider,
        release: entry.item.release,
        evidenceId: entry.item.evidence_id,
      })),
      mappingRefs: identityRefs,
    });
  }
  const unresolved = eligible.filter(entry => entry.reviewStatus === 'unresolved');
  if (unresolved.length === eligible.length) {
    return taxonomyBindingDiagnostic({
      state: 'unmapped',
      reason: 'All selected-provider correspondences are unresolved.',
      identity,
      mappingRefs: identityRefs,
    });
  }

  const displayable = eligible.filter(entry =>
    ['accepted', 'provisional', 'candidate'].includes(entry.reviewStatus)
  );
  if (!displayable.length) {
    return taxonomyBindingDiagnostic({
      state: 'missing',
      reason: 'No selected-provider correspondence is eligible for graph label display.',
      identity,
      mappingRefs: identityRefs,
    });
  }

  const keys = new Set(displayable.map(entry =>
    `${entry.item.rank}::${entry.item.name}`
  ));
  if (keys.size > 1) {
    return taxonomyBindingDiagnostic({
      state: 'conflict',
      reason: 'The selected provider has multiple incompatible classifications for this node.',
      identity,
      sourceRefs: displayable.map(entry => ({
        provider: entry.item.provider,
        release: entry.item.release,
        rank: entry.item.rank,
        name: entry.item.name,
        evidenceId: entry.item.evidence_id,
        reviewStatus: entry.reviewStatus,
      })),
      mappingRefs: identityRefs,
    });
  }

  const entry = displayable[0];
  const item = entry.item;
  const status = entry.reviewStatus;
  const isScopedAssociation = item.relationship_type === 'node_association';
  const text = status === 'provisional'
    ? `[Provisional] ${item.name}`
    : status === 'candidate'
      ? `[Candidate] ${item.name}`
      : isScopedAssociation
        ? `[Scoped] ${item.name}`
        : item.name;
  const sourceRefs = displayable.map(candidate => ({
    provider: candidate.item.provider,
    release: candidate.item.release,
    rank: candidate.item.rank,
    name: candidate.item.name,
    evidenceId: candidate.item.evidence_id,
    reviewStatus: candidate.reviewStatus,
  }));
  const isExact = item.method === 'exact_selected_descendant_set_match'
    && item.extra_terminal_count === undefined
    && item.finding !== 'non_exact_mrca_span';
  const qualification = status === 'candidate'
    ? (isExact
      ? 'Candidate correspondence; not an accepted mapping.'
      : 'Candidate correspondence; not an exact clade, and not an accepted mapping.')
    : status === 'provisional'
      ? 'Provisional mapping.'
      : isScopedAssociation
        ? 'Scoped node association; not a claim of complete crown or stem membership.'
      : isExact
        ? null
        : 'Correspondence is not an exact sampled-descendant match.';
  return {
    bindingId: binding.bindingId,
    targetProperty: binding.targetProperty,
    result: {
      value: item.name,
      rank: item.rank,
      name: item.name,
      text,
      provider: item.provider,
      release: item.release,
      dataType: 'string',
    },
    interpretation: {
      kind: 'clade_correspondence',
      inputSourceRefs: sourceRefs,
      mappingRefs: identityRefs,
      originalValue: item.name,
      normalizedValue: item.name,
      units: null,
      method: item.method || 'provider_correspondence',
      qualification,
      correspondenceGrade: isExact ? 'exact_descendant_set_match' : 'non_exact',
      reviewStatus: status,
      state: status === 'provisional' ? 'provisional' : 'resolved',
    },
    diagnostic: {
      state: status === 'provisional' ? 'provisional' : 'resolved',
      reason: status === 'candidate'
        ? 'A candidate correspondence supplies a visibly qualified graph label.'
        : status === 'provisional'
          ? 'A provisional mapping supplies a visibly qualified graph label.'
          : 'An accepted correspondence supplies a graph label.',
      sourceRefs,
      mappingRefs: identityRefs,
    },
  };
}

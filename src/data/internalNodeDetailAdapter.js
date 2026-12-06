function escapeSourceNodePath(value) {
  return typeof value === 'string' ? value : null;
}

function relationshipLabel(record) {
  const relationship = record?.sampledMrcaRelationship?.relationshipClass;
  if (relationship === 'exact_descendant_set_match') return 'Exact sampled-descendant-set match';
  if (relationship === 'multiple_exact_matches') return 'Multiple exact descendant-set matches';
  if (relationship === 'full_tree_mrca_with_extra_descendants') return 'Full-tree MRCA with additional descendants';
  if (relationship === 'ambiguous_mrca') return 'Ambiguous full-tree MRCA';
  return 'Unresolved';
}

function formatNumber(value) {
  if (value === null || value === undefined || typeof value !== 'number') return 'Unavailable';
  if (Number.isInteger(value)) return String(value);
  return String(value);
}

function roundedAdjustedAge(estimateRecords) {
  const adjusted = estimateRecords.filter(estimate =>
    estimate.estimateType === 'adjusted_age'
    && estimate.correspondence?.grade === 'exact_sampled_node'
    && typeof estimate.centralEstimate === 'number'
    && Number.isFinite(estimate.centralEstimate)
  );
  return adjusted.length === 1
    ? `~${Math.round(adjusted[0].centralEstimate)} Ma`
    : null;
}

function taxonomicSummary(taxonomyCandidates, reconciliation) {
  const usable = taxonomyCandidates.filter(candidate =>
    candidate.reviewStatus !== 'rejected'
    && candidate.reviewStatus !== 'unresolved'
  );
  const names = [...new Set(usable.map(candidate => candidate.name).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const statuses = new Set(usable.map(candidate => candidate.reviewStatus));
  let status = 'No usable taxonomy';
  if (statuses.has('accepted')) status = 'Accepted';
  else if (statuses.has('provisional')) status = 'Provisional';
  else if (statuses.has('candidate')) status = 'Candidate';

  if (names.length > 1) status = 'Conflicting candidate evidence';

  const qualifications = [];
  if (reconciliation?.relationshipClass === 'full_tree_mrca_with_extra_descendants') {
    qualifications.push('Full-tree MRCA has additional descendants outside the sampled group.');
  }
  if (names.length > 1) qualifications.push('Conflicting or overlapping candidate names are retained without a selected identity.');
  if (usable.some(candidate => candidate.diagnostics?.includes('indistinguishable_from_cooccurring_groups'))) {
    qualifications.push('Provider classifications co-occur on this node and remain indistinguishable.');
  }

  return {
    taxonomicPath: names,
    fullTaxonomicSequence: usable.map(candidate => ({
      rank: candidate.rank,
      name: candidate.name,
      status: candidate.reviewStatus,
      evidenceId: candidate.evidenceId,
    })),
    taxonomicStatus: status,
    qualification: qualifications.join(' ') || null,
  };
}

export function buildInternalNodeDetail({
  hypothesisId,
  workingNodeId,
  fullTreePersistentNodeId,
  workingNode,
  sourceNodeMap,
  reconciliation,
  nodeMetrics,
  correspondenceEvidence,
  divergenceData,
  taxonomicConceptData,
  nodeTaxonomicTreatmentData,
  alternativeClassificationData,
  taxonomyMappingData,
}) {
  const records = reconciliation?.internalNodeRecords || [];
  let reconciliationRecord = records.find(record => record.workingNodeId === workingNodeId);
  if (!reconciliationRecord && fullTreePersistentNodeId) {
    reconciliationRecord = records.find(record =>
      record.directSourcePathMapping?.fullTreePersistentNodeId === fullTreePersistentNodeId
    );
    if (!reconciliationRecord) {
      reconciliationRecord = records.find(record =>
        (record.exactDescendantSetMatches || []).some(match =>
          match.fullTreePersistentNodeId === fullTreePersistentNodeId
        )
      );
    }
    if (!reconciliationRecord) {
      reconciliationRecord = records.find(record =>
        record.sampledMrcaRelationship?.fullTreeMrcaPersistentNodeId === fullTreePersistentNodeId
      );
    }
  }
  if (reconciliationRecord) {
    workingNodeId = reconciliationRecord.workingNodeId;
  }

  const sourceMapping = (sourceNodeMap?.nodes || []).find(
    entry => entry.working_node_id === workingNodeId
  );

  let metricRecord = null;
  const selectedFullTreeId =
    fullTreePersistentNodeId
    || reconciliationRecord?.directSourcePathMapping?.fullTreePersistentNodeId
    || null;
  if (selectedFullTreeId) {
    metricRecord = (nodeMetrics?.entries || []).find(
      record => record.persistent_id
        === selectedFullTreeId
    );
  }
  if (!metricRecord && sourceMapping?.source_path) {
    metricRecord = (nodeMetrics?.entries || []).find(
      record => {
        const key = record.source_key || '';
        return key.endsWith(`:${sourceMapping.source_path}`)
          || key.endsWith(`:${sourceMapping.source_path}/`);
      }
    );
  }

  const immediateChildren = workingNode?.children?.length
    ?? null;
  const isPolytomy = typeof immediateChildren === 'number'
    && immediateChildren > 2;

  const taxonomyCandidates = [];
  const correspondenceById = new Map();
  for (const nodeRecord of Object.values(correspondenceEvidence?.nodes || {})) {
    for (const item of nodeRecord.correspondences || []) {
      correspondenceById.set(item.evidence_id, item);
    }
  }
  const taxonomyRefs = reconciliationRecord?.taxonomyEvidenceRefs || [];
  for (const ref of taxonomyRefs) {
    const evidenceId = String(ref).split('::').slice(1).join('::');
    const item = correspondenceById.get(evidenceId);
    if (!item) continue;

    let reviewStatus = item.review_status || 'candidate';
    let traceableDecision = null;
    for (const decision of correspondenceEvidence?.review_decisions || []) {
      const exactEvidence =
        decision.evidence_id === evidenceId
        || item.reviewed_by_decision_id === decision.decision_id;
      if (exactEvidence) {
        traceableDecision = decision;
        reviewStatus = decision.review_status;
        break;
      }
    }

    if (item.review_status === 'provisional') reviewStatus = 'provisional';
    if (item.review_status === 'rejected') reviewStatus = 'rejected';
    if (item.review_status === 'unresolved') reviewStatus = 'unresolved';
    if (reviewStatus === 'accepted' && !traceableDecision) {
      reviewStatus = 'candidate';
    }

    taxonomyCandidates.push({
      evidenceId,
      provider: item.provider,
      release: item.release,
      rank: item.rank,
      name: item.name,
      reviewStatus,
      traceableDecisionId: traceableDecision?.decision_id || null,
      memberTerminalCount: item.member_terminal_count,
      diagnostics: item.diagnostics || [],
    });
  }

  const estimateRecords = [];
  if (divergenceData?.estimates) {
    const key = `${hypothesisId || 'phylo_working_314'}:${workingNodeId}`;
    let estimates = divergenceData.estimates[key]?.estimates
      || [];
    if (!estimates.length && divergenceData.divergenceEstimates) {
      estimates = divergenceData.divergenceEstimates?.[hypothesisId || 'phylo_working_314']?.[workingNodeId]
        || [];
    }
    for (const estimate of estimates) {
      const sourceId = estimate.sourceId || 'Unknown source identifier';
      const unit = estimate.unit || null;
      const isAdjusted =
        sourceId.includes('adjusted_age')
        || String(estimate.statisticDetail || '').toLowerCase().includes('adjusted age');
      estimateRecords.push({
        sourceId,
        centralEstimate: estimate.centralEstimate,
        unit,
        originalUnits: estimate.originalUnits,
        uncertaintyLower: estimate.uncertaintyLower,
        uncertaintyUpper: estimate.uncertaintyUpper,
        uncertaintyType: estimate.uncertaintyType,
        source: estimate.source,
        statisticDetail: estimate.statisticDetail,
        interpretation: estimate.interpretation,
        correspondence: estimate.correspondence || null,
        preferred: estimate.preferred === true,
        candidateStatus: 'candidate',
        estimateType:
          isAdjusted
            ? 'adjusted_age'
            : sourceId.includes('precomputed_age')
              ? 'precomputed_age'
              : sourceId.includes('sum_median_time')
                ? 'summary_time'
                : 'other_or_study',
        sourceReference:
          estimate.pubmedId
            ? `PubMed ${estimate.pubmedId}`
            : estimate.queryUrl
              ? estimate.queryUrl
              : estimate.sourceDatasetRef
                || estimate.source
                || null,
        sourceAuthors: Array.isArray(estimate.sourceAuthors)
          ? estimate.sourceAuthors
          : null,
        sourceYear: estimate.sourceYear ?? null,
        sourceTitle: estimate.sourceTitle ?? null,
        studyCount: estimate.studyCount ?? null,
        apiVersion: estimate.apiVersion ?? null,
      });
    }
  }

  const summary = taxonomicSummary(taxonomyCandidates, reconciliationRecord?.sampledMrcaRelationship
    ? {
        relationshipClass: reconciliationRecord.sampledMrcaRelationship.relationshipClass,
      }
    : null);

  const treatment = nodeTaxonomicTreatmentData?.nodes?.[workingNodeId] || null;
  const concepts = taxonomicConceptData?.concepts || [];
  const concept = treatment?.concept_id
    ? concepts.find(entry => entry.concept_id === treatment.concept_id) || null
    : null;
  const conceptPath = [];
  let currentConcept = concept;
  const conceptIds = new Set(concepts.map(entry => entry.concept_id));
  while (currentConcept) {
    conceptPath.unshift({
      conceptId: currentConcept.concept_id,
      name: currentConcept.name,
      rank: currentConcept.rank,
    });
    if (!currentConcept.parent_concept_id || !conceptIds.has(currentConcept.parent_concept_id)) break;
    currentConcept = concepts.find(entry =>
      entry.concept_id === currentConcept.parent_concept_id
    ) || null;
  }
  const mapping = (taxonomyMappingData?.mappings || [])
    .filter(item => item.target_node_id === workingNodeId);
  const alternatives = [];
  for (const [provider, providerData] of Object.entries(
    alternativeClassificationData?.providers || {}
  )) {
    const disagreement = (providerData.disagreements || [])
      .find(item => item.taxon_id === workingNodeId);
    if (disagreement) {
      alternatives.push({ provider, release: providerData.release, ...disagreement });
    }
  }
  const taxonomicTreatment = {
    nodeId: workingNodeId,
    treatment: treatment?.treatment || 'unnamed_phylogenetic_ancestor',
    concept,
    conceptPath,
    relationshipType: treatment?.relationship_type || null,
    reviewStatus: treatment?.review_status || 'unresolved',
    scope: treatment?.scope || null,
    evidenceRefs: treatment?.evidence_refs || [],
    alternatives,
    mappings: mapping,
  };

  return {
    workingNodeId,
    fullTreePersistentNodeId:
      reconciliationRecord?.directSourcePathMapping?.fullTreePersistentNodeId
      ?? metricRecord?.persistent_id
      ?? null,
    sourcePath: reconciliationRecord?.directSourcePathMapping?.sourcePath
      ?? escapeSourceNodePath(sourceMapping?.source_path),
    nodeType: 'internal',
    descendantTerminalCount: metricRecord?.descendant_terminal_count
      ?? null,
    immediateChildren: immediateChildren,
    isPolytomy,
    rootToNodeRaw: metricRecord?.root_to_node_raw ?? null,
    nodeToTipRawMin: metricRecord?.node_to_tip_raw_min ?? null,
    nodeToTipRawMax: metricRecord?.node_to_tip_raw_max ?? null,
    conditionalAgePositionRaw:
      metricRecord?.conditional_age_position_raw ?? null,
    rawBranchLengthUnits: 'unverified',
    temporalStatus: 'raw_temporal_context',
    reconciliation: reconciliationRecord
      && reconciliationRecord.sampledMrcaRelationship
      ? {
          relationshipClass:
            reconciliationRecord.sampledMrcaRelationship.relationshipClass,
          relationshipLabel: relationshipLabel(reconciliationRecord),
          workingSampledDescendantCount:
            reconciliationRecord.sampledMrcaRelationship.workingSampledDescendantCount,
          fullTreeMrcaPersistentNodeId:
            reconciliationRecord.sampledMrcaRelationship.fullTreeMrcaPersistentNodeId,
          fullTreeMrcaDescendantCount:
            reconciliationRecord.sampledMrcaRelationship.fullTreeMrcaDescendantCount,
          additionalFullTreeDescendantCount:
            reconciliationRecord.sampledMrcaRelationship.additionalFullTreeDescendantCount,
          exactMatches:
            reconciliationRecord.exactDescendantSetMatches.map(match => ({
              fullTreePersistentNodeId: match.fullTreePersistentNodeId,
              matchingDescendantCount: match.matchingDescendantCount,
              relationshipClass: match.relationshipClass,
            })),
          directSourcePath:
            reconciliationRecord.directSourcePathMapping,
          limitation:
            reconciliationRecord.sampledMrcaRelationship.limitation,
        }
      : null,
    taxonomyCandidates,
    taxonomicTreatment,
    estimates: estimateRecords,
    summary: {
      taxonomicPath: summary.taxonomicPath,
      defaultAge: roundedAdjustedAge(estimateRecords),
      taxonomicStatus: summary.taxonomicStatus,
      qualification: summary.qualification,
      fullTaxonomicSequence: summary.fullTaxonomicSequence,
    },
  };
}

export function formatRawMetric(value) {
  return formatNumber(value);
}

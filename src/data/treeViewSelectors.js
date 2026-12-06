import { correspondenceSupportsExactNavigation } from './treeViewContract.js';

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isViewRelationshipValidFor(viewA, viewB, relationship) {
  if (!relationship || typeof relationship !== 'object') return false;
  if (![
    viewA?.viewType,
    viewB?.viewType,
  ].includes('taxonomy') || ![
    viewA?.viewType,
    viewB?.viewType,
  ].includes('phylogeny')) {
    return false;
  }
  if (!isNonEmptyString(relationship.relationshipId) ||
      !isNonEmptyString(relationship.scope) ||
      !isNonEmptyString(relationship.basis) ||
      relationship.reviewStatus !== 'accepted' ||
      ![
        'production', 'fictional_fixture', 'local_working',
      ].includes(relationship.scientificStatus)) {
    return false;
  }
  const keys = [viewA?.viewKey, viewB?.viewKey];
  if (!keys.every(isNonEmptyString)) return false;
  return (
    relationship.taxonomyViewKey === viewA.viewKey &&
    relationship.phylogenyViewKey === viewB.viewKey
  ) || (
    relationship.taxonomyViewKey === viewB.viewKey &&
    relationship.phylogenyViewKey === viewA.viewKey
  );
}

export function selectViewRelationships(viewA, viewB, relationships) {
  const matches = Array.isArray(relationships)
    ? relationships.filter(record =>
      isViewRelationshipValidFor(viewA, viewB, record)
    )
    : [];
  return {
    eligible: matches.length > 0,
    matchState: matches.length === 0
      ? 'none'
      : matches.length === 1
        ? 'unique'
        : 'multiple',
    count: matches.length,
    matches,
    navigationEligible: false,
  };
}

function recordField(record, ...names) {
  for (const name of names) {
    if (record && Object.prototype.hasOwnProperty.call(record, name)) {
      return record[name];
    }
  }
  return undefined;
}

function endpointMatchesView(record, context, view, fieldNames) {
  const recordViewKey = recordField(record, ...fieldNames);
  const contextViewKey = recordField(context, ...fieldNames);
  const endpointViewKey = recordViewKey ?? contextViewKey;
  return endpointViewKey === view?.viewKey;
}

function optionalIdentityMatches(record, context, viewFields, expected) {
  const recordValue = recordField(record, ...viewFields);
  const contextValue = recordField(context, ...viewFields);
  const value = recordValue ?? contextValue;
  return value === undefined || value === null || value === expected;
}

function hasValidNodeEndpoints(record, context, {
  taxonomyView,
  phylogenyView,
  taxonomyPlacementId,
  phylogenyNodeId,
}) {
  const recordTaxonomyViewKey = endpointMatchesView(
    record,
    context,
    taxonomyView,
    ['taxonomyViewKey', 'taxonomy_view_key']
  );
  const recordPhylogenyViewKey = endpointMatchesView(
    record,
    context,
    phylogenyView,
    ['phylogenyViewKey', 'phylogeny_view_key']
  );
  if (!recordTaxonomyViewKey || !recordPhylogenyViewKey) return false;

  if (!optionalIdentityMatches(
    record,
    context,
    ['classificationId', 'classification_id'],
    taxonomyView.classificationId
  ) || !optionalIdentityMatches(
    record,
    context,
    ['releaseId', 'release_id', 'taxonomyReleaseId', 'taxonomy_release_id'],
    taxonomyView.releaseId
  ) || !optionalIdentityMatches(
    record,
    context,
    ['componentId', 'component_id', 'taxonomyComponentId', 'taxonomy_component_id'],
    taxonomyView.componentId
  ) || !optionalIdentityMatches(
    record,
    context,
    ['hypothesisId', 'hypothesis_id', 'phylogenyHypothesisId'],
    phylogenyView.hypothesisId
  ) || !optionalIdentityMatches(
    record,
    context,
    ['datasetVersionId', 'dataset_version_id', 'phylogenyVersionId', 'phylogeny_version_id'],
    phylogenyView.datasetVersionId
  )) {
    return false;
  }

  const placementId = recordField(
    record,
    'taxonomyPlacementId',
    'taxonomy_placement_id',
    'placementId',
    'placement_id',
    'conceptId',
    'concept_id'
  );
  const nodeId = recordField(
    record,
    'phylogenyNodeId',
    'phylogeny_node_id',
    'nodeId',
    'node_id',
    'targetNodeId',
    'target_node_id'
  );
  return placementId === taxonomyPlacementId && nodeId === phylogenyNodeId;
}

function isExactCorrespondenceEligible(record) {
  const recordId = recordField(
    record,
    'mappingId',
    'mapping_id',
    'id',
    'assertionId',
    'assertion_id'
  );
  return isNonEmptyString(recordId) &&
    correspondenceSupportsExactNavigation(record);
}

function correspondenceSummary(record) {
  return {
    recordId: recordField(
      record,
      'mappingId',
      'mapping_id',
      'id',
      'assertionId',
      'assertion_id'
    ) ?? null,
    provenance: recordField(record, 'provenance', 'evidence') ?? null,
    reviewStatus: recordField(
      record,
      'reviewStatus',
      'review_status',
      'status'
    ) ?? null,
    relationshipType: recordField(
      record,
      'relationshipType',
      'relationship_type'
    ) ?? null,
    record,
  };
}

export function selectExactNodeCorrespondences({
  taxonomyView,
  phylogenyView,
  taxonomyPlacementId,
  phylogenyNodeId,
  records,
  context = null,
}) {
  if (
    taxonomyView?.viewType !== 'taxonomy' ||
    phylogenyView?.viewType !== 'phylogeny' ||
    !isNonEmptyString(taxonomyPlacementId) ||
    !isNonEmptyString(phylogenyNodeId)
  ) {
    return exactNavigationResult([]);
  }

  const matches = (Array.isArray(records) ? records : [])
    .filter(record => isExactCorrespondenceEligible(record))
    .filter(record => hasValidNodeEndpoints(record, context, {
      taxonomyView,
      phylogenyView,
      taxonomyPlacementId,
      phylogenyNodeId,
    }));
  return exactNavigationResult(matches);
}

function exactNavigationResult(records) {
  const matches = records.map(correspondenceSummary);
  return {
    matchState: matches.length === 0
      ? 'none'
      : matches.length === 1
        ? 'unique'
        : 'multiple',
    eligible: matches.length === 1,
    ambiguous: matches.length > 1,
    count: matches.length,
    match: matches.length === 1 ? matches[0] : null,
    matches,
  };
}


import { SchemaValidator, ValidationError } from './schemaValidator.js';

export const TREE_VIEW_CONTRACT_VERSION = '1.0';

export function taxonomyViewKey(classificationId, releaseId, componentId) {
  return `taxonomy:${encodeURIComponent(classificationId)}` +
    `:${encodeURIComponent(releaseId)}` +
    `:${encodeURIComponent(componentId)}`;
}

export function phylogenyViewKey(
  hypothesisId,
  datasetVersionId = null,
  datasetPackageId = null,
  datasetId = null
) {
  const versionIdentity =
    datasetVersionId || datasetPackageId || datasetId || hypothesisId;
  return `phylogeny:${encodeURIComponent(hypothesisId)}` +
    `:${encodeURIComponent(versionIdentity)}`;
}

export function createTaxonomyView({
  classificationId,
  releaseId,
  componentId,
  packageId,
  provider,
  providerRelease,
  displayName = null,
  scientificStatus = 'source_classification',
  presentable = true,
  availabilityBasis = 'classification component available as an independent forest view',
  correspondenceCoverage = 'not_declared',
}) {
  validateRequired({
    classificationId,
    releaseId,
    componentId,
    packageId,
    provider,
    providerRelease,
    scientificStatus,
    availabilityBasis,
  }, [
    'classificationId', 'releaseId', 'componentId', 'packageId', 'provider',
    'providerRelease', 'scientificStatus', 'availabilityBasis',
  ], 'taxonomy view');
  return {
    viewKey: taxonomyViewKey(classificationId, releaseId, componentId),
    viewType: 'taxonomy',
    classificationId,
    releaseId,
    componentId,
    packageId,
    provider,
    providerRelease,
    displayName,
    scientificStatus,
    availability: {
      presentable,
      basis: availabilityBasis,
      correspondenceCoverage,
    },
  };
}

export function createPhylogenyView({
  hypothesisId,
  datasetVersionId = null,
  datasetId,
  datasetPackageId,
  provider,
  sourceRelease,
  displayName = null,
  scientificStatus = 'source_hypothesis',
  presentable = true,
  availabilityBasis = 'phylogenetic hypothesis available as an independent tree view',
  correspondenceCoverage = 'not_declared',
}) {
  validateRequired({
    hypothesisId,
    datasetId,
    datasetPackageId,
    provider,
    sourceRelease,
    scientificStatus,
    availabilityBasis,
  }, [
    'hypothesisId', 'datasetId', 'datasetPackageId', 'provider', 'sourceRelease',
    'scientificStatus', 'availabilityBasis',
  ], 'phylogeny view');
  return {
    viewKey: phylogenyViewKey(
      hypothesisId,
      datasetVersionId,
      datasetPackageId,
      datasetId
    ),
    viewType: 'phylogeny',
    hypothesisId,
    datasetVersionId,
    datasetId,
    datasetPackageId,
    provider,
    sourceRelease,
    displayName,
    scientificStatus,
    availability: {
      presentable,
      basis: availabilityBasis,
      correspondenceCoverage,
    },
  };
}

export function createViewRelationship({
  relationshipId,
  taxonomyView,
  phylogenyView,
  scope,
  basis,
  mappingSetRef = null,
  reviewStatus,
  scientificStatus,
}) {
  if (taxonomyView?.viewType !== 'taxonomy' ||
      phylogenyView?.viewType !== 'phylogeny') {
    throw new ValidationError(
      'A view relationship requires one taxonomy and one phylogeny endpoint'
    );
  }
  if (reviewStatus !== 'accepted') {
    throw new ValidationError(
      'A view relationship must be explicitly declared and accepted'
    );
  }
  if (!scope?.trim() || !basis?.trim()) {
    throw new ValidationError(
      'A view relationship requires explicit scope and basis'
    );
  }
  validateRequired(
    { relationshipId, scientificStatus },
    ['relationshipId', 'scientificStatus'],
    'view relationship'
  );
  return {
    relationshipId,
    taxonomyViewKey: taxonomyView.viewKey,
    phylogenyViewKey: phylogenyView.viewKey,
    scope,
    basis,
    mappingSetRef,
    reviewStatus,
    scientificStatus,
  };
}

export function correspondenceSupportsExactNavigation(correspondence) {
  const status = correspondence?.review_status ??
    correspondence?.reviewStatus ??
    correspondence?.status;
  const relationshipType = correspondence?.relationship_type ??
    correspondence?.relationshipType;
  return status === 'accepted' &&
    (
      relationshipType === 'terminal_representation' ||
      relationshipType === 'clade_correspondence'
    ) &&
    correspondence.exact !== false;
}

export function createColBaseTaxonomyViews(componentIndex, packageManifest) {
  validateRequired(componentIndex?.metadata || {}, [
    'classificationId', 'releaseId', 'provider', 'providerRelease',
  ], 'CoL Base component index');
  validateRequired(packageManifest || {}, ['packageId'], 'CoL Base package manifest');
  if (!Array.isArray(componentIndex.components)) {
    throw new ValidationError('CoL Base component index lacks components');
  }
  return componentIndex.components.map(component => createTaxonomyView({
    classificationId: componentIndex.metadata.classificationId,
    releaseId: componentIndex.metadata.releaseId,
    componentId: component.componentId,
    packageId: packageManifest.packageId,
    provider: componentIndex.metadata.provider,
    providerRelease: componentIndex.metadata.providerRelease,
    displayName: component.name,
  }));
}

export function validateTreeViewContract(document, schema) {
  new SchemaValidator(schema).validate(document);
  const views = new Map(document.views.map(view => [view.viewKey, view]));
  if (views.size !== document.views.length) {
    throw new ValidationError('Tree view keys must be unique');
  }
  for (const view of document.views) {
    if (!['taxonomy', 'phylogeny'].includes(view.viewType)) {
      throw new ValidationError(`Invalid view type for ${view.viewKey}`);
    }
    if (!view.availability ||
        typeof view.availability.presentable !== 'boolean' ||
        !view.availability.basis ||
        ![
          'not_declared', 'none', 'candidate_only', 'partial', 'fixture_reviewed',
        ].includes(view.availability.correspondenceCoverage)) {
      throw new ValidationError(`Invalid availability for ${view.viewKey}`);
    }
    if (view.viewType === 'taxonomy') {
      validateRequired(view, [
        'classificationId', 'releaseId', 'componentId', 'packageId',
        'provider', 'providerRelease', 'scientificStatus',
      ], 'taxonomy view');
      if (![
        'source_classification', 'fictional_fixture', 'local_working',
      ].includes(view.scientificStatus)) {
        throw new ValidationError('Invalid taxonomy scientific status');
      }
      if (view.viewKey !== taxonomyViewKey(
        view.classificationId,
        view.releaseId,
        view.componentId
      )) {
        throw new ValidationError('Taxonomy view key does not match identity');
      }
    } else {
      validateRequired(view, [
        'hypothesisId', 'datasetId', 'datasetPackageId', 'provider',
        'sourceRelease', 'scientificStatus',
      ], 'phylogeny view');
      if (![
        'source_hypothesis', 'fictional_fixture', 'local_working',
      ].includes(view.scientificStatus)) {
        throw new ValidationError('Invalid phylogeny scientific status');
      }
      if (view.viewKey !== phylogenyViewKey(
        view.hypothesisId,
        view.datasetVersionId,
        view.datasetPackageId,
        view.datasetId
      )) {
        throw new ValidationError('Phylogeny view key does not match identity');
      }
    }
  }
  for (const relationship of document.relationships) {
    const taxonomyView = views.get(relationship.taxonomyViewKey);
    const phylogenyView = views.get(relationship.phylogenyViewKey);
    if (taxonomyView?.viewType !== 'taxonomy' ||
        phylogenyView?.viewType !== 'phylogeny') {
      throw new ValidationError(
        `View relationship ${relationship.relationshipId} has an unknown endpoint`
      );
    }
    if (relationship.reviewStatus !== 'accepted') {
      throw new ValidationError(
        `View relationship ${relationship.relationshipId} is not accepted`
      );
    }
    if (!relationship.scope?.trim() || !relationship.basis?.trim()) {
      throw new ValidationError(
        `View relationship ${relationship.relationshipId} lacks scope or basis`
      );
    }
    if (![
      'production', 'fictional_fixture', 'local_working',
    ].includes(relationship.scientificStatus)) {
      throw new ValidationError(
        `View relationship ${relationship.relationshipId} has invalid scientific status`
      );
    }
  }
  return { valid: true, viewCount: views.size };
}

function validateRequired(value, fields, description) {
  for (const field of fields) {
    if (value[field] === undefined || value[field] === null || value[field] === '') {
      throw new ValidationError(`${description} lacks ${field}`);
    }
  }
}

const OFFICIAL_TAXONOMY_POLICIES = Object.freeze([
  Object.freeze({
    policyId: 'official:col-base-26.10',
    classificationId:
      'pe:classification:5b2976a1-3b15-47c9-b3dc-09a708322be6',
    releaseId:
      'pe:classification-release:e60d3905-d613-459e-af35-84316441debb',
  }),
]);

const OFFICIAL_PHYLOGENY_POLICIES = Object.freeze([
  Object.freeze({
    policyId: 'official:working-314',
    hypothesisId: 'phylo_working_314',
    datasetId: 'working-314',
  }),
  Object.freeze({
    policyId: 'official:taxonomy-filtered-tetrapod-tt6',
    hypothesisId: 'phylo_tetrapods_col_filtered_tt6',
    datasetId: 'taxonomy-filtered-tetrapod-tt6',
  }),
  Object.freeze({
    policyId: 'official:working-314-pruned',
    hypothesisId: 'phylo_working_314_pruned',
    datasetId: 'working-314-pruned',
  }),
]);

export function getViewProductSupport(view) {
  if (!view || typeof view !== 'object') {
    return {
      officiallySupported: false,
      supportState: 'unknown',
      technicalAvailability: false,
      policyId: null,
    };
  }
  let policy = null;
  if (view.viewType === 'taxonomy') {
    policy = OFFICIAL_TAXONOMY_POLICIES.find(candidate =>
      candidate.classificationId === view.classificationId &&
      candidate.releaseId === view.releaseId
    );
  } else if (view.viewType === 'phylogeny') {
    policy = OFFICIAL_PHYLOGENY_POLICIES.find(candidate =>
      candidate.hypothesisId === view.hypothesisId &&
      candidate.datasetId === view.datasetId
    );
  }
  return {
    officiallySupported: Boolean(policy),
    supportState: policy
      ? 'official'
      : view.scientificStatus === 'fictional_fixture'
        ? 'development_fixture'
        : 'unsupported',
    technicalAvailability: view.availability?.presentable === true,
    policyId: policy?.policyId ?? null,
  };
}

export const OFFICIAL_VIEW_SUPPORT = Object.freeze({
  taxonomy: OFFICIAL_TAXONOMY_POLICIES,
  phylogeny: OFFICIAL_PHYLOGENY_POLICIES,
});


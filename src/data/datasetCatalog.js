const DATASET_DIRECTORIES = Object.freeze({
  'col-base-taxonomy': './data/col-base-taxonomy-browser-v1',
  'phylopic-filtered-col-tetrapod-unpruned': './data/phylopic-filtered-col-tetrapod-unpruned-v1',
  'phylopic-filtered-col-tetrapod-pruned': './data/phylopic-filtered-col-tetrapod-pruned-v1',
  'working-314': './data/working-314',
  'working-314-pruned': './data/working-314-pruned-v1',
  'taxonomy-filtered-tetrapod-tt6': './data/taxonomy-filtered-tetrapod-tt6-v1',
});

export const TAXONOMY_DATASET_IDS = Object.freeze([
  'col-base-taxonomy',
  'phylopic-filtered-col-tetrapod-unpruned',
  'phylopic-filtered-col-tetrapod-pruned',
]);
export const PHYLOGENY_DATASET_IDS = Object.freeze([
  'working-314',
  'working-314-pruned',
  'taxonomy-filtered-tetrapod-tt6',
]);

export function getDatasetDirectory(datasetId) {
  if (!Object.hasOwn(DATASET_DIRECTORIES, datasetId)) {
    throw new Error(`Unavailable dataset: ${datasetId}`);
  }
  return DATASET_DIRECTORIES[datasetId];
}

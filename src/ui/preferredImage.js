export function imagePreferenceIdentity(detail) {
  const first = (detail.image_assertions || []).find(
    image => image.association === 'specific_node_exact_title'
  );
  return {
    kind: 'provisional',
    specificNodeUuid: first?.specific_node_uuid || null,
    sourceProvider: 'cladovision-candidate',
    sourceTaxonId: detail.candidate_id,
    workingTaxonId: detail.working_display_taxon_id,
    scientificName: detail.roster?.scientific_name_candidate || '',
  };
}

export function resolvePreferredImage(detail, preferenceStore, localInventory, identity = imagePreferenceIdentity(detail)) {
  const images = (detail.image_assertions || []).filter(
    image => image.association === 'specific_node_exact_title'
  );
  const saved = preferenceStore.get(identity);
  const image = saved
    ? images.find(item => item.image_uuid === saved.imageUuid) || (saved.image ? {
      image_uuid: saved.imageUuid,
      attribution: saved.image.attribution,
      contributor: saved.image.contributor,
      license_url: saved.image.licenseUrl,
      image_api_url: saved.image.sourceUrl,
      vector_url: saved.image.vectorUrl,
    } : null)
    : images[0] || null;
  return { identity, images, saved, image, url: imageUrl(image, localInventory) };
}

export function imageUrl(image, localInventory) {
  if (!image) return null;
  const item = (localInventory?.species || [])
    .flatMap(species => species.images || [])
    .find(candidate => candidate.image_uuid === image.image_uuid);
  if (item?.download_status === 'downloaded' && item.local_file) {
    return `./${item.local_file}`;
  }
  return image.vector_url || image.source_file_url || null;
}

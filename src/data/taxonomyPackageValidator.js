export function validateTaxonomyPackage({
  registry,
  classifications = [],
  correspondenceSets = [],
  phylogenies = [],
  enrichments = [],
  fossilRecords = [],
}) {
  const errors = [];
  const concepts = new Map((registry?.concepts || []).map(record => [record.id, record]));
  const nameUsages = new Map((registry?.nameUsages || []).map(record => [record.id, record]));
  const externalIds = new Map((registry?.externalIdentifiers || []).map(record => [record.id, record]));
  const nodeIds = new Set(
    phylogenies.flatMap(phylogeny => (phylogeny.nodes || []).map(node => node.id))
  );
  const specimenIds = new Set(
    fossilRecords.flatMap(release => (release.specimens || []).map(record => record.id))
  );
  const assertUnique = (records, label) => {
    const ids = records.map(record => record.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) errors.push(`${label} contains duplicate record IDs`);
  };
  const typedIdPattern =
    /^pe:[a-z0-9-]+:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const assertTypedIds = (records, label) => {
    for (const record of records) {
      if (record.id && !typedIdPattern.test(record.id)) {
        errors.push(`${label} contains non-UUID typed ID ${record.id}`);
      }
    }
  };

  assertUnique(registry?.concepts || [], 'Concept registry');
  assertUnique(registry?.nameUsages || [], 'Name-usage registry');
  assertUnique(registry?.externalIdentifiers || [], 'External-identifier registry');
  assertTypedIds(registry?.concepts || [], 'Concept registry');
  assertTypedIds(registry?.nameUsages || [], 'Name-usage registry');
  assertTypedIds(registry?.externalIdentifiers || [], 'External-identifier registry');

  for (const usage of nameUsages.values()) {
    if (usage.mappedConceptId && !concepts.has(usage.mappedConceptId)) {
      errors.push(`Name usage ${usage.id} references missing concept ${usage.mappedConceptId}`);
    }
    if (usage.acceptedNameUsageId && !nameUsages.has(usage.acceptedNameUsageId)) {
      errors.push(`Name usage ${usage.id} references missing accepted usage ${usage.acceptedNameUsageId}`);
    }
  }
  for (const external of externalIds.values()) {
    const exists = external.subjectType === 'taxon'
      ? concepts.has(external.subjectId)
      : external.subjectType === 'name_usage'
        ? nameUsages.has(external.subjectId)
        : external.subjectType === 'specimen'
          ? specimenIds.has(external.subjectId)
          : external.subjectType === 'phylogeny_node'
            ? nodeIds.has(external.subjectId)
            : false;
    if (!exists) errors.push(`External identifier ${external.id} references missing ${external.subjectType} ${external.subjectId}`);
  }

  for (const classification of classifications) {
    const placements = classification.placements || [];
    assertUnique(placements, `Classification ${classification.releaseId}`);
    const placementById = new Map(placements.map(record => [record.id, record]));
    for (const placement of placements) {
      if (placement.parentPlacementId && !placementById.has(placement.parentPlacementId)) {
        errors.push(`Placement ${placement.id} references missing parent placement ${placement.parentPlacementId}`);
      }
      if (placement.subjectType === 'taxon' && !concepts.has(placement.subjectId)) {
        errors.push(`Placement ${placement.id} references missing concept ${placement.subjectId}`);
      }
      if (placement.sourceNameUsageId && !nameUsages.has(placement.sourceNameUsageId)) {
        errors.push(`Placement ${placement.id} references missing name usage ${placement.sourceNameUsageId}`);
      }
    }
    const visit = (id, seen = new Set()) => {
      if (seen.has(id)) return false;
      const placement = placementById.get(id);
      if (!placement || !placement.parentPlacementId) return true;
      seen.add(id);
      return visit(placement.parentPlacementId, seen);
    };
    for (const placement of placements) {
      if (!visit(placement.id)) errors.push(`Classification ${classification.releaseId} contains a placement cycle at ${placement.id}`);
    }
  }

  for (const phylogeny of phylogenies) {
    const nodes = phylogeny.nodes || [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    const persistentIds = new Set();
    for (const node of nodes) {
      if (node.persistentId) {
        if (persistentIds.has(node.persistentId)) {
          errors.push(`Phylogeny ${phylogeny.hypothesisId} has duplicate persistent node ID ${node.persistentId}`);
        }
        persistentIds.add(node.persistentId);
      }
      if (node.parentId && !byId.has(node.parentId)) {
        errors.push(`Node ${node.id} references missing parent ${node.parentId}`);
      }
    }
  }

  for (const mappingSet of correspondenceSets) {
    const assertions = mappingSet.assertions || [];
    assertUnique(assertions, `Correspondence set ${mappingSet.versionId}`);
    for (const assertion of assertions) {
      if (!concepts.has(assertion.conceptId)) {
        errors.push(`Correspondence ${assertion.id} references missing concept ${assertion.conceptId}`);
      }
      if (assertion.nodeId && nodeIds.size && !nodeIds.has(assertion.nodeId)) {
        errors.push(`Correspondence ${assertion.id} references missing node ${assertion.nodeId}`);
      }
    }
  }

  for (const enrichment of enrichments) {
    for (const record of [...(enrichment.wikipedia || []), ...(enrichment.phylopic || [])]) {
      if (record.targetType === 'taxon' && !concepts.has(record.targetId)) {
        errors.push(`Enrichment ${record.id} references missing concept ${record.targetId}`);
      }
      if (record.targetType === 'name_usage' && !nameUsages.has(record.targetId)) {
        errors.push(`Enrichment ${record.id} references missing name usage ${record.targetId}`);
      }
      if (record.targetType === 'specimen' && !specimenIds.has(record.targetId)) {
        errors.push(`Enrichment ${record.id} references missing specimen ${record.targetId}`);
      }
      if (record.targetType === 'phylogeny_node' && !nodeIds.has(record.targetId)) {
        errors.push(`Enrichment ${record.id} references missing phylogeny node ${record.targetId}`);
      }
    }
  }

  for (const fossilRelease of fossilRecords) {
    const specimens = new Set((fossilRelease.specimens || []).map(record => record.id));
    for (const record of fossilRelease.specimens || []) {
      if (record.taxonConceptId && !concepts.has(record.taxonConceptId)) {
        errors.push(`Specimen ${record.id} references missing concept ${record.taxonConceptId}`);
      }
    }
    for (const record of fossilRelease.occurrences || []) {
      if (record.specimenId && !specimens.has(record.specimenId)) {
        errors.push(`Occurrence ${record.id} references missing specimen ${record.specimenId}`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

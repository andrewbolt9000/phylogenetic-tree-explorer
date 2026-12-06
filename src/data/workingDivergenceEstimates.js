/**
 * Working 314 divergence-estimates dataset: builder and validator.
 *
 * Prepares data/working-314/divergence-estimates.json from the RETAINED
 * extracted TimeTree evidence (estimate_inventory.jsonl of the published
 * temporal-evidence investigation). No external source is queried and the raw
 * archives are not reprocessed.
 *
 * What the source values represent (established by the TT6 semantics report,
 * data/initial_lists/working314_published_temporal_evidence_v1/timetree6_age_and_newick_semantics.md):
 * - `sum_median_time`, `studies.precomputed_age`, `studies.adjusted_age` are
 *   three DISTINCT TimeTree synthesis values with partially unresolved field
 *   semantics; they are kept as separate estimate records and never merged.
 * - `precomputed_ci_low/high` bounds are attached only to the precomputed
 *   record, because their association with the other fields is unresolved.
 * - Individual study times are published estimates AS STANDARDIZED AND MATCHED
 *   BY TIMETREE to the pair divergence; original publication units and node
 *   identities are not independently verified.
 * - TT6 Newick branch lengths have UNVERIFIED units and are therefore never
 *   converted into estimates here.
 * - Aves 1.3 projection-based candidates are excluded: their node
 *   correspondence rests on partition projection with unresolved taxonomy
 *   crosswalk entries and is not defensible without study-level review.
 *
 * Node correspondence:
 * - Each pairwise query's estimates attach to the Working 314 node that is the
 *   MRCA of the two query taxa. For six pairs both taxa are sampled terminals,
 *   so the correspondence is recomputed from descendant membership
 *   (grade `exact_sampled_node` for the synthesis records). For human-chimp,
 *   Homo is not sampled; the node is the unary parent whose omitted source
 *   child is the documented sister lineage (grade `partial`).
 * - Study-level records always carry grade `partial`: TimeTree's clade
 *   matching attributes them to the divergence, but each study's own tree and
 *   node identity remain unreviewed.
 *
 * The `preferred` designation on adjusted-age records implements the
 * documented maintainer decision in ABOUT.md ("CladoVision uses the adjusted
 * age supplied by TimeTree as its default age representation"); alternatives
 * remain independently available and nothing is silently selected.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const HYPOTHESIS_ID = 'phylo_working_314';
const INVENTORY_REF = 'data/initial_lists/working314_published_temporal_evidence_v1/estimate_inventory.jsonl';
const SEMANTICS_REF = 'data/initial_lists/working314_published_temporal_evidence_v1/timetree6_age_and_newick_semantics.md';
const PREFERRED_RATIONALE = 'ABOUT.md maintainer decision: "CladoVision uses the adjusted age supplied by TimeTree '
  + 'as its default age representation." Alternatives remain independently available.';

// SHA-256 hashes of the raw API responses, recorded in the published-evidence
// report at capture time (query ids as used in the inventory estimate_ids).
const RESPONSE_SHA256 = Object.freeze({
  'human-chimp': 'd8538cf390f2c671b1f42ed41aae405f432709e1429af249996370e209d70a0c',
  'wolf-coyote': '21f0659a78e5b5487d854cb782d02c83d878a6742f9a7f8a3451b7bfe9416a95',
  'alligators': '6e52053e74a84240af4cb7a8721fd8db7d61efaf8b3b739c8d74acc7b1c4999c',
  'duck-goose': '4ab49302d5cb8e5f19e3f73108520a7a781f0d753a34ffdb3f4166ec1e4f4910',
  'andrias': '91d73cbc4b2f5d5fd481ada6314a6fa50efdcba5b5156f09c5aa199fe799791c',
  'salamander-platypus': '5385af8d0aee331e452fcaf6bfb28d4071b8ad3daf5edbd0938475be418f7f29',
  'duck-platypus': 'a2126000ee78ff39b420970561d7529856f73e87fb6db5156ac0a9fbb63626c4'
});

const SUMMARY_KINDS = {
  timetree_adjusted_age: {
    statisticDetail: 'TimeTree adjusted age (smoothed synthesis; tree-consistency post-processing)',
    interpretation: 'synthesized_node_divergence_age'
  },
  timetree_precomputed_age: {
    statisticDetail: 'TimeTree precomputed age (stored synthesis value; exact TT6 method undocumented)',
    interpretation: 'synthesized_node_divergence_age'
  },
  timetree_sum_median_time: {
    statisticDetail: 'TimeTree summary time (documented as Huber robust average; field mapping unverified)',
    interpretation: 'synthesized_node_divergence_age'
  }
};

/** Load builder inputs: retained inventory plus the Working 314 identity files. */
function loadInputs(rootDir) {
  const base = join(rootDir, 'data', 'working-314');
  const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
  const inventory = readFileSync(join(rootDir, INVENTORY_REF), 'utf8')
    .split('\n').filter(Boolean).map(line => JSON.parse(line));
  return {
    inventory,
    hypothesis: readJson(join(base, 'hypothesis.json')),
    taxonomy: readJson(join(base, 'taxonomy.json')).taxonomy,
    sourceNodeMap: readJson(join(base, 'source-node-map.json')),
    mappings: readJson(join(base, 'taxonomy-phylogeny-mappings.json'))
  };
}

function topologyIndex(hypothesis) {
  const nodes = new Map(hypothesis.nodes.map(node => [node.id, node]));
  return {
    nodes,
    mrca(taxonIds) {
      const pathUp = id => {
        const path = [];
        let current = id;
        while (current !== null) { path.push(current); current = nodes.get(current).parentId; }
        return path;
      };
      const first = new Set(pathUp(taxonIds[0]));
      for (const ancestor of pathUp(taxonIds[1])) if (first.has(ancestor)) return ancestor;
      return null;
    }
  };
}

/**
 * Reproducible correspondence assessment for one pairwise query.
 * Returns { grade, basis, checks, limitations } for the synthesis records.
 */
function assessCorrespondence(queryId, nodeId, queriedTaxa, topo, nameToTaxon, sourcePath) {
  const taxonIds = queriedTaxa.map(name => nameToTaxon[name] ?? null);
  const checks = [];
  let grade;
  let basis;
  if (taxonIds.every(id => id !== null)) {
    const mrca = topo.mrca(taxonIds);
    checks.push(mrca === nodeId
      ? 'mrca_of_query_taxa_recomputed_and_equal_to_node'
      : `mrca_recomputation_FAILED:${mrca}`);
    grade = mrca === nodeId ? 'exact_sampled_node' : 'unsupported';
    basis = 'both query taxa are exact-name sampled terminals; the node is their recomputed MRCA in the '
      + 'byte-identical source-tree-derived topology';
  } else {
    grade = 'partial';
    basis = 'one query taxon (Homo sapiens) is unsampled; the node is the unary parent whose omitted '
      + 'source-tree child is the documented sister lineage of the sampled Pan clade';
    checks.push('omitted_sister_lineage_documented_in_internal_node_inventory');
  }
  checks.push('node_to_tip_source_distance_matches_adjusted_age_at_5dp (TT6 semantics report)');
  return {
    grade,
    basis,
    source_path: sourcePath ?? null,
    queried_taxa: queriedTaxa,
    checks,
    limitations: 'Crown/stem interpretation and taxonomic circumscription of the divergence are unreviewed; '
      + 'TimeTree values are synthesis outputs with partially unresolved field semantics, not independent '
      + 'published measurements.'
  };
}

/** Build the Working 314 divergence-estimates dataset from retained evidence. */
function buildWorkingDivergenceEstimates({ inventory, hypothesis, taxonomy, sourceNodeMap }, { generatedAt } = {}) {
  const topo = topologyIndex(hypothesis);
  const nameToTaxon = {};
  for (const taxon of taxonomy) nameToTaxon[taxon.scientificName] = taxon.id;
  const sourcePathByNode = {};
  for (const entry of sourceNodeMap.nodes || []) sourcePathByNode[entry.working_node_id] = entry.source_path;

  const pairwise = inventory.filter(record => record.source_scope === 'pairwise' && record.working_node_id);
  const byNode = new Map();
  for (const record of pairwise) {
    if (!byNode.has(record.working_node_id)) byNode.set(record.working_node_id, []);
    byNode.get(record.working_node_id).push(record);
  }

  const estimatesByNode = {};
  for (const [nodeId, records] of [...byNode.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    const queryId = records[0].estimate_id.split(':')[0];
    const sourcePath = sourcePathByNode[nodeId] ?? null;
    const synthesisCorrespondence = assessCorrespondence(
      queryId, nodeId, records[0].queried_taxa, topo, nameToTaxon, sourcePath);
    if (synthesisCorrespondence.grade === 'unsupported') {
      // Reproducible membership check failed: the transfer is rejected entirely.
      continue;
    }
    const estimates = [];
    const sorted = [...records].sort((a, b) => a.estimate_id < b.estimate_id ? -1 : 1);
    for (const record of sorted) {
      const common = {
        sourceId: record.estimate_id,
        centralEstimate: record.value_reported_by_timetree,
        unit: 'Ma',
        originalUnits: record.source_units ?? null,
        uncertaintyLower: record.uncertainty_lower ?? null,
        uncertaintyUpper: record.uncertainty_upper ?? null,
        uncertaintyType: record.uncertainty_type ?? null,
        source: 'TimeTree 6 API pairwise query',
        queryUrl: record.query_url ?? null,
        apiVersion: record.timetree_version ?? null,
        responseSha256: RESPONSE_SHA256[queryId] ?? null,
        studyCount: record.study_count ?? null,
        sourceDatasetRef: INVENTORY_REF,
        notes: `Semantics reference: ${SEMANTICS_REF}. Prior mapping confidence recorded as `
          + `'${record.mapping_confidence ?? 'unverified'}' in the investigation inventory.`
      };
      if (record.estimate_kind in SUMMARY_KINDS) {
        const kind = SUMMARY_KINDS[record.estimate_kind];
        estimates.push({
          ...common,
          statisticType: 'other',
          statisticDetail: kind.statisticDetail,
          interpretation: kind.interpretation,
          methodology: 'TimeTree global-tree synthesis of published estimates; exact TT6 field computation '
            + 'partially unresolved (see semantics reference)',
          correspondence: synthesisCorrespondence,
          ...(record.estimate_kind === 'timetree_adjusted_age'
            ? { preferred: true, preferredRationale: PREFERRED_RATIONALE }
            : {})
        });
      } else if (record.estimate_kind === 'individual_study_time_reported_by_timetree') {
        estimates.push({
          ...common,
          statisticType: 'other',
          statisticDetail: 'individual published estimate as standardized and matched by TimeTree',
          interpretation: 'published_study_estimate_via_timetree_pair_matching',
          methodology: 'Per original publication; not independently extracted or verified',
          sourceAuthors: record.author ? [record.author] : undefined,
          sourceYear: record.year ?? undefined,
          sourceTitle: record.title ?? undefined,
          pubmedId: record.pubmed_id ?? null,
          correspondence: {
            ...synthesisCorrespondence,
            grade: 'partial',
            basis: synthesisCorrespondence.basis
              + '; study-level attribution relies on TimeTree clade matching, and the study\'s own tree '
              + 'topology and node identity are unreviewed'
          }
        });
      }
      // Other kinds (crown-context, aves) never reach here: filtered by source_scope.
    }
    estimatesByNode[nodeId] = estimates;
  }

  // Source registry required by DivergenceLoader: one entry per sourceId.
  const sources = [];
  for (const estimates of Object.values(estimatesByNode)) {
    for (const estimate of estimates) {
      sources.push({
        sourceId: estimate.sourceId,
        kind: estimate.interpretation,
        title: estimate.sourceTitle ?? null,
        authors: estimate.sourceAuthors ?? null,
        year: estimate.sourceYear ?? null,
        pubmedId: estimate.pubmedId ?? null,
        queryUrl: estimate.queryUrl,
        responseSha256: estimate.responseSha256,
        description: 'Extracted from the retained TimeTree pairwise evidence inventory; see evidence_inputs.'
      });
    }
  }

  return {
    divergenceEstimates: { [HYPOTHESIS_ID]: estimatesByNode },
    metadata: {
      status: 'retained_timetree_evidence_with_reproducible_node_correspondence',
      note: 'Built exclusively from the retained TimeTree pairwise evidence; multiple estimates per node are '
        + 'preserved and never merged. Aves 1.3 projection candidates and TT6 branch lengths (unverified '
        + 'units) are deliberately excluded. Node divergence estimates are independent of taxonomic mapping '
        + 'review decisions, and no taxon-associated temporal ranges are included.',
      generated_at: generatedAt ?? new Date().toISOString(),
      sources,
      evidence_inputs: [INVENTORY_REF, SEMANTICS_REF,
        'data/initial_lists/working314_published_temporal_evidence_v1/targeted_query_mappings.json'],
      preferred_policy: PREFERRED_RATIONALE,
      excluded_evidence: [
        { source: 'TT6 Newick branch lengths', reason: 'branch-length units unverified; never assumed to be calibrated ages' },
        { source: 'Aves 1.3 input-node ages (528 records)', reason: 'projection-based partition matching without source node identity; taxonomy crosswalk unresolved for 2 of 72 birds; requires study-level review' },
        { source: 'TimeTree ncbi_crown context records (173)', reason: 'attached to the NCBI crown of the query pair, not to a verified Working 314 node' }
      ]
    }
  };
}

/** Project to the AnnotationResolver `divergenceEstimates` input: nodeId -> [estimates]. */
function toResolverDivergenceEstimates(dataset, hypothesisId = HYPOTHESIS_ID) {
  const byNode = dataset.divergenceEstimates?.[hypothesisId] || {};
  const result = {};
  for (const [nodeId, estimates] of Object.entries(byNode)) result[nodeId] = estimates;
  return result;
}

/** Validate the dataset against inputs. Returns { errors: string[] }. */
function validateWorkingDivergenceEstimates(dataset, inputs) {
  const errors = [];
  const err = message => errors.push(message);
  const { hypothesis, mappings } = inputs;
  const nodes = new Map(hypothesis.nodes.map(node => [node.id, node]));
  const byNode = dataset.divergenceEstimates?.[HYPOTHESIS_ID];
  if (!byNode) return { errors: ['missing hypothesis block'] };

  for (const [nodeId, estimates] of Object.entries(byNode)) {
    const node = nodes.get(nodeId);
    if (!node) { err(`unknown node: ${nodeId}`); continue; }
    if (node.type !== 'internal') err(`estimate on non-internal node: ${nodeId}`);
    const preferred = estimates.filter(estimate => estimate.preferred === true);
    if (preferred.length !== 1) err(`${nodeId}: expected exactly one preferred estimate, got ${preferred.length}`);
    if (preferred[0] && !/adjusted age/.test(preferred[0].statisticDetail ?? '')) err(`${nodeId}: preferred is not the adjusted-age record`);
    if (preferred[0] && !preferred[0].preferredRationale) err(`${nodeId}: preferred lacks rationale`);
    for (const estimate of estimates) {
      if (typeof estimate.centralEstimate !== 'number' || estimate.centralEstimate < 0) err(`${estimate.sourceId}: bad centralEstimate`);
      if (!estimate.correspondence?.grade || !estimate.correspondence?.basis) err(`${estimate.sourceId}: missing correspondence evidence`);
      if (estimate.correspondence?.grade === 'unsupported') err(`${estimate.sourceId}: unsupported correspondence must not be included`);
      if (!estimate.responseSha256) err(`${estimate.sourceId}: missing raw-response hash`);
      if (!estimate.interpretation) err(`${estimate.sourceId}: missing temporal interpretation`);
      if (estimate.interpretation.includes('taxon_associated')) err(`${estimate.sourceId}: taxon-associated temporal data is out of scope`);
      // Uncertainty bounds only where the source reported them (precomputed records).
      if ((estimate.uncertaintyLower !== null || estimate.uncertaintyUpper !== null)
        && !/precomputed/.test(estimate.sourceId)) {
        err(`${estimate.sourceId}: uncertainty bounds attached to a record the source did not bound`);
      }
    }
  }

  // Deterministic regeneration: evidence content must match the builder output.
  const regenerated = buildWorkingDivergenceEstimates(inputs, {
    generatedAt: dataset.metadata?.generated_at
  });
  if (JSON.stringify(regenerated.divergenceEstimates) !== JSON.stringify(dataset.divergenceEstimates)) {
    err('estimates differ from deterministic regeneration');
  }

  // Topology and mapping review statuses untouched.
  if (mappings.status !== 'unreviewed_display_bindings') err('mappings top-level status changed');
  for (const mapping of mappings.mappings || []) {
    if (mapping.status !== 'unreviewed') err(`mapping ${mapping.phylogeny_node_id} status changed`);
  }

  return { errors };
}

export {
  HYPOTHESIS_ID,
  RESPONSE_SHA256,
  loadInputs,
  buildWorkingDivergenceEstimates,
  toResolverDivergenceEstimates,
  validateWorkingDivergenceEstimates
};

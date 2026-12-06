/**
 * Working 314 internal-node correspondence-evidence dataset: builder and validator.
 *
 * Computes, for every provider classification group over the sampled 314
 * terminals, whether the group's members correspond exactly to the selected
 * descendants of one internal node (the group's MRCA). The output preserves
 * ALL computed exact correspondences and all non-exact findings (competing or
 * paraphyletic circumscriptions, provider record gaps) as inspectable
 * evidence.
 *
 * This dataset contains COMPUTED EVIDENCE, not mapping assertions:
 * - Every correspondence carries review_status "candidate".
 * - A reviewed status may appear only when traceable to an explicit maintainer
 *   decision recorded in `review_decisions` (currently none exist).
 * - Exact correspondence within the sampled terminals is never proof of
 *   complete biological group membership or crown-group identity; crown/stem
 *   interpretation remains unreviewed for every record.
 * - The temporary label test fixtures (data/test-fixtures/) remain test data;
 *   their recommended statuses are referenced, never copied into production.
 *
 * Diagnostics are deterministic recomputable flags, not confidence scores.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_CLASSIFICATION_SOURCE } from '../annotation/annotationResolver.js';
import { SchemaValidator } from './schemaValidator.js';

// Ranks that define candidate groups per source. Mirrors the documented
// candidate computation (data/initial_lists/working314_internal_node_mapping_candidates_v1/report.md):
// species-level and kingdom/phylum levels are excluded by design.
const GROUP_RANKS = {
  col_base: ['class', 'subclass', 'order', 'suborder', 'superfamily', 'family', 'subfamily', 'genus'],
  col_extended: ['class', 'subclass', 'order', 'suborder', 'superfamily', 'family', 'subfamily', 'genus'],
  NCBI: ['class', 'order', 'family', 'genus'],
  MDD: ['order', 'family'],
  AviList: ['order', 'family'],
  'Reptile Database': ['order', 'family'],
  ASW: ['order', 'family']
};

// Provider families for independent-corroboration counting: the two pinned CoL
// releases are not independent of each other.
const PROVIDER_FAMILY = {
  col_base: 'CoL', col_extended: 'CoL', NCBI: 'NCBI', MDD: 'MDD',
  AviList: 'AviList', 'Reptile Database': 'Reptile Database', ASW: 'ASW'
};

// Totals enforced by validation. The documented candidate-report computation
// (591 groups / 569 exact) omitted Reptile Database groups because of a
// provider-key quirk in that audit script; the corrected computation adds the
// 15 exact RDB correspondences (+1 non-exact) on the SAME 152 nodes. All 569
// documented correspondences are preserved as a verifiable subset.
const EXPECTED_TOTALS = Object.freeze({ groups: 607, exact: 584, exactNodes: 152 });
const DOCUMENTED_PRIOR_TOTALS = Object.freeze({ groups: 591, exact: 569, excludedProvider: 'Reptile Database' });

// The 13 documented review candidates (report + fixture specification). Their
// recommended statuses are maintainer-facing recommendations, not decisions.
const DOCUMENTED_REVIEW_CANDIDATES = Object.freeze([
  { candidate_ref: 'C1', node_id: 'ancestor_working_1_1_1_0_0', kind: 'mapping_candidate', concept: 'NCBI order Crocodylia', fixture_refs: ['F1'], recommended_status: 'provisional' },
  { candidate_ref: 'C2', node_id: 'ancestor_working_0_1_0', kind: 'mapping_candidate', concept: 'Caudata (ASW/NCBI/CoL order)', fixture_refs: [], recommended_status: 'provisional' },
  { candidate_ref: 'C3', node_id: 'ancestor_working_1_1_1_0_1', kind: 'mapping_candidate', concept: 'NCBI class Aves', fixture_refs: ['F2'], recommended_status: 'provisional' },
  { candidate_ref: 'C4', node_id: 'ancestor_working_1_0_0_1_1_0_0_1_1_1', kind: 'mapping_candidate', concept: 'Artiodactyla (NCBI/MDD) vs CoL Artiodactyla+Cetacea', fixture_refs: ['F3', 'F4', 'F5'], recommended_status: 'provisional_with_documented_conflict' },
  { candidate_ref: 'C5', node_id: 'ancestor_working_1_1_1_0_1_1_0_0_1_0_1', kind: 'mapping_candidate', concept: 'Anatidae (family) and Anseriformes (order)', fixture_refs: ['F6', 'F7'], recommended_status: 'provisional_plus_unresolved' },
  { candidate_ref: 'C6', node_id: 'ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0', kind: 'mapping_candidate', concept: 'CoL subfamily Homininae (Homo unsampled)', fixture_refs: ['F8'], recommended_status: 'unresolved' },
  { candidate_ref: 'C7', node_id: 'ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0_1', kind: 'remain_unmapped', concept: 'unary Pan-lineage stem segment; child carries F9', fixture_refs: ['F9'], recommended_status: 'no_group_assertion' },
  { candidate_ref: 'C8', node_id: 'ancestor_working_1_0_0_1_1_0_0_1_1_0_1_0_1_0_0_1_0_0_1_0_0_0_0_1_1', kind: 'mapping_candidate', concept: 'genus Canis (MRCA of selected members)', fixture_refs: ['F10'], recommended_status: 'provisional' },
  { candidate_ref: 'C9', node_id: 'ancestor_working_0_1_0_0_0_0', kind: 'mapping_candidate', concept: 'genus Andrias (MRCA of selected members)', fixture_refs: [], recommended_status: 'provisional' },
  { candidate_ref: 'U1', node_id: 'ancestor_working_1', kind: 'remain_unmapped', concept: 'Amniota-shaped; no concept in captured provider fields', fixture_refs: [], recommended_status: 'no_group_assertion' },
  { candidate_ref: 'U2', node_id: 'ancestor_working_1_1', kind: 'remain_unmapped', concept: 'CoL Reptilia paraphyletic here; no captured concept for the total clade', fixture_refs: [], recommended_status: 'no_group_assertion' },
  { candidate_ref: 'U3', node_id: 'ancestor_working_1_0_0_1_1_0_0_1_1', kind: 'remain_unmapped', concept: 'Carnivora + Perissodactyla + Artiodactyla span; no captured concept', fixture_refs: [], recommended_status: 'no_group_assertion' },
  { candidate_ref: 'U4', node_id: 'ancestor_working_root', kind: 'remain_unmapped', concept: 'root; Tetrapoda absent from captured provider fields', fixture_refs: [], recommended_status: 'no_group_assertion' }
]);

const DOCUMENTED_EVIDENCE_REFS = Object.freeze([
  'data/initial_lists/working314_internal_node_mapping_candidates_v1/report.md',
  'data/initial_lists/working314_internal_node_mapping_candidates_v1/fixture-specification.md'
]);

/** Load builder inputs from the repository root. */
function loadInputs(rootDir) {
  const base = join(rootDir, 'data', 'working-314');
  const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
  return {
    hypothesis: readJson(join(base, 'hypothesis.json')),
    terminalClassifications: readJson(join(base, 'terminal-classifications.json')),
    metadata: readJson(join(base, 'metadata.json')),
    mappings: readJson(join(base, 'taxonomy-phylogeny-mappings.json')),
    fixtures: readJson(join(rootDir, 'data', 'test-fixtures', 'working314-internal-node-label-fixtures.json'))
  };
}

function buildTopology(hypothesis) {
  const nodes = new Map(hypothesis.nodes.map(node => [node.id, node]));
  const descendants = new Map(); // nodeId -> Set of terminal taxon ids
  const order = [];
  const stack = [[hypothesis.rootNodeId, false]];
  while (stack.length) {
    const [id, done] = stack.pop();
    if (done) { order.push(id); continue; }
    stack.push([id, true]);
    for (const child of nodes.get(id).children) stack.push([child, false]);
  }
  for (const id of order) {
    const node = nodes.get(id);
    if (node.type === 'terminal') descendants.set(id, new Set([id]));
    else {
      const set = new Set();
      for (const child of node.children) for (const t of descendants.get(child)) set.add(t);
      descendants.set(id, set);
    }
  }
  return { nodes, descendants };
}

function mrcaOf(memberIds, nodes, descendants) {
  let current = memberIds[0];
  while (current !== null) {
    const span = descendants.get(current);
    if (memberIds.every(id => span.has(id))) return current;
    current = nodes.get(current).parentId;
  }
  return null;
}

/** Collect (source, rank, name) group memberships from terminal classification paths. */
function collectGroups(terminalClassifications) {
  const groups = new Map(); // key -> {source, rank, name, members: Set}
  for (const terminal of Object.values(terminalClassifications.terminals)) {
    for (const [sourceKey, entry] of Object.entries(terminal.sources)) {
      const ranks = GROUP_RANKS[sourceKey];
      if (!ranks) continue;
      for (const item of entry.path) {
        if (!ranks.includes(item.rank)) continue;
        const key = `${sourceKey}::${item.rank}::${item.name}`;
        if (!groups.has(key)) groups.set(key, { source: sourceKey, rank: item.rank, name: item.name, members: new Set() });
        groups.get(key).members.add(terminal.taxon_id);
      }
    }
  }
  return groups;
}

/**
 * Build the correspondence-evidence dataset.
 * Deterministic: groups in sorted key order; members sorted.
 */
function buildNodeCorrespondences({ hypothesis, terminalClassifications, metadata }, { generatedAt } = {}) {
  const { nodes, descendants } = buildTopology(hypothesis);
  const groups = collectGroups(terminalClassifications);

  const exactByNode = new Map();   // nodeId -> correspondence[]
  const nonExact = [];
  let evaluatedGroups = 0;

  const sortedKeys = [...groups.keys()].sort();
  for (const key of sortedKeys) {
    const group = groups.get(key);
    if (group.members.size < 2) continue;
    evaluatedGroups += 1;
    const members = [...group.members].sort();
    const mrca = mrcaOf(members, nodes, descendants);
    const span = descendants.get(mrca);
    const extras = [...span].filter(id => !group.members.has(id)).sort();
    const release = terminalClassifications.source_releases[group.source];
    const record = {
      evidence_id: `corr:${group.source}:${group.rank}:${group.name}`,
      provider: group.source,
      release,
      rank: group.rank,
      name: group.name,
      source_concept_ids: null, // no provider identifiers are captured for higher taxa in the pinned records
      method: 'exact_selected_descendant_set_match',
      member_terminal_count: members.length,
      member_taxon_ids: members,
      mrca_node_id: mrca
    };
    if (extras.length === 0) {
      record.review_status = 'candidate';
      if (!exactByNode.has(mrca)) exactByNode.set(mrca, []);
      exactByNode.get(mrca).push(record);
    } else {
      // Non-exact: the group's sampled members map to a node whose selected
      // descendants include terminals the provider excludes (or lacks records for).
      const extraStates = extras.map(id => {
        const entry = terminalClassifications.terminals[id].sources[group.source];
        return entry.state;
      });
      nonExact.push({
        ...record,
        finding: 'non_exact_mrca_span',
        extra_terminal_count: extras.length,
        extra_taxon_ids: extras,
        extras_with_unresolved_or_missing_provider_record:
          extraStates.filter(state => state === 'unresolved_name_match' || state === 'missing_classification').length
      });
    }
  }

  // Diagnostics per node and correspondence (deterministic, recomputable).
  const nonExactNames = new Set(nonExact.map(item => `${item.rank}::${item.name}`));
  const nodeRecords = {};
  for (const [nodeId, correspondences] of [...exactByNode.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    const node = nodes.get(nodeId);
    const parent = node.parentId ? nodes.get(node.parentId) : null;
    const distinctGroups = new Set(correspondences.map(item => `${item.rank}::${item.name}`));
    for (const item of correspondences) {
      const sameGroup = correspondences.filter(other => other.rank === item.rank && other.name === item.name);
      const families = new Set(sameGroup.map(other => PROVIDER_FAMILY[other.provider]));
      const flags = [];
      if (distinctGroups.size > 1) flags.push('indistinguishable_from_cooccurring_groups');
      if (families.size >= 2) flags.push('multi_provider_agreement');
      if (nonExactNames.has(`${item.rank}::${item.name}`)) flags.push('conflicting_circumscription_elsewhere');
      if (node.branch_length === 0) flags.push('zero_length_parent_edge');
      if (parent && parent.children.length === 1) flags.push('unary_parent_edge');
      item.diagnostics = flags;
      item.independent_provider_families = [...families].sort();
      // Deterministic triage tier (reporting aid; never a review status).
      item.diagnostic_tier = flags.includes('indistinguishable_from_cooccurring_groups')
        || flags.includes('conflicting_circumscription_elsewhere')
        ? 'needs_human_review'
        : (families.size >= 2 ? 'corroborated_candidate' : 'single_source_candidate');
    }
    nodeRecords[nodeId] = {
      node_id: nodeId,
      child_count: node.children.length,
      is_unary: node.children.length === 1,
      zero_length_parent_edge: node.branch_length === 0,
      descendant_terminal_count: descendants.get(nodeId).size,
      distinct_group_count: distinctGroups.size,
      correspondences
    };
  }

  return {
    status: 'computed_internal_node_correspondence_evidence_not_reviewed_mappings',
    note: 'Computed group-to-node correspondence evidence over the sampled 314 terminals. '
      + 'Every correspondence is a candidate: exact correspondence within the sample is not proof of '
      + 'complete biological membership or crown-group identity, and no record here is a mapping assertion. '
      + 'Reviewed statuses may only enter through review_decisions traceable to explicit maintainer decisions.',
    dataset: 'working-314',
    hypothesis_id: hypothesis.hypothesisId,
    generated_at: generatedAt ?? new Date().toISOString(),
    default_selected_source: { ...DEFAULT_CLASSIFICATION_SOURCE },
    source_releases: { ...terminalClassifications.source_releases },
    method: {
      description: 'For each provider classification group (ranks per source as documented) with at least two '
        + 'sampled members, compute the MRCA of the members in the Working 314 topology and compare the '
        + 'node\'s full selected-descendant set with the group membership. Equal sets are exact '
        + 'correspondences; unequal sets are retained as non-exact findings with the extra terminals and '
        + 'their provider record states.',
      group_ranks: GROUP_RANKS,
      evaluated_group_count: evaluatedGroups,
      crown_interpretation: 'unreviewed for every record; sampled-MRCA identity only'
    },
    review_decisions: [],
    documented_review_candidates: DOCUMENTED_REVIEW_CANDIDATES.map(item => ({
      ...item,
      decision: null,
      evidence_refs: [...DOCUMENTED_EVIDENCE_REFS]
    })),
    nodes: nodeRecords,
    non_exact_findings: nonExact
  };
}

/**
 * Convert reviewed decisions into AnnotationResolver association records.
 * Only correspondences backed by an explicit maintainer decision in
 * review_decisions are emitted; computed candidates are never promoted.
 * With no recorded decisions this returns [] by design.
 */
function toResolverAssociations(dataset) {
  const associations = [];
  for (const decision of dataset.review_decisions || []) {
    if (!['accepted', 'provisional', 'unresolved', 'rejected'].includes(decision.review_status)) continue;
    associations.push({
      id: decision.decision_id,
      target_node_id: decision.node_id,
      concept: {
        kind: 'provider_name_usage',
        provider: decision.provider,
        source_release: decision.release,
        rank: decision.rank,
        name: decision.name
      },
      relationship_type: decision.relationship_type,
      review_status: decision.review_status,
      evidence: { supporting: [decision.evidence_id], contextual: [] },
      rationale: decision.rationale ?? null
    });
  }
  return associations;
}

/** Validate the dataset against its inputs. Returns { errors: string[] }. */
function validateNodeCorrespondences(dataset, inputs, schema = null) {
  const errors = [];
  const err = message => errors.push(message);
  const { hypothesis, terminalClassifications, metadata, mappings, fixtures } = inputs;

  if (schema) {
    try { new SchemaValidator(schema).validate(dataset); }
    catch (error) { err(`schema: ${error.message}`); }
  }

  const nodeIds = new Set(hypothesis.nodes.map(node => node.id));
  const terminalIds = new Set(Object.keys(terminalClassifications.terminals));

  // Node identifiers exist; concepts carry the pinned provider releases.
  let exactCount = 0;
  const decisionIds = new Set((dataset.review_decisions || []).map(d => d.decision_id));
  for (const [nodeId, record] of Object.entries(dataset.nodes || {})) {
    if (!nodeIds.has(nodeId)) err(`unknown node: ${nodeId}`);
    for (const item of record.correspondences || []) {
      exactCount += 1;
      if (item.mrca_node_id !== nodeId) err(`${item.evidence_id}: mrca/node mismatch`);
      const pinned = terminalClassifications.source_releases[item.provider];
      if (item.release !== pinned) err(`${item.evidence_id}: release mismatch`);
      if (item.member_terminal_count !== item.member_taxon_ids.length) err(`${item.evidence_id}: member count mismatch`);
      for (const taxonId of item.member_taxon_ids) {
        if (!terminalIds.has(taxonId)) { err(`${item.evidence_id}: unknown member ${taxonId}`); break; }
      }
      // No silent promotion: only 'candidate' unless traced to a recorded decision.
      if (item.review_status !== 'candidate' && !decisionIds.has(item.reviewed_by_decision_id)) {
        err(`${item.evidence_id}: status '${item.review_status}' lacks a traceable review decision`);
      }
    }
  }

  // All retained evidence accounted for (corrected totals), and the documented
  // 569-correspondence set from the candidates report is preserved as a subset.
  const nodeCount = Object.keys(dataset.nodes || {}).length;
  if (exactCount !== EXPECTED_TOTALS.exact) err(`exact correspondences: expected ${EXPECTED_TOTALS.exact}, got ${exactCount}`);
  if (nodeCount !== EXPECTED_TOTALS.exactNodes) err(`exact nodes: expected ${EXPECTED_TOTALS.exactNodes}, got ${nodeCount}`);
  const total = exactCount + (dataset.non_exact_findings || []).length;
  if (dataset.method?.evaluated_group_count !== EXPECTED_TOTALS.groups || total !== EXPECTED_TOTALS.groups) {
    err(`group accounting: expected ${EXPECTED_TOTALS.groups} evaluated = exact + non-exact, got ${dataset.method?.evaluated_group_count} / ${total}`);
  }
  let exactWithoutExcluded = 0;
  for (const record of Object.values(dataset.nodes || {})) {
    for (const item of record.correspondences || []) {
      if (item.provider !== DOCUMENTED_PRIOR_TOTALS.excludedProvider) exactWithoutExcluded += 1;
    }
  }
  if (exactWithoutExcluded !== DOCUMENTED_PRIOR_TOTALS.exact) {
    err(`documented 569-correspondence subset not preserved: got ${exactWithoutExcluded}`);
  }

  // Competing correspondences remain represented: every co-located distinct
  // group flagged, and known conflict cases retained in non_exact_findings.
  const nonExactNames = new Set((dataset.non_exact_findings || []).map(item => `${item.provider}::${item.rank}::${item.name}`));
  if (!nonExactNames.has('col_base::order::Artiodactyla')) err('missing non-exact finding: col_base Artiodactyla');
  if (!nonExactNames.has('col_base::class::Reptilia')) err('missing non-exact finding: col_base Reptilia');

  // Full reproducibility: regenerate and compare evidence content.
  const regenerated = buildNodeCorrespondences({ hypothesis, terminalClassifications, metadata }, { generatedAt: dataset.generated_at });
  const strip = value => JSON.stringify({ nodes: value.nodes, non_exact_findings: value.non_exact_findings });
  if (strip(regenerated) !== strip(dataset)) err('evidence differs from deterministic regeneration');

  // The 13 documented review candidates are retained with evidence references.
  const refs = new Set((dataset.documented_review_candidates || []).map(item => item.candidate_ref));
  for (const expected of DOCUMENTED_REVIEW_CANDIDATES) {
    if (!refs.has(expected.candidate_ref)) err(`documented candidate missing: ${expected.candidate_ref}`);
  }
  for (const item of dataset.documented_review_candidates || []) {
    if (!nodeIds.has(item.node_id)) err(`documented candidate ${item.candidate_ref}: unknown node`);
    if (item.decision !== null) err(`documented candidate ${item.candidate_ref}: decision set without maintainer record`);
  }

  // Fixture evidence stays test data; production review statuses unchanged.
  if (fixtures.status !== 'temporary_label_test_fixtures_not_production_mappings') err('fixture file status changed');
  if (fixtures.assertions.some(a => a.review_status === 'accepted')) err('fixture file contains accepted status');
  if (mappings.status !== 'unreviewed_display_bindings') err('mappings top-level status changed');
  for (const mapping of mappings.mappings || []) {
    if (mapping.status !== 'unreviewed') err(`mapping ${mapping.phylogeny_node_id} status changed`);
  }

  return { errors };
}

export {
  GROUP_RANKS,
  EXPECTED_TOTALS,
  DOCUMENTED_PRIOR_TOTALS,
  DOCUMENTED_REVIEW_CANDIDATES,
  loadInputs,
  buildNodeCorrespondences,
  toResolverAssociations,
  validateNodeCorrespondences
};

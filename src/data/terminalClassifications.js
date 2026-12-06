/**
 * Working 314 terminal classification dataset: builder, loader, and validator.
 *
 * Consolidates the per-candidate provider classification records in
 * data/working-314/classifications/ into one dataset keyed by terminal taxon,
 * providing the AnnotationResolver's `terminalClassifications` input without
 * reconstructing paths at runtime.
 *
 * Invariants:
 * - Path semantics come exclusively from extractClassificationPath (no
 *   duplicated extraction logic).
 * - Every provider's classification stays independent; no consensus, no
 *   cross-provider gap filling, no silent substitution.
 * - Explicit states: complete | partial | unresolved_name_match |
 *   source_assertion_unavailable | missing_classification.
 * - The nine known CoL unmatched cases stay represented as
 *   `unresolved_name_match` with their original source evidence
 *   (match_type/match_count/review) preserved for future resolution.
 * - Review statuses in taxonomy-phylogeny-mappings.json are never touched;
 *   this dataset is display/preparation data, not reviewed mappings.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { extractClassificationPath } from '../annotation/classificationPaths.js';
import { getRankLevel } from '../taxonomy/rankHierarchy.js';
import { DEFAULT_CLASSIFICATION_SOURCE } from '../annotation/annotationResolver.js';
import { SchemaValidator } from './schemaValidator.js';

const SOURCE_ORDER = ['col_base', 'col_extended', 'NCBI', 'MDD', 'AviList', 'Reptile Database', 'ASW'];

// metadata.json taxonomy_sources labels for each source key.
const METADATA_SOURCE_LABELS = {
  col_base: 'Catalogue of Life base',
  col_extended: 'Catalogue of Life Extended',
  NCBI: 'NCBI',
  MDD: 'MDD',
  AviList: 'AviList',
  'Reptile Database': 'Reptile Database',
  ASW: 'ASW'
};

// null = applicable to every major group.
const PROVIDER_APPLICABILITY = {
  col_base: null,
  col_extended: null,
  NCBI: null,
  MDD: 'Mammal',
  AviList: 'Bird',
  'Reptile Database': 'Reptile',
  ASW: 'Amphibian'
};

// Ranks a source is expected to supply for an applicable taxon. Completeness is
// judged against these only; extra captured ranks (e.g. NCBI lineage class,
// CoL sub-ranks) are kept in the path but never counted as missing.
const EXPECTED_RANKS = {
  col_base: ['kingdom', 'phylum', 'class', 'order', 'family', 'genus', 'species'],
  col_extended: ['kingdom', 'phylum', 'class', 'order', 'family', 'genus', 'species'],
  NCBI: ['order', 'family', 'genus', 'species'],
  MDD: ['order', 'family', 'species'],
  AviList: ['order', 'family', 'species'],
  'Reptile Database': ['order', 'family', 'species'],
  ASW: ['order', 'family', 'species']
};

const STATE_VOCABULARY = [
  'complete', 'partial', 'unresolved_name_match', 'source_assertion_unavailable', 'missing_classification'
];

// The nine audited CoL unmatched cases (see
// data/initial_lists/dataset_building_kickoff_v1/report.md). The retained
// pinned archives confirm these accepted binomial rows are absent, so this is
// a source-level unresolved state, not an extraction failure.
const KNOWN_COL_UNRESOLVED_NAMES = Object.freeze([
  'Cynomys ludovicianus', 'Hystrix cristata', 'Marmota monax', 'Microtus pennsylvanicus',
  'Monodelphis domestica', 'Mus musculus', 'Ochotona princeps', 'Sciurus vulgaris', 'Tamias striatus'
]);

/** Load all builder inputs from a repository root. */
function loadInputs(rootDir) {
  const base = join(rootDir, 'data', 'working-314');
  const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
  const taxonomy = readJson(join(base, 'taxonomy.json')).taxonomy;
  const taxonIndex = readJson(join(base, 'taxon-index.json'));
  const metadata = readJson(join(base, 'metadata.json'));
  const mappings = readJson(join(base, 'taxonomy-phylogeny-mappings.json'));
  const classificationsByCandidate = {};
  const rosterByCandidate = {};
  for (const candidateId of Object.keys(taxonIndex)) {
    classificationsByCandidate[candidateId] = readJson(join(base, 'classifications', `${candidateId}.json`));
    rosterByCandidate[candidateId] = readJson(join(base, 'taxon-details', `${candidateId}.json`)).roster || {};
  }
  return { taxonomy, taxonIndex, metadata, mappings, classificationsByCandidate, rosterByCandidate };
}

function colSourceEntry(sourceKey, record, release) {
  const entry = baseEntry(sourceKey, release);
  const assertions = record?.[sourceKey];
  const assertion = Array.isArray(assertions) && assertions.length ? assertions[0] : null;
  if (assertion) {
    entry.match_status = assertion.match_type ?? null;
    if (assertion.review) entry.provenance.review = assertion.review;
    const rec = assertion.record;
    if (rec) {
      if (rec.ID) entry.source_record_ids.record_id = rec.ID;
      if (rec.sourceID) entry.source_record_ids.source_dataset_id = rec.sourceID;
      entry.original_source_spelling = rec.scientificName || null;
      entry.rank = rec.rank || null;
      if (rec.link) entry.provenance.record_link = rec.link;
    }
    const accepted = assertion.accepted_records;
    if (Array.isArray(accepted) && accepted.length) {
      const ids = accepted.map(a => a.ID).filter(Boolean);
      if (ids.length) entry.source_record_ids.accepted_record_ids = ids;
      entry.accepted_scientific_name = accepted[0].scientificName || accepted[0].species || null;
      if (!entry.original_source_spelling) entry.original_source_spelling = accepted[0].scientificName || null;
    }
  }
  return { entry, assertion };
}

function providerSourceEntry(sourceKey, record, release) {
  const entry = baseEntry(sourceKey, release);
  const block = record?.providers?.[sourceKey] ?? null;
  const prefix = sourceKey.replace(/ /g, '_');
  const field = name => {
    const value = block?.[`${prefix}_${name}`];
    return value === undefined || value === '' ? null : value;
  };
  entry.match_status = field('match_status');
  entry.accepted_scientific_name = field('accepted_scientific_name') || field('scientific_name');
  entry.original_source_spelling = entry.accepted_scientific_name;
  if (sourceKey === 'NCBI') {
    entry.rank = field('rank');
    if (field('taxid')) entry.source_record_ids.taxid = field('taxid');
    if (field('snapshot_date')) entry.provenance.snapshot_date = field('snapshot_date');
    if (field('archive_sha256')) entry.provenance.archive_sha256 = field('archive_sha256');
    if (field('taxon_browser_url')) entry.provenance.record_link = field('taxon_browser_url');
  } else if (sourceKey === 'MDD') {
    if (field('id')) entry.source_record_ids.mdd_id = field('id');
    if (field('match_basis')) entry.provenance.match_basis = field('match_basis');
  } else if (sourceKey === 'AviList') {
    if (field('avibase_id')) entry.source_record_ids.avibase_id = field('avibase_id');
  } else if (sourceKey === 'Reptile Database') {
    if (field('species_id')) entry.source_record_ids.species_id = field('species_id');
    if (field('record_url')) entry.provenance.record_link = field('record_url');
    if (field('access_date')) entry.provenance.access_date = field('access_date');
    if (field('release')) entry.provenance.source_release_note = field('release');
  } else if (sourceKey === 'ASW') {
    if (field('record_url')) entry.provenance.record_link = field('record_url');
    if (field('access_date')) entry.provenance.access_date = field('access_date');
  }
  return { entry, block };
}

function baseEntry(sourceKey, release) {
  return {
    provider: sourceKey,
    release,
    state: null,
    path: [],
    expected_ranks: [...EXPECTED_RANKS[sourceKey]],
    missing_ranks: [],
    rank: null,
    accepted_scientific_name: null,
    original_source_spelling: null,
    match_status: null,
    source_record_ids: {},
    provenance: {},
    unresolved_evidence: null
  };
}

function buildSourceEntry(sourceKey, record, majorGroup, release) {
  const isCol = sourceKey === 'col_base' || sourceKey === 'col_extended';
  const built = isCol
    ? colSourceEntry(sourceKey, record, release)
    : providerSourceEntry(sourceKey, record, release);
  const entry = built.entry;
  entry.path = extractClassificationPath(record, sourceKey);

  const applicability = PROVIDER_APPLICABILITY[sourceKey];
  const applicable = applicability === null || applicability === majorGroup;

  if (entry.path.length > 0) {
    const present = new Set(entry.path.map(item => item.rank));
    entry.missing_ranks = entry.expected_ranks.filter(rank => !present.has(rank));
    entry.state = entry.missing_ranks.length ? 'partial' : 'complete';
  } else if (!applicable) {
    entry.state = 'source_assertion_unavailable';
  } else if (isCol) {
    if (!built.assertion) {
      entry.state = 'missing_classification';
    } else {
      entry.state = 'unresolved_name_match';
      entry.unresolved_evidence = {
        match_type: built.assertion.match_type ?? null,
        match_count: built.assertion.match_count ?? null,
        review: built.assertion.review ?? null,
        note: 'No accepted-name match in the pinned release. The retained source archives confirm the '
          + 'accepted binomial row is absent (subspecies rows may exist); see '
          + 'data/initial_lists/dataset_building_kickoff_v1/report.md. Do not substitute subspecies '
          + 'records or another provider\'s classification.'
      };
    }
  } else if (built.block && entry.match_status) {
    entry.state = 'unresolved_name_match';
    entry.unresolved_evidence = {
      match_status: entry.match_status,
      note: 'Provider record was queried but yielded no classification path in the pinned release.'
    };
  } else {
    entry.state = 'missing_classification';
  }
  return entry;
}

/**
 * Build the consolidated dataset from loaded inputs.
 * Deterministic: terminals in numeric candidate order, sources in SOURCE_ORDER.
 */
function buildTerminalClassifications({ taxonomy, taxonIndex, metadata, classificationsByCandidate, rosterByCandidate }, { generatedAt } = {}) {
  const sourceReleases = {};
  for (const key of SOURCE_ORDER) {
    const release = metadata.taxonomy_sources?.[METADATA_SOURCE_LABELS[key]];
    if (!release) throw new Error(`Pinned release missing from metadata for source '${key}'`);
    sourceReleases[key] = release;
  }
  const taxonById = {};
  for (const taxon of taxonomy) taxonById[taxon.id] = taxon;

  const terminals = {};
  const candidateIds = Object.keys(taxonIndex).sort((a, b) => Number(a) - Number(b));
  for (const candidateId of candidateIds) {
    const taxonId = taxonIndex[candidateId].taxon_id;
    const taxon = taxonById[taxonId];
    if (!taxon) throw new Error(`Taxon '${taxonId}' (candidate ${candidateId}) missing from taxonomy.json`);
    const record = classificationsByCandidate[candidateId];
    const roster = rosterByCandidate[candidateId] || {};
    const majorGroup = roster.major_group || null;
    if (!majorGroup) throw new Error(`Major group missing for candidate ${candidateId}`);
    const sources = {};
    for (const key of SOURCE_ORDER) {
      sources[key] = buildSourceEntry(key, record, majorGroup, sourceReleases[key]);
    }
    terminals[taxonId] = {
      taxon_id: taxonId,
      candidate_id: candidateId,
      scientific_name: taxon.scientificName,
      common_name: taxon.commonName ?? null,
      major_group: majorGroup,
      sources
    };
  }

  return {
    status: 'derived_terminal_classification_paths_not_reviewed_mappings',
    note: 'Per-source ordered classification paths consolidated from data/working-314/classifications/. '
      + 'Each provider\'s assertions stay independent; there is no consensus classification and no '
      + 'cross-provider substitution. This is preparation/display data, not reviewed taxonomy-phylogeny mappings.',
    dataset: 'working-314',
    hypothesis_id: 'phylo_working_314',
    generated_at: generatedAt ?? new Date().toISOString(),
    default_selected_source: { ...DEFAULT_CLASSIFICATION_SOURCE },
    source_releases: sourceReleases,
    state_vocabulary: [...STATE_VOCABULARY],
    terminals
  };
}

/**
 * Project the dataset into the AnnotationResolver `terminalClassifications`
 * input shape: taxonId -> sourceKey -> ordered [{rank, name}] path.
 * Sources without a usable path are simply absent (never substituted).
 */
function toResolverTerminalClassifications(dataset) {
  const result = {};
  for (const [taxonId, terminal] of Object.entries(dataset.terminals)) {
    const bySource = {};
    for (const [sourceKey, entry] of Object.entries(terminal.sources)) {
      if (entry.path.length > 0) {
        bySource[sourceKey] = entry.path.map(({ rank, name }) => ({ rank, name }));
      }
    }
    result[taxonId] = bySource;
  }
  return result;
}

/**
 * Validate a dataset instance against the inputs it was derived from.
 * Returns { errors: string[] }; empty errors means valid.
 */
function validateTerminalClassifications(dataset, { taxonomy, taxonIndex, metadata, mappings, classificationsByCandidate }, schema = null) {
  const errors = [];
  const err = message => errors.push(message);

  // Schema validation (structural), when a schema is provided.
  if (schema) {
    try {
      new SchemaValidator(schema).validate(dataset);
    } catch (error) {
      err(`schema: ${error.message}`);
    }
  }

  // 1-2. Exactly the 314 roster terminals, each exactly once, none extra.
  const expectedIds = new Set(taxonomy.map(taxon => taxon.id));
  const actualIds = new Set(Object.keys(dataset.terminals || {}));
  if (actualIds.size !== 314) err(`terminal count: expected 314, got ${actualIds.size}`);
  for (const id of expectedIds) if (!actualIds.has(id)) err(`missing terminal: ${id}`);
  for (const id of actualIds) if (!expectedIds.has(id)) err(`unexpected terminal: ${id}`);

  // 3. Pinned provider/release identities match metadata; default source matches the resolver.
  for (const key of SOURCE_ORDER) {
    const pinned = metadata.taxonomy_sources?.[METADATA_SOURCE_LABELS[key]];
    if (dataset.source_releases?.[key] !== pinned) {
      err(`release mismatch for ${key}: dataset '${dataset.source_releases?.[key]}' vs metadata '${pinned}'`);
    }
  }
  if (dataset.default_selected_source?.key !== DEFAULT_CLASSIFICATION_SOURCE.key
    || dataset.default_selected_source?.release !== DEFAULT_CLASSIFICATION_SOURCE.release) {
    err('default_selected_source does not match the resolver DEFAULT_CLASSIFICATION_SOURCE');
  }

  const unresolvedColBase = [];
  for (const [taxonId, terminal] of Object.entries(dataset.terminals || {})) {
    const candidateId = terminal.candidate_id;
    const record = classificationsByCandidate[candidateId];
    for (const key of SOURCE_ORDER) {
      const entry = terminal.sources?.[key];
      if (!entry) { err(`${taxonId}/${key}: source entry missing`); continue; }
      // 4. Rank ordering: strictly increasing hierarchy levels for known ranks.
      let lastLevel = -1;
      for (const item of entry.path) {
        const level = getRankLevel(item.rank);
        if (level !== null) {
          if (level <= lastLevel) { err(`${taxonId}/${key}: path rank ordering invalid at '${item.rank}'`); break; }
          lastLevel = level;
        }
      }
      // 5. State consistency.
      if (!STATE_VOCABULARY.includes(entry.state)) err(`${taxonId}/${key}: unknown state '${entry.state}'`);
      if (entry.state === 'complete' && (entry.path.length === 0 || entry.missing_ranks.length > 0)) {
        err(`${taxonId}/${key}: 'complete' inconsistent with path/missing_ranks`);
      }
      if (entry.state === 'partial' && (entry.path.length === 0 || entry.missing_ranks.length === 0)) {
        err(`${taxonId}/${key}: 'partial' inconsistent with path/missing_ranks`);
      }
      if (['unresolved_name_match', 'source_assertion_unavailable', 'missing_classification'].includes(entry.state)
        && entry.path.length !== 0) {
        err(`${taxonId}/${key}: state '${entry.state}' must have an empty path`);
      }
      if (entry.state === 'unresolved_name_match' && !entry.unresolved_evidence) {
        err(`${taxonId}/${key}: unresolved_name_match requires unresolved_evidence`);
      }
      // 6. Provenance and identifiers retained.
      if (entry.release !== dataset.source_releases?.[key]) err(`${taxonId}/${key}: entry release mismatch`);
      if ((entry.state === 'complete' || entry.state === 'partial')) {
        if (key === 'NCBI' && !entry.source_record_ids?.taxid) err(`${taxonId}/NCBI: taxid missing`);
        if ((key === 'col_base' || key === 'col_extended') && !entry.source_record_ids?.accepted_record_ids?.length) {
          err(`${taxonId}/${key}: accepted record IDs missing`);
        }
      }
      // 8. No cross-provider merging: paths must regenerate identically from the
      // provider's own record via the shared extraction logic.
      const regenerated = extractClassificationPath(record, key);
      if (JSON.stringify(regenerated) !== JSON.stringify(entry.path)) {
        err(`${taxonId}/${key}: path differs from regeneration (possible merge or edit)`);
      }
      if (key === 'col_base' && entry.state === 'unresolved_name_match') unresolvedColBase.push(terminal.scientific_name);
    }
  }

  // 7. The nine known CoL Base unresolved cases remain explicitly represented.
  const unresolvedSet = new Set(unresolvedColBase);
  for (const name of KNOWN_COL_UNRESOLVED_NAMES) {
    if (!unresolvedSet.has(name)) err(`known CoL Base unresolved case missing: ${name}`);
  }
  if (unresolvedColBase.length !== KNOWN_COL_UNRESOLVED_NAMES.length) {
    err(`col_base unresolved count: expected ${KNOWN_COL_UNRESOLVED_NAMES.length}, got ${unresolvedColBase.length}`);
  }

  // 9. Production mapping review statuses untouched.
  if (mappings.status !== 'unreviewed_display_bindings') err('mappings top-level status changed');
  for (const mapping of mappings.mappings || []) {
    if (mapping.status !== 'unreviewed') err(`mapping ${mapping.phylogeny_node_id} status changed to '${mapping.status}'`);
  }
  if ((mappings.mappings || []).length !== 314) err('mapping record count changed');

  return { errors };
}

export {
  SOURCE_ORDER,
  EXPECTED_RANKS,
  PROVIDER_APPLICABILITY,
  STATE_VOCABULARY,
  KNOWN_COL_UNRESOLVED_NAMES,
  loadInputs,
  buildTerminalClassifications,
  toResolverTerminalClassifications,
  validateTerminalClassifications
};

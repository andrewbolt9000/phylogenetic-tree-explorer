/**
 * Classification path extraction.
 *
 * Extracts an ordered taxonomic path (broadest to most specific) for one
 * explicitly selected classification source from a Working 314 per-candidate
 * classification record (data/working-314/classifications/<candidate>.json).
 *
 * Sources remain distinct: a path contains entries from exactly one source.
 * Missing records or missing ranks produce an absent entry, never a value
 * silently filled from another provider.
 */

import { getRankLevel } from '../taxonomy/rankHierarchy.js';

// Catalogue of Life accepted-record rank fields, broadest to most specific.
const COL_RANK_FIELDS = [
  'kingdom', 'phylum', 'subphylum', 'class', 'subclass',
  'order', 'suborder', 'superfamily', 'family', 'subfamily', 'genus', 'species'
];

// Provider-block field mappings: [rank, fieldName], broadest to most specific.
// Species entries are included only when the provider's own record is a species match.
const PROVIDER_FIELDS = {
  'NCBI': {
    recordKey: 'NCBI',
    ranks: [
      ['class', 'NCBI_lineage_class'],
      ['order', 'NCBI_order'],
      ['family', 'NCBI_family'],
      ['genus', 'NCBI_lineage_genus']
    ],
    species: record => record.NCBI_rank === 'species' ? record.NCBI_accepted_scientific_name : null
  },
  'MDD': {
    recordKey: 'MDD',
    ranks: [
      ['order', 'MDD_order'],
      ['family', 'MDD_family']
    ],
    species: record => record.MDD_scientific_name || null
  },
  'AviList': {
    recordKey: 'AviList',
    ranks: [
      ['order', 'AviList_order'],
      ['family', 'AviList_family']
    ],
    species: record => record.AviList_scientific_name || null
  },
  'Reptile Database': {
    recordKey: 'Reptile Database',
    ranks: [
      ['order', 'Reptile_Database_order'],
      ['family', 'Reptile_Database_family']
    ],
    species: record => record.Reptile_Database_accepted_scientific_name || null
  },
  'ASW': {
    recordKey: 'ASW',
    ranks: [
      ['order', 'ASW_order'],
      ['family', 'ASW_family']
    ],
    species: record => record.ASW_accepted_scientific_name || null
  }
};

const CLASSIFICATION_SOURCE_KEYS = Object.freeze([
  'col_base', 'col_extended', ...Object.keys(PROVIDER_FIELDS)
]);

/**
 * Extract the ordered classification path for one source from a
 * per-candidate classification record.
 *
 * @param {object|null} classificationRecord - Parsed classifications/<candidate>.json content.
 * @param {string} sourceKey - One of CLASSIFICATION_SOURCE_KEYS.
 * @returns {Array<{rank: string, name: string}>} Broadest-to-most-specific path; [] when the
 *   source has no usable record. Missing ranks are simply absent.
 */
function extractClassificationPath(classificationRecord, sourceKey) {
  if (!classificationRecord) return [];

  if (sourceKey === 'col_base' || sourceKey === 'col_extended') {
    const releaseAssertions = classificationRecord[sourceKey];
    if (!Array.isArray(releaseAssertions) || releaseAssertions.length === 0) return [];
    const accepted = releaseAssertions[0]?.accepted_records;
    if (!Array.isArray(accepted) || accepted.length === 0) return [];
    // Use the first accepted record; conflicting accepted records within one
    // release are out of scope here and must be surfaced by review tooling.
    const record = accepted[0];
    const path = [];
    for (const rank of COL_RANK_FIELDS) {
      const name = record[rank];
      if (name) path.push({ rank, name: String(name) });
    }
    // ColDP hierarchy columns describe the record's ancestors; the record's own
    // level is carried in its `rank` and `scientificName` fields (e.g. a species
    // record leaves the `species` column empty). Append that level when it is a
    // placeable rank and not already present — both values come straight from
    // the source record, so no rank is invented.
    const ownRank = record.rank ? String(record.rank).toLowerCase() : null;
    if (ownRank && getRankLevel(ownRank) !== null && record.scientificName
      && !path.some(entry => entry.rank === ownRank)) {
      path.push({ rank: ownRank, name: String(record.scientificName) });
    }
    return sortPathByRank(path);
  }

  const spec = PROVIDER_FIELDS[sourceKey];
  if (!spec) return [];
  const providerRecord = classificationRecord.providers?.[spec.recordKey];
  if (!providerRecord) return [];
  const path = [];
  for (const [rank, field] of spec.ranks) {
    const name = providerRecord[field];
    if (name) path.push({ rank, name: String(name) });
  }
  const species = spec.species(providerRecord);
  if (species) path.push({ rank: 'species', name: String(species) });
  return sortPathByRank(path);
}

/**
 * Order path entries broadest-to-most-specific using the Linnaean hierarchy,
 * keeping the original relative order for ranks the hierarchy cannot place.
 * @param {Array<{rank: string, name: string}>} entries
 * @returns {Array<{rank: string, name: string}>}
 */
function sortPathByRank(entries) {
  return entries
    .map((entry, index) => ({ entry, index, level: getRankLevel(entry.rank) }))
    .sort((a, b) => {
      if (a.level !== null && b.level !== null && a.level !== b.level) return a.level - b.level;
      return a.index - b.index;
    })
    .map(item => item.entry);
}

export { extractClassificationPath, sortPathByRank, CLASSIFICATION_SOURCE_KEYS };

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SchemaValidator } from './schemaValidator.js';
import { validateTaxonomyPackage } from './taxonomyPackageValidator.js';

const root = process.cwd();
const load = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const validate = (schemaPath, value) =>
  new SchemaValidator(load(schemaPath)).validate(value);
const id = (type, n) =>
  `pe:${type}:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const provenance = sources => ({ sources });

function representativeRegistry() {
  const mdd = load('data/providers/mdd-v2.5/species.json').entries[0];
  const platypus = load('data/working-314/classifications/1.json');
  const bird = load('data/working-314/classifications/201.json');
  const reptile = load('data/working-314/classifications/301.json');
  const colAccepted = platypus.col_base[0].accepted_records[0];
  const colSynonym = platypus.col_base[0].accepted_name_synonyms[colAccepted.ID][0];

  const conceptId = id('taxon', 1);
  const nameUsageId = id('name-usage', 1);
  const synonymUsageId = id('name-usage', 2);
  return {
    schemaVersion: '1.0',
    snapshotId: id('registry-snapshot', 1),
    createdAt: '2026-12-01T00:00:00Z',
    concepts: [{
      id: conceptId,
      lifecycleStatus: 'active',
      extinct: mdd.source_values.extinct === '1',
      circumscription: {
        description: 'Representative MDD/CoL platypus concept for schema validation.',
        basis: 'Explicit reviewed source-to-subject mapping',
        evidenceRefs: ['mdd:1000001', 'col:74WBV'],
      },
      provenance: provenance([{
        provider: 'Mammal Diversity Database',
        sourceRecordId: mdd.provider_record_id,
        providerRelease: 'v2.5',
      }, {
        provider: 'Catalogue of Life',
        sourceRecordId: colAccepted.ID,
        providerRelease: '26.10',
      }]),
    }],
    nameUsages: [{
      id: nameUsageId,
      sourceReleaseId: 'MDD:v2.5',
      sourceRecordId: mdd.provider_record_id,
      scientificName: mdd.normalized.scientific_name,
      rank: 'species',
      status: 'accepted',
      classificationContext: {
        classificationId: 'MDD:v2.5',
        parentSourceRecordId: mdd.classification.order,
        path: [
          { rank: 'class', name: 'Mammalia' },
          { rank: 'order', name: mdd.classification.order },
          { rank: 'family', name: mdd.classification.family },
          { rank: 'genus', name: mdd.classification.genus },
          { rank: 'species', name: mdd.normalized.scientific_name },
        ],
      },
      mappedConceptId: conceptId,
      mappingStatus: 'accepted',
      provenance: provenance([{ provider: 'Mammal Diversity Database', sourceRecordId: mdd.provider_record_id, providerRelease: 'v2.5' }]),
    }, {
      id: synonymUsageId,
      sourceReleaseId: 'COL:26.10-base',
      sourceRecordId: colSynonym.ID,
      scientificName: colSynonym.scientificName,
      rank: colSynonym.rank,
      status: 'synonym',
      acceptedNameUsageId: nameUsageId,
      mappedConceptId: conceptId,
      mappingStatus: 'provisional',
      provenance: provenance([{ provider: 'Catalogue of Life', sourceRecordId: colSynonym.ID, providerRelease: '26.10' }]),
    }, {
      id: id('name-usage', 3),
      sourceReleaseId: 'AviList:v2026',
      sourceRecordId: bird.providers.AviList.AviList_avibase_id,
      scientificName: bird.providers.AviList.AviList_scientific_name,
      rank: 'species',
      status: 'accepted',
      mappedConceptId: null,
      mappingStatus: 'unresolved',
      provenance: provenance([{ provider: 'AviList', sourceRecordId: bird.providers.AviList.AviList_avibase_id, providerRelease: 'v2026' }]),
    }, {
      id: id('name-usage', 4),
      sourceReleaseId: 'Reptile Database:2026',
      sourceRecordId: reptile.providers['Reptile Database'].Reptile_Database_species_id,
      scientificName: reptile.providers['Reptile Database'].Reptile_Database_accepted_scientific_name,
      rank: 'species',
      status: 'accepted',
      mappedConceptId: null,
      mappingStatus: 'unresolved',
      provenance: provenance([{ provider: 'Reptile Database', sourceRecordId: reptile.providers['Reptile Database'].Reptile_Database_species_id, providerRelease: '2026-10-01' }]),
    }],
    externalIdentifiers: [{
      id: id('external-id', 1),
      subjectType: 'taxon',
      subjectId: conceptId,
      namespace: 'MDD',
      externalId: mdd.provider_record_id,
      providerRelease: 'v2.5',
      reviewStatus: 'accepted',
      provenance: provenance([{ provider: 'Mammal Diversity Database', sourceRecordId: mdd.provider_record_id, providerRelease: 'v2.5' }]),
    }],
  };
}

function classification(registry) {
  return {
    schemaVersion: '1.0',
    classificationId: id('classification', 1),
    releaseId: id('classification-release', 1),
    releaseLabel: 'MDD-derived reference example',
    classificationType: 'curated_reference',
    provider: 'CladoVision',
    registrySnapshotId: registry.snapshotId,
    createdAt: '2026-12-01T00:00:00Z',
    placements: [{
      id: id('classification-placement', 1),
      subjectId: registry.concepts[0].id,
      subjectType: 'taxon',
      parentPlacementId: null,
      rank: 'species',
      displayName: registry.nameUsages[0].scientificName,
      sourceNameUsageId: registry.nameUsages[0].id,
      reviewStatus: 'accepted',
      evidenceRefs: ['MDD:1000001'],
    }],
    provenance: provenance([{ provider: 'MDD v2.5', method: 'reviewed curated placement' }]),
  };
}

test('taxonomy-first registry and classification schemas express real provider records', () => {
  const registry = representativeRegistry();
  validate('data/schemas/taxonomy-registry.schema.json', registry);
  validate('data/schemas/classification-release.schema.json', classification(registry));

  assert.equal(registry.nameUsages[0].sourceRecordId, '1000001');
  assert.equal(registry.nameUsages[1].status, 'synonym');
  assert.equal(registry.nameUsages[1].scientificName, 'Platypus anatinus');
  assert.equal(registry.nameUsages[2].sourceReleaseId, 'AviList:v2026');
  assert.equal(registry.nameUsages[3].sourceReleaseId, 'Reptile Database:2026');
});

test('correspondence schema preserves multiple statuses and unmatched phylogeny nodes', () => {
  const registry = representativeRegistry();
  const idealized = load('data/idealized-cladovision/hypothesis.json');
  const hypothesis = {
    ...idealized,
    nodes: idealized.nodes.map((node, index) => ({
      ...node,
      persistentId: id('phylogeny-node', index + 1),
    })),
  };
  const mappingSet = {
    schemaVersion: '1.0',
    mappingSetId: id('taxonomy-phylogeny-mapping-set', 1),
    versionId: id('taxonomy-phylogeny-mapping-set-version', 1),
    hypothesisId: hypothesis.hypothesisId,
    phylogenyVersionId: 'IDEAL-1.0',
    registrySnapshotId: registry.snapshotId,
    assertions: [
      {
        id: id('taxonomy-phylogeny-mapping', 1),
        conceptId: registry.concepts[0].id,
        nodeId: hypothesis.nodes[0].id,
        relationshipType: 'clade_correspondence',
        status: 'accepted',
        scope: 'Exact fictional fixture correspondence',
        reviewHistory: [{
          id: id('taxonomy-phylogeny-review-event', 1),
          status: 'accepted',
          reviewer: 'fixture maintainer',
          reviewedAt: '2026-12-01T00:00:00Z',
          rationale: 'Schema fixture only',
        }],
        provenance: provenance([]),
      },
      {
        id: id('taxonomy-phylogeny-mapping', 2),
        conceptId: registry.concepts[0].id,
        nodeId: hypothesis.nodes[1].id,
        relationshipType: 'node_association',
        status: 'provisional',
        scope: 'Alternative association retained',
        reviewHistory: [],
        provenance: provenance([]),
      },
    ],
  };
  validate('data/schemas/taxonomy-correspondence-set.schema.json', mappingSet);
  validate('data/schemas/hypothesis.schema.json', hypothesis);
  const check = validateTaxonomyPackage({
    registry,
    phylogenies: [hypothesis],
    correspondenceSets: [mappingSet],
  });
  assert.deepEqual(check, { valid: true, errors: [] });
  assert.ok(mappingSet.assertions.some(item => item.status === 'provisional'));
  assert.ok(hypothesis.nodes.some(node =>
    !mappingSet.assertions.some(item => item.nodeId === node.id)
  ), 'unmatched phylogeny nodes are permitted');
});

test('enrichment schema permits missing and multiple candidates without invalidating concepts', () => {
  const registry = representativeRegistry();
  const enrichment = {
    schemaVersion: '1.0',
    releaseId: id('enrichment-release', 1),
    wikipedia: [{
      id: id('wikipedia-record', 1),
      targetType: 'taxon',
      targetId: registry.concepts[0].id,
      wikidataId: null,
      articleTitle: null,
      canonicalUrl: null,
      language: 'en',
      matchStatus: 'no_article',
      provenance: provenance([]),
    }],
    phylopic: [{
      id: id('phylopic-association', 1),
      targetType: 'taxon',
      targetId: registry.concepts[0].id,
      imageUuid: '00000000-0000-4000-8000-000000000101',
      representedNodeUuid: '00000000-0000-4000-8000-000000000102',
      associationScope: 'specific_node_review',
      vectorFileUrl: null,
      sourceFileUrl: 'https://example.invalid/source.png',
      rasterFileUrls: [],
      contributor: { name: 'Fixture contributor' },
      license: 'CC0-1.0',
      attribution: null,
      reviewStatus: 'provisional',
      provenance: provenance([{ provider: 'PhyloPic', method: 'cached API assertion' }]),
    }],
  };
  validate('data/schemas/taxonomic-enrichment.schema.json', enrichment);
  assert.deepEqual(validateTaxonomyPackage({ registry, enrichments: [enrichment] }), {
    valid: true,
    errors: [],
  });
});

test('fossil schema supports separate specimens and real extinct-concept evidence without inventing PBDB records', () => {
  const mdd = load('data/providers/mdd-v2.5/species.json').entries
    .find(entry => entry.source_values.extinct === '1');
  assert.ok(mdd, 'MDD supplies a real recently extinct species record');
  const registry = {
    schemaVersion: '1.0',
    snapshotId: id('registry-snapshot', 90),
    createdAt: '2026-12-01T00:00:00Z',
    concepts: [{
      id: id('taxon', 90),
      lifecycleStatus: 'active',
      extinct: true,
      circumscription: {
        description: `MDD v2.5 concept for ${mdd.normalized.scientific_name}`,
        basis: 'MDD provider source record marked extinct',
      },
      provenance: provenance([{
        provider: 'Mammal Diversity Database',
        providerRelease: 'v2.5',
        sourceRecordId: mdd.provider_record_id,
      }]),
    }],
    nameUsages: [{
      id: id('name-usage', 90),
      sourceReleaseId: 'MDD:v2.5',
      sourceRecordId: mdd.provider_record_id,
      scientificName: mdd.normalized.scientific_name,
      rank: 'species',
      status: 'accepted',
      mappedConceptId: id('taxon', 90),
      mappingStatus: 'provisional',
      provenance: provenance([]),
    }],
    externalIdentifiers: [],
  };
  const fossils = {
    schemaVersion: '1.0',
    releaseId: id('fossil-release', 1),
    specimens: [],
    occurrences: [],
    ageAssertions: [],
  };
  validate('data/schemas/taxonomy-registry.schema.json', registry);
  validate('data/schemas/fossil-records.schema.json', fossils);
  assert.equal(validateTaxonomyPackage({ registry, fossilRecords: [fossils] }).valid, true);
  assert.equal(fossils.occurrences.length, 0,
    'No PBDB occurrence snapshot is claimed when none is retained.');
});

test('cross-record validation detects missing concepts, placements, and nodes', () => {
  const registry = representativeRegistry();
  const release = classification(registry);
  release.placements[0].parentPlacementId = id('classification-placement', 999);
  const mappingSet = {
    schemaVersion: '1.0',
    mappingSetId: id('taxonomy-phylogeny-mapping-set', 2),
    versionId: id('taxonomy-phylogeny-mapping-set-version', 2),
    hypothesisId: 'phylo_example',
    phylogenyVersionId: 'example-1',
    registrySnapshotId: registry.snapshotId,
    assertions: [{
      id: id('taxonomy-phylogeny-mapping', 3),
      conceptId: id('taxon', 999),
      nodeId: 'missing-node',
      relationshipType: 'node_association',
      status: 'unresolved',
      scope: 'Unresolved test mapping',
      provenance: provenance([]),
    }],
  };
  const result = validateTaxonomyPackage({
    registry,
    classifications: [release],
    correspondenceSets: [mappingSet],
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes('missing parent placement')));
  assert.ok(result.errors.some(error => error.includes('missing concept')));
});

test('cross-record validation detects missing specimen and phylogeny enrichment targets', () => {
  const registry = representativeRegistry();
  const enrichment = {
    schemaVersion: '1.0',
    releaseId: id('enrichment-release', 2),
    wikipedia: [],
    phylopic: [{
      id: id('phylopic-association', 2),
      targetType: 'specimen',
      targetId: id('sampled-entity', 999),
      imageUuid: '00000000-0000-4000-8000-000000000999',
      associationScope: 'fossil_reconstruction_review',
      license: 'CC BY 4.0',
      reviewStatus: 'unresolved',
      provenance: provenance([]),
    }, {
      id: id('phylopic-association', 3),
      targetType: 'phylogeny_node',
      targetId: 'missing-node',
      imageUuid: '00000000-0000-4000-8000-000000000998',
      associationScope: 'ancestral_reconstruction_review',
      license: 'CC BY 4.0',
      reviewStatus: 'unresolved',
      provenance: provenance([]),
    }],
  };
  const result = validateTaxonomyPackage({ registry, enrichments: [enrichment] });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes('missing specimen')));
  assert.ok(result.errors.some(error => error.includes('missing phylogeny node')));
});

test('package manifest supports legacy and independent optional enrichment components', () => {
  const manifest = {
    schemaVersion: '1.0',
    packageId: id('taxonomy-package', 1),
    packageVersion: '1.0.0',
    createdAt: '2026-12-01T00:00:00Z',
    registrySnapshotId: id('registry-snapshot', 1),
    compatibility: {
      legacyTaxonomySchema: 'data/schemas/taxonomy.schema.json',
      legacyHypothesisSchema: 'data/schemas/hypothesis.schema.json',
      migrationNotes: [
        'Legacy tax_ IDs are resolved as compatibility aliases; they are not new permanent typed IDs.',
        'Existing idealized parent_concept_id fields remain classification fixture data until migrated to placement records.',
      ],
    },
    components: [{
      id: 'registry',
      kind: 'registry',
      path: 'taxonomy/registry.json',
      schema: 'data/schemas/taxonomy-registry.schema.json',
      schemaVersion: '1.0',
      sha256: '0'.repeat(64),
      required: true,
      sizeBytes: 100,
      recordCount: 1,
    }, {
      id: 'wikipedia-enrichment',
      kind: 'taxonomic_enrichment',
      path: 'enrichment/wikipedia-phylopic.json',
      schema: 'data/schemas/taxonomic-enrichment.schema.json',
      sha256: '1'.repeat(64),
      required: false,
      missingReason: null,
      recordCount: 0,
    }],
    provenance: provenance([]),
  };
  validate('data/schemas/taxonomy-package-manifest.schema.json', manifest);
});

test('existing idealized and Working 314 runtime packages remain schema-compatible', () => {
  const hypothesisSchema = 'data/schemas/hypothesis.schema.json';
  const taxonomySchema = 'data/schemas/taxonomy.schema.json';
  for (const prefix of ['idealized-cladovision', 'working-314']) {
    const hypothesis = load(`data/${prefix}/hypothesis.json`);
    const taxonomy = load(`data/${prefix}/taxonomy.json`);
    validate(hypothesisSchema, hypothesis);
    validate(taxonomySchema, taxonomy);
  }

  const workingHypothesis = load('data/working-314/hypothesis.json');
  assert.equal(workingHypothesis.nodes.length, 2376);
  assert.equal(
    workingHypothesis.nodes.filter(node => node.type === 'terminal').length,
    314
  );
  const idealized = load('data/idealized-cladovision/hypothesis.json');
  assert.equal(idealized.nodes.length, 47);
});

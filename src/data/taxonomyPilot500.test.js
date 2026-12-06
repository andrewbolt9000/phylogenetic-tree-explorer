import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SchemaValidator } from './schemaValidator.js';
import { validateTaxonomyPackage } from './taxonomyPackageValidator.js';

const root = process.cwd();
const pilotDir = join(root, 'data/taxonomy-pilots/tetrapod-500-v1');
const load = path => JSON.parse(readFileSync(path, 'utf8'));

function loadPilot() {
  const registry = load(join(pilotDir, 'registry.json'));
  const classificationDir = join(pilotDir, 'classifications');
  const classifications = readdirSync(classificationDir)
    .filter(path => path.endsWith('.json'))
    .map(path => load(join(classificationDir, path)));
  return { registry, classifications, audit: load(join(pilotDir, 'audit.json')) };
}

function rebuild() {
  execFileSync('python3', ['scripts/build_taxonomy_pilot_500.py'], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('500-candidate pilot validates through package integrity checks', () => {
  rebuild();
  const { registry, classifications, audit } = loadPilot();
  const registrySchema = load(join(root, 'data/schemas/taxonomy-registry.schema.json'));
  const classificationSchema = load(join(root, 'data/schemas/classification-release.schema.json'));
  const manifestSchema = load(join(root, 'data/schemas/taxonomy-package-manifest.schema.json'));
  new SchemaValidator(registrySchema).validate(registry);
  for (const classification of classifications) {
    new SchemaValidator(classificationSchema).validate(classification);
  }
  new SchemaValidator(manifestSchema).validate(load(join(pilotDir, 'manifest.json')));

  assert.deepEqual(validateTaxonomyPackage({ registry, classifications }), {
    valid: true,
    errors: [],
  });
  assert.equal(registry.concepts.length, 501);
  assert.equal(audit.candidateCount, 500);
  assert.equal(audit.rosterConceptCount, 500);
  assert.equal(audit.sourceOnlyConceptCount, 1);
  assert.equal(audit.nameUsageCount, registry.nameUsages.length);
  assert.ok(registry.concepts.some(concept => concept.extinct === true));
  assert.equal(audit.conceptStatusCounts.provisional, 501);
  assert.equal(audit.reviewedClassificationConflictCount, 8);
});

test('pilot preserves multiple name usages and independent classification placements', () => {
  const { registry, classifications } = loadPilot();
  const platypusConcept = registry.concepts[0];
  const usages = registry.nameUsages.filter(
    item => item.mappedConceptId === platypusConcept.id
  );
  assert.ok(usages.some(item => item.sourceReleaseId.startsWith('MDD:')));
  assert.ok(usages.some(item => item.sourceReleaseId.startsWith('NCBI:')));
  assert.ok(usages.some(item => item.sourceReleaseId.startsWith('Catalogue of Life:')));
  assert.ok(usages.some(item => item.status === 'synonym'));

  const ncbi = classifications.find(item => item.provider === 'NCBI');
  const mdd = classifications.find(item => item.provider === 'MDD');
  const ncbiSpecies = ncbi.placements.find(item =>
    item.subjectType === 'taxon'
    && item.subjectId === platypusConcept.id
    && item.rank === 'species'
  );
  const mddSpecies = mdd.placements.find(item =>
    item.subjectType === 'taxon'
    && item.subjectId === platypusConcept.id
    && item.rank === 'species'
  );
  assert.ok(ncbiSpecies);
  assert.ok(mddSpecies);
  assert.notEqual(ncbi.releaseId, mdd.releaseId);
});

test('pilot retains provider conflicts, unresolved mappings, missing coverage, and distinct names', () => {
  const { registry, classifications, audit } = loadPilot();
  const unresolved = registry.nameUsages.filter(
    item => item.mappingStatus === 'unresolved'
  );
  assert.ok(unresolved.length > 0);
  assert.ok(audit.candidatesWithUnresolvedOrConflictAssertion > 0);
  assert.ok(audit.missingCoverageByProvider.NCBI > 0);

  const mdd = classifications.find(item => item.provider === 'MDD');
  const col = classifications.find(item => item.provider === 'Catalogue of Life');
  const familyConflict = mdd.placements.find(item =>
    item.displayName === 'Ziphiidae'
  );
  const colFamily = col.placements.find(item =>
    item.displayName === 'Hyperoodontidae'
  );
  assert.ok(familyConflict, 'MDD Ziphius family placement retained');
  assert.ok(colFamily, 'CoL Ziphius family placement retained');

  const distinctNames = registry.nameUsages
    .filter(item => item.scientificName === 'Ambystoma mexicanum')
    .map(item => item.id);
  assert.ok(distinctNames.length >= 2, 'same spelling remains provider-specific');
});

test('cross-rank and candidate-name crosswalks remain name usages rather than identity merges', () => {
  const { registry, classifications } = loadPilot();
  const wren = registry.nameUsages.find(item =>
    item.scientificName === 'Nannus troglodytes'
  );
  assert.ok(wren);
  assert.equal(wren.status, 'synonym');
  assert.equal(wren.mappingStatus, 'provisional');

  const python = registry.nameUsages.find(item =>
    item.scientificName === 'Malayopython reticulatus'
    && item.sourceReleaseId.startsWith('Reptile Database:')
  );
  assert.ok(python);
  assert.equal(python.status, 'synonym');
  assert.ok(python.originalSourceValues.matchStatus.includes('crosswalk'));

  const ranksByName = new Map();
  for (const classification of classifications) {
    for (const placement of classification.placements) {
      const ranks = ranksByName.get(placement.displayName) || new Set();
      ranks.add(placement.rank);
      ranksByName.set(placement.displayName, ranks);
    }
  }
  const crossRank = [...ranksByName.entries()]
    .find(([name, ranks]) => ranks.has('family') && ranks.has('genus'));
  assert.ok(crossRank, 'Retained source paths contain a cross-rank name collision');

  const relatedSpecies = registry.nameUsages.filter(item =>
    item.sourceReleaseId === 'CladoVision initial 500 roster'
    && item.scientificName.startsWith('Panthera ')
  );
  assert.ok(relatedSpecies.length >= 2);
  assert.ok(new Set(relatedSpecies.map(item => item.mappedConceptId)).size >= 2);
});

test('rebuilding the pilot produces byte-equivalent package artifacts', () => {
  const first = new Map(
    readdirSync(pilotDir)
      .flatMap(path => path === 'classifications'
        ? readdirSync(join(pilotDir, path)).map(file => `classifications/${file}`)
        : [path])
      .filter(path => path.endsWith('.json'))
      .map(path => [path, readFileSync(join(pilotDir, path))])
  );
  rebuild();
  for (const [path, content] of first) {
    assert.deepEqual(
      readFileSync(join(pilotDir, path)),
      content,
      `${path} changed across deterministic rebuild`
    );
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GraphBuilder } from '../graph/PhyloGraph.js';
import { AnnotationResolver, DEFAULT_CLASSIFICATION_SOURCE } from './annotationResolver.js';

// --- Real Working 314 topology, taxonomy, and temporary label test fixtures ---

const hypothesis = JSON.parse(readFileSync(new URL('../../data/working-314/hypothesis.json', import.meta.url), 'utf8'));
const taxonomyFile = JSON.parse(readFileSync(new URL('../../data/working-314/taxonomy.json', import.meta.url), 'utf8'));
const fixtureFile = JSON.parse(readFileSync(
  new URL('../../data/test-fixtures/working314-internal-node-label-fixtures.json', import.meta.url), 'utf8'));

const taxonomy = {};
for (const taxon of taxonomyFile.taxonomy) taxonomy[taxon.id] = taxon;

const builder = new GraphBuilder(hypothesis.hypothesisId, hypothesis.rootNodeId);
for (const node of hypothesis.nodes) builder.addNode(node);
const graph = builder.build(taxonomy);

const fixtureAssertions = fixtureFile.assertions;
const byFixtureId = id => fixtureAssertions.find(a => a.fixture_id === id);

const NCBI_SOURCE = { key: 'NCBI', release: 'taxdump snapshot 2026-11-20' };
const AVILIST_SOURCE = { key: 'AviList', release: 'AviList v2026' };
const COL_RELEASE = 'COL26.10, dataset 316595, issued 2026-10-14';

const NODE = {
  crocodylia: 'ancestor_working_1_1_1_0_0',
  aves: 'ancestor_working_1_1_1_0_1',
  artiodactyla: 'ancestor_working_1_0_0_1_1_0_0_1_1_1',
  cetacea: 'ancestor_working_1_0_0_1_1_0_0_1_1_1_1_1_1_0',
  anatidae: 'ancestor_working_1_1_1_0_1_1_0_0_1_0_1',
  homininae: 'ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0',
  panUnary: 'ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0_1',
  panCrown: 'ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0_1_0',
  canis: 'ancestor_working_1_0_0_1_1_0_0_1_1_0_1_0_1_0_0_1_0_0_1_0_0_0_0_1_1',
  u3: 'ancestor_working_1_0_0_1_1_0_0_1_1',
  root: 'ancestor_working_root'
};

function makeResolver(overrides = {}, policy = {}) {
  return new AnnotationResolver({
    graph,
    taxonomy,
    associations: fixtureAssertions,
    ...overrides
  }, policy);
}

// --- Selected-source authority ---

test('CoL Base with its pinned release is the default selected classification source', () => {
  const result = makeResolver().resolve(NODE.cetacea);
  assert.deepEqual(result.selectedClassificationSource, { key: 'col_base', release: COL_RELEASE });
  assert.equal(DEFAULT_CLASSIFICATION_SOURCE.key, 'col_base');
  assert.match(DEFAULT_CLASSIFICATION_SOURCE.release, /COL26\.10, dataset 316595/);
});

test('selected source with an eligible assertion provides the primary label (F5 under default CoL Base)', () => {
  const result = makeResolver().resolve(NODE.cetacea);
  assert.equal(result.primaryLabel.kind, 'taxon');
  assert.equal(result.primaryLabel.text, 'Cetacea');
  assert.equal(result.primaryLabel.conceptRef.provider, 'col_base');
  assert.equal(result.primaryLabel.conceptRef.source_release, COL_RELEASE);
  assert.equal(result.primaryLabel.provisional, true);
});

test('when the selected source has no assertion, another provider is never substituted as the label', () => {
  // F1 (NCBI Crocodylia, provisional) exists at the node, but CoL Base is selected.
  const result = makeResolver().resolve(NODE.crocodylia);
  assert.equal(result.primaryLabel.kind, 'generic');
  assert.match(result.primaryLabel.text, /^Common ancestor of /);
  assert.deepEqual(result.taxonomicPath, []);
  assert.equal(result.branchIdentity.current, null);
  assert.deepEqual(result.nodeTransitions, []);
  // The NCBI assertion remains fully inspectable.
  const f1 = result.associations.find(a => a.id === 'F1');
  assert.equal(f1.reviewStatus, 'provisional');
  assert.equal(f1.isSelectedSource, false);
});

test('selected source with only rejected assertions falls back; the other provider stays inspectable only', () => {
  // At the artiodactyl node, CoL Base has only F4 (rejected); NCBI has F3 (provisional).
  const result = makeResolver().resolve(NODE.artiodactyla);
  assert.equal(result.primaryLabel.kind, 'generic');
  assert.deepEqual(result.taxonomicPath, []);
  const statuses = Object.fromEntries(result.associations.map(a => [a.id, a.reviewStatus]));
  assert.deepEqual(statuses, { F3: 'provisional', F4: 'rejected' });
});

test('selected source with only unresolved assertions falls back generically (F8 Homininae)', () => {
  const result = makeResolver().resolve(NODE.homininae);
  assert.equal(result.primaryLabel.kind, 'generic');
  assert.match(result.primaryLabel.text, /^Common ancestor of /);
  const f8 = result.associations.find(a => a.id === 'F8');
  assert.equal(f8.reviewStatus, 'unresolved');
  assert.equal(f8.isSelectedSource, true);
  assert.match(f8.limitations, /Homo absent/);
});

test('source matching requires both provider and release identity', () => {
  const wrongRelease = makeResolver({}, {
    selectedClassificationSource: { key: 'col_base', release: 'COL27.1, some later release' }
  }).resolve(NODE.cetacea);
  // Same provider, different pinned release: F5 is not selected-source.
  assert.equal(wrongRelease.primaryLabel.kind, 'generic');
  assert.equal(wrongRelease.associations.find(a => a.id === 'F5').isSelectedSource, false);
});

test('explicitly selecting another source makes it authoritative under the same rules', () => {
  const result = makeResolver({}, { selectedClassificationSource: NCBI_SOURCE }).resolve(NODE.crocodylia);
  assert.equal(result.primaryLabel.kind, 'taxon');
  assert.equal(result.primaryLabel.text, 'Crocodylia');
  assert.equal(result.primaryLabel.status, 'provisional');
  assert.equal(result.primaryLabel.provisional, true);
  assert.equal(result.primaryLabel.assertionId, 'F1');
  assert.deepEqual(result.taxonomicPath.map(e => [e.rank, e.displayName, e.sourceKey]),
    [['order', 'Crocodylia', 'NCBI']]);
  // And under that policy, the CoL Cetacea assertion is no longer a label source.
  const cetacea = makeResolver({}, { selectedClassificationSource: NCBI_SOURCE }).resolve(NODE.cetacea);
  assert.equal(cetacea.primaryLabel.kind, 'generic');
  assert.equal(cetacea.associations.find(a => a.id === 'F5').isSelectedSource, false);
});

test('terminal taxonomic path follows only the selected source; gaps are not filled from other providers', () => {
  const terminalClassifications = {
    tax_working_1: {
      col_base: [
        { rank: 'class', name: 'Mammalia' },
        { rank: 'order', name: 'Monotremata' },
        { rank: 'family', name: 'Ornithorhynchidae' }
        // genus/species deliberately missing from the selected source
      ],
      NCBI: [
        { rank: 'class', name: 'Mammalia' },
        { rank: 'order', name: 'Monotremata' },
        { rank: 'family', name: 'Ornithorhynchidae' },
        { rank: 'genus', name: 'Ornithorhynchus' },
        { rank: 'species', name: 'Ornithorhynchus anatinus' }
      ]
    }
  };
  const colResult = makeResolver({ terminalClassifications }).resolve('tax_working_1');
  assert.deepEqual(colResult.taxonomicPath.map(e => e.rank), ['class', 'order', 'family']);
  assert.ok(colResult.taxonomicPath.every(e => e.sourceKey === 'col_base'));
  // The NCBI genus rank is NOT silently borrowed into the CoL path
  assert.ok(!colResult.taxonomicPath.some(e => e.rank === 'genus'));

  const ncbiResult = makeResolver({ terminalClassifications }, { selectedClassificationSource: NCBI_SOURCE })
    .resolve('tax_working_1');
  assert.deepEqual(ncbiResult.taxonomicPath.map(e => e.rank), ['class', 'order', 'family', 'genus', 'species']);
  assert.ok(ncbiResult.taxonomicPath.every(e => e.sourceKey === 'NCBI'));
  assert.notDeepEqual(colResult.taxonomicPath, ncbiResult.taxonomicPath);
});

test('internal-node taxonomic path contains only selected-source eligible assertions, ordered broad to specific', () => {
  const cetacea = makeResolver().resolve(NODE.cetacea);
  assert.deepEqual(cetacea.taxonomicPath.map(e => [e.rank, e.displayName, e.sourceKey]),
    [['order', 'Cetacea', 'col_base']]);
  // Ordering check with a synthetic CoL ancestor identity above Cetacea.
  const classAssertion = {
    fixture_id: 'TEST-COL-MAMMALIA',
    target_node_id: 'ancestor_working_1_0',
    concept: { kind: 'provider_name_usage', provider: 'col_base', source_release: COL_RELEASE, rank: 'class', name: 'Mammalia' },
    relationship_type: 'clade_correspondence',
    review_status: 'provisional'
  };
  const withAncestor = makeResolver({ associations: [...fixtureAssertions, classAssertion] }).resolve(NODE.cetacea);
  assert.deepEqual(withAncestor.taxonomicPath.map(e => [e.rank, e.displayName]),
    [['class', 'Mammalia'], ['order', 'Cetacea']]);
  assert.equal(withAncestor.taxonomicPath[0].establishedAtNodeId, 'ancestor_working_1_0');
});

// --- Status behavior under an explicitly selected matching source ---

test('T1: a sole provisional selected-source association labels only with an explicit provisional marker', () => {
  const result = makeResolver({}, { selectedClassificationSource: NCBI_SOURCE }).resolve(NODE.crocodylia);
  assert.equal(result.primaryLabel.kind, 'taxon');
  assert.equal(result.primaryLabel.text, 'Crocodylia');
  assert.equal(result.primaryLabel.rank, 'order');
  assert.equal(result.primaryLabel.status, 'provisional');
  assert.equal(result.primaryLabel.provisional, true);
});

test('T2: a synthetic accepted assertion displays plainly; production fixture F1 stays provisional', () => {
  // Isolated synthetic test data: NOT a promotion of F1 and never written anywhere.
  const synthetic = {
    ...byFixtureId('F1'),
    fixture_id: 'TEST-ACCEPTED-CROCODYLIA',
    review_status: 'accepted',
    review_justification: 'Synthetic test-only acceptance event; not a human review decision.'
  };
  const withoutF1 = fixtureAssertions.filter(a => a.fixture_id !== 'F1');
  const result = makeResolver({ associations: [...withoutF1, synthetic] },
    { selectedClassificationSource: NCBI_SOURCE }).resolve(NODE.crocodylia);
  assert.equal(result.primaryLabel.status, 'accepted');
  assert.equal(result.primaryLabel.provisional, false);
  assert.equal(byFixtureId('F1').review_status, 'provisional');
});

test('T3: two concepts on one node stay distinct; unresolved never becomes the primary label', () => {
  const result = makeResolver({}, { selectedClassificationSource: AVILIST_SOURCE }).resolve(NODE.anatidae);
  assert.equal(result.primaryLabel.text, 'Anatidae');
  assert.equal(result.primaryLabel.provisional, true);
  const statuses = Object.fromEntries(result.associations.map(a => [a.id, a.reviewStatus]));
  assert.deepEqual(statuses, { F6: 'provisional', F7: 'unresolved' });
  const f7 = result.associations.find(a => a.id === 'F7');
  assert.equal(f7.eligibleForPrimary, false);
  assert.equal(f7.relationshipType, 'node_association');
  assert.notEqual(result.associations[0].conceptKey, result.associations[1].conceptKey);
});

test('T4: competing circumscriptions coexist; the rejected one never labels and is not silently dropped', () => {
  const result = makeResolver({}, { selectedClassificationSource: NCBI_SOURCE }).resolve(NODE.artiodactyla);
  assert.equal(result.primaryLabel.text, 'Artiodactyla');
  assert.equal(result.primaryLabel.conceptRef.provider, 'NCBI');
  assert.equal(result.primaryLabel.status, 'provisional');
  const f4 = result.associations.find(a => a.id === 'F4');
  assert.equal(f4.reviewStatus, 'rejected');
  assert.equal(f4.eligibleForPrimary, false);
  assert.equal(f4.concept.provider, 'col_base');
  assert.equal(result.associations.length, 2);
});

// --- Branch identity and unary behavior ---

test('T6: the unary Pan-lineage node never acquires its child\'s identity; the child may show Pan', () => {
  const policy = { selectedClassificationSource: NCBI_SOURCE };
  const parent = makeResolver({}, policy).resolve(NODE.panUnary);
  assert.equal(parent.primaryLabel.kind, 'generic');
  assert.equal(parent.branchIdentity.current, null);
  assert.deepEqual(parent.nodeTransitions, []);
  assert.deepEqual(parent.taxonomicPath, []);

  const child = makeResolver({}, policy).resolve(NODE.panCrown);
  assert.equal(child.primaryLabel.kind, 'taxon');
  assert.equal(child.primaryLabel.text, 'Pan');
  assert.equal(child.primaryLabel.provisional, true);
  assert.equal(child.nodeTransitions.length, 1);
  assert.equal(child.nodeTransitions[0].assertion.id, 'F9');
  // node_association does not establish branch identity
  assert.equal(child.branchIdentity.current, null);
  // Under default CoL Base the child shows no Pan label either (NCBI usage is not selected-source)
  const strict = makeResolver().resolve(NODE.panCrown);
  assert.equal(strict.primaryLabel.kind, 'generic');
});

test('branch identity follows only the selected source, with establishment tracking', () => {
  const alligatoridaeNode = 'ancestor_working_1_1_1_0_0_0'; // 4 alligatorids inside the crocodylian clade
  const deeper = {
    fixture_id: 'TEST-ALLIGATORIDAE',
    target_node_id: alligatoridaeNode,
    concept: { kind: 'provider_name_usage', provider: 'NCBI', source_release: NCBI_SOURCE.release, rank: 'family', name: 'Alligatoridae' },
    relationship_type: 'clade_correspondence',
    review_status: 'provisional'
  };
  const associations = [...fixtureAssertions, deeper];
  const ncbi = makeResolver({ associations }, { selectedClassificationSource: NCBI_SOURCE }).resolve(alligatoridaeNode);
  assert.deepEqual(ncbi.branchIdentity.lineage.map(e => [e.displayName, e.establishedAtNodeId, e.inherited]), [
    ['Crocodylia', NODE.crocodylia, true],
    ['Alligatoridae', alligatoridaeNode, false]
  ]);
  assert.equal(ncbi.branchIdentity.current.displayName, 'Alligatoridae');
  assert.equal(ncbi.branchIdentity.inherited.length, 1);
  assert.equal(ncbi.branchIdentity.establishedAtCurrentNode.length, 1);
  // Under default CoL Base the same NCBI identities establish nothing.
  const col = makeResolver({ associations }).resolve(alligatoridaeNode);
  assert.deepEqual(col.branchIdentity.lineage, []);
  assert.equal(col.branchIdentity.current, null);
  // Unresolved/rejected assertions never propagate even when selected-source.
  const cetacea = makeResolver().resolve(NODE.cetacea);
  assert.ok(!cetacea.branchIdentity.lineage.some(e => e.displayName === 'Artiodactyla'));
  const homininaeDescendant = makeResolver().resolve(NODE.panCrown);
  assert.ok(!homininaeDescendant.branchIdentity.lineage.some(e => e.displayName === 'Homininae'));
});

// --- Fallbacks, zero-length edges, determinism ---

test('T7: Canis labels provisionally under NCBI selection; zero-length edges yield no age or divergence', () => {
  const result = makeResolver({}, { selectedClassificationSource: NCBI_SOURCE }).resolve(NODE.canis);
  assert.equal(result.primaryLabel.text, 'Canis');
  assert.equal(result.primaryLabel.provisional, true);
  assert.deepEqual(result.divergence, { estimates: [], display: null, displayBasis: 'none' });
  assert.equal(result.taxonTemporal.length, 0);
});

test('T8: an unmapped meaningful node gets the deterministic generic descendant description', () => {
  const result = makeResolver().resolve(NODE.u3);
  assert.equal(result.primaryLabel.kind, 'generic');
  assert.equal(result.primaryLabel.text, 'Common ancestor of Acinonyx jubatus and 71 others');
  assert.deepEqual(result.associations, []);
});

test('T9: the unmapped root resolves to the neutral root fallback', () => {
  const result = makeResolver().resolve(NODE.root);
  assert.equal(result.primaryLabel.kind, 'root');
  assert.equal(result.primaryLabel.text, 'Root');
});

test('fallback chain order: selected-source taxon, then single divergence estimate, then generic', () => {
  const estimate = {
    sourceId: 'test_source', centralEstimate: 320.4, statisticType: 'mean',
    uncertaintyLower: 310, uncertaintyUpper: 330, uncertaintyType: '95% credible interval', unit: 'Ma'
  };
  const single = makeResolver({ divergenceEstimates: { [NODE.u3]: [estimate] } }).resolve(NODE.u3);
  assert.equal(single.primaryLabel.kind, 'age');
  assert.equal(single.primaryLabel.text, '320Ma');
  assert.equal(single.primaryLabel.estimateSourceId, 'test_source');
  assert.equal(single.divergence.displayBasis, 'single_estimate');
  assert.equal(single.divergence.estimates[0].uncertaintyType, '95% credible interval');
  // Multiple undesignated estimates are never silently selected.
  const other = { ...estimate, sourceId: 'other_source', centralEstimate: 300 };
  const ambiguous = makeResolver({ divergenceEstimates: { [NODE.u3]: [estimate, other] } }).resolve(NODE.u3);
  assert.equal(ambiguous.divergence.display, null);
  assert.equal(ambiguous.divergence.displayBasis, 'ambiguous_multiple');
  assert.equal(ambiguous.primaryLabel.kind, 'generic');
  assert.equal(ambiguous.divergence.estimates.length, 2);
  // An explicit preparation-designated preference is honored.
  const preferred = makeResolver({ divergenceEstimates: { [NODE.u3]: [estimate, { ...other, preferred: true }] } })
    .resolve(NODE.u3);
  assert.equal(preferred.divergence.displayBasis, 'preferred_designation');
  assert.equal(preferred.primaryLabel.text, '300Ma');
  // A selected-source taxon label outranks an age label; a non-selected one does not block it.
  const croc = makeResolver({ divergenceEstimates: { [NODE.crocodylia]: [estimate] } }).resolve(NODE.crocodylia);
  assert.equal(croc.primaryLabel.kind, 'age'); // F1 is NCBI; CoL Base selected
  const crocNcbi = makeResolver({ divergenceEstimates: { [NODE.crocodylia]: [estimate] } },
    { selectedClassificationSource: NCBI_SOURCE }).resolve(NODE.crocodylia);
  assert.equal(crocNcbi.primaryLabel.kind, 'taxon');
});

test('determinism: input order never changes the result, and tie-breaking is explicit', () => {
  const shuffled = [...fixtureAssertions].reverse();
  const a = makeResolver().resolve(NODE.anatidae);
  const b = makeResolver({ associations: shuffled }).resolve(NODE.anatidae);
  assert.deepEqual(a, b);
  // Two equal-status selected-source assertions at the same rank: stable id tie-break.
  const twin = (id, name) => ({
    fixture_id: id,
    target_node_id: NODE.u3,
    concept: { kind: 'provider_name_usage', provider: 'col_base', source_release: COL_RELEASE, rank: 'order', name },
    relationship_type: 'clade_correspondence',
    review_status: 'provisional'
  });
  const tie = makeResolver({ associations: [twin('TEST-Z', 'Name-Z'), twin('TEST-A', 'Name-A')] }).resolve(NODE.u3);
  assert.equal(tie.primaryLabel.text, 'Name-A');
  // Non-selected providers order deterministically in the associations list
  // (policy priority first, then lexicographic provider) but never become labels.
  const foreign = provider => ({
    fixture_id: `TEST-${provider}`,
    target_node_id: NODE.u3,
    concept: { kind: 'provider_name_usage', provider, source_release: 'r1', rank: 'order', name: `Name-${provider}` },
    relationship_type: 'clade_correspondence',
    review_status: 'provisional'
  });
  const base = { associations: [foreign('Zeta'), foreign('Alpha')] };
  const lexical = makeResolver(base).resolve(NODE.u3);
  assert.equal(lexical.primaryLabel.kind, 'generic');
  assert.equal(lexical.associations[0].concept.provider, 'Alpha');
  const prioritized = makeResolver(base, { providerPriority: ['Zeta'] }).resolve(NODE.u3);
  assert.equal(prioritized.primaryLabel.kind, 'generic');
  assert.equal(prioritized.associations[0].concept.provider, 'Zeta');
});

// --- Temporal matching ---

test('exact cross-provider concept-reference matches take precedence and are labeled as exact', () => {
  const taxonTemporal = [{
    subject: { provider: 'NCBI', source_release: NCBI_SOURCE.release, rank: 'order', name: 'Crocodylia' },
    interpretation: 'stem_origin',
    originalValue: 245, originalUnits: 'Ma', normalizedMa: 245,
    uncertainty: { lower: 237, upper: 252 }, uncertaintyType: 'range',
    source: { citation: 'Example study 2020 (synthetic test record)' },
    method: 'molecular clock'
  }];
  // CoL Base is selected, yet evidence about the NCBI concept still surfaces: independence.
  const result = makeResolver({ taxonTemporal }).resolve(NODE.crocodylia);
  assert.equal(result.selectedClassificationSource.key, 'col_base');
  assert.equal(result.taxonTemporal.length, 1);
  assert.equal(result.taxonTemporal[0].matchBasis, 'exact_concept_reference');
  assert.match(result.taxonTemporal[0].matchedConceptKey, /^NCBI::/);
  assert.equal(result.taxonTemporal[0].normalizedMa, 245);
  assert.equal(result.taxonTemporal[0].method, 'molecular clock');
  assert.deepEqual(result.ambiguousTaxonTemporal, []);
});

test('a weaker rank-and-name match attaches only when unique, with its basis reported explicitly', () => {
  const taxonTemporal = [
    {
      subject: { rank: 'order', name: 'Crocodylia' },
      interpretation: 'geological_temporal_range',
      originalValue: { temporalRangeStart: 'Jurassic', temporalRangeEnd: 'Holocene' },
      originalUnits: 'geological interval names',
      source: { provider: 'col_base', release: COL_RELEASE }
    },
    {
      subject: { rank: 'order', name: 'Crocodylia' },
      interpretation: 'stem_origin',
      originalValue: 245, originalUnits: 'Ma', normalizedMa: 245,
      uncertainty: { lower: 237, upper: 252 }, uncertaintyType: 'range',
      source: { citation: 'Example study 2020 (synthetic test record)' },
      method: 'molecular clock'
    }
  ];
  // Only one Crocodylia concept exists at the node (F1), so both match uniquely.
  const result = makeResolver({ taxonTemporal }).resolve(NODE.crocodylia);
  assert.equal(result.taxonTemporal.length, 2);
  const interpretations = result.taxonTemporal.map(t => t.interpretation).sort();
  assert.deepEqual(interpretations, ['geological_temporal_range', 'stem_origin']);
  for (const match of result.taxonTemporal) {
    assert.equal(match.matchBasis, 'rank_and_name');
    assert.ok(match.source);
  }
  const geological = result.taxonTemporal.find(t => t.interpretation === 'geological_temporal_range');
  assert.equal(geological.originalValue.temporalRangeStart, 'Jurassic');
  // Missing temporal evidence stays empty: nothing is invented.
  const none = makeResolver({ taxonTemporal }).resolve(NODE.anatidae);
  assert.deepEqual(none.taxonTemporal, []);
  assert.deepEqual(none.ambiguousTaxonTemporal, []);
});

test('duplicate rank-and-name across distinct concepts is never attached; it is preserved as ambiguous', () => {
  const taxonTemporal = [{
    subject: { rank: 'order', name: 'Artiodactyla' },
    interpretation: 'crown_origin',
    originalValue: 65, originalUnits: 'Ma', normalizedMa: 65,
    source: { citation: 'Example study 2021 (synthetic test record)' }
  }];
  // The artiodactyl node carries two distinct Artiodactyla concepts (F3 NCBI, F4 CoL Base).
  const result = makeResolver({ taxonTemporal }).resolve(NODE.artiodactyla);
  assert.deepEqual(result.taxonTemporal, []);
  assert.equal(result.ambiguousTaxonTemporal.length, 1);
  const ambiguous = result.ambiguousTaxonTemporal[0];
  assert.equal(ambiguous.reason, 'ambiguous_rank_and_name');
  assert.equal(ambiguous.candidateConceptKeys.length, 2);
  assert.ok(ambiguous.candidateConceptKeys.some(key => key.startsWith('NCBI::')));
  assert.ok(ambiguous.candidateConceptKeys.some(key => key.startsWith('col_base::')));
  // The original assertion is preserved intact for inspection.
  assert.equal(ambiguous.interpretation, 'crown_origin');
  assert.equal(ambiguous.originalValue, 65);
  assert.deepEqual(ambiguous.subject, { rank: 'order', name: 'Artiodactyla' });
  // A fully qualified subject disambiguates the same pair via the exact rule.
  const qualified = [{ ...taxonTemporal[0], subject: { provider: 'col_base', source_release: COL_RELEASE, rank: 'order', name: 'Artiodactyla' } }];
  const exact = makeResolver({ taxonTemporal: qualified }).resolve(NODE.artiodactyla);
  assert.equal(exact.taxonTemporal.length, 1);
  assert.equal(exact.taxonTemporal[0].matchBasis, 'exact_concept_reference');
  assert.match(exact.taxonTemporal[0].matchedConceptKey, /^col_base::/);
  assert.deepEqual(exact.ambiguousTaxonTemporal, []);
});

test('matched temporal evidence is distributed to the matching taxonomic path entry', () => {
  const taxonTemporal = [{
    subject: { provider: 'col_base', source_release: COL_RELEASE, rank: 'order', name: 'Cetacea' },
    interpretation: 'geological_temporal_range',
    originalValue: { temporalRangeStart: 'Eocene', temporalRangeEnd: 'Holocene' },
    originalUnits: 'geological interval names',
    source: { provider: 'col_base', release: COL_RELEASE }
  }];
  const result = makeResolver({ taxonTemporal }).resolve(NODE.cetacea);
  assert.equal(result.taxonomicPath.length, 1);
  assert.equal(result.taxonomicPath[0].temporalAssertions.length, 1);
  assert.equal(result.taxonomicPath[0].temporalAssertions[0].interpretation, 'geological_temporal_range');
});

test('summary references attach to the matching path concept and surface as the node summaryRef', () => {
  const summaryRefs = [{
    subject: { provider: 'col_base', source_release: COL_RELEASE, rank: 'order', name: 'Cetacea' },
    ref: { title: 'Cetacea', url: 'https://example.test/cetacea', language: 'en' }
  }];
  const result = makeResolver({ summaryRefs }).resolve(NODE.cetacea);
  assert.equal(result.taxonomicPath[0].summaryRef.title, 'Cetacea');
  assert.equal(result.taxonomicPath[0].summaryRef.matchBasis, 'exact_concept_reference');
  assert.equal(result.summaryRef.url, 'https://example.test/cetacea');
  const without = makeResolver().resolve(NODE.cetacea);
  assert.equal(without.summaryRef, null);
});

// --- Fixture-file integrity guards ---

test('fixture file self-declares as temporary test data and F1 remains unpromoted', () => {
  assert.equal(fixtureFile.status, 'temporary_label_test_fixtures_not_production_mappings');
  assert.equal(fixtureFile.hypothesis_id, 'phylo_working_314');
  assert.equal(byFixtureId('F1').review_status, 'provisional');
  const statuses = new Set(fixtureAssertions.map(a => a.review_status));
  assert.ok(!statuses.has('accepted'));
  assert.deepEqual(fixtureFile.unmapped_nodes.map(entry => entry.node_id), [
    NODE.panUnary, NODE.u3, NODE.root
  ]);
});

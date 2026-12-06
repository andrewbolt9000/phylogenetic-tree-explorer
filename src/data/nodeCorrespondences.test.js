import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { GraphBuilder } from '../graph/PhyloGraph.js';
import { AnnotationResolver } from '../annotation/annotationResolver.js';
import {
  loadInputs, buildNodeCorrespondences, validateNodeCorrespondences,
  toResolverAssociations, EXPECTED_TOTALS, DOCUMENTED_PRIOR_TOTALS
} from './nodeCorrespondences.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const inputs = loadInputs(root);
const schema = JSON.parse(readFileSync(join(root, 'data', 'schemas', 'node-correspondence-evidence.schema.json'), 'utf8'));
const dataset = buildNodeCorrespondences(inputs, { generatedAt: '2026-11-23T00:00:00Z' });
const onDisk = JSON.parse(readFileSync(join(root, 'data', 'working-314', 'node-correspondence-evidence.json'), 'utf8'));

const allCorrespondences = Object.values(dataset.nodes).flatMap(record => record.correspondences);
const findNode = id => dataset.nodes[id];

test('all computed correspondences are retained: corrected totals plus the documented 569 subset', () => {
  assert.equal(Object.keys(dataset.nodes).length, EXPECTED_TOTALS.exactNodes);
  assert.equal(allCorrespondences.length, EXPECTED_TOTALS.exact);
  assert.equal(allCorrespondences.length + dataset.non_exact_findings.length, EXPECTED_TOTALS.groups);
  const withoutRdb = allCorrespondences.filter(item => item.provider !== DOCUMENTED_PRIOR_TOTALS.excludedProvider);
  assert.equal(withoutRdb.length, DOCUMENTED_PRIOR_TOTALS.exact);
});

test('evidence stays candidate-only: no decisions exist and nothing is promoted', () => {
  assert.deepEqual(dataset.review_decisions, []);
  assert.ok(allCorrespondences.every(item => item.review_status === 'candidate'));
  assert.equal(dataset.documented_review_candidates.length, 13);
  assert.ok(dataset.documented_review_candidates.every(item => item.decision === null));
  // Fixture recommendations are referenced, never copied as statuses.
  assert.ok(!JSON.stringify(allCorrespondences).includes('"review_status":"provisional"'));
});

test('deterministic diagnostics capture the known ambiguity categories', () => {
  // Indistinguishable co-occurring groups: Anatidae + Anseriformes on one node.
  const anatidae = findNode('ancestor_working_1_1_1_0_1_1_0_0_1_0_1');
  assert.ok(anatidae.distinct_group_count >= 2);
  const groupNames = new Set(anatidae.correspondences.map(item => item.name));
  assert.ok(groupNames.has('Anatidae') && groupNames.has('Anseriformes'));
  assert.ok(anatidae.correspondences.every(item =>
    item.diagnostics.includes('indistinguishable_from_cooccurring_groups')
    && item.diagnostic_tier === 'needs_human_review'));

  // Conflicting circumscription: NCBI Artiodactyla exact while CoL's is non-exact.
  const artiodactyla = findNode('ancestor_working_1_0_0_1_1_0_0_1_1_1');
  const ncbiArt = artiodactyla.correspondences.find(item => item.provider === 'NCBI' && item.name === 'Artiodactyla');
  assert.ok(ncbiArt.diagnostics.includes('conflicting_circumscription_elsewhere'));
  assert.equal(ncbiArt.diagnostic_tier, 'needs_human_review');

  // Zero-length parent edge and unary parent: the Canis genus node.
  const canis = findNode('ancestor_working_1_0_0_1_1_0_0_1_1_0_1_0_1_0_0_1_0_0_1_0_0_0_0_1_1');
  assert.ok(canis.zero_length_parent_edge);
  const canisCorr = canis.correspondences.find(item => item.provider === 'NCBI');
  assert.ok(canisCorr.diagnostics.includes('zero_length_parent_edge'));
  assert.ok(canisCorr.diagnostics.includes('unary_parent_edge'));
  assert.ok(canisCorr.diagnostics.includes('multi_provider_agreement'));

  // Multi-provider corroboration on an unambiguous node: Crocodylia.
  const croc = findNode('ancestor_working_1_1_1_0_0');
  const crocNcbi = croc.correspondences.find(item => item.provider === 'NCBI');
  assert.ok(crocNcbi.independent_provider_families.length >= 2);
  assert.equal(crocNcbi.diagnostic_tier, 'corroborated_candidate');
});

test('competing and paraphyletic circumscriptions are retained as inspectable non-exact findings', () => {
  const reptilia = dataset.non_exact_findings.find(item => item.provider === 'col_base' && item.name === 'Reptilia');
  assert.equal(reptilia.extra_terminal_count, 72);
  assert.equal(reptilia.mrca_node_id, 'ancestor_working_1_1');
  const colArt = dataset.non_exact_findings.find(item => item.provider === 'col_base' && item.name === 'Artiodactyla');
  assert.equal(colArt.extra_terminal_count, 14);
  // Provider record gaps are measured, not conflated with disagreement:
  // CoL Rodentia's extras include the 7 rodents without CoL records.
  const rodentia = dataset.non_exact_findings.find(item => item.provider === 'col_base' && item.name === 'Rodentia');
  assert.equal(rodentia.extras_with_unresolved_or_missing_provider_record, 7);
});

test('validator passes for built and on-disk datasets, and catches tampering', () => {
  assert.deepEqual(validateNodeCorrespondences(dataset, inputs, schema).errors, []);
  assert.deepEqual(validateNodeCorrespondences(onDisk, inputs, schema).errors, []);

  const copy = () => JSON.parse(JSON.stringify(dataset));

  const promoted = copy();
  Object.values(promoted.nodes)[0].correspondences[0].review_status = 'accepted';
  assert.ok(validateNodeCorrespondences(promoted, inputs).errors
    .some(e => /lacks a traceable review decision|schema/.test(e)));

  const dropped = copy();
  dropped.non_exact_findings = dropped.non_exact_findings.filter(item => item.name !== 'Artiodactyla');
  assert.ok(validateNodeCorrespondences(dropped, inputs).errors
    .some(e => /missing non-exact finding|group accounting|regeneration/.test(e)));

  const edited = copy();
  const first = Object.values(edited.nodes)[0].correspondences[0];
  first.member_taxon_ids = first.member_taxon_ids.slice(1);
  assert.ok(validateNodeCorrespondences(edited, inputs).errors
    .some(e => /member count mismatch|regeneration/.test(e)));

  const renamed = copy();
  const [oldId] = Object.keys(renamed.nodes);
  renamed.nodes.ancestor_working_bogus = renamed.nodes[oldId];
  delete renamed.nodes[oldId];
  assert.ok(validateNodeCorrespondences(renamed, inputs).errors.some(e => /unknown node/.test(e)));

  const tamperedInputs = { ...inputs, mappings: JSON.parse(JSON.stringify(inputs.mappings)) };
  tamperedInputs.mappings.mappings[0].status = 'accepted';
  assert.ok(validateNodeCorrespondences(copy(), tamperedInputs).errors.some(e => /status changed/.test(e)));
});

test('resolver integration: no associations without decisions; a recorded decision flows through unchanged', () => {
  // Current dataset: no maintainer decisions => no resolver associations.
  assert.deepEqual(toResolverAssociations(dataset), []);

  // Synthetic, clearly test-only decision (never written to the dataset file):
  const decided = JSON.parse(JSON.stringify(dataset));
  decided.review_decisions = [{
    decision_id: 'TEST-DECISION-1',
    node_id: 'ancestor_working_1_1_1_0_0',
    provider: 'NCBI',
    release: dataset.source_releases.NCBI,
    rank: 'order',
    name: 'Crocodylia',
    evidence_id: 'corr:NCBI:order:Crocodylia',
    relationship_type: 'clade_correspondence',
    review_status: 'provisional',
    reviewer: 'synthetic-test-reviewer',
    decided_at: '2026-11-23T00:00:00Z',
    rationale: 'Synthetic test decision; not a maintainer review.'
  }];
  const associations = toResolverAssociations(decided);
  assert.equal(associations.length, 1);

  const hypothesis = inputs.hypothesis;
  const builder = new GraphBuilder(hypothesis.hypothesisId, hypothesis.rootNodeId);
  for (const node of hypothesis.nodes) builder.addNode(node);
  const graph = builder.build({});
  const resolver = new AnnotationResolver({ graph, associations },
    { selectedClassificationSource: { key: 'NCBI', release: dataset.source_releases.NCBI } });
  const result = resolver.resolve('ancestor_working_1_1_1_0_0');
  assert.equal(result.primaryLabel.text, 'Crocodylia');
  assert.equal(result.primaryLabel.provisional, true);
  // Under the default pinned CoL Base selection, the NCBI-decided identity is
  // not substituted as the selected interpretation.
  const colResolver = new AnnotationResolver({ graph, associations });
  assert.notEqual(colResolver.resolve('ancestor_working_1_1_1_0_0').primaryLabel.kind, 'taxon');
});

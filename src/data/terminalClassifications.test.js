import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { GraphBuilder } from '../graph/PhyloGraph.js';
import { AnnotationResolver } from '../annotation/annotationResolver.js';
import {
  loadInputs, buildTerminalClassifications, toResolverTerminalClassifications,
  validateTerminalClassifications, KNOWN_COL_UNRESOLVED_NAMES
} from './terminalClassifications.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const inputs = loadInputs(root);
const schema = JSON.parse(readFileSync(join(root, 'data', 'schemas', 'terminal-classifications.schema.json'), 'utf8'));
const dataset = buildTerminalClassifications(inputs, { generatedAt: '2026-11-23T00:00:00Z' });
const onDisk = JSON.parse(readFileSync(join(root, 'data', 'working-314', 'terminal-classifications.json'), 'utf8'));

const stateCounts = sourceKey => {
  const counts = {};
  for (const terminal of Object.values(dataset.terminals)) {
    const state = terminal.sources[sourceKey].state;
    counts[state] = (counts[state] || 0) + 1;
  }
  return counts;
};

test('builder produces one record per roster terminal with audited per-source coverage', () => {
  assert.equal(Object.keys(dataset.terminals).length, 314);
  assert.deepEqual(stateCounts('col_base'), { complete: 304, partial: 1, unresolved_name_match: 9 });
  assert.deepEqual(stateCounts('col_extended'), { complete: 304, partial: 1, unresolved_name_match: 9 });
  assert.deepEqual(stateCounts('NCBI'), { complete: 314 });
  assert.deepEqual(stateCounts('MDD'), { complete: 149, source_assertion_unavailable: 165 });
  assert.deepEqual(stateCounts('AviList'), { complete: 72, source_assertion_unavailable: 242 });
  assert.deepEqual(stateCounts('Reptile Database'), { complete: 51, source_assertion_unavailable: 263 });
  assert.deepEqual(stateCounts('ASW'), { complete: 42, source_assertion_unavailable: 272 });
});

test('the nine known CoL Base cases are represented as unresolved with their source evidence', () => {
  const unresolved = Object.values(dataset.terminals)
    .filter(t => t.sources.col_base.state === 'unresolved_name_match');
  assert.deepEqual(unresolved.map(t => t.scientific_name).sort(), [...KNOWN_COL_UNRESOLVED_NAMES]);
  for (const terminal of unresolved) {
    const entry = terminal.sources.col_base;
    assert.deepEqual(entry.path, []);
    assert.equal(entry.unresolved_evidence.match_type, 'unmatched');
    assert.equal(entry.unresolved_evidence.match_count, 0);
    assert.equal(entry.unresolved_evidence.review, 'unmatched');
    assert.match(entry.unresolved_evidence.note, /Do not substitute subspecies/);
    // NCBI stays independently available on the same record, unmerged.
    assert.equal(terminal.sources.NCBI.state, 'complete');
  }
});

test('CoL paths include the record\'s own species level and the single genuine partial keeps its gap', () => {
  const platypus = dataset.terminals.tax_working_1.sources.col_base;
  assert.equal(platypus.state, 'complete');
  assert.deepEqual(platypus.path.at(-1), { rank: 'species', name: 'Ornithorhynchus anatinus' });
  assert.ok(platypus.source_record_ids.accepted_record_ids.length > 0);
  const partial = Object.values(dataset.terminals).find(t => t.sources.col_base.state === 'partial');
  assert.equal(partial.scientific_name, 'Sphenodon punctatus');
  assert.deepEqual(partial.sources.col_base.missing_ranks, ['order']);
  // The missing order is NOT filled from Reptile Database (which has order Rhynchocephalia or similar).
  assert.ok(!partial.sources.col_base.path.some(entry => entry.rank === 'order'));
  assert.equal(partial.sources['Reptile Database'].state, 'complete');
});

test('validator passes for the built dataset and the on-disk dataset matches the build inputs', () => {
  assert.deepEqual(validateTerminalClassifications(dataset, inputs, schema).errors, []);
  assert.deepEqual(validateTerminalClassifications(onDisk, inputs, schema).errors, []);
});

test('validator catches tampering: counts, foreign ids, merged paths, ordering, state and status changes', () => {
  const copy = () => JSON.parse(JSON.stringify(dataset));

  const removed = copy();
  delete removed.terminals.tax_working_1;
  assert.ok(validateTerminalClassifications(removed, inputs).errors.some(e => /expected 314|missing terminal/.test(e)));

  const foreign = copy();
  foreign.terminals.tax_working_9999 = foreign.terminals.tax_working_2;
  assert.ok(validateTerminalClassifications(foreign, inputs).errors.some(e => /unexpected terminal/.test(e)));

  // Cross-provider merge: inject the NCBI genus into the CoL path of the partial record.
  const merged = copy();
  const sphenodon = Object.values(merged.terminals).find(t => t.scientific_name === 'Sphenodon punctatus');
  sphenodon.sources.col_base.path.push({ rank: 'order', name: 'FromAnotherProvider' });
  assert.ok(validateTerminalClassifications(merged, inputs).errors
    .some(e => /differs from regeneration|ordering invalid/.test(e)));

  const reordered = copy();
  reordered.terminals.tax_working_1.sources.col_base.path.reverse();
  assert.ok(validateTerminalClassifications(reordered, inputs).errors.some(e => /ordering invalid|differs from regeneration/.test(e)));

  const badState = copy();
  badState.terminals.tax_working_1.sources.col_base.missing_ranks = ['family'];
  assert.ok(validateTerminalClassifications(badState, inputs).errors.some(e => /'complete' inconsistent/.test(e)));

  const noEvidence = copy();
  const mus = Object.values(noEvidence.terminals).find(t => t.scientific_name === 'Mus musculus');
  mus.sources.col_base.unresolved_evidence = null;
  assert.ok(validateTerminalClassifications(noEvidence, inputs).errors.some(e => /requires unresolved_evidence/.test(e)));

  const badRelease = copy();
  badRelease.source_releases.col_base = 'COL-latest';
  assert.ok(validateTerminalClassifications(badRelease, inputs).errors.some(e => /release mismatch/.test(e)));

  // Tampered mapping statuses are detected (on a copied input; the file is untouched).
  const tamperedInputs = { ...inputs, mappings: JSON.parse(JSON.stringify(inputs.mappings)) };
  tamperedInputs.mappings.mappings[0].status = 'accepted';
  assert.ok(validateTerminalClassifications(copy(), tamperedInputs).errors.some(e => /status changed/.test(e)));
});

// --- Resolver integration ---

const hypothesis = JSON.parse(readFileSync(join(root, 'data', 'working-314', 'hypothesis.json'), 'utf8'));
const taxonomyMap = {};
for (const taxon of inputs.taxonomy) taxonomyMap[taxon.id] = taxon;
const builder = new GraphBuilder(hypothesis.hypothesisId, hypothesis.rootNodeId);
for (const node of hypothesis.nodes) builder.addNode(node);
const graph = builder.build(taxonomyMap);
const terminalClassifications = toResolverTerminalClassifications(onDisk);
const NCBI_SOURCE = { key: 'NCBI', release: 'taxdump snapshot 2026-11-20' };

function resolve(taxonId, policy = {}) {
  return new AnnotationResolver({ graph, taxonomy: taxonomyMap, associations: [], terminalClassifications }, policy)
    .resolve(taxonId);
}

test('resolver: complete CoL Base path flows through unchanged for a terminal', () => {
  const result = resolve('tax_working_1');
  assert.equal(result.selectedClassificationSource.key, 'col_base');
  assert.equal(result.taxonomicPath.at(-1).rank, 'species');
  assert.equal(result.taxonomicPath.at(-1).displayName, 'Ornithorhynchus anatinus');
  assert.ok(result.taxonomicPath.every(entry => entry.sourceKey === 'col_base'));
  const ranks = result.taxonomicPath.map(entry => entry.rank);
  assert.ok(ranks.indexOf('class') < ranks.indexOf('order') && ranks.indexOf('order') < ranks.indexOf('family'));
});

test('resolver: partial CoL Base path keeps its gap without borrowing from another provider', () => {
  const sphenodonId = Object.values(onDisk.terminals).find(t => t.scientific_name === 'Sphenodon punctatus').taxon_id;
  const result = resolve(sphenodonId);
  assert.ok(result.taxonomicPath.length > 0);
  assert.ok(!result.taxonomicPath.some(entry => entry.rank === 'order'));
  // The same terminal under Reptile Database selection does have an order.
  const rdb = resolve(sphenodonId, { selectedClassificationSource: { key: 'Reptile Database', release: '2026-10-01 per candidate source audit where available' } });
  assert.ok(rdb.taxonomicPath.some(entry => entry.rank === 'order'));
});

test('resolver: a CoL Base unresolved terminal yields an empty selected path, never a substitute', () => {
  const musId = Object.values(onDisk.terminals).find(t => t.scientific_name === 'Mus musculus').taxon_id;
  const result = resolve(musId);
  assert.deepEqual(result.taxonomicPath, []);
  assert.equal(result.primaryLabel.kind, 'terminal'); // name display is unaffected
  // Explicitly selecting NCBI provides its own, independent path.
  const ncbi = resolve(musId, { selectedClassificationSource: NCBI_SOURCE });
  assert.ok(ncbi.taxonomicPath.length >= 4);
  assert.ok(ncbi.taxonomicPath.every(entry => entry.sourceKey === 'NCBI'));
});

test('resolver: multiple provider classifications stay distinct per selection', () => {
  const col = resolve('tax_working_1').taxonomicPath;
  const ncbi = resolve('tax_working_1', { selectedClassificationSource: NCBI_SOURCE }).taxonomicPath;
  assert.ok(col.length > 0 && ncbi.length > 0);
  assert.notDeepEqual(col.map(e => [e.rank, e.name]), ncbi.map(e => [e.rank, e.name]));
  assert.ok(col.every(e => e.sourceKey === 'col_base'));
  assert.ok(ncbi.every(e => e.sourceKey === 'NCBI'));
});

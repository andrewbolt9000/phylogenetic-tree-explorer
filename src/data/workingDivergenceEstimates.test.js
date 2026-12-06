import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { GraphBuilder } from '../graph/PhyloGraph.js';
import { AnnotationResolver } from '../annotation/annotationResolver.js';
import {
  loadInputs, buildWorkingDivergenceEstimates, validateWorkingDivergenceEstimates,
  toResolverDivergenceEstimates, HYPOTHESIS_ID
} from './workingDivergenceEstimates.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const inputs = loadInputs(root);
const dataset = buildWorkingDivergenceEstimates(inputs, { generatedAt: '2026-11-23T00:00:00Z' });
const onDisk = JSON.parse(readFileSync(join(root, 'data', 'working-314', 'divergence-estimates.json'), 'utf8'));
const byNode = dataset.divergenceEstimates[HYPOTHESIS_ID];
const all = Object.values(byNode).flat();

const ROOT = 'ancestor_working_root';
const HUMAN_CHIMP_NODE = 'ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0_1';

test('seven defensible nodes with all retained estimates preserved; one traceable preferred per node', () => {
  assert.equal(Object.keys(byNode).length, 7);
  assert.equal(all.length, 219); // 7 x 3 synthesis + 198 study records
  for (const [nodeId, estimates] of Object.entries(byNode)) {
    const synthesis = estimates.filter(e => e.interpretation === 'synthesized_node_divergence_age');
    const studies = estimates.filter(e => e.interpretation === 'published_study_estimate_via_timetree_pair_matching');
    assert.equal(synthesis.length, 3, nodeId);
    assert.equal(synthesis.length + studies.length, estimates.length, nodeId);
    const preferred = estimates.filter(e => e.preferred === true);
    assert.equal(preferred.length, 1, nodeId);
    assert.match(preferred[0].statisticDetail, /adjusted age/);
    assert.match(preferred[0].preferredRationale, /ABOUT\.md/);
  }
});

test('temporal semantics: distinct TimeTree fields stay separate and bounds stay where the source put them', () => {
  const rootEstimates = byNode[ROOT];
  const adjusted = rootEstimates.find(e => e.sourceId === 'salamander-platypus:pairwise:adjusted_age');
  const precomputed = rootEstimates.find(e => e.sourceId === 'salamander-platypus:pairwise:precomputed_age');
  const median = rootEstimates.find(e => e.sourceId === 'salamander-platypus:pairwise:sum_median_time');
  assert.equal(adjusted.centralEstimate, 352.08192);
  assert.equal(precomputed.centralEstimate, 352.08191893590595);
  assert.equal(median.centralEstimate, 351.89);
  // CI bounds only on the precomputed record (their association is unresolved).
  assert.equal(adjusted.uncertaintyLower, null);
  assert.equal(median.uncertaintyLower, null);
  assert.ok(precomputed.uncertaintyLower > 349 && precomputed.uncertaintyUpper < 355);
  assert.match(precomputed.uncertaintyType, /precomputed_ci/);
  // Provenance retained on every record.
  for (const estimate of all) {
    assert.ok(estimate.responseSha256, estimate.sourceId);
    assert.ok(estimate.queryUrl, estimate.sourceId);
    assert.equal(estimate.sourceDatasetRef.includes('estimate_inventory.jsonl'), true);
    assert.equal(estimate.unit, 'Ma');
  }
});

test('correspondence grades: recomputed MRCA for six pairs, partial for the omitted-Homo node and all studies', () => {
  for (const [nodeId, estimates] of Object.entries(byNode)) {
    for (const estimate of estimates) {
      const isStudy = estimate.interpretation.startsWith('published_study');
      const expected = isStudy ? 'partial'
        : nodeId === HUMAN_CHIMP_NODE ? 'partial' : 'exact_sampled_node';
      assert.equal(estimate.correspondence.grade, expected, estimate.sourceId);
    }
    const synthesis = estimates.find(e => !e.interpretation.startsWith('published_study'));
    if (nodeId === HUMAN_CHIMP_NODE) {
      assert.match(synthesis.correspondence.basis, /Homo sapiens.*unsampled|unsampled.*Homo/);
    } else {
      assert.ok(synthesis.correspondence.checks.includes('mrca_of_query_taxa_recomputed_and_equal_to_node'));
    }
    assert.match(synthesis.correspondence.limitations, /Crown\/stem interpretation/);
  }
});

test('rejected transfers stay out: no Aves, crown-context, or branch-length-derived records', () => {
  assert.ok(all.every(e => !e.sourceId.includes('aves')));
  assert.ok(all.every(e => !e.sourceId.includes('crown')));
  const interpretations = new Set(all.map(e => e.interpretation));
  assert.deepEqual([...interpretations].sort(), [
    'published_study_estimate_via_timetree_pair_matching',
    'synthesized_node_divergence_age'
  ]);
  const excluded = dataset.metadata.excluded_evidence.map(e => e.source);
  assert.ok(excluded.some(s => /branch lengths/.test(s)));
  assert.ok(excluded.some(s => /Aves 1\.3/.test(s)));
});

test('validator passes for built and on-disk datasets and catches tampering', () => {
  assert.deepEqual(validateWorkingDivergenceEstimates(dataset, inputs).errors, []);
  assert.deepEqual(validateWorkingDivergenceEstimates(onDisk, inputs).errors, []);
  const copy = () => JSON.parse(JSON.stringify(dataset));

  const doublePreferred = copy();
  doublePreferred.divergenceEstimates[HYPOTHESIS_ID][ROOT][1].preferred = true;
  assert.ok(validateWorkingDivergenceEstimates(doublePreferred, inputs).errors
    .some(e => /exactly one preferred/.test(e)));

  const movedBounds = copy();
  const adjusted = movedBounds.divergenceEstimates[HYPOTHESIS_ID][ROOT]
    .find(e => e.sourceId.endsWith('adjusted_age'));
  adjusted.uncertaintyLower = 300; adjusted.uncertaintyUpper = 400;
  assert.ok(validateWorkingDivergenceEstimates(movedBounds, inputs).errors
    .some(e => /source did not bound|regeneration/.test(e)));

  const tamperedValue = copy();
  tamperedValue.divergenceEstimates[HYPOTHESIS_ID][ROOT][0].centralEstimate = 123;
  assert.ok(validateWorkingDivergenceEstimates(tamperedValue, inputs).errors
    .some(e => /regeneration/.test(e)));

  const badNode = copy();
  badNode.divergenceEstimates[HYPOTHESIS_ID].ancestor_working_bogus =
    badNode.divergenceEstimates[HYPOTHESIS_ID][ROOT];
  assert.ok(validateWorkingDivergenceEstimates(badNode, inputs).errors.some(e => /unknown node/.test(e)));

  const tamperedInputs = { ...inputs, mappings: JSON.parse(JSON.stringify(inputs.mappings)) };
  tamperedInputs.mappings.mappings[0].status = 'accepted';
  assert.ok(validateWorkingDivergenceEstimates(copy(), tamperedInputs).errors
    .some(e => /status changed/.test(e)));
});

test('resolver compatibility: preferred designation displays; stripping it never silently selects', () => {
  const builder = new GraphBuilder(inputs.hypothesis.hypothesisId, inputs.hypothesis.rootNodeId);
  for (const node of inputs.hypothesis.nodes) builder.addNode(node);
  const graph = builder.build({});
  const divergenceEstimates = toResolverDivergenceEstimates(onDisk);
  const resolver = new AnnotationResolver({ graph, associations: [], divergenceEstimates });
  const result = resolver.resolve(ROOT);
  assert.equal(result.divergence.displayBasis, 'preferred_designation');
  assert.equal(result.divergence.display.centralEstimate, 352.08192);
  assert.equal(result.divergence.estimates.length, 41); // all records preserved for inspection
  assert.equal(result.primaryLabel.kind, 'age');
  assert.equal(result.primaryLabel.text, '352Ma');
  // Without the preferred designation, multiple estimates are never silently selected.
  const stripped = JSON.parse(JSON.stringify(divergenceEstimates));
  for (const estimates of Object.values(stripped)) for (const e of estimates) delete e.preferred;
  const strictResolver = new AnnotationResolver({ graph, associations: [], divergenceEstimates: stripped });
  const strict = strictResolver.resolve(ROOT);
  assert.equal(strict.divergence.display, null);
  assert.equal(strict.divergence.displayBasis, 'ambiguous_multiple');
  assert.equal(strict.primaryLabel.kind, 'root');
});

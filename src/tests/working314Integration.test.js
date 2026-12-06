import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fsReadyPromise, TaxonomyLoader } from '../data/taxonomyLoader.js';
import { fsReadyPromise as hypothesisFsReady, HypothesisLoader } from '../data/hypothesisLoader.js';
import { GraphBuilder } from '../graph/PhyloGraph.js';

await Promise.all([fsReadyPromise, hypothesisFsReady]);

const root = process.cwd();
const dataDir = path.join(root, 'data/working-314');

test('working-314 package loads through current taxonomy and hypothesis loaders', () => {
  const taxonomy = new TaxonomyLoader('data/schemas/taxonomy.schema.json')
    .load(path.join(dataDir, 'taxonomy.json'));
  const hypothesis = new HypothesisLoader('data/schemas/hypothesis.schema.json')
    .load(path.join(dataDir, 'hypothesis.json'), taxonomy.taxa);
  const builder = new GraphBuilder(hypothesis.hypothesisId, hypothesis.rootNodeId);
  for (const node of hypothesis.nodes) builder.addNode(node);
  const graph = builder.build(taxonomy.taxa);
  assert.equal(Object.keys(taxonomy.taxa).length, 314);
  assert.equal(graph.getTerminals().length, 314);
  assert.equal(graph.validate().isValid, true);
});

test('working-314 has per-candidate detail and classification records', () => {
  const index = JSON.parse(readFileSync(path.join(dataDir, 'taxon-index.json'), 'utf8'));
  assert.equal(Object.keys(index).length, 314);
  for (const candidateId of Object.keys(index)) {
    assert.ok(existsSync(path.join(dataDir, 'taxon-details', `${candidateId}.json`)));
    assert.ok(existsSync(path.join(dataDir, 'classifications', `${candidateId}.json`)));
  }
});

test('working-314 membership and validation metadata report 314 terminals', () => {
  const validation = JSON.parse(readFileSync(path.join(dataDir, 'validation.json'), 'utf8'));
  assert.equal(validation.selected_terminals, 314);
  assert.equal(validation.root_to_tip_paths_verified, 314);
  assert.equal(validation.unselected_tree_terminals_remaining, 0);
  const groups = readFileSync(path.join(dataDir, 'group_summary.csv'), 'utf8');
  assert.match(groups, /Mammal,149,149,0,0/);
  assert.match(groups, /Bird,72,72,0,0/);
  assert.match(groups, /Reptile,51,51,0,0/);
  assert.match(groups, /Amphibian,42,42,0,0/);
});

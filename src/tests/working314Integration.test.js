import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fsReadyPromise, TaxonomyLoader } from '../data/taxonomyLoader.js';
import { fsReadyPromise as hypothesisFsReady, HypothesisLoader } from '../data/hypothesisLoader.js';
import { GraphBuilder } from '../graph/PhyloGraph.js';
import { SchemaValidator } from '../data/schemaValidator.js';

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

test('release decision is separate from unchanged source-rights evidence', () => {
  const readJson = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
  const decision = readJson('data/release-decisions/working-314.json');
  const schema = readJson('data/schemas/working-314-release-decision.schema.json');
  const validator = new SchemaValidator(schema);
  assert.doesNotThrow(() => validator.validate(decision));

  const invalid = structuredClone(decision);
  invalid.sourceRights.status = 'verified';
  assert.throws(() => validator.validate(invalid), /sourceRights.status/);
  delete invalid.projectDecision.authority;
  assert.throws(() => validator.validate(invalid), /authority/);

  const metadata = readJson('data/working-314/metadata.json');
  const snapshot = readJson(decision.sourceRights.evidence);
  assert.equal(metadata.status, 'local_working_dataset_not_for_redistribution');
  assert.equal(metadata.source_tree_release, 'unverified');
  assert.equal(metadata.source_tree_units, 'unverified');
  assert.match(metadata.tree_rooting, /not independently verified/);
  assert.equal(snapshot.source.rights_status, decision.sourceRights.status);
  assert.equal(snapshot.source.sha256, metadata.inputs.tree.sha256);
});

test('release decision fingerprint covers the indexed runtime data only', () => {
  const decision = JSON.parse(readFileSync(
    path.join(root, 'data/release-decisions/working-314.json'), 'utf8'
  ));
  const inventory = decision.runtimeData;
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const indexBytes = readFileSync(path.join(root, inventory.candidateIndex));
  assert.equal(sha256(indexBytes), inventory.candidateIndexSha256);
  const candidateIds = Object.keys(JSON.parse(indexBytes));
  assert.equal(candidateIds.length, inventory.candidateCount);
  assert.ok(candidateIds.every(id => /^[0-9]+$/.test(id)));
  const files = [
    ...inventory.files,
    ...candidateIds.flatMap(id =>
      inventory.candidateFileTemplates.map(template =>
        template.replace('{candidateId}', id)
      )
    ),
  ].sort();
  assert.equal(files.length, inventory.fileCount);
  assert.equal(new Set(files).size, files.length);
  const fingerprint = createHash('sha256');
  for (const file of files) {
    assert.match(file, /^data\/(?:working-314|full-tree)\/[a-zA-Z0-9_./-]+\.json$/);
    assert.ok(!file.split('/').includes('..'));
    fingerprint.update(`${sha256(readFileSync(path.join(root, file)))}  ${file}\n`);
  }
  assert.equal(fingerprint.digest('hex'), inventory.fingerprintSha256);
  for (const file of [...decision.supportingRuntimeFiles, ...decision.provenanceEvidence]) {
    assert.ok(existsSync(path.join(root, file)), `${file} is missing`);
  }
});

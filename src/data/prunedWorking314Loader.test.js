import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { HypothesisLoader } from './hypothesisLoader.js';
import { fsReadyPromise } from './hypothesisLoader.js';


const root = process.cwd();
const schema = join(root, 'data/schemas/hypothesis.schema.json');


test('HypothesisLoader validates original and pruned Working314 through the same schema', async () => {
  await fsReadyPromise;
  const loader = new HypothesisLoader(schema);
  const original = loader.load(join(root, 'data/working-314/hypothesis.json'), {});
  const pruned = loader.load(
    join(root, 'data/working-314-pruned-v1/hypothesis.json'),
    {},
  );
  assert.equal(original.nodes.filter(node => node.type === 'terminal').length, 314);
  assert.equal(pruned.nodes.filter(node => node.type === 'terminal').length, 314);
  assert.equal(pruned.hypothesisId, 'phylo_working_314_pruned');
});


test('Hypothesis core schema rejects arbitrary unknown node properties', async () => {
  await fsReadyPromise;
  const loader = new HypothesisLoader(schema);
  const hypothesis = JSON.parse(
    readFileSync(join(root, 'data/working-314-pruned-v1/hypothesis.json'), 'utf8'),
  );
  hypothesis.nodes = [{
    id: 'tax_test',
    type: 'terminal',
    parentId: hypothesis.rootNodeId,
    children: [],
    arbitraryPruningMetadata: true,
  }, {
    id: hypothesis.rootNodeId,
    type: 'internal',
    parentId: null,
    children: ['tax_test'],
  }];
  const tempPath = join(root, '.tmp-pruned-invalid-hypothesis.json');
  try {
    writeFileSync(tempPath, JSON.stringify(hypothesis));
    assert.throws(
      () => loader.load(tempPath, {}),
      /unexpected|additional|properties/i,
    );
  } finally {
    unlinkSync(tempPath);
  }
});


test('original and pruned Working314 share identical eligible terminal image mappings', () => {
  const original = JSON.parse(
    readFileSync(join(root, 'data/working-314/silhouette-mapping.json'), 'utf8'),
  );
  const pruned = JSON.parse(
    readFileSync(
      join(root, 'data/working-314-pruned-v1/silhouette-mapping.json'),
      'utf8',
    ),
  );
  assert.deepEqual(pruned.mappings, original.mappings);
  assert.equal(Object.keys(original.mappings).length, 53);

  const inventory = JSON.parse(
    readFileSync(
      join(root, 'data/working-314-pruned-v1/phylopic_inventory.json'),
      'utf8',
    ),
  );
  const uuidToFile = new Map();
  for (const species of inventory.species || []) {
    for (const image of species.images || []) {
      if (image.image_uuid && image.local_file) {
        uuidToFile.set(image.image_uuid, image.local_file);
      }
    }
  }
  for (const [terminalId, mapping] of Object.entries(pruned.mappings)) {
    assert.match(terminalId, /^tax_working_/);
    const localFile = uuidToFile.get(mapping.imageUuid);
    assert.ok(localFile, `missing inventory resolution for ${terminalId}`);
    assert.equal(existsSync(join(root, localFile)), true, `missing asset ${localFile}`);
  }

  const originalHypothesis = JSON.parse(
    readFileSync(join(root, 'data/working-314/hypothesis.json'), 'utf8'),
  );
  const prunedHypothesis = JSON.parse(
    readFileSync(join(root, 'data/working-314-pruned-v1/hypothesis.json'), 'utf8'),
  );
  const originalTerminals = new Map(
    originalHypothesis.nodes
      .filter(node => node.type === 'terminal')
      .map(node => [node.id, node.taxonId]),
  );
  const prunedTerminals = new Map(
    prunedHypothesis.nodes
      .filter(node => node.type === 'terminal')
      .map(node => [node.id, node.taxonId]),
  );
  assert.deepEqual(
    Object.fromEntries(prunedTerminals),
    Object.fromEntries(originalTerminals),
  );
});

test('pruned lineage sidecar associates all 1748 suppressed nodes and collapsed segments', () => {
  const lineage = JSON.parse(
    readFileSync(
      join(root, 'data/working-314-pruned-v1/lineage-metadata.json'),
      'utf8',
    ),
  );
  assert.equal(lineage.suppressedNodeCount, 1748);
  assert.equal(lineage.suppressedNodeIds.length, 1748);
  assert.equal(lineage.lineage.length, 1748);
  assert.equal(new Set(lineage.suppressedNodeIds).size, 1748);
  assert.equal(lineage.branchLengthPolicy.sumApplied, false);
  for (const record of lineage.lineage) {
    assert.ok(record.suppressedNodeId);
    assert.ok(record.sourcePath);
    assert.equal(record.branchLengthUnits, 'unverified');
  }
  for (const edge of lineage.prunedEdges) {
    if (edge.collapsed_unary) {
      assert.equal(edge.branch_length, null);
      assert.ok(Array.isArray(edge.segments));
      assert.ok(edge.segments.length > 0);
    }
  }
});

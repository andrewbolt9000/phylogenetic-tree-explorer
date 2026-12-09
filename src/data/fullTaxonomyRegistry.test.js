import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';
import { SchemaValidator } from './schemaValidator.js';

const root = process.cwd();
const output = join(tmpdir(), 'cladovision-full-registry-smoke');
const schema = JSON.parse(readFileSync(
  join(root, 'data/schemas/taxonomy-registry.schema.json'),
  'utf8'
));
const placementSchema = JSON.parse(readFileSync(
  join(root, 'data/schemas/classification-release.schema.json'),
  'utf8'
));
const manifestSchema = JSON.parse(readFileSync(
  join(root, 'data/schemas/taxonomy-package-manifest.schema.json'),
  'utf8'
));

async function records(path, maximum = Infinity) {
  const result = [];
  let buffer = '';
  await new Promise((resolve, reject) => {
    const stream = createReadStream(path).pipe(createGunzip());
    stream.on('data', chunk => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        result.push(JSON.parse(line));
        if (result.length >= maximum) {
          stream.destroy();
          resolve();
          return;
        }
      }
    });
    stream.on('end', () => {
      if (buffer) result.push(JSON.parse(buffer));
      resolve();
    });
    stream.on('error', error => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') reject(error);
    });
  });
  return result;
}

function build() {
  rmSync(output, { recursive: true, force: true });
  execFileSync('python3', [
    'scripts/build_full_taxonomy_registry.py',
    '--output', output,
    '--limit-col', '100',
    '--limit-other', '20',
    '--skip-col-xr',
  ], { cwd: root, stdio: 'pipe' });
}

test('full-registry builder smoke-ingests CoL, MDD, AviList, and Reptile records', async t => {
  build();
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8'));
  const audit = JSON.parse(readFileSync(join(output, 'audit.json'), 'utf8'));
  assert.equal(audit.counts['col_base.name_usages'], 100);
  assert.equal(audit.counts['mdd.species'], 20);
  assert.equal(audit.counts['avilist.name_usages'], 20);
  assert.equal(audit.counts['reptile_database.name_usages'], 20);
  assert.doesNotThrow(() => new SchemaValidator(manifestSchema).validate(manifest));
  assert.ok(manifest.sourceSnapshotManifests.col_base.snapshotId);

  const concepts = await records(join(output, 'registry/concepts.jsonl.gz'), 10);
  const usages = await records(join(output, 'registry/name-usages.jsonl.gz'), 10);
  const placements = await records(join(output, 'classifications/placements.jsonl.gz'), 10);
  assert.ok(concepts.every(item => item.id.startsWith('pe:taxon:')));
  assert.ok(usages.every(item => item.originalSourceValues));
  assert.ok(placements.every(item => item.sourceNameUsageId));

  const conceptValidator = new SchemaValidator({
    ...schema,
    required: schema.required,
    properties: {
      ...schema.properties,
      concepts: { type: 'array', items: schema.properties.concepts.items },
      nameUsages: { type: 'array', items: schema.properties.nameUsages.items },
      externalIdentifiers: { type: 'array', items: schema.properties.externalIdentifiers.items },
    },
  });
  assert.doesNotThrow(() => conceptValidator.validate({
    schemaVersion: '1.0',
    snapshotId: manifest.registrySnapshotId,
    createdAt: '2026-12-01T00:00:00Z',
    concepts,
    nameUsages: usages,
    externalIdentifiers: [],
  }));
  // Validate against the schema's own contract: its declared required properties, and
  // no undeclared ones (additionalProperties is false). The schema also declares optional
  // provenance properties (classificationReleaseId, sourceLocator, sourceParentResolution)
  // that the compact CoL registry builders emit but this older full-registry builder does
  // not. They are not required, so their absence is not a validation failure; it is
  // reported below instead of being hidden or invented.
  const placementItem = placementSchema.properties.placements.items;
  assert.ok(Array.isArray(placementItem.required) && placementItem.required.length > 0,
    'the placement schema declares its required properties');
  assert.doesNotThrow(() =>
    new SchemaValidator({
      type: 'object',
      required: placementItem.required,
      properties: placementItem.properties,
      additionalProperties: placementItem.additionalProperties,
    }).validate(placements[0])
  );
  const omittedOptional = Object.keys(placementItem.properties)
    .filter(key => !placementItem.required.includes(key) && !(key in placements[0]));
  t.diagnostic(`optional placement properties not emitted by this builder: ${omittedOptional.join(', ') || 'none'}`);
});

test('quick full-registry rebuild is byte-equivalent', async () => {
  build();
  const paths = [
    'manifest.json',
    'audit.json',
    'registry/concepts.jsonl.gz',
    'registry/name-usages.jsonl.gz',
    'registry/external-identifiers.jsonl.gz',
    'classifications/placements.jsonl.gz',
    'reconciliation/candidate-matches.jsonl.gz',
  ];
  const hashes = new Map(paths.map(path => [
    path,
    createHash('sha256').update(readFileSync(join(output, path))).digest('hex'),
  ]));
  build();
  for (const path of paths) {
    assert.equal(
      createHash('sha256').update(readFileSync(join(output, path))).digest('hex'),
      hashes.get(path),
      path
    );
  }
});

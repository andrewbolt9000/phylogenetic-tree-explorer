import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { SchemaValidator } from './schemaValidator.js';

const root = process.cwd();
const manifestDir = join(root, 'data/source-snapshots');
const schema = JSON.parse(readFileSync(
  join(root, 'data/schemas/source-snapshot-manifest.schema.json'),
  'utf8'
));

function manifests() {
  return readdirSync(manifestDir)
    .filter(path => path.endsWith('.snapshot-manifest.json'))
    .map(path => ({
      path,
      value: JSON.parse(readFileSync(join(manifestDir, path), 'utf8')),
    }));
}

test('source snapshot manifests validate and use stable unique typed identities', () => {
  const validator = new SchemaValidator(schema);
  const all = manifests();
  assert.equal(all.length, 7);
  const ids = new Set();
  for (const { value } of all) {
    validator.validate(value);
    assert.match(value.snapshotId, /^pe:snapshot:/);
    assert.equal(ids.has(value.snapshotId), false);
    ids.add(value.snapshotId);
  }
});

test('every source snapshot checksum and byte size matches retained files', () => {
  const hashFile = async path => new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
  return (async () => {
    for (const { path, value } of manifests()) {
    for (const file of value.files) {
      assert.equal(
        (await stat(join(root, file.path))).size,
        file.sizeBytes,
        `${path}: incorrect size for ${file.path}`
      );
      assert.equal(
        await hashFile(join(root, file.path)),
        file.sha256,
        `${path}: checksum mismatch for ${file.path}`
      );
    }
    }
  })();
});

test('NCBI and ASW remain audit-only and do not claim retained complete snapshots', () => {
  const byProvider = new Map(
    manifests().map(({ value }) => [value.provider, value])
  );
  assert.equal(byProvider.get('NCBI Taxonomy').coverageStatus, 'audit_only');
  assert.equal(
    byProvider.get('Amphibian Species of the World').coverageStatus,
    'audit_only'
  );
  assert.equal(byProvider.get('NCBI Taxonomy').acquisition.required, true);
  assert.equal(
    byProvider.get('Amphibian Species of the World').acquisition.required,
    true
  );
});

test('CoL Base and XR, MDD, AviList, and Reptile Database have retained raw files', () => {
  const retained = manifests()
    .filter(({ value }) => value.coverageStatus === 'complete')
    .map(({ value }) => value);
  assert.deepEqual(
    retained.map(item => item.provider).sort(),
    [
      'AviList',
      'Catalogue of Life',
      'Catalogue of Life',
      'Mammal Diversity Database',
      'Reptile Database',
    ]
  );
  for (const item of retained) {
    assert.ok(item.files.some(file => file.role === 'raw_snapshot'));
  }
  assert.ok(retained.some(item =>
    item.release.includes('XR')
    && item.files.filter(file => file.path.includes('/source/')).length > 1000
  ), 'XR manifest includes its retained source YAML records');
});

test('manifest identities and file hash order are internally stable records', () => {
  const before = manifests().map(({ path, value }) => ({
    path,
    snapshotId: value.snapshotId,
    componentHashes: value.files.map(file => file.sha256),
  }));
  for (const expected of before) {
    const actual = JSON.parse(readFileSync(join(manifestDir, expected.path), 'utf8'));
    assert.equal(actual.snapshotId, expected.snapshotId);
    assert.deepEqual(actual.files.map(file => file.sha256), expected.componentHashes);
  }
});

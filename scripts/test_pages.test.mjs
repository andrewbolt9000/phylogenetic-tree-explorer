import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const read = file => JSON.parse(readFileSync(file, 'utf8'));

test('workflow deploys the allowlisted artifact without querying disabled Pages configuration', () => {
  const workflow = readFileSync('.github/workflows/pages.yml', 'utf8');
  assert.doesNotMatch(workflow, /actions\/configure-pages@/);
  assert.match(workflow, /actions\/upload-pages-artifact@v3/);
  assert.match(workflow, /actions\/deploy-pages@v4/);
  assert.match(workflow, /path:\s*\.pages-output/);
  assert.match(workflow, /pages:\s*write/);
  assert.match(workflow, /id-token:\s*write/);
});

test('deployment preserves public-source attribution including contact information', () => {
  const source = read('data/working-314/taxon-details/222.json');
  const publicCopy = read('.pages-output/data/working-314/taxon-details/222.json');
  const attribution = source.image_assertions[4].attribution;
  assert.equal((attribution.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).length, 1);
  assert.deepEqual(publicCopy, source);
  assert.ok(publicCopy.image_assertions[4].attribution.includes('@'));
});

test('deployment metadata records omitted local paths without changing source', () => {
  const original = read('data/working-314/metadata.json');
  const copy = read('.pages-output/data/working-314/metadata.json');
  assert.equal(copy.inputs.tree.sha256, original.inputs.tree.sha256);
  assert.equal(copy.source_tree_units, original.source_tree_units);
  assert.equal(copy.inputs.tree.path, null);
  assert.ok(copy.distribution_copy.omitted_path_fields.includes('inputs.tree.path'));
});

test('excluded fonts are unused by the application', () => {
  const html = readFileSync('index.html', 'utf8');
  for (const font of [
    '13_Misa.TTF',
    'BloxBrk-M7Ke.ttf',
    'JuiceAvocado-8M50n.ttf',
  ]) {
    assert.ok(!html.includes(font));
  }
  assert.ok(readFileSync('.pages-output/assets/fonts/Jost-Medium.ttf').length > 0);
  assert.ok(!existsSync('.pages-output/assets/fonts/13_Misa.TTF'));
  assert.ok(!existsSync('.pages-output/assets/fonts/BloxBrk-M7Ke.ttf'));
  assert.ok(!existsSync('.pages-output/assets/fonts/JuiceAvocado-8M50n.ttf'));
});

test('artifact validation rejects unexpected files and private environment markers', () => {
  const extra = '.pages-output/unexpected.txt';
  writeFileSync(extra, 'unexpected', { flag: 'wx' });
  try {
    assert.throws(() => execFileSync('node', ['scripts/build_pages.mjs', '--check'], { stdio: 'pipe' }));
  } finally {
    unlinkSync(extra);
  }
  const license = '.pages-output/vendor/d3-LICENSE.txt';
  const original = readFileSync(license);
  try {
    writeFileSync(license, 'private path: /Users/project-owner/.copilot/session-state/private');
    assert.throws(
      () => execFileSync('node', ['scripts/build_pages.mjs', '--check'], { stdio: 'pipe' }),
      /private path|credential marker|environment marker/i
    );
  } finally {
    writeFileSync(license, original);
  }
});

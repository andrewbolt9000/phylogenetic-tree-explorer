import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const root = process.cwd();
const output = path.join(root, '.pages-output');
const files = new Map();
const transformationRecord = 'data/deployment-provenance/transformations.json';
const unusedFonts = new Set([
  'assets/fonts/13_Misa.TTF',
  'assets/fonts/BloxBrk-M7Ke.ttf',
  'assets/fonts/JuiceAvocado-8M50n.ttf',
]);
const add = (source, destination = source) => {
  if (files.has(destination)) throw new Error(`Duplicate artifact path: ${destination}`);
  const resolved = path.resolve(root, source);
  if (!resolved.startsWith(`${root}${path.sep}`) || !existsSync(resolved) || !lstatSync(resolved).isFile()) {
    throw new Error(`Missing or unsafe source file: ${source}`);
  }
  files.set(destination, resolved);
};

function addTree(directory, allowed) {
  const visit = dir => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`Symlink in source: ${file}`);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && allowed(file)) add(file);
    }
  };
  visit(directory);
}

function addModules() {
  const seen = new Set();
  const visit = (file, text) => {
    for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"](\.[^'"]+\.js)['"]/g)) {
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
      if (!dependency.startsWith('src/') || dependency.includes('/../') || dependency.endsWith('.test.js')) {
        throw new Error(`Unsafe module dependency: ${dependency}`);
      }
      if (!seen.has(dependency)) {
        seen.add(dependency);
        add(dependency);
        visit(dependency, readFileSync(path.join(root, dependency), 'utf8'));
      }
    }
  };
  visit('index.html', readFileSync(path.join(root, 'index.html'), 'utf8'));
}

function inventory() {
  add('index.html');
  addModules();
  add('node_modules/d3/dist/d3.min.js', 'vendor/d3.min.js');
  add('node_modules/d3/LICENSE', 'vendor/d3-LICENSE.txt');
  add('config/default-settings.yaml');
  for (const name of ['taxonomy', 'hypothesis', 'divergence-estimates']) add(`data/schemas/${name}.schema.json`);
  addTree('assets', file => !unusedFonts.has(file) &&
    /^(assets\/fonts\/[^/]+\.(?:ttf|otf)|assets\/images\/[^/]+\.png|assets\/silhouettes\/[^/]+\.(?:svg|json|md))$/i.test(file));
  addTree('data/col-base-taxonomy-browser-v1', file => /^data\/col-base-taxonomy-browser-v1\/(?:component-index\.json|manifest\.json|name-index\.json\.gz|details\/detail-\d{3}\.json\.gz|components\/[0-9a-f-]+\/(?:branch-\d{3}|sampling)\.json\.gz)$/.test(file));
  addTree('data/col-base-phylopic-v1', file => /^data\/col-base-phylopic-v1\/(?:manifest\.json|associations\/association-\d{3}\.json\.gz|representatives\/representative-\d{3}\.json\.gz|images\/[0-9a-f-]+\.svg)$/.test(file));
  add('data/image-rights/withdrawals.json');
  const decision = JSON.parse(readFileSync(path.join(root, 'data/release-decisions/working-314.json')));
  const indexBytes = readFileSync(path.join(root, decision.runtimeData.candidateIndex));
  if (createHash('sha256').update(indexBytes).digest('hex') !== decision.runtimeData.candidateIndexSha256) {
    throw new Error('Working 314 candidate index does not match the release decision');
  }
  const ids = Object.keys(JSON.parse(indexBytes));
  if (ids.length !== decision.runtimeData.candidateCount) throw new Error('Working 314 candidate count mismatch');
  const approvedFiles = [...decision.runtimeData.files];
  for (const file of decision.runtimeData.files) add(file);
  for (const id of ids) {
    if (!/^\d+$/.test(id)) throw new Error('Invalid candidate ID');
    for (const template of decision.runtimeData.candidateFileTemplates) {
      const file = template.replace('{candidateId}', id);
      add(file);
      approvedFiles.push(file);
    }
  }
  const digest = createHash('sha256');
  for (const file of approvedFiles.sort()) {
    digest.update(`${createHash('sha256').update(readFileSync(path.join(root, file))).digest('hex')}  ${file}\n`);
  }
  if (approvedFiles.length !== decision.runtimeData.fileCount ||
      digest.digest('hex') !== decision.runtimeData.fingerprintSha256) {
    throw new Error('Working 314 runtime data does not match the release decision');
  }
  for (const file of [
    'data/full-tree/tip-metrics.json', 'data/full-tree/identities.json',
    'data/full-tree/registry/nodes.json', 'data/full-tree/registry/edges.json',
    'data/full-tree/source-snapshot.json', 'data/full-tree/build-manifest.json',
    'data/full-tree/node-metrics/node-metrics-manifest.json',
    'data/full-tree/working-314-reconciliation/working-314-reconciliation-manifest.json',
    'data/release-decisions/working-314.json',
  ]) add(file);
  for (const dir of ['animals', 'mammals', 'mammals-600']) {
    addTree(`data/${dir}`, file => /^data\/(?:animals|mammals|mammals-600)\/[^/]+\.(?:json|md)$/.test(file));
  }
  addTree('data/tetrapods', file => /^data\/tetrapods\/(?:hypothesis\.json|taxonomy\.json|roster\.json|silhouette-mapping\.json|phylopic_inventory\.json|phylopic_images\/[^/]+\/[^/]+\.svg)$/.test(file));
  addTree('data/taxonomy-filtered-tetrapod-tt6-v1',
    file => /^data\/taxonomy-filtered-tetrapod-tt6-v1\/(?:hypothesis\.json|taxonomy\.json|coverage-summary\.json|manifest\.json|terminal-provenance\.jsonl|cross-view-correspondences\.json)$/.test(file));
  addTree('data/phylopic-filtered-col-tetrapod-unpruned-v1',
    file => /^data\/phylopic-filtered-col-tetrapod-unpruned-v1\/(?:component-index\.json|manifest\.json|collapsed-lineage\.json|name-index\.json\.gz|details\/detail-\d{3}\.json\.gz|components\/[0-9a-f-]+\/(?:branch-\d{3}|sampling)\.json\.gz)$/.test(file));
  addTree('data/phylopic-filtered-col-tetrapod-pruned-v1',
    file => /^data\/phylopic-filtered-col-tetrapod-pruned-v1\/(?:component-index\.json|manifest\.json|collapsed-lineage\.json|name-index\.json\.gz|details\/detail-\d{3}\.json\.gz|components\/[0-9a-f-]+\/(?:branch-\d{3}|sampling)\.json\.gz)$/.test(file));
  addTree('data/working-314-pruned-v1',
    file => /^data\/working-314-pruned-v1\/(?:hypothesis\.json|taxonomy\.json|divergence-estimates\.json|taxonomy-phylogeny-mappings\.json|node-correspondence-evidence\.json|terminal-classifications\.json|source-node-map\.json|taxon-index\.json|phylopic_inventory\.json|silhouette-mapping\.json|metadata\.json|lineage-metadata\.json|manifest\.json|selection\.csv|induced_tree\.nwk|taxon-details\/\d+\.json|classifications\/\d+\.json)$/.test(file));
  addTree('data/col-base-wikipedia-enrichment-v1',
    file => /^data\/col-base-wikipedia-enrichment-v1\/(?:manifest\.json|summary\.json|records\/record-\d{3}\.json\.gz)$/.test(file));
  addTree('data/source-snapshots', file => /^data\/source-snapshots\/[^/]+\.snapshot-manifest\.json$/.test(file));
}

function publicMetadata() {
  const metadata = JSON.parse(readFileSync(path.join(root, 'data/working-314/metadata.json')));
  const omitted = [];
  function sanitize(object, prefix = '') {
    for (const [key, value] of Object.entries(object)) {
      const field = prefix ? `${prefix}.${key}` : key;
      if (typeof value === 'string' && (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value))) {
        const relative = path.relative(root, value).split(path.sep).join('/');
        if (!relative.startsWith('../') && files.has(relative)) object[key] = relative;
        else {
          object[key] = null;
          omitted.push(field);
        }
      } else if (value && typeof value === 'object') sanitize(value, field);
    }
  }
  sanitize(metadata);
  metadata.distribution_copy = {
    description: 'Sanitized distribution copy; original source metadata remains unchanged.',
    omitted_path_fields: omitted,
    omission_reason: 'Private or local paths to files outside the public artifact; checksums and other provenance fields are retained.',
  };
  return `${JSON.stringify(metadata, null, 2)}\n`;
}

function artifactFiles(directory, prefix = '') {
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Artifact contains symlink: ${relative}`);
    if (entry.isDirectory()) result.push(...artifactFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
    else throw new Error(`Unexpected artifact entry: ${relative}`);
  }
  return result;
}

function check() {
  const expected = new Set([...files.keys(), 'data/working-314/metadata.json', transformationRecord]);
  const actual = artifactFiles(output);
  for (const file of actual) if (!expected.delete(file)) throw new Error(`Unexpected artifact file: ${file}`);
  if (expected.size) throw new Error(`Missing artifact files: ${[...expected].slice(0, 10).join(', ')}`);
  const forbidden = /(?:-----BEGIN (?:[A-Z ]* )?PRIVATE KEY-----|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|(?:^|["'\s])\/(?:Users|home|private)\/[^/"'\s]+\/|\.copilot\/session-state\/|(?:^|["'\s])\/var\/folders\/[^/"'\s]+\/|(?:api[_-]?key|access[_-]?token|client[_-]?secret)\s*["']?\s*[:=]\s*["'][^"']{8,})/i;
  for (const file of actual) {
    const bytes = readFileSync(path.join(output, file));
    const raw = file.endsWith('.gz') ? gunzipSync(bytes) : bytes;
    const text = raw.toString('latin1');
    const wide = /\.(?:ttf|otf|png)$/i.test(file)
      ? [...text.matchAll(/(?:(?:\x00[\x20-\x7e]){8,}|(?:[\x20-\x7e]\x00){8,})/g)]
        .map(match => match[0].replaceAll('\x00', '')).join('\n')
      : '';
    if (forbidden.test(text)) throw new Error(`Prohibited private path or credential marker in ${file}`);
    if (forbidden.test(wide)) throw new Error(`Private environment marker in ${file}`);
    if (file.endsWith('.svg') && /<script\b|<foreignObject\b|<iframe\b|\bon[a-z]+\s*=/i.test(text)) {
      throw new Error(`Executable content in SVG: ${file}`);
    }
    if (files.has(file) && file !== 'index.html' &&
        !bytes.equals(readFileSync(files.get(file)))) {
      throw new Error(`Artifact differs from source: ${file}`);
    }
  }
  const index = JSON.parse(readFileSync(path.join(output, 'data/col-base-taxonomy-browser-v1/component-index.json')));
  const sourceHtml = readFileSync(path.join(root, 'index.html'), 'utf8');
  if (!sourceHtml.includes('https://d3js.org/d3.v7.min.js')) throw new Error('D3 entry point changed');
  const html = readFileSync(path.join(output, 'index.html'), 'utf8');
  if (html !== sourceHtml.replace('https://d3js.org/d3.v7.min.js', './vendor/d3.min.js') ||
      /\b(?:href|src)\s*=\s*["']\/(?!\/)|\bfetch\(\s*["']\/(?!\/)/i.test(html)) {
    throw new Error('Unexpected HTML or root-relative asset reference');
  }
  const browserManifest = JSON.parse(readFileSync(path.join(output, 'data/col-base-taxonomy-browser-v1/manifest.json')));
  for (const component of index.components) {
    if (!/^[0-9a-f-]+$/.test(component.assetId) ||
        !existsSync(path.join(output, 'data/col-base-taxonomy-browser-v1/components', component.assetId, 'sampling.json.gz'))) {
      throw new Error('Missing or invalid taxonomy component sampling index');
    }
  }
  const browserFiles = actual.filter(file => file.startsWith('data/col-base-taxonomy-browser-v1/'));
  if (browserFiles.filter(file => /\/detail-\d{3}\.json\.gz$/.test(file)).length !== browserManifest.files.details.fileCount ||
      browserFiles.filter(file => /\/branch-\d{3}\.json\.gz$/.test(file)).length !== browserManifest.files.structure.fileCount ||
      browserFiles.filter(file => file.endsWith('/sampling.json.gz')).length !== browserManifest.files.sampling.fileCount) {
    throw new Error('Taxonomy browser partition counts do not match its manifest');
  }
  for (const file of actual.filter(file => /^data\/col-base-phylopic-v1\/associations\/association-\d{3}\.json\.gz$/.test(file))) {
    const data = JSON.parse(gunzipSync(readFileSync(path.join(output, file))));
    for (const record of data.records) {
      const local = record.association?.localPath;
      if (local && (!/^data\/col-base-phylopic-v1\/images\/[0-9a-f-]+\.svg$/.test(local.replace(/^\.\//, '')) ||
          !actual.includes(local.replace(/^\.\//, '')))) throw new Error(`Missing or unsafe image reference in ${file}`);
    }
    for (const type of ['association', 'representative']) {
      const dir = type === 'association' ? 'associations' : 'representatives';
      for (let bucket = 0; bucket < 512; bucket++) {
        if (!actual.includes(`data/col-base-phylopic-v1/${dir}/${type}-${String(bucket).padStart(3, '0')}.json.gz`)) {
          throw new Error(`Missing ${type} partition ${bucket}`);
        }
      }
    }
  }
  const metadata = JSON.parse(readFileSync(path.join(output, 'data/working-314/metadata.json')));
  if (readFileSync(path.join(output, 'data/working-314/metadata.json'), 'utf8') !== publicMetadata()) {
    throw new Error('Published metadata differs from the sanitized distribution copy');
  }
  const inspectPaths = object => {
    for (const [key, value] of Object.entries(object)) {
      if (key === 'path' && typeof value === 'string' && !actual.includes(value)) throw new Error('Unresolved metadata path');
      if (value && typeof value === 'object') inspectPaths(value);
    }
  };
  inspectPaths(metadata);
  const bytes = actual.reduce((sum, file) => sum + lstatSync(path.join(output, file)).size, 0);
  console.log(`Pages artifact validated: ${actual.length} files, ${bytes} bytes at ${output}`);
}

inventory();
if (process.argv.slice(2).join(' ') === '--check') {
  check();
} else {
  if (process.argv.length !== 2) throw new Error('Usage: node scripts/build_pages.mjs [--check]');
  if (existsSync(output)) throw new Error(`Refusing to overwrite ${output}`);
  mkdirSync(output);
  for (const [destination, source] of files) {
    const target = path.join(output, destination);
    mkdirSync(path.dirname(target), { recursive: true });
    if (destination === 'index.html') {
      const html = readFileSync(source, 'utf8').replace('https://d3js.org/d3.v7.min.js', './vendor/d3.min.js');
      writeFileSync(target, html);
    } else copyFileSync(source, target);
  }
  writeFileSync(path.join(output, 'data/working-314/metadata.json'), publicMetadata());
  const transformations = {
    transformations: [
      {
        file: 'data/working-314/metadata.json',
        type: 'sanitized_distribution_copy',
        note: 'Private or unavailable local paths are null; omitted field names and reason are recorded in the copy.',
      },
    ],
  };
  mkdirSync(path.join(output, 'data/deployment-provenance'), { recursive: true });
  writeFileSync(path.join(output, transformationRecord), `${JSON.stringify(transformations, null, 2)}\n`);
  check();
}

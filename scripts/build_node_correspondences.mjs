#!/usr/bin/env node
/**
 * Build data/working-314/node-correspondence-evidence.json from the Working 314
 * topology and terminal classification dataset. Validates before writing.
 *
 * Usage: node scripts/build_node_correspondences.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  loadInputs, buildNodeCorrespondences, validateNodeCorrespondences
} from '../src/data/nodeCorrespondences.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(root, 'data', 'working-314', 'node-correspondence-evidence.json');
const schemaPath = join(root, 'data', 'schemas', 'node-correspondence-evidence.schema.json');

const inputs = loadInputs(root);
const dataset = buildNodeCorrespondences(inputs);
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
const { errors } = validateNodeCorrespondences(dataset, inputs, schema);
if (errors.length) {
  console.error(`[node-correspondences] validation failed with ${errors.length} error(s):`);
  for (const error of errors.slice(0, 50)) console.error('  -', error);
  process.exit(1);
}
writeFileSync(outPath, JSON.stringify(dataset, null, 2) + '\n');

const tiers = {};
let exact = 0;
for (const record of Object.values(dataset.nodes)) {
  for (const item of record.correspondences) {
    exact += 1;
    tiers[item.diagnostic_tier] = (tiers[item.diagnostic_tier] || 0) + 1;
  }
}
console.log(`[node-correspondences] wrote ${Object.keys(dataset.nodes).length} nodes, ${exact} exact correspondences, ${dataset.non_exact_findings.length} non-exact findings`);
console.log('  diagnostic tiers:', JSON.stringify(tiers));

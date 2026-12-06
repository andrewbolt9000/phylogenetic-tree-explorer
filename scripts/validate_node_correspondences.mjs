#!/usr/bin/env node
/**
 * Revalidate data/working-314/node-correspondence-evidence.json on disk.
 * Usage: node scripts/validate_node_correspondences.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadInputs, validateNodeCorrespondences } from '../src/data/nodeCorrespondences.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataset = JSON.parse(readFileSync(join(root, 'data', 'working-314', 'node-correspondence-evidence.json'), 'utf8'));
const schema = JSON.parse(readFileSync(join(root, 'data', 'schemas', 'node-correspondence-evidence.schema.json'), 'utf8'));
const inputs = loadInputs(root);
const { errors } = validateNodeCorrespondences(dataset, inputs, schema);
if (errors.length) {
  console.error(`[validate] FAILED: ${errors.length} error(s)`);
  for (const error of errors.slice(0, 50)) console.error('  -', error);
  process.exit(1);
}
console.log(`[validate] OK: ${Object.keys(dataset.nodes).length} nodes, all checks passed`);

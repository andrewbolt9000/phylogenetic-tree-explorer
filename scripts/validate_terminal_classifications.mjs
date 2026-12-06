#!/usr/bin/env node
/**
 * Revalidate data/working-314/terminal-classifications.json on disk against the
 * classification inputs, pinned metadata, schema, and mapping-status guards.
 *
 * Usage: node scripts/validate_terminal_classifications.mjs
 * Exits non-zero on any validation failure.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadInputs, validateTerminalClassifications } from '../src/data/terminalClassifications.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const datasetPath = join(root, 'data', 'working-314', 'terminal-classifications.json');
const schemaPath = join(root, 'data', 'schemas', 'terminal-classifications.schema.json');

const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'));
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
const inputs = loadInputs(root);
const { errors } = validateTerminalClassifications(dataset, inputs, schema);

if (errors.length) {
  console.error(`[validate] FAILED: ${errors.length} error(s)`);
  for (const error of errors.slice(0, 50)) console.error('  -', error);
  process.exit(1);
}
console.log(`[validate] OK: ${Object.keys(dataset.terminals).length} terminals, all checks passed`);

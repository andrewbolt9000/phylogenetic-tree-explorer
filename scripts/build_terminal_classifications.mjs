#!/usr/bin/env node
/**
 * Build data/working-314/terminal-classifications.json from the pinned
 * per-candidate classification records. Validates before writing; refuses to
 * write an invalid dataset.
 *
 * Usage: node scripts/build_terminal_classifications.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  loadInputs, buildTerminalClassifications, validateTerminalClassifications
} from '../src/data/terminalClassifications.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(root, 'data', 'working-314', 'terminal-classifications.json');
const schemaPath = join(root, 'data', 'schemas', 'terminal-classifications.schema.json');

const inputs = loadInputs(root);
const dataset = buildTerminalClassifications(inputs);
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
const { errors } = validateTerminalClassifications(dataset, inputs, schema);
if (errors.length) {
  console.error(`[terminal-classifications] validation failed with ${errors.length} error(s):`);
  for (const error of errors.slice(0, 50)) console.error('  -', error);
  process.exit(1);
}

writeFileSync(outPath, JSON.stringify(dataset, null, 2) + '\n');

// Summary
const counts = {};
for (const terminal of Object.values(dataset.terminals)) {
  for (const [key, entry] of Object.entries(terminal.sources)) {
    counts[key] = counts[key] || {};
    counts[key][entry.state] = (counts[key][entry.state] || 0) + 1;
  }
}
console.log(`[terminal-classifications] wrote ${Object.keys(dataset.terminals).length} terminals to ${outPath}`);
for (const [key, states] of Object.entries(counts)) {
  console.log(`  ${key}:`, JSON.stringify(states));
}

#!/usr/bin/env node
/**
 * Revalidate data/working-314/divergence-estimates.json on disk: rules,
 * schema, and loader node-reference checks.
 *
 * Usage: node scripts/validate_working314_divergence_estimates.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  loadInputs, validateWorkingDivergenceEstimates, HYPOTHESIS_ID
} from '../src/data/workingDivergenceEstimates.js';
import { DivergenceLoader, fsReadyPromise } from '../src/data/divergenceLoader.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const datasetPath = join(root, 'data', 'working-314', 'divergence-estimates.json');
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'));
const inputs = loadInputs(root);

const { errors } = validateWorkingDivergenceEstimates(dataset, inputs);
if (errors.length) {
  console.error(`[validate] FAILED: ${errors.length} error(s)`);
  for (const error of errors.slice(0, 50)) console.error('  -', error);
  process.exit(1);
}
await fsReadyPromise;
const loader = new DivergenceLoader(join(root, 'data', 'schemas', 'divergence-estimates.schema.json'));
const nodeMap = {};
for (const node of inputs.hypothesis.nodes) nodeMap[node.id] = node;
loader.load(datasetPath, { [HYPOTHESIS_ID]: { nodeMap } });
console.log(`[validate] OK: ${Object.keys(dataset.divergenceEstimates[HYPOTHESIS_ID]).length} dated nodes, rules + schema + loader checks passed`);

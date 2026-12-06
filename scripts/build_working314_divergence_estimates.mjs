#!/usr/bin/env node
/**
 * Build data/working-314/divergence-estimates.json from retained TimeTree
 * evidence. Validates (rules + schema + loader) before writing.
 *
 * Usage: node scripts/build_working314_divergence_estimates.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  loadInputs, buildWorkingDivergenceEstimates, validateWorkingDivergenceEstimates, HYPOTHESIS_ID
} from '../src/data/workingDivergenceEstimates.js';
import { DivergenceLoader, fsReadyPromise } from '../src/data/divergenceLoader.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(root, 'data', 'working-314', 'divergence-estimates.json');

const inputs = loadInputs(root);
const dataset = buildWorkingDivergenceEstimates(inputs);
const { errors } = validateWorkingDivergenceEstimates(dataset, inputs);
if (errors.length) {
  console.error(`[divergence-estimates] rule validation failed with ${errors.length} error(s):`);
  for (const error of errors.slice(0, 50)) console.error('  -', error);
  process.exit(1);
}
writeFileSync(outPath, JSON.stringify(dataset, null, 2) + '\n');

// Schema + loader validation on the written file, with node-reference checks.
await fsReadyPromise;
const loader = new DivergenceLoader(join(root, 'data', 'schemas', 'divergence-estimates.schema.json'));
const nodeMap = {};
for (const node of inputs.hypothesis.nodes) nodeMap[node.id] = node;
const loaded = loader.load(outPath, { [HYPOTHESIS_ID]: { nodeMap } });

const byNode = dataset.divergenceEstimates[HYPOTHESIS_ID];
const counts = Object.fromEntries(Object.entries(byNode).map(([nodeId, list]) => [nodeId, list.length]));
console.log(`[divergence-estimates] wrote ${Object.keys(byNode).length} dated nodes, `
  + `${Object.values(byNode).flat().length} estimate records; loader accepted ${Object.keys(loaded.estimates).length} node entries`);
console.log('  per node:', JSON.stringify(counts));

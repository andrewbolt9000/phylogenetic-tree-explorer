async function gunzipJsonlBrowser(url) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Gzip decompression is not supported by this browser');
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load ${url}: HTTP ${response.status}`);
  }
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(stream).text();
  return text.split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

async function gunzipJsonlNode(url) {
  const module = await import('module');
  const require = module.createRequire(import.meta.url);
  const { gunzipSync } = require('zlib');
  const { readFileSync } = require('fs');
  const path = require('path');
  const absolute = path.resolve(url);
  const text = gunzipSync(readFileSync(absolute)).toString('utf8');
  return text.split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

export async function loadCoLBaseTaxonomyForest(
  basePath =
    './data/taxonomy-registry-tetrapod-multi-source-v1/components/col_base'
) {
  const placementsUrl = `${basePath}/placements.jsonl.gz`;
  const usagesUrl = `${basePath}/name-usages.jsonl.gz`;
  const canUseFetch = typeof window !== 'undefined';
  const read = canUseFetch ? gunzipJsonlBrowser : gunzipJsonlNode;
  const [placements, nameUsages] = await Promise.all([
    read(placementsUrl),
    read(usagesUrl),
  ]);

  const { TaxonomyForest } = await import('../taxonomy/TaxonomyForest.js');
  const release = nameUsages.find(usage => usage.providerRelease)?.providerRelease || null;
  const classificationId =
    placements.find(placement => placement.classificationId)?.classificationId ||
    null;
  const releaseId =
    placements.find(placement => placement.releaseId)?.releaseId || null;
  return new TaxonomyForest({
    classificationId,
    releaseId,
    placements,
    nameUsages,
  });
}

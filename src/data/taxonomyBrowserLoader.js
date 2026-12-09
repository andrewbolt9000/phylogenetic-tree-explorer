import { ProgressiveTaxonomyGraph } from '../taxonomy/ProgressiveTaxonomyGraph.js';

export function fnv1aBucket(value, bucketCount) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % bucketCount;
}

async function fetchJson(url, compressed, requestCache) {
  if (requestCache.has(url)) return requestCache.get(url);
  const request = (async () => {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load ${url}: HTTP ${response.status}`);
    }
    if (!compressed) return response.json();
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Gzip taxonomy partitions require DecompressionStream');
    }
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  })();
  requestCache.set(url, request);
  try {
    return await request;
  } catch (error) {
    requestCache.delete(url);
    throw error;
  }
}

export class TaxonomyBrowserLoader {
  constructor(
    basePath = './data/col-base-taxonomy-browser-v1',
    phylopicBasePath = './data/col-base-phylopic-v1',
    withdrawalRegistryPath = './data/image-rights/withdrawals.json',
    wikipediaBasePath = './data/col-base-wikipedia-enrichment-v1'
  ) {
    this.basePath = basePath.replace(/\/$/, '');
    this.phylopicBasePath = phylopicBasePath.replace(/\/$/, '');
    this.wikipediaBasePath = wikipediaBasePath.replace(/\/$/, '');
    this.withdrawalRegistryPath = withdrawalRegistryPath;
    this.withdrawalPromise = null;
    this.requests = new Map();
    this.indexPromise = null;
    this.nameIndexPromise = null;
    this.componentById = new Map();
    this.componentGraphs = new Map();
    this.branchRecords = new Map();
    this.detailRecords = new Map();
    this.samplingIndexes = new Map();
    this.random = Math.random;
    this.searchNavigationGeneration = 0;
    this.imageAssociationRecords = new Map();
    this.representativeRecords = new Map();
    this.wikipediaRecords = new Map();
  }

  async loadIndex() {
    if (!this.indexPromise) {
      this.indexPromise = fetchJson(
        `${this.basePath}/component-index.json`,
        false,
        this.requests
      ).then(index => {
        for (const component of index.components) {
          this.componentById.set(component.componentId, component);
        }
        return index;
      });
    }
    return this.indexPromise;
  }

  async getComponent(componentId) {
    await this.loadIndex();
    const component = this.componentById.get(componentId);
    if (!component) throw new Error(`Unknown taxonomy component: ${componentId}`);
    if (!this.componentGraphs.has(componentId)) {
      this.componentGraphs.set(
        componentId,
        new ProgressiveTaxonomyGraph(component)
      );
    }
    return {
      component,
      graph: this.componentGraphs.get(componentId),
    };
  }

  async loadAllComponentRecords(componentId) {
    const { component } = await this.getComponent(componentId);
    const bucketCount = component.bucketCount || 256;
    const { assetId } = component;
    const records = [];
    for (let bucketId = 0; bucketId < bucketCount; bucketId += 1) {
      const url =
        `${this.basePath}/components/${assetId}/` +
        `branch-${String(bucketId).padStart(3, '0')}.json.gz`;
      try {
        const payload = await fetchJson(url, true, this.requests);
        records.push(...(payload.records || []));
      } catch (error) {
        if (!String(error.message).includes('HTTP 404')) throw error;
      }
    }
    return records;
  }

  async loadChildren(componentId, parentId) {
    const { component, graph } = await this.getComponent(componentId);
    if (!graph.hasUnloadedChildren(parentId)) return [];
    const records = await this._loadBranchBucket(component, parentId);
    const children = records.filter(record => record.parentId === parentId);
    graph.addNodes(children);
    return children;
  }

  async loadSubtree(componentId, rootId, isCurrent = () => true) {
    const { graph } = await this.getComponent(componentId);
    const pending = [rootId];
    for (let index = 0; index < pending.length; index++) {
      if (!isCurrent()) return false;
      const nodeId = pending[index];
      if (graph.hasUnloadedChildren(nodeId)) {
        await this.loadChildren(componentId, nodeId);
        if (!isCurrent()) return false;
        if (graph.hasUnloadedChildren(nodeId)) {
          throw new Error(`Taxonomy children are incomplete for ${nodeId}`);
        }
      }
      pending.push(...graph.getChildren(nodeId));
    }
    return true;
  }

  async _loadBranchBucket(component, parentId) {
    const bucketId = fnv1aBucket(
      parentId,
      component.bucketCount || 256
    );
    const key = `${component.componentId}:${bucketId}`;
    if (this.branchRecords.has(key)) return this.branchRecords.get(key);
    const url =
      `${this.basePath}/components/${component.assetId}/` +
      `branch-${String(bucketId).padStart(3, '0')}.json.gz`;
    const payload = await fetchJson(url, true, this.requests);
    const records = payload.records || [];
    this.branchRecords.set(key, records);
    return records;
  }

  async loadDetails(placementId) {
    const detail = await this._loadRawDetails(placementId);
    const synonymDetails = await Promise.all(
      (detail.associatedSynonymPlacementIds || []).map(id =>
        this._loadRawDetails(id)
      )
    );
    return {
      ...detail,
      synonyms: synonymDetails.map(item => item.usage),
      synonymDetails: synonymDetails.map(item => ({
        ...item,
        acceptedTarget: detail.usage?.status === 'accepted'
          ? {
              placement: detail.placement,
              usage: detail.usage,
            }
          : null,
      })),
    };
  }

  async loadImageAssociation(placementId) {
    const bucketId = fnv1aBucket(placementId, 512);
    const url =
      `${this.phylopicBasePath}/associations/` +
      `association-${String(bucketId).padStart(3, '0')}.json.gz`;
    let records = this.imageAssociationRecords.get(url);
    if (!records) {
      const payload = await fetchJson(url, true, this.requests);
      records = new Map(
        (payload.records || []).map(record => [
          record.placementId,
          record,
        ])
      );
      this.imageAssociationRecords.set(url, records);
    }
    const record = records.get(placementId) || null;
    if (!record) return null;
    const withdrawals = await this.loadWithdrawals();
    if (withdrawals.has(record.association?.imageId)) return null;
    return record;
  }

  async loadRepresentativeRecord(placementId) {
    const bucketId = fnv1aBucket(placementId, 512);
    const url =
      `${this.phylopicBasePath}/representatives/` +
      `representative-${String(bucketId).padStart(3, '0')}.json.gz`;
    let records = this.representativeRecords.get(url);
    if (!records) {
      const payload = await fetchJson(url, true, this.requests);
      records = new Map(
        (payload.records || []).map(record => [
          record.ancestorId,
          record,
        ])
      );
      this.representativeRecords.set(url, records);
    }
    const record = records.get(placementId) || null;
    if (!record) return null;
    const withdrawals = await this.loadWithdrawals();
    return {
      ...record,
      representatives: record.representatives.filter(item =>
        !withdrawals.has(item.imageId)
      ),
    };
  }

  async loadWikipediaRecord(targetId) {
    if (!targetId) return null;
    const bucketId = fnv1aBucket(targetId, 512);
    const url =
      `${this.wikipediaBasePath}/records/` +
      `record-${String(bucketId).padStart(3, '0')}.json.gz`;
    let records = this.wikipediaRecords.get(url);
    if (!records) {
      try {
        const payload = await fetchJson(url, true, this.requests);
        records = new Map(
          (payload.records || []).map(record => [record.targetId, record])
        );
      } catch (error) {
        return null;
      }
      this.wikipediaRecords.set(url, records);
    }
    return records.get(targetId) || null;
  }

  async loadWithdrawals() {
    if (!this.withdrawalPromise) {
      this.withdrawalPromise = fetchJson(
        this.withdrawalRegistryPath,
        false,
        this.requests
      ).then(document => new Set(
        Object.entries(document.withdrawals || {})
          .filter(([, record]) =>
            ['requested', 'withdrawn'].includes(record?.status)
          )
          .map(([imageId]) => imageId)
      ));
    }
    return this.withdrawalPromise;
  }

  async _loadRawDetails(placementId) {
    const bucketId = fnv1aBucket(placementId, 512);
    const url =
      `${this.basePath}/details/` +
      `detail-${String(bucketId).padStart(3, '0')}.json.gz`;
    let records = this.detailRecords.get(url);
    if (!records) {
      const payload = await fetchJson(url, true, this.requests);
      records = payload.records || [];
      const byId = new Map(records.map(record => [record.placement.id, record]));
      this.detailRecords.set(url, byId);
      records = byId;
    }
    const detail = records.get(placementId);
    if (!detail) throw new Error(`Taxonomy detail not found: ${placementId}`);
    return detail;
  }

  async searchNames(query, limit = 200) {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return [];
    if (!this.nameIndexPromise) {
      this.nameIndexPromise = fetchJson(
        `${this.basePath}/name-index.json.gz`,
        true,
        this.requests
      );
    }
    const { records } = await this.nameIndexPromise;
    const results = [];
    for (const record of records) {
      if (record.name?.toLocaleLowerCase().includes(normalized)) {
        results.push(record);
        if (results.length >= limit) break;
      }
    }
    return results;
  }

  async loadPlacementPath(componentId, placementId) {
    const { graph } = await this.getComponent(componentId);
    const path = [];
    const visited = new Set();
    let current = placementId;
    while (current && !visited.has(current)) {
      visited.add(current);
      const detail = await this._loadRawDetails(current);
      if (detail.navigation) path.push(detail.navigation);
      current = detail.placement.parentPlacementId;
      if (current === graph.rootNodeId) break;
    }
    path.reverse();
    for (let index = 1; index < path.length; index++) {
      if (path[index].parentId !== path[index - 1].id) {
        throw new Error(`Invalid taxonomy path parent for ${path[index].id}`);
      }
    }
    for (const node of path) {
      if (node.parentId) {
        await this.loadChildren(componentId, node.parentId);
      }
    }
    for (const node of path) {
      if (!graph.hasNode(node.id) ||
          graph.getParent(node.id) !== node.parentId) {
        throw new Error(`Structural shard disagrees for ${node.id}`);
      }
    }
    return path;
  }

  async loadClassificationPath(placementId, componentId = null) {
    const path = [];
    const seen = new Set();
    let current = placementId;
    while (current) {
      if (seen.has(current)) {
        throw new Error(`Cycle in taxonomy parent references at ${current}`);
      }
      seen.add(current);
      const detail = await this._loadRawDetails(current);
      const { placement, usage } = detail;
      if (!placement?.id || placement.id !== current) {
        throw new Error(`Taxonomy detail mismatch for ${current}`);
      }
      const entry = {
        placementId: placement.id,
        parentPlacementId: placement.parentPlacementId || null,
        scientificName: usage?.scientificName || placement.displayName || null,
        authorship: usage?.authorship || null,
        rank: usage?.rank || placement.rank || null,
        sourceStatus: usage?.sourceStatus || usage?.status || null,
        sourceParentRecordId:
          usage?.parentSourceRecordId ||
          placement.sourceParentRecordId ||
          null,
        parentResolution: placement.parentResolution || null,
      };
      path.push(entry);
      if (!placement.parentPlacementId) break;
      current = placement.parentPlacementId;
    }

    path.reverse();
    for (let index = 1; index < path.length; index++) {
      if (path[index].parentPlacementId !== path[index - 1].placementId) {
        throw new Error(`Inconsistent taxonomy parent at ${path[index].placementId}`);
      }
    }
    const componentRoot = path[0];
    if (componentId && componentRoot?.placementId !== componentId) {
      throw new Error(
        `Taxonomy path root ${componentRoot?.placementId || 'missing'} ` +
        `does not match component ${componentId}`
      );
    }
    return {
      entries: path,
      componentRoot,
      selectedPlacementId: placementId,
    };
  }

  beginSearchNavigation() {
    this.searchNavigationGeneration++;
    return this.searchNavigationGeneration;
  }

  async resolveSearchResult(
    result,
    generation = this.searchNavigationGeneration
  ) {
    const detail = await this._loadRawDetails(result.placementId);
    if (generation !== this.searchNavigationGeneration) {
      return { kind: 'stale', result };
    }
    if (!detail?.usage || !detail?.placement) {
      return {
        kind: 'detail_only',
        result,
        detail,
        reason: 'The selected source usage has no retained placement detail.',
      };
    }

    if (result.navigationKind !== 'detail_only' &&
        result.navigationPlacementId &&
        result.navigationComponentId) {
      const path = await this.loadPlacementPath(
        result.navigationComponentId,
        result.navigationPlacementId
      );
      if (generation !== this.searchNavigationGeneration) {
        return { kind: 'stale', result };
      }
      const { graph } = await this.getComponent(result.navigationComponentId);
      if (!graph.hasNode(result.navigationPlacementId)) {
        return {
          kind: 'detail_only',
          result,
          detail,
          reason: 'The confirmed destination could not be materialized.',
        };
      }
      return {
        kind: result.navigationKind,
        result,
        detail,
        componentId: result.navigationComponentId,
        placementId: result.navigationPlacementId,
        path,
        graph,
      };
    }

    return {
      kind: 'detail_only',
      result,
      detail,
      reason: result.status === 'unresolved'
        ? 'This unresolved source usage has no accepted classification destination.'
        : result.status === 'synonym'
          ? 'This synonym has no uniquely confirmed accepted target in the retained classification.'
          : 'This source usage has no navigable classification destination.',
    };
  }

  async loadSamplingIndex(componentId) {
    if (this.samplingIndexes.has(componentId)) {
      return this.samplingIndexes.get(componentId);
    }
    const { component } = await this.getComponent(componentId);
    const url =
      `${this.basePath}/components/${component.assetId}/sampling.json.gz`;
    const promise = fetchJson(url, true, this.requests).then(payload => {
      const nodes = new Map(
        (payload.nodes || []).map(node => [node.id, node])
      );
      return { nodes };
    });
    this.samplingIndexes.set(componentId, promise);
    try {
      return await promise;
    } catch (error) {
      this.samplingIndexes.delete(componentId);
      throw error;
    }
  }

  async prepareSampling(
    componentId,
    ancestorId,
    maxSample,
    excludedTerminalIds = []
  ) {
    const { graph } = await this.getComponent(componentId);
    const sampling = await this.loadSamplingIndex(componentId);
    const ancestor = sampling.nodes.get(ancestorId);
    if (!ancestor) throw new Error(`Sampling node not found: ${ancestorId}`);

    const branches = this._shuffle(
      ancestor.children.filter(child => child.terminalCount > 0)
    );
    const excluded = new Set(excludedTerminalIds);
    const requestedBranches = [];
    const selectedRanks = new Map();
    let round = 0;
    let added = true;
    while (requestedBranches.length < maxSample && added) {
      added = false;
      for (const child of branches) {
        const used = selectedRanks.get(child.id) || new Set();
        if (used.size >= child.terminalCount) continue;
        let rank;
        let terminalId;
        while (used.size < child.terminalCount) {
          const start = this._randomRank(child.terminalCount);
          rank = start;
          while (used.has(rank) && used.size < child.terminalCount) {
            rank = (rank + 1) % child.terminalCount;
          }
          terminalId = this._terminalAtRank(
            sampling.nodes,
            child.id,
            rank
          );
          used.add(rank);
          if (!excluded.has(terminalId)) break;
          terminalId = undefined;
        }
        selectedRanks.set(child.id, used);
        if (!terminalId) continue;
        requestedBranches.push({
          childId: child.id,
          terminalId,
          rank: round,
        });
        added = true;
        if (requestedBranches.length >= maxSample) break;
      }
      round++;
    }

    const perBranch = new Map();
    const seenByBranch = new Map();
    for (const item of requestedBranches) {
      const selected = seenByBranch.get(item.childId) || new Set();
      selected.add(item.terminalId);
      seenByBranch.set(item.childId, selected);
      const terminals = perBranch.get(item.childId) || [];
      terminals.push(item.terminalId);
      perBranch.set(item.childId, terminals);
    }

    const selectedTerminals = new Set(
      Array.from(perBranch.values()).flat()
    );
    for (const terminalId of selectedTerminals) {
      await this.loadPlacementPath(componentId, terminalId);
    }

    const plan = branches
      .filter(child => perBranch.has(child.id))
      .map(child => ({
        childId: child.id,
        terminals: perBranch.get(child.id),
      }));
    graph.setSamplingBranchTerminals(ancestorId, plan);
    return plan;
  }

  _terminalAtRank(nodes, nodeId, requestedRank) {
    let current = nodes.get(nodeId);
    let rank = requestedRank;
    while (current && current.childIds.length > 0) {
      let advanced = false;
      for (const child of current.children) {
        if (rank < child.terminalCount) {
          current = nodes.get(child.id);
          advanced = true;
          break;
        }
        rank -= child.terminalCount;
      }
      if (!advanced) {
        throw new Error(`Invalid sampling rank for ${nodeId}`);
      }
    }
    if (!current) throw new Error(`Sampling terminal not found: ${nodeId}`);
    return current.id;
  }

  _randomRank(max) {
    return Math.floor(this.random() * max);
  }

  _shuffle(values) {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index--) {
      const other = Math.floor(this.random() * (index + 1));
      [result[index], result[other]] = [result[other], result[index]];
    }
    return result;
  }
}

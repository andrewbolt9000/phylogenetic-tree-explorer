import { selectExactNodeCorrespondences } from '../data/treeViewSelectors.js';

const normalize = value =>
  typeof value === 'string' ? value.trim().toLocaleLowerCase() : '';

function uniqueByNode(candidates) {
  const nodes = new Map();
  for (const candidate of candidates || []) {
    if (!candidate?.nodeId) continue;
    const existing = nodes.get(candidate.nodeId);
    if (existing) {
      existing.evidence = [
        ...(existing.evidence || []),
        ...(candidate.evidence || []),
      ];
      existing.identifiers = [
        ...(existing.identifiers || []),
        ...(candidate.identifiers || []),
      ];
    } else {
      nodes.set(candidate.nodeId, {
        ...candidate,
        evidence: [...(candidate.evidence || [])],
        identifiers: [...(candidate.identifiers || [])],
      });
    }
  }
  return [...nodes.values()];
}

function landing(candidate, kind, method, extra = {}) {
  return {
    kind,
    nodeId: candidate.nodeId,
    method,
    evidence: {
      scientificName: candidate.scientificName || null,
      rank: candidate.rank || null,
      identifiers: candidate.identifiers || [],
      provenance: candidate.provenance || null,
      records: candidate.evidence || [],
      ...(extra.evidence || {}),
    },
    componentId: candidate.componentId || null,
    placementId: candidate.placementId || null,
    ambiguousCandidates: extra.ambiguousCandidates || [],
  };
}

function unavailable(reason, ambiguity = []) {
  return {
    kind: 'unavailable',
    nodeId: null,
    method: null,
    evidence: { reason },
    componentId: null,
    placementId: null,
    ambiguousCandidates: ambiguity,
  };
}

function ambiguous(method, candidates) {
  return {
    kind: 'ambiguous',
    nodeId: null,
    method,
    evidence: {
      candidateCount: candidates.length,
    },
    componentId: null,
    placementId: null,
    ambiguousCandidates: candidates.map(candidate => ({
      nodeId: candidate.nodeId,
      scientificName: candidate.scientificName || null,
      rank: candidate.rank || null,
      componentId: candidate.componentId || null,
      placementId: candidate.placementId || null,
    })),
  };
}

function exactLanding({
  sourceView,
  targetView,
  sourceSelection,
  candidates,
  correspondenceRecords,
  correspondenceContext,
}) {
  const matched = [];
  for (const candidate of candidates) {
    const taxonomySelection =
      sourceView.viewType === 'taxonomy' ? sourceSelection : candidate;
    const phylogenySelection =
      sourceView.viewType === 'phylogeny' ? sourceSelection : candidate;
    const result = selectExactNodeCorrespondences({
      taxonomyView:
        sourceView.viewType === 'taxonomy' ? sourceView : targetView,
      phylogenyView:
        sourceView.viewType === 'phylogeny' ? sourceView : targetView,
      taxonomyPlacementId:
        taxonomySelection.placementId || taxonomySelection.nodeId,
      phylogenyNodeId:
        phylogenySelection.nodeId,
      records: correspondenceRecords,
      context: correspondenceContext,
    });
    if (result.count > 0) {
      matched.push({ candidate, result });
    }
  }
  if (matched.length === 0) return null;
  if (matched.length !== 1 || matched[0].result.eligible !== true) {
    return ambiguous(
      'accepted_exact_correspondence',
      matched.map(item => item.candidate)
    );
  }
  return landing(
    matched[0].candidate,
    'exact',
    'accepted_exact_correspondence',
    {
      evidence: {
        correspondence: matched[0].result.match,
      },
    }
  );
}

function identifiersMatch(left, right) {
  const leftSet = new Set(
    (left || [])
      .filter(item =>
        item?.provider && item?.type && item?.value
      )
      .map(item =>
        `${normalize(item.provider)}|${normalize(item.type)}|${normalize(item.value)}`
      )
  );
  return (right || []).filter(item =>
    leftSet.has(
      `${normalize(item.provider)}|${normalize(item.type)}|${normalize(item.value)}`
    )
  );
}

function uniqueOrAmbiguous(candidates, method, kind = 'approximate') {
  if (candidates.length === 0) return null;
  if (candidates.length > 1) return ambiguous(method, candidates);
  return landing(candidates[0], kind, method);
}

function compareText(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function resolveCrossViewLanding({
  sourceView,
  targetView,
  sourceSelection,
  targetCandidates = [],
  correspondenceRecords = [],
  correspondenceContext = null,
}) {
  if (!sourceView || !targetView ||
      !['taxonomy', 'phylogeny'].includes(sourceView.viewType) ||
      !['taxonomy', 'phylogeny'].includes(targetView.viewType) ||
      sourceView.viewType === targetView.viewType ||
      !sourceSelection) {
    return unavailable('Malformed cross-view landing request');
  }
  const candidates = uniqueByNode(targetCandidates);
  const exact = exactLanding({
    sourceView,
    targetView,
    sourceSelection,
    candidates,
    correspondenceRecords,
    correspondenceContext,
  });
  if (exact) return exact;

  const stableMatches = candidates.filter(candidate =>
    identifiersMatch(sourceSelection.identifiers, candidate.identifiers).length > 0
  );
  const stableResult = uniqueOrAmbiguous(
    stableMatches,
    'shared_stable_identifier'
  );
  if (stableResult) return stableResult;

  const sourceIdentities = [
    {
      scientificName: sourceSelection.scientificName,
      rank: sourceSelection.rank,
    },
    ...(sourceSelection.classificationCandidates || []),
  ].filter(item =>
    normalize(item.scientificName) && normalize(item.rank)
  );
  if (sourceIdentities.length > 0) {
    const nameRankMatches = candidates.filter(candidate =>
      sourceIdentities.some(identity =>
        normalize(candidate.scientificName) === normalize(identity.scientificName) &&
        normalize(candidate.rank) === normalize(identity.rank)
      )
    );
    const nameRankResult = uniqueOrAmbiguous(
      nameRankMatches,
      'exact_scientific_name_and_rank'
    );
    if (nameRankResult) return nameRankResult;
  }

  const synonymMatches = [];
  const sourceSynonyms = (sourceSelection.synonyms || [])
    .filter(item => item?.acceptedTarget === true || item?.status === 'synonym')
    .map(item => ({
      name: normalize(item.scientificName || item.name),
      rank: normalize(item.rank),
      provenance: item.provenance || item,
    }))
    .filter(item => item.name);
  for (const candidate of candidates) {
    const candidateNames = [
      { name: normalize(candidate.scientificName), rank: normalize(candidate.rank) },
      ...(candidate.aliases || []).map(alias => ({
        name: normalize(alias.scientificName || alias.name),
        rank: normalize(alias.rank),
      })),
    ];
    if (candidateNames.some(candidateName =>
      sourceSynonyms.some(synonym =>
        synonym.name === candidateName.name &&
        (!synonym.rank || !candidateName.rank ||
          synonym.rank === candidateName.rank)
      )
    )) {
      synonymMatches.push(candidate);
    }
  }
  const synonymResult = uniqueOrAmbiguous(
    synonymMatches,
    'documented_accepted_synonym'
  );
  if (synonymResult) return synonymResult;

  if (sourceIdentities.length > 0) {
    const descendantMatches = candidates.filter(candidate =>
      candidate.nodeType === 'terminal' &&
      (candidate.classificationPath || []).some(pathItem =>
        sourceIdentities.some(identity =>
          normalize(pathItem.name) === normalize(identity.scientificName) &&
          normalize(pathItem.rank) === normalize(identity.rank)
        )
      )
    );
    if (descendantMatches.length > 0) {
      const deterministic = [...descendantMatches].sort((left, right) =>
        compareText(left.scientificName || '', right.scientificName || '') ||
        compareText(left.nodeId, right.nodeId)
      )[0];
      return landing(
        deterministic,
        'approximate',
        'deterministic_descendant_terminal',
        {
          evidence: {
            higherTaxon: {
              scientificName: sourceIdentities[0].scientificName,
              rank: sourceIdentities[0].rank,
            },
            candidateCount: descendantMatches.length,
            selectionRule: 'scientific-name-then-node-id',
          },
        }
      );
    }
  }
  return unavailable('No exact, stable, name/rank, synonym, or descendant match');
}

export function buildPhylogenyLandingCandidates({
  hypothesis = null,
  terminalClassifications = null,
  correspondenceEvidence = null,
  providerKey = 'col_base',
} = {}) {
  const nodes = new Map(
    (hypothesis?.nodes || []).map(node => [node.id, node])
  );
  const terminalCandidates = Object.values(
    terminalClassifications?.terminals || {}
  ).flatMap(terminal => {
    const source = terminal.sources?.[providerKey];
    const path = source?.path || [];
    const accepted = source?.accepted_scientific_name ||
      path.at(-1)?.name ||
      terminal.scientific_name;
    const ids = source?.source_record_ids || {};
    const identifiers = [
      ids.record_id
        ? {
            provider: providerKey,
            type: 'provider-source-record-id',
            value: ids.record_id,
          }
        : null,
      ...(ids.accepted_record_ids || []).map(value => ({
        provider: providerKey,
        type: 'provider-accepted-record-id',
        value,
      })),
    ].filter(Boolean);
    if (!nodes.has(terminal.taxon_id) || !accepted) return [];
    return [{
      nodeId: terminal.taxon_id,
      nodeType: 'terminal',
      scientificName: accepted,
      rank: source?.rank || path.at(-1)?.rank || 'species',
      identifiers,
      classificationPath: path.map(item => ({ ...item })),
      provenance: {
        provider: providerKey,
        release: source?.release || null,
        matchStatus: source?.match_status || null,
      },
    }];
  });
  const cladeCandidates = Object.values(
    correspondenceEvidence?.nodes || {}
  ).flatMap(nodeEvidence =>
    (nodeEvidence.correspondences || [])
      .filter(record =>
        record.provider === providerKey &&
        record.review_status === 'candidate'
      )
      .map(record => ({
        nodeId: record.mrca_node_id,
        nodeType: 'internal',
        scientificName: record.name,
        rank: record.rank,
        identifiers: [],
        classificationPath: [],
        provenance: {
          provider: record.provider,
          release: record.release,
          reviewStatus: record.review_status,
          evidenceId: record.evidence_id,
          method: record.method,
        },
        evidence: [record],
      }))
  );
  return uniqueByNode([...cladeCandidates, ...terminalCandidates]);
}

export function buildFilteredTetrapodLandingCandidates({
  hypothesis = null,
  taxonomy = null,
  correspondenceIndex = null,
} = {}) {
  const records = correspondenceIndex?.records || [];
  const taxonById = new Map(
    (taxonomy?.taxonomy || []).map(taxon => [taxon.id, taxon])
  );
  const nodeById = new Map(
    (hypothesis?.nodes || []).map(node => [node.id, node])
  );
  return uniqueByNode(records
    .filter(record =>
      record.status === 'accepted' &&
      record.relationship_type === 'terminal_representation'
    )
    .map(record => {
      const node = nodeById.get(record.phylogenyNodeId);
      const taxon = taxonById.get(node?.taxonId);
      if (!node || !taxon) return null;
      return {
        nodeId: node.id,
        nodeType: 'terminal',
        scientificName: taxon.scientificName,
        rank: 'species',
        identifiers: [
          {
            provider: 'col_base',
            type: 'provider-source-record-id',
            value: record.provenance?.providerRecordId,
          },
        ].filter(item => item.value),
        provenance: record.provenance || null,
        evidence: [record],
        placementId: record.taxonomyPlacementId,
      };
    })
    .filter(Boolean));
}

export function buildTaxonomyLandingCandidates(searchResults = []) {
  return uniqueByNode(searchResults
    .filter(result =>
      result.status === 'accepted' &&
      result.sourceStatus === 'accepted' &&
      result.navigationPlacementId &&
      result.navigationComponentId
    )
    .map(result => ({
      nodeId: result.navigationPlacementId,
      placementId: result.navigationPlacementId,
      componentId: result.navigationComponentId,
      nodeType: 'taxonomy',
      scientificName: result.name,
      rank: result.rank,
      identifiers: result.sourceRecordId
        ? [{
          provider: 'col_base',
          type: 'provider-source-record-id',
          value: result.sourceRecordId,
        }]
        : [],
      provenance: {
        sourceStatus: result.sourceStatus,
        mappingStatus: result.mappingStatus,
        usageId: result.usageId,
      },
    })));
}

export function derivePhylogenySelection({
  nodeId,
  graph,
  hypothesis,
  terminalClassifications,
  correspondenceEvidence,
  taxonomyData = null,
  correspondenceIndex = null,
  providerKey = 'col_base',
}) {
  const node = hypothesis?.nodes?.find(item => item.id === nodeId);
  if (!node) return null;
  if (node.type === 'terminal') {
    if (taxonomyData && /^tax_col_/.test(node.taxonId || '')) {
      const taxon = taxonomyData[node.taxonId];
      const correspondence = (correspondenceIndex?.records || [])
        .find(record => record.phylogenyNodeId === node.id);
      return {
        nodeId,
        nodeType: 'terminal',
        scientificName: taxon?.scientificName || node.original_name?.replaceAll('_', ' ') || null,
        rank: 'species',
        identifiers: correspondence?.provenance?.providerRecordId
          ? [{
              provider: 'col_base',
              type: 'provider-source-record-id',
              value: correspondence.provenance.providerRecordId,
            }]
          : [],
        synonyms: [],
        placementId: correspondence?.taxonomyPlacementId || null,
        provenance: correspondence?.provenance || null,
      };
    }
    const classification =
      terminalClassifications?.terminals?.[node.taxonId];
    const source = classification?.sources?.[providerKey];
    const path = source?.path || [];
    const identifiers = [];
    for (const value of [
      source?.source_record_ids?.record_id,
      ...(source?.source_record_ids?.accepted_record_ids || []),
    ]) {
      if (value) {
        identifiers.push({
          provider: providerKey,
          type: value === source?.source_record_ids?.record_id
            ? 'provider-source-record-id'
            : 'provider-accepted-record-id',
          value,
        });
      }
    }
    return {
      nodeId,
      nodeType: 'terminal',
      scientificName:
        source?.accepted_scientific_name ||
        path.at(-1)?.name ||
        classification?.scientific_name ||
        null,
      rank: source?.rank || path.at(-1)?.rank || 'species',
      identifiers,
      synonyms: [],
      classificationPath: path,
    };
  }

  const candidates = Object.values(correspondenceEvidence?.nodes?.[nodeId]?.correspondences || [])
    .filter(record =>
      record.provider === providerKey &&
      record.review_status === 'candidate'
    )
    .map(record => ({
      scientificName: record.name,
      rank: record.rank,
      candidateNodeId: nodeId,
      evidence: record,
    }));
  const descendantTerminals = [];
  const pending = [...(graph?.getChildren(nodeId) || [])];
  while (pending.length > 0) {
    const current = pending.pop();
    if (graph.getChildren(current).length === 0) {
      const terminal =
        terminalClassifications?.terminals?.[current];
      if (terminal) descendantTerminals.push(terminal);
    } else {
      pending.push(...graph.getChildren(current));
    }
  }
  return {
    nodeId,
    nodeType: 'internal',
    scientificName: candidates[0]?.scientificName || null,
    rank: candidates[0]?.rank || null,
    identifiers: [],
    synonyms: [],
    classificationCandidates: candidates,
    descendantEvidence: descendantTerminals,
  };
}


const LOWER_RANKS = new Set([
  'species',
  'subspecies',
  'variety',
  'form',
  'subform',
]);

function fnv1a32(value) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(String(value))) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export function supportsDescendantRepresentatives(rank) {
  const normalized = String(rank || '').trim().toLocaleLowerCase();
  return normalized.length > 0 && !LOWER_RANKS.has(normalized);
}

export function resolveDirectThenRepresentative({
  directImage = null,
  candidates = [],
  ...selection
}) {
  if (directImage?.silhouetteUrl || directImage?.url) {
    return { role: 'direct', representatives: [], directImage };
  }
  return {
    role: 'representative',
    directImage: null,
    representatives: selectDescendantRepresentatives({
      candidates,
      ...selection,
    }),
  };
}

function biologicalIdentity(candidate) {
  return candidate.conceptId || candidate.taxonId || candidate.placementId;
}

export function selectDescendantRepresentatives({
  ancestorId,
  candidates = [],
  count = 3,
  descendantPlacementIds = null,
} = {}) {
  const limit = Math.max(0, Math.min(12, Number(count) || 0));
  if (!ancestorId || limit === 0) return [];
  const descendantSet = descendantPlacementIds
    ? new Set(descendantPlacementIds)
    : null;
  const byBranch = new Map();
  const eligible = candidates.filter(candidate =>
    candidate?.placementId &&
    (!descendantSet || descendantSet.has(candidate.placementId)) &&
    ['accepted', 'provisional'].includes(
      candidate.usageStatus || candidate.sourceStatus
    ) &&
    candidate.outcome === 'verified_direct' &&
    candidate.validationStatus === 'valid_svg' &&
    (
      candidate.redistributionStatus === 'redistributable' ||
      candidate.redistributionStatus?.startsWith('included')
    )
  );
  for (const candidate of eligible) {
    const branchId = candidate.branchId || candidate.placementId;
    const values = byBranch.get(branchId) || [];
    values.push(candidate);
    byBranch.set(branchId, values);
  }
  const queues = [...byBranch.entries()]
    .sort(([left], [right]) =>
      fnv1a32(`${ancestorId}|${left}`) -
      fnv1a32(`${ancestorId}|${right}`)
    )
    .map(([branchId, values]) => ({
      branchId,
      values: [...values].sort((left, right) =>
        fnv1a32(`${ancestorId}|${biologicalIdentity(left)}`) -
        fnv1a32(`${ancestorId}|${biologicalIdentity(right)}`)
      ),
      index: 0,
    }));
  const selected = [];
  const seen = new Set();
  let madeProgress = true;
  while (selected.length < limit && madeProgress) {
    madeProgress = false;
    for (const queue of queues) {
      if (selected.length >= limit) break;
      while (queue.index < queue.values.length) {
        const candidate = queue.values[queue.index++];
        const identity = biologicalIdentity(candidate);
        if (!identity || seen.has(identity)) continue;
        selected.push({
          ...candidate,
          selectionRationale: `deterministic branch ${queue.branchId}`,
        });
        seen.add(identity);
        madeProgress = true;
        break;
      }
    }
  }
  return selected;
}

export function representativeCircleGeometry(
  count,
  orbitRadius,
  startAngle = -Math.PI / 2
) {
  const total = Math.max(0, Number(count) || 0);
  if (total === 0) return [];
  return Array.from({ length: total }, (_, index) => {
    const angle = startAngle + (index * Math.PI * 2) / total;
    return {
      angle,
      x: Math.cos(angle) * orbitRadius,
      y: Math.sin(angle) * orbitRadius,
    };
  });
}


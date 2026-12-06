export const MIN_SPAWN_SAFETY_DISTANCE = 0.5;
export const FORWARD_SPAWN_SPREAD_RADIANS = 50 * Math.PI / 180;
const MIN_DIRECTION_DISTANCE = 1e-6;

export function validateSpawnBounds(minimum, maximum) {
  const min = Number(minimum);
  const max = Number(maximum);
  const errors = [];
  if (!Number.isFinite(min) || min < 0) {
    errors.push('Minimum spawn displacement must be a finite non-negative value.');
  }
  if (!Number.isFinite(max) || max < 0) {
    errors.push('Maximum spawn displacement must be a finite non-negative value.');
  }
  if (Number.isFinite(min) && Number.isFinite(max)) {
    if (max < min) errors.push('Maximum spawn displacement must be greater than or equal to minimum displacement.');
    if (max === 0) errors.push('Maximum spawn displacement must be greater than zero to prevent coincident nodes.');
  }
  return errors;
}

function finitePosition(node) {
  return Number.isFinite(node?.x) && Number.isFinite(node?.y);
}

function findSpawnAnchor(node, nodeById, getParentId, positionedIds) {
  let parentId = getParentId(node.id);
  const visited = new Set([node.id]);
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = nodeById.get(parentId);
    if (parent && positionedIds.has(parentId) && finitePosition(parent)) return parent;
    parentId = getParentId(parentId);
  }
  return null;
}

function getDirectionalOrigin(node, nodeById, getParentId, positionedIds) {
  const parent = findSpawnAnchor(node, nodeById, getParentId, positionedIds);
  if (!parent || !finitePosition(parent)) return null;
  let grandparentId = getParentId(parent.id);
  let grandparent = null;
  const visited = new Set([parent.id]);
  while (grandparentId && !visited.has(grandparentId)) {
    visited.add(grandparentId);
    const candidate = nodeById.get(grandparentId);
    if (candidate && positionedIds.has(grandparentId) && finitePosition(candidate)) {
      grandparent = candidate;
      break;
    }
    grandparentId = getParentId(grandparentId);
  }
  if (!grandparent) return null;
  const dx = parent.x - grandparent.x;
  const dy = parent.y - grandparent.y;
  const preferredDistance = Math.hypot(dx, dy);
  if (!Number.isFinite(preferredDistance) || preferredDistance <= MIN_DIRECTION_DISTANCE) {
    return null;
  }
  return {
    parent,
    grandparent,
    preferredDistance,
    angle: Math.atan2(dy, dx),
  };
}

export function initializeSpawnPosition({
  node,
  nodes,
  positionedIds,
  getParentId,
  minimum = 4,
  maximum = 14,
  random = Math.random,
  fallback = { x: 0, y: 0 },
  occupiedPositions = [],
  direction = null,
  radiusOverride = null,
  canonicalNodes = nodes,
}) {
  const errors = validateSpawnBounds(minimum, maximum);
  if (errors.length) throw new RangeError(errors.join(' '));

  const nodeById = new Map(canonicalNodes.map(item => [item.id, item]));
  const anchor = findSpawnAnchor(node, nodeById, getParentId, positionedIds);
  const base = finitePosition(anchor)
    ? anchor
    : finitePosition(fallback)
      ? fallback
      : { x: 0, y: 0 };
  const effectiveMinimum = minimum > 0
    ? minimum
    : Math.min(MIN_SPAWN_SAFETY_DISTANCE, maximum);
  if (direction !== null && Number.isFinite(direction)) {
    const radius = Math.max(
      effectiveMinimum,
      Math.min(maximum, Number(radiusOverride) || effectiveMinimum)
    );
    const x = base.x + Math.cos(direction) * radius;
    const y = base.y + Math.sin(direction) * radius;
    if (Number.isFinite(x) && Number.isFinite(y)
      && Math.hypot(x - base.x, y - base.y) > 0) {
      return { x, y, anchorId: anchor?.id || null, radius, directional: true };
    }
  }

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const radiusRandom = Math.max(0, Math.min(1, Number(random()) || 0));
    const angleRandom = Math.max(0, Math.min(1, Number(random()) || 0));
    const radius = effectiveMinimum
      + (maximum - effectiveMinimum) * radiusRandom;
    const angle = angleRandom * Math.PI * 2;
    const x = base.x + Math.cos(angle) * radius;
    const y = base.y + Math.sin(angle) * radius;
    const separatedFromAnchor = Math.hypot(x - base.x, y - base.y) >= effectiveMinimum;
    const unique = occupiedPositions.every(position =>
      Math.hypot(x - position.x, y - position.y) > 1e-9
    );
    if (Number.isFinite(x) && Number.isFinite(y) && separatedFromAnchor && unique) {
      return { x, y, anchorId: anchor?.id || null, radius };
    }
  }

  const radius = Math.max(effectiveMinimum, maximum);
  const angle = occupiedPositions.length * 2.399963229728653;
  return {
    x: base.x + Math.cos(angle) * radius,
    y: base.y + Math.sin(angle) * radius,
    anchorId: anchor?.id || null,
    radius,
  };
}

export function initializeNewNodes({
  nodes,
  canonicalNodes = nodes,
  positionedIds,
  getParentId,
  minimum,
  maximum,
  random,
  fallback,
}) {
  const newlyPositioned = [];
  const nodeById = new Map(canonicalNodes.map(node => [node.id, node]));
  const occupiedPositions = nodes
    .filter(node => positionedIds.has(node.id) && finitePosition(node))
    .map(node => ({ x: node.x, y: node.y }));
  const groups = new Map();
  for (const node of nodes) {
    if (positionedIds.has(node.id)) continue;
    const anchor = findSpawnAnchor(node, nodeById, getParentId, positionedIds);
    const groupKey = anchor?.id || '__fallback__';
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(node);
  }

  for (const group of groups.values()) {
    group.sort((a, b) => a.id.localeCompare(b.id));
    const directional = getDirectionalOrigin(
      group[0],
      nodeById,
      getParentId,
      positionedIds
    );
    const count = group.length;
    const spacing = count > 1
      ? FORWARD_SPAWN_SPREAD_RADIANS / (count - 1)
      : 0;
    const startOffset = -FORWARD_SPAWN_SPREAD_RADIANS / 2;

    for (let index = 0; index < group.length; index += 1) {
      const node = group[index];
      const offset = count > 1 ? startOffset + index * spacing : 0;
      const spawn = initializeSpawnPosition({
        node,
        nodes,
        positionedIds,
        getParentId,
        minimum,
        maximum,
        random,
        fallback,
        occupiedPositions,
        direction: directional ? directional.angle + offset : null,
        radiusOverride: directional?.preferredDistance,
        canonicalNodes,
      });
      node.x = spawn.x;
      node.y = spawn.y;
      node.vx = 0;
      node.vy = 0;
      positionedIds.add(node.id);
      occupiedPositions.push({ x: node.x, y: node.y });
      newlyPositioned.push({
        node,
        ...spawn,
        grandparentId: directional?.grandparent.id || null,
        angularOffset: directional ? offset : null,
      });
    }
  }
  return newlyPositioned;
}

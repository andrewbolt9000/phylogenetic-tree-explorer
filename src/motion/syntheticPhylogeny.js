/**
 * Deterministic synthetic phylogeny and layout configurations for the Phase 1
 * motion-engine tests.
 *
 * Every age, duration and status here is invented for the harness. None of it
 * is scientific data and none of it is derived from a project dataset.
 */

import { createSeededRandom } from './seededRandom.js';

export const SYNTHETIC_ROOT_AGE_MA = 100;
export const SYNTHETIC_PX_PER_MA = 4;
const LEAF_COUNT = 100;
const MIN_EDGE_DURATION_MA = 3;
const LEAF_RADIUS = 5;
const INTERNAL_RADIUS = 4;

const PROVENANCE = Object.freeze({
  source: 'synthetic-phase1',
  note: 'Invented for motion-engine tests; not scientific data.',
});

// Fixed, deliberately incomplete records, by node or edge ordinal.
const UNRESOLVED_AGE_ORDINALS = Object.freeze([17, 64, 121]);
const CONFLICTING_AGE_ORDINAL = 88;
const INELIGIBLE_AGE_ORDINAL = 150;
const UNRESOLVED_ELAPSED_ORDINALS = Object.freeze([9, 73, 140]);

function nodeId(ordinal) {
  return `n${String(ordinal).padStart(3, '0')}`;
}

function resolved(value, extra = {}) {
  return { status: 'resolved', value, unit: 'Ma', provenance: { ...PROVENANCE, ...extra } };
}

function notResolved(status, reason, extra = {}) {
  return { status, value: null, unit: 'Ma', reason, provenance: { ...PROVENANCE }, ...extra };
}

/**
 * Builds a tree with about 200 nodes: uneven leaf partitions, some
 * three-way splits, mostly extant tips at age 0 and some extinct tips.
 */
export function createSyntheticPhylogeny(seed = 20261208) {
  const random = createSeededRandom(seed);
  const children = new Map();
  let nextOrdinal = 0;

  const build = (leafCount) => {
    const id = nodeId(nextOrdinal);
    nextOrdinal += 1;
    children.set(id, []);
    if (leafCount === 1) return id;
    const ways = leafCount >= 3 && random() < 0.15 ? 3 : 2;
    const parts = [];
    let remaining = leafCount;
    for (let part = ways; part > 1; part -= 1) {
      // Skewed sizes give both deep, comb-like clades and broad, shallow ones.
      const share = Math.max(1, Math.min(remaining - (part - 1), Math.round(remaining * random() ** 1.6)));
      parts.push(share);
      remaining -= share;
    }
    parts.push(remaining);
    for (const size of parts) children.get(id).push(build(size));
    return id;
  };
  const rootId = build(LEAF_COUNT);

  const height = new Map();
  const heightOf = (id) => {
    if (!height.has(id)) {
      const kids = children.get(id);
      height.set(id, kids.length === 0 ? 0 : 1 + Math.max(...kids.map(heightOf)));
    }
    return height.get(id);
  };
  if (heightOf(rootId) * MIN_EDGE_DURATION_MA > SYNTHETIC_ROOT_AGE_MA) {
    throw new Error('The synthetic tree is too deep for its root age.');
  }

  const age = new Map([[rootId, SYNTHETIC_ROOT_AGE_MA]]);
  const order = [rootId];
  for (let index = 0; index < order.length; index += 1) {
    const parentId = order[index];
    for (const childId of children.get(parentId)) {
      const oldest = age.get(parentId) - MIN_EDGE_DURATION_MA;
      const youngest = MIN_EDGE_DURATION_MA * heightOf(childId);
      let childAge;
      if (children.get(childId).length > 0) {
        childAge = youngest + (oldest - youngest) * random();
      } else {
        childAge = random() < 0.85 ? 0 : oldest * random();
      }
      age.set(childId, Math.round(childAge * 100) / 100);
      order.push(childId);
    }
  }

  const ordinals = [...children.keys()];
  const nodes = ordinals.map((id) => ({ id, radius: children.get(id).length === 0 ? LEAF_RADIUS : INTERNAL_RADIUS }));
  const treeEdges = [];
  for (const parentId of ordinals) {
    for (const childId of children.get(parentId)) treeEdges.push({ id: `e-${childId}`, parent: parentId, child: childId });
  }

  const ageRecords = new Map();
  ordinals.forEach((id, ordinal) => {
    if (UNRESOLVED_AGE_ORDINALS.includes(ordinal)) {
      ageRecords.set(id, notResolved('unresolved', 'Synthetic: no age estimate supplied.'));
    } else if (ordinal === CONFLICTING_AGE_ORDINAL) {
      const value = age.get(id);
      ageRecords.set(id, notResolved('conflicting', 'Synthetic: two estimates disagree.', { candidates: [value, value + 6] }));
    } else if (ordinal === INELIGIBLE_AGE_ORDINAL) {
      ageRecords.set(id, notResolved('ineligible', 'Synthetic: estimate excluded by its eligibility rule.'));
    } else {
      ageRecords.set(id, resolved(age.get(id), { quantity: 'absolute node age' }));
    }
  });

  const elapsedRecords = new Map();
  treeEdges.forEach((edge, ordinal) => {
    if (UNRESOLVED_ELAPSED_ORDINALS.includes(ordinal)) {
      elapsedRecords.set(edge.id, notResolved('unresolved', 'Synthetic: no branch duration supplied.'));
    } else {
      const duration = Math.round((age.get(edge.parent) - age.get(edge.child)) * 100) / 100;
      elapsedRecords.set(edge.id, resolved(duration, { quantity: 'elapsed branch duration' }));
    }
  });

  // Soft-only cross links between leaves of different clades.
  const leaves = ordinals.filter((id) => children.get(id).length === 0);
  const auxiliaryEdges = [[3, 61], [20, 90], [45, 97]].map(([a, b], index) => ({
    id: `aux-${index}`, source: leaves[a], target: leaves[b],
  }));

  return {
    graph: { nodes, treeEdges, auxiliaryEdges },
    rootId,
    ageRecords,
    elapsedRecords,
    trueAges: age,
  };
}

/**
 * Registered accessors for the synthetic phylogeny. `node.timeSinceRootMa` is
 * derived from two age records; it is unresolved when either input is, and its
 * provenance names both inputs.
 */
export function createSyntheticAccessorDefinitions(phylogeny) {
  const rootRecord = phylogeny.ageRecords.get(phylogeny.rootId);
  return {
    'node.ageMa': (node) => phylogeny.ageRecords.get(node.id),
    'node.timeSinceRootMa': (node) => {
      const record = phylogeny.ageRecords.get(node.id);
      if (record.status !== 'resolved' || rootRecord.status !== 'resolved') {
        const blocking = record.status !== 'resolved' ? record : rootRecord;
        return notResolved(blocking.status, `Derived from an age that is ${blocking.status}: ${blocking.reason}`);
      }
      return resolved(rootRecord.value - record.value, {
        quantity: 'time since root',
        derivedFrom: [`node.ageMa:${phylogeny.rootId}`, `node.ageMa:${node.id}`],
      });
    },
    'edge.elapsedMa': (edge) => phylogeny.elapsedRecords.get(edge.id),
  };
}

const SHARED_FORCES = Object.freeze([
  { type: 'link', distance: 30, edgeSets: ['treeWithoutHardLength', 'auxiliary'] },
  { type: 'manyBody', strength: -30 },
  { type: 'collide' },
]);

function forces() {
  return SHARED_FORCES.map((spec) => structuredClone(spec));
}

const PLANE = { plane: { type: 'cartesian', origin: { x: 0, y: 0 }, axes: {} } };

/**
 * The four Phase 1 configuration documents. They share one engine and differ
 * only in data. Time runs right to left on the rectangular X axis (older is
 * further left) and outward from the root in the radial layout, at
 * `SYNTHETIC_PX_PER_MA` px per Ma.
 */
export function createSyntheticLayoutConfigs(rootId, pxPerMa = SYNTHETIC_PX_PER_MA) {
  return {
    forceDirected: {
      version: 1,
      name: 'force-directed',
      frames: structuredClone(PLANE),
      nodeMappings: [],
      edgeMappings: [],
      unmapped: ['plane.x', 'plane.y'],
      anchor: { node: rootId, x: 0, y: 0 },
      ambiguousIntersection: 'reject',
      forces: forces(),
    },
    rectangularTime: {
      version: 1,
      name: 'rectangular-time',
      frames: {
        time: {
          type: 'cartesian',
          origin: { x: 0, y: 0 },
          axes: { x: { unit: 'Ma', pxPerUnit: pxPerMa, direction: -1 } },
        },
      },
      nodeMappings: [{ frame: 'time', coordinate: 'x', accessor: 'node.ageMa', mode: 'hard' }],
      edgeMappings: [],
      unmapped: ['time.y'],
      anchor: { node: rootId, x: -SYNTHETIC_ROOT_AGE_MA * pxPerMa, y: 0 },
      ambiguousIntersection: 'reject',
      forces: forces(),
    },
    radialTime: {
      version: 1,
      name: 'radial-time',
      frames: {
        radial: { type: 'polar', center: { x: 0, y: 0 }, radius: { unit: 'Ma', pxPerUnit: pxPerMa } },
      },
      nodeMappings: [{ frame: 'radial', coordinate: 'radius', accessor: 'node.timeSinceRootMa', mode: 'hard' }],
      edgeMappings: [],
      unmapped: ['radial.angle'],
      anchor: { node: rootId, x: 0, y: 0 },
      ambiguousIntersection: 'reject',
      forces: forces(),
    },
    temporalEdgeLength: {
      version: 1,
      name: 'temporal-edge-length',
      frames: structuredClone(PLANE),
      nodeMappings: [],
      edgeMappings: [{ property: 'length', accessor: 'edge.elapsedMa', unit: 'Ma', pxPerUnit: pxPerMa, mode: 'hard' }],
      unmapped: ['plane.x', 'plane.y'],
      anchor: { node: rootId, x: 0, y: 0 },
      ambiguousIntersection: 'reject',
      forces: forces(),
    },
  };
}

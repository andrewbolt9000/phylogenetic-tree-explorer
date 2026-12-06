import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORWARD_SPAWN_SPREAD_RADIANS,
  initializeNewNodes,
  initializeSpawnPosition,
  validateSpawnBounds,
} from './nodeSpawn.js';

const getParentId = nodes => {
  const byId = new Map(nodes.map(node => [node.id, node]));
  return id => byId.get(id)?.parentId || null;
};

function directionalFixture(childIds = ['child']) {
  return [
    { id: 'grandparent', parentId: null, x: 0, y: 0 },
    { id: 'parent', parentId: 'grandparent', x: 10, y: 0 },
    ...childIds.map(id => ({ id, parentId: 'parent' })),
  ];
}

function assertRadius(node, parent, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(Math.hypot(node.x - parent.x, node.y - parent.y) - expected) < tolerance);
}

test('one child continues directly along the incoming branch direction', () => {
  const nodes = directionalFixture();
  const [spawn] = initializeNewNodes({
    nodes,
    positionedIds: new Set(['grandparent', 'parent']),
    getParentId: getParentId(nodes),
    minimum: 4,
    maximum: 14,
  });
  assert.equal(spawn.directional, true);
  assert.equal(spawn.angularOffset, 0);
  assert.deepEqual({ x: nodes[2].x, y: nodes[2].y }, { x: 20, y: 0 });
  assertRadius(nodes[2], nodes[1], 10);
});

test('two children are symmetric around the forward direction', () => {
  const nodes = directionalFixture(['z-child', 'a-child']);
  initializeNewNodes({
    nodes,
    positionedIds: new Set(['grandparent', 'parent']),
    getParentId: getParentId(nodes),
    minimum: 4,
    maximum: 14,
  });
  const [first, second] = [nodes[3], nodes[2]];
  assert.equal(first.id, 'a-child');
  assert.equal(second.id, 'z-child');
  assertRadius(first, nodes[1], 10);
  assertRadius(second, nodes[1], 10);
  assert.ok(first.y < 0);
  assert.ok(second.y > 0);
  assert.ok(Math.abs(first.y + second.y) < 1e-9);
  assert.ok(first.x > nodes[1].x && second.x > nodes[1].x);
});

test('three children use one forward child and symmetric outer offsets', () => {
  const nodes = directionalFixture(['c', 'a', 'b']);
  const spawns = initializeNewNodes({
    nodes,
    positionedIds: new Set(['grandparent', 'parent']),
    getParentId: getParentId(nodes),
    minimum: 4,
    maximum: 14,
  });
  const byId = new Map(nodes.slice(2).map(node => [node.id, node]));
  assert.deepEqual(spawns.map(spawn => spawn.node.id), ['a', 'b', 'c']);
  assert.deepEqual({ x: byId.get('b').x, y: byId.get('b').y }, { x: 20, y: 0 });
  assert.ok(byId.get('a').y < 0);
  assert.ok(byId.get('c').y > 0);
  assert.ok(Math.abs(byId.get('a').y + byId.get('c').y) < 1e-9);
});

test('larger sibling groups have equal angular spacing and equal radii', () => {
  const nodes = directionalFixture(['e', 'd', 'b', 'a', 'c']);
  const spawns = initializeNewNodes({
    nodes,
    positionedIds: new Set(['grandparent', 'parent']),
    getParentId: getParentId(nodes),
    minimum: 4,
    maximum: 20,
  });
  assert.deepEqual(spawns.map(spawn => spawn.node.id), ['a', 'b', 'c', 'd', 'e']);
  for (const spawn of spawns) assertRadius(spawn.node, nodes[1], 10);
  const step = FORWARD_SPAWN_SPREAD_RADIANS / 4;
  spawns.slice(1).forEach((spawn, index) => {
    assert.ok(Math.abs(
      spawn.angularOffset - spawns[index].angularOffset - step
    ) < 1e-12);
  });
});

test('preferred rendered parent-grandparent distance is independently clamped', () => {
  for (const [distance, minimum, maximum, expected] of [
    [2, 4, 14, 4],
    [20, 4, 14, 14],
    [8, 4, 14, 8],
  ]) {
    const nodes = directionalFixture();
    nodes[1].x = distance;
    initializeNewNodes({
      nodes,
      positionedIds: new Set(['grandparent', 'parent']),
      getParentId: getParentId(nodes),
      minimum,
      maximum,
    });
    assertRadius(nodes[2], nodes[1], expected);
  }
});

test('deterministic topology ordering is stable across input permutations', () => {
  const run = childIds => {
    const nodes = directionalFixture(childIds);
    initializeNewNodes({
      nodes,
      positionedIds: new Set(['grandparent', 'parent']),
      getParentId: getParentId(nodes),
      minimum: 4,
      maximum: 14,
    });
    return new Map(nodes.slice(2).map(node => [node.id, { x: node.x, y: node.y }]));
  };
  assert.deepEqual(run(['c', 'a', 'b']), run(['b', 'c', 'a']));
});

test('missing, invalid, and coincident ancestor coordinates use randomized fallback', () => {
  for (const nodes of [
    [
      { id: 'parent', parentId: 'missing', x: 5, y: 5 },
      { id: 'child', parentId: 'parent' },
    ],
    [
      { id: 'grandparent', x: NaN, y: Infinity },
      { id: 'parent', parentId: 'grandparent', x: 5, y: 5 },
      { id: 'child', parentId: 'parent' },
    ],
    [
      { id: 'grandparent', x: 5, y: 5 },
      { id: 'parent', parentId: 'grandparent', x: 5, y: 5 },
      { id: 'child', parentId: 'parent' },
    ],
  ]) {
    const result = initializeSpawnPosition({
      node: nodes.at(-1),
      nodes,
      positionedIds: new Set(nodes.slice(0, -1).map(node => node.id)),
      getParentId: getParentId(nodes),
      minimum: 2,
      maximum: 2,
      random: () => 0,
    });
    assert.equal(result.directional, undefined);
    assert.equal(result.radius, 2);
    assert.ok(Number.isFinite(result.x) && Number.isFinite(result.y));
  }
});

test('compressed endpoint uses nearest positioned canonical ancestor for direction', () => {
  const nodes = [
    { id: 'root', parentId: null, x: 0, y: 0 },
    { id: 'hidden-grandparent', parentId: 'root', x: 300, y: 300 },
    { id: 'endpoint', parentId: 'hidden-grandparent', x: 10, y: 0 },
    { id: 'leaf', parentId: 'endpoint' },
  ];
  const [spawn] = initializeNewNodes({
    nodes: [nodes[0], nodes[2], nodes[3]],
    canonicalNodes: nodes,
    positionedIds: new Set(['root', 'endpoint']),
    getParentId: getParentId(nodes),
    minimum: 4,
    maximum: 14,
  });
  assert.equal(spawn.anchorId, 'endpoint');
  assert.equal(spawn.grandparentId, 'root');
  assert.equal(spawn.directional, true);
  assert.equal(spawn.radius, 10);
  assert.deepEqual({ x: nodes[3].x, y: nodes[3].y }, { x: 20, y: 0 });
});

test('zero minimum retains nonzero safety displacement in fallback', () => {
  const nodes = [{ id: 'parent', x: 0, y: 0 }, { id: 'child', parentId: 'parent' }];
  const result = initializeSpawnPosition({
    node: nodes[1],
    nodes,
    positionedIds: new Set(['parent']),
    getParentId: getParentId(nodes),
    minimum: 0,
    maximum: 0.25,
    random: () => 0,
  });
  assert.ok(result.radius > 0);
  assert.ok(Math.hypot(result.x, result.y) > 0);
});

test('invalid spawn ranges are rejected', () => {
  assert.match(validateSpawnBounds(-1, 5).join(' '), /non-negative/);
  assert.match(validateSpawnBounds(5, 4).join(' '), /greater than or equal/);
  assert.match(validateSpawnBounds(0, 0).join(' '), /greater than zero/);
});

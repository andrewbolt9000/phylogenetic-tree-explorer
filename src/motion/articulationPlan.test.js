import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePiece, buildAdjacency, buildArticulationPlan, piecesAround } from './articulationPlan.js';

const edge = (parent, child, length = 10) => ({ id: `${parent}>${child}`, parent, child, length });

/**
 *        r
 *        |
 *        a
 *      /   \
 *     b     c
 *     |     |
 *     d     e
 */
const EDGES = [edge('r', 'a'), edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'e')];
const ORDER = ['r', 'a', 'b', 'c', 'd', 'e'];
const SWEEP = EDGES.slice();

function plan(anchors, { constrained = [] } = {}) {
  return buildArticulationPlan({
    edges: EDGES,
    sweep: SWEEP,
    indexOf: (id) => ORDER.indexOf(id),
    isAnchor: (id) => anchors.includes(id),
    isFree: (id) => !constrained.includes(id),
  });
}

const placements = (result) => result.sweep.map((e) => `${e.parent}->${e.child}`);

test('with no anchor, or anchors only at the tops of their pieces, the plan is the original sweep itself', () => {
  for (const anchors of [[], ['r'], ['r', 'a']]) {
    const result = plan(anchors);
    assert.equal(result.trivial, true, anchors.join());
    assert.equal(result.sweep, SWEEP, 'the same array: trivial plans reproduce the old numerics exactly');
    assert.deepEqual(result.chains, []);
    assert.deepEqual(result.problems, []);
  }
});

test('one anchor below the top: its piece hangs from it, edges reversed toward the old root', () => {
  const result = plan(['d']);
  assert.equal(result.trivial, false);
  assert.deepEqual(placements(result), ['d->b', 'b->a', 'a->r', 'a->c', 'c->e']);
  assert.deepEqual(result.sweep.filter((e) => e.reversed).map((e) => e.id), ['b>d', 'a>b', 'r>a']);
  assert.equal(result.placement.get('r').parent, 'a');
  assert.equal(result.placement.has('d'), false, 'the anchor itself is not placed by any edge');
  // A free root above a pinned node hangs from it too.
  assert.deepEqual(placements(plan(['a'])).filter((p) => p.endsWith('->r')), ['a->r']);
});

test('two anchors: the path between them is a chain and everything else hangs from the path', () => {
  const result = plan(['r', 'e']);
  assert.equal(result.chains.length, 1);
  const [chain] = result.chains;
  assert.deepEqual(chain.path, ['r', 'a', 'c', 'e']);
  assert.deepEqual(chain.interior, ['a', 'c']);
  assert.deepEqual(chain.lengths, [10, 10, 10]);
  assert.deepEqual(chain.reach, { links: 3, total: 30, longest: 10, longestIndex: 0, minReach: 0, maxReach: 30 });
  assert.deepEqual(placements(result), ['a->b', 'b->d']);
  assert.equal(result.chainOf.get('a'), chain);
  assert.equal(result.chainOf.has('b'), false);
  assert.notEqual(result.signature, '');
  assert.equal(plan(['e', 'r']).signature, result.signature, 'the plan does not depend on how anchors were listed');
});

test('anchors cut pieces: a single edge between two anchors is a link, not a chain', () => {
  const result = plan(['a', 'b', 'e']);
  assert.deepEqual(result.chains.map((chain) => chain.path), [['a', 'c', 'e']]);
  assert.deepEqual(result.problems, []);
  assert.ok(placements(result).includes('a->b'), 'the link keeps its original direction');
});

test('three anchors in one piece and constrained chain interiors are reported, never solved', () => {
  const junction = plan(['r', 'd', 'e']);
  assert.equal(junction.problems.length, 1);
  assert.equal(junction.problems[0].code, 'IK_TOPOLOGY_UNSUPPORTED');
  assert.deepEqual(junction.problems[0].details.anchors.slice().sort(), ['d', 'e', 'r']);
  assert.deepEqual(junction.problems[0].details.nodes.slice().sort(), ['a', 'b', 'c']);
  assert.deepEqual(junction.chains, []);

  const constrained = plan(['r', 'e'], { constrained: ['c'] });
  assert.equal(constrained.problems[0].code, 'IK_NOT_AVAILABLE');
  assert.deepEqual(constrained.problems[0].details.constrained, ['c']);
  assert.deepEqual(constrained.chains, []);
});

test('piecesAround treats the node as an anchor and lists it first, one piece per incident edge', () => {
  const adjacency = buildAdjacency(EDGES);
  const pieces = piecesAround('a', adjacency, (id) => id === 'd');
  assert.equal(pieces.length, 3);
  assert.deepEqual(pieces.map((piece) => piece.anchors), [['a'], ['a', 'd'], ['a']]);
  const analysis = analyzePiece(pieces[1], () => true);
  assert.equal(analysis.kind, 'chain');
  assert.deepEqual(analysis.path.nodes, ['a', 'b', 'd']);
  assert.equal(analyzePiece(pieces[0], () => true).kind, 'anchored');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  representativeCircleGeometry,
  resolveDirectThenRepresentative,
  selectDescendantRepresentatives,
  supportsDescendantRepresentatives,
} from './DescendantRepresentativeSelector.js';

function candidate(placementId, branchId, extra = {}) {
  return {
    placementId,
    conceptId: `concept-${placementId}`,
    branchId,
    outcome: 'verified_direct',
    validationStatus: 'valid_svg',
    redistributionStatus: 'redistributable',
    usageStatus: 'accepted',
    ...extra,
  };
}

test('direct artwork wins and representative fallback requires eligible descendants', () => {
  const candidates = [candidate('descendant', 'branch')];
  assert.deepEqual(resolveDirectThenRepresentative({
    ancestorId: 'target',
    directImage: { silhouetteUrl: 'direct.svg' },
    candidates,
  }), {
    role: 'direct',
    representatives: [],
    directImage: { silhouetteUrl: 'direct.svg' },
  });
  const fallback = resolveDirectThenRepresentative({
    ancestorId: 'target',
    directImage: null,
    candidates,
  });
  assert.equal(fallback.role, 'representative');
  assert.deepEqual(fallback.representatives.map(item => item.placementId), ['descendant']);

  assert.deepEqual(selectDescendantRepresentatives({
    ancestorId: 'terminal',
    descendantPlacementIds: new Set(),
    candidates,
  }), []);
});

test('only verified, valid, redistributable candidates are eligible', () => {
  const candidates = [
    candidate('valid', 'a'),
    candidate('candidate', 'a', { outcome: 'candidate_match' }),
    candidate('ambiguous', 'a', { outcome: 'ambiguous_match' }),
    candidate('invalid', 'a', { validationStatus: 'invalid_svg' }),
    candidate('rights', 'a', {
      redistributionStatus: 'requires_rights_review',
    }),
  ];
  assert.deepEqual(
    selectDescendantRepresentatives({
      ancestorId: 'ancestor',
      candidates,
      count: 8,
    }).map(item => item.placementId),
    ['valid']
  );
});

test('noncommercial and sharealike included assessments remain eligible', () => {
  const selected = selectDescendantRepresentatives({
    ancestorId: 'ancestor',
    candidates: [
      candidate('nc', 'a', {
        redistributionStatus: 'included_noncommercial_education',
      }),
      candidate('sa', 'b', {
        redistributionStatus: 'included_noncommercial_education',
      }),
    ],
    count: 2,
  });
  assert.equal(selected.length, 2);
});

test('descendant selection is deterministic and independent of input order', () => {
  const candidates = [
    candidate('a1', 'branch-a'),
    candidate('a2', 'branch-a'),
    candidate('b1', 'branch-b'),
    candidate('c1', 'branch-c'),
  ];
  const args = {
    ancestorId: 'ancestor',
    count: 4,
  };
  assert.deepEqual(
    selectDescendantRepresentatives({ ...args, candidates }),
    selectDescendantRepresentatives({ ...args, candidates: [...candidates].reverse() })
  );
});

test('outside-subtree and synonym or unresolved usages are excluded', () => {
  const selected = selectDescendantRepresentatives({
    ancestorId: 'ancestor',
    descendantPlacementIds: ['inside', 'synonym', 'unresolved'],
    candidates: [
      candidate('inside', 'branch'),
      candidate('outside', 'branch'),
      candidate('synonym', 'branch', { usageStatus: 'synonym' }),
      candidate('unresolved', 'branch', { usageStatus: 'unresolved' }),
    ],
    count: 10,
  });
  assert.deepEqual(selected.map(item => item.placementId), ['inside']);
});

test('selection distributes across branches before filling one branch', () => {
  const selected = selectDescendantRepresentatives({
    ancestorId: 'ancestor',
    candidates: [
      candidate('a1', 'a'),
      candidate('a2', 'a'),
      candidate('b1', 'b'),
      candidate('c1', 'c'),
    ],
    count: 3,
  });
  assert.equal(new Set(selected.map(item => item.branchId)).size, 3);
});

test('changing count preserves the deterministic prefix', () => {
  const candidates = Array.from({ length: 8 }, (_, index) =>
    candidate(`leaf-${index}`, `branch-${index % 3}`)
  );
  const three = selectDescendantRepresentatives({
    ancestorId: 'ancestor',
    candidates,
    count: 3,
  });
  const six = selectDescendantRepresentatives({
    ancestorId: 'ancestor',
    candidates,
    count: 6,
  });
  assert.deepEqual(
    six.slice(0, 3),
    three
  );
});

test('duplicate concepts are not repeated and short lists remain short', () => {
  const selected = selectDescendantRepresentatives({
    ancestorId: 'ancestor',
    count: 3,
    candidates: [
      candidate('placement-a', 'a', { conceptId: 'same' }),
      candidate('placement-b', 'b', { conceptId: 'same' }),
      candidate('placement-c', 'c', { conceptId: 'different' }),
    ],
  });
  assert.equal(selected.length, 2);
  assert.equal(
    new Set(selected.map(item => item.conceptId)).size,
    2
  );
});

test('species-level and lower ranks do not receive representative circles', () => {
  for (const rank of ['species', 'subspecies', 'variety', 'form']) {
    assert.equal(supportsDescendantRepresentatives(rank), false);
  }
  assert.equal(supportsDescendantRepresentatives('genus'), true);
  assert.equal(supportsDescendantRepresentatives('order'), true);
});

test('circle geometry is centered and evenly spaced', () => {
  const points = representativeCircleGeometry(4, 20);
  assert.deepEqual(points.map(point => [
    Math.round(point.x),
    Math.round(point.y),
  ]), [
    [0, -20],
    [20, 0],
    [0, 20],
    [-20, 0],
  ]);
});


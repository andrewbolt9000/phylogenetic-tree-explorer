import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFeasibleConfiguration, buildSyntheticLayout } from './syntheticLayoutTestSupport.js';

test('force-directed: both dimensions stay with physics and only the root is anchored', (t) => {
  const { engine, report, phylogeny } = assertFeasibleConfiguration(t, 'forceDirected', {
    perTick(engine) {
      const root = engine.getNodeState('n000');
      assert.deepEqual([root.x, root.y, root.vx, root.vy], [0, 0, 0, 0]);
    },
    movedInFreeDimensions(start, end) {
      let moved = 0;
      start.forEach((state, index) => {
        if (state.id !== 'n000' && Math.abs(end[index].x - state.x) > 0.5 && Math.abs(end[index].y - state.y) > 0.5) moved += 1;
      });
      return { moved, eligible: start.length - 1 };
    },
  });
  assert.deepEqual(engine.freedomSummary().byKind, { locked: 1, free: phylogeny.graph.nodes.length - 1 });
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.summary.hardEdgeCount, 0);
});

test('the forces run in the order the configuration document lists them', () => {
  const { engine } = buildSyntheticLayout('forceDirected');
  assert.deepEqual(engine.forceOrder, ['link', 'manyBody', 'collide']);
});

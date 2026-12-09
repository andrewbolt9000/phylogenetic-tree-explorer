import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYNTHETIC_PX_PER_MA } from './syntheticPhylogeny.js';
import { assertFeasibleConfiguration } from './syntheticLayoutTestSupport.js';

test('rectangular time: resolved absolute age fixes X exactly and Y stays with physics', (t) => {
  const mappedX = new Map();
  const { engine, report, phylogeny } = assertFeasibleConfiguration(t, 'rectangularTime', {
    perTick(engine) {
      if (mappedX.size === 0) {
        for (const id of engine.nodeIds) {
          const descriptor = engine.getEffectiveDescriptor(id);
          if (descriptor.type === 'axisX') mappedX.set(id, descriptor.x);
        }
      }
      for (const [id, x] of mappedX) {
        const state = engine.getNodeState(id);
        assert.equal(state.x, x);
        assert.equal(state.vx, 0);
      }
    },
    movedInFreeDimensions(start, end, engine) {
      let moved = 0;
      let eligible = 0;
      start.forEach((state, index) => {
        if (engine.describeFreedom(state.id).kind !== 'axisX') return;
        eligible += 1;
        if (Math.abs(end[index].y - state.y) > 0.5) moved += 1;
      });
      return { moved, eligible };
    },
  });

  // x = -age * 4 px/Ma: the present is at x = 0 and the 100 Ma root at x = -400.
  for (const [id, x] of mappedX) {
    const record = phylogeny.ageRecords.get(id);
    assert.equal(record.status, 'resolved');
    assert.equal(x, 0 - record.value * SYNTHETIC_PX_PER_MA);
  }
  assert.deepEqual([engine.getNodeState('n000').x, engine.getNodeState('n000').y], [-400, 0]);

  const unmapped = report.diagnostics.filter((item) => item.code === 'UNRESOLVED_VALUE');
  assert.deepEqual(unmapped.map((item) => item.record.status).sort(), ['conflicting', 'ineligible', 'unresolved', 'unresolved', 'unresolved']);
  for (const { entity } of unmapped) {
    assert.equal(engine.describeFreedom(entity.id).kind, 'free', `${entity.id} keeps both coordinates`);
    assert.notEqual(engine.getNodeState(entity.id).x, 0, `${entity.id} was not placed at the present`);
  }
  assert.deepEqual(engine.freedomSummary().byKind, { locked: 1, axisX: mappedX.size, free: 5 });
  assert.equal(mappedX.size + 1 + 5, phylogeny.graph.nodes.length);
});

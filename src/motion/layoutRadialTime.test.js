import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYNTHETIC_PX_PER_MA } from './syntheticPhylogeny.js';
import { TIGHT_TOLERANCE, assertFeasibleConfiguration, buildSyntheticLayout } from './syntheticLayoutTestSupport.js';

test('radial time: time since the root fixes the radius exactly and the angle stays with physics', (t) => {
  const { engine, report, phylogeny } = assertFeasibleConfiguration(t, 'radialTime', {
    perTick(engine) {
      for (const id of engine.nodeIds) {
        const descriptor = engine.getEffectiveDescriptor(id);
        if (descriptor.type !== 'ring') continue;
        const state = engine.getNodeState(id);
        const distance = Math.hypot(state.x, state.y);
        assert.ok(Math.abs(distance - descriptor.radius) <= TIGHT_TOLERANCE, `${id} left its ring`);
        assert.ok(Math.abs((state.vx * state.x + state.vy * state.y) / distance) <= TIGHT_TOLERANCE, `${id} has radial velocity`);
      }
    },
    movedInFreeDimensions(start, end, engine) {
      let moved = 0;
      let eligible = 0;
      start.forEach((state, index) => {
        if (engine.describeFreedom(state.id).kind !== 'ring') return;
        eligible += 1;
        let turn = Math.abs(Math.atan2(end[index].y, end[index].x) - Math.atan2(state.y, state.x));
        turn = Math.min(turn, 2 * Math.PI - turn);
        if (turn > 0.01) moved += 1;
      });
      return { moved, eligible };
    },
  });

  for (const id of engine.nodeIds) {
    const descriptor = engine.getEffectiveDescriptor(id);
    if (descriptor.type !== 'ring') continue;
    const age = phylogeny.ageRecords.get(id).value;
    assert.equal(descriptor.radius, (100 - age) * SYNTHETIC_PX_PER_MA);
  }
  assert.equal(engine.getEffectiveDescriptor('n000').type, 'locked');
  assert.equal(report.nodes.n000.combinations[0].status, 'redundant', 'radius 0 at the centre and the anchor agree');
  const unmapped = report.diagnostics.filter((item) => item.code === 'UNRESOLVED_VALUE');
  assert.equal(unmapped.length, 5);
  for (const { entity } of unmapped) assert.equal(engine.describeFreedom(entity.id).kind, 'free');
});

test('radial time at 0.5 px/Ma cannot fit the leaves on their ring and says so', () => {
  // 100 leaves 10 px wide need 1,000 px; the 50 px leaf ring offers 314 px.
  const { engine } = buildSyntheticLayout('radialTime', { pxPerMa: 0.5 });
  const result = engine.runUntilSettled(1500);
  assert.equal(result.settled, false);
  assert.ok(engine.isCooled(), 'cooling finished; only the overlaps keep it moving');
  const overlaps = engine.measureOverlaps();
  assert.ok(overlaps.pairCount > 50 && overlaps.maxPenetration > 5, JSON.stringify({ pairs: overlaps.pairCount, max: overlaps.maxPenetration }));
  assert.ok(engine.lastResiduals.maxPositionResidual <= TIGHT_TOLERANCE, 'the rings still hold exactly');
  assert.ok(engine.predictedRemainingTravel() > 0.01);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYNTHETIC_PX_PER_MA } from './syntheticPhylogeny.js';
import { TIGHT_TOLERANCE, assertFeasibleConfiguration } from './syntheticLayoutTestSupport.js';

test('temporal edge lengths: elapsed time fixes every resolved edge and nodes turn freely about their parents', (t) => {
  let parentOf = null;
  const angleAboutParent = (snapshot, id) => {
    const child = snapshot.find((state) => state.id === id);
    const parent = snapshot.find((state) => state.id === parentOf.get(id));
    return Math.atan2(child.y - parent.y, child.x - parent.x);
  };
  const { engine, report, phylogeny } = assertFeasibleConfiguration(t, 'temporalEdgeLength', {
    perTick(engine) {
      for (const edge of engine.edgeReport()) {
        assert.ok(edge.lengthResidual <= TIGHT_TOLERANCE, `${edge.id} is ${edge.lengthResidual} px off`);
        assert.equal(edge.classification, 'articulated');
      }
    },
    movedInFreeDimensions(start, end, engine) {
      parentOf = new Map(engine.edgeReport().map((edge) => [edge.child, edge.parent]));
      let moved = 0;
      for (const id of parentOf.keys()) {
        let turn = Math.abs(angleAboutParent(end, id) - angleAboutParent(start, id));
        turn = Math.min(turn, 2 * Math.PI - turn);
        if (turn > 0.01) moved += 1;
      }
      return { moved, eligible: parentOf.size };
    },
  });

  for (const edge of engine.edgeReport()) {
    const record = phylogeny.elapsedRecords.get(edge.id);
    assert.equal(record.provenance.quantity, 'elapsed branch duration');
    assert.equal(edge.length, record.value * SYNTHETIC_PX_PER_MA);
  }
  const unresolved = report.diagnostics.filter((item) => item.code === 'UNRESOLVED_VALUE');
  assert.equal(unresolved.length, 3);
  for (const { entity } of unresolved) {
    assert.equal(entity.kind, 'edge');
    assert.equal(report.edges[entity.id].hard, false);
    assert.equal(engine.describeFreedom(report.edges[entity.id].child).kind, 'free', 'its child keeps both coordinates');
  }
  // Absolute node ages play no part here; the node mappings list is empty.
  assert.deepEqual(report.summary.mappedNodeCounts, {});
  assert.equal(report.summary.hardEdgeCount, phylogeny.graph.treeEdges.length - 3);
});

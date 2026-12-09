# Constrained-motion engine (Phases 0, 1, A1, A2, A3, A4 and A5)

**Status: experimental and isolated.** Nothing in this directory is imported by the taxonomy visualization, the phylogeny visualization, a loader, the settings system or the Pages build. It runs in Node without a DOM and uses only invented, synthetic nodes.

Phase 0 asked whether a small custom integrator can own positions, velocities and hard geometric constraints while D3 force modules supply the soft forces. Within the scope tested here, yes.

Phase 1 asks whether resolved data values can define that geometry through configuration alone. It adds a `line` constraint, Cartesian and polar frames, a compiler from data mappings to constraints, and hard parent-child edge lengths. Force-directed, rectangular time, radial time and temporal edge-length layouts of the same 189-node synthetic tree are four configuration documents compiled for one engine. All four settle with every hard constraint within 1e-9 px.

Phase A1 prepares the engine to become the production layout foundation. It adds `setGraph(nodes, edges)` for a graph that changes while the engine runs, optional operation on caller-owned node objects, and run control (`reheat`, `stop`, `resume`, tick and settled notifications) with a separate frame driver. See [Dynamic graph and runtime (Phase A1)](#dynamic-graph-and-runtime-phase-a1). It is still not connected to the application.

Phase A2 makes geometric intersection the way constraints are composed, and adds persistent user locks that can be dormant. See [Constraint composition and user locks (Phase A2)](#constraint-composition-and-user-locks-phase-a2). It is still not connected to the application, and it does not implement inverse kinematics.

Phase A3 adds interactive dragging (`beginInteraction`, `moveInteraction`, `endInteraction`) inside the existing constraint ownership model, with reach clamping and explicit reports, and a `preferDirection` rule for choosing between several valid positions of an intersection. See [Interactive constraints (Phase A3)](#interactive-constraints-phase-a3) and [Directional ambiguity](#directional-ambiguity-preferdirection). It is still not connected to the application.

Phase A4 (IK-1) adds inverse kinematics for chains of hard edges between two fixed nodes, so an interior node can be locked or dragged while every hard edge length stays exact, and a piece of the tree with one fixed node hangs from it whichever way its edges point. See [Inverse kinematics (Phase A4, IK-1)](#inverse-kinematics-phase-a4-ik-1). Junctions of three or more fixed nodes and chains through constrained nodes are reported, not solved. It is still not connected to the application.

Phase A5 measures the engine at about 189, 1,001 and 5,001 nodes and makes the optimizations the measurements justify, without changing any result: every scenario was checked to be bit for bit identical to the A4 engine. See [Performance and scalability (Phase A5)](#performance-and-scalability-phase-a5). It is still not connected to the application.

Typography follows the [documentation style](../../docs/README.md#documentation-style): prose is meant to be rendered in Jost, and code, identifiers and paths are set in a fixed-width font.

## Files

| File | Purpose |
| --- | --- |
| `motionDescriptors.js` | The six motion descriptors, their validation, projection, residual and stepping functions. |
| `constraintGeometry.js` | Line and circle intersections, edge classification and static descriptor combination (Phase 1). |
| `constraintLayers.js` | The `ConstraintConflictError` and `UnknownTemporaryConstraintError` types. |
| `constrainedMotionEngine.js` | The integrator, its tick sequence, hard parent-child edges, `setGraph`, run control and notifications. |
| `constraintComposition.js` | Folds constraints into the positions that satisfy all of them, with per-source outcomes (Phase A2). |
| `composedLayers.js` | Per-node base, anchor, temporary and lock layers composed by intersection (Phase A2). |
| `userLockStore.js` | Persistent lock store per view type and dataset, the registry, and the lock reason codes (Phase A2). |
| `lockEvaluation.js` | Pure evaluation of which locks can apply, in creation order, with structured reasons (Phase A2). |
| `chainSolver.js` | Reach and feasibility of a chain between two fixed nodes, the chain position solver (Newton, continuation, analytic singular cases) and the tridiagonal link system shared with the velocity solve (Phase A4). |
| `articulationPlan.js` | Cuts the hard-edge forest at fixed nodes into pieces, orients each piece, finds chains and reports unsupported pieces (Phase A4). |
| `solutionSelection.js` | Choosing among several valid positions: `preferDirection`, continuity and ordering, with an explanation, and direction validation (Phase A3). |
| `benchmark/` | The Phase A5 benchmark: seeded scenario generator (`scaleGraph.js`), measurement helpers (`harness.js`), the runner (`run.mjs`) and the recorded results (`results/`). Not imported by the engine, and not run by `npm test`. |
| `animationDriver.js` | Frame-based tick driver with an injected scheduler, and a manual scheduler for tests (Phase A1). The only file that names a frame scheduler. |
| `layoutCompiler.js` | Layout configuration validation and compilation into engine options (Phase 1). |
| `seededRandom.js` | The deterministic random source handed to D3 forces. |
| `syntheticMotionGraph.js` | The deterministic 50-node Phase 0 test graph. |
| `syntheticPhylogeny.js` | The deterministic 189-node Phase 1 tree, its value records, accessors and four layout documents. |
| `syntheticLayoutTestSupport.js` | Shared acceptance checks for the four layout test files. |
| `projectionTestSupport.js` | Synthetic expand/collapse projections over a persistent node pool, and production-like D3 forces, for the A1 tests. |
| `*.test.js` | 300 tests: the 255 from Phases 0 to A3 (13 revised in A4; see [Revised tests (Phase A4)](#revised-tests-phase-a4)), 3 added beside the revised ones, 30 in `chainSolver`, `articulationPlan` and `ikEngine`, and 12 in `performance.test.js` (A5: correctness of the optimizations, no timing assertions). Run by `npm test` or `node --test src/motion/*.test.js`. |

## Motion descriptors

A descriptor is a plain object. `validateMotionDescriptor` returns a frozen copy or throws `MotionDescriptorError`. Missing fields, non-finite or non-numeric values, unknown fields, unknown types and a ring radius that is not positive are all rejected; nothing is defaulted or coerced.

| Type | Representation | Degrees of freedom | Generalized coordinate |
| --- | --- | --- | --- |
| `free` | `{ type: 'free' }` | 2 | `x`, `y` |
| `axisX` | `{ type: 'axisX', x }` | 1 | `y` (X is fixed) |
| `axisY` | `{ type: 'axisY', y }` | 1 | `x` (Y is fixed) |
| `ring` | `{ type: 'ring', cx, cy, radius }` | 1 | angle about `(cx, cy)` |
| `locked` | `{ type: 'locked', x, y }` | 0 | none |
| `line` | `{ type: 'line', px, py, dx, dy }` | 1 | signed distance from `(px, py)` along the unit direction |

`MOTION_TYPES` still lists the five Phase 0 types; `SUPPORTED_MOTION_TYPES` adds `line`. A line's direction must not be the zero vector. `axisX` is the line through `(x, 0)` with direction `(0, 1)`, and `axisY` the line through `(0, y)` with direction `(1, 0)`. The line functions treat a zero direction component as exactly `+0`, so an axis-aligned `line` reproduces `axisX` or `axisY` bit for bit; a test runs the 50-node Phase 0 graph both ways for 300 ticks and compares snapshots for exact equality. `axisX` and `axisY` keep their own code paths and remain valid.

Cartesian `x`, `y`, `vx` and `vy` are the only stored state, because D3 forces read and write those fields. Generalized coordinates are derived from them when a node is stepped or inspected, so the two views cannot disagree.

## Tick sequence

`engine.tick()` performs these steps in order:

1. **Cool:** `alpha += (alphaTarget - alpha) * alphaDecay`.
2. **Apply forces** in the configured array order. After each force, every node's forbidden velocity component is removed, so the next force sees permitted motion only. With hard edges, the edge velocity projection described below follows.
3. **Damp:** `velocity *= 1 - velocityDecay`.
4. **Integrate** each node along its generalized coordinate. A ring node's angle advances by `tangentialSpeed / radius`, and its speed is carried to the new tangent direction. Edge children are integrated after all other nodes, parents first.
5. **Project positions** onto the constraint.
6. **Project velocities** at the resulting positions.
7. **Measure** residuals, stored in `engine.lastResiduals`, and the largest net velocity the forces added to any node, stored in `engine.lastForceImpulse`.

Positions and velocities are also projected once in the constructor, before any force is initialized or called. Without hard edges every step, and every result, is identical to Phase 0.

Defaults match D3: `alpha` 1, `alphaMin` 0.001, `alphaDecay` `1 - 0.001^(1/300)`, `alphaTarget` 0 and `velocityDecay` 0.4.

### Comparison with `forceSimulation.tick()`

This was measured against the installed `d3-force` 3.0.1, not assumed.

- With only `free` nodes, 300 ticks of the engine and of `forceSimulation.tick()` give identical positions, velocities and alpha. A test asserts exact equality.
- With constrained nodes the engine differs on purpose, and only when another force runs before `forceCollide`. D3 resets a pinned node only after all forces have run, so the pinned node still carries the velocity an earlier force gave it. `forceCollide` predicts each node at `x + vx`, so it computes the collision against a position the pinned node never reaches. The engine removes forbidden velocity after every force, so `forceCollide` sees a locked node where it really is.
- A test reproduces this with a locked wall at (0, 0), a free node at (12, 3) and a third free node, all of radius 10. With charge then collide, D3's wall reaches `forceCollide` with velocity (−1.772, −0.904), and the free node ends 0.5817 px from where the engine puts it after one tick. The earlier figure of 0.57 px was the largest single-axis difference over all nodes, not this Euclidean distance. With collide alone, charge alone, or collide before charge, the results are identical.
- In that test the engine's wall stays exactly at (0, 0) with zero velocity. The initial 7.631 px overlap falls to 4.506 px with the engine and 5.087 px with D3 pinning. Both leave overlap because `forceCollide` treats the wall as movable and gives it half the correction, which is then discarded. This is expected behavior, not a defect: the engine keeps its own velocity-projection semantics and does not imitate D3 pinning.

### Inspection

The engine exposes `alpha`, `tickCount`, `forceOrder`, `getNodeState(id)` (position, velocity, effective descriptor, generalized state, all layers, parent edge and freedom), `describeFreedom(id)`, `freedomSummary()`, `edgeReport()`, `edgeConflicts`, `lastResiduals`, `lastForceImpulse`, `measureResiduals()`, `measureOverlaps()`, `maxSpeed()`, `predictedRemainingTravel()`, `isCooled()` and `isSettled()`.

`lastResiduals` also reports `maxEdgeLengthResidual`, `maxEdgeVelocityResidual` and `worstEdgeId`, and `withinTolerance` covers them.

### Settled state

`isSettled()` means: if nothing external changes, no node is expected to move further than `settleDistance`. It is true when all three conditions hold:

- alpha is below `alphaMin`;
- both residuals are within tolerance;
- `predictedRemainingTravel()` is at most `settleDistance`, which defaults to the 0.01 px position tolerance.

`predictedRemainingTravel()` adds the coasting distance of the fastest node to the further distance that the latest force impulse would cause as alpha keeps cooling: `d / (1 − d) × (maxSpeed + impulse × (1 − alphaDecay) / alphaDecay)`, with `d = 1 − velocityDecay`. It is exact for damping and for forces proportional to alpha, such as `forceManyBody` and `forceLink`. For `forceCollide`, which ignores alpha, it is an estimate. A collision that is still pushing keeps the impulse, and so the bound, large. If alpha cannot decay to zero, any remaining impulse makes the bound infinite. Before the first tick, and after any constraint change, the impulse is unknown and the engine is not settled until it has ticked again.

This replaces an earlier definition that required only `maxSpeed() ≤ 0.001` px per tick. That was a defect. The synthetic graph met it at tick 372 while `forceManyBody`, still acting at alpha 1.9e-4 on nodes whose repulsion nothing balances, went on to move them 0.042 px, 4.2 times the position tolerance. Decomposing those 500 ticks:

| Run after tick 372 | Largest further movement |
| --- | --- |
| All forces | 0.04198 px |
| `forceCollide` disabled | 0.04198 px |
| `forceManyBody` disabled | 0.00147 px, the damping tail of 1.5 × the 0.00098 px per tick speed |

`forceCollide` contributed nothing; there were no overlaps before or after. With the corrected definition the graph settles at tick 435. Over 2,000 further ticks the largest movement is 0.009841 px against a prediction of 0.009841 px, and the engine never reports unsettled again. With `forceLink` added it settles at tick 454 and moves 0.009853 px against a prediction of 0.009852 px, still within 0.01 px. Settling never disables a force or relaxes a constraint.

`settleSpeed` is no longer an option. The engine rejects unknown options, so a stale `settleSpeed` is reported rather than ignored.

## Hard parent-child edges (Phase 1)

`new ConstrainedMotionEngine({ nodes, edges, forces })` accepts `edges: [{ id, parent, child, length }]`, meaning `distance(parent, child) = length` in px. Edges must form a forest: each node has at most one parent edge, and cycles are rejected. Other connections, such as auxiliary or correspondence links, belong in a soft force.

### Classification, not counting

Remaining freedom is read from the actual geometric combination, not by subtracting constraint counts. For a child whose parent is at P, `classifyEdgeGeometry` in `constraintGeometry.js` returns:

| Child constraint | Result | Freedom left |
| --- | --- | --- |
| `free` | `articulated`: the child turns about its parent | 1 |
| `locked` at P + length | `redundant`: already satisfied, accepted | 0 |
| `locked` elsewhere | `inconsistent`: rejected | — |
| line crossing the circle | `ambiguous`: two positions | 0 |
| line tangent to the circle (within 1e-6 px) | `unique`: one position | 0 |
| line missing the circle | `inconsistent` | — |
| ring centred on P with radius = length | `redundant`: keeps its ring motion | 1 |
| other ring | `ambiguous`, `unique` or `inconsistent` | 0 |

`describeFreedom(id)` reports the result per node; `freedomSummary()` counts nodes by kind and by remaining degrees of freedom.

### Rules for this phase

- In Phase 1 edges propagated from parent to child only. Since Phase A4 an edge is placed from whichever end the [articulation plan](#pieces-and-orientation) says, so a pinned child under a free parent is accepted: the parent hangs from it. The rules for pinned nodes are in [Inverse kinematics](#inverse-kinematics-phase-a4-ik-1).
- Next to a pinned node, an inconsistent neighbor constraint is rejected at construction, and in `setBaseConstraints`, `setSystemAnchor` or `addTemporaryConstraint`, with `ConstraintConflictError`. A rejected layer is rolled back.
- A child with its own line or ring under a moving parent is allowed. Its intersection is recomputed every tick.

### Positions

In each tick, edge children are handled after every other node, in a fixed sweep order: by depth from the root, then by node order. (With a non-trivial articulation plan, "parent" and "depth" are read in the plan's orientation, and chains are solved before the sweep.)

- **Articulated child:** it turns about the parent by `relative tangential speed / length`. It is then placed at exactly `length` from the parent's new position, and its velocity becomes the parent's velocity plus that tangential speed on the new tangent. The angle is taken from the current geometry with `atan2` on every tick, never accumulated, so it cannot drift. A test drives a parent along a line for 1,000 ticks while its child turns at 0.1 rad per tick; the child's angle stays within 1e-9 rad of the analytic value.
- **Child fixed by an intersection:** it is placed at the solution nearest its current position, which keeps the choice continuous; an exact tie takes the first solution in (x, y) order. It has no velocity of its own.
- **No solution:** if a moving parent removes every solution, the child stays on its own constraint at the closest approach. The edge is marked `conflict` with its residual, the event is added to `edgeConflicts`, and `withinTolerance` and `isSettled()` become false. The hard node constraint keeps priority, and nothing is hidden.

### Velocities

Edge velocity projection is exact and conserves momentum. Every node has unit mass, and each articulated edge acts as a rigid rod that can push or pull only along itself. The projected velocities are the permitted velocities closest, in kinetic energy, to what the forces produced (Gauss's principle).

1. A leaf-to-root pass gives each subtree a 2×2 effective inertia and a momentum as seen from its root.
2. A root-to-leaf pass applies the rod impulses.

The work is O(n). Tangential motion is untouched. Locked nodes, children fixed by intersections and nodes without an articulated parent edge start their own subtree, with velocity limited to their own constraint. Tests check momentum conservation (to 1e-12), energy that only decreases, orthogonality of what is removed to what is kept, and idempotence.

An earlier one-way version removed only the child's radial velocity. It was a defect:

- A parent and child pushed apart by charge or collision lost the child's reaction, so the subtree propelled itself.
- On the 189-node tree, the temporal edge-length layout then never settled. It left 245 overlaps of up to 8.1 px.
- Sharing the correction iteratively reduced this but did not remove it.
- The exact solve does, and mutation tests confirm that three tests fail if the one-way projection is restored.

### Soft links on hard edges

D3's `forceLink` splits each correction between source and target by a degree-based bias, not equally, so it is not momentum-conserving. On an edge whose hard length differs from the link distance it pushes until alpha decays. With the 30 px link force applied to every hard edge, the temporal layout jammed its dense, comb-like clades and did not settle; without it, it settles. Link forces should therefore use the `treeWithoutHardLength` edge set, as the synthetic configurations do.

## Layout configurations (Phase 1)

`layoutCompiler.js` turns a configuration document, a graph, registered accessors and force factories into engine options and a report:

```js
const { engine, report } = createLayout({ config, graph, accessors, forceFactories });
// or: const { engineOptions, report } = compileLayout(...); new ConstrainedMotionEngine(engineOptions);
```

The engine and compiler never import D3 or a production resolver. Force factories and accessors are supplied by the caller.

### Resolved values and accessors

Data reaches the compiler only through `createAccessorRegistry({ 'node.ageMa': (node, context) => record, ... })`. Names start with `node.` or `edge.`; nothing is evaluated from text. Every accessor must return a record that `validateResolvedValue` accepts:

```js
{ status: 'resolved', value: 37.5, unit: 'Ma', provenance: { ... } }
{ status: 'unresolved' | 'conflicting' | 'ineligible', value: null, unit: 'Ma', reason: '...', provenance: { ... }, candidates?: [ ... ] }
```

Only `resolved` values are mapped. Any other status, or a unit that differs from the axis unit, leaves that coordinate or edge free and adds a warning diagnostic that includes the record. Conflicting `candidates` are kept for inspection and never averaged. No value is replaced with zero and no node is dropped. Malformed records are rejected.

### Configuration document

| Field | Meaning |
| --- | --- |
| `version` | `1`. |
| `name` | Optional label. |
| `frames` | Named frames. Cartesian: `{ type: 'cartesian', origin: { x, y }, axes: { x?: axis, y?: axis } }`, where an axis is `{ unit, pxPerUnit, direction: 1 \| -1 }`. Polar: `{ type: 'polar', center: { x, y }, radius?: { unit, pxPerUnit } }`. |
| `nodeMappings` | `[{ frame, coordinate, accessor, mode: 'hard' }]`. Cartesian `x` or `y`, or polar `radius`. |
| `edgeMappings` | At most one `{ property: 'length', accessor, unit, pxPerUnit, mode: 'hard' }`, applied to tree edges. |
| `unmapped` | Every frame coordinate that is deliberately left to physics, such as `'time.y'` or `'radial.angle'`. Each coordinate must be either mapped or listed here. |
| `anchor` | `{ node, x, y }`. It must name the tree root and fixes global translation. |
| `ambiguousIntersection` | `'reject'`, `'first'` or `'last'`, for a node or edge with two possible positions. Solutions are ordered by x, then y. |
| `forces` | Ordered `[{ type, name?, edgeSets?, ... }]`. `type` selects a caller-supplied factory `(spec, { links })`. `edgeSets` chooses from `tree`, `treeWithoutHardLength` and `auxiliary`. |
| `engine` | Optional engine options, such as `seed`. It must not set `nodes`, `edges` or `forces`. |

Unknown fields, missing fields, unknown frames, accessors or force types, soft modes and angle mappings are rejected with a message naming the offending path.

### Compilation

1. **Map each value.**
   - Cartesian `x`: `origin.x + direction × value × pxPerUnit`, compiled to `axisX` so the coordinate is exact. Cartesian `y` is treated the same way and compiled to `axisY`.
   - Polar `radius`: `value × pxPerUnit`. This gives a `ring`, or the centre point as a lock when the radius is 0. A negative radius is left free with a diagnostic.
2. **Combine every source for a node**, including the anchor, with `combineDescriptors`:
   - `redundant`: one implies the other. It is accepted and reported.
   - `independent`: they meet at one point, which becomes a lock. A tangent meeting is reported as well.
   - `ambiguous`: two points, resolved by `ambiguousIntersection`. The default rule `'reject'` refuses.
   - `inconsistent`: rejected with both sources named.
3. **Compile edge lengths** as `value × pxPerUnit`. An unresolved value, a wrong unit or a non-positive length leaves the edge soft, with a diagnostic.
4. **Check each hard edge against its parent.**
   - Locked parent: the edge geometry is classified now. An inconsistent child is rejected. An ambiguous child is placed by the rule, and that position becomes its starting point.
   - Moving parent: a locked child is rejected, and a line or ring child gets a `RUNTIME_EDGE_INTERSECTION` warning.
5. **Build forces** in document order with their link sets.

The report lists every diagnostic and records each node's sources (with their records), combinations and final descriptor. It also records each edge's record and whether it is hard, plus summary counts. Diagnostic codes are `UNRESOLVED_VALUE`, `UNIT_MISMATCH`, `NEGATIVE_RADIUS`, `NON_POSITIVE_LENGTH`, `REDUNDANT_CONSTRAINT`, `TANGENT_INTERSECTION`, `AMBIGUOUS_INTERSECTION` and `RUNTIME_EDGE_INTERSECTION`.

### The four synthetic layouts

`createSyntheticLayoutConfigs(rootId)` returns four plain JSON documents. They share the same force list: soft links of 30 px on `treeWithoutHardLength` and `auxiliary` edges, many-body repulsion of −30, and collision by node radius. The scale is 4 px per Ma throughout.

| Layout | Mapping | Left to physics | Freedom of 189 nodes |
| --- | --- | --- | --- |
| Force-directed | none; root anchored at (0, 0) | `plane.x`, `plane.y` | 188 free, 1 locked |
| Rectangular time | `time.x` = absolute age, x = −4 × age (present at x = 0, the 100 Ma root at x = −400) | `time.y` | 183 on vertical lines, 5 free, 1 locked |
| Radial time | `radial.radius` = time since root, 4 px per Ma about the anchored root | `radial.angle` | 183 on rings, 5 free, 1 locked |
| Temporal edge length | edge length = elapsed branch duration, 4 px per Ma | `plane.x`, `plane.y`, subject to the edges | 185 articulated, 3 free, 1 locked |

Absolute node age (`node.ageMa`), time since the root (`node.timeSinceRootMa`, derived from two age records with both named in its provenance) and elapsed branch duration (`edge.elapsedMa`) are separate accessors and separate records. The tree has 100 leaves, 15 of them extinct, uneven clade sizes, 10 three-way splits and branch durations from 3 to 78.34 Ma. It deliberately includes 3 unresolved ages, 1 conflicting, 1 ineligible and 3 unresolved branch durations.

Measured by the tests (all 189 nodes, 300 checked ticks, then settling plus 2,000 further ticks):

| Layout | Largest residual | Free coordinate used | Settled at tick | Movement after settling | Largest overlap |
| --- | --- | --- | --- | --- | --- |
| Force-directed | 0 | 188 of 188 nodes moved in x and y | 476 | 0.00980 px | none |
| Rectangular time | 0 (x exact) | 183 of 183 moved in y | 450 | 0.00985 px | 1.2e-13 px (32 touching pairs) |
| Radial time | 1.1e-13 px | 182 of 183 turned more than 0.01 rad | 444 | 0.00978 px | 3.4e-13 px (53 touching pairs) |
| Temporal edge length | 9.7e-14 px (edges) | 185 of 185 turned about their parent | 542 | 0.00989 px | 1.4e-13 px (58 touching pairs) |

Each layout stays settled on every one of the 2,000 further ticks, D3 `forceManyBody` and `forceCollide` run on every tick, and two builds with the same document and seed give identical snapshots. The unmapped nodes are free, with diagnostics, and none is placed at the present or at the origin. Radial time at 0.5 px per Ma is a deliberately impossible case: 100 leaves 10 px wide on a ring 314 px around. It does not settle, reports more than 50 overlapping pairs deeper than 5 px, and still holds every ring exactly.

## Dynamic graph and runtime (Phase A1)

The tree system stays authoritative about which nodes and edges exist. The engine only receives the current graph and positions it. Nothing here imports rendering, DOM or timer code; a test scans the production modules to keep it that way.

### Node ownership

`nodeOwnership` is a constructor option.

| Value | Meaning |
| --- | --- |
| `'copy'` (default) | The Phase 0/1 contract: the engine keeps its own node objects and never writes the supplied ones. |
| `'caller'` | The supplied objects **are** the engine's nodes. `x`, `y`, `vx`, `vy` and `index` are written onto them in place, so a renderer that reads `node.x` always sees the engine state. Objects keep their identity across `setGraph`. |

There is no second copy of a position in `'caller'` mode: writing `node.x` is changing engine state, and `resync()` projects such an external write back onto the node's constraints. The `constraint` field on a node is read only when the node is admitted; afterwards the constraint layers own it. `fx` and `fy` are rejected (a `null` pin, which D3 leaves on unpinned nodes, is accepted) because a pin would be a second source of positional truth; other fields are left alone, so nodes may carry application data. `'copy'` stays the default because three Phase 0/1 tests rely on it (two build several engines from the same node objects and one reads its inputs after construction); a production adapter passes `'caller'`.

### `setGraph(nodes, edges, { reheat })`

Replaces the graph, keeping what survives. Nodes are matched by id.

- **Surviving nodes** keep position, velocity, anchors, temporary constraints and locks. Their entries may omit `constraint`. One that differs from the current base is a layout change: it replaces the base (`report.baseReplaced`) after being checked against the anchors, temporaries and hard edges, and every lock is re-evaluated. In `'caller'` mode a surviving id supplied as a *different* object is adopted: the engine state is copied onto it, the old object is released, and the id is listed in `adopted`.
- **New nodes** need a `constraint`, start with no user lock, and take the supplied `x`, `y`, `vx`, `vy` or a deterministic phyllotaxis position. That position comes from an admission counter that never repeats a slot, so it does not depend on the node's index.
- **Removed nodes** leave the simulation and stop being written. Their lock and temporary-constraint owners are returned in `removed`, and the lock stays in the lock store; their temporary-constraint handles become invalid.
- **Indexes.** The supplied order becomes the index order, and `node.index` is rewritten. Internal buffers are rebuilt and the integration order is recomputed.
- **Forces.** Every force's `initialize(nodes, random)` runs again against the new array, with the same seeded random source, so no force keeps an index, radius or strength computed for the old graph. A force that owns graph-shaped data can be given `{ name, force, graphChanged }`. `graphChanged({ nodes, edges, report })` runs after `initialize`, which is what lets D3's `forceLink` resolve new links: `graphChanged: ({ nodes }) => link.links(linksFor(nodes))`. D3 `forceLink` keeps object references to the nodes of its last link set, so without this hook it would silently keep links to removed nodes.
- **Edges** are replaced as a whole. An edge keeps its position unless it is new, its definition changed, or an ancestor was re-derived; only those are re-placed (`report.edges.rederived`), root to leaf, with the same rules as at construction. `report.edges` also lists `added`, `removed`, `changed` and `retained`.
- **Atomic.** Everything is validated before anything changes: node input, descriptors, the edge forest (cycles, two parents, unknown ends, non-positive lengths) and the Phase 1 edge rules against the layout, anchors and temporary constraints. A rejected graph leaves the engine and every supplied object exactly as they were. For example, an edge that would make a user-locked child follow a movable parent throws `ConstraintConflictError`; the lock is not dropped. Keeping such a lock dormant is IK work, not part of A1.
- **Velocities.** Positions of untouched survivors are bit for bit unchanged. Velocities of nodes outside any changed hard-edge component are preserved to rounding (1e-9 asserted). A component that gains or loses a node has its velocities re-projected as a whole, because attaching a new rod changes the exact energy-closest solution; they stay permitted velocities.
- After a graph change the forces count as unmeasured (`lastForceImpulse` is `Infinity`) until a tick runs, so the engine is not reported as settled. `reheat` restarts with that alpha; otherwise alpha and the run state are untouched. A `'graph'` event carries the report.

### Run control

| Operation | Effect |
| --- | --- |
| `reheat(alpha = 1)` | Sets alpha in [0, 1] and starts the run (D3's `alpha(a).restart()`). |
| `resume()` | Starts the run without changing alpha. |
| `stop()` | Stops the run; the state is kept. |
| `tick(n)` | Manual ticking, always available whether or not the engine is running. It is the only thing that advances the numerics. |
| `running`, `isSettled()`, `isCooled()` | State. A new engine is not running. |
| `on(event, listener)` | Returns the unsubscribe function. |

Events are synchronous and fire after the tick's state is committed. `'tick'` fires after every tick with `{ tickCount, alpha, settled }`. `'settled'` fires once each time the engine becomes settled, not on every tick, and is re-armed by `reheat`, `setGraph` and `resync`. `'start'` and `'stop'` fire on transitions; `'stop'` carries a reason: `requested`, `settled` or `tick-limit`. A running engine stops itself when it settles, and also after `runTickLimit` ticks (default 5,000, counted from each reheat or resume) so that an infeasible configuration cannot animate forever; it then reports `tick-limit` and `isSettled()` stays false. A listener that throws propagates out of `tick()` or `setGraph()` after the state has been committed.

### Animation driver

`createAnimationDriver(engine, { requestFrame, cancelFrame, ticksPerFrame })` runs `engine.tick()` on injected frames. The browser passes `requestAnimationFrame`, `cancelAnimationFrame`; if none is given the host globals are used and a missing host is an error, never a silent timer. The driver subscribes to `'start'`, so `reheat`, `resume` or `setGraph(..., { reheat })` wakes an idle driver, and there is no pending frame while the engine is stopped or settled. It only calls `tick()`, so frames and manual ticks give bit-for-bit identical results. `start()`, `stop()` and `dispose()` control it. `createManualFrameScheduler()` supplies a scheduler whose frames run only on `step()`.

## Constraint composition and user locks (Phase A2)

### One composition rule

Constraints on a node are always composed by geometric intersection. The Phase 0/1 *narrowing* rule (a layer added above another had to lie inside it, so `free` over a ring and `axisX` with `axisY` were rejected, and the effective descriptor was the narrowest layer) was removed in this phase. It had no use of its own: it is the special case of intersection in which only nested constraints are accepted, and intersection reports the same outcomes with more information. The Phase 0/1 tests that asserted it were revised (see below). There is no mode option; passing `constraintComposition` is an unknown-option error.

The engine always has a lock store (its own unless `lockStore` is passed), so every lock, anchor and base-replacement operation is available with default options.

**Free is a universal constraint.** It permits every position, so a `free` layer anywhere among the others is `redundant` and changes nothing, and a `free` base leaves the other layers to decide.

### Layers and precedence

Four kinds of constraint on one node are kept apart and never overwrite each other. In precedence order:

1. **Base**: the active layout's constraint, a scientific data mapping.
2. **System anchors**: named constraints such as the optional root anchor.
3. **Temporary constraints**: held by an operation (`kind`: `alignment`, `interaction` or `operation`), in the order they were added.
4. **The user lock**, the lowest layer.

Layers 1 to 3 are checked when they are added: a constraint that has no common position with the layers above it is rejected with `ConstraintConflictError` naming the source, and nothing changes. The lock is the layer that yields, so a user interaction can never overwrite a data mapping, an anchor or an operation in progress.

### Outcomes

`composeConstraints(sources, { preferred })` folds the layers in order. Compatibility comes from the Phase 1 line and circle geometry, never from counting degrees of freedom. Each step is one of:

| Outcome | Meaning | Example |
| --- | --- | --- |
| `redundant` | It permits everything already permitted. | A `free` constraint over a ring; the same line stated twice. |
| `compatible` | Strictly narrower, and inside what was permitted. | A ring, then a lock on the ring. |
| `independent` | It meets the permitted set in one position. | `axisX` with `axisY`; a tangent line and circle (also `tangent: true`). |
| `ambiguous` | It meets the permitted set in two positions. | A vertical line through a ring. |
| `inconsistent` | No position satisfies both. | Parallel distinct lines; a line missing a ring; a pin off a ring. |

The result has `ok`, a `status` (`free`, `region`, `unique` or `ambiguous`), the `effective` descriptor (always one of the existing types), every step with its source, and `solutions`. When two positions remain, they are listed in ascending (x, y) order and one is selected by the Phase 1 rule: the one nearest the node's current position, so the node does not jump between solutions, with an exact tie going to the first in (x, y) order. With no current position the first is used. A later constraint, such as a pin on one solution, can resolve the ambiguity, and one that matches no remaining solution is `inconsistent`; the result for a compatible set does not depend on source order.

**Degenerate** results are valid but remove all movement without any source pinning the node: independent constraints that cross, a tangent meeting, or an ambiguous meeting once one position is chosen. They are reported in `degenerate` with code `MOVEMENT_ELIMINATED_BY_INTERSECTION`, the sources involved and the tangent flag. An explicit pin is not degenerate. The result is applied, not rejected, so that nothing is silently reinterpreted; `describeConstraints(nodeId)` explains it.

### Persistent user locks

`UserLockStore({ viewType, datasetId })` holds the locks for one view type and dataset, and `UserLockRegistry.get(viewType, datasetId)` returns the same store each time, so rebuilding a view finds its locks. Stores are independent of each other, of the engine and of any layout. A lock record is frozen and has:

| Field | Meaning |
| --- | --- |
| `viewType`, `datasetId`, `nodeId` | The scope and the stable node id. |
| `position` | The locked `{ x, y }`. Never changed to fit. |
| `order` | Creation order. A replaced lock takes the next order, and orders are never reused. |
| `status` | `active` or `dormant`. A lock the engine has not evaluated is dormant with `NOT_EVALUATED`. |
| `dormantReason` | `{ code, message, details }`, or `null` when active. |

`serialize()` and `restore()` use plain data without status, which evaluation derives. A *remembered position* (`rememberPosition`, `recallPosition`, `placementHints`) is a placement hint kept in the same store but separately: it never constrains a node and never appears as a lock.

An engine always has a store (its own if none is passed, or `lockStore`), and `attachLockStore(store)` switches to another, for example when the dataset changes. The store the engine lets go of keeps its locks, marked `NOT_EVALUATED`.

### Lock lifecycle

A lock is created by `lockNode` (or `setUserConstraint` with a `locked` descriptor), `toggleNodeLock`, `lockAllNodes` or the lock-existing policy. It stays until `unlockNode`, `unlockAllNodes` or `store.removeLock`. It is never removed because it cannot apply.

Evaluation (`lockEvaluation.js`) is a pure function that runs again whenever the store changes, the graph changes, a base constraint or anchor changes, or a temporary constraint is added or removed. Locks are processed in creation order, and a lock applies only if it is compatible with everything already in force:

1. the node's base, anchors and temporary constraints, which outrank any user lock;
2. the hard edges. The nodes already fixed (by the layout, an alignment or an earlier-applied lock), with the new lock, cut the hard-edge forest into [pieces](#pieces-and-orientation), and every piece that meets the lock must stay solvable with every edge exact: a single edge to another fixed node must be its exact length; a chain to another fixed node must span the distance (`max(0, 2 L_max − ΣL) ≤ D ≤ ΣL`); a line- or ring-constrained neighbor of the lock in a piece that hangs from it must be able to sit at the edge length.

So an earlier compatible lock takes precedence over a later conflicting one, which stays stored but dormant. Since A4 a lock on a node whose parent can move applies through inverse kinematics, so locks no longer wait for their parents. A lock that only topology holds back (it would join three fixed nodes) is retried after the others, because a later lock can split the junction. Because positions in a lock are never edited, a dormant lock becomes active again as soon as the conditions that blocked it are gone, and the node then moves to the locked position.

| Reason code | Meaning |
| --- | --- |
| `NODE_NOT_IN_GRAPH` | The node is not in the current graph. Kept; applies when the node returns. |
| `LOCK_OFF_BASE_GEOMETRY` | The position is not on the layout's constraint, which a user lock cannot override. |
| `LOCK_CONFLICTS_WITH_ANCHOR` | It conflicts with a system anchor. |
| `LOCK_CONFLICTS_WITH_EARLIER_LOCK` | A hard edge or chain ties it to a node fixed by an earlier lock, at a distance it cannot span. |
| `LOCK_UNREACHABLE` | The distance to a fixed node exceeds the hard edge length or the chain's maximum reach (`details.excess`). |
| `LOCK_TOO_CLOSE` | The distance to a fixed node is less than the hard edge length or the chain's minimum reach (`details.shortfall`). |
| `ALIGNMENT_CONFLICT` | A temporary alignment conflicts with it, directly or through a hard edge. |
| `TEMPORARY_CONSTRAINT_CONFLICT` | A non-alignment temporary constraint conflicts with it. |
| `IK_NOT_AVAILABLE` | The chain to another fixed node passes through a node that a line or ring constrains; IK-1 solves chains of unconstrained nodes only (`details.constrained`). |
| `IK_TOPOLOGY_UNSUPPORTED` | With it, three or more fixed nodes would be joined through movable ones (`details.anchors`, `details.nodes`); IK-1 has no junction solver. |

`details` names the source, edge, neighbor, distances and the neighbor's lock where relevant. For a chain it also gives `chain` (read from the lock outward), `edgeIds`, `distance`, `minReach`, `maxReach`, `excess` and `shortfall`. The same lock gets the same reason every time.

### Operations

| Operation | Effect |
| --- | --- |
| `lockNode(id, position?)`, `unlockNode(id)`, `toggleNodeLock(id)` | Individual lock operations. A toggle is what a Cmd+Option+Click would call; it goes through the store and evaluation like any lock and returns the record, which may be dormant. Unlocking leaves the node where it is. |
| `lockAllNodes()`, `unlockAllNodes({ scope })` | Lock Existing/All and Unlock All. Locks are made parents first in one batch, with one evaluation. `scope: 'all'` (default) clears the store, including locks on absent nodes; `'present'` keeps those. |
| `setGraph(..., { lockExisting })`, `setLockExistingOnExpansion(flag)` | Lock Existing Nodes on Expansion: when nodes are added, the surviving nodes are locked at their current positions and newcomers stay unlocked. It does nothing for a collapse. |
| `setBaseConstraints(map)`, `setBaseConstraint(id, descriptor)` | Replaces layout constraints atomically without erasing locks, anchors or temporaries. A different base in `setGraph` does the same. A base that cannot coexist with an anchor, a temporary constraint or the hard edges is rejected, changing nothing. |
| `setSystemAnchor(id, name, descriptor)`, `clearSystemAnchor(id, name)` | Anchors such as the optional root anchor, kept apart from the layout, locks and temporaries. |
| `addTemporaryConstraint(id, descriptor, owner, { kind })` | Returns a handle with `displacedLocks`. Removing the handle restores the locks and changes nothing else. |
| `lockReport()`, `describeConstraints(id)` | Active and dormant locks, and every source, step outcome, ambiguity, degenerate result and lock on a node. |

The engine emits `'locks'` with `{ activated, displaced, dormant }` when a lock's status changes. `setUserConstraint` and `clearUserConstraint` are lock operations and reject any descriptor that is not a pin. A temporary or layout pin is checked against the same piece rules, and rejected with `ConstraintConflictError` (`details.code` `LOCK_UNREACHABLE`, `LOCK_TOO_CLOSE`, `IK_NOT_AVAILABLE` or `IK_TOPOLOGY_UNSUPPORTED`) when it breaks them, because it cannot be dormant.

## Interactive constraints (Phase A3)

Dragging is an operation on a node, not a lock. It follows the same ownership model as everything else: the drag adds one temporary constraint of kind `'interaction'`, a pin that follows the pointer, and removes it when the drag ends. The layout, anchors, other operations' temporary constraints and the lock are never edited.

| Call | Effect |
| --- | --- |
| `beginInteraction(nodeId)` | Pins the node where it is, so forces stop moving it. Returns `{ supported, limitation, position, freedom }`. Throws `INTERACTION_ACTIVE` if the node is already being dragged. |
| `moveInteraction(nodeId, x, y)` | Moves the pin toward (x, y) as far as the node is allowed to go, and reports what happened. Throws `NO_INTERACTION` without a begin, and `TypeError` for non-finite coordinates. |
| `endInteraction(nodeId)` | Removes the pin. Everything else is exactly as it was before the drag. The node stays where it was dropped. Locks are re-evaluated. |
| `activeInteractions` | The nodes being dragged. |

The engine emits `'interaction'` with `type` `begin`, `move`, `end` (with a `reason`) or `unsupported`. Drag state is on the caller's own node objects when `nodeOwnership: 'caller'`, as for every other engine operation; with `'copy'` the supplied objects are not written. Hard edges, ticks and forces keep working during a drag: the dragged node is a fixed point, so its hard-edge descendants follow it and the other nodes respond to it.

### What a node may do while dragged

The reachable set is the intersection, by the same geometry as A2, of:

- the node's layout constraint, system anchors and other operations' temporary constraints;
- its **active user lock**, as a hard limit: a locked node has no freedom, and a drag can neither move nor release it. A dormant lock does not limit the drag;
- for each hard-edge neighbor that is **fixed** (pinned by the layout, an anchor, another drag, or an applied lock), a circle of the edge length around it. A parent held by another drag counts as fixed;
- since A4, for each chain from the node to another fixed node, the **annulus** `minReach ≤ distance ≤ maxReach` around that node; the chain follows by inverse kinematics. A piece with no other fixed node hangs from the dragged node and follows it.

The requested position is projected to the nearest position in that set (with annuli: the unconstrained nearest point if it is inside them, else the nearest of the projections onto each boundary circle, the crossings of the node's line or ring with each boundary circle, and the crossings of boundary circles): itself when free, the nearest point of a line or ring, or the nearest of the discrete positions when the set is points (an exact tie goes to the first in (x, y) order). A request at a ring's center, which has no nearest point, is answered along the node's current direction and flagged. A subtree check then asks whether every hard edge **below** the node can still be satisfied with the node there; if not, the node goes only as far along the straight path from where it is as keeps every edge exact (a 32-step scan, then 40 bisections), so the stopping point depends on the path.

### The result

`moveInteraction` returns:

| Field | Meaning |
| --- | --- |
| `requested`, `position`, `distance` | The requested position, where the node is now, and how far apart they are. |
| `clamped`, `moved` | Whether the request was not met (more than 1e-9 px off), and whether the node changed position. |
| `reason` | `null` when met, else `{ code, message, limitedBy, details }`. |
| `freedom` | The shape of what the node could reach: `free` (2 degrees of freedom), `line` or `ring` (1), `point` or `points` (0). |
| `selection` | When the reachable set is discrete: the solutions, the one chosen, and any tie-break. |
| `degenerate` | `REQUEST_AT_RING_CENTER` when the request had no nearest point. |
| `supported` | False when the drag needs a piece IK-1 cannot solve; see below. |

The clamp reason codes: `USER_LOCK` (a lock holds the node), `LAYOUT_CONSTRAINT` (the layout, an anchor or another operation limits it), `EDGE_LENGTH` (projected onto the circle of a hard edge to a fixed neighbor), `CHAIN_REACH` (projected into the reach annulus of a chain; `details.chains` gives each chain's fixed node, path, requested distance, `minReach`, `maxReach`, `excess` or `shortfall`), `DESCENDANT_EDGE` (further movement would break an edge below it), `NO_FEASIBLE_POSITION` (its constraints have no common position, so it stays). `limitedBy` lists each limit the request violated, with its id, layer, type and residual, and the edge and neighbor for an edge. When several limits apply, the code names a lock first, then the layout, then an edge.

Hard edges, constraints and locks are never broken to follow the pointer. Positions on a hard edge are exact to 1e-9 px, which is stricter than the 1e-6 px with which Phase 1 treats a line as tangent: a drag does not stop at a position that only passes that looser test.

### Unsupported drags

Since A4 a node whose parent can move is dragged by inverse kinematics: the chain between it and the nearest fixed node bends to follow, inside the chain's reach. A drag is unsupported only when holding the node would make a piece IK-1 cannot solve: three or more fixed nodes joined through movable ones (`IK_TOPOLOGY_UNSUPPORTED`), or a chain through a line- or ring-constrained node (`IK_NOT_AVAILABLE`). Then `beginInteraction` returns `supported: false` with `limitation` (with `details.requires: 'inverse-kinematics'`, the anchors and nodes), adds no constraint, and every `moveInteraction` returns `supported: false` with the same reason and moves nothing.

If the support is lost during a drag (for example, another node's drag ends and the piece now joins three fixed nodes), the pin is removed and the interaction becomes unsupported, with an `'unsupported'` event and the `dependentsSuspended` list in the `endInteraction` result that caused it.

### Locks, other operations and the graph

- **Locks.** A drag cannot erase or displace a lock, because the lock is a limit on the drag. `beginInteraction`, `moveInteraction` and `endInteraction` never create or remove a lock. Creating one while dragging (`toggleNodeLock`, the Cmd+Option+Click action) is a separate, explicit operation through the lock store; locked at the dragged position it applies at once. A dormant lock is re-evaluated on every change, and when the drag ends: one the drag was holding back applies then, and the node returns to its locked position.
- **Other operations.** A temporary constraint added during a drag must be compatible with the layout and with the pin, otherwise it is rejected with `ConstraintConflictError`; one added before the drag limits it. Operations can be removed in any order while a drag is in progress.
- **The graph.** A graph change ends every interaction, reported in `report.interactions.ended` with the reason `GRAPH_CHANGED` or `NODE_REMOVED` and in `'interaction'` events before the `'graph'` event. The graph is validated without the drag pins, so a drag cannot cause the tree system's graph to be rejected, and a graph that is rejected for any other reason leaves the drag as it was. Call `beginInteraction` again to continue.
- **Determinism.** Nothing is random. The same engine state and the same requests give the same positions and reports, and each `endInteraction` leaves the node's base, anchors, other temporary constraints and lock record the identical objects they were.

## Directional ambiguity (`preferDirection`)

Several combinations leave more than one valid position: a line through a circle, two circles, an edge circle meeting a line or ring. `solutionSelection.js` chooses among them for node composition, hard-edge placement and the layout compiler, and explains the choice. In order:

1. `preferred-direction`, when a direction `{ x, y }` is configured: the solution furthest along it (largest dot product with the unit direction) wins. The vector's length does not matter. A zero, non-finite or malformed vector is rejected with `DirectionError` (`INVALID_DIRECTION`).
2. `nearest-to-current-position`, the Phase 1 continuity rule, which is the whole policy with no direction and breaks an exact direction tie. Alignments within 1e-9 (relative) are tied, so rounding does not decide.
3. `first-in-x-y-order`: ascending x, then y.

`stickToCurrent` makes continuity win while the node is already on one of the solutions (within 1e-6 px), so the direction picks an initial solution but never flips a settled node.

| Where | How |
| --- | --- |
| `composeConstraints(sources, { preferDirection, stickToCurrent })` | A node's layers. `selection` carries `policy`, `direction`, `candidates` with their alignments, `tieBreak`, `selectedIndex` and a `reason`. |
| `new ConstrainedMotionEngine({ preferDirection })`, `setDirectionPreference(id, direction, { stickToCurrent })`, `getDirectionPreference(id)` | The engine default and a per-node override (null removes it). Applied at once to the node's layers and its hard parent edge. A node's preference is dropped when it leaves the graph. |
| `edgeReport()[i].selection` | The explanation for an ambiguous hard edge. |
| Layout configuration `preferDirection` (optional) | Decides compile-time ambiguity between `first` and `last`; `reject` still rejects. The diagnostic carries `selection`. |

Without a direction nothing changes: existing placements and their explanations are the same. A drag over a discrete reachable set picks the position nearest the *requested* position, not the preferred direction: that is the user's intent.

## Inverse kinematics (Phase A4, IK-1)

IK-1 lets the hard-edge tree move like an articulated linkage when some of its nodes are fixed. It does not change the tree, any edge length, or any constraint: it decides only how the nodes that can move are placed so that every hard edge stays exact.

### Pieces and orientation

A node is **fixed** when its effective constraint is a point: a layout pin, a system anchor, a temporary pin (an alignment, an operation or a drag) or an applied lock. Fixed nodes cut the hard-edge forest into **pieces**: maximal sets of edges joined through movable nodes, with the fixed nodes at their borders (`articulationPlan.js`). What a piece does depends only on how many fixed nodes it has:

| Fixed nodes | Piece | Motion |
| --- | --- | --- |
| 0 | `hanging` | As in Phase 1: every node hangs from the piece's root. |
| 1 | `anchored` | Edges are oriented away from the fixed node, so a locked leaf carries its ancestors like a pendulum, and a locked interior node carries both its subtree and the path above it. |
| 2, one edge apart | `link` | The two ends are checked against the edge length, as in Phase 1. |
| 2, further apart | `chain` | The path between them is solved by inverse kinematics each tick; everything else in the piece hangs from the path. |
| 3 or more | unsupported | `IK_TOPOLOGY_UNSUPPORTED`; a junction solver is not part of IK-1. |

A chain whose interior node is constrained to a line or ring is also unsupported (`IK_NOT_AVAILABLE`). Orientation says only which end of an edge is placed from the other; edge ids, `edgeReport()` and `getNodeState().parentEdge` keep the tree's own parent and child. `describeFreedom` reports `parent` in the plan's orientation and `reversed: true` for an edge placed from its child. A plan with no chain and no reversed edge is **trivial**: the engine then uses the Phase 1 sweep array itself, so earlier behavior is reproduced bit for bit. The plan is rebuilt whenever constraints, locks or the graph change, never during a tick.

### Feasibility

For links L₁…Lₙ between fixed nodes D apart, the chain can be closed if and only if

  max(0, 2 L_max − ΣL) ≤ D ≤ ΣL

(the polygon inequality). The upper bound is full extension; the lower bound is positive only when one link is longer than all the others together, and the chain then folds back. `classifyChainDistance` returns `feasible`, `unreachable` (with `excess`) or `too-close` (with `shortfall`), and marks the singular configurations: `extended` at ΣL, `folded` at a positive minimum, `coincident` for two equal links on coincident anchors. Within 1e-6 of ΣL of a bound it reports `nearSingular`. Lock evaluation, layout and temporary pins and interactions all use this test.

### Positions

The interior of each chain is placed by `solveChain` with the anchors held:

- **Singular distance** (within the edge tolerance of a bound): placed analytically on the line between the anchors. At full extension every link points from one anchor to the other; when folded the longest link points toward the far anchor and the others back.
- **Two links:** the elbow is a circle–circle intersection, chosen by the node's `preferDirection` if any, else continuity with its current position; a straight start keeps the side the chain was last bent to.
- **Three or more links:** damped Newton on cₖ = |pₖ₊₁ − pₖ| − Lₖ. Each step is the smallest change that removes the linearized error, d = −Jᵀ(JJᵀ)⁻¹c, so from a nearby start it converges quadratically to the nearby solution and the branch is kept. JJᵀ is symmetric tridiagonal (each node touches two links) and is solved in O(n) by the Thomas algorithm with one step of iterative refinement. A backtracking line search on Σcₖ² guards each step.
- **Large changes** (a new lock or anchor far away): continuation. The configuration the current interior realizes is closed by virtual endpoints, and the anchor separation is moved to the target in polar form (distance and angle interpolated, so it stays feasible), with a rigid rotation as each step's warm start, Newton at each step, and step halving when a step fails.
- **No usable start** (collinear, or continuation failed): the chain is bent onto a circular arc on a deterministic side (the remembered bend, else `preferDirection`, else positive), then Newton; FABRIK is the last resort, followed by Newton.

A result is accepted only with every link within the edge tolerance. Otherwise the solve is reported as `IK_NOT_CONVERGED` in `articulationReport()` and as an edge conflict for each link, and the chain is never treated as satisfied. Lock evaluation and interaction limits make that case unreachable for feasible input; no test produces it.

### Within a tick

1. Forces run; after each, velocities are projected (below).
2. Nodes with no placement edge step along their own constraint. Chain interiors are free, so they step to their force-predicted positions.
3. Every chain is projected from those predicted positions onto its link constraints with its anchors fixed (Newton, warm-started; usually one or two iterations).
4. Everything else is placed in the oriented sweep, as in Phase 1.
5. When chains exist, velocities are projected once more onto the tangent space of the new configuration.

D3 forces therefore act on every node, including chain interiors and their subtrees; the projection only removes what the edges forbid.

### Velocities

The Phase 1 two-pass solve is kept, read in the plan's orientation. Between the passes, each chain interior is solved together: with Mᵢ the 2×2 effective inertia of interior node i and everything hanging from it, and v_freeᵢ = Mᵢ⁻¹pᵢ, the permitted velocity is

  v = v_free + M⁻¹Jᵀλ, with (J M⁻¹ Jᵀ) λ = −J v_free,

where row k of J is uₖ·(vₖ₊₁ − vₖ) and the anchors' velocity is zero. J M⁻¹ Jᵀ is tridiagonal, so this is O(n) (`solveLinkSystem`). It is Gauss's principle again: the kinetic-energy-nearest permitted velocity. A chain that is rigid (two links, a singular distance, or within the near-singular band) has zero interior velocity, and `describeFreedom` says why (`rigidReason`: `two-link`, `singular-extended`, `singular-folded`, `singular-coincident`, `near-singular-*`). The near-singular freeze is a numerical safeguard: there the link system is nearly singular and any motion along the chain is of order √(slack).

Tests check, with chains and hanging subtrees present: kinetic energy never increases; what is removed is orthogonal to what is kept; the result satisfies every link and is idempotent; a velocity the chain permits (a finite difference between two exact configurations) passes through unchanged; angular momentum about the single fixed node of an anchored piece is conserved; linear and angular momentum of an unanchored tree are conserved. (With two fixed nodes neither momentum is conserved, and no test claims it.)

### Locks, pins and drags

- **Locks:** see [Lock lifecycle](#lock-lifecycle). A lock reachable through a chain applies at once, in any click order; an earlier lock wins over a later one at an incompatible distance.
- **Layout, anchor and temporary pins** are checked against the same rules when added, and rejected if they break them.
- **Drags:** the dragged node is a fixed node, so each chain to another fixed node limits it by its annulus (`CHAIN_REACH`), and the chain follows the pointer exactly. Dragging a chain's interior node splits the chain in two.
- **Inspection:** `articulationReport()` lists each chain (anchors, path, links, lengths, current distance and reach classification, rigid state, last solve: method, iterations, continuation steps, residual), the reversed edges, the unsupported pieces, and running statistics (`solves`, `iterations`, `maxIterations`, `steps`, `maxResidual`, `failures`, `rigid`).

### Tolerances

| Quantity | Value |
| --- | --- |
| Accepted link residual | max(1e-9 px, 64 ε × largest coordinate) (`edgeTolerance`): 1e-9 px up to about 7 × 10⁴ px; beyond that, double precision cannot represent 1e-9 px. |
| Newton target | 1e-3 × the accepted residual, or 16 ε × scale, whichever is larger. |
| Singular band | Within the accepted residual of a reach bound: analytic collinear placement. |
| Near-singular band | Within 1e-6 × ΣL of a bound: rigid for velocities. |
| Continuation step | At most π/12 rad of rotation and 5% of ΣL of separation change, halved up to 16 times. |
| Limits | 60 Newton iterations per solve, 50 line-search halvings, 5,000 FABRIK sweeps. |

### Convergence and performance

Measured in Node 22 on one machine, with D3 many-body and collision forces, 2,000 ticks with reheats:

| Links | Nodes | Hanging subtrees | ms per tick, no chain | ms per tick, chain | Mean / max Newton iterations per tick | Largest residual |
| --- | --- | --- | --- | --- | --- | --- |
| 6 | 7 | no | 0.098 | 0.158 | 1.26 / 8 | 9.2e-13 px |
| 6 | 12 | yes | 0.083 | 0.181 | 0.79 / 8 | 1.0e-12 px |
| 40 | 41 | no | 0.258 | 0.420 | 1.43 / 39 | 2.1e-12 px |
| 40 | 80 | yes | 0.911 | 0.976 | 2.09 / 39 | 2.1e-12 px |

The maximum iteration counts come from the initial lock, solved by continuation; per-tick projections take one or two. Dragging the end of a 40-link chain around its whole reach costs about 1.8 ms per move (2,389 Newton iterations and 532 continuation steps over 500 moves). No solve failed. The 2,000-tick stability test (6 and 40 links, hanging subtrees, D3 forces, velocity kicks, relocks, an extra lock and a 200-tick drag) keeps every edge within 1e-9 px on every tick, with no edge conflict.

## Performance and scalability (Phase A5)

This phase measures the engine and optimizes only where a profile showed a worthwhile gain. Hard constraints, velocity projection, constraint ownership, locks, IK stability, determinism, dynamic-graph state and settling diagnostics are unchanged. Every optimized scenario produces the same bits as the A4 engine (see [Verification](#a5-verification)).

### Methodology

| Item | Value |
| --- | --- |
| Machine | Intel Core i5-8259U (4 cores, 8 threads, 2.3 GHz), 8 GiB, macOS (Darwin 24.6.0, x64). An ordinary laptop that was also running an editor and browser tabs, so background load is real: p95 is often 2 to 3 times the median. |
| Runtime | Node v22.23.4 (V8 12.4.254.21-node.57), d3-force 3.0.1, no browser. Browser timing is untested. |
| Seed | 20261208 for the tree and the engine. `node` is started with `--expose-gc` (and, for allocation, a large young generation so that no scavenge runs inside the window). |
| Trees | A seeded Yule-like binary tree (`benchmark/scaleGraph.js`): 189, 1,001 and 5,001 nodes (95, 501 and 2,501 leaves; heights 11, 18 and 27). Ages run from 100 Ma at the root, with 85% of tips extant. The scale is 4 px/Ma at 189 nodes and the tips of the oldest clade are spaced 14 px apart on a ring at larger sizes (11.16 and 55.73 px/Ma). All of it is invented. |
| Forces | D3 `forceManyBody` (strength −30, theta 0.9), `forceCollide` (node radius, 1 iteration) and, where soft links apply, `forceLink` (distance 30), always in that order. |
| Engine | `nodeOwnership: 'caller'`, `alphaTarget: 0.3`, so alpha stays high and every tick does full work. After `reheat(1)` the engine is warmed (300, 100 or 20 ticks at 189, 1,001 or 5,001 nodes) and then 500, 200 or 60 ticks are timed one by one with `performance.now()`. |
| Statistics | Mean, median and nearest-rank p95 (and p99, min, max in the JSON) over the timed ticks. Operations are repeated 2 to 100 times; counts are in the JSON. The median is the headline number because of the background load. |
| Split | Each D3 force is wrapped to time its own calls; the engine overhead of a tick is the tick time minus the sum of the force times. It covers velocity projection after each force, integration, edge projection, IK, residual measurement and settling checks. |
| Profile | V8's sampling profiler (200 µs) over 40 to 150 ticks, grouped by function. D3's `dist/d3-force.mjs` is attributed to `forceManyBody`, `forceCollide` or `forceLink` by line. The profiler itself costs time, so profile totals exceed the timed ticks. |
| Allocation | Heap growth over a window in which no collection ran (checked). D3 and the engine are measured together, and the engine alone with no forces. Steady state needs a long warm-up: V8 boxes numbers until a function is optimized. |
| Correctness | Kept separate from timing. `performance.test.js` asserts no wall-clock time. |

Reproduce:

```
node --expose-gc src/motion/benchmark/run.mjs --mode ticks,ops,dynamic,profile,stability --out after.json
node --expose-gc --min-semi-space-size=512 --max-semi-space-size=1024 src/motion/benchmark/run.mjs --mode alloc
node --expose-gc src/motion/benchmark/run.mjs --mode d3options
```

`--sizes`, `--scenarios`, `--seed` and `--quick` are accepted. The recorded runs are in `benchmark/results/`: `a5-baseline.json` (the A4 engine), `a5-after.json`, `a5-alloc.json` and `a5-d3options.json`.

### Scenarios

| Scenario | What it is |
| --- | --- |
| `force` | Root locked at the origin, every other node free; soft tree links. |
| `cartesian` | Rectangular time: `axisX` at −px × age for every node, y free; root locked. |
| `radial` | Radial time: every node on a ring of radius time-since-root, angle free; root locked. |
| `temporal` | Every tree edge a hard edge of elapsed duration; nodes free; root locked; no soft links. |
| `locks` | `force` with about 5% of nodes locked (12, 62 and 277 locks). |
| `chains` | `temporal` with locks on every fourth node of two root-to-leaf spines: IK chains of four links between locks (4, 8 and 11 chains), every other branch hanging from them. |
| `mixed` | 90% ring nodes and 10% free; every fourth edge hard where its ends allow it (37, 229 and 1,109 hard edges), the rest soft links; about 3% of nodes locked (4, 23 and 98 locks). |
| dynamic | A tree 18% larger than the visible graph; about 8% of the nodes appear in an expand and disappear in a collapse through `setGraph`, for `force`, `force` with lock-existing, `temporal` and `mixed`. |

### Cost of a tick

Milliseconds per tick. "Engine before" is the A4 engine measured in the same way.

| Nodes | Scenario | Tick mean / median / p95 | D3 forces mean / median | Engine mean / median | Engine median before → after |
| --- | --- | --- | --- | --- | --- |
| 189 | force | 3.8 / 2.1 / 11.3 | 3.7 / 2.0 | 0.17 / 0.06 | 0.09 → 0.06 |
| 189 | cartesian | 4.1 / 2.2 / 16.2 | 3.9 / 2.1 | 0.24 / 0.09 | 0.12 → 0.09 |
| 189 | radial | 3.1 / 1.9 / 8.6 | 2.6 / 1.6 | 0.50 / 0.23 | 0.26 → 0.23 |
| 189 | temporal | 3.5 / 2.0 / 13.0 | 3.1 / 1.7 | 0.48 / 0.24 | 0.40 → 0.24 |
| 189 | locks | 2.6 / 1.7 / 8.7 | 2.5 / 1.6 | 0.10 / 0.07 | 0.13 → 0.07 |
| 189 | chains | 3.4 / 2.0 / 11.5 | 2.5 / 1.5 | 0.94 / 0.43 | 0.69 → 0.43 |
| 189 | mixed | 3.0 / 1.9 / 9.7 | 2.2 / 1.4 | 0.74 / 0.42 | 0.61 → 0.42 |
| 1,001 | force | 20.0 / 19.5 / 33.4 | 19.5 / 18.9 | 0.50 / 0.31 | 0.75 → 0.31 |
| 1,001 | cartesian | 19.6 / 19.1 / 31.0 | 19.0 / 18.4 | 0.63 / 0.43 | 0.94 → 0.43 |
| 1,001 | radial | 23.9 / 21.8 / 43.4 | 21.9 / 20.0 | 2.02 / 1.17 | 1.46 → 1.17 |
| 1,001 | temporal | 30.2 / 23.1 / 76.6 | 26.5 / 20.1 | 3.71 / 2.12 | 4.51 → 2.12 |
| 1,001 | locks | 32.1 / 16.2 / 125.7 | 30.6 / 15.3 | 1.44 / 0.37 | 0.81 → 0.37 |
| 1,001 | chains | 17.8 / 17.8 / 29.0 | 14.5 / 13.5 | 3.23 / 2.13 | 10.59 → 2.13 |
| 1,001 | mixed | 23.6 / 22.5 / 38.6 | 19.3 / 18.7 | 4.29 / 2.84 | 6.83 → 2.84 |
| 5,001 | force | 103.2 / 95.4 / 146.8 | 101.1 / 92.0 | 2.16 / 1.63 | 6.79 → 1.63 |
| 5,001 | cartesian | 163.3 / 157.6 / 214.3 | 159.5 / 155.2 | 3.72 / 2.69 | 4.99 → 2.69 |
| 5,001 | radial | 124.7 / 122.3 / 155.9 | 116.8 / 113.8 | 7.88 / 5.71 | 13.17 → 5.71 |
| 5,001 | temporal | 138.7 / 133.4 / 185.7 | 121.6 / 116.2 | 17.10 / 16.37 | 108.79 → 16.37 |
| 5,001 | locks | 134.9 / 128.8 / 176.2 | 130.7 / 126.4 | 4.15 / 2.36 | 5.86 → 2.36 |
| 5,001 | chains | 148.2 / 141.5 / 196.3 | 126.4 / 120.2 | 21.77 / 20.50 | 58.12 → 20.50 |
| 5,001 | mixed | 151.7 / 138.3 / 243.0 | 130.6 / 119.1 | 21.19 / 18.46 | 34.43 → 18.46 |

The D3 columns are the same code in both runs; their differences between the two runs of the benchmark (and between scenarios) are the background load and the different layouts D3 sees. At 5,001 nodes the force-directed scenario splits into `forceManyBody` 76.5 ms mean (69.0 median), `forceCollide` 24.1 ms mean (22.6 median) and `forceLink` 0.5 ms; at 1,001 nodes 14.9 and 4.5 ms; at 189 nodes 2.5 and 1.1 ms.

### Cost by operation

Median ms (mean / p95 in the JSON). A4 → A5.

| Operation | 1,001 nodes | 5,001 nodes |
| --- | --- | --- |
| `measureResiduals` (runs every tick) | 0.27 → 0.33 | 2.08 → 1.46 |
| `lockReport`, `articulationReport` | < 0.02 | < 0.1 |
| `isSettled` / `predictedRemainingTravel` (`isSettled` returns at once until the engine has cooled) | 0.09 | 0.46 |
| `snapshot` | 0.04 → 0.05 | 0.30 → 0.25 |
| `edgeReport` | 0.33 → 0.38 | 1.68 → 2.11 |
| `freedomSummary` | 0.33 → 0.47 | 1.14 → 1.48 |
| **`measureOverlaps`** (diagnostic) | **88.9 → 2.5** | **1,813 → 28.0** |
| `setBaseConstraints` on every node | 31.3 → 16.9 | 70.1 → 102.3 (noisy: mean 122.9 → 107.8) |
| `setBaseConstraint` on one node | 0.53 → 0.46 | 3.44 → 1.90 |
| `lockNode` / `unlockNode` / `toggleNodeLock` (graph without hard edges) | 0.9 / 0.6 / 0.7 → 0.9 / 0.9 / 0.8 | 4.7 / 2.5 / 2.6 → 3.6 / 3.5 / 3.4 |
| `lockAllNodes` / `unlockAllNodes` | 29.3 / 10.9 → 25.0 / 3.5 | 174 / 84 → 141 / 36 |
| **`lockNode` on a chain node** (hard edges) | **63.1 → 8.8** | **174 → 84.7** |
| **`unlockNode` on a chain node** | **21.0 → 13.2** | **158.8 → 72.2** |
| **`beginInteraction`** (hard edges) | **33.1 → 9.8** | **164 → 71.9** |
| **`moveInteraction`** (hard edges, chain interior) | **24.9 → 4.1** | **173.7 → 28.1** |
| `endInteraction` (hard edges) | 26.4 → 9.8 | 188 → 58.6 |
| `setGraph` expand / collapse, hard edges (`temporal`) | 29.6 / 21.3 → 13.6 / 12.3 | 203.7 / 198.8 → 110.4 / 95.9 |
| `setGraph` expand / collapse, `mixed` | 17.4 / 12.7 → 10.4 / 11.2 | 65.2 / 66.3 → 73.6 / 52.9 |
| `setGraph` expand / collapse, no hard edges (`force`) | 5.1 / 2.9 → 4.1 / 6.5 | 23.2 / 19.6 → 32.8 / 33.4 (noise: no change here; see below) |
| `setGraph` expand with lock-existing (`force`) | 26.2 → 24.7 | 144 → 157 |
| D3 force re-initialization per graph change | charge 0.7, collide 0.01, link 0.6 + 1.4 (hook) | charge 0.1, collide 0.04, link 2.8 + 4.4 (hook) |
| Engine share of a tick with chains / the same graph without locks (tick time minus D3) | 2.1 / 1.2 (isolated A/B) | 20.5 / 16.4 |

Isolated, alternating A4/A5 runs (one engine per process, which cancels the background load) at 5,001 nodes with hard edges, medians over three process pairs: `moveInteraction` 119 to 190 ms → 13 to 19 ms; `beginInteraction` 186 to 251 ms → 50 to 55 ms; `lockNode` 65 to 134 ms → 41 to 58 ms; `setGraph` expand 185 to 615 ms → 93 to 182 ms. The `setGraph` times without hard edges are the same code in both versions.

A tick also calls the force re-initialization hooks you give the engine. The `link` hook in this benchmark rebuilds the soft links of the visible nodes, 4 to 6 ms at 5,001 nodes; it is application code and is not counted against the engine.

### Where a 5,001-node tick goes

From the profile (ms per tick, profiler overhead included; share of the profiled total):

| | `force` | `radial` | `temporal` | `chains` | `mixed` |
| --- | --- | --- | --- | --- | --- |
| D3 `forceManyBody` | 74.9 (57%) | 76.3 (52%) | 79.9 (51%) | 77.6 (50%) | 100.4 (50%) |
| D3 `forceCollide` | 21.6 (16%) | 22.6 (16%) | 23.2 (15%) | 22.5 (15%) | 30.3 (15%) |
| D3 quadtree | 8.5 (6%) | 7.9 (5%) | 6.8 (4%) | 9.8 (6%) | 9.1 (5%) |
| Garbage collection | 10.7 (8%) | 14.1 (10%) | 12.6 (8%) | 11.0 (7%) | 17.3 (9%) |
| Engine | 6.2 (5%) | 9.6 (7%) | 26.1 (17%) | 23.9 (16%) | 28.9 (14%) |

Before A5 the engine was 30% of a `temporal` tick (75.8 of 252.6 ms), against 17% now. The engine's own cost is now dominated by `_solveEdgeVelocities` (about 10 ms at 5,001 nodes with hard edges, run after every force and once more with chains), `tick` (6 ms), `_stepEdgeChild` (5 ms) and `measureResiduals` (3 ms).

### Memory and garbage collection

Allocation per tick, 5,001 nodes, steady state (KiB):

| Scenario | Engine alone, A4 | Engine alone, A5 | D3 and engine together, A5 |
| --- | --- | --- | --- |
| `force` | 2,749 | 561 | 92,170 |
| `cartesian` | 2,391 | 445 | 101,040 |
| `radial` | 4,323 | 1,992 | 99,700 |
| `temporal` | 1,507 | 778 | 102,070 |
| `chains` | 3,101 | 1,045 | 101,590 |
| `mixed` | 2,453 | 258 | 109,320 |

D3 allocates about 90 to 107 MiB per tick at 5,001 nodes (about 15 MiB at 1,001 and 2 to 3 MiB at 189): the quadtrees that `forceManyBody` and `forceCollide` rebuild every tick. The engine is now at most 2% of that. The effect shows as collections: 5.6 to 6.1 per tick at 5,001 nodes (0.9 at 1,001; 0.1 to 0.2 at 189), costing 9 to 14 ms per tick at 5,001 nodes, 1 to 2 ms at 1,001 and under 0.5 ms at 189. At 5,001 nodes garbage collection is 8 to 10% of a tick and it is D3's.

What is left in the engine's allocation is mostly `Math.hypot`: V8 boxes its result, and it is used for the ring and residual distances. Replacing it with `Math.sqrt(x * x + y * y)` would change the last bit of results, which this phase does not allow. (`measureResiduals` itself allocates 0.3 KiB per call now, from 626 KiB.)

### Optimizations and why

Each was chosen from a profile, and each is bit-exact.

| Change | Evidence | Effect |
| --- | --- | --- |
| Hot loops read nodes and constraint records by index, not by id through a `Map`. | `_projectVelocitiesAfterForce`, `_solveEdgeVelocities`, `_projectEdgeVelocities`, `tick` and `measureResiduals` were the engine's top self-time. | Engine time per tick down 2 to 7 times where there are hard edges. |
| The four cheapest constraint types (`free`, `axisX`, `axisY`, `locked`) and rings are stepped and velocity-projected in place, with the same operations in the same order as `stepAlongConstraint` followed by `projectPosition` and `projectVelocity`. | Two to three short-lived objects per node per force and per tick; garbage collection was 7 to 10% of a tick. | Engine allocation per tick down 2 to 10 times; no change in any result. |
| `_solveEdgeVelocities` works on typed arrays with scalar math instead of returning arrays from a closure, and flags articulated edges once per call. | 24 ms (10% of a tick) at 5,001 nodes, plus the `articulatedEdge` closure at 13 ms. | The largest single engine saving with hard edges. |
| `measureResiduals` skips free descriptors and no longer allocates an iterator per node. | 626 KiB per call at 5,001 nodes. | 0.3 KiB per call. |
| The articulation plan is rebuilt only when the set of pinned and free nodes, the node order or the edges change (a key of per-node state, not of positions). | A drag move rebuilt the whole plan (three times) although only a pin's position had changed: 47 ms per move at 1,001 nodes under the profiler. | Drag move 175 → 28 ms at 5,001 nodes; the plan is rebuilt only at the begin and the end of a drag. |
| Lock evaluation, the edge rules for temporary pins and anchors, and the interaction limits use a *light* piece analysis: a count of fixed nodes in each subtree, a climb to the top of the free component and a descent only toward fixed nodes. Full analysis is used whenever a problem has to be reported. | `collectPiece`, `orientAway` and `buildAdjacency` walked every hanging subtree for every lock and every move: 40 to 60% of a drag move. | Cost follows the paths between fixed nodes, not the size of the pieces. Messages and `details` are produced by the unchanged full analysis, so they are identical. |
| A node whose only layer is its base constraint is not composed when the engine only needs to know whether it is fixed or free. | `composeConstraints` and `validateMotionDescriptor` for every visited node. | Removes most composition from lock evaluation and rule checks. |
| `validateEdges` finds depths by an iterative climb and sorts with precomputed keys; the forest index is built once per edge list. | 25 ms of a 135 ms `setGraph` at about 4,000 nodes. | About 2 times faster `setGraph` with hard edges. |
| `_subtreeCheck` (used by drags) visits only the edges below the dragged node, in sweep order. | It walked every edge of the graph for each of up to 72 path steps of a clamped drag. | Per-move cost no longer grows with the whole graph for a clamped drag. |
| `measureOverlaps` uses a uniform grid with cells twice the largest radius, and sorts equal penetrations in node order. | 1.8 s at 5,001 nodes (quadratic). | 28 ms; exactly the same result and order as comparing every pair. |

Not changed, because the evidence did not justify it:

- **Settling and residual diagnostics.** `measureResiduals` runs every tick and is 1.5 ms at 5,001 nodes; `isSettled` returns at once until the engine has cooled and then costs about 0.5 ms. Making them lazy would change what they measure if a caller writes node coordinates between a tick and the read.
- **Force re-initialization.** `forceManyBody.initialize` is 0.1 to 0.7 ms and `forceCollide.initialize` under 0.05 ms per graph change; there is nothing to save. (`forceLink` is rebuilt by the application's hook.)
- **D3 itself.** It is 70 to 85% of a tick at 5,001 nodes and was not touched.

### A5 verification

- **Bit-identical results.** A throwaway harness ran the A4 engine (a saved copy) and the A5 engine side by side on every scenario at 189, 1,001 and 5,001 nodes: construction and locks, 12 to 60 ticks with forces, drags of a chain interior and of free nodes (with a clamped request), individual locks, an unlock, a base-constraint change, and four expand/collapse cycles including lock-existing. After every step it compared the raw bytes of every node's x, y, vx and vy, the lock report (active and dormant, with reason codes), the edge report, the residuals, the edge conflicts and every `moveInteraction` and `endInteraction` result. All 33 runs agreed at every step. It is not kept in the repository; the new tests below assert the same properties without a second engine.
- **Mutation checks.** Ten deliberate defects (a wrong grid cell size, a missing climb or an over-pruned descent in the light analysis, a plan cache that ignores pin changes, a flipped sign in the ring step, a wrong order in the subtree check, a wrong `axisX` velocity, no cycle detection in `validateEdges`, and others) were each caught by at least one test. Two gaps found this way (the subtree-check order and the cycle detection pattern) were closed by a new test.
- **Stability at scale.** The 2,000-tick articulated-chain scenario (D3 forces, reheats, velocity kicks, a relock, an extra lock, a drag of a chain interior over 10% of the ticks) was re-run through the runner: 189 nodes, 2,000 ticks: worst edge length error 9.7e-13 px; 1,001 nodes, 2,000 ticks: 2.9e-12 px; 5,001 nodes, 600 ticks: 1.6e-11 px. Worst edge velocity error 2e-13 px per tick; no tick left tolerance; no edge conflict; no IK failure (7,544, 16,382 and 6,917 solves). The A4 tests of the same scenario at 6 and 40 links still pass unchanged.
- **Tests.** `performance.test.js` covers: the light analysis against the full analysis on 60 random forests (more than 200 solvable and 20 deferred pieces, all three kinds), `pieceBorders` against a full piece walk, `forestPath`, the anchor counts, in-place ring stepping against the allocating composition (including the ring center and zero speed), `measureOverlaps` against comparing every pair (with ties, unsized nodes and a wide spread), seeded reproducibility and exact constraints for every scenario, plan reuse and rebuilding during a drag, exactness through expand/collapse, descendants two levels below a drag, and the benchmark statistics. It asserts no wall-clock time.
- **Unchanged.** `config/default-settings.yaml`, the schemas, the backups and every file outside `src/motion/` are untouched; no existing test was changed in A5.

### Performance budgets from the measurements

Medians on the machine above, Node only, D3's default `forceManyBody` and `forceCollide`.

- **A tick costs about 20 µs per node** for a force-directed layout at 1,000 nodes and above (11 µs at 189): 2.0 ms at 189 nodes, 19.5 ms at 1,001, 95 ms at 5,001. The engine adds 0.3 to 1.2 ms per 1,000 nodes without hard edges and, with hard edges (`temporal`, `chains`, `mixed`), 2.1 to 2.8 ms per 1,000 at 1,001 nodes and 3.3 to 4.1 ms per 1,000 at 5,001.
- **Frame budgets follow.** 60 frames per second (16.7 ms) holds up to roughly 800 nodes, 30 frames per second up to roughly 1,600, 10 frames per second up to about 5,000. The 16 ms target at 5,000 nodes is **not met**: it is about 6 times over, and I did not manufacture a pass.
- **The engine's own budget** is 1 ms per 1,000 nodes without hard edges, about 4 ms per 1,000 with hard edges or chains. At 5,001 nodes the engine's tick overhead is 1.6 to 5.7 ms without hard edges and 16 to 20 ms with them.
- **Interactive operations** (hard edges, 5,001 nodes): a drag move 28 ms, a drag begin 72 ms, an end 59 ms, a lock on a chain node 85 ms, a graph change about 100 ms. At 1,001 nodes: 4, 10, 10, 9 and 13 ms.
- **Discrete operations without hard edges** are cheap: a lock or unlock 3 to 4 ms and a graph change 20 to 35 ms at 5,001 nodes; lock-existing on expansion 157 ms; replacing every base constraint 100 ms.

#### Why the 16 ms target cannot be met, and the smallest useful change

At 5,001 nodes the D3 forces alone take 92 ms (median): `forceManyBody` about 69 ms, `forceCollide` about 23 ms and everything else (links, engine) the rest. Even with the engine costing nothing the tick would be about six times the budget. Settings sweep, `force` scenario, median ms per tick (different physics, not the same physics made faster):

| D3 setting | 189 nodes | 1,001 nodes | 5,001 nodes |
| --- | --- | --- | --- |
| default (theta 0.9, collide 1 iteration) | 1.3 | 13.1 | 97.2 |
| charge theta 1.5 | 0.9 | 10.2 | 81.2 |
| charge theta 2.5 | 0.6 | 5.8 | 72.4 |
| charge `distanceMax` 150 px | 1.2 | 15.2 | 151.7 (slower: no cheaper traversal, and a different layout) |
| theta 1.5 and `distanceMax` 150 px | 0.9 | 10.1 | 79.5 |
| no collision | 1.0 | 12.9 | 72.1 |
| no charge | 0.4 | 2.8 | 27.1 |
| soft links only | 0.03 | 0.15 | 1.2 |

A larger theta buys at most 25% at 5,001 nodes, with a visible change to the layout, and neither removing collision (72 ms) nor removing charge (27 ms) reaches 16 ms. So no setting of the existing forces meets the target at 5,000 nodes.

Recommendations, smallest first:

1. **Plan for about 1,000 simulated nodes per 20 ms tick**, and about 800 for 60 frames per second: pick a visible-node cap or a level of detail (collapsed clades as single nodes) rather than simulating 5,000. This is what the tree system already controls through expansion.
2. **Cool and stop.** The engine settles and stops (`isSettled`, the `'settled'` event and `runTickLimit`); a 5,000-node view that is not being dragged need not tick at all. Drags can run with a higher alpha only while they last.
3. **Throttle the charge force at large sizes** (apply `forceManyBody` every second or third tick; it is half of the cost). This is a change to the force you pass in, not to the engine, and it needs its own visual validation.
4. **Replace the two quadtree forces with a grid-based many-body approximation and a grid collision** if 5,000 interactive nodes is a hard requirement. D3's quadtrees allocate about 90 MiB per tick, which is also where the garbage collection time comes from. This is new force code and would have to be validated against D3 and against the constraint rules, so it is the largest change and should wait for a decision.
5. **Run the simulation in a Web Worker** if the page must stay responsive at a few hundred milliseconds per tick; the engine has no DOM dependency.
6. If hard edges at 5,000 nodes matter, the next engine saving is to build the articulation plan and the forest index from index arrays instead of id maps (roughly half of a 5,001-node `setGraph` in the profile, and most of the drag-begin and lock cost), and to update the plan incrementally when one node becomes pinned. They are discrete costs (tens of milliseconds, not per tick), so they are not urgent.

## How D3 forces are used

The engine never imports D3 and never creates a `forceSimulation`. The caller passes forces as an ordered array:

```js
new ConstrainedMotionEngine({
  nodes,
  forces: [
    { name: 'charge', force: forceManyBody().strength(-30) },
    { name: 'collide', force: forceCollide().radius((node) => node.radius) },
  ],
  seed: 1,
});
```

Each force is initialized once with `force.initialize(nodes, random)` and then called as `force(alpha)` on every tick. `random` is a seeded generator with the same recurrence as D3's default source. A force instance must belong to one engine.

The harness depends on these behaviors of the installed bundle, `node_modules/d3-force/dist/d3-force.mjs`. They were read from that file and confirmed by running it:

- `initialize` caches per-node strengths and radii by `node.index`, so the engine assigns `index` in array order and the node list is fixed for the engine's lifetime.
- Nodes must already have finite `x`, `y`, `vx` and `vy`; a missing velocity produces `NaN`.
- `forceManyBody` scales by alpha. `forceCollide` ignores alpha, predicts positions as `x + vx`, and changes the velocity of both nodes in a pair, including locked ones.
- The random source is used only to separate coincident nodes.
- Both forces rebuild their quadtree on every call and keep no spatial state between ticks.

## Constraint ownership

`ComposedNodeLayers` stores four things separately (see [Layers and precedence](#layers-and-precedence)): the base constraint from the layout, system anchors, temporary constraints and the active user lock. The effective descriptor is their geometric intersection. `fx` and `fy` are not used.

A layer is validated when it is added. A base, anchor or temporary constraint that has no common position with the layers above it throws `ConstraintConflictError` and changes nothing. A user lock never throws: if it cannot apply it is dormant. Removing a temporary constraint can only return to a combination that was already valid, in any removal order.

`addTemporaryConstraint` returns a handle, and only that handle removes the constraint. A user lock is removed only by `unlockNode`, `unlockAllNodes`, `clearUserConstraint` or the store.

**Removing a temporary constraint restores constraint ownership, not coordinates.** When the layer that determined the effective descriptor is removed, the effective descriptor becomes exactly the object the layer below holds (for example the base ring), and the other layers are never altered. The node itself stays where the temporary constraint left it. That position always satisfies the restored constraint, because the temporary constraint had to be compatible with it. For example, a node on a ring locked temporarily at the top of the ring remains at the top after the lock is removed and then moves only around the ring. A lock that the temporary constraint displaced applies again when it is removed, and then moves the node to the locked position. Restoring previous coordinates would be a separate operation; it is not implemented.

## Tolerances

| Quantity | Value | Notes |
| --- | --- | --- |
| Position tolerance | 0.01 px | The value proposed by the architecture review; the default `positionTolerance`. |
| Velocity tolerance | 0.01 px per tick | Default `velocityTolerance`. |
| Largest measured position residual | 5.7e-14 px | Synthetic graph, all three force orders, up to 2,454 ticks each. |
| Largest measured velocity residual | 9.6e-15 px per tick | Synthetic graph with `forceLink` added. |
| Bound asserted by the tests | 1e-9 px | Seven orders tighter than 0.01 px. |
| Restriction tolerance | 1e-6 px | How closely a new layer must match the layer beneath it; also the tangency and coincidence tolerance for intersections. |
| Largest measured Phase 1 residual | 1.1e-13 px (nodes), 9.7e-14 px (edges) | The four 189-node layouts. |

The 0.01 px tolerance is practical and stable here, with a very large margin. Residuals are measured against every active layer, so a lock accepted 5e-7 px off its ring is reported as a 5e-7 px residual.

## Revised tests (Phase A4)

These tests asserted that a lock or drag needing the parent chain to move was unavailable (`IK_NOT_AVAILABLE` or `IK_TOPOLOGY_UNSUPPORTED`), or depended on that. With IK-1 those expectations are obsolete. Each test keeps its purpose; the scenario or expectation now reflects the solver, and where the old reason code still has a genuine case, the test uses that case.

| Test | What changed |
| --- | --- |
| `lockEvaluation`: child locked before its parent | The clash case: the child's lock is now reachable through the chain and active, and as the earlier lock it makes the parent's later lock dormant (`LOCK_CONFLICTS_WITH_EARLIER_LOCK`), instead of the child being `LOCK_UNREACHABLE`. |
| `lockEvaluation`: `IK_NOT_AVAILABLE` | Replaced: a lock reachable through a chain is active (new test with reach details, `LOCK_UNREACHABLE` and `LOCK_TOO_CLOSE` for chains), and `IK_NOT_AVAILABLE` is now asserted for a chain through a line-constrained node. |
| `lockEvaluation`: `IK_TOPOLOGY_UNSUPPORTED` | The unanchored leaf now applies, its piece hanging from it (new test, with a line-constrained neighbor). `IK_TOPOLOGY_UNSUPPORTED` is asserted for a genuine three-fixed-node junction, which a later lock resolves. |
| `engineLocks`: `toggleNodeLock` | Toggling `b` now gives an active lock through a rigid, fully extended chain; the dormant case uses a line-constrained interior (`IK_NOT_AVAILABLE`). |
| `engineLocks`: locks follow other locks | A child lock applies through the chain; re-evaluation is shown by an earlier child lock blocking a later parent lock, which applies once the child is unlocked. |
| `engineLocks`: locks come and go under D3 forces | The relocking part: the children's older locks keep precedence, so a parent relocked elsewhere is dormant (`LOCK_CONFLICTS_WITH_EARLIER_LOCK`), instead of the children going dormant. The 240-tick exactness loop is unchanged. |
| `dynamicGraph`: a new edge contradicting a lock | A lock on the child of a new edge now applies (the parent hangs from it). The dormant case uses two earlier locks the new edge cannot join. |
| `edgeConstraints`: locked child | A pinned child under a free parent is accepted (the parent hangs from it); the rejection case is now three pinned nodes around one free node (`IK_TOPOLOGY_UNSUPPORTED`). |
| `edgeConstraints`: temporary locks | A temporary pin on the grandchild is accepted within the chain's reach and rejected beyond it (`LOCK_UNREACHABLE`, `maxReach` 13), instead of rejected outright. |
| `interaction`: parent and child dragged together | Ending the parent's drag no longer suspends the child: the parent becomes a chain interior and follows the child. |
| `interaction`: tangent request | After the parent's drag ends, the child lock stays active through a rigid, fully extended chain (`singular-extended`) instead of going dormant. |
| `interaction`: dragging under a movable parent | Now supported: the chain bends to follow and clamps with `CHAIN_REACH` beyond 60 px. A new test covers the unsupported three-fixed-node drag, its `IK_TOPOLOGY_UNSUPPORTED` report, and `SUPPORT_LOST` suspension. |
| `interaction`: interaction events | `b`'s drag is now supported; the event sequence is checked for two supported drags. |

## Revised Phase 0/1/A1 tests

Making intersection the only composition revised these tests, which had asserted the obsolete narrowing rule. Their geometry, projection, ownership and conflict checks were kept; only the expectation that encoded the rule changed.

| Test | What changed |
| --- | --- |
| `constrainedMotionEngine`: persistent user lock vs temporary operation | A temporary constraint that contradicts a lock is now accepted when the layout allows it; the lock goes dormant (`ALIGNMENT_CONFLICT`), keeps its position, and applies again when the temporary constraint is removed. |
| `constrainedMotionEngine`: contradictory temporary constraints | Only constraints with no common position with the layout are rejected. `free` over a ring and `axisX` with `axisY` moved to a new test that shows they compose. |
| `constrainedMotionEngine`: nested temporaries over a user constraint | The user constraint is a lock, because persistent user constraints are locks; identity checks became value checks where the contributing layer changes. |
| `dynamicGraph`: different base constraint | A different base on a surviving node now replaces the layout and is reported, instead of throwing `BASE_CONSTRAINT_CHANGE`. |
| `dynamicGraph`: rejected graph; a new edge contradicting a lock | A lock a new edge cannot satisfy is dormant with a reason, and the graph is accepted. Invalid input, cycles and layout conflicts are still rejected atomically. |
| `edgeConstraints`: locked child; temporary locks | A pin on a child under a movable parent was still rejected in A2 (message and `IK_NOT_AVAILABLE` code changed; superseded in A4, see [Revised tests (Phase A4)](#revised-tests-phase-a4)). A temporary pin under a pinned parent is now allowed when it keeps the edge length. |
| `lineDescriptor`: layers on an oblique line | Uses `ComposedNodeLayers`; same expectations. |
| `constraintLayers` (8 tests) | Removed with `NodeConstraintLayers`. Their meaningful checks (temporary overrides without touching the base, any removal order, a lock surviving temporary operations, atomic rejection, invalid requests, unknown tokens) are covered in `composedLayers`, `engineLocks` and the revised engine tests. |

## What the tests establish

- **Geometry:** on every one of 400 ticks, ring nodes stay on their radius, `axisX` and `axisY` nodes keep their fixed coordinate exactly, and locked nodes do not move. Free nodes move in both dimensions.
- **Velocity:** constrained nodes never carry a forbidden component. A node pushed radially on every tick neither moves nor gains speed.
- **Forces:** D3 charge and collision act through the loop, in the configured order, and that order changes the result. Free-only runs match `forceSimulation.tick()` exactly; the locked-collision difference from D3 pinning is reproduced and explained.
- **Determinism:** two runs with the same input and seed are identical, and `Math.random` is never called.
- **Settling:** with three force orders, the synthetic graph settles and then moves at most 0.01 px over 2,000 further ticks, staying settled throughout. A regression test shows that low speed alone, at tick 372, is no longer reported as settled. Three tests fail if the old speed-only definition is restored.
- **Temporary constraints:** adding, nesting, removing in any order and restoring behave as described above, including over a user constraint, and removal leaves the node at its current position rather than its earlier one.
- **Invalid input:** invalid descriptors, contradictory constraints, invalid configurations and non-finite velocities are rejected with an error.
- **Phase 1 lines:** oblique lines hold nodes exactly under D3 forces. Axis-aligned lines reproduce `axisX` and `axisY` bit for bit, and line restrictions accept only the same line or a point on it.
- **Phase 1 geometry:** line–circle and circle–circle intersections cover two points, tangency, coincidence and no intersection. Edge classification and static combination produce all four outcomes.
- **Phase 1 edges:** the following cases are each covered:
  - a locked child that satisfies its edge is accepted, and one that violates it is rejected;
  - a line meeting the parent circle twice is reported and resolved by nearest position;
  - a tangent gives one position, and a miss is rejected;
  - articulated lengths stay exact under forces on a moving 60-node tree;
  - forces between parent and child cancel;
  - momentum is conserved;
  - runtime conflicts are reported;
  - temporary locks respect edges;
  - feasible and over-full stars behave as expected.
- **Phase 1 compiler and layouts:** record validation, accessors, missing and conflicting data, unit mismatch, redundancy, single and double intersections, edge compilation, link edge sets, configuration errors, and the four layouts and the impossible radial case described above.

## Known limitations

- **Collision is not guaranteed.** `forceCollide` corrections are projected onto each node's permitted directions, so an overlap that needs forbidden motion is not resolved. A locked partner also absorbs and discards part of each correction, so overlaps with locked nodes close more slowly. In the synthetic graph all 10 initial overlaps cleared. With `forceLink` added, a few pairs remain touching after settling, overlapping by less than 1e-6 px.
- **An over-full ring does not settle.** Twelve 20 px nodes on a ring with 188 px of circumference kept 12 overlaps of up to 7.4 px and kept circulating at about 0.29 px per tick, because `forceCollide` does not weaken as alpha cools. Geometry stayed exact, and `isSettled()` correctly stayed false, with a predicted remaining travel of about 13 px.
- **Overlapping locked nodes stay overlapped.** `measureOverlaps()` reports them.
- **A node at its ring center** has no nearest ring point. It is placed at a deterministic angle derived from its index and listed in `engine.degenerateProjections`.
- **The settled state is a prediction.** It is exact only for alpha-proportional forces and a configuration that barely changes. With `forceLink`, measured travel exceeded the prediction by 1.8e-6 px while staying within `settleDistance`. A configuration where a collision force pushes steadily but slightly could be under-predicted; none was observed.
- The force list cannot change after construction, and `setGraph` cannot replace the base constraint of a surviving node.
- **`setGraph` is not a layout change.** It does not recompile a layout configuration; a production adapter must recompile base constraints and hard edges and pass the result.
- **A user lock that a new edge contradicts goes dormant; it does not reject the graph.** A layout, anchor or temporary constraint that a new edge contradicts does reject it, because those cannot be dormant.
- **A lock is evaluated against fixed positions only.** A neighbor counts as fixed when its layout, anchor or alignment pins it to a point, or an applied lock does. A node fixed only by a hard edge and a line or ring (an "edge-determined" node) is not an anchor; a chain through it is reported as `IK_NOT_AVAILABLE`.
- **Temporary constraints are checked against hard edges when added**, not again afterwards. If the lock that pinned a parent is later removed, a temporary pin on its child is not withdrawn; the engine reports the broken edge through `edgeConflicts` instead of hiding it.
- **Ambiguity is resolved once and kept.** The nearest solution is chosen when the layers change, and the choice stands while it remains valid.
- **IK-1 only.** Chains between two fixed nodes are solved. Three or more fixed nodes joined through movable ones (a junction), and chains through line- or ring-constrained nodes, are reported (`IK_TOPOLOGY_UNSUPPORTED`, `IK_NOT_AVAILABLE`), not solved. Cyclic graphs are outside the model.
- **IK positions use the Euclidean metric.** The chain position projection moves interior nodes by the smallest Euclidean change; effective inertia (hanging subtrees) is used only for velocities. A heavy subtree therefore does not resist a position correction more than a light one.
- **`preferDirection` applies to two-link chains.** Longer chains keep their branch by continuity; the remembered bend side or the direction preference is used only when a start gives no side.
- **Near-singular chains are frozen.** Within 1e-6 × ΣL of full extension or full fold a chain has no velocity until its anchors move; a force cannot pull it out of a straight configuration by itself.
- **Hanging constrained nodes under a chain** (a line- or ring-constrained node whose placement parent is a chain interior) are placed every tick like a constrained child under a moving parent, and a tick with no solution is reported as an edge conflict. Lock evaluation checks only constrained neighbors of fixed nodes.
- **A drag's reach annuli ignore subtrees on the far side of a chain.** Edges placed from the dragged node are checked as before (`DESCENDANT_EDGE`); constrained nodes hanging from a chain's interior are not.
- **A drag's stopping point depends on the path.** When further movement would break an edge below the node, the node stops at the first infeasible step of the straight path from where it is, found by a 32-step scan and refined by bisection. Feasibility along the path is assumed to start feasible and stop being feasible once; a configuration that is feasible, infeasible and feasible again along the path stops at the first boundary.
- **A drag checks edges, not forces.** It guarantees hard edges and constraints, not that `forceCollide` has resolved overlaps around the dropped node.
- **Fixed means pinned.** A neighbor counts as fixed only when a layout, anchor, operation or lock pins it to a point, as for locks. A neighbor determined only by a hard edge and a line or ring does not.
- **One interaction per node, no pointer smoothing.** Many nodes can be dragged at once, each with its own session; the engine does not smooth or rate-limit moves.
- **Cancel is not implemented.** `endInteraction` leaves the node where it was dropped; restoring the starting position would be a separate operation.
- **One lock per node.** Re-locking replaces the position and takes the latest creation order.
- **Persistence is data only.** `serialize()` exists, but nothing here stores it or connects it to settings or YAML.
- **New nodes are not placed near their parent** unless the caller supplies coordinates; the engine only provides a deterministic spiral slot.
- **Velocity re-projection.** When a hard-edge component gains or loses a node, the velocities of the whole component are re-projected, so they change slightly even though positions do not.
- **Event ordering with several forces' `graphChanged` hooks** follows force order. A hook that throws leaves the graph committed but that force possibly stale.
- **The driver has no frame-time budget.** It runs `ticksPerFrame` ticks per frame. It does not adapt to a slow tick; at 5,001 nodes one tick is about 100 ms.
- Determinism was verified on one machine with Node 22. Bit-identical results across JavaScript engines were not tested.
- **Performance** is measured in Node on one machine (see [Performance and scalability (Phase A5)](#performance-and-scalability-phase-a5)). Browser timing, other machines and Node versions are untested. The 16 ms tick at 5,000 nodes is not met, because D3's many-body and collision forces alone take about 92 ms there.
- **Discrete operations scale with the graph.** With hard edges, `beginInteraction`, a lock on a chain node and `setGraph` cost tens of milliseconds at 1,001 nodes and 60 to 110 ms at 5,001: the articulation plan and the forest index are rebuilt from id maps whenever the set of pinned nodes or the edges change. A drag move after the begin is 28 ms at 5,001 nodes.
- **`Math.hypot` allocates.** What is left of the engine's allocation is mostly boxed `Math.hypot` results; replacing them would change the last bit of results.
- **Edges propagate one way for placement within an orientation.** Each edge is placed from one end, chosen by the articulation plan; a node fixed by an intersection cannot push back on the end it is placed from. Velocities of articulated nodes do exchange momentum with the end they are placed from.
- **Equal masses.** The exact edge velocity solve assumes unit mass for every node.
- **Ambiguity under a moving parent** is resolved by continuity with the previous position. A tangent intersection can switch between one, two and no solutions as the parent moves, and every no-solution tick is reported as a conflict.
- **The compiler** supports one tree, Cartesian `x` and `y`, polar `radius`, one hard edge-length mapping and hard mappings only. Cartesian axes are axis-aligned.

## Outside these phases

- **Constraint types:** diagonal direction families, half-planes for the selected-lineage view, band, curve, hinge and general pairwise or cyclic edge constraints, angle mappings, soft mappings, and non-axis-aligned or oblique frames.
- **Collision and solving:** ring arc-length collision handling, and a general constraint graph or unsatisfiable-component solver.
- **Layouts and optimization:** radial taxonomy, rank alignment and temporal bands, coordinate guide rendering, and simulated annealing.
- **Application work:** drag and alignment integration, settings, YAML and user controls, and browser benchmarking.
- **Next phases:** junction (multi-anchor) inverse kinematics if needed, and the application adapters that pass real layout constraints, persist the lock store and wire the lock controls.
- **Production:** any connection to production data resolvers, and any migration of `src/visualization/forceDirectedVisualization.js` or `src/physics/geometricConstraintSolver.js`.

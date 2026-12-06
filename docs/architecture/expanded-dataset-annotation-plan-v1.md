# CladoVision: Expanded Dataset and Annotation Architecture Plan (v1)

**Date:** 2026-11-23. **Status:** inspection-based architecture plan for review. **This is a plan, not a contract.** Nothing here was implemented; no contracts, schemas, datasets, or application code were changed. Statements about the current implementation were verified against the repository; proposals are clearly marked.

---

## 1. Current-state inventory (verified)

### Contracts

| Document | Scope relevant to this plan |
| --- | --- |
| [phylogeny-data-contract-v1.0.md](./phylogeny-data-contract-v1.0.md) | Node/edge identity (§3–5), terminal representations (§6), optional internal-node concept references (§8), branch measurements (§9), node-age estimates with multiplicity/uncertainty/preferences (§10–12), source topology and provenance (§15–17), publication (§18) |
| [taxonomy-phylogeny-mapping-contract-v1.0.md](./taxonomy-phylogeny-mapping-contract-v1.0.md) | Assertion model (§5), relationship types `terminal_representation`/`clade_correspondence`/`node_association` (§6), multiplicity and conflicts (§7), review statuses and append-only history (§9), overlay/projection semantics (§18) |
| [canonical-registry-contract-v1.0.md](./canonical-registry-contract-v1.0.md) | Concept identity, name usages, source records and cross-references |
| [classification-contract-v1.7.md](./classification-contract-v1.7.md) | Source vs curated classifications; membership assertions |
| [collection-and-annotation-contract-v1.0.md](./collection-and-annotation-contract-v1.0.md) | User-created Collections and Annotations with typed targets (§8), snapshots and export/import — the "user-created work" that offline storage must protect |
| [shared-data-conventions-v1.0.md](./shared-data-conventions-v1.0.md) | Typed IDs, provenance, snapshots, transformations, integrity |

**Finding:** there is **no standalone "Data Acquisition and Preparation Contract" file**. Its expected responsibilities exist, split across Shared Data Conventions §§7–9 (provenance, source preservation, transformations) and Phylogeny Contract §§15–17 (source topology, provenance, reproducibility). Plans referencing that contract by name should reference these sections instead, or that contract must first be written.

### Dataset and loading (Working 314, the current development dataset)

- [data/working-314/](../../data/working-314): `hypothesis.json` (2,376 nodes; internal nodes carry only `id`, `type`, `parentId`, `children`, `branch_length`, `original_name:null`), `taxonomy.json` (314 flat display-roster records), `taxon-index.json`, `taxonomy-phylogeny-mappings.json` (314 terminal display bindings, all `unreviewed`; zero internal-node mappings), `classifications/<candidate>.json` (per-provider assertion blocks: NCBI, MDD, AviList, Reptile Database, ASW, CoL base/extended), `taxon-details/<candidate>.json` (roster, review coverage, PhyloPic `image_assertions`), `silhouette-mapping.json` + `phylopic_inventory.json` (no local downloads; viewer uses remote `vector.svg` URLs), `metadata.json` (pinned provider releases; `source_tree_units: unverified`).
- Loading ([index.html](../../index.html)): monolithic `initializeVisualization()`; `getDataDirectory()` = `./data/<dataset>`; full `hypothesis.json` and `taxonomy.json` fetched up front; per-candidate `taxon-details` and `classifications` fetched lazily on visibility/click with a `Map` promise cache; [GraphImageLoader.js](../../src/data/GraphImageLoader.js) adds bounded retry + detail-panel backfill for tree silhouettes.
- Schemas: [hypothesis.schema.json](../../data/schemas/hypothesis.schema.json), [taxonomy.schema.json](../../data/schemas/taxonomy.schema.json), [divergence-estimates.schema.json](../../data/schemas/divergence-estimates.schema.json) (multi-estimate per node with `statisticType`, uncertainty bounds/type, unit, methodology, source fields — only `data/mammals/` ships a file).
- Settings: [VisualizationSettings.js](../../src/settings/VisualizationSettings.js) + [SettingsUI.js](../../src/ui/SettingsUI.js); startup defaults fetched from [config/default-settings.yaml](../../config/default-settings.yaml); a test enforces that every sidebar control maps to a settings key and round-trips through YAML ([VisualizationSettings.test.js:366](../../src/settings/VisualizationSettings.test.js)).

### Viewer

- Rendering ([forceDirectedVisualization.js](../../src/visualization/forceDirectedVisualization.js)): terminal common/scientific labels (`_renderLabels`), internal **date labels** (`_renderDateLabels`: `Rank: Name` from `node.taxonomic_summary` + `NNNMa` from `node.age_ma`, tetrapods-only data), **ancestral labels** (`_renderAncestralLabels`: `cladeName` → generated "Common ancestor of …" via `_getDescendantTaxa`/`_generateAncestralLabel`), root label, silhouettes as SVG `<image>`. Toggles: `showNodeDates`, `showAncestralLabels`. **No branch/edge annotation layer exists** — edges get stroke and dash styling only.
- Label resolution: [displayNameResolver.js](../../src/taxonomy/displayNameResolver.js) (taxonomy name → `sourceLabel` → `taxonId` → "Unidentified node"); [rankHierarchy.js](../../src/taxonomy/rankHierarchy.js) provides a Linnaean rank order (`LINNAEAN_HIERARCHY`, comparison helpers) — currently underused.
- Graph model: [PhyloGraph.js](../../src/graph/PhyloGraph.js) (authoritative topology), [TreeVisibilityState.js](../../src/graph/TreeVisibilityState.js), [TreeDisplayProjection.js](../../src/graph/TreeDisplayProjection.js) — the Alt-click sampling engine: per-ancestor samples in `_activeSamples`, **branch-fair round-robin selection** (`_generateBranchFairSample` → `_distributeSampleAcrossBranches`, shuffled branches, one terminal per branch per round), reshuffle/reduce/extend, abbreviated display links. [TreeManipulation.js](../../src/interaction/TreeManipulation.js) routes modifier clicks and calls `options.onVisibilityChange`.
- Detail pane: [TaxonDetailSidebar.js](../../src/ui/TaxonDetailSidebar.js) — terminal details and Working 314/idealized internal-node details are both implemented through dataset-specific branches, while a fully shared resolver and complete summary zone remain incomplete. Sections: General, Identity, Phylogeny (a two-column `dl.phylogeny-details` CSS grid with right-aligned bold grey labels), Classifications (per-provider, disagreements preserved), and PhyloPic images with preference selection ([preferredImage.js](../../src/ui/preferredImage.js), [ImagePreferenceStore.js](../../src/data/ImagePreferenceStore.js) in `localStorage`).
- Temporal display: `_getDivergenceEstimate` prefers `node.age_ma`, else a **single** estimate record (multiple ⇒ suppressed, never silently selected). Working 314 has no ages; the tetrapod `age_ma` values derive from an unverified constant; TimeTree field semantics and candidate node evidence live in [working314_published_temporal_evidence_v1/](../../data/initial_lists/working314_published_temporal_evidence_v1) (including `timetree6_age_and_newick_semantics.md`); the adjusted-age default decision is documented in [ABOUT.md](../../ABOUT.md).
- Internal-node mapping groundwork: [candidates report](../../data/initial_lists/working314_internal_node_mapping_candidates_v1/report.md) and [fixture specification](../../data/initial_lists/working314_internal_node_mapping_candidates_v1/fixture-specification.md) (10 proposed assertions F1–F10, unmapped nodes, resolver test matrix T1–T10).

### Offline and storage (current)

**Essentially none.** No service worker, no Cache API, no IndexedDB, no dataset manifest, no download/remove states. The only persisted user data is image preferences (`localStorage`). Everything else is network `fetch` against the static site. Wikipedia infrastructure does not exist (only incidental attribution URLs inside provider records).

---

## 2. Reusable functionality

| Existing asset | Reuse in this milestone |
| --- | --- |
| Lazy per-candidate `taxon-details`/`classifications` files + promise cache + `GraphImageLoader` retries | The template for all on-demand detail loading (summaries, internal-node records); already chunked per record |
| `TreeDisplayProjection` branch-fair sampling | The 2×2 detail-pane SVG sample (§9 below) — algorithm reused, statefulness fixed |
| `dl.phylogeny-details` two-column grid CSS | Summary-zone taxonomic path layout |
| `displayNameResolver`, `rankHierarchy`, `_generateAncestralLabel` | Building blocks of the shared resolver (terminal names, rank ordering, generic fallback) |
| `divergence-estimates.schema.json` + multi-estimate display rule | Node divergence estimates, including future TimeTree field records as separate estimates |
| Settings/YAML control-map convention | Branch-annotation toggle, age-display policy, offline-dataset states exposed as settings/controls |
| Classification per-provider rendering in the sidebar | "Provider classifications and disagreements" block of the new detail pane |
| Collection & Annotation Contract | Already defines the user-created records offline storage must protect; no new user-data model needed |

---

## 3. Missing capabilities (concrete gaps)

1. **No internal-node association data or loader** — runtime supports a single optional `taxonId`; no structure for multiple associations, relationship types, statuses, evidence (fixture spec §5 gap list).
2. **No shared resolver** — three independent label code paths (`_renderLabels`, `_renderDateLabels`, `_renderAncestralLabels`) with no status awareness; `taxonomic_summary` displays an unreviewed heuristic as plain `Rank: Name`.
3. **No branch annotation layer** and no branch-identity model.
4. **The detail-pane implementation is dataset-specific and incomplete as a shared model**; no unified taxonomic-path summary zone, no complete per-level dates, no 2×2 sample, and no summary text across all node kinds.
5. **No taxon-associated temporal records** — the only temporal model is node-attached; concept-associated stem/crown origin dates are not representable in any schema or contract.
6. **No offline capability** (manifest, storage, integrity, states) and no dataset packaging definition.
7. **No Wikipedia acquisition/storage/attribution pipeline.**
8. **Scaling hazards:** `loadVisibleImages` fetches details for *every* visible terminal; full-tree expansion at 2,376 nodes already stresses the force layout; node IDs are topology-coupled path addresses (identity fragility across dataset revisions).

---

## 4. Proposed dataset structures and preparation changes

All proposals follow Shared Data Conventions (typed records where promoted to production, pinned sources, snapshots, transformations) and keep **test fixtures separate from production data**.

1. **Internal-node associations** (new component, e.g. `node-associations.json` or chunked): assertion records exactly as shaped in the [fixture specification §4](../../data/initial_lists/working314_internal_node_mapping_candidates_v1/fixture-specification.md) — target node, concept as explicit provider-name-usage (until registry concepts exist), relationship type (§6 vocabulary), review status (§9 vocabulary), evidence refs, rationale, limitations. Begin with the F1–F10 fixtures behind a self-declaring `status` field.
2. **Node divergence estimates**: reuse the existing estimates schema; one file/chunk per dataset; TimeTree's `adjusted_age`/`sum_median_time`/`precomputed_age` stored as *separate* estimate records with distinct `statisticType`/`methodology`/notes per the TimeTree semantics report; preferred-estimate designation per Phylogeny Contract §11 (requires adding an explicit preference field — see gaps). Population blocked until node↔estimate mappings pass review (currently zero verified).
3. **Taxon-associated dates** (new record type, contract work required): `{conceptRef, interpretation: stem_origin | crown_origin | source-defined-other, originalValue+unit, normalizedMa, uncertainty+type, source, method, provenance}`. Explicitly distinct from node estimates and from nomenclatural/publication dates. No current contract owns this (see §12).
4. **Wikipedia summaries** (new component, deduplicated): one record per matched concept/taxon, keyed by stable reference (candidate/concept id), containing `title`, `extract`, `fullArticleUrl`, `language`, `retrievedUtc`, `revisionId`, `license`, `attributionHtml/text`, plus match metadata (`matchBasis`, `redirectedFrom`, `ambiguityNotes`, `matchStatus: matched|redirected|ambiguous|missing`). Nodes and terminals *reference* summaries; they never embed copies.
5. **Dataset manifest** (new, per dataset): dataset id, hypothesis id, format/schema versions, component list (path, role, SHA-256, byte size, record counts), required vs optional components, and compatibility metadata. This also closes the current integrity gap (nothing verifies dataset files today).
6. **Preparation changes**: pipeline steps to (a) build the manifest with hashes; (b) fetch and snapshot Wikipedia summaries with raw-response SHA-256 retention per Shared Data Conventions §8; (c) emit association/estimate components from reviewed inputs only. No change to existing topology preparation.

---

## 5. Offline-first architecture (manifest, indexing, chunking, loading)

**Storage split (proposal):**
- **Cache API + service worker** for all dataset files (topology, chunks, indexes, summaries, SVGs). The entire loading path is already URL-based `fetch`, so a service worker makes existing code offline-capable with minimal change. Note GitHub Pages subpath scoping for the worker.
- **IndexedDB** for the dataset registry (which datasets are downloaded, manifest copies, verification state, timestamps) and for future user-created Collections/Annotations per the Collection & Annotation Contract. Image preferences may stay in `localStorage` (existing behavior preserved) or migrate later.
- **Explicit states** per dataset: `not-downloaded`, `downloading (n/m components)`, `available-offline (verified)`, `incomplete`, `corrupt (hash mismatch)`, `incompatible (format version)`. All transitions user-directed; no background sync, accounts, or auto-updates.

**Chunking (measured-need policy, no arbitrary limits):**
- Working-314 scale: keep topology as **one compact component** (a ~2.4k-node file is well within budget) and keep the existing per-record chunking for details/classifications; add per-concept summary records. Do not pre-chunk topology without measurements.
- Larger datasets: the manifest supports optional topology partitioning (e.g., subtree regions keyed by node-id prefix ranges) and paged indexes; adopt only when a real dataset exceeds measured parse/memory budgets. Record the budgets (parse time, heap) as part of the milestone's test suite rather than guessing.

**Indexes (new, shipped with the dataset):** node-id → component/chunk; taxon/concept → node ids; scientific/common name → taxon id (search); summary key → summary record; image UUID → asset path. All derivable at preparation time.

**Loading behavior:** keep topology eager; everything else on demand through one loader utility that consults the manifest, verifies hashes opportunistically, and falls back cleanly when a component is absent (absence ≠ error for optional components; corrupt ≠ missing). Replace `loadVisibleImages`'s all-visible fan-out with priority/viewport-bounded requests when measurements demand it.

**Failure handling:** manifest-driven verification on download completion; partial downloads resumable per component; corrupt components re-fetchable individually; incompatible format versions surfaced, never silently coerced; user work in IndexedDB is never touched by dataset removal.

---

## 6. Shared annotation resolver

One module (proposal: `src/annotation/annotationResolver.js`) used by graph layers **and** the detail pane. Pure function of explicit inputs: `(nodeId, topology, associations, estimates, taxonDates, summaryRefs, policy)` → deterministic output. No DOM, no fetch.

**Proposed output contract (per node):**

```js
{
  nodeId,
  primaryLabel: { kind: 'taxon'|'age'|'generic'|'root',
                  text, rank?, conceptRef?, status?, provisionalMarker: bool },
  associations: [ /* ALL assertions: type, status, concept, evidence refs — never filtered away */ ],
  branchIdentity: { conceptRef, rank, establishedAtNodeId } | null,   // inherited, not a new transition
  nodeTransition: { conceptRef, rank, status } | null,                // association AT this node
  divergence: { valueMa, estimateRef, policyApplied } | null,
  taxonDates: [ { conceptRef, interpretation, valueMa, uncertainty, sourceRef } ],
  summaryRef: ... | null,
  fallback: { description }      // "Common ancestor of X and N others"
}
```

**Deterministic selection rules (proposal):**
1. Only `accepted` associations are displayable as established; `provisional` displayable **only** with an explicit provisional marker; `unresolved`/`rejected` never become labels (they remain in `associations` for inspection).
2. Ordering among eligible associations: status (accepted > provisional) → relationship specificity (`clade_correspondence` > `node_association`) → rank specificity via `rankHierarchy` → configured provider priority → stable lexicographic tiebreak on assertion id. Same inputs ⇒ same output, always.
3. Label fallback chain: eligible taxon label → age label (when a displayable divergence exists under the active policy) → generic descendant-based fallback (reusing `_generateAncestralLabel` logic) → neutral root/node label.
4. Branch identity: the most specific `accepted` clade correspondence propagates to descendants until superseded by a deeper accepted association; a unary node **never** inherits its child's association as its own transition (fixture T6). Propagation is a resolver computation, not stored data.
5. Human review required for: any status change, any promotion to `accepted` (contract §9 review event), provider-priority configuration, and crown/stem interpretation text.

The fixture-specification test matrix T1–T10 is the acceptance suite for this resolver.

---

## 7. Node versus branch annotation semantics

- **Node annotations** (refactor of existing date/ancestral layers onto the resolver): rank-explicit identity (`Order: Carnivora`), divergence time under the active age policy, provisional/uncertainty markers from resolver output. Existing toggles persist.
- **Branch annotations** (new layer, independent `showBranchAnnotations` setting wired through the control map/YAML convention): render `branchIdentity` (e.g., `Class: Mammalia`) along edges so a user several levels deep still sees lineage context.
- **Semantics kept distinct:** a *transition* is an association at a node; *continuation* is inherited identity along edges; *generic ancestry* is the fallback. Branch labels must not restate the same identity at every edge — declutter by labeling only (a) the establishing edge, (b) rank-change boundaries, and (c) periodic reminders by zoom/depth threshold (exact rule to be tuned with the toggle during implementation; the resolver provides the data, the renderer owns density).

---

## 8. Detail-pane architecture

Extend [TaxonDetailSidebar.js](../../src/ui/TaxonDetailSidebar.js) (do not fork it): remove the internal-node early-return and branch on node kind; both kinds consume the same resolver output.

- **Summary zone:** reuse the existing `phylogeny-details` two-column grid (right-justified bold grey labels / left-justified values — already styled and test-covered). Rows = the applicable taxonomic path from the resolver (`branchIdentity` chain + `nodeTransition`), each row showing its taxon-associated date when one exists; the most specific level gets prominent larger typography (CSS addition). For internal nodes, the node's own divergence time renders as a separate, clearly-labeled row — never merged with concept dates.
- **Wikipedia introduction:** summary of the most specific matched concept near the top with full-article link (external, online-only); for internal nodes, each path level is selectable to swap the displayed summary. All extracts come from the offline summary store; missing/ambiguous matches show an explicit "no summary available" state, never a substitute article.
- **2×2 SVG sample:** see §9.
- **Additional information:** mapping status + evidence (all associations, including unresolved/rejected, clearly statused), provider classifications with disagreements (existing renderer), divergence estimates with uncertainty and source (all records, not just the displayed one), node/branch structural info, complete descendant list (paged for large clades), and a "focus subtree" action delegating to existing TreeManipulation expansion. Unavailable information is omitted, not fabricated.

---

## 9. Reuse plan for Alt-click SVG sampling

`_distributeSampleAcrossBranches` already does exactly what the 2×2 sample needs: shuffled branch order, round-robin one-per-branch — four picks from a node with ≥4 child branches gives four distinct branches; fewer branches degrade gracefully.

**Gap to fix (small):** the sampling entry points (`generateSample`) are stateful — they write `_activeSamples` and regenerate the live projection. Proposal: extract a **pure** function (e.g., `samplePreview(graph, ancestorId, max=4, rng)`) sharing `_getBranchTerminals` + `_distributeSampleAcrossBranches`, taking an injectable RNG for deterministic tests, and leaving projection state untouched. The detail pane renders the four terminals as miniature silhouettes (reusing `resolvePreferredImage`/`GraphImageLoader` records) positioned to suggest their actual relationships (grouped by branch), with an explicit caption that this is a sample, not the full topology. No second sampling system is built.

---

## 10. Wikipedia acquisition, matching, storage, attribution

- **Acquisition (preparation-time, never runtime):** query per taxon/concept using the pinned scientific name; record exact request, response snapshot hash, and retrieval timestamp per Shared Data Conventions §8. Respect API etiquette; no broad crawls beyond the dataset's own taxa.
- **Matching:** exact scientific-name title match first; follow redirects but record `redirectedFrom`; treat disambiguation pages and genus/species collisions as `ambiguous` requiring human review; `missing` is a recorded state. Wikipedia is **content**, never a taxonomy/phylogeny authority — no classification may be derived from it.
- **Versioning:** store `revisionId` (available from the REST summary/page APIs) so a packaged extract is reproducible and auditable.
- **Storage:** deduplicated per concept (one record, many referrers), packaged as dataset components under the manifest; offline via Cache API like any component.
- **Attribution/licensing:** Wikipedia text is CC BY-SA; packaged extracts must carry per-article attribution (title, URL, license, contributors link) and the dataset-level license notice; share-alike implications for the packaged dataset must be reviewed against `docs/DATA_POLICY.md` **before** any packaging ships. Do not redistribute article images (separate, per-file licensing).

---

## 11. Dataset vs application responsibilities

| Dataset (facts) | Application (behavior) |
| --- | --- |
| Topology, node/edge records, source provenance | Rendering, layout, visibility, expansion |
| Association assertions with type/status/evidence | Resolver selection, provisional marking, branch propagation |
| Divergence estimates (all), preferred-estimate designations | Display policy, fallback, formatting |
| Taxon-associated dates with interpretation | Row placement in summary zone |
| Summaries with attribution and match metadata | Which level's summary to show; offline retrieval |
| Indexes, manifest, hashes, assets | Download manager, verification, caching, lazy loading |
| — | SVG sampling, 2×2 layout, label density, toggles |

**Extend rather than duplicate:** `TaxonDetailSidebar` (not a parallel pane), `TreeDisplayProjection` sampling (not a second sampler), `divergence-estimates` schema (not a new age format), per-record lazy loading pattern (not a second fetch layer), settings/YAML convention (not ad-hoc flags), `displayNameResolver`/`rankHierarchy` (inside the new resolver).

## 12. Risks, open decisions, contract impact, tests

**Contracts eventually needing revision (identify only; not done here):**
1. A packaging/manifest definition — no contract covers offline dataset distribution (Phylogeny Contract §18 covers publication integrity, not packaging).
2. Taxon-associated temporal records — not owned by any contract; likely a Registry/Classification extension or a small dedicated contract.
3. Summary/reference-content records (Wikipedia) — new record type with licensing obligations.
4. Mapping contract: crown/stem expressiveness is currently rationale-text only; revisit after fixture experience (flagged in the fixture spec).
5. The absent acquisition/preparation contract, if the team wants it as a named document.

**Risks:** resolver performance at scale (mitigate: resolve visible nodes only, memoize by node + data version); force-layout limits are a separate pre-existing concern; CC BY-SA share-alike review before packaging summaries; PhyloPic redistribution rights still unresolved (inventory has no downloaded files — offline silhouettes **depend on resolving this**); topology-coupled node IDs make cross-version continuity fragile (typed-ID migration remains the long-term fix); service-worker scope on a GitHub Pages subpath; fixtures must never leak into production mapping data.

**Open design decisions:** accepted-status review workflow and who records events; whether provisional associations display by default or behind a setting; branch-label density rule; summary keying before registry concepts exist (provider usage vs candidate id); language policy for summaries (en-only first?); chunking thresholds (to be measured, not assumed).

**Settled navigation decisions:**

- Independent taxonomic classifications, initially CoL Base, MDD, AviList, and Reptile Database, remain separate exploration structures.
- Independent dated phylogenetic hypotheses remain separate structures and are not forced to reproduce classification hierarchies.
- Accepted exact correspondence permits direct switching. Candidate, provisional, unresolved, rejected, synonym-only, and weak association records do not qualify.
- Without an exact match, the user may choose a nearest matching ancestor or nearest matching descendant. The UI must present equally close alternatives and must not choose arbitrarily.
- Every classification retains its own most recently visited node and, where practical, its viewport and visibility state.
- Taxonomy-to-phylogeny navigation uses explicit correspondence records. Terminal representation, clade correspondence, and node association remain distinct; concepts and nodes need not have one-to-one counterparts.

**Current implementation status:**

- The browser currently renders a phylogenetic hypothesis and uses taxonomy mainly for annotation and detail information.
- Independent provider placements exist in the multi-source registry but are not yet rendered as independent taxonomy trees.
- Browser correspondence data is not a complete classification-to-classification navigation index.
- Navigation history and viewport capture/restore are not implemented.
- Existing correspondence candidates must not be promoted to accepted equivalences.

**Test requirements:** resolver determinism (fixture matrix T1–T10, property test: identical inputs ⇒ identical outputs; seeded-RNG independence); annotation correctness (status markers, no unresolved/rejected promotion, unary guard, zero-length-edge tolerance); sampling (pure preview determinism under injected RNG, branch-fairness distribution, <4-branch degradation); offline (download→verify→disconnect→explore; corrupt component detection; missing optional component tolerance; user-work survival across dataset removal); memory/parse budgets recorded for the largest dataset; Wikipedia records (attribution completeness, dedup, ambiguous/missing states). Synthetic fixtures must be labeled as such and never counted as human review decisions.

## 13. Recommended implementation sequence

1. **Shared resolver + fixture loading** (pure module; fixture spec F1–F10 + T1–T10 tests). Blocks everything display-related.
2. **Node annotation refactor** onto the resolver (replace `taxonomic_summary`/`cladeName` direct reads; add provisional markers).
3. **Branch annotation layer** + independent toggle (settings/YAML convention).
4. **Detail pane extension**: internal-node support, summary zone, pure 2×2 sampling preview.
5. **Manifest + offline storage**: manifest generation, service worker + Cache API, IndexedDB registry, download manager with explicit states and integrity checks.
6. **Wikipedia pipeline**: acquisition with provenance, matching review queue, packaging under the manifest, detail-pane summaries (depends on 5 and on a DATA_POLICY licensing review).
7. **Temporal data**: TimeTree estimate records after node-mapping review; taxon-associated date records after the contract decision (§12.2). UI slots exist from steps 2–4; they simply remain empty until data is approved.

Dependencies: 1 → 2,3,4; 5 → 6; mapping review → production associations and 7; licensing reviews gate 6 and offline silhouettes.

## 14. Future comparative visualization

Comparative visualization of independent classifications is deferred. Future work may show simultaneous classifications, agreement and disagreement, differently colored branches, and defensible divergence or reconvergence. It must also represent split/lump behavior and uncertain correspondence honestly.

This work must not be inferred from matching names or from the MRCA of mapped terminals. It must remain optional and must not merge the source hierarchies.

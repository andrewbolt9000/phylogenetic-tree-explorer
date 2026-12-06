# CladoVision architecture and documentation discovery

**Phase:** 1 - discovery and documentation design only

**Revision:** 1

**Evidence baseline:** local working tree based on commit `eef02ec`, including pre-existing modified, untracked, and ignored files. This is not a description of that commit alone.

**Scope:** current data preparation, retained evidence, browser packages, runtime wiring, reproducibility, and a proposal for subsequent documentation. No production code, datasets, schemas, image associations, artwork, or existing audits were changed.

## 1. Executive summary

CladoVision is a static HTML/ES-module application with Python and Node build-time tooling. Its current implementation is not one linear ingestion pipeline:

1. **Taxonomy:** retained CoL Base, MDD, AviList, and Reptile Database inputs feed a source-scoped tetrapod registry. Only its **CoL Base component** feeds the progressive taxonomy browser package.
2. **Phylogeny:** a retained tetrapod Newick tree feeds persistent full-tree identities and normalized source records. A separate, older candidate-selection pipeline produces **Working 314**, whose source paths are reconciled with the full tree. The browser displays Working 314, not the entire full tree.
3. **Images:** CoL browser placements and a pinned PhyloPic catalogue produce separate association, rights, representative, and SVG assets. Taxonomy packaging does not require images.
4. **Audits:** broader PhyloPic matching, GBIF rank checks, specialist comparisons, and rights-completion investigations produce review artifacts. They are not production association inputs.

The default view is CoL Base taxonomy. The only officially supported phylogeny choice is Working 314. This is established by [`index.html`](../../index.html), `initializeVisualization()` and `initializeCoLBaseTaxonomy()`, and [`src/data/treeViewSupport.js`](../../src/data/treeViewSupport.js), not by the many older dataset directories.

Important qualifications:

- **Software validity is not scientific acceptance.** Current registry concepts are source-scoped candidates. Computed internal-node correspondences remain candidates; approximate cross-view navigation is not an accepted equivalence.
- **Retained does not mean publishable.** Working 314 and the full-tree source metadata explicitly retain unresolved release, units, and redistribution questions. ASW and NCBI are limited candidate audits, not complete retained taxonomy releases.
- **The current package is not the full CoL release.** Its browser index contains 142,908 placements/usages in 349 components, including detached package-boundary components.
- **Reproducibility has gaps.** Ignored raw inputs, persistent UUID registries, local environment dependencies, manual Working 314 publication, timestamp-sensitive outputs, and stale metadata prevent a defensible clean-clone, one-command rebuild claim.
- **Existing reports need qualification.** The specialist audit's `genuinelyIndependentCorroboration` and rights audit's creator-completeness claims are stronger than their implementation establishes. These reports were inspected, not altered.

### Evidence vocabulary

This report uses the requested status vocabulary:

| Status | Meaning in this report |
| --- | --- |
| `implemented_and_verified` | A narrowly stated software property was inspected and directly checked in this phase; the verification scope is named. |
| `implemented_but_partially_verified` | Implementation and some tests/artifacts exist, but end-to-end, browser, source, or scientific validation is incomplete. |
| `implemented_but_not_verified` | Code or artifacts were found, but the relevant execution was not validated in this phase. |
| `audit_only` | Investigation/review evidence, not production acceptance or integration. |
| `planned_or_deferred` | Contract, fixture, or product intention without an established current production path. |
| `obsolete_or_superseded` | An older route replaced for the current supported product; retained files are not recommended for deletion. |

**Evidence labels:** “observed” means direct source/artifact inspection; “tested here” means the commands in section 7 actually ran; “reported” means a retained report or manifest says it; “interpretation” identifies an architectural conclusion rather than a provider assertion. No live browser verification or fresh scientific/provider validation was performed.

## 2. Repository inventory and important entry points

### Table 1. Artifact classes and ownership

| Area | Important paths | Current role and maintenance |
| --- | --- | --- |
| Product shell | [`index.html`](../../index.html), [`package.json`](../../package.json), [`run_server.py`](../../run_server.py) | Hand-maintained static application, scripts/dependencies, and local HTTP server. Most application orchestration is inline in the HTML, not a separate application entry module. |
| Runtime | [`src/`](../../src/) | Hand-maintained ES modules and colocated Node tests. Data loading, scientific resolution, graph projection, rendering, settings, UI, and state are separate modules, with substantial coordination in the HTML. |
| Raw taxonomy | [`data/initial_lists/raw_source/`](../../data/initial_lists/raw_source/) | Locally retained source CSV/XLSX/ColDP material; ignored by Git. Raw bytes are evidence, not hand-editable normalized data. |
| Raw phylogeny | [`data/time_tree_raw_data/`](../../data/time_tree_raw_data/) | Locally retained TT6 tetrapod and gymnosperm Newick/tip-metrics files; ignored with an explicit redistribution warning. Gymnosperm files have no traced current browser route. |
| Source manifests | [`data/source-snapshots/`](../../data/source-snapshots/), [`scripts/build_source_snapshot_manifests.py`](../../scripts/build_source_snapshot_manifests.py) | Generated hashes/inventory combined with explicitly authored release, coverage, acquisition, and rights assessments. Do not mistake a generated manifest's assertions for independently verified source terms. |
| Prepared providers | [`data/providers/`](../../data/providers/), [`scripts/pipeline/`](../../scripts/pipeline/) | Generated normalized provider views, diagnostics, comparisons, and indexes. These are distinct from raw snapshots and from the later tetrapod registry. |
| Tetrapod registry | [`data/taxonomy-registry-tetrapod-multi-source-v1/`](../../data/taxonomy-registry-tetrapod-multi-source-v1/) | Generated source records, concepts, usages, external identifiers, placements, and candidate correspondences, separately partitioned by provider. |
| Taxonomy browser | [`data/col-base-taxonomy-browser-v1/`](../../data/col-base-taxonomy-browser-v1/) | Generated structural shards, deferred details, search and sampling indexes. Current browser input. |
| Image browser package | [`data/col-base-phylopic-v1/`](../../data/col-base-phylopic-v1/) | Generated associations, representatives, rights audit, retained catalogue pages and local SVGs. Current browser input. |
| Withdrawal decisions | [`data/image-rights/withdrawals.json`](../../data/image-rights/withdrawals.json) | Maintained decision/control input, currently an empty `withdrawals` object. Not inferred from taxonomy or a resolver result. |
| Phylogeny foundation | [`data/full-tree/`](../../data/full-tree/) | Generated normalized nodes/edges/metrics and reconciliation, plus initialized identities/registries that must be preserved as authoritative identity inputs. |
| Working phylogeny | [`data/working-314/`](../../data/working-314/) | Generated local-working projection, classifications, per-taxon detail records and temporal evidence. Runtime-supported does not mean cleared for redistribution. |
| Image investigations | [`data/col-base-phylopic-matching-audit-v1/`](../../data/col-base-phylopic-matching-audit-v1/), [`data/col-base-phylopic-rank-audit-v1/`](../../data/col-base-phylopic-rank-audit-v1/), [`data/col-base-phylopic-independent-source-audit-v1/`](../../data/col-base-phylopic-independent-source-audit-v1/), [`data/col-base-phylopic-rights-completion-v1/`](../../data/col-base-phylopic-rights-completion-v1/) | `audit_only`; generated evidence ledgers, caches, reports and human-review queues. No traced consumer promotes them into the production builder. |
| Earlier investigations | [`data/initial_lists/`](../../data/initial_lists/) | Candidate rosters, source comparisons, TimeTree and PhyloPic inventories, taxonomic reviews and temporal investigations. Some feed Working 314; others are evidence only. Location alone does not imply dependency. |
| Contracts and validators | [`data/schemas/`](../../data/schemas/), [`docs/architecture/`](../architecture/), [`scripts/taxonomy_schema_validation.py`](../../scripts/taxonomy_schema_validation.py), [`src/data/taxonomyPackageValidator.js`](../../src/data/taxonomyPackageValidator.js) | Schemas, design contracts and cross-record validation. Multiple generations coexist; schema versions do not imply all prose contracts are implemented. |
| Earlier datasets/fixtures | [`data/mammals/`](../../data/mammals/), [`data/mammals-600/`](../../data/mammals-600/), [`data/animals/`](../../data/animals/), [`data/tetrapods/`](../../data/tetrapods/), [`data/idealized-cladovision/`](../../data/idealized-cladovision/), [`data/test-fixtures/`](../../data/test-fixtures/) | Older product paths or fixtures, not current selector-supported datasets. Some legacy PhyloPic assets/inventories are still reused, so “not selectable” does not mean wholly unused. |
| Pilots/prototypes | [`data/taxonomy-pilots/`](../../data/taxonomy-pilots/), [`data/taxonomy-prototypes/`](../../data/taxonomy-prototypes/) | Bounded package/schema experiments. The 100k CoL prototypes are not prerequisites of the current four-source builder. |
| Existing narrative | [`ABOUT.md`](../../ABOUT.md), [`AGENTS.md`](../../AGENTS.md), [`docs/PROJECT_SPEC.md`](../PROJECT_SPEC.md), [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/DATA_POLICY.md`](../DATA_POLICY.md), [`docs/ROADMAP.md`](../ROADMAP.md) | Project intent and contributor policy. The one-line [`README.md`](../../README.md) is not a usable contributor entry point. Numerous root milestone reports are historical claims, not a current architecture index. |

No repository CI directory was present at `.github/` in the inspected worktree. No consolidated Python dependency manifest or top-level build orchestrator was found. Backup files and local caches coexist with active code; none should be treated as authoritative merely because they are nearby.

## 3. Reconstructed end-to-end pipeline

### 3.1 Source acquisition and provider preparation

The current ingestion commands principally **read retained files**. They do not establish a complete, automated acquisition workflow.

| Stage | Inputs and implementation | Transformation, output and evidence boundary |
| --- | --- | --- |
| CoL preparation | Base 26.10 ColDP directory; [`scripts/pipeline/ingest_catalogue_of_life_base.py`](../../scripts/pipeline/ingest_catalogue_of_life_base.py) | Streams source tables into compact gzip JSONL indexes for identifiers, parents, names, relations, references, distributions, vernacular names, type material and species estimates. Retains malformed rows, duplicate/FK diagnostics and hashes in [`data/providers/catalogue-of-life-base-26.10/`](../../data/providers/catalogue-of-life-base-26.10/). SQLite is a **build-time index**, not an application backend. |
| MDD preparation | Species CSV, synonym/nominal-name CSV and `release.toml`; [`scripts/pipeline/ingest_mdd_v2_5.py`](../../scripts/pipeline/ingest_mdd_v2_5.py), `normalize_species_records()`, `normalize_synonym_records()` | Separates original/source values from underscore-to-space normalization, classification and accepted-target resolution. Missing and duplicated provider IDs produce diagnostics. Outputs [`data/providers/mdd-v2.5/`](../../data/providers/mdd-v2.5/). A nominal-name row is not automatically proof of current concept equivalence. |
| AviList preparation | Short and extended v2026 XLSX; [`scripts/pipeline/ingest_avilist_v2026.py`](../../scripts/pipeline/ingest_avilist_v2026.py), `read_xlsx()`, `normalize_workbook()` | Parses ZIP/XML, retaining worksheets, source row/cell values, formula indicators and variants. Compares variants without replacing either. Outputs [`data/providers/avilist-v2026/`](../../data/providers/avilist-v2026/). Main-sheet row counts include rows later excluded as empty by registry preparation. |
| Reptile preparation | October 2026 checklist XLSX; [`scripts/pipeline/ingest_reptile_database_2026.py`](../../scripts/pipeline/ingest_reptile_database_2026.py), `normalize_workbook()` | Separates main checklist, changes, release notes, full source rows and diagnostics in [`data/providers/reptile-database-2026/`](../../data/providers/reptile-database-2026/). A complete retained checklist is not a complete copy of the provider's website or synonym literature. |
| Snapshot inventory | Retained raw/provider files; [`scripts/build_source_snapshot_manifests.py`](../../scripts/build_source_snapshot_manifests.py) | Produces the seven manifests in [`data/source-snapshots/`](../../data/source-snapshots/), explicitly distinguishing complete retained material from limited ASW/NCBI audit evidence. Several original retrieval timestamps remain null. |

**Actual dependency:** the current tetrapod registry reads raw CoL/MDD/XLSX inputs and snapshot manifests directly. It does **not** simply concatenate the prepared provider JSON files. Prepared outputs help establish provenance and are consumed by some specialist audits, but must not be drawn as a mandatory normalization hop into every build.

### 3.2 Source-scoped taxonomy registry

[`scripts/build_multi_source_tetrapod_registry.py`](../../scripts/build_multi_source_tetrapod_registry.py), `build_registry()`, is the current producer of [`data/taxonomy-registry-tetrapod-multi-source-v1/`](../../data/taxonomy-registry-tetrapod-multi-source-v1/).

- `SOURCE_DEFINITIONS` pins four source manifests and raw inputs.
- `selected_col_record()` selects CoL tetrapod-class records and explicit accepted boundary IDs, not all CoL life.
- `iter_col_source_records()` includes a special physical-row recovery for missing boundary rows. This is material to the recovered Aves `V2` boundary; it is not generic repair of every malformed CoL row.
- `emit_col_base()` makes provisional source-scoped concepts for accepted records; usages retain original name, rank, authorship, source status, source dataset ID, accepted target and source parent. Synonym linkage requires a uniquely resolved accepted source occurrence.
- CoL placements retain `parentPlacementId`, `sourceParentRecordId` and a resolution category. Missing/ambiguous/out-of-package parentage is not replaced with a fabricated universal root.
- `emit_non_col()` preserves specialist classifications as source fields, but currently writes `parentPlacementId: null` and `parentResolution: "provider_path_only"`. These components are **not fully traversable specialist classification trees** equivalent to the CoL component.
- Source records use exact TSV/CSV byte-range locators or XLSX worksheet coordinates. [`scripts/source_record_locator.py`](../../scripts/source_record_locator.py), `SourceRecordRetriever`, verifies snapshot/file/record hashes for bounded retrieval.
- Matching uses name, authorship, rank and namespaced external-ID evidence without merging provider concepts. `emit_candidate_group()` and `emit_external_group()` emit provisional/unresolved candidates.
- `build_registry()` also invokes [`scripts/build_synonym_correspondences.py`](../../scripts/build_synonym_correspondences.py), `emit_synonym_candidates_from_package()`. Those records preserve the synonym usage, its within-provider target, and a separate cross-provider accepted candidate.
- Staging/checkpoint files and SQLite permit bounded/resumable preparation. Manifest component hashes are generated separately from source evidence.

The current manifest records 142,908 CoL usages/placements. Direct row-count and SHA-256 checks of the CoL placement and source-record streams matched that manifest. The retained validation report still says 142,907 for CoL: see section 9.

There is no traced production curated CladoVision reference classification. The registry's audit explicitly says none is built. [`scripts/build_full_taxonomy_registry.py`](../../scripts/build_full_taxonomy_registry.py) is a separate all-source route including XR, documented in [`docs/architecture/full-taxonomy-registry-build-v1.md`](../architecture/full-taxonomy-registry-build-v1.md); its default full-package directory was not present in this inventory. It is not the source consumed by the browser-package builder.

### 3.3 Progressive taxonomy packaging

[`scripts/build_col_base_browser_package.py`](../../scripts/build_col_base_browser_package.py), `build()`, reads exactly three streams from the registry's `components/col_base/`: placements, name usages and source records.

It derives:

- Component membership from retained parent links.
- A navigable subset consisting of accepted/provisional usages and necessary contextual ancestors.
- Structural node type from retained navigable children, **not taxonomic rank**. A terminal placement is not necessarily a species.
- Confirmed-synonym navigation from an explicit accepted usage target; other usages remain searchable/detail-only.
- Root/component boundary labels; complete-component descendant sampling metadata.
- Parent-hashed structural buckets and placement-hashed detail buckets using FNV-1a over UTF-8.

Outputs are [`data/col-base-taxonomy-browser-v1/manifest.json`](../../data/col-base-taxonomy-browser-v1/manifest.json), [`component-index.json`](../../data/col-base-taxonomy-browser-v1/component-index.json), [`name-index.json.gz`](../../data/col-base-taxonomy-browser-v1/name-index.json.gz), `components/<assetId>/branch-NNN.json.gz`, `components/<assetId>/sampling.json.gz`, and `details/detail-NNN.json.gz`.

Observed package figures: 349 components, 256 possible structure buckets per component, 512 detail buckets, 272 emitted structure files, 512 detail files, and a 12,782,869-byte compressed name index. The component index is 405,760 bytes. These are package bytes, not measured browser memory or response times.

The package manifest records schema/builder/source-package metadata and sizes, but **does not supply per-shard SHA-256 hashes or its own package-version identity**. The application currently obtains the registry package identity through its inline descriptor. Do not describe this as a fully self-verifying generic package loader.

### 3.4 Phylogeny preparation and temporal evidence

There are two related paths sharing the same retained Newick bytes:

**Full-tree identity path**

1. [`scripts/pipeline/tt6_lexical_parser.py`](../../scripts/pipeline/tt6_lexical_parser.py) parses source structure and exact lexical branch tokens.
2. [`scripts/pipeline/uuid_registry.py`](../../scripts/pipeline/uuid_registry.py) explicitly initializes permanent node/edge UUID registries. Ordinary loading validates and reuses them; it does not allocate replacements.
3. [`scripts/pipeline/build_full_tree.py`](../../scripts/pipeline/build_full_tree.py) constructs normalized nodes, edges and tip metrics. Source topology, branch token text and source keys remain distinguishable from numeric convenience values.
4. [`scripts/pipeline/build_manifests.py`](../../scripts/pipeline/build_manifests.py) manages dataset/hypothesis identities, source/build manifests and scientific-content hashes. Its `--build` command calls `build_full_tree()` itself; running both is not a mandatory double-build stage.
5. [`scripts/pipeline/build_full_tree_node_metrics.py`](../../scripts/pipeline/build_full_tree_node_metrics.py) derives structural and raw-distance metrics from normalized nodes/edges. It checks raw numeric tokens with `Decimal`, rejects invalid/missing/negative lengths, and retains methodology. Raw-distance metrics are not automatically published divergence ages.

The retained build manifest reports 49,671 nodes, 49,670 edges, 24,916 terminals and 24,755 internal nodes. The source SHA-256 is `91e0ac26eed51f738af365f40f18b05d5433115d250999a0f449dc45f74b4743`. [`data/full-tree/source-snapshot.json`](../../data/full-tree/source-snapshot.json) explicitly leaves release/retrieval/redistribution verification unresolved.

**Working projection path**

[`scripts/build_working_200.py`](../../scripts/build_working_200.py), despite its name, selects all 314 eligible candidates. Its `INPUTS` include the 500-candidate roster, exact TimeTree distribution audit, image metadata audit, source comparison and taxonomic-review CSVs, local image inventory and the original Newick.

`project_tree()` keeps the structural root, every selected terminal's original ancestors, original retained edges/branch lengths and unary nodes. It produces legacy `tax_working_*` / `ancestor_working_*` IDs, a source-node map, classifications, details, selection/provenance and image records. Its checks establish preservation of selected source paths, **not acceptance of taxonomic concepts**.

The retained [`data/working-314/validation.json`](../../data/working-314/validation.json) reports 314 terminals, 2,376 projected nodes and 1,749 unary nodes. [`metadata.json`](../../data/working-314/metadata.json) says `local_working_dataset_not_for_redistribution`, unreviewed source-record matching, and original membership dependent on both exact TimeTree and exact PhyloPic names.

Additional preparation:

- [`scripts/build_terminal_classifications.mjs`](../../scripts/build_terminal_classifications.mjs) calls [`src/data/terminalClassifications.js`](../../src/data/terminalClassifications.js): consolidates per-candidate provider assertions into independent classification paths and explicit completeness/missing-match states. No cross-provider gap filling.
- [`scripts/build_node_correspondences.mjs`](../../scripts/build_node_correspondences.mjs) calls [`src/data/nodeCorrespondences.js`](../../src/data/nodeCorrespondences.js): computes group membership/MRCA evidence over the sampled terminals. Expected totals are 607 evaluated groups, 584 exact sampled correspondences on 152 nodes; “exact” here is set equality in the sample, not a reviewed full biological circumscription.
- [`scripts/build_working314_divergence_estimates.mjs`](../../scripts/build_working314_divergence_estimates.mjs) calls [`src/data/workingDivergenceEstimates.js`](../../src/data/workingDivergenceEstimates.js): consumes the retained [`estimate_inventory.jsonl`](../../data/initial_lists/working314_published_temporal_evidence_v1/estimate_inventory.jsonl), not fresh API calls. It keeps adjusted, precomputed, summary and individual-study estimates distinct; precomputed uncertainty is not transferred to other fields. Adjusted-age preference refers to the explicit decision in [`ABOUT.md`](../../ABOUT.md).
- [`scripts/pipeline/build_working314_full_tree_reconciliation.py`](../../scripts/pipeline/build_working314_full_tree_reconciliation.py) joins Working IDs/source paths and selected-MRCA relationships to persistent full-tree identities, with pinned input hashes. Direct source identity and sampled MRCA are not interchangeable.

TimeTree API estimates have correspondence grades and limitations. Aves 1.3 projection-based temporal candidates are explicitly excluded by the divergence builder; their mention in the overview is not evidence of a selectable Aves phylogeny.

### 3.5 PhyloPic production packaging and separate audits

[`scripts/build_col_phylopic_package.py`](../../scripts/build_col_phylopic_package.py) consumes browser structure/details, retained or fetched build-specific PhyloPic catalogue pages, Working 314 reuse assertions, and the withdrawal registry.

`main()` enumerates all terminal placements independently of image availability. It can assign `verified_direct` through a unique exact CoL-name/specific-PhyloPic-node match, or qualifying Working 314 reuse. Ambiguous matches and synonym/alias candidates remain separate outcomes. **The label `verified_direct` is the builder's operational category, not independent proof of image subject identity or a human review decision.**

It then assesses rights, obtains/validates SVGs where permitted by its policy, records source metadata and SVG hashes, and derives ancestor representative pools. NC and SA licenses are not automatically excluded; obligations and the project's noncommercial-use rationale are retained. Unclear/unsupported terms require review. This is a software policy description, not a fresh legal determination.

The retained [`coverage-report.json`](../../data/col-base-phylopic-v1/coverage-report.json) reports 60,168 terminal placements, 1,262 direct associations/valid SVG assets, 128 candidate associations, four ambiguous matches and 58,774 no-image outcomes, using 13,370 catalogue images from build 564. It also reports 96 missing creator metadata records. These are not universal taxon or independently verified artwork-coverage counts.

The audit branch is separate:

| Producer | Inputs and outputs | Boundary |
| --- | --- | --- |
| [`scripts/audit_col_phylopic_matching.py`](../../scripts/audit_col_phylopic_matching.py) | Existing associations, catalogue snapshots, CoL usages/synonyms and bounded external resolver evidence -> candidate, confirmed-synonym, rights-enrichment, conflict ledgers and report. | Review evidence only; includes 163 lineage-only and 374 conflicting synonym candidates, with 61 artwork collision cases. |
| [`scripts/audit_phylopic_rank_verification.py`](../../scripts/audit_phylopic_rank_verification.py) | Original PhyloPic names plus separate CoL accepted queries -> cached GBIF v1 responses, rank and selected-conflict ledgers. | 163 lineage-only + 84 selected conflict records; 185 deduplicated queries. Open Tree was investigated but not used for retained candidate resolutions in this extension. |
| [`scripts/audit_phylopic_independent_sources.py`](../../scripts/audit_phylopic_independent_sources.py) | Prior 247 audit records, raw MDD CSVs, prepared AviList extended/Reptile JSON and ASW audit -> specialist evidence and queues. | Reported 220 original-name resolutions; independence/identity interpretations need qualification (section 9). |
| [`scripts/audit_phylopic_rights_completion.py`](../../scripts/audit_phylopic_rights_completion.py) | 31 prior rights references representing 29 artworks, cached image API/HTML/deed responses and local withdrawal registry -> rights ledger and queue. | Creator/uploader inference is not adequately supported (section 9). No promotion into production. |

All 61 collisions remain unresolved in the rank and specialist summaries. Name or rank evidence does not establish which competing subject an artwork depicts.

### Figure D01. Current processing routes

**Scope:** implemented major dependencies, not every helper or historical experiment. **Audience:** contributors and documentation authors. **Revision:** 1. Solid arrows are traced consumption; the dashed arrow is explicitly non-accepted candidate evidence. There is no audit-to-production promotion arrow.

```mermaid
flowchart TD
  RAW["SOURCE: retained CoL / MDD / AviList / Reptile files"]
  PREP["BUILD: prepared provider views + snapshot manifests"]
  REG["TAXONOMY: separate source registry components"]
  BROWSE["TAXONOMY: CoL progressive browser package"]
  TREE["SOURCE: retained tetrapod Newick + tip metrics"]
  FULL["PHYLOGENY: persistent registries + normalized full tree"]
  WORK["PHYLOGENY: Working 314 local projection"]
  ANN["PHYLOGENY: classifications, estimates, reconciliation"]
  PP["SOURCE: PhyloPic build 564 + withdrawal decisions"]
  IMG["IMAGES: associations, representatives, local SVGs"]
  AUD["AUDIT ONLY: matching / rank / specialist / rights"]
  QUEUE["REVIEW: unresolved and candidate queues"]
  UI["RUNTIME: independent taxonomy / phylogeny views"]
  RAW --> PREP
  RAW --> REG
  PREP -->|"snapshot manifests"| REG
  REG -->|"CoL component only"| BROWSE
  TREE --> FULL
  TREE --> WORK
  WORK --> ANN
  FULL --> ANN
  BROWSE --> IMG
  PP --> IMG
  WORK -->|"reuse assertions"| IMG
  IMG --> AUD
  PREP -->|"selected provider evidence"| AUD
  AUD -.->|"candidate evidence; no acceptance"| QUEUE
  BROWSE --> UI
  ANN --> UI
  WORK --> UI
  IMG --> UI
  classDef taxonomy fill:#fff,stroke:#287A50,stroke-width:2px,color:#202020;
  classDef phylogeny fill:#fff,stroke:#B84C4C,stroke-width:2px,color:#202020;
  classDef source fill:#fff,stroke:#4779A8,stroke-width:2px,color:#202020;
  classDef review fill:#fff,stroke:#A47A36,stroke-width:2px,color:#202020;
  class REG,BROWSE taxonomy;
  class FULL,WORK,ANN phylogeny;
  class RAW,PREP,TREE,PP source;
  class AUD,QUEUE review;
  linkStyle default stroke:#555,stroke-width:2px;
```

**Caption and limitations:** Working 314 additionally consumes candidate/source/image audit inputs; temporal estimates additionally consume the retained estimate inventory. Those dependencies are specified in sections 3.4-3.5 rather than expanded into an unreadable graph. Prepared provider JSON is not a universal registry prerequisite. Legend: `SOURCE` = retained evidence, `BUILD` = transformation, `TAXONOMY`/`PHYLOGENY` = independent structures, `AUDIT ONLY`/`REVIEW` = non-production evidence, `RUNTIME` = current consumers. References: the builders and loaders cited in sections 3.1-3.5 and 6.

## 4. Scientific data model and identity/provenance rules

### Table 2. Implemented entities versus intended contracts

| Entity | Current representation | Identity/provenance and limitations |
| --- | --- | --- |
| Source snapshot/occurrence | Snapshot manifests; `source-records.jsonl.gz`; [`source-record-locator.schema.json`](../../data/schemas/source-record-locator.schema.json), [`tetrapod-registry-source-record.schema.json`](../../data/schemas/tetrapod-registry-source-record.schema.json) | Snapshot ID, provider release, file, ordinal, byte-range/worksheet coordinate and hash. Provider-native ID can be missing or duplicated; it does not replace occurrence identity. |
| Taxonomic concept | Registry concept records; [`tetrapod-registry-records.schema.json`](../../data/schemas/tetrapod-registry-records.schema.json), `concept` | `pe:taxon:*`, source occurrence, provider/release, provisional lifecycle and circumscription basis. These are source-scoped concepts, not a curated global species registry. |
| Name usage | Same schema, `usage` | `pe:name-usage:*`; original and display name, rank, authorship, source/normalized status, accepted usage target and optional mapped concept. Unresolved usages need not acquire a concept. |
| External identifier | Same schema, `externalIdentifier` | Namespaced value, subject, source field, provider/release and review status. Matching an external ID is candidate evidence, not automatic cross-provider identity. |
| Classification placement | Same schema, `placement` | `pe:classification-placement:*`, classification/release IDs, subject type, source usage, parent and parent-resolution state. UI nodes are placements, not just concept IDs or name strings. |
| Curated classification | [`classification-contract-v1.7.md`](../architecture/classification-contract-v1.7.md), [`classification-release.schema.json`](../../data/schemas/classification-release.schema.json) | The prose contract has separate entry/placement assertions, primary/alternative roles and unplaced states. The deployed source-placement format is simpler; no production curated release was established. |
| Cross-provider source match | Registry reconciliation streams | Provisional/unresolved name/ID evidence, distinct from taxonomy-to-phylogeny mappings. Synonym candidates have their own stream and endpoints. |
| Phylogeny node/edge | Full-tree records and UUID registries | Permanent typed node/edge UUIDs keyed to source checksum and structural path; original topology and lexical values retained. Working IDs are legacy projection identifiers, not those UUIDs. |
| Taxonomy-phylogeny mapping | [`taxonomy-correspondence-set.schema.json`](../../data/schemas/taxonomy-correspondence-set.schema.json), Working mapping/evidence documents | Relationship types include `terminal_representation`, `clade_correspondence`, `node_association`; status, scope and provenance matter. Working sampled-set evidence is not an accepted mapping assertion. |
| Review | Schema `reviewHistory`; Working `review_decisions`; audit dispositions | Accepted/provisional/unresolved/rejected outcomes are not interchangeable with match confidence, source acceptance, concept lifecycle or documentation status. The internal-node builder does not convert recommendations into decisions. |
| Time/metrics | [`divergence-estimates.schema.json`](../../data/schemas/divergence-estimates.schema.json), full-tree node metrics, Working divergence records | Ma estimates, uncertainty, provider/method, correspondence grade and preferred representation remain distinct from raw Newick distances and derived conditional positions. |
| Enrichment | [`taxonomic-enrichment.schema.json`](../../data/schemas/taxonomic-enrichment.schema.json) | Wikipedia and PhyloPic schema support exists independently of taxon inclusion. The current production image format is a separate bucketed association format; no active Wikipedia fetch/packaging route was established. |
| Artwork and association | Image-package association records | Placement/classification/release identity is separate from PhyloPic image UUID, specific/general taxon nodes, creator, uploader, attribution, license, SVG and source hashes. |
| Withdrawal | [`data/image-rights/withdrawals.json`](../../data/image-rights/withdrawals.json) | Artwork UUID keyed statuses; `requested` and `withdrawn` suppress eligibility. It is not a taxonomic rejection and does not change source parentage. |

### Identity generations must remain explicit

- The shared contract requires permanent opaque typed UUIDv4 IDs: [`docs/architecture/shared-data-conventions-v1.0.md`](../architecture/shared-data-conventions-v1.0.md).
- Full-tree registries actually allocate random `uuid.uuid4()` values once and persist them.
- Taxonomy's `deterministic_uuid()` derives bytes from a SHA-256 key and sets UUID version/variant bits. These have UUIDv4-shaped syntax but are **deterministically generated**, unlike random UUID allocation. Documentation must state the mechanism and its snapshot/builder key scope, not promise cross-release biological identity.
- Working 314, older hypotheses, schema versions such as `1.0`, registry package version `1.0.0`, PhyloPic build `564`, and provider releases are different version/identity systems.
- Some current source fields use null, omission, empty strings or explicit status text differently. The shared contract describes the desired semantics; it is not proof that every legacy record follows them.

### Figure D02. Identity relationships, without a universal taxonomy merge

**Scope:** conceptual view of implemented references; not a complete JSON schema or a cardinality specification. **Audience:** data maintainers. **Revision:** 1.

```mermaid
flowchart LR
  SS["SOURCE: snapshot + release"]
  SR["SOURCE: occurrence + locator + hash"]
  NU["TAXONOMY: name usage"]
  TC["TAXONOMY: source-scoped concept"]
  CP["TAXONOMY: release-scoped placement"]
  MC["REVIEW: mapping assertion + type + status + scope"]
  PN["PHYLOGENY: hypothesis/version + node"]
  IA["IMAGE: placement association"]
  AW["SOURCE: artwork UUID + rights evidence"]
  WD["REVIEW: withdrawal status"]
  SS --> SR
  SR --> NU
  NU -->|"optional mappedConceptId"| TC
  CP -->|"typed subject"| TC
  CP -->|"sourceNameUsageId"| NU
  CP -->|"parentPlacementId within source hierarchy"| CP
  TC -.->|"candidate or reviewed mapping; inspect status"| MC
  MC -.->|"not automatically exact"| PN
  IA --> CP
  IA --> AW
  WD -->|"suppresses use, not taxonomy"| IA
  classDef taxonomy fill:#fff,stroke:#287A50,stroke-width:2px,color:#202020;
  classDef phylogeny fill:#fff,stroke:#B84C4C,stroke-width:2px,color:#202020;
  classDef source fill:#fff,stroke:#4779A8,stroke-width:2px,color:#202020;
  classDef review fill:#fff,stroke:#A47A36,stroke-width:2px,color:#202020;
  class NU,TC,CP taxonomy;
  class PN phylogeny;
  class SS,SR,AW source;
  class MC,WD review;
  linkStyle default stroke:#555,stroke-width:2px;
```

**Caption/legend:** solid arrows are record references or control relationships, not evolutionary edges; dashed arrows explicitly require assessment and are not accepted identity by default. Placements can also refer to unresolved name usages instead of concepts. Taxonomy and phylogeny remain independent. References: Table 2; exact-navigation predicates in [`treeViewContract.js`](../../src/data/treeViewContract.js) and [`treeViewSelectors.js`](../../src/data/treeViewSelectors.js).

### Table 3. Scientific-integrity principles: evidence and gaps

| Principle | Implementation evidence | Qualification/gap |
| --- | --- | --- |
| Taxonomy and phylogeny are independent | Separate builders, `createTaxonomyView()` / `createPhylogenyView()`, `TaxonomyBrowserLoader` versus `HypothesisLoader`. | Sharing the force renderer does not make taxonomy an evolutionary tree. |
| Classification belongs to provider/release | Registry usage/placement identities; `taxonomyViewKey(classificationId, releaseId, componentId)`. | Specialist paths are not yet reconstructed as browsable hierarchies. |
| Preserve assertions and disagreements | Raw snapshots/locators; original/normalized fields; candidate and non-exact ledgers. | ASW/NCBI raw provider releases are absent; source independence requires more than a provider label. |
| Names are not concepts; similarity is insufficient | Separate usage/concept IDs; ambiguity-aware candidate generation; candidate schema excludes automatic accepted status. | Production PhyloPic `verified_direct` still uses a name-based rule. |
| Distinguish uncertain/rejected states | Correspondence schemas, Working `review_decisions`, `ResolvedScientificInputs.RESOLUTION_STATES`, explicit audit outcomes. | Status vocabularies differ by subsystem; an audit outcome is not a review decision. |
| Exact cross-view navigation requires accepted correspondence | `correspondenceSupportsExactNavigation()` plus scoped endpoint selection and uniqueness in `selectExactNodeCorrespondences()`; tested here. | The predicate permits `exact` to be absent (`!== false`); names/IDs alone remain approximate. No current accepted cross-view dataset was established. |
| Weaker associations remain weaker | `resolveCrossViewLanding()` labels stable-ID/name/rank/synonym/descendant fallback as approximate; tested here. | Approximate landing can be useful UX without proving equivalence. |
| Missing information is not invented | Null source metadata, unresolved synonym/parent states, explicit loader errors and missing scientific-resolution states. | Legacy/schema/report interpretations still need reconciliation; rights creator inference is a counterexample. |
| Taxon inclusion independent of enrichment | Registry and CoL browser build have no image or phylogeny membership filter. | Historical Working 314 selection explicitly depends on TimeTree **and PhyloPic** eligibility. Do not generalize taxonomy-first inclusion to that dataset. |
| Honest coverage/boundaries | CoL forest components and `parentKind`; detail-only unresolved search; source snapshot `coverageStatus`. | Older single-root prose and “full registry” documents describe different scopes. |
| Derived values retain method/provenance | Full-tree metric manifests; separate Working estimate kinds; source-path/MRCA reconciliation. | API field semantics and Newick units remain partly unverified. |
| Rights, creator and suppression distinctions | Production `image_record()` separates creator attribution from contributor; rights modal labels both; withdrawal filtering tested. | Rights audit conflates an Uploaded credit with creator identity; runtime withdrawal refresh is not live. |

## 5. Source-provider inventory and production/audit distinctions

### Table 4. Retained sources and actual consumers

| Source/version | Retained evidence and completeness | Actual role; rights/version caveat |
| --- | --- | --- |
| CoL Base 26.10, dataset 316595; manifest publication 2026-10-14 | [`catalogue-of-life-base-26.10.snapshot-manifest.json`](../../data/source-snapshots/catalogue-of-life-base-26.10.snapshot-manifest.json), raw ColDP and prepared indexes. Manifest reports 5,444,695 NameUsage rows. | Current taxonomy source through a tetrapod subset. Metadata states CC BY 4.0; source acquisition time null; malformed/FK findings retained. |
| CoL XR 26.10, dataset 316691; 2026-10-16 | [`catalogue-of-life-xr-26.10.snapshot-manifest.json`](../../data/source-snapshots/catalogue-of-life-xr-26.10.snapshot-manifest.json), retained extended ColDP directory. | Excluded from the four-source registry, but historical candidate comparisons/Working classification assertions include it. Not an independent confirmation of Base. |
| MDD v2.5; 2026-07-28 | [`mdd-v2.5.snapshot-manifest.json`](../../data/source-snapshots/mdd-v2.5.snapshot-manifest.json); 6,904 species and 66,616 nominal-name/synonym rows. | Registry component, historical Working evidence and specialist audit. Snapshot says redistribution review required; later specialist inventory claims CC BY 4.0. Preserve this provenance/status discrepancy. |
| AviList v2026; 2026-10-20 | [`avilist-v2026.snapshot-manifest.json`](../../data/source-snapshots/avilist-v2026.snapshot-manifest.json); both workbooks, six sheets each, 36,165 main rows per variant. | Registry uses short workbook; specialist audit uses prepared extended view. Not a selectable taxonomy view. Manifest keeps review-required caveats despite CC BY metadata. |
| Reptile Database 2026-10-01 | [`reptile-database-2026.snapshot-manifest.json`](../../data/source-snapshots/reptile-database-2026.snapshot-manifest.json); 12,687 main records and ancillary sheets. | Registry, Working assertions and specialist audit. Retained checklist license remains unverified; no assumption of website-wide retention. |
| ASW 6.2 candidate audit, 2026-11-20 | [`asw-audit-2026-11-20.snapshot-manifest.json`](../../data/source-snapshots/asw-audit-2026-11-20.snapshot-manifest.json); 100 candidate assertions, no complete raw export. | `audit_only` source coverage, also used as limited historical Working classification evidence. Excluded from full registry ingestion; terms/acquisition remain unresolved. |
| NCBI Taxonomy audit, 2026-11-20 | [`ncbi-taxonomy-audit-2026-11-20.snapshot-manifest.json`](../../data/source-snapshots/ncbi-taxonomy-audit-2026-11-20.snapshot-manifest.json); 500 assertions; referenced archive hash without retained taxdump bytes. | Limited Working/candidate evidence, not a reproducible full NCBI source package. Future acquisition is described, not completed. |
| TimeTree tetrapod Newick, named TT6 | [`data/full-tree/source-snapshot.json`](../../data/full-tree/source-snapshot.json); original Newick and tip-metrics hashes. | Full-tree preparation and Working 314 topology. Release, retrieval, branch units and redistribution are not all verified merely because the filename says TT6. |
| TimeTree 6 pairwise temporal responses | [`data/initial_lists/working314_published_temporal_evidence_v1/`](../../data/initial_lists/working314_published_temporal_evidence_v1/), Working divergence builder and recorded response hashes. | Selected runtime estimates, kept distinct by source field and correspondence grade. No claim of complete dated coverage. |
| Aves 1.3 | Retained temporal investigation references and explicit exclusion in `workingDivergenceEstimates.js`. | Investigated phylogenetic/temporal source, not current production topology or accepted estimate transfer. Complete source-package reproducibility was not established in this phase. |
| PhyloPic build 564 | [`data/col-base-phylopic-v1/manifest.json`](../../data/col-base-phylopic-v1/manifest.json); 279 catalogue snapshot pages, artwork metadata and local SVGs. | Build-time runtime-asset source plus separate audit source. Rights are per artwork. Later live HTML observations are not necessarily the same snapshot date as build-564 API data. |
| GBIF Backbone, species match API v1 | [`data/col-base-phylopic-rank-audit-v1/manifest.json`](../../data/col-base-phylopic-rank-audit-v1/manifest.json), exact query/response caches, DOI `10.15468/39omei`. | `audit_only`; no exact backbone release supplied in responses. Existing audit documents v1 deprecation and CoL upstream overlap. No fresh provider call made here. |
| Open Tree TNRS v3 / observed `ott3.7draft3` | Original matching audit, [`scripts/ott_name_resolver.py`](../../scripts/ott_name_resolver.py), and rank-audit manifest/probe account. | Legacy name-resolution tooling and bounded audit investigation. Rank extension retains no current OTT candidate resolutions because release-specific redistribution was not established. Not a current runtime dependency. |
| Wikipedia/Wikidata | Enrichment schema and validation fixtures; no current acquisition/loader route found in inspected application/build code. | `planned_or_deferred` for current enrichment pipeline; schema capability is not an implemented production integration. |

“Independent provider classification” means separately retained treatment, **not independently derived evidence**. CoL/GBIF aggregation, shared primary literature, or specialist contributions can create upstream dependence. Candidate-level source lineage is needed before claiming independent corroboration.

## 6. Browser package and runtime architecture

### 6.1 Initial versus deferred loading

[`src/data/taxonomyBrowserLoader.js`](../../src/data/taxonomyBrowserLoader.js) implements the current taxonomy path:

| Trigger | Loaded data | Caching/behavior |
| --- | --- | --- |
| Application opening in default taxonomy mode | HTML, ES modules, D3 CDN script, local font/settings; component index; selected/default Tetrapoda root and immediate-child bucket. | `loadIndex()`, `getComponent()` and `loadChildren()` cache promises/graphs. This is not eager loading of the full registry. |
| Expand a node | Its parent-hashed branch bucket. | Bucket may contain children of several parents; loader filters exact `parentId`. Structure is added to `ProgressiveTaxonomyGraph`, not inferred from ranks. |
| First nonempty taxonomy search | Entire compressed name index. | In-memory substring scan, default limit 200; not a remote search API or an on-disk browser database. |
| Select a search result | Detail shard(s), source-backed ancestor path, and branch buckets along that path. | `resolveSearchResult()` returns placement/confirmed-synonym/detail-only/stale. Original synonym details are retained while navigation targets the accepted placement. |
| Open taxonomy details/classification path | Placement detail and associated synonym details, ancestor details as needed. | Detail/provenance data are deferred rather than attached to every initial structural node. |
| Sample descendants | Complete selected-component sampling index, then selected source paths/branch buckets. | Random branch-fair sampling uses `Math.random`; loaded-branch accidents do not define the sampling universe. |
| Visible terminal image or ancestor representatives | Hashed association/representative bucket, withdrawal registry and selected local SVGs. | Separate from structure; missing images do not remove taxa. |
| Switch to Working 314 | Taxonomy/hypothesis/schema/estimate files and Working context, including full-tree nodes, edges and metrics. | This path is **not** progressively partitioned like CoL. Full-tree node and edge files alone total over 100 MB uncompressed. |
| Working taxon selection/visibility | Per-candidate `taxon-details/<id>.json`; classification details on demand. | Shared detail-request cache and visibility-driven image loader. |

The Working context is loaded in `initializeVisualization()` with a `Promise.all` block. It includes mappings, correspondence evidence, reconciliation, full nodes/edges/metrics, source map and terminal classifications. The full tree supports annotations and identity; it is not all rendered. Some resources, including divergence data, are requested along more than one initialization path. HTTP/browser caching may help, but this phase did not measure transfer or memory.

Compressed taxonomy partitions require browser `DecompressionStream('gzip')`. Runtime paths are relative to the application base. Subpath intent is visible in code; an actual GitHub Pages/subpath deployment was not verified here.

### 6.2 Graph, projection, physics and scientific bindings

- [`src/graph/PhyloGraph.js`](../../src/graph/PhyloGraph.js) and its `GraphBuilder` represent the hypothesis graph. [`src/taxonomy/ProgressiveTaxonomyGraph.js`](../../src/taxonomy/ProgressiveTaxonomyGraph.js) exposes graph operations for progressively loaded classification placements.
- [`src/graph/TreeVisibilityState.js`](../../src/graph/TreeVisibilityState.js) tracks expansion/collapse independently of scientific parentage.
- [`src/graph/TreeDisplayProjection.js`](../../src/graph/TreeDisplayProjection.js) derives visible original links and display-only abbreviated sampling links. Tests run here cover immutable source topology and sample behavior.
- [`src/interaction/TreeManipulation.js`](../../src/interaction/TreeManipulation.js) coordinates interaction, visibility, sampling and renderer updates.
- [`src/visualization/visualizationAdapter.js`](../../src/visualization/visualizationAdapter.js) prepares display nodes/links. [`src/visualization/forceDirectedVisualization.js`](../../src/visualization/forceDirectedVisualization.js) owns D3 simulation, SVG layers, labels, images, zoom/drag, temporal X mode and temporal-distance controls. Time behavior is implemented inside this renderer, not as the separate layout-plugin hierarchy suggested by older architecture sketches.
- [`src/scientific/ResolvedScientificInputs.js`](../../src/scientific/ResolvedScientificInputs.js) separates resolved/missing/unmapped/provisional/conflict/rejected/invalid/stale scientific inputs. Taxonomy labels can display explicitly qualified candidates; that eligibility is deliberately different from exact cross-view navigation.
- [`src/settings/VisualizationSettings.js`](../../src/settings/VisualizationSettings.js), [`src/ui/SettingsUI.js`](../../src/ui/SettingsUI.js), and [`config/default-settings.yaml`](../../config/default-settings.yaml) centralize settings and controls. UI configuration is not a source-data transformation.

### 6.3 View selection, restoration and cross-view landing

[`src/ui/ViewSelectorController.js`](../../src/ui/ViewSelectorController.js) tracks selected datasets separately from active renderer state and uses request generations. [`ViewRuntimeStateStore.js`](../../src/state/ViewRuntimeStateStore.js) keys state by full view identity, clones/sanitizes it, and retains selection, visible/collapsed nodes, sample membership, viewport and detail/presentation state. [`ViewRuntimeStateAdapter.js`](../../src/state/ViewRuntimeStateAdapter.js) captures/applies it. This store is in memory; do not promise persistence across browser restarts.

[`src/navigation/CrossViewLandingResolver.js`](../../src/navigation/CrossViewLandingResolver.js) tries:

1. A unique eligible accepted exact correspondence with scoped endpoints.
2. Shared namespaced stable identifiers.
3. Exact scientific name and rank, including retained classification candidates.
4. Documented accepted-synonym evidence.
5. A deterministic descendant landing where applicable.
6. Ambiguous or unavailable outcomes rather than a fabricated exact target.

Only step 1 yields scientifically exact navigation. The others are approximate UX aids. The phylogeny-to-taxonomy call site currently passes search-derived candidates without a correspondence set; it cannot establish exactness just because the resolver supports it. The reverse route can pass Working assertions, which remain candidate evidence unless an eligible accepted record exists.

### 6.4 Images, representatives and rights

[`GraphImageLoader.js`](../../src/data/GraphImageLoader.js) deduplicates visible-item requests, retries transient failures up to a bounded attempt count with exponential delays, defers hidden-item retries and disposes scheduled work on view changes. [`SvgAssetCache.js`](../../src/data/SvgAssetCache.js) shares fetch promises/object URLs, reports failures and exposes `withdraw(url)` for revocation.

Build-time representative pools are capped at 12. [`DescendantRepresentativeSelector.js`](../../src/navigation/DescendantRepresentativeSelector.js) applies eligibility, distinct biological identity and deterministic branch balancing, with a requested count bounded to 12. These are **illustrations of selected descendants**, not portraits of an ancestor or evidence for ancestral appearance. Representative selection is distinct from randomized tree sampling.

[`ImagePreferenceStore.js`](../../src/data/ImagePreferenceStore.js) and [`preferredImage.js`](../../src/ui/preferredImage.js) support image preference/choice. Preferences use versioned localStorage keys and explicit canonical or provisional identity keys; they record human selection, not scientific acceptance. This differs from the in-memory view-state store. [`TaxonDetailSidebar.js`](../../src/ui/TaxonDetailSidebar.js) opens [`ImageRightsModal.js`](../../src/ui/ImageRightsModal.js), which presents creator and uploader separately, source wording, license/conditions, artwork/profile links, modifications, provenance and withdrawal stewardship text.

Suppression is implemented at build time and at taxonomy association/representative lookup for both `requested` and `withdrawn`. However:

- The runtime withdrawal promise is cached for the loader lifetime; there is no observed polling/version invalidation.
- No application call to `SvgAssetCache.withdraw()` was found in the inspected HTML/sidebar wiring.
- The Working detail-image path is distinct; equivalent live registry suppression was not established there.
- The rights modal supports a contact URL but current call sites do not configure it; its fallback explicitly says contact configuration is pending.
- Withdrawal of future distributions cannot recall downloaded copies. Existing hidden/on-disk assets are not equivalent to current eligibility.

### 6.5 Error and cache boundaries

Taxonomy `fetchJson()` throws on HTTP/decompression failures and removes failed URL-cache entries. Branch/detail loaders and image loaders have explicit error paths. Search and component/view generation guards suppress stale UI updates; tests verify representative cases.

Not all failures share the same retry behavior: `indexPromise`, `nameIndexPromise` and `withdrawalPromise` can retain a rejected promise even though the lower URL cache evicts it. Sampling promises have explicit failure eviction. Working context fetches parse JSON without checking every response's `ok` flag and use a broad warning/fallback for missing context. These are documentation-worthy limitations, not changes made in this phase.

### Figure D03. Progressive taxonomy loading lifecycle

**Scope:** taxonomy mode only; excludes the heavier Working initialization path. **Audience:** runtime contributors. **Revision:** 1.

```mermaid
sequenceDiagram
  participant U as User / view selection
  participant A as index.html coordinator
  participant L as TaxonomyBrowserLoader
  participant S as Static package files
  participant G as Graph / projection / renderer
  U->>A: Open taxonomy view
  A->>L: loadIndex + getComponent + loadChildren
  L->>S: component-index + root branch bucket
  S-->>L: Source-scoped structures
  L-->>A: Cached graph and child records
  A->>G: Render current projection
  U->>A: Expand, search, sample or select
  A->>L: Load only required path/detail/index
  L->>S: Missing bucket or deferred index
  S-->>L: Structure/details/provenance
  L-->>A: Result with navigation status
  A->>A: Check current request generation
  A->>G: Apply current result; ignore stale result
  Note over L,S: Images and withdrawal checks are separate requests
```

**Caption/legend:** solid arrows are requests/actions; dashed arrows are responses, not provisional scientific mappings. Navigation status must be read explicitly. Cached resources need not repeat a network request. References: `initializeCoLBaseTaxonomy()`, `resolveSearchResult()`, `prepareSampling()` and `loadImageAssociation()` cited above. Sequence-diagram arrow convention is intentionally different from the scientific relationship diagrams.

## 7. Reproducibility and validation workflow

### 7.1 Environment and prerequisites

Observed validation environment: Node `v22.23.4`, Python `.venv/bin/python` `3.13.7`. These are **observed versions, not a certified minimum support range**.

- [`package.json`](../../package.json) declares ES modules, D3 and development `node-fetch`; [`package-lock.json`](../../package-lock.json) pins npm resolution.
- The active HTML still loads D3 from `https://d3js.org/d3.v7.min.js`, not the installed local package. Thus local data do not make the application fully offline.
- Most current provider/registry builders use Python's standard library. Working projection requires Biopython; Python tests require pytest. Its retained metadata reports Biopython 1.88/Python 3.11.9 for that earlier build, not the environment certified here.
- Some audit syntax requires newer Python than the default 3.11 interpreter. Use the tested interpreter for the documented focused command rather than assume every `python3` works.
- Raw taxonomy/TimeTree files are ignored. A fresh clone is insufficient without legitimately acquired, hash-matching inputs.
- Preserve full-tree UUID registries and identities. Re-initializing them is not a reproducible rebuild of existing identities.
- No documentation generator, Mermaid renderer, font pipeline or PDF build was configured during this phase.

### 7.2 Reconstructed command order, not an executed full rebuild

The following commands are a **dependency map for a future controlled reproduction exercise**, not a tested one-shot recipe. Defaults can write large existing packages. They were not run here. Use isolated output directories where supported, preserve existing identities, and resolve rights before publication.

**Taxonomy route**

```sh
# Optional regeneration of provider views; reads retained raw files.
.venv/bin/python scripts/pipeline/ingest_catalogue_of_life_base.py
.venv/bin/python scripts/pipeline/ingest_mdd_v2_5.py
.venv/bin/python scripts/pipeline/ingest_avilist_v2026.py
.venv/bin/python scripts/pipeline/ingest_reptile_database_2026.py

# Snapshot inventory must exist and match consumed raw files.
.venv/bin/python scripts/build_source_snapshot_manifests.py
.venv/bin/python scripts/build_multi_source_tetrapod_registry.py
.venv/bin/python scripts/build_col_base_browser_package.py

# Separate acquisition/packaging stage; potentially downloads images.
.venv/bin/python scripts/build_col_phylopic_package.py --build 564 --resume
```

The registry builder offers `--output` and `--resume`; the browser builder offers `--source` and `--output`. The image builder offers `--browser`, `--output`, `--build`, `--delay`, `--catalog-only`, `--no-download`, and `--resume`. `--no-download` is not a byte-identical reconstruction of an acquired image package: it records assets as not acquired.

**Phylogeny route**

```sh
# Validate existing identity registries; do not initialize new identities.
.venv/bin/python scripts/pipeline/uuid_registry.py --validate

# --build includes normalized full-tree construction.
.venv/bin/python scripts/pipeline/build_manifests.py --build
.venv/bin/python scripts/pipeline/build_full_tree_node_metrics.py

# Separate legacy projection: requires a NEW directory OUTSIDE the repository.
.venv/bin/python scripts/build_working_200.py --output /absolute/new/external-working-directory

# These consume the already published local data/working-314 files.
node scripts/build_terminal_classifications.mjs
node scripts/build_node_correspondences.mjs
node scripts/build_working314_divergence_estimates.mjs
.venv/bin/python scripts/pipeline/build_working314_full_tree_reconciliation.py
```

**Manual gap:** `build_working_200.py` refuses output inside the repository and refuses existing destinations. The historical metadata references an external session output. No audited automatic promotion step from that output to the current local Working directory was established. Do not silently fill that gap with copying or a replacement build script.

**Hash-order gap:** reconciliation pins exact audited input hashes, including generated annotations/estimates. Rebuilding an input with a new timestamp can make a scientifically equivalent document fail the existing pin. Updating pins is a reviewed provenance change, not an automatic troubleshooting step.

**Serving:** [`run_server.py`](../../run_server.py) serves the repository at localhost port 8000 using `ThreadingHTTPServer`; no server was started here. The npm `dev` script points to absent `server.js`, `validate-fixtures` to absent `tools/validate-fixtures.js`, and package `main` to absent `src/index.js`. Those entries cannot be recommended as working commands.

### 7.3 Determinism and integrity boundaries

| Mechanism | Evidence | Reproducibility qualification |
| --- | --- | --- |
| Raw hashes and locators | Source manifests; `SourceRecordRetriever`; exact source row tests. | Complete ASW/NCBI source bytes are unavailable. Large raw files were not all rehashed here. |
| Registry serialization | Sorted JSON, deterministic compressed streams/IDs, fixed timestamp, per-component hashes. | Dependence on builder keys and raw occurrence coordinates means IDs are not universal biological identities. |
| Full-tree identity | Persisted random UUID registries; ordinary loading refuses missing/changed source identities. | Registry files are required reproduction inputs. |
| Scientific versus file hash | `build_manifests.py` excludes operational fields from scientific-content hash; output hashes cover exact bytes. | Equal scientific hashes do not promise byte-equal timestamped manifests. |
| Browser partitions | FNV hashing and gzip `mtime=0`. | Manifest has sizes rather than individual shard hashes; no full paired rebuild was performed here. |
| Image/audit data | Pinned build, retained response/SVG hashes, sorted serialization/caches. | Retrieval timestamps, network state and current HTML differ from pinned API metadata; cached rebuild and live acquisition are different exercises. |
| Runtime sampling/physics | Random sampling and D3 simulation; state snapshots preserve selections. | Visual positions and newly generated samples are not deterministic build artifacts. |

### 7.4 Tests and validation actually performed

No data acquisition, in-place production build, broad repository suite or artifact-writing production validator was run. The selected full-tree test includes a pinned TT6 normalized-tree build into pytest's temporary directory; this is disclosed below, not counted as a production rebuild. In particular, [`scripts/validate_multi_source_tetrapod_registry.py`](../../scripts/validate_multi_source_tetrapod_registry.py) writes a validation report and manages scratch databases; it is not a harmless read-only documentation command.

**JavaScript: 110 tests passed**, including nested subtests:

```sh
node --test \
  src/data/taxonomyBrowserLoader.test.js \
  src/data/treeViewSelectors.test.js \
  src/navigation/CrossViewLandingResolver.test.js \
  src/navigation/DescendantRepresentativeSelector.test.js \
  src/state/ViewRuntimeStateStore.test.js \
  src/data/GraphImageLoader.test.js \
  src/data/SvgAssetCache.test.js \
  src/ui/ImageRightsModal.test.js \
  src/graph/TreeDisplayProjection.test.js
```

This checks mock/static request deduplication and loading, synonym/detail navigation, scoped exactness, approximate/ambiguous landing, representative selection, state isolation, retries, SVG cache behavior, modal markup/focus logic and projection invariants. It does not exercise a real browser, actual D3 layout usability, network policy, accessibility conformance or the truth of artwork identities.

**Python: 49 tests passed**:

```sh
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=scripts .venv/bin/python -m pytest -q \
  -p no:cacheprovider \
  scripts/test_col_base_browser_package.py \
  scripts/test_multi_source_tetrapod_registry.py \
  scripts/test_uuid_registry.py \
  scripts/test_build_full_tree.py
```

The seven browser-package tests inspect retained package boundaries, Tetrapoda children, source/synonym details, search, sampling and paths. The other selected tests exercise identity/source and candidate-generation behavior, including ambiguity, rank/authorship distinctions and deterministic synonym candidates. `test_pinned_tt6_build` additionally rebuilds the 49,671-node normalized tree into a temporary directory from the retained source and registries; the complete selected Python run took about 24 seconds. It does not publish or replace repository artifacts, rebuild downstream packages, validate source licensing, or revalidate millions of taxonomy provider records.

Additional checks:

- Direct CoL source-record/placement counts and SHA-256 values matched current manifest entries.
- All 3,892 files in the pre-existing protected asset/package/runtime hash baseline matched.
- All 356 separately hashed existing audit files also remained unchanged at finalization.
- All 164 local Markdown links resolved; the three Mermaid fences were balanced. Diagram rendering was not verified.
- Repository `git diff --check` and an explicit whitespace check of this untracked report were used. Initial Markdown hard-break spaces were removed after that check flagged them.

Related suites discovered but **not run in this phase** include provider ingestion tests, source/manifest validators, correspondence and temporal tests, scientific-input resolution tests, settings/rendering tests and image-audit tests. Use their exact scopes rather than treating the broad `npm test` or any historical report as evidence for this phase.

## 8. Verified implementation status matrix

### Table 5. Status and verification scope

| Capability | Status | Evidence/verification boundary |
| --- | --- | --- |
| Retained provider preparation and manifests | `implemented_but_partially_verified` | Implementations, source metadata and transformation paths inspected; full ingestion/hash verification not rerun. |
| CoL package boundaries and deferred index structure | `implemented_and_verified` | Seven retained-package tests passed; current CoL stream counts/hashes checked. Scope is file structure, not scientific completeness. |
| Source-scoped candidate matching | `implemented_and_verified` | Selected registry tests passed for name/authorship/rank, multiplicity, synonym endpoints and determinism; no scientific acceptance implied. |
| Full-tree persistent identity behavior | `implemented_and_verified` | UUID/full-tree tests passed for source/registry/lexical identity invariants. Full source release/legal status remains unverified. |
| Progressive loader, scoped landing and view-state logic | `implemented_and_verified` | Named Node tests passed using fixture/mock inputs. Actual browser interaction remains unverified. |
| Current application integration/rendering | `implemented_but_partially_verified` | Inline wiring and renderer inspected; no live browser run, visual or performance validation. |
| Working projection and temporal preparation | `implemented_but_partially_verified` | Builders, retained artifacts and limitations inspected; no full repro build or independent study-level validation. |
| CoL image packaging | `implemented_but_partially_verified` | Source/rights/selection rules and manifest inspected; no download/rebuild or independent subject adjudication. |
| Runtime rights UI and taxonomy withdrawal filtering | `implemented_and_verified` | Focused mock/markup tests passed. No claim of live refresh, all-view suppression, legal clearance or verified creators. |
| Broader matching/rank/specialist/rights investigations | `audit_only` | Ledgers and generating logic inspected; conclusions have limitations in section 9. |
| Full all-life registry route and earlier dataset builders | `implemented_but_not_verified` | Alternative scripts exist; no current full-package artifact or reproduction established. |
| Independent browsable MDD/AviList/Reptile views | `planned_or_deferred` | Source records exist, but parent placements remain path-only and current view support excludes them. |
| Curated reference classification/review publication workflow | `planned_or_deferred` | Rich prose contract and schema/fixture capability; no current production curated release established. |
| Wikipedia enrichment and fossil enrichment | `planned_or_deferred` | Schema/contract presence is not evidence of an active acquisition/runtime pipeline. |
| Older mammals/600/animals/tetrapods selector routes | `obsolete_or_superseded` | Current initialization admits only CoL taxonomy and Working 314; some assets remain dependencies. |
| Advertised npm dev/fixture validation entry points | `obsolete_or_superseded` | Their target files are absent; no working execution claimed. |

## 9. Discrepancies, documentation risks and unresolved questions

These are findings to preserve and review, **not instructions to change scientific data or implementation in this phase**.

### High-priority accuracy risks

1. **Stale registry validation.** [`validation-report.json`](../../data/taxonomy-registry-tetrapod-multi-source-v1/validation-report.json) reports CoL 142,907 usages/placements and 73,882 concepts, while the current [`manifest.json`](../../data/taxonomy-registry-tetrapod-multi-source-v1/manifest.json)/[`audit.json`](../../data/taxonomy-registry-tetrapod-multi-source-v1/audit.json) report 142,908 and 73,883. Direct source/placement stream checks confirm 142,908 and current hashes. The report predates the current content or otherwise describes a different artifact state; its `valid: true` must not certify the changed package.
2. **Rights audit confuses Uploaded credit with creator evidence.** `visible_page_credit()` in [`scripts/audit_phylopic_rights_completion.py`](../../scripts/audit_phylopic_rights_completion.py) labels an HTML `rel="author"` link following a date as creator. A retained response, [`responses/08c6ec9dada779cc145498528d2a69ba760878a89c6881004a27aa48ae75d53e.json`](../../data/col-base-phylopic-rights-completion-v1/responses/08c6ec9dada779cc145498528d2a69ba760878a89c6881004a27aa48ae75d53e.json), places that element in an **Uploaded** table row. This does not establish original artist identity. Therefore the reported 29 identified creators/complete attributions and empty review queue are not independently verified. No personal contact details are reproduced here.
3. **Specialist independence is overinterpreted.** `compare()` in [`scripts/audit_phylopic_independent_sources.py`](../../scripts/audit_phylopic_independent_sources.py) combines provider-level `independentCuration`, shared accepted-name support and a non-unresolved match. It does not trace each CoL upstream source contribution; the condition also does not require compatible rank or exclude every ambiguous case. Its reported 188 `genuinelyIndependentCorroboration` records are algorithmic classifications, not demonstrated independent scientific corroborations.
4. **Specialist disagreement denominator differs from prior GBIF disagreements.** The same code includes all original conflicting candidates plus prior conflicting-treatment outcomes, producing 98 cases. Prior rank summaries report 14 + 66 = 80 GBIF treatment disagreements. The 98-case analysis should not be described as resolving the same 80-case population.
5. **Name resolution is not image verification.** Both automatic production `verified_direct` rules and successful audit resolver results need precise definitions. Neither establishes that an artwork visually depicts the proposed concept, especially in the 61 unresolved collision cases.
6. **Runtime support is not redistribution approval.** Working 314 is explicitly local-working/non-redistributable in metadata; full-tree release/rights are unverified. Deployment instructions must not conflate “can be served locally” with “may be published.”

### Reproduction and architecture risks

7. **Historical inclusion rule conflicts with a universal taxonomy-first claim.** CoL taxonomy is independent of image/tree matching; Working 314 was selected by both. Documentation must name the dataset to which the principle applies.
8. **Provider retention and source independence are different.** The registry preserves providers without merging, but non-CoL parent placements remain null. A diagram showing four equivalent browsable hierarchies would overstate current implementation.
9. **Documentation generations disagree.** Older [`docs/DATA_POLICY.md`](../DATA_POLICY.md) describes a single taxonomy root; current CoL packaging is a forest with explicit incomplete boundaries. Older architecture contains illustrative `GraphBuilder` signatures/layout directories; actual callers and files differ. The roadmap's unchecked early milestones are not an implementation-status source.
10. **Contracts exceed implementation.** Classification contract v1.7 distinguishes entries from primary/alternative placement assertions and explicit unplaced states. Current source schema/streams do not implement that complete curated lifecycle. The contract remains intent, not a retrospective description.
11. **IDs and immutability are not uniform.** Random persistent phylogeny UUIDs, hash-derived taxonomy UUID-shaped IDs, legacy Working IDs, fixed package timestamps and overwritten versioned output directories coexist. Do not claim universal opaque identity migration or enforced immutable publication.
12. **Offline/build entry guidance is inaccurate.** Active D3 CDN loading contradicts the local-runtime-assets goal; npm dev/fixture commands have missing targets. No verified CI/release orchestration or clean-clone source provisioning was found.
13. **Manifest coverage varies.** Taxonomy browser metadata lacks per-shard hashes; source retrieval timestamps are often null; reconciliation uses hard-coded byte hashes; source manifests and later audits disagree about license verification. These require explicit evidence-level annotations, not silent harmonization.
14. **Withdrawal promises exceed live cache wiring.** Local registry lookup suppresses known images, but there is no demonstrated all-view live refresh/revocation workflow. Creator contact configuration is pending, and the rights-completion summary hard-codes its contact-configured flag rather than inspecting deployment configuration.
15. **Heavy Working initialization.** Full-tree context is eagerly fetched on Working initialization. “Progressive application” should refer specifically to the CoL structural/detail route, not every dataset.
16. **Temporal interpretation needs careful labels.** Newick distances, conditional temporal positions, adjusted synthesis, summary/precomputed fields and study estimates are distinct. Partial taxon/node correspondence and unresolved field semantics remain limitations even where numerical displays work.
17. **Audit source provenance is uneven.** Specialist conclusions include release-license/dependency assertions without all supporting web pages retained in that audit manifest; its MDD reader consumes raw CSVs while some manifest entries reference prepared views. Hash links and source assertions must be distinguished rather than calling all evidence independently reproducible.

### Questions requiring later maintainer review

- Which current local assets are approved for public deployment, and what evidence resolves the remaining source rights/retrieval gaps?
- What is the maintained publication route from external Working builds to the local runtime directory?
- Which contract generation should future schemas/identifiers implement, without retroactively renaming legacy records?
- Should the next audit correction explicitly supersede the questionable creator/independence claims? Historical audit outputs should remain accessible.
- Which browser versions, repository-subpath deployment and performance budgets will be verified in the documentation validation phase?
- Where should the real correction/withdrawal contact and operational cache-refresh process be configured?

## 10. Proposed documentation hierarchy and publication standard

### 10.1 Navigation and ownership proposal

These are **proposed future pages, not files created by this phase**. Keep current contract references intact until maintainers approve consolidation.

| Navigation group | Proposed page | Single responsibility |
| --- | --- | --- |
| Start | `docs/index.md` | Project overview, supported views, local-working warnings, reading paths and implementation-status legend. |
| Foundations | `docs/principles.md` | Scientific integrity, independent treatments, evidence versus decision, source/rights boundaries. Link to contracts rather than copy them. |
| Foundations | `docs/glossary.md` | Taxon/concept/usage/placement/hypothesis, release/snapshot/schema, exact/approximate, image scope and identifier reference. |
| Architecture | `docs/pipeline/overview.md` | End-to-end dependency map and links to stage-specific detail. |
| Architecture | `docs/pipeline/sources.md` | Provider/version/coverage/rights/acquisition inventory, maintained from manifest evidence. |
| Architecture | `docs/pipeline/data-model.md` | Current physical entities and identifier generations; explicit mapping to intended contracts. |
| Architecture | `docs/pipeline/taxonomy.md` | Ingestion, source locators, registry, source classifications, synonym handling and candidate reconciliation. |
| Architecture | `docs/pipeline/phylogeny.md` | Raw lexical topology, persistent registry, Working projection and temporal representations. |
| Architecture | `docs/pipeline/correspondence.md` | Mapping types, sampled evidence, review decisions, endpoint scope and exact-navigation requirements. |
| Artwork | `docs/images/matching-and-rights.md` | Production versus audit matching, subject uncertainty, attribution, creator/uploader and license obligations. |
| Artwork | `docs/images/withdrawal.md` | Registry format, review responsibility, suppression points, distribution/cache limitations and contact workflow. |
| Application | `docs/browser/packages.md` | Manifests, shard keys, structural/detail/search/sampling boundaries and package sizes. |
| Application | `docs/browser/runtime.md` | Load triggers, state, approximate landing, graphs/projection, visualization, image caches and failure handling. |
| Contributing | `docs/contributing/reproduce.md` | Pinned inputs, identity preservation, command DAG, manual gates, output validation and nondeterminism. |
| Contributing | `docs/contributing/validation.md` | Tests by claim, data validators and their side effects, browser/scientific validation evidence. |
| Contributing | `docs/contributing/guide.md` | Environment setup, smallest-change workflow, documentation updates and review checklist. |

Keep schema field definitions in schemas/contracts, provider release facts in the source inventory, command recipes in reproduction, and runtime behavior in runtime/package pages. Other pages should link to these owners rather than duplicate large tables. Historical reports should be indexed as dated evidence, not silently rewritten into current guidance.

### 10.2 Visual and typographic specification

Proposed for the later documentation publishing layer; no CSS, fonts or generator is added here:

- **Body:** Jost, reusing [`assets/fonts/Jost-Medium.ttf`](../../assets/fonts/Jost-Medium.ttf). Only this Jost weight was found; do not imply a full regular/bold/italic family is already bundled. Verify font licensing before distributing a publication font bundle.
- **Technical text:** JetBrains Mono if an approved existing asset becomes available; none was found in the inspected font inventory. Otherwise use a readable system monospace stack. Do not duplicate or download fonts merely for this discovery report.
- **Reading measure:** approximately 65-80 characters, body line height 1.5-1.65, generous section spacing, subtle code backgrounds and light table rules.
- **Semantic palette:** taxonomy `#287A50`; phylogeny `#B84C4C`; provenance `#4779A8`; review/uncertainty `#A47A36`; neutral gray support. Prefer colored borders/labels with dark body text. Check contrast, especially amber on white, instead of assuming these colors all satisfy body-text contrast requirements.
- **Diagrams:** editable Mermaid source; stable IDs/titles/captions/scope/revision/source references; 2-3 px primary connectors; readable node boundaries; explicit statuses and legends. Solid = established reference/dependency, dashed = candidate/provisional, dotted = optional/inferred. Sequence response arrows must have their own legend, as in D03. Use text/line patterns so grayscale remains meaningful.
- **Print:** A4 and US Letter; 20-25 mm margins, consistent chapter openings, small running headers, project-name/page-number footers, numbered figures/tables and restrained callouts for principles, warnings, limitations and reproduction notes.
- **Accessibility:** meaningful heading hierarchy, table headers, descriptive captions/text alternatives, normal-size label legibility and no color-only statuses. Reflow long identifiers/code, check page breaks and cross-references in PDF.

A publishing tool decision is deferred. Plain Markdown currently preserves readable/editable sources, but cannot itself guarantee Jost rendering, running headers, figure numbering or print pagination. Those require a subsequently reviewed web/print pipeline.

## 11. Proposed diagram inventory

### Table 6. Diagram plan

| Stable ID | Purpose and audience | Key elements and source evidence | Editable format |
| --- | --- | --- | --- |
| D01 | End-to-end routes; all contributors | Raw inputs, direct registry reads, CoL packaging, separate full/Working tree and image/audit paths; preliminary version in section 3. | Mermaid flowchart; split by route if too wide. |
| D02 | Scientific model/identity; data maintainers | Occurrence, usage, source concept, placement/release, hypothesis/node, mapping/review and artwork; preliminary version in section 4. | Mermaid flowchart now; ER diagram only after cardinalities are verified. |
| D03 | Progressive load lifecycle; frontend contributors | Initial structure, deferred indexes/details, caches/generation checks; preliminary version in section 6. | Mermaid sequence diagram. |
| D04 | Provider dependency/coverage; scientific reviewers | CoL/GBIF aggregation, four retained releases, limited ASW/NCBI evidence and OTT caveats. Unknown upstream independence explicitly labeled, not inferred. | Mermaid flowchart with separate “known dependency” and “not established” annotations. |
| D05 | Independent taxonomy/phylogeny; users and developers | Source placement tree beside hypothesis tree, incomplete boundaries, no topology-changing mapping edges. | Mermaid side-by-side subgraphs. |
| D06 | Correspondence lifecycle; reviewers | Computed sample equality, provisional/unresolved/rejected/accepted assertions, human decisions and exact-navigation gate. No automatic candidate-to-accepted arrow. | Mermaid state/flow diagram; distinguish implemented actions from planned workflow. |
| D07 | Name and synonym handling; data contributors | Raw/source spelling, normalized match key, accepted target, multiple concepts, rank/authorship evidence, detail-only results. | Mermaid flowchart grounded in registry/browser builders. |
| D08 | PhyloPic match/review; artwork reviewers | Direct operational rule, synonym/general/lineage evidence, GBIF/specialist audits, collision retention and review queues. | Mermaid flowchart with production/audit lanes. |
| D09 | Rights and withdrawal; maintainers/creators | Artwork versus uploader/creator, source wording/license, local registry, build/runtime gates, cached copies/contact limitations. | Mermaid sequence plus compact state diagram. |
| D10 | Progressive package anatomy; build/frontend contributors | Registry CoL input, component root, parent buckets, detail buckets, global name index, per-component sampling, image package. | Mermaid flowchart with explicit keys/bucket counts. |
| D11 | View switching and approximate landing; frontend/scientific reviewers | View identity, stored state, request generations, exact accepted gate versus approximate fallback, ambiguity. | Mermaid sequence/decision diagram. |
| D12 | Reproduction/validation; contributors | Raw hashes, persisted UUIDs, builder order, local manual publication gap, selected tests, browser/scientific review gates. | Mermaid flowchart; label commands with write/network/cost scope. |
| D13 | Temporal evidence/representation; scientific readers | Raw branch token, derived distance, adjusted/precomputed/summary/study estimate, correspondence grade and display preference. | Mermaid flowchart; never encode unresolved fields as equivalent ages. |

Every final figure should include a caption, scope, legend, revision and implementation references. None should use screenshots as its only editable source. No alternate diagram dependency is currently justified; use an editable SVG/vector source only if a later layout cannot be expressed legibly in Mermaid, and retain semantic text alongside it. Preliminary Mermaid source here was not visually rendered in this phase.

## 12. Recommended subsequent phases and author starting points

### Recommended sequence

1. **Review this discovery report.** Confirm source/publication boundaries and the risk register. Do not “correct” disagreements by deleting evidence.
2. **Establish the documentation entry point and glossary.** Agree on the six statuses and separate provider acceptance, human review, software verification and publication rights.
3. **Document sources, model and build routes.** Start with taxonomy/full-tree identities and source locators; address the stale validation and manual reproduction gaps as explicitly scoped follow-up work, not unnoticed documentation edits.
4. **Document correspondences and temporal evidence.** Require scientific review of exactness/uncertainty language before using simplified illustrations.
5. **Document artwork and withdrawal.** Keep operational matching separate from subject validation, and flag creator/independence audit corrections for their own approved audit task.
6. **Document browser packaging/runtime.** Add real browser verification of initial/deferred loads, stale switching, rights/withdrawal presentation, error cases and repository-subpath hosting.
7. **Finalize contributor reproduction/validation guidance.** Run an approved isolated reproduction exercise using permitted pinned inputs and existing identities. Record hashes, manual gates and costs.
8. **Apply the publication standard.** Choose a restrained web/print toolchain, render/accessibility-check diagrams, verify font rights and test A4/Letter output. Only then claim the final documentation set is publication-ready.

### Read these first

1. [`index.html`](../../index.html): actual supported views, initialization, data requests and application coordination.
2. [`scripts/build_multi_source_tetrapod_registry.py`](../../scripts/build_multi_source_tetrapod_registry.py): current source selection, identities, placements and candidate semantics.
3. [`scripts/source_record_locator.py`](../../scripts/source_record_locator.py): exact source identity and bounded retrieval.
4. [`scripts/build_col_base_browser_package.py`](../../scripts/build_col_base_browser_package.py) and [`src/data/taxonomyBrowserLoader.js`](../../src/data/taxonomyBrowserLoader.js): the build/runtime partition contract.
5. [`scripts/pipeline/uuid_registry.py`](../../scripts/pipeline/uuid_registry.py) and [`scripts/pipeline/build_manifests.py`](../../scripts/pipeline/build_manifests.py): persistent phylogeny identity and reproduction boundaries.
6. [`scripts/build_working_200.py`](../../scripts/build_working_200.py) and [`data/working-314/metadata.json`](../../data/working-314/metadata.json): what Working 314 actually is and why its publication is constrained.
7. [`src/data/nodeCorrespondences.js`](../../src/data/nodeCorrespondences.js), [`src/data/workingDivergenceEstimates.js`](../../src/data/workingDivergenceEstimates.js), and [`src/data/treeViewSelectors.js`](../../src/data/treeViewSelectors.js): evidence, temporal interpretation and exact-navigation eligibility.
8. [`scripts/build_col_phylopic_package.py`](../../scripts/build_col_phylopic_package.py) and [`src/ui/ImageRightsModal.js`](../../src/ui/ImageRightsModal.js): current image matching, attribution and rights presentation.
9. [`src/navigation/CrossViewLandingResolver.js`](../../src/navigation/CrossViewLandingResolver.js) and [`src/state/ViewRuntimeStateStore.js`](../../src/state/ViewRuntimeStateStore.js): approximate landing and independent state.
10. [`docs/architecture/classification-contract-v1.7.md`](../architecture/classification-contract-v1.7.md), [`docs/architecture/shared-data-conventions-v1.0.md`](../architecture/shared-data-conventions-v1.0.md), and [`ABOUT.md`](../../ABOUT.md): intended principles and explicit display decisions, read alongside implementation rather than substituted for it.

**Phase boundary:** discovery and documentation design only. The sole new repository deliverable is this report, including three preliminary editable diagrams. No full documentation set, scientific adjudication, production integration, audit correction or next milestone is undertaken.

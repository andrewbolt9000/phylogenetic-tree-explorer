# CladoVision data pipeline and reproducibility guide

This guide is for developers and scientific-data contributors who need to understand how CladoVision acquires, preserves, transforms, reconciles, validates, and packages data for the browser. It describes current implementation and retained evidence; it is not an end-to-end rebuild recipe.

Start with [the developer guide](developer-guide.md), [the data policy](DATA_POLICY.md), [the architecture overview](ARCHITECTURE.md), and [the independent review](discovery/independent-review.md). The independent review controls when it qualifies or supersedes an earlier architecture claim.

## 1. Pipeline overview

The implemented lifecycle is split into separate, sometimes manual stages:

```mermaid
flowchart LR
    S[Acquisition or retained source snapshot] --> P[Preservation and source manifests]
    P --> N[Provider normalization]
    N --> R[Source-scoped taxonomy registry]
    R --> B[CoL taxonomy browser package]
    R --> C[Candidate reconciliation]
    T[Retained TT6 phylogeny] --> F[Full-tree normalization]
    W[Working 314 candidate and image inputs] --> X[Working 314 publication and derived records]
    F --> X
    X --> Y[Reconciliation and temporal enrichment]
    I[PhyloPic catalogue and SVGs] --> Z[Image associations, rights, and representatives]
    B --> V[Schema, integrity, and dataset validation]
    X --> V
    Z --> V
    B --> U[Browser consumers]
    X --> U
    Z --> U
```

Solid stages exist as scripts or retained artifacts. The diagram does not imply a fully automated or one-command workflow. The implementation has separate providers, separate outputs, and manual or incomplete publication steps.

Not every dataset follows every stage:

- provider snapshots may stop at normalization and audit evidence;
- CoL becomes a source-scoped registry and progressive browser package;
- TimeTree becomes a normalized full tree and a bounded Working 314 projection;
- PhyloPic becomes association, representative, and SVG packages;
- correspondence and temporal records are derived independently; and
- audits remain evidence and are not automatic production promotion.

## 2. Source acquisition and preservation

| Source | Retained role | Local evidence | Redistribution status |
| --- | --- | --- | --- |
| Catalogue of Life COL26.10 Base | Four-source registry and progressive taxonomy browser | Retained ColDP directory and source snapshot manifest | Project metadata records CC BY; retain attribution and DOI/release metadata |
| Catalogue of Life COL26.10 XR | Separate extended provider snapshot | Retained ColDP/XR directory and snapshot manifest | Project metadata records CC BY; not the Base or XR corroborating provider |
| MDD v2.5 | Specialist mammal provider snapshot | CSVs, release metadata, source snapshot manifest | Public redistribution remains `review_required` |
| AviList v2026 | Specialist bird provider snapshot | Short and extended workbooks and snapshot manifest | Retained metadata records CC BY 4.0, but project snapshot status remains `review_required` |
| Reptile Database 2026-10-01 | Specialist reptile provider snapshot | Checklist workbook and snapshot manifest | Attribution retained; verified redistribution license not retained |
| NCBI Taxonomy audit 2026-11-20 | Candidate audit evidence only | 500-candidate assertion/report files | Redistribution status unknown; no complete taxdump archive is retained |
| ASW 6.2 candidate audit 2026-11-20 | Candidate audit evidence only | 100-candidate assertions/report | Redistribution status unknown; no complete ASW export is retained |
| TimeTree TT6 | Full tetrapod tree and Working 314 source | Ignored raw Newick and tip-metrics inputs; staged derived packages | Source release/retrieval/redistribution unverified |
| PhyloPic | Artwork, rights, and association source | Catalogue pages, API evidence, SVG assets, associations and rights records | Image-specific licenses vary; each asset requires its recorded conditions |
| Wikipedia | Enrichment only | No complete authoritative taxonomy snapshot retained as a runtime dependency | Not a provider classification or phylogenetic authority |

Provider snapshots are recorded in [data/source-snapshots/](../data/source-snapshots) and described by [the source-snapshot architecture](architecture/taxonomy-source-snapshots-v1.md). [scripts/build_source_snapshot_manifests.py](../scripts/build_source_snapshot_manifests.py) generates those manifest artifacts from retained files and authored status fields.

Raw provider and TimeTree inputs are local or ignored in the current repository:

- [data/initial_lists/raw_source/](../data/initial_lists/raw_source) contains CoL, MDD, AviList, and reptile inputs.
- [data/time_tree_raw_data/](../data/time_tree_raw_data) contains the TimeTree Newick and tip-metrics inputs.
- The raw directories are not committed and may not be redistributable.

Checksums in source manifests identify exact retained bytes. A checksum or a local file does not establish redistribution permission.

## 3. Data model and processing stages

### Source and derived entities

| Entity | Meaning | Current records |
| --- | --- | --- |
| Source snapshot | One retained provider release or audit evidence set | `data/source-snapshots/*.snapshot-manifest.json` |
| Source record | Original provider row or object with provider-native IDs | Registry source-record streams |
| Name usage | A name/rank/status record used by a provider | Registry name-usage streams |
| Taxonomic concept | A provider-scoped normalized grouping | Registry concept streams |
| External identifier | Provider-native or cross-source identifier | Registry external-identifier streams |
| Placement | A concept or usage placed in a provider hierarchy or as a source assertion | Registry placement streams |
| Phylogenetic hypothesis | One rooted graph with hypothesis-scoped nodes | Working and full-tree artifacts |
| Terminal/internal node | A source terminal or retained ancestral node | Full-tree and Working hypothesis records |
| Correspondence | An explicit type-and-status assertion or candidate evidence | Mapping and node-correspondence schemas and data |
| Enrichment | User or derived contextual record | Temporal, classification, and terminal-annotation packages |
| Image association | A taxon or placement and artwork relationship | CoL PhyloPic association buckets |

Source facts remain source objects or source-record fields. Candidate concepts, reconciliations, browser partitions, correspondence evidence, and temporal projections are derived artifacts. A derived artifact must not silently replace provider classification or scientific evidence.

### Processing stages

1. **Provider preparation:** provider-specific scripts normalize source exports or create source indexes.
2. **Source inventory:** snapshot manifests pin release, files, sizes, hashes, and rights assessment fields.
3. **Taxonomy registry:** a source-scoped registry preserves provider concepts, usages, placements, and candidate correspondences.
4. **Browser packaging:** the CoL registry is partitioned into components and gzipped lookup/detail shards.
5. **Phylogeny normalization:** TimeTree Newick structure is converted into persistent full-tree records.
6. **Working 314 derivation:** exact roster, terminal-name, and image-title matches select 314 terminals.
7. **Reconciliation:** source paths, full-tree nodes, Working nodes, correspondences, and temporal evidence are cross-linked.
8. **Image packaging:** taxa and placements are associated with artwork, SVGs, rights, and representatives.
9. **Browser consumption:** static JSON and gzipped partitions are fetched by ES modules.

## 4. Taxonomy processing

### CoL Base

[scripts/pipeline/ingest_catalogue_of_life_base.py](../scripts/pipeline/ingest_catalogue_of_life_base.py) ingests the retained CoL Base ColDP directory.

It can create provider indexes and diagnostics under [data/providers/catalogue-of-life-base-26.10/](../data/providers/catalogue-of-life-base-26.10). The exact source tables and index roles are described in [the CoL ingestion specification](architecture/catalogue-of-life-26.10-ingestion-spec-v1.0.md).

The implementation has a confirmed parser defect: [scripts/source_record_locator.py](../scripts/source_record_locator.py) and the CoL ingestion route use quote-aware `csv.reader` behavior on ColDP TSV data. Some unterminated quote spans can absorb following physical rows.

The independent review found:

- 559 tetrapod rows absent from the prepared registry;
- 143 accepted rows, 407 synonyms, and 9 ambiguous synonyms affected;
- 348 browser components labelled `unresolved_external_parent` that represent parser-induced detachments; and
- a browser package that remains a partial representation despite its manifest prose.

Do not run the CoL builder expecting complete source ingestion until this defect is addressed. Correcting the parser can shift record ordinals and derived UUIDs.

### Four-source tetrapod registry

[scripts/build_multi_source_tetrapod_registry.py](../scripts/build_multi_source_tetrapod_registry.py) constructs [data/taxonomy-registry-tetrapod-multi-source-v1/](../data/taxonomy-registry-tetrapod-multi-source-v1).

The builder:

- emits CoL, MDD, AviList, and Reptile Database source-scoped components;
- creates source concepts and usages;
- retains provider placements and external identifiers;
- emits candidate correspondences; and
- writes staging/checkpoint data before separate publication.

The default output already exists. The builder refuses an existing output and creates a sibling `.staging` directory. It can be resumed with `--resume` only after inspecting fixed staging and checkpoints.

The separate [scripts/validate_multi_source_tetrapod_registry.py](../scripts/validate_multi_source_tetrapod_registry.py) validates a staging package. Its `--publish` option atomically moves the staging package to a final path only after validation.

This procedure has been exercised against a copy in prior evidence. It is not a complete clean-clone acquisition procedure and must not be run in place without understanding its report-writing and publication behavior.

### CoL browser package

[scripts/build_col_base_browser_package.py](../scripts/build_col_base_browser_package.py) reads exactly:

- `components/col_base/placements.jsonl.gz`;
- `components/col_base/name-usages.jsonl.gz`; and
- `components/col_base/source-records.jsonl.gz`.

It writes [data/col-base-taxonomy-browser-v1/](../data/col-base-taxonomy-browser-v1):

- `component-index.json`;
- `name-index.json.gz`;
- parent-hashed branch partitions;
- placement-hashed detail partitions;
- and sampling indexes.

The resulting browser package is:

- progressively loaded for components and details;
- searchable through a monolithic name index;
- incomplete relative to the raw CoL release; and
- a current UI package, not an accepted curated CladoVision classification.

### Specialist providers

The current specialist inputs are not merged into one curated hierarchy:

- MDD is prepared from species, synonym, metadata, and change files.
- AviList is prepared from short and extended workbooks.
- Reptile Database is prepared from the checklist and change/release-note sheets.
- CoL XR is retained but excluded from the first four-source tetrapod registry.
- NCBI and ASW are audit-only evidence in the retained system, not complete source releases.

Candidate matching uses names and related evidence, while provider statuses, ranks, and hierarchies remain source-scoped. Matching does not establish a canonical concept or merge provider treatments.

## 5. Phylogeny and temporal data

### Full-tree dataset

[scripts/pipeline/build_full_tree.py](../scripts/pipeline/build_full_tree.py) reads the retained TT6 Tetrapods Newick file and lexically parses it without interpreting taxonomy or dates. Persistent node and edge IDs come from [scripts/pipeline/uuid_registry.py](../scripts/pipeline/uuid_registry.py).

The normalized package is under [data/full-tree/](../data/full-tree), including:

- `nodes.json`;
- `edges.json`;
- `tip-metrics.json`;
- `registry/nodes.json`;
- `registry/edges.json`;
- `identities.json`;
- `node-metrics/`;
- `source-snapshot.json`; and
- `build-manifest.json`.

[scripts/pipeline/build_full_tree_node_metrics.py](../scripts/pipeline/build_full_tree_node_metrics.py) derives metrics. [scripts/pipeline/build_manifests.py](../scripts/pipeline/build_manifests.py) creates source/build manifests and preserves source hashes.

The full-tree source snapshot explicitly states:

- TimeTree release: unverified;
- retrieval: unverified;
- branch/time units: unverified for redistribution-sensitive data;
- rights: public redistribution not verified.

The raw TT6 source and tip-metrics inputs remain excluded from Git.

### Working 314 selection

[scripts/build_working_200.py](../scripts/build_working_200.py) requires a new output outside the repository and uses pinned candidate, TimeTree, distribution, image, review, and local-inventory inputs.

It:

- requires exactly 500 unique roster/distribution candidate records;
- matches exact TimeTree terminal labels;
- matches exact PhyloPic specific-node display titles;
- selects every eligible preliminary candidate, yielding 314;
- retains the original root and parent-child paths;
- preserves unary nodes and branch lengths; and
- creates a local Working display roster rather than accepted taxonomy.

[data/working-314/metadata.json](../data/working-314/metadata.json) records this dataset as `local_working_dataset_not_for_redistribution`. It also states unverified source-tree units and biological rooting.

The published layout mismatch is confirmed:

- the builder writes consolidated `taxon-details.json` and `classification-assertions.json`;
- the retained package instead uses split `taxon-details/` and `classifications/` directories; and
- no producer for that split-layout transformation is retained.

Downstream terminal classifications, correspondences, divergence estimates, and reconciliation depend on the split package. Do not assume that a Working 314 rebuild will reproduce the published layout.

### Terminal, internal-node, and temporal records

[scripts/build_terminal_classifications.mjs](../scripts/build_terminal_classifications.mjs) builds provider and source assertions for 314 terminals. It validates against [data/schemas/terminal-classifications.schema.json](../data/schemas/terminal-classifications.schema.json).

[scripts/build_node_correspondences.mjs](../scripts/build_node_correspondences.mjs) builds sampled-MRCA and provider-group correspondence evidence. It validates [data/schemas/node-correspondence-evidence.schema.json](../data/schemas/node-correspondence-evidence.schema.json).

[scripts/build_working314_divergence_estimates.mjs](../scripts/build_working314_divergence_estimates.mjs) builds [data/working-314/divergence-estimates.json](../data/working-314/divergence-estimates.json) from the retained temporal-evidence inventory.

These records distinguish:

- source-reported and stored values;
- TimeTree adjusted ages;
- TimeTree precomputed ages;
- summary/synthesized values;
- conditional positions;
- individual standardized study estimates;
- and raw Newick branch lengths.

Raw TT6 branch lengths keep unverified units. They must not be converted into geological Ma by a downstream assumption.

## 6. Correspondence and reconciliation

The correspondence contract is defined in [the taxonomy/phylogeny mapping contract](architecture/taxonomy-phylogeny-mapping-contract-v1.0.md).

### Relationship types

| Relationship type | Meaning | Permitted target |
| --- | --- | --- |
| `terminal_representation` | Evidence and scope support the terminal representing the taxonomic concept | Terminal |
| `clade_correspondence` | Evidence and scope support correspondence to the clade defined by an internal node | Internal node |
| `node_association` | A general association is stated without asserting terminal representation or clade correspondence | Terminal or internal node |

These relationship types are not interchangeable. An MRCA result is a calculated visualization or sampled-clade operation, not correspondence evidence by itself.

### Review statuses

The mapping vocabulary is:

| Status | Meaning |
| --- | --- |
| `accepted` | A human review event accepts the assertion for its stated scope |
| `provisional` | The assertion is plausible but remains tentative |
| `unresolved` | Available evidence does not establish support |
| `rejected` | A human review rejects the assertion as stated; it does not establish the opposite |

Automated candidate generation does not determine review status. An accepted assertion requires explicit human review evidence.

The retained Working 314 package contains candidate node-correspondence evidence, not accepted mapping assertions. Its 584 correspondences and 314 terminal mappings are display/candidate evidence unless separately reviewed. No retained record establishes a complete accepted concept-to-node chain.

[scripts/build_node_correspondences.mjs](../scripts/build_node_correspondences.mjs) compares provider classification groups with sampled-MRCA sets. [scripts/validate_node_correspondences.mjs](../scripts/validate_node_correspondences.mjs) revalidates the on-disk evidence against the schema and inputs.

Name or structural similarity alone is not scientific corroboration.

## 7. Image and attribution pipeline

[scripts/build_col_phylopic_package.py](../scripts/build_col_phylopic_package.py) derives image associations and representatives from:

- the CoL taxonomy browser package;
- the PhyloPic catalogue/build;
- downloaded SVG assets;
- local withdrawal decisions; and
- the list of candidate terminals.

The builder requires `--build`, `--browser`, `--output`, and optional download/resume options. It can fetch catalogue or SVG records, apply delay/rate options, and read [data/image-rights/withdrawals.json](../data/image-rights/withdrawals.json).

The current package under [data/col-base-phylopic-v1/](../data/col-base-phylopic-v1) contains:

- 512 association buckets;
- 512 representative buckets;
- local SVG assets;
- a manifest;
- a rights audit;
- coverage report; and
- retained source-snapshot pages.

### Rights roles

Each image record distinguishes:

- `creator` or artist;
- `uploader` or contributor;
- source attribution wording;
- license name and URL;
- license conditions;
- and rights assessment/status.

An uploader is not assumed to be the creator. Missing creator attribution remains missing evidence.

### License considerations

The package includes CC0, Public Domain Mark, CC BY, CC BY-SA, CC BY-NC, and CC BY-NC-SA records. Attribution, ShareAlike, and NonCommercial conditions apply to their respective image groups.

The rights-builder assessment is a project policy result, not a universal legal determination. It must not be used to infer that every image or every source record is redistributable.

### Withdrawal and remote behavior

The build-time route validates [data/image-rights/withdrawals.json](../data/image-rights/withdrawals.json). Requested or withdrawn direct matches become withdrawn outcomes and may be excluded from future taxonomy associations.

The current runtime:

- applies withdrawals to taxonomy direct and representative lookup;
- caches the withdrawal registry promise;
- has `SvgAssetCache.withdraw()` but no observed runtime caller;
- may still expose remote Working 314 PhyloPic images;
- does not fully apply the withdrawal registry to the Working 314 view; and
- cannot recall downloaded or already-loaded copies.

Creator withdrawal contact configuration is pending.

## 8. Runtime package generation

| Stage | Builder | Current inputs | Output | Existing-output behavior |
| --- | --- | --- | --- | --- |
| Source manifests | [scripts/build_source_snapshot_manifests.py](../scripts/build_source_snapshot_manifests.py) | Retained raw/provider directories and authored source metadata | [data/source-snapshots/](../data/source-snapshots) | Implemented; XR and network-free checks can be large |
| CoL provider ingestion | [scripts/pipeline/ingest_catalogue_of_life_base.py](../scripts/pipeline/ingest_catalogue_of_life_base.py) | Ignored CoL Base raw directory | [data/providers/catalogue-of-life-base-26.10/](../data/providers/catalogue-of-life-base-26.10) | Known parser defect; output procedure partly outside the current repository |
| Tetrapod registry | [scripts/build_multi_source_tetrapod_registry.py](../scripts/build_multi_source_tetrapod_registry.py) | Source manifests plus CoL/MDD/AviList/Reptile source files | Staging then [data/taxonomy-registry-tetrapod-multi-source-v1/](../data/taxonomy-registry-tetrapod-multi-source-v1) | Refuses existing final output and uses sibling staging |
| Registry validation/publication | [scripts/validate_multi_source_tetrapod_registry.py](../scripts/validate_multi_source_tetrapod_registry.py) | Staging package | Published final package or validation report | `--publish` moves staging; validation writes package-local report |
| CoL browser | [scripts/build_col_base_browser_package.py](../scripts/build_col_base_browser_package.py) | Four-source CoL registry component streams | [data/col-base-taxonomy-browser-v1/](../data/col-base-taxonomy-browser-v1) | Writes directly to default output; stale shards may survive |
| PhyloPic browser package | [scripts/build_col_phylopic_package.py](../scripts/build_col_phylopic_package.py) | CoL browser, catalogue, withdrawals, SVG assets | [data/col-base-phylopic-v1/](../data/col-base-phylopic-v1) | `--build` and download/resume options; may require network |
| Full tree | [scripts/pipeline/build_full_tree.py](../scripts/pipeline/build_full_tree.py) | Ignored TT6 Newick and persistent registries | [data/full-tree/nodes.json](../data/full-tree/nodes.json), edges, and registry | Refuses unsafe publication/identity mismatch; uses staging/atomic publication |
| Full-tree metrics | [scripts/pipeline/build_full_tree_node_metrics.py](../scripts/pipeline/build_full_tree_node_metrics.py) | Full tree and inputs | [data/full-tree/node-metrics/](../data/full-tree/node-metrics) | Implemented as a pinned package stage |
| Full-tree manifests | [scripts/pipeline/build_manifests.py](../scripts/pipeline/build_manifests.py) | Built nodes, edges, metrics, and source snapshot | [data/full-tree/build-manifest.json](../data/full-tree/build-manifest.json) | Package stage; source and identity hashes are required |
| Working 314 | [scripts/build_working_200.py](../scripts/build_working_200.py) | Pinned candidate, TimeTree, audit, image, and local inventory inputs | Required new output outside repository | Refuses repository output and existing directory; no in-place build |
| Terminal classifications | [scripts/build_terminal_classifications.mjs](../scripts/build_terminal_classifications.mjs) | Working package classification inputs | `data/working-314/terminal-classifications.json` | Validates before writing |
| Node correspondences | [scripts/build_node_correspondences.mjs](../scripts/build_node_correspondences.mjs) | Working topology and terminal classifications | `data/working-314/node-correspondence-evidence.json` | Validates before writing |
| Divergence estimates | [scripts/build_working314_divergence_estimates.mjs](../scripts/build_working314_divergence_estimates.mjs) | Retained inventory, hypothesis, node map | `data/working-314/divergence-estimates.json` | Validates schema and loader before writing |
| Working/full reconciliation | [scripts/pipeline/build_working314_full_tree_reconciliation.py](../scripts/pipeline/build_working314_full_tree_reconciliation.py) | Pinned Working and full-tree artifacts | [data/full-tree/working-314-reconciliation/](../data/full-tree/working-314-reconciliation) | Checksum-pinned; supports `--validate` |

Package formats include canonical JSON, gzip-compressed JSON, gzipped JSONL, CSV, Newick, and SVG. Browser manifests and component indexes identify partitioning and counts.

## 9. Validation and quality controls

### Schema and package validation

- [scripts/validate_multi_source_tetrapod_registry.py](../scripts/validate_multi_source_tetrapod_registry.py) validates staging registry structure and publication.
- [scripts/validate_full_taxonomy_registry.py](../scripts/validate_full_taxonomy_registry.py) validates the broader full-taxonomy package route.
- [scripts/validate_node_correspondences.mjs](../scripts/validate_node_correspondences.mjs) validates node correspondence evidence.
- [scripts/validate_terminal_classifications.mjs](../scripts/validate_terminal_classifications.mjs) validates terminal classification data.
- [scripts/validate_working314_divergence_estimates.mjs](../scripts/validate_working314_divergence_estimates.mjs) validates Working temporal evidence.
- [scripts/taxonomy_schema_validation.py](../scripts/taxonomy_schema_validation.py) provides taxonomy contract/schema checks.

The browser and data modules also have colocated Node tests under [src/](../src). Focused pytest files under [scripts/](../scripts) cover parser, registry, full-tree, temporal, and reconciliation behavior.

### Important limitations

- A passing validator establishes structural integrity for the package it examines, not scientific correctness or redistribution permission.
- The retained tetrapod registry validation report is stale relative to some newer CoL streams.
- Registry validation can overwrite `validation-report.json` in the supplied package.
- CoL browser component counts include parser-induced incomplete boundaries.
- The current snapshot and package manifests can be internally consistent while the underlying source pipeline remains incomplete.
- The Working and full-tree validators do not establish TimeTree or provider rights.

Do not run an in-place validator merely as documentation verification. Existing evidence used read-only source inspection or a temporary copy.

## 10. Rebuilding datasets

The repository does not contain one reliable end-to-end rebuild command. The following classifications use existing evidence only; no rebuild was executed while writing this guide.

### Historical or known procedures

| Procedure | Status | Evidence and hazard |
| --- | --- | --- |
| [scripts/build_source_snapshot_manifests.py](../scripts/build_source_snapshot_manifests.py) | **Implemented, unverified as a rerun** | Reads local source/provider files and writes manifests; XR hashing is large and source metadata includes authored release/rights fields |
| CoL Base ingestion | **Known broken/incomplete** | Raw ColDP input is ignored/local; quote-aware TSV parsing drops rows |
| Multi-source tetrapod registry | **Implemented, unverified from a clean environment** | Requires local source snapshots/manifests, staging disk, and exact existing output conditions |
| Registry publication | **Implemented, unverified** | Use staging validator with `--publish` after review; do not run the validator in place |
| CoL browser package | **Implemented, unverified** | Reads registry component streams and writes default browser package; stale shards are not necessarily cleared |
| PhyloPic package | **Implemented, unverified and potentially network-dependent** | Requires `--build`, browser package, and image catalogue/SVG acquisition behavior |
| Full-tree build | **Implemented with pinned identity requirements** | Existing identity/registry artifacts must be preserved; losing or reinitializing them breaks identity continuity |
| Working 314 | **Known broken/incomplete publication** | Requires Python/Biopython and a private/session-dependent previous-package path; no script produces the published split layout |
| Node correspondence | **Implemented, unverified here** | No external query required; reads existing Working package inputs and validates before writing |
| Terminal classifications | **Implemented, unverified here** | Reads pinned classification inputs and validates before writing |
| Working divergence estimates | **Implemented, unverified here** | Reads retained inventory and Working identity package; distinguishes values and validates |
| Working/full reconciliation | **Implemented, pinned** | Existing evidence found audited input hashes match; regeneration of pinned inputs breaks checks |

No `python` command listed here is a guaranteed setup-independent invocation. Python 3.13.7, Python 3.11.9, pytest, and Biopython availability differ between retained environments.

Node scripts with source comments expose exact usage patterns, such as:

```sh
node scripts/build_node_correspondences.mjs
node scripts/build_terminal_classifications.mjs
node scripts/build_working314_divergence_estimates.mjs
node scripts/validate_node_correspondences.mjs
node scripts/validate_terminal_classifications.mjs
node scripts/validate_working314_divergence_estimates.mjs
```

These are only script usage patterns established by source comments or builders. They were not executed in this documentation task.

The registry publication pattern identified by existing evidence is:

1. build into a staging package;
2. inspect its manifest/audit and source limitations;
3. validate staging; and
4. publish to a final path with `--publish`.

The exact staging and final paths depend on builder arguments and are not a clean-clone command because raw inputs and publication procedure may be unavailable.

## 11. Reproducibility and release boundaries

A committed runtime package is a retained application artifact, not proof that the package can be rebuilt from Git.

The repository does not establish complete clean-clone reproduction because:

- provider and TimeTree raw inputs are excluded or absent;
- the CoL ingestion parser has a completeness defect;
- persistent full-tree identities are required;
- Working 314 publication has an undocumented split-layout transformation;
- Python dependencies are incomplete;
- registry publication requires staging and a separate validator step;
- source snapshot rights and retrieval metadata can remain unresolved;
- and some provider evidence is audit-only.

Deployment and release packaging require a separate allowlist and rights review. The data baseline can contain:

- runtime files;
- source manifests;
- intermediate or historical evidence;
- unreviewed candidates;
- cached external records; and
- mixed-license artwork.

Preserve exact source bytes, SHA-256 values, provider releases, generated IDs, manifests, review decisions, and withdrawal records together. Do not repair or regenerate one level of the pipeline independently.

## 12. Troubleshooting and safe operation

- Do not run the CoL builder expecting complete source ingestion until the TSV parser defect is corrected.
- Do not run a validator in place unless you have reviewed its validation-report and publication behavior.
- Do not expect `build_registry()` to overwrite an existing output; it refuses existing final paths and staging conflicts.
- Do not place the Working 314 builder output inside the repository; the builder refuses repository-root outputs.
- Do not substitute a similarly named CoL or intermediate directory for the exact retained snapshot path.
- Do not treat missing source data as evidence that a provider release contains no records.
- Do not assume candidate correspondences are accepted mappings.
- Do not assume image withdrawal behavior is universal across taxonomy and Working 314 views.
- Do not convert Newick branch lengths or conditional positions into verified geological Ma.
- Do not replace absent provenance or a missing creator with uploader identity.
- Do not rely on a passing package validator as evidence of scientific correctness or redistribution permission.

If exact inputs, hashes, staging state, or rights evidence are not available, leave the build or publication operation unopened and preserve the existing artifact.

## 13. Links and consistency

- [Documentation index](README.md)
- [Project overview](overview.md)
- [Developer guide](developer-guide.md)
- [User guide](user-guide.md)
- [Project specification](PROJECT_SPEC.md)
- [Architecture overview](ARCHITECTURE.md)
- [Data policy](DATA_POLICY.md)
- [CoL ingestion specification](architecture/catalogue-of-life-26.10-ingestion-spec-v1.0.md)
- [Taxonomy source snapshots](architecture/taxonomy-source-snapshots-v1.md)
- [Full multi-source registry build](architecture/full-taxonomy-registry-build-v1.md)
- [Taxonomy/phylogeny mapping contract](architecture/taxonomy-phylogeny-mapping-contract-v1.0.md)
- [Architecture discovery report](discovery/architecture-and-documentation-discovery.md)
- [Independent review](discovery/independent-review.md)
- [Repository state and release-boundary inventory](discovery/repository-state-and-release-boundary.md)
- [Roadmap](ROADMAP.md)

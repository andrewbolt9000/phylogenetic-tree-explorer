# CladoVision developer guide

This guide explains how to understand and change the current CladoVision application. It does not provide a complete clean-clone rebuild procedure: source acquisition, raw inputs, dependencies, and several publication transformations are not fully reproduced in the repository.

See [the documentation index](README.md), [the project overview](overview.md), [the user guide](user-guide.md), and [the data pipeline and reproducibility guide](data-pipeline-guide.md) for project documentation and the available pipeline reference.

## 1. Development overview

CladoVision is a static browser application with:

- HTML and CSS in [index.html](../index.html);
- JavaScript ES modules under [src/](../src);
- D3 loaded by the browser from `https://d3js.org/d3.v7.min.js`;
- a local Python static-server entry in [run_server.py](../run_server.py);
- Python and Node.js data-processing scripts under [scripts/](../scripts);
- JSON, gzip JSON, CSV, and schema artifacts under [data/](../data); and
- Markdown documentation under [docs/](./).

The browser coordinates application state in `index.html` and imports focused modules for graph operations, taxonomy loading, settings, rendering, navigation, image loading, and detail presentation. The HTML is substantial; it is an application orchestrator, not only a presentation shell.

Settings YAML version 2.4 stores `taxonomyDatasetId`, `phylogenyDatasetId`,
and `activeViewType` independently. Versions 1.0 through 2.3 remain
importable: a recognized legacy `dataset` selects its corresponding view,
while the other selection uses the application default. Unknown, unavailable,
ambiguous, and conflicting legacy identifiers are rejected with an import error.
Older applications do not understand the version 2.4 format.
At startup, [config/default-settings.yaml](../config/default-settings.yaml)
uses the same validation and migration as imports. Its dataset selections and
active view are applied before the first dataset load; absent fields use the
in-code defaults. Invalid startup settings are logged and leave those defaults
in place.

### Manual force-layout state

Manual layout coordinates and locks are presentation state, not scientific
graph data. `ManualLayoutState` keys records by view type, active dataset
identifier, and stable node identifier. `manualLayoutRecords` is exported in
YAML as JSON, while `layoutSeed` and `layoutNoise` provide deterministic
initial placement and bounded spawn jitter.

`ForceDirectedVisualization` applies saved records after node initialization
and keeps locked nodes in `fx`/`fy`. Unlocked nodes return to ordinary force
behavior on drag release. Root-path alignment walks the active `PhyloGraph`
by `getParent()`/`getChildren()` edges and skips locked nodes. Temporal
distance and time-locked-X hard constraints deliberately reject manual locks
and root-path alignment rather than silently overriding scientific geometry.

Do not treat all `data/` content as runtime input or all `scripts/` content as a supported pipeline. Raw provider downloads and caches are outside the committed runtime baseline. A source snapshot, prepared provider index, generated browser package, and audit report can represent different stages and must not be merged as an authoritative fact.

The application is not established as fully offline. D3 and Working 314 images may use external hosts.

### Filtered Tetrapod phylogeny

The phylogeny selector includes the separate
`taxonomy-filtered-tetrapod-tt6` dataset. It loads the 22,279-terminal
TT6 Tetrapods union package under [data/taxonomy-filtered-tetrapod-tt6-v1](../data/taxonomy-filtered-tetrapod-tt6-v1).
Its terminals contain 22,273 accepted CoL-to-TT6 mappings and six
Working314-only terminals. The package and formal mapping set remain separate
from the existing Working314 hypothesis.

### Public testing artifact and GitHub Pages

The project owner approved existing project materials for public testing; this is a project decision, not verification of upstream redistribution rights or a grant of a third-party license. Public-source rights, attribution, creator/uploader identities, contact information, and scientific qualifications remain unchanged. Project-owner/private environment information is handled only by the deployment metadata sanitization described below.

With the required existing data present and npm dependencies installed from the lockfile, run `npm run build`. It creates `.pages-output/` and refuses to overwrite an existing artifact. `npm run check:pages` rechecks that directory; `node --test scripts/test_pages.test.mjs` tests the distribution transformations and rejection behavior. Remove or rename only an artifact you own before rebuilding. No dataset downloads or data-pipeline builds occur.

The artifact contains the application modules, locally bundled D3 and its license, configuration, current CoL browser and PhyloPic runtime partitions and images, Working 314, full-tree records, legacy animals/mammals/mammals-600/tetrapods datasets, source snapshot manifests, supporting schemas, and used artwork and fonts. The runtime depends on relative URLs so the same artifact works at `/phylogenetic-tree-explorer/`. The public test site is not a directory listing of the repository: provider raw files, caches, audit work, fixtures, scripts, environments, and Git internals are excluded.

The application references only `Jost-Medium.ttf` explicitly. The three approved-but-unused font files `13_Misa.TTF`, `BloxBrk-M7Ke.ttf`, and `JuiceAvocado-8M50n.ttf` are excluded from the deployment artifact because they are not runtime assets, not because their embedded public-source/contact metadata is protected information. The original files remain unchanged. Other artwork may still load remotely in the Working view; its withdrawal and license handling remains separate.

The build produces a sanitized Working 314 metadata copy: private or unavailable local paths are replaced with null, their field names and omission reason are recorded, and checksums and other provenance remain. Public-source attribution, creator/uploader identities, source emails, license URLs, and artwork metadata are copied unchanged. The artifact's `data/deployment-provenance/transformations.json` records only project-owner environment sanitization; source records are untouched.

The allowlist and artifact check reject unexpected files and symlinks, project-owner machine/session paths, private credentials and executable SVG content. They do not reject or redact public-source email addresses or creator/uploader metadata. They also verify package partitions, local image references, the Working release fingerprint, and unchanged copied files. These checks are safeguards, not proof that all project-owner private information has been detected.

[The Pages workflow](../.github/workflows/pages.yml) runs on pushes to `main` or manual dispatch, builds and checks the artifact, then uses GitHub's official Pages actions to deploy it. It cannot deploy until all required inputs are available in the checkout: notably `data/full-tree/tip-metrics.json` and the Working release decision are currently untracked. Once the changes and required approved inputs are added to the repository, select **Settings → Pages → Build and deployment → Source: GitHub Actions**. The workflow does not publish the repository root.

## 2. Repository structure

### Application entry points

- [index.html](../index.html): main browser entry point, view initialization, data fetches, node interaction, and application coordination.
- [run_server.py](../run_server.py): serves the repository root on localhost port `8000`.
- [src/](../src): browser and test modules.
- [config/default-settings.yaml](../config/default-settings.yaml): application settings defaults.
- [package.json](../package.json): Node package metadata and the narrow `test` script.

The `package.json` `dev`, `validate-fixtures`, and `main` entries are not reliable working entry points in the current repository. They refer to missing `server.js`, `tools/validate-fixtures.js`, and `src/index.js` paths.

### Runtime modules

Important source areas are:

- [src/data/](../src/data): loaders, caches, search, correspondences, provenance, divergence, and package support.
- [src/graph/](../src/graph): immutable graph operations, visibility state, and display projection.
- [src/interaction/](../src/interaction): tree expansion, collapse, sampling, and node interaction.
- [src/navigation/](../src/navigation): cross-view landing and descendant representatives.
- [src/settings/](../src/settings): centralized visualization settings and YAML import/export.
- [src/state/](../src/state): in-memory view state and view-state adapter.
- [src/taxonomy/](../src/taxonomy): progressive taxonomy graph, forest, rank, and search presentation.
- [src/ui/](../src/ui): detail sidebar, rights modal, settings UI, preferred-image resolution, and view selector.
- [src/visualization/](../src/visualization): D3 renderer, display projection, and force/temporal layout.
- [src/scientific/](../src/scientific): scientific resolution status and qualification helpers.
- [src/annotation/](../src/annotation): classification paths and internal-node annotation resolution.
- [src/physics/](../src/physics): geometric constraint and node-spawn helpers.
- [src/motion/](../src/motion): **experimental** Phase 0 constrained-motion harness; not imported by the application. See its [technical note](../src/motion/README.md).

Colocated `*.test.js` files are the focused JavaScript test surface.

### Data and assets

Relevant runtime packages include:

- [data/col-base-taxonomy-browser-v1/](../data/col-base-taxonomy-browser-v1): progressive CoL browser indexes and shards.
- [data/col-base-phylopic-v1/](../data/col-base-phylopic-v1): associations, representatives, SVG assets, manifest, and rights audit.
- [data/working-314/](../data/working-314): Working 314 hypothesis, taxon details, classifications, correspondences, and temporal data.
- [data/full-tree/](../data/full-tree): full-tree nodes, edges, metrics, identities, source snapshot, and Working reconciliation.
- [data/image-rights/](../data/image-rights): withdrawal decisions.
- [data/source-snapshots/](../data/source-snapshots): provider snapshot manifests and hashes.
- [data/schemas/](../data/schemas): JSON schemas and data contracts.
- [assets/](../assets): tracked fonts, images, and silhouette assets.

Raw provider downloads and raw TimeTree inputs are excluded by `.gitignore` and are not a complete checked-in acquisition procedure.

### Build code and reports

- [scripts/pipeline/](../scripts/pipeline): provider ingestion and full-tree/manifest/reconciliation pipeline modules.
- [scripts/](../scripts): registry, browser-package, image-package, audit, validation, and test scripts.
- [docs/](./): specifications, architecture contracts, project reports, and discovery evidence.
- [docs/discovery/](./discovery): Phase 1, Phase 2, and repository-state evidence.

Do not add audit ledgers or raw snapshot evidence to runtime code by directory convention alone.

## 3. Development environment

### Verified Node environment

The repository has been observed with Node.js `22.23.4` and npm package metadata. The actual browser application uses native ES modules and browser `fetch`, while tests use Node.js `node:test`.

The package declares D3 `^7.8.5` and `node-fetch` `^3.3.2` as a dev dependency. It does not add a separate test framework package beyond Node's built-in test runner.

Do not infer that the browser uses the installed npm D3 package. The HTML currently loads D3 from the CDN.

The working JavaScript test entry is:

```sh
npm test
```

The package's `npm run dev` and `npm run validate-fixtures` targets are currently broken or point to missing files. Do not document them as working setup commands.

### Verified local server

The only direct server entry documented and present is:

```sh
python3 run_server.py
```

It serves `http://localhost:8000` from the repository root. Browser behavior and clean-clone completeness have not been fully verified.

### Python environment

Python requirements are not represented by a complete project dependency manifest.

The retained review environment found:

- `.venv/bin/python` at Python `3.13.7` with pytest but without Biopython;
- system Python `3.11.9` with Biopython `1.88`; and
- some audit syntax that requires a newer interpreter than the system Python.

Consequently, no single interpreter is established to run every script. Do not assume that `python3`, the local virtual environment, or a future contributor's environment has all required packages.

Some scripts use Python's standard library, while others require pytest or Biopython. Package installation or a supported environment file is outside a verified setup procedure.

## 4. Application architecture

### Initialization and view state

[index.html](../index.html) owns much of application initialization:

- chooses the active taxonomy or phylogeny view;
- fetches the selected package;
- creates graph/rendering objects;
- wires node selection and detail presentation;
- retains in-memory view state between switches; and
- coordinates settings changes.

[src/ui/ViewSelectorController.js](../src/ui/ViewSelectorController.js) tracks independent taxonomy and phylogeny view choices and request generations. [src/state/ViewRuntimeStateStore.js](../src/state/ViewRuntimeStateStore.js) retains view state in memory only.

No browser persistence is established for view state beyond the local image preference store.

### Taxonomy exploration

[src/data/taxonomyBrowserLoader.js](../src/data/taxonomyBrowserLoader.js) loads the progressive CoL package:

- component index;
- component branch buckets;
- detail buckets;
- name index;
- image associations;
- representative records;
- and withdrawal decisions.

[src/taxonomy/ProgressiveTaxonomyGraph.js](../src/taxonomy/ProgressiveTaxonomyGraph.js) represents progressively loaded classification nodes. [src/taxonomy/TaxonomyForest.js](../src/taxonomy/TaxonomyForest.js) provides an alternative forest loader for registry components.

Search resolution is in [src/data/taxonomyBrowserLoader.js](../src/data/taxonomyBrowserLoader.js). Status-specific presentation is in [src/taxonomy/searchResultPresentation.js](../src/taxonomy/searchResultPresentation.js).

The package is incomplete because the known CoL TSV parsing defect affects source rows and downstream component boundaries.

### Phylogeny exploration

Working 314 loads in [index.html](../index.html) with:

- `TaxonomyLoader`;
- `HypothesisLoader`;
- `DivergenceLoader`;
- the graph builder;
- taxon and classification details;
- full-tree reconciliation and metrics;
- and correspondence evidence.

[src/graph/PhyloGraph.js](../src/graph/PhyloGraph.js) represents hypothesis topology. [src/interaction/TreeManipulation.js](../src/interaction/TreeManipulation.js) coordinates expansion, collapse, sampling, and node selection. [src/visualization/forceDirectedVisualization.js](../src/visualization/forceDirectedVisualization.js) owns D3 rendering and force/temporal layout.

Layout projections remain display-side operations. They must not modify retained parent-child relationships or reinterpret scientific topology.

### Scientific resolution and correspondences

[src/scientific/ResolvedScientificInputs.js](../src/scientific/ResolvedScientificInputs.js) distinguishes resolution status for scientific inputs. [src/navigation/CrossViewLandingResolver.js](../src/navigation/CrossViewLandingResolver.js) derives approximate landing candidates and exactness eligibility.

[src/data/nodeCorrespondences.js](../src/data/nodeCorrespondences.js) and [src/data/treeViewSelectors.js](../src/data/treeViewSelectors.js) contain candidate correspondence and endpoint logic. No retained accepted concept-to-node chain should be inferred from a successful name match.

Temporal values pass through [src/data/workingDivergenceEstimates.js](../src/data/workingDivergenceEstimates.js), [src/visualization/displayProjection.js](../src/visualization/displayProjection.js), and `forceDirectedVisualization.js`. Preserve distinctions among source ages, adjusted values, conditional positions, derived distances, and geological-age interpretations.

### Details and images

[src/ui/TaxonDetailSidebar.js](../src/ui/TaxonDetailSidebar.js) renders taxonomy placement, terminal, internal-node, temporal, classification, and image details.

[src/ui/ImageRightsModal.js](../src/ui/ImageRightsModal.js) separates creator/artist, uploader/contributor, source attribution, license, and withdrawal stewardship.

[src/ui/preferredImage.js](../src/ui/preferredImage.js) and [src/data/ImagePreferenceStore.js](../src/data/ImagePreferenceStore.js) manage user image preference locally. [src/data/GraphImageLoader.js](../src/data/GraphImageLoader.js) loads visible terminal details. [src/data/SvgAssetCache.js](../src/data/SvgAssetCache.js) shares SVG fetch/object-URL state.

The taxonomy path checks [data/image-rights/withdrawals.json](../data/image-rights/withdrawals.json). The Working 314 image path is not fully protected by that registry.

## 5. Running and testing the application

### Start command

```sh
python3 run_server.py
```

The command serves the repository root on port `8000`. It may serve more than the intended public runtime package because ignore rules and Git state do not define a release allowlist.

### JavaScript tests

The established package script is:

```sh
npm test
```

This invokes `node --test src/**/*.test.js`. It is a focused Node test suite spread across the modules; it is not a live-browser verification, a full deployment check, or a complete scientific-validation suite.

Individual Node suites can be run by passing their exact test file to `node --test`, for example:

```sh
node --test src/data/taxonomyBrowserLoader.test.js
```

This is a useful focused pattern, but no command here is a substitute for a browser test or production build.

The package's `validate-fixtures` script is not reliable because `tools/validate-fixtures.js` is absent.

### Python tests

Several focused pytest files exist under [scripts/](../scripts), including provider ingestion, registry build, full-tree, temporal, UUID, Working 314, and image/resolver tests. Their dependency and interpreter requirements vary.

No complete Python setup manifest is present. A command that works in one retained environment may fail in another. A full pytest invocation was not performed for this guide.

The focused test commands recorded in the Phase 2 review used a selected virtual environment and temporary output directories for particular suites. They are evidence of past verification, not a certified setup procedure.

### What remains unverified

No live-browser, full deployment, accessibility, performance, gzip-response, D3-CDN, PhyloPic hotlink, or subpath-hosting verification is certified here. A source or module test does not establish that the complete application behaves as intended in a browser.

## 6. Making changes safely

### Preserve source and derived boundaries

- Keep raw/source assertions separate from normalized records and review assessments.
- Do not silently average estimates or provider classifications.
- Preserve original provider names, ranks, identifiers, source status, and raw evidence.
- Preserve original bytes or a reproducible source snapshot with hashes where the repository has that provenance.
- Do not rewrite historical audit reports; qualify or supersede them through separate review artifacts.

### Preserve taxonomy and phylogeny independence

Before changing a classification or graph, identify:

- whether the code modifies source classifications;
- whether it changes placement parentage;
- whether it alters phylogenetic topology;
- and whether it only changes display projection or layout.

Layout code must not change graph parentage or taxonomic relationships.

### Preserve correspondence review states

- Candidate and provisional correspondences are not accepted equivalences.
- Mapping status and scientific relationship type are distinct fields.
- A name match or MRCA calculation is not by itself a crown/stem or concept identity decision.
- Keep all competing interpretations and review decisions traceable.

### Preserve creator and uploader distinctions

Do not substitute uploader or contributor identity for creator/artist identity without independent evidence. Preserve license URLs, attribution wording, withdrawal status, and source URLs separately.

### Avoid uncontrolled generated-data edits

Before editing a package under `data/`, inspect its builder, manifest, source package, and checksums:

- browser package: [scripts/build_col_base_browser_package.py](../scripts/build_col_base_browser_package.py);
- image package: [scripts/build_col_phylopic_package.py](../scripts/build_col_phylopic_package.py);
- tetrapod registry: [scripts/build_multi_source_tetrapod_registry.py](../scripts/build_multi_source_tetrapod_registry.py);
- full tree: [scripts/pipeline/build_full_tree.py](../scripts/pipeline/build_full_tree.py);
- Working 314: [scripts/build_working_200.py](../scripts/build_working_200.py);
- correspondence and terminal classification builders are in [scripts/](../scripts).

Do not assume that regenerating a package preserves IDs, source coverage, rights, or the existing publication layout.

## 7. Data and pipeline boundary

The data pipeline has multiple bounded stages:

1. retained raw/provider inputs;
2. provider-specific ingestion;
3. source snapshot and manifest generation;
4. tetrapod registry construction;
5. browser and image package generation;
6. full-tree and Working 314 reconciliation;
7. browser runtime loading.

The detailed rebuild and data-stewardship workflow is in [the data pipeline and reproducibility guide](data-pipeline-guide.md).

Known data gaps include:

- incomplete or ignored raw inputs;
- no complete clean-clone acquisition setup;
- a CoL TSV parser defect that drops source rows;
- a Working 314 builder/output layout discrepancy;
- separate and inconsistent environment/dependency requirements;
- unresolved source and redistribution status for TimeTree-derived data;
- and no fully documented registry publication procedure.

Do not publish rebuild commands that have not been reviewed against these gaps.

## 8. Contribution workflow

Established practice in the repository is conservative:

1. Read [PROJECT_SPEC.md](PROJECT_SPEC.md), [ARCHITECTURE.md](ARCHITECTURE.md), and [DATA_POLICY.md](DATA_POLICY.md) before changing behavior.
2. Inspect the relevant discovery or architecture document before changing a subsystem with known findings.
3. Keep changes scoped to application code, tests, documentation, or a separately approved data migration.
4. Add focused tests for changed behavior rather than relying on the broad suite or a build run.
5. Preserve source hashes, manifests, generated artifacts, rights records, and review status.
6. Review staged files before committing, especially binary, generated, and large data files.
7. Avoid raw downloads, API/HTML caches, temporary files, virtual environments, credentials, logs, personal/session state, and unrelated intermediates.

This repository does not establish a branch policy, pull-request template, or mandatory review process here. Do not invent a process not retained by the repository.

## 9. Known developer-facing limitations

### Confirmed

- The clean clone does not reproduce all current runtime data or source packages.
- The CoL TSV parser omits source rows and affects downstream classifications.
- Working 314 has a builder/publication-layout mismatch.
- The full-tree and Working 314 packages are not fully reproducible from the committed baseline alone.
- Python dependencies are incomplete and interpreter behavior varies.
- `npm run dev` and `npm run validate-fixtures` refer to missing files.
- The page loads D3 and may load remote PhyloPic images.
- The working withdrawal registry is not consulted consistently across all image views.
- The page can expose data through a repository-root static server, but no public deployment boundary is verified.

### Unverified

- Live browser behavior and rendering.
- Real gzip decompression and server-header behavior.
- Cross-origin and hotlink behavior.
- Runtime memory and transfer cost.
- Accessibility.
- Subpath deployment.
- Stale-request behavior in the Working 314 path.

Browser-only behavior should be reported as unverified until a live test establishes it.

## 10. Links

- [Documentation index](README.md)
- [Project overview](overview.md)
- [User guide](user-guide.md)
- [Data pipeline and reproducibility guide](data-pipeline-guide.md)
- [Project specification](PROJECT_SPEC.md)
- [Architecture](ARCHITECTURE.md)
- [Data policy](DATA_POLICY.md)
- [Roadmap](ROADMAP.md)
- [Architecture and documentation discovery](discovery/architecture-and-documentation-discovery.md)
- [Independent architecture and evidence review](discovery/independent-review.md)
- [Repository state and release-boundary inventory](discovery/repository-state-and-release-boundary.md)

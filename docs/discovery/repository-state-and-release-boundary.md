# Repository state and release-boundary inventory

**Inspection date:** 2026-12-06. **Baseline:** local working tree before this report was created, on `main` at `eef02ec223649e72daab37b3c295491e4a638efa` (2026-11-17, `font change`). Paths below are repository-relative. This is an inspection, not a release approval.

**Evidence vocabulary:** facts are observations from Git metadata, local files or the explicitly identified prior review; inferences and decisions are labelled. The prior review's investigations are not rerun here.

## 1. Executive summary

- **Confirmed:** HEAD contains an older application; the current application depends on extensive untracked code and datasets and on ignored local inputs. A clean clone cannot reproduce the current working tree or its current data pipeline.
- **Confirmed:** 19 tracked files are modified, no tracked paths are deleted, and nothing is staged. Before this report there were 5,153 untracked files (about 2,683 MiB) and 23,826 ignored files (about 8,235 MiB). Counts and their limits are explained below. The new report adds one untracked file.
- **Confirmed:** `node_modules/` is partly tracked: 558 files, despite the current ignore rule. An ignore rule does not remove tracked files from HEAD.
- **Confirmed from code:** `run_server.py` serves the repository root with Python's `SimpleHTTPRequestHandler`; Git ignore status is not a serving boundary. Local raw inputs, evidence, development files and hidden paths are within that root. No server or deployment was run, so no current public exposure is established.
- **Decision required:** preserve the existing state and restricted inputs safely before deciding what may be committed, distributed, regenerated or deployed. Rights, privacy, size and stable identifiers need review separately; a public repository and a deployable site are not interchangeable.

## 2. Current Git state and baseline

### Counts

Counts are unique file paths from `git ls-files`, not directory counts. Sizes are sums of current `lstat` byte sizes, in MiB (1,048,576 bytes); symlinks are measured as links, not followed, and Git object storage, empty directories and files outside the worktree are excluded. Tracked sizes reflect working-tree bytes, not HEAD blob sizes. No tracked path was missing. These are point-in-time figures before adding this report.

| Category | Files | Approx. MiB | Notes |
| --- | ---: | ---: | --- |
| Tracked/index | 1,571 | 29.86 | Includes 19 modified files and 558 `node_modules/` files, 12.35 MiB. |
| Untracked, not ignored | 5,153 | 2,683.29 | `data/`: 4,995; `docs/`: 16; `scripts/`: 77; `src/`: 63; plus `ABOUT.md` and `run_server.py`. |
| Ignored, untracked | 23,826 | 8,234.53 | `data/`: 19,485; `.venv/`: 1,839; `scripts/`: 2,476; `src/`: 16; `.pytest_cache/`: 5; `.session/`: 2; `.DS_Store`, `assets/.DS_Store` and `node_modules/.DS_Store`: one each. |

**Complete tracked change list:** `.gitignore`, `config/default-settings.yaml`, `data/schemas/divergence-estimates.schema.json`, `data/schemas/hypothesis.schema.json`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `index.html`, `src/__tests__/force-controls.test.js`, `src/__tests__/topology-graph-initialization.test.js`, `src/graph/TreeDisplayProjection.js`, `src/graph/TreeDisplayProjection.test.js`, `src/graph/TreeVisibilityState.js`, `src/interaction/TreeManipulation.js`, `src/interaction/TreeManipulation.test.js`, `src/settings/VisualizationSettings.js`, `src/settings/VisualizationSettings.test.js`, `src/ui/SettingsUI.js`, `src/visualization/forceDirectedVisualization.js`, and `src/visualization/forceDirectedVisualization.test.js`. All are unstaged modifications; no staged changes, deletions, renames or other tracked status entries were observed.

The complete untracked and ignored populations are summarized by directory and count in this section and section 3, rather than printing tens of thousands of filenames. To enumerate every path at the then-current state, use the read-only, NUL-delimited `git ls-files` commands in section 10; they reflect any changes made after this inventory, including this report. Normal collapsed `git status --short --untracked-files=normal --ignored=matching` also shows individual untracked script and module files alongside collapsed directories.

**Untracked directory inventory:** `data/col-base-phylopic-independent-source-audit-v1/`, `data/col-base-phylopic-matching-audit-v1/`, `data/col-base-phylopic-rank-audit-v1/`, `data/col-base-phylopic-rights-completion-v1/`, `data/col-base-phylopic-v1/`, `data/col-base-taxonomy-browser-v1/`, `data/full-tree/`, `data/idealized-cladovision/`, `data/image-rights/`, `data/initial_lists/` (except ignored raw inputs), `data/providers/`, `data/source-snapshots/`, `data/taxonomy-pilots/`, `data/taxonomy-prototypes/`, `data/taxonomy-registry-tetrapod-multi-source-v1/`, `data/working-314/`, additional files under `data/schemas/` and `data/test-fixtures/`; `docs/IDEALIZED_CLADOVISION.md`, `docs/architecture/`, `docs/discovery/`; new scripts and tests in `scripts/` and `scripts/pipeline/`; new modules and tests in `src/__tests__/`, `src/annotation/`, `src/data/`, `src/navigation/`, `src/physics/`, `src/scientific/`, `src/state/`, `src/taxonomy/`, `src/tests/`, `src/ui/` and `src/visualization/`; and root `ABOUT.md` and `run_server.py`. Several listed parent directories also contain tracked or ignored files: status applies to the enumerated untracked population, not everything under each parent.

**Ignored inventory:** `data/initial_lists/raw_source/` holds 19,475 files, approximately 8,192 MiB, including CoL extended (19,449, 5,076 MiB), CoL Base (14, 3,026 MiB), MDD (8, 76 MiB), two AviList workbooks, a reptile workbook and a `.DS_Store`. `data/time_tree_raw_data/` has four files, 2.57 MiB. Also ignored are `.venv/`, `.pytest_cache/`, `.session/`, `scripts/.ott_cache/`, `scripts/.ott_lineage_cache/`, `scripts/.phylopic_cache/`, Python bytecode under `scripts/` and `scripts/pipeline/`, logs, `.DS_Store` files and backup files under `data/schemas/`, `scripts/`, `src/data/` and `src/visualization/`. These are not evidence that every cache or backup is disposable.

The modified `.gitignore` newly adds `data/initial_lists/raw_source/` and `node_modules`; the existing TimeTree rule describes its raw downloads as license-restricted and not for redistribution. `git check-ignore -v` attributes the relevant rules to `.gitignore`; `.git/info/exclude` contains only comments, and `core.excludesFile` was not set by the inspected Git configuration. Tracked `node_modules/` remains tracked despite the new rule.

**HEAD versus working tree:** `index.html` has 2,459 additions and 37 deletions relative to HEAD; `src/visualization/forceDirectedVisualization.js` has 1,531 additions and 149 deletions. The modified files listed above are present in HEAD but differ locally. Current builders, most added runtime modules, current packages and the two earlier discovery reports are absent from HEAD. HEAD retains older code, legacy data, documentation, test pages, fonts, silhouettes and tracked dependencies. Existence in HEAD is not proof that the older application runs: no clean checkout or execution was attempted.

## 3. Contents classified by purpose

| Category and paths | Status, purpose, preservation assessment |
| --- | --- |
| Application | `index.html`, `src/graph/`, `src/settings/`, `src/ui/`, and renderer files mix tracked, modified and untracked paths; `src/navigation/`, `src/scientific/`, `src/state/` and much of `src/data/` are untracked. Preserve the coherent working implementation for development and, subject to release review, its runtime subset. |
| Configuration and dependencies | `package.json` and `package-lock.json` are tracked; `config/default-settings.yaml` is modified. `node_modules/` is largely tracked, while `.venv/` is ignored. The HTML loads D3 from a CDN, not the local npm package. No Python dependency manifest was identified in the prior review. Preserve dependency declarations and lockfile; whether to retain tracked installed dependencies in Git is a separate decision. |
| Current runtime data | Untracked `data/col-base-taxonomy-browser-v1/` (1,136 files, 70.15 MiB), `data/col-base-phylopic-v1/` (2,569, 27.98 MiB), `data/working-314/` (646, 66.19 MiB), `data/full-tree/` (13, 257.99 MiB) and `data/image-rights/` support current views. Preserve their exact bytes and provenance; deployment requires rights and scope decisions. Directory totals include non-runtime evidence. |
| Build outputs and intermediates | Untracked `data/providers/` (39, 1,689.65 MiB), `data/taxonomy-registry-tetrapod-multi-source-v1/` (25, 113.80 MiB), `data/taxonomy-prototypes/` (13, 95.02 MiB), `data/taxonomy-pilots/` (10, 12.61 MiB) and `data/idealized-cladovision/` (22, 0.38 MiB) contain prepared, generated or experimental data. Builders exist, but identity, inputs, publication and rights gaps prevent calling all outputs reproducible; preserve rather than regenerate by assumption. |
| Raw sources | Ignored `data/initial_lists/raw_source/` contains CoL Base and extended tables, MDD CSVs, AviList and reptile spreadsheets. Ignored `data/time_tree_raw_data/` holds Tetrapods and Gymnosperms Newick and tip metrics. Untracked `data/source-snapshots/` contains seven manifest files with source paths, hashes and rights statements, not replacement source bytes. Retain controlled copies where permitted. |
| Audits and research | Untracked `data/col-base-phylopic-*-audit-v1/`, `data/col-base-phylopic-rights-completion-v1/`, `data/initial_lists/` review materials, `docs/discovery/` and `docs/architecture/` preserve matching, rights, correspondence and architectural evidence. Tracked root reports such as `PHYLOPIC_DISCOVERY_RESULTS.md` and `TETRAPODS_STATUS.md` are historical. Preserve with provenance and qualifications; they are not automatically runtime assets. |
| Cached external responses and pages | Untracked `data/col-base-phylopic-rights-completion-v1/responses/`, `data/col-base-phylopic-matching-audit-v1/live-cache/`, rank-audit responses, and `data/col-base-phylopic-v1/source-snapshot/`; tracked `scripts/phylopic_catalog.html` and `scripts/phylopic_cache.json`; ignored `scripts/.phylopic_cache/`, `.ott_cache/` and `.ott_lineage_cache/`. Some retain third-party HTML/API evidence and potentially contributor information. Preserve evidence under appropriate access and rights controls, not by default on a website. |
| Local-only / session | `.session/` contains two ignored resolver summaries; ignored `.venv/`, caches, logs, bytecode, `.DS_Store` and backups are environment-specific. `scripts/build_working_200.py` and Working metadata refer to a separate private session-state path outside the repository. No claim is made that every such item is necessary or safe to publish; inspect before preservation or disclosure. |
| Assets | Tracked `assets/fonts/` (14 fonts), `assets/images/washington_instruments.png`, `assets/silhouettes/`, `scripts/phylopic_candidates/` and older `data/tetrapods/` assets; untracked current PhyloPic images. See section 6 for conflicting and incomplete rights evidence. |
| Documentation / legacy | Tracked `docs/PROJECT_SPEC.md`, `docs/DATA_POLICY.md`, root reports, older datasets and test HTML; modified `docs/ARCHITECTURE.md` and `docs/ROADMAP.md`; untracked current architecture and discovery documents. Preserve historical reports with their context, not as necessarily current specifications. |

## 4. Clean-clone and reproducibility gap

**Confirmed by status and code inspection:**

1. A clean clone receives HEAD's tracked source, old data, package declarations, lockfile, assets and tracked installed packages, but not the local 19 modifications or current untracked builders, browser packages, registry, Working 314 and full-tree data. It also lacks ignored CoL, specialist and TimeTree source files. It cannot reconstruct this working application from HEAD alone. The older application was not run and its functionality is not certified here.
2. `scripts/build_multi_source_tetrapod_registry.py` consumes retained source inputs and manifests and writes a sibling staging package; `scripts/validate_multi_source_tetrapod_registry.py` has a separate `--publish` step. Current output is `data/taxonomy-registry-tetrapod-multi-source-v1/`, with `manifest.json`, `audit.json` and a retained `validation-report.json`. The prior review found the retained report stale and the current publication/rewrite sequence not fully documented. Those scripts, inputs and package are not in HEAD.
3. `scripts/build_working_200.py` requires a new output directory outside the repository and writes consolidated `taxon-details.json` and `classification-assertions.json`. The current `data/working-314/` instead has split `taxon-details/`, `classifications/` and `taxon-index.json`. The prior review found no producer for this publication transformation; downstream scripts consume the split layout. Its optional previous-package comparison also references a private session directory. Do not equate builder existence with a reproducible published package.
4. `scripts/build_col_base_browser_package.py` derives the browser from the registry; `scripts/build_col_phylopic_package.py` uses retained image and source material. `scripts/build_source_snapshot_manifests.py` describes source hashes and metadata. The ignored inputs, separately published intermediate state and recorded external acquisition/rights still matter.
5. **Known context, not reinvestigated:** `scripts/source_record_locator.py` and `scripts/pipeline/ingest_catalogue_of_life_base.py` are implicated in the CoL Base quote-aware TSV parser defect; its raw input is `data/initial_lists/raw_source/catalogueoflife_small/NameUsage.tsv`. The prior review documents 559 omitted tetrapod rows and downstream impact in `docs/discovery/independent-review.md`, section 5. Rebuilding with existing code is not a correction; changing parsing may affect identifiers.
6. Full-tree UUID identity state is retained under `data/full-tree/registry/` and `identities.json`, with `build-manifest.json` and `source-snapshot.json`. Reinitializing identifiers or silently replacing source bytes would not preserve the same identities.

**Inference:** a future controlled rebuild may be possible only after a separately approved input, dependency, transformation and publication plan. No builder was run here, so neither repeatability nor byte-identical reconstruction is claimed.

## 5. Deployment and release boundary

**Confirmed local serving behavior, not a tested deployment:** `run_server.py` changes to the repository root and binds `SimpleHTTPRequestHandler` to loopback. Under ordinary Python handler semantics, readable root files can be requested by path regardless of Git status, including ignored and dot-prefixed paths; filesystem permissions and server behavior determine actual access. No server was started. A Git-based hosting system may instead publish only a selected committed tree and may have its own exclusions; its actual configuration and resulting public exposure were not verified.

If the **local root** were exposed without an explicit allowlist, potentially accessible material would include:

- Raw provider files and large intermediates: ignored `data/initial_lists/raw_source/`, ignored `data/time_tree_raw_data/`, untracked `data/providers/`, registry and `data/full-tree/`.
- Research and historical material: `docs/discovery/`, root reports, `scripts/`, audit ledgers and cached responses, including full external pages and contributor metadata in the rights audit. A Git-based root deployment would expose whichever of these had been committed and included; the tracked `scripts/phylopic_catalog.html` is already a concrete example in HEAD.
- Internal/local material: `.git/`, `.session/`, `.venv/`, caches, backups, logs, developer tests and `node_modules/`, if the server and permissions permit. `.git/` and session/environment content are not necessarily part of a Git-based deployment. No specific secret is asserted.
- Assets and data whose redistribution has not been established, including TimeTree-derived packages, source snapshots, third-party imagery and unused fonts. Presence on disk or in a runtime package is not permission to publish.

**Proposed boundary, not an implemented allowlist:**

| Destination | Candidates / qualification |
| --- | --- |
| Public application package | `index.html`, the actual imported `src/` modules, runtime `config/`, required `data/col-base-taxonomy-browser-v1/`, runtime portions of `data/col-base-phylopic-v1/`, `data/image-rights/withdrawals.json`, required Working/full-tree files, and used fonts/images, **only after dependency, rights, withdrawal, provenance and content review**. Exact transitive files and subpath behavior remain to be verified. |
| Repository or controlled evidence archive, not site by default | Builders, tests, schemas, provider intermediates, manifests, review decisions, audit ledgers, research reports and historical documentation; retain source and attribution with appropriate access controls. Some may themselves be unsuitable for a public Git repository. |
| Human decision / restricted storage | Raw provider/TimeTree inputs, HTML and API caches, session material, personal or contributor details, unreviewed media, large derived packages and uncertain licenses. Separate privacy, source terms, security and redistribution review from technical deployability. |

The active page requests D3 from `d3js.org`; the prior review found the Working 314 image path hotlinks PhyloPic and does not consult the withdrawal registry. Offline operation and safe image withdrawal therefore cannot be assumed. No browser, hosting configuration or live endpoint was tested.

## 6. Third-party asset and font licensing

- **Fonts:** all 14 files in `assets/fonts/` are tracked: `NewGardinerSMP.ttf`, `AbjadDemoPersonalUse-RpM6A.otf`, `13_Misa.TTF`, `BloxBrk-M7Ke.ttf`, `KingsCross.ttf`, `StilettoSilver-RpYA.ttf`, `AnglicanText.ttf`, `Angloysgarth-XMEj.ttf`, `Jost-Medium.ttf`, `Futura Black.ttf`, `NotoSansEgyptianHieroglyphs-Regular.ttf`, `AngloysgarthBold-geBP.ttf`, `RoxyvpRegular-3zxW6.otf` and `JuiceAvocado-8M50n.ttf`. `index.html` references Jost. No font-specific license or acquisition record was found in the inspected repository paths; the prior review identified the other 13 as unused. One filename says “PersonalUse”, but a filename is not a verified license. Confirm each actual source, rights and obligations before distributing; do not assume permissions or lack thereof.
- **Legacy silhouettes:** `assets/silhouettes/LICENSING.md` asserts all are CC0 and project-created, but `assets/silhouettes/PRODUCTION_MANIFEST.json` records PhyloPic sources and includes a CC-BY entry. These statements cannot be treated as a uniform verified license for all files. Preserve both records and review the actual asset-by-asset provenance and required attribution.
- **Current PhyloPic:** `data/col-base-phylopic-v1/manifest.json`, `rights-audit.json`, association records, source snapshots and `data/image-rights/withdrawals.json` retain image-specific evidence; recorded licenses are not all identical. NonCommercial or ShareAlike alone is not a reason to discard an asset. The prior review found that `data/col-base-phylopic-rights-completion-v1/REPORT.md` misinterpreted uploader evidence as creator evidence for the audited records; its conclusion is qualified, not a rights clearance. Preserve the historical report unchanged.
- **Other media:** `assets/images/washington_instruments.png` is referenced by the page; its source and redistribution permission were not established by this inspection. Legacy images in `data/tetrapods/` and `scripts/phylopic_candidates/` require individual provenance review.
- **Code/dependencies:** `package.json` declares the project MIT, but no root `LICENSE` file was found. Tracked dependencies include their own license files, e.g. `node_modules/d3/LICENSE`; the page uses a remote D3 script. A package declaration alone is not an asset license. No web lookup or legal determination was made.
- **Source data:** the MDD snapshot manifest marks redistribution `review_required`; `data/full-tree/source-snapshot.json` marks TimeTree public redistribution unverified. Derived data are not automatically cleared merely because raw inputs are omitted.

## 7. Preservation risks

1. Ignored raw CoL Base/extended and specialist files, and TimeTree inputs, are not protected by a clean clone. Source snapshot manifests and their SHA-256 values help identify bytes but cannot restore them. CoL Base `NameUsage.tsv` alone is recorded as 2,265,116,964 bytes; source terms must determine permitted retention and access.
2. Preserve full-tree registry and identity files, source hashes and manifests; taxonomy identifiers also depend on source and row interpretation. Parser correction or regeneration can change identities and break references.
3. Preserve registry `manifest.json`, `audit.json`, component streams and the stale-but-historical `validation-report.json`; retain the browser, image and Working packages as observed outputs, including their provenance and review status.
4. Preserve `data/working-314/node-correspondence-evidence.json`, `taxonomy-phylogeny-mappings.json`, `data/full-tree/working-314-reconciliation/`, provider/source manifests, review ledgers and checksums. Candidate evidence is not an accepted decision.
5. Preserve `data/image-rights/withdrawals.json`, rights records, source snapshot pages, image UUIDs and license/attribution evidence together. A record's presence on disk is not current eligibility; neither missing metadata nor a historical completion report grants permission.
6. Preserve both discovery reports and matching, rank, independent-source and rights audit reports. The Phase 2 review qualifies historical creator claims and specialist-source independence; do not erase or silently rewrite the earlier evidence.
7. Private session references, local caches and manually transformed Working output may not be reconstructible elsewhere. Assess their contents and rights before archiving; do not publish personal information by default.

## 8. Recommended safe preservation strategy

**Recommendations only; none performed:** first obtain human authorization for a controlled, access-restricted, integrity-checked backup of the current working tree, ignored inputs and relevant external session artifacts, subject to source terms and privacy review. Record exact file hashes, status and provenance without rebuilding, replacing identifiers or modifying the only copy. Verify backup completeness independently. Then inventory rights and sensitivity per source and asset, choose approved storage for large/restricted objects, and explicitly separate archival access, Git publication and website deployment. Treat the parser/identity migration, corrected audit conclusions, runtime withdrawal behavior and reproducibility work as separately scoped future tasks.

**Human decisions needed:** which repository is public; where restricted bytes and large packages may be retained; whether third-party pages and contributor metadata may be published; which assets and derived datasets can be distributed; whether existing tracked dependencies and legacy files remain in Git; what exact runtime paths are needed; and which historical reports are public. No deletion, regeneration, force-addition or public release is recommended merely to reduce size.

## 9. Proposed logical commit boundaries

After preservation and rights review, and only with separate approval:

1. Documentation and inventory, including both discovery reports and their explicit qualifications.
2. Application source, configuration, schemas and focused tests as a coherent unit, without claiming the incomplete data pipeline is reproducible.
3. Builders, validators, input contracts and provenance manifests, clearly documenting required restricted inputs and publication gaps.
4. Reviewable, redistributable registry and runtime data packages with identities and checksums, using an approved large-artifact mechanism if appropriate; do not split dependent data from provenance or assert clearance.
5. Audits, research evidence and review ledgers, with access and privacy decisions and historical qualifications retained.
6. A separately reviewed deployment boundary, licensing and dependency changes, if authorized. Restricted raw data, private session state and unapproved assets must not be included by default.

These are logical options, not completed commits or an instruction to commit all files. Dependencies may require adjusting their order.

## 10. Inspection commands and limitations

Read-only commands used included:

```sh
git --no-pager branch --show-current
git --no-pager log -1 --format='%H%n%cs%n%s'
GIT_OPTIONAL_LOCKS=0 git --no-pager status --short --untracked-files=normal --ignored=matching
git --no-pager diff --stat
git --no-pager diff --numstat -- index.html src/visualization/forceDirectedVisualization.js config/default-settings.yaml
git --no-pager diff -- .gitignore
git --no-pager diff --cached --name-status
git --no-pager ls-files --deleted
git --no-pager ls-tree --name-only HEAD
git --no-pager check-ignore -v data/time_tree_raw_data/ data/initial_lists/raw_source/ .session/ scripts/.phylopic_cache/ node_modules/.DS_Store
git --no-pager config --get core.excludesFile
git ls-files -z --cached
git ls-files -z --others --exclude-standard
git ls-files -z --others --ignored --exclude-standard
```

An inline `python3 -B` read-only inventory grouped the three NUL-delimited `git ls-files` populations and summed `os.lstat().st_size`; it did not import project code. Local `find`, `ls`, `rg`, and file reads inspected filenames, manifests, policies, entry points and prior findings. Some listings were intentionally bounded; full path enumeration uses the commands above. Sizes are logical bytes, not disk usage; symlink targets and out-of-repository files are not included. No sensitive contents were reproduced.

No build, validator, test, migration, server, deployment, network operation or clean-clone execution was performed for this inventory. Existing-file contents were not changed. The sole created file is this report; no staging or commits were performed. Historical review claims cited above were not independently rerun during this task.

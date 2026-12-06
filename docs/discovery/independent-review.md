# CladoVision Phase 2: independent architecture and evidence review

**Reviewed document:** `docs/discovery/architecture-and-documentation-discovery.md` (Phase 1, revision 1; SHA-256 `bd2a9532…5bc00113`, unchanged by this review)

**Review revision:** 1

**Evidence baseline:** the local working tree on top of commit `eef02ec`, including modified, untracked and ignored files.

**Scope:** independent verification only. No production code, dataset, schema, identifier, audit artifact or the Phase 1 report was changed. The only file created is this review.

## 1. Executive assessment

Phase 1 is a careful and mostly accurate reconstruction. Of 59 significant claims reviewed, 41 are confirmed, 9 are confirmed with qualification, 4 are partially supported, 4 are contradicted and 1 is unsupported as written. Its two headline audit criticisms (creator identity and specialist independence) are correct and, on independent inspection, understated.

Phase 1 nevertheless has gaps that would mislead documentation if carried forward:

1. **The current architecture does not exist in version control.** Every current builder, every current runtime package, most runtime modules, `ABOUT.md` and all of `docs/architecture/` are untracked. A clean clone yields an older application. Phase 1 mentions untracked files in one header line but never states this consequence.
2. **The CoL taxonomy is silently incomplete because of a parsing defect, not a source boundary.** The builders read an unquoted ColDP TSV with a quote-aware CSV reader. 559 physically present tetrapod rows (143 accepted) are absent from the registry, and all 348 "detached" browser components are artifacts of that omission. Phase 1 describes these as honest source boundaries.
3. **The Working 314 view hotlinks every silhouette from `images.phylopic.org` and never consults the withdrawal registry.** Phase 1 lists the D3 CDN as the only external runtime dependency and says only that equivalent suppression "was not established".
4. **The reproduction sequence contains commands that fail as written** (registry builder default output, omitted validate-and-publish step, Biopython absent from the named interpreter) and omits an untraced manual transformation of the Working 314 package.
5. **The specialist audit's independence claim is contradicted by retained evidence** for reptiles: the retained CoL release metadata names The Reptile Database as CoL's own source for all 36 audited reptile targets.

One Phase 1 concern is resolved favourably: the current registry package **passes** the existing validator when run against a temporary copy. Only the retained validation report is stale.

## 2. Review methodology and scope

### 2.1 Method

- Read builders, validators, loaders and the inline application code directly; followed imports, default paths and call sites instead of Phase 1's citations.
- Recounted retained artifacts from their bytes: gzip JSONL streams, ledgers, manifests, cached responses and the raw CoL `NameUsage.tsv`.
- Compared file modification times where manifests carry fixed timestamps.
- Ran bounded existing tests and one validator against a temporary copy (section 2.3).

Evidence labels used below: **observed** (read or computed directly here), **tested** (command run here), **interpretation** (reasoning from code not exercised in a browser), **not verified** (stated explicitly).

### 2.2 Review outcome vocabulary

`confirmed`, `confirmed_with_qualification`, `partially_supported`, `unsupported`, `contradicted`, `not_independently_verified`.

### 2.3 Commands run

| Command | Scope and side effects | Result |
| --- | --- | --- |
| `node --test` on the nine Phase 1 test files | Fixture and mock tests; no repository writes | 110 passed |
| `node --test` on `src/scientific/ResolvedScientificInputs.test.js`, `src/ui/TaxonDetailSidebar.test.js`, `src/data/treeViewContract.test.js`, `src/data/nodeCorrespondences.test.js`, `src/data/workingDivergenceEstimates.test.js`, `src/data/terminalClassifications.test.js`, `src/ui/ViewSelectorController.test.js` | Additional scientific-rule tests; no repository writes | 92 passed |
| `pytest` on the four Phase 1 Python test files, with `-p no:cacheprovider` and `PYTHONDONTWRITEBYTECODE=1` | Includes a pinned full-tree build into pytest's temporary directory | 49 passed |
| `scripts/validate_multi_source_tetrapod_registry.py` against `/tmp/cladovision-review-registry-copy` | Writes `validation-report.json` into the copy and a temporary SQLite file only; reads raw sources read-only | Valid; 186 seconds |
| Read-only Python and shell inspections | Hash checks, row counts, ledger decompositions, one full pass over the raw CoL `NameUsage.tsv` | See findings |

### 2.4 Deliberately not run

- No registry, browser-package, image-package, full-tree or Working 314 build.
- No network request of any kind; no provider, PhyloPic, GBIF or Open Tree call.
- The registry validator was **not** run in place, and never with `--publish`.
- No broad `npm test`, no full pytest suite, no audit script.
- No live browser, no local server, no Mermaid rendering.

### 2.5 Limits

Browser behaviour, network policy, deployment under a repository subpath, real memory and transfer cost, and accessibility are not verified. Findings about runtime behaviour marked **interpretation** rest on code reading. Scientific correctness of provider data was not assessed.

A note on the task brief: it names `scripts/audit_col_phylopic_independent_sources.py`. That file does not exist. The implemented script is `scripts/audit_phylopic_independent_sources.py`, which is what was reviewed.

## 3. Claim-by-claim findings against Phase 1

Paths are repository-relative. "P1 §" is the Phase 1 section.

| # | P1 § | Phase 1 claim | Outcome | Independent evidence |
| --- | --- | --- | --- | --- |
| C01 | 1 | Static ES-module application; not one linear pipeline | `confirmed` | `index.html`, separate builders with separate defaults |
| C02 | 1, 3.3 | Only the CoL Base registry component feeds the taxonomy browser package | `confirmed` | `scripts/build_col_base_browser_package.py`: `DEFAULT_SOURCE`, `build()` reads three `col_base` streams |
| C03 | 1 | Default view is CoL Base taxonomy; Working 314 is the only supported phylogeny | `confirmed_with_qualification` | Holds only because `SettingsUI.initialize({ preserveDataset })` overrides two other "defaults" (finding R-14) |
| C04 | 1, 6.1 | The browser displays Working 314; the full tree "supports annotations and identity" | `partially_supported` | `full-tree/nodes.json` and `edges.json` are fetched but never read (R-09) |
| C05 | 1 | Taxonomy packaging does not require images | `confirmed` | Browser builder has no image input |
| C06 | 1, 3.5 | Audits are not production inputs | `confirmed` | Audit directories are referenced only by the four `scripts/audit_*` scripts |
| C07 | 1, 3.3 | 142,908 placements in 349 components, "including detached package-boundary components" | `partially_supported` | Counts confirmed; 348 components are parser artifacts, not source boundaries (R-02) |
| C08 | header | Baseline is the working tree "including" untracked files | `confirmed_with_qualification` | Materially understated (R-01) |
| C09 | 3.1 | The registry reads raw inputs and manifests directly, not prepared provider JSON | `confirmed` | `SOURCE_DEFINITIONS` in `scripts/build_multi_source_tetrapod_registry.py` |
| C10 | 3.2 | Boundary recovery matters for Aves `V2` and "is not generic repair" | `confirmed_with_qualification` | True, but the unrepaired remainder is 559 tetrapod rows (R-02) |
| C11 | 3.2 | Non-CoL placements are `provider_path_only` with null parents | `confirmed` | Recount: 73,520 MDD, 33,698 AviList, 12,687 Reptile, all null parent |
| C12 | 3.2 | Candidate matching emits provisional or unresolved records and merges nothing | `confirmed` | 48,489 candidates all `provisional`; 10,974 synonym candidates (2 `unresolved`); no dangling references |
| C13 | 3.2 | Manifest counts and hashes match the current streams | `confirmed` | All 22 components: row count, size and SHA-256 match `manifest.json` and `audit.json` |
| C14 | 3.2 | No production curated classification exists | `confirmed` | `audit.json` limitations; no curated release artifact found |
| C15 | 3.3 | Browser package figures (349, 272, 512, name index size) | `confirmed` | Counted on disk |
| C16 | 3.3 | Browser manifest has sizes but no per-shard hashes or package identity | `confirmed` | `data/col-base-taxonomy-browser-v1/manifest.json` keys |
| C17 | 3.4 | Full-tree identities are random persisted UUIDs; `--build` includes the tree build | `confirmed` | `uuid.uuid4()` in `scripts/pipeline/uuid_registry.py`; six artifact hashes and the source hash match `build-manifest.json` |
| C18 | 3.4 | `build_working_200.py` "produces" the Working classifications, details and image records | `partially_supported` | The published layout is not what the builder writes (R-07) |
| C19 | 3.4 | Working validation figures and local-working status | `confirmed` | Generator hash and all 11 input hashes in `metadata.json` match current files |
| C20 | 3.4 | 607 groups, 584 exact sampled correspondences on 152 nodes, all candidates | `confirmed` | 584 records on 152 nodes, all `candidate`; `review_decisions` is empty; 23 non-exact findings |
| C21 | 3.4 | Divergence builder uses the retained inventory and keeps estimate kinds distinct | `confirmed` | Adds scale Phase 1 omitted: 7 dated nodes, 219 records, of 2,062 internal nodes |
| C22 | 3.4 | Reconciliation pins input hashes | `confirmed` | All eight `AUDITED_CHECKSUMS` currently match |
| C23 | 3.5 | `verified_direct` is an operational name-based category; coverage figures | `confirmed` | 1,262 associations and 1,262 SVGs on disk; outcome counts recomputed |
| C24 | 3.5 | Audit populations: 163, 84, 185 queries, 61 collisions | `confirmed` | Recounted from ledgers and caches |
| C25 | 4 | Taxonomy IDs are hash-derived and UUIDv4-shaped; phylogeny IDs are random | `confirmed` | `deterministic_uuid()` in `scripts/source_record_locator.py`; `typed_id()` in `scripts/build_source_snapshot_manifests.py` |
| C26 | 4 Table 3 | Exact navigation requires a unique accepted correspondence "with scoped endpoints" | `confirmed_with_qualification` | Scope can be supplied by the caller's context rather than the record (R-18); no accepted record exists |
| C27 | 4, 6.2 | `ResolvedScientificInputs` keeps resolution states distinct | `confirmed_with_qualification` | Absent, unknown and `candidate` mapping statuses default to `accepted` (R-11) |
| C28 | 4 Table 3 | CoL inclusion is independent of images; Working 314 selection is not | `confirmed` | `build_working_200.py` requires exact TimeTree and PhyloPic matches |
| C29 | 4 Table 3 | "Honest coverage/boundaries: CoL forest components and `parentKind`" | `contradicted` | `unresolved_external_parent` labels parents that are present in the retained source (R-02) |
| C30 | 4 Table 3 | Production records and the rights modal keep creator and uploader separate | `confirmed` | `image_record()`; `imageRightsMarkup()`; credit line falls back to "Creator not supplied" |
| C31 | 5 Table 4 | CoL Base manifest "reports 5,444,695 NameUsage rows" | `contradicted` | The file has 5,466,019 physical data rows, each with exactly 74 fields (R-02) |
| C32 | 5 Table 4 | Release, coverage and rights statuses of MDD, AviList, Reptile, ASW, NCBI | `confirmed` | Snapshot manifests; statuses are hand-authored constants in the manifest script |
| C33 | 5 | Separate retention is not independent evidence; candidate-level lineage is needed | `confirmed` | Extended: the lineage is retained and decisive for reptiles (R-04) |
| C34 | 5 | GBIF and Open Tree are audit-only | `confirmed` | No runtime or production-builder reference |
| C35 | 5 | Wikipedia enrichment is planned, not implemented | `confirmed` | Only schema and validator fixtures reference it |
| C36 | 6.1 | Loading-trigger table for taxonomy mode | `confirmed_with_qualification` | Representative images load at open (default count 3); search truncation (R-13) |
| C37 | 6.1 | Working initialization eagerly fetches full-tree context | `confirmed` | `Promise.all` at `index.html` lines 3286–3298; about 130 MB of JSON |
| C38 | 6.3 | View state is in memory only | `confirmed` | `src/state/ViewRuntimeStateStore.js` has no storage access |
| C39 | 6.3 | Landing order; the phylogeny-to-taxonomy call passes no correspondence set | `confirmed` | `index.html` lines 2950–2956 and 3702–3722 |
| C40 | 6.4 | Bounded retry; `SvgAssetCache.withdraw()` unused; withdrawal promise cached; contact pending | `confirmed` | No runtime call site for `withdraw()`; no `contactUrl` passed at either `imageRightsModal.open` call |
| C41 | 6.4 | Working image path: "equivalent live registry suppression was not established" | `confirmed_with_qualification` | Stronger: no suppression exists there at all (R-05) |
| C42 | 7.1 | D3 CDN is the reason the application is not fully offline | `partially_supported` | Omits remote PhyloPic image loading for every Working terminal (R-05) |
| C43 | 6.5 | Stale-request guards suppress stale updates | `confirmed_with_qualification` | True for taxonomy; the Working path has a gap (R-09) |
| C44 | 7.1 | Observed Node and Python versions; Working projection needs Biopython | `confirmed` | Node 22.23.4; `.venv` Python 3.13.7 |
| C45 | 7.2 | `.venv/bin/python scripts/build_multi_source_tetrapod_registry.py` as a build step | `contradicted` | Refuses an existing output; publication is a separate validator step (R-06) |
| C46 | 7.2 | `.venv/bin/python scripts/build_working_200.py --output …` | `contradicted` | `.venv` has no Biopython; the import fails (R-06) |
| C47 | 7.2 | The Working builder refuses in-repository output; no promotion step exists | `confirmed` | `main()` raises for outputs under `ROOT` |
| C48 | 7.2 | Rebuilding pinned inputs can break the reconciliation pins | `confirmed` | `AUDITED_CHECKSUMS` are literal byte hashes |
| C49 | 7.2 | npm `dev`, `validate-fixtures` and `main` targets are missing | `confirmed` | `server.js`, `tools/validate-fixtures.js`, `src/index.js` absent |
| C50 | 7.4 | The registry validator is not a harmless read-only command | `confirmed_with_qualification` | Correct in place; safe and quick on a copy (R-08) |
| C51 | 7.4 | 110 Node and 49 Python tests passed | `confirmed` | Rerun here with identical counts |
| C52 | 9 item 1 | Retained validation report is stale by one CoL record | `confirmed` | Timestamps and a fresh validation (R-08) |
| C53 | 9 item 2 | Rights audit treats an Uploaded credit as creator evidence | `confirmed` | All 29 pages; further weaknesses found (R-03) |
| C54 | 9 item 3 | `genuinelyIndependentCorroboration` is overinterpreted | `confirmed` | Decomposition and upstream evidence (R-04) |
| C55 | 9 item 4 | Disagreement denominator is 98, not the 80 prior GBIF disagreements | `confirmed` | Ledger recount: 98 flagged; 80 prior `conflicting_taxonomic_treatment` |
| C56 | 9 item 5 | Name resolution is not image verification; 61 collisions unresolved | `confirmed` | All 61 `requires_review_unresolved` |
| C57 | 9 item 6 | Runtime support is not redistribution approval | `confirmed` | `data/working-314/metadata.json`, `data/full-tree/source-snapshot.json` |
| C58 | 9 item 14 | Rights-completion summary hard-codes its contact flag | `confirmed` | Literal `False` at line 283 of the script |
| C59 | 3.1, 5 | Retained CoL diagnostics record source "malformed-row" and foreign-key defects | `unsupported` | Attribution to the source is not established; at least part is parser-induced (R-02) |

## 4. Priority investigations

### A. Creator identity and artwork attribution

**Phase 1 claim.** The rights-completion audit labels the uploader as creator; its 29 identified creators are not established.

**Finding: confirmed, and the audit is weaker than Phase 1 states.**

Direct evidence, from `data/col-base-phylopic-rights-completion-v1/responses/` and `rights-completion-ledger.json.gz`:

- All 29 image API records have `attribution: null`. The API's only person relation is `contributor`.
- All 29 artwork pages have the table rows License, Uploaded, Taxon and file rows. None has an attribution or creator row. The `rel="author"` anchor the audit captures sits inside the **Uploaded** row in all 29 pages.
- Each page contains six `rel="author"` anchors. The other five are site-level links and other contributors' profile links elsewhere on the page. `rel="author"` therefore does not mean "creator of this artwork" on these pages. The audit's `roleEvidence` string relies on exactly that reading.
- The audit's `creatorName` equals the API contributor title in all 31 rows (`creatorAndContributorNamesAgreeAtSource: true`). That is the same datum read twice, not agreement between two sources.
- The preceding audit had recorded these same records correctly: `creator.name: null`, `attributionWording: null`, uploader present, `missingFields` of `creatorName`, `creatorProfileUrl`, `attributionWording`, and `reviewStatus: rights_review_required`. The completion audit filled those fields with uploader data and emitted an empty review queue.
- Six artworks (seven ledger rows) carry the Public Domain Mark rather than CC0. A mark asserts a work is free of known copyright; it gives no reason to presume the uploader made the work.

Distinctions the evidence supports:

| Role | What retained evidence establishes |
| --- | --- |
| Original artist or creator | Not established for any of the 29 artworks |
| Uploader or contributor | Established for all 29 (API `contributor` relation; Uploaded row) |
| PhyloPic account or profile | The profile link belongs to the uploader account |
| Source credit text | The API `attribution` field is null for all 29 |
| License attribution requirement | None under CC0 or the mark; this does not identify a creator |
| Inferred by the audit | Creator name, creator profile URL, "complete attribution" |

Interpretation: on PhyloPic an uploader may also be the artist, so the inference could be right in individual cases. Nothing retained demonstrates it for any case.

**Production UI.** The production path preserves the distinction accurately. `image_record()` in `scripts/build_col_phylopic_package.py` sets `creator.name` from the API `attribution` only and stores the contributor separately as `uploader`. `imageRightsMarkup()` in `src/ui/ImageRightsModal.js` prints "Creator/artist" and "Uploader/contributor" on separate rows with "Not supplied by source" fallbacks. The compact credit in `src/ui/TaxonDetailSidebar.js` prints "Creator not supplied" rather than substituting the uploader. In `data/col-base-phylopic-v1/rights-audit.json`, every record under an attribution-requiring license has a creator string; the 121 records without one are all CC0 (84) or Public Domain Mark (37).

**Other weaknesses in the audit.** License destinations are checked for retrieval only. The API data is pinned to build 564 while the HTML is live. A license mismatch raises an exception instead of producing a review record.

**Recommendation.** Do not edit the historical audit. Commission a separate superseding audit that reports uploader and creator separately, returns the 31 rows to rights review, and treats "creator not supplied by source" as a valid outcome. Documentation must not cite "29 identified creators".

### B. Specialist-source independence

**Phase 1 claim.** The 188 `genuinelyIndependentCorroboration` records are algorithmic labels, not demonstrated independence.

**Finding: confirmed. For reptiles the label is contradicted by retained evidence.**

The rule, in `compare()`: `independent = provider["independentCuration"] and supports_col and matchState != "unresolved"`. `independentCuration` is a constant per provider.

Decomposition of the 188 (recomputed from `candidate-evidence-ledger.json.gz`):

| Provider | Flagged | Original name identical to CoL accepted name | Rank compatible | CoL parent lineage compatible |
| --- | ---: | ---: | ---: | ---: |
| MDD | 117 | 50 | 66 | 62 |
| AviList | 45 | 45 | 45 | 0 |
| Reptile Database | 26 | 26 | 0 (no rank field) | 0 |
| ASW | 0 | – | – | – |

Further direct observations:

- **CoL's own source for these records is retained and was not consulted.** Every CoL usage in the registry carries `sourceDatasetRecordId` (from `col:sourceID`). For the 247 audited targets the values are `1008` for all 36 reptiles and `2144` for all 125 mammals, 71 birds and 15 amphibians. The retained release metadata, `data/initial_lists/raw_source/catalogueoflife_small/metadata.yaml`, defines source `1008` as "The Reptile Database" and `2144` as "The Integrated Taxonomic Information System".
- The 26 reptile "independent corroborations" therefore compare CoL's Reptile Database sector with a Reptile Database checklist. That is one provider agreeing with itself. The audit's dependency statement checked whether the specialist depends on CoL, not whether CoL depends on the specialist.
- For mammals and birds, CoL's source is ITIS. Whether ITIS draws on MDD, AviList or their shared literature for these names is **not established** by retained evidence.
- 46 flagged MDD records have a CoL target at subspecies rank and MDD evidence at species rank. Support comes from sharing the species; the subspecies concept is not corroborated.
- 107 of the 123 resolved MDD names are labelled `documented_synonym` although an accepted species row exists for the same name. The label arises because the name also appears in the nominal-name table. The reported 115 `documented_synonym_to_col_accepted_name` relationships are mostly ordinary accepted-name matches.
- Two flagged records have an `ambiguous` match state. 53 flagged records belong to unresolved collision artworks.
- All 71 AviList and Reptile "corroborations" are cases where the queried name is the CoL accepted name. They show the name exists as accepted in the checklist, nothing more.

What the evidence supports:

| Notion | Supported? |
| --- | --- |
| Separate provider file retained | Yes, for MDD, AviList, Reptile Database |
| Accepted-name agreement | Yes, as counted |
| Rank agreement | 111 records |
| Parent-lineage agreement | 62 records, MDD only |
| Independent editorial curation | Asserted from provider descriptions; supporting pages are not retained in the audit |
| Independent of CoL for the audited records | **No** for Reptile Database; not established for MDD and AviList |
| Independent primary evidence | Not demonstrated for any record |

**Recommendation.** A superseding audit should replace the single flag with separate fields (name, rank, lineage, upstream relation), use the retained `sourceDatasetRecordId`, and report zero demonstrated independent corroborations until upstream relations are documented. The ITIS-to-specialist relation needs further source investigation.

### C. Registry validation and package consistency

**Phase 1 claim.** The validation report is stale by one CoL record.

**Finding: confirmed, with the cause and current validity now established.**

- `manifest.json` and `audit.json` describe the current package. All 22 components match on row count, size and SHA-256. Candidate and synonym-candidate streams have no dangling references.
- Modification times: `validation-report.json` on 2 December at 11:05; the four non-empty `col_base` streams on 3 December at 12:07; `manifest.json` and `audit.json` on 3 December at 12:15. The report predates the current CoL streams. It also predates `synonym-candidate-correspondences.jsonl.gz` (2 December, 11:14).
- The report records no component hashes, so it cannot be tied to any package bytes.
- The extra record is CoL `V2` (Aves, class). The 3 December state includes the boundary-row recovery in `iter_col_source_records()`.
- **Fresh validation passes.** Run against a copy, the validator reported `valid: true` with CoL 142,908 usages, placements and source records, 73,883 concepts and 142,908 verified source retrievals. Only `validation-report.json` differs between the copy and the original.

Additional inconsistencies Phase 1 did not report:

- **The current state was not produced by the documented route.** `build_registry()` writes to a sibling staging directory and `publish()` moves the directory into place. The `components/col_base` directory entry dates from 2 December while the files inside were rewritten on 3 December. The streams were overwritten in place. The procedure that did this is not retained.
- The candidate streams predate the CoL rewrite. This is harmless by design, because `V2` is excluded from the match index, but the package is a mixed-time build.
- The recovered `V2` row takes its `recordOrdinal` from a physical line number, while every other record uses a logical record number. The builder contains collision handling for this. The occurrence identifier of Aves is therefore drawn from a different numbering space (R-15).
- The manifest's provenance scope reads "complete retained CoL Base tetrapod". That is not correct (R-02).

**Can the validator be rerun safely?** Not in place: it overwrites `validation-report.json` in the package it is given. On a copy it is safe, needs the raw sources, and took about three minutes here (the retained report records about 23 minutes).

### D. Build and reproduction claims

**Finding: Phase 1's sequence is incomplete and in three places wrong.**

| Topic | Independent finding |
| --- | --- |
| Clean clone | Cannot reproduce anything current. The builders, `scripts/pipeline/`, `run_server.py`, `ABOUT.md`, `docs/architecture/`, and all of `data/col-base-*`, `data/working-314`, `data/full-tree`, `data/providers`, `data/source-snapshots`, `data/image-rights`, `data/initial_lists` are untracked. Raw TimeTree input is ignored. `index.html` differs from `HEAD` by about 2,460 added lines. |
| Registry build | `build_registry()` raises `FileExistsError` when the output exists, so the default command fails immediately. On success it leaves a staging directory. Publication requires `scripts/validate_multi_source_tetrapod_registry.py <staging> --publish <final>`. Phase 1 omits this step and warns instead against running the validator. |
| Interpreters | `.venv` (3.13.7) contains pytest only; `import Bio` fails. System Python 3.11.9 has Biopython 1.88 but cannot parse `scripts/audit_col_phylopic_matching.py`. No single interpreter here runs every script. |
| Dependency manifest | None for Python. |
| npm entry points | `dev`, `validate-fixtures` and `main` do not resolve. `test` resolves. |
| Persistent UUIDs | Confirmed required: `data/full-tree/registry/` and `identities.json` are random and untracked. Losing them makes existing identities unrecoverable. |
| Snapshot manifests | Identifiers are deterministic from literal keys. Release, coverage, record-count and licensing values are literals in `scripts/build_source_snapshot_manifests.py`, not computed. |
| Working 314 generation | Pins verified: generator hash and 11 input hashes match. One input is a tracked legacy file, `data/tetrapods/phylopic_inventory.json`. The builder hard-codes a private session-state directory for its previous-package comparison. |
| Working 314 publication | The builder writes `taxon-details.json`, `classification-assertions.json`, `checksums.json` and `report.md`. The published directory instead holds `taxon-details/` (314 files), `classifications/`, `taxon-index.json` and `README.md`, and lacks the builder's checksums. **No script produces the published layout.** |
| Downstream builders | Terminal classifications, correspondences and divergence estimates read the published layout, so they depend on that untraced step. |
| Reconciliation | All eight pinned hashes match today. Any regeneration of a pinned input with a new timestamp breaks the pin. |
| Browser package | `build()` writes into the output directory without clearing it. Stale shards from an earlier component set would survive. None are present now. |
| Image package | With the retained catalogue state (`nextUrl: null`) and SVGs on disk, `--build 564 --resume` performs no network request. A fresh acquisition depends on PhyloPic still serving build 564, which is **not verified**. The builder has no explicit certificate configuration, unlike the audit scripts. |
| Image determinism | `image_record()` stamps `retrievedAt` with the build time (R-10), so association buckets change on every build. |

### E. Rights and withdrawal implementation

| Stage | Protection that actually exists |
| --- | --- |
| 1. Build time | `load_withdrawals()` validates status and dates. A withdrawn direct match becomes outcome `withdrawn`. Its SVG is deleted at the **next build** because unreferenced files in `images/` are unlinked. Candidate image lists are not filtered; 246 candidate image records ship in the association buckets. |
| 2. Taxonomy direct lookup | `loadImageAssociation()` returns null for `requested` or `withdrawn` images. Tested. |
| 3. Representative lookup | `loadRepresentativeRecord()` filters withdrawn images, and each representative is then resolved through the gated direct lookup. Tested. |
| 4. Runtime caching | The registry is fetched once per page and the promise is cached, including a rejected promise. A failed registry fetch therefore blocks all taxonomy images for the session. That fails closed, which suits the policy, but it is unrecoverable without reload. |
| 5. SVG object URLs | `SvgAssetCache.withdraw()` exists and is tested but has no caller. Loaded object URLs persist for the page lifetime. |
| 6. Phylogeny images | **No protection.** `resolvePreferredImage()` and `imageUrl()` in `src/ui/preferredImage.js` never consult the registry. `index.html` contains no reference to withdrawals. |
| 7. Already loaded or downloaded | Nothing recalls them. A stored image preference in `localStorage` carries its own remote URL and is used even when the image is no longer in the detail record. |

Two further observations Phase 1 missed:

- **All Working 314 silhouettes are remote.** `imageUrl()` uses a local file only when the inventory item has `download_status === 'downloaded'`. The retained `data/working-314/phylopic_inventory.json` items have only `image_uuid` and `local_file`. The condition is never true, so all 314 default silhouettes resolve to `images.phylopic.org`, including the 53 with local copies. The default set spans CC0, the mark, BY, BY-SA, BY-NC and BY-NC-SA. (Interpretation from code and data; not browser-verified.)
- **Withdrawn artwork metadata persists** in the retained catalogue pages under `data/col-base-phylopic-v1/source-snapshot/`, in audit caches, and in Git history for tracked legacy images under `data/tetrapods/`.

Contact configuration: confirmed pending. Neither `imageRightsModal.open` call passes `contactUrl`, and the modal prints its "pending" fallback.

**Against the stewardship statement.** `PROJECT_IMAGE_STATEMENT` promises that withdrawal requests will be honoured in future distributions. The taxonomy path can honour that after a rebuild. The phylogeny path cannot, there is no published channel through which a creator can ask, and no operational procedure exists. These are implementation gaps. The policy should stand as written and the gaps should be documented as gaps.

### F. Scientific data model and cross-view semantics

| Distinction | Finding |
| --- | --- |
| Concepts and name usages | Preserved. CoL: 141,092 placements with a concept subject, 1,816 with a name-usage subject. All concepts are `provisional`. |
| Provider and derived classifications | Only provider classifications exist. Non-CoL components are not hierarchies. |
| Placements and phylogeny nodes | No record links them. Working mappings use `tax_working_*` identifiers; correspondence evidence is keyed by provider, rank and name with `source_concept_ids: null`. The registry's `pe:taxon` and placement identifiers appear in no mapping or correspondence record. |
| Exact and approximate navigation | No accepted record exists: 314 Working mappings are `unreviewed` with no relationship type; 584 correspondences are `candidate`. Every current landing is approximate, ambiguous or unavailable. |
| Sampled-set equality and circumscription | Preserved explicitly in `src/data/nodeCorrespondences.js` and in the dataset status. |
| Branch lengths, derived distances, age estimates | Preserved. `conditional_position` values carry `unverified_source_units` and "Not geological Ma". Working branch lengths pass through Biopython floats, unlike the full tree's lexical tokens. |
| Random and deterministic identifiers | Confirmed as Phase 1 describes. |

Statements in Phase 1 that overstate:

- **Review gating of temporal values.** `effectiveMappingStatus()` returns `accepted` when no mapping is supplied, when the status is unknown, and when it is `candidate`. The visualization's temporal calls pass no mapping. The declared `eligibleMappingStatuses` are therefore not an enforced review gate. `temporalEndpoint()` does reject a raw `candidate` status; `resolveNodeAgeLabel()` does not.
- **Scope of exact correspondences.** `hasValidNodeEndpoints()` takes view keys from the record or, failing that, from the caller's context. The taxonomy-to-phylogeny call site supplies the context from the current navigation. A record without its own scope would be treated as scoped to whatever view the user came from. No such record exists today.
- **Identity stability.** Taxonomy identifiers derive from builder version, snapshot identifier and row ordinal. They do not survive a new CoL release or a parser correction. Fixing R-02 would shift logical ordinals and so reassign identifiers.
- **Temporal coverage.** Phase 1 does not say how small it is: seven nodes carry retained estimates. The estimate records' own unit note refers to "TimeTree 5 database standardization".
- **Source completeness.** See R-02.

One Working-side claim was checked and holds: the nine species listed as unmatched in CoL are absent as exact accepted species rows in the raw file, not parser casualties.

### G. Browser architecture and runtime behaviour

| Topic | Finding |
| --- | --- |
| Initial taxonomy load | Confirmed, plus representative buckets, the withdrawal registry and SVGs when `descendantRepresentativeCount` is above zero (default 3). |
| Deferred search | Confirmed. The whole name index loads on first search and on any phylogeny-to-taxonomy landing. |
| Search truncation | `searchNames()` stops at 200 substring hits in alphabetical order. For six genus names used by Working terminals (`Hyla`, `Lama`, `Pan`, `Rana`, `Sula`, `Sus`) the exact entry falls outside the first 200, so search and landing cannot reach it. |
| Structural buckets, sampling | Confirmed. |
| View-state restoration | Confirmed; in memory only. |
| Request-generation guards | Taxonomy path guarded throughout. The Working path checks `isCurrent` once after the hypothesis loads, then awaits the heavy context and constructs the visualization without a further check. A stale Working load can render over a newer view. (Interpretation; not browser-verified.) |
| Working initialization | About 130 MB of JSON. `fullNodes` and `fullEdges` (about 98 MB) are stored and never read anywhere in `index.html` or `src/`. A failure of any one of the eleven fetches discards the whole context, which also disables Working images. |
| "Progressive" | Accurate for CoL structure and details only. It should not be applied to the name index (monolithic), the sampling index (whole component) or Working 314. |
| External dependencies | D3 from `d3js.org`, unpinned within v7 and without an integrity attribute, and `images.phylopic.org` for Working silhouettes. The installed `node_modules/d3` is unused by the page. This conflicts with the bundling rule in `AGENTS.md`. |
| Subpath deployment | All inspected paths are relative. Deployment itself is not verified. |
| Dataset default | Three values disagree: `'mammals'` in `VisualizationSettings`, `working-314` in `config/default-settings.yaml` (commented "loaded by default"), and `'col-base-taxonomy'` in `index.html`, which wins at startup. Importing a settings file switches datasets. |

Not confirmable without a browser: gzip decompression against real server headers, actual transfer and memory cost, the stale-render race, hotlink behaviour under cross-origin policy, accessibility of the modal and controls.

## 5. Important omissions in Phase 1

1. **Version control (R-01).** The reconstructed pipeline is uncommitted local state. This outranks every other reproducibility point.
2. **Parser-induced taxonomic incompleteness (R-02).** Described below in full.
3. **Remote image dependency and absent withdrawal gate in the phylogeny view (R-05).**
4. **An untraced Working 314 transformation (R-07)** between builder output and published layout.
5. **Registry publication is a validator option**, and the current registry state came from an in-place rewrite (R-08).
6. **No deployment boundary (R-12).** Serving the repository root publishes raw sources, catalogue snapshots, audit caches with full HTML pages, and prepared provider data alongside runtime assets. Nothing distinguishes deployable files from evidence. `assets/fonts/` holds 14 tracked fonts, 13 unused, with no license files; one filename marks itself as a personal-use demo. No repository `LICENSE` file exists although `package.json` declares MIT. `node_modules/` is tracked.
7. **Unused 98 MB runtime payload and an unguarded stale load (R-09).**
8. **Mislabelled retrieval time (R-10).** Association `retrievedAt` falls in the 19:00 UTC hour on 4 December for all 1,262 records, matching the package's `generatedAt` of 19:05 UTC. The catalogue was retrieved between 12:42 and 12:51 UTC. The rights modal displays the build time as "retrieved".
9. **Default-accept in temporal resolution (R-11).**
10. **Hidden coupling.** The taxonomy image package reads `data/working-314/taxon-details/` and `terminal-classifications.json` through `load_working_reuse()`. A taxonomy-side asset therefore depends on a dataset whose membership was chosen by image availability. Phase 1 draws the arrow but not the consequence.

### R-02 in detail: CoL rows dropped by quote-aware parsing

**Direct evidence.**

- `scripts/source_record_locator.py` (`iter_delimited_records`) and `scripts/pipeline/ingest_catalogue_of_life_base.py` read ColDP TSV with `csv.reader(delimiter="\t", quotechar='"')`.
- The raw `NameUsage.tsv` has 5,466,019 data lines. Split on tabs alone, **every line has exactly 74 fields**. The file is unquoted TSV.
- The snapshot manifest's 5,444,695 is a literal in `scripts/build_source_snapshot_manifests.py`. The difference is 21,324 lines.
- 143,462 physical lines have a tetrapod class. 559 of them are absent from the registry: 143 accepted, 407 synonyms, 9 ambiguous synonyms.
- All 348 `unresolved_external_parent` components have a source parent among those 559 rows. For example, an accepted hummingbird species row is absent while its subspecies appear as detached roots.
- The repository's own test, `test_col_boundary_recovery_preserves_exact_physical_row`, constructs the mechanism: an unterminated quote in one row swallows the next.
- The prepared CoL diagnostics report only five malformed rows, because a swallowed span stays inside one quoted field and keeps the field count valid.

**Interpretation.** A stray quote character opens a quoted field that absorbs following lines until the next quote. The absorbed rows vanish. `parentResolution: outside_package` and `parentKind: unresolved_external_parent` then describe parents that are present in the retained release.

**Consequences.** The registry, browser package, search index, image package terminals and the provider diagnostics all inherit the omission. The 177,672 broken foreign keys reported in `data/providers/catalogue-of-life-base-26.10/summary.json` may be partly or largely parser-induced; that share is **not verified**. `scripts/test_col_base_browser_package.py` asserts the 348 count and so fixes the defect in place.

**Remaining uncertainty.** I did not confirm the ColDP dialect against the provider specification, nor count how many of the 21,324 lines are valid records outside tetrapods.

## 6. Diagram review

### D01 (processing routes)

Real relationships: all drawn arrows correspond to traced consumption. Audit separation is clear, and there is no promotion arrow.

Corrections needed:

- Add runtime inputs that bypass the drawn path: `data/full-tree/` files fetched directly by the page, `data/image-rights/withdrawals.json` fetched at runtime, the D3 CDN, and remote PhyloPic images for Working 314.
- `PREP → REG "snapshot manifests"` hides that manifest content is hand-authored in a script. Label it.
- `PREP → AUD` omits that the specialist audit reads raw MDD CSVs, and that all audits read the browser package.
- The `REG` node should state that the CoL component omits rows (R-02) and that non-CoL components are not hierarchies.
- The `WORK` node should show the untraced publication step, and that its inputs include audit CSVs and a legacy inventory.

### D02 (identity relationships)

- `TC ⇢ MC ⇢ PN` shows a concept-to-mapping-to-node chain. That exists in `data/schemas/taxonomy-correspondence-set.schema.json` only. No retained record links a registry concept or placement to a phylogeny node, and the runtime's exact selector keys on placement identifiers. Mark the chain as schema-only, not implemented.
- Add the second, separate image model: Working image assertions keyed by candidate identifier, plus the `localStorage` preference record. `WD → IA` does not reach it.
- Taxonomy and phylogeny remain visually independent. Good.
- "REVIEW: mapping assertion" could be read as existing reviewed data. Say that none exists.

### D03 (taxonomy loading)

Accurate for the taxonomy path. Add the settings file fetch, and the representative, withdrawal and SVG requests that occur at open under default settings. Keep the stated exclusion of Working 314, and do not reuse this diagram to describe the application as a whole.

## 7. Documentation-structure review

The proposed hierarchy is workable. Changes needed before writing:

**Missing chapters.**

- **Repository state and release boundary.** What is tracked, what is local-only, what may be deployed, and what must never be served.
- **Known defects and limitations register.** R-02 alone changes what the taxonomy chapter may claim.
- **External runtime dependencies.** Currently a contradiction of project policy.
- **Legacy and superseded material.** Root-level reports, test pages, older datasets and unused fonts need an index so readers do not treat them as current.

**Unclear ownership.**

- `pipeline/data-model.md` and `pipeline/correspondence.md` both would describe mapping records. Give contracts to one and physical records to the other.
- `images/matching-and-rights.md` mixes two image models (taxonomy associations, Working assertions). Split by model or state the split up front.
- `pipeline/sources.md` would restate hand-authored manifest assertions. It must cite evidence level per field.

**Contracts that must stay separate.** `docs/architecture/classification-contract-v1.7.md`, `shared-data-conventions-v1.0.md` and the mapping contract describe intent. The implemented model departs from them (source placements only, hash-derived identifiers, overwritten outputs). Implementation pages should link to contracts and list departures, never paraphrase a contract as behaviour.

**Do not document as operational procedure yet.**

- Reproducible build of any package (R-01, R-06, R-07).
- Withdrawal handling (no contact, no phylogeny gate, no refresh).
- Deployment to GitHub Pages (no boundary, unverified rights).
- Review and acceptance of correspondences (no decision has ever been recorded).
- Specialist corroboration of image candidates (R-04).

**Phase 1's status matrix** needs three downgrades: "CoL package boundaries and deferred index structure" is verified as file structure only and encodes R-02; "Runtime rights UI and taxonomy withdrawal filtering" should be split so the phylogeny gap is visible; "Retained provider preparation and manifests" should note the parser defect.

## 8. Findings that are confirmed

- The three-route structure (taxonomy, phylogeny, images) with audits kept separate.
- The registry's source-scoped model, provisional status of all concepts, and non-merging candidate generation.
- Current registry manifest and audit integrity; staleness of the retained validation report.
- Full-tree persistent random identities and artifact integrity.
- Working 314 provenance pins, candidate-only status of all correspondences, absence of review decisions.
- Separation of temporal estimate kinds and explicit qualification of unverified units.
- Production creator and uploader separation in data and UI.
- The rights audit's creator inference is unsupported.
- The specialist audit's independence flag is not demonstrated; the 98-versus-80 denominator mismatch.
- All 61 artwork collisions remain unresolved.
- Missing npm targets; no Python dependency manifest; no CI.
- Pending contact configuration; cached withdrawal registry; unused `SvgAssetCache.withdraw()`.
- Test counts of 110 and 49.

## 9. Findings requiring correction or qualification

| ID | Severity | P1 § | Outcome | Evidence paths | Recommended action |
| --- | --- | --- | --- | --- | --- |
| R-01 | Critical | header, 7 | `confirmed_with_qualification` (understated) | `git ls-files`; `git status --short`; `.gitignore` | State plainly that the current system is uncommitted. Decide what may be committed before any reproduction guidance is written. |
| R-02 | High | 3.2, 3.3, 4, 5 | `contradicted` | `scripts/source_record_locator.py` (`iter_delimited_records`); `scripts/pipeline/ingest_catalogue_of_life_base.py`; raw `NameUsage.tsv`; `data/col-base-taxonomy-browser-v1/component-index.json`; `scripts/test_col_base_browser_package.py` | Record as a known defect. Do not describe the 348 components as source boundaries or the scope as complete. Schedule a reviewed parser correction separately; it will change identifiers. |
| R-03 | High | 9 item 2 | `confirmed` (strengthened) | `scripts/audit_phylopic_rights_completion.py` (`visible_page_credit`, `complete_record`); `data/col-base-phylopic-rights-completion-v1/` | Superseding audit; keep the original. Never cite 29 identified creators. |
| R-04 | High | 9 item 3 | `confirmed` (strengthened; contradicted for reptiles) | `scripts/audit_phylopic_independent_sources.py` (`compare`, `mdd_evidence`); CoL `metadata.yaml` sources 1008 and 2144; registry `sourceDatasetRecordId` | Superseding audit using retained upstream identifiers; report independence as not demonstrated. |
| R-05 | High | 6.4, 7.1 | `partially_supported` | `src/ui/preferredImage.js` (`imageUrl`, `resolvePreferredImage`); `data/working-314/phylopic_inventory.json`; `index.html` | Document the remote dependency and the missing gate. Treat as a blocker for any withdrawal procedure. |
| R-06 | High | 7.2 | `contradicted` | `scripts/build_multi_source_tetrapod_registry.py` (`build_registry`); `scripts/validate_multi_source_tetrapod_registry.py` (`publish`); `.venv` package list | Rewrite the sequence only after a supervised dry run in isolated outputs. Record the interpreter split. |
| R-07 | Medium | 3.4, 7.2 | `partially_supported` | `scripts/build_working_200.py` output list; `data/working-314/README.md`; directory contents | Document the published layout as manually derived until a producer is identified. |
| R-08 | Medium | 9 item 1 | `confirmed_with_qualification` | Registry file times; fresh validation on a copy | Note that the package validates today. Do not overwrite the retained report outside an approved task. Record that the 3 December state arose from an in-place rewrite. |
| R-09 | Medium | 6.1, 6.5 | `partially_supported` | `index.html` lines 3236–3310 and 3372; no other reference to `fullNodes` or `fullEdges` | Correct the runtime description. Verify the stale-render race in a browser. |
| R-10 | Medium | not covered | omission | `scripts/build_col_phylopic_package.py` (`image_record`, `utc_now`); catalogue page times; `src/ui/ImageRightsModal.js` | Document `retrievedAt` as build time until corrected. |
| R-11 | Medium | 4, 6.2 | `confirmed_with_qualification` | `src/scientific/ResolvedScientificInputs.js` (`effectiveMappingStatus`, `resolveNodeAgeLabel`); `src/visualization/forceDirectedVisualization.js` lines 2294 and 2424 | Do not describe temporal bindings as review-gated. |
| R-12 | Medium | not covered | omission | `run_server.py`; `data/` layout; `assets/fonts/`; absent `LICENSE` | Add a release-boundary chapter. Resolve font and repository licensing before deployment guidance. |
| R-13 | Low | 6.1 | `confirmed_with_qualification` | `src/data/taxonomyBrowserLoader.js` (`searchNames`); `index.html` line 2937 | Document the 200-hit limit and its effect on landing. |
| R-14 | Low | 1 | `confirmed_with_qualification` | `src/settings/VisualizationSettings.js`; `config/default-settings.yaml`; `src/ui/SettingsUI.js` (`initialize`) | Document which default wins and why. |
| R-15 | Low | 3.2 | omission | `iter_col_source_records()` ordinal assignment | Note the mixed ordinal spaces in the identifier reference. |
| R-16 | Medium | D01 | correction | Section 6 | Add runtime inputs and the manual steps. |
| R-17 | Medium | D02 | correction | `data/working-314/taxonomy-phylogeny-mappings.json`; `node-correspondence-evidence.json` | Mark the concept-to-node chain as schema-only. |
| R-18 | Low | 4 Table 3 | `confirmed_with_qualification` | `src/data/treeViewSelectors.js` (`endpointMatchesView`, `hasValidNodeEndpoints`); `index.html` lines 3713–3723 | State that scope may come from caller context. |
| R-19 | Low | 5 Table 4 | `contradicted` | `scripts/build_source_snapshot_manifests.py` line 174; raw line count | Describe 5,444,695 as a logical count under the current parser. |

## 10. Questions that cannot yet be resolved

1. Which procedure rewrote the CoL registry streams in place on 3 December?
2. What produced the per-candidate Working 314 layout, and from which builder output?
3. How many of the 21,324 hidden CoL lines, and how many of the reported foreign-key breaks, are parser artifacts?
4. Does ITIS depend on MDD or on AviList's sources for the audited names?
5. Are any of the 29 uploaders also the artists? Only the source or the contributors can say.
6. Is PhyloPic build 564 still retrievable, and under what terms may the retained catalogue be redistributed?
7. Which local assets are approved for publication, and where will the withdrawal contact be configured?
8. Does the stale Working load race occur in practice, and what does Working initialization cost in a real browser?
9. Under which licenses are the 14 bundled fonts held?

## 11. Recommended next actions

Ordered by importance. None is started by this review.

1. **Decide the version-control and release boundary** (R-01, R-12). Nothing else is reproducible or reviewable until the current system is recorded somewhere durable, with raw and restricted material explicitly excluded.
2. **Register R-02 as a known scientific-data defect** and plan a reviewed parser correction as its own task, including the identifier consequences. Until then, documentation must describe CoL coverage as incomplete.
3. **Commission superseding audits** for rights completion (R-03) and specialist comparison (R-04). Keep the historical outputs untouched and mark them superseded.
4. **Record the phylogeny-view image behaviour** (R-05) as a policy gap against the stewardship statement and the bundling rule, and hold any withdrawal procedure text until it is addressed.
5. **Correct the reproduction sequence** (R-06, R-07, R-08) through a supervised dry run with isolated outputs, preserved identity registries and a named interpreter per step.
6. **Amend Phase 1 by erratum, not by rewrite.** Attach this review, correct the four contradicted claims and the three diagrams, and downgrade the affected status-matrix rows.
7. **Run browser verification** for the items listed at the end of section 4G before runtime chapters are written.
8. **Then proceed to documentation**, starting with the repository-state chapter, the limitations register and the glossary.

**Phase boundary.** This review stops here. No Phase 3 work and no documentation writing has begun.

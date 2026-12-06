# CladoVision Taxonomy Source Snapshot Inventory

**Status:** Reproducible retained-source inventory. Original source files and
the 500-candidate pilot were not modified.

Manifests are in `data/source-snapshots/` and conform to
`data/schemas/source-snapshot-manifest.schema.json`. Generate them with:

```sh
python3 scripts/build_source_snapshot_manifests.py
```

## Inventory

| Provider/release | Status | Retained evidence | Reconstructible |
|---|---|---|---|
| Catalogue of Life Base 26.10 (dataset 316595) | `complete` raw snapshot | 14 retained ColDP files: 5,444,695 NameUsage rows, 189,964 vernacular rows, references, media, name relations, distributions, type material, metadata and bibliography | Yes, from the retained `catalogueoflife_small/` directory. Existing preparation may be rerun. |
| Catalogue of Life Extended/XR 26.10 (dataset 316691) | `complete` raw snapshot | ColDP files plus approximately 19,000 source YAML records and `reference.jsonl` | Yes, from the retained `catalogueoflife extended/` directory. XR is a separate snapshot, not a synonym for Base. |
| Mammal Diversity Database v2.5 | `complete` raw snapshot | Species CSV, 66,616-row synonym CSV, release metadata, change files, meta/type-specimen files | Yes. The two primary hashes and 6,904 species release claim match the existing source/build manifests. |
| AviList v2026 | `complete` raw snapshot | Short and extended XLSX workbooks, each with six worksheets and 36,165 main rows | Yes. Both variants are immutable source evidence. |
| Reptile Database 2026-10-01 | `complete` raw snapshot | Checklist XLSX: 12,687 main records, 206 changes, release-notes sheet | Yes. One retained workbook contains the release. |
| NCBI Taxonomy audit 2026-11-20 | `audit_only` | 500-candidate CSV/report and cross-source comparison with TaxIDs/hash notes | No. The historical taxdump archive is not retained. |
| ASW 6.2 audit 2026-11-20 | `audit_only` | 100-candidate CSV/report and cross-source comparison | No. No complete ASW export or raw archive is retained. |

“Complete” means a complete retained release/snapshot is present. It does not
mean the source taxonomy itself is globally error-free. CoL has retained
malformed-row and broken-reference diagnostics; MDD records a metadata filename
mismatch.

## Licensing and attribution

- **CoL:** project metadata documents CC BY. Retain the DOI, dataset key, issue
  date, and Catalogue of Life attribution from `metadata.yaml`.
- **AviList:** CC BY 4.0 is documented in retained source metadata. Retain the
  official AviList v2026 citation and DOI.
- **MDD:** exact source bytes are retained, but repository metadata explicitly
  says public redistribution rights have not been verified. Attribution uses
  the retained Zenodo/MDD release citation.
- **Reptile Database:** source attribution is retained. The repository does not
  contain a verified redistribution license; review before publishing raw
  workbook bytes.
- **NCBI audit and ASW audit:** only project audit evidence is retained.
  Do not represent it as redistributed provider data; its source-level terms
  still require verification.

## Permanent identities

Snapshot IDs are deterministic permanent typed IDs assigned from immutable
source keys:

- MDD source file hashes and release
- AviList workbook hashes and release
- Reptile Database workbook hash and release
- CoL Base retained source key
- CoL XR retained directory/source key
- NCBI/ASW audit evidence keys

Derived ingestion output does not alter a snapshot ID. A future corrected
source acquisition with different bytes/release receives a new snapshot ID;
the old manifest remains historical evidence.

## CoL Base/XR assessment

Both complete raw snapshots are present.

Base metadata identifies dataset 316595, issued 2026-10-14. XR metadata
identifies dataset 316691, issued 2026-10-16, as an Extended Release that builds
on Base through programmatic integration of additional sources. The XR
directory also retains its `source/` YAML files and `reference.jsonl`.

The project currently has a prepared Base index/manifest. XR has raw source
evidence but still needs a formal XR ingestion manifest/index generation step.
That is a preparation gap, not a missing source download.

## Missing-source acquisition plan

### 1. NCBI Taxonomy

Current official evidence shows NCBI's public taxonomy FTP directory provides
both `taxdump` and `new_taxdump` archives with `.md5` companions. The required
acquisition is:

1. choose and pin one archive family and exact server timestamp;
2. download the archive, checksum companion, and NCBI README;
3. retain exact bytes, request/retrieval timestamp, URL, release notice, and
   NCBI usage/citation terms;
4. extract only into a derived workspace;
5. hash archive and extracted source tables;
6. create a new `pe:snapshot:` manifest;
7. validate that `taxdump` lineages/IDs support the 500 candidate audit.

Do not substitute the current live taxonomy files for the historical
2026-11-20 audit snapshot. If that exact historical archive is available,
retain it under its own snapshot ID. Otherwise publish the gap explicitly.

### 2. Amphibian Species of the World

No complete bulk export is retained. The official site did not yield a
versioned bulk-download endpoint during this investigation.

Before acquisition:

1. obtain AMNH/ASW documentation for a supported bulk export, archive, or
   permitted API;
2. confirm the exact claimed ASW version (the audit says 6.2);
3. confirm reuse, caching, and redistribution terms;
4. retain complete response/archive bytes and retrieval metadata;
5. reject page-by-page candidate scraping as a replacement for a source
   snapshot.

If an AMNH-approved bulk route is unavailable, keep ASW `audit_only` and record
that a full package remains blocked. Do not infer completeness from the 100
candidate audit.

## Verification

`src/data/sourceSnapshotManifests.test.js` validates:

- manifest schema and unique typed IDs,
- every retained file checksum and byte size,
- audit-only status for NCBI and ASW,
- raw-file presence for Base, XR, MDD, AviList, and Reptile Database,
- XR inclusion of retained source YAML files.

The manifest builder deterministically allocates snapshot IDs and file-hash
order. Rebuilding may be expensive because XR hashes approximately 19,000
retained files, but it does not depend on network access.

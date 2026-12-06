# Catalogue of Life 26.10 Ingestion Specification v1.0

Status: Proposed implementation specification

## 1. Scope

This specification defines source preservation and build-time ingestion for:

- Catalogue of Life Base `COL26.10`, issued 2026-10-14.
- Catalogue of Life Extended Release `COL26.10 XR`, issued 2026-10-16 XR.

Base and Extended are separate provider snapshots from the same provider family. They must not be described or validated as independent corroborating providers.

This document does not authorize matching to phylogenies, creating canonical concepts or UUIDs, or making biological-name reconciliation decisions.

## 2. Verified checksums

The following discrepancies in the earlier inventory report are corrected:

| Source | Bytes | SHA-256 |
|---|---:|---|
| Base `SpeciesEstimate.tsv` | 41,731 | `db9526e953b52cf58a2182be9d49f732ca356c8655db782f47b4220217ca12cc` |
| Extended `SpeciesEstimate.tsv` | 41,731 | `a27e889655d4eb1bf1de6635f0983551159eb1fb9f86ac9fc696054ca14d6f9c` |

The Extended `source/` directory contains 19,434 regular files totaling 54,590,040 bytes.

The auxiliary-directory aggregate is SHA-256 over a binary stream constructed as follows:

1. Recursively enumerate regular files under `source/`.
2. Sort paths by UTF-8 byte representation of each relative POSIX path.
3. For each file in sorted order:
   - write the relative path byte length as an unsigned 64-bit big-endian integer;
   - write the UTF-8 relative POSIX path bytes;
   - write the file byte size as an unsigned 64-bit big-endian integer;
   - write the complete file bytes.

Verified aggregate SHA-256:

`c3aec087d61b9a768e0fca72b21c4046bfbb14558ba794d448b65fbf3b4b7efc`

It is exactly 64 hexadecimal characters. The Base and Extended source files inspected for this verification were not modified.

## 3. Immutable source-preservation contract

The existing source directories remain immutable inputs:

- `data/initial_lists/raw_source/catalogueoflife_small/`
- `data/initial_lists/raw_source/catalogueoflife extended/`

No source file may be renamed, rewritten, normalized, decompressed, or replaced by an ingestion process. Every file, including logo, metadata, BibTeX, JSONL, and auxiliary YAML files, is listed in the release source manifest.

For every source file, the manifest records:

- relative path within the release directory;
- provider and release;
- byte size;
- SHA-256;
- format;
- encoding, when text;
- newline convention, when applicable;
- record count for a structured table;
- header/schema, for TSV and JSONL tables;
- source status: primary, supporting, reference representation, metadata, auxiliary, or image.

TSV values are source strings. `col:ID`, alternative IDs, names, ranks, capitalization, whitespace, booleans, and dates must not be normalized or coerced into stronger types during source preservation.

A manifest may include derived operational metadata, but source content is not altered to satisfy it.

## 4. Artifact layout

Separate provider snapshots are required:

```text
data/providers/catalogue-of-life-base-26.10/
data/providers/catalogue-of-life-extended-26.10/
```

Each snapshot contains:

- `source-snapshot.json`
- `summary.json`
- `diagnostics.json`
- `comparison.json`
- `build-manifest.json`
- Compact derived indexes and any small generated schema records

NameUsage and auxiliary source tables must not receive a second full JSON representation. The original TSV files remain authoritative. Source-record lookup uses a table name plus source line number or record location.

Proposed Base and Extended derived artifact names:

```text
indexes/
  nameusage-identifiers.jsonl
  nameusage-parents.jsonl
  nameusage-names.jsonl
  name-relations.jsonl
  references.jsonl
  distributions.jsonl
  vernacular-names.jsonl
  type-material.jsonl
  species-estimates.jsonl
source-table-manifest.json
malformed-rows.jsonl
```

These names are planning targets, not required serialization until implementation. Each derived record retains:

- source table;
- source line number;
- provider-native source IDs;
- original field values or only the compact fields required by the workflow;
- source snapshot key.

No permanent runtime database is permitted. SQLite or equivalent temporary build indexes may be used only during ingestion.

## 5. Table retention matrix

| Source table or file | Derived priority | Required retention |
|---|---|---|
| `NameUsage.tsv` | Highest | Compact identifier, parent, classification, and name indexes |
| `Reference.tsv` | Highest | Compact reference lookup |
| `NameRelation.tsv` | High | Relationship index preserving source and target IDs |
| `Distribution.tsv` | High | Taxon-distribution lookup |
| `VernacularName.tsv` | High | Taxon/common-name lookup |
| `TypeMaterial.tsv` | High | Type-material lookup |
| `SpeciesEstimate.tsv` | High | Small derived records are appropriate |
| `metadata.yaml` | Source-only | Root source/release manifest metadata |
| `reference.bib` | Source-only | Preserve separately |
| `reference.jsonl` (Extended) | Source-only | Preserve separately; do not merge with TSV or BibTeX |
| `source/*.yaml` (Extended) | Source-only | Preserve auxiliary provenance; 19,434 files |
| `logo.png` | Source-only | Preserve image and checksum |
| `Media.tsv` | Manifest/header-only | Header and zero/empty-record count; no derived record file |
| `SpeciesInteraction.tsv` | Manifest/header-only | Header and zero/empty-record count; no derived record file |
| `TaxonConceptRelation.tsv` | Manifest/header-only | Header and zero/empty-record count; no derived record file |
| `TaxonProperty.tsv` | Manifest/header-only | Header and zero/empty-record count; no derived record file |

All original source files remain listed and checksummed, including header-only tables and bibliographic representations.

## 6. Streaming and temporary-index architecture

Each provider ingestion reads source TSV files with one pass per logical purpose. The implementation must use streaming reads and bounded batch sizes.

No `NameUsage.tsv` table may be loaded wholesale into memory. A row limit should be imposed at the batch and SQLite transaction level.

Temporary build state may include:

- a SQLite primary-ID index;
- a parent/reference foreign-key index;
- duplicate-ID and malformed-row indexes;
- source-line-to-offset or chunk lookup metadata.

SQLite is a build-time detail and must not become a runtime database.

The original source file remains the source of truth for retrieving original values. Derived compact records contain only the fields needed for lookup, plus source table and line location.

## 7. Malformed-row policy

Malformed rows were found in:

- Base `NameUsage.tsv`: 1 row, line 5,000,639, with 135 fields against 74.
- Base `Reference.tsv`: 3 rows with 31, 31, and 21 fields against 35.
- Base `TypeMaterial.tsv`: 1 row with 19 fields against 24.
- Extended `NameUsage.tsv`: 36 rows with 64, 67, 108, or 112 fields against 74.
- Extended `Reference.tsv`: 3 rows with 31, 31, and 21 fields against 35.
- Extended `TypeMaterial.tsv`: 10 rows with 19, 29, or 38 fields against 24.

For every malformed row:

- retain the original source line number;
- retain raw field count;
- retain raw row content without repair;
- retain original file encoding and line-ending handling;
- emit a diagnostic identifying the expected and observed field counts;
- do not shift, discard, or silently repair fields.

The raw row should not be duplicated as a second full JSON copy of the source table. Store malformed-row samples only as compact diagnostics plus raw-content offsets or excerpts sufficient to retrieve the original row from the source file.

## 8. Diagnostics

Required diagnostic categories include:

- malformed TSV row;
- missing source record ID;
- duplicate source-native record ID;
- broken `parentID`;
- broken `basionymID`;
- broken `referenceID`;
- broken `nameReferenceID`;
- broken `nameID` or `relatedNameID`;
- unresolved auxiliary source reference;
- source checksum mismatch;
- manifest or record-count mismatch;
- duplicate header or unexpected header field.

Duplicate counts distinguish duplicate-ID values from excess occurrences.

Diagnostics must state that resolution only means the row or reference exists in the ingested source. It does not establish biological identity or a reviewed correspondence.

## 9. Manifest and hashing

The source snapshot manifest pins:

- provider;
- release and alias;
- issued date;
- source key;
- source file manifests;
- table schemas and record counts;
- auxiliary-directory aggregate, if applicable;
- release metadata;
- ingestion software version;
- snapshot and schema versions.

The scientific-content hash covers canonical source snapshot metadata, derived compact indexes, diagnostics, and summary counts.

It excludes:

- build timestamps;
- machine paths;
- process IDs;
- temporary SQLite state;
- random IDs.

Canonical serialization is UTF-8 JSON with sorted object keys and stable array ordering. Hashes use SHA-256.

Every snapshot artifact has:

- byte size;
- SHA-256;
- canonical filename;
- source snapshot key.

## 10. Base and Extended separation

Base and Extended remain independent release snapshots.

Future comparisons may report only:

- exact shared source identifiers;
- identifiers unique to Base;
- identifiers unique to Extended;
- differing source values for exact shared identifiers.

The identifiers may have different meanings or coverage in each release. No shared-ID or name match may be treated as biological identity or provider corroboration.

The Extended `clb:merged` and `clb:taxGroup` fields must be preserved exactly. They are source fields and must not be converted into accepted, canonical, or reviewed CladoVision status.

## 11. Subsequent implementation boundaries

The subsequent Base task should implement only:

- Base source manifest;
- Base streaming TSV parser;
- Base compact indexes;
- Base malformed-row diagnostics;
- Base snapshot validation.

The subsequent Extended task should implement only:

- Extended source and auxiliary-source manifests;
- Extended streaming TSV parser;
- Extended compact indexes;
- Extended malformed-row diagnostics;
- Extended snapshot validation.

Neither task may merge the releases, create canonical concepts, match provider taxa to terminals, or implement correspondence assertions.

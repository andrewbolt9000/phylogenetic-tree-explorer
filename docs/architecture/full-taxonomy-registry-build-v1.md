# Full Multi-Source Taxonomy Registry Build v1

## Scope

`scripts/build_full_taxonomy_registry.py` streams all `NameUsage.tsv` rows from
CoL Base and XR plus the complete retained MDD, AviList, and Reptile Database
records into `data/taxonomy-registry-multi-source-v1/`.

No curated reference classification, phylogeny mapping, Wikipedia, PhyloPic,
NCBI, ASW, or PBDB assertion is generated.

## Physical package

The package uses gzip-compressed line-delimited JSON:

```text
registry/
  concepts.jsonl.gz
  name-usages.jsonl.gz
  external-identifiers.jsonl.gz
classifications/
  placements.jsonl.gz
reconciliation/
  candidate-matches.jsonl.gz
manifest.json
audit.json
```

Each line is one logical record conforming to the corresponding item contract
in the taxonomy registry or classification schema. Large CoL files are never
loaded fully into memory or duplicated into a second uncompressed registry.

## Identity and reconciliation

- CoL concepts are source-scoped to a CoL release and source record/accepted
  parent. Synonyms map only to the explicit source accepted target.
- MDD species receive independent candidate concepts; MDD synonym rows retain
  their accepted species ID relationship where available.
- AviList and Reptile Database records receive independent candidate concepts.
- All concept and mapping statuses remain provisional.
- Candidate reconciliation records compare only exact normalized names among
  tetrapod provider records. Multiple same-name records within a provider make
  the match `unresolved`.
- Provider classifications are retained as independent releases in one
  placement stream; no curated hierarchy is emitted.

## Source preservation

Every name usage retains its source record ID, source snapshot ID, original
name/authorship/status fields, rank, source parent record, and original source
row/record values. Original raw source files remain outside the derived
package and are pinned through `sourceSnapshotManifests`.

## Scale

The source manifests pin:

- CoL Base: 5,444,695 NameUsage rows
- CoL XR: 8,504,546 NameUsage rows
- MDD: 6,904 species and 66,616 synonym rows
- AviList: 36,165 main source rows
- Reptile Database: 12,687 main records

The exact build counts are written to `audit.json`.

## Rebuild

```sh
python3 scripts/build_full_taxonomy_registry.py
python3 scripts/validate_full_taxonomy_registry.py \
  data/taxonomy-registry-multi-source-v1
```

The builder uses deterministic UUIDv4 allocation, sorted provider processing,
deterministic JSON serialization, gzip timestamp zero, and fixed package
timestamps. It produces byte-equivalent outputs from the same five pinned
snapshot manifests.

## Limitations

- Reconciliation is intentionally conservative and name-only for tetrapod
  cross-provider candidates.
- Provider-specific names and parent assertions are not converted into
  universal accepted facts.
- Broken/missing source parent records remain source limitations rather than
  manufactured placements.
- The full package can be several gigabytes compressed and is intended for
  offline/build-time use, not eager browser loading.
- Raw source snapshots remain required evidence and are referenced rather than
  duplicated into the derived package.

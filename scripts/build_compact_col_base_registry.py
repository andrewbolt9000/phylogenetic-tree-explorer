#!/usr/bin/env python3
"""Build a deterministic 100,000-record compact CoL Base registry prototype."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

if __package__:
    from .source_record_locator import (
        SourceRecordRetriever,
        deterministic_uuid,
        iter_tsv_records,
        sha256_file,
        source_record_locator,
    )
else:
    from source_record_locator import (
        SourceRecordRetriever,
        deterministic_uuid,
        iter_tsv_records,
        sha256_file,
        source_record_locator,
    )


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "data/taxonomy-prototypes/col-base-100k-v1"
SNAPSHOT_MANIFEST = (
    ROOT
    / "data/source-snapshots/catalogue-of-life-base-26.10.snapshot-manifest.json"
)
SOURCE_FILE = "NameUsage.tsv"
BUILDER_VERSION = "compact-col-base-registry-builder-v1"
SCHEMA_VERSION = "1.0"
RECORD_COUNT = 100_000
FIXED_CREATED_AT = "2026-12-01T00:00:00Z"
RELEASE = "COL26.10 Base, dataset 316595"
MINIMUM_FREE_BYTES = 512 * 1024 * 1024


class GzipJsonlWriter:
    def __init__(self, path: Path):
        self.path = path
        self.uncompressed_bytes = 0
        self.record_count = 0
        self._raw = path.open("wb")
        self._gzip = gzip.GzipFile(
            filename="",
            mode="wb",
            fileobj=self._raw,
            compresslevel=6,
            mtime=0,
        )

    def write(self, value: dict) -> None:
        data = (
            json.dumps(
                value,
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            )
            + "\n"
        ).encode("utf-8")
        self._gzip.write(data)
        self.uncompressed_bytes += len(data)
        self.record_count += 1

    def close(self) -> None:
        self._gzip.close()
        self._raw.close()


def compact_json(value: dict) -> str:
    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )


def normalized_status(source_status: str) -> tuple[str, list[dict]]:
    direct = {
        "accepted": "accepted",
        "synonym": "synonym",
        "misapplied": "misapplied",
        "rejected": "rejected",
    }
    if source_status in direct:
        return direct[source_status], []
    if source_status == "provisionally accepted":
        return "provisional", [{
            "method": "col-status-to-registry-status",
            "version": "1",
            "sourceField": "col:status",
        }]
    if source_status in {"ambiguous synonym", "unresolved"}:
        return "unresolved", [{
            "method": "col-status-to-registry-status",
            "version": "1",
            "sourceField": "col:status",
        }]
    return "other", [{
        "method": "col-status-to-registry-status",
        "version": "1",
        "sourceField": "col:status",
    }]


def normalized_extinct(source_value: str | None) -> tuple[bool | None, list[dict]]:
    if source_value in (None, ""):
        return None, []
    normalized = str(source_value).casefold()
    result = (
        True
        if normalized in {"true", "1", "yes"}
        else False
        if normalized in {"false", "0", "no"}
        else None
    )
    return result, [{
        "method": "col-boolean-to-registry-boolean",
        "version": "1",
        "sourceField": "col:extinct",
    }]


def locator_provenance(locator: dict) -> dict:
    return {
        "sources": [{
            "provider": "Catalogue of Life",
            "providerRelease": RELEASE,
            "sourceSnapshotId": locator["sourceSnapshotId"],
            "sourceFile": locator["sourceFile"],
            "sourceRecordOccurrenceId": locator["recordOccurrenceId"],
            "method": BUILDER_VERSION,
        }],
    }


def selected_records(source_path: Path, record_count: int):
    prefix_count = record_count - 1
    selected = 0
    for record in iter_tsv_records(source_path, id_field="col:ID"):
        use_record = record.record_ordinal <= prefix_count
        if not use_record and selected == prefix_count:
            use_record = record.fields.get("col:status") == "synonym"
        if not use_record:
            continue
        if len(record.raw_fields) != len(record.header):
            raise RuntimeError(
                f"selected malformed CoL record at ordinal {record.record_ordinal}"
            )
        selected += 1
        yield record
        if selected == record_count:
            return
    raise RuntimeError(
        f"could not select {record_count} valid CoL records plus a synonym"
    )


def build_staging(
    staging: Path,
    *,
    repository_root: Path,
    source_path: Path,
    manifest_path: Path,
    record_count: int = RECORD_COUNT,
) -> dict:
    retriever = SourceRecordRetriever(repository_root, manifest_path)
    verified_path, _ = retriever.verify_source_file(SOURCE_FILE)
    if verified_path != source_path.resolve():
        raise RuntimeError("configured CoL source path does not match its snapshot manifest")
    manifest = retriever.manifest
    snapshot_id = manifest["snapshotId"]
    registry_snapshot_id = deterministic_uuid(
        "registry-snapshot",
        f"{snapshot_id}:{BUILDER_VERSION}:{record_count}",
    )
    classification_id = deterministic_uuid(
        "classification", f"{snapshot_id}:{RELEASE}"
    )
    release_id = deterministic_uuid(
        "classification-release", f"{snapshot_id}:{RELEASE}:prototype"
    )

    paths = {
        "concepts": staging / "registry/concepts.jsonl.gz",
        "name_usages": staging / "registry/name-usages.jsonl.gz",
        "external_ids": staging / "registry/external-identifiers.jsonl.gz",
        "placements": staging / "classifications/placements.jsonl.gz",
    }
    for path in paths.values():
        path.parent.mkdir(parents=True, exist_ok=True)
    writers = {key: GzipJsonlWriter(path) for key, path in paths.items()}
    input_bytes_processed = 0
    edge_ordinal = None
    started = time.monotonic()
    try:
        for record in selected_records(source_path, record_count):
            row = record.fields
            locator = source_record_locator(
                snapshot_id=snapshot_id,
                source_file=SOURCE_FILE,
                source_table=SOURCE_FILE,
                record=record,
            )
            occurrence_id = locator["recordOccurrenceId"]
            usage_id = deterministic_uuid(
                "name-usage", f"{BUILDER_VERSION}:{occurrence_id}"
            )
            concept_id = deterministic_uuid(
                "taxon", f"{BUILDER_VERSION}:{occurrence_id}"
            )
            placement_id = deterministic_uuid(
                "classification-placement",
                f"{BUILDER_VERSION}:{occurrence_id}",
            )
            source_status = row.get("col:status", "")
            status, status_transformations = normalized_status(source_status)
            extinct, extinct_transformations = normalized_extinct(
                row.get("col:extinct")
            )
            name = row.get("col:scientificName") or row.get("col:uninomial") or ""
            if not name:
                raise RuntimeError(
                    f"selected source occurrence has no scientific name: {occurrence_id}"
                )

            writers["concepts"].write({
                "id": concept_id,
                "lifecycleStatus": "provisional",
                "extinct": extinct,
                "circumscription": {
                    "description": "Provisional source-record-scoped CoL Base concept candidate.",
                    "basis": "One immutable CoL Base NameUsage occurrence; no cross-provider identity merge.",
                    "evidenceRefs": [occurrence_id],
                },
                "sourceLocator": locator,
                "sourceExtinctValue": row.get("col:extinct") or None,
                "transformations": extinct_transformations,
                "provenance": locator_provenance(locator),
            })
            writers["name_usages"].write({
                "id": usage_id,
                "sourceReleaseId": RELEASE,
                "sourceRecordId": (
                    locator["providerRecordId"]
                    if locator["providerRecordId"] is not None
                    else occurrence_id
                ),
                "scientificName": name,
                "authorship": row.get("col:authorship") or None,
                "rank": row.get("col:rank") or None,
                "status": status,
                "sourceStatus": source_status or None,
                "sourceNameStatus": row.get("col:nameStatus") or None,
                "sourceDatasetRecordId": row.get("col:sourceID") or None,
                "sourceParentRecordId": row.get("col:parentID") or None,
                "acceptedSourceRecordId": (
                    row.get("col:parentID") or None
                    if status in {"synonym", "unresolved"}
                    else None
                ),
                "basionymSourceRecordId": row.get("col:basionymID") or None,
                "classificationPlacementId": placement_id,
                "classificationContext": {
                    "classificationId": classification_id,
                    "parentSourceRecordId": row.get("col:parentID") or None,
                    "path": [],
                },
                "mappedConceptId": concept_id,
                "mappingStatus": "provisional" if status != "unresolved" else "unresolved",
                "sourceLocator": locator,
                "transformations": status_transformations,
                "provenance": locator_provenance(locator),
            })
            writers["placements"].write({
                "id": placement_id,
                "subjectId": concept_id,
                "subjectType": "taxon",
                "parentPlacementId": None,
                "sourceParentRecordId": row.get("col:parentID") or None,
                "sourceRecordId": locator["providerRecordId"],
                "rank": row.get("col:rank") or None,
                "displayName": name,
                "sourceNameUsageId": usage_id,
                "classificationReleaseId": release_id,
                "sourceLocator": locator,
                "sourceParentResolution": (
                    "source_reference_only"
                    if row.get("col:parentID")
                    else "missing_source_parent"
                ),
                "reviewStatus": "provisional" if status != "unresolved" else "unresolved",
                "evidenceRefs": [occurrence_id],
            })
            for field in ("col:alternativeID", "col:nameAlternativeID"):
                value = row.get(field)
                if not value:
                    continue
                external_id = deterministic_uuid(
                    "external-id",
                    f"{BUILDER_VERSION}:{occurrence_id}:{field}:{value}",
                )
                writers["external_ids"].write({
                    "id": external_id,
                    "subjectType": "name_usage",
                    "subjectId": usage_id,
                    "namespace": f"Catalogue of Life {field}",
                    "externalId": value,
                    "providerRelease": RELEASE,
                    "reviewStatus": "provisional",
                    "sourceField": field,
                    "sourceLocator": locator,
                    "provenance": locator_provenance(locator),
                })
            input_bytes_processed = (
                locator["coordinate"]["byteOffset"]
                + locator["coordinate"]["byteLength"]
            )
            if (
                record.record_ordinal > record_count - 1
                and row.get("col:status") == "synonym"
            ):
                edge_ordinal = record.record_ordinal
    finally:
        for writer in writers.values():
            writer.close()

    elapsed = time.monotonic() - started
    components = []
    schema_by_key = {
        "concepts": "data/schemas/taxonomy-registry.schema.json",
        "name_usages": "data/schemas/taxonomy-registry.schema.json",
        "external_ids": "data/schemas/taxonomy-registry.schema.json",
        "placements": "data/schemas/classification-release.schema.json",
    }
    for key, path in paths.items():
        components.append({
            "id": key,
            "kind": (
                "classification_release"
                if key == "placements"
                else "registry"
            ),
            "path": str(path.relative_to(staging)),
            "schema": schema_by_key[key],
            "schemaVersion": SCHEMA_VERSION,
            "sha256": sha256_file(path),
            "sizeBytes": path.stat().st_size,
            "recordCount": writers[key].record_count,
            "required": True,
        })
    package_id = deterministic_uuid(
        "taxonomy-package",
        f"{registry_snapshot_id}:{BUILDER_VERSION}",
    )
    package_manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "packageId": package_id,
        "packageVersion": "1.0.0",
        "createdAt": FIXED_CREATED_AT,
        "registrySnapshotId": registry_snapshot_id,
        "compatibility": {
            "legacyTaxonomySchema": "data/schemas/taxonomy.schema.json",
            "legacyHypothesisSchema": "data/schemas/hypothesis.schema.json",
            "migrationNotes": [
                "Bounded 100,000-record CoL Base compact-registry prototype.",
                "Source rows are referenced by immutable snapshot and exact logical-record byte ranges.",
                "No candidate reconciliation or curated classification is emitted.",
            ],
        },
        "sourceSnapshotManifests": {
            "col_base": {
                "snapshotId": snapshot_id,
                "manifestPath": str(manifest_path.relative_to(repository_root)),
                "release": manifest["release"],
            }
        },
        "components": components,
        "provenance": {
            "builder": BUILDER_VERSION,
            "classification": {
                "classificationId": classification_id,
                "releaseId": release_id,
                "provider": manifest["provider"],
                "providerRelease": RELEASE,
            },
            "sources": [{
                "provider": manifest["provider"],
                "providerRelease": manifest["release"],
                "sourceSnapshotId": snapshot_id,
                "sourceFile": SOURCE_FILE,
                "method": "bounded compact source-referential ingestion",
            }],
            "configuration": {
                "recordCount": record_count,
                "prefixRecordCount": record_count - 1,
                "edgeSelection": "first synonym after prefix",
            },
        },
    }
    (staging / "manifest.json").write_text(
        json.dumps(package_manifest, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    audit = {
        "schemaVersion": SCHEMA_VERSION,
        "packageVersion": package_manifest["packageVersion"],
        "builderVersion": BUILDER_VERSION,
        "registrySnapshotId": registry_snapshot_id,
        "sourceSnapshotId": snapshot_id,
        "counts": {
            key: writer.record_count
            for key, writer in writers.items()
        },
        "input": {
            "sourceFile": SOURCE_FILE,
            "bytesProcessed": input_bytes_processed,
            "selectedRecordCount": record_count,
            "edgeSynonymOrdinal": edge_ordinal,
        },
        "componentBytes": {
            key: {
                "compressed": paths[key].stat().st_size,
                "uncompressed": writers[key].uncompressed_bytes,
                "averageUncompressedPerRecord": (
                    writers[key].uncompressed_bytes / writers[key].record_count
                    if writers[key].record_count
                    else 0
                ),
            }
            for key in writers
        },
        "limitations": [
            "Exactly 99,999 prefix records and the first later synonym are included.",
            "Cross-source candidate reconciliation is outside this prototype.",
            "Provider parent IDs are retained without assuming that duplicate IDs resolve uniquely.",
            "The retained CoL Base snapshot has no valid duplicate or missing col:ID cases; those are covered by synthetic retrieval tests.",
        ],
    }
    (staging / "audit.json").write_text(
        json.dumps(audit, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return {
        "manifest": package_manifest,
        "audit": audit,
        "generationSeconds": elapsed,
        "stagingBytes": sum(
            path.stat().st_size
            for path in staging.rglob("*")
            if path.is_file()
        ),
    }


def build(
    output: Path,
    *,
    repository_root: Path = ROOT,
    source_path: Path | None = None,
    manifest_path: Path | None = None,
    record_count: int = RECORD_COUNT,
) -> dict:
    output = output.resolve()
    if output.exists():
        raise FileExistsError(f"prototype output already exists: {output}")
    source_path = (
        source_path.resolve()
        if source_path is not None
        else (repository_root / "data/initial_lists/raw_source/catalogueoflife_small/NameUsage.tsv").resolve()
    )
    manifest_path = (
        manifest_path.resolve()
        if manifest_path is not None
        else SNAPSHOT_MANIFEST.resolve()
    )
    available = shutil.disk_usage(output.parent if output.parent.exists() else repository_root).free
    if available < MINIMUM_FREE_BYTES:
        raise RuntimeError(
            f"refusing build: only {available} bytes available; "
            f"prototype reserve is {MINIMUM_FREE_BYTES} bytes"
        )
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(
        prefix=f".{output.name}.staging-",
        dir=output.parent,
    ))
    try:
        result = build_staging(
            staging,
            repository_root=repository_root,
            source_path=source_path,
            manifest_path=manifest_path,
            record_count=record_count,
        )
        os.replace(staging, output)
        return result
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--record-count",
        type=int,
        default=RECORD_COUNT,
        help="bounded record count; the production prototype requires 100000",
    )
    parser.add_argument("--source", type=Path)
    parser.add_argument("--snapshot-manifest", type=Path)
    args = parser.parse_args()
    try:
        result = build(
            args.output,
            source_path=args.source,
            manifest_path=args.snapshot_manifest,
            record_count=args.record_count,
        )
    except (FileExistsError, RuntimeError, OSError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1) from error
    print(json.dumps({
        "output": str(args.output.resolve()),
        "generationSeconds": result["generationSeconds"],
        "stagingBytes": result["stagingBytes"],
        "audit": result["audit"],
    }, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

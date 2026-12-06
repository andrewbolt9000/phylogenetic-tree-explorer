#!/usr/bin/env python3
"""Validate the normalized v2 prototype and compare it with compact v1."""

from __future__ import annotations

import argparse
import gzip
import json
import platform
import resource
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

if __package__:
    from .source_record_locator import SourceRecordRetriever
    from .taxonomy_schema_validation import (
        SchemaValidationError,
        SchemaValidator,
        item_schema,
    )
    from .validate_compact_col_base_registry import (
        PackageValidationError,
        read_jsonl_gzip,
        selected_ordinals,
        sha256_file,
        verify_projection,
    )
else:
    from source_record_locator import SourceRecordRetriever
    from taxonomy_schema_validation import (
        SchemaValidationError,
        SchemaValidator,
        item_schema,
    )
    from validate_compact_col_base_registry import (
        PackageValidationError,
        read_jsonl_gzip,
        selected_ordinals,
        sha256_file,
        verify_projection,
    )


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PACKAGE = ROOT / "data/taxonomy-prototypes/col-base-100k-v2"
DEFAULT_V1_PACKAGE = ROOT / "data/taxonomy-prototypes/col-base-100k-v1"
DEFAULT_SNAPSHOT_MANIFEST = (
    ROOT / "data/source-snapshots/catalogue-of-life-base-26.10.snapshot-manifest.json"
)
SCHEMA_ROOT = ROOT / "data/schemas"
EXPECTED_RECORD_COUNT = 100_000
COMPONENT_SCHEMAS = {
    "source_records": (
        "compact-col-base-source-record.schema.json",
        None,
    ),
    "concepts": (
        "compact-col-base-registry-v2.schema.json",
        "concepts",
    ),
    "name_usages": (
        "compact-col-base-registry-v2.schema.json",
        "nameUsages",
    ),
    "external_ids": (
        "compact-col-base-registry-v2.schema.json",
        "externalIdentifiers",
    ),
    "placements": (
        "compact-col-base-classification-v2.schema.json",
        "placements",
    ),
}


def component_map(package: Path) -> dict:
    manifest = json.loads((package / "manifest.json").read_text(encoding="utf-8"))
    return {component["id"]: component for component in manifest["components"]}


def normalized_v1_record(component_id: str, record: dict) -> dict:
    normalized = dict(record)
    normalized.pop("sourceLocator", None)
    normalized.pop("provenance", None)
    if component_id in {"concepts", "name_usages", "external_ids", "placements"}:
        occurrence_id = record["sourceLocator"]["recordOccurrenceId"]
        normalized["sourceRecordOccurrenceId"] = occurrence_id
    return normalized


def compare_component_with_v1(
    v1_package: Path,
    v2_package: Path,
    component_id: str,
    v1_components: dict,
    v2_components: dict,
) -> int:
    if component_id not in v1_components or component_id not in v2_components:
        raise PackageValidationError(
            f"component missing from v1/v2 comparison: {component_id}"
        )
    count = 0
    v1_stream = read_jsonl_gzip(v1_package / v1_components[component_id]["path"])
    v2_stream = read_jsonl_gzip(v2_package / v2_components[component_id]["path"])
    while True:
        try:
            v1_line, v1_record = next(v1_stream)
        except StopIteration:
            v1_item = None
        else:
            v1_item = (v1_line, v1_record)
        try:
            v2_line, v2_record = next(v2_stream)
        except StopIteration:
            v2_item = None
        else:
            v2_item = (v2_line, v2_record)
        if v1_item is None and v2_item is None:
            break
        if v1_item is None or v2_item is None:
            raise PackageValidationError(
                f"record count mismatch in v1/v2 {component_id}"
            )
        expected = normalized_v1_record(component_id, v1_item[1])
        if expected != v2_item[1]:
            raise PackageValidationError(
                f"semantic mismatch in {component_id} at v1 line "
                f"{v1_item[0]}/v2 line {v2_item[0]}"
            )
        count += 1
    return count


def compare_source_records_with_v1(
    v1_package: Path,
    v2_package: Path,
    v1_components: dict,
    v2_components: dict,
) -> int:
    v1_usages = read_jsonl_gzip(
        v1_package / v1_components["name_usages"]["path"]
    )
    v2_sources = read_jsonl_gzip(
        v2_package / v2_components["source_records"]["path"]
    )
    count = 0
    while True:
        try:
            v1_item = next(v1_usages)
        except StopIteration:
            v1_item = None
        try:
            v2_item = next(v2_sources)
        except StopIteration:
            v2_item = None
        if v1_item is None and v2_item is None:
            break
        if v1_item is None or v2_item is None:
            raise PackageValidationError(
                "record count mismatch between v1 usages and v2 source records"
            )
        v1_line, usage = v1_item
        v2_line, source = v2_item
        locator = usage["sourceLocator"]
        expected = {
            "id": locator["recordOccurrenceId"],
            "sourceSnapshotId": locator["sourceSnapshotId"],
            "sourceFile": locator["sourceFile"],
            "sourceTable": locator["sourceTable"],
            "providerRecordId": locator["providerRecordId"],
            "recordOrdinal": locator["recordOrdinal"],
            "coordinate": locator["coordinate"],
            "sourceRecordSha256": locator["sourceRecordSha256"],
            "provenance": {
                key: usage["provenance"]["sources"][0][key]
                for key in ("provider", "providerRelease", "method")
            },
        }
        if source != expected:
            raise PackageValidationError(
                f"source record does not match v1 usage locator at "
                f"v1 line {v1_line}/v2 line {v2_line}"
            )
        count += 1
    return count


def source_locator(record: dict) -> dict:
    return {
        "sourceSnapshotId": record["sourceSnapshotId"],
        "sourceFile": record["sourceFile"],
        "sourceTable": record["sourceTable"],
        "providerRecordId": record["providerRecordId"],
        "recordOccurrenceId": record["id"],
        "recordOrdinal": record["recordOrdinal"],
        "coordinate": record["coordinate"],
        "sourceRecordSha256": record["sourceRecordSha256"],
    }


def validate_package(
    package: Path,
    *,
    repository_root: Path = ROOT,
    snapshot_manifest_path: Path = DEFAULT_SNAPSHOT_MANIFEST,
    expected_record_count: int = EXPECTED_RECORD_COUNT,
    v1_package: Path | None = None,
) -> dict:
    package = package.resolve()
    started = time.monotonic()
    manifest = json.loads((package / "manifest.json").read_text(encoding="utf-8"))
    audit = json.loads((package / "audit.json").read_text(encoding="utf-8"))
    SchemaValidator(
        SCHEMA_ROOT / "taxonomy-package-manifest.schema.json"
    ).validate(manifest, record_label="v2 package manifest")

    components = component_map(package)
    if set(components) != set(COMPONENT_SCHEMAS):
        raise PackageValidationError(
            f"unexpected component set: {sorted(components)}"
        )
    if audit["counts"]["source_records"] != expected_record_count:
        raise PackageValidationError(
            f"expected {expected_record_count} shared source records"
        )
    if audit["counts"]["name_usages"] != expected_record_count:
        raise PackageValidationError(
            f"expected exactly {expected_record_count} name usages"
        )
    if audit["counts"]["concepts"] != expected_record_count:
        raise PackageValidationError("expected one concept per name usage")
    if audit["counts"]["placements"] != expected_record_count:
        raise PackageValidationError("expected one placement per name usage")

    validators = {}
    for component_id, component in components.items():
        path = package / component["path"]
        if not path.is_file():
            raise PackageValidationError(f"missing component: {component['path']}")
        if path.stat().st_size != component["sizeBytes"]:
            raise PackageValidationError(f"component size mismatch: {component_id}")
        if sha256_file(path) != component["sha256"]:
            raise PackageValidationError(f"component hash mismatch: {component_id}")
        schema_name, collection = COMPONENT_SCHEMAS[component_id]
        schema_path = SCHEMA_ROOT / schema_name
        schema = (
            json.loads(schema_path.read_text(encoding="utf-8"))
            if collection is None
            else item_schema(schema_path, collection)
        )
        validators[component_id] = SchemaValidator(schema_path, schema=schema)

    edge_ordinal = audit["input"]["edgeSynonymOrdinal"]
    retrieval_ordinals = selected_ordinals(expected_record_count, edge_ordinal)
    retriever = SourceRecordRetriever(
        repository_root.resolve(),
        snapshot_manifest_path.resolve(),
    )
    selected_retrievals = 0
    actual_counts = {}
    semantic_count = 0

    with tempfile.TemporaryDirectory(prefix="cladovision-v2-validation-") as temp:
        database_path = Path(temp) / "references.sqlite"
        connection = sqlite3.connect(database_path)
        connection.execute(
            "CREATE TABLE records (record_id TEXT PRIMARY KEY, kind TEXT NOT NULL)"
        )
        connection.execute(
            "CREATE TABLE source_records "
            "(record_id TEXT PRIMARY KEY, record_ordinal INTEGER NOT NULL)"
        )
        connection.execute(
            "CREATE TABLE usages (record_id TEXT PRIMARY KEY, concept_id TEXT NOT NULL, "
            "placement_id TEXT)"
        )
        try:
            for component_id in (
                "source_records",
                "concepts",
                "name_usages",
                "placements",
                "external_ids",
            ):
                count = 0
                for line_number, record in read_jsonl_gzip(
                    package / components[component_id]["path"]
                ):
                    count += 1
                    try:
                        validators[component_id].validate(
                            record,
                            record_label=f"{component_id}:{line_number}",
                        )
                    except SchemaValidationError as error:
                        raise PackageValidationError(str(error)) from error
                    try:
                        connection.execute(
                            "INSERT INTO records VALUES (?, ?)",
                            (record["id"], component_id),
                        )
                    except sqlite3.IntegrityError as error:
                        raise PackageValidationError(
                            f"duplicate internal ID: {record['id']}"
                        ) from error

                    if component_id == "source_records":
                        connection.execute(
                            "INSERT INTO source_records VALUES (?, ?)",
                            (record["id"], record["recordOrdinal"]),
                        )
                        if record["recordOrdinal"] in retrieval_ordinals:
                            source = retriever.retrieve(source_locator(record))
                            selected_retrievals += 1
                            if (
                                source["fields"].get("col:ID") or None
                            ) != record["providerRecordId"]:
                                raise PackageValidationError(
                                    "source record provider ID differs from locator"
                                )
                    else:
                        source_ref = record["sourceRecordOccurrenceId"]
                        if connection.execute(
                            "SELECT 1 FROM source_records WHERE record_id = ?",
                            (source_ref,),
                        ).fetchone() is None:
                            raise PackageValidationError(
                                f"missing shared source record for {record['id']}"
                            )
                    if component_id == "name_usages":
                        if connection.execute(
                            "SELECT 1 FROM records WHERE record_id = ? "
                            "AND kind = 'concepts'",
                            (record["mappedConceptId"],),
                        ).fetchone() is None:
                            raise PackageValidationError(
                                f"missing concept reference for {record['id']}"
                            )
                        connection.execute(
                            "INSERT INTO usages VALUES (?, ?, ?)",
                            (
                                record["id"],
                                record["mappedConceptId"],
                                record["classificationPlacementId"],
                            ),
                        )
                        ordinal = connection.execute(
                            "SELECT record_ordinal FROM source_records "
                            "WHERE record_id = ?",
                            (record["sourceRecordOccurrenceId"],),
                        ).fetchone()[0]
                        if ordinal in retrieval_ordinals:
                            source_record = connection.execute(
                                "SELECT record_id FROM source_records "
                                "WHERE record_id = ?",
                                (record["sourceRecordOccurrenceId"],),
                            ).fetchone()[0]
                            locator_record = None
                            with gzip.open(
                                package / components["source_records"]["path"],
                                "rt",
                                encoding="utf-8",
                            ) as source_file:
                                for line in source_file:
                                    candidate = json.loads(line)
                                    if candidate["id"] == source_record:
                                        locator_record = candidate
                                        break
                            if locator_record is None:
                                raise PackageValidationError(
                                    "selected source record disappeared"
                                )
                            source = retriever.retrieve(source_locator(locator_record))
                            verify_projection(record, source)
                    elif component_id == "placements":
                        if connection.execute(
                            "SELECT 1 FROM records WHERE record_id = ? "
                            "AND kind = 'concepts'",
                            (record["subjectId"],),
                        ).fetchone() is None:
                            raise PackageValidationError(
                                f"missing placement concept: {record['id']}"
                            )
                        if connection.execute(
                            "SELECT 1 FROM records WHERE record_id = ? "
                            "AND kind = 'name_usages'",
                            (record["sourceNameUsageId"],),
                        ).fetchone() is None:
                            raise PackageValidationError(
                                f"missing placement usage: {record['id']}"
                            )
                    elif component_id == "external_ids":
                        if connection.execute(
                            "SELECT 1 FROM records WHERE record_id = ? "
                            "AND kind = 'name_usages'",
                            (record["subjectId"],),
                        ).fetchone() is None:
                            raise PackageValidationError(
                                f"missing external ID subject: {record['id']}"
                            )
                actual_counts[component_id] = count
                if count != components[component_id]["recordCount"]:
                    raise PackageValidationError(
                        f"component count mismatch for {component_id}"
                    )
                if count != audit["counts"][component_id]:
                    raise PackageValidationError(
                        f"audit count mismatch for {component_id}"
                    )

            missing = connection.execute(
                """
                SELECT u.record_id
                FROM usages u
                LEFT JOIN records p
                  ON p.record_id = u.placement_id
                 AND p.kind = 'placements'
                WHERE p.record_id IS NULL
                LIMIT 1
                """
            ).fetchone()
            if missing:
                raise PackageValidationError(
                    f"usage placement reference does not resolve: {missing[0]}"
                )
            connection.commit()
            validation_database_bytes = database_path.stat().st_size
        finally:
            connection.close()

    retriever.verify_source_file("NameUsage.tsv")
    if selected_retrievals != len(retrieval_ordinals):
        raise PackageValidationError(
            f"expected {len(retrieval_ordinals)} retrievals; "
            f"performed {selected_retrievals}"
        )

    comparison_counts = {}
    if v1_package is not None:
        v1_package = v1_package.resolve()
        v1_components = component_map(v1_package)
        for component_id in (
            "concepts",
            "name_usages",
            "external_ids",
            "placements",
        ):
            comparison_counts[component_id] = compare_component_with_v1(
                v1_package,
                package,
                component_id,
                v1_components,
                components,
            )
        semantic_count = compare_source_records_with_v1(
            v1_package,
            package,
            v1_components,
            components,
        )

    elapsed = time.monotonic() - started
    max_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    if platform.system() != "Darwin":
        max_rss *= 1024
    return {
        "valid": True,
        "counts": actual_counts,
        "selectedRecordRetrievals": selected_retrievals,
        "sourceSnapshotId": retriever.manifest["snapshotId"],
        "v1SemanticComparisons": comparison_counts,
        "v1SourceRecordComparisons": semantic_count,
        "validationSeconds": elapsed,
        "validationDatabaseBytes": validation_database_bytes,
        "maxRssBytes": max_rss,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("package", nargs="?", type=Path, default=DEFAULT_PACKAGE)
    parser.add_argument("--snapshot-manifest", type=Path)
    parser.add_argument("--v1", type=Path)
    args = parser.parse_args()
    try:
        result = validate_package(
            args.package,
            snapshot_manifest_path=args.snapshot_manifest or DEFAULT_SNAPSHOT_MANIFEST,
            v1_package=args.v1,
        )
    except (
        OSError,
        KeyError,
        StopIteration,
        PackageValidationError,
        SchemaValidationError,
    ) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1) from error
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

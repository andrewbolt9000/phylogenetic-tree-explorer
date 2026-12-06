#!/usr/bin/env python3
"""Stream and validate the bounded compact CoL Base registry prototype."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import platform
import resource
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

if __package__:
    from .source_record_locator import SourceRecordRetriever, deterministic_uuid
    from .taxonomy_schema_validation import (
        SchemaValidationError,
        SchemaValidator,
        item_schema,
    )
else:
    from source_record_locator import SourceRecordRetriever, deterministic_uuid
    from taxonomy_schema_validation import (
        SchemaValidationError,
        SchemaValidator,
        item_schema,
    )


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PACKAGE = ROOT / "data/taxonomy-prototypes/col-base-100k-v1"
SCHEMA_ROOT = ROOT / "data/schemas"
DEFAULT_SNAPSHOT_MANIFEST = (
    ROOT / "data/source-snapshots/catalogue-of-life-base-26.10.snapshot-manifest.json"
)
EXPECTED_RECORD_COUNT = 100_000
COMPONENT_COLLECTIONS = {
    "concepts": ("taxonomy-registry.schema.json", "concepts"),
    "name_usages": ("taxonomy-registry.schema.json", "nameUsages"),
    "external_ids": ("taxonomy-registry.schema.json", "externalIdentifiers"),
    "placements": ("classification-release.schema.json", "placements"),
}


class PackageValidationError(ValueError):
    """Raised when a package validation requirement fails."""


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_jsonl_gzip(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as source:
        for line_number, line in enumerate(source, start=1):
            if not line.strip():
                continue
            try:
                yield line_number, json.loads(line)
            except json.JSONDecodeError as error:
                raise PackageValidationError(
                    f"{path}:{line_number}: invalid JSON: {error}"
                ) from error


def insert_unique(connection: sqlite3.Connection, record_id: str, kind: str) -> None:
    try:
        connection.execute(
            "INSERT INTO records (record_id, kind) VALUES (?, ?)",
            (record_id, kind),
        )
    except sqlite3.IntegrityError as error:
        raise PackageValidationError(f"duplicate internal ID: {record_id}") from error


def exists(connection: sqlite3.Connection, record_id: str | None, kind: str) -> bool:
    if record_id is None:
        return False
    return (
        connection.execute(
            "SELECT 1 FROM records WHERE record_id = ? AND kind = ?",
            (record_id, kind),
        ).fetchone()
        is not None
    )


def selected_ordinals(expected_count: int, edge_ordinal: int) -> set[int]:
    candidates = {
        1,
        2,
        max(1, expected_count // 4),
        max(1, expected_count // 2),
        max(1, expected_count * 3 // 4),
        expected_count - 1,
        edge_ordinal,
    }
    return candidates


def verify_projection(usage: dict, source: dict) -> None:
    fields = source["fields"]
    expected_name = fields.get("col:scientificName") or fields.get("col:uninomial") or ""
    if usage["scientificName"] != expected_name:
        raise PackageValidationError("name-usage scientificName differs from its source")
    if usage.get("authorship") != (fields.get("col:authorship") or None):
        raise PackageValidationError("name-usage authorship differs from its source")
    if usage.get("rank") != (fields.get("col:rank") or None):
        raise PackageValidationError("name-usage rank differs from its source")
    if usage.get("sourceStatus") != (fields.get("col:status") or None):
        raise PackageValidationError("name-usage sourceStatus differs from its source")
    if usage.get("sourceNameStatus") != (fields.get("col:nameStatus") or None):
        raise PackageValidationError("name-usage sourceNameStatus differs from its source")
    if usage.get("sourceDatasetRecordId") != (fields.get("col:sourceID") or None):
        raise PackageValidationError("name-usage sourceDatasetRecordId differs from its source")
    if usage.get("sourceParentRecordId") != (fields.get("col:parentID") or None):
        raise PackageValidationError("name-usage source parent differs from its source")
    if usage.get("basionymSourceRecordId") != (fields.get("col:basionymID") or None):
        raise PackageValidationError("name-usage basionym differs from its source")
    if (
        usage.get("acceptedSourceRecordId")
        and usage["acceptedSourceRecordId"] != fields.get("col:parentID")
    ):
        raise PackageValidationError("synonym accepted-source target differs from source")


def validate_package(
    package: Path,
    *,
    repository_root: Path = ROOT,
    snapshot_manifest_path: Path = DEFAULT_SNAPSHOT_MANIFEST,
    expected_record_count: int = EXPECTED_RECORD_COUNT,
) -> dict:
    package = package.resolve()
    started = time.monotonic()
    manifest = json.loads((package / "manifest.json").read_text(encoding="utf-8"))
    audit = json.loads((package / "audit.json").read_text(encoding="utf-8"))
    manifest_validator = SchemaValidator(
        SCHEMA_ROOT / "taxonomy-package-manifest.schema.json"
    )
    try:
        manifest_validator.validate(manifest, record_label="package manifest")
    except SchemaValidationError as error:
        raise PackageValidationError(str(error)) from error

    expected_name_count = expected_record_count
    if audit["counts"].get("name_usages") != expected_name_count:
        raise PackageValidationError(
            f"expected exactly {expected_name_count} name usages"
        )
    if audit["counts"].get("concepts") != expected_name_count:
        raise PackageValidationError("expected one provisional concept per usage")
    if audit["counts"].get("placements") != expected_name_count:
        raise PackageValidationError("expected one placement per usage")
    if audit["counts"].get("external_ids", -1) < 0:
        raise PackageValidationError("missing external identifier count")

    components = {component["id"]: component for component in manifest["components"]}
    if set(components) != set(COMPONENT_COLLECTIONS):
        raise PackageValidationError(
            f"unexpected component set: {sorted(components)}"
        )
    for component_id, component in components.items():
        path = package / component["path"]
        if not path.is_file():
            raise PackageValidationError(f"missing component: {component['path']}")
        if path.stat().st_size != component["sizeBytes"]:
            raise PackageValidationError(f"component size mismatch: {component_id}")
        if sha256_file(path) != component["sha256"]:
            raise PackageValidationError(f"component hash mismatch: {component_id}")

    validators = {}
    for component_id, (schema_name, collection) in COMPONENT_COLLECTIONS.items():
        schema_path = SCHEMA_ROOT / schema_name
        validators[component_id] = SchemaValidator(
            schema_path,
            schema=item_schema(schema_path, collection),
        )

    classification = manifest["provenance"]["classification"]
    expected_release_id = classification["releaseId"]
    edge_ordinal = audit["input"]["edgeSynonymOrdinal"]
    if not isinstance(edge_ordinal, int):
        raise PackageValidationError("audit does not identify the synonym edge ordinal")
    retrieval_ordinals = selected_ordinals(expected_record_count, edge_ordinal)
    retriever = SourceRecordRetriever(
        repository_root.resolve(),
        snapshot_manifest_path.resolve(),
    )
    source_by_occurrence: dict[str, dict] = {}
    selected_retrievals = 0

    with tempfile.TemporaryDirectory(prefix="cladovision-compact-validation-") as temp:
        database_path = Path(temp) / "references.sqlite"
        connection = sqlite3.connect(database_path)
        connection.execute(
            "CREATE TABLE records (record_id TEXT PRIMARY KEY, kind TEXT NOT NULL)"
        )
        connection.execute(
            "CREATE TABLE usages (record_id TEXT PRIMARY KEY, concept_id TEXT NOT NULL, "
            "placement_id TEXT)"
        )
        actual_counts: dict[str, int] = {}
        try:
            for component_id in (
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

                    locator = record["sourceLocator"]
                    expected_occurrence = deterministic_uuid(
                        "source-occurrence",
                        (
                            f"{locator['sourceSnapshotId']}:{locator['sourceFile']}:"
                            f"{locator['recordOrdinal']}"
                        ),
                    )
                    if locator["recordOccurrenceId"] != expected_occurrence:
                        raise PackageValidationError(
                            f"unstable occurrence identity in {component_id}"
                        )
                    insert_unique(connection, record["id"], component_id)

                    if component_id == "concepts":
                        if record.get("sourceExtinctValue") not in (
                            None,
                            "",
                            "true",
                            "false",
                            "1",
                            "0",
                        ):
                            raise PackageValidationError(
                                "unexpected CoL extinct source value"
                            )
                    elif component_id == "name_usages":
                        if not exists(
                            connection, record.get("mappedConceptId"), "concepts"
                        ):
                            raise PackageValidationError(
                                f"missing concept reference for {record['id']}"
                            )
                        if record.get("acceptedNameUsageId") is not None and not exists(
                            connection,
                            record["acceptedNameUsageId"],
                            "name_usages",
                        ):
                            raise PackageValidationError(
                                f"missing accepted usage reference for {record['id']}"
                            )
                        connection.execute(
                            "INSERT INTO usages VALUES (?, ?, ?)",
                            (
                                record["id"],
                                record["mappedConceptId"],
                                record.get("classificationPlacementId"),
                            ),
                        )
                        ordinal = locator["recordOrdinal"]
                        if ordinal in retrieval_ordinals:
                            source = retriever.retrieve(locator)
                            verify_projection(record, source)
                            source_by_occurrence[locator["recordOccurrenceId"]] = source
                            selected_retrievals += 1
                    elif component_id == "placements":
                        if not exists(connection, record["subjectId"], "concepts"):
                            raise PackageValidationError(
                                f"missing placement concept reference: {record['id']}"
                            )
                        if not exists(
                            connection, record["sourceNameUsageId"], "name_usages"
                        ):
                            raise PackageValidationError(
                                f"missing placement usage reference: {record['id']}"
                            )
                        if record.get("classificationReleaseId") != expected_release_id:
                            raise PackageValidationError(
                                f"unexpected classification release: {record['id']}"
                            )
                        if record.get("parentPlacementId") is not None and not exists(
                            connection,
                            record["parentPlacementId"],
                            "placements",
                        ):
                            raise PackageValidationError(
                                f"missing parent placement reference: {record['id']}"
                            )
                    elif component_id == "external_ids":
                        subject_kind = (
                            "name_usages"
                            if record["subjectType"] == "name_usage"
                            else "concepts"
                        )
                        if not exists(connection, record["subjectId"], subject_kind):
                            raise PackageValidationError(
                                f"missing external-ID subject: {record['id']}"
                            )
                        if locator["recordOccurrenceId"] in source_by_occurrence:
                            original = source_by_occurrence[
                                locator["recordOccurrenceId"]
                            ]["fields"].get(record["sourceField"])
                            if original != record["externalId"]:
                                raise PackageValidationError(
                                    "external ID projection differs from source field"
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

            missing_placements = connection.execute(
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
            if missing_placements:
                raise PackageValidationError(
                    f"usage placement reference does not resolve: {missing_placements[0]}"
                )
            connection.commit()
            validation_database_bytes = database_path.stat().st_size
        finally:
            connection.close()

    retriever.verify_source_file("NameUsage.tsv")
    if selected_retrievals != len(retrieval_ordinals):
        raise PackageValidationError(
            f"expected {len(retrieval_ordinals)} selected retrievals; "
            f"performed {selected_retrievals}"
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
        "validationSeconds": elapsed,
        "validationDatabaseBytes": validation_database_bytes,
        "maxRssBytes": max_rss,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("package", nargs="?", type=Path, default=DEFAULT_PACKAGE)
    parser.add_argument("--snapshot-manifest", type=Path)
    args = parser.parse_args()
    try:
        result = validate_package(
            args.package,
            snapshot_manifest_path=args.snapshot_manifest or DEFAULT_SNAPSHOT_MANIFEST,
        )
    except (OSError, KeyError, PackageValidationError, SchemaValidationError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1) from error
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

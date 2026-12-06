#!/usr/bin/env python3
"""Stream-validate and publish the normalized multi-source tetrapod registry."""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import platform
import resource
import shutil
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

if __package__:
    from .build_multi_source_tetrapod_registry import (
        DEFAULT_OUTPUT,
        SOURCE_DEFINITIONS,
        canonical_hash,
        iter_xlsx_main_rows,
    )
    from .source_record_locator import SourceRecordRetriever
    from .taxonomy_schema_validation import (
        SchemaValidationError,
        SchemaValidator,
        definition_schema,
    )
    from .validate_compact_col_base_registry import (
        PackageValidationError,
        read_jsonl_gzip,
        sha256_file,
    )
else:
    from build_multi_source_tetrapod_registry import (
        DEFAULT_OUTPUT,
        SOURCE_DEFINITIONS,
        canonical_hash,
        iter_xlsx_main_rows,
    )
    from source_record_locator import SourceRecordRetriever
    from taxonomy_schema_validation import (
        SchemaValidationError,
        SchemaValidator,
        definition_schema,
    )
    from validate_compact_col_base_registry import (
        PackageValidationError,
        read_jsonl_gzip,
        sha256_file,
    )


ROOT = Path(__file__).resolve().parents[1]
SCHEMA_ROOT = ROOT / "data/schemas"
RECORD_SCHEMA = SCHEMA_ROOT / "tetrapod-registry-records.schema.json"
SOURCE_SCHEMA = SCHEMA_ROOT / "tetrapod-registry-source-record.schema.json"
COMPONENT_KIND_DEFINITION = {
    "source-records": None,
    "concepts": "concept",
    "name-usages": "usage",
    "external-identifiers": "externalIdentifier",
    "placements": "placement",
    "candidate-correspondences": "candidate",
    "synonym-candidate-correspondences": "synonymCandidate",
}


def component_type(component: dict) -> str:
    name = Path(component["path"]).name
    return name.removesuffix(".jsonl.gz")


def source_manifest(provider_key: str) -> Path:
    return ROOT / SOURCE_DEFINITIONS[provider_key]["manifest"]


def provider_key(record: dict) -> str:
    for key, definition in SOURCE_DEFINITIONS.items():
        if (
            definition["provider"] == record["provider"]
            and definition["release"] != "<unused>"
        ):
            return key
    raise PackageValidationError(
        f"unknown provider/release in source record: "
        f"{record['provider']} / {record['providerRelease']}"
    )


def verify_manifest_components(package: Path, manifest: dict) -> dict[str, dict]:
    components = {component["id"]: component for component in manifest["components"]}
    for component_id, component in components.items():
        path = package / component["path"]
        if not path.is_file():
            raise PackageValidationError(f"missing component: {component['path']}")
        if path.stat().st_size != component["sizeBytes"]:
            raise PackageValidationError(f"component size mismatch: {component_id}")
        if sha256_file(path) != component["sha256"]:
            raise PackageValidationError(f"component hash mismatch: {component_id}")
    return components


def retrieve_source_record(source: dict) -> dict:
    key = provider_key(source)
    manifest_path = source_manifest(key)
    retriever = SourceRecordRetriever(ROOT, manifest_path)
    source_path, _ = retriever.verify_source_file(source["sourceFile"])
    coordinate = source["coordinate"]
    if coordinate["kind"] == "byte_range":
        with source_path.open("rb") as raw_source:
            raw_source.seek(coordinate["byteOffset"])
            raw = raw_source.read(coordinate["byteLength"])
        if len(raw) != coordinate["byteLength"]:
            raise PackageValidationError("source byte-range retrieval was truncated")
        if hashlib.sha256(raw).hexdigest() != source["sourceRecordSha256"]:
            raise PackageValidationError("source byte-range record hash mismatch")
        delimiter = "\t" if source_path.suffix.lower() == ".tsv" else ","
        with source_path.open("r", encoding="utf-8-sig", newline="") as parsed:
            header = next(csv.reader(parsed, delimiter=delimiter, quotechar='"'))
        rows = list(csv.reader(
            io.StringIO(raw.decode("utf-8"), newline=""),
            delimiter=delimiter,
            quotechar='"',
        ))
        if len(rows) != 1:
            raise PackageValidationError(
                "byte-range source locator did not contain one logical record"
            )
        fields = (
            dict(zip(header, rows[0]))
            if len(rows[0]) == len(header)
            else {}
        )
        return {"fields": fields, "malformed": len(rows[0]) != len(header)}
    if coordinate["kind"] == "xlsx_row":
        for item in iter_xlsx_main_rows(source_path, coordinate["worksheet"]):
            if item["rowNumber"] != coordinate["rowNumber"]:
                continue
            if item["worksheetPart"] != coordinate["worksheetPart"]:
                raise PackageValidationError("XLSX worksheet part mismatch")
            if canonical_hash(item["fields"]) != source["sourceRecordSha256"]:
                raise PackageValidationError("XLSX source record hash mismatch")
            return {"fields": item["fields"], "malformed": False}
        raise PackageValidationError("XLSX source row was not found")
    raise PackageValidationError("unsupported source locator coordinate")


def validator_for(component_type: str) -> SchemaValidator:
    if component_type == "source-records":
        return SchemaValidator(SOURCE_SCHEMA)
    definition = COMPONENT_KIND_DEFINITION[component_type]
    if definition is None:
        raise PackageValidationError(f"unknown component type: {component_type}")
    return SchemaValidator(
        RECORD_SCHEMA,
        schema=definition_schema(RECORD_SCHEMA, definition),
    )


def verify_all_byte_locators(connection: sqlite3.Connection) -> dict[str, int]:
    verified = {key: 0 for key in SOURCE_DEFINITIONS}
    rows = connection.execute(
        "SELECT provider_key, source_json FROM source_records ORDER BY "
        "provider_key, json_extract(source_json, '$.sourceFile'), "
        "json_extract(source_json, '$.coordinate.byteOffset')"
    )
    open_handles: dict[str, object] = {}
    try:
        for key, encoded in rows:
            source = json.loads(encoded)
            if source["coordinate"]["kind"] != "byte_range":
                continue
            file_key = f"{key}:{source['sourceFile']}"
            handle = open_handles.get(file_key)
            if handle is None:
                retriever = SourceRecordRetriever(ROOT, source_manifest(key))
                path, _ = retriever.verify_source_file(source["sourceFile"])
                handle = path.open("rb")
                open_handles[file_key] = handle
            coordinate = source["coordinate"]
            handle.seek(coordinate["byteOffset"])
            raw = handle.read(coordinate["byteLength"])
            if len(raw) != coordinate["byteLength"]:
                raise PackageValidationError(
                    f"truncated byte-range locator: {source['id']}"
                )
            if hashlib.sha256(raw).hexdigest() != source["sourceRecordSha256"]:
                raise PackageValidationError(
                    f"byte-range hash mismatch: {source['id']}"
                )
            verified[key] += 1
    finally:
        for handle in open_handles.values():
            handle.close()
    return verified


def verify_all_xlsx_locators(
    connection: sqlite3.Connection,
) -> tuple[dict[str, int], dict[str, int]]:
    verified = {key: 0 for key in SOURCE_DEFINITIONS}
    empty_rows = {key: 0 for key in SOURCE_DEFINITIONS}
    for key in ("avilist", "reptile_database"):
        source_path = ROOT / SOURCE_DEFINITIONS[key]["file"]
        expected = {}
        for encoded, in_rows in connection.execute(
            """
            SELECT source_json, 1
            FROM source_records
            WHERE provider_key = ?
            ORDER BY json_extract(source_json, '$.coordinate.rowNumber')
            """,
            (key,),
        ):
            del in_rows
            source = json.loads(encoded)
            expected[source["coordinate"]["rowNumber"]] = source
        table = SOURCE_DEFINITIONS[key]["table"]
        for item in iter_xlsx_main_rows(source_path, table):
            source = expected.pop(item["rowNumber"], None)
            if source is None:
                if not any(
                    value not in (None, "")
                    for value in item["fields"].values()
                ):
                    empty_rows[key] += 1
                continue
            if (
                item["worksheetPart"]
                != source["coordinate"]["worksheetPart"]
                or canonical_hash(item["fields"]) != source["sourceRecordSha256"]
            ):
                raise PackageValidationError(
                    f"XLSX locator/hash mismatch: {source['id']}"
                )
            verified[key] += 1
        if expected:
            sample = next(iter(expected.values()))
            raise PackageValidationError(
                f"XLSX source row not found: {sample['id']}"
            )
    return verified, empty_rows


def component_provider(component: dict) -> str:
    parts = Path(component["path"]).parts
    if len(parts) >= 2 and parts[1] in SOURCE_DEFINITIONS:
        return parts[1]
    return "reconciliation"


def validate_registry(package: Path) -> dict:
    package = package.resolve()
    started = time.monotonic()
    manifest_path = package / "manifest.json"
    audit_path = package / "audit.json"
    if not manifest_path.is_file() or not audit_path.is_file():
        raise PackageValidationError("staging package lacks manifest or audit")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    SchemaValidator(
        SCHEMA_ROOT / "taxonomy-package-manifest.schema.json"
    ).validate(manifest, record_label="registry manifest")
    components = verify_manifest_components(package, manifest)
    component_groups = {
        component_type: [
            component
            for component in components.values()
            if globals()["component_type"](component) == component_type
        ]
        for component_type in COMPONENT_KIND_DEFINITION
    }
    counts = {kind: 0 for kind in COMPONENT_KIND_DEFINITION}
    source_examples: dict[str, dict] = {}
    first_last: dict[str, list[dict]] = {}
    selected_retrievals: dict[str, int] = {key: 0 for key in SOURCE_DEFINITIONS}
    provider_counts = {
        key: {
            "source_records": 0,
            "concepts": 0,
            "name_usages": 0,
            "placements": 0,
            "external_identifiers": 0,
            "candidate_references": 0,
            "statusCounts": {},
            "missingProviderIds": 0,
            "duplicateProviderIds": 0,
        }
        for key in SOURCE_DEFINITIONS
    }

    with tempfile.TemporaryDirectory(prefix="cladovision-registry-validation-") as temp:
        database_path = Path(temp) / "references.sqlite"
        connection = sqlite3.connect(database_path)
        connection.execute("PRAGMA journal_mode=WAL")
        connection.executescript(
            """
            CREATE TABLE source_records (
              id TEXT PRIMARY KEY,
              provider_key TEXT NOT NULL,
              provider_record_id TEXT,
              component_path TEXT NOT NULL,
              source_json TEXT NOT NULL
            );
            CREATE INDEX source_provider_id
              ON source_records(provider_key, provider_record_id);
            CREATE TABLE records (
              id TEXT PRIMARY KEY,
              kind TEXT NOT NULL,
              provider_key TEXT NOT NULL
            );
            CREATE TABLE usage_links (
              id TEXT PRIMARY KEY,
              concept_id TEXT,
              placement_id TEXT,
              provider_key TEXT NOT NULL
            );
            """
        )

        # Shared source records are indexed first.
        for component in component_groups["source-records"]:
            key = component_provider(component)
            validator = validator_for("source-records")
            for line, record in read_jsonl_gzip(package / component["path"]):
                counts["source-records"] += 1
                provider_counts[key]["source_records"] += 1
                try:
                    validator.validate(
                        record, record_label=f"source-records:{line}"
                    )
                except SchemaValidationError as error:
                    raise PackageValidationError(str(error)) from error
                try:
                    connection.execute(
                        "INSERT INTO source_records VALUES (?, ?, ?, ?, ?)",
                        (
                            record["id"],
                            key,
                            record["providerRecordId"],
                            component["path"],
                            json.dumps(record, sort_keys=True, separators=(",", ":")),
                        ),
                    )
                except sqlite3.IntegrityError as error:
                    raise PackageValidationError(
                        f"duplicate source occurrence: {record['id']}"
                    ) from error
                if record["providerRecordId"] is None:
                    provider_counts[key]["missingProviderIds"] += 1
                pair = first_last.setdefault(key, [])
                if len(pair) == 0:
                    pair.append(record)
                elif len(pair) == 1:
                    pair.append(record)
                else:
                    pair[1] = record

        for key, examples in first_last.items():
            for source in examples:
                retrieved = retrieve_source_record(source)
                selected_retrievals[key] += 1
                if (
                    key == "mdd"
                    and (retrieved["fields"].get("id") or retrieved["fields"].get("MDD_syn_ID"))
                    != source["providerRecordId"]
                ):
                    raise PackageValidationError(
                        "MDD source locator/provider ID mismatch"
                    )

        all_byte_retrievals = verify_all_byte_locators(connection)
        all_xlsx_retrievals, ignored_empty_rows = verify_all_xlsx_locators(
            connection
        )
        selected_retrievals = {
            key: all_byte_retrievals[key] + all_xlsx_retrievals[key]
            for key in SOURCE_DEFINITIONS
        }

        for key in provider_counts:
            duplicate_count = connection.execute(
                """
                SELECT COUNT(*) FROM (
                  SELECT provider_record_id
                  FROM source_records
                  WHERE provider_key = ? AND provider_record_id IS NOT NULL
                  GROUP BY provider_record_id
                  HAVING COUNT(*) > 1
                )
                """,
                (key,),
            ).fetchone()[0]
            provider_counts[key]["duplicateProviderIds"] = duplicate_count

        for kind in ("concepts", "name-usages", "placements", "external-identifiers"):
            validator = validator_for(kind)
            definition = COMPONENT_KIND_DEFINITION[kind]
            for component in component_groups[kind]:
                key = component_provider(component)
                for line, record in read_jsonl_gzip(package / component["path"]):
                    counts[kind] += 1
                    try:
                        validator.validate(record, record_label=f"{definition}:{line}")
                    except SchemaValidationError as error:
                        raise PackageValidationError(str(error)) from error
                    if connection.execute(
                        "SELECT 1 FROM source_records WHERE id = ?",
                        (record["sourceRecordOccurrenceId"],),
                    ).fetchone() is None:
                        raise PackageValidationError(
                            f"missing shared source record for {record['id']}"
                        )
                    try:
                        connection.execute(
                            "INSERT INTO records VALUES (?, ?, ?)",
                            (record["id"], kind, key),
                        )
                    except sqlite3.IntegrityError as error:
                        raise PackageValidationError(
                            f"duplicate derived ID: {record['id']}"
                        ) from error
                    plural = {
                        "name-usages": "name_usages",
                        "external-identifiers": "external_identifiers",
                    }.get(kind, kind)
                    provider_counts[key][plural] += 1
                    if kind == "name-usages":
                        status_key = record["sourceStatus"]
                        status_counts = provider_counts[key]["statusCounts"]
                        status_counts[status_key] = status_counts.get(status_key, 0) + 1
                        connection.execute(
                            "INSERT INTO usage_links VALUES (?, ?, ?, ?)",
                            (
                                record["id"],
                                record["mappedConceptId"],
                                record["classificationPlacementId"],
                                key,
                            ),
                        )
                    elif kind == "external-identifiers":
                        pass

        # Resolve record references after all four logical record sets are indexed.
        for usage_id, concept_id, placement_id in connection.execute(
            "SELECT id, concept_id, placement_id FROM usage_links"
        ):
            if concept_id is not None and connection.execute(
                "SELECT 1 FROM records WHERE id = ? AND kind = 'concepts'",
                (concept_id,),
            ).fetchone() is None:
                raise PackageValidationError(
                    f"name usage concept target does not resolve: {usage_id}"
                )
            if placement_id is not None and connection.execute(
                "SELECT 1 FROM records WHERE id = ? AND kind = 'placements'",
                (placement_id,),
            ).fetchone() is None:
                raise PackageValidationError(
                    f"name usage placement target does not resolve: {usage_id}"
                )
        for component in component_groups["placements"]:
            for _, record in read_jsonl_gzip(package / component["path"]):
                if record["subjectId"] != record["sourceNameUsageId"]:
                    target_kind = (
                        "concepts"
                        if record["subjectType"] == "taxon"
                        else "name-usages"
                    )
                    if connection.execute(
                        "SELECT 1 FROM records WHERE id = ? AND kind = ?",
                        (record["subjectId"], target_kind),
                    ).fetchone() is None:
                        raise PackageValidationError(
                            f"placement subject does not resolve: {record['id']}"
                        )
                if connection.execute(
                    "SELECT 1 FROM records WHERE id = ? AND kind = 'name-usages'",
                    (record["sourceNameUsageId"],),
                ).fetchone() is None:
                    raise PackageValidationError(
                        f"placement source usage does not resolve: {record['id']}"
                    )
                if (
                    record["parentPlacementId"] is not None
                    and connection.execute(
                        "SELECT 1 FROM records WHERE id = ? AND kind = 'placements'",
                        (record["parentPlacementId"],),
                    ).fetchone() is None
                ):
                    raise PackageValidationError(
                        f"placement parent does not resolve: {record['id']}"
                    )
        for component in component_groups["external-identifiers"]:
            for _, record in read_jsonl_gzip(package / component["path"]):
                expected = (
                    "concepts"
                    if record["subjectType"] == "taxon"
                    else "name-usages"
                )
                if connection.execute(
                    "SELECT 1 FROM records WHERE id = ? AND kind = ?",
                    (record["subjectId"], expected),
                ).fetchone() is None:
                    raise PackageValidationError(
                        f"external identifier subject does not resolve: {record['id']}"
                    )

        validator = validator_for("candidate-correspondences")
        for component in component_groups["candidate-correspondences"]:
            for line, record in read_jsonl_gzip(package / component["path"]):
                counts["candidate-correspondences"] += 1
                try:
                    validator.validate(record, record_label=f"candidate:{line}")
                except SchemaValidationError as error:
                    raise PackageValidationError(str(error)) from error
                for usage_ref in (
                    record["sourceNameUsageId"],
                    record["candidateNameUsageId"],
                ):
                    if connection.execute(
                        "SELECT 1 FROM records WHERE id = ? AND kind = 'name-usages'",
                        (usage_ref,),
                    ).fetchone() is None:
                        raise PackageValidationError(
                            f"candidate usage reference does not resolve: {usage_ref}"
                        )
                    provider_key_row = connection.execute(
                        "SELECT provider_key FROM records WHERE id = ?",
                        (usage_ref,),
                    ).fetchone()[0]
                    provider_counts[provider_key_row]["candidate_references"] += 1

        validator = validator_for("synonym-candidate-correspondences")
        for component in component_groups["synonym-candidate-correspondences"]:
            for line, record in read_jsonl_gzip(package / component["path"]):
                counts["synonym-candidate-correspondences"] += 1
                try:
                    validator.validate(
                        record, record_label=f"synonym-candidate:{line}"
                    )
                except SchemaValidationError as error:
                    raise PackageValidationError(str(error)) from error
                for usage_ref in (
                    record["synonymUsageId"],
                    record["synonymAcceptedUsageId"],
                    record["candidateAcceptedUsageId"],
                ):
                    if connection.execute(
                        "SELECT 1 FROM records WHERE id = ? "
                        "AND kind = 'name-usages'",
                        (usage_ref,),
                    ).fetchone() is None:
                        raise PackageValidationError(
                            f"synonym candidate usage reference does not resolve: "
                            f"{usage_ref}"
                        )
                for concept_ref in (
                    record["synonymTargetConceptId"],
                    record["candidateAcceptedConceptId"],
                ):
                    if connection.execute(
                        "SELECT 1 FROM records WHERE id = ? "
                        "AND kind = 'concepts'",
                        (concept_ref,),
                    ).fetchone() is None:
                        raise PackageValidationError(
                            f"synonym candidate concept reference does not resolve: "
                            f"{concept_ref}"
                        )
                for occurrence_ref in (
                    record["evidence"]["synonymSourceRecordOccurrenceId"],
                    record["evidence"]["synonymTargetSourceRecordOccurrenceId"],
                    record["evidence"]["candidateSourceRecordOccurrenceId"],
                ):
                    if connection.execute(
                        "SELECT 1 FROM source_records WHERE id = ?",
                        (occurrence_ref,),
                    ).fetchone() is None:
                        raise PackageValidationError(
                            f"synonym candidate source occurrence does not resolve: "
                            f"{occurrence_ref}"
                        )

        connection.commit()
        validation_database_bytes = database_path.stat().st_size

    actual_component_counts = {
        component["id"]: component["recordCount"]
        for component in components.values()
    }
    for kind, actual in counts.items():
        expected = sum(
            value
            for component_id, value in actual_component_counts.items()
            if kind in component_id
        )
        if kind == "name-usages":
            expected = sum(
                component["recordCount"]
                for component in component_groups[kind]
            )
        if kind == "candidate-correspondences":
            expected = sum(
                component["recordCount"]
                for component in component_groups[kind]
            )
        if actual != expected:
            raise PackageValidationError(
                f"component count mismatch for {kind}: {actual} != {expected}"
            )

    max_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    if platform.system() != "Darwin":
        max_rss *= 1024
    elapsed = time.monotonic() - started
    report = {
        "schemaVersion": audit.get("schemaVersion", "1.0"),
        "valid": True,
        "builderVersion": audit["builderVersion"],
        "registrySnapshotId": manifest["registrySnapshotId"],
        "counts": counts,
        "providerCounts": provider_counts,
        "selectedSourceRetrievals": selected_retrievals,
        "ignoredEmptyWorksheetRows": ignored_empty_rows,
        "sourceSnapshotIds": {
            key: manifest["sourceSnapshotManifests"][key]["snapshotId"]
            for key in SOURCE_DEFINITIONS
        },
        "exclusions": manifest["provenance"]["excluded"],
        "validationSeconds": elapsed,
        "validationDatabaseBytes": validation_database_bytes,
        "maxRssBytes": max_rss,
    }
    (package / "validation-report.json").write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return report


def publish(package: Path, output: Path) -> None:
    output = output.resolve()
    if output.exists():
        raise FileExistsError(f"published output already exists: {output}")
    checkpoints = package / "checkpoints"
    if checkpoints.exists():
        shutil.rmtree(checkpoints)
    for relative_path in (
        "build-index.sqlite",
        "build-index.sqlite-wal",
        "build-index.sqlite-shm",
    ):
        path = package / relative_path
        if path.exists():
            path.unlink()
    os.replace(package, output)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "package",
        type=Path,
        help="staging package to validate",
    )
    parser.add_argument(
        "--publish",
        type=Path,
        help="atomically publish validated staging to this final path",
    )
    args = parser.parse_args()
    try:
        report = validate_registry(args.package)
        if args.publish:
            publish(args.package, args.publish)
            report["publishedPath"] = str(args.publish.resolve())
    except (
        OSError,
        KeyError,
        StopIteration,
        PackageValidationError,
        SchemaValidationError,
    ) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1) from error
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

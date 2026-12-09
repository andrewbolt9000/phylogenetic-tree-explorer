#!/usr/bin/env python3
"""Build the normalized multi-source CoL/MDD/AviList/Reptile tetrapod registry."""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import time
import uuid
import zipfile
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree

if __package__:
    from .build_compact_col_base_registry import (
        GzipJsonlWriter,
        normalized_extinct,
        normalized_status,
    )
    from .source_record_locator import (
        ParsedSourceRecord,
        SourceRecordRetriever,
        deterministic_uuid,
        iter_delimited_records,
        sha256_file,
        source_record_locator,
    )
else:
    from build_compact_col_base_registry import (
        GzipJsonlWriter,
        normalized_extinct,
        normalized_status,
    )
    from source_record_locator import (
        ParsedSourceRecord,
        SourceRecordRetriever,
        deterministic_uuid,
        iter_delimited_records,
        sha256_file,
        source_record_locator,
    )


csv.field_size_limit(sys.maxsize)
ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "data/taxonomy-registry-tetrapod-multi-source-v1-col-parser-repair-hybrid-identity-v1"
DEFAULT_IDENTITY_SOURCE = ROOT / "data/taxonomy-registry-tetrapod-multi-source-v1"
FIXED_CREATED_AT = "2026-12-01T00:00:00Z"
BUILDER_VERSION = "multi-source-tetrapod-registry-builder-v3-col-parser-repair-hybrid-identity"
IDENTITY_POLICY_VERSION = "cladovision-hybrid-source-identity-v1"
SCHEMA_VERSION = "1.0"
TETRAPOD_CLASSES = {"Mammalia", "Aves", "Reptilia", "Amphibia"}
COL_BOUNDARY_IDS = {"6224G", "V2", "RP", "PH", "9CK8W"}  # class roots + Tetrapoda
MINIMUM_FREE_BYTES = 2 * 1024**3

SOURCE_DEFINITIONS = {
    "col_base": {
        "provider": "Catalogue of Life",
        "release": "COL26.10 Base, dataset 316595",
        "manifest": "data/source-snapshots/catalogue-of-life-base-26.10.snapshot-manifest.json",
        "file": "data/initial_lists/raw_source/catalogueoflife_small/NameUsage.tsv",
        "sourceFile": "NameUsage.tsv",
        "table": "NameUsage.tsv",
    },
    "mdd": {
        "provider": "Mammal Diversity Database",
        "release": "MDD v2.5",
        "manifest": "data/source-snapshots/mdd-v2.5.snapshot-manifest.json",
        "species": "data/initial_lists/raw_source/MDD/MDD_v2.5_6904species.csv",
        "synonyms": "data/initial_lists/raw_source/MDD/Species_Syn_Current_v2.5.csv",
    },
    "avilist": {
        "provider": "AviList",
        "release": "AviList v2026",
        "manifest": "data/source-snapshots/avilist-v2026.snapshot-manifest.json",
        "file": "data/initial_lists/raw_source/AviList-v2026-20Oct2026-short-version.xlsx",
        "sourceFile": "AviList-v2026-20Oct2026-short-version.xlsx",
        "table": "AviList v2026",
    },
    "reptile_database": {
        "provider": "Reptile Database",
        "release": "Reptile Database 2026-10-01",
        "manifest": "data/source-snapshots/reptile-database-2026.snapshot-manifest.json",
        "file": "data/initial_lists/raw_source/reptile_checklist_2026_10.xlsx",
        "sourceFile": "reptile_checklist_2026_10.xlsx",
        "table": "reptile checklist Oct 2026",
    },
}


def canonical_hash(value: dict | list | str) -> str:
    data = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def display_path(path: Path) -> str:
    resolved = path.resolve()
    try:
        return str(resolved.relative_to(ROOT))
    except ValueError:
        return str(resolved)


def norm_name(value: str | None) -> str:
    return " ".join((value or "").casefold().split())


def norm_authorship(value: str | None) -> str:
    return " ".join((value or "").casefold().replace(".", "").split())


def source_occurrence_id(snapshot_id: str, source_file: str, ordinal: int) -> str:
    return deterministic_uuid(
        "source-occurrence", f"{snapshot_id}:{source_file}:{ordinal}"
    )


def classification_ids(source_key: str, manifest: dict) -> tuple[str, str]:
    classification = deterministic_uuid(
        "classification", f"{BUILDER_VERSION}:{source_key}:{manifest['snapshotId']}"
    )
    release = deterministic_uuid(
        "classification-release",
        f"{BUILDER_VERSION}:{source_key}:{manifest['snapshotId']}:{manifest['release']}",
    )
    return classification, release


def create_writers(staging: Path, source_key: str) -> dict[str, GzipJsonlWriter]:
    paths = {
        kind: staging / "components" / source_key / f"{name}.jsonl.gz"
        for kind, name in {
            "source_records": "source-records",
            "concepts": "concepts",
            "name_usages": "name-usages",
            "external_ids": "external-identifiers",
            "placements": "placements",
        }.items()
    }
    for path in paths.values():
        path.parent.mkdir(parents=True, exist_ok=True)
    return {kind: GzipJsonlWriter(path) for kind, path in paths.items()}


def source_record(
    definition: dict,
    manifest: dict,
    occurrence_id: str,
    provider_record_id: str | None,
    ordinal: int,
    coordinate: dict,
    record_hash: str,
) -> dict:
    return {
        "id": occurrence_id,
        "sourceSnapshotId": manifest["snapshotId"],
        "provider": manifest["provider"],
        "providerRelease": manifest["release"],
        "sourceFile": definition["sourceFile"],
        "sourceTable": definition["table"],
        "providerRecordId": provider_record_id,
        "recordOrdinal": ordinal,
        "coordinate": coordinate,
        "sourceRecordSha256": record_hash,
        "provenanceMethod": BUILDER_VERSION,
    }


def setup_index(path: Path) -> sqlite3.Connection:
    connection = sqlite3.connect(path)
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA synchronous=NORMAL")
    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS record_index (
          provider TEXT NOT NULL,
          source_record_id TEXT,
          occurrence_id TEXT PRIMARY KEY,
          usage_id TEXT,
          concept_id TEXT,
          placement_id TEXT,
          status TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS record_provider_id
          ON record_index(provider, source_record_id);
        CREATE TABLE IF NOT EXISTS match_index (
          provider TEXT NOT NULL,
          usage_id TEXT NOT NULL,
          concept_id TEXT NOT NULL,
          name_key TEXT NOT NULL,
          author_key TEXT,
          rank_key TEXT,
          external_key TEXT,
          original_name TEXT NOT NULL,
          original_authorship TEXT,
          original_rank TEXT
        );
        CREATE INDEX IF NOT EXISTS match_name ON match_index(name_key);
        CREATE INDEX IF NOT EXISTS match_external ON match_index(external_key);
        CREATE TABLE IF NOT EXISTS prior_identity (
          source_snapshot_id TEXT NOT NULL,
          source_file TEXT NOT NULL,
          record_ordinal INTEGER NOT NULL,
          record_hash TEXT NOT NULL,
          source_occurrence_id TEXT NOT NULL,
          usage_id TEXT NOT NULL,
          concept_id TEXT,
          placement_id TEXT NOT NULL,
          PRIMARY KEY (
            source_snapshot_id, source_file, record_ordinal, record_hash
          )
        );
        CREATE TABLE IF NOT EXISTS allocated_identity (
          kind TEXT NOT NULL,
          identity_id TEXT NOT NULL,
          occurrence_id TEXT NOT NULL,
          PRIMARY KEY (kind, identity_id)
        );
        """
    )
    return connection


def _read_package_component(package: Path, manifest: dict, component_path: str):
    component = next(
        (
            item for item in manifest.get("components", [])
            if item.get("path") == component_path
        ),
        None,
    )
    if component is None:
        raise ValueError(f"prior package manifest is missing {component_path}")
    path = package / component_path
    if (
        not path.is_file()
        or path.stat().st_size != component.get("sizeBytes")
        or sha256_file(path) != component.get("sha256")
    ):
        raise ValueError(f"prior package component failed integrity checks: {component_path}")
    with gzip.open(path, "rt", encoding="utf-8") as source:
        for line in source:
            if line.strip():
                yield json.loads(line)


def load_prior_identities(connection: sqlite3.Connection, package: Path) -> int:
    """Load prior IDs keyed only by complete source identity evidence."""
    manifest_path = package / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"prior identity package is missing manifest: {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS prior_occurrences (
          id TEXT PRIMARY KEY,
          source_snapshot_id TEXT NOT NULL,
          source_file TEXT NOT NULL,
          record_ordinal INTEGER NOT NULL,
          record_hash TEXT NOT NULL,
          usage_id TEXT,
          concept_id TEXT,
          placement_id TEXT
        )
        """
    )
    connection.execute("DELETE FROM prior_occurrences")
    connection.execute("DELETE FROM prior_identity")
    for source_key in SOURCE_DEFINITIONS:
        prefix = f"components/{source_key}/"
        for record in _read_package_component(
            package, manifest, prefix + "source-records.jsonl.gz"
        ):
            coordinate = record.get("coordinate") or {}
            if coordinate.get("kind") not in {"byte_range", "xlsx_row"}:
                raise ValueError("prior source record has unsupported coordinates")
            connection.execute(
                """
                INSERT INTO prior_occurrences
                (id, source_snapshot_id, source_file, record_ordinal, record_hash)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    record["id"],
                    record["sourceSnapshotId"],
                    record["sourceFile"],
                    record["recordOrdinal"],
                    record["sourceRecordSha256"],
                ),
            )
        for record in _read_package_component(
            package, manifest, prefix + "name-usages.jsonl.gz"
        ):
            connection.execute(
                "UPDATE prior_occurrences SET usage_id = ? WHERE id = ?",
                (record["id"], record["sourceRecordOccurrenceId"]),
            )
        for record in _read_package_component(
            package, manifest, prefix + "concepts.jsonl.gz"
        ):
            connection.execute(
                "UPDATE prior_occurrences SET concept_id = ? WHERE id = ?",
                (record["id"], record["sourceRecordOccurrenceId"]),
            )
        for record in _read_package_component(
            package, manifest, prefix + "placements.jsonl.gz"
        ):
            connection.execute(
                "UPDATE prior_occurrences SET placement_id = ? WHERE id = ?",
                (record["id"], record["sourceRecordOccurrenceId"]),
            )
    connection.execute(
        """
        INSERT OR REPLACE INTO prior_identity
        SELECT source_snapshot_id, source_file, record_ordinal, record_hash,
               id, usage_id, concept_id, placement_id
        FROM prior_occurrences
        WHERE usage_id IS NOT NULL AND placement_id IS NOT NULL
        """
    )
    incomplete = connection.execute(
        """
        SELECT COUNT(*) FROM prior_occurrences
        WHERE usage_id IS NULL OR placement_id IS NULL
        """
    ).fetchone()[0]
    if incomplete:
        raise ValueError(
            f"prior identity package contains {incomplete} source records "
            "without usage or placement references"
        )
    return connection.execute("SELECT COUNT(*) FROM prior_identity").fetchone()[0]


def identity_ids(
    connection: sqlite3.Connection,
    manifest: dict,
    source_file: str,
    ordinal: int,
    record_hash: str,
    locator_occurrence_id: str,
    *,
    needs_concept: bool,
) -> dict:
    prior = connection.execute(
        """
        SELECT source_occurrence_id, usage_id, concept_id, placement_id
        FROM prior_identity
        WHERE source_snapshot_id = ? AND source_file = ?
          AND record_ordinal = ? AND record_hash = ?
        """,
        (manifest["snapshotId"], source_file, ordinal, record_hash),
    ).fetchone()
    preserve = prior is not None and (not needs_concept or prior[2] is not None)
    if preserve:
        occurrence_id, usage_id, concept_id, placement_id = prior
    else:
        occurrence_id = deterministic_uuid(
            "source-occurrence",
            f"{BUILDER_VERSION}:{manifest['snapshotId']}:{source_file}:"
            f"{ordinal}:{record_hash}",
        )
        usage_id = deterministic_uuid(
            "name-usage", f"{BUILDER_VERSION}:{occurrence_id}"
        )
        concept_id = (
            deterministic_uuid("taxon", f"{BUILDER_VERSION}:{occurrence_id}")
            if needs_concept
            else None
        )
        placement_id = deterministic_uuid(
            "classification-placement", f"{BUILDER_VERSION}:{occurrence_id}"
        )

    identities = {
        "source-occurrence": occurrence_id,
        "name-usage": usage_id,
        "taxon": concept_id,
        "classification-placement": placement_id,
    }
    for kind, identity_id in identities.items():
        if identity_id is None:
            continue
        previous = connection.execute(
            "SELECT occurrence_id FROM allocated_identity "
            "WHERE kind = ? AND identity_id = ?",
            (kind, identity_id),
        ).fetchone()
        if previous is not None and previous[0] != occurrence_id:
            raise ValueError(f"duplicate {kind} identity allocated: {identity_id}")
        connection.execute(
            "INSERT OR IGNORE INTO allocated_identity VALUES (?, ?, ?)",
            (kind, identity_id, occurrence_id),
        )
    return {
        "sourceOccurrenceId": occurrence_id,
        "nameUsageId": usage_id,
        "conceptId": concept_id,
        "placementId": placement_id,
        "migrationCategory": "preserved" if preserve else (
            "review_required" if prior is not None else "new_or_migrated"
        ),
    }


def add_match_index(
    connection: sqlite3.Connection,
    provider: str,
    usage_id: str,
    concept_id: str,
    name: str,
    authorship: str | None,
    rank: str | None,
    external_id: str | None = None,
    external_namespace: str | None = None,
) -> None:
    connection.execute(
        "INSERT INTO match_index VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            provider,
            usage_id,
            concept_id,
            norm_name(name),
            norm_authorship(authorship),
            (rank or "").casefold(),
            (
                f"{external_namespace}:{external_id}"
                if external_id is not None and external_namespace is not None
                else external_id
            ),
            name,
            authorship,
            rank,
        ),
    )


def close_writers(writers: dict[str, GzipJsonlWriter]) -> None:
    for writer in writers.values():
        writer.close()


def write_checkpoint(
    checkpoint_dir: Path,
    source_key: str,
    writers: dict[str, GzipJsonlWriter],
) -> None:
    checkpoint_dir.mkdir(parents=True, exist_ok=True)
    data = {
        "builderVersion": BUILDER_VERSION,
        "identityPolicyVersion": IDENTITY_POLICY_VERSION,
        "source": source_key,
        "components": {
            kind: {
                "path": str(writer.path),
                "recordCount": writer.record_count,
                "uncompressedBytes": writer.uncompressed_bytes,
                "sizeBytes": writer.path.stat().st_size,
                "sha256": sha256_file(writer.path),
            }
            for kind, writer in writers.items()
        },
    }
    target = checkpoint_dir / f"{source_key}.complete.json"
    temporary = target.with_suffix(".tmp")
    temporary.write_text(
        json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    os.replace(temporary, target)


def source_checkpoint_complete(checkpoint_dir: Path, source_key: str) -> bool:
    path = checkpoint_dir / f"{source_key}.complete.json"
    if not path.is_file():
        return False
    data = json.loads(path.read_text(encoding="utf-8"))
    if (
        data.get("builderVersion") != BUILDER_VERSION
        or data.get("identityPolicyVersion") != IDENTITY_POLICY_VERSION
    ):
        raise RuntimeError(
            f"checkpoint is from a different builder or identity policy: {path}"
        )
    for component in data.get("components", {}).values():
        component_path = Path(component["path"])
        if (
            not component_path.is_file()
            or component_path.stat().st_size != component["sizeBytes"]
            or sha256_file(component_path) != component["sha256"]
        ):
            raise RuntimeError(
                f"checkpoint component failed integrity checks: {component_path}"
            )
    return True


def reset_incomplete_source(
    staging: Path,
    checkpoint_dir: Path,
    connection: sqlite3.Connection,
    source_key: str,
) -> None:
    if source_checkpoint_complete(checkpoint_dir, source_key):
        return
    component_dir = staging / "components" / source_key
    if component_dir.exists():
        for path in component_dir.iterdir():
            if path.is_file() and path.suffix in {".gz", ".tmp"}:
                path.unlink()
        if not any(component_dir.iterdir()):
            component_dir.rmdir()
    connection.execute(
        "DELETE FROM match_index WHERE provider = ?", (source_key,)
    )
    connection.execute(
        "DELETE FROM record_index WHERE provider = ?", (source_key,)
    )
    connection.commit()


def selected_col_record(row: dict) -> bool:
    return row.get("col:class") in TETRAPOD_CLASSES or (
        row.get("col:status") == "accepted"
        and row.get("col:ID") in COL_BOUNDARY_IDS
    )


def iter_col_source_records(path: Path):
    """Yield every CoL physical data row with a consistent logical ordinal."""
    for record in iter_delimited_records(
        path, delimiter="\t", id_field="col:ID"
    ):
        yield record


def emit_col_base(
    staging: Path,
    checkpoint_dir: Path,
    connection: sqlite3.Connection,
    counters: Counter,
) -> dict:
    key = "col_base"
    if source_checkpoint_complete(checkpoint_dir, key):
        return {"resumed": True, "source": key}
    reset_incomplete_source(staging, checkpoint_dir, connection, key)
    definition = SOURCE_DEFINITIONS[key]
    manifest_path = ROOT / definition["manifest"]
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    source_path = ROOT / definition["file"]
    retriever = SourceRecordRetriever(ROOT, manifest_path)
    retriever.verify_source_file(definition["sourceFile"])
    classification_id, release_id = classification_ids(key, manifest)

    # First pass records eligible occurrence IDs and accepted target resolution.
    selected: set[int] = set()
    accepted_by_provider: dict[str, list[str]] = {}
    by_provider_occurrence: dict[str, list[str]] = {}
    local_index: dict[str, tuple] = {}
    for record in iter_col_source_records(source_path):
        row = record.fields
        if not selected_col_record(row):
            continue
        if len(record.raw_fields) != len(record.header):
            counters[f"{key}.malformed_selected"] += 1
            continue
        locator = source_record_locator(
            snapshot_id=manifest["snapshotId"],
            source_file=definition["sourceFile"],
            source_table=definition["table"],
            record=record,
        )
        selected.add(record.record_ordinal)
        provider_id = row.get("col:ID") or None
        identities = identity_ids(
            connection,
            manifest,
            definition["sourceFile"],
            record.record_ordinal,
            locator["sourceRecordSha256"],
            locator["recordOccurrenceId"],
            needs_concept=row.get("col:status") == "accepted",
        )
        usage_id = identities["nameUsageId"]
        concept_id = identities["conceptId"]
        placement_id = identities["placementId"]
        if provider_id is not None:
            accepted_by_provider.setdefault(provider_id, [])
            by_provider_occurrence.setdefault(provider_id, []).append(
                locator["recordOccurrenceId"]
            )
            if concept_id is not None:
                accepted_by_provider[provider_id].append(locator["recordOccurrenceId"])
        occurrence_id = locator["recordOccurrenceId"]
        prior = local_index.get(occurrence_id)
        if prior and prior[0] != provider_id:
            prior_provider = prior[0]
            if prior_provider:
                if occurrence_id in accepted_by_provider.get(prior_provider, []):
                    accepted_by_provider[prior_provider].remove(occurrence_id)
                if occurrence_id in by_provider_occurrence.get(prior_provider, []):
                    by_provider_occurrence[prior_provider].remove(occurrence_id)
        local_index[occurrence_id] = (
            provider_id,
            usage_id,
            concept_id,
            placement_id,
            row.get("col:status") or "<empty>",
            identities["sourceOccurrenceId"],
        )

    writers = create_writers(staging, key)
    try:
        for record in iter_col_source_records(source_path):
            if record.provider_record_id is None:
                continue
            if record.record_ordinal not in selected:
                continue
            row = record.fields
            locator = source_record_locator(
                snapshot_id=manifest["snapshotId"],
                source_file=definition["sourceFile"],
                source_table=definition["table"],
                record=record,
            )
            occurrence_id = locator["recordOccurrenceId"]
            indexed = local_index[occurrence_id]
            (
                provider_id,
                usage_id,
                concept_id,
                placement_id,
                source_status,
                occurrence_id,
            ) = indexed
            if provider_id != record.provider_record_id:
                continue
            accepted_target = row.get("col:parentID") if source_status == "synonym" else None
            accepted_occurrences = (
                accepted_by_provider.get(accepted_target, [])
                if accepted_target
                else []
            )
            target_occurrence = (
                accepted_occurrences[0] if len(accepted_occurrences) == 1 else None
            )
            target = (
                (
                    local_index[target_occurrence][1],
                    local_index[target_occurrence][2],
                )
                if target_occurrence is not None
                else None
            )
            if source_status == "synonym" and target:
                concept_id = target[1]
                accepted_usage_id = target[0]
            else:
                accepted_usage_id = None
            normalized, transformations = normalized_status(source_status)
            name = row.get("col:scientificName") or row.get("col:uninomial") or ""
            if not name:
                counters[f"{key}.missing_name"] += 1
                continue
            writers["source_records"].write(source_record(
                definition,
                manifest,
                occurrence_id,
                provider_id,
                record.record_ordinal,
                locator["coordinate"],
                locator["sourceRecordSha256"],
            ))
            if concept_id is not None and indexed[2] is not None:
                extinct, extinct_transformations = normalized_extinct(
                    row.get("col:extinct")
                )
                writers["concepts"].write({
                    "id": concept_id,
                    "provider": manifest["provider"],
                    "providerRelease": manifest["release"],
                    "sourceRecordOccurrenceId": occurrence_id,
                    "lifecycleStatus": "provisional",
                    "extinct": extinct,
                    "circumscription": {
                        "description": "Source-scoped CoL Base concept candidate.",
                        "basis": "Accepted CoL NameUsage; no cross-provider identity merge.",
                        "evidenceRefs": [occurrence_id],
                    },
                    "transformations": extinct_transformations,
                })
                counters[f"{key}.concepts"] += 1
            writers["name_usages"].write({
                "id": usage_id,
                "provider": manifest["provider"],
                "providerRelease": manifest["release"],
                "sourceRecordOccurrenceId": occurrence_id,
                "sourceRecordId": provider_id,
                "scientificName": name,
                "originalScientificName": row.get("col:scientificName") or None,
                "authorship": row.get("col:authorship") or None,
                "rank": row.get("col:rank") or None,
                "sourceStatus": source_status,
                "status": normalized,
                "acceptedSourceRecordId": accepted_target,
                "acceptedNameUsageId": accepted_usage_id,
                "parentSourceRecordId": row.get("col:parentID") or None,
                "basionymSourceRecordId": row.get("col:basionymID") or None,
                "sourceNameStatus": row.get("col:nameStatus") or None,
                "sourceDatasetRecordId": row.get("col:sourceID") or None,
                "mappedConceptId": concept_id,
                "mappingStatus": (
                    "provisional"
                    if concept_id is not None and normalized != "unresolved"
                    else "unresolved"
                ),
                "classificationPlacementId": placement_id,
                "classificationId": classification_id,
                "transformations": transformations,
                "sourceFields": {
                    "acceptedTargetResolution": (
                        "resolved"
                        if target
                        else "missing"
                        if accepted_target
                        else "not_applicable"
                    ),
                },
            })
            counters[f"{key}.name_usages"] += 1
            parent_occurrences = by_provider_occurrence.get(
                row.get("col:parentID"), []
            )
            parent_placement_id = (
                local_index[parent_occurrences[0]][3]
                if len(parent_occurrences) == 1
                else None
            )
            resolution = (
                "resolved_accepted"
                if len(parent_occurrences) == 1
                and local_index[parent_occurrences[0]][4] == "accepted"
                else "resolved_nonaccepted"
                if len(parent_occurrences) == 1
                else "ambiguous"
                if len(parent_occurrences) > 1
                else "outside_package"
                if row.get("col:parentID")
                else "no_parent"
            )
            writers["placements"].write({
                "id": placement_id,
                "classificationId": classification_id,
                "releaseId": release_id,
                "sourceRecordOccurrenceId": occurrence_id,
                "subjectId": concept_id or usage_id,
                "subjectType": "taxon" if concept_id else "name_usage",
                "parentPlacementId": parent_placement_id,
                "sourceParentRecordId": row.get("col:parentID") or None,
                "sourceRecordId": provider_id,
                "rank": row.get("col:rank") or None,
                "displayName": name,
                "sourceNameUsageId": usage_id,
                "parentResolution": resolution,
                "reviewStatus": (
                    "provisional" if normalized != "unresolved" else "unresolved"
                ),
            })
            counters[f"{key}.placements"] += 1
            if indexed[2] is not None and provider_id != "V2":
                add_match_index(
                    connection,
                    key,
                    usage_id,
                    concept_id,
                    name,
                    row.get("col:authorship"),
                    row.get("col:rank"),
                )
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
                    "subjectId": usage_id,
                    "subjectType": "name_usage",
                    "namespace": f"Catalogue of Life {field}",
                    "externalId": value,
                    "provider": manifest["provider"],
                    "providerRelease": manifest["release"],
                    "sourceField": field,
                    "reviewStatus": "provisional",
                    "sourceRecordOccurrenceId": occurrence_id,
                })
                counters[f"{key}.external_ids"] += 1
                if indexed[2] is not None:
                    add_match_index(
                        connection,
                        key,
                        usage_id,
                        concept_id,
                        name,
                        row.get("col:authorship"),
                        row.get("col:rank"),
                        value,
                        f"Catalogue of Life {field}",
                    )
            counters[f"{key}.statuses:{source_status}"] += 1
        connection.commit()
    finally:
        close_writers(writers)
    write_checkpoint(checkpoint_dir, key, writers)
    return {"resumed": False, "source": key}


def iter_xlsx_main_rows(path: Path, expected_sheet: str):
    main_ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    with zipfile.ZipFile(path) as archive:
        workbook = ElementTree.fromstring(archive.read("xl/workbook.xml"))
        relationships = ElementTree.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        relation_map = {
            node.attrib["Id"]: node.attrib["Target"] for node in relationships
        }
        sheet_target = None
        for sheet in workbook.find(f"{{{main_ns}}}sheets"):
            if sheet.attrib.get("name") != expected_sheet:
                continue
            target = relation_map[sheet.attrib[f"{{{rel_ns}}}id"]]
            sheet_target = (
                target.lstrip("/")
                if target.startswith("/")
                else target if target.startswith("xl/") else f"xl/{target}"
            )
            break
        if sheet_target is None:
            raise RuntimeError(f"missing worksheet {expected_sheet} in {path}")
        shared_strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = ElementTree.fromstring(archive.read("xl/sharedStrings.xml"))
            shared_strings = [
                "".join(
                    node.text or ""
                    for node in item.iter(f"{{{main_ns}}}t")
                )
                for item in root
            ]

        def value(cell):
            raw = cell.find(f"{{{main_ns}}}v")
            inline = cell.find(f"{{{main_ns}}}is")
            if cell.attrib.get("t") == "s" and raw is not None:
                return shared_strings[int(raw.text)]
            if inline is not None:
                return "".join(
                    node.text or ""
                    for node in inline.iter(f"{{{main_ns}}}t")
                )
            if raw is not None:
                return raw.text
            return None

        headers = None
        with archive.open(sheet_target) as source:
            for _, row in ElementTree.iterparse(source, events=("end",)):
                if row.tag != f"{{{main_ns}}}row":
                    continue
                row_number = int(row.attrib.get("r", "0"))
                values = {}
                for cell in row.findall(f"{{{main_ns}}}c"):
                    ref = cell.attrib.get("r", "")
                    column = "".join(char for char in ref if char.isalpha())
                    values[column] = value(cell)
                if headers is None:
                    headers = {
                        column: str(cell_value)
                        for column, cell_value in values.items()
                        if cell_value is not None
                    }
                else:
                    yield {
                        "rowNumber": row_number,
                        "worksheetPart": sheet_target,
                        "fields": {
                            headers.get(column, column): cell_value
                            for column, cell_value in values.items()
                        },
                    }
                row.clear()


def emit_non_col(
    staging: Path,
    checkpoint_dir: Path,
    connection: sqlite3.Connection,
    counters: Counter,
    source_key: str,
) -> dict:
    if source_checkpoint_complete(checkpoint_dir, source_key):
        return {"resumed": True, "source": source_key}
    reset_incomplete_source(
        staging, checkpoint_dir, connection, source_key
    )
    definition = SOURCE_DEFINITIONS[source_key]
    manifest_path = ROOT / definition["manifest"]
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    classification_id, release_id = classification_ids(source_key, manifest)
    writers = create_writers(staging, source_key)

    def emit(
        record_ordinal: int,
        provider_id: str | None,
        source_file: str,
        source_table: str,
        coordinate: dict,
        fields: dict,
        record_hash: str,
        *,
        name: str,
        original_name: str | None,
        authorship: str | None,
        rank: str | None,
        source_status: str,
        normalized_generic_status: str,
        parent_source_id: str | None = None,
        accepted_source_id: str | None = None,
        target_concept_id: str | None = None,
        extinct: bool | None = None,
        transformations: list[dict] | None = None,
        source_fields: dict | None = None,
        external_values: list[tuple[str, str, str]] | None = None,
    ) -> None:
        local_definition = dict(definition)
        local_definition["sourceFile"] = source_file
        local_definition["table"] = source_table
        locator_occurrence_id = source_occurrence_id(
            manifest["snapshotId"], source_file, record_ordinal
        )
        identities = identity_ids(
            connection,
            manifest,
            source_file,
            record_ordinal,
            record_hash,
            locator_occurrence_id,
            needs_concept=source_status not in {"synonym", "ambiguous synonym"},
        )
        occurrence_id = identities["sourceOccurrenceId"]
        usage_id = identities["nameUsageId"]
        placement_id = identities["placementId"]
        concept_id = (
            target_concept_id
            if source_status in {"synonym", "ambiguous synonym"}
            else identities["conceptId"]
        )
        writers["source_records"].write(source_record(
            local_definition,
            manifest,
            occurrence_id,
            provider_id,
            record_ordinal,
            coordinate,
            record_hash,
        ))
        creates_concept = (
            source_status not in {"synonym", "ambiguous synonym"}
            and concept_id is not None
        )
        if creates_concept:
            writers["concepts"].write({
                "id": concept_id,
                "provider": manifest["provider"],
                "providerRelease": manifest["release"],
                "sourceRecordOccurrenceId": occurrence_id,
                "lifecycleStatus": "provisional",
                "extinct": extinct,
                "circumscription": {
                    "description": f"Source-scoped {manifest['provider']} concept candidate.",
                    "basis": "Provider source record; no cross-provider identity merge.",
                    "evidenceRefs": [occurrence_id],
                },
                "transformations": [],
            })
            counters[f"{source_key}.concepts"] += 1
        writers["name_usages"].write({
            "id": usage_id,
            "provider": manifest["provider"],
            "providerRelease": manifest["release"],
            "sourceRecordOccurrenceId": occurrence_id,
            "sourceRecordId": provider_id,
            "scientificName": name,
            "originalScientificName": original_name,
            "authorship": authorship or None,
            "rank": rank or None,
            "sourceStatus": source_status,
            "status": normalized_generic_status,
            "acceptedSourceRecordId": accepted_source_id,
            "acceptedNameUsageId": (
                connection.execute(
                    "SELECT usage_id FROM record_index "
                    "WHERE provider = ? AND source_record_id = ?",
                    (source_key, accepted_source_id),
                ).fetchone()[0]
                if accepted_source_id and connection.execute(
                    "SELECT COUNT(*) FROM record_index "
                    "WHERE provider = ? AND source_record_id = ?",
                    (source_key, accepted_source_id),
                ).fetchone()[0] == 1
                else None
            ),
            "parentSourceRecordId": parent_source_id,
            "basionymSourceRecordId": None,
            "sourceNameStatus": None,
            "sourceDatasetRecordId": None,
            "mappedConceptId": concept_id,
            "mappingStatus": (
                "provisional" if concept_id is not None else "unresolved"
            ),
            "classificationPlacementId": placement_id,
            "classificationId": classification_id,
            "transformations": transformations or [],
            "sourceFields": source_fields or {},
        })
        writers["placements"].write({
            "id": placement_id,
            "classificationId": classification_id,
            "releaseId": release_id,
            "sourceRecordOccurrenceId": occurrence_id,
            "subjectId": concept_id or usage_id,
            "subjectType": "taxon" if concept_id else "name_usage",
            "parentPlacementId": None,
            "sourceParentRecordId": parent_source_id,
            "sourceRecordId": provider_id,
            "rank": rank or None,
            "displayName": name,
            "sourceNameUsageId": usage_id,
            "parentResolution": "provider_path_only",
            "reviewStatus": (
                "provisional"
                if normalized_generic_status != "unresolved"
                else "unresolved"
            ),
        })
        connection.execute(
            "INSERT INTO record_index VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                source_key,
                provider_id,
                occurrence_id,
                usage_id,
                concept_id,
                placement_id,
                source_status,
            ),
        )
        if concept_id is not None and creates_concept:
            add_match_index(
                connection,
                source_key,
                usage_id,
                concept_id,
                name,
                authorship,
                rank,
            )
        for namespace, external_value, source_field in external_values or []:
            if not external_value:
                continue
            external_id = deterministic_uuid(
                "external-id",
                f"{BUILDER_VERSION}:{occurrence_id}:{namespace}:{external_value}",
            )
            writers["external_ids"].write({
                "id": external_id,
                "subjectId": usage_id,
                "subjectType": "name_usage",
                "namespace": namespace,
                "externalId": external_value,
                "provider": manifest["provider"],
                "providerRelease": manifest["release"],
                "sourceField": source_field,
                "reviewStatus": "provisional",
                "sourceRecordOccurrenceId": occurrence_id,
            })
            counters[f"{source_key}.external_ids"] += 1
            if creates_concept:
                add_match_index(
                    connection,
                    source_key,
                    usage_id,
                    concept_id,
                    name,
                    authorship,
                    rank,
                    external_value,
                    namespace,
                )
        counters[f"{source_key}.name_usages"] += 1
        counters[f"{source_key}.placements"] += 1
        counters[f"{source_key}.statuses:{source_status}"] += 1

    try:
        if source_key == "mdd":
            species_path = ROOT / definition["species"]
            synonym_path = ROOT / definition["synonyms"]
            retriever = SourceRecordRetriever(ROOT, manifest_path)
            retriever.verify_source_file(species_path.name)
            species_ids: dict[str, str] = {}
            for record in iter_delimited_records(
                species_path, delimiter=",", id_field="id"
            ):
                row = record.fields
                provider_id = row.get("id") or None
                if provider_id is None:
                    counters[f"{source_key}.missing_provider_id"] += 1
                    continue
                name = (row.get("sciName") or "").replace("_", " ")
                occurrence_id = source_occurrence_id(
                    manifest["snapshotId"], species_path.name, record.record_ordinal
                )
                concept_id = identity_ids(
                    connection,
                    manifest,
                    species_path.name,
                    record.record_ordinal,
                    record.record_hash,
                    occurrence_id,
                    needs_concept=True,
                )["conceptId"]
                species_ids[provider_id] = concept_id
                emit(
                    record.record_ordinal,
                    provider_id,
                    species_path.name,
                    "MDD species",
                    {
                        "kind": "byte_range",
                        "byteOffset": record.byte_offset,
                        "byteLength": record.byte_length,
                    },
                    row,
                    record.record_hash,
                    name=name,
                    original_name=row.get("sciName"),
                    authorship=" ".join(
                        value
                        for value in (
                            row.get("authoritySpeciesAuthor"),
                            row.get("authoritySpeciesYear"),
                        )
                        if value
                    ),
                    rank="species",
                    source_status="accepted",
                    normalized_generic_status="accepted",
                    extinct=row.get("extinct") == "1",
                    transformations=(
                        [{
                            "method": "replace_underscores_with_spaces",
                            "version": "1",
                            "sourceField": "sciName",
                        }]
                        if "_" in (row.get("sciName") or "")
                        else []
                    ),
                    source_fields={
                        "classification": {
                            rank_name: row.get(rank_name) or None
                            for rank_name in (
                                "subclass", "infraclass", "magnorder", "superorder",
                                "order", "suborder", "infraorder", "parvorder",
                                "superfamily", "family", "subfamily", "tribe",
                                "subtribe", "genus", "subgenus",
                            )
                        },
                    },
                    external_values=[("MDD", provider_id, "id")],
                )
            retriever.verify_source_file(synonym_path.name)
            for record in iter_delimited_records(
                synonym_path, delimiter=",", id_field="MDD_syn_ID"
            ):
                row = record.fields
                provider_id = row.get("MDD_syn_ID") or None
                if provider_id is None:
                    counters[f"{source_key}.missing_provider_id"] += 1
                accepted_id = row.get("MDD_species_id") or None
                target_concept = species_ids.get(accepted_id)
                if accepted_id and target_concept is None:
                    counters[f"{source_key}.unresolved_synonym_targets"] += 1
                name = (
                    row.get("MDD_original_combination")
                    or row.get("MDD_root_name")
                    or provider_id
                    or f"source-row:{record.record_ordinal}"
                )
                emit(
                    record.record_ordinal,
                    provider_id,
                    synonym_path.name,
                    "MDD synonyms",
                    {
                        "kind": "byte_range",
                        "byteOffset": record.byte_offset,
                        "byteLength": record.byte_length,
                    },
                    row,
                    record.record_hash,
                    name=name,
                    original_name=row.get("MDD_original_combination"),
                    authorship=" ".join(
                        value
                        for value in (
                            row.get("MDD_author"),
                            row.get("MDD_year"),
                        )
                        if value
                    ),
                    rank=row.get("MDD_original_rank"),
                    source_status="synonym",
                    normalized_generic_status="synonym",
                    accepted_source_id=accepted_id,
                    target_concept_id=target_concept,
                    source_fields={
                        "MDD_nomenclature_status": row.get("MDD_nomenclature_status"),
                        "MDD_validity": row.get("MDD_validity"),
                        "MDD_variant_of": row.get("MDD_variant_of"),
                    },
                    external_values=[("MDD synonym", provider_id, "MDD_syn_ID")]
                    if provider_id else [],
                )
        elif source_key == "avilist":
            source_path = ROOT / definition["file"]
            retriever = SourceRecordRetriever(ROOT, manifest_path)
            retriever.verify_source_file(source_path.name)
            for ordinal, item in enumerate(
                iter_xlsx_main_rows(source_path, definition["table"]), start=1
            ):
                row = item["fields"]
                if not any(value not in (None, "") for value in row.values()):
                    continue
                name = row.get("SCIENTIFIC NAME")
                if not name:
                    counters[f"{source_key}.missing_name"] += 1
                    continue
                provider_id = row.get("AVIBASE ID")
                provider_id = str(provider_id).strip() if provider_id is not None else None
                if not provider_id:
                    provider_id = None
                    counters[f"{source_key}.missing_provider_id"] += 1
                source_fields = {
                    "sequence": row.get("#"),
                    "order": row.get("ORDER"),
                    "family": row.get("FAMILY"),
                }
                emit(
                    ordinal,
                    provider_id,
                    source_path.name,
                    definition["table"],
                    {
                        "kind": "xlsx_row",
                        "worksheet": definition["table"],
                        "worksheetPart": item["worksheetPart"],
                        "rowNumber": item["rowNumber"],
                    },
                    row,
                    canonical_hash(row),
                    name=name,
                    original_name=name,
                    authorship=row.get("AUTHORITY"),
                    rank=row.get("RANK"),
                    source_status="accepted",
                    normalized_generic_status="accepted",
                    extinct=bool(row.get("EXTINCTION STATUS")),
                    source_fields=source_fields,
                    external_values=[
                        ("AviBase", provider_id, "AVIBASE ID")
                    ] if provider_id else [],
                )
        elif source_key == "reptile_database":
            source_path = ROOT / definition["file"]
            retriever = SourceRecordRetriever(ROOT, manifest_path)
            retriever.verify_source_file(source_path.name)
            for ordinal, item in enumerate(
                iter_xlsx_main_rows(source_path, definition["table"]), start=1
            ):
                row = item["fields"]
                if not any(value not in (None, "") for value in row.values()):
                    continue
                name = row.get("Species")
                if not name:
                    counters[f"{source_key}.missing_name"] += 1
                    continue
                provider_id = row.get("sp_id")
                provider_id = str(provider_id).strip() if provider_id is not None else None
                if not provider_id:
                    provider_id = None
                    counters[f"{source_key}.missing_provider_id"] += 1
                emit(
                    ordinal,
                    provider_id,
                    source_path.name,
                    definition["table"],
                    {
                        "kind": "xlsx_row",
                        "worksheet": definition["table"],
                        "worksheetPart": item["worksheetPart"],
                        "rowNumber": item["rowNumber"],
                    },
                    row,
                    canonical_hash(row),
                    name=name,
                    original_name=name,
                    authorship=" ".join(
                        str(value)
                        for value in (row.get("Author"), row.get("Year"))
                        if value not in (None, "")
                    ),
                    rank="species",
                    source_status="accepted",
                    normalized_generic_status="accepted",
                    source_fields={
                        "order": row.get("order"),
                        "family": row.get("Family"),
                    },
                    external_values=[
                        ("Reptile Database species ID", provider_id, "sp_id")
                    ] if provider_id else [],
                )
        connection.commit()
    finally:
        close_writers(writers)
    write_checkpoint(checkpoint_dir, source_key, writers)
    return {"resumed": False, "source": source_key}


def emit_candidates(
    staging: Path,
    connection: sqlite3.Connection,
    counters: Counter,
) -> GzipJsonlWriter:
    path = staging / "components/reconciliation/candidate-correspondences.jsonl.gz"
    path.parent.mkdir(parents=True, exist_ok=True)
    writer = GzipJsonlWriter(path)
    seen_pairs: set[tuple[str, str]] = set()
    rows = connection.execute(
        """
        SELECT DISTINCT
          provider, usage_id, concept_id, name_key, author_key, rank_key,
          original_name, original_authorship, original_rank
        FROM match_index
        WHERE name_key <> ''
        ORDER BY name_key, provider, usage_id, concept_id
        """
    )
    group: list[tuple] = []
    group_key = None
    for row in rows:
        if group_key is not None and row[3] != group_key:
            emit_candidate_group(
                writer, group, seen_pairs, counters
            )
            group = []
        group_key = row[3]
        group.append(row)
    if group:
        emit_candidate_group(writer, group, seen_pairs, counters)

    external_rows = connection.execute(
        """
        SELECT DISTINCT provider, usage_id, concept_id, external_key
        FROM match_index
        WHERE external_key IS NOT NULL
        ORDER BY external_key, provider, usage_id, concept_id
        """
    )
    ext_group = []
    ext_key = None
    for row in external_rows:
        if ext_key is not None and row[3] != ext_key:
            emit_external_group(writer, ext_group, seen_pairs, counters)
            ext_group = []
        ext_key = row[3]
        ext_group.append(row)
    if ext_group:
        emit_external_group(writer, ext_group, seen_pairs, counters)
    writer.close()
    return writer


def emit_candidate_group(
    writer: GzipJsonlWriter,
    group: list[tuple],
    seen_pairs: set[tuple[str, str]],
    counters: Counter,
) -> None:
    distinct_group = {
        (item[0], item[1], item[2], item[3], item[4], item[5], item[6], item[7], item[8])
        for item in group
    }
    ordered_group = sorted(distinct_group, key=lambda item: item[:6])
    concepts_by_provider = {}
    for item in ordered_group:
        concepts_by_provider.setdefault(item[0], set()).add(item[2])
    for left_index, left in enumerate(ordered_group):
        for right in ordered_group[left_index + 1:]:
            if left[0] == right[0]:
                continue
            pair = tuple(sorted((left[1], right[1])))
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            name_exact = left[3] == right[3] and bool(left[3])
            authorship_exact = (
                bool(left[4])
                and left[4] == right[4]
            )
            rank_exact = bool(left[5]) and left[5] == right[5]
            genuinely_ambiguous = (
                len(concepts_by_provider[left[0]]) > 1
                or len(concepts_by_provider[right[0]]) > 1
            )
            method = (
                "exact_name_authorship_rank"
                if name_exact and authorship_exact and rank_exact
                else "name_only"
            )
            confidence = (
                "high_candidate"
                if method == "exact_name_authorship_rank" and not genuinely_ambiguous
                else "provisional"
                if not genuinely_ambiguous
                else "uncertain"
            )
            status = "unresolved" if genuinely_ambiguous else "provisional"
            source_endpoint, candidate_endpoint = sorted(
                (left, right), key=lambda item: item[1]
            )
            writer.write({
                "id": deterministic_uuid(
                    "source-mapping", f"{method}:{pair[0]}:{pair[1]}"
                ),
                "sourceNameUsageId": pair[0],
                "candidateNameUsageId": pair[1],
                "method": method,
                "confidenceCategory": confidence,
                "status": status,
                "evidence": {
                    "nameExact": name_exact,
                    "normalizedName": left[3],
                    "originalName": {
                        "source": source_endpoint[6],
                        "candidate": candidate_endpoint[6],
                    },
                    "authorshipExact": authorship_exact,
                    "normalizedAuthorship": {
                        "source": source_endpoint[4] or None,
                        "candidate": candidate_endpoint[4] or None,
                    },
                    "originalAuthorship": {
                        "source": source_endpoint[7],
                        "candidate": candidate_endpoint[7],
                    },
                    "rankExact": rank_exact,
                    "normalizedRank": {
                        "source": source_endpoint[5] or None,
                        "candidate": candidate_endpoint[5] or None,
                    },
                    "originalRank": {
                        "source": source_endpoint[8],
                        "candidate": candidate_endpoint[8],
                    },
                    "providers": sorted([left[0], right[0]]),
                    "providerMultiplicityUncertain": genuinely_ambiguous,
                    "distinctConceptCounts": {
                        left[0]: len(concepts_by_provider[left[0]]),
                        right[0]: len(concepts_by_provider[right[0]]),
                    },
                },
            })
            counters[f"candidates.{method}.{status}"] += 1


def emit_external_group(
    writer: GzipJsonlWriter,
    group: list[tuple],
    seen_pairs: set[tuple[str, str]],
    counters: Counter,
) -> None:
    distinct_group = list({
        (item[0], item[1], item[2], item[3])
        for item in group
    })
    distinct_group.sort(key=lambda item: item[:4])
    concepts_by_provider = {}
    for item in distinct_group:
        concepts_by_provider.setdefault(item[0], set()).add(item[2])
    for left_index, left in enumerate(distinct_group):
        for right in distinct_group[left_index + 1:]:
            if left[0] == right[0]:
                continue
            pair = tuple(sorted((left[1], right[1])))
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            genuinely_ambiguous = (
                len(concepts_by_provider[left[0]]) > 1
                or len(concepts_by_provider[right[0]]) > 1
            )
            writer.write({
                "id": deterministic_uuid(
                    "source-mapping",
                    f"exact_external_identifier:{pair[0]}:{pair[1]}",
                ),
                "sourceNameUsageId": pair[0],
                "candidateNameUsageId": pair[1],
                "method": "exact_external_identifier",
                "confidenceCategory": (
                    "uncertain" if genuinely_ambiguous else "high_candidate"
                ),
                "status": (
                    "unresolved" if genuinely_ambiguous else "provisional"
                ),
                "evidence": {
                    "externalIdentifier": group[0][3],
                    "providers": sorted([left[0], right[0]]),
                    "providerMultiplicityUncertain": genuinely_ambiguous,
                    "distinctConceptCounts": {
                        left[0]: len(concepts_by_provider[left[0]]),
                        right[0]: len(concepts_by_provider[right[0]]),
                    },
                },
            })
            status = "unresolved" if genuinely_ambiguous else "provisional"
            counters[f"candidates.exact_external_identifier.{status}"] += 1


def component_entries(staging: Path) -> list[dict]:
    entries = []
    for path in sorted(staging.glob("components/**/*.jsonl.gz")):
        kind = (
            "classification_release"
            if path.name == "placements.jsonl.gz"
            else "registry"
        )
        schema = (
            "data/schemas/tetrapod-registry-source-record.schema.json"
            if path.name == "source-records.jsonl.gz"
            else "data/schemas/tetrapod-registry-records.schema.json"
        )
        record_count = 0
        with gzip.open(path, "rt", encoding="utf-8") as source:
            for line in source:
                if line.strip():
                    record_count += 1
        relative = path.relative_to(staging)
        entries.append({
            "id": "-".join(relative.parts[1:-1] + (path.stem.split(".")[0],)),
            "kind": kind,
            "path": str(relative),
            "schema": schema,
            "schemaVersion": SCHEMA_VERSION,
            "sha256": sha256_file(path),
            "sizeBytes": path.stat().st_size,
            "recordCount": record_count,
            "required": True,
        })
    return entries


def reproducible_counts(
    staging: Path,
    components: list[dict],
) -> dict[str, int]:
    counts: Counter = Counter()
    for component in components:
        path = staging / component["path"]
        component_type = Path(component["path"]).name.removesuffix(".jsonl.gz")
        provider = component_provider_from_path(component["path"])
        counts[f"{provider}.{component_type}"] += component["recordCount"]
        if component_type == "name-usages":
            with gzip.open(path, "rt", encoding="utf-8") as source:
                for line in source:
                    if not line.strip():
                        continue
                    record = json.loads(line)
                    counts[
                        f"{provider}.statuses:{record['sourceStatus']}"
                    ] += 1
                    if record["sourceRecordId"] is None:
                        counts[f"{provider}.missing_provider_id"] += 1
                    if (
                        record["sourceStatus"] == "synonym"
                        and record["mappedConceptId"] is None
                    ):
                        counts[f"{provider}.unresolved_synonym_targets"] += 1
        elif component_type == "candidate-correspondences":
            with gzip.open(path, "rt", encoding="utf-8") as source:
                for line in source:
                    if not line.strip():
                        continue
                    record = json.loads(line)
                    counts[
                        f"candidates.{record['method']}.{record['status']}"
                    ] += 1
    return dict(sorted(counts.items()))


def component_provider_from_path(path: str) -> str:
    parts = Path(path).parts
    if len(parts) >= 2 and parts[1] in SOURCE_DEFINITIONS:
        return parts[1]
    return "reconciliation"


def build_registry(
    output: Path,
    *,
    resume: bool = False,
    identity_source: Path | None = None,
) -> dict:
    output = output.resolve()
    if output.exists():
        raise FileExistsError(f"registry output already exists: {output}")
    available = shutil.disk_usage(output.parent if output.parent.exists() else ROOT).free
    if available < MINIMUM_FREE_BYTES:
        raise RuntimeError(
            f"refusing build: {available} bytes free, "
            f"{MINIMUM_FREE_BYTES} bytes required before writing"
        )
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = output.parent / f".{output.name}.staging"
    if staging.exists() and not resume:
        raise RuntimeError(
            f"staging directory already exists: {staging}; inspect or use --resume"
        )
    created_staging = not staging.exists()
    if created_staging:
        staging.mkdir()
    identity_source_manifest_hash = (
        sha256_file(identity_source.resolve() / "manifest.json")
        if identity_source is not None
        else None
    )
    build_configuration = {
        "builderVersion": BUILDER_VERSION,
        "identityPolicyVersion": IDENTITY_POLICY_VERSION,
        "identitySource": (
            str(identity_source.resolve())
            if identity_source is not None
            else None
        ),
        "identitySourceManifestSha256": identity_source_manifest_hash,
        "sourceManifestSha256": {
            key: sha256_file(ROOT / definition["manifest"])
            for key, definition in sorted(SOURCE_DEFINITIONS.items())
        },
    }
    configuration_path = staging / "build-configuration.json"
    if created_staging:
        configuration_path.write_text(
            json.dumps(build_configuration, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
    else:
        if not resume or not configuration_path.is_file():
            raise RuntimeError(
                f"staging has no matching build configuration; refusing resume: {staging}"
            )
        existing_configuration = json.loads(
            configuration_path.read_text(encoding="utf-8")
        )
        if existing_configuration != build_configuration:
            raise RuntimeError(
                f"staging configuration differs from requested inputs: {staging}"
            )
    checkpoint_dir = staging / "checkpoints"
    database_path = staging / "build-index.sqlite"
    connection = setup_index(database_path)
    counters = Counter()
    started = time.monotonic()
    try:
        identity_source_count = (
            load_prior_identities(connection, identity_source.resolve())
            if identity_source is not None
            else 0
        )
        emit_col_base(staging, checkpoint_dir, connection, counters)
        emit_non_col(staging, checkpoint_dir, connection, counters, "mdd")
        emit_non_col(staging, checkpoint_dir, connection, counters, "avilist")
        emit_non_col(
            staging, checkpoint_dir, connection, counters, "reptile_database"
        )
        candidates_path = staging / "components/reconciliation/candidate-correspondences.jsonl.gz"
        if not candidates_path.exists():
            candidate_writer = emit_candidates(staging, connection, counters)
            (checkpoint_dir / "candidate-correspondences.complete.json").write_text(
                json.dumps({
                    "builderVersion": BUILDER_VERSION,
                    "recordCount": candidate_writer.record_count,
                    "sha256": sha256_file(candidates_path),
                    "sizeBytes": candidates_path.stat().st_size,
                }, indent=2, sort_keys=True) + "\n",
                encoding="utf-8",
            )
        synonym_candidates_path = (
            staging
            / "components/reconciliation/synonym-candidate-correspondences.jsonl.gz"
        )
        if not synonym_candidates_path.exists():
            if __package__:
                from .build_synonym_correspondences import (
                    emit_synonym_candidates_from_package,
                )
            else:
                from build_synonym_correspondences import (
                    emit_synonym_candidates_from_package,
                )
            synonym_writer, synonym_audit = emit_synonym_candidates_from_package(
                staging, synonym_candidates_path
            )
            counters.update({
                f"synonymCandidates.{key}": value
                for key, value in synonym_audit["counts"].items()
            })
            (
                checkpoint_dir
                / "synonym-candidate-correspondences.complete.json"
            ).write_text(
                json.dumps({
                    "builderVersion": BUILDER_VERSION,
                    "recordCount": synonym_writer.record_count,
                    "sha256": sha256_file(synonym_candidates_path),
                    "sizeBytes": synonym_candidates_path.stat().st_size,
                }, indent=2, sort_keys=True) + "\n",
                encoding="utf-8",
            )
    finally:
        connection.commit()
        connection.close()

    manifests = {
        key: json.loads((ROOT / source["manifest"]).read_text(encoding="utf-8"))
        for key, source in SOURCE_DEFINITIONS.items()
    }
    registry_snapshot_id = deterministic_uuid(
        "registry-snapshot",
        BUILDER_VERSION
        + ":"
        + ":".join(
            manifests[key]["snapshotId"]
            for key in sorted(SOURCE_DEFINITIONS)
        ),
    )
    components = component_entries(staging)
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "packageId": deterministic_uuid(
            "taxonomy-package", f"{registry_snapshot_id}:{BUILDER_VERSION}"
        ),
        "packageVersion": "1.0.0",
        "createdAt": FIXED_CREATED_AT,
        "registrySnapshotId": registry_snapshot_id,
        "compatibility": {
            "legacyTaxonomySchema": "data/schemas/taxonomy.schema.json",
            "legacyHypothesisSchema": "data/schemas/hypothesis.schema.json",
            "migrationNotes": [
                "Normalized v2 source-record representation.",
                "Provider classifications remain independent.",
                "Candidate correspondences are provisional and do not merge concepts.",
            ],
        },
        "components": components,
        "sourceSnapshotManifests": {
            key: {
                "snapshotId": manifests[key]["snapshotId"],
                "manifestPath": source["manifest"],
                "release": manifests[key]["release"],
            }
            for key, source in sorted(SOURCE_DEFINITIONS.items())
        },
        "provenance": {
            "builder": BUILDER_VERSION,
            "identityPolicy": {
                "version": IDENTITY_POLICY_VERSION,
                "preservedFromPackage": (
                    display_path(identity_source)
                    if identity_source is not None
                    else None
                ),
                "priorBuilderVersion": (
                    json.loads((identity_source / "manifest.json").read_text(
                        encoding="utf-8"
                    )).get("provenance", {}).get("builder")
                    if identity_source is not None
                    else None
                ),
                "matchingCriteria": [
                    "sourceSnapshotId",
                    "sourceFile",
                    "recordOrdinal",
                    "sourceRecordSha256",
                ],
                "fallback": (
                    "new versioned IDs for incomplete, unmatched, or ambiguous evidence"
                ),
                "priorIdentityRecordCount": identity_source_count,
            },
            "scope": "complete retained CoL Base tetrapod, MDD, AviList, and Reptile Database",
            "sources": [
                {
                    "provider": manifests[key]["provider"],
                    "providerRelease": manifests[key]["release"],
                    "sourceSnapshotId": manifests[key]["snapshotId"],
                }
                for key in sorted(SOURCE_DEFINITIONS)
            ],
            "excluded": [
                {
                    "source": "Catalogue of Life XR 26.10",
                    "reason": "Explicitly excluded from the first four-source tetrapod registry.",
                },
                {
                    "source": "NCBI Taxonomy",
                    "reason": "Retained material is audit-only, not a complete immutable snapshot.",
                },
                {
                    "source": "Amphibian Species of the World",
                    "reason": "Retained material is audit-only, not a complete immutable snapshot.",
                },
            ],
        },
    }
    (staging / "manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    del started
    audit = {
        "schemaVersion": SCHEMA_VERSION,
        "builderVersion": BUILDER_VERSION,
        "identityPolicyVersion": IDENTITY_POLICY_VERSION,
        "priorIdentityRecordCount": identity_source_count,
        "registrySnapshotId": registry_snapshot_id,
        "counts": reproducible_counts(staging, components),
        "components": [
            {
                key: component[key]
                for key in ("id", "path", "recordCount", "sizeBytes", "sha256")
            }
            for component in components
        ],
        "sourceSelection": {
            key: {
                "provider": manifests[key]["provider"],
                "release": manifests[key]["release"],
                "snapshotId": manifests[key]["snapshotId"],
            }
            for key in sorted(SOURCE_DEFINITIONS)
        },
        "exclusions": manifest["provenance"]["excluded"],
        "limitations": [
            "No curated CladoVision concept or placement is built.",
            "Candidate correspondences are not accepted equivalences.",
            "CoL missing/provisional parent and synonym targets are retained as evidence.",
            "The retained CoL Aves boundary V2 is recovered from its exact physical source row.",
            "AviList uses the retained short workbook primary rows; the extended workbook remains a duplicate/richer source view of the same release.",
            "Reptile Database change and release-note sheets are source evidence, not primary taxonomic NameUsages.",
            "Workbook rows use worksheet coordinates rather than fabricated byte offsets.",
        ],
    }
    (staging / "audit.json").write_text(
        json.dumps(audit, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    # Publication is intentionally a separate final operation after validation.
    return {
        "staging": staging,
        "manifest": manifest,
        "audit": audit,
        "output": output,
        "identitySource": identity_source,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--identity-source",
        type=Path,
        default=DEFAULT_IDENTITY_SOURCE if DEFAULT_IDENTITY_SOURCE.is_dir() else None,
        help="read-only previous registry used for evidence-qualified identity preservation",
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="resume a fixed staging directory after verified source checkpoints",
    )
    args = parser.parse_args()
    try:
        result = build_registry(
            args.output,
            resume=args.resume,
            identity_source=args.identity_source,
        )
    except (FileExistsError, RuntimeError, OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1) from error
    print(json.dumps({
        "staging": str(result["staging"]),
        "output": str(result["output"]),
        "identitySource": (
            str(result["identitySource"])
            if result["identitySource"] is not None
            else None
        ),
        "audit": result["audit"],
        "nextStep": "validate staging, then atomically publish",
    }, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

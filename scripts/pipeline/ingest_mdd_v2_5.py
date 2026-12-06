#!/usr/bin/env python3
"""Source-faithful ingestion for Mammal Diversity Database v2.5.

This module creates provider-native species and synonym records only. It does
not create canonical concepts, terminal matches, mappings, or review decisions.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Optional


PROVIDER = "Mammal Diversity Database"
RELEASE = "v2.5"
RELEASE_DATE = "2026-07-28"
PIPELINE_VERSION = "mdd-v2.5-ingestion-v1"
SCIENTIFIC_SCHEMA = "cladovision.mdd-v2.5-provider-snapshot.v1"
SOURCE_SNAPSHOT_SCHEMA = "cladovision.mdd-v2.5-source-snapshot.v1"
BUILD_MANIFEST_SCHEMA = "cladovision.mdd-v2.5-build-manifest.v1"

DEFAULT_SPECIES = "data/initial_lists/raw_source/MDD/MDD_v2.5_6904species.csv"
DEFAULT_SYNONYM = "data/initial_lists/raw_source/MDD/Species_Syn_Current_v2.5.csv"
DEFAULT_RELEASE = "data/initial_lists/raw_source/MDD/release.toml"
DEFAULT_OUTPUT = "data/providers/mdd-v2.5"

SPECIES_REQUIRED_FIELDS = {
    "sciName",
    "id",
    "genus",
    "specificEpithet",
}
SYNONYM_REQUIRED_FIELDS = {
    "MDD_syn_ID",
    "MDD_species",
    "MDD_root_name",
    "MDD_original_combination",
    "MDD_nomenclature_status",
    "MDD_validity",
    "MDD_original_rank",
    "MDD_variant_of",
    "MDD_species_id",
}


class MDDIngestionError(ValueError):
    """Raised when MDD source data or output cannot be validated safely."""


def sha256_file(path: str | Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_json(document: dict) -> str:
    return json.dumps(
        document,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        separators=(",", ":"),
    ) + "\n"


def canonical_json_bytes(document: dict) -> bytes:
    return canonical_json(document).encode("utf-8")


def utc_timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def read_release_metadata(path: str | Path) -> dict:
    path = Path(path)
    metadata = {}
    if not path.is_file():
        return {
            "present": False,
            "filename": path.name,
            "source_sha256": None,
        }

    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or line.startswith("["):
            continue
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"')
        metadata[key] = value

    return {
        "present": True,
        "filename": path.name,
        "source_sha256": sha256_file(path),
        "size_bytes": path.stat().st_size,
        "name": metadata.get("name"),
        "version": metadata.get("version"),
        "release_date": metadata.get("release_date"),
        "declared_species_filename": metadata.get("mdd_file"),
        "declared_synonym_filename": metadata.get("synonym_file"),
        "zenodo_citation": metadata.get("zenodo_citation"),
        "remarks": metadata.get("remarks"),
    }


def read_csv_rows(path: str | Path, required_fields: set[str]) -> tuple[list[dict], dict]:
    path = Path(path)
    diagnostics = []
    if not path.is_file():
        raise MDDIngestionError(f"missing MDD source file: {path}")

    with path.open("r", encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if reader.fieldnames is None:
            raise MDDIngestionError(f"missing CSV header: {path}")
        header = list(reader.fieldnames)
        duplicate_header_fields = sorted(
            name for name, count in Counter(header).items() if count > 1
        )
        missing_required = sorted(required_fields - set(header))
        if duplicate_header_fields:
            diagnostics.append({
                "code": "duplicate_csv_header",
                "source_file": path.name,
                "fields": duplicate_header_fields,
            })
        if missing_required:
            raise MDDIngestionError(
                f"{path}: missing required fields: {', '.join(missing_required)}"
            )

        rows = []
        malformed_row_numbers = []
        for row_number, row in enumerate(reader, start=2):
            if None in row:
                malformed_row_numbers.append(row_number)
                diagnostics.append({
                    "code": "malformed_csv_row",
                    "source_file": path.name,
                    "source_row": row_number,
                    "reason": "more parsed fields than CSV header",
                })
                continue
            if any(value is None for value in row.values()):
                malformed_row_numbers.append(row_number)
                diagnostics.append({
                    "code": "malformed_csv_row",
                    "source_file": path.name,
                    "source_row": row_number,
                    "reason": "fewer parsed fields than CSV header",
                })
                continue
            rows.append({
                "_source_row": row_number,
                "_source": {key: value for key, value in row.items()},
            })

    return rows, {
        "header": header,
        "rows_read": len(rows) + len(malformed_row_numbers),
        "valid_csv_rows": len(rows),
        "malformed_rows": len(malformed_row_numbers),
        "diagnostics": diagnostics,
    }


def normalize_species_name(sci_name: str) -> str:
    if not sci_name:
        return ""
    return sci_name.strip().replace("_", " ")


def normalize_species_records(raw_rows: list[dict]) -> tuple[list[dict], list[dict]]:
    records = []
    diagnostics = []
    counts_by_id = Counter()

    for entry in raw_rows:
        source = entry["_source"]
        source_row = entry["_source_row"]
        provider_id = source.get("id", "").strip()
        if not provider_id:
            diagnostics.append({
                "code": "missing_source_record_id",
                "record_type": "species",
                "source_row": source_row,
            })
            continue
        counts_by_id[provider_id] += 1

    for entry in raw_rows:
        source = entry["_source"]
        source_row = entry["_source_row"]
        provider_id = source.get("id", "").strip()
        if not provider_id:
            continue
        sci_name = source.get("sciName", "")
        normalized_name = normalize_species_name(sci_name)
        records.append({
            "record_type": "species",
            "provider": PROVIDER,
            "provider_record_id": provider_id,
            "source_row": source_row,
            "original": {
                "id": source["id"],
                "sciName": sci_name,
                "genus": source.get("genus", ""),
                "specificEpithet": source.get("specificEpithet", ""),
                "authoritySpeciesAuthor": source.get("authoritySpeciesAuthor", ""),
                "authoritySpeciesYear": source.get("authoritySpeciesYear", ""),
                "authorityParentheses": source.get("authorityParentheses", ""),
                "originalNameCombination": source.get("originalNameCombination", ""),
            },
            "source_values": source,
            "normalized": {
                "scientific_name": normalized_name,
                "genus": source.get("genus", "").strip(),
                "specific_epithet": source.get("specificEpithet", "").strip(),
                "name_spaces_from_underscores": "_" in sci_name,
            },
            "classification": {
                key: source.get(key, "")
                for key in (
                    "subclass", "infraclass", "magnorder", "superorder",
                    "order", "suborder", "infraorder", "parvorder",
                    "superfamily", "family", "subfamily", "tribe",
                    "subtribe", "genus", "subgenus",
                )
            },
        })

    for provider_id, count in sorted(counts_by_id.items()):
        if count > 1:
            diagnostics.append({
                "code": "duplicate_source_record_id",
                "record_type": "species",
                "provider_record_id": provider_id,
                "row_count": count,
            })

    return records, diagnostics


def normalize_synonym_records(
    raw_rows: list[dict],
    species_ids: set[str],
    species_id_counts: Optional[dict[str, int]] = None,
) -> tuple[list[dict], list[dict]]:
    records = []
    diagnostics = []
    counts_by_id = Counter()

    for entry in raw_rows:
        source = entry["_source"]
        provider_id = source.get("MDD_syn_ID", "").strip()
        if provider_id:
            counts_by_id[provider_id] += 1
        else:
            diagnostics.append({
                "code": "missing_source_record_id",
                "record_type": "synonym",
                "source_row": entry["_source_row"],
            })

    for entry in raw_rows:
        source = entry["_source"]
        source_row = entry["_source_row"]
        provider_id = source.get("MDD_syn_ID", "").strip()
        target_id = source.get("MDD_species_id", "").strip()
        validity = source.get("MDD_validity", "").strip()

        if target_id and target_id not in species_ids:
            target_status = "missing_species_target"
            diagnostics.append({
                "code": "missing_accepted_target",
                "record_type": "synonym",
                "source_row": source_row,
                "provider_record_id": provider_id,
                "MDD_species_id": target_id,
            })
        elif target_id and species_id_counts and species_id_counts.get(target_id) == 1:
            target_status = "resolved_species_target"
            # Source-level resolution only: the MDD species row exists and
            # its provider ID is unique in this snapshot.
        elif target_id:
            target_status = "ambiguous_species_target"
            diagnostics.append({
                "code": "ambiguous_accepted_target",
                "record_type": "synonym",
                "source_row": source_row,
                "provider_record_id": provider_id,
                "MDD_species_id": target_id,
            })
        else:
            target_status = "missing_target_id"
            diagnostics.append({
                "code": "missing_accepted_target",
                "record_type": "synonym",
                "source_row": source_row,
                "provider_record_id": provider_id,
                "MDD_species_id": None,
            })

        record_type = "species" if validity == "species" else "synonym"
        records.append({
            "record_type": record_type,
            "provider": PROVIDER,
            "provider_record_id": provider_id or None,
            "source_row": source_row,
            "original": {
                "MDD_syn_ID": source["MDD_syn_ID"],
                "MDD_species": source["MDD_species"],
                "MDD_root_name": source["MDD_root_name"],
                "MDD_author": source["MDD_author"],
                "MDD_year": source["MDD_year"],
                "MDD_original_combination": source["MDD_original_combination"],
                "MDD_normalized_original_combination": source["MDD_normalized_original_combination"],
                "MDD_nomenclature_status": source["MDD_nomenclature_status"],
                "MDD_validity": source["MDD_validity"],
                "MDD_original_rank": source["MDD_original_rank"],
                "MDD_variant_of": source["MDD_variant_of"],
                "MDD_species_id": source["MDD_species_id"],
            },
            "source_values": source,
            "normalized": {
                "scientific_name": source["MDD_species"].strip(),
                "root_name": source["MDD_root_name"].strip(),
                "accepted_target_id": target_id or None,
            },
            "accepted_target_status": target_status,
        })

    for provider_id, count in sorted(counts_by_id.items()):
        if count > 1:
            diagnostics.append({
                "code": "duplicate_source_record_id",
                "record_type": "synonym",
                "provider_record_id": provider_id,
                "row_count": count,
                "excess_occurrences": count - 1,
                "identical_source_values": (
                    len({
                        tuple(sorted(
                            source_row["_source"].items()
                        ))
                        for source_row in raw_rows
                        if source_row["_source"].get("MDD_syn_ID", "").strip() == provider_id
                    }) == 1
                ),
            })

    return records, diagnostics


def validate_snapshot(
    species_records: list[dict],
    synonym_records: list[dict],
    diagnostics: list[dict],
    source_summary: dict,
) -> list[str]:
    errors = []
    species_ids = [r["provider_record_id"] for r in species_records]
    if len(species_ids) != len(set(species_ids)):
        errors.append("species source record IDs are not unique")
    species_id_set = set(species_ids)

    if source_summary["species_rows_read"] != source_summary["species_records_written"] + source_summary["species_skipped_rows"]:
        errors.append("species source row accounting mismatch")
    if source_summary["synonym_rows_read"] != source_summary["synonym_records_written"] + source_summary["synonym_skipped_rows"]:
        errors.append("synonym source row accounting mismatch")

    for record in synonym_records:
        if record["record_type"] not in ("species", "synonym"):
            errors.append("invalid normalized MDD record type")
        if record["normalized"]["accepted_target_id"] is not None:
            if record["accepted_target_status"] == "resolved_species_target":
                if record["normalized"]["accepted_target_id"] not in species_id_set:
                    errors.append(
                        f"resolved synonym target absent from species records: "
                        f"{record['normalized']['accepted_target_id']}"
                    )

    return errors


def validate_mdd_snapshot(output_dir: str | Path) -> list[str]:
    output_dir = Path(output_dir)
    errors = []
    required = [
        "source-snapshot.json",
        "species.json",
        "synonyms.json",
        "diagnostics.json",
        "summary.json",
        "build-manifest.json",
    ]
    for filename in required:
        if not (output_dir / filename).is_file():
            errors.append(f"missing output artifact: {filename}")
    if errors:
        return errors

    try:
        source_snapshot = json.loads(
            (output_dir / "source-snapshot.json").read_text(encoding="utf-8")
        )
        species_doc = json.loads(
            (output_dir / "species.json").read_text(encoding="utf-8")
        )
        synonym_doc = json.loads(
            (output_dir / "synonyms.json").read_text(encoding="utf-8")
        )
        diagnostics_doc = json.loads(
            (output_dir / "diagnostics.json").read_text(encoding="utf-8")
        )
        summary_doc = json.loads(
            (output_dir / "summary.json").read_text(encoding="utf-8")
        )
        build_manifest = json.loads(
            (output_dir / "build-manifest.json").read_text(encoding="utf-8")
        )
    except (json.JSONDecodeError, OSError) as error:
        return [f"invalid MDD snapshot JSON: {error}"]

    species = species_doc.get("entries")
    synonyms = synonym_doc.get("entries")
    diagnostics = diagnostics_doc.get("entries")
    summary = summary_doc.get("summary")
    if not isinstance(species, list) or not isinstance(synonyms, list):
        return ["species or synonym entries are not arrays"]
    if not isinstance(diagnostics, list) or not isinstance(summary, dict):
        return ["diagnostics or summary are malformed"]

    if len(species) != 6904:
        errors.append(f"expected 6904 MDD species records, got {len(species)}")
    if len(synonyms) != 66616:
        errors.append(f"expected 66616 MDD synonym/source records, got {len(synonyms)}")

    species_ids = [
        record.get("provider_record_id")
        for record in species
    ]
    if any(not value for value in species_ids):
        errors.append("species records contain missing provider IDs")
    if len(species_ids) != len(set(species_ids)):
        errors.append("species source record IDs are not unique")

    synonym_ids = [
        record.get("provider_record_id")
        for record in synonyms
        if record.get("provider_record_id") is not None
    ]
    duplicate_synonym_ids = {
        value for value, count in Counter(synonym_ids).items() if count > 1
    }
    if duplicate_synonym_ids:
        diagnostic_ids = {
            entry.get("provider_record_id")
            for entry in diagnostics
            if entry.get("code") == "duplicate_source_record_id"
        }
        if duplicate_synonym_ids != diagnostic_ids:
            errors.append("duplicate synonym IDs are not completely accounted for")

    species_id_set = set(species_ids)
    missing_targets = 0
    for record in synonyms:
        target_id = record.get("normalized", {}).get("accepted_target_id")
        status = record.get("accepted_target_status")
        if status in ("missing_species_target", "missing_target_id"):
            missing_targets += 1
    if missing_targets != summary.get("missing_accepted_targets"):
        errors.append("missing accepted-target summary mismatch")

    for source_file in source_snapshot.get("source_files", []):
        path = Path("data/initial_lists/raw_source/MDD") / source_file["filename"]
        if not path.is_file():
            if source_file["role"] == "release_metadata":
                path = Path("data/initial_lists/raw_source/MDD") / source_file["filename"]
            if not path.is_file():
                errors.append(f"source file missing: {source_file['filename']}")
                continue
        try:
            if path.stat().st_size != source_file["size_bytes"]:
                errors.append(f"source size mismatch: {source_file['filename']}")
            if sha256_file(path) != source_file["sha256"]:
                errors.append(f"source checksum mismatch: {source_file['filename']}")
        except OSError as error:
            errors.append(f"source file validation failed: {error}")

    scientific_hash = build_manifest.get("scientific_content_hash")
    recomputed_hash = scientific_content_hash(
        source_snapshot,
        species,
        synonyms,
        diagnostics,
        summary,
    )
    if scientific_hash != recomputed_hash:
        errors.append("build manifest scientific-content hash mismatch")
    summary_doc_payload = None
    try:
        summary_doc_payload = json.loads(
            (output_dir / "summary.json").read_text(encoding="utf-8")
        )
    except (json.JSONDecodeError, OSError):
        pass
    if not isinstance(summary_doc_payload, dict) or summary_doc_payload.get("scientific_content_hash") != recomputed_hash:
        errors.append("summary scientific-content hash mismatch")

    artifacts = build_manifest.get("artifacts")
    if not isinstance(artifacts, dict):
        errors.append("build manifest artifact list missing")
    else:
        for filename, expected in artifacts.items():
            path = output_dir / filename
            if not path.is_file():
                errors.append(f"missing artifact: {filename}")
                continue
            if path.stat().st_size != expected.get("size_bytes"):
                errors.append(f"artifact size mismatch: {filename}")
            if sha256_file(path) != expected.get("sha256"):
                errors.append(f"artifact checksum mismatch: {filename}")

    return errors


def scientific_content_hash(
    source_snapshot: dict,
    species_records: list[dict],
    synonym_records: list[dict],
    diagnostics: list[dict],
    summary: dict,
) -> str:
    scientific = {
        "source_snapshot": source_snapshot,
        "species_records": species_records,
        "synonym_records": synonym_records,
        "diagnostics": diagnostics,
        "summary": summary,
    }
    return sha256_bytes(canonical_json_bytes(scientific))


def write_json_atomic(path: Path, document: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with temporary.open("w", encoding="utf-8", newline="\n") as output:
            output.write(canonical_json(document))
            output.flush()
            os.fsync(output.fileno())
    except Exception:
        temporary.unlink(missing_ok=True)
        raise
    os.replace(temporary, path)


def atomic_publish(output_dir: Path, documents: dict[str, dict]) -> None:
    output_dir = output_dir.resolve()
    output_dir.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(
        tempfile.mkdtemp(prefix=f".{output_dir.name}.staging-", dir=output_dir.parent)
    )
    backup = None
    try:
        for filename, document in documents.items():
            write_json_atomic(staging / filename, document)

        if output_dir.exists():
            backup = Path(
                tempfile.mkdtemp(prefix=f".{output_dir.name}.backup-", dir=output_dir.parent)
            )
            shutil.rmtree(backup)
            os.rename(output_dir, backup)
        try:
            os.rename(staging, output_dir)
        except Exception:
            if backup is not None and backup.exists():
                os.rename(backup, output_dir)
                backup = None
            raise
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        if backup is not None and backup.exists():
            shutil.rmtree(backup, ignore_errors=True)


def ingest_mdd(
    species_path: str | Path,
    synonym_path: str | Path,
    release_path: str | Path,
    output_dir: str | Path,
) -> dict:
    species_path = Path(species_path)
    synonym_path = Path(synonym_path)
    release_path = Path(release_path)
    output_dir = Path(output_dir)

    release_metadata = read_release_metadata(release_path)
    species_hash = sha256_file(species_path)
    synonym_hash = sha256_file(synonym_path)

    filename_mismatch = []
    declared_species = release_metadata.get("declared_species_filename")
    declared_synonym = release_metadata.get("declared_synonym_filename")
    if declared_species != species_path.name:
        filename_mismatch.append({
            "kind": "species_filename_metadata_mismatch",
            "declared": declared_species,
            "actual": species_path.name,
        })
    if declared_synonym != synonym_path.name:
        filename_mismatch.append({
            "kind": "synonym_filename_metadata_mismatch",
            "declared": declared_synonym,
            "actual": synonym_path.name,
        })

    species_raw, species_read = read_csv_rows(
        species_path,
        SPECIES_REQUIRED_FIELDS,
    )
    synonym_raw, synonym_read = read_csv_rows(
        synonym_path,
        SYNONYM_REQUIRED_FIELDS,
    )

    species_records, species_diagnostics = normalize_species_records(species_raw)
    species_ids = {
        record["provider_record_id"]
        for record in species_records
    }
    species_id_counts = Counter(
        record["provider_record_id"]
        for record in species_records
    )
    synonym_records, synonym_diagnostics = normalize_synonym_records(
        synonym_raw,
        species_ids,
        dict(species_id_counts),
    )

    diagnostics = []
    diagnostics.extend(species_read["diagnostics"])
    diagnostics.extend(synonym_read["diagnostics"])
    diagnostics.extend(species_diagnostics)
    diagnostics.extend(synonym_diagnostics)
    for mismatch in filename_mismatch:
        diagnostics.append({
            "code": mismatch["kind"],
            "declared": mismatch["declared"],
            "actual": mismatch["actual"],
        })

    summary = {
        "provider": PROVIDER,
        "release": RELEASE,
        "release_date": RELEASE_DATE,
        "species_rows_read": species_read["rows_read"],
        "species_records_written": len(species_records),
        "species_skipped_rows": species_read["malformed_rows"] + (
            species_read["rows_read"] - species_read["malformed_rows"] - len(species_records)
        ),
        "synonym_rows_read": synonym_read["rows_read"],
        "synonym_records_written": len(synonym_records),
        "synonym_skipped_rows": synonym_read["malformed_rows"] + (
            synonym_read["rows_read"] - synonym_read["malformed_rows"] - len(synonym_records)
        ),
        "species_unique_provider_ids": len(species_ids),
        "synonym_unique_provider_ids": len({
            record["provider_record_id"]
            for record in synonym_records
            if record["provider_record_id"] is not None
        }),
        "duplicate_synonym_provider_id_values": sum(
            1 for diagnostic in synonym_diagnostics
            if diagnostic["code"] == "duplicate_source_record_id"
        ),
        "duplicate_synonym_excess_occurrences": sum(
            diagnostic["excess_occurrences"]
            for diagnostic in synonym_diagnostics
            if diagnostic["code"] == "duplicate_source_record_id"
        ),
        "missing_accepted_targets": sum(
            1 for record in synonym_records
            if record["accepted_target_status"] in ("missing_species_target", "missing_target_id")
        ),
        "diagnostic_count": len(diagnostics),
        "filename_metadata_mismatch": bool(filename_mismatch),
    }

    source_snapshot = {
        "schema": SOURCE_SNAPSHOT_SCHEMA,
        "source_snapshot_id": None,
        "source_snapshot_key": (
            f"mdd:v2.5:{species_hash}:{synonym_hash}"
        ),
        "provider": PROVIDER,
        "release": RELEASE,
        "release_date": RELEASE_DATE,
        "source_files": [
            {
                "filename": species_path.name,
                "size_bytes": species_path.stat().st_size,
                "sha256": species_hash,
                "role": "species",
            },
            {
                "filename": synonym_path.name,
                "size_bytes": synonym_path.stat().st_size,
                "sha256": synonym_hash,
                "role": "synonym",
            },
            {
                "filename": release_path.name,
                "size_bytes": release_path.stat().st_size,
                "sha256": sha256_file(release_path),
                "role": "release_metadata",
            },
        ],
        "release_metadata": release_metadata,
        "retrieval_timestamp": None,
        "retrieval_status": "unverified",
        "rights_status": "not_verified_for_public_redistribution",
        "provenance": {
            "sources": [
                {
                    "provider": PROVIDER,
                    "sourceRecordId": species_path.name,
                    "providerRelease": RELEASE,
                    "retrievedAt": None,
                    "method": "retained_local_mdd_species_csv",
                    "notes": "Exact original bytes and source fields retained.",
                },
                {
                    "provider": PROVIDER,
                    "sourceRecordId": synonym_path.name,
                    "providerRelease": RELEASE,
                    "retrievedAt": None,
                    "method": "retained_local_mdd_synonym_csv",
                    "notes": "Exact original bytes and source fields retained.",
                },
            ]
        },
        "filename_mismatch": filename_mismatch,
    }

    errors = validate_snapshot(
        species_records,
        synonym_records,
        diagnostics,
        summary,
    )
    if errors:
        raise MDDIngestionError("; ".join(errors))

    scientific_hash = scientific_content_hash(
        source_snapshot,
        species_records,
        synonym_records,
        diagnostics,
        summary,
    )

    build_manifest = {
        "schema": BUILD_MANIFEST_SCHEMA,
        "pipeline_version": PIPELINE_VERSION,
        "provider": PROVIDER,
        "release": RELEASE,
        "build_timestamp": utc_timestamp(),
        "source_snapshot_key": source_snapshot["source_snapshot_key"],
        "source_sha256": {
            "species": species_hash,
            "synonym": synonym_hash,
            "release_metadata": sha256_file(release_path),
        },
        "software": {
            "python": sys.version.split()[0],
            "implementation": "scripts/pipeline/ingest_mdd_v2_5.py",
        },
        "scientific_content_hash": scientific_hash,
        "operational_metadata_excluded": [
            "build_timestamp",
            "machine_specific_paths",
        ],
        "validation": {
            "status": "passed",
            "species_records": len(species_records),
            "synonym_records": len(synonym_records),
            "diagnostic_count": len(diagnostics),
        },
    }

    documents = {
        "source-snapshot.json": source_snapshot,
        "species.json": {
            "schema": "cladovision.mdd-v2.5-species.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": species_records,
        },
        "synonyms.json": {
            "schema": "cladovision.mdd-v2.5-synonyms.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": synonym_records,
        },
        "diagnostics.json": {
            "schema": "cladovision.mdd-v2.5-diagnostics.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": diagnostics,
        },
        "summary.json": {
            "schema": "cladovision.mdd-v2.5-summary.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "summary": summary,
            "scientific_content_hash": scientific_hash,
        },
        "build-manifest.json": build_manifest,
    }

    artifact_manifest = {}
    for filename, document in documents.items():
        if filename == "build-manifest.json":
            continue
        data = canonical_json_bytes(document)
        artifact_manifest[filename] = {
            "size_bytes": len(data),
            "sha256": sha256_bytes(data),
        }
    build_manifest["artifacts"] = artifact_manifest
    build_manifest["build_manifest_schema"] = BUILD_MANIFEST_SCHEMA

    documents["build-manifest.json"] = build_manifest

    # The build manifest is operational metadata and is not hashed into itself.
    build_manifest["artifacts"] = artifact_manifest

    atomic_publish(output_dir, documents)
    return {
        "source_snapshot": source_snapshot,
        "species_count": len(species_records),
        "synonym_count": len(synonym_records),
        "diagnostic_count": len(diagnostics),
        "scientific_content_hash": scientific_hash,
    }


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Ingest retained MDD v2.5 provider files."
    )
    parser.add_argument("--validate", action="store_true")
    parser.add_argument("--species", default=DEFAULT_SPECIES)
    parser.add_argument("--synonyms", default=DEFAULT_SYNONYM)
    parser.add_argument("--release-metadata", default=DEFAULT_RELEASE)
    parser.add_argument("--output", default=DEFAULT_OUTPUT)
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    try:
        if args.validate:
            errors = validate_mdd_snapshot(args.output)
            if errors:
                print("mdd snapshot validation failed:", file=sys.stderr)
                for error in errors:
                    print(f"  - {error}", file=sys.stderr)
                return 1
            print("mdd snapshot validation passed")
            return 0
        result = ingest_mdd(
            args.species,
            args.synonyms,
            args.release_metadata,
            args.output,
        )
    except (MDDIngestionError, OSError) as error:
        print(f"mdd ingestion error: {error}", file=sys.stderr)
        return 1
    print(
        f"ingested MDD v2.5: {result['species_count']} species, "
        f"{result['synonym_count']} synonym/source records, "
        f"{result['diagnostic_count']} diagnostics"
    )
    print(f"scientific_content_hash: {result['scientific_content_hash']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Source-faithful ingestion for Catalogue of Life Base 26.10."""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Optional


csv.field_size_limit(sys.maxsize)


PROVIDER = "Catalogue of Life"
RELEASE = "26.10"
RELEASE_ALIAS = "COL26.10"
RELEASE_DATE = "2026-10-14"
PIPELINE_VERSION = "catalogue-of-life-base-26.10-ingestion-v1"

DEFAULT_SOURCE = "data/initial_lists/raw_source/catalogueoflife_small"
DEFAULT_OUTPUT = "data/providers/catalogue-of-life-base-26.10"

DERIVED_TABLES = (
    "NameUsage.tsv",
    "NameRelation.tsv",
    "Reference.tsv",
    "Distribution.tsv",
    "VernacularName.tsv",
    "TypeMaterial.tsv",
    "SpeciesEstimate.tsv",
)

HEADER_ONLY_TABLES = (
    "Media.tsv",
    "SpeciesInteraction.tsv",
    "TaxonConceptRelation.tsv",
    "TaxonProperty.tsv",
)

REQUIRED_SOURCE_FILES = {
    "Distribution.tsv",
    "Media.tsv",
    "NameRelation.tsv",
    "NameUsage.tsv",
    "Reference.tsv",
    "SpeciesEstimate.tsv",
    "SpeciesInteraction.tsv",
    "TaxonConceptRelation.tsv",
    "TaxonProperty.tsv",
    "TypeMaterial.tsv",
    "VernacularName.tsv",
    "logo.png",
    "metadata.yaml",
    "reference.bib",
}

SOURCE_FILE_ROLES = {
    "Distribution.tsv": "primary_table",
    "Media.tsv": "primary_table",
    "NameRelation.tsv": "relationship_table",
    "NameUsage.tsv": "primary_table",
    "Reference.tsv": "reference_table",
    "SpeciesEstimate.tsv": "primary_table",
    "SpeciesInteraction.tsv": "relationship_table",
    "TaxonConceptRelation.tsv": "relationship_table",
    "TaxonProperty.tsv": "primary_table",
    "TypeMaterial.tsv": "primary_table",
    "VernacularName.tsv": "primary_table",
    "logo.png": "image",
    "metadata.yaml": "metadata",
    "reference.bib": "bibliographic_representation",
}


class CoLIngestionError(ValueError):
    """Raised when source or snapshot validation fails."""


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


def jsonl_bytes(records: Iterable[dict]) -> bytes:
    return "".join(
        json.dumps(
            record,
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        ) + "\n"
        for record in records
    ).encode("utf-8")


def _read_metadata_yaml(path: Path) -> dict:
    if not path.is_file():
        return {}
    metadata = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$", line)
        if not match:
            continue
        key, value = match.groups()
        value = value.strip()
        if value.startswith('"') and value.endswith('"'):
            value = value[1:-1]
        metadata[key] = value
    return metadata


def _bib_entry_count(path: Path) -> int:
    count = 0
    with path.open("rb") as source:
        for line in source:
            if re.match(br"^@([A-Za-z][A-Za-z0-9_-]*)\{", line):
                count += 1
    return count


def source_file_format(path: Path) -> tuple[str, Optional[str], Optional[str]]:
    if path.suffix.lower() == ".tsv":
        return "tsv", "utf-8", "LF"
    if path.suffix.lower() == ".yaml":
        return "yaml", "utf-8", "LF"
    if path.suffix.lower() == ".bib":
        return "bibtex", "utf-8", "LF"
    if path.suffix.lower() == ".png":
        return "png", None, None
    return "unknown", None, None


def read_source_manifest(source_dir: Path) -> tuple[dict, list[dict]]:
    if not source_dir.is_dir():
        raise CoLIngestionError(f"missing Catalogue of Life Base source directory: {source_dir}")

    actual_files = sorted(
        path.name
        for path in source_dir.iterdir()
        if path.is_file()
    )
    missing = sorted(REQUIRED_SOURCE_FILES - set(actual_files))
    unexpected = sorted(set(actual_files) - REQUIRED_SOURCE_FILES)
    if missing:
        raise CoLIngestionError(
            f"missing required Base source files: {', '.join(missing)}"
        )

    metadata = _read_metadata_yaml(source_dir / "metadata.yaml")
    source_files = []
    table_headers = {}
    table_counts = {}

    for filename in sorted(actual_files):
        path = source_dir / filename
        file_format, encoding, newline = source_file_format(path)
        entry = {
            "relative_path": filename,
            "filename": filename,
            "size_bytes": path.stat().st_size,
            "sha256": sha256_file(path),
            "format": file_format,
            "encoding": encoding,
            "newline": newline,
            "role": SOURCE_FILE_ROLES.get(filename, "auxiliary"),
            "record_count": None,
            "header": None,
        }

        if filename.endswith(".tsv"):
            header, record_count, malformed_count = inspect_tsv(path)
            entry["header"] = header
            entry["record_count"] = record_count
            entry["malformed_row_count"] = malformed_count
            table_headers[filename] = header
            table_counts[filename] = record_count
        elif filename == "reference.bib":
            entry["record_count"] = _bib_entry_count(path)
            table_counts[filename] = entry["record_count"]

        source_files.append(entry)

    try:
        source_directory_relative = str(source_dir.relative_to(Path.cwd()))
    except ValueError:
        source_directory_relative = "catalogueoflife_small"

    source_snapshot = {
        "schema": "cladovision.catalogue-of-life-base-26.10-source-snapshot.v1",
        "provider": PROVIDER,
        "release": RELEASE,
        "release_alias": RELEASE_ALIAS,
        "release_date": RELEASE_DATE,
        "provider_metadata": {
            "key": metadata.get("key"),
            "doi": metadata.get("doi"),
            "title": metadata.get("title"),
            "alias": metadata.get("alias"),
            "issued": metadata.get("issued"),
            "version": metadata.get("version"),
        },
        "source_directory": source_directory_relative,
        "source_files": source_files,
        "unexpected_source_files": unexpected,
    }
    return source_snapshot, source_files


def inspect_tsv(path: Path) -> tuple[list[str], int, int]:
    with path.open("r", encoding="utf-8", newline="") as source:
        reader = csv.reader(source, delimiter="\t", quotechar='"')
        try:
            header = next(reader)
        except StopIteration:
            return [], 0, 0
        record_count = 0
        malformed_count = 0
        for row in reader:
            record_count += 1
            if len(row) != len(header):
                malformed_count += 1
    return header, record_count, malformed_count


def stream_tsv(path: Path):
    with path.open("r", encoding="utf-8", newline="") as source:
        for line_number, line in enumerate(source, start=1):
            if line_number == 1:
                parsed_header = next(csv.reader([line], delimiter="\t", quotechar='"'))
                yield 1, parsed_header, None
                continue
            parsed = next(
                csv.reader([line], delimiter="\t", quotechar='"'),
                [],
            )
            yield line_number, None, parsed


def _required_text(value: str | None) -> bool:
    return value is not None and str(value).strip() != ""


def _record(provider_id: str | None, source_table: str, source_line: int, fields: dict) -> dict:
    return {
        "provider_record_id": provider_id,
        "source_table": source_table,
        "source_line": source_line,
        "source_values": fields,
    }


def _diagnostic_duplicate(table: str, id_field: str, provider_id: str, count: int, source_lines: list[int]) -> dict:
    return {
        "code": "duplicate_source_record_id",
        "source_table": table,
        "id_field": id_field,
        "provider_record_id": provider_id,
        "row_count": count,
        "excess_occurrences": count - 1,
        "source_lines": source_lines[:100],
    }


def atomic_publish(
    output_dir: Path,
    documents: dict[str, dict | bytes],
    files: Optional[dict[str, Path]] = None,
) -> None:
    output_dir = output_dir.resolve()
    output_dir.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(
        tempfile.mkdtemp(prefix=f".{output_dir.name}.staging-", dir=output_dir.parent)
    )
    backup = None
    try:
        for filename, document in documents.items():
            path = staging / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
            with temporary.open("wb") as output:
                data = document if isinstance(document, bytes) else canonical_json_bytes(document)
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, path)
        for relative_path, source_path in (files or {}).items():
            destination = staging / relative_path
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporary = destination.with_name(
                f".{destination.name}.{os.getpid()}.tmp"
            )
            shutil.copyfile(source_path, temporary)
            os.replace(temporary, destination)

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


def _source_key(source_files: list[dict]) -> str:
    digest = hashlib.sha256()
    for source_file in sorted(source_files, key=lambda item: item["relative_path"]):
        payload = canonical_json_bytes({
            "relative_path": source_file["relative_path"],
            "size_bytes": source_file["size_bytes"],
            "sha256": source_file["sha256"],
        })
        digest.update(len(payload).to_bytes(8, "big"))
        digest.update(payload)
    return f"catalogue-of-life:base:26.10:{digest.hexdigest()}"


@contextmanager
def deterministic_gzip_text(path: Path):
   with path.open("wb") as raw:
       with gzip.GzipFile(
           fileobj=raw,
           mode="wb",
           filename="",
           mtime=0,
       ) as compressed:
           with io.TextIOWrapper(
               compressed,
               encoding="utf-8",
               newline="\n",
           ) as output:
               yield output


def _write_jsonl(path: Path, records: Iterable[dict]) -> int:
    count = 0
    with path.open("wb") as raw:
        with gzip.GzipFile(
            fileobj=raw,
            mode="wb",
            filename="",
            mtime=0,
        ) as compressed:
            with io.TextIOWrapper(compressed, encoding="utf-8", newline="\n") as output:
                for record in records:
                    output.write(
                        json.dumps(
                            record,
                            ensure_ascii=False,
                            allow_nan=False,
                            sort_keys=True,
                            separators=(",", ":"),
                        )
                        + "\n"
                    )
                    count += 1
    return count


def _duplicate_rows(
    connection: sqlite3.Connection,
    table_name: str,
    source_table: str,
    id_field: str,
) -> tuple[list[dict], int]:
    result = []
    missing = connection.execute(
        "SELECT COUNT(*) FROM primary_ids WHERE table_name=? AND id=''",
        (table_name,),
    ).fetchone()[0]
    for provider_id, row_count in connection.execute(
        f"""
        SELECT id, COUNT(*)
        FROM primary_ids
        WHERE table_name=? AND id!=''
        GROUP BY id
        HAVING COUNT(*) > 1
        ORDER BY id
        """,
        (table_name,),
    ):
        lines = []
        result.append(
            _diagnostic_duplicate(
                source_table,
                id_field,
                provider_id,
                row_count,
                lines,
            )
        )
    return result, missing


def scientific_content_hash(
    source_snapshot: dict,
    index_manifest: list[dict],
    malformed_rows: list[dict],
    diagnostics: list[dict],
    summary: dict,
    comparison: dict,
) -> str:
    scientific = {
        "source_snapshot": source_snapshot,
        "comparison": comparison,
        "derived_indexes": index_manifest,
        "malformed_rows": malformed_rows,
        "diagnostics": diagnostics,
        "summary": summary,
    }
    return sha256_bytes(canonical_json_bytes(scientific))


def ingest_catalogue_of_life_base(
    source_dir: str | Path,
    output_dir: str | Path,
) -> dict:
    source_dir = Path(source_dir)
    output_dir = Path(output_dir)

    source_snapshot, source_files = read_source_manifest(source_dir)
    source_snapshot["source_snapshot_key"] = _source_key(source_files)

    work_dir = Path(
        tempfile.mkdtemp(prefix="catalogue-of-life-base-build-", dir="/tmp")
    )
    index_dir = work_dir / "indexes"
    index_dir.mkdir(parents=True)
    malformed_path = work_dir / "malformed-rows.jsonl"

    connection = sqlite3.connect(work_dir / "build-index.sqlite")
    connection.execute("PRAGMA journal_mode=OFF")
    connection.execute("PRAGMA synchronous=OFF")
    connection.execute("PRAGMA temp_store=FILE")
    connection.execute(
        """
        CREATE TABLE primary_ids (
            table_name TEXT NOT NULL,
            id TEXT
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE malformed_target_candidates (
            table_name TEXT NOT NULL,
            id TEXT NOT NULL
        )
        """
    )
    connection.execute(
        "CREATE INDEX primary_ids_lookup ON primary_ids(table_name, id)"
    )
    connection.execute(
        "CREATE INDEX malformed_target_lookup "
        "ON malformed_target_candidates(table_name, id)"
    )

    diagnostics = []
    malformed_rows = []
    table_counts = {
        entry["filename"]: entry["record_count"]
        for entry in source_files
        if entry["record_count"] is not None
    }
    table_headers = {}

    def append_malformed(
        source_table: str,
        source_line: int,
        raw_line: str,
        raw_fields: list[str],
        expected_field_count: int,
    ) -> None:
        malformed = {
            "code": "malformed_tsv_row",
            "source_table": source_table,
            "source_line": source_line,
            "expected_field_count": expected_field_count,
            "raw_field_count": len(raw_fields),
            "raw_fields": raw_fields,
            "raw_line": raw_line,
            "parsing_problem": (
                "raw_field_count differs from header field count"
            ),
        }
        malformed_rows.append(malformed)
        diagnostics.append(malformed)

        target_table = {
            "NameUsage.tsv": "NameUsage",
            "Reference.tsv": "Reference",
            "TypeMaterial.tsv": "TypeMaterial",
        }.get(source_table)
        if target_table is not None:
            header = table_headers.get(source_table)
            id_index = header.index("col:ID") if header and "col:ID" in header else None
            candidate_id = None
            if (
                id_index is not None
                and id_index == 0
                and len(raw_fields) > id_index
            ):
                candidate_id = raw_fields[id_index]
                if candidate_id == "":
                    candidate_id = None
            if candidate_id is not None:
                connection.execute(
                    "INSERT INTO malformed_target_candidates VALUES (?, ?)",
                    (target_table, candidate_id),
                )
            else:
                diagnostics.append({
                    "code": "uncheckable_malformed_target_row",
                    "source_table": source_table,
                    "source_line": source_line,
                    "reason": (
                        "malformed row has no reliably identifiable col:ID "
                        "in the source-ID column"
                    ),
                })

    def process_rows(source_table: str):
        path = source_dir / source_table
        data_rows = 0
        header = None
        for source_line, parsed_header, fields in stream_tsv(path):
            if parsed_header is not None:
                header = parsed_header
                table_headers[source_table] = header
                continue
            data_rows += 1
            if len(fields) != len(header):
                with path.open("r", encoding="utf-8", newline="") as source:
                    source.seek(0)
                    raw_line = ""
                    for line_number, line in enumerate(source, start=1):
                        if line_number == source_line:
                            raw_line = line.rstrip("\r\n")
                            break
                append_malformed(
                    source_table,
                    source_line,
                    raw_line,
                    fields,
                    len(header),
                )
                continue
            yield source_line, dict(zip(header, fields))
        table_counts[source_table] = data_rows

    def valid_rows(source_table: str, retain_malformed: bool = True):
        path = source_dir / source_table
        with path.open("r", encoding="utf-8", newline="") as source:
            reader = csv.reader(source, delimiter="\t", quotechar='"')
            try:
                header = next(reader)
            except StopIteration:
                return
            table_headers[source_table] = header
            data_rows = 0
            previous_line = reader.line_num
            for row in reader:
                start_line = previous_line + 1
                end_line = reader.line_num
                source_line = start_line
                previous_line = end_line
                data_rows += 1
                if len(row) != len(header):
                    if retain_malformed:
                        raw_line = ""
                        with path.open("r", encoding="utf-8", newline="") as raw_source:
                            raw_lines = []
                            for raw_line_number, raw_source_line in enumerate(raw_source, start=1):
                                if start_line <= raw_line_number <= end_line:
                                    raw_lines.append(raw_source_line.rstrip("\r\n"))
                                if raw_line_number > end_line:
                                    break
                            raw_line = "\n".join(raw_lines)
                        append_malformed(
                            source_table,
                            source_line,
                            raw_line,
                            row,
                            len(header),
                        )
                    continue
                yield source_line, dict(zip(header, row))
            table_counts[source_table] = data_rows

    # NameUsage identifiers and compact indexes.
    nu_identifier_path = index_dir / "nameusage-identifiers.jsonl.gz"
    nu_parent_path = index_dir / "nameusage-parents.jsonl.gz"
    nu_name_path = index_dir / "nameusage-names.jsonl.gz"

    nu_identifier_count = 0
    nu_parent_count = 0
    nu_name_count = 0
    with (
        deterministic_gzip_text(nu_identifier_path) as identifier_output,
        deterministic_gzip_text(nu_parent_path) as parent_output,
        deterministic_gzip_text(nu_name_path) as name_output,
    ):
        for source_line, fields in valid_rows("NameUsage.tsv", False):
            provider_id = fields.get("col:ID")
            provider_id = provider_id if provider_id != "" else None
            connection.execute(
                "INSERT INTO primary_ids VALUES (?, ?)",
                ("NameUsage", provider_id if provider_id is not None else ""),
            )
            identifier_output.write(
                json.dumps(
                    {
                        "provider_record_id": provider_id,
                        "source_table": "NameUsage.tsv",
                        "source_line": source_line,
                        "sourceID": fields.get("col:sourceID"),
                        "alternativeID": fields.get("col:alternativeID"),
                        "nameAlternativeID": fields.get("col:nameAlternativeID"),
                        "status": fields.get("col:status"),
                        "nameStatus": fields.get("col:nameStatus"),
                        "rank": fields.get("col:rank"),
                        "scientificName": fields.get("col:scientificName"),
                    },
                    ensure_ascii=False,
                    sort_keys=True,
                    separators=(",", ":"),
                )
                + "\n"
            )
            nu_identifier_count += 1
            parent_output.write(
                json.dumps(
                    {
                        "provider_record_id": provider_id,
                        "source_table": "NameUsage.tsv",
                        "source_line": source_line,
                        "parentID": fields.get("col:parentID"),
                        "basionymID": fields.get("col:basionymID"),
                    },
                    ensure_ascii=False,
                    sort_keys=True,
                    separators=(",", ":"),
                )
                + "\n"
            )
            nu_parent_count += 1
            name_output.write(
                json.dumps(
                    {
                        "provider_record_id": provider_id,
                        "source_table": "NameUsage.tsv",
                        "source_line": source_line,
                        "scientificName": fields.get("col:scientificName"),
                        "authorship": fields.get("col:authorship"),
                        "rank": fields.get("col:rank"),
                        "uninomial": fields.get("col:uninomial"),
                        "genericName": fields.get("col:genericName"),
                        "infragenericEpithet": fields.get("col:infragenericEpithet"),
                        "specificEpithet": fields.get("col:specificEpithet"),
                        "infraspecificEpithet": fields.get("col:infraspecificEpithet"),
                        "cultivarEpithet": fields.get("col:cultivarEpithet"),
                    },
                    ensure_ascii=False,
                    sort_keys=True,
                    separators=(",", ":"),
                )
                + "\n"
            )
            nu_name_count += 1
    connection.commit()

    # Reference compact index and primary-ID index.
    reference_path = index_dir / "references.jsonl.gz"

    def reference_records():
        for source_line, fields in valid_rows("Reference.tsv", False):
            provider_id = fields.get("col:ID")
            provider_id = provider_id if provider_id != "" else None
            connection.execute(
                "INSERT INTO primary_ids VALUES (?, ?)",
                ("Reference", provider_id if provider_id is not None else ""),
            )
            yield {
                "provider_record_id": provider_id,
                "source_table": "Reference.tsv",
                "source_line": source_line,
                "alternativeID": fields.get("col:alternativeID"),
                "sourceID": fields.get("col:sourceID"),
                "citation": fields.get("col:citation"),
                "type": fields.get("col:type"),
                "author": fields.get("col:author"),
                "title": fields.get("col:title"),
                "issued": fields.get("col:issued"),
                "doi": fields.get("col:doi"),
                "link": fields.get("col:link"),
            }

    reference_count = _write_jsonl(reference_path, reference_records())
    connection.commit()

    # Remaining compact derived indexes.
    name_relation_path = index_dir / "name-relations.jsonl.gz"
    distribution_path = index_dir / "distributions.jsonl.gz"
    vernacular_path = index_dir / "vernacular-names.jsonl.gz"
    type_material_path = index_dir / "type-material.jsonl.gz"
    species_estimate_path = index_dir / "species-estimates.jsonl.gz"

    def name_relation_records():
        for source_line, fields in valid_rows("NameRelation.tsv", False):
            yield {
                "source_table": "NameRelation.tsv",
                "source_line": source_line,
                "nameID": fields.get("col:nameID"),
                "relatedNameID": fields.get("col:relatedNameID"),
                "sourceID": fields.get("col:sourceID"),
                "type": fields.get("col:type"),
                "referenceID": fields.get("col:referenceID"),
                "page": fields.get("col:page"),
            }

    name_relation_count = _write_jsonl(name_relation_path, name_relation_records())

    def distribution_records():
        for source_line, fields in valid_rows("Distribution.tsv"):
            yield {
                "source_table": "Distribution.tsv",
                "source_line": source_line,
                "taxonID": fields.get("col:taxonID"),
                "sourceID": fields.get("col:sourceID"),
                "areaID": fields.get("col:areaID"),
                "area": fields.get("col:area"),
                "gazetteer": fields.get("col:gazetteer"),
                "establishmentMeans": fields.get("col:establishmentMeans"),
                "degreeOfEstablishment": fields.get("col:degreeOfEstablishment"),
                "pathway": fields.get("col:pathway"),
                "referenceID": fields.get("col:referenceID"),
            }

    distribution_count = _write_jsonl(distribution_path, distribution_records())

    def vernacular_records():
        for source_line, fields in valid_rows("VernacularName.tsv"):
            yield {
                "source_table": "VernacularName.tsv",
                "source_line": source_line,
                "taxonID": fields.get("col:taxonID"),
                "sourceID": fields.get("col:sourceID"),
                "name": fields.get("col:name"),
                "transliteration": fields.get("col:transliteration"),
                "language": fields.get("col:language"),
                "preferred": fields.get("col:preferred"),
                "country": fields.get("col:country"),
                "referenceID": fields.get("col:referenceID"),
            }

    vernacular_count = _write_jsonl(vernacular_path, vernacular_records())

    def type_material_records():
        for source_line, fields in valid_rows("TypeMaterial.tsv", False):
            provider_id = fields.get("col:ID")
            provider_id = provider_id if provider_id != "" else None
            connection.execute(
                "INSERT INTO primary_ids VALUES (?, ?)",
                ("TypeMaterial", provider_id if provider_id is not None else ""),
            )
            yield {
                "provider_record_id": provider_id,
                "source_table": "TypeMaterial.tsv",
                "source_line": source_line,
                "nameID": fields.get("col:nameID"),
                "sourceID": fields.get("col:sourceID"),
                "citation": fields.get("col:citation"),
                "status": fields.get("col:status"),
                "referenceID": fields.get("col:referenceID"),
                "page": fields.get("col:page"),
                "country": fields.get("col:country"),
                "locality": fields.get("col:locality"),
                "institutionCode": fields.get("col:institutionCode"),
                "catalogNumber": fields.get("col:catalogNumber"),
            }

    type_material_count = _write_jsonl(type_material_path, type_material_records())
    connection.commit()

    def species_estimate_records():
        for source_line, fields in valid_rows("SpeciesEstimate.tsv"):
            yield {
                "source_table": "SpeciesEstimate.tsv",
                "source_line": source_line,
                "taxonID": fields.get("col:taxonID"),
                "sourceID": fields.get("col:sourceID"),
                "estimate": fields.get("col:estimate"),
                "type": fields.get("col:type"),
                "referenceID": fields.get("col:referenceID"),
            }

    species_estimate_count = _write_jsonl(
        species_estimate_path,
        species_estimate_records(),
    )

    # Preserve malformed target rows and index only their reliably identifiable
    # source-ID column values before foreign-key classification begins.
    for target_table in (
        "NameUsage.tsv",
        "Reference.tsv",
        "TypeMaterial.tsv",
    ):
        for _source_line, _fields in valid_rows(target_table, True):
            pass

    # Duplicate and missing primary-ID diagnostics.
    for table_name, source_table, id_field in (
        ("NameUsage", "NameUsage.tsv", "col:ID"),
        ("Reference", "Reference.tsv", "col:ID"),
        ("TypeMaterial", "TypeMaterial.tsv", "col:ID"),
    ):
        duplicate_diagnostics, missing_count = _duplicate_rows(
            connection,
            table_name,
            source_table,
            id_field,
        )
        diagnostics.extend(duplicate_diagnostics)
        if missing_count:
            diagnostics.append({
                "code": "missing_source_record_id",
                "source_table": source_table,
                "id_field": id_field,
                "missing_id_row_count": missing_count,
            })

    # Create foreign-key lookup sets in SQLite to keep memory bounded.
    nu_ids = connection.execute(
        "SELECT COUNT(DISTINCT id) FROM primary_ids WHERE table_name='NameUsage' AND id IS NOT NULL"
    ).fetchone()[0]
    reference_ids = connection.execute(
        "SELECT COUNT(DISTINCT id) FROM primary_ids WHERE table_name='Reference' AND id IS NOT NULL"
    ).fetchone()[0]

    foreign_key_diagnostics = Counter()
    foreign_key_samples = {}

    def classify_foreign_key(
        source_table: str,
        field: str,
        target: str,
        source_line: int,
        referenced_id: str,
    ) -> None:
        key = (source_table, field, target)
        target_table = target.split(".", 1)[0]
        if id_exists(target_table, referenced_id):
            status = "valid"
        elif connection.execute(
            "SELECT 1 FROM malformed_target_candidates WHERE table_name=? AND id=? LIMIT 1",
            (target_table, referenced_id),
        ).fetchone() is not None:
            status = "uncheckable_target"
        else:
            status = "missing_target"
        if status == "valid":
            return
        category_key = (source_table, field, target, status)
        foreign_key_diagnostics[category_key] += 1
        foreign_key_samples.setdefault(category_key, [])
        if len(foreign_key_samples[category_key]) < 100:
            foreign_key_samples[category_key].append({
                "source_line": source_line,
                "referenced_id": referenced_id,
            })

    def id_exists(table_name: str, provider_id: str) -> bool:
        return connection.execute(
            "SELECT 1 FROM primary_ids WHERE table_name=? AND id=? LIMIT 1",
            (table_name, provider_id),
        ).fetchone() is not None

    # Foreign-key checks.
    for source_line, fields in valid_rows("NameUsage.tsv", False):
        provider_id = fields.get("col:ID")
        for field in ("col:parentID", "col:basionymID"):
            referenced = fields.get(field)
            if referenced:
                if not id_exists("NameUsage", referenced):
                    classify_foreign_key("NameUsage.tsv", field, "NameUsage.col:ID", source_line, referenced)
        for field in ("col:nameReferenceID", "col:accordingToID", "col:referenceID"):
            referenced = fields.get(field)
            if referenced:
                if not id_exists("Reference", referenced):
                    classify_foreign_key("NameUsage.tsv", field, "Reference.col:ID", source_line, referenced)

    for source_line, fields in valid_rows("NameRelation.tsv"):
        for field in ("col:nameID", "col:relatedNameID"):
            referenced = fields.get(field)
            if referenced and not id_exists("NameUsage", referenced):
                classify_foreign_key("NameRelation.tsv", field, "NameUsage.col:ID", source_line, referenced)
        referenced = fields.get("col:referenceID")
        if referenced and not id_exists("Reference", referenced):
            classify_foreign_key("NameRelation.tsv", "col:referenceID", "Reference.col:ID", source_line, referenced)

    for source_table, fields_name in (
        ("Distribution.tsv", "Distribution"),
        ("VernacularName.tsv", "VernacularName"),
        ("SpeciesEstimate.tsv", "SpeciesEstimate"),
    ):
        for source_line, fields in valid_rows(source_table, False):
            referenced = fields.get("col:referenceID")
            if referenced and not id_exists("Reference", referenced):
                classify_foreign_key(source_table, "col:referenceID", "Reference.col:ID", source_line, referenced)

    for source_line, fields in valid_rows("TypeMaterial.tsv", False):
        name_id = fields.get("col:nameID")
        if name_id and not id_exists("NameUsage", name_id):
            classify_foreign_key("TypeMaterial.tsv", "col:nameID", "NameUsage.col:ID", source_line, name_id)
        reference_id = fields.get("col:referenceID")
        if reference_id and not id_exists("Reference", reference_id):
            classify_foreign_key("TypeMaterial.tsv", "col:referenceID", "Reference.col:ID", source_line, reference_id)

    for (source_table, field, target, status), count in sorted(
        foreign_key_diagnostics.items(),
        key=lambda item: (
            item[0][0],
            item[0][1],
            item[0][3],
        ),
    ):
        diagnostics.append({
            "code": status,
            "source_table": source_table,
            "field": field,
            "target": target,
            "reference_count": count,
            "samples": foreign_key_samples[(source_table, field, target, status)],
        })

    malformed_path.write_text(
        "".join(
            json.dumps(
                row,
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            )
            + "\n"
            for row in malformed_rows
        ),
        encoding="utf-8",
        newline="\n",
    )

    index_files = {
        "indexes/nameusage-identifiers.jsonl.gz": nu_identifier_path,
        "indexes/nameusage-parents.jsonl.gz": nu_parent_path,
        "indexes/nameusage-names.jsonl.gz": nu_name_path,
        "indexes/name-relations.jsonl.gz": name_relation_path,
        "indexes/references.jsonl.gz": reference_path,
        "indexes/distributions.jsonl.gz": distribution_path,
        "indexes/vernacular-names.jsonl.gz": vernacular_path,
        "indexes/type-material.jsonl.gz": type_material_path,
        "indexes/species-estimates.jsonl.gz": species_estimate_path,
        "malformed-rows.jsonl": malformed_path,
    }

    index_manifest = []
    known_index_counts = {
        "indexes/nameusage-identifiers.jsonl.gz": nu_identifier_count,
        "indexes/nameusage-parents.jsonl.gz": nu_parent_count,
        "indexes/nameusage-names.jsonl.gz": nu_name_count,
        "indexes/name-relations.jsonl.gz": name_relation_count,
        "indexes/references.jsonl.gz": reference_count,
        "indexes/distributions.jsonl.gz": distribution_count,
        "indexes/vernacular-names.jsonl.gz": vernacular_count,
        "indexes/type-material.jsonl.gz": type_material_count,
        "indexes/species-estimates.jsonl.gz": species_estimate_count,
        "malformed-rows.jsonl": len(malformed_rows),
    }
    for relative_path, path in index_files.items():
        record_count = known_index_counts[relative_path]
        index_manifest.append({
            "relative_path": relative_path,
            "size_bytes": path.stat().st_size,
            "sha256": sha256_file(path),
            "record_count": record_count,
        })

    for source_file in source_files:
        filename = source_file["filename"]
        if filename in table_counts:
            source_file["record_count"] = table_counts[filename]

    comparison = {
        "comparison_type": "base_release_only",
        "extended_comparison_performed": False,
        "observation": "This snapshot is not compared with Catalogue of Life Extended.",
    }

    summary = {
        "provider": PROVIDER,
        "release": RELEASE,
        "release_alias": RELEASE_ALIAS,
        "release_date": RELEASE_DATE,
        "source_file_count": len(source_files),
        "source_row_count": sum(
            entry["record_count"]
            for entry in source_files
            if entry["format"] in ("tsv", "bibtex")
            and entry["record_count"] is not None
        ),
        "table_counts": {
            filename: table_counts.get(filename)
            for filename in sorted(table_counts)
        },
        "derived_index_count": len(index_manifest),
        "malformed_row_count": len(malformed_rows),
        "duplicate_source_record_id_value_count": sum(
            1
            for diagnostic in diagnostics
            if diagnostic["code"] == "duplicate_source_record_id"
        ),
        "missing_source_record_id_count": sum(
            diagnostic.get("missing_id_row_count", 0)
            for diagnostic in diagnostics
            if diagnostic["code"] == "missing_source_record_id"
        ),
        "missing_target_count": sum(
            diagnostic["reference_count"]
            for diagnostic in diagnostics
            if diagnostic["code"] == "missing_target"
        ),
        "uncheckable_target_count": sum(
            diagnostic["reference_count"]
            for diagnostic in diagnostics
            if diagnostic["code"] == "uncheckable_target"
        ),
        "broken_foreign_key_count": sum(
            diagnostic["reference_count"]
            for diagnostic in diagnostics
            if diagnostic["code"] in ("missing_target", "uncheckable_target")
        ),
        "foreign_key_categories": {
            f"{diagnostic['source_table']}:{diagnostic['field']}:{diagnostic['code']}": diagnostic["reference_count"]
            for diagnostic in diagnostics
            if diagnostic["code"] in ("missing_target", "uncheckable_target")
        },
        "diagnostic_count": len(diagnostics),
        "source_record_lookup": "source_table + source_line",
    }

    source_snapshot["source_snapshot_key"] = _source_key(source_files)
    scientific_hash = scientific_content_hash(
        source_snapshot,
        index_manifest,
        malformed_rows,
        diagnostics,
        summary,
        comparison,
    )

    build_manifest = {
        "schema": "cladovision.catalogue-of-life-base-26.10-build-manifest.v1",
        "pipeline_version": PIPELINE_VERSION,
        "provider": PROVIDER,
        "release": RELEASE,
        "release_alias": RELEASE_ALIAS,
        "build_timestamp": utc_timestamp(),
        "source_snapshot_key": source_snapshot["source_snapshot_key"],
        "scientific_content_hash": scientific_hash,
        "operational_metadata_excluded": [
            "build_timestamp",
            "machine_specific_paths",
            "temporary_sqlite",
        ],
        "validation": {
            "status": "passed",
            "source_file_count": len(source_files),
        },
    }

    documents = {
        "source-snapshot.json": source_snapshot,
        "source-table-manifest.json": {
            "schema": "cladovision.catalogue-of-life-base-26.10-source-table-manifest.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "tables": [
                {
                    "filename": entry["filename"],
                    "relative_path": entry["relative_path"],
                    "format": entry["format"],
                    "encoding": entry["encoding"],
                    "newline": entry["newline"],
                    "role": entry["role"],
                    "size_bytes": entry["size_bytes"],
                    "sha256": entry["sha256"],
                    "header": entry["header"],
                    "record_count": entry["record_count"],
                }
                for entry in source_files
            ],
        },
        "summary.json": {
            "schema": "cladovision.catalogue-of-life-base-26.10-summary.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "summary": summary,
            "scientific_content_hash": scientific_hash,
        },
        "diagnostics.json": {
            "schema": "cladovision.catalogue-of-life-base-26.10-diagnostics.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": diagnostics,
        },
        "comparison.json": {
            "schema": "cladovision.catalogue-of-life-base-26.10-comparison.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            **comparison,
        },
        "index-manifest.json": {
            "schema": "cladovision.catalogue-of-life-base-26.10-index-manifest.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "indexes": index_manifest,
        },
    }

    artifact_manifest = {}
    for filename, document in documents.items():
        data = canonical_json_bytes(document)
        artifact_manifest[filename] = {
            "size_bytes": len(data),
            "sha256": sha256_bytes(data),
        }
    for relative_path, path in index_files.items():
        artifact_manifest[relative_path] = {
            "size_bytes": path.stat().st_size,
            "sha256": sha256_file(path),
        }
    build_manifest["artifacts"] = artifact_manifest
    documents["build-manifest.json"] = build_manifest

    connection.close()
    (work_dir / "build-index.sqlite").unlink(missing_ok=True)
    atomic_publish(output_dir, documents, index_files)
    shutil.rmtree(work_dir, ignore_errors=True)

    return {
        "source_snapshot": source_snapshot,
        "source_files": source_files,
        "index_manifest": index_manifest,
        "comparison": comparison,
        "diagnostics": diagnostics,
        "summary": summary,
        "scientific_content_hash": scientific_hash,
    }


def validate_catalogue_of_life_base(
    output_dir: str | Path,
    source_dir: str | Path = DEFAULT_SOURCE,
) -> list[str]:
    output_dir = Path(output_dir)
    source_dir = Path(source_dir)
    required = [
        "source-snapshot.json",
        "source-table-manifest.json",
        "summary.json",
        "diagnostics.json",
        "comparison.json",
        "index-manifest.json",
        "malformed-rows.jsonl",
        "build-manifest.json",
    ]
    errors = []
    for filename in required:
        if not (output_dir / filename).is_file():
            errors.append(f"missing output artifact: {filename}")
    if errors:
        return errors

    try:
        source_snapshot = json.loads(
            (output_dir / "source-snapshot.json").read_text(encoding="utf-8")
        )
        summary_document = json.loads(
            (output_dir / "summary.json").read_text(encoding="utf-8")
        )
        diagnostics_document = json.loads(
            (output_dir / "diagnostics.json").read_text(encoding="utf-8")
        )
        comparison_document = json.loads(
            (output_dir / "comparison.json").read_text(encoding="utf-8")
        )
        index_document = json.loads(
            (output_dir / "index-manifest.json").read_text(encoding="utf-8")
        )
        build_manifest = json.loads(
            (output_dir / "build-manifest.json").read_text(encoding="utf-8")
        )
        malformed_rows = []
        with (output_dir / "malformed-rows.jsonl").open(
            "r",
            encoding="utf-8",
        ) as source:
            for line in source:
                malformed_rows.append(json.loads(line))
    except (json.JSONDecodeError, OSError) as error:
        return [f"invalid Catalogue of Life snapshot JSON: {error}"]

    summary = summary_document["summary"]
    diagnostics = diagnostics_document["entries"]
    comparison = {
        key: value
        for key, value in comparison_document.items()
        if key not in ("schema", "source_snapshot_key")
    }
    index_manifest = index_document["indexes"]

    manifest_names = {
        entry["relative_path"]
        for entry in source_snapshot["source_files"]
    }
    if manifest_names != REQUIRED_SOURCE_FILES:
        missing = sorted(REQUIRED_SOURCE_FILES - manifest_names)
        extra = sorted(manifest_names - REQUIRED_SOURCE_FILES)
        if missing:
            errors.append(
                f"source manifest missing required files: {', '.join(missing)}"
            )
        if extra:
            errors.append(
                f"source manifest unexpected files: {', '.join(extra)}"
            )

    for source_file in source_snapshot["source_files"]:
        path = source_dir / source_file["relative_path"]
        if not path.is_file():
            errors.append(f"missing source file: {source_file['relative_path']}")
            continue
        if path.stat().st_size != source_file["size_bytes"]:
            errors.append(f"source size mismatch: {source_file['relative_path']}")
        if sha256_file(path) != source_file["sha256"]:
            errors.append(f"source checksum mismatch: {source_file['relative_path']}")

    missing_target_count = sum(
        diagnostic["reference_count"]
        for diagnostic in diagnostics
        if diagnostic["code"] == "missing_target"
    )
    uncheckable_target_count = sum(
        diagnostic["reference_count"]
        for diagnostic in diagnostics
        if diagnostic["code"] == "uncheckable_target"
    )
    if summary.get("missing_target_count") != missing_target_count:
        errors.append("missing-target summary mismatch")
    if summary.get("uncheckable_target_count") != uncheckable_target_count:
        errors.append("uncheckable-target summary mismatch")
    if summary.get("broken_foreign_key_count") != missing_target_count + uncheckable_target_count:
        errors.append("compatibility broken-foreign-key summary mismatch")

    recomputed = scientific_content_hash(
        source_snapshot,
        index_manifest,
        malformed_rows,
        diagnostics,
        summary,
        comparison,
    )
    manifest_hash = build_manifest.get("scientific_content_hash")
    if manifest_hash != recomputed:
        errors.append("build manifest scientific-content hash mismatch")
    if (
        not isinstance(manifest_hash, str)
        or len(manifest_hash) != 64
        or any(character not in "0123456789abcdef" for character in manifest_hash)
    ):
        errors.append("invalid scientific-content hash")
    if summary_document.get("scientific_content_hash") != recomputed:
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


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Ingest Catalogue of Life Base COL26.10."
    )
    parser.add_argument("--validate", action="store_true")
    parser.add_argument("--source", default=DEFAULT_SOURCE)
    parser.add_argument("--output", default=DEFAULT_OUTPUT)
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    try:
        if args.validate:
            errors = validate_catalogue_of_life_base(args.output, args.source)
            if errors:
                print("Catalogue of Life Base snapshot validation failed:", file=sys.stderr)
                for error in errors:
                    print(f"  - {error}", file=sys.stderr)
                return 1
            print("Catalogue of Life Base snapshot validation passed")
            return 0
        result = ingest_catalogue_of_life_base(args.source, args.output)
    except (CoLIngestionError, OSError, sqlite3.Error) as error:
        print(f"Catalogue of Life Base ingestion error: {error}", file=sys.stderr)
        return 1
    print(
        f"ingested Catalogue of Life Base {RELEASE}: "
        f"{result['summary']['source_file_count']} source files"
    )
    print(f"scientific_content_hash: {result['scientific_content_hash']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

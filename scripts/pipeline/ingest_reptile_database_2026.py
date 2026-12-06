#!/usr/bin/env python3
"""Source-faithful ingestion for the Reptile Database 2026 checklist XLSX."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional


PROVIDER = "Reptile Database"
RELEASE = "2026"
RELEASE_DATE = "2026-10-01"
PIPELINE_VERSION = "reptile-database-2026-ingestion-v1"

DEFAULT_SOURCE = "data/initial_lists/raw_source/reptile_checklist_2026_10.xlsx"
DEFAULT_OUTPUT = "data/providers/reptile-database-2026"

MAIN_SHEET = "reptile checklist Oct 2026"
CHANGES_SHEET = "changes this release"
NOTES_SHEET = "release notes"
PROVIDER_ID_FIELD = "sp_id"

MAIN_NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}


class ReptileIngestionError(ValueError):
    """Raised when Reptile source or snapshot validation fails."""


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


def _column_letters(reference: str) -> str:
    return "".join(character for character in reference if character.isalpha())


def _read_shared_strings(archive: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in archive.namelist():
        return []
    root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    return [
        "".join(
            text.text or ""
            for text in item.iter()
            if text.tag.endswith("}t")
        )
        for item in root
    ]


def _resolve_sheet_targets(archive: zipfile.ZipFile) -> list[dict]:
    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    relation_map = {
        item.attrib["Id"]: item.attrib["Target"]
        for item in relationships
    }
    sheets = []
    sheets_node = workbook.find("m:sheets", MAIN_NS)
    if sheets_node is None:
        raise ReptileIngestionError("XLSX workbook has no worksheets")
    for index, sheet in enumerate(sheets_node):
        name = sheet.attrib.get("name")
        rid = sheet.attrib.get("{" + MAIN_NS["r"] + "}id")
        target = relation_map.get(rid)
        if name is None or target is None:
            raise ReptileIngestionError("workbook sheet is missing name or relationship target")
        if target.startswith("/"):
            target = target.lstrip("/")
        elif not target.startswith("xl/"):
            target = "xl/" + target
        sheets.append({"sheet_index": index, "name": name, "part": target})
    return sheets


def _read_core_metadata(archive: zipfile.ZipFile) -> dict:
    metadata = {}
    if "docProps/core.xml" not in archive.namelist():
        return metadata
    root = ET.fromstring(archive.read("docProps/core.xml"))
    for node in root:
        metadata[node.tag.split("}")[-1]] = node.text
    return metadata


def _cell_value(cell: ET.Element, shared_strings: list[str]) -> dict:
    reference = cell.attrib.get("r")
    column = _column_letters(reference or "")
    cell_type = cell.attrib.get("t")
    formula_node = cell.find("m:f", MAIN_NS)
    formula = formula_node.text if formula_node is not None else None
    value_node = cell.find("m:v", MAIN_NS)
    inline_node = cell.find("m:is", MAIN_NS)

    unresolved_shared_string = False
    if cell_type == "s" and value_node is not None:
        try:
            value = shared_strings[int(value_node.text)]
        except (ValueError, IndexError):
            value = None
            unresolved_shared_string = True
    elif cell_type == "inlineStr" and inline_node is not None:
        value = "".join(
            text.text or ""
            for text in inline_node.iter()
            if text.tag.endswith("}t")
        )
    elif cell_type == "b" and value_node is not None:
        value = value_node.text == "1"
    elif value_node is not None:
        value = value_node.text
    elif inline_node is not None:
        value = "".join(
            text.text or ""
            for text in inline_node.iter()
            if text.tag.endswith("}t")
        )
    else:
        value = None

    return {
        "column": column,
        "reference": reference,
        "cell_type": cell_type,
        "formula": formula,
        "cached_value": value,
        "unresolved_shared_string": unresolved_shared_string,
    }


def read_xlsx(path: str | Path) -> dict:
    path = Path(path)
    if not path.is_file():
        raise ReptileIngestionError(f"missing Reptile Database workbook: {path}")
    try:
        archive = zipfile.ZipFile(path)
    except zipfile.BadZipFile as error:
        raise ReptileIngestionError(f"invalid XLSX ZIP archive: {path}") from error

    with archive:
        shared_strings = _read_shared_strings(archive)
        core_metadata = _read_core_metadata(archive)
        sheets = []
        for target in _resolve_sheet_targets(archive):
            try:
                sheet_root = ET.fromstring(archive.read(target["part"]))
            except KeyError as error:
                raise ReptileIngestionError(
                    f"missing worksheet part {target['part']} in {path.name}"
                ) from error
            sheet_data = sheet_root.find("m:sheetData", MAIN_NS)
            if sheet_data is None:
                raise ReptileIngestionError(
                    f"worksheet {target['name']} has no sheetData"
                )

            parsed_rows = []
            for row in sheet_data:
                cells = {}
                for cell in row:
                    parsed = _cell_value(cell, shared_strings)
                    if parsed["column"]:
                        cells[parsed["column"]] = parsed
                parsed_rows.append({
                    "source_row": int(row.attrib.get("r", len(parsed_rows) + 1)),
                    "cells": cells,
                    "has_formula": any(
                        parsed["formula"] is not None
                        for parsed in cells.values()
                    ),
                })

            headers = {}
            if parsed_rows:
                for column, cell in parsed_rows[0]["cells"].items():
                    if cell["cached_value"] is not None:
                        headers[column] = str(cell["cached_value"])

            source_rows = []
            for parsed_row in parsed_rows:
                fields = {}
                for column, header in headers.items():
                    cell = parsed_row["cells"].get(column)
                    fields[header] = None if cell is None else cell["cached_value"]
                source_rows.append({
                    "source_row": parsed_row["source_row"],
                    "source_row_key": f"{target['name']}:{parsed_row['source_row']}",
                    "is_header": parsed_row["source_row"] == int(parsed_rows[0]["source_row"]),
                    "fields": fields,
                    "cells": parsed_row["cells"],
                    "has_formula": parsed_row["has_formula"],
                })
            sheets.append({
                "sheet_index": target["sheet_index"],
                "sheet_name": target["name"],
                "worksheet_part": target["part"],
                "source_row_count": len(source_rows),
                "headers": headers,
                "rows": source_rows,
            })

    return {
        "filename": path.name,
        "size_bytes": path.stat().st_size,
        "sha256": sha256_file(path),
        "sheet_count": len(sheets),
        "core_metadata": core_metadata,
        "sheets": sheets,
    }


def _duplicate_diagnostics(records: list[dict], record_type: str) -> list[dict]:
    counts = Counter(
        record["provider_record_id"]
        for record in records
        if record["provider_record_id"] is not None
    )
    diagnostics = []
    for provider_id, count in sorted(counts.items()):
        if count <= 1:
            continue
        matching = [
            record["source_values"]
            for record in records
            if record["provider_record_id"] == provider_id
        ]
        diagnostics.append({
            "code": "duplicate_source_record_id",
            "record_type": record_type,
            "provider_record_id": provider_id,
            "row_count": count,
            "excess_occurrences": count - 1,
            "identical_source_values": all(
                values == matching[0]
                for values in matching
            ),
        })
    return diagnostics


def normalize_workbook(workbook: dict) -> dict:
    sheets = workbook["sheets"]
    main_sheet = next(
        (sheet for sheet in sheets if sheet["sheet_name"] == MAIN_SHEET),
        None,
    )
    changes_sheet = next(
        (sheet for sheet in sheets if sheet["sheet_name"] == CHANGES_SHEET),
        None,
    )
    notes_sheet = next(
        (sheet for sheet in sheets if sheet["sheet_name"] == NOTES_SHEET),
        None,
    )

    def normalize_record(row: dict, sheet_name: str) -> dict:
        fields = row["fields"]
        provider_id_value = fields.get(PROVIDER_ID_FIELD)
        provider_id = (
            str(provider_id_value).strip()
            if provider_id_value is not None and str(provider_id_value).strip()
            else None
        )
        return {
            "sheet_name": sheet_name,
            "source_row": row["source_row"],
            "source_row_key": f"{sheet_name}:{row['source_row']}",
            "provider_record_id": provider_id,
            "source_values": fields,
            "cells": row["cells"],
            "has_formula": row["has_formula"],
        }

    main_records = []
    if main_sheet is not None:
        for row in main_sheet["rows"]:
            if not row["is_header"]:
                record = normalize_record(row, MAIN_SHEET)
                if any(
                    value is not None and str(value).strip()
                    for value in record["source_values"].values()
                ):
                    main_records.append(record)

    change_records = []
    if changes_sheet is not None:
        for row in changes_sheet["rows"]:
            if not row["is_header"]:
                record = normalize_record(row, CHANGES_SHEET)
                if any(
                    value is not None and str(value).strip()
                    for value in record["source_values"].values()
                ):
                    change_records.append(record)

    return {
        "filename": workbook["filename"],
        "sha256": workbook["sha256"],
        "size_bytes": workbook["size_bytes"],
        "sheet_count": workbook["sheet_count"],
        "core_metadata": workbook["core_metadata"],
        "sheets": sheets,
        "all_source_rows": [
            {
                "sheet_name": sheet["sheet_name"],
                "worksheet_part": sheet["worksheet_part"],
                "source_row": row["source_row"],
                "source_row_key": f"{sheet['sheet_name']}:{row['source_row']}",
                "is_header": row["is_header"],
                "fields": row["fields"],
                "cells": row["cells"],
                "has_formula": row["has_formula"],
            }
            for sheet in sheets
            for row in sheet["rows"]
        ],
        "main_records": main_records,
        "change_records": change_records,
        "release_note_rows": (
            notes_sheet["rows"] if notes_sheet is not None else []
        ),
    }


def compare_change_records(main_records: list[dict], change_records: list[dict]) -> dict:
    def by_id(records: list[dict]) -> dict:
        indexed = defaultdict(list)
        for record in records:
            if record["provider_record_id"] is not None:
                indexed[record["provider_record_id"]].append(record)
        return indexed

    main_by_id = by_id(main_records)
    change_by_id = by_id(change_records)
    shared = sorted(set(main_by_id) & set(change_by_id))
    change_only = sorted(set(change_by_id) - set(main_by_id))
    main_only = sorted(set(main_by_id) - set(change_by_id))

    differing = []
    for provider_id in shared:
        if len(main_by_id[provider_id]) != 1 or len(change_by_id[provider_id]) != 1:
            continue
        main_values = main_by_id[provider_id][0]["source_values"]
        change_values = change_by_id[provider_id][0]["source_values"]
        differences = {}
        for field in sorted(set(main_values) & set(change_values)):
            if main_values.get(field) != change_values.get(field):
                differences[field] = {
                    "main": main_values.get(field),
                    "changes": change_values.get(field),
                }
        if differences:
            differing.append({
                "provider_record_id": provider_id,
                "differences": differences,
            })

    return {
        "comparison_type": "source_comparison_only",
        "shared_provider_id_count": len(shared),
        "main_only_provider_id_count": len(main_only),
        "change_only_provider_id_count": len(change_only),
        "shared_provider_ids": shared,
        "main_only_provider_ids": main_only,
        "change_only_provider_ids": change_only,
        "shared_ids_with_different_source_values": differing,
    }


def validate_snapshot(snapshot: dict) -> list[str]:
    errors = []
    for key in ("source_snapshot", "records", "comparison", "diagnostics", "summary"):
        if key not in snapshot:
            errors.append(f"missing top-level snapshot section: {key}")
    if errors:
        return errors

    records = snapshot["records"]
    for list_name in ("main_records", "change_records"):
        if not isinstance(records.get(list_name), list):
            errors.append(f"invalid record list: {list_name}")

    for sheet_name in (
        "reptile checklist Oct 2026",
        "changes this release",
        "release notes",
    ):
        if not any(
            sheet["sheet_name"] == sheet_name
            for sheet in records["sheets"]
        ):
            errors.append(f"missing source sheet: {sheet_name}")

    if len(records["all_source_rows"]) != sum(
        sheet["source_row_count"] for sheet in records["sheets"]
    ):
        errors.append("source-row accounting mismatch")

    summary = snapshot["summary"]
    main_count = len(records["main_records"])
    change_count = len(records["change_records"])
    if summary.get("main_record_count") != main_count:
        errors.append("main-record count mismatch")
    if summary.get("change_record_count") != change_count:
        errors.append("change-record count mismatch")

    missing = sum(
        1
        for diagnostic in snapshot["diagnostics"]
        if diagnostic.get("code") == "missing_source_record_id"
    )
    if summary.get("missing_source_record_id_count") != missing:
        errors.append("missing-source-record-ID diagnostic count mismatch")

    return errors


def scientific_content_hash(snapshot: dict) -> str:
    scientific = {
        "source_snapshot": snapshot["source_snapshot"],
        "records": snapshot["records"],
        "comparison": snapshot["comparison"],
        "diagnostics": snapshot["diagnostics"],
        "summary": snapshot["summary"],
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
    try:
        for filename, document in documents.items():
            write_json_atomic(staging / filename, document)
        backup = None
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


def ingest_reptile(source_path: str | Path, output_dir: str | Path) -> dict:
    source_path = Path(source_path)
    output_dir = Path(output_dir)
    workbook = read_xlsx(source_path)
    records = normalize_workbook(workbook)
    comparison = compare_change_records(
        records["main_records"],
        records["change_records"],
    )

    diagnostics = []
    for record in records["main_records"]:
        if record["provider_record_id"] is None:
            diagnostics.append({
                "code": "missing_source_record_id",
                "record_type": "main_record",
                "sheet_name": MAIN_SHEET,
                "source_row": record["source_row"],
            })
        if record["source_values"].get("Species") is None:
            diagnostics.append({
                "code": "missing_scientific_name",
                "record_type": "main_record",
                "sheet_name": MAIN_SHEET,
                "source_row": record["source_row"],
            })
        if record["source_values"].get("order") is None:
            diagnostics.append({
                "code": "missing_source_classification_field",
                "record_type": "main_record",
                "sheet_name": MAIN_SHEET,
                "source_row": record["source_row"],
                "field": "order",
            })
    for record in records["change_records"]:
        if record["provider_record_id"] is None:
            diagnostics.append({
                "code": "missing_source_record_id",
                "record_type": "change_record",
                "sheet_name": CHANGES_SHEET,
                "source_row": record["source_row"],
            })
    for record_type, record_list in (
        ("main_record", records["main_records"]),
        ("change_record", records["change_records"]),
    ):
        diagnostics.extend(_duplicate_diagnostics(record_list, record_type))
    for differing in comparison["shared_ids_with_different_source_values"]:
        diagnostics.append({
            "code": "shared_identifier_different_source_values",
            "provider_record_id": differing["provider_record_id"],
            "differences": differing["differences"],
        })
    for sheet in records["sheets"]:
        for row in sheet["rows"]:
            for column, cell in row["cells"].items():
                if cell.get("unresolved_shared_string"):
                    diagnostics.append({
                        "code": "unresolved_shared_string",
                        "sheet_name": sheet["sheet_name"],
                        "source_row": row["source_row"],
                        "column": column,
                    })

    source_row_count = sum(
        sheet["source_row_count"] for sheet in records["sheets"]
    )
    missing_id_count = sum(
        1
        for diagnostic in diagnostics
        if diagnostic["code"] == "missing_source_record_id"
    )
    summary = {
        "provider": PROVIDER,
        "release": RELEASE,
        "release_date": RELEASE_DATE,
        "source_filename": workbook["filename"],
        "source_size_bytes": workbook["size_bytes"],
        "source_sha256": workbook["sha256"],
        "sheet_count": workbook["sheet_count"],
        "source_row_count": source_row_count,
        "main_record_count": len(records["main_records"]),
        "change_record_count": len(records["change_records"]),
        "release_note_row_count": len(records["release_note_rows"]),
        "missing_source_record_id_count": missing_id_count,
        "duplicate_source_record_id_values": (
            sum(
                1
                for diagnostic in diagnostics
                if diagnostic["code"] == "duplicate_source_record_id"
            )
        ),
        "diagnostic_count": len(diagnostics),
    }

    core = workbook["core_metadata"]
    source_snapshot = {
        "schema": "cladovision.reptile-database-2026-source-snapshot.v1",
        "source_snapshot_id": None,
        "source_snapshot_key": f"reptile-database:2026:{workbook['sha256']}",
        "provider": PROVIDER,
        "release": RELEASE,
        "release_date": RELEASE_DATE,
        "source": {
            "filename": workbook["filename"],
            "size_bytes": workbook["size_bytes"],
            "sha256": workbook["sha256"],
            "retrieval_timestamp": None,
            "retrieval_status": "retained_source",
            "attribution": (
                "Uetz P., Freed P., Kudera J. & Hošek J. (eds.) "
                "The Reptile Database, http://www.reptile-database.org"
            ),
            "release_notes": core,
        },
        "sheets": [
            {
                "sheet_name": sheet["sheet_name"],
                "worksheet_part": sheet["worksheet_part"],
                "source_row_count": sheet["source_row_count"],
                "headers": sheet["headers"],
            }
            for sheet in records["sheets"]
        ],
    }

    snapshot = {
        "source_snapshot": source_snapshot,
        "records": records,
        "comparison": comparison,
        "diagnostics": diagnostics,
        "summary": summary,
    }
    errors = validate_snapshot(snapshot)
    if errors:
        raise ReptileIngestionError("; ".join(errors))

    scientific_hash = scientific_content_hash(snapshot)
    build_manifest = {
        "schema": "cladovision.reptile-database-2026-build-manifest.v1",
        "pipeline_version": PIPELINE_VERSION,
        "provider": PROVIDER,
        "release": RELEASE,
        "build_timestamp": utc_timestamp(),
        "source_snapshot_key": source_snapshot["source_snapshot_key"],
        "source_sha256": workbook["sha256"],
        "software": {
            "python": sys.version.split()[0],
            "implementation": "scripts/pipeline/ingest_reptile_database_2026.py",
        },
        "scientific_content_hash": scientific_hash,
        "operational_metadata_excluded": [
            "build_timestamp",
            "machine_specific_paths",
        ],
        "validation": {
            "status": "passed",
            "source_row_count": source_row_count,
            "main_record_count": len(records["main_records"]),
            "change_record_count": len(records["change_records"]),
        },
    }

    documents = {
        "source-snapshot.json": source_snapshot,
        "records.json": {
            "schema": "cladovision.reptile-database-2026-records.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            **records,
        },
        "main.json": {
            "schema": "cladovision.reptile-database-2026-main.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": records["main_records"],
        },
        "changes.json": {
            "schema": "cladovision.reptile-database-2026-changes.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": records["change_records"],
        },
        "release-notes.json": {
            "schema": "cladovision.reptile-database-2026-release-notes.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": records["release_note_rows"],
        },
        "comparison.json": {
            "schema": "cladovision.reptile-database-2026-cross-sheet-comparison.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            **comparison,
        },
        "diagnostics.json": {
            "schema": "cladovision.reptile-database-2026-diagnostics.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": diagnostics,
        },
        "summary.json": {
            "schema": "cladovision.reptile-database-2026-summary.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "summary": summary,
        },
    }
    artifact_manifest = {}
    for filename, document in documents.items():
        data = canonical_json_bytes(document)
        artifact_manifest[filename] = {
            "size_bytes": len(data),
            "sha256": sha256_bytes(data),
        }
    build_manifest["artifacts"] = artifact_manifest
    documents["build-manifest.json"] = build_manifest
    atomic_publish(output_dir, documents)

    return {
        "source_snapshot": source_snapshot,
        "records": records,
        "comparison": comparison,
        "diagnostics": diagnostics,
        "summary": summary,
        "scientific_content_hash": scientific_hash,
    }


def validate_reptile_snapshot(output_dir: str | Path) -> list[str]:
    output_dir = Path(output_dir)
    required = [
        "source-snapshot.json",
        "records.json",
        "main.json",
        "changes.json",
        "release-notes.json",
        "comparison.json",
        "diagnostics.json",
        "summary.json",
        "build-manifest.json",
    ]
    errors = []
    for filename in required:
        if not (output_dir / filename).is_file():
            errors.append(f"missing output artifact: {filename}")
    if errors:
        return errors

    try:
        source_snapshot = json.loads((output_dir / "source-snapshot.json").read_text(encoding="utf-8"))
        records_document = json.loads((output_dir / "records.json").read_text(encoding="utf-8"))
        main_document = json.loads((output_dir / "main.json").read_text(encoding="utf-8"))
        changes_document = json.loads((output_dir / "changes.json").read_text(encoding="utf-8"))
        release_notes_document = json.loads((output_dir / "release-notes.json").read_text(encoding="utf-8"))
        comparison_document = json.loads((output_dir / "comparison.json").read_text(encoding="utf-8"))
        diagnostics = json.loads((output_dir / "diagnostics.json").read_text(encoding="utf-8"))["entries"]
        summary_document = json.loads((output_dir / "summary.json").read_text(encoding="utf-8"))
        build_manifest = json.loads((output_dir / "build-manifest.json").read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as error:
        return [f"invalid Reptile snapshot JSON: {error}"]

    summary = summary_document["summary"]
    if len(main_document["entries"]) != summary.get("main_record_count"):
        errors.append("main artifact record count mismatch")
    if len(changes_document["entries"]) != summary.get("change_record_count"):
        errors.append("change artifact record count mismatch")
    if len(release_notes_document["entries"]) != summary.get("release_note_row_count"):
        errors.append("release-note row count mismatch")

    records = {
        key: value
        for key, value in records_document.items()
        if key not in ("schema", "source_snapshot_key")
    }
    comparison = {
        key: value
        for key, value in comparison_document.items()
        if key not in ("schema", "source_snapshot_key")
    }
    scientific_snapshot = {
        "source_snapshot": source_snapshot,
        "records": records,
        "comparison": comparison,
        "diagnostics": diagnostics,
        "summary": summary,
    }
    scientific_hash = scientific_content_hash(scientific_snapshot)
    if scientific_hash != build_manifest.get("scientific_content_hash"):
        errors.append("scientific-content hash mismatch")
    manifest_hash = build_manifest.get("scientific_content_hash")
    if (
        not isinstance(manifest_hash, str)
        or len(manifest_hash) != 64
        or any(character not in "0123456789abcdef" for character in manifest_hash)
    ):
        errors.append("invalid scientific-content hash")

    if build_manifest.get("source_sha256") != source_snapshot["source"]["sha256"]:
        errors.append("build-manifest source checksum mismatch")
    if not isinstance(build_manifest.get("artifacts"), dict):
        errors.append("build manifest artifact list missing")
    else:
        for filename, expected in build_manifest["artifacts"].items():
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
        description="Ingest the retained Reptile Database 2026 checklist XLSX."
    )
    parser.add_argument("--validate", action="store_true")
    parser.add_argument("--source", default=DEFAULT_SOURCE)
    parser.add_argument("--output", default=DEFAULT_OUTPUT)
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    try:
        if args.validate:
            errors = validate_reptile_snapshot(args.output)
            if errors:
                print("Reptile snapshot validation failed:", file=sys.stderr)
                for error in errors:
                    print(f"  - {error}", file=sys.stderr)
                return 1
            print("Reptile snapshot validation passed")
            return 0
        result = ingest_reptile(args.source, args.output)
    except (ReptileIngestionError, OSError, zipfile.BadZipFile) as error:
        print(f"Reptile ingestion error: {error}", file=sys.stderr)
        return 1
    print(
        f"ingested Reptile Database {RELEASE}: "
        f"{result['summary']['main_record_count']} main records, "
        f"{result['summary']['change_record_count']} change records"
    )
    print(f"scientific_content_hash: {result['scientific_content_hash']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Source-faithful ingestion for AviList v2026 short and extended XLSX files."""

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
from typing import Iterable, Optional


PROVIDER = "AviList"
RELEASE = "v2026"
RELEASE_DATE = "2026-10-20"
PIPELINE_VERSION = "avilist-v2026-ingestion-v1"

DEFAULT_SHORT = "data/initial_lists/raw_source/AviList-v2026-20Oct2026-short-version.xlsx"
DEFAULT_EXTENDED = "data/initial_lists/raw_source/AviList-v2026-20Oct2026-extended-version.xlsx"
DEFAULT_OUTPUT = "data/providers/avilist-v2026"

MAIN_SHEET = "AviList v2026"
PROVIDER_ID_COLUMN = "AVIBASE ID"

MAIN_NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}


class AviListIngestionError(ValueError):
    """Raised when AviList source or snapshot validation fails."""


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


def _column_letters(ref: str) -> str:
    return "".join(character for character in ref if character.isalpha())


def _read_shared_strings(archive: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in archive.namelist():
        return []
    root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    strings = []
    for item in root:
        strings.append(
            "".join(
                text.text or ""
                for text in item.iter()
                if text.tag.endswith("}t")
            )
        )
    return strings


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
        raise AviListIngestionError("XLSX workbook has no worksheets")
    for sheet in sheets_node:
        name = sheet.attrib.get("name")
        rid = sheet.attrib.get("{" + MAIN_NS["r"] + "}id")
        target = relation_map.get(rid)
        if name is None or target is None:
            raise AviListIngestionError("workbook sheet is missing name or relationship target")
        if target.startswith("/"):
            target = target.lstrip("/")
        elif not target.startswith("xl/"):
            target = "xl/" + target
        sheets.append({"name": name, "part": target})
    return sheets


def _cell_value(
    cell: ET.Element,
    shared_strings: list[str],
) -> dict:
    reference = cell.attrib.get("r")
    column = _column_letters(reference or "")
    cell_type = cell.attrib.get("t")
    formula_node = cell.find("m:f", MAIN_NS)
    formula = formula_node.text if formula_node is not None else None
    value_node = cell.find("m:v", MAIN_NS)
    inline_node = cell.find("m:is", MAIN_NS)

    if cell_type == "s" and value_node is not None:
        try:
            cached_value = shared_strings[int(value_node.text)]
        except (ValueError, IndexError):
            cached_value = None
            unresolved = True
        else:
            unresolved = False
    elif cell_type == "inlineStr" and inline_node is not None:
        cached_value = "".join(
            text.text or ""
            for text in inline_node.iter()
            if text.tag.endswith("}t")
        )
        unresolved = False
    elif cell_type == "b" and value_node is not None:
        cached_value = value_node.text == "1"
        unresolved = False
    elif value_node is not None:
        cached_value = value_node.text
        unresolved = False
    elif inline_node is not None:
        cached_value = "".join(
            text.text or ""
            for text in inline_node.iter()
            if text.tag.endswith("}t")
        )
        unresolved = False
    else:
        cached_value = None
        unresolved = True

    return {
        "column": column,
        "reference": reference,
        "cell_type": cell_type,
        "formula": formula,
        "cached_value": cached_value,
        "unresolved_shared_string": unresolved if cell_type == "s" else False,
    }


def read_xlsx(path: str | Path) -> dict:
    path = Path(path)
    if not path.is_file():
        raise AviListIngestionError(f"missing AviList workbook: {path}")

    try:
        archive = zipfile.ZipFile(path)
    except zipfile.BadZipFile as error:
        raise AviListIngestionError(f"invalid XLSX ZIP archive: {path}") from error

    with archive:
        shared_strings = _read_shared_strings(archive)
        sheet_targets = _resolve_sheet_targets(archive)
        sheets = []
        for sheet_index, sheet in enumerate(sheet_targets):
            try:
                sheet_root = ET.fromstring(archive.read(sheet["part"]))
            except KeyError as error:
                raise AviListIngestionError(
                    f"missing worksheet part {sheet['part']} in {path.name}"
                ) from error

            sheet_data = sheet_root.find("m:sheetData", MAIN_NS)
            if sheet_data is None:
                raise AviListIngestionError(
                    f"worksheet {sheet['name']} has no sheetData"
                )

            rows = []
            for source_row_number, row in enumerate(list(sheet_data), start=1):
                cells = {}
                has_formula = False
                for cell in row:
                    parsed = _cell_value(cell, shared_strings)
                    if parsed["formula"] is not None:
                        has_formula = True
                    column = parsed["column"]
                    if column:
                        cells[column] = parsed
                rows.append({
                    "source_row": source_row_number,
                    "cells": cells,
                    "has_formula": has_formula,
                })

            header_row = rows[0] if rows else None
            headers = {}
            if header_row is not None:
                for column, cell in header_row["cells"].items():
                    value = cell["cached_value"]
                    if value is not None:
                        headers[column] = str(value)

            source_rows = []
            for row in rows:
                fields = {}
                for column, header in headers.items():
                    cell = row["cells"].get(column)
                    fields[header] = None if cell is None else cell["cached_value"]
                source_rows.append({
                    "source_row": row["source_row"],
                    "source_row_key": f"{sheet['name']}:{row['source_row']}",
                    "is_header": row["source_row"] == 1,
                    "fields": fields,
                    "cells": row["cells"],
                    "has_formula": row["has_formula"],
                })

            sheets.append({
                "sheet_index": sheet_index,
                "sheet_name": sheet["name"],
                "worksheet_part": sheet["part"],
                "source_row_count": len(rows),
                "headers": headers,
                "rows": source_rows,
            })
    return {
        "filename": path.name,
        "size_bytes": path.stat().st_size,
        "sha256": sha256_file(path),
        "sheet_count": len(sheets),
        "sheets": sheets,
    }


def normalize_workbook(workbook: dict, variant: str) -> dict:
    workbook_id = f"{variant}:{workbook['filename']}"
    records = []
    main_sheet = None
    for sheet in workbook["sheets"]:
        if sheet["sheet_name"] == MAIN_SHEET:
            main_sheet = sheet
            break

    main_records = []
    duplicate_id_counts = Counter()
    missing_id_rows = []

    if main_sheet is not None:
        for row in main_sheet["rows"]:
            if row["is_header"]:
                continue
            fields = row["fields"]
            provider_id_value = fields.get(PROVIDER_ID_COLUMN)
            provider_id = (
                str(provider_id_value).strip()
                if provider_id_value is not None and str(provider_id_value).strip()
                else None
            )
            scientific_name_value = fields.get("SCIENTIFIC NAME")
            scientific_name = (
                str(scientific_name_value)
                if scientific_name_value is not None
                else None
            )
            rank_value = fields.get("RANK")
            sequence_value = fields.get("#")
            is_taxon_row = any(
                value is not None and str(value).strip()
                for value in (sequence_value, rank_value, scientific_name_value)
            )
            if provider_id is None and is_taxon_row:
                missing_id_rows.append(row["source_row"])
            elif provider_id is not None:
                duplicate_id_counts[provider_id] += 1

            record = {
                "workbook_variant": variant,
                "sheet_name": MAIN_SHEET,
                "source_row": row["source_row"],
                "source_row_key": f"{variant}:{row['source_row_key']}",
                "provider_record_id": provider_id,
                "scientific_name": scientific_name,
                "rank": fields.get("RANK"),
                "order": fields.get("ORDER"),
                "family": fields.get("FAMILY"),
                "authority": fields.get("AUTHORITY"),
                "source_values": fields,
                "cells": row["cells"],
                "has_formula": row["has_formula"],
            }
            main_records.append(record)

    for sheet in workbook["sheets"]:
        for row in sheet["rows"]:
            records.append({
                "workbook_variant": variant,
                "sheet_name": sheet["sheet_name"],
                "worksheet_part": sheet["worksheet_part"],
                "source_row": row["source_row"],
                "source_row_key": f"{variant}:{row['source_row_key']}",
                "is_header": row["is_header"],
                "fields": row["fields"],
                "cells": row["cells"],
                "has_formula": row["has_formula"],
            })

    duplicate_ids = []
    for provider_id, count in sorted(duplicate_id_counts.items()):
        if count > 1:
            duplicate_ids.append({
                "provider_record_id": provider_id,
                "row_count": count,
                "excess_occurrences": count - 1,
            })

    return {
        "workbook_variant": variant,
        "filename": workbook["filename"],
        "sha256": workbook["sha256"],
        "size_bytes": workbook["size_bytes"],
        "sheet_count": workbook["sheet_count"],
        "sheets": workbook["sheets"],
        "all_source_rows": records,
        "main_records": main_records,
        "main_record_count": len(main_records),
        "missing_provider_id_rows": missing_id_rows,
        "duplicate_provider_ids": duplicate_ids,
    }


def compare_workbooks(short_normalized: dict, extended_normalized: dict) -> dict:
    def index_records(normalized: dict) -> tuple[dict, dict]:
        by_id = defaultdict(list)
        by_name = defaultdict(list)
        for record in normalized["main_records"]:
            provider_id = record["provider_record_id"]
            name = record["scientific_name"]
            if provider_id:
                by_id[provider_id].append(record)
            if name is not None:
                by_name[name].append(record)
        return by_id, by_name

    short_by_id, short_by_name = index_records(short_normalized)
    extended_by_id, extended_by_name = index_records(extended_normalized)

    shared_ids = sorted(set(short_by_id) & set(extended_by_id))
    short_only = sorted(set(short_by_id) - set(extended_by_id))
    extended_only = sorted(set(extended_by_id) - set(short_by_id))

    differing_ids = []
    for provider_id in shared_ids:
        short_records = short_by_id[provider_id]
        extended_records = extended_by_id[provider_id]
        if len(short_records) != 1 or len(extended_records) != 1:
            continue
        short_record = short_records[0]
        extended_record = extended_records[0]
        differences = {}
        shared_fields = set(short_record["source_values"]) & set(extended_record["source_values"])
        for field in sorted(shared_fields):
            short_value = short_record["source_values"].get(field)
            extended_value = extended_record["source_values"].get(field)
            if short_value != extended_value:
                differences[field] = {
                    "short": short_value,
                    "extended": extended_value,
                }
        if differences:
            differing_ids.append({
                "provider_record_id": provider_id,
                "differences": differences,
            })

    name_matches = []
    for name in sorted(set(short_by_name) & set(extended_by_name)):
        short_ids = sorted({
            record["provider_record_id"]
            for record in short_by_name[name]
            if record["provider_record_id"] is not None
        })
        extended_ids = sorted({
            record["provider_record_id"]
            for record in extended_by_name[name]
            if record["provider_record_id"] is not None
        })
        if short_ids != extended_ids:
            name_matches.append({
                "scientific_name": name,
                "short_provider_ids": short_ids,
                "extended_provider_ids": extended_ids,
                "observation": "exact scientific-name text appears with different or incomplete provider IDs",
            })

    short_missing_by_sequence = {}
    for record in short_normalized["main_records"]:
        if record["provider_record_id"] is None:
            sequence = record["source_values"].get("#")
            if sequence not in (None, ""):
                short_missing_by_sequence.setdefault(str(sequence), []).append(record)

    extended_missing_by_sequence = {}
    for record in extended_normalized["main_records"]:
        if record["provider_record_id"] is None:
            sequence = record["source_values"].get("#")
            if sequence not in (None, ""):
                extended_missing_by_sequence.setdefault(str(sequence), []).append(record)

    missing_id_pairs = []
    paired_sequences = sorted(
        set(short_missing_by_sequence) & set(extended_missing_by_sequence),
        key=lambda value: (0, int(value)) if str(value).isdigit() else (1, str(value)),
    )
    missing_id_differences = []
    for sequence in paired_sequences:
        short_records = short_missing_by_sequence[sequence]
        extended_records = extended_missing_by_sequence[sequence]
        if len(short_records) != 1 or len(extended_records) != 1:
            continue
        short_record = short_records[0]
        extended_record = extended_records[0]
        overlapping = set(short_record["source_values"]) & set(extended_record["source_values"])
        differences = {
            field: {
                "short": short_record["source_values"].get(field),
                "extended": extended_record["source_values"].get(field),
            }
            for field in sorted(overlapping)
            if short_record["source_values"].get(field) != extended_record["source_values"].get(field)
        }
        missing_id_pairs.append({
            "sequence": sequence,
            "short_source_row": short_record["source_row"],
            "extended_source_row": extended_record["source_row"],
        })
        if differences:
            missing_id_differences.append({
                "sequence": sequence,
                "differences": differences,
            })

    return {
        "comparison_type": "source_comparison_only",
        "shared_provider_id_count": len(shared_ids),
        "short_only_provider_id_count": len(short_only),
        "extended_only_provider_id_count": len(extended_only),
        "shared_provider_ids": shared_ids,
        "short_only_provider_ids": short_only,
        "extended_only_provider_ids": extended_only,
        "shared_ids_with_different_source_values": differing_ids,
        "potential_name_matches_with_different_ids": name_matches,
        "missing_id_pairs": missing_id_pairs,
        "missing_id_pair_count": len(missing_id_pairs),
        "missing_id_unpaired_short_count": len(short_missing_by_sequence) - len(paired_sequences),
        "missing_id_unpaired_extended_count": len(extended_missing_by_sequence) - len(paired_sequences),
        "missing_id_pair_differing_source_values": missing_id_differences,
    }


def validate_snapshot(snapshot: dict) -> list[str]:
    errors = []
    required_top = [
        "source_snapshot",
        "short",
        "extended",
        "comparison",
        "diagnostics",
        "summary",
    ]
    for key in required_top:
        if key not in snapshot:
            errors.append(f"missing top-level snapshot section: {key}")
    if errors:
        return errors

    source_snapshot = snapshot["source_snapshot"]
    short = snapshot["short"]
    extended = snapshot["extended"]
    comparison = snapshot["comparison"]

    for variant, normalized in (("short", short), ("extended", extended)):
        if normalized["workbook_variant"] != variant:
            errors.append(f"incorrect workbook variant: {variant}")
        if normalized["sheet_count"] != len(normalized["sheets"]):
            errors.append(f"{variant}: sheet count mismatch")
        if len(normalized["all_source_rows"]) != sum(
            sheet["source_row_count"] for sheet in normalized["sheets"]
        ):
            errors.append(f"{variant}: source-row accounting mismatch")

    short_ids = [
        record["provider_record_id"]
        for record in short["main_records"]
        if record["provider_record_id"] is not None
    ]
    extended_ids = [
        record["provider_record_id"]
        for record in extended["main_records"]
        if record["provider_record_id"] is not None
    ]

    if comparison["comparison_type"] != "source_comparison_only":
        errors.append("cross-workbook comparison is not source-comparison-only")

    summary = snapshot["summary"]
    short_missing = len(short["missing_provider_id_rows"])
    extended_missing = len(extended["missing_provider_id_rows"])
    combined_missing = short_missing + extended_missing
    if summary.get("missing_provider_id_rows_short") != short_missing:
        errors.append("short missing-provider-ID summary mismatch")
    if summary.get("missing_provider_id_rows_extended") != extended_missing:
        errors.append("extended missing-provider-ID summary mismatch")
    if summary.get("missing_provider_id_rows_combined") != combined_missing:
        errors.append("combined missing-provider-ID summary mismatch")
    if summary.get("missing_provider_id_rows") != combined_missing:
        errors.append("legacy combined missing-provider-ID summary mismatch")

    missing_diagnostics = sum(
        1 for diagnostic in snapshot["diagnostics"]
        if diagnostic.get("code") == "missing_provider_id"
    )
    if missing_diagnostics != combined_missing:
        errors.append("missing-provider-ID diagnostic count mismatch")
    if summary.get("diagnostic_count") != len(snapshot["diagnostics"]):
        errors.append("diagnostic total summary mismatch")

    summary = snapshot.get("summary", {})
    short_missing = len(short["missing_provider_id_rows"])
    extended_missing = len(extended["missing_provider_id_rows"])
    combined_missing = short_missing + extended_missing
    if summary.get("missing_provider_id_rows_short") != short_missing:
        errors.append("short missing-provider-ID summary mismatch")
    if summary.get("missing_provider_id_rows_extended") != extended_missing:
        errors.append("extended missing-provider-ID summary mismatch")
    if summary.get("missing_provider_id_rows_combined") != combined_missing:
        errors.append("combined missing-provider-ID summary mismatch")
    if summary.get("missing_provider_id_rows") != combined_missing:
        errors.append("legacy combined missing-provider-ID summary mismatch")

    missing_diagnostics = sum(
        1 for diagnostic in snapshot.get("diagnostics", [])
        if diagnostic.get("code") == "missing_provider_id"
    )
    if missing_diagnostics != combined_missing:
        errors.append("missing-provider-ID diagnostics mismatch")

    return errors


def scientific_content_hash(snapshot: dict) -> str:
    scientific = {
        "source_snapshot": snapshot["source_snapshot"],
        "short": snapshot["short"],
        "extended": snapshot["extended"],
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


def ingest_avilist(short_path: str | Path, extended_path: str | Path, output_dir: str | Path) -> dict:
    short_path = Path(short_path)
    extended_path = Path(extended_path)
    output_dir = Path(output_dir)

    short_workbook = read_xlsx(short_path)
    extended_workbook = read_xlsx(extended_path)
    short_normalized = normalize_workbook(short_workbook, "short")
    extended_normalized = normalize_workbook(extended_workbook, "extended")
    comparison = compare_workbooks(short_normalized, extended_normalized)

    diagnostics = []
    for normalized in (short_normalized, extended_normalized):
        for missing_row in normalized["missing_provider_id_rows"]:
            diagnostics.append({
                "code": "missing_provider_id",
                "workbook_variant": normalized["workbook_variant"],
                "sheet_name": MAIN_SHEET,
                "source_row": missing_row,
            })
        for duplicate in normalized["duplicate_provider_ids"]:
            duplicate["code"] = "duplicate_provider_id"
            duplicate["workbook_variant"] = normalized["workbook_variant"]
            duplicate["sheet_name"] = MAIN_SHEET
            diagnostics.append(duplicate)
        for sheet in normalized["sheets"]:
            unresolved_cells = []
            for row in sheet["rows"]:
                for column, cell in row["cells"].items():
                    if cell.get("unresolved_shared_string"):
                        unresolved_cells.append({
                            "sheet_name": sheet["sheet_name"],
                            "source_row": row["source_row"],
                            "column": column,
                        })
            for unresolved in unresolved_cells:
                diagnostics.append({
                    "code": "unresolved_shared_string",
                    "workbook_variant": normalized["workbook_variant"],
                    **unresolved,
                })

    for differing in comparison["shared_ids_with_different_source_values"]:
        diagnostics.append({
            "code": "shared_identifier_different_source_values",
            "provider_record_id": differing["provider_record_id"],
            "differences": differing["differences"],
        })
    for name_match in comparison["potential_name_matches_with_different_ids"]:
        diagnostics.append({
            "code": "name_match_different_provider_ids",
            **name_match,
        })

    short_source_rows = sum(
        sheet["source_row_count"] for sheet in short_normalized["sheets"]
    )
    extended_source_rows = sum(
        sheet["source_row_count"] for sheet in extended_normalized["sheets"]
    )
    summary = {
        "provider": PROVIDER,
        "release": RELEASE,
        "release_date": RELEASE_DATE,
        "short_workbook": {
            "filename": short_workbook["filename"],
            "size_bytes": short_workbook["size_bytes"],
            "sha256": short_workbook["sha256"],
            "sheet_count": short_workbook["sheet_count"],
            "source_row_count": short_source_rows,
            "main_data_row_count": short_normalized["main_record_count"],
        },
        "extended_workbook": {
            "filename": extended_workbook["filename"],
            "size_bytes": extended_workbook["size_bytes"],
            "sha256": extended_workbook["sha256"],
            "sheet_count": extended_workbook["sheet_count"],
            "source_row_count": extended_source_rows,
            "main_data_row_count": extended_normalized["main_record_count"],
        },
        "total_source_rows": short_source_rows + extended_source_rows,
        "diagnostic_count": len(diagnostics),
        "missing_provider_id_rows": (
            len(short_normalized["missing_provider_id_rows"])
            + len(extended_normalized["missing_provider_id_rows"])
        ),
        "missing_provider_id_rows_short": len(short_normalized["missing_provider_id_rows"]),
        "missing_provider_id_rows_extended": len(extended_normalized["missing_provider_id_rows"]),
        "missing_provider_id_rows_combined": (
            len(short_normalized["missing_provider_id_rows"])
            + len(extended_normalized["missing_provider_id_rows"])
        ),
        "duplicate_provider_id_values": (
            len(short_normalized["duplicate_provider_ids"])
            + len(extended_normalized["duplicate_provider_ids"])
        ),
    }

    source_snapshot = {
        "schema": "cladovision.avilist-v2026-source-snapshot.v1",
        "source_snapshot_id": None,
        "source_snapshot_key": (
            f"avilist:v2026:"
            f"{short_workbook['sha256']}:{extended_workbook['sha256']}"
        ),
        "provider": PROVIDER,
        "release": RELEASE,
        "release_date": RELEASE_DATE,
        "workbooks": [
            {
                "variant": "short",
                "filename": short_workbook["filename"],
                "size_bytes": short_workbook["size_bytes"],
                "sha256": short_workbook["sha256"],
                "sheet_count": short_workbook["sheet_count"],
                "sheets": [
                    {
                        "sheet_name": sheet["sheet_name"],
                        "worksheet_part": sheet["worksheet_part"],
                        "source_row_count": sheet["source_row_count"],
                        "headers": sheet["headers"],
                    }
                    for sheet in short_normalized["sheets"]
                ],
            },
            {
                "variant": "extended",
                "filename": extended_workbook["filename"],
                "size_bytes": extended_workbook["size_bytes"],
                "sha256": extended_workbook["sha256"],
                "sheet_count": extended_workbook["sheet_count"],
                "sheets": [
                    {
                        "sheet_name": sheet["sheet_name"],
                        "worksheet_part": sheet["worksheet_part"],
                        "source_row_count": sheet["source_row_count"],
                        "headers": sheet["headers"],
                    }
                    for sheet in extended_normalized["sheets"]
                ],
            },
        ],
        "retrieval_timestamp": None,
        "retrieval_status": "unverified",
        "rights_status": "CC BY 4.0 documented for AviList; redistribution constraints remain source-specific",
    }

    snapshot = {
        "source_snapshot": source_snapshot,
        "short": short_normalized,
        "extended": extended_normalized,
        "comparison": comparison,
        "diagnostics": diagnostics,
        "summary": summary,
    }

    errors = validate_snapshot(snapshot)
    if errors:
        raise AviListIngestionError("; ".join(errors))

    scientific_hash = scientific_content_hash(snapshot)
    build_manifest = {
        "schema": "cladovision.avilist-v2026-build-manifest.v1",
        "pipeline_version": PIPELINE_VERSION,
        "provider": PROVIDER,
        "release": RELEASE,
        "build_timestamp": utc_timestamp(),
        "source_snapshot_key": source_snapshot["source_snapshot_key"],
        "source_sha256": {
            "short": short_workbook["sha256"],
            "extended": extended_workbook["sha256"],
        },
        "software": {
            "python": sys.version.split()[0],
            "implementation": "scripts/pipeline/ingest_avilist_v2026.py",
        },
        "scientific_content_hash": scientific_hash,
        "operational_metadata_excluded": [
            "build_timestamp",
            "machine_specific_paths",
        ],
        "validation": {
            "status": "passed",
            "source_row_count": summary["total_source_rows"],
            "main_short_rows": short_normalized["main_record_count"],
            "main_extended_rows": extended_normalized["main_record_count"],
        },
    }

    documents = {
        "source-snapshot.json": source_snapshot,
        "short.json": {
            "schema": "cladovision.avilist-v2026-short.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            **short_normalized,
        },
        "extended.json": {
            "schema": "cladovision.avilist-v2026-extended.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            **extended_normalized,
        },
        "comparison.json": {
            "schema": "cladovision.avilist-v2026-cross-file-comparison.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            **comparison,
        },
        "diagnostics.json": {
            "schema": "cladovision.avilist-v2026-diagnostics.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "entries": diagnostics,
        },
        "summary.json": {
            "schema": "cladovision.avilist-v2026-summary.v1",
            "source_snapshot_key": source_snapshot["source_snapshot_key"],
            "summary": summary,
            "scientific_content_hash": scientific_hash,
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
        "short": short_normalized,
        "extended": extended_normalized,
        "comparison": comparison,
        "diagnostics": diagnostics,
        "summary": summary,
        "scientific_content_hash": scientific_hash,
    }


def validate_avilist_snapshot(output_dir: str | Path) -> list[str]:
    output_dir = Path(output_dir)
    required = [
        "source-snapshot.json",
        "short.json",
        "extended.json",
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
        source_snapshot = json.loads(
            (output_dir / "source-snapshot.json").read_text(encoding="utf-8")
        )
        short_document = json.loads(
            (output_dir / "short.json").read_text(encoding="utf-8")
        )
        extended_document = json.loads(
            (output_dir / "extended.json").read_text(encoding="utf-8")
        )
        comparison = json.loads(
            (output_dir / "comparison.json").read_text(encoding="utf-8")
        )
        diagnostics = json.loads(
            (output_dir / "diagnostics.json").read_text(encoding="utf-8")
        )["entries"]
        summary = json.loads(
            (output_dir / "summary.json").read_text(encoding="utf-8")
        )["summary"]
        build_manifest = json.loads(
            (output_dir / "build-manifest.json").read_text(encoding="utf-8")
        )
    except (json.JSONDecodeError, OSError) as error:
        return [f"invalid AviList snapshot JSON: {error}"]

    def strip_wrapper(document: dict) -> dict:
        return {
            key: value
            for key, value in document.items()
            if key not in ("schema", "source_snapshot_key")
        }

    snapshot = {
        "source_snapshot": source_snapshot,
        "short": strip_wrapper(short_document),
        "extended": strip_wrapper(extended_document),
        "comparison": strip_wrapper(comparison),
        "diagnostics": diagnostics,
        "summary": summary,
    }

    raw_dir = Path("data/initial_lists/raw_source")
    for workbook in source_snapshot["workbooks"]:
        raw_path = raw_dir / workbook["filename"]
        if not raw_path.is_file():
            errors.append(f"missing AviList source workbook: {workbook['filename']}")
            continue
        if raw_path.stat().st_size != workbook["size_bytes"]:
            errors.append(f"AviList source size mismatch: {workbook['filename']}")
        if sha256_file(raw_path) != workbook["sha256"]:
            errors.append(f"AviList source checksum mismatch: {workbook['filename']}")

    errors.extend(validate_snapshot(snapshot))
    recomputed = scientific_content_hash(snapshot)
    if build_manifest.get("scientific_content_hash") != recomputed:
        errors.append("build manifest scientific-content hash mismatch")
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
        description="Ingest retained AviList v2026 short and extended XLSX workbooks."
    )
    parser.add_argument("--validate", action="store_true")
    parser.add_argument(
        "--short",
        default=DEFAULT_SHORT,
    )
    parser.add_argument(
        "--extended",
        default=DEFAULT_EXTENDED,
    )
    parser.add_argument(
        "--output",
        default=DEFAULT_OUTPUT,
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    try:
        if args.validate:
            errors = validate_avilist_snapshot(args.output)
            if errors:
                print("avilist snapshot validation failed:", file=sys.stderr)
                for error in errors:
                    print(f"  - {error}", file=sys.stderr)
                return 1
            print("avilist snapshot validation passed")
            return 0
        result = ingest_avilist(args.short, args.extended, args.output)
    except (AviListIngestionError, OSError, zipfile.BadZipFile) as error:
        print(f"avilist ingestion error: {error}", file=sys.stderr)
        return 1
    print(
        f"ingested AviList v2026: "
        f"{result['summary']['short_workbook']['main_data_row_count']} short rows, "
        f"{result['summary']['extended_workbook']['main_data_row_count']} extended rows, "
        f"{result['summary']['diagnostic_count']} diagnostics"
    )
    print(f"scientific_content_hash: {result['scientific_content_hash']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

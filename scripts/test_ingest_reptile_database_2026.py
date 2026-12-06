import json
import zipfile
from pathlib import Path

import pytest

from pipeline import ingest_reptile_database_2026 as reptile


def column_letter(index):
    result = ""
    while index:
        index, remainder = divmod(index - 1, 26)
        result = chr(65 + remainder) + result
    return result


def xml_value(value):
    if value is None:
        return ""
    return (
        str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&apos;")
    )


def make_xlsx(path: Path, sheets: list[tuple[str, list[str], list[list]]]):
    workbook_sheets = []
    relationships = []
    sheet_parts = {}
    for index, (sheet_name, headers, rows) in enumerate(sheets, start=1):
        rid = f"rId{index}"
        workbook_sheets.append(
            f'<sheet name="{xml_value(sheet_name)}" sheetId="{index}" r:id="{rid}"/>'
        )
        relationships.append(
            '<Relationship Id="' + rid + '" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
            f'Target="worksheets/sheet{index}.xml"/>'
        )

        sheet_rows = [headers] + rows
        xml_rows = []
        for row_number, row in enumerate(sheet_rows, start=1):
            xml_cells = []
            for column_index, value in enumerate(row, start=1):
                if value is None:
                    continue
                column = column_letter(column_index)
                xml_cells.append(
                    f'<c r="{column}{row_number}" t="inlineStr">'
                    f"<is><t>{xml_value(value)}</t></is></c>"
                )
            xml_rows.append(
                f'<row r="{row_number}">' + "".join(xml_cells) + "</row>"
            )
        sheet_parts[f"xl/worksheets/sheet{index}.xml"] = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheetData>' + "".join(xml_rows) + "</sheetData></worksheet>"
        )

    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<sheets>" + "".join(workbook_sheets) + "</sheets></workbook>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + "".join(relationships)
        + "</Relationships>"
    )
    core_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties">'
        "<dc:creator xmlns:dc=\"http://purl.org/dc/elements/1.1/\">Test</dc:creator>"
        "</cp:coreProperties>"
    )

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/></Types>',
        )
        archive.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="xl/workbook.xml"/></Relationships>',
        )
        archive.writestr("xl/workbook.xml", workbook_xml)
        archive.writestr("xl/_rels/workbook.xml.rels", rels_xml)
        archive.writestr("docProps/core.xml", core_xml)
        for part, sheet_xml in sheet_parts.items():
            archive.writestr(part, sheet_xml)


def test_normal_source_record_and_source_values(tmp_path):
    source = tmp_path / "reptiles.xlsx"
    make_xlsx(
        source,
        [
            (
                reptile.MAIN_SHEET,
                ["type_species", "Species", "Author", "Year", "order", "Family", "change", "sp_id", "photos_rdb"],
                [["x", "Testus exemplaris", "AUTHOR", "2026", "Sauria", "Testidae", None, "123", "4"]],
            ),
            (
                reptile.CHANGES_SHEET,
                ["Species", "Author", "Year", "order", "Family", "change", "sp_id", "photos_rdb"],
                [["Testus exemplaris", "AUTHOR", "2026", "Sauria", "Testidae", "new species", "123", "4"]],
            ),
            (reptile.NOTES_SHEET, ["B"], [["Release note"]]),
        ],
    )
    result = reptile.ingest_reptile(source, tmp_path / "output")
    record = result["records"]["main_records"][0]
    assert record["provider_record_id"] == "123"
    assert record["source_values"]["Species"] == "Testus exemplaris"
    assert record["source_values"]["Author"] == "AUTHOR"
    assert record["source_values"]["photos_rdb"] == "4"
    assert result["comparison"]["shared_provider_id_count"] == 1


def test_missing_id_preserved_and_diagnostic(tmp_path):
    source = tmp_path / "reptiles.xlsx"
    make_xlsx(
        source,
        [
            (
                reptile.MAIN_SHEET,
                ["Species", "order", "Family", "sp_id"],
                [["Mainus species", "Sauria", "Mainidae", "1"]],
            ),
            (
                reptile.CHANGES_SHEET,
                ["Species", "order", "Family", "change", "sp_id"],
                [["Namelessus change", "Sauria", "Changeidae", "new species", None]],
            ),
            (reptile.NOTES_SHEET, ["B"], [["Deadline"]]),
        ],
    )
    result = reptile.ingest_reptile(source, tmp_path / "output")
    assert len(result["records"]["change_records"]) == 1
    assert result["records"]["change_records"][0]["provider_record_id"] is None
    assert any(
        d["code"] == "missing_source_record_id"
        and d["record_type"] == "change_record"
        for d in result["diagnostics"]
    )


def test_duplicate_ids_preserved_with_multiplicity(tmp_path):
    source = tmp_path / "reptiles.xlsx"
    make_xlsx(
        source,
        [
            (
                reptile.MAIN_SHEET,
                ["Species", "order", "Family", "sp_id"],
                [
                    ["Duplicateus one", "Sauria", "Dupidae", "dup"],
                    ["Duplicateus two", "Sauria", "Dupidae", "dup"],
                ],
            ),
            (reptile.CHANGES_SHEET, ["Species", "sp_id"], []),
            (reptile.NOTES_SHEET, ["B"], [["Note"]]),
        ],
    )
    result = reptile.ingest_reptile(source, tmp_path / "output")
    assert len(result["records"]["main_records"]) == 2
    duplicate = next(
        d for d in result["diagnostics"]
        if d["code"] == "duplicate_source_record_id"
        and d["provider_record_id"] == "dup"
    )
    assert duplicate["row_count"] == 2
    assert duplicate["excess_occurrences"] == 1
    assert duplicate["identical_source_values"] is False


def test_missing_hierarchy_field_is_diagnostic(tmp_path):
    source = tmp_path / "reptiles.xlsx"
    make_xlsx(
        source,
        [
            (
                reptile.MAIN_SHEET,
                ["Species", "order", "Family", "sp_id"],
                [["Arizona occidentalis", None, "Colubridae", "26346"]],
            ),
            (reptile.CHANGES_SHEET, ["Species", "sp_id"], []),
            (reptile.NOTES_SHEET, ["B"], [["Note"]]),
        ],
    )
    result = reptile.ingest_reptile(source, tmp_path / "output")
    assert any(
        d["code"] == "missing_source_classification_field"
        and d["field"] == "order"
        for d in result["diagnostics"]
    )


def test_source_row_accounting_and_checksum(tmp_path):
    source = tmp_path / "reptiles.xlsx"
    make_xlsx(
        source,
        [
            (
                reptile.MAIN_SHEET,
                ["Species", "order", "Family", "sp_id"],
                [["One", "Sauria", "Oneidae", "1"], ["Two", "Serpentes", "Twoidae", "2"]],
            ),
            (
                reptile.CHANGES_SHEET,
                ["Species", "sp_id"],
                [["One", "1"]],
            ),
            (reptile.NOTES_SHEET, ["B"], [["Note 1"], ["Note 2"]]),
        ],
    )
    result = reptile.ingest_reptile(source, tmp_path / "output")
    assert result["summary"]["main_record_count"] == 2
    assert result["summary"]["change_record_count"] == 1
    assert result["summary"]["release_note_row_count"] == 3
    assert result["summary"]["source_sha256"] == reptile.sha256_file(source)
    assert sum(
        sheet["source_row_count"]
        for sheet in result["records"]["sheets"]
    ) == result["summary"]["source_row_count"]


def test_deterministic_output_and_validator(tmp_path):
    source = tmp_path / "reptiles.xlsx"
    make_xlsx(
        source,
        [
            (
                reptile.MAIN_SHEET,
                ["Species", "order", "Family", "sp_id"],
                [["One", "Sauria", "Oneidae", "1"]],
            ),
            (reptile.CHANGES_SHEET, ["Species", "sp_id"], []),
            (reptile.NOTES_SHEET, ["B"], [["Note"]]),
        ],
    )
    first_output = tmp_path / "first"
    second_output = tmp_path / "second"
    first = reptile.ingest_reptile(source, first_output)
    second = reptile.ingest_reptile(source, second_output)
    assert first["scientific_content_hash"] == second["scientific_content_hash"]
    assert len(first["scientific_content_hash"]) == 64
    assert reptile.validate_reptile_snapshot(first_output) == []

    summary_path = first_output / "summary.json"
    summary_document = json.loads(summary_path.read_text())
    summary_document["summary"]["main_record_count"] = 999
    summary_path.write_text(json.dumps(summary_document), encoding="utf-8")
    errors = reptile.validate_reptile_snapshot(first_output)
    assert any("main artifact record count mismatch" in error for error in errors)

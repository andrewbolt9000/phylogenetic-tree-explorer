import json
import zipfile
from pathlib import Path

import pytest

from pipeline import ingest_avilist_v2026 as avilist


def column_letter(index):
    result = ""
    while index:
        index, remainder = divmod(index - 1, 26)
        result = chr(65 + remainder) + result
    return result


def xml_value(value):
    if value is None:
        return ""
    text = str(value).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    text = text.replace('"', "&quot;").replace("'", "&apos;")
    return text


def make_xlsx(path: Path, headers: list[str], rows: list[list], formula_cells: dict | None = None):
    formula_cells = formula_cells or {}
    sheet_rows = [headers] + rows
    xml_rows = []
    for row_number, row in enumerate(sheet_rows, start=1):
        xml_cells = []
        for column_index, value in enumerate(row, start=1):
            if value is None:
                continue
            column = column_letter(column_index)
            reference = f"{column}{row_number}"
            if reference in formula_cells:
                formula, cached = formula_cells[reference]
                xml_cells.append(
                    f'<c r="{reference}"><f>{xml_value(formula)}</f>'
                    f'<v>{xml_value(cached)}</v></c>'
                )
            else:
                xml_cells.append(
                    f'<c r="{reference}" t="inlineStr">'
                    f'<is><t>{xml_value(value)}</t></is></c>'
                )
        xml_rows.append(f'<row r="{row_number}">' + "".join(xml_cells) + "</row>")
    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<dimension ref="A1:' + column_letter(len(headers)) + str(len(sheet_rows)) + '"/>'
        '<sheetData>' + "".join(xml_rows) + '</sheetData></worksheet>'
    )
    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="AviList v2026" sheetId="1" r:id="rId1"/></sheets></workbook>'
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/></Relationships>'
    )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '</Types>')
        archive.writestr("_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="xl/workbook.xml"/></Relationships>')
        archive.writestr("xl/workbook.xml", workbook_xml)
        archive.writestr("xl/_rels/workbook.xml.rels", rels_xml)
        archive.writestr("xl/worksheets/sheet1.xml", sheet_xml)


def test_normal_records_and_unicode(tmp_path):
    short_headers = ["#", "RANK", "SCIENTIFIC NAME", "AUTHORITY", "AVIBASE ID"]
    short_rows = [
        ["1", "species", "Pygoscelis adeliae", "Hōffmann, 1908", "pygos1"],
        ["2", "species", "Turdus mérula", "Linnaeus", None],
    ]
    short = tmp_path / "short.xlsx"
    make_xlsx(short, short_headers, short_rows)

    extended_headers = ["#", "RANK", "SCIENTIFIC NAME", "AUTHORITY", "AVIBASE ID"]
    extended_rows = [
        ["1", "species", "Pygoscelis adeliae", "Hōffmann, 1908", "pygos1"],
    ]
    extended = tmp_path / "extended.xlsx"
    make_xlsx(extended, extended_headers, extended_rows)

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    assert result["short"]["main_record_count"] == 2
    assert result["extended"]["main_record_count"] == 1
    assert result["short"]["main_records"][0]["scientific_name"] == "Pygoscelis adeliae"
    assert result["short"]["main_records"][1]["provider_record_id"] is None


def test_different_short_and_extended_schema(tmp_path):
    short = tmp_path / "short.xlsx"
    make_xlsx(short,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"],
        [["1", "species", "Corvus corax", "corvus1"]])
    extended = tmp_path / "extended.xlsx"
    make_xlsx(extended,
        ["#", "RANK", "SCIENTIFIC NAME", "AUTHORITY", "AVIBASE ID", "TYPE LOCALITY"],
        [["1", "species", "Corvus corax", "Linnaeus", "corvus1", "Europe"]])

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    assert set(result["short"]["main_records"][0]["source_values"]) == {
        "#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"
    }
    assert "TYPE LOCALITY" in result["extended"]["main_records"][0]["source_values"]


def test_duplicate_and_missing_provider_ids(tmp_path):
    headers = ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"]
    short = tmp_path / "short.xlsx"
    make_xlsx(short, headers, [
        ["1", "species", "One", "duplicate"],
        ["2", "species", "Two", "duplicate"],
        ["3", "species", "Three", None],
    ])
    extended = tmp_path / "extended.xlsx"
    make_xlsx(extended, headers, [
        ["1", "species", "One", "duplicate"],
    ])

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    assert any(d.get("provider_record_id") == "duplicate" for d in result["diagnostics"])
    assert any(d["code"] == "missing_provider_id" for d in result["diagnostics"])


def test_missing_id_correct_column_and_blank_unrelated_fields(tmp_path):
    short = tmp_path / "short.xlsx"
    make_xlsx(
        short,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID", "RANGE"],
        [
            ["1", "species", "One", None, "Africa"],
            ["2", "species", "Two", "", None],
            ["3", "species", "Three", "   ", "Asia"],
        ],
    )
    extended = tmp_path / "extended.xlsx"
    make_xlsx(
        extended,
        ["#", "RANK", "SCIENTIFIC NAME", "AUTHORITY", "AVIBASE ID", "RANGE"],
        [
            ["1", "species", "One", "A", None, "Africa"],
            ["2", "species", "Two", "B", "", None],
            ["3", "species", "Three", "C", "   ", "Asia"],
        ],
    )

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    assert len(result["short"]["missing_provider_id_rows"]) == 3
    assert len(result["extended"]["missing_provider_id_rows"]) == 3
    assert result["summary"]["missing_provider_id_rows_short"] == 3
    assert result["summary"]["missing_provider_id_rows_extended"] == 3
    assert result["summary"]["missing_provider_id_rows_combined"] == 6


def test_blank_metadata_rows_not_counted_as_missing_taxon_ids(tmp_path):
    short = tmp_path / "short.xlsx"
    make_xlsx(
        short,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID", "RANGE"],
        [
            ["1", "species", "One", None, "Africa"],
            [None, None, None, None, None],
            ["2", "species", "Two", "   ", "Asia"],
        ],
    )
    extended = tmp_path / "extended.xlsx"
    make_xlsx(
        extended,
        ["#", "RANK", "SCIENTIFIC NAME", "AUTHORITY", "AVIBASE ID", "RANGE"],
        [
            ["1", "species", "One", "A", None, "Africa"],
            [None, None, None, None, None, None],
        ],
    )

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    assert len(result["short"]["missing_provider_id_rows"]) == 2
    assert len(result["extended"]["missing_provider_id_rows"]) == 1
    assert result["short"]["main_record_count"] == 3
    assert result["extended"]["main_record_count"] == 2


def test_missing_id_summary_diagnostic_consistency(tmp_path):
    short = tmp_path / "short.xlsx"
    make_xlsx(
        short,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"],
        [["1", "species", "One", None], ["2", "species", "Two", "id2"]],
    )
    extended = tmp_path / "extended.xlsx"
    make_xlsx(
        extended,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"],
        [["1", "species", "One", None], ["2", "species", "Two", "id2"]],
    )
    avilist.ingest_avilist(short, extended, tmp_path / "output")

    snapshot = avilist.read_xlsx if False else None
    output = tmp_path / "output"
    import json
    summary = json.loads((output / "summary.json").read_text())["summary"]
    diagnostics = json.loads((output / "diagnostics.json").read_text())["entries"]
    assert summary["missing_provider_id_rows_short"] == 1
    assert summary["missing_provider_id_rows_extended"] == 1
    assert summary["missing_provider_id_rows_combined"] == 2
    assert sum(d["code"] == "missing_provider_id" for d in diagnostics) == 2


def test_identifiers_differing_source_values(tmp_path):
    headers = ["#", "RANK", "SCIENTIFIC NAME", "AUTHORITY", "AVIBASE ID"]
    short = tmp_path / "short.xlsx"
    make_xlsx(short, headers, [["1", "species", "Corvus corax", "Linnaeus", "corvus1"]])
    extended = tmp_path / "extended.xlsx"
    make_xlsx(extended, headers, [["1", "species", "Corvus corax", "C. Linnaeus", "corvus1"]])

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    differing = result["comparison"]["shared_ids_with_different_source_values"]
    assert differing[0]["provider_record_id"] == "corvus1"
    assert "AUTHORITY" in differing[0]["differences"]


def test_name_match_with_different_provider_ids(tmp_path):
    headers = ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"]
    short = tmp_path / "short.xlsx"
    make_xlsx(short, headers, [["1", "species", "Rhea pennata", "rhea-short"]])
    extended = tmp_path / "extended.xlsx"
    make_xlsx(extended, headers, [["1", "species", "Rhea pennata", "rhea-extended"]])

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    match = result["comparison"]["potential_name_matches_with_different_ids"][0]
    assert match["scientific_name"] == "Rhea pennata"
    assert match["short_provider_ids"] == ["rhea-short"]
    assert match["extended_provider_ids"] == ["rhea-extended"]


def test_blank_and_formula_cached_values(tmp_path):
    headers = ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"]
    short = tmp_path / "short.xlsx"
    make_xlsx(
        short,
        headers,
        [["1", "species", None, "formula1"]],
        formula_cells={"D2": ("1+1", "2")},
    )
    extended = tmp_path / "extended.xlsx"
    make_xlsx(extended, headers, [["1", "species", "Valid name", "valid1"]])

    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    assert result["short"]["main_records"][0]["source_values"]["AVIBASE ID"] == "2"
    assert result["short"]["main_records"][0]["source_values"]["SCIENTIFIC NAME"] is None


def test_missing_id_pairing_by_sequence_number(tmp_path):
    short = tmp_path / "short.xlsx"
    make_xlsx(
        short,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"],
        [["1", "species", "One", None], ["2", "species", "Two", None]],
    )
    extended = tmp_path / "extended.xlsx"
    make_xlsx(
        extended,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"],
        [["1", "species", "One", None], ["2", "species", "Two", None]],
    )
    result = avilist.ingest_avilist(short, extended, tmp_path / "output")
    assert result["comparison"]["missing_id_pair_count"] == 2
    assert result["comparison"]["missing_id_unpaired_short_count"] == 0
    assert result["comparison"]["missing_id_unpaired_extended_count"] == 0


def test_summary_and_diagnostic_validator_rejects_inconsistent_counts(tmp_path):
    short = tmp_path / "short.xlsx"
    make_xlsx(
        short,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"],
        [["1", "species", "One", None]],
    )
    extended = tmp_path / "extended.xlsx"
    make_xlsx(
        extended,
        ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"],
        [["1", "species", "One", None]],
    )
    avilist.ingest_avilist(short, extended, tmp_path / "output")

    summary_path = tmp_path / "output" / "summary.json"
    summary_doc = json.loads(summary_path.read_text())
    summary_doc["summary"]["missing_provider_id_rows_short"] = 999
    summary_path.write_text(json.dumps(summary_doc), encoding="utf-8")
    errors = avilist.validate_avilist_snapshot(tmp_path / "output")
    assert any("short missing-provider-ID summary mismatch" in error for error in errors)


def test_deterministic_output_and_checksum(tmp_path):
    headers = ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"]
    short = tmp_path / "short.xlsx"
    extended = tmp_path / "extended.xlsx"
    make_xlsx(short, headers, [["1", "species", "Aves A", "id-a"]])
    make_xlsx(extended, headers, [["1", "species", "Aves A", "id-a"]])
    out_a = tmp_path / "a"
    out_b = tmp_path / "b"

    first = avilist.ingest_avilist(short, extended, out_a)
    second = avilist.ingest_avilist(short, extended, out_b)
    assert first["scientific_content_hash"] == second["scientific_content_hash"]
    for filename in ("source-snapshot.json", "short.json", "extended.json", "comparison.json",
                     "diagnostics.json", "summary.json"):
        assert (out_a / filename).read_bytes() == (out_b / filename).read_bytes()


def test_corrupted_snapshot_validation(tmp_path):
    headers = ["#", "RANK", "SCIENTIFIC NAME", "AVIBASE ID"]
    short = tmp_path / "short.xlsx"
    extended = tmp_path / "extended.xlsx"
    make_xlsx(short, headers, [["1", "species", "Aves A", "id-a"]])
    make_xlsx(extended, headers, [["1", "species", "Aves A", "id-a"]])
    avilist.ingest_avilist(short, extended, tmp_path / "output")
    (tmp_path / "output" / "short.json").write_text("{corrupt", encoding="utf-8")
    errors = avilist.validate_avilist_snapshot(tmp_path / "output")
    assert any("invalid AviList snapshot JSON" in error for error in errors)

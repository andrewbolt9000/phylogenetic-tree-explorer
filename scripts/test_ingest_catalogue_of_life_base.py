import csv
import gzip
import json
from pathlib import Path

from pipeline import ingest_catalogue_of_life_base as col


def write_tsv(path: Path, header: list[str], rows: list[list[str]]):
    with path.open("w", encoding="utf-8", newline="\n") as output:
        writer = csv.writer(output, delimiter="\t", lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def make_source(tmp_path: Path) -> Path:
    source = tmp_path / "catalogueoflife_small"
    source.mkdir()
    (source / "metadata.yaml").write_text(
        '---\nkey: 316595\ndoi: 10.48580/dgzh4\ntitle: Catalogue of Life\nalias: COL26.10\nissued: 2026-10-14\nversion: 2026-10-14\n',
        encoding="utf-8",
    )
    (source / "logo.png").write_bytes(b"\x89PNG\r\n")
    (source / "reference.bib").write_text(
        "@article{r1,\n title={Example}\n}\n",
        encoding="utf-8",
    )

    header_by_file = {
        "Distribution.tsv": ["col:taxonID", "col:sourceID", "col:areaID", "col:area", "col:gazetteer", "col:establishmentMeans", "col:referenceID", "col:remarks"],
        "Media.tsv": ["col:taxonID", "col:sourceID", "col:url"],
        "NameRelation.tsv": ["col:nameID", "col:relatedNameID", "col:sourceID", "col:type", "col:referenceID", "col:page"],
        "NameUsage.tsv": ["col:ID", "col:parentID", "col:basionymID", "col:status", "col:scientificName", "col:authorship", "col:rank", "col:nameReferenceID", "col:accordingToID", "col:referenceID"],
        "Reference.tsv": ["col:ID", "col:sourceID", "col:citation", "col:type", "col:author", "col:title", "col:issued", "col:doi", "col:link"],
        "SpeciesEstimate.tsv": ["col:taxonID", "col:sourceID", "col:estimate", "col:type", "col:referenceID"],
        "SpeciesInteraction.tsv": ["col:taxonID", "col:relatedTaxonID"],
        "TaxonConceptRelation.tsv": ["col:taxonID", "col:relatedTaxonID"],
        "TaxonProperty.tsv": ["col:taxonID", "col:property", "col:value"],
        "TypeMaterial.tsv": ["col:ID", "col:nameID", "col:sourceID", "col:citation", "col:status", "col:referenceID", "col:page", "col:country"],
        "VernacularName.tsv": ["col:taxonID", "col:sourceID", "col:name", "col:language", "col:preferred", "col:referenceID"],
    }
    for filename, header in header_by_file.items():
        write_tsv(source / filename, header, [])
    return source


def test_source_manifest_checksums_and_completeness(tmp_path):
    source = make_source(tmp_path)
    result = col.ingest_catalogue_of_life_base(source, tmp_path / "output")

    manifest = result["source_snapshot"]["source_files"]
    assert len(manifest) == 14
    assert set(entry["relative_path"] for entry in manifest) == col.REQUIRED_SOURCE_FILES
    for entry in manifest:
        path = source / entry["relative_path"]
        assert path.stat().st_size == entry["size_bytes"]
        assert col.sha256_file(path) == entry["sha256"]


def test_exact_source_values_and_compact_indexes(tmp_path):
    source = make_source(tmp_path)
    write_tsv(
        source / "NameUsage.tsv",
        ["col:ID", "col:parentID", "col:basionymID", "col:status", "col:scientificName", "col:authorship", "col:rank", "col:nameReferenceID", "col:accordingToID", "col:referenceID"],
        [["  ABC  ", "ROOT", "", "accepted", "Testus  species", " Author Name ", "species", "", "", ""]],
    )
    write_tsv(
        source / "Reference.tsv",
        ["col:ID", "col:sourceID", "col:citation", "col:type", "col:author", "col:title", "col:issued", "col:doi", "col:link"],
        [["ref-1", "source-1", "Citation", "article", "Author", "Title", "2026", "10.1/test", "https://example.test"]],
    )

    result = col.ingest_catalogue_of_life_base(source, tmp_path / "output")
    with gzip.open(
        tmp_path / "output" / "indexes" / "nameusage-identifiers.jsonl.gz",
        "rt",
        encoding="utf-8",
    ) as source:
        identifier_lines = source.read().splitlines()
    record = json.loads(identifier_lines[0])
    assert record["provider_record_id"] == "  ABC  "
    assert record["scientificName"] == "Testus  species"
    assert record["rank"] == "species"


def test_malformed_row_retained_with_raw_content(tmp_path):
    source = make_source(tmp_path)
    write_tsv(
        source / "NameUsage.tsv",
        ["col:ID", "col:parentID", "col:basionymID", "col:status", "col:scientificName", "col:authorship", "col:rank", "col:nameReferenceID", "col:accordingToID", "col:referenceID"],
        [["ABC", "", "", "accepted", "Testus species", "Author", "species", "", "", "", "SHIFTED"]],
    )

    result = col.ingest_catalogue_of_life_base(source, tmp_path / "output")
    malformed = (
        tmp_path / "output" / "malformed-rows.jsonl"
    ).read_text(encoding="utf-8").splitlines()
    assert malformed
    record = json.loads(malformed[0])
    assert record["source_table"] == "NameUsage.tsv"
    assert record["source_line"] == 2
    assert record["expected_field_count"] == 10
    assert record["raw_field_count"] == 11
    assert record["raw_fields"][-1] == "SHIFTED"
    assert any(
        diagnostic["code"] == "malformed_tsv_row"
        for diagnostic in result["diagnostics"]
    )


def test_duplicate_missing_and_broken_foreign_keys(tmp_path):
    source = make_source(tmp_path)
    write_tsv(
        source / "NameUsage.tsv",
        ["col:ID", "col:parentID", "col:basionymID", "col:status", "col:scientificName", "col:authorship", "col:rank", "col:nameReferenceID", "col:accordingToID", "col:referenceID"],
        [
            ["dup", "missing-parent", "", "accepted", "One", "", "species", "missing-ref", "", ""],
            ["dup", "", "", "accepted", "Two", "", "species", "", "", ""],
            ["", "", "", "accepted", "Missing", "", "species", "", "", ""],
        ],
    )
    write_tsv(
        source / "Reference.tsv",
        ["col:ID", "col:sourceID", "col:citation", "col:type", "col:author", "col:title", "col:issued", "col:doi", "col:link"],
        [["ref-1", "", "", "", "", "", "", "", ""]],
    )

    result = col.ingest_catalogue_of_life_base(source, tmp_path / "output")
    duplicate = next(
        diagnostic
        for diagnostic in result["diagnostics"]
        if diagnostic["code"] == "duplicate_source_record_id"
    )
    assert duplicate["row_count"] == 2
    assert duplicate["excess_occurrences"] == 1
    assert any(
        diagnostic["code"] == "missing_source_record_id"
        for diagnostic in result["diagnostics"]
    )
    assert any(
        diagnostic["code"] == "missing_target"
        and diagnostic["field"] == "col:parentID"
        for diagnostic in result["diagnostics"]
    )
    assert any(
        diagnostic["code"] == "missing_target"
        and diagnostic["field"] == "col:nameReferenceID"
        for diagnostic in result["diagnostics"]
    )


def test_foreign_key_target_categories_separately(tmp_path):
    source = make_source(tmp_path)
    write_tsv(
        source / "NameUsage.tsv",
        ["col:ID", "col:parentID", "col:basionymID", "col:status", "col:scientificName", "col:authorship", "col:rank", "col:nameReferenceID", "col:accordingToID", "col:referenceID"],
        [
            ["source-one", "absent-target", "", "accepted", "One", "", "species", "", "", ""],
            ["source-two", "malformed-candidate", "", "accepted", "Two", "", "species", "", "", ""],
            ["source-three", "valid-target", "", "accepted", "Three", "", "species", "", "", ""],
            ["source-four", "arbitrary-reference", "", "accepted", "Four", "", "species", "", "", ""],
            ["valid-target", "", "", "accepted", "Valid target", "", "species", "", "", ""],
            ["malformed-candidate", "", "", "accepted", "Malformed target", "", "species", "", "", "", "EXTRA"],
            ["", "valid-target", "", "accepted", "Malformed target without ID", "", "species", "", "", "", "EXTRA"],
        ],
    )
    write_tsv(
        source / "Reference.tsv",
        ["col:ID", "col:sourceID", "col:citation", "col:type", "col:author", "col:title", "col:issued", "col:doi", "col:link"],
        [["valid-target", "", "", "", "", "", "", "", ""]],
    )

    result = col.ingest_catalogue_of_life_base(source, tmp_path / "output")
    diagnostics = result["diagnostics"]

    missing = [
        d for d in diagnostics
        if d["code"] == "missing_target"
        and d.get("source_table") == "NameUsage.tsv"
        and d.get("field") == "col:parentID"
    ]
    uncheckable = [
        d for d in diagnostics
        if d["code"] == "uncheckable_target"
        and d.get("source_table") == "NameUsage.tsv"
        and d.get("field") == "col:parentID"
    ]
    valid_refs = [
        d for d in diagnostics
        if d.get("source_table") == "NameUsage.tsv"
        and d.get("field") == "col:parentID"
        and d.get("samples")
        and any(s["referenced_id"] == "valid-target" for s in d["samples"])
    ]
    assert missing
    assert any(
        sample["referenced_id"] == "absent-target"
        for d in missing
        for sample in d["samples"]
    )
    assert uncheckable
    assert any(
        sample["referenced_id"] == "malformed-candidate"
        for d in uncheckable
        for sample in d["samples"]
    )
    assert not valid_refs
    assert any(
        d["code"] == "missing_target"
        and d.get("source_table") == "NameUsage.tsv"
        and d.get("field") == "col:parentID"
        and any(s["referenced_id"] == "arbitrary-reference" for s in d["samples"])
        for d in diagnostics
    )
    assert any(
        d["code"] == "uncheckable_malformed_target_row"
        and d["source_table"] == "NameUsage.tsv"
        for d in diagnostics
    )


def test_malformed_target_row_without_id_is_not_arbitrary_uncheckable(tmp_path):
    source = make_source(tmp_path)
    write_tsv(
        source / "NameUsage.tsv",
        ["col:ID", "col:parentID", "col:basionymID", "col:status", "col:scientificName", "col:authorship", "col:rank", "col:nameReferenceID", "col:accordingToID", "col:referenceID"],
        [
            ["source-one", "unknown-target", "", "accepted", "One", "", "species", "", "", ""],
            ["", "", "", "accepted", "No ID", "", "species", "", "", "", "EXTRA"],
        ],
    )

    result = col.ingest_catalogue_of_life_base(source, tmp_path / "output")
    parent_diagnostics = [
        d for d in result["diagnostics"]
        if d.get("source_table") == "NameUsage.tsv"
        and d.get("field") == "col:parentID"
    ]
    assert any(d["code"] == "missing_target" for d in parent_diagnostics)
    assert not any(d["code"] == "uncheckable_target" for d in parent_diagnostics)
    assert any(
        d["code"] == "uncheckable_malformed_target_row"
        and d["source_table"] == "NameUsage.tsv"
        for d in result["diagnostics"]
    )


def test_deterministic_hash_and_validator(tmp_path):
    source = make_source(tmp_path)
    write_tsv(
        source / "NameUsage.tsv",
        ["col:ID", "col:parentID", "col:basionymID", "col:status", "col:scientificName", "col:authorship", "col:rank", "col:nameReferenceID", "col:accordingToID", "col:referenceID"],
        [["A", "", "", "accepted", "One", "", "species", "", "", ""]],
    )
    first = col.ingest_catalogue_of_life_base(source, tmp_path / "first")
    second = col.ingest_catalogue_of_life_base(source, tmp_path / "second")
    assert first["scientific_content_hash"] == second["scientific_content_hash"]
    assert len(first["scientific_content_hash"]) == 64
    assert col.validate_catalogue_of_life_base(tmp_path / "first", source) == []


def test_bibliographic_representations_remain_separate(tmp_path):
    source = make_source(tmp_path)
    write_tsv(
        source / "Reference.tsv",
        ["col:ID", "col:sourceID", "col:citation", "col:type", "col:author", "col:title", "col:issued", "col:doi", "col:link"],
        [
            ["ref-1", "", "One", "article", "", "One", "", "", ""],
            ["ref-2", "", "Two", "article", "", "Two", "", "", ""],
        ],
    )
    (source / "reference.bib").write_text(
        "@article{ref1,\n title={One}\n}\n"
        "@article{ref2,\n title={Two}\n}\n"
        "@article{bib-only,\n title={Bib only}\n}\n",
        encoding="utf-8",
    )

    result = col.ingest_catalogue_of_life_base(source, tmp_path / "output")
    summary = result["summary"]
    assert summary["table_counts"]["Reference.tsv"] == 2
    assert summary["table_counts"]["reference.bib"] == 3
    assert summary["table_counts"]["reference.bib"] - summary["table_counts"]["Reference.tsv"] == 1

    source_files = {
        entry["relative_path"]: entry
        for entry in result["source_snapshot"]["source_files"]
    }
    assert source_files["Reference.tsv"]["role"] == "reference_table"
    assert source_files["reference.bib"]["role"] == "bibliographic_representation"
    assert "one_to_one_reconciliation" not in str(result["comparison"])


def test_validator_rejects_corrupt_artifact(tmp_path):
    source = make_source(tmp_path)
    col.ingest_catalogue_of_life_base(source, tmp_path / "output")
    summary_path = tmp_path / "output" / "summary.json"
    summary_document = json.loads(summary_path.read_text())
    summary_document["summary"]["diagnostic_count"] = 999
    summary_path.write_text(json.dumps(summary_document), encoding="utf-8")
    errors = col.validate_catalogue_of_life_base(tmp_path / "output", source)
    assert any("scientific-content hash mismatch" in error for error in errors)

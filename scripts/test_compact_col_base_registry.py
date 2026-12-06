import csv
import hashlib
import json
from pathlib import Path

import pytest

from scripts.build_compact_col_base_registry import build
from scripts.source_record_locator import (
    SourceLocatorError,
    SourceRecordRetriever,
    iter_tsv_records,
    source_record_locator,
)
from scripts.validate_compact_col_base_registry import validate_package


SNAPSHOT_ID = "pe:snapshot:11111111-1111-4111-8111-111111111111"
HEADER = [
    "col:ID",
    "col:alternativeID",
    "col:nameAlternativeID",
    "col:parentID",
    "col:basionymID",
    "col:status",
    "col:scientificName",
    "col:authorship",
    "col:rank",
    "col:extinct",
]


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fixture_source(tmp_path: Path) -> tuple[Path, Path, Path]:
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    source_path = source_dir / "NameUsage.tsv"
    rows = [
        ["duplicate", "alt-1", "", "", "", "accepted", "One\nspecies", "A", "species", "false"],
        ["duplicate", "", "", "", "", "provisionally accepted", "Two species", "B", "species", "0"],
        ["", "", "", "", "", "accepted", "No ID species", "", "species", "1"],
        ["synonym", "", "name-alt", "duplicate", "", "synonym", "Old name", "C", "species", "false"],
    ]
    with source_path.open("w", encoding="utf-8", newline="") as output:
        writer = csv.writer(output, delimiter="\t", lineterminator="\n")
        writer.writerow(HEADER)
        writer.writerows(rows)
    manifest_path = tmp_path / "snapshot-manifest.json"
    manifest_path.write_text(json.dumps({
        "schemaVersion": "1.0",
        "snapshotId": SNAPSHOT_ID,
        "provider": "Catalogue of Life",
        "release": "fixture",
        "coverageStatus": "complete",
        "publicationDate": "2026-10-14",
        "retrievalDate": None,
        "coverage": {},
        "files": [{
            "path": "source/NameUsage.tsv",
            "sha256": sha256(source_path),
            "sizeBytes": source_path.stat().st_size,
            "role": "raw_snapshot",
            "recordCount": 4,
            "originalFilename": "NameUsage.tsv",
        }],
        "provenance": {
            "sourceKey": "fixture",
            "sources": [],
            "transformations": [],
        },
        "licensing": {
            "license": None,
            "attribution": "Fixture",
            "redistributionStatus": "review_required",
            "notes": [],
        },
        "acquisition": {},
    }), encoding="utf-8")
    return source_path, manifest_path, source_dir


def test_byte_range_locator_retrieves_duplicate_missing_and_multiline_records(tmp_path):
    source_path, manifest_path, _ = fixture_source(tmp_path)
    retriever = SourceRecordRetriever(tmp_path, manifest_path)
    parsed = list(iter_tsv_records(source_path, id_field="col:ID"))
    assert len(parsed) == 4
    assert [record.provider_record_id for record in parsed] == [
        "duplicate",
        "duplicate",
        None,
        "synonym",
    ]

    locators = [
        source_record_locator(
            snapshot_id=SNAPSHOT_ID,
            source_file="NameUsage.tsv",
            source_table="NameUsage.tsv",
            record=record,
        )
        for record in parsed
    ]
    assert len({locator["recordOccurrenceId"] for locator in locators}) == 4
    assert b"\n" in parsed[0].raw_bytes
    assert parsed[0].byte_length == len(parsed[0].raw_bytes)

    retrieved = [retriever.retrieve(locator) for locator in locators]
    assert retrieved[0]["fields"]["col:scientificName"] == "One\nspecies"
    assert retrieved[1]["fields"]["col:ID"] == "duplicate"
    assert retrieved[2]["fields"]["col:ID"] == ""
    assert retrieved[3]["fields"]["col:status"] == "synonym"

    damaged = json.loads(json.dumps(locators[0]))
    damaged["sourceRecordSha256"] = "0" * 64
    with pytest.raises(SourceLocatorError, match="content hash mismatch"):
        retriever.retrieve(damaged)


def test_compact_prototype_is_stream_valid_and_byte_equivalent(tmp_path):
    source_path, manifest_path, _ = fixture_source(tmp_path)
    first = tmp_path / "first"
    second = tmp_path / "second"
    build(
        first,
        repository_root=tmp_path,
        source_path=source_path,
        manifest_path=manifest_path,
        record_count=4,
    )
    build(
        second,
        repository_root=tmp_path,
        source_path=source_path,
        manifest_path=manifest_path,
        record_count=4,
    )

    first_files = sorted(
        path.relative_to(first)
        for path in first.rglob("*")
        if path.is_file()
    )
    second_files = sorted(
        path.relative_to(second)
        for path in second.rglob("*")
        if path.is_file()
    )
    assert first_files == second_files
    for relative_path in first_files:
        assert (first / relative_path).read_bytes() == (
            second / relative_path
        ).read_bytes()

    validation = validate_package(
        first,
        repository_root=tmp_path,
        snapshot_manifest_path=manifest_path,
        expected_record_count=4,
    )
    assert validation["valid"]
    assert validation["counts"] == {
        "concepts": 4,
        "name_usages": 4,
        "placements": 4,
        "external_ids": 2,
    }
    assert validation["selectedRecordRetrievals"] == len({1, 2, 3, 4})

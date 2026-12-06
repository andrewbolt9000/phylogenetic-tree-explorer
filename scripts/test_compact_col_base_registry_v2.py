import json
from pathlib import Path

from scripts.build_compact_col_base_registry import build as build_v1
from scripts.build_compact_col_base_registry_v2 import build as build_v2
from scripts.test_compact_col_base_registry import fixture_source
from scripts.validate_compact_col_base_registry_v2 import validate_package


def test_v2_normalizes_locators_preserves_v1_semantics_and_is_deterministic(tmp_path):
    source_path, manifest_path, _ = fixture_source(tmp_path)
    v1 = tmp_path / "v1"
    first = tmp_path / "v2-first"
    second = tmp_path / "v2-second"
    build_v1(
        v1,
        repository_root=tmp_path,
        source_path=source_path,
        manifest_path=manifest_path,
        record_count=4,
    )
    build_v2(
        first,
        repository_root=tmp_path,
        source_path=source_path,
        manifest_path=manifest_path,
        record_count=4,
    )
    build_v2(
        second,
        repository_root=tmp_path,
        source_path=source_path,
        manifest_path=manifest_path,
        record_count=4,
    )

    first_files = sorted(
        path.relative_to(first) for path in first.rglob("*") if path.is_file()
    )
    second_files = sorted(
        path.relative_to(second) for path in second.rglob("*") if path.is_file()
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
        v1_package=v1,
    )
    assert validation["valid"]
    assert validation["counts"] == {
        "source_records": 4,
        "concepts": 4,
        "name_usages": 4,
        "placements": 4,
        "external_ids": 2,
    }
    assert validation["v1SemanticComparisons"] == {
        "concepts": 4,
        "name_usages": 4,
        "external_ids": 2,
        "placements": 4,
    }
    assert validation["v1SourceRecordComparisons"] == 4
    assert validation["selectedRecordRetrievals"] == 4

    source_records = json.loads(
        __import__("gzip").open(
            first / "source-records/source-records.jsonl.gz",
            "rt",
            encoding="utf-8",
        ).readline()
    )
    assert source_records["providerRecordId"] == "duplicate"
    assert source_records["coordinate"]["byteOffset"] > 0
    assert "sourceLocator" not in json.loads(
        __import__("gzip").open(
            first / "registry/name-usages.jsonl.gz",
            "rt",
            encoding="utf-8",
        ).readline()
    )

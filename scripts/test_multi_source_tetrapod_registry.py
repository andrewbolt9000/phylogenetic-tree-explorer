import gzip
import json
import sqlite3
from collections import Counter
from pathlib import Path

from scripts.build_multi_source_tetrapod_registry import (
    COL_BOUNDARY_IDS,
    emit_candidate_group,
    emit_external_group,
    iter_col_source_records,
)
from scripts.build_synonym_correspondences import (
    emit_synonym_candidate_group,
)
from scripts.taxonomy_schema_validation import SchemaValidator, definition_schema


ROOT = Path(__file__).resolve().parents[1]


def test_col_boundary_recovery_preserves_exact_physical_row(tmp_path):
    source = tmp_path / "NameUsage.tsv"
    header = [
        "col:ID",
        "col:status",
        "col:scientificName",
        "col:rank",
        "col:parentID",
    ]
    malformed = "BROKEN\taccepted\t\"unterminated\tclass\t9CK8W\n"
    aves = "V2\taccepted\tAves\tclass\t9CK8W\n"
    source.write_text(
        "\t".join(header) + "\n" + malformed + aves,
        encoding="utf-8",
    )

    records = list(iter_col_source_records(source))
    aves_records = [record for record in records if record.provider_record_id == "V2"]

    assert COL_BOUNDARY_IDS >= {"V2"}
    assert len(aves_records) == 1
    assert aves_records[0].raw_bytes == aves.encode("utf-8")
    assert aves_records[0].fields["col:scientificName"] == "Aves"


def test_normalized_record_schemas_accept_referenced_source_shapes():
    record_schema = ROOT / "data/schemas/tetrapod-registry-records.schema.json"
    usage = {
        "id": "pe:name-usage:11111111-1111-4111-8111-111111111111",
        "provider": "Fixture",
        "providerRelease": "1",
        "sourceRecordOccurrenceId": (
            "pe:source-occurrence:22222222-2222-4222-8222-222222222222"
        ),
        "sourceRecordId": None,
        "scientificName": "Testus example",
        "rank": "species",
        "sourceStatus": "provisionally accepted",
        "status": "provisional",
        "mappedConceptId": None,
        "mappingStatus": "unresolved",
    }
    SchemaValidator(
        record_schema,
        schema=definition_schema(record_schema, "usage"),
    ).validate(usage)


def read_gzip_records(path: Path) -> list[dict]:
    with gzip.open(path, "rt", encoding="utf-8") as source:
        return [json.loads(line) for line in source if line.strip()]


def test_candidate_matching_preserves_exact_and_ambiguous_methods(tmp_path):
    path = tmp_path / "candidates.jsonl.gz"
    from scripts.build_compact_col_base_registry import GzipJsonlWriter

    writer = GzipJsonlWriter(path)
    seen = set()
    counters = {}

    class Counts(dict):
        def __missing__(self, key):
            return 0

    counts = Counts()
    group = [
        ("col_base", "u1", "c1", "testus example", "author", "species",
         "Testus example", "Author", "species"),
        ("mdd", "u2", "c2", "testus example", "author", "species",
         "Testus example", "Author", "species"),
        ("avilist", "u3", "c3", "testus example", "", "species",
         "Testus example", None, "species"),
    ]
    emit_candidate_group(writer, group, seen, counts)
    emit_external_group(
        writer,
        [
            ("mdd", "u4", "c4", "MDD:123"),
            ("col_base", "u5", "c5", "MDD:123"),
        ],
        seen,
        counts,
    )
    writer.close()
    records = read_gzip_records(path)
    assert {record["method"] for record in records} == {
        "exact_name_authorship_rank",
        "name_only",
        "exact_external_identifier",
    }
    exact = next(
        record
        for record in records
        if record["method"] == "exact_name_authorship_rank"
    )
    assert exact["confidenceCategory"] == "high_candidate"
    assert exact["status"] == "provisional"
    assert exact["evidence"]["authorshipExact"] is True
    assert exact["evidence"]["rankExact"] is True
    assert exact["evidence"]["nameExact"] is True


def candidate_group_record(
    provider,
    usage_id,
    concept_id,
    *,
    name="testus example",
    normalized_name="testus example",
    authorship="author",
    normalized_authorship="author",
    rank="species",
):
    return (
        provider,
        usage_id,
        concept_id,
        normalized_name,
        normalized_authorship,
        rank.casefold() if rank else "",
        name,
        authorship,
        rank,
    )


def generate_name_candidates(tmp_path, group):
    from scripts.build_compact_col_base_registry import GzipJsonlWriter

    class Counts(dict):
        def __missing__(self, key):
            return 0

    path = tmp_path / "candidates.jsonl.gz"
    writer = GzipJsonlWriter(path)
    emit_candidate_group(writer, group, set(), Counts())
    writer.close()
    return read_gzip_records(path)


def test_duplicate_index_rows_for_one_concept_do_not_create_ambiguity(tmp_path):
    first = candidate_group_record("col_base", "u1", "c1")
    duplicate = tuple(first)
    other = candidate_group_record("mdd", "u2", "c2")
    records = generate_name_candidates(tmp_path, [first, duplicate, other])
    assert len(records) == 1
    assert records[0]["status"] == "provisional"
    assert records[0]["confidenceCategory"] == "high_candidate"
    assert records[0]["evidence"]["providerMultiplicityUncertain"] is False
    assert records[0]["evidence"]["distinctConceptCounts"] == {
        "col_base": 1,
        "mdd": 1,
    }


def test_two_distinct_matching_concepts_create_genuine_ambiguity(tmp_path):
    records = generate_name_candidates(tmp_path, [
        candidate_group_record("col_base", "u1", "c1"),
        candidate_group_record("col_base", "u2", "c2"),
        candidate_group_record("mdd", "u3", "c3"),
    ])
    assert len(records) == 2
    assert all(record["status"] == "unresolved" for record in records)
    assert all(record["confidenceCategory"] == "uncertain" for record in records)
    assert all(
        record["evidence"]["providerMultiplicityUncertain"]
        for record in records
    )
    assert all(
        record["evidence"]["distinctConceptCounts"]["col_base"] == 2
        for record in records
    )


def test_rank_exact_is_independent_of_authorship(tmp_path):
    records = generate_name_candidates(tmp_path, [
        candidate_group_record(
            "col_base", "u1", "c1",
            authorship="author a", normalized_authorship="author a",
            rank="species",
        ),
        candidate_group_record(
            "mdd", "u2", "c2",
            authorship=None, normalized_authorship=None,
            rank="species",
        ),
    ])
    assert len(records) == 1
    assert records[0]["evidence"]["rankExact"] is True
    assert records[0]["evidence"]["authorshipExact"] is False
    assert records[0]["evidence"]["nameExact"] is True
    assert records[0]["method"] == "name_only"
    assert records[0]["evidence"]["originalAuthorship"] == {
        "source": "author a",
        "candidate": None,
    }


def test_different_ranks_are_reported_independently(tmp_path):
    records = generate_name_candidates(tmp_path, [
        candidate_group_record(
            "col_base", "u1", "c1", rank="genus",
        ),
        candidate_group_record(
            "mdd", "u2", "c2", rank="subgenus",
        ),
    ])
    assert len(records) == 1
    assert records[0]["evidence"]["authorshipExact"] is True
    assert records[0]["evidence"]["rankExact"] is False
    assert records[0]["method"] == "name_only"


def test_candidate_generation_is_direction_independent(tmp_path):
    first = candidate_group_record("col_base", "u1", "c1")
    second = candidate_group_record("mdd", "u2", "c2")
    forward = generate_name_candidates(tmp_path, [first, second])[0]
    reverse_path = tmp_path / "reverse"
    reverse_path.mkdir()
    reverse = generate_name_candidates(reverse_path, [second, first])[0]
    assert forward == reverse
    assert forward["sourceNameUsageId"] == "u1"
    assert forward["candidateNameUsageId"] == "u2"


def synonym_group_record(
    provider,
    usage_id,
    target_concept,
    accepted_usage_id,
    target_occurrence,
    *,
    name="historicus example",
    authorship="author",
    rank="species",
):
    return (
        provider,
        usage_id,
        target_concept,
        name.casefold(),
        (authorship or "").casefold() if authorship else None,
        rank.casefold() if rank else "",
        name,
        authorship,
        rank,
        f"occurrence:{usage_id}",
        accepted_usage_id,
        target_occurrence,
    )


def accepted_group_record(
    provider,
    usage_id,
    concept_id,
    *,
    name="historicus example",
    authorship="author",
    rank="species",
):
    return (
        provider,
        usage_id,
        concept_id,
        name.casefold(),
        (authorship or "").casefold() if authorship else None,
        rank.casefold() if rank else "",
        name,
        authorship,
        rank,
        f"occurrence:{usage_id}",
        None,
    )


def generate_synonym_candidates(tmp_path, synonyms, accepted):
    from scripts.build_compact_col_base_registry import GzipJsonlWriter

    tmp_path.mkdir(parents=True, exist_ok=True)
    path = tmp_path / "synonym-candidates.jsonl.gz"
    writer = GzipJsonlWriter(path)
    emit_synonym_candidate_group(writer, synonyms, accepted, Counter())
    writer.close()
    return read_gzip_records(path)


def test_exact_synonym_name_to_accepted_candidate(tmp_path):
    records = generate_synonym_candidates(
        tmp_path,
        [synonym_group_record(
            "col_base", "syn-u1", "target-c1", "accepted-u1", "target-occ1"
        )],
        [accepted_group_record("mdd", "accepted-u2", "candidate-c2")],
    )
    assert len(records) == 1
    record = records[0]
    assert record["synonymUsageId"] == "syn-u1"
    assert record["synonymTargetConceptId"] == "target-c1"
    assert record["candidateAcceptedConceptId"] == "candidate-c2"
    assert record["evidence"]["nameExact"] is True
    assert record["evidence"]["authorshipExact"] is True
    assert record["evidence"]["rankExact"] is True
    assert record["status"] == "provisional"


def test_synonym_authorship_and_rank_are_independent(tmp_path):
    records = generate_synonym_candidates(
        tmp_path,
        [synonym_group_record(
            "col_base", "syn-u1", "target-c1", "accepted-u1", "target-occ1",
            authorship=None, rank="species",
        )],
        [accepted_group_record(
            "mdd", "accepted-u2", "candidate-c2",
            authorship="author", rank="species",
        )],
    )
    assert records[0]["evidence"]["authorshipExact"] is False
    assert records[0]["evidence"]["rankExact"] is True
    records = generate_synonym_candidates(
        tmp_path / "ranks",
        [synonym_group_record(
            "col_base", "syn-u1", "target-c1", "accepted-u1", "target-occ1",
            rank="genus",
        )],
        [accepted_group_record(
            "mdd", "accepted-u2", "candidate-c2",
            rank="species",
        )],
    )
    assert records[0]["evidence"]["rankExact"] is False


def test_synonym_candidates_preserve_multiple_targets_and_both_directions(tmp_path):
    synonyms = [
        synonym_group_record(
            "col_base", "syn-col", "target-col", "acc-col", "target-occ-col"
        ),
        synonym_group_record(
            "mdd", "syn-mdd", "target-mdd", "acc-mdd", "target-occ-mdd"
        ),
    ]
    accepted = [
        accepted_group_record("mdd", "acc-other-1", "candidate-mdd-1"),
        accepted_group_record("mdd", "acc-other-2", "candidate-mdd-2"),
        accepted_group_record("col_base", "acc-other-col", "candidate-col"),
    ]
    records = generate_synonym_candidates(tmp_path, synonyms, accepted)
    assert len(records) == 3
    assert {
        (record["synonymUsageId"], record["candidateAcceptedUsageId"])
        for record in records
    } == {
        ("syn-col", "acc-other-1"),
        ("syn-col", "acc-other-2"),
        ("syn-mdd", "acc-other-col"),
    }
    assert all(
        record["status"] == "unresolved"
        for record in records
        if record["synonymUsageId"] == "syn-col"
    )
    assert next(
        record for record in records if record["synonymUsageId"] == "syn-mdd"
    )["status"] == "provisional"


def test_synonym_candidate_generation_is_deterministic(tmp_path):
    synonyms = [
        synonym_group_record(
            "col_base", "syn-u1", "target-c1", "accepted-u1", "target-occ1"
        )
    ]
    accepted = [
        accepted_group_record("mdd", "accepted-u2", "candidate-c2")
    ]
    first = generate_synonym_candidates(tmp_path / "first", synonyms, accepted)
    second = generate_synonym_candidates(
        tmp_path / "second",
        list(reversed(synonyms)),
        list(reversed(accepted)),
    )
    assert first == second


def test_unresolved_synonym_target_is_not_emitted(tmp_path):
    records = generate_synonym_candidates(
        tmp_path,
        [synonym_group_record(
            "col_base", "syn-u1", None, "accepted-u1", "target-occ1"
        )],
        [accepted_group_record("mdd", "accepted-u2", "candidate-c2")],
    )
    assert records == []


def test_source_record_schema_distinguishes_byte_and_xlsx_coordinates():
    schema_path = (
        ROOT / "data/schemas/tetrapod-registry-source-record.schema.json"
    )
    schema = SchemaValidator(schema_path)
    base = {
        "id": "pe:source-occurrence:33333333-3333-4333-8333-333333333333",
        "sourceSnapshotId": "pe:snapshot:44444444-4444-4444-8444-444444444444",
        "provider": "Fixture",
        "providerRelease": "1",
        "sourceFile": "fixture.csv",
        "sourceTable": "fixture",
        "providerRecordId": None,
        "recordOrdinal": 1,
        "sourceRecordSha256": "a" * 64,
        "provenanceMethod": "test",
    }
    schema.validate({**base, "coordinate": {
        "kind": "byte_range",
        "byteOffset": 10,
        "byteLength": 20,
    }})
    schema.validate({**base, "coordinate": {
        "kind": "xlsx_row",
        "worksheet": "Main",
        "worksheetPart": "xl/worksheets/sheet1.xml",
        "rowNumber": 2,
    }})

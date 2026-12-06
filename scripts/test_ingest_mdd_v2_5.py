import csv
import json
from pathlib import Path

import pytest

from pipeline import ingest_mdd_v2_5 as mdd


def write_csv(path: Path, fieldnames: list[str], rows: list[dict]):
    with path.open("w", encoding="utf-8", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def species_row(id="1000001", sci_name="Mus musculus"):
    return {
        "id": id,
        "sciName": sci_name,
        "genus": sci_name.replace("_", " ").split()[0],
        "specificEpithet": sci_name.replace("_", " ").split()[-1],
    }


def synonym_row(syn_id="2000001", target="1000001", name="Mus mus"):
    return {
        "MDD_syn_ID": syn_id,
        "MDD_species": name,
        "MDD_root_name": name.split()[-1],
        "MDD_author": "Example",
        "MDD_year": "1900",
        "MDD_original_combination": name,
        "MDD_normalized_original_combination": name,
        "MDD_nomenclature_status": "name_combination",
        "MDD_validity": "synonym",
        "MDD_original_rank": "species",
        "MDD_variant_of": "",
        "MDD_species_id": target,
    }


def test_normal_species_record_and_original_values(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    write_csv(
        synonym,
        list(synonym_row().keys()),
        [synonym_row()],
    )
    release.write_text(
        '[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="declared-old-name.csv"\n',
        encoding="utf-8",
    )

    result = mdd.ingest_mdd(
        species,
        synonym,
        release,
        tmp_path / "output",
    )
    species_doc = json.loads((tmp_path / "output" / "species.json").read_text())
    record = species_doc["entries"][0]
    assert record["provider_record_id"] == "1000001"
    assert record["original"]["sciName"] == "Mus musculus"
    assert record["normalized"]["scientific_name"] == "Mus musculus"


def test_synonym_target_resolution(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    write_csv(synonym, list(synonym_row().keys()), [synonym_row()])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")

    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")
    record = json.loads((tmp_path / "output" / "synonyms.json").read_text())["entries"][0]
    assert record["record_type"] == "synonym"
    assert record["accepted_target_status"] == "resolved_species_target"
    assert record["normalized"]["accepted_target_id"] == "1000001"


def test_missing_accepted_target_is_diagnostic_not_resolved(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    write_csv(synonym, list(synonym_row().keys()), [synonym_row(target="9999999")])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")

    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")
    record = json.loads((tmp_path / "output" / "synonyms.json").read_text())["entries"][0]
    diagnostics = json.loads((tmp_path / "output" / "diagnostics.json").read_text())["entries"]
    assert record["accepted_target_status"] == "missing_species_target"
    assert any(d["code"] == "missing_accepted_target" for d in diagnostics)


def test_missing_source_identifier_is_diagnostic(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [
        species_row(),
        species_row(id="", sci_name="Missing ID"),
    ])
    write_csv(synonym, list(synonym_row().keys()), [synonym_row()])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")

    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")
    diagnostics = json.loads((tmp_path / "output" / "diagnostics.json").read_text())["entries"]
    species_doc = json.loads((tmp_path / "output" / "species.json").read_text())
    assert len(species_doc["entries"]) == 1
    assert any(d["code"] == "missing_source_record_id" for d in diagnostics)


def test_duplicate_source_identifier_is_preserved(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    duplicate_one = synonym_row(syn_id="duplicate")
    duplicate_two = synonym_row(syn_id="duplicate", name="Mus m.")
    write_csv(synonym, list(duplicate_one.keys()), [duplicate_one, duplicate_two])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")

    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")
    syn_doc = json.loads((tmp_path / "output" / "synonyms.json").read_text())
    diagnostics = json.loads((tmp_path / "output" / "diagnostics.json").read_text())["entries"]
    assert len(syn_doc["entries"]) == 2
    assert any(d["code"] == "duplicate_source_record_id" and d["provider_record_id"] == "duplicate" for d in diagnostics)


def test_duplicate_multiplicity_and_source_value_difference(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    two = synonym_row(syn_id="twice", name="Mus one")
    duplicate_two = synonym_row(syn_id="twice", name="Mus two")
    triple = synonym_row(syn_id="three", name="Mus three")
    triple_two = synonym_row(syn_id="three", name="Mus three")
    triple_three = synonym_row(syn_id="three", name="Mus three")
    write_csv(
        synonym,
        list(two.keys()),
        [two, duplicate_two, triple, triple_two, triple_three],
    )
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")

    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")
    diagnostics = json.loads((tmp_path / "output" / "diagnostics.json").read_text())["entries"]
    duplicate_diagnostics = [
        d for d in diagnostics
        if d["code"] == "duplicate_source_record_id"
        and d["record_type"] == "synonym"
    ]
    by_id = {d["provider_record_id"]: d for d in duplicate_diagnostics}
    assert by_id["twice"]["row_count"] == 2
    assert by_id["twice"]["excess_occurrences"] == 1
    assert by_id["twice"]["identical_source_values"] is False
    assert by_id["three"]["row_count"] == 3
    assert by_id["three"]["excess_occurrences"] == 2
    assert by_id["three"]["identical_source_values"] is True


def test_resolved_target_is_source_record_resolution_only(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    write_csv(synonym, list(synonym_row().keys()), [synonym_row(target="1000001")])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")

    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")
    record = json.loads((tmp_path / "output" / "synonyms.json").read_text())["entries"][0]
    assert record["accepted_target_status"] == "resolved_species_target"
    assert record["normalized"]["accepted_target_id"] == "1000001"
    assert record["record_type"] == "synonym"
    assert "canonical" not in record


def test_filename_metadata_mismatch_is_recorded(tmp_path):
    species = tmp_path / "actual-species.csv"
    synonym = tmp_path / "actual-synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    write_csv(synonym, list(synonym_row().keys()), [synonym_row()])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="declared-species.csv"\nsynonym_file="declared-synonyms.csv"\n', encoding="utf-8")

    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")
    snapshot = json.loads((tmp_path / "output" / "source-snapshot.json").read_text())
    assert len(snapshot["filename_mismatch"]) == 2
    assert snapshot["filename_mismatch"][0]["actual"] == "actual-species.csv"
    assert snapshot["filename_mismatch"][1]["actual"] == "actual-synonyms.csv"


def test_deterministic_output_and_checksum(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    write_csv(synonym, list(synonym_row().keys()), [synonym_row()])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")

    out_a = tmp_path / "a"
    out_b = tmp_path / "b"
    first = mdd.ingest_mdd(species, synonym, release, out_a)
    second = mdd.ingest_mdd(species, synonym, release, out_b)

    assert first["scientific_content_hash"] == second["scientific_content_hash"]
    for filename in ("source-snapshot.json", "species.json", "synonyms.json", "diagnostics.json", "summary.json"):
        assert (out_a / filename).read_bytes() == (out_b / filename).read_bytes()


def test_corrupted_output_validation(tmp_path):
    species = tmp_path / "species.csv"
    synonym = tmp_path / "synonyms.csv"
    release = tmp_path / "release.toml"
    write_csv(species, ["id", "sciName", "genus", "specificEpithet"], [species_row()])
    write_csv(synonym, list(synonym_row().keys()), [synonym_row()])
    release.write_text('[metadata]\nname="MDD"\nversion="v2.5"\nrelease_date="2026-07-28"\nmdd_file="species.csv"\nsynonym_file="synonyms.csv"\n', encoding="utf-8")
    mdd.ingest_mdd(species, synonym, release, tmp_path / "output")

    species_doc = json.loads((tmp_path / "output" / "species.json").read_text())
    species_doc["entries"].append({
        "record_type": "species",
        "provider": "Mammal Diversity Database",
        "provider_record_id": "duplicate",
        "original": {},
        "source_values": {},
        "normalized": {},
    })
    species_doc["entries"][1]["provider_record_id"] = "1000001"
    species_doc_path = tmp_path / "output" / "species.json"
    species_doc_path.write_text(json.dumps(species_doc), encoding="utf-8")

    summary = json.loads((tmp_path / "output" / "summary.json").read_text())["summary"]
    errors = mdd.validate_snapshot(
        species_doc["entries"],
        json.loads((tmp_path / "output" / "synonyms.json").read_text())["entries"],
        [],
        summary,
    )
    assert any("species source record IDs" in error for error in errors)

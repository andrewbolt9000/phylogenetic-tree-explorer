import csv
import json

import compare_local_taxonomy as compare


def table(path, columns, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns, delimiter="\t", quoting=csv.QUOTE_NONE)
        writer.writeheader()
        writer.writerows(rows)


def make_release(path):
    path.mkdir()
    fields = ["col:ID", "col:scientificName", "col:status", "col:parentID",
              "col:rank", "col:family", "col:subfamily", "col:order", "col:referenceID", "col:basionymID"]
    table(path / "NameUsage.tsv", fields, [
        {"col:ID": "1", "col:scientificName": "Exact name", "col:status": "accepted",
         "col:parentID": "f", "col:rank": "species", "col:family": "FamilyA", "col:subfamily": "SubfamilyA",
         "col:order": "OrderA", "col:referenceID": "r"},
        {"col:ID": "2", "col:scientificName": "Old name", "col:status": "synonym",
         "col:parentID": "1", "col:basionymID": "6"},
        {"col:ID": "3", "col:scientificName": "Multiple name", "col:status": "synonym",
         "col:parentID": "1", "col:referenceID": "r2"},
        {"col:ID": "4", "col:scientificName": "Multiple name", "col:status": "ambiguous synonym",
         "col:parentID": "5"},
        {"col:ID": "5", "col:scientificName": "Another name", "col:status": "accepted",
         "col:parentID": "f", "col:rank": "species", "col:family": "FamilyB"},
        {"col:ID": "f", "col:scientificName": "FamilyA", "col:status": "accepted",
         "col:rank": "family"},
        {"col:ID": "6", "col:scientificName": "Related name", "col:status": "bare name"},
        {"col:ID": "7", "col:scientificName": "Other combination", "col:status": "bare name",
         "col:basionymID": "6"},
    ])
    table(path / "NameRelation.tsv", ["col:nameID", "col:relatedNameID", "col:type"], [
        {"col:nameID": "2", "col:relatedNameID": "6", "col:type": "basionym"},
        {"col:nameID": "2", "col:relatedNameID": "6", "col:type": "basionym"},
    ])
    table(path / "TaxonConceptRelation.tsv", ["col:taxonID", "col:relatedTaxonID", "col:type"], [])
    table(path / "VernacularName.tsv", ["col:taxonID", "col:name"], [
        {"col:taxonID": "1", "col:name": "Test name"},
    ])
    table(path / "Reference.tsv", ["col:ID", "col:citation"], [
        {"col:ID": "r", "col:citation": "Test citation"},
        {"col:ID": "r2", "col:citation": "Synonym citation"},
    ])
    (path / "metadata.yaml").write_text("key: 1\nalias: test\nversion: 1\n", encoding="utf-8")


def test_coldp_exact_synonym_multiple_and_unmatched(tmp_path):
    release = tmp_path / "source"
    make_release(release)
    roster = [
        {"candidate_id": str(i), "major_group": "Test", "scientific_name_candidate": name}
        for i, name in enumerate(("Exact name", "Old name", "Multiple name", "Missing name"), 1)
    ]
    audit = compare.build_audit(roster, compare.collect_release(release, roster))
    assert [row["match_type"] for row in audit] == [
        "exact_accepted", "exact_synonym", "exact_synonym", "exact_synonym", "unmatched"
    ]
    assert audit[1]["accepted_records"][0]["scientificName"] == "Exact name"
    assert audit[1]["name_relations"][0]["type"] == "basionym"
    assert len(audit[1]["name_relations"]) == 2
    assert audit[1]["related_name_records"]["6"][0]["status"] == "bare name"
    assert audit[1]["basionym_records"][0]["scientificName"] == "Related name"
    assert any(item["scientificName"] == "Other combination"
               for item in audit[1]["other_basionym_combinations"])
    assert any(item["scientificName"] == "Multiple name"
               for item in audit[0]["accepted_name_synonyms"]["1"])
    assert audit[1]["vernacular_names"]["1"][0]["name"] == "Test name"
    assert audit[1]["references"]["r"][0]["citation"] == "Test citation"
    assert audit[0]["record"]["subfamily"] == "SubfamilyA"
    assert audit[0]["references"]["r2"][0]["citation"] == "Synonym citation"
    assert audit[2]["match_count"] == 2
    assert "multiple_exact_name_records" in audit[2]["review"]
    assert "ambiguous_synonym" in audit[3]["review"]
    assert audit[3]["accepted_records"][0]["scientificName"] == "Another name"
    assert audit[4]["review"] == "unmatched"


def test_end_to_end_flags_conflict_and_refuses_overwrite(tmp_path):
    base, extended = tmp_path / "base", tmp_path / "extended"
    make_release(base)
    make_release(extended)
    roster = tmp_path / "roster.csv"
    roster.write_text("candidate_id,major_group,scientific_name_candidate\n1,Test,Exact name\n", encoding="utf-8")
    prior = tmp_path / "prior.csv"
    prior.write_text(
        "candidate_id,scientific_name_candidate,NCBI_match_status,NCBI_rank,NCBI_family,MDD_match_status,MDD_review_note\n"
        "1,Exact name,exact_scientific_name,subspecies,FamilyB,not_applicable_group,Outside mammal scope\n",
        encoding="utf-8"
    )
    output = tmp_path / "out"
    args = ["--roster", str(roster), "--base", str(base), "--extended", str(extended),
            "--existing-audit", str(prior), "--output", str(output)]
    compare.main(args)
    with (output / "cross_source_comparison_v1.csv").open(newline="", encoding="utf-8") as stream:
        row = next(csv.DictReader(stream))
    flags = json.loads(row["review_flags"])
    assert "cross_source_family_difference" in flags
    assert "cross_source_rank_difference" in flags
    assert "MDD:existing_review_note_or_status" not in flags
    assert json.loads(row["existing_source_assertions"])["NCBI"][0]["NCBI_family"] == "FamilyB"
    try:
        compare.main(args)
    except FileExistsError:
        pass
    else:
        raise AssertionError("Existing output directory must never be overwritten")


def test_unresolved_synonym_does_not_invent_accepted_name():
    roster = [{"candidate_id": "1", "major_group": "Test", "scientific_name_candidate": "Lost name"}]
    record = {field: "" for field in compare.USAGE_FIELDS}
    record.update(ID="1", scientificName="Lost name", status="synonym", parentID="missing")
    result = compare.build_audit(roster, ([record], {"1": [record]}, [], [], {}, {}, set()))
    assert result[0]["accepted_records"] == []
    assert "accepted_target_unresolved_or_multiple" in result[0]["review"]

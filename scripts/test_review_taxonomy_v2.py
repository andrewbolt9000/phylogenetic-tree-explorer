import csv
import json
import subprocess
import sys

import review_taxonomy_v2 as review


def match(record, accepted=None, **extra):
    return {
        "record": record, "review": "", "accepted_records": accepted or [record],
        "classification_parent_records": {}, "related_name_records": {},
        "accepted_name_synonyms": {}, "basionym_records": [],
        "other_basionym_combinations": [], **extra,
    }


def candidate(base, extended, existing=None, classifications=None, ranks=None):
    return {
        "candidate_id": "42", "major_group": "Mammal",
        "scientific_name_candidate": "Test animal", "common_name_candidate": "Test",
        "col_base": json.dumps(base), "col_extended": json.dumps(extended),
        "existing_source_assertions": json.dumps(existing or {}),
        "classification_values": json.dumps(classifications or {}),
        "rank_values": json.dumps(ranks or {}), "review_flags": "[]",
    }


def taxon(id, name="Test animal", status="accepted", **fields):
    return {"ID": id, "scientificName": name, "status": status, "rank": "species",
            "parentID": "p", "sourceID": "checklist", **fields}


def test_different_rank_is_not_reported_as_genuine_conflict():
    base = match(taxon("1", order="Cetacea", family="Balaenopteridae"))
    existing = {"MDD": [{"MDD_id": "1", "MDD_match_status": "matched",
                         "MDD_scientific_name": "Test animal", "MDD_order": "Artiodactyla",
                         "MDD_family": "Balaenopteridae"}],
                "NCBI": [{"NCBI_taxid": "2", "NCBI_match_status": "exact_scientific_name",
                          "NCBI_accepted_scientific_name": "Test animal", "NCBI_rank": "species",
                          "NCBI_order": "Artiodactyla", "NCBI_family": "Balaenopteridae"}]}
    mdd = {"1": [{"id": "1", "sciName": "Test_animal", "order": "Artiodactyla",
                   "suborder": "Cetacea", "family": "Balaenopteridae"}]}
    row, evidence, reasons = review.review_candidate(candidate([base], [base], existing), mdd)
    assert "rank_field_comparison_artifact" in reasons
    assert "genuine_classification_disagreement" not in reasons
    assert any("NCBI" in d["sources"] and "MDD" in d["sources"]
               for d in reasons["rank_field_comparison_artifact"])
    assert any(e["record_role"] == "original_mdd_record" and
               json.loads(e["rank_fields"])["suborder"] == "Cetacea" for e in evidence)
    assert row["candidate_id"] == "42"
    assert row["scientific_name_candidate"] == "Test animal"


def test_multiple_synonym_targets_are_preserved_not_compared_as_one_taxon():
    accepted = taxon("1", family="FamilyA")
    other = taxon("2", "Other animal", family="FamilyB", rank="subspecies")
    synonym = taxon("3", status="synonym", parentID="2", sourceID="another")
    parent = taxon("p", "Parent", rank="genus", family="FamilyC")
    basionym = taxon("4", "Old animal", status="bare name", family="FamilyD")
    matches = [
        match(accepted),
        match(synonym, [other], basionym_records=[basionym],
              classification_parent_records={"p": [parent]}),
    ]
    row, evidence, reasons = review.review_candidate(
        candidate([match(accepted)], matches,
                  classifications={"family": ["FamilyA", "FamilyB"]},
                  ranks={"rank": ["species", "subspecies"]}), {})
    assert {"multiple_exact_name_records", "explicit_synonym_relationship",
            "ambiguous_or_conflicting_name_relationships", "record_type_comparison_artifact"} <= reasons.keys()
    assert "genuine_rank_disagreement" not in reasons
    assert {e["source_record_id"] for e in evidence if e["source"] == "col_extended"} >= {"1", "2", "3", "4", "p"}
    assert any(e["record_role"] == "basionym_records" for e in evidence)
    assert any(e["record_role"] == "classification_parent_records" for e in evidence)
    contexts = [json.loads(e["relationship_context"]) for e in evidence if e["record_role"] == "complete_match_context"]
    assert matches[1] in contexts
    contributions = json.loads(row["original_value_evidence"])
    assert contributions["family"]["FamilyB"] == ["42:col_extended:1:accepted_records:0"]
    assert contributions["rank"]["subspecies"] == ["42:col_extended:1:accepted_records:0"]
    alternative = next(e for e in evidence if e["evidence_id"] == contributions["family"]["FamilyB"][0])
    assert json.loads(alternative["v1_aggregate_contributions"])["family"] == "FamilyB"
    assert row["review_status"] == "unresolved_human_review"


def test_equivalent_rank_difference_and_unmatched_are_explicit():
    accepted = taxon("1", family="FamilyA")
    existing = {"NCBI": [{"NCBI_taxid": "2", "NCBI_match_status": "exact_scientific_name",
                          "NCBI_accepted_scientific_name": "Test animal", "NCBI_rank": "species",
                          "NCBI_family": "FamilyB"}]}
    missing = [{"record": None, "review": "unmatched", "match_type": "unmatched"}]
    _, evidence, reasons = review.review_candidate(candidate([match(accepted)], missing, existing), {})
    assert "unmatched_candidate_name" in reasons
    assert "genuine_classification_disagreement" in reasons
    detail = reasons["genuine_classification_disagreement"][0]
    assert "FamilyA" in detail["explanation"] and "FamilyB" in detail["explanation"]
    assert len(detail["evidence_ids"]) == 2
    assert any(e["source_record_id"] == "2" and e["source"] == "NCBI" for e in evidence)
    assert "incomplete_source_information" in reasons


def test_end_to_end_preserves_names_and_refuses_overwrite(tmp_path):
    accepted = taxon("1", family="FamilyA")
    row = candidate([match(accepted)], [match(accepted)])
    roster = tmp_path / "roster.csv"
    with roster.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["candidate_id", "scientific_name_candidate"])
        writer.writeheader()
        writer.writerow({k: row[k] for k in writer.fieldnames})
    review_file = tmp_path / "review.csv"
    with review_file.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(row))
        writer.writeheader()
        writer.writerow(row)
    mdd = tmp_path / "mdd.csv"
    mdd.write_text("id,sciName\n", encoding="utf-8")
    provenance = tmp_path / "prior.json"
    provenance.write_text("{}\n", encoding="utf-8")
    output = tmp_path / "new"
    cmd = [sys.executable, review.__file__, "--review", str(review_file),
           "--roster", str(roster), "--mdd", str(mdd), "--prior-provenance", str(provenance),
           "--output", str(output)]
    subprocess.run(cmd, check=True, capture_output=True, text=True)
    result = review.read_csv(output / "review_candidates_v2.csv")
    assert [(r["candidate_id"], r["scientific_name_candidate"]) for r in result] == [("42", "Test animal")]
    before = (output / "review_candidates_v2.csv").read_bytes()
    assert subprocess.run(cmd, capture_output=True, text=True).returncode != 0
    assert (output / "review_candidates_v2.csv").read_bytes() == before

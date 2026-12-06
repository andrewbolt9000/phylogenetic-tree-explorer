import json

import pytest

import review_taxonomy_v4 as review


def assertion(source, name="Test animal", rank_fields=None, verified=True, identity="1", source_id="2144"):
    fields = rank_fields or {"family": "FamilyA"}
    return {"source": source, "ref": source + ":" + identity, "verified": verified, "name": name,
            "fields": fields, "record_id": identity, "source_id": source_id,
            "record": {"ID": identity, "sourceID": source_id, "parentID": "p", **fields}}


def test_distinct_conflicts_preserve_both_col_releases():
    base = assertion("col_base")
    extended = assertion("col_extended")
    other = assertion("MDD", rank_fields={"family": "FamilyB"}, identity="2")
    pairs = []
    for col in (base, extended):
        pairs.append({"candidate_id": "42", "rank": "family", "left": col, "right": other,
                      "left_value": "FamilyA", "right_value": "FamilyB",
                      "classification": "different classification assertions at equivalent ranks"})
    conflicts = review.distinct_conflicts(pairs)
    assert len(conflicts) == 1
    assert conflicts[0]["release_pairs"] == [
        ["col_base:1", "MDD:2"], ["col_extended:1", "MDD:2"]]
    extended["record"]["parentID"] = "different"
    assert len(review.distinct_conflicts(pairs)) == 2


def test_cross_rank_is_not_a_classification_conflict():
    col = assertion("col_base", rank_fields={"order": "Cetacea"})
    mdd = assertion("MDD", rank_fields={"order": "Artiodactyla", "suborder": "Cetacea"})
    pairs = review.evaluate_pairs([col, mdd])
    assert len(pairs) == 1
    assert pairs[0]["classification"] == "different rank or rank convention"
    assert review.distinct_conflicts([dict(pairs[0], candidate_id="42")]) == []


def test_different_verified_equivalent_rank_assertions_are_preserved():
    col = assertion("col_base", rank_fields={"family": "FamilyA"})
    other = assertion("MDD", rank_fields={"family": "FamilyB"})
    pair = review.evaluate_pairs([col, other])[0]
    assert pair["classification"] == "different classification assertions at equivalent ranks"
    assert (pair["left_value"], pair["right_value"]) == ("FamilyA", "FamilyB")


def test_unavailable_source_cannot_establish_a_confirmed_conflict():
    col = assertion("col_base", rank_fields={"family": "FamilyA"})
    ncbi = assertion("NCBI", rank_fields={"family": "FamilyB"}, verified=False)
    pair = review.evaluate_pairs([col, ncbi])[0]
    assert pair["classification"] == "insufficient evidence"
    detail = {"explanation": "Exact-name source records give different family-field assertions ('FamilyA' vs 'FamilyB');",
              "sources": ["NCBI", "col_base"]}
    outcome, _ = review.assess_legacy("genuine_classification_disagreement", detail, [pair])
    assert outcome == ["insufficient evidence"]


def test_name_observations_do_not_automatically_become_identity_conflicts():
    assert review.name_outcomes({"explicit_synonym_relationship": [{"explanation": "synonym"}],
                                 "multiple_exact_name_records": [{"explanation": "same target"}]}) == set()
    assert "name/concept identity ambiguity" in review.name_outcomes(
        {"multiple_accepted_targets": [{"source": "col_extended", "accepted_target_ids": ["1", "2"]}]})
    assert review.name_outcomes({"unmatched_candidate_name": [{}]}) == {"insufficient evidence"}


def test_recover_fields_from_acquired_source_without_modifying_audit():
    rows = [{"candidate_id": "42", "source": "AviList", "field": "rank",
             "category": "not extracted", "record_ref": "x"},
            {"candidate_id": "42", "source": "ASW", "field": "rank",
             "category": "not acquired", "record_ref": "y"}]
    evidence = {"x": {"raw_assertion": json.dumps({"RANK": "species"})}}
    result = review.recover_fields(rows, evidence)
    assert len(result) == 1 and result[0]["recovered_value"] == "species"
    assert rows[0]["category"] == "not extracted"
    with pytest.raises(ValueError, match="extractable field is absent"):
        review.recover_fields(rows, {"x": {"raw_assertion": "{}"}})


def test_ancestor_chain_follows_parent_ids_not_name_lookups():
    records = {"1": [{"ID": "1", "scientificName": "Test animal", "rank": "species", "parentID": "g"}],
               "g": [{"ID": "g", "scientificName": "Test", "rank": "genus", "parentID": "f"}],
               "f": [{"ID": "f", "scientificName": "FamilyA", "rank": "family", "parentID": "o"}]}
    chain, result = review.source_chain(records["1"][0], records, "family")
    assert [row["ID"] for row in chain] == ["1", "g", "f"]
    assert result == "relevant rank reached"
    incomplete, result = review.source_chain(records["1"][0], {"g": records["g"]}, "family")
    assert [row["ID"] for row in incomplete] == ["1", "g"]
    assert result.startswith("parent f not retrieved")

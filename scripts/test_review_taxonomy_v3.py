import json

import review_taxonomy_v3 as review


def assertion(source, fields, verified=True, name="Test animal"):
    return {"source": source, "fields": fields, "verified": verified, "name": name, "ref": source}


def test_parent_interpretation_and_relationship_types_are_distinct():
    assert review.relationship_semantics({"status": "accepted", "parentID": "genus"}) == "classification_parent"
    assert review.relationship_semantics({"status": "synonym", "parentID": "accepted"}) == "accepted_target"
    relations = review.separated_relations({
        "name_relations": [{"nameID": "a", "relatedNameID": "b", "type": "basionym"}],
        "taxon_concept_relations": [{"taxonID": "a", "relatedTaxonID": "b", "type": "includes"}],
    })
    assert [kind for kind, _ in relations] == ["name_relations", "taxon_concept_relations"]
    assert relations[0][1]["type"] == "basionym"
    assert relations[1][1]["type"] == "includes"


def test_multiple_source_records_and_targets_are_preserved():
    first = {"ID": "1", "sourceID": "A", "status": "accepted", "parentID": "genus"}
    second = {"ID": "2", "sourceID": "B", "status": "synonym", "parentID": "target"}
    matches = [
        {"record": first, "accepted_records": [first], "classification_parent_records": {}},
        {"record": second, "accepted_records": [{"ID": "target", "parentID": "genus2"}],
         "classification_parent_records": {}},
    ]
    row = {"col_base": json.dumps(matches), "col_extended": json.dumps(matches)}
    for ids in review.source_ids_for_matches([row]).values():
        assert ids == {"1", "2", "genus", "genus2", "target"}
    assert first["sourceID"] != second["sourceID"]


def test_comparison_respects_ranks_and_unavailable_source():
    left = assertion("col_base", {"order": "Cetacea", "family": "FamilyA"})
    right = assertion("MDD", {"order": "Artiodactyla", "suborder": "Cetacea", "family": "FamilyB"})
    assert review.compare_fields(left, right, "order", [left, right]) == "different rank or rank convention"
    assert review.compare_fields(left, right, "family", [left, right]) == "different classification assertions at equivalent ranks"
    assert review.compare_fields(left, assertion("NCBI", {"family": "FamilyB"}, False), "family", [left]) == "insufficient evidence"
    other = assertion("MDD", {"family": "FamilyA"}, name="Another animal")
    assert review.compare_fields(left, other, "family", [left, other]) == "source record relationship not established"
    same = assertion("MDD", {"family": "FamilyA"})
    assert review.compare_fields(left, same, "family", [left, same]) == "same classification assertion"


def test_missing_audit_field_is_not_automatically_missing_at_source():
    assert review.missing_field("", {"RANK": "species"}, "RANK") == "not extracted"
    assert review.missing_field("", {"RANK": ""}, "RANK") == "not supplied"
    assert review.missing_field("", {}, None) == "not supplied"
    assert review.missing_field("", None, "rank", unavailable=True) == "unknown"
    assert review.missing_field("", None, "rank", no_snapshot=True) == "not acquired"
    assert review.missing_field("species", None, "rank", no_snapshot=True) == "present"


def test_coldp_source_rows_and_synonym_parent_fields(tmp_path):
    source = tmp_path / "NameUsage.tsv"
    source.write_text("col:ID\tcol:scientificName\tcol:status\tcol:parentID\n"
                      "1\tTest animal\taccepted\tg\n"
                      "2\tTest animal\tsynonym\t1\n"
                      "g\tTest\taccepted\tf\n", encoding="utf-8")
    records = review.select_coldp(source, {"1", "2", "g"})
    assert review.direct_parent(records["1"][0], records) == "Test"
    assert review.direct_parent(records["2"][0], records) == "Test animal"
    assert review.relationship_semantics(records["2"][0]) == "accepted_target"
    assert records["1"][0]["_line"] == 2


def test_completeness_does_not_call_synonym_target_a_classification_parent():
    synonym = {"ID": "2", "scientificName": "Test animal", "status": "synonym",
               "parentID": "1", "rank": "species", "sourceID": "checklist"}
    accepted = {"ID": "1", "scientificName": "Other animal", "status": "accepted",
                "parentID": "g", "rank": "species", "sourceID": "other"}
    match = {"record": synonym, "accepted_records": [accepted], "classification_parent_records": {}}
    row = {"candidate_id": "42", "major_group": "Mammal",
           "col_base": json.dumps([match]), "col_extended": json.dumps([match]),
           "existing_source_assertions": "{}"}
    index = {source: {"2": [synonym], "1": [accepted]} for source in review.COL}
    gaps = review.completeness(row, index, {}, {}, {})
    assert all(g["category"] == "not applicable" for g in gaps
               if g["source"] in review.COL and g["field"] in
               {"classification_parent_id", "classification_parent_name"})
    assert review.direct_parent(synonym, index["col_base"]) == "Other animal"

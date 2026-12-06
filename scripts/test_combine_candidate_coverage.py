import json

from combine_candidate_coverage import distance_one, image_categories, possible_tree_variants, source_crosswalks


def test_spelling_and_documented_tree_variants_remain_review_leads():
    assert distance_one("bruijnii", "bruijni")
    assert not distance_one("bruijnii", "bruijnii")
    assert not distance_one("rufus", "robustus")
    labels = {"Zaglossus_bruijni", "Osphranter_rufus"}
    crosswalks = [{"source": "MDD", "asserted_name": "Osphranter rufus"}]
    variants = possible_tree_variants("Macropus rufus", labels, crosswalks, {})
    assert variants[0]["tree_terminal_label"] == "Osphranter_rufus"
    assert variants[0]["evidence"][0]["basis"] == "documented_source_name_relationship"
    spelling = possible_tree_variants("Zaglossus bruijnii", labels, {}, {"Zaglossus": ["Zaglossus_bruijni"]})
    assert spelling[0]["evidence"][0]["basis"] == "one_character_spelling_similarity"
    assert possible_tree_variants("Zaglossus bruijni", labels, [], {}) == []


def test_general_node_and_alternate_specific_associations_can_overlap():
    images = [{"image_uuid": "1", "association": "specific_node_alternate_name_review",
               "specific_node_name": "Gallus gallus domesticus", "specific_node_uuid": "subspecies",
               "general_node_name": "Gallus gallus", "general_node_uuid": "species", "request_id": "r"}]
    exact, alt, other, general = image_categories("Gallus gallus", images)
    assert not exact and not other
    assert alt[0]["image_uuid"] == general[0]["image_uuid"] == "1"


def test_crosswalk_only_follows_synonym_parent_not_accepted_parent():
    audit = {"candidate_id": "33"}
    accepted = {"record": {"scientificName": "Balaenoptera musculus", "status": "accepted",
                           "parentID": "genus"},
                "accepted_records": [{"ID": "genus", "scientificName": "Balaenoptera"}]}
    synonym = {"record": {"scientificName": "Balaenoptera musculus", "status": "synonym",
                          "ID": "synonym", "parentID": "target"},
               "accepted_records": [{"ID": "target", "scientificName": "Balaenoptera physalus"},
                                    {"ID": "other", "scientificName": "Other taxon"}]}
    comparison = {"col_base": json.dumps([accepted]), "col_extended": json.dumps([synonym])}
    result = source_crosswalks(audit, comparison, "Balaenoptera musculus")
    assert len(result) == 1
    assert result[0]["asserted_name"] == "Balaenoptera physalus"
    assert result[0]["accepted_target_id"] == "target"

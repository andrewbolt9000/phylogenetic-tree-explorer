import csv
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
AUDIT = ROOT / "data/initial_lists/working314_phylogenetic_simplification_v1"


def read_csv(name):
    with (AUDIT / name).open(encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def test_complete_inventory_counts():
    node_rows = read_csv("complete_node_inventory.csv")
    summary = json.loads((AUDIT / "summary.json").read_text())
    assert len(node_rows) == 2376
    assert summary["total_nodes"] == 2376
    assert summary["total_internal_nodes"] == 2062
    assert summary["terminal_nodes"] == 314
    assert summary["unary_internal_nodes"] == 1749
    assert summary["branching_internal_nodes"] == 312
    assert summary["root_nodes"] == 1


def test_no_internal_direct_taxonomy_or_direct_date_is_invented():
    taxonomy = read_csv("internal_taxonomic_evidence.csv")
    temporal = read_csv("internal_temporal_evidence.csv")
    summary = json.loads((AUDIT / "summary.json").read_text())
    assert len(taxonomy) == 2062
    assert len(temporal) == 2062
    assert summary["internal_taxonomy_direct"] == 0
    assert summary["internal_temporal_direct"] == 0
    assert summary["internal_temporal_independent"] == 0
    assert summary["internal_taxonomy_no_established"] + \
        summary["internal_taxonomy_candidate_or_ambiguous"] == 2062
    assert all(row["explicit_mapping_status"] == "none" for row in taxonomy)
    assert all(row["source_branch_length_unit"] == "unverified" for row in temporal)


def test_contraction_classification_preserves_branches():
    contraction = read_csv("proposed_node_retention_and_contraction.csv")
    summary = json.loads((AUDIT / "summary.json").read_text())
    assert len(contraction) == 2062
    branching = [row for row in contraction if row["structural_role"] == "branching"]
    unary = [row for row in contraction if row["structural_role"] == "unary"]
    root = [row for row in contraction if row["structural_role"] == "root"]
    assert len(branching) == 312
    assert len(unary) == 1749
    assert len(root) == 1
    assert summary["proposed_structural_node_count_if_all_unary_nodes_contracted"] == 627
    assert all(row["contraction_class"] == "retain_branching_structure_unannotated"
               or row["contraction_class"] == "retain_branching_evidence_candidate"
               for row in branching)


def test_source_and_temporal_fields_are_traceable():
    rows = read_csv("complete_node_inventory.csv")
    assert len({row["original_source_path"] for row in rows}) == len(rows)
    assert all(row["original_source_path"].startswith("root") for row in rows)
    assert all(row["original_source_branch_length_unit"] == "unverified" for row in rows)

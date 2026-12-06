import io

import pytest
from Bio import Phylo

import build_working_200 as build


def fixture():
    return Phylo.read(io.StringIO("(((A_one:1,B_two:2,C_three:3):4,D_four:5):6,E_five:7):0;"), "newick")


def row(cid, name, group="Mammal"):
    return {
        "candidate_id": str(cid), "major_group": group,
        "scientific_name_candidate": name.replace("_", " "),
        "timetree_exact_terminal_label": name,
        "confirmed_source_classification_conflicts": "[]",
        "source_polytomy_ancestors": "[]",
    }


def test_induced_tree_retains_original_paths_and_polytomies():
    tree = fixture()
    nodes, labels = build.node_paths(tree)
    chosen = [row(1, "A_one"), row(2, "B_two"), row(3, "C_three")]
    keep, projected, _ = build.project_tree(nodes, labels, chosen)
    validation = build.validate_tree(nodes, labels, chosen, keep, projected)
    assert validation["selected_terminals"] == 3
    assert validation["unary_nodes"] == 2
    assert validation["retained_polytomies"] == 1
    parsed = Phylo.read(io.StringIO(build.newick(nodes, keep)), "newick")
    assert {node.name for node in parsed.get_terminals()} == {"A_one", "B_two", "C_three"}
    assert parsed.root.branch_length == 0
    assert len(parsed.root.clades) == 1
    assert len(parsed.root.clades[0].clades) == 1
    assert len(parsed.root.clades[0].clades[0].clades) == 3
    for label in ("A_one", "B_two", "C_three"):
        assert parsed.distance(label) == tree.distance(label)
    assert len(tree.get_terminals()) == 5


def test_branch_round_trip_retains_precision():
    tree = Phylo.read(io.StringIO("(A_one:0.123456789012345,B_two:0.987654321098765):0;"), "newick")
    nodes, labels = build.node_paths(tree)
    keep, _, _ = build.project_tree(nodes, labels, [row(1, "A_one"), row(2, "B_two")])
    parsed = Phylo.read(io.StringIO(build.newick(nodes, keep)), "newick")
    assert parsed.distance("A_one") == tree.distance("A_one")
    assert parsed.distance("B_two") == tree.distance("B_two")


def test_selection_includes_all_eligible_without_quotas(monkeypatch):
    tree = fixture()
    _, labels = build.node_paths(tree)
    selected, exclusions = build.select_candidates(
        [row(1, "A_one"), row(2, "B_two")], labels)
    assert [row["candidate_id"] for row in selected] == ["1", "2"]
    assert exclusions == {}


def test_source_branch_mismatch_is_rejected():
    tree = fixture()
    nodes, labels = build.node_paths(tree)
    chosen = [row(1, "A_one")]
    keep, projected, _ = build.project_tree(nodes, labels, chosen)
    terminal = next(node for node in projected if node["type"] == "terminal")
    terminal["branch_length"] += 0.1
    with pytest.raises(ValueError, match="Root-to-tip length mismatch"):
        build.validate_tree(nodes, labels, chosen, keep, projected)

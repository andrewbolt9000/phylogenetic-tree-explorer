from Bio.Phylo.Newick import Clade, Tree

from analyze_timetree_distribution import analyze_tree, format_path, frontier, relevant_polytomies, unrepresented_nodes


def candidate(identity, label, image):
    return {"candidate_id": identity, "major_group": "Mammal",
            "scientific_name_candidate": label, "phylopic_exact_specific_title_match": image}


def test_branch_counts_separate_exact_and_both_matches_without_pruning():
    tree = Tree(root=Clade(clades=[
        Clade(clades=[Clade(name="A_one"), Clade(name="A_two"), Clade(name="A_three")]),
        Clade(clades=[Clade(name="B_one"), Clade(name="B_two")]),
    ]))
    mapping = {"A_one": candidate("1", "A one", "true"), "A_two": candidate("2", "A two", "false")}
    nodes, stats, labels = analyze_tree(tree, mapping)
    assert len(labels) == 5
    assert len(stats[()]["ids"]) == 2 and len(stats[()]["both_ids"]) == 1
    assert unrepresented_nodes(nodes, stats) == [(1,), (0, 2)]
    poly = relevant_polytomies(nodes, stats)[(0,)]
    assert poly["children"] == 3 and poly["candidate_occupied_children"] == 2
    assert len(tree.root.clades) == 2 and len(tree.root.clades[0].clades) == 3


def test_frontier_partitions_short_and_deep_branches():
    tree = Tree(root=Clade(clades=[Clade(name="early"), Clade(clades=[Clade(name="later")])]))
    nodes, stats, _ = analyze_tree(tree, {})
    assert frontier(nodes, 2) == [(0,), (1, 0)]
    assert sum(stats[p]["terminals"] for p in frontier(nodes, 2)) == 2
    assert format_path((1, 0)) == "root/1/0"

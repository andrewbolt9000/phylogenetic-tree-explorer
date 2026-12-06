from pathlib import Path

import pytest

import pipeline.tt6_lexical_parser as parser


def test_simple_bifurcating_tree():
    result = parser.parse_newick("(A_one:1,B_two:1.0);")
    assert result.node_count == 3
    assert result.terminal_count == 2
    assert result.internal_count == 1
    assert result.edge_count == 2
    assert result.nodes[(0,)].label == "A_one"
    assert result.nodes[(0,)].incoming_branch_raw == "1"
    assert result.nodes[(1,)].incoming_branch_raw == "1.0"


def test_unary_node_and_root_handling():
    result = parser.parse_newick("((A:1):2,B:3):0;")
    assert result.root.incoming_branch_raw == "0"
    assert len(result.nodes[(0,)].children) == 1
    assert result.nodes[(0,)].incoming_branch_raw == "2"
    assert result.nodes[(0, 0)].incoming_branch_raw == "1"


def test_polytomy_and_child_order():
    result = parser.parse_newick("(C:3,A:1,B:2);")
    assert len(result.root.children) == 3
    assert [result.nodes[path].label for path in result.root.children] == ["C", "A", "B"]
    assert [edge.child_order for edge in result.edges] == [0, 1, 2]


def test_exact_labels_underscores_and_punctuation():
    result = parser.parse_newick("(Taxon/one|A:1,'Taxon-2_(sp.)':2);")
    assert result.nodes[(0,)].label == "Taxon/one|A"
    assert result.nodes[(1,)].label == "Taxon-2_(sp.)"


def test_quoted_labels_and_escaped_quotes():
    result = parser.parse_newick("('Epicrionops_(genus)':1,\"A's taxon\":2);")
    assert result.nodes[(0,)].label == "Epicrionops_(genus)"
    assert result.nodes[(0,)].label_raw == "'Epicrionops_(genus)'"
    assert result.nodes[(1,)].label == "A's taxon"

    doubled = parser.parse_newick("('A''B':1,C:2);")
    assert doubled.nodes[(0,)].label == "A'B"


def test_whitespace_and_square_comments():
    result = parser.parse_newick("  ( A : 1 [note], B:1e0 ) [root note] : 1.0 ;  ")
    assert result.nodes[(0,)].incoming_branch_raw == "1"
    assert result.nodes[(1,)].incoming_branch_raw == "1e0"
    assert result.root.incoming_branch_raw == "1.0"
    assert any(comment.text == "[note]" for node in result.nodes.values() for comment in node.comments)
    assert any(comment.text == "[root note]" for comment in result.root.comments)


def test_equivalent_branch_text_remains_distinct():
    result = parser.parse_newick("(A:1,B:1.0,C:1e0);")
    assert [result.nodes[path].incoming_branch_raw for path in result.root.children] == [
        "1",
        "1.0",
        "1e0",
    ]


def test_missing_branch_lengths_are_preserved_as_none():
    result = parser.parse_newick("(A,B:2);")
    assert result.nodes[(0,)].incoming_branch_raw is None
    assert result.nodes[(1,)].incoming_branch_raw == "2"
    assert result.root.incoming_branch_raw is None


def test_internal_label_is_preserved():
    result = parser.parse_newick("(A:1,B:2)'Internal name':3;")
    assert result.root.label == "Internal name"
    assert result.root.label_raw == "'Internal name'"
    assert result.root.incoming_branch_raw == "3"


@pytest.mark.parametrize(
    "text",
    [
        "",
        "(A,B",
        "(A,,B);",
        "(A:);",
        "(A:not_a_number,B:2);",
        "(A:1,B:2); trailing",
        "'unterminated:1;",
    ],
)
def test_malformed_or_unsupported_input_fails(text):
    with pytest.raises(parser.LexicalParseError):
        parser.parse_newick(text)


def test_structural_paths_and_edge_paths():
    result = parser.parse_newick("((A:1,B:2):3,C:4):5;")
    assert set(result.nodes) == {
        (),
        (0,),
        (0, 0),
        (0, 1),
        (1,),
    }
    assert result.nodes[(0, 1)].path_text == "root/0/1"
    assert set((edge.parent_path, edge.child_path, edge.child_order) for edge in result.edges) == {
        ((), (0,), 0),
        ((0,), (0, 0), 0),
        ((0,), (0, 1), 1),
        ((), (1,), 1),
    }


def test_pinned_tt6_source():
    source = Path(__file__).resolve().parents[1] / "data" / "time_tree_raw_data" / "TT6_Tetrapods.nwk"
    result = parser.parse_newick_file(source)

    assert result.terminal_count == 24916
    assert result.internal_count == 24755
    assert result.node_count == 49671
    assert result.edge_count == 49670
    assert all(node.label is not None for node in result.terminals())
    assert all(edge.branch_raw is not None for edge in result.edges)

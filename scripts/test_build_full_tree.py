import json
from pathlib import Path

import pytest

from pipeline import build_full_tree as full_tree
from pipeline import tt6_lexical_parser as parser
from pipeline import uuid_registry as registry


def synthetic_source(tmp_path: Path, text: str = "((A:1,B:2):3,C:4):0.00000;"):
    source = tmp_path / "source.nwk"
    source.write_text(text, encoding="utf-8")
    checksum = registry.sha256_file(source)
    return source, checksum


def synthetic_registries(tmp_path: Path, text: str):
    source, checksum = synthetic_source(tmp_path, text)
    result = parser.parse_newick_file(source)
    nodes = registry.build_node_registry(result, checksum, source.name)
    edges = registry.build_edge_registry(result, checksum, source.name, nodes)
    registry_dir = tmp_path / "registry"
    registry_dir.mkdir()
    (registry_dir / "nodes.json").write_text(
        json.dumps(nodes),
        encoding="utf-8",
    )
    (registry_dir / "edges.json").write_text(
        json.dumps(edges),
        encoding="utf-8",
    )
    return source, checksum, result, nodes, edges, registry_dir


def write_metrics(tmp_path: Path, text: str):
    metrics = tmp_path / "metrics.csv"
    metrics.write_text(text, encoding="utf-8")
    return metrics


def test_node_edge_relationships_ordering_unary_and_polytomy(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2,C:4,D:5):0.00000;",
    )
    node_records = full_tree.build_node_records(result, checksum, nodes, edges)
    edge_records = full_tree.build_edge_records(result, checksum, nodes, edges)

    root = next(record for record in node_records if record["structural_source_path"] == "root")
    assert root["parent_edge_id"] is None
    assert root["root_source_metadata"]["incoming_branch_raw"] == "0.00000"
    assert len(root["outgoing_edge_ids"]) == 4
    assert len(edge_records) == len(result.edges)

    for record in node_records:
        if record["structural_source_path"] != "root":
            assert record["parent_edge_id"] is not None

    polytomy = root
    assert len(polytomy["child_persistent_ids"]) == 4


def test_unary_node_relationship(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "((A:1):2):0.00000;",
    )
    node_records = full_tree.build_node_records(result, checksum, nodes, edges)
    unary = next(
        record for record in node_records
        if record["structural_source_path"] == "root/0"
    )
    assert len(unary["outgoing_edge_ids"]) == 1
    assert unary["parent_edge_id"] is not None


def test_exact_source_branch_tokens_and_missing_branch(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:1.0,C:1e0,D);",
    )
    edge_records = full_tree.build_edge_records(result, checksum, nodes, edges)
    by_child_source_key = {
        record["child_persistent_id"]: record
        for record in edge_records
    }
    raw_tokens = [
        record["source_branch_length_raw"]
        for record in edge_records
    ]
    assert "1" in raw_tokens
    assert "1.0" in raw_tokens
    assert "1e0" in raw_tokens
    assert None in raw_tokens


def test_metrics_exact_text_and_terminal_key(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2);",
    )
    metrics = write_metrics(tmp_path, "Tip,PL,ED,DR\nA,001.20,1.2300,0.00010\nB,2,3,4\n")
    records = full_tree.build_tip_metrics(metrics, result, checksum, nodes)
    assert records[0]["Tip"] == "A"
    assert records[0]["PL"] == "001.20"
    assert records[0]["ED"] == "1.2300"
    assert records[0]["DR"] == "0.00010"


def test_missing_registry_entry_fails(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2);",
    )
    nodes["entries"].pop()
    with pytest.raises(full_tree.BuildFullTreeError):
        full_tree.build_node_records(result, checksum, nodes, edges)


def test_changed_source_checksum_fails(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2);",
    )
    metrics = write_metrics(tmp_path, "Tip,PL,ED,DR\nA,1,2,3\nB,4,5,6\n")
    with pytest.raises(full_tree.BuildFullTreeError, match="source checksum mismatch"):
        full_tree.build_full_tree(
            source,
            metrics,
            registry_dir,
            tmp_path / "output",
            "f" * 64,
        )


def test_missing_metric_tip_fails(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2);",
    )
    metrics = write_metrics(tmp_path, "Tip,PL,ED,DR\nMissing,1,2,3\n")
    with pytest.raises(full_tree.BuildFullTreeError, match="not matched"):
        full_tree.build_tip_metrics(metrics, result, checksum, nodes)


def test_duplicate_metric_tip_fails(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2);",
    )
    metrics = write_metrics(
        tmp_path,
        "Tip,PL,ED,DR\nA,1,2,3\nA,4,5,6\n",
    )
    with pytest.raises(full_tree.BuildFullTreeError, match="duplicate tip-metrics"):
        full_tree.build_tip_metrics(metrics, result, checksum, nodes)


def test_ambiguous_terminal_label_fails(tmp_path):
    _, checksum = synthetic_source(tmp_path, "(A:1,A:2);")
    source = tmp_path / "source.nwk"
    result = parser.parse_newick_file(source)
    nodes = registry.build_node_registry(result, checksum, source.name)
    edges = registry.build_edge_registry(result, checksum, source.name, nodes)
    metrics = write_metrics(tmp_path, "Tip,PL,ED,DR\nA,1,2,3\n")
    with pytest.raises(full_tree.BuildFullTreeError, match="ambiguous duplicate"):
        full_tree.build_tip_metrics(metrics, result, checksum, nodes)


def test_root_token_not_an_edge(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2):0.00000;",
    )
    node_records = full_tree.build_node_records(result, checksum, nodes, edges)
    edge_records = full_tree.build_edge_records(result, checksum, nodes, edges)
    root = next(record for record in node_records if record["structural_source_path"] == "root")
    assert root["root_source_metadata"]["incoming_branch_raw"] == "0.00000"
    assert len(edge_records) == 2
    assert all(edge["child_persistent_id"] != root["persistent_id"] for edge in edge_records)


def test_validation_rejects_missing_reachability(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2);",
    )
    node_records = full_tree.build_node_records(result, checksum, nodes, edges)
    edge_records = full_tree.build_edge_records(result, checksum, nodes, edges)
    edge_records.pop()
    with pytest.raises(full_tree.BuildFullTreeError, match="no incoming edge|edge child"):
        full_tree.validate_normalized_artifacts(
            result,
            node_records,
            edge_records,
            [],
            require_pinned_counts=False,
        )


def test_repeated_builds_are_identical(tmp_path):
    source, checksum, result, nodes, edges, registry_dir = synthetic_registries(
        tmp_path,
        "(A:1,B:2);",
    )
    metrics = write_metrics(tmp_path, "Tip,PL,ED,DR\nA,1,2,3\nB,4,5,6\n")
    output_a = tmp_path / "output-a"
    output_b = tmp_path / "output-b"

    full_tree.build_full_tree(source, metrics, registry_dir, output_a, checksum)
    full_tree.build_full_tree(source, metrics, registry_dir, output_b, checksum)

    for filename in ("nodes.json", "edges.json", "tip-metrics.json"):
        assert (output_a / filename).read_bytes() == (output_b / filename).read_bytes()


def test_pinned_tt6_build(tmp_path):
    root = Path(__file__).resolve().parents[1]
    source = root / "data/time_tree_raw_data/TT6_Tetrapods.nwk"
    metrics = root / "data/time_tree_raw_data/TT6_Tetrapods_tip_metrics.csv"
    registry_dir = root / "data/full-tree/registry"
    output_dir = tmp_path / "full-tree"

    counts = full_tree.build_full_tree(
        source,
        metrics,
        registry_dir,
        output_dir,
        registry.TT6_TETRAPODS_SHA256,
    )
    assert counts["node_count"] == 49671
    assert counts["terminal_count"] == 24916
    assert counts["internal_count"] == 24755
    assert counts["edge_count"] == 49670
    assert counts["metric_count"] == 24916


def test_gymnosperms_build_is_separate_and_stable(tmp_path):
    root = Path(__file__).resolve().parents[1]
    source = root / "data/time_tree_raw_data/TT6_Gymnosperms.nwk"
    metrics = root / "data/time_tree_raw_data/TT6_Gymnosperms_tip_metrics.csv"
    checksum = registry.sha256_file(source)
    registry_dir = tmp_path / "gymnosperms-registry"

    nodes, edges = registry.initialize_registries(
        source,
        registry_dir,
        checksum,
        source_namespace="tt6-gymnosperms",
        expected_nodes=2004,
        expected_edges=2003,
    )

    output_a = tmp_path / "gymnosperms-a"
    output_b = tmp_path / "gymnosperms-b"
    counts_a = full_tree.build_full_tree(
        source,
        metrics,
        registry_dir,
        output_a,
        checksum,
        source_namespace="tt6-gymnosperms",
        hypothesis_id="pe:phylogeny-hypothesis:11111111-1111-4111-8111-111111111111",
        expected_node_count=2004,
        expected_edge_count=2003,
        expected_terminal_count=1003,
        expected_internal_count=1001,
        expected_metric_count=1003,
    )
    counts_b = full_tree.build_full_tree(
        source,
        metrics,
        registry_dir,
        output_b,
        checksum,
        source_namespace="tt6-gymnosperms",
        hypothesis_id="pe:phylogeny-hypothesis:11111111-1111-4111-8111-111111111111",
        expected_node_count=2004,
        expected_edge_count=2003,
        expected_terminal_count=1003,
        expected_internal_count=1001,
        expected_metric_count=1003,
    )

    assert counts_a == counts_b
    assert counts_a["node_count"] == 2004
    assert counts_a["terminal_count"] == 1003
    assert counts_a["internal_count"] == 1001
    assert counts_a["edge_count"] == 2003
    assert counts_a["metric_count"] == 1003
    for filename in ("nodes.json", "edges.json", "tip-metrics.json"):
        assert (output_a / filename).read_bytes() == (output_b / filename).read_bytes()

    tetrapod_root = Path(__file__).resolve().parents[1]
    tetrapod_checksum = registry.sha256_file(
        tetrapod_root / "data/time_tree_raw_data/TT6_Tetrapods.nwk"
    )
    assert checksum != tetrapod_checksum
    node_ids = {entry["persistent_id"] for entry in nodes["entries"]}
    tetrapod_nodes = json.loads(
        (tetrapod_root / "data/full-tree/registry/nodes.json").read_text(
            encoding="utf-8"
        )
    )
    tetrapod_ids = {
        entry["persistent_id"] for entry in tetrapod_nodes["entries"]
    }
    assert node_ids.isdisjoint(tetrapod_ids)

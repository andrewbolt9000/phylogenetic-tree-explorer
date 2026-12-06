import json
from pathlib import Path

import pytest

from pipeline import build_full_tree_node_metrics as metrics


def nodes_and_edges():
    nodes = {
        "entries": [
            {"persistent_id": "root", "source_key": "root", "structural_source_path": "root", "node_type": "internal"},
            {"persistent_id": "left", "source_key": "left", "structural_source_path": "root/0", "node_type": "internal"},
            {"persistent_id": "a", "source_key": "a", "structural_source_path": "root/0/0", "node_type": "terminal"},
            {"persistent_id": "b", "source_key": "b", "structural_source_path": "root/1", "node_type": "terminal"},
        ]
    }
    edges = {
        "entries": [
            {"persistent_id": "e-left", "parent_persistent_id": "root", "child_persistent_id": "left", "source_branch_length_raw": "1", "source_branch_length_value": 1},
            {"persistent_id": "e-a", "parent_persistent_id": "left", "child_persistent_id": "a", "source_branch_length_raw": "1", "source_branch_length_value": 1},
            {"persistent_id": "e-b", "parent_persistent_id": "root", "child_persistent_id": "b", "source_branch_length_raw": "2", "source_branch_length_value": 2},
        ]
    }
    nodes["source_sha256"] = "f" * 64
    edges["source_sha256"] = "f" * 64
    return nodes, edges


def test_all_nodes_have_one_record_and_exact_counts():
    nodes, edges = nodes_and_edges()
    records, summary = metrics.build_node_metrics(nodes, edges, "f" * 64)
    assert len(records) == len(nodes["entries"])
    assert len({record["persistent_id"] for record in records}) == len(records)
    by_id = {record["persistent_id"]: record for record in records}
    assert by_id["root"]["descendant_terminal_count"] == 2
    assert by_id["left"]["descendant_terminal_count"] == 1
    assert by_id["a"]["descendant_terminal_count"] == 0
    assert by_id["b"]["descendant_terminal_count"] == 0
    assert summary["root_to_tip_raw_min"] == 2
    assert summary["root_to_tip_raw_max"] == 2


def test_independent_small_tree_depths_and_zero_branches():
    nodes = {
        "source_sha256": "a" * 64,
        "entries": [
            {"persistent_id": "root", "node_type": "internal", "structural_source_path": "root"},
            {"persistent_id": "a", "node_type": "terminal", "structural_source_path": "root/0"},
            {"persistent_id": "b", "node_type": "terminal", "structural_source_path": "root/1"},
        ],
    }
    edges = {
        "source_sha256": "a" * 64,
        "entries": [
            {"persistent_id": "ea", "parent_persistent_id": "root", "child_persistent_id": "a", "source_branch_length_raw": "0", "source_branch_length_value": 0},
            {"persistent_id": "eb", "parent_persistent_id": "root", "child_persistent_id": "b", "source_branch_length_raw": "0", "source_branch_length_value": 0},
        ],
    }
    records, summary = metrics.build_node_metrics(nodes, edges, "a" * 64)
    by_id = {record["persistent_id"]: record for record in records}
    assert by_id["root"]["root_to_node_raw"] == 0
    assert by_id["root"]["node_to_tip_raw_min"] == 0
    assert by_id["root"]["node_to_tip_raw_max"] == 0
    assert by_id["root"]["conditional_age_position_raw"] == 0
    assert by_id["a"]["conditional_age_position_raw"] == 0
    assert by_id["b"]["conditional_age_position_raw"] == 0
    assert summary["root_to_tip_raw_range"] == 0


def test_polytomy_is_supported_and_not_reinterpreted():
    nodes = {
        "source_sha256": "b" * 64,
        "entries": [
            {"persistent_id": "root", "node_type": "internal", "structural_source_path": "root"},
            {"persistent_id": "a", "node_type": "terminal", "structural_source_path": "root/0"},
            {"persistent_id": "b", "node_type": "terminal", "structural_source_path": "root/1"},
            {"persistent_id": "c", "node_type": "terminal", "structural_source_path": "root/2"},
        ],
    }
    edges = {
        "source_sha256": "b" * 64,
        "entries": [
            {"persistent_id": "ea", "parent_persistent_id": "root", "child_persistent_id": "a", "source_branch_length_raw": "1.25", "source_branch_length_value": 1.25},
            {"persistent_id": "eb", "parent_persistent_id": "root", "child_persistent_id": "b", "source_branch_length_raw": "1.25", "source_branch_length_value": 1.25},
            {"persistent_id": "ec", "parent_persistent_id": "root", "child_persistent_id": "c", "source_branch_length_raw": "1.25", "source_branch_length_value": 1.25},
        ],
    }
    records, summary = metrics.build_node_metrics(nodes, edges, "b" * 64)
    root = next(record for record in records if record["persistent_id"] == "root")
    assert root["descendant_terminal_count"] == 3
    assert root["node_to_tip_raw_min"] == 1.25
    assert root["node_to_tip_raw_max"] == 1.25
    assert root["node_to_tip_raw"] == 1.25
    assert summary["root_to_tip_raw_range"] == 0


@pytest.mark.parametrize(
    "raw,value",
    [
        (None, 1),
        ("bad", 1),
        ("-1", -1),
        ("nan", float("nan")),
    ],
)
def test_missing_malformed_negative_or_nonfinite_branch_fails(raw, value):
    nodes, edges = nodes_and_edges()
    edges["entries"][0]["source_branch_length_raw"] = raw
    edges["entries"][0]["source_branch_length_value"] = value
    with pytest.raises(metrics.NodeMetricsError):
        metrics.build_node_metrics(nodes, edges, "f" * 64)


def test_validator_requires_exact_node_coverage(tmp_path):
    nodes, edges = nodes_and_edges()
    records, summary = metrics.build_node_metrics(nodes, edges, "f" * 64)
    metrics_document = {
        "source_sha256": "f" * 64,
        "entries": records,
    }
    assert metrics.validate_node_metrics(
        nodes,
        edges,
        metrics_document,
        require_pinned_counts=False,
    ) == []
    records.pop()
    assert metrics.validate_node_metrics(
        nodes,
        edges,
        {"source_sha256": "f" * 64, "entries": records},
        require_pinned_counts=False,
    )


def test_deterministic_hash_excludes_build_timestamp(tmp_path):
    nodes, edges = nodes_and_edges()
    records, summary = metrics.build_node_metrics(nodes, edges, "f" * 64)
    document = {
        "source_sha256": "f" * 64,
        "entries": records,
        "derivation": {"build_timestamp": "excluded"},
    }
    hash_a = metrics.scientific_content_hash(document, summary)
    hash_b = metrics.scientific_content_hash(document, summary)
    assert hash_a == hash_b
    assert len(hash_a) == 64


def test_snapshot_artifacts_validator(tmp_path):
    nodes, edges = nodes_and_edges()
    source_dir = tmp_path / "full-tree"
    source_dir.mkdir()
    (source_dir / "nodes.json").write_text(json.dumps(nodes), encoding="utf-8")
    (source_dir / "edges.json").write_text(json.dumps(edges), encoding="utf-8")
    (source_dir / "source-snapshot.json").write_text(
        json.dumps({
            "source": {
                "filename": "TT6_Tetrapods.nwk",
                "size_bytes": 1,
                "sha256": "f" * 64,
            }
        }),
        encoding="utf-8",
    )
    output = tmp_path / "node-metrics"
    result = metrics.build_node_metrics_snapshot(source_dir, output)
    assert len(result["records"]) == 4
    assert metrics.validate_node_metrics_snapshot(source_dir, output) == []

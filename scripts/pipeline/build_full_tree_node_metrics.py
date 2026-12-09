#!/usr/bin/env python3
"""Build derived structural and raw-temporal metrics for the normalized TT6 full tree."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Iterable, Optional


PIPELINE_VERSION = "full-tree-node-metrics-v1"
SCHEMA_METRICS = "cladovision.full-tree-node-metrics.v1"
SCHEMA_MANIFEST = "cladovision.full-tree-node-metrics-manifest.v1"
EXPECTED_NODE_COUNT = 49671
EXPECTED_INTERNAL_COUNT = 24755
EXPECTED_TERMINAL_COUNT = 24916


class NodeMetricsError(ValueError):
    """Raised when full-tree metrics cannot be derived safely."""


def canonical_json(document: dict) -> str:
    return json.dumps(
        document,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        separators=(",", ":"),
    ) + "\n"


def canonical_json_bytes(document: dict) -> bytes:
    return canonical_json(document).encode("utf-8")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: str | Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def utc_timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _decimal_source(edge: dict) -> Decimal:
    raw = edge.get("source_branch_length_raw")
    value = edge.get("source_branch_length_value")
    if raw is None:
        raise NodeMetricsError(
            f"missing source branch length for edge {edge.get('persistent_id')}"
        )
    try:
        branch = Decimal(str(raw))
    except (InvalidOperation, ValueError) as error:
        raise NodeMetricsError(
            f"malformed source branch length on edge {edge.get('persistent_id')}: {raw!r}"
        ) from error
    if not branch.is_finite():
        raise NodeMetricsError(
            f"non-finite source branch length on edge {edge.get('persistent_id')}: {raw!r}"
        )
    if branch < 0:
        raise NodeMetricsError(
            f"negative source branch length on edge {edge.get('persistent_id')}: {raw!r}"
        )
    if value is not None:
        try:
            convenience = Decimal(str(value))
        except (InvalidOperation, ValueError) as error:
            raise NodeMetricsError(
                f"malformed branch convenience value on edge {edge.get('persistent_id')}: {value!r}"
            ) from error
        if not convenience.is_finite() or convenience != branch:
            raise NodeMetricsError(
                f"source branch value differs from raw value on edge {edge.get('persistent_id')}"
            )
    return branch


def _json_float(value: Decimal) -> float:
    result = float(value)
    if not math.isfinite(result):
        raise NodeMetricsError("derived metric exceeds finite JSON number range")
    return result


def build_node_metrics(
    nodes_document: dict,
    edges_document: dict,
    source_sha256: str,
) -> tuple[list[dict], dict]:
    nodes = nodes_document.get("entries")
    edges = edges_document.get("entries")
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise NodeMetricsError("nodes and edges must contain entry lists")
    if nodes_document.get("source_sha256") != source_sha256:
        raise NodeMetricsError("nodes document source checksum mismatch")
    if edges_document.get("source_sha256") != source_sha256:
        raise NodeMetricsError("edges document source checksum mismatch")

    node_by_id = {}
    roots = []
    for node in nodes:
        node_id = node.get("persistent_id")
        if not isinstance(node_id, str) or not node_id:
            raise NodeMetricsError("node is missing persistent_id")
        if node_id in node_by_id:
            raise NodeMetricsError(f"duplicate persistent node ID: {node_id}")
        node_by_id[node_id] = node
        if node.get("structural_source_path") == "root":
            roots.append(node)
    if len(roots) != 1:
        raise NodeMetricsError(f"expected exactly one root, got {len(roots)}")
    root_id = roots[0]["persistent_id"]

    parent_by_child = {}
    children_by_parent = {}
    branch_by_child = {}
    edge_count = 0
    for edge in edges:
        edge_count += 1
        parent_id = edge.get("parent_persistent_id")
        child_id = edge.get("child_persistent_id")
        if parent_id not in node_by_id or child_id not in node_by_id:
            raise NodeMetricsError("edge endpoint does not resolve to a normalized node")
        if child_id in parent_by_child:
            raise NodeMetricsError(f"node has duplicate incoming edge: {child_id}")
        branch = _decimal_source(edge)
        parent_by_child[child_id] = parent_id
        branch_by_child[child_id] = branch
        children_by_parent.setdefault(parent_id, []).append(child_id)

    if root_id in parent_by_child:
        raise NodeMetricsError("root has an incoming edge")

    # Post-order traversals calculate descendant terminal counts and node-to-tip ranges.
    terminal_count_by_node: dict[str, int] = {}
    node_to_tip_min: dict[str, Decimal] = {}
    node_to_tip_max: dict[str, Decimal] = {}
    terminal_ids = {
        node_id
        for node_id, node in node_by_id.items()
        if node.get("node_type") == "terminal"
    }

    def visit(node_id: str) -> None:
        node = node_by_id[node_id]
        node_type = node.get("node_type")
        if node_type not in ("terminal", "internal"):
            raise NodeMetricsError(f"unknown node type for {node_id}: {node_type!r}")

        children = children_by_parent.get(node_id, [])
        if node_type == "terminal":
            if children:
                raise NodeMetricsError(f"terminal node has outgoing edges: {node_id}")
            terminal_count_by_node[node_id] = 0
            node_to_tip_min[node_id] = Decimal("0")
            node_to_tip_max[node_id] = Decimal("0")
            return

        if not children:
            raise NodeMetricsError(f"internal node has no children: {node_id}")
        for child_id in children:
            visit(child_id)

        terminal_count_by_node[node_id] = sum(
            1
            if child_id in terminal_ids
            else terminal_count_by_node[child_id]
            for child_id in children
        )

        descendant_paths = []
        for child_id in children:
            child_branch = branch_by_child[child_id]
            if node_by_id[child_id]["node_type"] == "terminal":
                descendant_paths.append(child_branch)
            else:
                descendant_paths.extend(
                    [
                        child_branch + node_to_tip_min[child_id],
                        child_branch + node_to_tip_max[child_id],
                    ]
                )
        node_to_tip_min[node_id] = min(descendant_paths)
        node_to_tip_max[node_id] = max(descendant_paths)

    visit(root_id)

    if len(terminal_count_by_node) != len(node_by_id):
        raise NodeMetricsError("not all nodes were reachable from root")

    root_to_node: dict[str, Decimal] = {root_id: Decimal("0")}
    stack = [root_id]
    reachable = set()
    while stack:
        node_id = stack.pop()
        if node_id in reachable:
            raise NodeMetricsError(f"cycle or repeated traversal in rooted topology: {node_id}")
        reachable.add(node_id)
        for child_id in children_by_parent.get(node_id, []):
            if child_id in root_to_node:
                raise NodeMetricsError(f"node reached more than once: {child_id}")
            root_to_node[child_id] = root_to_node[node_id] + branch_by_child[child_id]
            stack.append(child_id)
    if len(reachable) != len(node_by_id):
        raise NodeMetricsError("not all normalized nodes are reachable from root")

    terminal_depths = [
        root_to_node[node_id]
        for node_id, node in node_by_id.items()
        if node.get("node_type") == "terminal"
    ]
    if not terminal_depths:
        raise NodeMetricsError("tree has no terminal nodes")
    root_to_tip_min = min(terminal_depths)
    root_to_tip_max = max(terminal_depths)

    # Build descendant-counts in a second post-order pass to avoid set recreation.
    terminal_ids = {
        node_id
        for node_id, node in node_by_id.items()
        if node.get("node_type") == "terminal"
    }
    postorder = []
    stack = [root_id]
    while stack:
        node_id = stack.pop()
        postorder.append(node_id)
        stack.extend(reversed(children_by_parent.get(node_id, [])))
    for node_id in reversed(postorder):
        if node_id in terminal_ids:
            terminal_count_by_node[node_id] = 0
        else:
            terminal_count_by_node[node_id] = sum(
                1
                if child_id in terminal_ids
                else terminal_count_by_node[child_id]
                for child_id in children_by_parent.get(node_id, [])
            )

    records = []
    for node in sorted(nodes, key=lambda item: item["persistent_id"]):
        node_id = node["persistent_id"]
        node_type = node["node_type"]
        record = {
            "persistent_id": node_id,
            "source_key": node.get("source_key"),
            "structural_source_path": node.get("structural_source_path"),
            "node_type": node_type,
            "descendant_terminal_count": terminal_count_by_node[node_id],
            "root_to_node_raw": _json_float(root_to_node[node_id]),
            "node_to_tip_raw_min": _json_float(
                Decimal("0")
                if node_type == "terminal"
                else node_to_tip_min[node_id]
            ),
            "node_to_tip_raw_max": _json_float(
                Decimal("0")
                if node_type == "terminal"
                else node_to_tip_max[node_id]
            ),
        }
        if node_type == "internal":
            node_to_tip_raw = node_to_tip_min[node_id]
            if node_to_tip_raw != node_to_tip_max[node_id]:
                ultrametric = False
            else:
                ultrametric = True
            record["node_to_tip_raw"] = (
                _json_float(node_to_tip_raw)
                if ultrametric
                else None
            )
            record["ultrametric_local_status"] = (
                "ultrametric"
                if ultrametric
                else "not_ultrametric"
            )
            record["conditional_age_position_raw"] = _json_float(
                root_to_tip_max - root_to_node[node_id]
            )
            record["conditional_age_status"] = "derived_under_unverified_assumptions"
        else:
            record["node_to_tip_raw"] = 0.0
            record["ultrametric_local_status"] = "terminal"
            record["conditional_age_position_raw"] = _json_float(
                root_to_tip_max - root_to_node[node_id]
            )
            record["conditional_age_status"] = "derived_under_unverified_assumptions"
        records.append(record)

    summary = {
        "node_count": len(records),
        "terminal_count": len(terminal_ids),
        "internal_count": len(records) - len(terminal_ids),
        "root_to_tip_raw_min": _json_float(root_to_tip_min),
        "root_to_tip_raw_max": _json_float(root_to_tip_max),
        "root_to_tip_raw_range": _json_float(root_to_tip_max - root_to_tip_min),
        "ultrametric_within_tolerance": (
            root_to_tip_max - root_to_tip_min
            <= Decimal("0.000001")
        ),
        "raw_branch_length_scale": "source values retained; units unverified",
        "conditional_age_assumptions": [
            "root-to-tip scale represents elapsed time",
            "tips are contemporaneous at zero-age",
            "root-to-tip maximum is used for conditional age position",
        ],
        "source_sha256": source_sha256,
        "derivation_method": PIPELINE_VERSION,
    }
    return records, summary


def validate_node_metrics(
    nodes_document: dict,
    edges_document: dict,
    metrics_document: dict,
    require_pinned_counts: bool = True,
    expected_node_count: int | None = None,
    expected_internal_count: int | None = None,
    expected_terminal_count: int | None = None,
) -> list[str]:
    errors = []
    source_sha256 = nodes_document.get("source_sha256")
    if not isinstance(source_sha256, str):
        return ["missing nodes source_sha256"]
    if edges_document.get("source_sha256") != source_sha256:
        errors.append("edges source_sha256 mismatch")
    if metrics_document.get("source_sha256") != source_sha256:
        errors.append("metrics source_sha256 mismatch")

    nodes = nodes_document.get("entries")
    edges = edges_document.get("entries")
    records = metrics_document.get("entries")
    if not isinstance(nodes, list):
        errors.append("nodes entries must be a list")
        nodes = []
    if not isinstance(edges, list):
        errors.append("edges entries must be a list")
        edges = []
    if not isinstance(records, list):
        errors.append("metrics entries must be a list")
        records = []

    node_ids = {
        node.get("persistent_id")
        for node in nodes
        if isinstance(node.get("persistent_id"), str)
    }
    if len(node_ids) != len(nodes):
        errors.append("normalized node IDs are duplicated or missing")
    record_ids = [
        record.get("persistent_id")
        for record in records
        if isinstance(record, dict)
    ]
    if len(record_ids) != len(set(record_ids)):
        errors.append("duplicate metrics persistent node IDs")
    if set(record_ids) != node_ids:
        missing = sorted(node_ids - set(record_ids))
        extra = sorted(set(record_ids) - node_ids)
        if missing:
            errors.append(f"metrics missing node IDs: {len(missing)}")
        if extra:
            errors.append(f"metrics contain extra node IDs: {len(extra)}")

    required_numeric_fields = (
        "root_to_node_raw",
        "node_to_tip_raw_min",
        "node_to_tip_raw_max",
    )
    for record in records:
        for field in required_numeric_fields:
            value = record.get(field)
            if not isinstance(value, (int, float)) or isinstance(value, bool):
                errors.append(
                    f"metrics record has malformed {field}: {record.get('persistent_id')}"
                )
                continue
            if not math.isfinite(float(value)) or float(value) < 0:
                errors.append(
                    f"metrics record has invalid {field}: {record.get('persistent_id')}"
                )
        descendant_count = record.get("descendant_terminal_count")
        if (
            not isinstance(descendant_count, int)
            or isinstance(descendant_count, bool)
            or descendant_count < 0
        ):
            errors.append(
                f"metrics record has malformed descendant_terminal_count: {record.get('persistent_id')}"
            )

    if require_pinned_counts:
        if expected_node_count is None:
            expected_node_count = EXPECTED_NODE_COUNT
        if len(nodes) != expected_node_count:
            errors.append(
                f"expected {expected_node_count} normalized nodes, got {len(nodes)}"
            )
        internal_count = sum(
            node.get("node_type") == "internal"
            for node in nodes
        )
        terminal_count = sum(
            node.get("node_type") == "terminal"
            for node in nodes
        )
        if expected_internal_count is None:
            expected_internal_count = EXPECTED_INTERNAL_COUNT
        if internal_count != expected_internal_count:
            errors.append(
                f"expected {expected_internal_count} internal nodes, got {internal_count}"
            )
        if expected_terminal_count is None:
            expected_terminal_count = EXPECTED_TERMINAL_COUNT
        if terminal_count != expected_terminal_count:
            errors.append(
                f"expected {expected_terminal_count} terminal nodes, got {terminal_count}"
            )
        if len(records) != expected_node_count:
            errors.append(
                f"expected {expected_node_count} metrics records, got {len(records)}"
            )
    return errors


def scientific_content_hash(metrics_document: dict, summary: dict) -> str:
    scientific = {
        "source_sha256": metrics_document["source_sha256"],
        "summary": summary,
        "entries": sorted(
            metrics_document["entries"],
            key=lambda record: str(record.get("persistent_id", "")),
        ),
    }
    return sha256_bytes(canonical_json_bytes(scientific))


def write_json_atomic(path: Path, document: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with temporary.open("w", encoding="utf-8", newline="\n") as output:
            output.write(canonical_json(document))
            output.flush()
            os.fsync(output.fileno())
    except Exception:
        temporary.unlink(missing_ok=True)
        raise
    os.replace(temporary, path)


def atomic_publish(output_dir: Path, documents: dict[str, dict]) -> None:
    output_dir = output_dir.resolve()
    output_dir.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(
        tempfile.mkdtemp(prefix=f".{output_dir.name}.staging-", dir=output_dir.parent)
    )
    backup = None
    try:
        for filename, document in documents.items():
            write_json_atomic(staging / filename, document)
        if output_dir.exists():
            backup = Path(
                tempfile.mkdtemp(prefix=f".{output_dir.name}.backup-", dir=output_dir.parent)
            )
            shutil.rmtree(backup)
            os.rename(output_dir, backup)
        try:
            os.rename(staging, output_dir)
        except Exception:
            if backup is not None and backup.exists():
                os.rename(backup, output_dir)
                backup = None
            raise
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        if backup is not None and backup.exists():
            shutil.rmtree(backup, ignore_errors=True)


def build_node_metrics_snapshot(
    full_tree_dir: str | Path,
    output_dir: str | Path,
    expected_node_count: int | None = None,
    expected_internal_count: int | None = None,
    expected_terminal_count: int | None = None,
) -> dict:
    full_tree_dir = Path(full_tree_dir)
    output_dir = Path(output_dir)
    nodes_path = full_tree_dir / "nodes.json"
    edges_path = full_tree_dir / "edges.json"
    source_snapshot_path = full_tree_dir / "source-snapshot.json"
    for path in (nodes_path, edges_path, source_snapshot_path):
        if not path.is_file():
            raise NodeMetricsError(f"missing normalized full-tree artifact: {path}")

    nodes_document = json.loads(nodes_path.read_text(encoding="utf-8"))
    edges_document = json.loads(edges_path.read_text(encoding="utf-8"))
    source_snapshot = json.loads(source_snapshot_path.read_text(encoding="utf-8"))
    source_sha256 = source_snapshot.get("source", {}).get("sha256")
    if not isinstance(source_sha256, str):
        raise NodeMetricsError("source-snapshot missing source SHA-256")

    records, summary = build_node_metrics(
        nodes_document,
        edges_document,
        source_sha256,
    )
    require_pinned = (
        (
            len(records) == EXPECTED_NODE_COUNT
            and source_sha256 == "91e0ac26eed51f738af365f40f18b05d5433115d250999a0f449dc45f74b4743"
        )
        or any(
            count is not None
            for count in (
                expected_node_count,
                expected_internal_count,
                expected_terminal_count,
            )
        )
    )
    validation_errors = validate_node_metrics(
        nodes_document,
        edges_document,
        {
            "source_sha256": source_sha256,
            "entries": records,
        },
        require_pinned_counts=require_pinned,
        expected_node_count=expected_node_count,
        expected_internal_count=expected_internal_count,
        expected_terminal_count=expected_terminal_count,
    )
    if validation_errors:
        raise NodeMetricsError("; ".join(validation_errors))

    metrics_document = {
        "schema": SCHEMA_METRICS,
        "source_sha256": source_sha256,
        "derivation": {
            "method": PIPELINE_VERSION,
            "raw_branch_length_scale": "source values; units unverified",
            "conditional_age_position_formula": (
                "root_to_tip_raw_max - root_to_node_raw"
            ),
            "conditional_age_status": "derived_under_unverified_assumptions",
            "conditional_age_assumptions": summary["conditional_age_assumptions"],
            "not_adjusted_age": True,
            "not_geological_age": True,
        },
        "entries": records,
    }
    scientific_hash = scientific_content_hash(metrics_document, summary)

    manifest = {
        "schema": SCHEMA_MANIFEST,
        "pipeline_version": PIPELINE_VERSION,
        "source_sha256": source_sha256,
        "source_snapshot": {
            "filename": source_snapshot["source"].get("filename"),
            "size_bytes": source_snapshot["source"].get("size_bytes"),
            "sha256": source_snapshot["source"].get("sha256"),
        },
        "normalized_inputs": {
            "nodes_sha256": sha256_file(nodes_path),
            "edges_sha256": sha256_file(edges_path),
        },
        "summary": summary,
        "derivation": metrics_document["derivation"],
        "scientific_content_hash": scientific_hash,
        "build_timestamp": utc_timestamp(),
        "operational_metadata_excluded": [
            "build_timestamp",
        ],
    }

    documents = {
        "node-metrics.json": metrics_document,
        "node-metrics-manifest.json": manifest,
    }
    artifact_manifest = {}
    for filename, document in {
        "node-metrics.json": metrics_document,
    }.items():
        data = canonical_json_bytes(document)
        artifact_manifest[filename] = {
            "size_bytes": len(data),
            "sha256": sha256_bytes(data),
        }
    manifest["artifacts"] = artifact_manifest
    documents["node-metrics-manifest.json"] = manifest

    atomic_publish(output_dir, documents)
    return {
        "records": records,
        "summary": summary,
        "scientific_content_hash": scientific_hash,
    }


def validate_node_metrics_snapshot(
    full_tree_dir: str | Path,
    output_dir: str | Path,
) -> list[str]:
    full_tree_dir = Path(full_tree_dir)
    output_dir = Path(output_dir)
    required = [
        "node-metrics.json",
        "node-metrics-manifest.json",
    ]
    errors = []
    for filename in required:
        if not (output_dir / filename).is_file():
            errors.append(f"missing metrics artifact: {filename}")
    if errors:
        return errors
    try:
        nodes_document = json.loads(
            (full_tree_dir / "nodes.json").read_text(encoding="utf-8")
        )
        edges_document = json.loads(
            (full_tree_dir / "edges.json").read_text(encoding="utf-8")
        )
        source_snapshot = json.loads(
            (full_tree_dir / "source-snapshot.json").read_text(encoding="utf-8")
        )
        metrics_document = json.loads(
            (output_dir / "node-metrics.json").read_text(encoding="utf-8")
        )
        manifest = json.loads(
            (output_dir / "node-metrics-manifest.json").read_text(encoding="utf-8")
        )
    except (json.JSONDecodeError, OSError) as error:
        return [f"invalid node metrics artifact JSON: {error}"]

    errors.extend(
        validate_node_metrics(
            nodes_document,
            edges_document,
            metrics_document,
            require_pinned_counts=(
                source_snapshot["source"]["sha256"]
                == "91e0ac26eed51f738af365f40f18b05d5433115d250999a0f449dc45f74b4743"
            ),
        )
    )
    source_sha256 = source_snapshot["source"]["sha256"]
    summary = manifest.get("summary")
    if not isinstance(summary, dict):
        errors.append("metrics manifest summary missing")
    else:
        recomputed = scientific_content_hash(metrics_document, summary)
        if manifest.get("scientific_content_hash") != recomputed:
            errors.append("scientific-content hash mismatch")
        if (
            not isinstance(manifest.get("scientific_content_hash"), str)
            or len(manifest["scientific_content_hash"]) != 64
            or any(
                char not in "0123456789abcdef"
                for char in manifest["scientific_content_hash"]
            )
        ):
            errors.append("invalid scientific-content hash")

    artifacts = manifest.get("artifacts")
    if not isinstance(artifacts, dict):
        errors.append("metrics artifact manifest missing")
    else:
        for filename, expected in artifacts.items():
            path = output_dir / filename
            if not path.is_file():
                errors.append(f"missing artifact: {filename}")
                continue
            if path.stat().st_size != expected.get("size_bytes"):
                errors.append(f"artifact size mismatch: {filename}")
            if sha256_file(path) != expected.get("sha256"):
                errors.append(f"artifact checksum mismatch: {filename}")
    if manifest.get("source_sha256") != source_sha256:
        errors.append("manifest source checksum mismatch")
    return errors


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Build or validate derived TT6 full-tree node metrics."
    )
    parser.add_argument("--validate", action="store_true")
    parser.add_argument(
        "--full-tree",
        default="data/full-tree",
    )
    parser.add_argument(
        "--output",
        default="data/full-tree/node-metrics",
    )
    parser.add_argument("--expected-node-count", type=int, default=None)
    parser.add_argument("--expected-internal-count", type=int, default=None)
    parser.add_argument("--expected-terminal-count", type=int, default=None)
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    try:
        if args.validate:
            errors = validate_node_metrics_snapshot(args.full_tree, args.output)
            if errors:
                print("full-tree node metrics validation failed:", file=sys.stderr)
                for error in errors:
                    print(f"  - {error}", file=sys.stderr)
                return 1
            print("full-tree node metrics validation passed")
            return 0
        result = build_node_metrics_snapshot(
            args.full_tree,
            args.output,
            args.expected_node_count,
            args.expected_internal_count,
            args.expected_terminal_count,
        )
    except (NodeMetricsError, json.JSONDecodeError, OSError) as error:
        print(f"node metrics error: {error}", file=sys.stderr)
        return 1
    print(
        f"built full-tree node metrics: "
        f"{result['summary']['node_count']} nodes"
    )
    print(f"scientific_content_hash: {result['scientific_content_hash']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

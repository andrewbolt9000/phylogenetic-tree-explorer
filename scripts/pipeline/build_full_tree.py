#!/usr/bin/env python3
"""Build normalized full-tree nodes, edges, and tip metrics from retained TT6 source.

This module does not allocate identities, create hypotheses/datasets, or
research or interpret taxonomy or divergence dates.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Optional

try:
    from .tt6_lexical_parser import LexicalParseResult, parse_newick_file
    from .uuid_registry import (
        RegistryError,
        TT6_TETRAPODS_SHA256,
        edge_source_key,
        load_registries,
        node_source_key,
        sha256_file,
    )
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from tt6_lexical_parser import LexicalParseResult, parse_newick_file
    from uuid_registry import (
        RegistryError,
        TT6_TETRAPODS_SHA256,
        edge_source_key,
        load_registries,
        node_source_key,
        sha256_file,
    )


class BuildFullTreeError(ValueError):
    """Raised before publication when normalized full-tree validation fails."""


SCHEMA_NODES = "cladovision.full-tree-nodes.v1"
SCHEMA_EDGES = "cladovision.full-tree-edges.v1"
SCHEMA_TIP_METRICS = "cladovision.full-tree-tip-metrics.v1"


def canonical_json(document: dict) -> str:
    """Contract-defined local canonical JSON representation."""
    return json.dumps(
        document,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        separators=(",", ":"),
    ) + "\n"


def _canonical_json(document: dict) -> str:
    return canonical_json(document)


def _write_json(path: Path, document: dict) -> None:
    with path.open("w", encoding="utf-8", newline="\n") as output:
        output.write(_canonical_json(document))
        output.flush()
        os.fsync(output.fileno())


def build_node_records(
    parse_result: LexicalParseResult,
    tree_sha256: str,
    node_registry: dict,
    edge_registry: dict,
    source_namespace: str = "tt6",
) -> list[dict]:
    node_lookup = {
        entry["source_key"]: entry["persistent_id"]
        for entry in node_registry["entries"]
    }
    node_source_path_lookup = {
        entry["source_key"]: entry["structural_path"]
        for entry in node_registry["entries"]
    }
    edge_lookup = {
        (entry["parent_source_key"], entry["child_source_key"]): entry
        for entry in edge_registry["entries"]
    }

    incoming_edge_lookup = {}
    outgoing_edge_lookup = {}
    for edge_entry in edge_registry["entries"]:
        child_key = edge_entry["child_source_key"]
        if child_key in incoming_edge_lookup:
            raise BuildFullTreeError(
                f"duplicate incoming edge for node {child_key}"
            )
        incoming_edge_lookup[child_key] = edge_entry
        outgoing_edge_lookup.setdefault(edge_entry["parent_source_key"], []).append(
            edge_entry
        )

    records = []
    for structural_path, parsed_node in sorted(
        parse_result.nodes.items(),
        key=lambda item: item[0],
    ):
        source_key = node_source_key(
            tree_sha256, structural_path, source_namespace
        )
        if source_key not in node_lookup:
            raise BuildFullTreeError(f"node registry missing source key: {source_key}")
        incoming = None if not structural_path else incoming_edge_lookup.get(source_key)
        if structural_path and incoming is None:
            raise BuildFullTreeError(
                f"non-root node has no incoming edge: {source_key}"
            )
        if not structural_path and incoming is not None:
            raise BuildFullTreeError("root node unexpectedly has an incoming edge")

        outgoing = sorted(
            outgoing_edge_lookup.get(source_key, []),
            key=lambda entry: entry["child_order"],
        )
        if [entry["child_order"] for entry in outgoing] != list(range(len(outgoing))):
            raise BuildFullTreeError(
                f"outgoing child order is missing or non-contiguous: {source_key}"
            )

        record = {
            "persistent_id": node_lookup[source_key],
            "source_key": source_key,
            "source_label_raw": parsed_node.label_raw,
            "structural_source_path": parsed_node.path_text,
            "node_type": parsed_node.node_type,
            "parent_edge_id": None if incoming is None else incoming["persistent_id"],
            "outgoing_edge_ids": [
                entry["persistent_id"] for entry in outgoing
            ],
            "child_persistent_ids": [
                entry["child_persistent_id"] for entry in outgoing
            ],
            "provenance": {
                "sources": [
                    {
                        "provider": "TimeTree",
                        "sourceRecordId": parsed_node.path_text,
                        "providerRelease": "unverified",
                        "method": "lexical_newick_full_tree_node",
                        "notes": (
                            f"Exact TT6 source node: {source_key}"
                            if source_namespace == "tt6"
                            else f"Exact TimeTree source node: {source_key}"
                        ),
                    }
                ]
            },
        }
        if not structural_path:
            record["root_source_metadata"] = {
                "incoming_branch_raw": parsed_node.incoming_branch_raw,
                "incoming_branch_value": parsed_node.incoming_branch_value,
            }
        records.append(record)

    return records


def build_edge_records(
    parse_result: LexicalParseResult,
    tree_sha256: str,
    node_registry: dict,
    edge_registry: dict,
    source_namespace: str = "tt6",
) -> list[dict]:
    node_lookup = {
        entry["source_key"]: entry["persistent_id"]
        for entry in node_registry["entries"]
    }
    node_source_path_lookup = {
        entry["source_key"]: entry["structural_path"]
        for entry in node_registry["entries"]
    }
    edge_lookup = {
        entry["source_key"]: entry
        for entry in edge_registry["entries"]
    }

    records = []
    seen_source_keys = set()
    endpoint_pairs = set()
    for parsed_edge in parse_result.edges:
        parent_key = node_source_key(
            tree_sha256, parsed_edge.parent_path, source_namespace
        )
        child_key = node_source_key(
            tree_sha256, parsed_edge.child_path, source_namespace
        )
        source_key = edge_source_key(
            tree_sha256, parent_key, child_key, source_namespace
        )
        if source_key in seen_source_keys:
            raise BuildFullTreeError(f"duplicate parsed edge: {source_key}")
        seen_source_keys.add(source_key)

        endpoint = (parent_key, child_key)
        if endpoint in endpoint_pairs:
            raise BuildFullTreeError(
                f"duplicate edge endpoints: {parent_key} -> {child_key}"
            )
        endpoint_pairs.add(endpoint)

        registry_edge = edge_lookup.get(source_key)
        if registry_edge is None:
            raise BuildFullTreeError(
                f"edge registry missing source key: {source_key}"
            )
        if registry_edge["parent_persistent_id"] != node_lookup[parent_key]:
            raise BuildFullTreeError(
                f"edge parent ID mismatch: {source_key}"
            )
        if registry_edge["child_persistent_id"] != node_lookup[child_key]:
            raise BuildFullTreeError(
                f"edge child ID mismatch: {source_key}"
            )
        if registry_edge["child_order"] != parsed_edge.child_order:
            raise BuildFullTreeError(
                f"edge child order mismatch: {source_key}"
            )

        record = {
            "persistent_id": registry_edge["persistent_id"],
            "source_key": source_key,
            "parent_persistent_id": registry_edge["parent_persistent_id"],
            "child_persistent_id": registry_edge["child_persistent_id"],
            "child_order": parsed_edge.child_order,
            "source_branch_length_raw": parsed_edge.branch_raw,
            "source_branch_length_value": parsed_edge.branch_value,
            "provenance": {
                "sources": [
                    {
                        "provider": "TimeTree",
                        "sourceRecordId": (
                            f"{node_source_path_lookup[parent_key]}->"
                            f"{node_source_path_lookup[child_key]}"
                        ),
                        "providerRelease": "unverified",
                        "method": "lexical_newick_full_tree_edge",
                        "notes": (
                            f"Exact TT6 source edge: {source_key}"
                            if source_namespace == "tt6"
                            else f"Exact TimeTree source edge: {source_key}"
                        ),
                    }
                ]
            },
        }
        records.append(record)

    return records


def _source_key_path(source_key: str) -> str:
    marker = ":edge:"
    if marker in source_key:
        raise BuildFullTreeError(
            f"cannot derive a node path from edge source key: {source_key}"
        )
    prefix_end = source_key.find(":", len("tt6:"))
    if prefix_end == -1:
        raise BuildFullTreeError(f"malformed source key: {source_key}")
    remainder = source_key[prefix_end + 1:]
    if remainder == "root" or remainder.startswith("root/"):
        return remainder
    raise BuildFullTreeError(f"malformed node source key: {source_key}")


def build_tip_metrics(
    csv_path: str | Path,
    parse_result: LexicalParseResult,
    tree_sha256: str,
    node_registry: dict,
    source_name: str = "TT6_Tetrapods_tip_metrics.csv",
    source_namespace: str = "tt6",
) -> list[dict]:
    csv_path = Path(csv_path)
    terminal_by_label = {}
    for parsed_node in parse_result.nodes.values():
        if parsed_node.node_type != "terminal":
            continue
        if parsed_node.label is None:
            raise BuildFullTreeError(
                f"terminal has no source label: {parsed_node.path_text}"
            )
        if parsed_node.label in terminal_by_label:
            raise BuildFullTreeError(
                f"ambiguous duplicate source terminal label: {parsed_node.label!r}"
            )
        source_key = node_source_key(
            tree_sha256, parsed_node.path, source_namespace
        )
        terminal_by_label[parsed_node.label] = source_key

    node_lookup = {
        entry["source_key"]: entry["persistent_id"]
        for entry in node_registry["entries"]
    }

    records = []
    seen_tips = set()
    with csv_path.open("r", encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if reader.fieldnames is None:
            raise BuildFullTreeError("tip-metrics CSV has no header")
        required = ["Tip", "PL", "ED", "DR"]
        if reader.fieldnames != required:
            raise BuildFullTreeError(
                f"tip-metrics CSV fields differ: expected {required}, got {reader.fieldnames}"
            )

        for row_number, row in enumerate(reader, start=2):
            tip = row["Tip"]
            if tip is None:
                raise BuildFullTreeError(
                    f"tip-metrics row {row_number} has no Tip field"
                )
            if tip in seen_tips:
                raise BuildFullTreeError(
                    f"duplicate tip-metrics row for exact Tip: {tip!r}"
                )
            seen_tips.add(tip)
            source_key = terminal_by_label.get(tip)
            if source_key is None:
                raise BuildFullTreeError(
                    f"tip-metrics Tip not matched to a source terminal: {tip!r}"
                )
            terminal_id = node_lookup.get(source_key)
            if terminal_id is None:
                raise BuildFullTreeError(
                    f"tip-metrics terminal missing from node registry: {tip!r}"
                )

            records.append(
                {
                    "terminal_persistent_id": terminal_id,
                    "source_key": source_key,
                    "Tip": row["Tip"],
                    "PL": row["PL"],
                    "ED": row["ED"],
                    "DR": row["DR"],
                    "provenance": {
                        "sources": [
                            {
                                "provider": "TimeTree",
                                "sourceRecordId": tip,
                                "providerRelease": "unverified",
                                "method": "exact_terminal_source_label_match",
                                "notes": f"Retained directly from {source_name}; no normalization.",
                            }
                        ]
                    },
                }
            )

    if len(records) != len(terminal_by_label) and len(records) != 24916:
        raise BuildFullTreeError(
            f"unexpected tip-metrics coverage: got {len(records)} records"
        )
    if len(records) == 24916 and len(terminal_by_label) != 24916:
        raise BuildFullTreeError(
            "tip-metrics coverage or terminal label coverage is inconsistent"
        )
    return records


def validate_normalized_artifacts(
    parse_result: LexicalParseResult,
    nodes: list[dict],
    edges: list[dict],
    metrics: list[dict],
    require_pinned_counts: bool = True,
    expected_node_count: Optional[int] = None,
    expected_edge_count: Optional[int] = None,
    expected_terminal_count: Optional[int] = None,
    expected_internal_count: Optional[int] = None,
    expected_metric_count: Optional[int] = None,
) -> dict:
    node_ids = [record["persistent_id"] for record in nodes]
    edge_ids = [record["persistent_id"] for record in edges]
    if len(node_ids) != len(set(node_ids)):
        raise BuildFullTreeError("duplicate persistent node IDs")
    if len(edge_ids) != len(set(edge_ids)):
        raise BuildFullTreeError("duplicate persistent edge IDs")

    if require_pinned_counts:
        if expected_node_count is None:
            expected_node_count = 49671
        if expected_edge_count is None:
            expected_edge_count = 49670
        if expected_metric_count is None:
            expected_metric_count = 24916
        if len(nodes) != expected_node_count:
            raise BuildFullTreeError(
                f"expected {expected_node_count} nodes, got {len(nodes)}"
            )
        if len(edges) != expected_edge_count:
            raise BuildFullTreeError(
                f"expected {expected_edge_count} edges, got {len(edges)}"
            )
        if len(metrics) != expected_metric_count:
            raise BuildFullTreeError(
                f"expected {expected_metric_count} metrics, got {len(metrics)}"
            )

    terminal_count = sum(record["node_type"] == "terminal" for record in nodes)
    internal_count = sum(record["node_type"] == "internal" for record in nodes)
    if require_pinned_counts:
        if expected_terminal_count is None:
            expected_terminal_count = 24916
        if terminal_count != expected_terminal_count:
            raise BuildFullTreeError(
                f"expected {expected_terminal_count} terminal nodes, got {terminal_count}"
            )
        if expected_internal_count is None:
            expected_internal_count = 24755
        if internal_count != expected_internal_count:
            raise BuildFullTreeError(
                f"expected {expected_internal_count} internal nodes, got {internal_count}"
            )

    roots = [record for record in nodes if record["structural_source_path"] == "root"]
    if len(roots) != 1:
        raise BuildFullTreeError(f"expected exactly one root, got {len(roots)}")
    if roots[0]["parent_edge_id"] is not None:
        raise BuildFullTreeError("root must not have an incoming edge")
    if "root_source_metadata" not in roots[0]:
        raise BuildFullTreeError("root source metadata is missing")

    node_by_id = {record["persistent_id"]: record for record in nodes}
    incoming = {}
    outgoing = {}
    for edge in edges:
        parent_id = edge["parent_persistent_id"]
        child_id = edge["child_persistent_id"]
        if parent_id not in node_by_id or child_id not in node_by_id:
            raise BuildFullTreeError("edge endpoint does not resolve to a node")
        if child_id in incoming:
            raise BuildFullTreeError(
                f"node {child_id} has duplicate incoming edges"
            )
        incoming[child_id] = edge["persistent_id"]
        if parent_id not in outgoing:
            outgoing[parent_id] = []
        outgoing[parent_id].append(edge)

    root_id = roots[0]["persistent_id"]
    if root_id in incoming:
        raise BuildFullTreeError("root has an incoming edge")
    for node in nodes:
        node_id = node["persistent_id"]
        if node_id == root_id:
            continue
        if node_id not in incoming:
            raise BuildFullTreeError(
                f"non-root node has no incoming edge: {node_id}"
            )

    reachable = set()
    stack = [root_id]
    while stack:
        current = stack.pop()
        if current in reachable:
            continue
        reachable.add(current)
        for edge in sorted(outgoing.get(current, []), key=lambda item: item["child_order"]):
            stack.append(edge["child_persistent_id"])
    if len(reachable) != len(nodes):
        raise BuildFullTreeError(
            f"not all nodes reachable from root: {len(reachable)} of {len(nodes)}"
        )

    for node in nodes:
        outgoing_ids = node["outgoing_edge_ids"]
        actual = sorted(
            outgoing.get(node["persistent_id"], []),
            key=lambda item: item["child_order"],
        )
        if outgoing_ids != [edge["persistent_id"] for edge in actual]:
            raise BuildFullTreeError(
                f"node child edge order mismatch: {node['persistent_id']}"
            )
        if [edge["child_order"] for edge in actual] != list(range(len(actual))):
            raise BuildFullTreeError(
                f"edge child order is not contiguous: {node['persistent_id']}"
            )

    terminal_ids = {
        record["persistent_id"]
        for record in nodes
        if record["node_type"] == "terminal"
    }
    metric_terminal_ids = [
        record["terminal_persistent_id"] for record in metrics
    ]
    if len(metric_terminal_ids) != len(set(metric_terminal_ids)):
        raise BuildFullTreeError("duplicate metric terminal IDs")
    if set(metric_terminal_ids) - terminal_ids:
        raise BuildFullTreeError("metric attached to a non-terminal")
    if require_pinned_counts:
        if expected_metric_count is None:
            expected_metric_count = 24916
        if len(metric_terminal_ids) != expected_metric_count:
            raise BuildFullTreeError(
                f"expected {expected_metric_count} metric records, "
                f"got {len(metric_terminal_ids)}"
            )

    return {
        "node_count": len(nodes),
        "edge_count": len(edges),
        "terminal_count": terminal_count,
        "internal_count": internal_count,
        "metric_count": len(metrics),
        "root_persistent_id": root_id,
    }


def _atomic_publish(output_dir: Path, documents: dict[str, dict]) -> None:
    _atomic_publish_set(output_dir, documents)


COMPLETION_MARKER = ".publication-completion.json"


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _fsync_directory(path: Path) -> None:
    """Flush directory metadata where the local operating system permits it."""
    if not path.is_dir():
        return
    try:
        descriptor = os.open(path, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(descriptor)
    except OSError:
        pass
    finally:
        os.close(descriptor)


def _regular_files(directory: Path) -> dict[str, Path]:
    if not directory.is_dir():
        return {}
    files = {}
    for path in sorted(directory.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(directory).as_posix()
        if relative == COMPLETION_MARKER:
            continue
        files[relative] = path
    return files


def _verify_completed_directory(directory: Path) -> Optional[dict]:
    marker_path = directory / COMPLETION_MARKER
    if not marker_path.is_file():
        return None
    try:
        marker = json.loads(marker_path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError, OSError):
        return None
    if not isinstance(marker, dict):
        return None
    if marker.get("schema") != "cladovision.full-tree-publication-completion.v1":
        return None
    if marker.get("status") != "completed":
        return None

    files = marker.get("files")
    if not isinstance(files, dict):
        return None
    actual_files = _regular_files(directory)
    if set(files) != set(actual_files):
        return None

    for relative, expected in files.items():
        path = actual_files[relative]
        if not isinstance(expected, dict):
            return None
        try:
            size = path.stat().st_size
            digest = _sha256_file(path)
        except OSError:
            return None
        if expected.get("size_bytes") != size:
            return None
        if expected.get("sha256") != digest:
            return None

    build_manifest_path = directory / "build-manifest.json"
    if build_manifest_path.is_file():
        try:
            build_manifest = json.loads(build_manifest_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError, OSError):
            return None
        if marker.get("build_identity") != build_manifest.get("build_identity"):
            return None
        if marker.get("scientific_content_hash") != build_manifest.get("scientific_content_hash"):
            return None

    return marker


def _marker_timestamp(marker: dict) -> tuple[str, str]:
    return (
        str(marker.get("completed_at") or ""),
        str(marker.get("build_identity") or ""),
    )


def _completion_marker_sha256(directory: Path) -> Optional[str]:
    marker_path = directory / COMPLETION_MARKER
    if not marker_path.is_file():
        return None
    try:
        return _sha256_file(marker_path)
    except OSError:
        return None


def _recover_directory_swap(output_dir: Path) -> None:
    """Recover a directory swap only from independently verified completion states."""
    output_dir = output_dir.resolve()
    backup_candidates = sorted(
        output_dir.parent.glob(f".{output_dir.name}.backup-*"),
        key=lambda path: path.name,
    )
    staging_candidates = sorted(
        output_dir.parent.glob(f".{output_dir.name}.staging-*"),
        key=lambda path: path.name,
    )

    if output_dir.exists():
        marker_path = output_dir / COMPLETION_MARKER
        if marker_path.is_file() and _verify_completed_directory(output_dir) is None:
            raise BuildFullTreeError(
                "authoritative output has a corrupt or incomplete completion marker"
            )
        for backup in backup_candidates:
            shutil.rmtree(backup, ignore_errors=True)
        for staging in staging_candidates:
            shutil.rmtree(staging, ignore_errors=True)
        _fsync_directory(output_dir.parent)
        return

    valid_staging = []
    for staging in staging_candidates:
        marker = _verify_completed_directory(staging)
        if marker is not None:
            valid_staging.append((staging, marker))

    valid_backups = []
    for backup in backup_candidates:
        marker = _verify_completed_directory(backup)
        if marker is not None:
            valid_backups.append((backup, marker))

    selected = None
    selected_marker = None
    if valid_staging:
        valid_staging.sort(
            key=lambda item: _marker_timestamp(item[1]),
            reverse=True,
        )
        if valid_backups:
            valid_backups.sort(
                key=lambda item: _marker_timestamp(item[1]),
                reverse=True,
            )
            backup, backup_marker = valid_backups[0]
            backup_marker_sha = _completion_marker_sha256(backup)
            for staging, staging_marker in valid_staging:
                if (
                    staging_marker.get("predecessor_completion_sha256")
                    == backup_marker_sha
                ):
                    selected = staging
                    selected_marker = staging_marker
                    break
            if selected is None:
                selected = backup
                selected_marker = backup_marker
        else:
            selected, selected_marker = valid_staging[0]

    if selected is None and valid_backups:
        valid_backups.sort(
            key=lambda item: _marker_timestamp(item[1]),
            reverse=True,
        )
        selected, selected_marker = valid_backups[0]

    if selected is not None:
        os.rename(selected, output_dir)
        _fsync_directory(output_dir)
        _fsync_directory(output_dir.parent)

    for stale in staging_candidates:
        if stale.exists() and stale != selected:
            shutil.rmtree(stale, ignore_errors=True)
    for stale in backup_candidates:
        if stale.exists() and stale != selected:
            shutil.rmtree(stale, ignore_errors=True)
    _fsync_directory(output_dir.parent)
def _atomic_publish_set(output_dir: Path, documents: dict[str, dict]) -> None:
    """Publish a complete output directory as one staged directory swap."""
    output_dir = output_dir.resolve()
    output_dir.parent.mkdir(parents=True, exist_ok=True)

    _recover_directory_swap(output_dir)

    staging = Path(
        tempfile.mkdtemp(prefix=f".{output_dir.name}.staging-", dir=output_dir.parent)
    )
    backup = Path(
        tempfile.mkdtemp(prefix=f".{output_dir.name}.backup-", dir=output_dir.parent)
    )
    shutil.rmtree(backup)
    published = False

    try:
        if output_dir.exists():
            shutil.copytree(output_dir, staging, dirs_exist_ok=True)
        for filename, document in documents.items():
            destination = staging / filename
            destination.parent.mkdir(parents=True, exist_ok=True)
            _write_json(destination, document)

        regular_files = _regular_files(staging)
        marker_files = {}
        for relative, path in regular_files.items():
            marker_files[relative] = {
                "size_bytes": path.stat().st_size,
                "sha256": _sha256_file(path),
            }

        build_manifest_document = documents.get("build-manifest.json")
        marker_build_identity = None
        marker_scientific_hash = None
        if isinstance(build_manifest_document, dict):
            marker_build_identity = build_manifest_document.get("build_identity")
            marker_scientific_hash = build_manifest_document.get("scientific_content_hash")
        elif (staging / "build-manifest.json").is_file():
            try:
                existing_build_manifest = json.loads(
                    (staging / "build-manifest.json").read_text(encoding="utf-8")
                )
            except (json.JSONDecodeError, UnicodeDecodeError, OSError):
                existing_build_manifest = None
            if isinstance(existing_build_manifest, dict):
                marker_build_identity = existing_build_manifest.get("build_identity")
                marker_scientific_hash = existing_build_manifest.get("scientific_content_hash")
        predecessor_marker_sha256 = (
            _completion_marker_sha256(output_dir)
            if output_dir.exists()
            else None
        )

        marker = {
            "schema": "cladovision.full-tree-publication-completion.v1",
            "status": "completed",
            "completed_at": _utc_now(),
            "build_identity": marker_build_identity,
            "scientific_content_hash": marker_scientific_hash,
            "predecessor_completion_sha256": predecessor_marker_sha256,
            "files": marker_files,
        }
        marker_path = staging / COMPLETION_MARKER
        with marker_path.open("w", encoding="utf-8", newline="\n") as output:
            output.write(canonical_json(marker))
            output.flush()
            os.fsync(output.fileno())
        _fsync_directory(staging)

        if _verify_completed_directory(staging) is None:
            raise BuildFullTreeError(
                "completed staging directory failed independent marker verification"
            )

        if output_dir.exists():
            os.rename(output_dir, backup)
            _fsync_directory(output_dir.parent)
        try:
            os.rename(staging, output_dir)
            _fsync_directory(output_dir)
            _fsync_directory(output_dir.parent)
            published = True
        except Exception:
            if backup.exists():
                try:
                    os.rename(backup, output_dir)
                    _fsync_directory(output_dir)
                    _fsync_directory(output_dir.parent)
                except Exception:
                    # Preserve the intact backup; do not delete it in finally.
                    raise
            raise
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        if backup.exists() and published:
            shutil.rmtree(backup, ignore_errors=True)


def atomic_publish_set(output_dir: Path, documents: dict[str, dict]) -> None:
    _atomic_publish_set(output_dir, documents)


def build_full_tree(
    source_path: str | Path,
    metrics_path: str | Path,
    registry_dir: str | Path,
    output_dir: str | Path,
    tree_sha256: str = TT6_TETRAPODS_SHA256,
    source_namespace: str = "tt6",
    hypothesis_id: Optional[str] = None,
    expected_node_count: Optional[int] = None,
    expected_edge_count: Optional[int] = None,
    expected_terminal_count: Optional[int] = None,
    expected_internal_count: Optional[int] = None,
    expected_metric_count: Optional[int] = None,
) -> dict:
    source_path = Path(source_path)
    metrics_path = Path(metrics_path)
    registry_dir = Path(registry_dir)
    output_dir = Path(output_dir)

    computed_sha256 = sha256_file(source_path)
    if computed_sha256 != tree_sha256:
        raise BuildFullTreeError(
            f"source checksum mismatch: expected {tree_sha256}, computed {computed_sha256}"
        )

    parse_result = parse_newick_file(source_path)
    node_registry, edge_registry = load_registries(
        registry_dir / "nodes.json",
        registry_dir / "edges.json",
        tree_sha256,
        parse_result,
        source_namespace,
    )

    nodes = build_node_records(
        parse_result,
        tree_sha256,
        node_registry,
        edge_registry,
        source_namespace,
    )
    edges = build_edge_records(
        parse_result,
        tree_sha256,
        node_registry,
        edge_registry,
        source_namespace,
    )
    metrics = build_tip_metrics(
        metrics_path,
        parse_result,
        tree_sha256,
        node_registry,
        source_name=metrics_path.name,
        source_namespace=source_namespace,
    )

    counts = validate_normalized_artifacts(
        parse_result,
        nodes,
        edges,
        metrics,
        require_pinned_counts=(
            tree_sha256 == TT6_TETRAPODS_SHA256
            or any(
                count is not None
                for count in (
                    expected_node_count,
                    expected_edge_count,
                    expected_terminal_count,
                    expected_internal_count,
                    expected_metric_count,
                )
            )
        ),
        expected_node_count=expected_node_count,
        expected_edge_count=expected_edge_count,
        expected_terminal_count=expected_terminal_count,
        expected_internal_count=expected_internal_count,
        expected_metric_count=expected_metric_count,
    )

    node_document = {
        "schema": SCHEMA_NODES,
        "source_sha256": tree_sha256,
        "entries": nodes,
    }
    edge_document = {
        "schema": SCHEMA_EDGES,
        "source_sha256": tree_sha256,
        "entries": edges,
    }
    metric_document = {
        "schema": SCHEMA_TIP_METRICS,
        "source_sha256": tree_sha256,
        "entries": metrics,
    }
    if hypothesis_id is not None:
        node_document["hypothesis_id"] = hypothesis_id
        edge_document["hypothesis_id"] = hypothesis_id
        metric_document["hypothesis_id"] = hypothesis_id
    _atomic_publish(
        output_dir,
        {
            "nodes.json": node_document,
            "edges.json": edge_document,
            "tip-metrics.json": metric_document,
        },
    )
    return counts


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Build normalized TT6 full-tree nodes, edges and tip metrics."
    )
    parser.add_argument(
        "--source",
        default="data/time_tree_raw_data/TT6_Tetrapods.nwk",
    )
    parser.add_argument(
        "--metrics",
        default="data/time_tree_raw_data/TT6_Tetrapods_tip_metrics.csv",
    )
    parser.add_argument(
        "--registry-dir",
        default="data/full-tree/registry",
    )
    parser.add_argument(
        "--output-dir",
        default="data/full-tree",
    )
    parser.add_argument(
        "--tree-sha256",
        default=TT6_TETRAPODS_SHA256,
    )
    parser.add_argument(
        "--source-namespace",
        default="tt6",
        help="independent source namespace used for node and edge source keys",
    )
    parser.add_argument("--hypothesis-id", default=None)
    parser.add_argument("--expected-node-count", type=int, default=None)
    parser.add_argument("--expected-edge-count", type=int, default=None)
    parser.add_argument("--expected-terminal-count", type=int, default=None)
    parser.add_argument("--expected-internal-count", type=int, default=None)
    parser.add_argument("--expected-metric-count", type=int, default=None)
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    try:
        counts = build_full_tree(
            args.source,
            args.metrics,
            args.registry_dir,
            args.output_dir,
            args.tree_sha256,
            args.source_namespace,
            args.hypothesis_id,
            args.expected_node_count,
            args.expected_edge_count,
            args.expected_terminal_count,
            args.expected_internal_count,
            args.expected_metric_count,
        )
    except (BuildFullTreeError, RegistryError, OSError) as error:
        print(f"full-tree build error: {error}", file=sys.stderr)
        return 1
    print(
        "built normalized full tree: "
        f"{counts['node_count']} nodes, "
        f"{counts['edge_count']} edges, "
        f"{counts['terminal_count']} terminals, "
        f"{counts['internal_count']} internals, "
        f"{counts['metric_count']} tip metrics"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

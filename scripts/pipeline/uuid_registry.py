#!/usr/bin/env python3
"""Persistent node and edge identity registries for CladoVision.

Initialization is a separate, explicit operation. Ordinary loading never
allocates identities or repairs a registry.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import uuid
from pathlib import Path
from typing import Iterable, Mapping, Optional

try:
    from .tt6_lexical_parser import LexicalParseResult, parse_newick_file
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from tt6_lexical_parser import LexicalParseResult, parse_newick_file


NODE_ID_PREFIX = "pe:phylogeny-node:"
EDGE_ID_PREFIX = "pe:phylogeny-edge:"
REGISTRY_VERSION = "1"
SCHEMA_NODE_REGISTRY = "cladovision.full-tree-node-registry.v1"
SCHEMA_EDGE_REGISTRY = "cladovision.full-tree-edge-registry.v1"
TT6_TETRAPODS_SHA256 = "91e0ac26eed51f738af365f40f18b05d5433115d250999a0f449dc45f74b4743"

UUID_RE = re.compile(
    r"^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-"
    r"[89ab][0-9a-f]{3}-[0-9a-f]{12})$"
)


class RegistryError(ValueError):
    """Raised for registry integrity or initialization failures."""


def sha256_file(path: str | Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def node_source_key(
    tree_sha256: str,
    structural_path: tuple[int, ...] | str,
    source_namespace: str = "tt6",
) -> str:
    if isinstance(structural_path, str):
        path_text = structural_path.strip()
        if path_text != "root" and not path_text.startswith("root/"):
            raise RegistryError(f"invalid structural path: {structural_path!r}")
    else:
        path_text = "root" if not structural_path else (
            "root" + "".join(f"/{index}" for index in structural_path)
        )
    return f"{source_namespace}:{tree_sha256}:{path_text}"


def edge_source_key(
    tree_sha256: str,
    parent_source_key: str,
    child_source_key: str,
    source_namespace: str = "tt6",
) -> str:
    parent_path = _source_key_path(tree_sha256, parent_source_key, source_namespace)
    child_path = _source_key_path(tree_sha256, child_source_key, source_namespace)
    return f"{source_namespace}:{tree_sha256}:edge:{parent_path}->{child_path}"


def edge_source_key_for_paths(
    tree_sha256: str,
    parent_path: tuple[int, ...] | str,
    child_path: tuple[int, ...] | str,
    source_namespace: str = "tt6",
) -> str:
    parent_key = node_source_key(tree_sha256, parent_path, source_namespace)
    child_key = node_source_key(tree_sha256, child_path, source_namespace)
    return edge_source_key(tree_sha256, parent_key, child_key, source_namespace)


def _source_key_path(
    tree_sha256: str,
    source_key: str,
    source_namespace: str = "tt6",
) -> str:
    prefix = f"{source_namespace}:{tree_sha256}:"
    if not source_key.startswith(prefix):
        raise RegistryError(
            f"source key {source_key!r} does not belong to checksum {tree_sha256}"
        )
    path_text = source_key[len(prefix):]
    if path_text == "edge" or path_text.startswith("edge:"):
        raise RegistryError(f"expected a node source key, got {source_key!r}")
    if path_text != "root" and not path_text.startswith("root/"):
        raise RegistryError(f"invalid node source key: {source_key!r}")
    return path_text


def validate_typed_uuid(value: str, prefix: str) -> bool:
    if not isinstance(value, str) or not value.startswith(prefix):
        return False
    raw_uuid = value[len(prefix):]
    if not UUID_RE.fullmatch(raw_uuid):
        return False
    try:
        return uuid.UUID(raw_uuid).version == 4
    except (ValueError, AttributeError):
        return False


def _entry_provenance(source_key: str, structural_path: str, kind: str) -> dict:
    return {
        "sources": [
            {
                "provider": "TimeTree",
                "sourceRecordId": structural_path,
                "providerRelease": "unverified",
                "method": kind,
                "notes": f"Derived solely from the lexical Newick source node {source_key}.",
            }
        ]
    }


def _write_json(path: Path, data: dict) -> None:
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with temporary.open("w", encoding="utf-8", newline="\n") as output:
            json.dump(data, output, ensure_ascii=False, indent=2, sort_keys=True)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
    except Exception:
        temporary.unlink(missing_ok=True)
        raise
    os.replace(temporary, path)


def build_node_registry(
    parse_result: LexicalParseResult,
    tree_sha256: str,
    source_file: str,
    source_namespace: str = "tt6",
) -> dict:
    entries = []
    seen_source_keys: set[str] = set()
    seen_ids: set[str] = set()

    for structural_path, node in sorted(
        parse_result.nodes.items(),
        key=lambda item: item[0],
    ):
        source_key = node_source_key(tree_sha256, structural_path, source_namespace)
        persistent_id = NODE_ID_PREFIX + str(uuid.uuid4())
        if source_key in seen_source_keys:
            raise RegistryError(f"duplicate node source key: {source_key}")
        if persistent_id in seen_ids:
            raise RegistryError(f"duplicate node persistent ID: {persistent_id}")
        seen_source_keys.add(source_key)
        seen_ids.add(persistent_id)
        entries.append(
            {
                "source_key": source_key,
                "persistent_id": persistent_id,
                "structural_path": node.path_text,
                "node_type": node.node_type,
                "provenance": _entry_provenance(
                    source_key,
                    node.path_text,
                    "lexical_newick_node_identity",
                ),
            }
        )

    return {
        "schema": SCHEMA_NODE_REGISTRY,
        "registry_version": REGISTRY_VERSION,
        "source": {
            "provider": "TimeTree",
            "source_file": source_file,
            "source_release": "unverified",
            "sha256": tree_sha256,
            "source_namespace": source_namespace,
        },
        "entries": entries,
    }


def build_edge_registry(
    parse_result: LexicalParseResult,
    tree_sha256: str,
    source_file: str,
    node_registry: Mapping[str, str] | dict,
    source_namespace: str = "tt6",
) -> dict:
    if hasattr(node_registry, "entries"):
        node_entries = node_registry.entries
    elif isinstance(node_registry, Mapping) and "entries" in node_registry:
        node_entries = node_registry["entries"]
    else:
        node_entries = node_registry

    if isinstance(node_entries, Iterable) and not isinstance(node_entries, (str, bytes, dict)):
        node_lookup = {
            entry["source_key"]: entry["persistent_id"]
            for entry in node_entries
            if isinstance(entry, Mapping)
        }
    elif isinstance(node_entries, Mapping):
        node_lookup = dict(node_entries)
    else:
        raise RegistryError("node registry entries have an unsupported representation")

    entries = []
    seen_source_keys: set[str] = set()
    seen_ids: set[str] = set()

    for edge in parse_result.edges:
        parent_key = node_source_key(tree_sha256, edge.parent_path, source_namespace)
        child_key = node_source_key(tree_sha256, edge.child_path, source_namespace)
        source_key = edge_source_key(
            tree_sha256, parent_key, child_key, source_namespace
        )
        persistent_id = EDGE_ID_PREFIX + str(uuid.uuid4())

        if source_key in seen_source_keys:
            raise RegistryError(f"duplicate edge source key: {source_key}")
        if persistent_id in seen_ids:
            raise RegistryError(f"duplicate edge persistent ID: {persistent_id}")
        if parent_key not in node_lookup:
            raise RegistryError(f"edge parent missing from node registry: {parent_key}")
        if child_key not in node_lookup:
            raise RegistryError(f"edge child missing from node registry: {child_key}")

        seen_source_keys.add(source_key)
        seen_ids.add(persistent_id)
        entries.append(
            {
                "source_key": source_key,
                "persistent_id": persistent_id,
                "parent_source_key": parent_key,
                "child_source_key": child_key,
                "parent_persistent_id": node_lookup[parent_key],
                "child_persistent_id": node_lookup[child_key],
                "child_order": edge.child_order,
                "provenance": _entry_provenance(
                    source_key,
                    f"{_source_key_path(tree_sha256, parent_key, source_namespace)}->{_source_key_path(tree_sha256, child_key, source_namespace)}",
                    "lexical_newick_edge_identity",
                ),
            }
        )

    return {
        "schema": SCHEMA_EDGE_REGISTRY,
        "registry_version": REGISTRY_VERSION,
        "source": {
            "provider": "TimeTree",
            "source_file": source_file,
            "source_release": "unverified",
            "sha256": tree_sha256,
            "source_namespace": source_namespace,
        },
        "entries": entries,
    }


def initialize_registries(
    source_path: str | Path,
    registry_dir: str | Path,
    tree_sha256: Optional[str] = None,
    source_namespace: str = "tt6",
    expected_nodes: Optional[int] = None,
    expected_edges: Optional[int] = None,
) -> tuple[dict, dict]:
    """Explicitly seed authoritative node and edge registries.

    This operation refuses to overwrite existing registries and stages both
    JSON files before atomically renaming the new registry directory into place.
    """
    source_path = Path(source_path)
    registry_dir = Path(registry_dir)
    registry_dir = registry_dir.resolve()

    if not source_path.is_file():
        raise RegistryError(f"source file does not exist: {source_path}")
    if registry_dir.exists():
        raise RegistryError(f"authoritative registry already exists: {registry_dir}")

    computed_sha256 = sha256_file(source_path)
    if tree_sha256 is not None and computed_sha256 != tree_sha256:
        raise RegistryError(
            f"source checksum mismatch: expected {tree_sha256}, computed {computed_sha256}"
        )

    parse_result = parse_newick_file(source_path)
    node_registry = build_node_registry(
        parse_result,
        computed_sha256,
        source_path.name,
        source_namespace,
    )
    edge_registry = build_edge_registry(
        parse_result,
        computed_sha256,
        source_path.name,
        node_registry,
        source_namespace,
    )

    if expected_nodes is not None and len(node_registry["entries"]) != expected_nodes:
        raise RegistryError(
            f"node coverage mismatch: expected {expected_nodes}, got "
            f"{len(node_registry['entries'])}"
        )
    if expected_edges is not None and len(edge_registry["entries"]) != expected_edges:
        raise RegistryError(
            f"edge coverage mismatch: expected {expected_edges}, got "
            f"{len(edge_registry['entries'])}"
        )

    if (
        expected_nodes is None
        and source_namespace == "tt6"
        and computed_sha256 == TT6_TETRAPODS_SHA256
    ):
        expected_nodes = 49671
    if (
        expected_edges is None
        and source_namespace == "tt6"
        and computed_sha256 == TT6_TETRAPODS_SHA256
    ):
        expected_edges = 49670
    if expected_nodes is not None and len(node_registry["entries"]) != expected_nodes:
        raise RegistryError(
            f"node coverage mismatch: expected {expected_nodes}, got "
            f"{len(node_registry['entries'])}"
        )
    if expected_edges is not None and len(edge_registry["entries"]) != expected_edges:
        raise RegistryError(
            f"edge coverage mismatch: expected {expected_edges}, got "
            f"{len(edge_registry['entries'])}"
        )

    return _atomic_write_registry(registry_dir, node_registry, edge_registry)


def _atomic_write_registry(
    registry_dir: Path,
    node_registry: dict,
    edge_registry: dict,
) -> tuple[dict, dict]:
    registry_dir.parent.mkdir(parents=True, exist_ok=True)
    if registry_dir.exists():
        raise RegistryError(f"authoritative registry already exists: {registry_dir}")

    staging = Path(
        tempfile.mkdtemp(prefix=f".{registry_dir.name}.staging-", dir=registry_dir.parent)
    )
    try:
        _write_json(staging / "nodes.json", node_registry)
        _write_json(staging / "edges.json", edge_registry)

        if registry_dir.exists():
            raise RegistryError(
                f"authoritative registry appeared during initialization: {registry_dir}"
            )
        os.rename(staging, registry_dir)
        staging = None
    except Exception:
        if staging is not None:
            shutil.rmtree(staging, ignore_errors=True)
        raise

    return node_registry, edge_registry


def load_registries(
    nodes_path: str | Path,
    edges_path: str | Path,
    tree_sha256: str,
    parse_result: Optional[LexicalParseResult] = None,
    source_namespace: str = "tt6",
) -> tuple[dict, dict]:
    nodes_path = Path(nodes_path)
    edges_path = Path(edges_path)
    if not nodes_path.is_file():
        raise RegistryError(f"missing node registry: {nodes_path}")
    if not edges_path.is_file():
        raise RegistryError(f"missing edge registry: {edges_path}")

    try:
        node_registry = json.loads(nodes_path.read_text(encoding="utf-8"))
        edge_registry = json.loads(edges_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise RegistryError(f"invalid registry JSON: {error}") from error

    _validate_registry_document(
        node_registry, "node", tree_sha256, source_namespace
    )
    _validate_registry_document(
        edge_registry, "edge", tree_sha256, source_namespace
    )

    node_entries = node_registry["entries"]
    edge_entries = edge_registry["entries"]
    node_by_source, node_ids = _validate_node_entries(
        node_entries, tree_sha256, source_namespace
    )
    edge_by_source, edge_ids = _validate_edge_entries(
        edge_entries, tree_sha256, source_namespace
    )

    if parse_result is not None:
        expected_node_keys = {
            node_source_key(tree_sha256, path, source_namespace)
            for path in parse_result.nodes
        }
        if set(node_by_source) != expected_node_keys:
            missing = expected_node_keys - set(node_by_source)
            extra = set(node_by_source) - expected_node_keys
            raise RegistryError(
                f"node source-key coverage mismatch; missing={len(missing)}, extra={len(extra)}"
            )

    for edge_entry in edge_entries:
        parent_key = edge_entry["parent_source_key"]
        child_key = edge_entry["child_source_key"]
        if parent_key not in node_by_source:
            raise RegistryError(
                f"edge {edge_entry['source_key']} references missing parent node {parent_key}"
            )
        if child_key not in node_by_source:
            raise RegistryError(
                f"edge {edge_entry['source_key']} references missing child node {child_key}"
            )
        if edge_entry["parent_persistent_id"] != node_by_source[parent_key]:
            raise RegistryError(
                f"edge {edge_entry['source_key']} has inconsistent parent persistent ID"
            )
        if edge_entry["child_persistent_id"] != node_by_source[child_key]:
            raise RegistryError(
                f"edge {edge_entry['source_key']} has inconsistent child persistent ID"
            )

    if parse_result is not None:
        expected_node_keys = {
            node_source_key(tree_sha256, path, source_namespace)
            for path in parse_result.nodes
        }
        if set(node_by_source) != expected_node_keys:
            missing = expected_node_keys - set(node_by_source)
            extra = set(node_by_source) - expected_node_keys
            raise RegistryError(
                f"node source-key coverage mismatch; missing={len(missing)}, extra={len(extra)}"
            )

        expected_edge_keys = set()
        for edge in parse_result.edges:
            parent_key = node_source_key(
                tree_sha256, edge.parent_path, source_namespace
            )
            child_key = node_source_key(
                tree_sha256, edge.child_path, source_namespace
            )
            expected_edge_keys.add(edge_source_key(
                tree_sha256, parent_key, child_key, source_namespace
            ))
        if set(edge_by_source) != expected_edge_keys:
            missing = expected_edge_keys - set(edge_by_source)
            extra = set(edge_by_source) - expected_edge_keys
            raise RegistryError(
                f"edge source-key coverage mismatch; missing={len(missing)}, extra={len(extra)}"
            )

    return node_registry, edge_registry


def _validate_registry_document(
    document: dict,
    kind: str,
    tree_sha256: str,
    source_namespace: str = "tt6",
) -> None:
    if not isinstance(document, dict):
        raise RegistryError(f"{kind} registry must be a JSON object")
    expected_schema = (
        SCHEMA_NODE_REGISTRY if kind == "node" else SCHEMA_EDGE_REGISTRY
    )
    if document.get("schema") != expected_schema:
        raise RegistryError(f"{kind} registry has an unexpected schema")
    if document.get("registry_version") != REGISTRY_VERSION:
        raise RegistryError(f"{kind} registry has an unexpected registry_version")
    source = document.get("source")
    if not isinstance(source, dict):
        raise RegistryError(f"{kind} registry has missing source metadata")
    if source.get("sha256") != tree_sha256:
        raise RegistryError(
            f"{kind} registry source checksum differs: "
            f"registry={source.get('sha256')}, source={tree_sha256}"
        )
    if source.get("source_namespace") not in (None, source_namespace):
        raise RegistryError(
            f"{kind} registry source namespace differs: "
            f"registry={source.get('source_namespace')}, "
            f"source={source_namespace}"
        )
    if not isinstance(document.get("entries"), list):
        raise RegistryError(f"{kind} registry entries must be an array")


def _validate_node_entries(
    entries: list,
    tree_sha256: str,
    source_namespace: str = "tt6",
) -> tuple[dict, set]:
    by_source: dict[str, str] = {}
    persistent_ids: set[str] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise RegistryError("malformed node registry entry")
        source_key = entry.get("source_key")
        persistent_id = entry.get("persistent_id")
        if not isinstance(source_key, str) or not source_key:
            raise RegistryError("node registry entry has missing source_key")
        structural_path = entry.get("structural_path")
        if not isinstance(structural_path, str):
            raise RegistryError("node registry entry has malformed structural_path")
        expected_key = node_source_key(
            tree_sha256, structural_path, source_namespace
        )
        if source_key != expected_key:
            raise RegistryError(
                f"inconsistent node source key: {source_key} != {expected_key}"
            )
        if entry.get("node_type") not in ("terminal", "internal"):
            raise RegistryError("node registry entry has malformed node_type")
        if source_key in by_source:
            raise RegistryError(f"duplicate node source key: {source_key}")
        if not validate_typed_uuid(persistent_id, NODE_ID_PREFIX):
            raise RegistryError(f"malformed node persistent ID: {persistent_id}")
        if persistent_id in persistent_ids:
            raise RegistryError(f"duplicate node persistent ID: {persistent_id}")
        by_source[source_key] = persistent_id
        persistent_ids.add(persistent_id)
    return by_source, persistent_ids


def _validate_edge_entries(
    entries: list,
    tree_sha256: str,
    source_namespace: str = "tt6",
) -> tuple[dict, set]:
    by_source: dict[str, str] = {}
    persistent_ids: set[str] = set()
    required = {
        "source_key",
        "persistent_id",
        "parent_source_key",
        "child_source_key",
        "parent_persistent_id",
        "child_persistent_id",
        "child_order",
    }
    for entry in entries:
        if not isinstance(entry, dict):
            raise RegistryError("malformed edge registry entry")
        if not required.issubset(entry):
            raise RegistryError("edge registry entry is missing required fields")
        source_key = entry["source_key"]
        persistent_id = entry["persistent_id"]
        expected_source_key = edge_source_key(
            tree_sha256,
            entry["parent_source_key"],
            entry["child_source_key"],
            source_namespace,
        )
        if source_key != expected_source_key:
            raise RegistryError(
                f"inconsistent edge source key: {source_key} != {expected_source_key}"
            )
        if source_key in by_source:
            raise RegistryError(f"duplicate edge source key: {source_key}")
        if not validate_typed_uuid(persistent_id, EDGE_ID_PREFIX):
            raise RegistryError(f"malformed edge persistent ID: {persistent_id}")
        if persistent_id in persistent_ids:
            raise RegistryError(f"duplicate edge persistent ID: {persistent_id}")
        if not validate_typed_uuid(entry["parent_persistent_id"], NODE_ID_PREFIX):
            raise RegistryError("malformed edge parent persistent ID")
        if not validate_typed_uuid(entry["child_persistent_id"], NODE_ID_PREFIX):
            raise RegistryError("malformed edge child persistent ID")
        if not isinstance(entry["child_order"], int) or entry["child_order"] < 0:
            raise RegistryError("malformed edge child_order")
        by_source[source_key] = persistent_id
        persistent_ids.add(persistent_id)
    return by_source, persistent_ids


def _load_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Initialize or validate TT6 full-tree identity registries."
    )
    parser.add_argument("--initialize", action="store_true")
    parser.add_argument(
        "--source",
        default="data/time_tree_raw_data/TT6_Tetrapods.nwk",
    )
    parser.add_argument(
        "--registry-dir",
        default="data/full-tree/registry",
    )
    parser.add_argument(
        "--tree-sha256",
        default=TT6_TETRAPODS_SHA256,
    )
    parser.add_argument(
        "--source-namespace",
        default="tt6",
        help="independent source namespace used in source keys",
    )
    parser.add_argument("--expected-nodes", type=int, default=None)
    parser.add_argument("--expected-edges", type=int, default=None)
    parser.add_argument(
        "--validate",
        action="store_true",
        help="Validate existing registries; this is the default ordinary operation.",
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _load_argument_parser().parse_args(argv)
    try:
        if args.initialize:
            node_registry, edge_registry = initialize_registries(
                args.source,
                args.registry_dir,
                args.tree_sha256,
                args.source_namespace,
                args.expected_nodes,
                args.expected_edges,
            )
            print(
                f"initialized {len(node_registry['entries'])} node entries and "
                f"{len(edge_registry['entries'])} edge entries"
            )
            return 0

        nodes_path = Path(args.registry_dir) / "nodes.json"
        edges_path = Path(args.registry_dir) / "edges.json"
        parse_result = parse_newick_file(args.source)
        computed = sha256_file(args.source)
        if computed != args.tree_sha256:
            raise RegistryError(
                f"source checksum mismatch: expected {args.tree_sha256}, computed {computed}"
            )
        load_registries(
            nodes_path,
            edges_path,
            args.tree_sha256,
            parse_result,
            args.source_namespace,
        )
        print("registry validation passed")
        return 0
    except (RegistryError, OSError) as error:
        print(f"registry error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

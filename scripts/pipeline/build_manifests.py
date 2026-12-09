#!/usr/bin/env python3
"""Source snapshot, build manifest, canonical serialization and scientific hashing."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Optional

try:
    from .build_full_tree import (
        BuildFullTreeError,
        atomic_publish_set,
        build_full_tree,
        canonical_json,
    )
    from .uuid_registry import (
        RegistryError,
        TT6_TETRAPODS_SHA256,
        sha256_file,
    )
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from build_full_tree import (
        BuildFullTreeError,
        atomic_publish_set,
        build_full_tree,
        canonical_json,
    )
    from uuid_registry import (
        RegistryError,
        TT6_TETRAPODS_SHA256,
        sha256_file,
    )


PIPELINE_VERSION = "milestone-1-manifests-v1"
SOURCE_SNAPSHOT_SCHEMA = "cladovision.full-tree-source-snapshot.v1"
BUILD_MANIFEST_SCHEMA = "cladovision.full-tree-build-manifest.v1"
IDENTITIES_SCHEMA = "cladovision.full-tree-permanent-identities.v1"

UUID4_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-"
    r"[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
)


class ManifestError(ValueError):
    """Raised for manifest integrity or permanent identity failures."""


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_json_bytes(document: dict) -> bytes:
    return canonical_json(document).encode("utf-8")


def artifact_sha256(path: str | Path) -> str:
    return sha256_bytes(Path(path).read_bytes())


def scientific_content_hash(
    nodes_document: dict,
    edges_document: dict,
    metrics_document: dict,
    node_registry_document: dict,
    edge_registry_document: dict,
    source_sha256: str,
) -> str:
    def key(record: dict) -> str:
        return str(
            record.get("source_key")
            or record.get("persistent_id")
            or ""
        )

    scientific = {
        "source_sha256": source_sha256,
        "nodes": sorted(nodes_document["entries"], key=key),
        "edges": sorted(edges_document["entries"], key=key),
        "tip_metrics": sorted(metrics_document["entries"], key=lambda r: str(r.get("terminal_persistent_id", ""))),
        "node_registry": sorted(node_registry_document["entries"], key=key),
        "edge_registry": sorted(edge_registry_document["entries"], key=key),
    }
    return sha256_bytes(canonical_json_bytes(scientific))


def utc_timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def validate_typed_uuid(value: str, prefix: str) -> bool:
    if not isinstance(value, str) or not value.startswith(prefix):
        return False
    raw = value[len(prefix):]
    if not UUID4_RE.fullmatch(raw):
        return False
    try:
        return uuid.UUID(raw).version == 4
    except (ValueError, AttributeError):
        return False


def initialize_permanent_identities(
    identities_path: str | Path,
    hypothesis_id: str | None = None,
    dataset_id: str | None = None,
    dataset_version_id: str | None = None,
) -> dict:
    identities_path = Path(identities_path)
    if identities_path.exists():
        raise ManifestError(
            f"permanent identity initialization refuses existing file: {identities_path}"
        )

    document = {
        "schema": IDENTITIES_SCHEMA,
        "identity_initialization": "explicit_milestone_1",
        "hypothesis_id": (
            hypothesis_id
            if hypothesis_id is not None
            else "pe:phylogeny-hypothesis:" + str(uuid.uuid4())
        ),
        "dataset_id": (
            dataset_id
            if dataset_id is not None
            else "pe:phylogeny-dataset:" + str(uuid.uuid4())
        ),
        "dataset_version_id": (
            dataset_version_id
            if dataset_version_id is not None
            else "pe:phylogeny-dataset-version:" + str(uuid.uuid4())
        ),
        "source_snapshot_id": None,
        "source_snapshot_identity_status": "pending_contract_snapshot_record_type",
    }
    identities_path.parent.mkdir(parents=True, exist_ok=True)
    staging = identities_path.with_name(
        f".{identities_path.name}.{os.getpid()}.tmp"
    )
    try:
        with staging.open("w", encoding="utf-8", newline="\n") as output:
            output.write(canonical_json(document))
            output.flush()
            os.fsync(output.fileno())
        if identities_path.exists():
            raise ManifestError(
                f"permanent identity initialization appeared unexpectedly: {identities_path}"
            )
        os.replace(staging, identities_path)
    except Exception:
        staging.unlink(missing_ok=True)
        raise
    return document


def load_permanent_identities(identities_path: str | Path) -> dict:
    identities_path = Path(identities_path)
    if not identities_path.is_file():
        raise ManifestError(f"missing permanent identity file: {identities_path}")
    try:
        document = json.loads(identities_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise ManifestError(f"invalid permanent identity JSON: {error}") from error
    if document.get("schema") != IDENTITIES_SCHEMA:
        raise ManifestError("permanent identity file has unexpected schema")

    typed_values = [
        ("hypothesis_id", "pe:phylogeny-hypothesis:", document.get("hypothesis_id")),
        ("dataset_id", "pe:phylogeny-dataset:", document.get("dataset_id")),
        ("dataset_version_id", "pe:phylogeny-dataset-version:", document.get("dataset_version_id")),
    ]
    for name, prefix, value in typed_values:
        if not validate_typed_uuid(value, prefix):
            raise ManifestError(f"malformed permanent {name}: {value}")
    return document


def build_source_snapshot_manifest(
    source_path: str | Path,
    metrics_path: str | Path,
    identities_path: str | Path,
    source_namespace: str = "tt6",
) -> dict:
    source_path = Path(source_path)
    metrics_path = Path(metrics_path)
    source_sha256 = sha256_file(source_path)
    metrics_sha256 = sha256_file(metrics_path)

    try:
        identities = load_permanent_identities(identities_path)
    except ManifestError:
        identities = {
            "source_snapshot_id": None,
            "source_snapshot_identity_status": "pending_contract_snapshot_record_type",
        }

    return {
        "schema": SOURCE_SNAPSHOT_SCHEMA,
        "source_snapshot_id": identities["source_snapshot_id"],
        "source_snapshot_identity_status": identities["source_snapshot_identity_status"],
        "source_snapshot_key": f"{source_namespace}:{source_sha256}:source",
        "source": {
            "provider": "TimeTree",
            "format": "Newick",
            "filename": source_path.name,
            "sha256": source_sha256,
            "size_bytes": source_path.stat().st_size,
            "release": None,
            "release_status": "unverified",
            "retrieval_timestamp": None,
            "retrieval_status": "unverified",
            "rights_status": "not_verified_for_public_redistribution",
        },
        "tip_metrics": {
            "provider": "TimeTree",
            "format": "CSV",
            "filename": metrics_path.name,
            "sha256": metrics_sha256,
            "size_bytes": metrics_path.stat().st_size,
            "release": None,
            "release_status": "unverified",
            "retrieval_timestamp": None,
            "retrieval_status": "unverified",
        },
        "provenance": {
            "sources": [
                {
                    "provider": "TimeTree",
                    "sourceRecordId": source_path.name,
                    "providerRelease": None,
                    "retrievedAt": None,
                    "method": "retained_local_source_file",
                    "notes": "Original bytes and SHA-256 are retained. Release, retrieval and redistribution status remain unverified.",
                },
                {
                    "provider": "TimeTree",
                    "sourceRecordId": metrics_path.name,
                    "providerRelease": None,
                    "retrievedAt": None,
                    "method": "retained_local_tip_metrics_csv",
                    "notes": "Original CSV bytes and SHA-256 are retained. Release and retrieval status remain unverified.",
                },
            ]
        },
    }


def build_build_manifest(
    full_tree_dir: str | Path,
    source_manifest: dict,
    source_path: str | Path,
    metrics_path: str | Path,
    node_registry_path: str | Path,
    edge_registry_path: str | Path,
    identities_path: str | Path,
    validation: dict,
) -> dict:
    full_tree_dir = Path(full_tree_dir)
    source_path = Path(source_path)
    metrics_path = Path(metrics_path)

    node_doc = json.loads((full_tree_dir / "nodes.json").read_text(encoding="utf-8"))
    edge_doc = json.loads((full_tree_dir / "edges.json").read_text(encoding="utf-8"))
    metrics_doc = json.loads((full_tree_dir / "tip-metrics.json").read_text(encoding="utf-8"))
    node_registry = json.loads(Path(node_registry_path).read_text(encoding="utf-8"))
    edge_registry = json.loads(Path(edge_registry_path).read_text(encoding="utf-8"))

    source_sha256 = sha256_file(source_path)
    sci_hash = scientific_content_hash(
        node_doc,
        edge_doc,
        metrics_doc,
        node_registry,
        edge_registry,
        source_sha256,
    )

    try:
        identities = load_permanent_identities(identities_path)
    except ManifestError:
        identities = {}

    artifact_names = [
        "nodes.json",
        "edges.json",
        "tip-metrics.json",
    ]
    artifacts = []
    for name in artifact_names:
        path = full_tree_dir / name
        artifacts.append(
            {
                "name": name,
                "size_bytes": path.stat().st_size,
                "sha256": artifact_sha256(path),
            }
        )
    registry_artifacts = [
        ("registry/nodes.json", Path(node_registry_path)),
        ("registry/edges.json", Path(edge_registry_path)),
    ]
    for name, path in registry_artifacts:
        artifacts.append(
            {
                "name": name,
                "size_bytes": path.stat().st_size,
                "sha256": artifact_sha256(path),
            }
        )
    source_manifest_bytes = canonical_json_bytes(source_manifest)
    artifacts.append(
        {
            "name": "source-snapshot.json",
            "size_bytes": len(source_manifest_bytes),
            "sha256": sha256_bytes(source_manifest_bytes),
        }
    )

    node_registry_sha = sha256_bytes(Path(node_registry_path).read_bytes())
    edge_registry_sha = sha256_bytes(Path(edge_registry_path).read_bytes())

    return {
        "schema": BUILD_MANIFEST_SCHEMA,
        "build_identity": "pe:phylogeny-preparation:" + str(uuid.uuid4()),
        "pipeline_version": PIPELINE_VERSION,
        "software": {
            "python": sys.version.split()[0],
            "implementation": "scripts/pipeline/build_manifests.py",
        },
        "build_timestamp": utc_timestamp(),
        "identity_context": {
            "hypothesis_id": identities.get("hypothesis_id"),
            "dataset_id": identities.get("dataset_id"),
            "dataset_version_id": identities.get("dataset_version_id"),
        },
        "source_snapshot": {
            "snapshot_key": source_manifest["source_snapshot_key"],
            "sha256": source_manifest["source"]["sha256"],
            "source_filename": source_manifest["source"]["filename"],
            "metrics_sha256": source_manifest["tip_metrics"]["sha256"],
        },
        "registry": {
            "node_registry_version": node_registry["registry_version"],
            "edge_registry_version": edge_registry["registry_version"],
            "node_registry_sha256": node_registry_sha,
            "edge_registry_sha256": edge_registry_sha,
        },
        "configuration": {
            "canonical_json": {
                "encoding": "UTF-8",
                "key_order": "lexicographic",
                "separators": "compact",
                "newline": "LF",
                "numbers": "source text retained; JSON convenience values separately represented",
            },
            "scientific_content_scope": [
                "source_sha256",
                "nodes.entries",
                "edges.entries",
                "tip_metrics.entries",
                "node_registry.entries",
                "edge_registry.entries",
            ],
            "operational_metadata_excluded": [
                "build_timestamp",
                "machine_specific_paths",
                "transient_build_metadata",
            ],
        },
        "artifacts": artifacts,
        "scientific_content_hash": sci_hash,
        "source_snapshot_manifest_sha256": sha256_bytes(source_manifest_bytes),
        "validation": validation,
        "manifest_hash_dependencies": {
            "source_snapshot_manifest": "SHA-256 and canonical source snapshot artifact are recorded",
            "build_manifest_own_hash": "non-circular: not self-referential",
        },
    }


def validate_manifests(
    source_manifest: dict,
    build_manifest: dict,
    full_tree_dir: str | Path,
    node_registry_path: str | Path | None = None,
    edge_registry_path: str | Path | None = None,
) -> None:
    if source_manifest.get("schema") != SOURCE_SNAPSHOT_SCHEMA:
        raise ManifestError("unexpected source snapshot schema")
    if build_manifest.get("schema") != BUILD_MANIFEST_SCHEMA:
        raise ManifestError("unexpected build manifest schema")
    if not isinstance(build_manifest.get("build_timestamp"), str):
        raise ManifestError("build timestamp is missing")
    if not validate_typed_uuid(
        build_manifest["build_identity"],
        "pe:phylogeny-preparation:",
    ):
        raise ManifestError("build manifest has malformed preparation identity")

    full_tree_dir = Path(full_tree_dir)
    for artifact in build_manifest["artifacts"]:
        path = full_tree_dir / artifact["name"]
        if artifact["name"] == "registry/nodes.json" and node_registry_path is not None:
            path = Path(node_registry_path)
        elif artifact["name"] == "registry/edges.json" and edge_registry_path is not None:
            path = Path(edge_registry_path)
        if not path.is_file():
            if artifact["name"] == "source-snapshot.json":
                continue
            if artifact["name"].startswith("registry/"):
                continue
            raise ManifestError(f"missing build artifact: {artifact['name']}")
        if path.stat().st_size != artifact["size_bytes"]:
            raise ManifestError(f"artifact size mismatch: {artifact['name']}")
        if artifact_sha256(path) != artifact["sha256"]:
            raise ManifestError(f"artifact SHA-256 mismatch: {artifact['name']}")

    validation = build_manifest["validation"]
    if validation.get("status") != "passed":
        raise ManifestError("build validation is not passed")


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Initialize Milestone 1 identities or build source/build manifests."
    )
    parser.add_argument("--initialize-identities", action="store_true")
    parser.add_argument("--build", action="store_true")
    parser.add_argument(
        "--full-tree-dir",
        default="data/full-tree",
    )
    parser.add_argument(
        "--identities",
        default="data/full-tree/identities.json",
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
        "--tree-sha256",
        default=TT6_TETRAPODS_SHA256,
    )
    parser.add_argument("--source-namespace", default="tt6")
    parser.add_argument("--hypothesis-id", default=None)
    parser.add_argument("--dataset-id", default=None)
    parser.add_argument("--dataset-version-id", default=None)
    parser.add_argument("--expected-node-count", type=int, default=None)
    parser.add_argument("--expected-edge-count", type=int, default=None)
    parser.add_argument("--expected-terminal-count", type=int, default=None)
    parser.add_argument("--expected-internal-count", type=int, default=None)
    parser.add_argument("--expected-metric-count", type=int, default=None)
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    try:
        if args.initialize_identities:
            document = initialize_permanent_identities(
                args.identities,
                args.hypothesis_id,
                args.dataset_id,
                args.dataset_version_id,
            )
            print(
                "initialized permanent identities:",
                document["hypothesis_id"],
                document["dataset_id"],
                document["dataset_version_id"],
            )
            return 0

        if not args.build:
            print(
                "usage: use --initialize-identities or --build",
                file=sys.stderr,
            )
            return 2

        full_tree_dir = Path(args.full_tree_dir)
        counts = build_full_tree(
            args.source,
            args.metrics,
            args.registry_dir,
            full_tree_dir,
            args.tree_sha256,
            args.source_namespace,
            args.hypothesis_id,
            args.expected_node_count,
            args.expected_edge_count,
            args.expected_terminal_count,
            args.expected_internal_count,
            args.expected_metric_count,
        )

        source_manifest = build_source_snapshot_manifest(
            args.source,
            args.metrics,
            args.identities,
            args.source_namespace,
        )
        validation = {
            "status": "passed",
            "expected": {
                "nodes": args.expected_node_count if args.expected_node_count is not None else (
                    49671 if args.tree_sha256 == TT6_TETRAPODS_SHA256 else None
                ),
                "edges": args.expected_edge_count if args.expected_edge_count is not None else (
                    49670 if args.tree_sha256 == TT6_TETRAPODS_SHA256 else None
                ),
                "terminals": args.expected_terminal_count if args.expected_terminal_count is not None else (
                    24916 if args.tree_sha256 == TT6_TETRAPODS_SHA256 else None
                ),
                "internals": args.expected_internal_count if args.expected_internal_count is not None else (
                    24755 if args.tree_sha256 == TT6_TETRAPODS_SHA256 else None
                ),
                "metrics": args.expected_metric_count if args.expected_metric_count is not None else (
                    24916 if args.tree_sha256 == TT6_TETRAPODS_SHA256 else None
                ),
            },
            "actual": counts,
        }
        build_manifest = build_build_manifest(
            full_tree_dir,
            source_manifest,
            args.source,
            args.metrics,
            Path(args.registry_dir) / "nodes.json",
            Path(args.registry_dir) / "edges.json",
            args.identities,
            validation,
        )

        validate_manifests(
            source_manifest,
            build_manifest,
            full_tree_dir,
            Path(args.registry_dir) / "nodes.json",
            Path(args.registry_dir) / "edges.json",
        )

        documents = {
            "nodes.json": json.loads((full_tree_dir / "nodes.json").read_text(encoding="utf-8")),
            "edges.json": json.loads((full_tree_dir / "edges.json").read_text(encoding="utf-8")),
            "tip-metrics.json": json.loads((full_tree_dir / "tip-metrics.json").read_text(encoding="utf-8")),
            "source-snapshot.json": source_manifest,
            "build-manifest.json": build_manifest,
        }
        atomic_publish_set(full_tree_dir, documents)

        validate_manifests(
            source_manifest,
            build_manifest,
            full_tree_dir,
            Path(args.registry_dir) / "nodes.json",
            Path(args.registry_dir) / "edges.json",
        )
        print(
            "scientific_content_hash:",
            build_manifest["scientific_content_hash"],
        )
        print(
            "build_identity:",
            build_manifest["build_identity"],
        )
        return 0
    except (ManifestError, BuildFullTreeError, RegistryError, OSError) as error:
        print(f"manifest error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

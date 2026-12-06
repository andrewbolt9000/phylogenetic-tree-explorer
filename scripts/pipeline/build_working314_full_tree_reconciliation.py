#!/usr/bin/env python3
"""Build the read-only Working 314 to full-TT6 reconciliation artifact."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Optional


PIPELINE_VERSION = "working314-full-tree-reconciliation-v1"
SCHEMA_ARTIFACT = "cladovision.working314-full-tree-reconciliation.v1"
SCHEMA_MANIFEST = "cladovision.working314-full-tree-reconciliation-manifest.v1"
TT6_SHA256 = "91e0ac26eed51f738af365f40f18b05d5433115d250999a0f449dc45f74b4743"
EXPECTED_TERMINALS = 314
EXPECTED_INTERNAL_IDS = 179
EXPECTED_ESTIMATE_ROWS = 920
EXPECTED_ESTIMATE_MAPPED_ROWS = 747
EXPECTED_ESTIMATE_NULL_ROWS = 173
EXPECTED_CORRESPONDENCE_GROUPS = 607

AUDITED_CHECKSUMS = {
    "working-314/hypothesis.json": "1dd005d17383efa5c52a8551ff24acf13239c725e7b82bea1693aa0a0ccbc8ab",
    "working-314/source-node-map.json": "6f41e834ac2169446868c81ee036db86aab06f2083257021ed3e5a396c29ec98",
    "working-314/node-correspondence-evidence.json": "0363ac0f6ab05368785c71bbdcc484b92919dec1c19e460c02847cba7c6bbd72",
    "working314_published_temporal_evidence_v1/estimate_inventory.jsonl": "bb008c243437c2df59c93de22db30db6f4d41a9e61936518fc1e010db5b800d9",
    "working-314/divergence-estimates.json": "76989ce157ef57830ead6ce398f7e79820bb5569512016fe3afd06cb5e5391b6",
    "full-tree/nodes.json": "a2fedccfb2b7c0e3c38eba568137dcf9a5d940041b526bec49a0082e3ccbecb6",
    "full-tree/edges.json": "c2307c11d288b0fc2ece6d98153819184511f3209a60ae854ea85a0d13c4a8b9",
    "full-tree/node-metrics/node-metrics.json": "5f6ed3092e26a90d1cc533fd6055b559a139dba488f80d4d241878bf3a6e90dd",
}


class ReconciliationError(ValueError):
    """Raised for unsafe reconciliation or checksum failure."""


def sha256_file(path: str | Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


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


def utc_timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError, OSError) as error:
        raise ReconciliationError(f"cannot read JSON {path}: {error}") from error


def verify_audited_inputs(repo_root: Path) -> list[dict]:
    inputs = []
    for relative, expected in sorted(AUDITED_CHECKSUMS.items()):
        if relative.startswith("working314_published_temporal_evidence_v1/"):
            path = repo_root / "data" / "initial_lists" / relative
        else:
            path = repo_root / "data" / relative
        if not path.is_file():
            raise ReconciliationError(f"missing audited input: {relative}")
        actual = sha256_file(path)
        if actual != expected:
            raise ReconciliationError(
                f"input checksum mismatch: {relative}; expected {expected}, got {actual}"
            )
        inputs.append({
            "relative_path": relative,
            "size_bytes": path.stat().st_size,
            "sha256": actual,
        })
    return inputs


def build_reconciliation(repo_root: Path) -> dict:
    data_dir = repo_root / "data"
    inputs = verify_audited_inputs(repo_root)

    working = read_json(data_dir / "working-314/hypothesis.json")
    source_map = read_json(data_dir / "working-314/source-node-map.json")
    correspondence = read_json(data_dir / "working-314/node-correspondence-evidence.json")
    divergence = read_json(data_dir / "working-314/divergence-estimates.json")
    full_nodes_document = read_json(data_dir / "full-tree/nodes.json")
    full_edges_document = read_json(data_dir / "full-tree/edges.json")
    full_metrics_document = read_json(data_dir / "full-tree/node-metrics/node-metrics.json")

    estimate_rows = []
    estimate_path = (
        data_dir
        / "initial_lists"
        / "working314_published_temporal_evidence_v1"
        / "estimate_inventory.jsonl"
    )
    with estimate_path.open("r", encoding="utf-8") as source:
        for line_number, line in enumerate(source, start=1):
            if not line.strip():
                continue
            try:
                estimate_rows.append(json.loads(line))
            except json.JSONDecodeError as error:
                raise ReconciliationError(
                    f"malformed estimate inventory line {line_number}: {error}"
                ) from error

    full_nodes = full_nodes_document["entries"]
    full_edges = full_edges_document["entries"]
    full_by_id = {node["persistent_id"]: node for node in full_nodes}
    full_by_path = {
        node["structural_source_path"]: node
        for node in full_nodes
    }
    if len(full_by_id) != len(full_nodes):
        raise ReconciliationError("full-tree node persistent IDs are duplicated")
    if len(full_by_path) != len(full_nodes):
        raise ReconciliationError("full-tree structural paths are duplicated")

    source_map_nodes = {entry["working_node_id"]: entry for entry in source_map["nodes"]}

    if source_map["tree_sha256"] != TT6_SHA256:
        raise ReconciliationError("source-node-map TT6 checksum mismatch")
    if read_json(data_dir / "full-tree/source-snapshot.json")["source"]["sha256"] != TT6_SHA256:
        raise ReconciliationError("full-tree source snapshot TT6 checksum mismatch")
    if full_nodes_document["source_sha256"] != TT6_SHA256:
        raise ReconciliationError("full-tree nodes TT6 checksum mismatch")
    if full_edges_document["source_sha256"] != TT6_SHA256:
        raise ReconciliationError("full-tree edges TT6 checksum mismatch")
    if full_metrics_document["source_sha256"] != TT6_SHA256:
        raise ReconciliationError("full-tree node-metrics TT6 checksum mismatch")

    working_nodes = {node["id"]: node for node in working["nodes"]}

    terminal_mappings = []
    terminal_full_ids = {}
    for working_node in working["nodes"]:
        if working_node["type"] != "terminal":
            continue
        working_id = working_node["id"]
        mapping = source_map_nodes.get(working_id)
        if mapping is None:
            raise ReconciliationError(
                f"Working 314 terminal lacks source-node mapping: {working_id}"
            )
        full_node = full_by_path.get(mapping["source_path"])
        if full_node is None:
            raise ReconciliationError(
                f"terminal source path missing in full tree: {mapping['source_path']}"
            )
        if full_node["node_type"] != "terminal":
            raise ReconciliationError(
                f"terminal source path resolves to non-terminal: {mapping['source_path']}"
            )
        terminal_full_ids[working_id] = full_node["persistent_id"]
        terminal_mappings.append({
            "workingTerminalId": working_id,
            "fullTreeTerminalId": full_node["persistent_id"],
            "sourcePath": mapping["source_path"],
            "mappingStatus": "exact_source_path",
            "provenance": {
                "source_node_map_sha256": next(
                    item["sha256"]
                    for item in inputs
                    if item["relative_path"] == "working-314/source-node-map.json"
                ),
                "full_tree_source_sha256": TT6_SHA256,
            },
            "review_status": "candidate",
        })

    terminal_full_id_values = [entry["fullTreeTerminalId"] for entry in terminal_mappings]
    if len(terminal_mappings) != 314:
        raise ReconciliationError(
            f"expected 314 terminal mappings, got {len(terminal_mappings)}"
        )
    if len(set(terminal_full_id_values)) != len(terminal_full_id_values):
        raise ReconciliationError("duplicate full-tree terminal mapping")

    children = defaultdict(list)
    parent = {}
    for edge in full_edges:
        parent_id = edge["parent_persistent_id"]
        child_id = edge["child_persistent_id"]
        children[parent_id].append(child_id)
        if child_id in parent:
            raise ReconciliationError(
                f"full-tree node has duplicate incoming edge: {child_id}"
            )
        parent[child_id] = parent_id
    root_id = next(
        node["persistent_id"]
        for node in full_nodes
        if node["structural_source_path"] == "root"
    )

    full_descendants = {}
    def full_desc(fid: str) -> set[str]:
        if fid in full_descendants:
            return full_descendants[fid]
        node = full_by_id[fid]
        if node["node_type"] == "terminal":
            result = {fid}
        else:
            result = set()
            for child in children[fid]:
                result |= full_desc(child)
        full_descendants[fid] = result
        return result

    for node in full_nodes:
        full_desc(node["persistent_id"])

    working_descendants = {}
    def working_desc(wid: str) -> set[str]:
        if wid in working_descendants:
            return working_descendants[wid]
        node = working_nodes[wid]
        if node["type"] == "terminal":
            result = {wid}
        else:
            result = set()
            for child in node["children"]:
                result |= working_desc(child)
        working_descendants[wid] = result
        return result

    for node in working["nodes"]:
        working_desc(node["id"])

    exact_by_descendant_set = defaultdict(list)
    for fid, descendant_ids in full_descendants.items():
        exact_by_descendant_set[frozenset(descendant_ids)].append(fid)

    def full_mrca(full_terminal_ids: set[str]) -> Optional[str]:
        if not full_terminal_ids:
            return None
        ancestor_sets = []
        for fid in full_terminal_ids:
            ancestors = set()
            cur = fid
            while True:
                ancestors.add(cur)
                if cur == root_id:
                    break
                cur = parent[cur]
            ancestor_sets.append(ancestors)
        common = set.intersection(*ancestor_sets)

        def depth(fid: str) -> int:
            result = 0
            cur = fid
            while cur != root_id:
                cur = parent[cur]
                result += 1
            return result

        return max(common, key=depth)

    evidence_ids = set(correspondence["nodes"])
    estimate_ids = set()
    estimate_rows_by_node = defaultdict(list)
    estimate_refs_by_node = defaultdict(list)
    null_estimate_refs = []
    divergence_refs = set()
    for row in estimate_rows:
        estimate_id = row.get("estimate_id")
        if not estimate_id:
            raise ReconciliationError("estimate inventory row lacks estimate_id")
        working_id = row.get("working_node_id")
        if working_id is None:
            null_estimate_refs.append(f"estimate_inventory.jsonl::{estimate_id}")
        else:
            estimate_ids.add(working_id)
            estimate_rows_by_node[working_id].append(row)
            estimate_refs_by_node[working_id].append(
                f"estimate_inventory.jsonl::{estimate_id}"
            )

    if len(estimate_rows) != EXPECTED_ESTIMATE_ROWS:
        raise ReconciliationError(
            f"expected {EXPECTED_ESTIMATE_ROWS} estimate rows, got {len(estimate_rows)}"
        )
    if len([row for row in estimate_rows if row.get("working_node_id") is not None]) != EXPECTED_ESTIMATE_MAPPED_ROWS:
        raise ReconciliationError("mapped estimate-row count mismatch")
    if len(null_estimate_refs) != EXPECTED_ESTIMATE_NULL_ROWS:
        raise ReconciliationError("null Working-ID estimate-row count mismatch")

    # Divergence artifact stable source references are indexed if present.
    divergence_data = divergence.get("divergenceEstimates", {})
    for phylogeny_id, nodes in divergence_data.items():
        if phylogeny_id != "phylo_working_314":
            continue
        for working_id, estimates in nodes.items():
            if not isinstance(estimates, list):
                raise ReconciliationError(
                    f"divergence estimates for {working_id} are not a list"
                )
            for estimate in estimates:
                source_id = estimate.get("sourceId")
                if isinstance(source_id, str):
                    ref = f"divergence-estimates.json::{working_id}::{source_id}"
                    estimate_refs_by_node[working_id].append(ref)
                    divergence_refs.add(ref)

    candidate_ids = {
        item["node_id"]
        for item in correspondence["documented_review_candidates"]
    }
    relevant_ids = evidence_ids | estimate_ids | candidate_ids
    if len(relevant_ids) != EXPECTED_INTERNAL_IDS:
        raise ReconciliationError(
            f"expected {EXPECTED_INTERNAL_IDS} relevant Working IDs, got {len(relevant_ids)}"
        )

    taxonomy_refs_by_node = defaultdict(list)
    for working_id, node_record in correspondence["nodes"].items():
        for correspondence_record in node_record["correspondences"]:
            taxonomy_refs_by_node[working_id].append(
                f"node-correspondence-evidence.json::{correspondence_record['evidence_id']}"
            )
        for non_exact in correspondence["non_exact_findings"]:
            if non_exact.get("mrca_node_id") == working_id:
                taxonomy_refs_by_node[working_id].append(
                    f"node-correspondence-evidence.json::{non_exact['evidence_id']}"
                )

    records = []
    for working_id in sorted(relevant_ids):
        if working_id not in working_nodes:
            raise ReconciliationError(
                f"relevant Working 314 ID missing from hypothesis: {working_id}"
            )

        source_mapping = source_map_nodes.get(working_id)
        direct_full_id = None
        direct_status = "unresolved"
        direct_source_path = None
        direct_provenance = {
            "source": "working-314/source-node-map.json",
            "source_sha256": next(
                item["sha256"]
                for item in inputs
                if item["relative_path"] == "working-314/source-node-map.json"
            ),
        }
        if source_mapping is not None:
            direct_source_path = source_mapping["source_path"]
            full_node = full_by_path.get(direct_source_path)
            if full_node is not None:
                direct_full_id = full_node["persistent_id"]
                direct_status = "exact_source_path"

        working_terminal_ids = working_descendants[working_id]
        if all(
            working_terminal in terminal_full_ids
            for working_terminal in working_terminal_ids
        ):
            full_terminal_ids = {
                terminal_full_ids[working_terminal]
                for working_terminal in working_terminal_ids
                if working_terminal in terminal_full_ids
            }
        else:
            full_terminal_ids = set()

        if working_nodes[working_id]["type"] == "terminal":
            raise ReconciliationError(
                f"internal reconciliation unexpectedly received terminal: {working_id}"
            )
        if not full_terminal_ids:
            relationship_class = "unresolved"
            sampled_mrca_id = None
            candidate_ids = []
        else:
            exact_matches = exact_by_descendant_set.get(
                frozenset(full_terminal_ids),
                [],
            )
            if len(exact_matches) > 1:
                relationship_class = "multiple_exact_matches"
                sampled_mrca_id = full_mrca(full_terminal_ids)
                candidate_ids = sorted(exact_matches)
            elif len(exact_matches) == 1:
                relationship_class = "exact_descendant_set_match"
                sampled_mrca_id = full_mrca(full_terminal_ids)
                candidate_ids = exact_matches
            else:
                sampled_mrca_id = full_mrca(full_terminal_ids)
                candidate_ids = [sampled_mrca_id] if sampled_mrca_id else []
                if sampled_mrca_id is not None:
                    mr_descendants = full_descendants[sampled_mrca_id]
                    relationship_class = (
                        "full_tree_mrca_with_extra_descendants"
                        if mr_descendants - full_terminal_ids
                        else "ambiguous_mrca"
                    )
                else:
                    relationship_class = "unresolved"

        mr_descendant_count = (
            len(full_descendants[sampled_mrca_id])
            if sampled_mrca_id is not None
            else None
        )
        additional_count = (
            mr_descendant_count - len(full_terminal_ids)
            if mr_descendant_count is not None
            else None
        )

        candidate_descendant_counts = [
            len(full_descendants[candidate_id])
            for candidate_id in candidate_ids
        ]

        records.append({
            "workingNodeId": working_id,
            "directSourcePathMapping": {
                "fullTreePersistentNodeId": direct_full_id,
                "sourcePath": direct_source_path,
                "mappingStatus": direct_status,
                "provenance": direct_provenance,
                "reviewStatus": "candidate",
            },
            "sampledMrcaRelationship": {
                "fullTreeMrcaPersistentNodeId": sampled_mrca_id,
                "workingSampledDescendantCount": len(full_terminal_ids),
                "fullTreeMrcaDescendantCount": mr_descendant_count,
                "additionalFullTreeDescendantCount": additional_count,
                "relationshipClass": relationship_class,
                "limitation": "MRCA of the Working 314 sampled descendants only; not proof of a complete taxonomic group or crown/stem identity.",
                "reviewStatus": "candidate",
            },
            "exactDescendantSetMatches": [
                {
                    "fullTreePersistentNodeId": candidate_id,
                    "matchingDescendantCount": candidate_descendant_counts[index],
                    "relationshipClass": (
                        "multiple_exact_matches"
                        if len(candidate_ids) > 1
                        else "exact_descendant_set_match"
                    ),
                    "reviewStatus": "candidate",
                }
                for index, candidate_id in enumerate(candidate_ids)
                if relationship_class in (
                    "exact_descendant_set_match",
                    "multiple_exact_matches",
                )
            ],
            "taxonomyEvidenceRefs": sorted(set(taxonomy_refs_by_node[working_id])),
            "estimateEvidenceRefs": sorted(set(estimate_refs_by_node[working_id])),
            "reviewStatus": "candidate",
        })

    pan_id = "ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0_1"
    pan = next(record for record in records if record["workingNodeId"] == pan_id)
    pan_direct = pan["directSourcePathMapping"]["fullTreePersistentNodeId"]
    pan_exact = pan["exactDescendantSetMatches"]
    if pan_direct != "pe:phylogeny-node:d91766be-cfd7-4fca-9559-7e46328b3bf8":
        raise ReconciliationError(
            f"Pan unary direct source-path relationship mismatch: got {pan_direct}"
        )
    if not pan_exact or pan_exact[0]["fullTreePersistentNodeId"] != "pe:phylogeny-node:40c6e9a8-b825-4ef0-8d2a-f9a7b6dd17f9":
        raise ReconciliationError(
            f"Pan unary exact descendant-set relationship mismatch: got {pan_exact}"
        )

    if len(records) != EXPECTED_INTERNAL_IDS:
        raise ReconciliationError(
            f"expected {EXPECTED_INTERNAL_IDS} reconciliation records, got {len(records)}"
        )

    class_counts = Counter(
        record["sampledMrcaRelationship"]["relationshipClass"]
        for record in records
    )
    exact_match_record_count = sum(
        len(record["exactDescendantSetMatches"])
        for record in records
    )
    taxonomy_ref_count = sum(
        len(record["taxonomyEvidenceRefs"])
        for record in records
    )
    estimate_ref_count = sum(
        len(record["estimateEvidenceRefs"])
        for record in records
    )

    if correspondence["review_decisions"] != []:
        raise ReconciliationError(
            "existing correspondence evidence unexpectedly contains review decisions"
        )
    if len(divergence_refs) == 0:
        raise ReconciliationError("divergence-estimates artifact has no source refs")

    summary = {
        "terminalCount": len(terminal_mappings),
        "terminalUniqueMappings": len(set(terminal_full_id_values)),
        "terminalUnmatchedCount": 0,
        "terminalDuplicateCount": 0,
        "terminalAmbiguousCount": 0,
        "internalNodeCount": len(records),
        "relationshipClassCounts": dict(sorted(class_counts.items())),
        "exactDescendantMatchRecordCount": exact_match_record_count,
        "taxonomyEvidenceRefCount": taxonomy_ref_count,
        "estimateEvidenceRefCount": estimate_ref_count,
        "estimateRowCount": len(estimate_rows),
        "estimateMappedRowCount": len(
            [row for row in estimate_rows if row.get("working_node_id") is not None]
        ),
        "estimateNullWorkingNodeRowCount": len(null_estimate_refs),
        "correspondenceGroupCount": correspondence["method"]["evaluated_group_count"],
    }

    artifact = {
        "schema": SCHEMA_ARTIFACT,
        "pipelineVersion": PIPELINE_VERSION,
        "tt6SourceSha256": TT6_SHA256,
        "reviewStatus": "candidate",
        "reviewDecisions": [],
        "terminalMappings": terminal_mappings,
        "internalNodeRecords": records,
        "estimateTrace": {
            "inventoryRowCount": len(estimate_rows),
            "mappedWorkingNodeRowCount": len(
                [row for row in estimate_rows if row.get("working_node_id") is not None]
            ),
            "nullWorkingNodeRowCount": len(null_estimate_refs),
            "nullWorkingNodeEstimateRefs": sorted(null_estimate_refs),
        },
        "taxonomyEvidenceSummary": {
            "groupCount": correspondence["method"]["evaluated_group_count"],
            "correspondenceRefCount": sum(
                len(record["taxonomyEvidenceRefs"])
                for record in records
            ),
        },
        "summary": summary,
    }
    return artifact


def scientific_content_hash(artifact: dict) -> str:
    scientific = {
        "schema": artifact["schema"],
        "pipelineVersion": artifact["pipelineVersion"],
        "tt6SourceSha256": artifact["tt6SourceSha256"],
        "reviewStatus": artifact["reviewStatus"],
        "reviewDecisions": artifact["reviewDecisions"],
        "terminalMappings": sorted(
            artifact["terminalMappings"],
            key=lambda record: record["workingTerminalId"],
        ),
        "internalNodeRecords": sorted(
            artifact["internalNodeRecords"],
            key=lambda record: record["workingNodeId"],
        ),
        "estimateTrace": artifact["estimateTrace"],
        "taxonomyEvidenceSummary": artifact["taxonomyEvidenceSummary"],
        "summary": artifact["summary"],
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
        tempfile.mkdtemp(
            prefix=f".{output_dir.name}.staging-",
            dir=output_dir.parent,
        )
    )
    backup = None
    try:
        for filename, document in documents.items():
            write_json_atomic(staging / filename, document)
        if output_dir.exists():
            backup = Path(
                tempfile.mkdtemp(
                    prefix=f".{output_dir.name}.backup-",
                    dir=output_dir.parent,
                )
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


def build_snapshot(repo_root: Path, output_dir: Path) -> dict:
    artifact = build_reconciliation(repo_root)
    scientific_hash = scientific_content_hash(artifact)
    manifest = {
        "schema": SCHEMA_MANIFEST,
        "pipelineVersion": PIPELINE_VERSION,
        "tt6SourceSha256": TT6_SHA256,
        "inputs": [],
        "scientificContentHash": scientific_hash,
        "buildTimestamp": utc_timestamp(),
        "operationalMetadataExcluded": ["buildTimestamp"],
    }
    manifest["inputs"] = verify_audited_inputs(repo_root)
    artifact["scientificContentHash"] = scientific_hash

    documents = {
        "working-314-reconciliation.json": artifact,
        "working-314-reconciliation-manifest.json": manifest,
    }
    artifacts = {}
    data_document = documents["working-314-reconciliation.json"]
    for filename, document in (
        ("working-314-reconciliation.json", data_document),
    ):
        data = canonical_json_bytes(document)
        artifacts[filename] = {
            "sizeBytes": len(data),
            "sha256": sha256_bytes(data),
        }
    manifest["artifacts"] = artifacts
    documents["working-314-reconciliation-manifest.json"] = manifest
    atomic_publish(output_dir, documents)
    return {
        "artifact": artifact,
        "manifest": manifest,
        "scientificContentHash": scientific_hash,
    }


def validate_snapshot(repo_root: Path, output_dir: Path) -> list[str]:
    required = [
        "working-314-reconciliation.json",
        "working-314-reconciliation-manifest.json",
    ]
    errors = []
    for filename in required:
        if not (output_dir / filename).is_file():
            errors.append(f"missing reconciliation artifact: {filename}")
    if errors:
        return errors
    try:
        artifact = read_json(output_dir / "working-314-reconciliation.json")
        manifest = read_json(
            output_dir / "working-314-reconciliation-manifest.json"
        )
        inputs = verify_audited_inputs(repo_root)
    except ReconciliationError as error:
        return [str(error)]

    if artifact.get("schema") != SCHEMA_ARTIFACT:
        errors.append("unexpected reconciliation schema")
    if artifact.get("pipelineVersion") != PIPELINE_VERSION:
        errors.append("unexpected reconciliation pipeline version")
    if artifact.get("tt6SourceSha256") != TT6_SHA256:
        errors.append("TT6 source checksum mismatch")
    if artifact.get("reviewStatus") != "candidate":
        errors.append("artifact contains non-candidate review status")
    if artifact.get("reviewDecisions") != []:
        errors.append("artifact invented review decisions")

    terminal_mappings = artifact.get("terminalMappings", [])
    if len(terminal_mappings) != 314:
        errors.append(f"terminal mapping count mismatch: {len(terminal_mappings)}")
    terminal_ids = [
        mapping["fullTreeTerminalId"]
        for mapping in terminal_mappings
        if isinstance(mapping, dict)
    ]
    if len(set(terminal_ids)) != len(terminal_ids):
        errors.append("duplicate full-tree terminal mappings")
    if any(
        mapping.get("mappingStatus") != "exact_source_path"
        for mapping in terminal_mappings
    ):
        errors.append("non-exact terminal mapping in terminalMappings")

    records = artifact.get("internalNodeRecords", [])
    if len(records) != 179:
        errors.append(f"internal reconciliation count mismatch: {len(records)}")
    record_ids = [record["workingNodeId"] for record in records]
    if len(set(record_ids)) != len(record_ids):
        errors.append("duplicate Working 314 internal reconciliation IDs")

    full_nodes = read_json(repo_root / "data/full-tree/nodes.json")["entries"]
    full_ids = {node["persistent_id"] for node in full_nodes}
    for record in records:
        direct = record["directSourcePathMapping"]
        direct_id = direct["fullTreePersistentNodeId"]
        if direct_id is not None and direct_id not in full_ids:
            errors.append(
                f"direct full-tree ID missing: {record['workingNodeId']}"
            )
        mrca = record["sampledMrcaRelationship"]
        mrca_id = mrca["fullTreeMrcaPersistentNodeId"]
        if mrca_id is not None and mrca_id not in full_ids:
            errors.append(
                f"MRCA full-tree ID missing: {record['workingNodeId']}"
            )
        for match in record["exactDescendantSetMatches"]:
            if match["fullTreePersistentNodeId"] not in full_ids:
                errors.append(
                    f"exact-match full-tree ID missing: {record['workingNodeId']}"
                )
            if match["reviewStatus"] != "candidate":
                errors.append(
                    f"exact match not candidate: {record['workingNodeId']}"
                )

    estimate_trace = artifact.get("estimateTrace", {})
    if estimate_trace.get("inventoryRowCount") != 920:
        errors.append("estimate inventory row count mismatch")
    if estimate_trace.get("mappedWorkingNodeRowCount") != 747:
        errors.append("mapped estimate-row count mismatch")
    if estimate_trace.get("nullWorkingNodeRowCount") != 173:
        errors.append("null-ID estimate-row count mismatch")

    recomputed = scientific_content_hash(artifact)
    if manifest.get("scientificContentHash") != recomputed:
        errors.append("scientific-content hash mismatch")
    if (
        not isinstance(manifest.get("scientificContentHash"), str)
        or len(manifest["scientificContentHash"]) != 64
        or any(
            char not in "0123456789abcdef"
            for char in manifest["scientificContentHash"]
        )
    ):
        errors.append("invalid scientific-content hash")

    if manifest.get("inputs") != inputs:
        errors.append("manifest input manifest mismatch")
    artifacts = manifest.get("artifacts")
    if not isinstance(artifacts, dict):
        errors.append("artifact checksum manifest missing")
    else:
        for filename, expected in artifacts.items():
            path = output_dir / filename
            if not path.is_file():
                errors.append(f"missing artifact: {filename}")
                continue
            if path.stat().st_size != expected.get("sizeBytes"):
                errors.append(f"artifact size mismatch: {filename}")
            if sha256_file(path) != expected.get("sha256"):
                errors.append(f"artifact checksum mismatch: {filename}")
    return errors


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Build or validate the Working 314/full-tree reconciliation."
    )
    parser.add_argument("--validate", action="store_true")
    parser.add_argument(
        "--repo",
        default=".",
    )
    parser.add_argument(
        "--output",
        default="data/full-tree/working-314-reconciliation",
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _argument_parser().parse_args(argv)
    repo_root = Path(args.repo).resolve()
    output_dir = Path(args.output)
    if not output_dir.is_absolute():
        output_dir = repo_root / output_dir
    try:
        if args.validate:
            errors = validate_snapshot(repo_root, output_dir)
            if errors:
                print("Working 314 reconciliation validation failed:", file=sys.stderr)
                for error in errors:
                    print(f"  - {error}", file=sys.stderr)
                return 1
            print("Working 314 reconciliation validation passed")
            return 0
        result = build_snapshot(repo_root, output_dir)
    except ReconciliationError as error:
        print(f"Working 314 reconciliation error: {error}", file=sys.stderr)
        return 1
    print(
        f"built Working 314 reconciliation: "
        f"{len(result['artifact']['internalNodeRecords'])} internal nodes"
    )
    print(
        f"scientificContentHash: {result['scientificContentHash']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

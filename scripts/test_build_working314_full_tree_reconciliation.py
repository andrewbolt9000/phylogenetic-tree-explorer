import json
from pathlib import Path

import pytest

from pipeline import build_working314_full_tree_reconciliation as reconcile


def repo_root():
    return Path(__file__).resolve().parents[1]


def load_production_artifact():
    root = repo_root()
    return json.loads(
        (root / "data/full-tree/working-314-reconciliation/working-314-reconciliation.json").read_text()
    )


def test_terminal_mappings_are_unique_and_exact():
    artifact = load_production_artifact()
    mappings = artifact["terminalMappings"]
    assert len(mappings) == 314
    assert len({mapping["workingTerminalId"] for mapping in mappings}) == 314
    assert len({mapping["fullTreeTerminalId"] for mapping in mappings}) == 314
    assert all(
        mapping["mappingStatus"] == "exact_source_path"
        for mapping in mappings
    )


def test_internal_union_is_exact_and_pan_is_preserved():
    artifact = load_production_artifact()
    records = artifact["internalNodeRecords"]
    assert len(records) == 179
    assert len({record["workingNodeId"] for record in records}) == 179

    pan_id = "ancestor_working_1_0_0_1_1_0_1_1_1_0_1_0_1_0_1_0_1"
    pan = next(
        record for record in records
        if record["workingNodeId"] == pan_id
    )
    assert pan["directSourcePathMapping"]["fullTreePersistentNodeId"] == (
        "pe:phylogeny-node:d91766be-cfd7-4fca-9559-7e46328b3bf8"
    )
    assert pan["exactDescendantSetMatches"][0]["fullTreePersistentNodeId"] == (
        "pe:phylogeny-node:40c6e9a8-b825-4ef0-8d2a-f9a7b6dd17f9"
    )


def test_estimate_and_review_guarantees():
    artifact = load_production_artifact()
    trace = artifact["estimateTrace"]
    assert trace["inventoryRowCount"] == 920
    assert trace["mappedWorkingNodeRowCount"] == 747
    assert trace["nullWorkingNodeRowCount"] == 173
    assert artifact["reviewDecisions"] == []
    assert artifact["reviewStatus"] == "candidate"
    assert all(
        record["reviewStatus"] == "candidate"
        for record in artifact["internalNodeRecords"]
    )


def test_all_reconciliation_full_tree_ids_exist():
    root = repo_root()
    artifact = load_production_artifact()
    full_nodes = json.loads(
        (root / "data/full-tree/nodes.json").read_text()
    )["entries"]
    full_ids = {node["persistent_id"] for node in full_nodes}
    for terminal in artifact["terminalMappings"]:
        assert terminal["fullTreeTerminalId"] in full_ids
    for record in artifact["internalNodeRecords"]:
        direct = record["directSourcePathMapping"]["fullTreePersistentNodeId"]
        assert direct is None or direct in full_ids
        mrca = record["sampledMrcaRelationship"]["fullTreeMrcaPersistentNodeId"]
        assert mrca is None or mrca in full_ids
        for match in record["exactDescendantSetMatches"]:
            assert match["fullTreePersistentNodeId"] in full_ids


def test_standalone_validator_passes():
    root = repo_root()
    output = root / "data/full-tree/working-314-reconciliation"
    assert reconcile.validate_snapshot(root, output) == []


def test_deterministic_hash_and_manifest():
    root = repo_root()
    artifact = load_production_artifact()
    manifest = json.loads(
        (
            root
            / "data/full-tree/working-314-reconciliation"
            / "working-314-reconciliation-manifest.json"
        ).read_text()
    )
    assert reconcile.scientific_content_hash(artifact) == manifest["scientificContentHash"]
    assert len(manifest["scientificContentHash"]) == 64


def test_relationship_counts_and_no_multiple_exact_matches():
    artifact = load_production_artifact()
    counts = artifact["summary"]["relationshipClassCounts"]
    assert counts["exact_descendant_set_match"] == 10
    assert counts["full_tree_mrca_with_extra_descendants"] == 169
    assert "multiple_exact_matches" not in counts
    assert "ambiguous_mrca" not in counts
    assert "unresolved" not in counts


def test_evidence_reference_sources_and_estimate_trace():
    root = repo_root()
    artifact = load_production_artifact()
    assert artifact["taxonomyEvidenceSummary"]["groupCount"] == 607
    assert artifact["estimateTrace"]["inventoryRowCount"] == 920
    assert artifact["estimateTrace"]["mappedWorkingNodeRowCount"] == 747
    assert artifact["estimateTrace"]["nullWorkingNodeRowCount"] == 173

    correspondence = json.loads(
        (root / "data/working-314/node-correspondence-evidence.json").read_text()
    )
    evidence_ids = {
        item["evidence_id"]
        for record in correspondence["nodes"].values()
        for item in record["correspondences"]
    }
    evidence_ids |= {
        item["evidence_id"]
        for item in correspondence["non_exact_findings"]
    }
    for record in artifact["internalNodeRecords"]:
        for ref in record["taxonomyEvidenceRefs"]:
            evidence_id = ref.split("::", 1)[1]
            assert evidence_id in evidence_ids


def test_audited_checksum_mismatch_fails(monkeypatch):
    monkeypatch.setitem(
        reconcile.AUDITED_CHECKSUMS,
        "working-314/hypothesis.json",
        "0" * 64,
    )
    with pytest.raises(reconcile.ReconciliationError, match="input checksum mismatch"):
        reconcile.verify_audited_inputs(repo_root())

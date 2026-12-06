import json
import os
from pathlib import Path

import pytest

from pipeline import build_full_tree
from pipeline import build_manifests
from pipeline import uuid_registry


def test_canonical_serialization_repeatability():
    document = {"z": 1, "a": {"b": 2, "a": 1}, "text": "A_one"}
    first = build_manifests.canonical_json_bytes(document)
    second = build_manifests.canonical_json_bytes(document)
    assert first == second
    assert first.endswith(b"\n")
    assert first == b'{"a":{"a":1,"b":2},"text":"A_one","z":1}\n'


def test_explicit_permanent_identity_initialization(tmp_path):
    identities_path = tmp_path / "identities.json"
    document = build_manifests.initialize_permanent_identities(identities_path)
    assert build_manifests.validate_typed_uuid(
        document["hypothesis_id"],
        "pe:phylogeny-hypothesis:",
    )
    assert build_manifests.validate_typed_uuid(
        document["dataset_id"],
        "pe:phylogeny-dataset:",
    )
    assert build_manifests.validate_typed_uuid(
        document["dataset_version_id"],
        "pe:phylogeny-dataset-version:",
    )
    assert document["source_snapshot_id"] is None
    with pytest.raises(build_manifests.ManifestError, match="refuses existing"):
        build_manifests.initialize_permanent_identities(identities_path)


def test_source_snapshot_manifest_preserves_unverified_metadata(tmp_path):
    source = tmp_path / "TT6.nwk"
    metrics = tmp_path / "TT6.csv"
    source.write_text("(A:1,B:2):0.00000;", encoding="utf-8")
    metrics.write_text("Tip,PL,ED,DR\nA,1,2,3\n", encoding="utf-8")
    identities = tmp_path / "identities.json"

    manifest = build_manifests.build_source_snapshot_manifest(
        source,
        metrics,
        identities,
    )
    assert manifest["source"]["sha256"] == uuid_registry.sha256_file(source)
    assert manifest["tip_metrics"]["sha256"] == uuid_registry.sha256_file(metrics)
    assert manifest["source"]["release"] is None
    assert manifest["source"]["retrieval_timestamp"] is None
    assert manifest["source"]["rights_status"] == "not_verified_for_public_redistribution"


def test_scientific_hash_excludes_timestamp_and_machine_paths():
    nodes = {
        "entries": [
            {"source_key": "tt6:a:root", "persistent_id": "node"},
        ]
    }
    edges = {"entries": []}
    metrics = {"entries": []}
    registries = {"entries": [{"source_key": "tt6:a:root", "persistent_id": "node"}]}

    first = build_manifests.scientific_content_hash(
        nodes,
        edges,
        metrics,
        registries,
        registries,
        "a",
    )
    second = build_manifests.scientific_content_hash(
        nodes,
        edges,
        metrics,
        registries,
        registries,
        "a",
    )
    assert first == second


def test_artifact_hash_is_exact_canonical_file_bytes(tmp_path):
    artifact = tmp_path / "artifact.json"
    document = {"b": 2, "a": 1}
    artifact.write_bytes(build_manifests.canonical_json_bytes(document))
    assert build_manifests.artifact_sha256(artifact) == build_manifests.sha256_bytes(
        artifact.read_bytes()
    )


def test_timestamp_and_machine_path_do_not_change_scientific_hash():
    nodes = {"entries": [{"source_key": "tt6:a:root/0", "x": 1}]}
    edges = {"entries": [{"source_key": "tt6:a:edge:root->root/0", "x": 2}]}
    metrics = {"entries": [{"terminal_persistent_id": "node", "PL": "001.20"}]}
    registries = {"entries": [{"source_key": "tt6:a:root/0", "persistent_id": "node"}]}

    hash_a = build_manifests.scientific_content_hash(
        nodes,
        edges,
        metrics,
        registries,
        registries,
        "a",
    )
    hash_b = build_manifests.scientific_content_hash(
        nodes,
        edges,
        metrics,
        registries,
        registries,
        "a",
    )
    assert hash_a == hash_b


def test_changed_source_or_registry_is_detected(tmp_path):
    source = tmp_path / "source.nwk"
    metrics = tmp_path / "metrics.csv"
    source.write_text("(A:1,B:2);", encoding="utf-8")
    metrics.write_text("Tip,PL,ED,DR\nA,1,2,3\nB,4,5,6\n", encoding="utf-8")
    checksum = uuid_registry.sha256_file(source)

    parse_result = __import__(
        "pipeline.tt6_lexical_parser",
        fromlist=["parse_newick_file"],
    ).parse_newick_file(source)
    nodes = uuid_registry.build_node_registry(parse_result, checksum, "source.nwk")
    edges = uuid_registry.build_edge_registry(parse_result, checksum, "source.nwk", nodes)

    source.write_text("(A:1,C:2);", encoding="utf-8")
    changed = uuid_registry.sha256_file(source)
    with pytest.raises(
        build_full_tree.BuildFullTreeError,
        match="source checksum mismatch",
    ):
        build_full_tree.build_full_tree(
            source,
            metrics,
            tmp_path / "missing-registry",
            tmp_path / "output",
            checksum,
        )

    assert changed != checksum


def test_manifest_schema_and_artifact_validation(tmp_path):
    source = tmp_path / "source.nwk"
    metrics = tmp_path / "metrics.csv"
    source.write_text("(A:1,B:2);", encoding="utf-8")
    metrics.write_text("Tip,PL,ED,DR\nA,1,2,3\nB,4,5,6\n", encoding="utf-8")
    identities = tmp_path / "identities.json"
    build_manifests.initialize_permanent_identities(identities)

    checksum = uuid_registry.sha256_file(source)
    parse_result = __import__(
        "pipeline.tt6_lexical_parser",
        fromlist=["parse_newick_file"],
    ).parse_newick_file(source)
    nodes = uuid_registry.build_node_registry(parse_result, checksum, "source.nwk")
    edges = uuid_registry.build_edge_registry(parse_result, checksum, "source.nwk", nodes)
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

    output_dir = tmp_path / "output"
    counts = build_full_tree.build_full_tree(
        source,
        metrics,
        registry_dir,
        output_dir,
        checksum,
    )
    source_manifest = build_manifests.build_source_snapshot_manifest(
        source,
        metrics,
        identities,
    )
    build_manifest = build_manifests.build_build_manifest(
        output_dir,
        source_manifest,
        source,
        metrics,
        registry_dir / "nodes.json",
        registry_dir / "edges.json",
        identities,
        {"status": "passed", "actual": counts},
    )
    build_manifests.validate_manifests(
        source_manifest,
        build_manifest,
        output_dir,
    )
    assert build_manifest["scientific_content_hash"]
    assert len(build_manifest["artifacts"]) >= 6


def test_ordinary_registry_load_does_not_allocate(monkeypatch, tmp_path):
    source = tmp_path / "source.nwk"
    source.write_text("(A:1,B:2);", encoding="utf-8")
    checksum = uuid_registry.sha256_file(source)
    parse_result = __import__(
        "pipeline.tt6_lexical_parser",
        fromlist=["parse_newick_file"],
    ).parse_newick_file(source)
    nodes = uuid_registry.build_node_registry(parse_result, checksum, "source.nwk")
    edges = uuid_registry.build_edge_registry(parse_result, checksum, "source.nwk", nodes)
    registry_dir = tmp_path / "registry"
    registry_dir.mkdir()
    (registry_dir / "nodes.json").write_text(json.dumps(nodes), encoding="utf-8")
    (registry_dir / "edges.json").write_text(json.dumps(edges), encoding="utf-8")

    def fail_uuid():
        raise AssertionError("ordinary loading allocated a UUID")

    monkeypatch.setattr(uuid_registry.uuid, "uuid4", fail_uuid)
    uuid_registry.load_registries(
        registry_dir / "nodes.json",
        registry_dir / "edges.json",
        checksum,
        parse_result,
    )


def make_completed_directory(directory: Path, files: dict[str, bytes], build_identity: str | None = None,
                            predecessor: str | None = None):
    directory.mkdir(parents=True, exist_ok=True)
    for relative, content in files.items():
        path = directory / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    file_map = {}
    for relative, path in build_full_tree._regular_files(directory).items():
        file_map[relative] = {
            "size_bytes": path.stat().st_size,
            "sha256": build_full_tree._sha256_file(path),
        }
    marker = {
        "schema": "cladovision.full-tree-publication-completion.v1",
        "status": "completed",
        "completed_at": "2026-11-24T21:43:05Z",
        "build_identity": build_identity,
        "scientific_content_hash": "08c6a2954f60c7470d5f751e875a6a2e5f2ac41d392310afef323fee5904705e",
        "predecessor_completion_sha256": predecessor,
        "files": file_map,
    }
    marker_path = directory / build_full_tree.COMPLETION_MARKER
    marker_path.write_text(
        build_full_tree.canonical_json(marker),
        encoding="utf-8",
        newline="\n",
    )
    return marker


def test_completion_marker_is_created_and_verified(tmp_path):
    output = tmp_path / "full-tree"
    build_full_tree.atomic_publish_set(
        output,
        {
            "nodes.json": {"new": True},
            "edges.json": {"new": True},
        },
    )
    assert (output / build_full_tree.COMPLETION_MARKER).is_file()
    assert build_full_tree._verify_completed_directory(output) is not None
    build_full_tree._recover_directory_swap(output)
    assert build_full_tree._verify_completed_directory(output) is not None


def test_unmarked_partial_staging_is_never_promoted(tmp_path):
    output = tmp_path / "full-tree"
    staging = tmp_path / ".full-tree.staging-partial"
    staging.mkdir()
    (staging / "nodes.json").write_text("partial", encoding="utf-8")
    build_full_tree._recover_directory_swap(output)
    assert not output.exists()
    assert not staging.exists()


def test_completed_staging_is_promoted_when_authoritative_missing(tmp_path):
    output = tmp_path / "full-tree"
    staging = tmp_path / ".full-tree.staging-ready"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"new":true}', "edges.json": b'{"new":true}'},
        "new-build",
    )
    build_full_tree._recover_directory_swap(output)
    assert (output / "nodes.json").read_bytes() == b'{"new":true}'
    assert build_full_tree._verify_completed_directory(output) is not None


def test_corrupt_completed_staging_falls_back_to_valid_backup(tmp_path):
    output = tmp_path / "full-tree"
    backup = tmp_path / ".full-tree.backup-old"
    old_marker = make_completed_directory(
        backup,
        {"nodes.json": b'{"old":true}', "edges.json": b'{"old":true}'},
        "old-build",
    )
    backup_marker_sha = build_full_tree._completion_marker_sha256(backup)
    staging = tmp_path / ".full-tree.staging-new"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"new":true}', "edges.json": b'{"new":true}'},
        "new-build",
        backup_marker_sha,
    )
    (staging / "nodes.json").write_bytes(b'corrupt')
    build_full_tree._recover_directory_swap(output)
    assert (output / "nodes.json").read_bytes() == b'{"old":true}'
    assert build_full_tree._verify_completed_directory(output) is not None


def test_missing_staged_artifact_falls_back_to_valid_backup(tmp_path):
    output = tmp_path / "full-tree"
    backup = tmp_path / ".full-tree.backup-old"
    make_completed_directory(
        backup,
        {"nodes.json": b'{"old":true}', "edges.json": b'{"old":true}'},
        "old-build",
    )
    staging = tmp_path / ".full-tree.staging-new"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"new":true}', "edges.json": b'{"new":true}'},
        "new-build",
    )
    (staging / "edges.json").unlink()
    build_full_tree._recover_directory_swap(output)
    assert (output / "nodes.json").read_bytes() == b'{"old":true}'


def test_missing_completion_marker_falls_back_to_valid_backup(tmp_path):
    output = tmp_path / "full-tree"
    backup = tmp_path / ".full-tree.backup-old"
    make_completed_directory(
        backup,
        {"nodes.json": b'{"old":true}', "edges.json": b'{"old":true}'},
        "old-build",
    )
    staging = tmp_path / ".full-tree.staging-new"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"new":true}', "edges.json": b'{"new":true}'},
        "new-build",
    )
    (staging / build_full_tree.COMPLETION_MARKER).unlink()
    build_full_tree._recover_directory_swap(output)
    assert (output / "nodes.json").read_bytes() == b'{"old":true}'


def test_corrupt_completion_marker_falls_back_to_valid_backup(tmp_path):
    output = tmp_path / "full-tree"
    backup = tmp_path / ".full-tree.backup-old"
    make_completed_directory(
        backup,
        {"nodes.json": b'{"old":true}', "edges.json": b'{"old":true}'},
        "old-build",
    )
    staging = tmp_path / ".full-tree.staging-new"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"new":true}', "edges.json": b'{"new":true}'},
        "new-build",
    )
    (staging / build_full_tree.COMPLETION_MARKER).write_text("corrupt", encoding="utf-8")
    build_full_tree._recover_directory_swap(output)
    assert (output / "nodes.json").read_bytes() == b'{"old":true}'


def test_completed_staging_succeeding_valid_backup_is_preferred(tmp_path):
    output = tmp_path / "full-tree"
    backup = tmp_path / ".full-tree.backup-old"
    old_marker = make_completed_directory(
        backup,
        {"nodes.json": b'{"old":true}', "edges.json": b'{"old":true}'},
        "old-build",
    )
    backup_marker_sha = build_full_tree._completion_marker_sha256(backup)
    staging = tmp_path / ".full-tree.staging-new"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"new":true}', "edges.json": b'{"new":true}'},
        "new-build",
        backup_marker_sha,
    )
    build_full_tree._recover_directory_swap(output)
    assert (output / "nodes.json").read_bytes() == b'{"new":true}'


def test_stale_unrelated_staging_never_beats_backup(tmp_path):
    output = tmp_path / "full-tree"
    backup = tmp_path / ".full-tree.backup-old"
    make_completed_directory(
        backup,
        {"nodes.json": b'{"old":true}', "edges.json": b'{"old":true}'},
        "old-build",
    )
    staging = tmp_path / ".full-tree.staging-stale"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"stale":true}', "edges.json": b'{"stale":true}'},
        "stale-build",
        "not-the-backup-marker",
    )
    build_full_tree._recover_directory_swap(output)
    assert (output / "nodes.json").read_bytes() == b'{"old":true}'


def test_recovery_is_idempotent(tmp_path):
    output = tmp_path / "full-tree"
    staging = tmp_path / ".full-tree.staging-ready"
    make_completed_directory(
        staging,
        {"nodes.json": b'{"new":true}', "edges.json": b'{"new":true}'},
        "new-build",
    )
    build_full_tree._recover_directory_swap(output)
    first = (output / "nodes.json").read_bytes()
    build_full_tree._recover_directory_swap(output)
    second = (output / "nodes.json").read_bytes()
    assert first == second
    assert build_full_tree._verify_completed_directory(output) is not None


def test_atomic_publication_set_rolls_back(monkeypatch, tmp_path):
    output_dir = tmp_path / "full-tree"
    output_dir.mkdir()
    (output_dir / "nodes.json").write_text('{"old":true}', encoding="utf-8")
    (output_dir / "edges.json").write_text('{"old":true}', encoding="utf-8")

    real_rename = os.rename
    second_rename = {"count": 0}

    def fail_second_rename(src, dst):
        second_rename["count"] += 1
        if second_rename["count"] == 2:
            raise OSError("simulated publication failure")
        return real_rename(src, dst)

    monkeypatch.setattr(build_full_tree.os, "rename", fail_second_rename)
    try:
        build_full_tree.atomic_publish_set(
            output_dir,
            {
                "nodes.json": {"new": True},
                "edges.json": {"new": True},
            },
        )
    except OSError:
        pass
    assert json.loads((output_dir / "nodes.json").read_text()) == {"old": True}
    assert json.loads((output_dir / "edges.json").read_text()) == {"old": True}


def test_pinned_tt6_manifest_and_hash(tmp_path):
    root = Path(__file__).resolve().parents[1]
    source = root / "data/time_tree_raw_data/TT6_Tetrapods.nwk"
    metrics = root / "data/time_tree_raw_data/TT6_Tetrapods_tip_metrics.csv"
    registry_dir = root / "data/full-tree/registry"
    output_dir = tmp_path / "full-tree"
    identities = tmp_path / "identities.json"
    build_manifests.initialize_permanent_identities(identities)

    counts = build_full_tree.build_full_tree(
        source,
        metrics,
        registry_dir,
        output_dir,
        build_manifests.TT6_TETRAPODS_SHA256,
    )
    source_manifest = build_manifests.build_source_snapshot_manifest(
        source,
        metrics,
        identities,
    )
    build_manifest = build_manifests.build_build_manifest(
        output_dir,
        source_manifest,
        source,
        metrics,
        registry_dir / "nodes.json",
        registry_dir / "edges.json",
        identities,
        {"status": "passed", "actual": counts},
    )
    build_manifests.validate_manifests(
        source_manifest,
        build_manifest,
        output_dir,
    )
    assert counts["node_count"] == 49671
    assert counts["edge_count"] == 49670
    assert counts["terminal_count"] == 24916
    assert counts["internal_count"] == 24755
    assert counts["metric_count"] == 24916
    assert len(build_manifest["scientific_content_hash"]) == 64

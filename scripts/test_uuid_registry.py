import json
from pathlib import Path

import pytest

from pipeline import tt6_lexical_parser as parser
from pipeline import uuid_registry as registry


def write_source(tmp_path: Path, text: str) -> tuple[Path, str]:
    source = tmp_path / "source.nwk"
    source.write_text(text, encoding="utf-8")
    return source, registry.sha256_file(source)


def test_stable_source_key_generation():
    checksum = "a" * 64
    assert registry.node_source_key(checksum, ()) == f"tt6:{checksum}:root"
    assert registry.node_source_key(checksum, (0, 2)) == f"tt6:{checksum}:root/0/2"

    parent = registry.node_source_key(checksum, ())
    child = registry.node_source_key(checksum, (0,))
    assert registry.edge_source_key(checksum, parent, child) == (
        f"tt6:{checksum}:edge:root->root/0"
    )


def test_valid_uuid_v4_typed_ids_and_uniqueness():
    source = "(A:1,B:2);"
    result = parser.parse_newick(source)
    checksum = "b" * 64
    nodes = registry.build_node_registry(result, checksum, "source.nwk")
    edges = registry.build_edge_registry(result, checksum, "source.nwk", nodes)

    node_ids = [entry["persistent_id"] for entry in nodes["entries"]]
    edge_ids = [entry["persistent_id"] for entry in edges["entries"]]
    assert len(node_ids) == len(set(node_ids))
    assert len(edge_ids) == len(set(edge_ids))
    assert all(registry.validate_typed_uuid(item, registry.NODE_ID_PREFIX) for item in node_ids)
    assert all(registry.validate_typed_uuid(item, registry.EDGE_ID_PREFIX) for item in edge_ids)


def test_parent_child_endpoint_correspondence_and_root_edge():
    result = parser.parse_newick("((A:1,B:2):3,C:4):0.00000;")
    checksum = "c" * 64
    nodes = registry.build_node_registry(result, checksum, "source.nwk")
    edges = registry.build_edge_registry(result, checksum, "source.nwk", nodes)
    node_lookup = {
        entry["source_key"]: entry["persistent_id"]
        for entry in nodes["entries"]
    }

    assert len(edges["entries"]) == 4
    for entry in edges["entries"]:
        assert entry["parent_persistent_id"] == node_lookup[entry["parent_source_key"]]
        assert entry["child_persistent_id"] == node_lookup[entry["child_source_key"]]


def node_source(text: str, checksum: str) -> str:
    return f"tt6:{checksum}:{text}"


def test_successful_explicit_initialization(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    nodes, edges = registry.initialize_registries(source, registry_dir, checksum)

    assert len(nodes["entries"]) == 3
    assert len(edges["entries"]) == 2
    assert (registry_dir / "nodes.json").is_file()
    assert (registry_dir / "edges.json").is_file()


def test_refusal_to_overwrite_existing_registry(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)

    with pytest.raises(registry.RegistryError, match="already exists"):
        registry.initialize_registries(source, registry_dir, checksum)


def test_ordinary_loading_does_not_allocate(tmp_path, monkeypatch):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)

    def fail_uuid():
        raise AssertionError("ordinary loading allocated a UUID")

    monkeypatch.setattr(registry.uuid, "uuid4", fail_uuid)
    result = parser.parse_newick_file(source)
    loaded_nodes, loaded_edges = registry.load_registries(
        registry_dir / "nodes.json",
        registry_dir / "edges.json",
        checksum,
        result,
    )
    assert len(loaded_nodes["entries"]) == 3
    assert len(loaded_edges["entries"]) == 2


def test_missing_entry_fails(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2,C:3);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)
    node_path = registry_dir / "nodes.json"
    document = json.loads(node_path.read_text())
    document["entries"].pop()
    node_path.write_text(json.dumps(document), encoding="utf-8")

    result = parser.parse_newick_file(source)
    with pytest.raises(registry.RegistryError, match="node source-key coverage mismatch"):
        registry.load_registries(
            node_path,
            registry_dir / "edges.json",
            checksum,
            result,
        )


def test_duplicate_source_key_fails(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)
    node_path = registry_dir / "nodes.json"
    document = json.loads(node_path.read_text())
    document["entries"][1]["source_key"] = document["entries"][0]["source_key"]
    document["entries"][1]["structural_path"] = document["entries"][0]["structural_path"]
    node_path.write_text(json.dumps(document), encoding="utf-8")

    with pytest.raises(registry.RegistryError, match="duplicate node source key|inconsistent node source key"):
        registry.load_registries(
            node_path,
            registry_dir / "edges.json",
            checksum,
        )


def test_duplicate_persistent_id_fails(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)
    edge_path = registry_dir / "edges.json"
    document = json.loads(edge_path.read_text())
    document["entries"][1]["persistent_id"] = document["entries"][0]["persistent_id"]
    edge_path.write_text(json.dumps(document), encoding="utf-8")

    with pytest.raises(registry.RegistryError, match="duplicate edge persistent ID"):
        registry.load_registries(
            registry_dir / "nodes.json",
            edge_path,
            checksum,
        )


def test_malformed_typed_id_fails(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)
    node_path = registry_dir / "nodes.json"
    document = json.loads(node_path.read_text())
    document["entries"][0]["persistent_id"] = "pe:phylogeny-node:not-a-uuid"
    node_path.write_text(json.dumps(document), encoding="utf-8")

    with pytest.raises(registry.RegistryError, match="malformed node persistent ID"):
        registry.load_registries(
            node_path,
            registry_dir / "edges.json",
            checksum,
        )


def test_inconsistent_edge_endpoint_fails(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)
    edge_path = registry_dir / "edges.json"
    document = json.loads(edge_path.read_text())
    document["entries"][0]["parent_persistent_id"] = document["entries"][0]["child_persistent_id"]
    edge_path.write_text(json.dumps(document), encoding="utf-8")

    with pytest.raises(registry.RegistryError, match="inconsistent parent persistent ID"):
        registry.load_registries(
            registry_dir / "nodes.json",
            edge_path,
            checksum,
        )


def test_changed_source_checksum_fails(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)

    with pytest.raises(registry.RegistryError, match="source checksum differs"):
        registry.load_registries(
            registry_dir / "nodes.json",
            registry_dir / "edges.json",
            "d" * 64,
        )


def test_changed_initialized_source_file_fails(tmp_path):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"
    registry.initialize_registries(source, registry_dir, checksum)
    source.write_text("(A:1,C:2);", encoding="utf-8")

    with pytest.raises(registry.RegistryError, match="source checksum mismatch"):
        registry.initialize_registries(source, tmp_path / "other-registry", checksum)


def test_atomic_initialization_failure_leaves_no_registry(tmp_path, monkeypatch):
    source, checksum = write_source(tmp_path, "(A:1,B:2);")
    registry_dir = tmp_path / "registry"

    def fail_write(*args, **kwargs):
        raise OSError("simulated write failure")

    monkeypatch.setattr(registry, "_write_json", fail_write)
    with pytest.raises(OSError, match="simulated write failure"):
        registry.initialize_registries(source, registry_dir, checksum)
    assert not registry_dir.exists()
    assert not list(tmp_path.glob(".registry.staging-*"))


def test_pinned_tt6_initialization(tmp_path):
    source = (
        Path(__file__).resolve().parents[1]
        / "data"
        / "time_tree_raw_data"
        / "TT6_Tetrapods.nwk"
    )
    checksum = registry.sha256_file(source)
    assert checksum == registry.TT6_TETRAPODS_SHA256
    nodes, edges = registry.initialize_registries(source, tmp_path / "registry", checksum)
    assert len(nodes["entries"]) == 49671
    assert len(edges["entries"]) == 49670


def test_gymnosperms_initialization_uses_separate_namespace(tmp_path):
    source = (
        Path(__file__).resolve().parents[1]
        / "data"
        / "time_tree_raw_data"
        / "TT6_Gymnosperms.nwk"
    )
    checksum = registry.sha256_file(source)
    nodes, edges = registry.initialize_registries(
        source,
        tmp_path / "gymnosperms-registry",
        checksum,
        source_namespace="tt6-gymnosperms",
        expected_nodes=2004,
        expected_edges=2003,
    )
    assert len(nodes["entries"]) == 2004
    assert len(edges["entries"]) == 2003
    assert nodes["source"]["source_namespace"] == "tt6-gymnosperms"
    assert all(
        entry["source_key"].startswith(f"tt6-gymnosperms:{checksum}:")
        for entry in nodes["entries"]
    )

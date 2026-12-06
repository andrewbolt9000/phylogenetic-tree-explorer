import gzip
import json
from pathlib import Path

from build_col_base_browser_package import (
    DETAIL_BUCKETS,
    STRUCTURE_BUCKETS,
    bucket,
)


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "data/col-base-taxonomy-browser-v1"


def read_json(path: Path):
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf-8") as stream:
            return json.load(stream)
    return json.loads(path.read_text(encoding="utf-8"))


def test_component_index_preserves_all_forest_boundaries():
    index = read_json(PACKAGE / "component-index.json")
    components = index["components"]
    assert len(components) == 349
    assert sum(item["parentKind"] == "package_boundary" for item in components) == 1
    assert sum(item["parentKind"] == "known_missing_parent" for item in components) == 0
    assert (
        sum(item["parentKind"] == "unresolved_external_parent" for item in components)
        == 348
    )
    tetrapoda = next(item for item in components if item["name"] == "Tetrapoda")
    assert tetrapoda["placementCount"] == 141970
    assert tetrapoda["acceptedDescendantCount"] == 73574


def test_tetrapoda_root_payload_contains_only_immediate_children():
    index = read_json(PACKAGE / "component-index.json")
    tetrapoda = next(
        item for item in index["components"] if item["name"] == "Tetrapoda"
    )
    bucket_id = bucket(tetrapoda["componentId"], STRUCTURE_BUCKETS)
    payload = read_json(
        PACKAGE
        / "components"
        / tetrapoda["assetId"]
        / f"branch-{bucket_id:03d}.json.gz"
    )
    children = [
        record
        for record in payload["records"]
        if record["parentId"] == tetrapoda["componentId"]
    ]
    assert {record["label"] for record in children} == {
        "Amphibia",
        "Aves",
        "Mammalia",
        "Reptilia",
    }
    assert len(children) == tetrapoda["root"]["childCount"] == 4
    assert len(payload["records"]) < 1000


def test_deferred_details_keep_source_fields_and_synonym_links():
    index = read_json(PACKAGE / "component-index.json")
    amphibian = None
    for component in index["components"]:
        if component["name"] == "Tetrapoda":
            amphibian = next(
                item
                for item in read_json(
                    PACKAGE
                    / "components"
                    / component["assetId"]
                    / f"branch-{bucket(component['componentId'], STRUCTURE_BUCKETS):03d}.json.gz"
                )["records"]
                if item["label"] == "Amphibia"
            )
            break
    assert amphibian
    detail = read_json(
        PACKAGE
        / "details"
        / f"detail-{bucket(amphibian['id'], DETAIL_BUCKETS):03d}.json.gz"
    )
    record = next(
        item for item in detail["records"] if item["placement"]["id"] == amphibian["id"]
    )
    assert record["usage"]["sourceStatus"] == "accepted"
    assert record["placement"]["sourceRecordId"] == "PH"
    assert record["provenance"]["id"].startswith("pe:source-occurrence:")
    assert record["associatedSynonymPlacementIds"]
    assert record["navigation"]["id"] == amphibian["id"]


def test_deferred_name_index_retains_all_usage_types():
    payload = read_json(PACKAGE / "name-index.json.gz")
    records = payload["records"]
    statuses = {record["status"] for record in records}
    assert len(records) == 142908
    assert {"accepted", "synonym", "provisional", "unresolved"} <= statuses
    synonym = next(
        item for item in records
        if item["name"] == "Lissamphibia" and item["status"] == "synonym"
    )
    assert synonym["navigationKind"] == "confirmed_synonym"
    assert synonym["acceptedTargetName"] == "Amphibia"
    assert synonym["navigationPlacementId"]
    assert synonym["navigationComponentId"]
    ambiguous = next(
        item for item in records
        if item["status"] == "synonym" and not item["acceptedTargetPlacementId"]
    )
    assert ambiguous["navigationKind"] == "detail_only"
    assert ambiguous["navigationPlacementId"] is None
    unresolved = next(item for item in records if item["status"] == "unresolved")
    assert unresolved["navigationKind"] == "detail_only"
    assert unresolved["candidateDestinations"] == []

    accipitriformes = next(
        item for item in records
        if item["name"] == "Accipitriformes" and item["status"] == "accepted"
    )
    tetrapoda = next(
        item for item in read_json(PACKAGE / "component-index.json")["components"]
        if item["name"] == "Tetrapoda"
    )
    assert accipitriformes["navigationKind"] == "placement"
    assert accipitriformes["navigationComponentId"] == tetrapoda["componentId"]


def test_sampling_index_covers_complete_component_without_structure_payloads():
    index = read_json(PACKAGE / "component-index.json")
    component = next(
        item for item in index["components"] if item["name"] == "Tetrapoda"
    )
    sampling = read_json(
        PACKAGE
        / "components"
        / component["assetId"]
        / "sampling.json.gz"
    )
    nodes = {item["id"]: item for item in sampling["nodes"]}
    root = nodes[component["componentId"]]
    assert len(nodes) == 73603
    assert sum(child["terminalCount"] for child in root["children"]) > 30000
    assert root["terminalCount"] == sum(
        child["terminalCount"] for child in root["children"]
    )

    for parent in sampling["nodes"]:
        if parent["childIds"]:
            assert parent["terminalCount"] == sum(
                child["terminalCount"] for child in parent["children"]
            )


def test_aves_is_retained_beneath_tetrapoda_with_all_accepted_orders():
    index = read_json(PACKAGE / "component-index.json")
    components = {item["componentId"]: item for item in index["components"]}
    tetrapoda = next(
        item for item in components.values() if item["name"] == "Tetrapoda"
    )
    root_bucket = bucket(tetrapoda["componentId"], STRUCTURE_BUCKETS)
    tetrapoda_children = read_json(
        PACKAGE
        / "components"
        / tetrapoda["assetId"]
        / f"branch-{root_bucket:03d}.json.gz"
    )["records"]
    aves = next(
        item
        for item in tetrapoda_children
        if item["parentId"] == tetrapoda["componentId"] and item["label"] == "Aves"
    )
    assert aves["sourceRecordId"] == "V2"
    assert aves["sourceParentRecordId"] == "9CK8W"
    assert aves["sourceStatus"] == "accepted"
    assert aves["rank"] == "class"
    assert aves["id"] in {
        record["id"]
        for record in read_json(
            PACKAGE
            / "components"
            / tetrapoda["assetId"]
            / "sampling.json.gz"
        )["nodes"]
    }

    aves_children = read_json(
        PACKAGE
        / "components"
        / tetrapoda["assetId"]
        / f"branch-{bucket(aves['id'], STRUCTURE_BUCKETS):03d}.json.gz"
    )["records"]
    orders = [
        item for item in aves_children
        if item["parentId"] == aves["id"] and item["sourceStatus"] == "accepted"
    ]
    assert len(orders) == 41
    assert {item["rank"] for item in orders} == {"order"}
    assert all(
        item["sourceParentRecordId"] == "V2"
        for item in orders
    )
    assert not any(
        item["sourceParentRecordId"] == "V2"
        for item in components.values()
    )

    sampling = read_json(
        PACKAGE
        / "components"
        / tetrapoda["assetId"]
        / "sampling.json.gz"
    )
    by_id = {item["id"]: item for item in sampling["nodes"]}
    assert by_id[aves["id"]]["parentId"] == tetrapoda["componentId"]
    assert {item["id"] for item in by_id[aves["id"]]["children"]} == {
        item["id"] for item in orders
    }


def test_deep_search_result_path_matches_registry_parent_relationships():
    records = read_json(PACKAGE / "name-index.json.gz")["records"]
    result = next(
        item for item in records
        if item["name"] == "Panthera leo" and item["status"] == "accepted"
    )
    assert result["navigationKind"] == "placement"

    placement_records = {}
    with gzip.open(
        ROOT
        / "data/taxonomy-registry-tetrapod-multi-source-v1"
        / "components/col_base/placements.jsonl.gz",
        "rt",
        encoding="utf-8",
    ) as stream:
        for line in stream:
            record = json.loads(line)
            placement_records[record["id"]] = record

    detail_by_id = {}
    current = result["navigationPlacementId"]
    path = []
    while current:
        detail = read_json(
            PACKAGE
            / "details"
            / f"detail-{bucket(current, DETAIL_BUCKETS):03d}.json.gz"
        )
        record = next(
            item for item in detail["records"]
            if item["placement"]["id"] == current
        )
        detail_by_id[current] = record
        path.append(current)
        assert record["placement"]["parentPlacementId"] == (
            placement_records[current]["parentPlacementId"]
        )
        assert record["navigation"]["parentId"] == (
            record["placement"]["parentPlacementId"]
        )
        current = record["placement"]["parentPlacementId"]
    assert len(path) > 4
    assert path[-1] == result["navigationComponentId"]

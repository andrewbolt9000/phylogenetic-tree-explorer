#!/usr/bin/env python3
"""Build static, partitioned browser assets from the retained CoL registry."""

from __future__ import annotations

import argparse
import gzip
import json
from collections import Counter, defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = (
    ROOT / "data/taxonomy-registry-tetrapod-multi-source-v1/components/col_base"
)
DEFAULT_OUTPUT = ROOT / "data/col-base-taxonomy-browser-v1"
STRUCTURE_BUCKETS = 256
DETAIL_BUCKETS = 512


def jsonl(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for line in stream:
            if line.strip():
                yield json.loads(line)


def bucket(value: str, count: int) -> int:
    result = 2166136261
    for byte in value.encode("utf-8"):
        result ^= byte
        result = (result * 16777619) & 0xFFFFFFFF
    return result % count


def compact_asset_id(identifier: str) -> str:
    return identifier.rsplit(":", 1)[-1]


def write_json(path: Path, value, *, compressed: bool = False) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    if compressed:
        with path.open("wb") as raw:
            with gzip.GzipFile(
                filename="", mode="wb", fileobj=raw, compresslevel=6, mtime=0
            ) as stream:
                stream.write(payload)
    else:
        path.write_bytes(payload)
    return path.stat().st_size


def parent_kind(placement: dict, usage: dict) -> str:
    source_parent = usage.get("sourceParentRecordId") or placement.get(
        "sourceParentRecordId"
    )
    if source_parent == "8VVWB":
        return "package_boundary"
    if source_parent == "V2":
        return "known_missing_parent"
    if placement.get("parentResolution") == "outside_package":
        return "unresolved_external_parent"
    if placement.get("parentPlacementId") is None:
        return "declared_root"
    return "retained_parent"


def build(
    source: Path,
    output: Path,
    *,
    source_package: Path | None = None,
) -> dict:
    source_package = source_package or source.parent.parent
    placements = {
        item["id"]: item for item in jsonl(source / "placements.jsonl.gz")
    }
    usages = {
        item["id"]: item for item in jsonl(source / "name-usages.jsonl.gz")
    }
    source_records = {
        item["id"]: item for item in jsonl(source / "source-records.jsonl.gz")
    }

    usage_by_placement = {
        item["classificationPlacementId"]: item
        for item in usages.values()
        if item.get("classificationPlacementId")
    }
    children = defaultdict(list)
    roots = []
    for placement in placements.values():
        parent_id = placement.get("parentPlacementId")
        if parent_id in placements:
            children[parent_id].append(placement["id"])
        elif parent_id is None:
            roots.append(placement["id"])

    component_by_placement = {}
    component_members = {}
    for root_id in roots:
        members = []
        stack = [root_id]
        while stack:
            placement_id = stack.pop()
            if placement_id in component_by_placement:
                continue
            component_by_placement[placement_id] = root_id
            members.append(placement_id)
            stack.extend(children[placement_id])
        component_members[root_id] = members

    navigable = set()
    for placement_id, usage in usage_by_placement.items():
        if usage.get("status") not in {"accepted", "provisional"}:
            continue
        current = placement_id
        while current in component_by_placement:
            navigable.add(current)
            current = placements[current].get("parentPlacementId")

    navigable_children = {
        placement_id: [
            child_id for child_id in children[placement_id]
            if child_id in navigable
        ]
        for placement_id in navigable
    }

    synonym_placements_by_usage = defaultdict(list)
    for usage in usages.values():
        accepted_id = usage.get("acceptedNameUsageId")
        placement_id = usage.get("classificationPlacementId")
        if usage.get("status") == "synonym" and accepted_id and placement_id:
            synonym_placements_by_usage[accepted_id].append(placement_id)

    def structural_record(placement_id: str) -> dict:
        placement = placements[placement_id]
        usage = usage_by_placement[placement_id]
        direct_children = navigable_children.get(placement_id, [])
        return {
            "id": placement_id,
            "parentId": placement.get("parentPlacementId"),
            "componentId": component_by_placement[placement_id],
            "type": "internal" if direct_children else "terminal",
            "childCount": len(direct_children),
            "label": usage.get("scientificName") or placement.get("displayName"),
            "scientificName": usage.get("scientificName")
            or placement.get("displayName"),
            "authorship": usage.get("authorship"),
            "rank": usage.get("rank") or placement.get("rank"),
            "sourceStatus": usage.get("sourceStatus") or usage.get("status"),
            "cladoVisionStatus": usage.get("status"),
            "contextual": usage.get("status")
            not in {"accepted", "provisional"},
            "taxonId": usage.get("mappedConceptId") or usage["id"],
            "usageId": usage["id"],
            "sourceRecordId": placement.get("sourceRecordId"),
            "sourceParentRecordId": usage.get("sourceParentRecordId")
            or placement.get("sourceParentRecordId"),
            "parentResolution": placement.get("parentResolution"),
            "taxonomyKind": "classification-placement",
        }

    terminal_count = {}
    for root_id, members in component_members.items():
        stack = [root_id]
        postorder = []
        while stack:
            placement_id = stack.pop()
            postorder.append(placement_id)
            stack.extend(
                child_id
                for child_id in navigable_children.get(placement_id, [])
            )
        for placement_id in reversed(postorder):
            children_for_node = navigable_children.get(placement_id, [])
            if not children_for_node:
                terminal_count[placement_id] = 1
            else:
                terminal_count[placement_id] = sum(
                    terminal_count[child_id] for child_id in children_for_node
                )

    structure_files = 0
    structure_bytes = 0
    sampling_bytes = 0
    component_summaries = []
    for root_id in roots:
        root = placements[root_id]
        usage = usage_by_placement[root_id]
        member_statuses = Counter(
            usage_by_placement[item].get("status")
            for item in component_members[root_id]
        )
        accepted_descendants = (
            member_statuses["accepted"] - (1 if usage.get("status") == "accepted" else 0)
        )
        component_id = compact_asset_id(root_id)
        buckets = defaultdict(list)
        for placement_id in component_members[root_id]:
            if placement_id not in navigable or placement_id == root_id:
                continue
            record = structural_record(placement_id)
            buckets[bucket(record["parentId"], STRUCTURE_BUCKETS)].append(record)

        for bucket_id, records in buckets.items():
            size = write_json(
                output
                / "components"
                / component_id
                / f"branch-{bucket_id:03d}.json.gz",
                {"componentId": root_id, "records": records},
                compressed=True,
            )
            structure_files += 1
            structure_bytes += size

        sampling_records = []
        for placement_id in component_members[root_id]:
            if placement_id not in navigable:
                continue
            child_ids = navigable_children.get(placement_id, [])
            sampling_records.append({
                "id": placement_id,
                "parentId": placements[placement_id].get("parentPlacementId"),
                "childIds": child_ids,
                "terminalCount": terminal_count[placement_id],
                "children": [
                    {
                        "id": child_id,
                        "terminalCount": terminal_count[child_id],
                    }
                    for child_id in child_ids
                ],
            })
        sampling_bytes += write_json(
            output
            / "components"
            / component_id
            / "sampling.json.gz",
            {"componentId": root_id, "nodes": sampling_records},
            compressed=True,
        )

        component_summaries.append(
            {
                "componentId": root_id,
                "assetId": component_id,
                "componentTopPlacementId": root_id,
                "name": usage.get("scientificName") or root.get("displayName"),
                "rank": usage.get("rank") or root.get("rank"),
                "sourceRecordId": root.get("sourceRecordId"),
                "sourceParentRecordId": usage.get("sourceParentRecordId")
                or root.get("sourceParentRecordId"),
                "parentResolution": root.get("parentResolution"),
                "parentKind": parent_kind(root, usage),
                "placementCount": len(component_members[root_id]),
                "acceptedDescendantCount": accepted_descendants,
                "statusCounts": dict(member_statuses),
                "root": structural_record(root_id),
            }
        )

    component_summaries.sort(key=lambda item: (item["name"] or "").casefold())
    metadata = {
        "classificationId": next(
            item["classificationId"] for item in placements.values()
            if item.get("classificationId")
        ),
        "releaseId": next(
            item["releaseId"] for item in placements.values() if item.get("releaseId")
        ),
        "provider": "Catalogue of Life",
        "providerRelease": "COL26.10 Base, dataset 316595",
        "componentCount": len(component_summaries),
        "placementCount": len(placements),
        "nameUsageCount": len(usages),
        "structureBucketCount": STRUCTURE_BUCKETS,
        "detailBucketCount": DETAIL_BUCKETS,
        "hash": "fnv1a32-utf8-modulo",
    }

    detail_buckets = defaultdict(list)
    search_entries = []
    for placement_id, placement in placements.items():
        usage = usage_by_placement[placement_id]
        associated_placements = sorted(
            synonym_placements_by_usage.get(usage["id"], [])
        )
        provenance = source_records.get(usage.get("sourceRecordOccurrenceId"))
        detail_buckets[bucket(placement_id, DETAIL_BUCKETS)].append(
            {
                "placement": placement,
                "usage": usage,
                "provenance": provenance,
                "navigation": (
                    structural_record(placement_id)
                    if placement_id in navigable
                    else None
                ),
                "associatedSynonymPlacementIds": associated_placements,
            }
        )
        accepted_placement = usages.get(usage.get("acceptedNameUsageId"), {}).get(
            "classificationPlacementId"
        )
        accepted_usage = usages.get(usage.get("acceptedNameUsageId"))
        if usage.get("status") in {"accepted", "provisional"}:
            navigation_kind = "placement"
            navigation_placement = placement_id
            navigation_component = component_by_placement[placement_id]
        elif (
            usage.get("status") == "synonym"
            and accepted_usage
            and accepted_placement in component_by_placement
        ):
            navigation_kind = "confirmed_synonym"
            navigation_placement = accepted_placement
            navigation_component = component_by_placement[accepted_placement]
        else:
            navigation_kind = "detail_only"
            navigation_placement = None
            navigation_component = None
        search_entries.append(
            {
                "name": usage.get("scientificName")
                or usage.get("originalScientificName")
                or placement.get("displayName"),
                "authorship": usage.get("authorship"),
                "rank": usage.get("rank") or placement.get("rank"),
                "sourceStatus": usage.get("sourceStatus") or usage.get("status"),
                "status": usage.get("status"),
                "sourceRecordId": placement.get("sourceRecordId"),
                "placementId": placement_id,
                "componentId": component_by_placement[placement_id],
                "navigationKind": navigation_kind,
                "navigationPlacementId": navigation_placement,
                "navigationComponentId": navigation_component,
                "acceptedTargetPlacementId": accepted_placement,
                "acceptedTargetName": (
                    accepted_usage.get("scientificName") if accepted_usage else None
                ),
                "candidateDestinations": [],
                "usageId": usage["id"],
                "mappingStatus": usage.get("mappingStatus"),
            }
        )

    detail_files = 0
    detail_bytes = 0
    for bucket_id, records in detail_buckets.items():
        size = write_json(
            output / "details" / f"detail-{bucket_id:03d}.json.gz",
            {"records": records},
            compressed=True,
        )
        detail_files += 1
        detail_bytes += size

    search_entries.sort(key=lambda item: ((item["name"] or "").casefold(), item["placementId"]))
    search_bytes = write_json(
        output / "name-index.json.gz",
        {"records": search_entries},
        compressed=True,
    )
    index_bytes = write_json(
        output / "component-index.json",
        {"metadata": metadata, "components": component_summaries},
    )
    manifest = {
        "schemaVersion": "1.0",
        "builder": "col-base-browser-package-builder-v1",
        "sourcePackage": (
            str(source_package.resolve().relative_to(ROOT))
            if source_package.resolve().is_relative_to(ROOT)
            else str(source_package.resolve())
        ),
        "metadata": metadata,
        "files": {
            "componentIndex": {
                "path": "component-index.json",
                "sizeBytes": index_bytes,
            },
            "nameIndex": {
                "path": "name-index.json.gz",
                "sizeBytes": search_bytes,
            },
            "structure": {
                "fileCount": structure_files,
                "sizeBytes": structure_bytes,
            },
            "sampling": {
                "fileCount": len(component_summaries),
                "sizeBytes": sampling_bytes,
            },
            "details": {
                "fileCount": detail_files,
                "sizeBytes": detail_bytes,
            },
        },
    }
    write_json(output / "manifest.json", manifest)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument(
        "--source-package",
        type=Path,
        help="registry package root recorded as browser package provenance",
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    manifest = build(
        args.source,
        args.output,
        source_package=args.source_package,
    )
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()

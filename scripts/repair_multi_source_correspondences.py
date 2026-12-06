#!/usr/bin/env python3
"""Regenerate only correspondence evidence in the published tetrapod registry."""

from __future__ import annotations

import argparse
import gzip
import json
import shutil
import sqlite3
import tempfile
from collections import Counter
from pathlib import Path

if __package__:
    from .build_multi_source_tetrapod_registry import (
        add_match_index,
        emit_candidates,
        setup_index,
    )
    from .source_record_locator import sha256_file
else:
    from build_multi_source_tetrapod_registry import (
        add_match_index,
        emit_candidates,
        setup_index,
    )
    from source_record_locator import sha256_file


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PACKAGE = (
    ROOT / "data/taxonomy-registry-tetrapod-multi-source-v1"
)
REPAIR_VERSION = "multi-source-correspondence-repair-v1"
PROVIDERS = {
    "Catalogue of Life": "col_base",
    "Mammal Diversity Database": "mdd",
    "AviList": "avilist",
    "Reptile Database": "reptile_database",
}


def read_jsonl(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as source:
        for line in source:
            if line.strip():
                yield json.loads(line)


def build_match_index(package: Path, database_path: Path) -> sqlite3.Connection:
    connection = setup_index(database_path)
    accepted_usages = {}
    for provider in PROVIDERS.values():
        for usage in read_jsonl(
            package / "components" / provider / "name-usages.jsonl.gz"
        ):
            if (
                usage["sourceStatus"] != "accepted"
                or usage.get("mappedConceptId") is None
            ):
                continue
            accepted_usages[usage["id"]] = usage
            add_match_index(
                connection,
                provider,
                usage["id"],
                usage["mappedConceptId"],
                usage["scientificName"],
                usage.get("authorship"),
                usage.get("rank"),
            )
    for provider in PROVIDERS.values():
        path = package / "components" / provider / "external-identifiers.jsonl.gz"
        if not path.is_file():
            continue
        for identifier in read_jsonl(path):
            usage = accepted_usages.get(identifier["subjectId"])
            if usage is None:
                continue
            add_match_index(
                connection,
                provider,
                usage["id"],
                usage["mappedConceptId"],
                usage["scientificName"],
                usage.get("authorship"),
                usage.get("rank"),
                identifier["externalId"],
                identifier["namespace"],
            )
    connection.commit()
    return connection


def candidate_signature(record: dict) -> tuple[str, str]:
    return tuple(sorted((
        record["sourceNameUsageId"],
        record["candidateNameUsageId"],
    )))


def candidate_summary(path: Path) -> dict:
    counts = Counter()
    pairs = set()
    ambiguous = 0
    for record in read_jsonl(path):
        pair = candidate_signature(record)
        pairs.add(pair)
        counts[(
            record["method"],
            record["confidenceCategory"],
            record["status"],
        )] += 1
        if record["evidence"].get("providerMultiplicityUncertain"):
            ambiguous += 1
    return {
        "pairs": pairs,
        "recordCount": sum(counts.values()),
        "counts": counts,
        "genuinelyAmbiguous": ambiguous,
    }


def generate_candidate_output(package: Path, temporary_root: Path) -> tuple[Path, dict]:
    database_path = temporary_root / "match-index.sqlite"
    staging = temporary_root / "staging"
    connection = build_match_index(package, database_path)
    counters = Counter()
    try:
        writer = emit_candidates(staging, connection, counters)
    finally:
        connection.close()
    path = staging / "components/reconciliation/candidate-correspondences.jsonl.gz"
    return path, {
        "recordCount": writer.record_count,
        "uncompressedBytes": writer.uncompressed_bytes,
        "counters": dict(sorted(counters.items())),
    }


def validate_pair_preservation(old: dict, new: dict) -> None:
    removed = old["pairs"] - new["pairs"]
    added = new["pairs"] - old["pairs"]
    if removed or added:
        raise RuntimeError(
            f"candidate membership changed; removed={len(removed)}, added={len(added)}"
        )


def update_package_metadata(package: Path, candidate_path: Path, old: dict, new: dict) -> dict:
    manifest_path = package / "manifest.json"
    audit_path = package / "audit.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    target = package / (
        "components/reconciliation/candidate-correspondences.jsonl.gz"
    )
    target.parent.mkdir(parents=True, exist_ok=True)
    os_replace = __import__("os").replace
    temporary_target = target.with_name(f".{target.name}.repair")
    shutil.copyfile(candidate_path, temporary_target)
    os_replace(temporary_target, target)

    component = next(
        item
        for item in manifest["components"]
        if item["id"] == "reconciliation-candidate-correspondences"
    )
    component["sha256"] = sha256_file(target)
    component["sizeBytes"] = target.stat().st_size
    component["recordCount"] = new["recordCount"]
    audit_component = next(
        item
        for item in audit["components"]
        if item["id"] == "reconciliation-candidate-correspondences"
    )
    audit_component["sha256"] = component["sha256"]
    audit_component["sizeBytes"] = component["sizeBytes"]
    audit_component["recordCount"] = component["recordCount"]

    for key in list(audit["counts"]):
        if key.startswith("candidates."):
            del audit["counts"][key]
    audit["counts"]["reconciliation.candidate-correspondences"] = new["recordCount"]
    for (method, confidence, status), count in sorted(new["counts"].items()):
        del confidence
        audit["counts"][f"candidates.{method}.{status}"] = count
    prior_repair = audit.get("correspondenceRepair")
    baseline = (
        prior_repair["before"]
        if prior_repair and prior_repair.get("version") == REPAIR_VERSION
        else {
            "recordCount": old["recordCount"],
            "flaggedAmbiguous": old["genuinelyAmbiguous"],
            "counts": {
                "|".join(key): value
                for key, value in sorted(old["counts"].items())
            },
        }
    )
    audit["correspondenceRepair"] = {
        "version": REPAIR_VERSION,
        "candidatePairsPreserved": True,
        "removedCandidatePairs": 0,
        "addedCandidatePairs": 0,
        "before": baseline,
        "after": {
            "recordCount": new["recordCount"],
            "genuinelyAmbiguous": new["genuinelyAmbiguous"],
            "counts": {
                "|".join(key): value
                for key, value in sorted(new["counts"].items())
            },
        },
    }
    manifest.setdefault("provenance", {})["correspondenceRepair"] = {
        "version": REPAIR_VERSION,
        "method": "distinct concept/usage multiplicity with independent evidence dimensions",
        "candidatePairsPreserved": True,
    }
    manifest_path.write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    audit_path.write_text(
        json.dumps(audit, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return audit["correspondenceRepair"]


def repair(package: Path) -> dict:
    package = package.resolve()
    old_path = package / "components/reconciliation/candidate-correspondences.jsonl.gz"
    if not old_path.is_file():
        raise FileNotFoundError(old_path)
    old = candidate_summary(old_path)
    with tempfile.TemporaryDirectory(
        prefix="cladovision-correspondence-repair-"
    ) as temporary:
        new_path, generation = generate_candidate_output(
            package, Path(temporary)
        )
        new = candidate_summary(new_path)
        validate_pair_preservation(old, new)
        return update_package_metadata(
            package, new_path, old, new | generation
        )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("package", nargs="?", type=Path, default=DEFAULT_PACKAGE)
    args = parser.parse_args()
    result = repair(args.package)
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

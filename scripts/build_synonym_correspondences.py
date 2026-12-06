#!/usr/bin/env python3
"""Generate separate synonym-to-accepted candidate correspondences."""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import shutil
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

if __package__:
    from .build_compact_col_base_registry import GzipJsonlWriter
    from .build_multi_source_tetrapod_registry import (
        deterministic_uuid,
        norm_authorship,
        norm_name,
    )
else:
    from build_compact_col_base_registry import GzipJsonlWriter
    from build_multi_source_tetrapod_registry import (
        deterministic_uuid,
        norm_authorship,
        norm_name,
    )


PROVIDERS = ("col_base", "mdd", "avilist", "reptile_database")
METHOD = "synonym_name_to_accepted"


def read_jsonl(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as source:
        for line in source:
            if line.strip():
                yield json.loads(line)


def normalized_usage(usage: dict) -> tuple:
    return (
        usage["provider"],
        usage["id"],
        usage["mappedConceptId"],
        norm_name(usage["scientificName"]),
        norm_authorship(usage.get("authorship")),
        (usage.get("rank") or "").casefold(),
        usage["scientificName"],
        usage.get("authorship"),
        usage.get("rank"),
        usage["sourceRecordOccurrenceId"],
        usage.get("acceptedNameUsageId"),
    )


def emit_synonym_candidate_group(
    writer: GzipJsonlWriter,
    synonyms: list[tuple],
    accepted: list[tuple],
    counters: Counter,
) -> None:
    accepted_by_provider: dict[str, set[str]] = {}
    for usage in accepted:
        accepted_by_provider.setdefault(usage[0], set()).add(usage[2])
    for synonym in sorted(set(synonyms), key=lambda item: item[:6]):
        synonym_provider, synonym_id, target_concept = synonym[:3]
        if target_concept is None:
            continue
        candidates = sorted(
            {
                usage
                for usage in accepted
                if usage[0] != synonym_provider
            },
            key=lambda item: (item[0], item[1]),
        )
        genuinely_ambiguous = len({
            item[2] for item in candidates
        }) > 1
        candidate_counts = {
            provider: len(concepts)
            for provider, concepts in accepted_by_provider.items()
            if provider != synonym_provider
        }
        for candidate in candidates:
            source_endpoint = synonym
            candidate_endpoint = candidate
            name_exact = bool(source_endpoint[3]) and (
                source_endpoint[3] == candidate_endpoint[3]
            )
            authorship_exact = bool(source_endpoint[4]) and (
                source_endpoint[4] == candidate_endpoint[4]
            )
            rank_exact = bool(source_endpoint[5]) and (
                source_endpoint[5] == candidate_endpoint[5]
            )
            writer.write({
                "id": deterministic_uuid(
                    "synonym-source-mapping",
                    f"{METHOD}:{synonym_id}:{candidate_endpoint[1]}",
                ),
                "synonymUsageId": synonym_id,
                "synonymTargetConceptId": target_concept,
                "synonymAcceptedUsageId": source_endpoint[10],
                "candidateAcceptedUsageId": candidate_endpoint[1],
                "candidateAcceptedConceptId": candidate_endpoint[2],
                "method": METHOD,
                "confidenceCategory": (
                    "uncertain" if genuinely_ambiguous else "provisional"
                ),
                "status": (
                    "unresolved" if genuinely_ambiguous else "provisional"
                ),
                "evidence": {
                    "nameExact": name_exact,
                    "normalizedName": source_endpoint[3],
                    "originalName": {
                        "synonym": source_endpoint[6],
                        "candidate": candidate_endpoint[6],
                    },
                    "authorshipExact": authorship_exact,
                    "normalizedAuthorship": {
                        "synonym": source_endpoint[4] or None,
                        "candidate": candidate_endpoint[4] or None,
                    },
                    "originalAuthorship": {
                        "synonym": source_endpoint[7],
                        "candidate": candidate_endpoint[7],
                    },
                    "rankExact": rank_exact,
                    "normalizedRank": {
                        "synonym": source_endpoint[5] or None,
                        "candidate": candidate_endpoint[5] or None,
                    },
                    "originalRank": {
                        "synonym": source_endpoint[8],
                        "candidate": candidate_endpoint[8],
                    },
                    "providers": sorted((
                        synonym_provider,
                        candidate_endpoint[0],
                    )),
                    "synonymProvider": synonym_provider,
                    "candidateProvider": candidate_endpoint[0],
                    "synonymSourceRecordOccurrenceId": source_endpoint[9],
                    "synonymTargetSourceRecordOccurrenceId": source_endpoint[11],
                    "candidateSourceRecordOccurrenceId": candidate_endpoint[9],
                    "providerMultiplicityUncertain": genuinely_ambiguous,
                    "distinctCandidateConceptCounts": candidate_counts,
                },
            })
            counters[
                f"{METHOD}:{candidate_endpoint[0]}:"
                f"{'unresolved' if genuinely_ambiguous else 'provisional'}"
            ] += 1
            counters[
                f"{METHOD}:{synonym_provider}->{candidate_endpoint[0]}:"
                f"{'unresolved' if genuinely_ambiguous else 'provisional'}"
            ] += 1
            evidence_category = (
                "exact_name_authorship_rank"
                if name_exact and authorship_exact and rank_exact
                else "exact_name_rank"
                if name_exact and rank_exact
                else "exact_name_different_rank"
                if name_exact
                else "normalized_name_no_exact"
            )
            counters[
                f"{METHOD}:evidence:{evidence_category}"
            ] += 1


def emit_synonym_candidates_from_package(
    package: Path,
    output_path: Path,
) -> tuple[GzipJsonlWriter, dict]:
    accepted_by_id: dict[str, tuple] = {}
    accepted_by_name: dict[str, list[tuple]] = defaultdict(list)
    for provider_key in PROVIDERS:
        for usage in read_jsonl(
            package / "components" / provider_key / "name-usages.jsonl.gz"
        ):
            if usage["sourceStatus"] == "accepted":
                normalized = normalized_usage(usage)
                accepted_by_id[usage["id"]] = normalized
                accepted_by_name[normalized[3]].append(normalized)
    synonyms_by_name: dict[str, list[tuple]] = {}
    resolved_count = 0
    for provider_key in PROVIDERS:
        for usage in read_jsonl(
            package / "components" / provider_key / "name-usages.jsonl.gz"
        ):
            accepted_usage_id = usage.get("acceptedNameUsageId")
            if (
                usage["sourceStatus"] != "synonym"
                or usage.get("mappedConceptId") is None
                or accepted_usage_id is None
                or accepted_usage_id not in accepted_by_id
            ):
                continue
            synonym = normalized_usage(usage) + (
                accepted_by_id[accepted_usage_id][9],
            )
            synonyms_by_name.setdefault(synonym[3], []).append(synonym)
            resolved_count += 1

    output_path.parent.mkdir(parents=True, exist_ok=True)
    writer = GzipJsonlWriter(output_path)
    counters = Counter()
    for name_key in sorted(accepted_by_name):
        matching_synonyms = synonyms_by_name.get(name_key, [])
        if not matching_synonyms:
            continue
        emit_synonym_candidate_group(
            writer,
            matching_synonyms,
            accepted_by_name[name_key],
            counters,
        )
    writer.close()
    return writer, {
        "counts": dict(sorted(counters.items())),
        "resolvedSynonymsConsidered": resolved_count,
        "acceptedNamesIndexed": len(accepted_by_name),
    }


def install_component(package: Path, generated: Path, generation: dict) -> dict:
    relative = Path(
        "components/reconciliation/synonym-candidate-correspondences.jsonl.gz"
    )
    target = package / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(f".{target.name}.new")
    shutil.copyfile(generated, temporary)
    os.replace(temporary, target)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    component = {
        "id": "reconciliation-synonym-candidate-correspondences",
        "kind": "registry",
        "path": str(relative),
        "schema": "data/schemas/tetrapod-registry-records.schema.json",
        "schemaVersion": "1.0",
        "sha256": digest,
        "sizeBytes": target.stat().st_size,
        "recordCount": generation["recordCount"],
        "required": True,
    }
    manifest_path = package / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["components"] = [
        item for item in manifest["components"] if item["id"] != component["id"]
    ] + [component]
    manifest["components"].sort(key=lambda item: item["id"])
    manifest.setdefault("provenance", {})["synonymCorrespondencePrototype"] = {
        "version": "multi-source-synonym-correspondence-v1",
        "method": "resolved synonym name to accepted primary usage",
        "acceptedCorrespondences": 0,
        "mergedConcepts": 0,
    }
    manifest_path.write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    audit_path = package / "audit.json"
    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    audit["components"] = [
        item
        for item in audit.get("components", [])
        if item["id"] != component["id"]
    ] + [{
        "id": component["id"],
        "path": component["path"],
        "recordCount": component["recordCount"],
        "sizeBytes": component["sizeBytes"],
        "sha256": component["sha256"],
    }]
    audit["components"].sort(key=lambda item: item["id"])
    for key in list(audit["counts"]):
        if key.startswith("synonymCandidates."):
            del audit["counts"][key]
    audit["counts"]["reconciliation.synonym-candidate-correspondences"] = (
        component["recordCount"]
    )
    for key, value in generation["counts"].items():
        audit["counts"][f"synonymCandidates.{key}"] = value
    audit["synonymCorrespondencePrototype"] = {
        "version": "multi-source-synonym-correspondence-v1",
        "resolvedSynonymsConsidered": generation["resolvedSynonymsConsidered"],
        "acceptedNamesIndexed": generation["acceptedNamesIndexed"],
        "recordCount": component["recordCount"],
        "counts": generation["counts"],
        "acceptedCorrespondences": 0,
        "mergedConcepts": 0,
    }
    audit_path.write_text(
        json.dumps(audit, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return component


def build(package: Path, *, install: bool = False) -> dict:
    package = package.resolve()
    with tempfile.TemporaryDirectory(
        prefix="cladovision-synonym-correspondences-"
    ) as temporary:
        generated = Path(temporary) / "synonym-candidates.jsonl.gz"
        writer, summary = emit_synonym_candidates_from_package(
            package, generated
        )
        summary.update({
            "recordCount": writer.record_count,
            "uncompressedBytes": writer.uncompressed_bytes,
            "compressedBytes": generated.stat().st_size,
            "sha256": hashlib.sha256(generated.read_bytes()).hexdigest(),
        })
        if install:
            summary["component"] = install_component(
                package, generated, summary
            )
        return summary


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("package", type=Path)
    parser.add_argument("--install", action="store_true")
    args = parser.parse_args()
    print(json.dumps(
        build(args.package, install=args.install),
        indent=2,
        sort_keys=True,
    ))


if __name__ == "__main__":
    main()

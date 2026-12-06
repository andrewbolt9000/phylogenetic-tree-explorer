#!/usr/bin/env python3
"""Stream five retained provider snapshots into a deterministic taxonomy registry."""

import argparse
import csv
import gzip
import hashlib
import json
import os
import uuid
import zipfile
import sys
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/initial_lists/raw_source"
SNAPSHOTS = ROOT / "data/source-snapshots"
DEFAULT_OUT = ROOT / "data/taxonomy-registry-multi-source-v1"
CREATED_AT = "2026-12-01T00:00:00Z"
SCHEMA_VERSION = "1.0"
csv.field_size_limit(sys.maxsize)

SOURCES = {
    "col_base": {
        "manifest": "catalogue-of-life-base-26.10.snapshot-manifest.json",
        "provider": "Catalogue of Life",
        "release": "COL26.10 Base, dataset 316595",
        "path": RAW / "catalogueoflife_small/NameUsage.tsv",
    },
    "col_xr": {
        "manifest": "catalogue-of-life-xr-26.10.snapshot-manifest.json",
        "provider": "Catalogue of Life",
        "release": "COL26.10 XR, dataset 316691",
        "path": RAW / "catalogueoflife extended/NameUsage.tsv",
    },
    "mdd": {
        "manifest": "mdd-v2.5.snapshot-manifest.json",
        "provider": "Mammal Diversity Database",
        "release": "MDD v2.5",
        "species": RAW / "MDD/MDD_v2.5_6904species.csv",
        "synonyms": RAW / "MDD/Species_Syn_Current_v2.5.csv",
    },
    "avilist": {
        "manifest": "avilist-v2026.snapshot-manifest.json",
        "provider": "AviList",
        "release": "AviList v2026",
        "path": RAW / "AviList-v2026-20Oct2026-short-version.xlsx",
    },
    "reptile_database": {
        "manifest": "reptile-database-2026.snapshot-manifest.json",
        "provider": "Reptile Database",
        "release": "Reptile Database 2026-10-01",
        "path": RAW / "reptile_checklist_2026_10.xlsx",
    },
}


def deterministic_id(record_type, source_key):
    raw = bytearray(hashlib.sha256(
        f"{record_type}\0{source_key}".encode("utf-8")
    ).digest()[:16])
    raw[6] = (raw[6] & 0x0f) | 0x40
    raw[8] = (raw[8] & 0x3f) | 0x80
    return f"pe:{record_type}:{uuid.UUID(bytes=bytes(raw))}"


def compact_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


class GzipJsonlWriter:
    def __init__(self, path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.raw = path.open("wb")
        self.gzip = gzip.GzipFile(
            filename="", mode="wb", fileobj=self.raw, compresslevel=6, mtime=0
        )

    def write(self, value):
        self.gzip.write(compact_json(value).encode("utf-8"))
        self.gzip.write(b"\n")

    def close(self):
        self.gzip.close()
        self.raw.close()


def source_manifests():
    result = {}
    for key, source in SOURCES.items():
        result[key] = json.loads(
            (SNAPSHOTS / source["manifest"]).read_text()
        )
    return result


def provenance(source_key, source_record_id, manifest):
    return {
        "sources": [{
            "provider": manifest["provider"],
            "providerRelease": manifest["release"],
            "sourceRecordId": str(source_record_id),
            "sourceSnapshotId": manifest["snapshotId"],
            "method": "retained source snapshot ingestion",
        }]
    }


def parse_xlsx_rows(path, worksheet="xl/worksheets/sheet1.xml", limit=None):
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    with zipfile.ZipFile(path) as archive:
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = ElementTree.fromstring(archive.read("xl/sharedStrings.xml"))
            for si in root.findall(f"{{{ns}}}si"):
                strings.append("".join(
                    node.text or "" for node in si.iter(f"{{{ns}}}t")
                ))
        with archive.open(worksheet) as stream:
            headers = None
            count = 0
            for _, element in ElementTree.iterparse(stream, events=("end",)):
                if element.tag != f"{{{ns}}}row":
                    continue
                values = {}
                for cell in element.findall(f"{{{ns}}}c"):
                    ref = cell.attrib.get("r", "")
                    column = "".join(ch for ch in ref if ch.isalpha())
                    kind = cell.attrib.get("t")
                    raw = cell.find(f"{{{ns}}}v")
                    inline = cell.find(f"{{{ns}}}is")
                    if kind == "inlineStr" and inline is not None:
                        value = "".join(
                            node.text or "" for node in inline.iter(f"{{{ns}}}t")
                        )
                    elif raw is None:
                        value = None
                    elif kind == "s":
                        value = strings[int(raw.text)]
                    else:
                        value = raw.text
                    values[column] = value
                row = [values.get(chr(65 + index)) for index in range(
                    len(values) + 1
                )]
                if headers is None:
                    # Header cells are contiguous enough for these retained workbooks.
                    headers = {
                        column: value
                        for column, value in values.items()
                        if value
                    }
                else:
                    yield {
                        headers.get(column, column): value
                        for column, value in values.items()
                    }
                    count += 1
                    if limit is not None and count >= limit:
                        break
                element.clear()


def concept_record(concept_id, source_key, source_record_id, name, rank, extinct, manifest, extra):
    return {
        "id": concept_id,
        "lifecycleStatus": "provisional",
        "extinct": extinct,
        "circumscription": {
            "description": f"Source-scoped provisional concept for {name}.",
            "basis": "source-record concept candidate; no cross-provider merge",
            "evidenceRefs": [f"{source_key}:{source_record_id}"],
        },
        "provenance": provenance(source_key, source_record_id, manifest),
        "sourceScope": extra,
    }


def usage_record(
    usage_id, concept_id, source_release_id, source_record_id, name, rank,
    status, parent_id, original, manifest, accepted_id=None
):
    record = {
        "id": usage_id,
        "sourceReleaseId": source_release_id,
        "sourceRecordId": str(source_record_id),
        "scientificName": name,
        "rank": rank,
        "status": status,
        "classificationContext": {
            "classificationId": manifest["snapshotId"],
            "parentSourceRecordId": str(parent_id) if parent_id not in (None, "") else None,
            "path": [],
        },
        "originalScientificName": original.get("scientificName") or original.get("sciName") or name,
        "originalSourceValues": original,
        "mappedConceptId": concept_id,
        "mappingStatus": "provisional",
        "provenance": provenance(source_release_id, source_record_id, manifest),
    }
    if accepted_id:
        record["acceptedNameUsageId"] = accepted_id
    return record


def placement_record(source_key, source_record_id, usage_id, concept_id, parent_source_id, rank, name, release_id, manifest):
    placement_id = deterministic_id(
        "classification-placement",
        f"{source_key}:{release_id}:{source_record_id}:placement",
    )
    parent_id = (
        deterministic_id(
            "classification-placement",
            f"{source_key}:{release_id}:{parent_source_id}:placement",
        )
        if parent_source_id not in (None, "")
        else None
    )
    return {
        "id": placement_id,
        "subjectId": concept_id or usage_id,
        "subjectType": "taxon" if concept_id else "name_usage",
        "parentPlacementId": parent_id,
        "sourceParentRecordId": str(parent_source_id) if parent_source_id not in (None, "") else None,
        "sourceRecordId": str(source_record_id),
        "rank": rank or None,
        "displayName": name,
        "sourceNameUsageId": usage_id,
        "reviewStatus": "provisional",
        "evidenceRefs": [f"{source_key}:{source_record_id}"],
    }


def emit_col(source_key, source, limit, writers, counters, tetrapod_index):
    manifest = source["manifest_value"]
    count = 0
    with source["path"].open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        for row in reader:
            record_id = row.get("col:ID") or f"row:{reader.line_num}"
            name = row.get("col:scientificName") or row.get("col:uninomial") or ""
            if not name:
                counters[f"{source_key}.skipped_missing_name"] += 1
                continue
            rank = row.get("col:rank") or None
            status_raw = row.get("col:status") or "other"
            status = status_raw if status_raw in {
                "accepted", "synonym", "misapplied", "provisional", "unresolved", "rejected"
            } else "other"
            accepted_source_id = row.get("col:parentID") if status == "synonym" else record_id
            concept_id = deterministic_id(
                "taxon", f"{source_key}:{manifest['snapshotId']}:{accepted_source_id}"
            )
            usage_id = deterministic_id(
                "name-usage", f"{source_key}:{manifest['snapshotId']}:{record_id}"
            )
            accepted_usage_id = (
                deterministic_id(
                    "name-usage",
                    f"{source_key}:{manifest['snapshotId']}:{accepted_source_id}",
                )
                if accepted_source_id and status == "synonym"
                else None
            )
            original = {key: value for key, value in row.items() if value != ""}
            concept = concept_record(
                concept_id, source_key, accepted_source_id, name, rank,
                None if row.get("col:extinct") in ("", None) else row.get("col:extinct", "").lower() in {"true", "1", "yes"},
                manifest, {"sourceRecordStatus": status},
            )
            if status != "synonym":
                writers["concepts"].write(concept)
                counters[f"{source_key}.concepts"] += 1
            usage = usage_record(
                usage_id, concept_id, source["release"], record_id, name, rank,
                status, row.get("col:parentID"), original, manifest, accepted_usage_id,
            )
            if row.get("col:alternativeID"):
                external = {
                    "id": deterministic_id(
                        "external-id",
                        f"{source_key}:{record_id}:alternative:{row['col:alternativeID']}",
                    ),
                    "subjectType": "name_usage",
                    "subjectId": usage_id,
                    "namespace": source_key,
                    "externalId": row["col:alternativeID"],
                    "providerRelease": source["release"],
                    "reviewStatus": "provisional",
                    "provenance": provenance(source["release"], record_id, manifest),
                }
                writers["external_ids"].write(external)
                counters[f"{source_key}.external_ids"] += 1
            writers["name_usages"].write(usage)
            writers["placements"].write(placement_record(
                source_key, record_id, usage_id, concept_id,
                row.get("col:parentID"), rank, name,
                manifest["snapshotId"], manifest,
            ))
            counters[f"{source_key}.name_usages"] += 1
            counters[f"{source_key}.placements"] += 1
            if row.get("col:class") in {"Mammalia", "Aves", "Reptilia", "Amphibia"}:
                tetrapod_index.setdefault(name.casefold(), []).append(
                    (usage_id, source_key)
                )
            count += 1
            if limit and count >= limit:
                break


def emit_mdd(source, manifests, limits, writers, counters, tetrapod_index):
    manifest = source["manifest_value"]
    species_by_id = {}
    species_limit = limits
    with source["species"].open(encoding="utf-8-sig", newline="") as handle:
        for row_index, row in enumerate(csv.DictReader(handle), start=1):
            record_id = row.get("id") or f"row:{row_index}"
            name = (row.get("sciName") or "").replace("_", " ")
            usage_id = deterministic_id(
                "name-usage", f"mdd:{manifest['snapshotId']}:{record_id}"
            )
            concept_id = deterministic_id(
                "taxon", f"mdd:{manifest['snapshotId']}:{record_id}"
            )
            species_by_id[record_id] = usage_id
            writers["concepts"].write(concept_record(
                concept_id, "mdd", record_id, name, "species",
                row.get("extinct") == "1", manifest,
                {"mddSpeciesId": record_id},
            ))
            usage = usage_record(
                usage_id, concept_id, source["release"], record_id, name, "species",
                "accepted", None, row, manifest,
            )
            usage["classificationContext"]["path"] = [
                {"rank": rank, "name": value}
                for rank in [
                    "subclass", "infraclass", "magnorder", "superorder", "order",
                    "suborder", "infraorder", "parvorder", "superfamily", "family",
                    "subfamily", "tribe", "subtribe", "genus",
                ]
                if (value := row.get(rank))
                and value not in {"NA", ""}
            ] + [{"rank": "species", "name": name}]
            writers["name_usages"].write(usage)
            writers["external_ids"].write({
                "id": deterministic_id("external-id", f"mdd:{record_id}"),
                "subjectType": "name_usage",
                "subjectId": usage_id,
                "namespace": "MDD",
                "externalId": record_id,
                "providerRelease": source["release"],
                "reviewStatus": "provisional",
                "provenance": provenance(source["release"], record_id, manifest),
            })
            counters["mdd.external_ids"] += 1
            writers["placements"].write(placement_record(
                "mdd", record_id, usage_id, concept_id, None, "species", name,
                manifest["snapshotId"], manifest,
            ))
            tetrapod_index.setdefault(name.casefold(), []).append((usage_id, "mdd"))
            counters["mdd.species"] += 1
            if species_limit and row_index >= species_limit:
                break
    synonym_limit = limits
    with source["synonyms"].open(encoding="utf-8-sig", newline="") as handle:
        for row_index, row in enumerate(csv.DictReader(handle), start=1):
            record_id = row.get("MDD_syn_ID") or f"synonym-row:{row_index}"
            accepted_id = row.get("MDD_species_id")
            accepted_usage_id = species_by_id.get(accepted_id)
            concept_id = (
                deterministic_id("taxon", f"mdd:{manifest['snapshotId']}:{accepted_id}")
                if accepted_id else None
            )
            usage_id = deterministic_id(
                "name-usage", f"mdd:{manifest['snapshotId']}:synonym:{record_id}"
            )
            name = row.get("MDD_original_combination") or row.get("MDD_root_name") or record_id
            writers["name_usages"].write(usage_record(
                usage_id, concept_id, source["release"], record_id, name,
                row.get("MDD_original_rank") or None, "synonym",
                row.get("MDD_species_id"), row, manifest, accepted_usage_id,
            ))
            counters["mdd.synonyms"] += 1
            if synonym_limit and row_index >= synonym_limit:
                break


def emit_avilist(source, limit, writers, counters, tetrapod_index):
    manifest = source["manifest_value"]
    for row_index, row in enumerate(parse_xlsx_rows(source["path"], limit=limit), start=1):
        rank = row.get("RANK")
        name = row.get("SCIENTIFIC NAME") or ""
        if not rank or not name:
            continue
        record_id = row.get("AVIBASE ID") or f"row:{row_index}"
        usage_id = deterministic_id(
            "name-usage", f"avilist:{manifest['snapshotId']}:{record_id}:{rank}"
        )
        concept_id = deterministic_id(
            "taxon", f"avilist:{manifest['snapshotId']}:{record_id}:{rank}"
        ) if rank in {"species", "subspecies", "genus", "family", "order"} else None
        if concept_id:
            writers["concepts"].write(concept_record(
                concept_id, "avilist", record_id, name, rank,
                bool(row.get("EXTINCTION STATUS")),
                manifest, {"rank": rank},
            ))
            counters["avilist.concepts"] += 1
        usage = usage_record(
            usage_id, concept_id, source["release"], record_id, name, rank,
            "accepted", None, row, manifest,
        )
        usage["classificationContext"]["path"] = [
            {"rank": path_rank, "name": row[field]}
            for field, path_rank in [("ORDER", "order"), ("FAMILY", "family")]
            if row.get(field)
        ] + [{"rank": rank, "name": name}]
        writers["name_usages"].write(usage)
        writers["placements"].write(placement_record(
            "avilist", record_id, usage_id, concept_id, None, rank, name,
            manifest["snapshotId"], manifest,
        ))
        if row.get("AVIBASE ID"):
            writers["external_ids"].write({
                "id": deterministic_id("external-id", f"avilist:{record_id}"),
                "subjectType": "name_usage",
                "subjectId": usage_id,
                "namespace": "AviBase",
                "externalId": row["AVIBASE ID"],
                "providerRelease": source["release"],
                "reviewStatus": "provisional",
                "provenance": provenance(source["release"], record_id, manifest),
            })
            counters["avilist.external_ids"] += 1
        if rank == "species":
            tetrapod_index.setdefault(name.casefold(), []).append((usage_id, "avilist"))
        counters["avilist.name_usages"] += 1


def emit_reptiles(source, limit, writers, counters, tetrapod_index):
    manifest = source["manifest_value"]
    for row_index, row in enumerate(parse_xlsx_rows(source["path"], limit=limit), start=1):
        name = row.get("Species") or ""
        if not name:
            continue
        record_id = row.get("sp_id") or f"row:{row_index}"
        usage_id = deterministic_id(
            "name-usage", f"reptile_database:{manifest['snapshotId']}:{record_id}"
        )
        concept_id = deterministic_id(
            "taxon", f"reptile_database:{manifest['snapshotId']}:{record_id}"
        )
        writers["concepts"].write(concept_record(
            concept_id, "reptile_database", record_id, name, "species",
            None, manifest, {"sourceSpeciesId": record_id},
        ))
        usage = usage_record(
            usage_id, concept_id, source["release"], record_id, name, "species",
            "accepted", None, row, manifest,
        )
        usage["classificationContext"]["path"] = [
            {"rank": "order", "name": row["order"]},
            {"rank": "family", "name": row["Family"]},
            {"rank": "genus", "name": name.split(" ")[0]},
            {"rank": "species", "name": name},
        ]
        writers["name_usages"].write(usage)
        counters["reptile_database.concepts"] += 1
        writers["external_ids"].write({
            "id": deterministic_id("external-id", f"reptile_database:{record_id}"),
            "subjectType": "name_usage",
            "subjectId": usage_id,
            "namespace": "Reptile Database species ID",
            "externalId": str(record_id),
            "providerRelease": source["release"],
            "reviewStatus": "provisional",
            "provenance": provenance(source["release"], record_id, manifest),
        })
        counters["reptile_database.external_ids"] += 1
        writers["placements"].write(placement_record(
            "reptile_database", record_id, usage_id, concept_id, None,
            "species", name, manifest["snapshotId"], manifest,
        ))
        tetrapod_index.setdefault(name.casefold(), []).append(
            (usage_id, "reptile_database")
        )
        counters["reptile_database.name_usages"] += 1


def normalized_name(name):
    return " ".join((name or "").casefold().split())


def emit_name_candidates(writers, tetrapod_index, counters):
    for name, entries in sorted(tetrapod_index.items()):
        providers = {provider for _, provider in entries}
        if len(entries) < 2 or len(providers) < 2:
            continue
        unique_entries = list(dict.fromkeys(entries))
        by_provider = {}
        for entry in unique_entries:
            by_provider.setdefault(entry[1], []).append(entry)
        ambiguous = any(len(items) > 1 for items in by_provider.values())
        base = unique_entries[0]
        for candidate in unique_entries[1:]:
            writers["candidate_matches"].write({
                "id": deterministic_id(
                    "source-mapping",
                    f"name-only:{normalized_name(name)}:{base[0]}:{candidate[0]}",
                ),
                "sourceNameUsageId": base[0],
                "candidateNameUsageId": candidate[0],
                "method": "normalized_name_only",
                "status": "unresolved" if ambiguous else "provisional",
                "scope": "Exact normalized name; candidate review required; ambiguous provider multiplicity remains unresolved."
                if ambiguous
                else "Exact normalized name across provider records; candidate review required.",
                "evidence": {
                    "normalizedName": normalized_name(name),
                    "providers": [base[1], candidate[1]],
                },
            })
            counters["candidateMatches.unresolved" if ambiguous else "candidateMatches.provisional"] += 1


def file_hash(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--limit-col", type=int)
    parser.add_argument("--limit-other", type=int)
    parser.add_argument("--skip-col-xr", action="store_true")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)

    manifests = source_manifests()
    for key, source in SOURCES.items():
        source["manifest_value"] = manifests[key]

    writer_names = {
        "concepts": output / "registry/concepts.jsonl.gz",
        "name_usages": output / "registry/name-usages.jsonl.gz",
        "external_ids": output / "registry/external-identifiers.jsonl.gz",
        "placements": output / "classifications/placements.jsonl.gz",
        "candidate_matches": output / "reconciliation/candidate-matches.jsonl.gz",
    }
    writers = {key: GzipJsonlWriter(path) for key, path in writer_names.items()}
    counters = Counter()
    tetrapod_index = {}
    try:
        emit_col("col_base", SOURCES["col_base"], args.limit_col, writers, counters, tetrapod_index)
        if not args.skip_col_xr:
            emit_col("col_xr", SOURCES["col_xr"], args.limit_col, writers, counters, tetrapod_index)
        emit_mdd(SOURCES["mdd"], manifests, args.limit_other, writers, counters, tetrapod_index)
        emit_avilist(SOURCES["avilist"], args.limit_other, writers, counters, tetrapod_index)
        emit_reptiles(SOURCES["reptile_database"], args.limit_other, writers, counters, tetrapod_index)
        emit_name_candidates(writers, tetrapod_index, counters)
    finally:
        for writer in writers.values():
            writer.close()

    registry_snapshot_id = deterministic_id(
        "registry-snapshot",
        "multi-source-v1:" + ":".join(
            manifests[key]["snapshotId"] for key in sorted(manifests)
        ),
    )
    components = []
    for key, path in writer_names.items():
        components.append({
            "id": key,
            "kind": "registry" if key in {"concepts", "name_usages", "external_ids"} else "classification_release" if key == "placements" else "source_snapshot",
            "path": str(path.relative_to(output)),
            "schema": "data/schemas/taxonomy-registry.schema.json",
            "schemaVersion": SCHEMA_VERSION,
            "sha256": file_hash(path),
            "sizeBytes": path.stat().st_size,
            "recordCount": sum(
                value for name, value in counters.items()
                if (key == "concepts" and name.endswith("concepts"))
                or (key == "name_usages" and (name.endswith("name_usages") or name == "mdd.species" or name == "mdd.synonyms"))
                or (key == "external_ids" and name.endswith("external_ids"))
                or (key == "placements" and name.endswith("placements"))
                or (key == "candidate_matches" and name.startswith("candidateMatches"))
            ),
            "required": True,
        })
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "packageId": deterministic_id("taxonomy-package", f"full-multi-source-v1:{registry_snapshot_id}"),
        "packageVersion": "1.0.0",
        "createdAt": CREATED_AT,
        "registrySnapshotId": registry_snapshot_id,
        "compatibility": {
            "legacyTaxonomySchema": "data/schemas/taxonomy.schema.json",
            "legacyHypothesisSchema": "data/schemas/hypothesis.schema.json",
            "migrationNotes": [
                "Logical records conform to taxonomy registry and classification schemas; records are line-delimited and gzip compressed for scale.",
                "No curated classification is emitted.",
            ],
        },
        "sourceSnapshotManifests": {
            key: {
                "snapshotId": manifests[key]["snapshotId"],
                "manifestPath": f"data/source-snapshots/{SOURCES[key]['manifest']}",
                "release": manifests[key]["release"],
            }
            for key in sorted(manifests)
        },
        "components": components,
        "provenance": {
            "sources": [
                {
                    "provider": manifests[key]["provider"],
                    "providerRelease": manifests[key]["release"],
                    "sourceSnapshotId": manifests[key]["snapshotId"],
                    "method": "streaming source ingestion",
                }
                for key in sorted(manifests)
            ],
            "software": "scripts/build_full_taxonomy_registry.py",
        },
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    )
    audit = {
        "schemaVersion": SCHEMA_VERSION,
        "packageVersion": manifest["packageVersion"],
        "registrySnapshotId": registry_snapshot_id,
        "counts": dict(sorted(counters.items())),
        "limitations": [
            "Each source record receives an independent provisional candidate concept; cross-provider identity is not automatically accepted.",
            "CoL synonyms link to accepted source records where the source parent/accepted relationship exists.",
            "Name-only reconciliation is limited to the tetrapod classes represented by the retained specialized provider records.",
            "NCBI and ASW audit-only sources are excluded from full ingestion.",
            "No curated classification or phylogeny correspondence is built.",
        ],
    }
    (output / "audit.json").write_text(
        json.dumps(audit, indent=2, sort_keys=True) + "\n"
    )
    print(json.dumps(audit, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

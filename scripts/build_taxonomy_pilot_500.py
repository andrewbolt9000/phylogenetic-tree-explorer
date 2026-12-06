#!/usr/bin/env python3
"""Build the taxonomy-first 500-candidate pilot from retained audit inputs."""

import csv
import hashlib
import json
import uuid
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "taxonomy-pilots" / "tetrapod-500-v1"
ROSTER = ROOT / "data/initial_lists/cladovision_initial_500_animal_candidates.csv"
AUDIT = ROOT / "data/initial_lists/cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv"
CLASSIFICATIONS = ROOT / "data/working-314/classifications"
CONFLICTS = ROOT / "data/initial_lists/taxonomic_conflict_review_v4/distinct_conflicts_v4.csv"

SCHEMA_VERSION = "1.0"
PACKAGE_VERSION = "1.0.0"
CREATED_AT = "2026-12-01T00:00:00Z"
REGISTRY_SNAPSHOT = "snapshot:taxonomy-pilot-500-v1:registry"

PROVIDER_PREFIXES = {
    "NCBI": "NCBI",
    "MDD": "MDD",
    "AviList": "AviList",
    "Reptile Database": "Reptile_Database",
    "ASW": "ASW",
}

RELEASES = {
    "NCBI": "NCBI taxdump candidate audit 2026-11-20",
    "MDD": "MDD v2.5, 2026-07-28",
    "AviList": "AviList v2026",
    "Reptile Database": "Reptile Database 2026-10-01",
    "ASW": "ASW 6.2 audit 2026-11-20",
    "col_base": "COL26.10 base, dataset 316595",
}


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def deterministic_uuid(record_type, source_key):
    digest = hashlib.sha256(f"{record_type}\0{source_key}".encode()).digest()
    raw = bytearray(digest[:16])
    raw[6] = (raw[6] & 0x0F) | 0x40
    raw[8] = (raw[8] & 0x3F) | 0x80
    return f"pe:{record_type}:{uuid.UUID(bytes=bytes(raw))}"


def provenance(provider, record_id, release, note=None):
    source = {
        "provider": provider,
        "sourceRecordId": str(record_id),
        "providerRelease": release,
        "method": "retained audit/source assertion",
    }
    if note:
        source["notes"] = note
    return {"sources": [source]}


def provider_assertion(row, provider):
    prefix = PROVIDER_PREFIXES[provider]
    status = row.get(f"{prefix}_match_status", "")
    result = {
        "status": status,
        "name": "",
        "id": "",
        "rank": "",
        "path": [],
        "review_note": row.get(f"{prefix}_review_note", ""),
    }
    if provider == "NCBI":
        result.update(
            name=row.get("NCBI_accepted_scientific_name", ""),
            external_id=row.get("NCBI_taxid", ""),
            rank=row.get("NCBI_rank", ""),
            path=[
                ("phylum", row.get("NCBI_lineage_phylum", "")),
                ("class", row.get("NCBI_lineage_class", "")),
                ("order", row.get("NCBI_order", "")),
                ("family", row.get("NCBI_family", "")),
                ("genus", row.get("NCBI_lineage_genus", "")),
                ("species", row.get("NCBI_accepted_scientific_name", "")),
            ],
        )
    elif provider == "MDD":
        result.update(
            name=row.get("MDD_scientific_name", ""),
            external_id=row.get("MDD_id", ""),
            rank="species" if row.get("MDD_scientific_name") else "",
            path=[
                ("class", "Mammalia" if row.get("MDD_scientific_name") else ""),
                ("order", row.get("MDD_order", "")),
                ("family", row.get("MDD_family", "")),
                ("genus", row.get("MDD_scientific_name", "").split(" ")[0]
                if row.get("MDD_scientific_name")
                else ""),
                ("species", row.get("MDD_scientific_name", "")),
            ],
        )
    elif provider == "AviList":
        result.update(
            name=row.get("AviList_scientific_name", ""),
            external_id=row.get("AviList_avibase_id", ""),
            rank="species" if row.get("AviList_scientific_name") else "",
            path=[
                ("class", "Aves" if row.get("AviList_scientific_name") else ""),
                ("order", row.get("AviList_order", "")),
                ("family", row.get("AviList_family", "")),
                ("genus", row.get("AviList_scientific_name", "").split(" ")[0]
                if row.get("AviList_scientific_name")
                else ""),
                ("species", row.get("AviList_scientific_name", "")),
            ],
        )
    elif provider == "Reptile Database":
        result.update(
            name=row.get("Reptile_Database_accepted_scientific_name", ""),
            external_id=row.get("Reptile_Database_species_id", ""),
            rank="species" if row.get("Reptile_Database_accepted_scientific_name") else "",
            path=[
                ("class", "Reptilia" if row.get("Reptile_Database_accepted_scientific_name") else ""),
                ("order", row.get("Reptile_Database_order", "")),
                ("family", row.get("Reptile_Database_family", "")),
                ("genus", row.get("Reptile_Database_accepted_scientific_name", "").split(" ")[0]
                if row.get("Reptile_Database_accepted_scientific_name")
                else ""),
                ("species", row.get("Reptile_Database_accepted_scientific_name", "")),
            ],
        )
    elif provider == "ASW":
        result.update(
            name=row.get("ASW_accepted_scientific_name", ""),
            external_id=row.get("ASW_record_url", ""),
            rank="species" if row.get("ASW_accepted_scientific_name") else "",
            path=[
                ("class", "Amphibia" if row.get("ASW_accepted_scientific_name") else ""),
                ("order", row.get("ASW_order", "")),
                ("family", row.get("ASW_family", "")),
                ("genus", row.get("ASW_accepted_scientific_name", "").split(" ")[0]
                if row.get("ASW_accepted_scientific_name")
                else ""),
                ("species", row.get("ASW_accepted_scientific_name", "")),
            ],
        )
    result["path"] = [item for item in result["path"] if item[1]]
    return result


def mapping_state(assertion):
    status = assertion["status"]
    if status in {"exact_scientific_name", "matched", "exact_species", "exact_accepted_name_match", "exact_name_match"}:
        return "provisional"
    if status in {"synonym_name", "matched_with_name_difference", "accepted_name_change", "accepted_name_crosswalk"}:
        return "provisional"
    if status in {"taxonomic_disagreement_or_rank_difference", "review_required_taxon_complex"}:
        return "unresolved"
    return "unresolved"


def name_status(assertion):
    status = assertion["status"]
    if status in {"exact_scientific_name", "matched", "exact_species", "exact_accepted_name_match", "exact_name_match"}:
        return "accepted"
    if "synonym" in status or "crosswalk" in status or "change" in status:
        return "synonym"
    if "no_name_match" in status:
        return "unresolved"
    return "provisional"


roster = read_csv(ROSTER)
audit = read_csv(AUDIT)
conflict_review = read_csv(CONFLICTS)
reviewed_conflict_ids = {row["candidate_id"] for row in conflict_review}
audit_by_id = {row["candidate_id"]: row for row in audit}
if len(roster) != 500 or len(audit_by_id) != 500:
    raise RuntimeError(f"Expected 500 roster/audit rows; found {len(roster)}/{len(audit_by_id)}")

snapshot_id = deterministic_uuid("registry-snapshot", REGISTRY_SNAPSHOT)
concepts = []
name_usages = []
external_ids = []
classifications = {
    provider: {
        "schemaVersion": SCHEMA_VERSION,
        "classificationId": deterministic_uuid("classification", f"pilot500:{provider}"),
        "releaseId": deterministic_uuid("classification-release", f"pilot500:{provider}:{RELEASES[provider]}"),
        "releaseLabel": RELEASES[provider],
        "classificationType": "provider_source",
        "provider": provider,
        "providerRelease": RELEASES[provider],
        "registrySnapshotId": snapshot_id,
        "createdAt": CREATED_AT,
        "placements": [],
        "provenance": provenance(provider, "pilot-500-audit", RELEASES[provider]),
    }
    for provider in PROVIDER_PREFIXES
}

curated = {
    "schemaVersion": SCHEMA_VERSION,
    "classificationId": deterministic_uuid("classification", "pilot500:curated"),
    "releaseId": deterministic_uuid("classification-release", "pilot500:curated:1"),
    "releaseLabel": "CladoVision pilot 500 curated candidate classification v1",
    "classificationType": "curated_reference",
    "provider": "CladoVision",
    "providerRelease": "pilot-1.0",
    "registrySnapshotId": snapshot_id,
    "createdAt": CREATED_AT,
    "placements": [],
    "provenance": provenance("CladoVision", "500-candidate audit", "pilot-1.0"),
}

placement_counters = Counter()
concept_status = Counter()
provider_usage_counts = Counter()
unresolved_candidates = []
missing_coverage = Counter()
conflict_candidates = set()

for candidate in roster:
    candidate_id = candidate["candidate_id"]
    row = audit_by_id[candidate_id]
    scientific_name = candidate["scientific_name_candidate"]
    concept_id = deterministic_uuid("taxon", f"pilot500:candidate:{candidate_id}")
    concept_status["provisional"] += 1
    concepts.append({
        "id": concept_id,
        "lifecycleStatus": "provisional",
        "extinct": None,
        "circumscription": {
            "description": (
                f"Provisional pilot concept scoped to candidate {candidate_id} "
                f"({scientific_name}); not a universal identity decision."
            ),
            "basis": "Candidate roster plus explicit retained source assertions",
            "evidenceRefs": [
                f"candidate:{candidate_id}",
                f"audit:{candidate_id}",
            ],
        },
        "provenance": provenance(
            "CladoVision candidate roster",
            candidate_id,
            "cladovision_initial_500_animal_candidates.csv",
            "Pilot concept remains provisional until human review.",
        ),
    })
    roster_usage_id = deterministic_uuid(
        "name-usage", f"pilot500:roster:{candidate_id}:{scientific_name}"
    )
    name_usages.append({
        "id": roster_usage_id,
        "sourceReleaseId": "CladoVision initial 500 roster",
        "sourceRecordId": candidate_id,
        "scientificName": scientific_name,
        "rank": "species",
        "status": "provisional",
        "classificationContext": {
            "classificationId": "CladoVision candidate roster",
            "parentSourceRecordId": None,
            "path": [{"rank": "species", "name": scientific_name}],
        },
        "mappedConceptId": concept_id,
        "mappingStatus": "provisional",
        "provenance": provenance("CladoVision candidate roster", candidate_id, "initial-500"),
    })

    exact_or_crosswalk = []
    for provider in PROVIDER_PREFIXES:
        assertion = provider_assertion(row, provider)
        if not assertion["name"]:
            missing_coverage[provider] += 1
            continue
        source_id = assertion["external_id"] or f"{candidate_id}:{provider}"
        usage_id = deterministic_uuid(
            "name-usage",
            f"pilot500:{provider}:{RELEASES[provider]}:{source_id}:{assertion['name']}",
        )
        state = mapping_state(assertion)
        usage_status = name_status(assertion)
        name_usages.append({
            "id": usage_id,
            "sourceReleaseId": f"{provider}:{RELEASES[provider]}",
            "sourceRecordId": str(source_id),
            "scientificName": assertion["name"],
            "rank": assertion["rank"] or None,
            "status": usage_status,
            "classificationContext": {
                "classificationId": classifications[provider]["classificationId"],
                "parentSourceRecordId": None,
                "path": [{"rank": rank, "name": name} for rank, name in assertion["path"]],
            },
            "originalScientificName": row.get("scientific_name_candidate", ""),
            "originalSourceValues": {
                "matchStatus": assertion["status"],
                "reviewNote": assertion["review_note"],
                "acceptedOrSourceName": assertion["name"],
                "externalId": assertion["external_id"],
            },
            "mappedConceptId": concept_id if state != "rejected" else None,
            "mappingStatus": state,
            "provenance": provenance(
                provider,
                source_id,
                RELEASES[provider],
                assertion["review_note"] or None,
            ),
        })
        provider_usage_counts[provider] += 1
        if assertion["external_id"]:
            external_ids.append({
                "id": deterministic_uuid(
                    "external-id",
                    f"pilot500:{provider}:{source_id}:{usage_id}",
                ),
                "subjectType": "name_usage",
                "subjectId": usage_id,
                "namespace": provider,
                "externalId": str(assertion["external_id"]),
                "providerRelease": RELEASES[provider],
                "reviewStatus": state,
                "provenance": provenance(provider, source_id, RELEASES[provider]),
            })

        parent_id = None
        for depth, (rank, name) in enumerate(assertion["path"]):
            placement_id = deterministic_uuid(
                "classification-placement",
                f"pilot500:{provider}:{RELEASES[provider]}:{candidate_id}:{depth}:{rank}:{name}",
            )
            classifications[provider]["placements"].append({
                "id": placement_id,
                "subjectId": concept_id if rank == "species" else usage_id,
                "subjectType": "taxon" if rank == "species" else "name_usage",
                "parentPlacementId": parent_id,
                "rank": rank,
                "displayName": name,
                "sourceNameUsageId": usage_id,
                "reviewStatus": state,
                "evidenceRefs": [f"{provider}:{source_id}"],
            })
            parent_id = placement_id
        if state == "provisional":
            exact_or_crosswalk.append(provider)
        if state == "unresolved":
            conflict_candidates.add(candidate_id)

    if exact_or_crosswalk:
        source_provider = exact_or_crosswalk[0]
        source_assertion = provider_assertion(row, source_provider)
        parent_id = None
        for depth, (rank, name) in enumerate(source_assertion["path"]):
            placement_id = deterministic_uuid(
                "classification-placement",
                f"pilot500:curated:{candidate_id}:{depth}:{rank}:{name}",
            )
            curated["placements"].append({
                "id": placement_id,
                "subjectId": concept_id if rank == "species" else roster_usage_id,
                "subjectType": "taxon" if rank == "species" else "name_usage",
                "parentPlacementId": parent_id,
                "rank": rank,
                "displayName": name,
                "sourceNameUsageId": roster_usage_id,
                "reviewStatus": "provisional",
                "evidenceRefs": [f"candidate:{candidate_id}", *[f"provider:{item}" for item in exact_or_crosswalk]],
            })
            parent_id = placement_id
    else:
        unresolved_candidates.append(candidate_id)

# The 500 roster has no extinct MDD candidate. Add one explicitly out-of-roster
# source case so the pilot exercises extinct status without expanding the roster.
mdd_source = json.loads(
    (ROOT / "data/providers/mdd-v2.5/species.json").read_text()
)
extinct_entry = next(
    entry for entry in mdd_source["entries"]
    if entry["source_values"].get("extinct") == "1"
)
extinct_concept_id = deterministic_uuid(
    "taxon", f"pilot500:source-only:MDD:{extinct_entry['provider_record_id']}"
)
extinct_usage_id = deterministic_uuid(
    "name-usage",
    f"pilot500:source-only:MDD:{extinct_entry['provider_record_id']}:{extinct_entry['normalized']['scientific_name']}",
)
concepts.append({
    "id": extinct_concept_id,
    "lifecycleStatus": "provisional",
    "extinct": True,
    "circumscription": {
        "description": (
            f"Out-of-roster MDD source-only concept for "
            f"{extinct_entry['normalized']['scientific_name']}."
        ),
        "basis": "MDD v2.5 source record explicitly marked extinct",
        "evidenceRefs": [f"MDD:{extinct_entry['provider_record_id']}"],
    },
    "provenance": provenance(
        "Mammal Diversity Database",
        extinct_entry["provider_record_id"],
        RELEASES["MDD"],
        "Representative extinct taxon added as an explicitly out-of-roster source case.",
    ),
})
concept_status["provisional"] += 1
extinct_path = [
    ("class", "Mammalia"),
    ("order", extinct_entry["classification"].get("order", "")),
    ("family", extinct_entry["classification"].get("family", "")),
    ("genus", extinct_entry["classification"].get("genus", "")),
    ("species", extinct_entry["normalized"]["scientific_name"]),
]
extinct_path = [item for item in extinct_path if item[1]]
name_usages.append({
    "id": extinct_usage_id,
    "sourceReleaseId": f"MDD:{RELEASES['MDD']}",
    "sourceRecordId": extinct_entry["provider_record_id"],
    "scientificName": extinct_entry["normalized"]["scientific_name"],
    "rank": "species",
    "status": "accepted",
    "classificationContext": {
        "classificationId": classifications["MDD"]["classificationId"],
        "parentSourceRecordId": None,
        "path": [{"rank": rank, "name": name} for rank, name in extinct_path],
    },
    "mappedConceptId": extinct_concept_id,
    "mappingStatus": "provisional",
    "originalScientificName": extinct_entry["original"].get("sciName"),
    "originalSourceValues": dict(extinct_entry["source_values"]),
    "provenance": provenance(
        "Mammal Diversity Database",
        extinct_entry["provider_record_id"],
        RELEASES["MDD"],
        "Source-only extinct case; not part of the 500-candidate roster.",
    ),
})
provider_usage_counts["MDD"] += 1
external_ids.append({
    "id": deterministic_uuid(
        "external-id",
        f"pilot500:source-only:MDD:{extinct_entry['provider_record_id']}:{extinct_usage_id}",
    ),
    "subjectType": "name_usage",
    "subjectId": extinct_usage_id,
    "namespace": "MDD",
    "externalId": extinct_entry["provider_record_id"],
    "providerRelease": RELEASES["MDD"],
    "reviewStatus": "provisional",
    "provenance": provenance(
        "Mammal Diversity Database",
        extinct_entry["provider_record_id"],
        RELEASES["MDD"],
    ),
})
parent_id = None
for depth, (rank, name) in enumerate(extinct_path):
    placement_id = deterministic_uuid(
        "classification-placement",
        f"pilot500:source-only:MDD:{extinct_entry['provider_record_id']}:{depth}:{rank}:{name}",
    )
    classifications["MDD"]["placements"].append({
        "id": placement_id,
        "subjectId": extinct_concept_id if rank == "species" else extinct_usage_id,
        "subjectType": "taxon" if rank == "species" else "name_usage",
        "parentPlacementId": parent_id,
        "rank": rank,
        "displayName": name,
        "sourceNameUsageId": extinct_usage_id,
        "reviewStatus": "provisional",
        "evidenceRefs": [f"MDD:{extinct_entry['provider_record_id']}"],
    })
    parent_id = placement_id

# Catalogue of Life Base: retained source records are available only for existing Working 314 classifications.
col_classification = classifications["col_base"] = {
    "schemaVersion": SCHEMA_VERSION,
    "classificationId": deterministic_uuid("classification", "pilot500:col_base"),
    "releaseId": deterministic_uuid("classification-release", f"pilot500:col_base:{RELEASES['col_base']}"),
    "releaseLabel": RELEASES["col_base"],
    "classificationType": "provider_source",
    "provider": "Catalogue of Life",
    "providerRelease": RELEASES["col_base"],
    "registrySnapshotId": snapshot_id,
    "createdAt": CREATED_AT,
    "placements": [],
    "provenance": provenance("Catalogue of Life", "316595", RELEASES["col_base"]),
}

candidate_to_concept = {
    row["candidate_id"]: deterministic_uuid("taxon", f"pilot500:candidate:{row['candidate_id']}")
    for row in roster
}
for candidate_file in sorted(CLASSIFICATIONS.glob("*.json"), key=lambda path: int(path.stem)):
    candidate_id = candidate_file.stem
    if candidate_id not in candidate_to_concept:
        continue
    data = json.loads(candidate_file.read_text())
    records = data.get("col_base") or []
    if not records or not records[0].get("accepted_records"):
        missing_coverage["Catalogue of Life"] += 1
        continue
    accepted = records[0]["accepted_records"][0]
    usage_id = deterministic_uuid(
        "name-usage", f"pilot500:col_base:{accepted['ID']}:{accepted['scientificName']}"
    )
    concept_id = candidate_to_concept[candidate_id]
    accepted_path = [
        {"rank": rank, "name": accepted[rank]}
        for rank in ["kingdom", "phylum", "subphylum", "class", "order", "family", "genus", "species"]
        if accepted.get(rank)
    ]
    name_usages.append({
        "id": usage_id,
        "sourceReleaseId": f"Catalogue of Life:{RELEASES['col_base']}",
        "sourceRecordId": accepted["ID"],
        "scientificName": accepted["scientificName"],
        "rank": accepted.get("rank") or None,
        "status": "accepted",
        "classificationContext": {
            "classificationId": col_classification["classificationId"],
            "parentSourceRecordId": accepted.get("parentID") or None,
            "path": accepted_path,
        },
        "originalScientificName": accepted["scientificName"],
        "originalSourceValues": {
            "status": accepted.get("status"),
            "nameStatus": accepted.get("nameStatus"),
            "authorship": accepted.get("authorship"),
        },
        "mappedConceptId": concept_id,
        "mappingStatus": "provisional",
        "provenance": provenance(
            "Catalogue of Life",
            accepted["ID"],
            RELEASES["col_base"],
            "Exact retained Working-314 classification record; concept mapping remains provisional.",
        ),
    })
    provider_usage_counts["col_base"] += 1
    external_ids.append({
        "id": deterministic_uuid("external-id", f"pilot500:col:{accepted['ID']}:{usage_id}"),
        "subjectType": "name_usage",
        "subjectId": usage_id,
        "namespace": "Catalogue of Life",
        "externalId": accepted["ID"],
        "providerRelease": RELEASES["col_base"],
        "reviewStatus": "provisional",
        "provenance": provenance("Catalogue of Life", accepted["ID"], RELEASES["col_base"]),
    })
    for synonym in records[0].get("accepted_name_synonyms", {}).get(accepted["ID"], []):
        synonym_usage_id = deterministic_uuid(
            "name-usage",
            f"pilot500:col_base:synonym:{synonym['ID']}:{synonym['scientificName']}",
        )
        name_usages.append({
            "id": synonym_usage_id,
            "sourceReleaseId": f"Catalogue of Life:{RELEASES['col_base']}",
            "sourceRecordId": synonym["ID"],
            "scientificName": synonym["scientificName"],
            "originalScientificName": synonym.get("originalSpelling") or synonym["scientificName"],
            "rank": synonym.get("rank") or None,
            "status": "synonym",
            "acceptedNameUsageId": usage_id,
            "classificationContext": {
                "classificationId": col_classification["classificationId"],
                "parentSourceRecordId": synonym.get("parentID") or None,
                "path": [],
            },
            "mappedConceptId": concept_id,
            "mappingStatus": "provisional",
            "originalSourceValues": {
                "status": synonym.get("status"),
                "nameStatus": synonym.get("nameStatus"),
                "authorship": synonym.get("authorship"),
            },
            "provenance": provenance(
                "Catalogue of Life",
                synonym["ID"],
                RELEASES["col_base"],
                "Retained synonym assertion; concept correspondence remains provisional.",
            ),
        })
        external_ids.append({
            "id": deterministic_uuid(
                "external-id",
                f"pilot500:col:synonym:{synonym['ID']}:{synonym_usage_id}",
            ),
            "subjectType": "name_usage",
            "subjectId": synonym_usage_id,
            "namespace": "Catalogue of Life",
            "externalId": synonym["ID"],
            "providerRelease": RELEASES["col_base"],
            "reviewStatus": "provisional",
            "provenance": provenance(
                "Catalogue of Life", synonym["ID"], RELEASES["col_base"]
            ),
        })
    parent_id = None
    for depth, item in enumerate(accepted_path):
        placement_id = deterministic_uuid(
            "classification-placement",
            f"pilot500:col_base:{accepted['ID']}:{depth}:{item['rank']}:{item['name']}",
        )
        col_classification["placements"].append({
            "id": placement_id,
            "subjectId": concept_id if item["rank"] == "species" else usage_id,
            "subjectType": "taxon" if item["rank"] == "species" else "name_usage",
            "parentPlacementId": parent_id,
            "rank": item["rank"],
            "displayName": item["name"],
            "sourceNameUsageId": usage_id,
            "reviewStatus": "provisional",
            "evidenceRefs": [f"col_base:{accepted['ID']}"],
        })
        parent_id = placement_id

registry = {
    "schemaVersion": SCHEMA_VERSION,
    "snapshotId": snapshot_id,
    "createdAt": CREATED_AT,
    "concepts": concepts,
    "nameUsages": name_usages,
    "externalIdentifiers": external_ids,
}

all_classifications = list(classifications.values()) + [curated]
provider_files = {}
OUT.mkdir(parents=True, exist_ok=True)
for release in all_classifications:
    key = release["provider"].lower().replace(" ", "-")
    path = f"classifications/{key}.json"
    provider_files[key] = path

for release, path in zip(all_classifications, provider_files.values()):
    output = OUT / path
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(release, indent=2) + "\n")
(OUT / "registry.json").write_text(json.dumps(registry, indent=2) + "\n")

components = []
for component_id, path, kind, schema, records in [
    ("registry", "registry.json", "registry", "data/schemas/taxonomy-registry.schema.json", registry),
    *[
        (
            f"classification:{release['provider'].lower().replace(' ', '-')}",
            provider_files[release["provider"].lower().replace(" ", "-")],
            "classification_release",
            "data/schemas/classification-release.schema.json",
            release,
        )
        for release in all_classifications
    ],
]:
    encoded = json.dumps(records, indent=2).encode() + b"\n"
    components.append({
        "id": component_id,
        "kind": kind,
        "path": path,
        "schema": schema,
        "schemaVersion": SCHEMA_VERSION,
        "sha256": hashlib.sha256(encoded).hexdigest(),
        "sizeBytes": len(encoded),
        "recordCount": len(records.get("concepts", records.get("placements", []))),
        "required": True,
    })

manifest = {
    "schemaVersion": SCHEMA_VERSION,
    "packageId": deterministic_uuid("taxonomy-package", "pilot500:tetrapod-v1"),
    "packageVersion": PACKAGE_VERSION,
    "createdAt": CREATED_AT,
    "registrySnapshotId": snapshot_id,
    "compatibility": {
        "legacyTaxonomySchema": "data/schemas/taxonomy.schema.json",
        "legacyHypothesisSchema": "data/schemas/hypothesis.schema.json",
        "migrationNotes": [
            "Pilot candidate IDs remain external/source references; concepts use permanent typed IDs.",
            "Provider assertions remain source-specific; all curated pilot placements are provisional.",
            "No NCBI or ASW raw snapshot is claimed; assertions preserve audit provenance only.",
        ],
    },
    "components": components,
    "provenance": provenance(
        "CladoVision pilot builder",
        "scripts/build_taxonomy_pilot_500.py",
        PACKAGE_VERSION,
        "Deterministic transformation of retained roster/audit/classification records.",
    ),
}
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")

audit_report = {
    "dataset": "taxonomy-pilot-tetrapod-500-v1",
    "candidateCount": len(roster),
    "conceptCount": len(concepts),
    "rosterConceptCount": len(roster),
    "sourceOnlyConceptCount": 1,
    "nameUsageCount": len(name_usages),
    "externalIdentifierCount": len(external_ids),
    "providerUsageCounts": dict(sorted(provider_usage_counts.items())),
    "classificationPlacementCounts": {
        provider: len(release["placements"])
        for provider, release in classifications.items()
    },
    "curatedPlacementCount": len(curated["placements"]),
    "conceptStatusCounts": dict(concept_status),
    "missingCoverageByProvider": dict(sorted(missing_coverage.items())),
    "unresolvedCandidateCount": len(unresolved_candidates),
    "unresolvedCandidateIds": unresolved_candidates,
    "candidatesWithUnresolvedOrConflictAssertion": len(conflict_candidates),
    "conflictCandidateIds": sorted(
        conflict_candidates | reviewed_conflict_ids, key=int
    ),
    "reviewedClassificationConflictCount": len(conflict_review),
    "reviewedClassificationConflictIds": [
        row["conflict_id"] for row in conflict_review
    ],
    "limitations": [
        "All pilot concept allocations and curated placements are provisional; no universal taxon identity was adjudicated.",
        "NCBI and ASW assertions preserve retained audit records but their raw source snapshots are not in the repository.",
        "Catalogue of Life records are limited to retained candidate files in data/working-314/classifications.",
        "Missing enrichment is intentionally not a validation error.",
        f"Extinct representative {extinct_entry['normalized']['scientific_name']} is an out-of-roster MDD source-only case.",
    ],
}
(OUT / "audit.json").write_text(json.dumps(audit_report, indent=2) + "\n")
print(json.dumps(audit_report, indent=2))

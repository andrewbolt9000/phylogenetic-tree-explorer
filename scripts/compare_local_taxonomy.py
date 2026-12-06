#!/usr/bin/env python3
"""Compare a candidate roster with two independent local ColDP releases."""

import argparse
import csv
import hashlib
import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path


csv.field_size_limit(sys.maxsize)
ROOT = Path(__file__).resolve().parents[1]
INITIAL = ROOT / "data" / "initial_lists"
RAW = INITIAL / "raw_source"
SYNONYMS = {"synonym", "ambiguous synonym", "misapplied"}
TAXA = {"accepted", "provisionally accepted"}
RANKS = (
    "kingdom", "phylum", "subphylum", "class", "subclass", "order", "suborder",
    "superfamily", "family", "subfamily", "tribe", "subtribe", "genus",
    "subgenus", "section", "species",
)
SOURCE_GROUPS = ("NCBI", "MDD", "AviList", "Reptile_Database", "ASW")
USAGE_FIELDS = (
    "ID", "alternativeID", "nameAlternativeID", "sourceID", "parentID",
    "basionymID", "status", "scientificName", "authorship", "rank", "originalSpelling",
    "uninomial", "genericName", "infragenericEpithet", "specificEpithet",
    "infraspecificEpithet", "namePhrase",
    "nameStatus", "nameReferenceID", "accordingToID", "referenceID",
    "link", "nameRemarks", "remarks", *RANKS,
)


def json_text(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if not reader.fieldnames:
            raise ValueError(f"{path}: missing CSV header")
        return list(reader), reader.fieldnames


def tsv_rows(path, required):
    """ColDP TSV uses unquoted fields; keep raw backslash escapes unchanged."""
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter="\t", quoting=csv.QUOTE_NONE)
        header = next(reader, None)
        if not header:
            raise ValueError(f"{path}: missing header")
        names = [name.removeprefix("col:") for name in header]
        if len(set(names)) != len(names):
            raise ValueError(f"{path}: duplicate column names")
        missing = set(required) - set(names)
        if missing:
            raise ValueError(f"{path}: missing columns {sorted(missing)}")
        for line, values in enumerate(reader, 2):
            if len(values) != len(names):
                raise ValueError(f"{path}:{line}: expected {len(names)} fields, got {len(values)}")
            yield dict(zip(names, values))


def select_usage(row):
    return {key: row.get(key, "") for key in USAGE_FIELDS} | {
        "merged": row.get("clb:merged", "")
    }


def collect_usages(path, names=None, ids=None, synonym_parents=None, basionym_ids=None):
    """Keep only relevant records; iterate through the complete source table."""
    matches = []
    names = names or set()
    ids = ids or set()
    synonym_parents = synonym_parents or set()
    basionym_ids = basionym_ids or set()
    with path.open(encoding="utf-8-sig", newline="") as stream:
        header = stream.readline().rstrip("\r\n").split("\t")
        columns = [name.removeprefix("col:") for name in header]
        if len(set(columns)) != len(columns):
            raise ValueError(f"{path}: duplicate column names")
        missing = {"ID", "scientificName", "status", "parentID"} - set(columns)
        if missing:
            raise ValueError(f"{path}: missing columns {sorted(missing)}")
        positions = {key: columns.index(key) for key in ("ID", "scientificName", "status", "parentID")}
        basionym_position = columns.index("basionymID") if "basionymID" in columns else None
        for line_number, line in enumerate(stream, 2):
            values = line.rstrip("\r\n").split("\t")
            if len(values) != len(columns):
                raise ValueError(f"{path}:{line_number}: expected {len(columns)} fields, got {len(values)}")
            if (values[positions["scientificName"]] in names or values[positions["ID"]] in ids
                    or (values[positions["status"]] in SYNONYMS
                        and values[positions["parentID"]] in synonym_parents)
                    or (basionym_position is not None
                        and values[basionym_position] in basionym_ids)):
                matches.append(select_usage(dict(zip(columns, values))))
    return matches


def add_records(index, records):
    for row in records:
        index[row["ID"]].append(row)


def reference_ids(value):
    return {part.strip() for part in value.replace(",", "|").split("|") if part.strip()}


def metadata_fields(path):
    # Top-level scalars only; nested source metadata remains in the pinned file.
    result = {}
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            if line.startswith("source:"):
                break
            for key in ("key", "doi", "title", "alias", "issued", "version", "license", "url"):
                if line.startswith(key + ": "):
                    result[key] = line.split(": ", 1)[1].strip().strip('"')
    return result


def collect_release(folder, roster):
    usage_path = folder / "NameUsage.tsv"
    names = {row["scientific_name_candidate"] for row in roster}
    print(f"Reading {usage_path}: exact names", flush=True)
    matches = collect_usages(usage_path, names=names)
    match_ids = {row["ID"] for row in matches}
    accepted_ids = {row["ID"] for row in matches if row["status"] in TAXA}
    accepted_ids.update(row["parentID"] for row in matches
                        if row["status"] in SYNONYMS and row["parentID"])
    relation_subjects = match_ids | accepted_ids
    relations = []
    relation_path = folder / "NameRelation.tsv"
    for row in tsv_rows(relation_path, ("nameID", "relatedNameID", "type")):
        if row["nameID"] in relation_subjects or row["relatedNameID"] in relation_subjects:
            relations.append(row)
    concept_relations = []
    concept_path = folder / "TaxonConceptRelation.tsv"
    for row in tsv_rows(concept_path, ("taxonID", "relatedTaxonID", "type")):
        if row["taxonID"] in relation_subjects or row["relatedTaxonID"] in relation_subjects:
            concept_relations.append(row)

    related_ids = {
        value for row in matches for value in (row["parentID"], row["basionymID"]) if value
    }
    for rel in relations:
        related_ids.update((rel["nameID"], rel["relatedNameID"]))
    for rel in concept_relations:
        related_ids.update((rel["taxonID"], rel["relatedTaxonID"]))
    print(f"Reading {usage_path}: relationship endpoints", flush=True)
    index = defaultdict(list)
    basionym_ids = match_ids | {row["basionymID"] for row in matches if row["basionymID"]}
    add_records(index, collect_usages(
        usage_path, ids=related_ids | match_ids,
        synonym_parents=accepted_ids, basionym_ids=basionym_ids,
    ))
    # A matched synonym's accepted parent may have its own classification parent.
    parent_ids = {
        row["parentID"] for records in index.values() for row in records
        if row["parentID"] and row["parentID"] not in index
    }
    print(f"Reading {usage_path}: direct classification parents", flush=True)
    add_records(index, collect_usages(usage_path, ids=parent_ids))

    relevant_ids = set(index)
    vernacular = defaultdict(list)
    for row in tsv_rows(folder / "VernacularName.tsv", ("taxonID", "name")):
        if row["taxonID"] in relevant_ids:
            vernacular[row["taxonID"]].append(row)

    ref_ids = set()
    for records in index.values():
        for row in records:
            for field in ("referenceID", "nameReferenceID", "accordingToID"):
                ref_ids.update(reference_ids(row[field]))
    for row in relations + concept_relations:
        ref_ids.update(reference_ids(row.get("referenceID", "")))
    for records in vernacular.values():
        for row in records:
            ref_ids.update(reference_ids(row.get("referenceID", "")))
    references = defaultdict(list)
    for row in tsv_rows(folder / "Reference.tsv", ("ID", "citation")):
        if row["ID"] in ref_ids:
            references[row["ID"]].append(row)

    return matches, index, relations, concept_relations, vernacular, references, ref_ids


def build_audit(roster, collected):
    matches, index, relations, concept_relations, vernacular, references, _ = collected
    by_name = defaultdict(list)
    for row in matches:
        by_name[row["scientificName"]].append(row)
    by_id_rel = defaultdict(list)
    for row in relations:
        for key in {row["nameID"], row["relatedNameID"]}:
            by_id_rel[key].append(row)
    by_id_concept = defaultdict(list)
    for row in concept_relations:
        for key in {row["taxonID"], row["relatedTaxonID"]}:
            by_id_concept[key].append(row)
    synonym_by_parent = defaultdict(list)
    combinations_by_basionym = defaultdict(list)
    for records in index.values():
        for item in records:
            if item["status"] in SYNONYMS and item["parentID"]:
                synonym_by_parent[item["parentID"]].append(item)
            if item["basionymID"]:
                combinations_by_basionym[item["basionymID"]].append(item)
    audits = []
    for candidate in roster:
        found = by_name[candidate["scientific_name_candidate"]]
        for row in found or [None]:
            output = {
                "candidate_id": candidate["candidate_id"],
                "major_group": candidate["major_group"],
                "candidate_scientific_name": candidate["scientific_name_candidate"],
                "match_count": len(found),
            }
            if row is None:
                output.update(match_type="unmatched", review="unmatched", record=None)
                audits.append(output)
                continue
            status = row["status"]
            accepted = [row] if status in TAXA else (
                index.get(row["parentID"], []) if status in SYNONYMS else []
            )
            accepted = [item for item in accepted if item["status"] in TAXA]
            flags = []
            if len(found) > 1:
                flags.append("multiple_exact_name_records")
            if status in {"ambiguous synonym", "misapplied", "provisionally accepted"}:
                flags.append(status.replace(" ", "_"))
            if status in SYNONYMS and len(accepted) != 1:
                flags.append("accepted_target_unresolved_or_multiple")
            if status not in TAXA | SYNONYMS:
                flags.append("uninterpreted_status")
            if len(index[row["ID"]]) > 1:
                flags.append("duplicate_source_id")
            relation_ids = {row["ID"]} | {item["ID"] for item in accepted}
            applicable_relations = []
            applicable_concepts = []
            for identity in relation_ids:
                for rel in by_id_rel[identity]:
                    if not any(existing is rel for existing in applicable_relations):
                        applicable_relations.append(rel)
                for rel in by_id_concept[identity]:
                    if not any(existing is rel for existing in applicable_concepts):
                        applicable_concepts.append(rel)
            related = {
                endpoint: index.get(endpoint, [])
                for rel in applicable_relations
                for endpoint in (rel["nameID"], rel["relatedNameID"])
                if endpoint not in relation_ids
            }
            missing_related = sorted(key for key, value in related.items() if not value)
            if missing_related:
                flags.append("name_relation_endpoint_unresolved")
            parents = {
                taxon["parentID"]: index.get(taxon["parentID"], [])
                for taxon in accepted if taxon["parentID"]
            }
            if any(not items for items in parents.values()):
                flags.append("classification_parent_unresolved")
            ref_keys = set()
            synonyms = {item["ID"]: synonym_by_parent.get(item["ID"], []) for item in accepted}
            basionym = index.get(row["basionymID"], []) if row["basionymID"] else []
            combinations = combinations_by_basionym.get(row["basionymID"] or row["ID"], [])
            linked_records = [row, *accepted, *basionym, *combinations]
            for records in (*parents.values(), *related.values(), *synonyms.values()):
                linked_records.extend(records)
            for item in linked_records:
                for field in ("referenceID", "nameReferenceID", "accordingToID"):
                    ref_keys.update(reference_ids(item[field]))
            for rel in applicable_relations + applicable_concepts:
                ref_keys.update(reference_ids(rel.get("referenceID", "")))
            for taxon in accepted:
                for item in vernacular.get(taxon["ID"], []):
                    ref_keys.update(reference_ids(item.get("referenceID", "")))
            missing_references = sorted(key for key in ref_keys if not references.get(key))
            if missing_references:
                flags.append("reference_unresolved")
            output.update(
                match_type=("exact_accepted" if status in TAXA else
                            "exact_synonym" if status in SYNONYMS else "exact_other"),
                review=";".join(flags),
                record=row,
                accepted_records=accepted,
                classification_parent_records=parents,
                name_relations=applicable_relations,
                related_name_records=related,
                taxon_concept_relations=applicable_concepts,
                accepted_name_synonyms=synonyms,
                basionym_records=basionym,
                other_basionym_combinations=combinations,
                vernacular_names={taxon["ID"]: vernacular.get(taxon["ID"], []) for taxon in accepted},
                references={key: references.get(key, []) for key in sorted(ref_keys)},
                missing_reference_ids=missing_references,
            )
            audits.append(output)
    return audits


def load_existing(path, roster):
    rows, header = read_csv(path)
    # The known NCBI consolidated audit contains a duplicate major_group column.
    duplicates = {field for field in header if header.count(field) > 1}
    if duplicates - {"major_group"}:
        raise ValueError(f"{path}: unexpected duplicate headers {sorted(duplicates)}")
    by_id = defaultdict(list)
    valid = {row["candidate_id"]: row for row in roster}
    for row in rows:
        cid = row.get("candidate_id", "")
        if cid not in valid:
            raise ValueError(f"{path}: unknown candidate ID {cid!r}")
        for field in ("scientific_name_candidate", "candidate_scientific_name"):
            if row.get(field) and row[field] != valid[cid]["scientific_name_candidate"]:
                raise ValueError(f"{path}: candidate {cid} name differs in {field}")
        by_id[cid].append(row)
    return by_id, duplicates


def source_evidence(rows):
    result = {}
    for source in SOURCE_GROUPS:
        prefix = source + "_"
        result[source] = [
            {key: value for key, value in row.items() if key.startswith(prefix) and value}
            for row in rows if any(key.startswith(prefix) and value for key, value in row.items())
        ]
    return result


def write_csv(path, rows, fields):
    with path.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for row in rows:
            writer.writerow({key: json_text(row[key]) if isinstance(row.get(key), (dict, list))
                             else row.get(key, "") for key in fields})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--roster", type=Path, default=INITIAL / "cladovision_initial_500_animal_candidates.csv")
    parser.add_argument("--base", type=Path, default=RAW / "catalogueoflife_small")
    parser.add_argument("--extended", type=Path, default=RAW / "catalogueoflife extended")
    parser.add_argument("--existing-audit", type=Path, default=INITIAL / "cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv")
    parser.add_argument("--output", type=Path, default=INITIAL / "col_cross_source_comparison_v1")
    args = parser.parse_args(argv)
    roster, header = read_csv(args.roster)
    required = {"candidate_id", "major_group", "scientific_name_candidate"}
    if not required.issubset(header) or not roster:
        raise ValueError("Roster is empty or missing required candidate fields")
    if any(not all(row.get(key) for key in required) for row in roster):
        raise ValueError("Roster contains missing candidate identity, group, or name")
    if len({row["candidate_id"] for row in roster}) != len(roster):
        raise ValueError("Roster contains duplicate candidate IDs")
    existing, duplicates = load_existing(args.existing_audit, roster)
    if args.output.exists():
        raise FileExistsError(f"Output directory already exists: {args.output}")
    args.output.mkdir(parents=True)

    releases = {}
    for label, folder in (("base", args.base), ("extended", args.extended)):
        collected = collect_release(folder, roster)
        audit = build_audit(roster, collected)
        releases[label] = (audit, collected)
        fields = ["candidate_id", "major_group", "candidate_scientific_name", "match_count",
                  "match_type", "review", "record", "accepted_records",
                  "classification_parent_records", "name_relations", "related_name_records",
                  "taxon_concept_relations", "accepted_name_synonyms", "basionym_records",
                  "other_basionym_combinations", "vernacular_names", "references", "missing_reference_ids"]
        write_csv(args.output / f"catalogue_of_life_{label}_audit_v1.csv", audit, fields)

    grouped = {}
    for label, (audit, _) in releases.items():
        grouped[label] = defaultdict(list)
        for row in audit:
            grouped[label][row["candidate_id"]].append(row)
    consolidated, review_rows = [], []
    for candidate in roster:
        cid = candidate["candidate_id"]
        evidence = source_evidence(existing.get(cid, []))
        flags = []
        classifications = defaultdict(set)
        ranks = defaultdict(set)
        for label in ("base", "extended"):
            for row in grouped[label][cid]:
                flags.extend(f"{label}:{flag}" for flag in row["review"].split(";") if flag)
                for record in row.get("accepted_records", []):
                    for field in ("order", "family"):
                        if record[field]:
                            classifications[field].add(record[field])
                    if record["rank"]:
                        ranks["rank"].add(record["rank"])
        for source, rows in evidence.items():
            for row in rows:
                for field in ("order", "family"):
                    value = row.get(f"{source}_{field}", "")
                    if value:
                        classifications[field].add(value)
                value = row.get(f"{source}_rank", "")
                if value:
                    ranks["rank"].add(value)
                status = row.get(f"{source}_match_status", "")
                if status != "not_applicable_group" and (
                    "review" in status.lower() or row.get(f"{source}_review_note")
                ):
                    flags.append(f"{source}:existing_review_note_or_status")
                if row.get(f"{source}_match_status") in {"no_name_match", "unmatched"}:
                    flags.append(f"{source}:unmatched")
        for field, values in (classifications | ranks).items():
            if len(values) > 1:
                flags.append(f"cross_source_{field}_difference")
        if not existing.get(cid):
            flags.append("existing_audit_missing")
        result = {**candidate, "col_base": grouped["base"][cid],
                  "col_extended": grouped["extended"][cid], "existing_source_assertions": evidence,
                  "classification_values": {key: sorted(value) for key, value in classifications.items()},
                  "rank_values": {key: sorted(value) for key, value in ranks.items()},
                  "review_flags": sorted(set(flags))}
        consolidated.append(result)
        if flags:
            review_rows.append(result)
    fields = list(header) + ["col_base", "col_extended", "existing_source_assertions",
                             "classification_values", "rank_values", "review_flags"]
    write_csv(args.output / "cross_source_comparison_v1.csv", consolidated, fields)
    write_csv(args.output / "review_candidates_v1.csv", review_rows, fields)

    summary = {
        "candidate_count": len(roster),
        "groups": dict(Counter(row["major_group"] for row in roster)),
        "review_candidate_count": len(review_rows),
        "coverage": {},
        "limitations": [
            "Exact scientific-name strings only; no fuzzy matching or canonical identity resolution.",
            "NameRelation is nomenclatural, not automatically a synonym or accepted-name assertion.",
            "ColDP denormalized lineage and direct parent are retained; full parent chains are not reconstructed.",
            "Source audits are reused as supplied, not independently revalidated; blank fields do not establish absence.",
            "ASW is live-updated; its existing audit reflects the recorded access date, not an archived source snapshot.",
            "Rank differences are compared only when source audit or ColDP supplies rank; roster has no rank.",
            "Matched, accepted-name and synonym counts may overlap when a candidate has multiple records.",
            "The original consolidated NCBI audit contains a duplicate major_group header.",
            "Alternative spellings and combinations are reported only where represented by explicit source records or relations.",
            "NameRelation and taxon concept relationship types are preserved verbatim; they are not adjudicated.",
            "The Base release has no separate source/ directory; source identifiers refer to its metadata.yaml.",
            "Source-specific licensing and redistribution restrictions must be reviewed before publishing outputs.",
        ],
    }
    for group in sorted({row["major_group"] for row in roster}):
        subset = [row for row in roster if row["major_group"] == group]
        group_data = {}
        for label in ("base", "extended"):
            counts = Counter()
            for candidate in subset:
                entries = grouped[label][candidate["candidate_id"]]
                if entries[0]["match_type"] == "unmatched":
                    counts["unmatched"] += 1
                else:
                    counts["matched"] += 1
                    if len(entries) > 1:
                        counts["multiple_records"] += 1
                    for kind in {item["match_type"] for item in entries}:
                        counts[kind] += 1
            group_data[label] = dict(counts)
        for source in SOURCE_GROUPS:
            counts = Counter()
            for candidate in subset:
                items = source_evidence(existing.get(candidate["candidate_id"], []))[source]
                if not items:
                    counts["no_audit_record"] += 1
                else:
                    for status in {item.get(f"{source}_match_status", "status_not_recorded") for item in items}:
                        counts[status] += 1
            group_data[source] = dict(counts)
        summary["coverage"][group] = group_data
    (args.output / "summary_report_v1.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    input_files = [args.roster, args.existing_audit]
    for folder in (args.base, args.extended):
        input_files.extend(folder / name for name in (
            "metadata.yaml", "NameUsage.tsv", "NameRelation.tsv", "TaxonConceptRelation.tsv",
            "VernacularName.tsv", "Reference.tsv",
        ))
    supporting_files = []
    if args.existing_audit.resolve() == (INITIAL / "cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv").resolve():
        supporting_files = [path for path in (
            INITIAL / "cladovision_initial_500_animal_candidates_audit_sources_v0.2.txt",
            INITIAL / "cladovision_ncbi_taxonomy_audit_2026-11-20_report.txt",
            INITIAL / "cladovision_reptile_taxonomic_audit_Reptile_Database_2026-10-01_report.txt",
            INITIAL / "cladovision_amphibian_taxonomic_audit_ASW_6.2_2026-11-20_report.txt",
            RAW / "MDD" / "release.toml",
        ) if path.is_file()]
    provenance = {
        "processed_at_utc": datetime.now(timezone.utc).isoformat(),
        "python_version": sys.version,
        "script": {"path": str(Path(__file__).resolve()), "sha256": sha256(Path(__file__))},
        "inputs": [{"path": str(path.resolve()), "size_bytes": path.stat().st_size,
                    "sha256": sha256(path)} for path in input_files],
        "supporting_source_documents": [
            {"path": str(path.resolve()), "size_bytes": path.stat().st_size, "sha256": sha256(path)}
            for path in supporting_files
        ],
        "releases": {label: metadata_fields(folder / "metadata.yaml")
                     for label, folder in (("base", args.base), ("extended", args.extended))},
        "existing_audit_duplicate_headers": sorted(duplicates),
        "missing_existing_audit_candidate_ids": [row["candidate_id"] for row in roster
                                                  if row["candidate_id"] not in existing],
        "missing_reference_ids_by_release": {
            label: sorted(collected[-1] - set(collected[-2]))
            for label, (_, collected) in releases.items()
        },
        "output_files": ["catalogue_of_life_base_audit_v1.csv", "catalogue_of_life_extended_audit_v1.csv",
                         "cross_source_comparison_v1.csv", "review_candidates_v1.csv",
                         "summary_report_v1.json", "processing_provenance_v1.json"],
    }
    (args.output / "processing_provenance_v1.json").write_text(
        json.dumps(provenance, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Completed {len(roster)} candidates; {len(review_rows)} flagged for review: {args.output}")


if __name__ == "__main__":
    main()

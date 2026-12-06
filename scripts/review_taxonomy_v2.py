#!/usr/bin/env python3
"""Re-examine the v1 review list without changing source assertions."""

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
PRIOR = INITIAL / "col_cross_source_comparison_v1"
RELEASES = {
    "col_base": "COL26.10, 2026-10-14, dataset 316595",
    "col_extended": "COL26.10 XR, 2026-10-16, dataset 316691",
    "NCBI": "NCBI taxdump, 2026-11-20",
    "MDD": "MDD v2.5, 2026-07-28",
    "AviList": "AviList v2026, 2026-10-20",
    "Reptile_Database": "Reptile Database checklist, 2026-10-01",
    "ASW": "ASW 6.2, accessed 2026-11-20; live audit, not a frozen snapshot",
}
SPECIALTY = {"Mammal": "MDD", "Bird": "AviList", "Reptile": "Reptile_Database", "Amphibian": "ASW"}
RANKS = ("class", "subclass", "infraclass", "magnorder", "superorder", "order",
         "suborder", "infraorder", "parvorder", "superfamily", "family",
         "subfamily", "tribe", "subtribe", "genus", "subgenus", "species")
RECORD_LISTS = ("accepted_records", "basionym_records", "other_basionym_combinations")
RECORD_MAPS = ("classification_parent_records", "related_name_records", "accepted_name_synonyms")
ACCEPTED = {"accepted", "provisionally accepted"}
REASONS = (
    "unmatched_candidate_name", "multiple_exact_name_records",
    "explicit_synonym_relationship", "ambiguous_or_conflicting_name_relationships",
    "genuine_rank_disagreement", "genuine_classification_disagreement",
    "record_type_comparison_artifact", "rank_field_comparison_artifact",
    "incomplete_source_information", "existing_source_review_note", "other",
)


def json_text(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def usable(value):
    return value not in (None, "", "NA")


def mdd_records(path, needed):
    records = defaultdict(list)
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            if row["id"] in needed:
                records[row["id"]].append(row)
    return records


def record_evidence(candidate, source, ref, role, record, context="", parent_name=""):
    ranks = {rank: record.get(rank, "") for rank in RANKS if usable(record.get(rank, ""))}
    return {
        "evidence_id": ref, "candidate_id": candidate["candidate_id"],
        "major_group": candidate["major_group"],
        "scientific_name_candidate": candidate["scientific_name_candidate"],
        "source": source, "release": RELEASES[source], "record_role": role,
        "source_record_id": record.get("ID", ""), "scientific_name": record.get("scientificName", ""),
        "authorship": record.get("authorship", ""), "status": record.get("status", ""),
        "rank": record.get("rank", ""), "parent_id": record.get("parentID", ""),
        "parent_name": parent_name, "contributing_source_id": record.get("sourceID", ""),
        "reference_ids": json_text({k: record[k] for k in ("referenceID", "nameReferenceID", "accordingToID")
                                    if usable(record.get(k))}),
        "rank_fields": json_text(ranks), "relationship_context": context,
        "v1_aggregate_contributions": "{}", "raw_assertion": json_text(record),
    }


def add_reason(reasons, category, explanation, refs, sources):
    entry = {"explanation": explanation, "evidence_ids": sorted(set(refs)),
             "sources": sorted(set(sources))}
    if entry not in reasons[category]:
        reasons[category].append(entry)


def review_candidate(candidate, mdd):
    cid = candidate["candidate_id"]
    name = candidate["scientific_name_candidate"]
    evidence = []
    reasons = defaultdict(list)
    primary = []
    all_targets = []
    source_refs = defaultdict(list)
    original_flags = json.loads(candidate["review_flags"])
    release_entries = {s: json.loads(candidate[s]) for s in ("col_base", "col_extended")}

    for source, entries in release_entries.items():
        found = [e for e in entries if e.get("record")]
        targets = {a.get("ID", "") for e in found for a in e.get("accepted_records", []) if a.get("ID")}
        match_refs = []
        if not found:
            add_reason(reasons, "unmatched_candidate_name", "No exact name record in this release.", [], [source])
        for i, match in enumerate(entries):
            prefix = f"{cid}:{source}:{i}"
            context_ref = f"{prefix}:context"
            source_refs[source].append(context_ref)
            evidence.append(record_evidence(candidate, source, context_ref, "complete_match_context",
                                            {}, raw_context(match)))
            record = match.get("record")
            if not record:
                continue
            ref = f"{prefix}:record"
            match_refs.append(ref)
            parent_id = record.get("parentID", "")
            parents = match.get("classification_parent_records", {}).get(parent_id, [])
            if record.get("status") not in ACCEPTED:
                parents = [a for a in match.get("accepted_records", []) if a.get("ID") == parent_id]
            parent_name = " | ".join(x.get("scientificName", "") for x in parents)
            evidence.append(record_evidence(candidate, source, ref, "exact_name_record", record,
                                            "parentID is an accepted target for synonym/misapplied statuses; otherwise a classification parent.",
                                            parent_name))
            source_refs[source].append(ref)
            status = record.get("status", "")
            if status in {"synonym", "ambiguous synonym", "misapplied"}:
                add_reason(reasons, "explicit_synonym_relationship",
                           f"Exact-name record has status {status!r}; its parentID denotes an accepted target.",
                           [ref], [source])
            if status in {"ambiguous synonym", "misapplied", "provisionally accepted"} or (
                status not in ACCEPTED and len(match.get("accepted_records", [])) != 1
            ):
                add_reason(reasons, "ambiguous_or_conflicting_name_relationships",
                           f"Status {status!r} or target cardinality requires interpretation.", [ref], [source])
            incomplete_flags = [flag for flag in match.get("review", "").split(";")
                                if flag in {"accepted_target_unresolved_or_multiple", "uninterpreted_status",
                                            "duplicate_source_id", "name_relation_endpoint_unresolved",
                                            "classification_parent_unresolved", "reference_unresolved"}]
            if incomplete_flags:
                add_reason(reasons, "incomplete_source_information",
                           f"Original release audit unresolved flags: {', '.join(incomplete_flags)}.",
                           [context_ref], [source])
            for key in RECORD_LISTS:
                for j, linked in enumerate(match.get(key, [])):
                    linked_ref = f"{prefix}:{key}:{j}"
                    parent_rows = match.get("classification_parent_records", {}).get(linked.get("parentID", ""), [])
                    parent = " | ".join(p.get("scientificName", "") for p in parent_rows)
                    evidence.append(record_evidence(candidate, source, linked_ref, key, linked,
                                                    f"Linked to exact record {ref}", parent))
                    source_refs[source].append(linked_ref)
                    if key == "accepted_records":
                        item = {"source": source, "ref": linked_ref, "rank": linked.get("rank", ""),
                                "name": linked.get("scientificName", ""), "fields": linked,
                                "multiple_targets": len(targets) > 1}
                        all_targets.append(item)
                        if (len(targets) == 1 and status == "accepted" and
                                record.get("scientificName") == name and linked.get("ID") == record.get("ID")):
                            primary.append(item)
            for key in RECORD_MAPS:
                for map_key, linked_records in match.get(key, {}).items():
                    for j, linked in enumerate(linked_records):
                        linked_ref = f"{prefix}:{key}:{map_key}:{j}"
                        evidence.append(record_evidence(candidate, source, linked_ref, key, linked,
                                                        f"Map key {map_key}; linked to exact record {ref}"))
                        source_refs[source].append(linked_ref)
        if len(found) > 1:
            source_ids = sorted({str(e["record"].get("sourceID", "")) for e in found})
            add_reason(reasons, "multiple_exact_name_records",
                       f"{len(found)} separate records; contributing source IDs {source_ids}; "
                       f"accepted target IDs {sorted(targets)}. Concept identity and duplication are unresolved.",
                       match_refs, [source])
            if len(targets) > 1:
                add_reason(reasons, "ambiguous_or_conflicting_name_relationships",
                           "Exact-name records lead to different accepted target IDs; do not combine them.",
                           match_refs, [source])

    existing = json.loads(candidate["existing_source_assertions"])
    for source in ("NCBI", "MDD", "AviList", "Reptile_Database", "ASW"):
        entries = existing.get(source, [])
        applicable = source == "NCBI" or SPECIALTY.get(candidate["major_group"]) == source
        if applicable and not entries:
            add_reason(reasons, "incomplete_source_information", "No existing audit assertion available.", [], [source])
        for i, raw in enumerate(entries):
            ref = f"{cid}:{source}:{i}"
            source_refs[source].append(ref)
            status = raw.get(f"{source}_match_status", "")
            record_id = next((raw.get(f"{source}_{key}", "") for key in
                              ("taxid", "id", "avibase_id", "species_id")
                              if raw.get(f"{source}_{key}", "")), "")
            scientific_name = raw.get(f"{source}_accepted_scientific_name", raw.get(f"{source}_scientific_name", ""))
            fields = {k: raw.get(f"{source}_{k}", "") for k in ("order", "family", "rank")}
            if source == "NCBI":
                fields["genus"] = raw.get("NCBI_lineage_genus", "")
                fields["class"] = raw.get("NCBI_lineage_class", "")
            row = record_evidence(candidate, source, ref, "existing_audit_assertion", {
                "ID": record_id, "scientificName": scientific_name, "status": status, **fields,
                "authorship": raw.get(f"{source}_authority", raw.get(f"{source}_author", "")),
            }, "Fields are preserved from the existing audit, not re-acquired.")
            row["raw_assertion"] = json_text(raw)
            evidence.append(row)
            if not applicable:
                continue
            if status in {"no_name_match", "unmatched"}:
                add_reason(reasons, "unmatched_candidate_name", f"Existing audit status: {status}.", [ref], [source])
            if "synonym" in status:
                add_reason(reasons, "explicit_synonym_relationship",
                           f"Existing audit reports {status}; inspect its basis rather than assuming identity.", [ref], [source])
            if any(word in status for word in ("review", "ambiguous", "crosswalk", "name_change", "name_difference")):
                add_reason(reasons, "ambiguous_or_conflicting_name_relationships",
                           f"Existing audit status: {status}.", [ref], [source])
            notes = {k: v for k, v in raw.items() if ("note" in k.lower() or "review" in k.lower()) and usable(v)}
            if notes or "review" in status.lower():
                add_reason(reasons, "existing_source_review_note",
                           json_text(notes) if notes else f"Review status: {status}", [ref], [source])
            if not fields["rank"] or not raw.get(f"{source}_parent_id"):
                add_reason(reasons, "incomplete_source_information",
                           "Rank and/or direct parent not supplied in the existing audit; absence is not a source assertion.",
                           [ref], [source])
            if source == "MDD" and record_id:
                matched_mdd = mdd.get(record_id, [])
                if len(matched_mdd) != 1:
                    add_reason(reasons, "incomplete_source_information",
                               f"MDD source ID resolves to {len(matched_mdd)} local records.", [ref], [source])
                for j, full in enumerate(matched_mdd):
                    mref = f"{ref}:original:{j}"
                    source_refs[source].append(mref)
                    mfields = {k: full.get(k, "") for k in RANKS}
                    mrecord = {"ID": full["id"], "scientificName": full["sciName"].replace("_", " "),
                               "authorship": full.get("authoritySpeciesAuthor", ""), **mfields}
                    if scientific_name and mrecord["scientificName"] != scientific_name:
                        add_reason(reasons, "incomplete_source_information",
                                   "MDD ID resolves to a different scientific name than the audit assertion.",
                                   [ref, mref], [source])
                    out = record_evidence(candidate, source, mref, "original_mdd_record", mrecord,
                                          f"Matched existing MDD ID in {ref}; NA is retained in raw assertion.")
                    out["raw_assertion"] = json_text(full)
                    evidence.append(out)
                    if status == "matched" and mrecord["scientificName"] == name:
                        primary.append({"source": source, "ref": mref, "name": name, "rank": "",
                                        "fields": mfields})
            elif (status in {"exact_scientific_name", "exact_species", "exact_accepted_name_match",
                              "exact_name_match"} and scientific_name == name):
                primary.append({"source": source, "ref": ref, "name": name,
                                "rank": fields["rank"], "fields": fields})

    compare_primary(primary, reasons)
    for field in ("order", "family", "rank"):
        original_values = (json.loads(candidate["rank_values"]).get(field, []) if field == "rank"
                           else json.loads(candidate["classification_values"]).get(field, []))
        if len(original_values) <= 1:
            continue
        direct_values = {p["rank"] if field == "rank" else p["fields"].get(field, "") for p in primary}
        for target in all_targets:
            value = target["rank"] if field == "rank" else target["fields"].get(field, "")
            if (target["multiple_targets"] and usable(value) and value not in direct_values
                    and target["name"] != name and any(usable(v) for v in direct_values)):
                add_reason(reasons, "record_type_comparison_artifact",
                           f"Original {field} aggregate includes {value!r} from a different accepted target "
                           f"{target['name']!r}; it is not automatically an assertion about the exact-name taxon.",
                           [target["ref"]], [target["source"]])
    recognized_flags = ("cross_source_", "base:", "extended:", "NCBI:", "MDD:", "AviList:",
                        "Reptile_Database:", "ASW:")
    for flag in original_flags:
        if not flag.startswith(recognized_flags):
            add_reason(reasons, "other", f"Unclassified original flag: {flag}", [], [])
    original_value_evidence = defaultdict(lambda: defaultdict(list))
    for item in evidence:
        if item["record_role"] not in {"accepted_records", "existing_audit_assertion"}:
            continue
        raw = json.loads(item["raw_assertion"])
        contributions = {}
        for field in ("order", "family", "rank"):
            key = field if item["source"].startswith("col_") else f"{item['source']}_{field}"
            value = raw.get(key, "")
            if value:
                contributions[field] = value
                original_value_evidence[field][value].append(item["evidence_id"])
        item["v1_aggregate_contributions"] = json_text(contributions)
    expected = json.loads(candidate["classification_values"]) | json.loads(candidate["rank_values"])
    for field, values in expected.items():
        for value in values:
            if not original_value_evidence[field].get(value):
                raise ValueError(f"{cid}: original {field} value {value!r} has no retained contributor")
    for field in ("order", "family", "rank"):
        if f"cross_source_{field}_difference" not in original_flags:
            continue
        comparisons = (reasons.get("genuine_rank_disagreement", []) +
                       reasons.get("genuine_classification_disagreement", []) +
                       reasons.get("rank_field_comparison_artifact", []) +
                       reasons.get("record_type_comparison_artifact", []) +
                       reasons.get("incomplete_source_information", []))
        if not any(field in detail["explanation"].lower() for detail in comparisons):
            refs = [ref for ids in original_value_evidence[field].values() for ref in ids]
            sources = [item["source"] for item in evidence if item["evidence_id"] in refs]
            add_reason(reasons, "incomplete_source_information",
                       f"Original {field} aggregate differs, but comparable exact accepted-name assertions "
                       "are insufficient to interpret the difference; inspect the contributing records.",
                       refs, sources)
    output = {
        "candidate_id": cid, "major_group": candidate["major_group"],
        "scientific_name_candidate": name, "common_name_candidate": candidate["common_name_candidate"],
        "review_status": "unresolved_human_review",
        "review_reasons": json_text({k: reasons[k] for k in REASONS if reasons.get(k)}),
        "reason_categories": json_text([k for k in REASONS if reasons.get(k)]),
        "original_review_flags": candidate["review_flags"],
        "evidence_ids_by_source": json_text(source_refs),
        "original_classification_values": candidate["classification_values"],
        "original_rank_values": candidate["rank_values"],
        "original_value_evidence": json_text(original_value_evidence),
    }
    return output, evidence, reasons


def raw_context(match):
    return json_text(match)


def compare_primary(primary, reasons):
    for i, left in enumerate(primary):
        for right in primary[i + 1:]:
            if left["source"] == right["source"]:
                continue
            refs = [left["ref"], right["ref"]]
            sources = [left["source"], right["source"]]
            if usable(left["rank"]) and usable(right["rank"]) and left["rank"] != right["rank"]:
                add_reason(reasons, "genuine_rank_disagreement",
                           f"Exact-name records assert ranks {left['rank']!r} and {right['rank']!r}; "
                           "matching names do not establish concept identity.", refs, sources)
            for rank in ("order", "family"):
                a, b = left["fields"].get(rank, ""), right["fields"].get(rank, "")
                if not usable(a) or not usable(b) or a == b:
                    continue
                cross = [(value, other_rank, p["ref"]) for value in (a, b) for p in primary
                         for other_rank in RANKS if other_rank != rank and p["fields"].get(other_rank) == value]
                if cross:
                    add_reason(reasons, "rank_field_comparison_artifact",
                               f"Different {rank} fields {a!r} vs {b!r}; at least one label also occurs "
                               f"at a different recorded rank: {json_text(cross)}. Source terminology requires review.",
                               refs + [item[2] for item in cross],
                               sources + [p["source"] for p in primary if p["ref"] in {item[2] for item in cross}])
                elif rank == "order" and "Reptile_Database" in sources:
                    add_reason(reasons, "incomplete_source_information",
                               f"Order labels {a!r} vs {b!r}; Reptile Database uses source-specific "
                               "order terminology and equivalent scope is not established.", refs, sources)
                elif rank == "family" and "ASW" in sources:
                    add_reason(reasons, "incomplete_source_information",
                               f"Family labels {a!r} vs {b!r}; the ASW response was not archived and "
                               "some audit family fields contain labels recorded at other ranks.",
                               refs, sources)
                else:
                    add_reason(reasons, "genuine_classification_disagreement",
                               f"Exact-name source records give different {rank}-field assertions "
                               f"({a!r} vs {b!r}); distinct labels, not adjudicated concept boundaries.",
                               refs, sources)


def write_csv(path, rows):
    if not rows:
        raise ValueError(f"No rows for {path}")
    with path.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def build_summary(results):
    reasons_count = Counter()
    groups = defaultdict(Counter)
    sources = defaultdict(Counter)
    group_totals = Counter()
    source_totals = Counter()
    union_counts = Counter()
    examples = defaultdict(list)
    for row, evidence, reasons in results:
        group_totals[row["major_group"]] += 1
        source_totals.update({e["source"] for e in evidence if e["status"] != "not_applicable_group"})
        if reasons.get("genuine_rank_disagreement") or reasons.get("genuine_classification_disagreement"):
            union_counts["different_equivalent_rank_assertions"] += 1
        if reasons.get("record_type_comparison_artifact") or reasons.get("rank_field_comparison_artifact"):
            union_counts["record_type_or_rank_field_artifact"] += 1
        for category, details in reasons.items():
            if not details:
                continue
            reasons_count[category] += 1
            groups[row["major_group"]][category] += 1
            for source in {s for detail in details for s in detail["sources"]}:
                sources[source][category] += 1
            if len(examples[category]) < 3:
                examples[category].append({"candidate_id": row["candidate_id"],
                                           "name": row["scientific_name_candidate"],
                                           "example": details[0]})
    return {"candidate_count": len(results), "unresolved_human_review": len(results),
            "candidates_by_major_group": dict(group_totals), "candidates_with_evidence_by_source": dict(source_totals),
            "overlapping_disagreement_and_artifact_totals": dict(union_counts),
            "counts_by_reason": {r: reasons_count[r] for r in REASONS},
            "counts_by_major_group": {k: dict(v) for k, v in sorted(groups.items())},
            "counts_by_source": {k: dict(v) for k, v in sorted(sources.items())},
            "examples": dict(examples)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", type=Path, default=PRIOR / "review_candidates_v1.csv")
    parser.add_argument("--roster", type=Path, default=INITIAL / "cladovision_initial_500_animal_candidates.csv")
    parser.add_argument("--mdd", type=Path, default=INITIAL / "raw_source/MDD/MDD_v2.5_6904species.csv")
    parser.add_argument("--prior-provenance", type=Path, default=PRIOR / "processing_provenance_v1.json")
    parser.add_argument("--output", type=Path, default=INITIAL / "taxonomic_review_v2")
    args = parser.parse_args()
    candidates = read_csv(args.review)
    roster = read_csv(args.roster)
    roster_by_id = {r["candidate_id"]: r for r in roster}
    if len(roster_by_id) != len(roster) or len({r["candidate_id"] for r in candidates}) != len(candidates):
        raise ValueError("Duplicate candidate IDs")
    for row in candidates:
        source_row = roster_by_id.get(row["candidate_id"])
        if not source_row or source_row["scientific_name_candidate"] != row["scientific_name_candidate"]:
            raise ValueError(f"Candidate does not match original roster: {row['candidate_id']}")
    needed = {entry.get("MDD_id", "") for row in candidates
              for entry in json.loads(row["existing_source_assertions"]).get("MDD", [])}
    mdd = mdd_records(args.mdd, needed)
    results = [review_candidate(row, mdd) for row in candidates]
    summary = build_summary(results)
    args.output.mkdir(parents=True, exist_ok=False)
    write_csv(args.output / "review_evidence_v2.csv", [e for _, records, _ in results for e in records])
    write_csv(args.output / "review_candidates_v2.csv", [row for row, _, _ in results])
    with (args.output / "review_summary_v2.json").open("x", encoding="utf-8") as out:
        json.dump(summary, out, ensure_ascii=False, indent=2)
        out.write("\n")
    report = """# Taxonomic review v2: methodology and extraction findings

The source-specific evidence CSV retains every occurrence of each linked NameUsage
record, the full original per-match JSON context (including relations, vernacular
names and references), every existing audit assertion, and original MDD records
where an audit ID resolves. Evidence IDs identify candidate, source and role.
Source IDs are contributing checklist identifiers, not canonical IDs; refer to
the release metadata and Extended source directory identified in v1 provenance.
Base and Extended can share underlying checklist records and are not independent
votes. Empty fields mean unavailable in this evidence, not asserted absence.

The v1 comparison aggregated order, family and rank from *accepted target* records
for every exact match and from fields in existing audits. It did not directly
aggregate synonym, basionym or parent records. It did, however, combine accepted
targets of distinct same-name matches, including targets of synonym records, and
did not retain field-level attribution in its aggregate. Berardius bairdii (44)
illustrates an Extended synonym target with family Delphinidae alongside the
accepted-name target in Hyperoodontidae and MDD/NCBI Ziphiidae.

Rank-label collisions are not necessarily biological conflicts. MDD explicitly
records Cetacea as suborder beneath Artiodactyla for Balaenoptera musculus (33),
while CoL records Cetacea as order. CoL records Serpentes as suborder for
Ophiophagus hannah (369), while the Reptile Database audit uses it in its own
order field. The latter source's Sauria order label (e.g. Iguana iguana, 332)
versus Squamata remains unadjudicated: the Reptile report documents source-specific
terminology but does not establish equivalent rank scope. ASW audit family values
such as Rana for Rana temporaria (431) coincide with another source's genus;
the original ASW response was not archived, so an extraction error is suspected
but its intended field cannot be independently established from this audit.

Nestor notabilis (269) is an example of different family-rank fields:
CoL and AviList record Strigopidae, NCBI records Psittacidae. These are source
assertions rather than a decision on biological identity or taxon boundaries.
Multiple exact names are never treated automatically as duplicates, independent
biological concepts, or equivalent concepts; distinct target and source IDs are
shown and require human interpretation.

Reason counts overlap. A 'genuine' difference here means different explicitly
recorded equivalent-rank fields on exact accepted-name records; it is not a
resolution of concept identity, clade membership or taxonomy. Reptile-specific
order terminology and labels found at another rank are excluded from that
category. Other rankings or nested group scopes may still require examination;
synonyms, provisionally accepted records, and ambiguous targets are not used as
unqualified exact-name classification evidence. ASW family disagreements without
rank corroboration are left incomplete because its original response was not
archived and some of its audit fields are questionable. No candidate is resolved.
An unmatched status is specific to the source named in the reason, not a claim
that every source lacks the candidate. A rank-field artifact is evidence of a
cross-rank label collision, not proof which source field is wrong. Record-type
artifacts identify differently named accepted targets in the original aggregate,
not erroneous source relationships.

The prior audit is the input, not a complete reconstruction of every original
database: ASW is a live audit without an archived response; NCBI parent chains and
some source ranks and references were not retained; unavailable information is
not reconstructed. Original ColDP relationship semantics, missing endpoints,
and matching limitations remain as reported in v1. Confirm uncertain cases
against retained source releases or an appropriately recorded future acquisition.
The files contain source-derived assertions; check redistribution permissions
before publication. Original inputs and prior outputs are not changed.
"""
    (args.output / "extraction_findings_v2.md").write_text(report, encoding="utf-8")
    provenance = {
        "processed_at_utc": datetime.now(timezone.utc).isoformat(),
        "inputs": {str(p): digest(p) for p in (args.review, args.roster, args.mdd, args.prior_provenance, Path(__file__))},
        "previous_provenance": str(args.prior_provenance),
        "outputs": {p.name: digest(p) for p in sorted(args.output.iterdir()) if p.is_file()},
    }
    with (args.output / "processing_provenance_v2.json").open("x", encoding="utf-8") as out:
        json.dump(provenance, out, ensure_ascii=False, indent=2)
        out.write("\n")
    print(json_text(summary))


if __name__ == "__main__":
    main()

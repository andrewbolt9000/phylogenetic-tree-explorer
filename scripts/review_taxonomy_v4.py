#!/usr/bin/env python3
"""Reassess source conflicts without selecting a preferred taxonomy."""

import argparse
import csv
import hashlib
import itertools
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import review_taxonomy_v2 as v2
import review_taxonomy_v3 as v3

csv.field_size_limit(sys.maxsize)
ROOT = Path(__file__).resolve().parents[1]
INITIAL = ROOT / "data/initial_lists"
V3 = INITIAL / "taxonomic_review_v3"
FOCUSED = {"33", "39", "40"}
RANKS = ("kingdom", "phylum", "subphylum", "class", "subclass", "infraclass", "magnorder",
         "superorder", "order", "suborder", "infraorder", "parvorder", "superfamily", "family",
         "subfamily", "tribe", "subtribe", "genus", "subgenus", "species")
EXACT_AUDIT_STATUSES = {"matched", "exact_species", "exact_accepted_name_match",
                        "exact_scientific_name", "exact_name_match"}
OUTCOMES = ("genuine source classification conflict", "name/concept identity ambiguity",
            "rank or rank-convention difference", "insufficient evidence",
            "acquisition or extraction limitation", "comparison artifact", "no remaining issue identified")


def text(obj):
    return v2.json_text(obj)


def read_csv(path):
    return v2.read_csv(path)


def usable(value):
    return v2.usable(value)


def verify_inputs(provenance):
    hashes = {}
    for name, expected in provenance["outputs"].items():
        path = V3 / name
        actual = v2.digest(path)
        if actual != expected:
            raise ValueError(f"v3 output does not match provenance: {path}")
        hashes[str(path)] = actual
    inputs = provenance["inputs"]
    required = [v3.ROSTER, v3.MDD, v3.AVILIST, v3.REPTILE,
                INITIAL / "cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv"]
    for folder in v3.COL.values():
        required.extend(folder / name for name in ("NameRelation.tsv", "TaxonConceptRelation.tsv",
                                                  "Reference.tsv", "metadata.yaml"))
    required.extend(v3.COL["col_extended"] / "source" / f"{key}.yaml"
                    for key in ("1008", "2011", "2144", "27944"))
    for path in required:
        expected = inputs.get(str(path))
        # Source 1008 was not separately opened in v3; its metadata is inspected in v4.
        if expected is None and path.name != "1008.yaml":
            raise ValueError(f"Input is missing from v3 provenance: {path}")
        actual = v2.digest(path)
        if expected is not None and actual != expected:
            raise ValueError(f"Original source differs from v3 provenance: {path}")
        hashes[str(path)] = actual
    return hashes


def collect_lineage(path, wanted_ids, wanted_names, expected_hash):
    """Scan once, hash the full source, and retain relevant names and IDs."""
    digest = hashlib.sha256()
    result = defaultdict(list)
    with path.open("rb") as stream:
        header_bytes = stream.readline()
        digest.update(header_bytes)
        header = [part.decode("utf-8-sig").removeprefix("col:")
                  for part in header_bytes.rstrip(b"\r\n").split(b"\t")]
        if len(set(header)) != len(header):
            raise ValueError(f"Duplicate columns in {path}")
        idpos, namepos = header.index("ID"), header.index("scientificName")
        for line_no, line in enumerate(stream, 2):
            digest.update(line)
            fields = line.rstrip(b"\r\n").split(b"\t")
            if len(fields) != len(header):
                raise ValueError(f"{path}:{line_no}: incorrect number of fields")
            identity, name = fields[idpos].decode("utf-8"), fields[namepos].decode("utf-8")
            if identity in wanted_ids or name in wanted_names:
                record = {key: value.decode("utf-8") for key, value in zip(header, fields)}
                record["_line"] = line_no
                result[identity].append(record)
    if digest.hexdigest() != expected_hash:
        raise ValueError(f"NameUsage differs from v3 provenance: {path}")
    return result, digest.hexdigest()


def one(index, identity):
    records = index.get(identity, [])
    return records[0] if len(records) == 1 else None


def source_chain(record, index, stop_rank=None):
    chain, seen = [], set()
    current = record
    while current:
        identity = current.get("ID", "")
        if identity in seen:
            return chain, "cycle"
        seen.add(identity)
        chain.append({"ID": identity, "name": current.get("scientificName", ""),
                      "rank": current.get("rank", ""), "parentID": current.get("parentID", ""),
                      "sourceID": current.get("sourceID", ""), "line": current.get("_line", "")})
        if stop_rank and current.get("rank") == stop_rank:
            return chain, "relevant rank reached"
        parent = current.get("parentID", "")
        if not parent:
            return chain, "root or source parent not supplied"
        current = one(index, parent)
        if current is None:
            return chain, f"parent {parent} not retrieved or not unique"
    return chain, "unknown"


def source_assertion(row):
    if row["record_role"] not in {"original_nameusage", "original_source_record", "existing_audit_assertion"}:
        return None
    source = row["source"]
    if row["record_role"] == "existing_audit_assertion" and source not in {"NCBI", "ASW"}:
        return None
    if row["scientific_name"] != row["scientific_name_candidate"]:
        return None
    if row["record_role"] == "original_nameusage" and row["status"] != "accepted":
        return None
    if row["record_role"] != "original_nameusage" and row["status"] not in EXACT_AUDIT_STATUSES:
        return None
    return {"source": source, "ref": row["evidence_id"], "verified": source not in {"NCBI", "ASW"},
            "name": row["scientific_name"], "fields": json.loads(row["rank_fields"]),
            "record_id": row["source_record_id"], "source_id": row["contributing_source_id"],
            "rank": row["rank"], "record": json.loads(row["raw_assertion"]), "row": row}


def evaluate_pairs(assertions):
    comparisons = []
    verified = [a for a in assertions if a["verified"]]
    for left, right in itertools.combinations(assertions, 2):
        if left["source"] == right["source"]:
            continue
        for rank in ("order", "family"):
            a, b = left["fields"].get(rank, ""), right["fields"].get(rank, "")
            if not usable(a) or not usable(b):
                continue
            classification = v3.compare_fields(left, right, rank, verified)
            if a == b and not (left["verified"] and right["verified"]):
                classification = "insufficient evidence"
            comparisons.append({"rank": rank, "left": left, "right": right, "left_value": a,
                                "right_value": b, "classification": classification})
    return comparisons


def distinct_conflicts(pairs):
    """Deduplicate identical CoL assertions across releases, retaining both refs."""
    groups = {}
    for pair in pairs:
        if pair["classification"] != "different classification assertions at equivalent ranks":
            continue
        left, right = pair["left"], pair["right"]
        if left["source"].startswith("col_") == right["source"].startswith("col_"):
            raise ValueError("Conflict without exactly one CoL endpoint requires explicit review")
        col, other = (left, right) if left["source"].startswith("col_") else (right, left)
        col_value = col["fields"][pair["rank"]]
        other_value = other["fields"][pair["rank"]]
        hierarchy = tuple((rank, col["record"].get(rank, "")) for rank in RANKS)
        key = (pair["candidate_id"], pair["rank"], col["record_id"], col["source_id"],
               col["name"], col.get("rank", ""), col["record"].get("status", ""),
               col["record"].get("parentID", ""), hierarchy, col_value,
               other["source"], other["record_id"], other["source_id"], other["name"],
               other.get("rank", ""), text(other["record"]), other_value)
        if key not in groups:
            groups[key] = {"candidate_id": pair["candidate_id"], "rank": pair["rank"],
                           "left": col, "right": other, "left_value": col["fields"][pair["rank"]],
                           "right_value": other["fields"][pair["rank"]], "release_pairs": []}
        groups[key]["release_pairs"].append([left["ref"], right["ref"]])
    return list(groups.values())


def parse_flag(category, explanation):
    patterns = {
        "genuine_classification_disagreement": r"different (order|family)-field assertions \('([^']*)' vs '([^']*)'\)",
        "rank_field_comparison_artifact": r"Different (order|family) fields '([^']*)' vs '([^']*)'",
    }
    if category not in patterns:
        return None
    match = re.search(patterns[category], explanation)
    if not match:
        raise ValueError(f"Unrecognized prior flag: {explanation}")
    return match.groups()


def assess_legacy(category, detail, comparisons):
    if category == "record_type_comparison_artifact":
        return ["comparison artifact"], "Prior aggregation combined a different accepted target; no source assertion is discarded."
    if category == "unresolved_classification_evidence":
        return ["insufficient evidence"], "The field labels or their equivalent-rank scope are not established by the retained evidence."
    parsed = parse_flag(category, detail["explanation"])
    if not parsed:
        return ["insufficient evidence"], "Legacy flag requires additional source-record interpretation."
    rank, first, second = parsed
    sources = set(detail.get("sources", []))
    related = [c for c in comparisons if c["rank"] == rank and
               {c["left_value"], c["right_value"]} == {first, second} and
               {c["left"]["source"], c["right"]["source"]} <= sources]
    outcomes = set()
    if category == "genuine_classification_disagreement":
        for c in related:
            if c["classification"] == "different classification assertions at equivalent ranks":
                outcomes.add("genuine source classification conflict")
            elif c["classification"] == "different rank or rank convention":
                outcomes.add("rank or rank-convention difference")
            elif c["classification"] in {"insufficient evidence", "source record relationship not established"}:
                outcomes.add("insufficient evidence")
    else:
        if any(c["classification"] == "different rank or rank convention" for c in related):
            outcomes.add("rank or rank-convention difference")
        if any(c["classification"] in {"insufficient evidence", "source record relationship not established"} for c in related):
            outcomes.add("insufficient evidence")
    if not outcomes:
        outcomes.add("insufficient evidence")
    return sorted(outcomes), "Reassessed against separately retained candidate/source assertions; original evidence IDs are preserved."


def name_outcomes(name_reasons):
    outcomes = set()
    if name_reasons.get("multiple_accepted_targets"):
        outcomes.add("name/concept identity ambiguity")
    for detail in name_reasons.get("ambiguous_or_conflicting_name_relationships", []):
        explanation = detail.get("explanation", "").lower()
        if any(word in explanation for word in ("ambiguous synonym", "misapplied", "target cardinality",
                                                 "different accepted target", "taxon_complex")):
            outcomes.add("name/concept identity ambiguity")
        elif any(word in explanation for word in ("crosswalk", "name_change", "name_difference")):
            outcomes.add("insufficient evidence")
    if name_reasons.get("unmatched_candidate_name"):
        outcomes.add("insufficient evidence")
    return outcomes


def recover_fields(gaps, evidence):
    columns = {
        "MDD": {"authorship": "authoritySpeciesAuthor", "references": "authoritySpeciesCitation",
                "remarks": "taxonomyNotes"},
        "AviList": {"rank": "RANK", "references": "BIBLIOGRAPHIC DETAILS"},
    }
    recovered = []
    for gap in gaps:
        if gap["category"] != "not extracted":
            continue
        source, field = gap["source"], gap["field"]
        if source not in columns or field not in columns[source]:
            raise ValueError(f"Unaccounted not-extracted field: {source} {field}")
        row = evidence[gap["record_ref"]]
        value = json.loads(row["raw_assertion"]).get(columns[source][field], "")
        if not usable(value):
            raise ValueError(f"Reported extractable field is absent: {gap['record_ref']} {field}")
        recovered.append({"candidate_id": gap["candidate_id"], "source": source, "field": field,
                          "source_field": columns[source][field], "recovered_value": value,
                          "source_evidence_id": gap["record_ref"],
                          "note": "Recovered from the already acquired source; original audit is unchanged."})
    return recovered


def references_for(record, context):
    ids = set()
    for key in ("referenceID", "nameReferenceID", "accordingToID"):
        ids.update(v2_reference_ids(record.get(key, "")))
    result = []
    for identity in sorted(ids):
        rows = context.get("references", {}).get(identity, [])
        result.append({"id": identity, "citations": [r.get("citation", "") for r in rows]})
    return result


def v2_reference_ids(value):
    return {part.strip() for part in value.replace(",", "|").split("|") if part.strip()}


def source_path(source):
    if source.startswith("col_"):
        return str((v3.COL[source] / "NameUsage.tsv").relative_to(INITIAL))
    combined = INITIAL / "cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv"
    paths = {"MDD": v3.MDD, "AviList": v3.AVILIST, "Reptile_Database": v3.REPTILE,
             "NCBI": combined, "ASW": combined}
    return str(paths[source].relative_to(INITIAL))


def assertion_output(assertion, candidate, contexts, indexes, contested_rank=""):
    source = assertion["source"]
    record = assertion["record"]
    row = assertion["row"]
    context = contexts.get((candidate["candidate_id"], source, row["evidence_id"].split(":")[3] if source.startswith("col_") else ""), {})
    if source.startswith("col_"):
        rank_values = {k: record.get(k, "") for k in RANKS if usable(record.get(k, ""))}
        chain, state = source_chain(record, indexes[source], contested_rank or None)
        references = references_for(record, context)
        citation = ""
        status = record.get("status", "")
        location = f"NameUsage.tsv line {record.get('_line', '')}"
    else:
        if source == "MDD":
            rank_values = {k: record.get(k, "") for k in RANKS if usable(record.get(k, ""))}
            citation = text({"authoritySpeciesCitation": record.get("authoritySpeciesCitation", ""),
                             "taxonomyNotesCitation": record.get("taxonomyNotesCitation", "")})
        elif source == "AviList":
            rank_values = {k: record.get(k.upper(), "") for k in ("order", "family") if usable(record.get(k.upper(), ""))}
            citation = record.get("BIBLIOGRAPHIC DETAILS", "")
        elif source == "Reptile_Database":
            rank_values = {k: record.get(key, "") for k, key in (("order", "order"), ("family", "Family")) if usable(record.get(key, ""))}
            citation = ""
        else:
            rank_values = assertion["fields"]
            citation = ""
        chain, state, references = [], "parent chain not supplied in inspected record", []
        status = row["status"] + " (audit match status, not provider taxon status)"
        location = f"worksheet row {record.get('_worksheet_row', '')}" if record.get("_worksheet_row") else "record ID"
    return {"candidate_id": candidate["candidate_id"], "major_group": candidate["major_group"],
            "scientific_name_candidate": candidate["scientific_name_candidate"], "source": source,
            "release": v2.RELEASES[source], "source_record_id": assertion["record_id"],
            "contributing_source_id": assertion["source_id"], "scientific_name": assertion["name"],
            "authorship": row["authorship"], "taxon_rank": assertion["rank"], "record_status": status,
            "hierarchy_rank_fields": text(rank_values), "parent_id": row["parent_id"],
            "parent_name": row["parent_name"], "retained_parent_chain": text(chain),
            "parent_chain_scope": state, "reference_ids_and_citations": text(references),
            "other_available_citation": citation, "source_file": source_path(source),
            "source_location": location, "source_verified": str(assertion["verified"]).lower(),
            "evidence_id": assertion["ref"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=INITIAL / "taxonomic_conflict_review_v4")
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError(args.output)
    provenance = json.loads((V3 / "processing_provenance_v3.json").read_text(encoding="utf-8"))
    hashes = verify_inputs(provenance)
    candidates = read_csv(V3 / "review_candidates_v3.csv")
    roster = read_csv(v3.ROSTER)
    if len(candidates) != 194 or len(roster) != 500:
        raise ValueError("Unexpected candidate counts")
    roster_ids = {row["candidate_id"]: row["scientific_name_candidate"] for row in roster}
    if len(roster_ids) != 500 or len({r["candidate_id"] for r in candidates}) != 194 or any(
        roster_ids.get(r["candidate_id"]) != r["scientific_name_candidate"] for r in candidates
    ):
        raise ValueError("Candidate IDs or names differ from the original roster")
    by_id = {r["candidate_id"]: r for r in candidates}
    evidence_rows = read_csv(V3 / "review_evidence_v3.csv")
    evidence = {r["evidence_id"]: r for r in evidence_rows}
    if len(evidence) != len(evidence_rows):
        raise ValueError("Duplicate evidence IDs")
    assertions = defaultdict(list)
    contexts = {}
    for row in evidence_rows:
        item = source_assertion(row)
        if item:
            assertions[row["candidate_id"]].append(item)
        if row["record_role"] == "complete_match_context":
            parts = row["evidence_id"].split(":")
            contexts[(row["candidate_id"], row["source"], parts[2])] = json.loads(row["relationship_context"])
    pairs = []
    for cid, values in assertions.items():
        for pair in evaluate_pairs(values):
            pair["candidate_id"] = cid
            pairs.append(pair)
    conflicts = distinct_conflicts(pairs)
    focus = {x["candidate_id"] for x in conflicts}
    if len(focus) != 8:
        raise ValueError(f"Expected eight source-backed candidates, found {len(focus)}")

    indexes = {}
    for source, folder in v3.COL.items():
        selected_ids, selected_names = set(), set()
        for cid in focus | FOCUSED:
            for item in assertions[cid]:
                if item["source"] != source:
                    continue
                selected_ids.add(item["record_id"])
                selected_names.update(item["record"].get(rank, "") for rank in RANKS)
            for row in evidence_rows:
                if row["candidate_id"] == cid and row["source"] == source and row["record_role"] in {
                    "original_nameusage", "original_accepted_target", "original_classification_ancestor"
                }:
                    raw = json.loads(row["raw_assertion"])
                    selected_ids.update([raw.get("ID", ""), raw.get("parentID", "")])
                    selected_names.update(raw.get(rank, "") for rank in RANKS)
        selected_ids.discard("")
        selected_names.discard("")
        path = folder / "NameUsage.tsv"
        print(f"Inspecting {source} original NameUsage and rank fields", flush=True)
        index, digest = collect_lineage(path, selected_ids, selected_names, provenance["inputs"][str(path)])
        hashes[str(path)] = digest
        for cid in focus | FOCUSED:
            for row in evidence_rows:
                if row["candidate_id"] != cid or row["source"] != source or row["record_role"] not in {
                    "original_nameusage", "original_accepted_target", "original_classification_ancestor"
                }:
                    continue
                previous = json.loads(row["raw_assertion"])
                actual = one(index, previous["ID"])
                if actual is None or actual != previous:
                    raise ValueError(f"Original NameUsage differs or is ambiguous: {row['evidence_id']}")
        indexes[source] = index
    for conflict in conflicts:
        col = conflict["left"]
        actual = one(indexes[col["source"]], col["record_id"])
        chain, state = source_chain(actual, indexes[col["source"]], conflict["rank"])
        if state != "relevant rank reached":
            raise ValueError(f"{conflict['candidate_id']}: cannot verify hierarchy to {conflict['rank']}: {state}")

    gaps = read_csv(V3 / "evidence_completeness_v3.csv")
    recovered = recover_fields(gaps, evidence)
    recovered_by_candidate = defaultdict(list)
    for item in recovered:
        recovered_by_candidate[item["candidate_id"]].append(item)
    gaps_by_candidate = defaultdict(list)
    for gap in gaps:
        if gap["category"] in {"unknown", "not acquired"}:
            gaps_by_candidate[gap["candidate_id"]].append(gap)
    pairs_by_candidate = defaultdict(list)
    for pair in pairs:
        pairs_by_candidate[pair["candidate_id"]].append(pair)
    conflict_by_candidate = defaultdict(list)
    for conflict in conflicts:
        conflict_by_candidate[conflict["candidate_id"]].append(conflict)
    legacy_rows = []
    reviewed = []
    for candidate in candidates:
        cid = candidate["candidate_id"]
        reasons = json.loads(candidate["name_concept_reasons"])
        outcomes = name_outcomes(reasons)
        detail_rows = []
        for kind, details in json.loads(candidate["classification_v2_flags_for_reassessment"]).items():
            for detail in details:
                result, explanation = assess_legacy(kind, detail, pairs_by_candidate[cid])
                outcomes.update(result)
                detail_rows.append({"candidate_id": cid, "legacy_flag": kind,
                                    "scientific_name_candidate": candidate["scientific_name_candidate"],
                                    "original_explanation": detail["explanation"],
                                    "outcomes": text(result), "reassessment": explanation,
                                    "evidence_ids": text(detail.get("evidence_ids", [])),
                                    "sources": text(detail.get("sources", []))})
        legacy_rows.extend(detail_rows)
        for pair in pairs_by_candidate[cid]:
            if pair["classification"] == "different classification assertions at equivalent ranks":
                outcomes.add("genuine source classification conflict")
            elif pair["classification"] == "different rank or rank convention":
                outcomes.add("rank or rank-convention difference")
            elif (pair["left_value"] != pair["right_value"] and
                  pair["classification"] in {"insufficient evidence", "source record relationship not established"}):
                outcomes.add("insufficient evidence")
        taxonomic = set(outcomes)
        limits = gaps_by_candidate[cid]
        if limits:
            outcomes.add("acquisition or extraction limitation")
        if not taxonomic:
            outcomes.add("no remaining issue identified")
        reviewed.append({"candidate_id": cid, "major_group": candidate["major_group"],
                         "scientific_name_candidate": candidate["scientific_name_candidate"],
                         "common_name_candidate": candidate["common_name_candidate"],
                         "review_outcomes": text([name for name in OUTCOMES if name in outcomes]),
                         "human_review_status": "not adjudicated",
                         "name_concept_observations": candidate["name_concept_reasons"],
                         "existing_source_notes": candidate["existing_source_notes"],
                         "original_review_flags": candidate["original_review_flags"],
                         "original_value_evidence": candidate["original_value_evidence"],
                         "v2_evidence_ids_by_source": candidate["v2_evidence_ids_by_source"],
                         "v3_evidence_ids": candidate["v3_evidence_ids"],
                         "legacy_classification_assessment_count": len(detail_rows),
                         "source_conflict_count": len(conflict_by_candidate[cid]),
                         "available_source_evidence_ids": text([a["ref"] for a in assertions[cid]]),
                         "unavailable_field_evidence": text(limits),
                         "recovered_field_evidence": text(recovered_by_candidate[cid]),
                         "v3_candidate_reference": f"review_candidates_v3.csv candidate_id={cid}"})
    create_outputs(args.output, candidates, reviewed, assertions, pairs, conflicts, legacy_rows,
                   gaps, recovered, contexts, indexes, evidence_rows, hashes, provenance)


def create_outputs(output, candidates, reviewed, assertions, pairs, conflicts, legacy, gaps,
                   recovered, contexts, indexes, evidence_rows, hashes, prior_provenance):
    output.mkdir(parents=True, exist_ok=False)
    by_id = {r["candidate_id"]: r for r in candidates}
    focus = {c["candidate_id"] for c in conflicts}
    rank_for = {c["candidate_id"]: c["rank"] for c in conflicts}
    assert_rows = [assertion_output(item, by_id[cid], contexts, indexes, rank_for[cid])
                   for cid in sorted(focus, key=int) for item in assertions[cid]]
    conflict_rows = []
    for i, conflict in enumerate(conflicts, 1):
        col, other = conflict["left"], conflict["right"]
        conflict_rows.append({"conflict_id": f"C{i:03d}", "candidate_id": conflict["candidate_id"],
                              "scientific_name_candidate": by_id[conflict["candidate_id"]]["scientific_name_candidate"],
                              "rank": conflict["rank"], "col_value": conflict["left_value"],
                              "col_record_id": col["record_id"], "col_contributing_source_id": col["source_id"],
                              "other_source": other["source"], "other_value": conflict["right_value"],
                              "other_record_id": other["record_id"],
                              "source_release_pairs": text(conflict["release_pairs"]),
                              "interpretation": "Different source rank-field assertions; not a biological identity decision."})
    pair_rows = [{"candidate_id": p["candidate_id"],
                  "scientific_name_candidate": by_id[p["candidate_id"]]["scientific_name_candidate"],
                  "major_group": by_id[p["candidate_id"]]["major_group"], "rank": p["rank"],
                  "left_source": p["left"]["source"], "left_value": p["left_value"],
                  "left_release": v2.RELEASES[p["left"]["source"]],
                  "left_record_id": p["left"]["record_id"],
                  "left_status": p["left"]["row"]["status"],
                  "left_evidence_id": p["left"]["ref"], "right_source": p["right"]["source"],
                  "right_value": p["right_value"], "right_release": v2.RELEASES[p["right"]["source"]],
                  "right_record_id": p["right"]["record_id"],
                  "right_status": p["right"]["row"]["status"], "right_evidence_id": p["right"]["ref"],
                  "assessment": p["classification"]} for p in pairs]
    lineage_rows = []
    seen = set()
    for row in assert_rows:
        if not row["source"].startswith("col_"):
            continue
        for ancestor in json.loads(row["retained_parent_chain"]):
            key = (row["candidate_id"], row["source"], ancestor["ID"])
            if key in seen:
                continue
            seen.add(key)
            lineage_rows.append({"candidate_id": row["candidate_id"], "source": row["source"],
                                 **ancestor, "source_file": row["source_file"]})
    targets = build_target_rows(by_id, contexts, indexes)
    v2.write_csv(output / "candidate_review_v4.csv", reviewed)
    v2.write_csv(output / "source_assertions_v4.csv", assert_rows)
    v2.write_csv(output / "distinct_conflicts_v4.csv", conflict_rows)
    v2.write_csv(output / "source_comparisons_v4.csv", pair_rows)
    v2.write_csv(output / "legacy_flag_assessments_v4.csv", legacy)
    v2.write_csv(output / "name_target_assertions_v4.csv", targets)
    v2.write_csv(output / "recovered_fields_v4.csv", [
        {**item, "scientific_name_candidate": by_id[item["candidate_id"]]["scientific_name_candidate"],
         "source_file": source_path(item["source"])} for item in recovered])
    v2.write_csv(output / "lineage_records_v4.csv", lineage_rows)
    counts = Counter(outcome for row in reviewed for outcome in json.loads(row["review_outcomes"]))
    source_counts = Counter(c["other_source"] for c in conflict_rows)
    summary = {"candidate_count": len(reviewed), "original_roster_count": 500,
               "candidate_outcomes_overlapping": dict(counts), "distinct_assertion_conflicts": len(conflicts),
               "release_specific_conflict_pairs": sum(len(c["release_pairs"]) for c in conflicts),
               "distinct_conflicts_by_other_source": dict(source_counts),
               "different_releases_same_contributing_provider": [
                   c["candidate_id"] for c in conflict_rows
                   if c["col_contributing_source_id"] == "1008" and c["other_source"] == "Reptile_Database"],
               "candidates_with_artifact_or_rank_convention": sum(
                   bool(set(json.loads(r["review_outcomes"])) & {"rank or rank-convention difference", "comparison artifact"})
                   for r in reviewed),
               "legacy_classification_candidate_count": len({r["candidate_id"] for r in legacy}),
               "legacy_flag_detail_count": len(legacy), "recovered_fields": len(recovered),
               "v3_completeness_counts": {source: dict(Counter(g["field"] for g in gaps
                    if g["source"] == source and g["category"] == status))
                    for source, status in (("ASW", "not acquired"), ("NCBI", "unknown"),
                                           ("MDD", "not extracted"), ("AviList", "not extracted"))}}
    (output / "summary_v4.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    write_report(output, summary, conflict_rows, assert_rows, targets, reviewed, gaps, recovered)
    inputs = dict(hashes)
    inputs[str(V3 / "processing_provenance_v3.json")] = v2.digest(V3 / "processing_provenance_v3.json")
    inputs[str(Path(__file__))] = v2.digest(Path(__file__))
    inputs[str(Path(v3.__file__))] = v2.digest(Path(v3.__file__))
    inputs[str(Path(v2.__file__))] = v2.digest(Path(v2.__file__))
    record = {"processed_at_utc": datetime.now(timezone.utc).isoformat(), "input_sha256": inputs,
              "previous_provenance": str(V3 / "processing_provenance_v3.json"),
              "outputs": {p.name: v2.digest(p) for p in sorted(output.iterdir())}}
    (output / "provenance_v4.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(text(summary))


def build_target_rows(candidates, contexts, indexes):
    output = []
    for cid in sorted(FOCUSED, key=int):
        for source in v3.COL:
            matches = sorted(((int(i), m) for (candidate, src, i), m in contexts.items()
                              if candidate == cid and src == source), key=lambda x: x[0])
            for i, match in matches:
                prior = match.get("record")
                if not prior:
                    continue
                record = one(indexes[source], prior["ID"])
                if not record:
                    raise ValueError(f"Missing target-case source record: {cid}, {source}, {prior['ID']}")
                parent = one(indexes[source], record["parentID"]) if record["parentID"] else None
                targets = match.get("accepted_records", [])
                output.append({"candidate_id": cid, "scientific_name_candidate": candidates[cid]["scientific_name_candidate"],
                               "source": source, "release": v2.RELEASES[source], "source_record_id": record["ID"],
                               "scientific_name": record["scientificName"], "authorship": record["authorship"],
                               "status": record["status"], "rank": record["rank"], "source_id": record["sourceID"],
                               "parent_id": record["parentID"], "parent_name": parent["scientificName"] if parent else "",
                               "parent_semantics": v3.relationship_semantics(record),
                               "accepted_targets": text([{"id": t["ID"], "name": t["scientificName"],
                                                          "source_id": t["sourceID"]} for t in targets]),
                               "rank_fields": text({k: record.get(k, "") for k in RANKS if usable(record.get(k, ""))}),
                               "name_relations": text(match.get("name_relations", [])),
                               "taxon_concept_relations": text(match.get("taxon_concept_relations", [])),
                               "direct_references": text(references_for(record, match)),
                               "remarks": record.get("remarks", ""), "source_file": source_path(source),
                               "source_location": f"NameUsage.tsv line {record['_line']}",
                               "evidence_id": f"v3:{cid}:{source}:{i}:raw",
                               "context_evidence_id": f"{cid}:{source}:{i}:context"})
    return output


def write_report(output, summary, conflicts, assertions, targets, reviewed, gaps, recovered):
    counts = summary["candidate_outcomes_overlapping"]
    lines = ["# Targeted taxonomic conflict review v4", "", "## Executive summary", "",
             f"- {counts.get('genuine source classification conflict', 0)} candidates have confirmed differing "
             "source rank-field assertions; these are not decisions about biological identity.",
             f"- {summary['distinct_assertion_conflicts']} distinct assertion-pair conflicts correspond to "
             f"{summary['release_specific_conflict_pairs']} release-specific pairs. Matching CoL Base and Extended "
             "placements are grouped only for this count; both release-specific records remain available.",
             f"- {counts.get('name/concept identity ambiguity', 0)} candidates have unresolved name/concept identity evidence.",
             f"- {counts.get('insufficient evidence', 0)} candidates have at least one unresolved taxonomic comparison or name match.",
             f"- {summary['candidates_with_artifact_or_rank_convention']} candidates have an evidenced comparison artifact "
             "or rank-convention difference; categories overlap.",
             "- Record identity remains subject to human review. Missing optional source fields are not themselves a taxonomic disagreement.",
             "", "## Eight source classification investigations", "",
             "Each source assertion and its complete available rank fields are in `source_assertions_v4.csv`; "
             "individual ColDP parent records up to the disputed rank are in `lineage_records_v4.csv`. "
             "Flat MDD/AviList/Reptile source files do not supply a complete parent-ID chain; no missing ancestors are inferred. "
             "An audit match status identifies a name match; it is not a provider taxon-status assertion. "
             "Citations and record positions identify source material, not proof that each reference supports a classification.", ""]
    for conflict in conflicts:
        cid = conflict["candidate_id"]
        lines += [f"### {cid}: {conflict['scientific_name_candidate']}", "",
                  f"- Same-rank source fields: CoL {conflict['rank']} **{conflict['col_value']}** versus "
                  f"{conflict['other_source']} {conflict['rank']} **{conflict['other_value']}**.",
                  f"- CoL record {conflict['col_record_id']}, contributing source ID {conflict['col_contributing_source_id']}; "
                  f"{conflict['other_source']} record {conflict['other_record_id']}.",
                  f"- Release-specific evidence pairs: `{conflict['source_release_pairs']}`."]
        for row in assertions:
            if row["candidate_id"] != cid:
                continue
            lines.append(f"- {row['source']} ({row['release']}), record {row['source_record_id']}, "
                         f"status {row['record_status']}, rank {row['taxon_rank'] or 'not supplied'}: "
                         f"`{row['hierarchy_rank_fields']}`; parent chain `{row['retained_parent_chain']}` "
                         f"({row['parent_chain_scope']}); evidence `{row['evidence_id']}`, "
                         f"source `{row['source_file']}`, {row['source_location']}.")
            if row["reference_ids_and_citations"] not in ("[]", ""):
                lines.append(f"  - Direct reference metadata: `{row['reference_ids_and_citations']}`.")
            if row["other_available_citation"]:
                lines.append(f"  - Source citation metadata: {row['other_available_citation']}.")
        if conflict["col_contributing_source_id"] == "1008":
            lines.append("- CoL contributor 1008 is the Reptile Database (June 2026); the direct checklist is October 2026. "
                         "This is a release/dataset difference, not two demonstrably independent providers.")
        lines.append("- Assessment: different equivalent-rank source assertions, not a preferred classification or proof of distinct concepts.")
        lines.append("")
    lines += ["## Three multiple-target cases", "",
              "The source records establish different contributing assertions and explicit synonym-to-target links. "
              "NameRelation is nomenclatural; the acquired TaxonConceptRelation tables contain no data rows. "
              "Different target IDs do not prove distinct biological entities, duplicates, or pro parte relationships. "
              "Extended source metadata identifies 2144 as ITIS (2026-09-22), 2011 as WoRMS "
              "(2026-10-01), and 27944 as Jo2018, digitized treatments from the 2018 Mammals of Korea review. "
              "These are contributor identifications, not independently verified biological relationships. "
              "The respective metadata files are `raw_source/catalogueoflife extended/source/2144.yaml`, "
              "`2011.yaml`, and `27944.yaml`; the Extended versions are not assumed for Base.", ""]
    for cid in sorted(FOCUSED, key=int):
        subset = [r for r in targets if r["candidate_id"] == cid]
        lines += [f"### {cid}: {subset[0]['scientific_name_candidate']}", ""]
        for r in subset:
            lines.append(f"- {r['source']} {r['source_record_id']} ({r['source_id']}): {r['scientific_name']} "
                         f"{r['authorship']}, {r['status']}; parent {r['parent_id']} {r['parent_name']} "
                         f"({r['parent_semantics']}); accepted target(s) `{r['accepted_targets']}`; "
                         f"rank fields `{r['rank_fields']}`; NameRelation `{r['name_relations']}`; "
                         f"TaxonConceptRelation `{r['taxon_concept_relations']}`; evidence `{r['evidence_id']}` "
                         f"and `{r['context_evidence_id']}`; direct reference records `{r['direct_references']}`.")
        lines += ["- The relationship between authored usages and biological concepts is unresolved; neither target is selected.", ""]
    lines += ["## Evidence completeness", "",
              f"- ASW: {sum(summary['v3_completeness_counts']['ASW'].values())} fields across 63 live-source audits "
              "were not captured in archived responses: " + text(summary["v3_completeness_counts"]["ASW"]) + ". "
              "This is an acquisition limitation, not evidence that ASW lacks the fields.",
              f"- NCBI: {sum(summary['v3_completeness_counts']['NCBI'].values())} fields across 192 matched audits "
              "remain unknown because the historically acquired taxdump was not found in the inspected repository/session: "
              + text(summary["v3_completeness_counts"]["NCBI"]) + ". These are not asserted absent in NCBI.",
              f"- MDD and AviList: all {len(recovered)} previously unextracted fields were recovered from existing "
              "source files in `recovered_fields_v4.csv`: MDD " + text(summary["v3_completeness_counts"]["MDD"]) +
              "; AviList " + text(summary["v3_completeness_counts"]["AviList"]) + ". Earlier audits remain untouched.",
              "", "## Reassessment of 194 candidates", "",
              f"- All {summary['legacy_classification_candidate_count']} candidates with inherited v2 classification flags "
              f"were reassessed, with {summary['legacy_flag_detail_count']} prior flag details separately retained in "
              "`legacy_flag_assessments_v4.csv`. The prior 58 name/concept candidates are observations, not automatically confirmed problems.",
              f"- Candidate outcome counts (overlapping): `{text(counts)}`.",
              "- `no remaining issue identified` means no taxonomic issue identified from the reviewed flags and verified comparisons; "
              "an independent acquisition limitation can coexist. It is not a canonical identity decision.",
              "- A single source synonym or multiple records sharing one accepted target is retained as a source observation, "
              "not automatically counted as a conflict. Different accepted targets, explicit ambiguous synonyms and reported "
              "taxon complexes remain human-review identity ambiguities.", "",
              "## Useful independent-taxonomy examples", "",
              "- Dromaius novaehollandiae (202): CoL/ITIS Dromaiidae versus AviList Casuariidae at family rank.",
              "- Podargus strigoides (249): CoL/ITIS Caprimulgiformes versus AviList Podargiformes at order rank.",
              "- Eschrichtius robustus (38): CoL/ITIS Eschrichtiidae versus MDD Balaenopteridae at family rank.",
              "- Tomistoma schlegelii (330) is useful for showing a changed source contribution/release, "
              "but should not be presented as evidence of independent provider agreement or disagreement.", "",
              "Source-derived content remains local; verify redistribution permissions before publication. "
              "No source is preferred and no candidate is removed.", ""]
    (output / "conflict_report_v4.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()

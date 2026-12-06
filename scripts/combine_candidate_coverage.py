#!/usr/bin/env python3
"""Combine existing candidate coverage and source-specific taxonomic evidence."""

import csv
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

csv.field_size_limit(sys.maxsize)
ROOT = Path(__file__).resolve().parents[1]
INITIAL = ROOT / "data/initial_lists"
OUTPUT = INITIAL / "combined_candidate_coverage_v1"
INPUTS = {
    "roster": INITIAL / "cladovision_initial_500_animal_candidates.csv",
    "tree": ROOT / "data/time_tree_raw_data/TT6_Tetrapods.nwk",
    "tree_tip_metrics": ROOT / "data/time_tree_raw_data/TT6_Tetrapods_tip_metrics.csv",
    "earlier_timetree_audit": ROOT / "data/tetrapods/timetree_check.json",
    "phylopic_candidates": INITIAL / "phylopic_coverage_v1/candidate_coverage.csv",
    "phylopic_images": INITIAL / "phylopic_coverage_v1/image_assertions.csv",
    "phylopic_summary": INITIAL / "phylopic_coverage_v1/summary.json",
    "source_audit": INITIAL / "cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv",
    "col_comparison": INITIAL / "col_cross_source_comparison_v1/cross_source_comparison_v1.csv",
    "col_provenance": INITIAL / "col_cross_source_comparison_v1/processing_provenance_v1.json",
    "taxonomic_review": INITIAL / "taxonomic_conflict_review_v4/candidate_review_v4.csv",
    "taxonomic_pairs": INITIAL / "taxonomic_conflict_review_v4/source_comparisons_v4.csv",
    "taxonomic_conflicts": INITIAL / "taxonomic_conflict_review_v4/distinct_conflicts_v4.csv",
    "taxonomic_provenance": INITIAL / "taxonomic_conflict_review_v4/provenance_v4.json",
}


def compact(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def index_unique(rows, label):
    result = {}
    for row in rows:
        cid = row["candidate_id"]
        if not cid or cid in result:
            raise ValueError(f"{label}: missing or duplicate candidate ID {cid!r}")
        result[cid] = row
    return result


def validate_identity(roster, rows, label):
    for cid, row in rows.items():
        if cid not in roster or row["scientific_name_candidate"] != roster[cid]["scientific_name_candidate"]:
            raise ValueError(f"{label}: mismatched candidate {cid}")
        if row.get("major_group") and row["major_group"] != roster[cid]["major_group"]:
            raise ValueError(f"{label}: mismatched group for {cid}")


def tree_labels(path, metrics_path):
    # These Newick files use explicit lengths for all leaves and single-quoted labels when needed.
    pattern = re.compile(r"(?:^|[(,])\s*(?:'((?:[^']|'')*)'|([^'(),:]+))\s*:")
    raw = path.read_text(encoding="utf-8")
    labels = [(a.replace("''", "'") if a else b.strip()) for a, b in pattern.findall(raw)]
    metrics = [row["Tip"] for row in read_csv(metrics_path)]
    if not labels or len(set(labels)) != len(labels):
        raise ValueError("Missing or duplicate labels in TimeTree Newick")
    if Counter(labels) != Counter(metrics):
        raise ValueError("Parsed tree terminals do not match the associated tip table")
    return set(labels)


def distance_one(left, right):
    if left == right or abs(len(left) - len(right)) > 1:
        return False
    if len(left) == len(right):
        return sum(a != b for a, b in zip(left, right)) == 1
    shorter, longer = sorted((left, right), key=len)
    for i, char in enumerate(shorter):
        if char != longer[i]:
            return shorter[i:] == longer[i + 1:]
    return True


def source_crosswalks(audit, comparison, name):
    result = []
    sources = {
        "NCBI": ("NCBI_accepted_scientific_name", "NCBI_taxid", "NCBI_review_note"),
        "MDD": ("MDD_scientific_name", "MDD_id", "MDD_taxonomy_notes"),
        "AviList": ("AviList_scientific_name", "AviList_avibase_id", "AviList_review_note"),
        "Reptile_Database": ("Reptile_Database_accepted_scientific_name", "Reptile_Database_species_id",
                              "Reptile_Database_review_note"),
        "ASW": ("ASW_accepted_scientific_name", "ASW_record_url", "ASW_review_note"),
    }
    for source, (name_field, id_field, note_field) in sources.items():
        other = audit.get(name_field, "").strip()
        status = audit.get(source + "_match_status", "")
        if other and other.casefold() != name.casefold() and status and not status.startswith("not_"):
            result.append({"source": source, "asserted_name": other, "match_status": status,
                           "record_id_or_url": audit.get(id_field, ""), "note": audit.get(note_field, ""),
                           "source_file": str(INPUTS["source_audit"].relative_to(ROOT)),
                           "candidate_id": audit["candidate_id"]})
    for source in ("col_base", "col_extended"):
        for match in json.loads(comparison[source]):
            record = match.get("record") or {}
            if record.get("scientificName") != name or record.get("status") != "synonym":
                continue
            for target in match.get("accepted_records", []):
                other = target.get("scientificName", "")
                if target.get("ID") != record.get("parentID") or not other or other.casefold() == name.casefold():
                    continue
                result.append({"source": source, "asserted_name": other, "match_status": "synonym",
                               "record_id": record.get("ID", ""), "contributing_source_id": record.get("sourceID", ""),
                               "accepted_target_id": target.get("ID", ""),
                               "accepted_target_source_id": target.get("sourceID", ""),
                               "source_file": str(INPUTS["col_comparison"].relative_to(ROOT)),
                               "candidate_id": audit["candidate_id"]})
    return result


def possible_tree_variants(name, labels, crosswalks, genus_index):
    exact = name.replace(" ", "_")
    if exact in labels:
        return []
    found = defaultdict(list)
    for assertion in crosswalks:
        variant = assertion["asserted_name"].replace(" ", "_")
        if variant in labels:
            found[variant].append({"basis": "documented_source_name_relationship", "source": assertion["source"],
                                   "source_record": assertion})
    parts = exact.split("_", 1)
    if len(parts) == 2:
        for label in genus_index.get(parts[0], []):
            bits = label.split("_", 1)
            if len(bits) == 2 and "_" not in bits[1] and distance_one(parts[1], bits[1]):
                found[label].append({"basis": "one_character_spelling_similarity", "source": "tree label only"})
    return [{"tree_terminal_label": label, "evidence": evidence}
            for label, evidence in sorted(found.items())]


def image_categories(candidate_name, images):
    exact, alt, other, general = [], [], [], []
    for image in images:
        identity = image["image_uuid"]
        association = image["association"]
        if association == "specific_node_exact_title":
            exact.append(identity)
        else:
            item = {"image_uuid": identity, "specific_node_name": image["specific_node_name"],
                    "specific_node_uuid": image["specific_node_uuid"], "association": association,
                    "request_id": image["request_id"]}
            if association == "specific_node_alternate_name_review":
                alt.append(item)
            elif association in {"other_or_ambiguous_search_result", "candidate_is_general_node"}:
                other.append(item)
        if (image["general_node_name"].casefold() == candidate_name.casefold()
                and image["general_node_uuid"]
                and image["general_node_uuid"] != image["specific_node_uuid"]):
            general.append({"image_uuid": identity, "general_node_uuid": image["general_node_uuid"],
                            "specific_node_uuid": image["specific_node_uuid"],
                            "specific_node_name": image["specific_node_name"], "request_id": image["request_id"]})
    return exact, alt, other, general


def write_csv(path, rows):
    if not rows:
        raise ValueError(f"No records to write: {path}")
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def main():
    if OUTPUT.exists():
        raise FileExistsError(f"Refusing to overwrite {OUTPUT}")
    hashes = {key: digest(path) for key, path in INPUTS.items()}
    roster_rows = read_csv(INPUTS["roster"])
    roster = index_unique(roster_rows, "roster")
    if len(roster) != 500:
        raise ValueError("Expected 500 unique roster candidates")
    phylopic_summary = json.loads(INPUTS["phylopic_summary"].read_text())
    if hashes["roster"] != phylopic_summary["roster_sha256"]:
        raise ValueError("Roster differs from the roster used in the PhyloPic audit")
    prior = json.loads(INPUTS["taxonomic_provenance"].read_text())
    for key in ("taxonomic_review", "taxonomic_pairs", "taxonomic_conflicts"):
        if prior["outputs"][INPUTS[key].name] != hashes[key]:
            raise ValueError(f"Taxonomic review provenance mismatch: {key}")
    pic = index_unique(read_csv(INPUTS["phylopic_candidates"]), "PhyloPic")
    audit = index_unique(read_csv(INPUTS["source_audit"]), "source audit")
    col = index_unique(read_csv(INPUTS["col_comparison"]), "CoL comparison")
    review = index_unique(read_csv(INPUTS["taxonomic_review"]), "taxonomic review")
    for label, rows in (("PhyloPic", pic), ("source audit", audit), ("CoL", col), ("review", review)):
        validate_identity(roster, rows, label)
        if label != "review" and set(rows) != set(roster):
            raise ValueError(f"{label}: candidates missing or added")
    images = defaultdict(list)
    for image in read_csv(INPUTS["phylopic_images"]):
        validate_identity(roster, {image["candidate_id"]: image}, "image assertion")
        images[image["candidate_id"]].append(image)
    pairs = defaultdict(list)
    for pair in read_csv(INPUTS["taxonomic_pairs"]):
        validate_identity(roster, {pair["candidate_id"]: pair}, "taxonomic pair")
        if pair["assessment"] == "different rank or rank convention":
            pairs[pair["candidate_id"]].append({k: pair[k] for k in (
                "rank", "left_source", "left_value", "left_record_id", "left_evidence_id",
                "right_source", "right_value", "right_record_id", "right_evidence_id", "assessment")})
    conflicts = defaultdict(list)
    for item in read_csv(INPUTS["taxonomic_conflicts"]):
        validate_identity(roster, {item["candidate_id"]: item}, "taxonomic conflict")
        conflicts[item["candidate_id"]].append(item)
    labels = tree_labels(INPUTS["tree"], INPUTS["tree_tip_metrics"])
    genus_index = defaultdict(list)
    for label in labels:
        genus_index[label.split("_", 1)[0]].append(label)

    combined, review_list = [], []
    for candidate in roster_rows:
        cid, name = candidate["candidate_id"], candidate["scientific_name_candidate"]
        ph = pic[cid]
        if ph["query_status"] != "complete":
            raise ValueError(f"PhyloPic audit incomplete for {cid}; do not count as absent")
        image_rows = images[cid]
        if int(ph["returned_image_count"]) != len(image_rows) or sorted(json.loads(ph["image_uuids"])) != sorted(
            r["image_uuid"] for r in image_rows
        ):
            raise ValueError(f"PhyloPic image assertions disagree for {cid}")
        exact_images, alternate_images, other_images, general_images = image_categories(name, image_rows)
        if len(exact_images) != int(ph["specific_exact_title_count"]):
            raise ValueError(f"PhyloPic exact count differs for {cid}")
        crosswalks = source_crosswalks(audit[cid], col[cid], name)
        tree_match = name.replace(" ", "_") in labels
        variants = possible_tree_variants(name, labels, crosswalks, genus_index)
        v4 = review.get(cid)
        outcomes = json.loads(v4["review_outcomes"]) if v4 else []
        observations = json.loads(v4["name_concept_observations"]) if v4 else {}
        documented_names = {x["asserted_name"].casefold() for x in crosswalks}
        source_supported_images = [x for x in alternate_images + other_images
                                   if x["specific_node_name"].casefold() in documented_names]
        alternate_evidence = bool(variants or alternate_images or source_supported_images)
        reasons = []
        if not tree_match:
            reasons.append("no_exact_timetree_terminal")
        if not exact_images:
            reasons.append("no_exact_phylopic_specific_title")
        if variants:
            reasons.append("possible_timetree_label_variant")
        if crosswalks:
            reasons.append("source_specific_name_crosswalk")
        if alternate_images or source_supported_images:
            reasons.append("alternate_specific_image_requires_review")
        if other_images:
            reasons.append("other_ambiguous_image_results")
        if general_images:
            reasons.append("candidate_is_general_node_not_specific_depiction")
        if "name/concept identity ambiguity" in outcomes:
            reasons.append("v4_name_concept_identity_ambiguity")
        if observations:
            reasons.append("v4_name_concept_observations")
        if "insufficient evidence" in outcomes:
            reasons.append("v4_insufficient_evidence")
        if conflicts[cid]:
            reasons.append("v4_source_classification_conflict")
        if pairs[cid]:
            reasons.append("v4_rank_convention_difference")
        row = {
            "candidate_id": cid, "major_group": candidate["major_group"], "scientific_name_candidate": name,
            "common_name_candidate": candidate["common_name_candidate"],
            "timetree_exact_match": str(tree_match).lower(),
            "timetree_exact_terminal_label": name.replace(" ", "_") if tree_match else "",
            "timetree_absent_by_exact_name": str(not tree_match).lower(),
            "timetree_possible_variants": compact(variants),
            "phylopic_query_status": ph["query_status"], "phylopic_returned_image_count": len(image_rows),
            "phylopic_exact_specific_title_match": str(bool(exact_images)).lower(),
            "phylopic_exact_specific_image_ids": compact(exact_images),
            "phylopic_alternate_specific_results": compact(alternate_images),
            "phylopic_other_specific_results": compact(other_images),
            "phylopic_candidate_is_general_node": compact(general_images),
            "phylopic_no_returned_images": str(not image_rows).lower(),
            "phylopic_all_returned_image_ids": ph["image_uuids"], "phylopic_request_ids": ph["request_ids"],
            "documented_name_crosswalks": compact(crosswalks),
            "phylopic_specific_images_matching_source_crosswalk": compact(source_supported_images),
            "possible_alternate_name_evidence": str(alternate_evidence).lower(),
            "taxonomic_v4_review_scope": "reviewed" if v4 else "not_in_targeted_194_candidate_review",
            "taxonomic_v4_outcomes": compact(outcomes), "taxonomic_name_concept_observations": compact(observations),
            "confirmed_source_classification_conflicts": compact(conflicts[cid]),
            "rank_convention_comparisons": compact(pairs[cid]),
            "review_reasons": compact(reasons),
        }
        combined.append(row)
        if reasons:
            review_list.append({key: row[key] for key in (
                "candidate_id", "major_group", "scientific_name_candidate", "common_name_candidate",
                "review_reasons", "timetree_possible_variants", "phylopic_alternate_specific_results",
                "phylopic_other_specific_results", "phylopic_candidate_is_general_node", "documented_name_crosswalks",
                "taxonomic_v4_review_scope", "taxonomic_v4_outcomes", "taxonomic_name_concept_observations",
                "confirmed_source_classification_conflicts", "rank_convention_comparisons")})
    groups = {}
    for group in sorted({row["major_group"] for row in combined}):
        subset = [row for row in combined if row["major_group"] == group]
        counts = Counter(("timetree_" + row["timetree_exact_match"] +
                          "_phylopic_" + row["phylopic_exact_specific_title_match"]) for row in subset)
        groups[group] = {"total": len(subset), "both_exact": counts["timetree_true_phylopic_true"],
                         "tree_only_exact": counts["timetree_true_phylopic_false"],
                         "phylopic_only_exact": counts["timetree_false_phylopic_true"],
                         "neither_exact": counts["timetree_false_phylopic_false"],
                         "possible_alternate_name_evidence": sum(r["possible_alternate_name_evidence"] == "true" for r in subset)}
    totals = {key: sum(group[key] for group in groups.values()) for key in next(iter(groups.values()))}
    if totals["total"] != 500 or sum(totals[k] for k in ("both_exact", "tree_only_exact", "phylopic_only_exact", "neither_exact")) != 500:
        raise ValueError("Combined counts do not account for the original roster")
    if (totals["both_exact"] + totals["tree_only_exact"] != 475 or
            totals["both_exact"] + totals["phylopic_only_exact"] != 328):
        raise ValueError("Exact counts differ from the previous source audits")
    OUTPUT.mkdir(parents=True)
    write_csv(OUTPUT / "candidate_coverage.csv", combined)
    write_csv(OUTPUT / "identity_source_review.csv", review_list)
    summary = {"total": totals, "groups": groups, "review_list_count": len(review_list),
               "timetree_exact_terminal_count": len(labels),
               "timetree_candidates_with_possible_variants": sum(bool(json.loads(r["timetree_possible_variants"])) for r in combined),
               "phylopic_candidates_with_alternate_specific": sum(bool(json.loads(r["phylopic_alternate_specific_results"])) for r in combined),
               "phylopic_candidates_general_node": sum(bool(json.loads(r["phylopic_candidate_is_general_node"])) for r in combined)}
    (OUTPUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    report = ["# Combined candidate coverage v1", "",
              "## Exact coverage", "",
              "| Group | Candidates | Both exact | TimeTree only | PhyloPic only | Neither | Possible alternate-name evidence* |",
              "|---|---:|---:|---:|---:|---:|---:|"]
    for group, values in list(groups.items()) + [("Total", totals)]:
        report.append(f"| {group} | {values['total']} | {values['both_exact']} | {values['tree_only_exact']} | "
                      f"{values['phylopic_only_exact']} | {values['neither_exact']} | {values['possible_alternate_name_evidence']} |")
    report += ["", "* Overlapping count: an absent exact tree name with a documented source crosswalk to an existing "
               "terminal or a one-character within-genus spelling similarity, or a PhyloPic specific-node alternate-name "
               "result, or a specific-node name matching an existing source crosswalk. These are review leads, not substitutions.",
               f"TimeTree variant leads: {summary['timetree_candidates_with_possible_variants']}; PhyloPic alternate-name "
               f"specific-node results: {summary['phylopic_candidates_with_alternate_specific']}; "
               f"candidate as a broader general node: {summary['phylopic_candidates_general_node']}.",
               f"The separate review list contains {len(review_list)} candidates; missing exact coverage alone is a "
               "source-review reason, not a confirmed taxonomic problem.", "",
               "## Method and limitations", "",
               "- Exact TimeTree matching replaces spaces with underscores only. The earlier inspection did not save "
               "a 500-candidate result file; terminal labels were read from the original Newick and cross-checked against "
               "the associated tip-metrics table. The older `timetree_check.json` covers a different 80-candidate roster.",
               "- PhyloPic exact means an original-name search returned a specific-node display title matching the "
               "candidate ignoring case. Search results, alternate names, and general-node associations are not automatically exact.",
               "- General-node membership is independently checked from image records. It can overlap an alternate-name "
               "association: the previous audit's mutually exclusive association label misses this overlap for Gallus gallus.",
               "- All queries in the existing PhyloPic audit completed, but no broader ancestor searches were performed; "
               "absence of an exact match is not proof that no broader image exists. License and visual suitability remain unreviewed.",
               "- Source-specific crosswalks are observations, not proof of concept identity. Candidate 33's conflicting "
               "CoL target, for example, is retained without choosing it.",
               "- The v4 taxonomic review covers 194 flagged candidates, not all 500. A candidate outside it is marked "
               "`not_in_targeted_194_candidate_review`, not declared issue-free. Confirmed classification conflicts and "
               "rank-convention differences come only from the v4 source-specific evidence; insufficient comparisons "
               "are not promoted to confirmed disagreements.",
               "- Raw TimeTree release, acquisition date, source terms, and branch-length units require external verification. "
               "The NCBI taxdump and archived ASW responses were not available to the prior v4 review.",
               "", "## Inputs", ""]
    for key, path in INPUTS.items():
        report.append(f"- {key}: `{path.relative_to(ROOT)}` (SHA-256 `{hashes[key]}`)")
    report += ["", "All original candidates and source files remain unchanged; no taxon selection or tree pruning was performed.", ""]
    (OUTPUT / "report.md").write_text("\n".join(report), encoding="utf-8")
    provenance = {"created_utc": datetime.now(timezone.utc).isoformat(),
                  "inputs": {key: {"path": str(path.relative_to(ROOT)), "sha256": hashes[key]}
                             for key, path in INPUTS.items()},
                  "utility": {"path": str(Path(__file__).relative_to(ROOT)), "sha256": digest(Path(__file__))},
                  "outputs": {path.name: digest(path) for path in sorted(OUTPUT.iterdir())}}
    (OUTPUT / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    print(compact(summary))


if __name__ == "__main__":
    main()

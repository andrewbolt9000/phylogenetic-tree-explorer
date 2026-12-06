#!/usr/bin/env python3
"""Reassess source records and audit-field gaps without resolving taxonomy."""

import argparse
import csv
import itertools
import json
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import review_taxonomy_v2 as v2

csv.field_size_limit(sys.maxsize)
ROOT = Path(__file__).resolve().parents[1]
INITIAL = ROOT / "data/initial_lists"
RAW = INITIAL / "raw_source"
V1 = INITIAL / "col_cross_source_comparison_v1"
V2 = INITIAL / "taxonomic_review_v2"
COL = {"col_base": RAW / "catalogueoflife_small", "col_extended": RAW / "catalogueoflife extended"}
AVILIST = RAW / "AviList-v2026-20Oct2026-extended-version.xlsx"
REPTILE = RAW / "reptile_checklist_2026_10.xlsx"
MDD = RAW / "MDD/MDD_v2.5_6904species.csv"
ROSTER = INITIAL / "cladovision_initial_500_animal_candidates.csv"
FOCUSED = {"33", "39", "40"}
FIELDS = ("source_record_id", "scientific_name", "rank", "classification_parent_id",
          "classification_parent_name", "name_status_or_relationship", "contributing_source_id",
          "authorship", "references", "remarks", "order", "family")
XML = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def text(value):
    return v2.json_text(value)


def read_csv(path):
    return v2.read_csv(path)


def xlsx_records(path, id_column, ids):
    """Read the actual first-sheet headers and retain all rows with selected IDs."""
    records = defaultdict(list)
    with zipfile.ZipFile(path) as archive:
        shared_root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
        shared = ["".join(node.text or "" for node in item.iter(XML + "t"))
                  for item in shared_root]
        with archive.open("xl/worksheets/sheet1.xml") as stream:
            headers = None
            for _, row in ET.iterparse(stream, events=("end",)):
                if row.tag != XML + "row":
                    continue
                cells = {}
                for cell in row.findall(XML + "c"):
                    address = cell.get("r", "")
                    column = address.rstrip("0123456789")
                    value = cell.find(XML + "v")
                    raw = value.text if value is not None and value.text else ""
                    if cell.get("t") == "s" and raw:
                        raw = shared[int(raw)]
                    elif cell.get("t") == "inlineStr":
                        raw = "".join(x.text or "" for x in cell.iter(XML + "t"))
                    cells[column] = raw
                if headers is None:
                    headers = cells
                    if id_column not in headers.values():
                        raise ValueError(f"{path}: missing column {id_column}")
                else:
                    record = {header: cells.get(col, "") for col, header in headers.items() if header}
                    key = record.get(id_column, "")
                    if key in ids:
                        record["_worksheet_row"] = row.get("r", "")
                        records[key].append(record)
                row.clear()
    return records, set(headers.values())


def select_coldp(path, wanted):
    records = defaultdict(list)
    with path.open(encoding="utf-8-sig", newline="") as stream:
        header = [x.removeprefix("col:") for x in stream.readline().rstrip("\r\n").split("\t")]
        if len(set(header)) != len(header) or "ID" not in header:
            raise ValueError(f"{path}: invalid header")
        id_pos = header.index("ID")
        for line_no, line in enumerate(stream, 2):
            fields = line.rstrip("\r\n").split("\t")
            if len(fields) != len(header):
                raise ValueError(f"{path}:{line_no}: incorrect number of fields")
            if fields[id_pos] in wanted:
                record = dict(zip(header, fields))
                record["_line"] = line_no
                records[record["ID"]].append(record)
    return records


def relationship_semantics(record):
    if record.get("status") in v2.ACCEPTED:
        return "classification_parent"
    if record.get("status") in {"synonym", "ambiguous synonym", "misapplied"}:
        return "accepted_target"
    return "uninterpreted_parent"


def compare_fields(left, right, rank, all_assertions):
    a, b = left["fields"].get(rank, ""), right["fields"].get(rank, "")
    if not v2.usable(a) or not v2.usable(b):
        return "insufficient evidence"
    if not left["verified"] or not right["verified"]:
        return "insufficient evidence"
    if left["name"] != right["name"]:
        return "source record relationship not established"
    if a == b:
        return "same classification assertion"
    for assertion in all_assertions:
        for other in v2.RANKS:
            if other != rank and assertion["fields"].get(other) in (a, b):
                return "different rank or rank convention"
    if rank == "order" and "Reptile_Database" in (left["source"], right["source"]):
        return "source record relationship not established"
    return "different classification assertions at equivalent ranks"


def missing_field(audit_value, source_record, source_field, *, no_snapshot=False, unavailable=False):
    if v2.usable(audit_value):
        return "present"
    if no_snapshot:
        return "not acquired"
    if unavailable or source_record is None:
        return "unknown"
    if source_field and v2.usable(source_record.get(source_field, "")):
        return "not extracted"
    return "not supplied"


def write_csv(path, rows):
    v2.write_csv(path, rows)


def add_evidence(evidence, candidate, source, ref, role, record, context="", parent_name=""):
    row = v2.record_evidence(candidate, source, ref, role, record, context, parent_name)
    evidence.append(row)
    return ref


def source_ids_for_matches(rows):
    needed = {s: set() for s in COL}
    for row in rows:
        for source in COL:
            for match in json.loads(row[source]):
                for record in [match.get("record") or {}, *match.get("accepted_records", [])]:
                    needed[source].update(x for x in (record.get("ID"), record.get("parentID")) if x)
                for parents in match.get("classification_parent_records", {}).values():
                    for record in parents:
                        needed[source].update(x for x in (record.get("ID"), record.get("parentID")) if x)
    return needed


def sheet_ids(rows, source, field):
    return {entry.get(field, "") for row in rows
            for entry in json.loads(row["existing_source_assertions"]).get(source, [])
            if entry.get(field)}


def unique_record(records, identity):
    values = records.get(identity, [])
    return values[0] if len(values) == 1 else None


def direct_parent(record, index):
    parent = record.get("parentID", "")
    found = unique_record(index, parent) if parent else None
    return found.get("scientificName", "") if found else ""


def matching_source_record(source, audit, raw):
    if raw is None:
        return False
    expected = audit_field(audit, source, "scientific_name")
    key = {"MDD": "sciName", "AviList": "SCIENTIFIC NAME", "Reptile_Database": "Species"}[source]
    actual = raw.get(key, "")
    if source == "MDD":
        actual = actual.replace("_", " ")
    return bool(expected and expected == actual)


def raw_assertions(row, col_index, mdd, birds, reptiles, evidence):
    cid = row["candidate_id"]
    name = row["scientific_name_candidate"]
    assertions = []
    for source in COL:
        for i, match in enumerate(json.loads(row[source])):
            previous = match.get("record")
            if not previous:
                continue
            record = unique_record(col_index[source], previous["ID"])
            if record is None:
                continue
            for key, value in previous.items():
                if key in record and record[key] != value:
                    raise ValueError(f"{cid} {source} {previous['ID']}: prior audit differs in {key}")
            parent_name = direct_parent(record, col_index[source])
            ref = add_evidence(evidence, row, source, f"v3:{cid}:{source}:{i}:raw", "original_nameusage",
                               record, relationship_semantics(record), parent_name)
            lineage_start = record if record["status"] in v2.ACCEPTED else None
            for j, target in enumerate(match.get("accepted_records", [])):
                actual = unique_record(col_index[source], target["ID"])
                if actual is not None and actual["ID"] != record["ID"]:
                    add_evidence(evidence, row, source, f"v3:{cid}:{source}:{i}:target:{j}",
                                 "original_accepted_target", actual, f"Target of {ref}",
                                 direct_parent(actual, col_index[source]))
                    if len(match.get("accepted_records", [])) == 1:
                        lineage_start = actual
            seen = set()
            parent_id = lineage_start.get("parentID", "") if lineage_start else ""
            depth = 0
            while parent_id and parent_id not in seen:
                parent = unique_record(col_index[source], parent_id)
                if parent is None:
                    break
                seen.add(parent_id)
                add_evidence(evidence, row, source, f"v3:{cid}:{source}:{i}:lineage:{depth}",
                             "original_classification_ancestor", parent,
                             f"Classification ancestor from matched record {ref}", direct_parent(parent, col_index[source]))
                depth += 1
                parent_id = parent.get("parentID", "")
            if record["status"] == "accepted" and record["scientificName"] == name:
                assertions.append({"source": source, "ref": ref, "verified": True, "name": name,
                                   "fields": record, "rank": record["rank"], "record": record})
    existing = json.loads(row["existing_source_assertions"])
    for source in ("NCBI", "MDD", "AviList", "Reptile_Database", "ASW"):
        for i, audit in enumerate(existing.get(source, [])):
            status = audit.get(f"{source}_match_status", "")
            scientific = audit.get(f"{source}_accepted_scientific_name",
                                   audit.get(f"{source}_scientific_name", ""))
            identity = next((audit.get(f"{source}_{key}", "") for key in
                             ("taxid", "id", "avibase_id", "species_id")
                             if audit.get(f"{source}_{key}", "")), "")
            prior_ref = f"{cid}:{source}:{i}"
            raw = None
            if source == "MDD":
                raw = unique_record(mdd, identity)
            elif source == "AviList":
                raw = unique_record(birds, identity)
            elif source == "Reptile_Database":
                raw = unique_record(reptiles, identity)
            if raw:
                if source == "MDD":
                    normalized = {"scientificName": raw["sciName"].replace("_", " "),
                                  "authorship": raw.get("authoritySpeciesAuthor", ""),
                                  **{key: raw.get(key, "") for key in v2.RANKS}}
                elif source == "AviList":
                    normalized = {"scientificName": raw.get("SCIENTIFIC NAME", ""), "rank": raw.get("RANK", ""),
                                  "authorship": raw.get("AUTHORITY", ""), "order": raw.get("ORDER", ""),
                                  "family": raw.get("FAMILY", "")}
                else:
                    normalized = {"scientificName": raw.get("Species", ""), "authorship": raw.get("Author", ""),
                                  "order": raw.get("order", ""), "family": raw.get("Family", "")}
                ref = add_evidence(evidence, row, source, f"v3:{cid}:{source}:{i}:raw", "original_source_record",
                                   {"ID": identity, "status": status, **normalized},
                                   f"Original for {prior_ref}; status is from the existing audit")
                evidence[-1]["raw_assertion"] = text(raw)
            else:
                ref = prior_ref
            exact = status in {"matched", "exact_scientific_name", "exact_species",
                               "exact_accepted_name_match", "exact_name_match"}
            if not exact or scientific != name:
                continue
            if source == "MDD" and raw:
                raw_name = raw["sciName"].replace("_", " ")
                fields = {k: raw.get(k, "") for k in v2.RANKS}
            elif source == "AviList" and raw:
                raw_name = raw["SCIENTIFIC NAME"]
                fields = {"order": raw.get("ORDER", ""), "family": raw.get("FAMILY", "")}
            elif source == "Reptile_Database" and raw:
                raw_name = raw["Species"]
                fields = {"order": raw.get("order", ""), "family": raw.get("Family", "")}
            else:
                raw_name = scientific
                fields = {key: audit.get(f"{source}_{key}", "") for key in v2.RANKS}
                if source == "NCBI":
                    fields["genus"] = audit.get("NCBI_lineage_genus", "")
            verified = raw is not None and raw_name == scientific
            assertions.append({"source": source, "ref": ref, "verified": verified,
                               "name": scientific, "fields": fields, "rank": audit.get(f"{source}_rank", ""),
                               "record": raw or audit})
    return assertions


def audit_field(audit, source, field):
    keys = {
        "source_record_id": ("taxid", "id", "avibase_id", "species_id"),
        "scientific_name": ("accepted_scientific_name", "scientific_name"),
        "rank": ("rank",), "classification_parent_id": ("parent_id",),
        "classification_parent_name": ("parent_name",), "authorship": ("authority", "author"),
        "references": ("reference", "reference_id"), "order": ("order",), "family": ("family",),
        "name_status_or_relationship": ("name_class",) if source == "NCBI" else (),
        "contributing_source_id": (),
        "remarks": ("taxonomy_notes",) if source == "MDD" else ("decision_summary",) if source == "AviList" else (),
    }
    return next((audit.get(f"{source}_{key}", "") for key in keys[field]
                 if v2.usable(audit.get(f"{source}_{key}", ""))), "")


def separated_relations(match):
    return [(kind, relation) for kind in ("name_relations", "taxon_concept_relations")
            for relation in match.get(kind, [])]


def completeness(row, col_index, mdd, birds, reptiles):
    results = []
    cid = row["candidate_id"]
    for source in COL:
        for i, match in enumerate(json.loads(row[source])):
            prior = match.get("record")
            if not prior:
                for field in FIELDS:
                    results.append({"candidate_id": cid, "source": source, "record_ref": f"{cid}:{source}:{i}:context",
                                    "field": field, "category": "not applicable",
                                    "explanation": "No matched source record; this is not a claim about the provider."})
                continue
            raw = unique_record(col_index[source], prior["ID"])
            ref = f"v3:{cid}:{source}:{i}:raw" if raw else f"{cid}:{source}:{i}:record"
            for field in FIELDS:
                field_key = {"source_record_id": "ID", "scientific_name": "scientificName", "rank": "rank",
                             "classification_parent_id": "parentID", "authorship": "authorship",
                             "name_status_or_relationship": "status", "contributing_source_id": "sourceID",
                             "references": "referenceID", "remarks": "remarks",
                             "order": "order", "family": "family"}.get(field)
                if field.startswith("classification_parent") and relationship_semantics(prior) == "accepted_target":
                    category = "not applicable"
                    note = "Synonym parentID is an accepted target, not a classification parent."
                elif field == "classification_parent_name":
                    target = direct_parent(raw, col_index[source]) if raw else ""
                    old_parent = match.get("classification_parent_records", {}).get(prior.get("parentID", ""), [])
                    old_name = old_parent[0].get("scientificName", "") if len(old_parent) == 1 else ""
                    category = ("present" if old_name else "not extracted" if target else
                                "not supplied" if raw and not raw.get("parentID") else "unknown")
                    note = "Parent name is resolved from the separate source NameUsage record where available."
                else:
                    audit_value = prior.get(field_key, "") if field_key else ""
                    if field == "references":
                        audit_value = prior.get("referenceID") or prior.get("nameReferenceID") or prior.get("accordingToID")
                        if raw and not audit_value:
                            source_val = raw.get("referenceID") or raw.get("nameReferenceID") or raw.get("accordingToID")
                            category = "not extracted" if source_val else "not supplied"
                        else:
                            category = missing_field(audit_value, raw, field_key)
                    elif field == "remarks":
                        audit_value = prior.get("remarks") or prior.get("nameRemarks")
                        if raw and not audit_value:
                            source_val = raw.get("remarks") or raw.get("nameRemarks")
                            category = "not extracted" if source_val else "not supplied"
                        else:
                            category = missing_field(audit_value, raw, field_key)
                    else:
                        category = missing_field(audit_value, raw, field_key)
                    note = "ColDP snapshot record assessed; blank describes this record, not the whole provider."
                results.append({"candidate_id": cid, "source": source, "record_ref": ref,
                                "field": field, "category": category, "explanation": note})
    existing = json.loads(row["existing_source_assertions"])
    for source in ("NCBI", v2.SPECIALTY[row["major_group"]]):
        entries = existing.get(source, [])
        if not entries:
            for field in FIELDS:
                results.append({"candidate_id": cid, "source": source, "record_ref": "",
                                "field": field, "category": "unknown", "explanation": "No audit assertion retained."})
        for i, audit in enumerate(entries):
            ref = f"{cid}:{source}:{i}"
            status = audit.get(f"{source}_match_status", "")
            identity = audit_field(audit, source, "source_record_id")
            raw = (unique_record(mdd, identity) if source == "MDD" else
                   unique_record(birds, identity) if source == "AviList" else
                   unique_record(reptiles, identity) if source == "Reptile_Database" else None)
            raw_ref = f"v3:{cid}:{source}:{i}:raw" if raw else ref
            mismatched_record = (raw is not None and source in ("MDD", "AviList", "Reptile_Database")
                                 and not matching_source_record(source, audit, raw))
            keys = {
                "MDD": {"source_record_id": "id", "scientific_name": "sciName", "authorship": "authoritySpeciesAuthor",
                        "references": "authoritySpeciesCitation", "remarks": "taxonomyNotes", "order": "order", "family": "family"},
                "AviList": {"source_record_id": "AVIBASE ID", "scientific_name": "SCIENTIFIC NAME", "rank": "RANK",
                            "authorship": "AUTHORITY", "references": "BIBLIOGRAPHIC DETAILS", "remarks": "DECISION SUMMARY",
                            "order": "ORDER", "family": "FAMILY"},
                "Reptile_Database": {"source_record_id": "sp_id", "scientific_name": "Species",
                                     "authorship": "Author", "remarks": "change", "order": "order", "family": "Family"},
            }.get(source, {})
            for field in FIELDS:
                if status in {"no_name_match", "unmatched", "not_applicable_group"}:
                    category = "not applicable"
                    note = "No matched source record in the audit; not a claim of provider-wide absence."
                elif field == "contributing_source_id":
                    category = "not applicable"
                    note = "Direct provider audit, not a ColDP record with a contributing-checklist sourceID."
                else:
                    category = missing_field(audit_field(audit, source, field), raw, keys.get(field),
                                             no_snapshot=source == "ASW",
                                             unavailable=source == "NCBI" or mismatched_record)
                    if source == "NCBI":
                        note = ("NCBI name class is a name-to-TaxID association, not accepted taxon status."
                                if field == "name_status_or_relationship" and category == "present" else
                                "Audit retained; the previously acquired taxdump was not found in the inspected repository or session.")
                    elif source == "ASW":
                        note = "Live ASW audit retained; source response was not archived."
                    elif mismatched_record:
                        note = "Source record ID resolves to a different name; its relationship is unresolved."
                    else:
                        note = "Compared existing audit with the acquired source record; source format may omit fields."
                results.append({"candidate_id": cid, "source": source, "record_ref": raw_ref,
                                "field": field, "category": category, "explanation": note})
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=INITIAL / "taxonomic_review_v3")
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError(args.output)
    old = read_csv(V1 / "review_candidates_v1.csv")
    reviews = read_csv(V2 / "review_candidates_v2.csv")
    roster = read_csv(ROSTER)
    if len(roster) != 500 or len(old) != 194 or len(reviews) != 194:
        raise ValueError("Unexpected roster or review-list size")
    if [(r["candidate_id"], r["scientific_name_candidate"]) for r in old] != [
            (r["candidate_id"], r["scientific_name_candidate"]) for r in reviews]:
        raise ValueError("v1/v2 candidate identities differ")
    roster_names = {r["candidate_id"]: r["scientific_name_candidate"] for r in roster}
    if len(roster_names) != 500 or any(roster_names.get(r["candidate_id"]) != r["scientific_name_candidate"] for r in old):
        raise ValueError("Review candidates do not match unique original roster identities")
    focus26 = {r["candidate_id"] for r in reviews
               if "genuine_classification_disagreement" in json.loads(r["reason_categories"])}
    if len(focus26) != 26:
        raise ValueError(f"Expected 26 v2 classification cases, found {len(focus26)}")
    prior_provenance = json.loads((V1 / "processing_provenance_v1.json").read_text(encoding="utf-8"))
    prior_files = {item["path"]: item["sha256"] for item in prior_provenance["inputs"]}
    checked_hashes = {}
    for folder in COL.values():
        for name in ("NameUsage.tsv", "NameRelation.tsv", "TaxonConceptRelation.tsv", "Reference.tsv"):
            path = folder / name
            actual_hash = v2.digest(path)
            if prior_files.get(str(path)) != actual_hash:
                raise ValueError(f"Source differs from v1 acquisition provenance: {path}")
            checked_hashes[str(path)] = actual_hash
        with (folder / "TaxonConceptRelation.tsv").open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.reader(stream, delimiter="\t")
            next(reader)
            if next(reader, None) is not None:
                raise ValueError(f"Expected an empty TaxonConceptRelation table: {folder}")
    prior_v2 = json.loads((V2 / "processing_provenance_v2.json").read_text(encoding="utf-8"))
    for name, expected in prior_v2["outputs"].items():
        path = V2 / name
        actual_hash = v2.digest(path)
        if actual_hash != expected:
            raise ValueError(f"v2 output differs from provenance: {path}")
        checked_hashes[str(path)] = actual_hash
    needed = source_ids_for_matches(old)
    col_index = {}
    for source, folder in COL.items():
        print(f"Reading {source} NameUsage", flush=True)
        col_index[source] = select_coldp(folder / "NameUsage.tsv", needed[source])
    ids = sheet_ids(old, "MDD", "MDD_id")
    mdd = v2.mdd_records(MDD, ids)
    birds, _ = xlsx_records(AVILIST, "AVIBASE ID", sheet_ids(old, "AviList", "AviList_avibase_id"))
    reptiles, _ = xlsx_records(REPTILE, "sp_id", sheet_ids(old, "Reptile_Database", "Reptile_Database_species_id"))
    evidence = read_csv(V2 / "review_evidence_v2.csv")
    old_by_id = {r["candidate_id"]: r for r in old}
    assertions_by_id = {}
    gaps = []
    for row in old:
        assertions_by_id[row["candidate_id"]] = raw_assertions(row, col_index, mdd, birds, reptiles, evidence)
        gaps.extend(completeness(row, col_index, mdd, birds, reptiles))
    cases = []
    for cid in sorted(focus26, key=int):
        assertions = assertions_by_id[cid]
        for left, right in itertools.combinations(assertions, 2):
            if left["source"] == right["source"]:
                continue
            for rank in ("order", "family"):
                a, b = left["fields"].get(rank, ""), right["fields"].get(rank, "")
                if not v2.usable(a) or not v2.usable(b):
                    continue
                cases.append({"candidate_id": cid, "scientific_name_candidate": old_by_id[cid]["scientific_name_candidate"],
                              "rank": rank, "left_source": left["source"], "left_value": a,
                              "left_evidence_id": left["ref"], "right_source": right["source"],
                              "right_value": b, "right_evidence_id": right["ref"],
                              "classification": compare_fields(left, right, rank, assertions)})
    evidence_ids = {row["evidence_id"] for row in evidence}
    if len(evidence_ids) != len(evidence):
        raise ValueError("Duplicate evidence IDs")
    if any(c["left_evidence_id"] not in evidence_ids or c["right_evidence_id"] not in evidence_ids for c in cases):
        raise ValueError("Missing comparison evidence")
    # Focused relationship records and references are preserved individually, not conflated.
    for cid in sorted(FOCUSED, key=int):
        row = old_by_id[cid]
        for i, match in enumerate(json.loads(row["col_extended"])):
            relation_index = Counter()
            for kind, relation in separated_relations(match):
                j = relation_index[kind]
                relation_index[kind] += 1
                ref = f"v3:{cid}:col_extended:{i}:{kind}:{j}"
                add_evidence(evidence, row, "col_extended", ref, kind, {},
                             "Directed nomenclatural relationship" if kind == "name_relations" else "Taxon-concept relationship")
                evidence[-1]["raw_assertion"] = text(relation)
            for ref_id, records in match.get("references", {}).items():
                for j, record in enumerate(records):
                    ref = f"v3:{cid}:col_extended:{i}:reference:{ref_id}:{j}"
                    add_evidence(evidence, row, "col_extended", ref, "reference_record", {"ID": ref_id},
                                 "Reference retained from v1 relation context")
                    evidence[-1]["raw_assertion"] = text(record)
    metadata_paths = [COL["col_extended"] / "source" / f"{identity}.yaml" for identity in ("2011", "2144", "27944")]
    for path in metadata_paths:
        if not path.is_file():
            raise FileNotFoundError(path)
    for cid in sorted(FOCUSED, key=int):
        row = old_by_id[cid]
        source_ids = {match["record"]["sourceID"] for match in json.loads(row["col_extended"]) if match.get("record")}
        for path in metadata_paths:
            if path.stem in source_ids:
                add_evidence(evidence, row, "col_extended", f"v3:{cid}:source_metadata:{path.stem}",
                             "contributing_source_metadata", {"ID": path.stem}, str(path))
                evidence[-1]["raw_assertion"] = text(path.read_text(encoding="utf-8"))
    evidence_ids = {r["evidence_id"] for r in evidence}
    if any(g["record_ref"] and g["record_ref"] not in evidence_ids for g in gaps):
        raise ValueError("Completeness evidence reference missing")
    candidates = []
    for row in reviews:
        cid = row["candidate_id"]
        reasons = json.loads(row["review_reasons"])
        name_reasons = {k: v for k, v in reasons.items() if k in {
            "unmatched_candidate_name", "multiple_exact_name_records", "explicit_synonym_relationship",
            "ambiguous_or_conflicting_name_relationships"}}
        multiple_targets = []
        for source in COL:
            matches = json.loads(old_by_id[cid][source])
            targets = sorted({target["ID"] for match in matches for target in match.get("accepted_records", [])})
            if len(targets) > 1:
                multiple_targets.append({"source": source, "accepted_target_ids": targets,
                                         "context_evidence_ids": [f"{cid}:{source}:{i}:context"
                                                                  for i, _ in enumerate(matches)]})
        if multiple_targets:
            name_reasons["multiple_accepted_targets"] = multiple_targets
        class_reasons = {k: v for k, v in reasons.items() if k in {
            "genuine_rank_disagreement", "genuine_classification_disagreement",
            "record_type_comparison_artifact", "rank_field_comparison_artifact"}}
        unresolved_classification = [r for r in reasons.get("incomplete_source_information", [])
                                     if any(s in r["explanation"].lower() for s in
                                            ("order labels", "family labels", "aggregate differs"))]
        if unresolved_classification:
            class_reasons["unresolved_classification_evidence"] = unresolved_classification
        relevant_gaps = [g for g in gaps if g["candidate_id"] == cid and g["category"] not in ("present", "not applicable")]
        candidates.append({"candidate_id": cid, "major_group": row["major_group"],
                           "scientific_name_candidate": row["scientific_name_candidate"],
                           "common_name_candidate": row["common_name_candidate"],
                           "review_status": "unresolved_human_review",
                           "name_concept_reasons": text(name_reasons),
                           "classification_v2_flags_for_reassessment": text(class_reasons),
                           "classification_v3_comparisons": text([c for c in cases if c["candidate_id"] == cid]),
                           "evidence_completeness": text(relevant_gaps),
                           "existing_source_notes": text(reasons.get("existing_source_review_note", [])),
                           "v2_evidence_ids_by_source": row["evidence_ids_by_source"],
                           "original_review_flags": row["original_review_flags"],
                           "original_value_evidence": row["original_value_evidence"],
                           "v3_evidence_ids": text([e["evidence_id"] for e in evidence if e["candidate_id"] == cid
                                                    and e["evidence_id"].startswith("v3:")])})
    args.output.mkdir(parents=True, exist_ok=False)
    write_csv(args.output / "review_evidence_v3.csv", evidence)
    write_csv(args.output / "review_candidates_v3.csv", candidates)
    write_csv(args.output / "evidence_completeness_v3.csv", gaps)
    write_csv(args.output / "classification_comparisons_v3.csv", cases)
    index = [dict(r, review_v3=("included" if r["candidate_id"] in old_by_id else "not_in_original_194_review")) for r in roster]
    write_csv(args.output / "roster_index_v3.csv", index)
    category_counts = Counter(c["classification"] for c in cases)
    category_candidates = {category: len({c["candidate_id"] for c in cases if c["classification"] == category})
                           for category in category_counts}
    case_sources = defaultdict(Counter)
    for case in cases:
        for source in {case["left_source"], case["right_source"]}:
            case_sources[source][case["classification"]] += 1
    completeness_counts = Counter(g["category"] for g in gaps)
    by_group = defaultdict(Counter)
    by_source = defaultdict(Counter)
    dimension_counts = Counter()
    source_name_candidates = defaultdict(set)
    source_class_candidates = defaultdict(set)
    group_completeness_candidates = defaultdict(set)
    for r in candidates:
        group = r["major_group"]
        by_group[group]["candidates"] += 1
        names = json.loads(r["name_concept_reasons"])
        classifications = json.loads(r["classification_v2_flags_for_reassessment"])
        if names:
            by_group[group]["name_concept_review"] += 1
            dimension_counts["name_concept_candidates"] += 1
        if classifications:
            by_group[group]["classification_v2_flagged"] += 1
            dimension_counts["classification_candidates_with_v2_flags_for_reassessment"] += 1
        if json.loads(r["evidence_completeness"]):
            by_group[group]["evidence_completeness_candidates"] += 1
            dimension_counts["evidence_completeness_candidates"] += 1
        for details in names.values():
            for detail in details:
                for source in detail.get("sources", [detail.get("source")] if detail.get("source") else []):
                    source_name_candidates[source].add(r["candidate_id"])
        for details in classifications.values():
            for detail in details:
                for source in detail.get("sources", []):
                    source_class_candidates[source].add(r["candidate_id"])
    for gap in gaps:
        by_source[gap["source"]][gap["category"]] += 1
        if gap["category"] not in ("present", "not applicable"):
            group_completeness_candidates[(old_by_id[gap["candidate_id"]]["major_group"], gap["category"])].add(gap["candidate_id"])
    for (group, category), ids in group_completeness_candidates.items():
        by_group[group][f"evidence_{category}_candidates"] = len(ids)
    summary = {"roster_records": len(roster), "review_candidates": len(candidates),
               "focused_classification_candidates": len(focus26), "focused_multiple_target_candidates": sorted(FOCUSED),
               "comparison_pair_counts": dict(category_counts), "completeness_field_counts": dict(completeness_counts),
               "comparison_candidate_counts": category_candidates,
               "comparison_pair_counts_by_source": {k: dict(v) for k, v in case_sources.items()},
               "review_dimension_candidate_counts": dict(dimension_counts),
               "counts_by_major_group": {k: dict(v) for k, v in by_group.items()},
               "completeness_field_counts_by_source": {k: dict(v) for k, v in by_source.items()},
               "name_concept_candidate_counts_by_source": {k: len(v) for k, v in source_name_candidates.items()},
               "classification_v2_candidate_counts_by_source": {k: len(v) for k, v in source_class_candidates.items()},
               "count_note": "Pair and field counts overlap; not counts of distinct candidates."}
    (args.output / "review_summary_v3.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    write_reports(args.output, focus26, cases, old_by_id, assertions_by_id, gaps, col_index, metadata_paths)
    inputs = [ROSTER, V1 / "review_candidates_v1.csv", V1 / "catalogue_of_life_base_audit_v1.csv",
              V1 / "catalogue_of_life_extended_audit_v1.csv", V1 / "cross_source_comparison_v1.csv",
              V1 / "processing_provenance_v1.json", V1 / "summary_report_v1.json",
              *sorted(V2.iterdir()), MDD, RAW / "MDD/release.toml", AVILIST, REPTILE,
              INITIAL / "cladovision_ncbi_taxonomy_audit_2026-11-20.csv",
              INITIAL / "cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv",
              INITIAL / "cladovision_ncbi_taxonomy_audit_2026-11-20_report.txt",
              INITIAL / "cladovision_mammal_taxonomic_audit_MDD_v2.5.csv",
              INITIAL / "cladovision_initial_500_taxonomic_audit_working_v0.5.csv",
              INITIAL / "cladovision_reptile_taxonomic_audit_Reptile_Database_2026-10-01.csv",
              INITIAL / "cladovision_reptile_taxonomic_audit_Reptile_Database_2026-10-01_report.txt",
              INITIAL / "cladovision_amphibian_taxonomic_audit_ASW_6.2_2026-11-20.csv",
              INITIAL / "cladovision_amphibian_taxonomic_audit_ASW_6.2_2026-11-20_report.txt",
              *metadata_paths, Path(__file__), Path(v2.__file__)]
    for folder in COL.values():
        inputs.extend(folder / name for name in ("NameUsage.tsv", "NameRelation.tsv", "TaxonConceptRelation.tsv",
                                                 "Reference.tsv", "metadata.yaml"))
    hashes = {}
    for path in inputs:
        if not path.is_file():
            raise FileNotFoundError(path)
        hashes[str(path)] = checked_hashes.get(str(path)) or v2.digest(path)
    provenance = {"processed_at_utc": datetime.now(timezone.utc).isoformat(),
                  "sources": v2.RELEASES, "inputs": hashes,
                  "outputs": {p.name: v2.digest(p) for p in sorted(args.output.iterdir())}}
    (args.output / "processing_provenance_v3.json").write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    print(text(summary))


def write_reports(output, focus26, cases, old, assertions, gaps, col_index, metadata_paths):
    lines = ["# Equivalent-rank review: 26 v2 candidates", "",
             "Pairs refer to separately retained records; matching names do not establish concept identity.",
             "NCBI audit-only pairs remain insufficient because its taxdump was not found in the inspected repository or session.",
             "The pair CSV includes same and different recorded fields. Counts are pairs, not independent sources.", ""]
    for cid in sorted(focus26, key=int):
        row = old[cid]
        lines += [f"## {cid}: {row['scientific_name_candidate']}", ""]
        for a in assertions[cid]:
            fields = {k: a["fields"].get(k, "") for k in ("order", "suborder", "family", "subfamily") if a["fields"].get(k)}
            lines.append(f"- {a['source']}: {text(fields)}; record {a['ref']}; original record inspected: {a['verified']}.")
        for source in COL:
            for i, match in enumerate(json.loads(row[source])):
                record = match.get("record") or {}
                if record.get("status") in {"synonym", "ambiguous synonym", "misapplied"}:
                    targets = [(t.get("ID"), t.get("scientificName")) for t in match.get("accepted_records", [])]
                    lines.append(f"- Separate {source} {record['status']} name record {record['ID']} "
                                 f"has accepted target(s) {text(targets)}; not compared as the exact accepted taxon "
                                 f"(evidence v3:{cid}:{source}:{i}:raw).")
        for c in cases:
            if c["candidate_id"] == cid and c["left_value"] != c["right_value"]:
                lines.append(f"- {c['rank']}: {c['left_source']} {c['left_value']} / {c['right_source']} "
                             f"{c['right_value']}: **{c['classification']}** ({c['left_evidence_id']}, {c['right_evidence_id']}).")
        lines.append("")
    (output / "equivalent_rank_review_v3.md").write_text("\n".join(lines), encoding="utf-8")
    lines = ["# Three multiple-target cases", "",
             "Direct source statements and nomenclatural relations are preserved separately; no concept identity is inferred.",
             "The local Extended TaxonConceptRelation.tsv contains no data rows. NameRelation rows are not concept relations.", ""]
    for cid in sorted(FOCUSED, key=int):
        row = old[cid]
        lines += [f"## {cid}: {row['scientific_name_candidate']}", ""]
        matches = json.loads(row["col_extended"])
        for i, match in enumerate(matches):
            record = match["record"]
            actual = unique_record(col_index["col_extended"], record["ID"])
            if not actual:
                raise ValueError(f"Missing original NameUsage {record['ID']}")
            target = match.get("accepted_records", [])
            parent = unique_record(col_index["col_extended"], actual["parentID"])
            parent_text = f"{parent['scientificName']} ({parent['rank']})" if parent else "not retrieved"
            metadata = next(path for path in metadata_paths if path.stem == actual["sourceID"])
            alias = next((line.split(":", 1)[1].strip() for line in metadata.read_text(encoding="utf-8").splitlines()
                          if line.startswith("alias:")), "not supplied")
            lines.append(f"- Exact record `{actual['ID']}`: {actual['scientificName']} {actual['authorship']}; "
                         f"status={actual['status']}, rank={actual['rank']}, parentID={actual['parentID']}, "
                         f"parent={parent_text}, parent semantics={relationship_semantics(actual)}, "
                         f"sourceID={actual['sourceID']} ({alias}); "
                         f"remarks={actual['remarks']!r}; evidence `v3:{cid}:col_extended:{i}:raw`.")
            lines.append(f"  - Contributing source metadata: `v3:{cid}:source_metadata:{actual['sourceID']}`.")
            if target:
                lines.append("  - Accepted target(s): " + "; ".join(
                    f"{t['ID']} {t['scientificName']} ({t['status']}, sourceID {t['sourceID']})" for t in target))
            lines.append(f"  - NameRelation records: {text(match.get('name_relations', []))}")
            lines.append(f"  - TaxonConceptRelation records: {text(match.get('taxon_concept_relations', []))}")
            lines.append(f"  - Direct reference fields: referenceID={actual.get('referenceID', '')!r}, "
                         f"nameReferenceID={actual.get('nameReferenceID', '')!r}, accordingToID={actual.get('accordingToID', '')!r}.")
            lines.append(f"  - Context reference IDs (including related records): {text(sorted(match.get('references', {})))}; missing IDs: "
                         f"{text(match.get('missing_reference_ids', []))}. Full references and metadata are in evidence CSV.")
        lines += ["- The records have different source IDs, authorships and accepted-target IDs. Their relationship is unresolved: "
                  "these separate source assertions do not prove distinct biological concepts, "
                  "duplicate representations, or a pro parte relationship.", ""]
    lines.append("Contributing metadata files retained in evidence: " + ", ".join(str(p) for p in metadata_paths) + ".")
    (output / "multiple_targets_v3.md").write_text("\n".join(lines), encoding="utf-8")
    counts = Counter(g["category"] for g in gaps)
    lines = ["# Evidence completeness", "", f"Field assessments: {dict(counts)}.", "",
             "The detailed CSV separately assesses source record ID, scientific name, rank, direct classification",
             "parent ID/name, name status or relationship, contributing-source ID, authorship, references, remarks, order",
             "and family. `present` means present in the retained audit;",
             "`not extracted` means present in an inspected acquired source record but absent from the audit;",
             "`not supplied` means absent from that inspected source record or its local format, not from the provider",
             "as a whole; `not applicable` is record-specific; `unknown` is not proof of absence.", "",
             "For a ColDP synonym, parentID is its accepted target; a direct classification parent of that synonym",
             "is not applicable. A referenced accepted record's own parent is separately preserved. ColDP parent",
             "records are retrieved from the snapshot where present; only the retained bounded chain is examined.",
             "The NCBI taxdump was acquired historically but was not found in the inspected repository or session;",
             "missing audit fields are unknown,",
             "not labelled unacquired. ASW is a live audit without an archived source response; missing response",
             "fields are not acquired. MDD, AviList and Reptile Database claims are limited to the inspected files.",
             "For an unmatched record, per-record fields are not applicable; this does not assert provider-wide absence.",
             "A missing record/field is not a taxonomic disagreement. Review dimensions are deliberately separate.", ""]
    (output / "evidence_completeness_v3.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()

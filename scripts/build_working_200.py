#!/usr/bin/env python3
"""Build a local, unreviewed working projection of all eligible TimeTree candidates."""

import argparse
import csv
import hashlib
import json
import math
import platform
import sys
from collections import Counter, defaultdict
from pathlib import Path

import Bio
from Bio import Phylo

csv.field_size_limit(sys.maxsize)
ROOT = Path(__file__).resolve().parents[1]
INITIAL = ROOT / "data/initial_lists"
INPUTS = {
    "roster": INITIAL / "cladovision_initial_500_animal_candidates.csv",
    "tree": ROOT / "data/time_tree_raw_data/TT6_Tetrapods.nwk",
    "distribution": INITIAL / "timetree_distribution_v1/candidate_distribution.csv",
    "distribution_provenance": INITIAL / "timetree_distribution_v1/provenance.json",
    "images": INITIAL / "intermediate_200_review_v1/image_metadata.csv",
    "image_provenance": INITIAL / "intermediate_200_review_v1/provenance.json",
    "source_audit": INITIAL / "cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv",
    "col_audit": INITIAL / "col_cross_source_comparison_v1/cross_source_comparison_v1.csv",
    "col_provenance": INITIAL / "col_cross_source_comparison_v1/processing_provenance_v1.json",
    "taxonomic_review": INITIAL / "taxonomic_conflict_review_v4/candidate_review_v4.csv",
    "local_inventory": ROOT / "data/tetrapods/phylopic_inventory.json",
}
EXPECTED_GROUP_COUNTS = {"Mammal": 149, "Bird": 72, "Reptile": 51, "Amphibian": 42}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def write_csv(path, rows):
    if not rows:
        raise ValueError(f"No records to write: {path}")
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def node_paths(tree):
    nodes, labels = {}, {}
    stack = [((), tree.root)]
    while stack:
        path, node = stack.pop()
        nodes[path] = node
        if not node.clades:
            if not node.name or node.name in labels:
                raise ValueError(f"Missing or duplicated source terminal: {node.name!r}")
            labels[node.name] = path
        stack.extend((path + (i,), child) for i, child in reversed(list(enumerate(node.clades))))
    return nodes, labels


def path_text(path):
    return "root" + "".join(f"/{index}" for index in path)


def select_candidates(eligible, paths):
    """Include every eligible candidate without ranking or quota decisions."""
    return sorted(eligible, key=lambda row: int(row["candidate_id"])), {}


def project_tree(nodes, labels, selected):
    by_label = {row["timetree_exact_terminal_label"]: row for row in selected}
    keep = {()}
    for label in by_label:
        path = labels[label]
        keep.update(path[:depth] for depth in range(len(path) + 1))
    ids = {}
    for path in keep:
        node = nodes[path]
        if not node.clades:
            ids[path] = f"tax_working_{by_label[node.name]['candidate_id']}"
        else:
            ids[path] = "ancestor_working_root" if not path else "ancestor_working_" + "_".join(map(str, path))
    result, source_map = [], []
    for path in sorted(keep):
        source = nodes[path]
        children = [path + (i,) for i in range(len(source.clades)) if path + (i,) in keep]
        node = {
            "id": ids[path],
            "type": "terminal" if not source.clades else "internal",
            "parentId": ids[path[:-1]] if path else None,
            "children": [ids[child] for child in children],
            "branch_length": source.branch_length,
            "original_name": source.name,
        }
        if not source.clades:
            node["taxonId"] = ids[path]
        result.append(node)
        source_map.append({
            "working_node_id": ids[path], "source_path": path_text(path),
            "source_label": source.name, "source_branch_length": source.branch_length,
            "source_child_count": len(source.clades), "retained_child_count": len(children),
        })
    return keep, result, source_map


def newick(nodes, keep):
    """Serialize the retained source paths without suppressing unary nodes."""
    pieces, stack = [], [("node", ())]
    while stack:
        action, item = stack.pop()
        if action == "text":
            pieces.append(item)
            continue
        node = nodes[item]
        children = [item + (i,) for i in range(len(node.clades)) if item + (i,) in keep]
        suffix = ""
        if node.name is not None:
            suffix += "'" + node.name.replace("'", "''") + "'"
        if node.branch_length is not None:
            suffix += ":" + format(node.branch_length, ".17g")
        if not children:
            pieces.append(suffix)
            continue
        pieces.append("(")
        stack.append(("text", ")" + suffix))
        for i in range(len(children) - 1, -1, -1):
            stack.append(("node", children[i]))
            if i:
                stack.append(("text", ","))
    return "".join(pieces) + ";\n"


def validate_tree(nodes, labels, selected, keep, projected):
    by_id = {node["id"]: node for node in projected}
    if len(by_id) != len(projected):
        raise ValueError("Duplicate projected node ID")
    terminals = [node for node in projected if node["type"] == "terminal"]
    expected = {row["timetree_exact_terminal_label"] for row in selected}
    if len(terminals) != len(expected) or {node["original_name"] for node in terminals} != expected:
        raise ValueError("Terminal set mismatch")
    if sum(node["parentId"] is None for node in projected) != 1:
        raise ValueError("Expected exactly one root")
    for path in keep:
        source = nodes[path]
        if path and path[:-1] not in keep:
            raise ValueError("Missing original ancestor")
        expected_children = [path + (i,) for i in range(len(source.clades)) if path + (i,) in keep]
        if not expected_children and source.clades:
            raise ValueError("Original internal node became a false terminal")
    for label in expected:
        path = labels[label]
        parts = [nodes[path[:depth]].branch_length for depth in range(1, len(path) + 1)]
        if any(value is None for value in parts):
            raise ValueError(f"Cannot validate path length with missing branch: {label}")
        source_sum = math.fsum(parts)
        terminal = next(node for node in terminals if node["original_name"] == label)
        result_parts, current = [], terminal
        while current["parentId"] is not None:
            result_parts.append(current["branch_length"])
            current = by_id[current["parentId"]]
        if not math.isclose(math.fsum(result_parts), source_sum, rel_tol=1e-14, abs_tol=1e-12):
            raise ValueError(f"Root-to-tip length mismatch: {label}")
    return {
        "selected_terminals": len(terminals), "projected_nodes": len(projected),
        "root_count": 1,
        "unary_nodes": sum(node["type"] == "internal" and len(node["children"]) == 1 for node in projected),
        "retained_polytomies": sum(node["type"] == "internal" and len(node["children"]) > 2 for node in projected),
        "root_to_tip_paths_verified": len(expected),
    }


def main(output):
    output = output.expanduser().resolve()
    if output == ROOT or ROOT in output.parents:
        raise ValueError("Source redistribution rights are unverified: output must be outside the repository")
    if output.exists():
        raise FileExistsError(f"Refusing to overwrite {output}")
    hashes = {key: digest(path) for key, path in INPUTS.items()}
    distribution_prov = json.loads(INPUTS["distribution_provenance"].read_text())
    image_prov = json.loads(INPUTS["image_provenance"].read_text())
    if hashes["tree"] != distribution_prov["inputs"]["tree"]["sha256"]:
        raise ValueError("Original source tree hash differs from distribution audit")
    if hashes["distribution"] != distribution_prov["outputs"]["candidate_distribution.csv"]:
        raise ValueError("Candidate distribution audit differs from recorded hash")
    if hashes["images"] != image_prov["outputs"]["image_metadata.csv"]:
        raise ValueError("Image metadata audit differs from recorded hash")
    if hashes["roster"] != distribution_prov["inputs"]["roster"]["sha256"]:
        raise ValueError("Roster differs from recorded hash")

    roster = {r["candidate_id"]: r for r in read_csv(INPUTS["roster"])}
    distribution = read_csv(INPUTS["distribution"])
    source_audit = {r["candidate_id"]: r for r in read_csv(INPUTS["source_audit"])}
    col_audit = {r["candidate_id"]: r for r in read_csv(INPUTS["col_audit"])}
    review = {r["candidate_id"]: r for r in read_csv(INPUTS["taxonomic_review"])}
    if len(roster) != 500 or len(distribution) != 500 or len({r["candidate_id"] for r in distribution}) != 500:
        raise ValueError("Expected 500 unique roster and distribution records")
    if set(roster) != {r["candidate_id"] for r in distribution}:
        raise ValueError("Roster and distribution candidate IDs differ")
    images = defaultdict(list)
    for image in read_csv(INPUTS["images"]):
        images[image["candidate_id"]].append(image)
    tree = Phylo.read(str(INPUTS["tree"]), "newick")
    nodes, labels = node_paths(tree)
    eligible = []
    for row in distribution:
        cid = row["candidate_id"]
        if (row["scientific_name_candidate"], row["major_group"]) != (
            roster[cid]["scientific_name_candidate"], roster[cid]["major_group"]
        ):
            raise ValueError(f"Candidate mismatch {cid}")
        label = row["scientific_name_candidate"].replace(" ", "_")
        tree_match = label in labels
        exact_images = [im for im in images[cid] if im["query_kind"] == "original"
                        and im["specific_node_uuid"]
                        and im["specific_node_name"].casefold() == row["scientific_name_candidate"].casefold()
                        and im["association"] == "specific_node_exact_title"]
        if tree_match != (row["timetree_exact_match"] == "true"):
            raise ValueError(f"TimeTree audit mismatch {cid}")
        if bool(exact_images) != (row["phylopic_exact_specific_title_match"] == "true"):
            raise ValueError(f"PhyloPic audit mismatch {cid}")
        if tree_match and exact_images:
            if row["timetree_exact_terminal_label"] != label:
                raise ValueError(f"Terminal label mismatch {cid}")
            eligible.append(row)
    selected, reasons = select_candidates(eligible, labels)
    if len(selected) != 314:
        raise ValueError(f"Expected 314 eligible candidates, found {len(selected)}")
    actual_groups = dict(Counter(row["major_group"] for row in selected))
    if actual_groups != EXPECTED_GROUP_COUNTS:
        raise ValueError(f"Eligible group counts differ: {actual_groups}")
    selected_ids = {row["candidate_id"] for row in selected}
    keep, projected, source_map = project_tree(nodes, labels, selected)
    validation = validate_tree(nodes, labels, selected, keep, projected)

    inventory = json.loads(INPUTS["local_inventory"].read_text())
    local_images = {}
    for species in inventory.get("species", []):
        for image in species.get("images", []):
            filename = image.get("local_file")
            if filename and image.get("image_uuid") and (ROOT / filename).is_file():
                local_images[image["image_uuid"]] = filename
    taxons, details, classifications, mapping, inventory_items, taxon_phylogeny = [], [], [], {}, [], []
    for row in selected:
        cid = row["candidate_id"]
        taxid = f"tax_working_{cid}"
        taxons.append({
            "id": taxid, "scientificName": row["scientific_name_candidate"],
            "commonName": row["common_name_candidate"], "rank": "unranked",
            "parent": None, "extinct": None, "source": "working candidate roster",
            "notes": "Display-only roster reference; not an accepted taxonomic concept or classification.",
        })
        details.append({
            "candidate_id": cid, "working_display_taxon_id": taxid,
            "roster": roster[cid], "coverage_and_review": row,
            "image_assertions": images[cid],
            "identity_status": "unreviewed_source_record_match",
        })
        terminal_id = f"tax_working_{cid}"
        phylo_node_id = next(node["id"] for node in projected
                             if node["type"] == "terminal" and node["original_name"] ==
                             row["timetree_exact_terminal_label"])
        taxon_phylogeny.append({
            "candidate_id": cid, "display_taxon_id": terminal_id,
            "phylogeny_node_id": phylo_node_id, "status": "unreviewed",
            "basis": "candidate roster label and exact source terminal label",
            "identity_note": "Display binding only; does not establish accepted taxonomic concept identity.",
        })
        audit = source_audit[cid]
        provider_fields = {}
        for prefix, provider in (("NCBI_", "NCBI"), ("MDD_", "MDD"), ("AviList_", "AviList"),
                                 ("Reptile_Database_", "Reptile Database"), ("ASW_", "ASW")):
            provider_fields[provider] = {key: value for key, value in audit.items() if key.startswith(prefix)}
        col = col_audit[cid]
        classifications.append({
            "candidate_id": cid, "providers": provider_fields,
            "col_base": json.loads(col["col_base"]), "col_extended": json.loads(col["col_extended"]),
            "targeted_review": review.get(cid),
            "identity_status": "unreviewed_source_record_match",
        })
        for im in images[cid]:
            if (im["association"] == "specific_node_exact_title"
                    and im["license_url"] == "https://creativecommons.org/publicdomain/zero/1.0/"
                    and im["image_uuid"] in local_images):
                mapping[taxid] = {"imageUuid": im["image_uuid"], "license": im["license_url"],
                                  "contributor": im["contributor"], "source": "PhyloPic",
                                  "sourceUrl": im["image_api_url"]}
                inventory_items.append({"images": [{"image_uuid": im["image_uuid"],
                                                     "local_file": local_images[im["image_uuid"]]}]})
                break

    decisions = []
    for row in eligible:
        cid = row["candidate_id"]
        decisions.append({
            "candidate_id": cid, "major_group": row["major_group"],
            "scientific_name_candidate": row["scientific_name_candidate"],
            "common_name_candidate": row["common_name_candidate"],
            "tree_terminal": row["timetree_exact_terminal_label"],
            "source_terminal_path": row["source_terminal_path"],
            "exact_specific_image_ids": row["phylopic_exact_specific_image_ids"],
            "review_scope": row["taxonomic_v4_review_scope"], "review_outcomes": row["taxonomic_v4_outcomes"],
            "review_reasons": row["review_reasons"],
            "selected": str(cid in selected_ids).lower(),
            "reason": "Included: exact TimeTree terminal match and exact PhyloPic specificNode display-title match."
                      if cid in selected_ids else
                      "Excluded: does not independently pass both established exact-match criteria.",
        })

    output.mkdir(parents=True)
    write_csv(output / "selection.csv", [row for row in decisions if row["selected"] == "true"])
    excluded_rows = [row for row in decisions if row["selected"] == "false"]
    if excluded_rows:
        write_csv(output / "eligible_not_selected.csv", excluded_rows)
    else:
        fields = list(decisions[0])
        with (output / "eligible_not_selected.csv").open("w", encoding="utf-8", newline="") as file:
            csv.DictWriter(file, fieldnames=fields).writeheader()
    write_csv(output / "group_summary.csv", [{
        "group": group, "eligible_pool": count, "selected": count,
        "excluded": 0, "shortfall": 0,
    } for group, count in sorted(actual_groups.items())])
    write_json(output / "taxonomy.json", {
        "taxonomy": taxons, "metadata": {"source": "Original candidate roster",
        "notes": "Working display roster, not an accepted taxonomy; see taxon-details.json and classification-assertions.json."},
    })
    write_json(output / "hypothesis.json", {
        "hypothesisId": "phylo_working_314", "hypothesisName": "TimeTree working 314 (unreviewed)",
        "source": "Local TimeTree Tetrapods Newick; release and redistribution rights unverified",
        "sourceMetadata": {"sourceTreeSha256": hashes["tree"], "branchLengthUnits": "unverified",
                           "note": "Original root and all retained source paths; not a published data contract."},
        "rootNodeId": "ancestor_working_root", "terminalIdPrefix": "tax_working_",
        "internalIdPrefix": "ancestor_working_", "nodes": projected,
    })
    (output / "induced_tree.nwk").write_text(newick(nodes, keep), encoding="utf-8")
    write_json(output / "source-node-map.json", {"tree_sha256": hashes["tree"], "nodes": source_map})
    write_json(output / "taxonomy-phylogeny-mappings.json", {
        "status": "unreviewed_display_bindings",
        "note": "Kept separate from topology; no accepted concept-to-clade mappings are asserted.",
        "mappings": taxon_phylogeny,
    })
    write_json(output / "taxon-details.json", details)
    write_json(output / "classification-assertions.json", classifications)
    write_json(output / "silhouette-mapping.json", {"source": "existing local PhyloPic assets",
                                                     "mappings": mapping})
    write_json(output / "phylopic_inventory.json", {"species": inventory_items})
    if digest(INPUTS["tree"]) != hashes["tree"]:
        raise ValueError("Source tree changed during build")
    validation["source_tree_unchanged"] = True
    validation["eligible_by_group"] = dict(Counter(row["major_group"] for row in eligible))
    validation["selected_by_group"] = dict(Counter(row["major_group"] for row in selected))
    validation["locally_available_images"] = len(mapping)
    validation["discarded_source_tree_terminals"] = len(labels) - len(selected)
    validation["unselected_tree_terminals_remaining"] = sum(
        node["type"] == "terminal" for node in projected
    ) - len(selected)
    validation["terminal_multifurcations_retained"] = sum(
        node["type"] == "internal" and len(node["children"]) > 2 for node in projected
    )
    write_json(output / "validation.json", validation)
    previous_dir = Path("/Users/andre/.copilot/session-state/6d4090a5-0b19-4576-b6ab-0bfa27227271/files/working_200_v3")
    previous_ids, previous_groups = set(), Counter()
    if (previous_dir / "selection.csv").is_file():
        previous_rows = read_csv(previous_dir / "selection.csv")
        previous_ids = {row["candidate_id"] for row in previous_rows}
        previous_groups = Counter(row["major_group"] for row in previous_rows)
    current_ids = {row["candidate_id"] for row in selected}
    comparison = {
        "previous_package": str(previous_dir),
        "previous_membership_count": len(previous_ids),
        "previous_group_counts": dict(previous_groups),
        "current_membership_count": len(current_ids),
        "current_group_counts": dict(actual_groups),
        "added_candidate_ids": sorted(current_ids - previous_ids, key=int),
        "removed_candidate_ids": sorted(previous_ids - current_ids, key=int),
        "membership_delta": len(current_ids - previous_ids),
        "other_changes": "Membership only was changed to include all 314 preliminarily eligible candidates; "
                         "the package still uses the original source tree, same unreviewed identity separation, "
                         "and conservative local image preview policy. No ranking, quotas, or UI changes.",
    }
    write_json(output / "comparison_previous_200.json", comparison)
    write_json(output / "metadata.json", {
        "status": "local_working_dataset_not_for_redistribution",
        "identity_status": "unreviewed_source_record_matches_not_accepted_concept_mappings",
        "membership_criteria": ["exact TimeTree terminal-name match", "exact PhyloPic specificNode display-title match"],
        "selection_method": "Include every independently confirmed preliminary-eligible candidate; no ranking, quota, or size limit.",
        "previous_package": "/Users/andre/.copilot/session-state/6d4090a5-0b19-4576-b6ab-0bfa27227271/files/working_200_v3",
        "source_tree_release": "unverified", "source_tree_units": "unverified",
        "tree_rooting": "original structural root; biological rooting not independently verified",
        "taxonomy_sources": {
            "NCBI": "Taxdump candidate audit snapshot 2026-11-20 (archive SHA-256 retained in source assertions)",
            "Catalogue of Life base": "COL26.10, dataset 316595, issued 2026-10-14, CC BY",
            "Catalogue of Life Extended": "COL26.10 XR, dataset 316691, issued 2026-10-16, CC BY",
            "MDD": "MDD v2.5, 2026-07-28",
            "AviList": "AviList v2026 per candidate source audit",
            "Reptile Database": "2026-10-01 per candidate source audit where available",
            "ASW": "Version 6.2 snapshot audit 2026-11-20 where available",
        },
        "pruning_method": "Retain the root and every original ancestor of selected terminals; retain all "
                          "retained original parent-child edges and original branch lengths; do not suppress unary nodes.",
        "local_images": len(mapping), "image_note": "Only already-local image files with PhyloPic CC0 "
                       "license assertions are used for preview; "
                       "all API image assertions remain in taxon-details.json. License is not adjudicated.",
        "python": platform.python_version(), "biopython": Bio.__version__,
        "inputs": {key: {"path": str(path), "sha256": hashes[key]} for key, path in INPUTS.items()},
        "generator": {"path": str(Path(__file__)), "sha256": digest(Path(__file__))},
    })
    (output / "report.md").write_text(
        "# TimeTree working 314 dataset\n\n"
        "**Local working package; not for redistribution or publication pending source-rights "
        "verification and human review.**\n\n"
        "## Selection\n\n"
        f"Recalculated preliminary eligibility: {len(eligible)} candidates "
        f"({json.dumps(dict(Counter(row['major_group'] for row in eligible)), sort_keys=True)}). "
        f"Included exactly {len(selected)} eligible candidates "
        f"({json.dumps(dict(Counter(row['major_group'] for row in selected)), sort_keys=True)}). "
        "No eligible candidate was excluded. `eligible_not_selected.csv` has no rows because no "
        "concrete technical or data-quality exception was found. Membership is an inclusion of all "
        "source-record matches, not a human-adjudicated taxon list.\n\n"
        "No familiar-name, conflict, structural-path, family, or candidate-ID scoring was used. "
        "Candidates are included solely when the exact TimeTree terminal and exact PhyloPic "
        "specificNode display-title conditions both pass. GeneralNode-only and alternate-name "
        "associations do not establish eligibility.\n\n"
        f"A count and identity comparison with the previous 200-animal package is in "
        f"`comparison_previous_200.json`: {comparison['membership_delta']} candidates were added "
        f"and {len(comparison['removed_candidate_ids'])} candidates removed. No previous candidate "
        "was removed on this pass; the 114 previously excluded candidates are re-added if and only "
        "if they independently pass the exact-match criteria.\n\n"
        "## Tree derivation\n\n"
        f"The induced tree retains {validation['projected_nodes']} nodes and the original structural "
        f"root. All {validation['root_to_tip_paths_verified']} selected root-to-tip path lengths were "
        f"verified. It retains {validation['unary_nodes']} unary nodes and "
        f"{validation['retained_polytomies']} polytomies after pruning. Source paths and node addresses "
        "are in `source-node-map.json`; branch lengths remain as supplied and units are unverified. "
        "The original source file hash is pinned in `metadata.json` and was checked unchanged.\n\n"
        "## Identity and taxonomy\n\n"
        "Exact TimeTree labels and exact PhyloPic specificNode display titles are source-record "
        "matches only. They are not human-confirmed biological identity or accepted concept mappings. "
        "All API assertions, alternate names, generalNode records, licenses, attribution, source URLs, "
        "request IDs and response hashes remain in `taxon-details.json`. Provider classification "
        "assertions remain separate in `classification-assertions.json`. Display bindings are listed "
        "separately as unreviewed in `taxonomy-phylogeny-mappings.json` and do not alter topology.\n\n"
        f"Only {len(mapping)} already-local image files asserted as CC0 are configured for local "
        "preview; all other source image records remain in detail data. License assertions and creator "
        "identity have not been independently adjudicated. Public Domain Mark is not CC0.\n\n"
        "## UI and distribution limitation\n\n"
        "The current UI selector exposes only `mammals`, `animals`, `mammals-600`, and `tetrapods`, "
        "and resolves datasets from `data/<dataset-id>`. This package is held outside the repository "
        "because `.gitignore` identifies the original TimeTree downloads as license-restricted and "
        "redistribution rights for this derived tree are unverified. Thus its files match the existing "
        "taxonomy/hypothesis loader shapes, but the current UI cannot select this package without a "
        "UI/path change and source-rights review. No UI change was made.\n\n"
        "Validation details: `validation.json`. Input checksums and tool versions: `metadata.json`. "
        "Run `python3 -B -m pytest -q -p no:cacheprovider scripts/test_build_working_200.py` for "
        "focused pruning tests.\n",
        encoding="utf-8",
    )
    write_json(output / "checksums.json", {
        path.name: digest(path) for path in sorted(output.iterdir()) if path.is_file()
    })
    print(json.dumps(validation, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="New local output directory outside repository")
    main(parser.parse_args().output)

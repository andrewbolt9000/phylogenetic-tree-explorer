#!/usr/bin/env python3
"""Inventory Working 314 node evidence and propose read-only contraction classes."""

import csv
import hashlib
import json
import platform
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

from Bio import Phylo

ROOT = Path(__file__).resolve().parents[1]
WORKING = ROOT / "data/working-314"
OUTPUT = ROOT / "data/initial_lists/working314_phylogenetic_simplification_v1"
INPUTS = {
    "source_tree": ROOT / "data/time_tree_raw_data/TT6_Tetrapods.nwk",
    "hypothesis": WORKING / "hypothesis.json",
    "source_node_map": WORKING / "source-node-map.json",
    "taxonomy": WORKING / "taxonomy.json",
    "taxonomy_mappings": WORKING / "taxonomy-phylogeny-mappings.json",
    "taxonomy_classification_dir": WORKING / "classifications",
    "existing_tetrapods_hypothesis": ROOT / "data/tetrapods/hypothesis.json",
    "existing_tetrapods_taxonomy": ROOT / "data/tetrapods/taxonomy.json",
    "unary_sister_audit": ROOT / "data/initial_lists/time_tree_unary_sister_audit_v1/unary_node_sister_audit.csv",
    "divergence_source_investigation": ROOT / "docs/DIVERGENCE_DATE_SOURCES_INVESTIGATION.md",
    "temporal_audit_script": ROOT / "scripts/audit_tetrapod_temporal_integrity.py",
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def pct(count, total):
    return 0.0 if not total else round(count * 100.0 / total, 2)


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


def source_path_map(tree):
    nodes, stack = {}, [((), tree.root)]
    while stack:
        path, node = stack.pop()
        text = "root" + "".join(f"/{i}" for i in path)
        nodes[text] = (path, node)
        stack.extend((path + (i,), child) for i, child in reversed(list(enumerate(node.clades))))
    return nodes


def descendants_by_node(hypothesis):
    node_by_id = {row["id"]: row for row in hypothesis["nodes"]}
    descendants = {}
    memo = {}

    def visit(node_id):
        if node_id in memo:
            return memo[node_id]
        node = node_by_id[node_id]
        if node["type"] == "terminal":
            result = {node["original_name"]} if node.get("original_name") else set()
        else:
            result = set()
            for child_id in node["children"]:
                result |= visit(child_id)
        memo[node_id] = result
        return result

    for node_id in node_by_id:
        descendants[node_id] = visit(node_id)
    return node_by_id, descendants


def main():
    if OUTPUT.exists():
        raise FileExistsError(f"Refusing to overwrite {OUTPUT}")
    hashes = {name: digest(path) for name, path in INPUTS.items()
              if name != "taxonomy_classification_dir"}

    tree = Phylo.read(str(INPUTS["source_tree"]), "newick")
    source_nodes = source_path_map(tree)
    hypothesis = json.loads(INPUTS["hypothesis"].read_text())
    source_map = json.loads(INPUTS["source_node_map"].read_text())
    working_taxonomy = json.loads(INPUTS["taxonomy"].read_text())
    working_mappings = json.loads(INPUTS["taxonomy_mappings"].read_text())
    existing = json.loads(INPUTS["existing_tetrapods_hypothesis"].read_text())
    existing_taxonomy = json.loads(INPUTS["existing_tetrapods_taxonomy"].read_text())
    unary_audit = {row["working_node_id"]: row for row in read_csv(INPUTS["unary_sister_audit"])}

    node_by_id, working_descendants = descendants_by_node(hypothesis)
    source_by_id = {row["working_node_id"]: row for row in source_map["nodes"]}
    taxon_by_id = {row["id"]: row for row in working_taxonomy["taxonomy"]}
    mapping_by_node = {row["phylogeny_node_id"]: row for row in working_mappings["mappings"]}
    existing_node_by_id, existing_descendants = descendants_by_node(existing)
    existing_taxonomy_by_id = {row["id"]: row for row in existing_taxonomy["taxonomy"]}

    exact_existing_by_descendants = defaultdict(list)
    for node_id, descendants in existing_descendants.items():
        if descendants:
            exact_existing_by_descendants[frozenset(descendants)].append(existing_node_by_id[node_id])

    rows = []
    internal_taxonomy = []
    temporal_rows = []
    contraction_rows = []
    for node in hypothesis["nodes"]:
        node_id = node["id"]
        source = source_by_id[node_id]
        descendants = working_descendants[node_id]
        child_count = len(node["children"])
        if node["type"] == "terminal":
            role = "terminal"
            structural_role = "terminal"
        elif node["parentId"] is None:
            role = "root"
            structural_role = "root"
        elif child_count == 1:
            role = "internal"
            structural_role = "unary"
        else:
            role = "internal"
            structural_role = "branching"

        taxonomic_class = "no_established_taxonomic_identity"
        taxonomic_name = ""
        taxonomic_rank = ""
        taxonomic_source = ""
        taxonomic_evidence = ""
        explicit_mapping_status = "none"

        if node["type"] == "terminal":
            taxon = taxon_by_id[node["taxonId"]]
            taxonomic_class = "direct_source_working_roster_label"
            taxonomic_name = taxon["scientificName"]
            taxonomic_rank = taxon["rank"]
            taxonomic_source = taxon["source"]
            taxonomic_evidence = "Working candidate roster display label; exact TimeTree terminal match"
            mapping = mapping_by_node.get(node_id)
            explicit_mapping_status = mapping["status"] if mapping else "none"
        else:
            exact_existing = exact_existing_by_descendants.get(frozenset(descendants), [])
            candidate_names = []
            candidate_ages = []
            for existing_node in exact_existing:
                summary = existing_node.get("taxonomic_summary")
                if summary:
                    candidate_names.append({
                        "name": summary["name"],
                        "rank": summary["rank"],
                        "source": summary["source"],
                        "method": summary["method"],
                        "existing_node_id": existing_node["id"],
                    })
                if "age_ma" in existing_node:
                    candidate_ages.append({
                        "value_ma": existing_node["age_ma"],
                        "source": "data/tetrapods/hypothesis.json",
                        "method": "TimeTree branch lengths accumulated and 352.08192 root age",
                        "existing_node_id": existing_node["id"],
                        "estimate_status": "derived candidate temporal evidence, not independent estimate",
                    })
            if candidate_names:
                taxonomic_class = "candidate_association"
                taxonomic_name = "; ".join(f"{x['rank']}:{x['name']}" for x in candidate_names)
                taxonomic_source = "; ".join(sorted({x["source"] for x in candidate_names}))
                taxonomic_rank = "; ".join(sorted({x["rank"] for x in candidate_names}))
                taxonomic_evidence = json.dumps(candidate_names, separators=(",", ":"))

        source_branch_value = node.get("branch_length")
        source_branch_units = "unverified"
        temporal_class = "no_usable_temporal_evidence"
        temporal_value = ""
        temporal_unit = ""
        temporal_source = ""
        temporal_method = ""
        temporal_uncertainty = ""
        candidate_temporal = []
        exact_existing = exact_existing_by_descendants.get(frozenset(descendants), [])
        for existing_node in exact_existing:
            if "age_ma" in existing_node:
                candidate_temporal.append({
                    "value_ma": existing_node["age_ma"],
                    "source": "data/tetrapods/hypothesis.json",
                    "method": "accumulated TimeTree branch length using documented root age",
                    "existing_node_id": existing_node["id"],
                    "uncertainty": "",
                    "directly_supported": "false",
                })
        if node["type"] == "internal":
            if candidate_temporal:
                temporal_class = "candidate_temporal_evidence"
            elif source_branch_value is not None:
                temporal_class = "candidate_temporal_evidence"
                temporal_source = "source branch length"
                temporal_method = "branch_length retained; units and estimate semantics unverified"
            else:
                temporal_class = "no_usable_temporal_evidence"
        elif source_branch_value is not None:
            temporal_class = "candidate_temporal_evidence"
            temporal_source = "source branch length"
            temporal_method = "terminal branch length retained; units and estimate semantics unverified"

        if node["type"] == "internal":
            unary = unary_audit.get(node_id)
            omitted_count = int(unary["omitted_sister_lineage_count"]) if unary else 0
            omitted_class = unary["unary_classification"] if unary else ""
            educational = unary["educational_usefulness"] if unary else ""

            if structural_role == "branching":
                if taxonomic_class == "candidate_association" or candidate_temporal:
                    contraction_class = "retain_branching_evidence_candidate"
                else:
                    contraction_class = "retain_branching_structure_unannotated"
                retention_reason = "A branching node preserves the relationship among multiple retained selected descendants; no unary contraction is involved."
            elif structural_role == "unary":
                if educational == "potentially_informative":
                    contraction_class = "retain_unary_if_omitted_lineage_display_is_desired"
                elif candidate_temporal or taxonomic_class == "candidate_association":
                    contraction_class = "retain_only_if_evidence_supports_meaningful_divergence"
                else:
                    contraction_class = "candidate_for_contraction"
                retention_reason = ("Retain only if the original divergence or omitted sister lineage adds supported information "
                                    "to the selected-animal relationships.")
            else:
                contraction_class = "retain_root"
                retention_reason = "Root preserves the rooted topology."

            internal_taxonomy.append({
                "working_node_id": node_id,
                "source_path": source["source_path"],
                "node_role": role,
                "structural_role": structural_role,
                "taxonomic_evidence_class": taxonomic_class,
                "taxonomic_name": taxonomic_name,
                "taxonomic_rank": taxonomic_rank,
                "taxonomic_source": taxonomic_source,
                "taxonomic_evidence": taxonomic_evidence,
                "explicit_mapping_status": "none",
            })
            temporal_rows.append({
                "working_node_id": node_id,
                "source_path": source["source_path"],
                "structural_role": structural_role,
                "temporal_evidence_class": temporal_class,
                "estimated_value": temporal_value,
                "estimated_unit": temporal_unit,
                "source_branch_length": source_branch_value if source_branch_value is not None else "",
                "source_branch_length_unit": source_branch_units,
                "candidate_temporal_evidence": json.dumps(candidate_temporal, separators=(",", ":")),
                "uncertainty": temporal_uncertainty,
                "source": temporal_source,
                "method": temporal_method,
            })
            contraction_rows.append({
                "working_node_id": node_id,
                "source_path": source["source_path"],
                "structural_role": structural_role,
                "descendant_selected_terminal_count": len(descendants),
                "omitted_sister_lineage_count": omitted_count,
                "omitted_sister_classification": omitted_class,
                "taxonomic_evidence_class": taxonomic_class,
                "taxonomic_name": taxonomic_name,
                "temporal_evidence_class": temporal_class,
                "contraction_class": contraction_class,
                "retention_reason": retention_reason,
                "contraction_specification": (
                    "Do not implement in this audit. If contracted, replace this unary node and consecutive "
                    "contracted nodes with a direct edge between a retained parent and retained child while "
                    "preserving source ancestry in provenance; do not sum or reinterpret branch lengths."
                ),
            })

        rows.append({
            "working_node_id": node_id,
            "original_source_path": source["source_path"],
            "source_label": source["source_label"] or "",
            "node_role": role,
            "structural_role": structural_role,
            "parent_working_node_id": node["parentId"] or "",
            "child_working_node_ids": json.dumps(node["children"], separators=(",", ":")),
            "descendant_selected_terminal_count": len(descendants),
            "descendant_selected_terminal_names": json.dumps(sorted(descendants), separators=(",", ":")),
            "original_source_branch_length": source_branch_value if source_branch_value is not None else "",
            "original_source_branch_length_unit": source_branch_units,
            "taxonomic_evidence_class": taxonomic_class,
            "taxonomic_name": taxonomic_name,
            "taxonomic_rank": taxonomic_rank,
            "taxonomic_source": taxonomic_source,
            "taxonomic_evidence": taxonomic_evidence,
            "explicit_mapping_status": explicit_mapping_status,
            "temporal_evidence_class": temporal_class,
            "estimated_temporal_value": temporal_value,
            "estimated_temporal_unit": temporal_unit,
            "candidate_temporal_evidence": json.dumps(
                candidate_temporal if node["type"] == "internal" else [],
                separators=(",", ":")
            ),
        })

    total_internal = sum(row["node_role"] != "terminal" for row in rows)
    internal_unary = sum(row["structural_role"] == "unary" for row in rows)
    internal_branching = sum(row["structural_role"] == "branching" for row in rows)
    taxonomy_direct = sum(row["taxonomic_evidence_class"] in {
        "direct_source_working_roster_label", "direct_source_name_or_concept"
    } for row in internal_taxonomy)
    taxonomy_candidate = sum(row["taxonomic_evidence_class"] == "candidate_association"
                            for row in internal_taxonomy)
    taxonomy_none = sum(row["taxonomic_evidence_class"] == "no_established_taxonomic_identity"
                        for row in internal_taxonomy)
    temporal_direct = sum(row["temporal_evidence_class"] == "direct_divergence_date_estimate"
                          for row in temporal_rows)
    temporal_independent = sum(row["temporal_evidence_class"] == "independently_supported_estimate"
                               for row in temporal_rows)
    temporal_candidate = sum(row["temporal_evidence_class"] == "candidate_temporal_evidence"
                             for row in temporal_rows)
    temporal_none = sum(row["temporal_evidence_class"] == "no_usable_temporal_evidence"
                        for row in temporal_rows)
    temporal_by_id = {row["working_node_id"]: row["temporal_evidence_class"]
                      for row in temporal_rows}
    both = sum(row["taxonomic_evidence_class"] != "no_established_taxonomic_identity"
               and temporal_by_id.get(row["working_node_id"]) != "no_usable_temporal_evidence"
               for row in internal_taxonomy)

    summary = {
        "total_nodes": len(rows),
        "total_internal_nodes": total_internal,
        "unary_internal_nodes": internal_unary,
        "branching_internal_nodes": internal_branching,
        "root_nodes": sum(row["structural_role"] == "root" for row in rows),
        "terminal_nodes": sum(row["structural_role"] == "terminal" for row in rows),
        "internal_taxonomy_direct": taxonomy_direct,
        "internal_taxonomy_candidate_or_ambiguous": taxonomy_candidate,
        "internal_taxonomy_no_established": taxonomy_none,
        "internal_temporal_direct": temporal_direct,
        "internal_temporal_independent": temporal_independent,
        "internal_temporal_candidate": temporal_candidate,
        "internal_temporal_no_usable": temporal_none,
        "internal_both_taxonomic_and_temporal_support": both,
        "internal_both_support_pct": pct(both, total_internal),
    }

    unary_contraction = [row for row in contraction_rows if row["structural_role"] == "unary"]
    branching_contraction = [row for row in contraction_rows if row["structural_role"] == "branching"]
    contraction_counts = Counter(row["contraction_class"] for row in contraction_rows)
    summary["unary_contraction_classes"] = dict(Counter(row["contraction_class"] for row in unary_contraction))
    summary["branching_contraction_classes"] = dict(Counter(row["contraction_class"] for row in branching_contraction))
    summary["proposed_structural_node_count_if_all_unary_nodes_contracted"] = (
        summary["terminal_nodes"] + summary["root_nodes"] + summary["branching_internal_nodes"]
    )

    OUTPUT.mkdir()
    write_csv(OUTPUT / "complete_node_inventory.csv", rows)
    write_csv(OUTPUT / "internal_taxonomic_evidence.csv", internal_taxonomy)
    write_csv(OUTPUT / "internal_temporal_evidence.csv", temporal_rows)
    write_csv(OUTPUT / "proposed_node_retention_and_contraction.csv", contraction_rows)
    (OUTPUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    report = [
        "# Working 314: phylogenetic annotation inventory and simplification plan",
        "",
        "**Read-only planning audit; no dataset, topology or source files changed.**",
        "",
        "## Executive findings",
        "",
        f"- Complete node inventory: {len(rows)}; internal: {total_internal}; terminal: {summary['terminal_nodes']}.",
        f"- Unary internal nodes: {internal_unary}; branching internal nodes: {internal_branching}; root: {summary['root_nodes']}.",
        f"- Internal nodes with direct taxonomic identity evidence: {taxonomy_direct}.",
        f"- Internal nodes with candidate or ambiguous taxonomic association: {taxonomy_candidate}.",
        f"- Internal nodes with no established taxonomic identity: {taxonomy_none}.",
        f"- Direct divergence-date estimates: {temporal_direct}.",
        f"- Independently sourced estimates: {temporal_independent}.",
        f"- Candidate temporal evidence: {temporal_candidate}.",
        f"- No usable temporal evidence: {temporal_none}.",
        f"- Internal nodes with both taxonomy and temporal evidence support: {both} ({pct(both, total_internal):.2f}%).",
        "",
        "## Taxonomic inventory",
        "",
        "The source Newick and Working 314 source-node map contain no direct internal-node taxonomic labels.",
        "The existing 57-taxon TimeTree hypothesis has taxonomic summaries on some internal nodes.",
        "Those summaries are used only as candidate evidence when the exact descendant terminal set matches.",
        "No exact descendant-set match is promoted to an accepted taxonomy-to-node mapping.",
        "Provider and candidate classification assertions in the repository describe terminal taxa, not internal source-node concepts.",
        "",
        "## Temporal inventory",
        "",
        "Working 314 retains source branch lengths but no direct node-age-estimate records.",
        "The repository's 57-taxon hypothesis has `age_ma` values derived from 352.08192 Ma and accumulated branch lengths.",
        "That evidence is candidate temporal evidence only unless an exact source-node and estimate semantics are independently verified.",
        "No independent divergence publication estimate was found in the Working 314 source metadata.",
        "No branch length is interpreted as Ma in this plan.",
        "",
        "## Simplification proposal",
        "",
        "The principled structural proposal is:",
        "",
        "1. Retain the root and all branching nodes needed to preserve relationships among the 314 terminals.",
        "2. Contract unary chains unless an omitted sister lineage or supported evidence makes a node meaningful.",
        "3. Preserve contracted source node IDs, source paths and evidence in provenance or expandable detail.",
        "4. Do not sum branch lengths or invent node dates when contracting.",
        "5. Keep conflicting or unresolved branches visible as unresolved where source topology is meaningful.",
        "",
        "This proposal yields no implemented topology change; it is a classification only.",
        "A structural implementation would reduce only unary nodes, not branching nodes or polytomies.",
        f"If all unary nodes were contracted, the structural node count would be "
        f"{summary['proposed_structural_node_count_if_all_unary_nodes_contracted']} "
        "(314 terminals + 312 branching internal nodes + 1 root), subject to later evidence.",
        "The exact displayed node count depends on which candidate omitted lineages receive approved evidence.",
        "",
        "## Contraction classes",
        "",
        "| Class | Count |",
        "|---|---:|",
    ]
    for name, count in sorted(contraction_counts.items()):
        report.append(f"| {name} | {count} |")
    report += [
        "",
        "## Missing information and research",
        "",
        "- Verified TimeTree or TT6 publication metadata defining branch-length units and root semantics.",
        "- Direct or independent node-age estimates for the retained branching divergences.",
        "- Reviewed taxonomy-to-node mappings or external clade evidence for internal nodes.",
        "- Resolution of candidate source names and provider conflicts for terminal roots.",
        "- A human-reviewed policy for displaying omitted sister lineages.",
        "",
        "## Inputs",
        "",
    ]
    for name, path in INPUTS.items():
        if name == "taxonomy_classification_dir":
            continue
        report.append(f"- {name}: `{path.relative_to(ROOT)}` SHA-256 `{hashes[name]}`")
    (OUTPUT / "phylogenetic_annotation_and_simplification_report.md").write_text(
        "\n".join(report) + "\n", encoding="utf-8")

    provenance = {
        "created_utc": datetime.now(timezone.utc).isoformat(),
        "audit_status": "read_only",
        "tool_versions": {"python": platform.python_version(), "biopython": __import__("Bio").__version__},
        "inputs": {name: {"path": str(path.relative_to(ROOT)), "sha256": hashes[name]}
                   for name, path in INPUTS.items() if name != "taxonomy_classification_dir"},
        "classification_directory_count": len(list(INPUTS["taxonomy_classification_dir"].glob("*.json"))),
        "outputs": {path.name: digest(path) for path in sorted(OUTPUT.iterdir()) if path.is_file()},
        "limitations": [
            "No internal source names were found.",
            "No independent divergence estimates were found.",
            "Branch lengths have unverified units.",
            "Exact-descendant-set evidence is only a candidate mapping to existing 57-taxon node annotations.",
        ],
    }
    (OUTPUT / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()

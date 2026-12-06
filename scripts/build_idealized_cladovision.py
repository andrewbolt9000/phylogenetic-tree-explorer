#!/usr/bin/env python3
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "idealized-cladovision"
OUT.mkdir(parents=True, exist_ok=True)

HYPOTHESIS_ID = "phylo_idealized_cladovision_v1"

terminals = [
    ("tax_ideal_platypus", "Ornithorhynchus anatinus", "Platypus", "Monotremata", "Ornithorhynchidae", "Ornithorhynchus"),
    ("tax_ideal_echidna", "Tachyglossus aculeatus", "Echidna", "Monotremata", "Tachyglossidae", "Tachyglossus"),
    ("tax_ideal_koala", "Phascolarctos cinereus", "Koala", "Diprotodontia", "Phascolarctidae", "Phascolarctos"),
    ("tax_ideal_wombat", "Vombatus ursinus", "Wombat", "Diprotodontia", "Vombatidae", "Vombatus"),
    ("tax_ideal_kangaroo", "Macropus giganteus", "Eastern Grey Kangaroo", "Diprotodontia", "Macropodidae", "Macropus"),
    ("tax_ideal_human", "Homo sapiens", "Human", "Primates", "Hominidae", "Homo"),
    ("tax_ideal_chimpanzee", "Pan troglodytes", "Chimpanzee", "Primates", "Hominidae", "Pan"),
    ("tax_ideal_gorilla", "Gorilla gorilla", "Gorilla", "Primates", "Hominidae", "Gorilla"),
    ("tax_ideal_mouse", "Mus musculus", "House Mouse", "Rodentia", "Muridae", "Mus"),
    ("tax_ideal_rat", "Rattus norvegicus", "Brown Rat", "Rodentia", "Muridae", "Rattus"),
    ("tax_ideal_bat", "Myotis lucifugus", "Little Brown Bat", "Chiroptera", "Vespertilionidae", "Myotis"),
    ("tax_ideal_orca", "Orcinus orca", "Orca", "Cetacea", "Orcinidae", "Orcinus"),
    ("tax_ideal_eagle", "Aquila chrysaetos", "Golden Eagle", "Accipitriformes", "Accipitridae", "Aquila"),
    ("tax_ideal_owl", "Bubo bubo", "Eurasian Eagle-Owl", "Strigiformes", "Strigidae", "Bubo"),
    ("tax_ideal_penguin", "Aptenodytes forsteri", "Emperor Penguin", "Sphenisciformes", "Spheniscidae", "Aptenodytes"),
    ("tax_ideal_duck", "Anas platyrhynchos", "Mallard", "Anseriformes", "Anatidae", "Anas"),
    ("tax_ideal_chicken", "Gallus gallus", "Red Junglefowl", "Galliformes", "Phasianidae", "Gallus"),
    ("tax_ideal_sparrow", "Passer domesticus", "House Sparrow", "Passeriformes", "Passeridae", "Passer"),
    ("tax_ideal_sea_turtle", "Chelonia mydas", "Green Sea Turtle", "Testudines", "Cheloniidae", "Chelonia"),
    ("tax_ideal_crocodile", "Crocodylus porosus", "Saltwater Crocodile", "Crocodylia", "Crocodylidae", "Crocodylus"),
    ("tax_ideal_iguana", "Iguana iguana", "Green Iguana", "Squamata", "Iguanidae", "Iguana"),
    ("tax_ideal_snake", "Pantherophis guttatus", "Corn Snake", "Squamata", "Colubridae", "Pantherophis"),
    ("tax_ideal_gecko", "Gekko gecko", "Tokay Gecko", "Squamata", "Gekkonidae", "Gekko"),
    ("tax_ideal_frog", "Xenopus laevis", "African Clawed Frog", "Anura", "Pipidae", "Xenopus"),
    ("tax_ideal_salamander", "Ambystoma mexicanum", "Axolotl", "Urodela", "Ambystomatidae", "Ambystoma"),
    ("tax_ideal_newt", "Triturus cristatus", "Great Crested Newt", "Urodela", "Salamandridae", "Triturus"),
    ("tax_ideal_toad", "Bufo bufo", "Common Toad", "Anura", "Bufonidae", "Bufo"),
]

taxonomy = []
def add_taxon(taxon_id, name, rank, parent, major_group=None, common=None):
    record = {
        "id": taxon_id,
        "scientificName": name,
        "rank": rank,
        "parent": parent,
        "source": "CladoVision idealized fixture",
        "sourceId": f"cv-fixture:{taxon_id}",
        "extinct": False,
        "notes": "Fictional taxonomy fixture. Never use as a real taxonomic claim.",
    }
    if common:
        record["commonName"] = common
    taxonomy.append(record)

add_taxon("tax_ideal_root", "Tetrapoda", "superclass", None)
add_taxon("tax_ideal_mammalia", "Mammalia", "class", "tax_ideal_root")
add_taxon("tax_ideal_monotremata", "Monotremata", "order", "tax_ideal_mammalia")
add_taxon("tax_ideal_theria", "Theria", "subclass", "tax_ideal_mammalia")
add_taxon("tax_ideal_marsupialia", "Marsupialia", "infraclass", "tax_ideal_theria")
add_taxon("tax_ideal_placentalia", "Placentalia", "infraclass", "tax_ideal_theria")
add_taxon("tax_ideal_primates", "Primates", "order", "tax_ideal_placentalia")
add_taxon("tax_ideal_rodentia", "Rodentia", "order", "tax_ideal_placentalia")
add_taxon("tax_ideal_chiroptera", "Chiroptera", "order", "tax_ideal_placentalia")
add_taxon("tax_ideal_cetacea", "Cetacea", "order", "tax_ideal_placentalia")
add_taxon("tax_ideal_hominidae", "Hominidae", "family", "tax_ideal_primates")
add_taxon("tax_ideal_muridae", "Muridae", "family", "tax_ideal_rodentia")
add_taxon("tax_ideal_vespertilionidae", "Vespertilionidae", "family", "tax_ideal_chiroptera")
add_taxon("tax_ideal_orcinidae", "Orcinidae", "family", "tax_ideal_cetacea")
add_taxon("tax_ideal_sauropsida", "Sauropsida", "class", "tax_ideal_root")
add_taxon("tax_ideal_aves", "Aves", "class", "tax_ideal_sauropsida")
add_taxon("tax_ideal_reptilia", "Reptilia", "class", "tax_ideal_sauropsida")
add_taxon("tax_ideal_amphibia", "Amphibia", "class", "tax_ideal_root")
add_taxon("tax_ideal_anura", "Anura", "order", "tax_ideal_amphibia")
add_taxon("tax_ideal_urodela", "Urodela", "order", "tax_ideal_amphibia")

genus_parent = {
    "Ornithorhynchus": ("tax_ideal_mono_ornithorhynchidae", "Ornithorhynchidae", "tax_ideal_monotremata"),
    "Tachyglossus": ("tax_ideal_mono_tachyglossidae", "Tachyglossidae", "tax_ideal_monotremata"),
}
special_parents = {}

for taxon_id, scientific, common, order_name, family_name, genus_name in terminals:
    if order_name in ("Monotremata",):
        order_id = "tax_ideal_monotremata"
        family_id = f"tax_ideal_family_{family_name.lower()}"
        add_taxon(family_id, family_name, "family", order_id)
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    elif order_name in ("Diprotodontia",):
        family_id = f"tax_ideal_family_{family_name.lower()}"
        add_taxon(family_id, family_name, "family", "tax_ideal_marsupialia")
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    elif order_name in ("Primates",):
        family_id = "tax_ideal_hominidae"
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    elif order_name in ("Rodentia",):
        family_id = "tax_ideal_muridae"
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    elif order_name in ("Chiroptera",):
        family_id = "tax_ideal_vespertilionidae"
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    elif order_name in ("Cetacea",):
        family_id = "tax_ideal_orcinidae"
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    elif order_name in ("Accipitriformes","Strigiformes","Sphenisciformes","Anseriformes","Galliformes","Passeriformes"):
        order_id = f"tax_ideal_order_{order_name.lower()}"
        add_taxon(order_id, order_name, "order", "tax_ideal_aves")
        family_id = f"tax_ideal_family_{family_name.lower()}"
        add_taxon(family_id, family_name, "family", order_id)
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    elif order_name in ("Testudines","Crocodylia","Squamata"):
        order_id = f"tax_ideal_order_{order_name.lower()}"
        add_taxon(order_id, order_name, "order", "tax_ideal_reptilia")
        family_id = f"tax_ideal_family_{family_name.lower()}"
        add_taxon(family_id, family_name, "family", order_id)
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)
    else:
        order_id = "tax_ideal_anura" if order_name == "Anura" else "tax_ideal_urodela"
        family_id = f"tax_ideal_family_{family_name.lower()}"
        add_taxon(family_id, family_name, "family", order_id)
        genus_id = f"tax_ideal_genus_{genus_name.lower()}"
        add_taxon(genus_id, genus_name, "genus", family_id)

    # Parent is the genus just created.
    genus_id = f"tax_ideal_genus_{genus_name.lower()}"
    taxonomy.append({
        "id": taxon_id,
        "scientificName": scientific,
        "commonName": common,
        "rank": "species",
        "parent": genus_id,
        "source": "CladoVision idealized fixture",
        "sourceId": f"cv-fixture:{taxon_id}",
        "extinct": False,
        "notes": "Fictional terminal identity for UI and regression testing.",
    })

nodes = []
def node(node_id, node_type, parent, children, age, role, taxon_id=None, original_name=None):
    record = {
        "id": node_id,
        "type": node_type,
        "parentId": parent,
        "children": children,
        "age_ma": age,
        "_role": role,
    }
    if taxon_id:
        record["taxonId"] = taxon_id
    if original_name:
        record["original_name"] = original_name
    nodes.append(record)

terminal_ids = [item[0] for item in terminals]
node("ancestor_ideal_root", "internal", None, ["ancestor_ideal_mammalia","ancestor_ideal_sauropsida","ancestor_ideal_amphibia"], 320.0, "explicit accepted tetrapod root association", original_name="Ideal Tetrapoda")
node("ancestor_ideal_mammalia", "internal", "ancestor_ideal_root", ["ancestor_ideal_monotreme_unary1","ancestor_ideal_theria_unary"], 180.0, "accepted Mammalia association")
node("ancestor_ideal_monotreme_unary1", "internal", "ancestor_ideal_mammalia", ["ancestor_ideal_monotreme_unary2"], 160.0, "meaningful Monotremata stem unary association")
node("ancestor_ideal_monotreme_unary2", "internal", "ancestor_ideal_monotreme_unary1", ["ancestor_ideal_monotreme_mrca"], 160.0, "temporal-only unary segment; no distinct taxonomic concept", original_name="Ideal monotreme zero-length unary")
node("ancestor_ideal_monotreme_mrca", "internal", "ancestor_ideal_monotreme_unary2", ["tax_ideal_platypus","tax_ideal_echidna"], 145.0, "accepted Monotremata branching-node association")
node("ancestor_ideal_theria_unary", "internal", "ancestor_ideal_mammalia", ["ancestor_ideal_theria"], 170.0, "meaningful Theria unary association")
node("ancestor_ideal_theria", "internal", "ancestor_ideal_theria_unary", ["ancestor_ideal_marsupialia","ancestor_ideal_placentalia"], 150.0, "accepted Theria branching-node association")
node("ancestor_ideal_marsupialia", "internal", "ancestor_ideal_theria", ["tax_ideal_koala","tax_ideal_wombat","tax_ideal_kangaroo"], 120.0, "accepted Marsupialia polytomy association")
node("ancestor_ideal_placentalia", "internal", "ancestor_ideal_theria", ["ancestor_ideal_rodentia","ancestor_ideal_primates","ancestor_ideal_bat","ancestor_ideal_cetacea"], 140.0, "accepted Placentalia polytomy association")
node("ancestor_ideal_rodentia", "internal", "ancestor_ideal_placentalia", ["tax_ideal_mouse","tax_ideal_rat"], 90.0, "accepted Rodentia association")
node("ancestor_ideal_primates", "internal", "ancestor_ideal_placentalia", ["tax_ideal_human","tax_ideal_chimpanzee","tax_ideal_gorilla"], 70.0, "accepted Primates polytomy association")
node("ancestor_ideal_bat", "internal", "ancestor_ideal_placentalia", ["tax_ideal_bat"], 65.0, "accepted Chiroptera unary/terminal association")
node("ancestor_ideal_cetacea", "internal", "ancestor_ideal_placentalia", ["tax_ideal_orca"], 60.0, "accepted Cetacea unary/terminal association")

node("ancestor_ideal_sauropsida", "internal", "ancestor_ideal_root", ["ancestor_ideal_aves","ancestor_ideal_reptilia"], 250.0, "accepted Sauropsida association")
node("ancestor_ideal_aves", "internal", "ancestor_ideal_sauropsida", ["tax_ideal_eagle","tax_ideal_owl","tax_ideal_penguin","tax_ideal_duck","tax_ideal_chicken","tax_ideal_sparrow"], 220.0, "accepted Aves polytomy association")
node("ancestor_ideal_reptilia", "internal", "ancestor_ideal_sauropsida", ["tax_ideal_sea_turtle","tax_ideal_crocodile","tax_ideal_iguana","tax_ideal_snake","tax_ideal_gecko"], 210.0, "accepted Reptilia polytomy association")
node("ancestor_ideal_amphibia", "internal", "ancestor_ideal_root", ["ancestor_ideal_amphibia_unary","ancestor_ideal_amphibia_unary_temp"], 300.0, "accepted Amphibia association")
node("ancestor_ideal_amphibia_unary", "internal", "ancestor_ideal_amphibia", ["ancestor_ideal_amphibia_mrca"], 295.0, "meaningful Anura/Urodela split unary association")
node("ancestor_ideal_amphibia_unary_temp", "internal", "ancestor_ideal_amphibia", ["ancestor_ideal_amphibia_mrca"], 295.0, "temporal-only secondary unary segment")
node("ancestor_ideal_amphibia_mrca", "internal", "ancestor_ideal_amphibia_unary", ["tax_ideal_frog","tax_ideal_salamander","tax_ideal_newt","tax_ideal_toad"], 280.0, "accepted Amphibia branching-node association")

for taxon_id, scientific, common, order_name, family_name, genus_name in terminals:
    node(taxon_id, "terminal", None, [], 0.0, "complete terminal taxonomic identity", taxon_id=taxon_id)

# Assign terminal parents after explicit topology construction.
parent_by_terminal = {
    "tax_ideal_platypus":"ancestor_ideal_monotreme_mrca","tax_ideal_echidna":"ancestor_ideal_monotreme_mrca",
    "tax_ideal_koala":"ancestor_ideal_marsupialia","tax_ideal_wombat":"ancestor_ideal_marsupialia","tax_ideal_kangaroo":"ancestor_ideal_marsupialia",
    "tax_ideal_human":"ancestor_ideal_primates","tax_ideal_chimpanzee":"ancestor_ideal_primates","tax_ideal_gorilla":"ancestor_ideal_primates",
    "tax_ideal_mouse":"ancestor_ideal_rodentia","tax_ideal_rat":"ancestor_ideal_rodentia",
    "tax_ideal_bat":"ancestor_ideal_bat","tax_ideal_orca":"ancestor_ideal_cetacea",
    "tax_ideal_eagle":"ancestor_ideal_aves","tax_ideal_owl":"ancestor_ideal_aves","tax_ideal_penguin":"ancestor_ideal_aves","tax_ideal_duck":"ancestor_ideal_aves","tax_ideal_chicken":"ancestor_ideal_aves","tax_ideal_sparrow":"ancestor_ideal_aves",
    "tax_ideal_sea_turtle":"ancestor_ideal_reptilia","tax_ideal_crocodile":"ancestor_ideal_reptilia","tax_ideal_iguana":"ancestor_ideal_reptilia","tax_ideal_snake":"ancestor_ideal_reptilia","tax_ideal_gecko":"ancestor_ideal_reptilia",
    "tax_ideal_frog":"ancestor_ideal_amphibia_mrca","tax_ideal_salamander":"ancestor_ideal_amphibia_mrca","tax_ideal_newt":"ancestor_ideal_amphibia_mrca","tax_ideal_toad":"ancestor_ideal_amphibia_mrca",
}
for record in nodes:
    if record["type"] == "terminal":
        record["parentId"] = parent_by_terminal[record["id"]]

hypothesis = {
    "hypothesisId": HYPOTHESIS_ID,
    "hypothesisName": "Idealized CladoVision Tetrapod Demonstration",
    "source": "CLADOVISION-IDEALIZED-FIXTURE",
    "sourceMetadata": {
        "type": "FICTIONAL IDEALIZED DATA",
        "title": "CladoVision Complete Idealized Dataset",
        "year": 2026,
        "license": "Repository test fixture; fictional and not a scientific source",
        "notes": "No real evolutionary claim should be inferred. Use only for application development and regression testing.",
        "nodeTaxonomicRoles": {record["id"]: record.pop("_role") for record in nodes if "_role" in record}
    },
    "rootNodeId": "ancestor_ideal_root",
    "terminalIdPrefix": "tax_",
    "internalIdPrefix": "ancestor_ideal_",
    "nodes": nodes
}

# Fix the amphibian topology: two sibling unary branches currently share an MRCA,
# which is a difficult unary shape but remains scientifically fictional.
for record in nodes:
    if record["id"] == "ancestor_ideal_amphibia_mrca":
        record["parentId"] = "ancestor_ideal_amphibia_unary"

# Remove one invalid extra parent reference from the original construction.
for record in nodes:
    if record["id"] == "ancestor_ideal_amphibia":
        record["children"] = ["ancestor_ideal_amphibia_unary"]
    if record["id"] == "ancestor_ideal_amphibia_unary":
        record["children"] = ["ancestor_ideal_amphibia_mrca"]

taxonomy_data = {
    "taxonomy": list({record["id"]: record for record in taxonomy}.values()),
    "metadata": {
        "source": "CladoVision idealized fixture",
        "sourceUrl": "https://example.invalid/cladovision/idealized",
        "license": "Repository fixture only",
        "accessDate": "2026-12-01",
        "version": "1.0",
        "notes": "Entirely fictional. Every scientific name is a conventional label used only to exercise the UI."
    }
}

divergence = {}
for record in nodes:
    if record["type"] != "internal":
        continue
    age = record["age_ma"]
    uncertainty = 2.0 if age > 0 else 0.0
    divergence[record["id"]] = [
        {
            "sourceId": f"idealized:{record['id']}:adjusted_age",
            "centralEstimate": age,
            "statisticType": "median",
            "uncertaintyLower": max(0.0, age - uncertainty),
            "uncertaintyUpper": age + uncertainty,
            "uncertaintyType": "fictional 95% interval",
            "unit": "Ma",
            "methodology": "Fictional idealized absolute-age fixture",
            "calibrationNotes": "No real calibration; values are deliberately defined for testing.",
            "source": "CladoVision Idealized Dataset v1",
            "sourceTitle": "Complete Idealized CladoVision Dataset",
            "sourceYear": 2026,
            "notes": "Fictional absolute age, not a geological observation.",
            "preferred": True,
            "preferredRationale": "Idealized baseline preference for UI demonstration.",
            "interpretation": "synthesized_node_divergence_age",
            "originalUnits": "Ma",
            "correspondence": {
                "grade": "exact_sampled_node",
                "basis": "Idealized fixture directly binds this node to its age.",
                "limitations": "Fictional; never interpreted as real scientific evidence."
            }
        },
        {
            "sourceId": f"idealized:{record['id']}:independent_synthesis",
            "centralEstimate": age,
            "statisticType": "mean",
            "uncertaintyLower": max(0.0, age - uncertainty - 1.0),
            "uncertaintyUpper": age + uncertainty + 1.0,
            "uncertaintyType": "fictional 95% interval",
            "unit": "Ma",
            "methodology": "Independent fictional synthesis interpretation",
            "calibrationNotes": "Alternative record for interpretation-selection testing.",
            "source": "CladoVision Idealized Alternative v1",
            "sourceTitle": "Complete Idealized CladoVision Alternative Interpretation",
            "sourceYear": 2026,
            "notes": "Preserved alternative, never averaged.",
            "interpretation": "published_study_estimate_via_timetree_pair_matching",
            "originalUnits": "Ma",
            "correspondence": {
                "grade": "exact_sampled_node",
                "basis": "Idealized fixture directly binds this node to its alternative age.",
                "limitations": "Fictional; never interpreted as real scientific evidence."
            }
        }
    ]

divergence_data = {
    "divergenceEstimates": {HYPOTHESIS_ID: divergence},
    "metadata": {
        "source": "CladoVision Idealized Dataset",
        "version": "1.0",
        "units": "Ma",
        "reference": "Time before present; terminals are 0 Ma.",
        "notes": "Fictional complete temporal baseline.",
        "sources": [
            {
                "sourceId": f"idealized:{record['id']}:{kind}",
                "title": "Complete Idealized CladoVision Temporal Fixture",
                "license": "Repository test fixture",
                "redistributionAllowed": True,
                "fictional": True,
            }
            for record in nodes if record["type"] == "internal"
            for kind in ("adjusted_age", "independent_synthesis")
        ]
    }
}

terminal_paths = {
    "col_base": "COL-IDEAL-2026",
    "provider_alt": "ALT-IDEAL-2026"
}

def rank_path(order_name, family_name, genus_name, scientific, major):
    base = [
        {"rank":"kingdom","name":"Animalia"},
        {"rank":"phylum","name":"Chordata"},
    ]
    if major == "Mammal":
        base += [{"rank":"class","name":"Mammalia"}]
        if order_name == "Cetacea":
            base += [{"rank":"order","name":"Cetacea"},{"rank":"family","name":family_name},{"rank":"genus","name":genus_name},{"rank":"species","name":scientific}]
        else:
            base += [{"rank":"order","name":order_name},{"rank":"family","name":family_name},{"rank":"genus","name":genus_name},{"rank":"species","name":scientific}]
    elif major == "Bird":
        base += [{"rank":"class","name":"Aves"},{"rank":"order","name":order_name},{"rank":"family","name":family_name},{"rank":"genus","name":genus_name},{"rank":"species","name":scientific}]
    elif major == "Reptile":
        base += [{"rank":"class","name":"Reptilia"},{"rank":"order","name":order_name},{"rank":"family","name":family_name},{"rank":"genus","name":genus_name},{"rank":"species","name":scientific}]
    else:
        base += [{"rank":"class","name":"Amphibia"},{"rank":"order","name":order_name},{"rank":"family","name":family_name},{"rank":"genus","name":genus_name},{"rank":"species","name":scientific}]
    return base

terminals_output = {}
for taxon_id, scientific, common, order_name, family_name, genus_name in terminals:
    major = "Mammal" if order_name in ("Monotremata","Diprotodontia","Primates","Rodentia","Chiroptera","Cetacea") else ("Bird" if taxon_id in [x[0] for x in terminals if x[3] in ("Accipitriformes","Strigiformes","Sphenisciformes","Anseriformes","Galliformes","Passeriformes")] else ("Reptile" if taxon_id in [x[0] for x in terminals if x[3] in ("Testudines","Crocodylia","Squamata")] else "Amphibian"))
    primary = rank_path(order_name, family_name, genus_name, scientific, major)
    alt = [dict(item) for item in primary]
    if taxon_id == "tax_ideal_orca":
        alt_order = next((item for item in alt if item["rank"] == "order"), None)
        if alt_order:
            alt_order["name"] = "Artiodactyla"
    terminals_output[taxon_id] = {
        "taxon_id": taxon_id,
        "candidate_id": taxon_id,
        "scientific_name": scientific,
        "common_name": common,
        "major_group": major,
        "sources": {
            "col_base": {"provider":"col_base","release":terminal_paths["col_base"],"state":"complete","path":primary,"expected_ranks":[],"missing_ranks":[],"match_status":"exact_accepted","source_record_ids":{"fixture_record":taxon_id}},
            "provider_alt": {"provider":"provider_alt","release":terminal_paths["provider_alt"],"state":"complete","path":alt,"expected_ranks":[],"missing_ranks":[],"match_status":"exact_accepted","source_record_ids":{"fixture_record":taxon_id}}
        }
    }

terminal_classifications = {
    "status":"derived_terminal_classification_paths_not_reviewed_mappings",
    "dataset":"idealized-cladovision",
    "hypothesis_id":HYPOTHESIS_ID,
    "generated_at":"2026-12-01T00:00:00Z",
    "default_selected_source":{"key":"col_base","release":"COL-IDEAL-2026"},
    "source_releases":{"col_base":"COL-IDEAL-2026","provider_alt":"ALT-IDEAL-2026"},
    "state_vocabulary":["complete","partial","unresolved_name_match","source_assertion_unavailable","missing_classification"],
    "terminals":terminals_output
}

def assertion(node_id, rank, name, status="accepted", relationship="clade_correspondence", provider="col_base", evidence_id=None):
    evidence_id = evidence_id or f"cv-corr:{node_id}:{rank}:{name}"
    return {
        "evidence_id": evidence_id,
        "provider": provider,
        "release": "COL-IDEAL-2026" if provider == "col_base" else "ALT-IDEAL-2026",
        "rank": rank,
        "name": name,
        "method": "exact_selected_descendant_set_match",
        "member_terminal_count": 0,
        "member_taxon_ids": [],
        "mrca_node_id": node_id,
        "review_status": status,
        "relationship_type": relationship,
        "diagnostics": [],
    }

# Every phylogeny node receives one explicit treatment category.
# A mapping may be accepted, provisional, unresolved, or rejected; an unnamed
# ancestor is represented by a treatment with no concept_id and no mapping.
node_treatments = {}
internal_definitions = [
    ("ancestor_ideal_root", "named_concept", "tax_ideal_root", "clade_correspondence", "accepted", "Tetrapoda root clade"),
    ("ancestor_ideal_mammalia", "named_concept", "tax_ideal_mammalia", "clade_correspondence", "accepted", "Mammalia clade"),
    ("ancestor_ideal_monotreme_unary1", "named_concept", "tax_ideal_monotremata", "node_association", "accepted", "Monotremata stem/unary association"),
    ("ancestor_ideal_monotreme_unary2", "unnamed_phylogenetic_ancestor", None, None, "unresolved", "Unresolved/unnamed zero-length unary segment"),
    ("ancestor_ideal_monotreme_mrca", "named_concept", "tax_ideal_monotremata", "clade_correspondence", "accepted", "Monotremata branching MRCA"),
    ("ancestor_ideal_theria_unary", "named_concept", "tax_ideal_theria", "node_association", "provisional", "Scoped Theria unary association"),
    ("ancestor_ideal_theria", "named_concept", "tax_ideal_theria", "clade_correspondence", "accepted", "Theria clade"),
    ("ancestor_ideal_marsupialia", "named_concept", "tax_ideal_marsupialia", "clade_correspondence", "accepted", "Marsupialia clade"),
    ("ancestor_ideal_placentalia", "named_concept", "tax_ideal_placentalia", "clade_correspondence", "accepted", "Placentalia clade"),
    ("ancestor_ideal_rodentia", "named_concept", "tax_ideal_rodentia", "clade_correspondence", "accepted", "Rodentia clade"),
    ("ancestor_ideal_primates", "named_concept", "tax_ideal_primates", "clade_correspondence", "accepted", "Primates clade"),
    ("ancestor_ideal_bat", "named_concept", "tax_ideal_chiroptera", "node_association", "accepted", "Chiroptera sampled-terminal association"),
    ("ancestor_ideal_cetacea", "named_concept", "tax_ideal_cetacea", "node_association", "provisional", "Cetacea association; crown/scope remains scoped"),
    ("ancestor_ideal_sauropsida", "named_concept", "tax_ideal_sauropsida", "clade_correspondence", "accepted", "Sauropsida clade"),
    ("ancestor_ideal_aves", "named_concept", "tax_ideal_aves", "clade_correspondence", "accepted", "Aves clade"),
    ("ancestor_ideal_reptilia", "named_concept", "tax_ideal_reptilia", "clade_correspondence", "accepted", "Reptilia clade"),
    ("ancestor_ideal_amphibia", "named_concept", "tax_ideal_amphibia", "clade_correspondence", "accepted", "Amphibia clade"),
    ("ancestor_ideal_amphibia_unary", "named_concept", "tax_ideal_anura", "node_association", "unresolved", "Anura association is not accepted from this unary segment"),
    ("ancestor_ideal_amphibia_unary_temp", "unnamed_phylogenetic_ancestor", None, None, "unresolved", "Temporal-only unnamed unary segment"),
    ("ancestor_ideal_amphibia_mrca", "named_concept", "tax_ideal_amphibia", "node_association", "accepted", "Scoped association for the sampled amphibian MRCA"),
]

for node_id, treatment, concept_id, relationship, status, scope in internal_definitions:
    if relationship == "node_association":
        treatment = "scoped_association"
    node_treatments[node_id] = {
        "node_id": node_id,
        "node_type": "internal",
        "treatment": treatment,
        "concept_id": concept_id,
        "relationship_type": relationship,
        "review_status": status,
        "scope": scope,
        "evidence_refs": ["docs/IDEALIZED_CLADOVISION.md"],
        "alternative_interpretations": [],
    }

for taxon_id, scientific, common, order_name, family_name, genus_name in terminals:
    node_treatments[taxon_id] = {
        "node_id": taxon_id,
        "node_type": "terminal",
        "treatment": "named_terminal_taxon",
        "concept_id": taxon_id,
        "relationship_type": "terminal_representation",
        "review_status": "accepted",
        "scope": "Stable terminal taxon representation through the reference taxonomy",
        "evidence_refs": [f"cv-fixture:{taxon_id}"],
        "alternative_interpretations": [],
    }

# Stable, provider-independent reference concepts. Names and display labels are
# separate from concept identity.
concepts = []
concept_ids = set()
for taxon in taxonomy_data["taxonomy"]:
    concept_ids.add(taxon["id"])
for taxon in taxonomy_data["taxonomy"]:
    concepts.append({
        "concept_id": taxon["id"],
        "kind": "taxonomic_concept",
        "name": taxon["scientificName"],
        "rank": taxon["rank"],
        "parent_concept_id": taxon["parent"],
        "provider": "reference",
        "release": "IDEAL-REFERENCE-1.0",
        "fictional": True,
    })
concepts.append({
    "concept_id": "concept_provider_alt_artiodactyla",
    "kind": "provider_name_usage",
    "name": "Artiodactyla",
    "rank": "order",
    "parent_concept_id": "tax_ideal_placentalia",
    "provider": "provider_alt",
    "release": "ALT-IDEAL-2026",
    "fictional": True,
})

concept_registry = {
    "status": "complete_reference_concept_registry",
    "dataset": "idealized-cladovision",
    "hypothesis_id": HYPOTHESIS_ID,
    "reference_release": "IDEAL-REFERENCE-1.0",
    "concepts": concepts,
}

alternative_classifications = {
    "status": "independent_alternative_provider_classifications",
    "dataset": "idealized-cladovision",
    "hypothesis_id": HYPOTHESIS_ID,
    "providers": {
        "provider_alt": {
            "release": "ALT-IDEAL-2026",
            "terminal_paths": terminals_output,
            "disagreements": [
                {
                    "taxon_id": "tax_ideal_orca",
                    "kind": "equivalent_rank_disagreement",
                    "reference": {"rank": "order", "name": "Cetacea"},
                    "alternative": {"rank": "order", "name": "Artiodactyla"},
                    "qualification": "Provider retains an older/different grouping and cannot unambiguously be merged with the reference hierarchy."
                },
            ],
        },
        "provider_dissent": {
            "release": "DISSENT-IDEAL-2026",
            "terminal_paths": {},
            "disagreements": [
                {
                    "taxon_id": "tax_ideal_eagle",
                    "kind": "rank_and_placement_disagreement",
                    "reference": {"rank": "order", "name": "Accipitriformes", "parent": "Aves"},
                    "alternative": {"rank": "class", "name": "TheropodAves", "parent": "Sauropsida"},
                    "qualification": "Deliberately incompatible alternative rank and placement; not merged into the reference taxonomy."
                },
                {
                    "taxon_id": "tax_ideal_crocodile",
                    "kind": "unambiguous_phylogeny_mapping_limited",
                    "reference": {"rank": "order", "name": "Crocodylia"},
                    "alternative": {"rank": "clade", "name": "AquaticArchosauria", "parent": "Sauropsida"},
                    "qualification": "The provider assertion cannot be mapped unambiguously to one phylogeny node."
                },
            ],
        },
    },
}

for taxon_id, scientific, common, order_name, family_name, genus_name in terminals:
    primary = rank_path(order_name, family_name, genus_name, scientific,
                        "Mammal" if order_name in ("Monotremata","Diprotodontia","Primates","Rodentia","Chiroptera","Cetacea")
                        else "Bird" if taxon_id in [x[0] for x in terminals if x[3] in ("Accipitriformes","Strigiformes","Sphenisciformes","Anseriformes","Galliformes","Passeriformes")]
                        else "Reptile" if taxon_id in [x[0] for x in terminals if x[3] in ("Testudines","Crocodylia","Squamata")]
                        else "Amphibian")
    dissent = [dict(item) for item in primary]
    if taxon_id == "tax_ideal_eagle":
        dissent = [
            {"rank": "kingdom", "name": "Animalia"},
            {"rank": "phylum", "name": "Chordata"},
            {"rank": "class", "name": "TheropodAves"},
            {"rank": "species", "name": scientific},
        ]
    if taxon_id == "tax_ideal_crocodile":
        dissent = [
            {"rank": "kingdom", "name": "Animalia"},
            {"rank": "phylum", "name": "Chordata"},
            {"rank": "clade", "name": "AquaticArchosauria"},
            {"rank": "species", "name": scientific},
        ]
    alternative_classifications["providers"]["provider_dissent"]["terminal_paths"][taxon_id] = {
        "provider": "provider_dissent",
        "release": "DISSENT-IDEAL-2026",
        "state": "complete" if len(dissent) >= 4 else "partial",
        "path": dissent,
        "taxon_id": taxon_id,
    }

correspondences = {}
review_decisions = []
mapping_rows = []
for treatment in node_treatments.values():
    node_id = treatment["node_id"]
    relationship = treatment["relationship_type"]
    status = treatment["review_status"]
    if relationship is None:
        correspondences[node_id] = {
            "node_id": node_id,
            "child_count": next((len(r["children"]) for r in nodes if r["id"] == node_id), 0),
            "is_unary": next((len(r["children"]) == 1 for r in nodes if r["id"] == node_id), False),
            "zero_length_parent_edge": node_id == "ancestor_ideal_monotreme_unary2",
            "descendant_terminal_count": 0,
            "distinct_group_count": 0,
            "correspondences": [],
        }
        continue
    if node_id not in node_treatments or treatment["node_type"] != "internal":
        continue
    concept = next((c for c in concepts if c["concept_id"] == treatment["concept_id"]), None)
    if concept is None:
        continue
    item = assertion(
        node_id,
        concept["rank"],
        concept["name"],
        status=status,
        relationship=relationship,
        evidence_id=f"cv-corr:{node_id}:{relationship}:{treatment['concept_id']}",
    )
    item["concept_id"] = treatment["concept_id"]
    item["scope"] = treatment["scope"]
    item["rationale"] = treatment["scope"]
    item["evidence"] = {
        "supporting": treatment["evidence_refs"],
        "conflicting": [],
        "contextual": [],
    }
    correspondences[node_id] = {
        "node_id": node_id,
        "child_count": next((len(r["children"]) for r in nodes if r["id"] == node_id), 0),
        "is_unary": next((len(r["children"]) == 1 for r in nodes if r["id"] == node_id), False),
        "zero_length_parent_edge": False,
        "descendant_terminal_count": 0,
        "distinct_group_count": 1,
        "correspondences": [item],
    }
    review_decisions.append({
        "decision_id": f"cv-review-{node_id}",
        "node_id": node_id,
        "provider": "col_base",
        "release": "COL-IDEAL-2026",
        "rank": concept["rank"],
        "name": concept["name"],
        "relationship_type": relationship,
        "review_status": status,
        "reviewer": "CladoVision fixture maintainer",
        "decided_at": "2026-12-01T00:00:00Z",
        "rationale": treatment["scope"],
    })
    mapping_rows.append({
        "mapping_id": f"cv-map:{node_id}:{relationship}:{treatment['concept_id']}",
        "target_node_id": node_id,
        "concept": {
            "kind": "provider_name_usage",
            "provider": "col_base",
            "source_release": "COL-IDEAL-2026",
            "rank": concept["rank"],
            "name": concept["name"],
        },
        "concept_id": treatment["concept_id"],
        "relationship_type": relationship,
        "review_status": status,
        "evidence": {
            "supporting": treatment["evidence_refs"],
            "conflicting": [],
            "contextual": [],
        },
        "rationale": treatment["scope"],
        "scope": treatment["scope"],
    })

# Rejected and provider-disagreement examples remain explicit records.
rejected_node = "ancestor_ideal_cetacea"
rejected_item = assertion(
    rejected_node, "order", "Artiodactyla", status="rejected",
    relationship="clade_correspondence", provider="provider_alt",
    evidence_id="cv-corr:ancestor_ideal_cetacea:clade:provider-alt-artiodactyla",
)
rejected_item["concept_id"] = "concept_provider_alt_artiodactyla"
rejected_item["scope"] = "Rejected provider circumscription for this Cetacea node"
rejected_item["evidence"] = {
    "supporting": [],
    "conflicting": ["alternative-provider:provider_alt:Cetacea-Artiodactyla"],
    "contextual": ["docs/IDEALIZED_CLADOVISION.md"],
}
correspondences[rejected_node]["correspondences"].append(rejected_item)
mapping_rows.append({
    "mapping_id": "cv-map:ancestor_ideal_cetacea:rejected:provider-alt-artiodactyla",
    "target_node_id": rejected_node,
    "concept": {
        "kind": "provider_name_usage",
        "provider": "provider_alt",
        "source_release": "ALT-IDEAL-2026",
        "rank": "order",
        "name": "Artiodactyla",
    },
    "concept_id": "concept_provider_alt_artiodactyla",
    "relationship_type": "clade_correspondence",
    "review_status": "rejected",
    "evidence": {
        "supporting": [],
        "conflicting": ["alternative-provider:provider_alt:Cetacea-Artiodactyla"],
        "contextual": ["docs/IDEALIZED_CLADOVISION.md"],
    },
    "rationale": "Provider disagreement retained but this correspondence is rejected.",
    "scope": "No accepted label is produced by this record.",
})

# Terminal representations exercise the terminal_representation mapping type.
for taxon_id, scientific, common, order_name, family_name, genus_name in terminals:
    mapping_rows.append({
        "mapping_id": f"cv-map:{taxon_id}:terminal_representation:{taxon_id}",
        "target_node_id": taxon_id,
        "concept": {
            "kind": "provider_name_usage",
            "provider": "col_base",
            "source_release": "COL-IDEAL-2026",
            "rank": "species",
            "name": scientific,
        },
        "concept_id": taxon_id,
        "relationship_type": "terminal_representation",
        "review_status": "accepted",
        "evidence": {
            "supporting": [f"cv-fixture:{taxon_id}", f"taxon:{taxon_id}"],
            "conflicting": [],
            "contextual": ["Terminal identity is a representation, not a phylogenetic concept-node merge."],
        },
        "rationale": "Complete reference terminal identity.",
        "scope": "Terminal representation only",
    })

correspondence_evidence = {
    "status": "computed_internal_node_correspondence_evidence_not_reviewed_mappings",
    "dataset": "idealized-cladovision",
    "hypothesis_id": HYPOTHESIS_ID,
    "generated_at": "2026-12-01T00:00:00Z",
    "default_selected_source": {"key": "col_base", "release": "COL-IDEAL-2026"},
    "source_releases": {"col_base": "COL-IDEAL-2026", "provider_alt": "ALT-IDEAL-2026", "provider_dissent": "DISSENT-IDEAL-2026"},
    "review_decisions": review_decisions,
    "nodes": correspondences,
    "non_exact_findings": [],
}

mappings = {
    "status": "reviewed_fixture_mappings",
    "hypothesis_id": HYPOTHESIS_ID,
    "source_tree_sha256": "FictionalSHA256-idealized-cladovision-v1",
    "reference_release": "IDEAL-REFERENCE-1.0",
    "mappings": mapping_rows,
}

OUT.joinpath("taxonomy.json").write_text(json.dumps(taxonomy_data, indent=2) + "\n")
OUT.joinpath("hypothesis.json").write_text(json.dumps(hypothesis, indent=2) + "\n")
OUT.joinpath("divergence-estimates.json").write_text(json.dumps(divergence_data, indent=2) + "\n")
OUT.joinpath("terminal-classifications.json").write_text(json.dumps(terminal_classifications, indent=2) + "\n")
OUT.joinpath("taxonomy-phylogeny-mappings.json").write_text(json.dumps(mappings, indent=2) + "\n")
OUT.joinpath("node-correspondence-evidence.json").write_text(json.dumps(correspondence_evidence, indent=2) + "\n")
OUT.joinpath("taxonomic-concepts.json").write_text(json.dumps(concept_registry, indent=2) + "\n")
OUT.joinpath("node-taxonomic-treatments.json").write_text(json.dumps({
    "status": "complete_node_taxonomic_treatment_audit",
    "dataset": "idealized-cladovision",
    "hypothesis_id": HYPOTHESIS_ID,
    "generated_at": "2026-12-01T00:00:00Z",
    "treatment_vocabulary": [
        "named_terminal_taxon",
        "named_concept",
        "scoped_association",
        "unnamed_phylogenetic_ancestor",
    ],
    "nodes": node_treatments,
}, indent=2) + "\n")
OUT.joinpath("alternative-classifications.json").write_text(json.dumps(alternative_classifications, indent=2) + "\n")

fixture_dir = OUT / "fixtures"
fixture_dir.mkdir(exist_ok=True)
fixtures = [
    ("missing-temporal.json", {"fixture":"missing_temporal","node_id":"ancestor_ideal_root","missing":["age_ma","divergence estimate"]}),
    ("missing-taxonomy.json", {"fixture":"missing_taxonomy","node_id":"ancestor_ideal_monotreme_unary2","association":None}),
    ("conflicting-temporal.json", {"fixture":"conflicting_temporal","node_id":"ancestor_ideal_root","estimates":[320,321]}),
    ("conflicting-taxonomy.json", {"fixture":"conflicting_taxonomy","node_id":"ancestor_ideal_cetacea","providers":{"col_base":"Cetacea","provider_alt":"Artiodactyla"}}),
    ("provisional-correspondence.json", {"fixture":"provisional_correspondence","node_id":"ancestor_ideal_cetacea","review_status":"provisional"}),
    ("unresolved-correspondence.json", {"fixture":"unresolved_correspondence","node_id":"ancestor_ideal_monotreme_unary2","review_status":"unresolved"}),
    ("rejected-correspondence.json", {"fixture":"rejected_correspondence","node_id":"ancestor_ideal_monotreme_unary1","review_status":"rejected"}),
    ("invalid-temporal.json", {"fixture":"invalid_temporal","node_id":"ancestor_ideal_root","age_ma":"320 Ma","unit":"invalid"}),
    ("ambiguous-node-correspondence.json", {"fixture":"ambiguous_node_correspondence","node_id":"ancestor_ideal_placentalia","candidate_names":["Placentalia","Eutheria"]}),
    ("zero-length.json", {"fixture":"zero_length","source":"ancestor_ideal_monotreme_unary1","target":"ancestor_ideal_monotreme_unary2","target_distance":0}),
    ("incompatible-constraints.json", {"fixture":"incompatible_constraints","fixed_x":[{"node_id":"ancestor_ideal_root","x":100},{"node_id":"ancestor_ideal_mammalia","x":250}],"required_edge_length":180}),
]
for filename, data in fixtures:
    (fixture_dir / filename).write_text(json.dumps(data, indent=2) + "\n")
(fixture_dir / "index.json").write_text(json.dumps({
    "dataset":"idealized-cladovision",
    "fixtures":[{"id":name.replace(".json",""),"file":name,"purpose":data["fixture"]} for name,data in fixtures]
}, indent=2) + "\n")

print(json.dumps({
    "terminals":len(terminals),
    "internal_nodes":sum(1 for r in nodes if r["type"]=="internal"),
    "nodes":len(nodes),
    "edges":sum(len(r["children"]) for r in nodes),
    "divergence_nodes":len(divergence),
}, indent=2))

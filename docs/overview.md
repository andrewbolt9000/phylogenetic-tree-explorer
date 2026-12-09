# CladoVision: exploring life's relationships

CladoVision is an educational tool for exploring two connected but distinct ways of understanding life: **taxonomy**, which describes how organisms are named and classified, and **phylogeny**, which represents hypotheses about evolutionary relationships and shared ancestry.

The project makes these ideas approachable through interactive data rather than by presenting a single, simplified story. A user can explore taxonomic classifications, inspect a dated evolutionary hypothesis, follow relationships among species and ancestral nodes, and examine where names, sources, estimates, and correspondences agree or disagree.

CladoVision is for scientists and students, naturalists and biodiversity enthusiasts, educators, and members of the public who want to understand how scientific knowledge of life is organized.

## Mission

CladoVision exists to educate people and help them see the planet as something worth saving.

It is an educational and public-benefit project, not a commercial product. The project is explicitly non-commercial and ad-free: it is intended to make knowledge available without advertising, commercial tracking, monetization of contributed artwork, or commercial use of visitor attention.

The project's guiding principle is **open knowledge, open discovery, respect for creators**.

Open access means that knowledge and useful interfaces should be broadly available. It does not override copyright or licensing requirements. Artwork must remain associated with its creator or attribution record, source, license, and conditions. NonCommercial and ShareAlike permissions, when applicable, must be respected. Creator and uploader are separate roles; an uploader is not presumed to be the artist.

The project also intends to:

- provide links to original artwork and creator profiles where available;
- preserve attribution and licensing information;
- avoid DRM, image obfuscation, or artificial restrictions on artwork;
- take creator withdrawal requests seriously and apply them to future distributions; and
- distinguish a legal permission or license assessment from personal endorsement or creator identity.

Withdrawal support is a project principle and is implemented unevenly in the current application. The limitation is described below rather than hidden behind the policy statement.

## Taxonomy and phylogeny

Taxonomy and phylogeny answer different questions.

**Taxonomy** organizes organisms through names, ranks, concepts, accepted names, synonyms, and classifications. Different taxonomic authorities may disagree about the boundaries or relationships of a group. Those differences are meaningful evidence, not formatting variations.

**Phylogeny** represents hypotheses about evolutionary history. A tree describes relationships among terminals and ancestral nodes. The resulting topology is a scientific hypothesis that may differ from the structure of any taxonomic classification.

The two systems are related. A taxonomic name may help identify a terminal in a phylogenetic hypothesis, and a phylogenetic group may correspond to a taxonomic concept. But a similarity of names or a candidate computer-derived match does not prove an exact equivalence.

CladoVision therefore keeps these structures separate:

- a classification remains tied to its source and release;
- a phylogenetic hypothesis retains its own nodes and topology;
- a correspondence is recorded with its scope and review status; and
- the application does not silently merge providers or present an unreviewed match as accepted identity.

Names and concepts are also distinct. A **name usage** may be accepted or synonymic in a source record, while a **taxonomic concept** represents the source's biological grouping. One source may report an accepted name while another retains a synonym or different circumscription.

## Scientific philosophy

CladoVision follows several practical principles.

- **Preserve disagreement.** Provider classifications and scientific treatments may differ. The project should make that disagreement visible rather than select a single authority silently.
- **Keep evidence distinct from interpretation.** Source-backed relationships, derived positions, candidate mappings, study estimates, adjusted values, and interpolations are not interchangeable.
- **Treat uncertainty as information.** Missing bounds, uncertain units, ambiguous identities, and unresolved relationships should remain visible rather than become invented precision.
- **Do not infer identity from rank or name alone.** A matching rank or spelling is not enough to establish equivalence.
- **Do not fabricate missing data.** Unknown provenance, release, creator, license, date, or relationship should remain unknown or explicitly unresolved.
- **Preserve source and review context.** Correspondences have statuses and evidence grades. “Candidate,” “provisional,” “unreviewed,” and “accepted” have different meanings.
- **Keep artwork outside the scientific foundation.** PhyloPic supplies illustrations and attribution metadata, not taxonomic authority.

These principles are broader than the current implementation. Some are enforced by runtime code, while others remain contracts, documentation, or future review workflows.

## Biodiversity, images, and evidence

Images can help people recognize organisms and form a personal connection with biodiversity. They are not evidence that a taxon belongs at a particular place in a classification or that an ancestral node looked like a modern descendant.

CladoVision currently uses:

- **PhyloPic** for downloadable silhouette artwork;
- source and license metadata associated with those artworks;
- local silhouette assets and rights records; and
- classification and phylogenetic context alongside image details.

PhyloPic is an artwork source, not a taxonomy authority. Wikipedia and other contextual sources may add enrichment, but they do not replace provider classifications or phylogenetic evidence.

Image availability does not determine whether an organism is included. Fossils and ancestral representations may become useful visual context where suitable scientific evidence and rights permit, but a speculative reconstruction should not be presented as an observed portrait.

## What is implemented

The current application is a static browser application with a D3-based force-directed view and ES-module source code. It includes two principal exploration paths:

- **A progressive CoL taxonomy browser**, with source placements, names, synonyms, structural components, search, detail records, and taxon-level image associations.
- **A Working 314 tetrapod phylogeny**, with force and temporal views, node details, terminal classifications, candidate correspondence evidence, and divergence information.

The browser also implements settings, view-state handling in memory, search and detail navigation, in-browser graph interaction, local image preferences, and a rights-information interface.

The Working 314 package is a bounded local-working dataset rather than a complete four-source or global biodiversity release. The project owner has approved public inclusion of the existing dataset and identified runtime artifacts; [the release decision](../data/release-decisions/working-314.json) does not establish source redistribution rights or scientific validation. The corresponding internal-node evidence is computed and preserved as candidate evidence. No retained correspondence is an accepted full taxonomy-to-phylogeny mapping.

Temporal and branch-length data are likewise not uniform scientific measurements. The interface can retain source fields, adjusted values, derived distances, synthesized estimates, and unverified branch contexts separately. Only information present in the retained data can be shown.

## Current limitations

The present implementation has important known limitations:

- The CoL taxonomy browser is a progressive browser package derived from a retained source. It is not a complete representation of the raw CoL release.
- The CoL TSV ingestion route has a known parser defect that drops source rows and affects downstream component boundaries. It has not been corrected in this project baseline.
- Working 314 correspondences remain unreviewed candidates; they are not accepted taxonomy-to-phylogeny mappings.
- TimeTree-derived full-tree and Working 314 data have unresolved redistribution status in the retained evidence.
- Some Working 314 date and temporal behavior is implemented without complete scientific-review gating.
- All current correspondences and mappings must be read as approximate or unresolved where review status is not accepted.
- Full reproduction from a clean clone is not established. Some raw inputs are ignored, the Working publication layout has an undocumented manual step, and persistent full-tree identities are required.
- Withdrawal protection is stronger for taxonomy image lookup than for the Working 314 phylogeny path. Remote Working images do not fully share the taxonomy withdrawal gate.
- Creator and uploader fields are kept separately in the image model, but some creator information is unavailable. Uploader identity is not proof of authorship.
- Live browser behavior, deployment under every subpath, accessibility, performance, and offline operation have not all been verified.

These limitations are part of the project’s record, not reasons to invent certainty or present candidate data as a finished scientific release.

## Long-term vision

CladoVision is intended to grow toward richer, independently explorable taxonomies and phylogenetic hypotheses.

The broader direction includes:

- more comprehensive biodiversity coverage;
- explicit, versioned correspondences between taxonomic concepts and phylogenetic nodes;
- clearer source and review states for disagreements and ambiguous mappings;
- source-backed divergence estimates with uncertainty and methodology;
- fossil occurrences and ancestral representations where evidence and rights permit;
- improved comparison of multiple evolutionary hypotheses; and
- molecular evidence and sequence-linked research context, developed only after the core taxonomic, phylogenetic, provenance, and review experience is mature.

Future features are aspirations rather than present capabilities. Expanding coverage must not mean merging incompatible sources or obscuring uncertainty.

## Audience and tone

CladoVision is written for people who may be encountering a taxonomic concept or phylogenetic hypothesis for the first time, as well as for those who need to inspect source and implementation details.

The goal is to be welcoming and precise:

- use familiar language before technical terminology;
- explain what a number or relationship represents;
- show where the evidence ends;
- make uncertainty readable;
- credit human and institutional work; and
- avoid promotional claims or a misleading single-authority view of science.

## Learn more

The [documentation index](README.md) lists the planned documentation areas and the evidence available now.

Existing project documents include:

- [About CladoVision](../ABOUT.md)
- [Project specification](PROJECT_SPEC.md)
- [Architecture overview](ARCHITECTURE.md)
- [Data policy](DATA_POLICY.md)
- [Development roadmap](ROADMAP.md)
- [Architecture and documentation discovery](discovery/architecture-and-documentation-discovery.md)
- [Independent architecture and evidence review](discovery/independent-review.md)
- [Repository and release-boundary inventory](discovery/repository-state-and-release-boundary.md)

These documents distinguish product intent from current behavior and historical evidence. Where an older document conflicts with verified implementation or the Phase 2 review, the limitation statements above and the independent review take precedence.

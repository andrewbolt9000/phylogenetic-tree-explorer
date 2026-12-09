# CladoVision documentation

CladoVision is a static, browser-based application for exploring mammalian and wider tetrapod taxonomy and phylogenetic hypotheses. It keeps **taxonomic classifications**, **phylogenetic hypotheses**, and **explicit correspondences** between them separate. Users can inspect source-backed classifications, explore a dated phylogenetic hypothesis, and distinguish an implemented navigation aid from an accepted scientific equivalence.

The project is a combination of documentation, data preparation, browser runtime modules, static JSON packages, and image metadata. This landing page is the documentation index. Topic pages will be added as their implementation and evidence are reviewed; it does not imply that every subject below has already been fully documented.

## Core guides

These documents cover the main audiences and are the recommended starting points:

- [Project overview](overview.md): public-facing purpose, mission, scientific philosophy, current scope, and long-term direction.
- [User guide](user-guide.md): practical instructions for the current taxonomy and phylogeny interfaces.
- [Developer guide](developer-guide.md): repository structure, application modules, local development, testing, and safe change practices.
- [Data pipeline and reproducibility guide](data-pipeline-guide.md): source preservation, builders, runtime packages, validation, and known reproducibility boundaries.

## Intended audiences

- **Users**: learn how to switch views, read taxa and nodes, use settings, and interpret images and uncertainty.
- **Scientists and reviewers**: trace names, classifications, hypotheses, correspondences, estimates, provenance, and limitations.
- **Contributors**: understand repository structure, source preparation, schemas, validation, and the current build/release boundaries.
- **Project stewards**: identify historical evidence, known defects, deferred work, licensing decisions, and publication risks.

## Documentation map

```mermaid
flowchart LR
    Users[Users and educators] --> Overview[Project overview]
    Users --> UserGuide[User guide]
    Reviewers[Scientific reviewers] --> Concepts[Scientific concepts planned]
    Reviewers --> Overview
    Contributors[Developers and stewards] --> Architecture[Architecture and contracts]
    Contributors --> Developer[Developer guide]
    Architecture --> Data[Data and provenance]
    Developer --> Data
    Developer --> Pipeline[Data pipeline guide]
    Data --> Status[Project status and roadmap]
    Discovery[Discovery and history] --> Evidence[Historical evidence]
```

Nodes labelled “planned” identify subject areas that do not yet have separate pages. Existing documents linked below are the authoritative starting points.

### 1. Project overview

Planned pages:

- [Introduction and mission](#project-overview)
- [Current scope and limitations](#current-status)
- [Interface and visual examples](#using-cladovision)

Existing evidence:

- [Project overview](../ABOUT.md): CladoVision purpose, taxonomy/phylogeny distinction, TimeTree age representations, and scientific interpretation.
- [Project specification](PROJECT_SPEC.md): product requirements and future roadmap.
- [Development roadmap](ROADMAP.md): milestone-oriented feature status.

### 2. User guide

Planned pages:

- Getting started and running the static application.
- Interface, settings, and navigation.
- Taxonomy components, search, and detail records.
- Working 314 phylogeny, node selection, and details.
- Cross-view navigation and correspondence uncertainty.
- Image attribution, creator/uploader roles, and rights information.

The current browser entry point is [index.html](../index.html). Runtime coordination is implemented primarily in the HTML plus ES modules under [src/](../src). Browser behavior not verified by a live test must not be presented as guaranteed.

### 3. Scientific and conceptual foundations

Planned pages:

- Taxonomic concepts, name usages, synonyms, and provider classifications.
- Taxonomy versus phylogeny.
- Phylogenetic hypotheses and internal-node identity.
- Correspondence types and review states.
- Branch lengths, source-backed ages, adjusted estimates, interpolations, and temporal uncertainty.
- Evidence, provenance, disagreement, and unresolved mappings.

Existing evidence:

- [Data policy](DATA_POLICY.md): scientific integrity and data principles.
- [Architecture overview](ARCHITECTURE.md): product architecture and data-model principles.
- [Taxonomy/phylogeny mapping contract](architecture/taxonomy-phylogeny-mapping-contract-v1.0.md): correspondence concepts and contract.
- [Phylogeny data contract](architecture/phylogeny-data-contract-v1.0.md): phylogenetic data representation.
- [Classification contract](architecture/classification-contract-v1.7.md): classification and review representation.

### 4. Architecture

Planned pages:

- Application and module architecture.
- Taxonomy browser loading and component partitioning.
- Working 314 and full-tree runtime loading.
- Graph projection, rendering, state, and interaction.
- Image loading, local assets, and withdrawal handling.
- Static deployment and offline boundaries.

Existing evidence:

- [Architecture discovery report](discovery/architecture-and-documentation-discovery.md): traced implementation, entry points, runtime lifecycle, and reproducibility.
- [Independent review](discovery/independent-review.md): controlling corrections to earlier architecture claims.
- [Shared data conventions](architecture/shared-data-conventions-v1.0.md): identifiers, evidence, provenance, and release conventions.
- [Canonical registry contract](architecture/canonical-registry-contract-v1.0.md): canonical registry design constraints.
- [CoL browser and registry build documents](architecture/catalogue-of-life-26.10-ingestion-spec-v1.0.md), [full taxonomy registry build](architecture/full-taxonomy-registry-build-v1.md).

### 5. Data and provenance

Planned pages:

- Source inventory and provider releases.
- CoL, MDD, AviList, Reptile Database, ASW, NCBI, TimeTree, and PhyloPic provenance.
- Data ingestion, source-record identity, derived packages, and persistent identifiers.
- License, attribution, creator/uploader, and withdrawal records.
- Known source defects and incomplete representations.

Existing evidence:

- [Repository and release-boundary inventory](discovery/repository-state-and-release-boundary.md): Git state, ignored inputs, deployment boundary, and preservation inventory.
- [Source snapshot architecture](architecture/taxonomy-source-snapshots-v1.md).
- [CoL ingestion specification](architecture/catalogue-of-life-26.10-ingestion-spec-v1.0.md).
- [Taxonomy-first package contract](architecture/taxonomy-first-package-contract-v1.md).

## 6. Developer guide

Planned pages:

- Repository structure and development setup.
- Static application entry points and ES modules.
- Data build and publication sequence.
- Schemas and validation.
- Tests and focused regression coverage.
- Adding providers, hypotheses, correspondences, and images.
- Reproducibility, recovery, and release boundaries.

Existing implementation evidence:

- [package.json](../package.json)
- [run_server.py](../run_server.py)
- [scripts/](../scripts)
- [src/](../src)
- [data/schemas](../data/schemas)

No new setup command or unsupported dependency is added here. The independent review documents known environment and build limitations, including the Working 314 publication transformation and the absence of a unified Python dependency manifest.

### 7. Project status and roadmap

Planned pages:

- Implemented capabilities.
- Known defects and incomplete behavior.
- Unverified behavior.
- Deferred roadmap work.

Use the controlling evidence rather than inferring status from directory names:

- [Independent review: findings](discovery/independent-review.md)
- [Architecture discovery: reproducibility](discovery/architecture-and-documentation-discovery.md)
- [Roadmap](ROADMAP.md)

## Discovery and historical evidence

Discovery documents are evidence records. They may describe superseded or qualified claims and should not be silently rewritten.

- [Architecture and documentation discovery, Phase 1](discovery/architecture-and-documentation-discovery.md)
- [Independent architecture and evidence review, Phase 2](discovery/independent-review.md)
- [Repository state and release-boundary inventory](discovery/repository-state-and-release-boundary.md)

## Status vocabulary

Documentation that describes implementation or data should use one of these labels:

| Label | Meaning |
| --- | --- |
| **Implemented and verified** | Direct inspection and the named focused verification establish the behavior or property. |
| **Implemented but partially verified** | Code or data exists, but browser, source, rights, scientific, or end-to-end validation remains incomplete. |
| **Implemented but unverified** | Implementation is present, but the claimed execution or behavior has not been tested. |
| **Known defective** | Retained evidence identifies a defect or known incorrect representation. |
| **Audit only** | Evidence or review material is not a production input or scientific acceptance. |
| **Planned or deferred** | A contract or roadmap intention exists but the feature is not established in the current implementation. |
| **Historical or superseded** | A retained report or artifact documents earlier work and may be qualified by later evidence. |

Terms such as “supported,” “candidate,” “provisional,” “unreviewed,” “candidate correspondence,” “source assertion,” and “accepted” must preserve their data-model meanings. They must not be promoted into scientific certainty or cross-view identity.

## Using CladoVision

The application has two important exploration structures:

- **Taxonomy**: source-scoped classifications, placements, names, synonyms, and provider disagreements.
- **Phylogeny**: a hypothesis-specific graph of terminal and ancestral nodes with source-derived or adjusted temporal information.

Taxonomy and phylogeny are independent. A usable name or a candidate correspondence is not proof of exact taxonomic identity, artwork depiction, or accepted equivalence.

## Current status

The documentation currently distinguishes the following verified boundaries:

- The static application and CoL progressive browser package are implemented, but the CoL browser is not a complete representation of the raw source.
- The CoL TSV ingestion route has a known parser defect that drops source rows. It is not corrected here.
- The project owner approved public inclusion of the existing Working 314 runtime data; its historical local-working designation, unaccepted correspondences, and unverified TimeTree redistribution rights remain. See [the release decision](../data/release-decisions/working-314.json).
- The full-tree and Working 314 data are not a complete reproducibility baseline from raw files alone.
- Some correspondence and temporal behavior is implemented but not fully review-gated.
- Working 314 images may use remote PhyloPic URLs and the phylogeny path does not fully share the taxonomy withdrawal gate.
- Creator and uploader remain distinct in the production rights model. Uploader identity does not establish creator identity.
- A concept-to-phylogenetic-node chain is documented as a contract, but no retained record establishes an accepted full chain.
- Live browser, deployment, accessibility, performance, and external service behavior may remain unverified.

These statements are not a request to repair the application or data. Future documentation pages must refer to them explicitly and update status only when evidence changes.

## Documentation style

- Use clear, consistent technical prose. Use the project's Jost font for proportional text in a rendered documentation system.
- Use a readable fixed-width font for code, scientific identifiers, file paths, commands, and technical labels.
- Use short, descriptive headings and cross-links instead of duplicating evidence.
- Use Mermaid diagrams for relationships that need visual structure; keep arrows and notation consistent.
- Bold status terms and uncertainty where they materially affect interpretation.
- Do not use decorative diagrams, promotional claims, or unqualified statements of scientific authority.
- Use repository-relative links in documentation sources and absolute workspace links only in chat responses.

No documentation theme or build tool is selected or configured by this landing page. Any later publishing system must preserve the source files and evidence links.

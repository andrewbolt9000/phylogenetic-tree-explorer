# About CladoVision

## What is CladoVision?

CladoVision is an educational tool for exploring evolutionary relationships, biological classification, and the history of life.

It brings phylogenetic trees and taxonomic information together so that users can investigate how organisms are related, how groups are classified, and how evolutionary divergence estimates relate to those relationships.

CladoVision is designed to make this information explorable while preserving the distinctions between different scientific sources and interpretations.

## Phylogenies and classification

A phylogenetic tree represents a hypothesis about evolutionary relationships. Its branches and internal nodes describe relationships among organisms and their inferred common ancestors.

A taxonomic classification organizes organisms into named groups and ranks. Classifications are not themselves phylogenetic trees, and different taxonomic authorities may use different classifications.

CladoVision keeps these two structures separate and provides explicit mappings between taxonomic concepts and locations in phylogenetic hypotheses. These mappings allow users to explore how a classification relates to a particular tree without assuming that every named taxon corresponds exactly to one node.

Different sources may disagree about names, classifications, relationships, or the boundaries of groups. CladoVision aims to preserve those differences and make their provenance visible rather than silently combining them into a single supposedly authoritative interpretation.

## Divergence ages

An internal node in a phylogenetic tree represents an inferred evolutionary divergence. CladoVision can associate age estimates with these nodes when suitable source data are available.

Age estimates are not all produced in the same way. They may come from published studies, synthesized phylogenies, or other computational methods. An estimate should therefore be understood in the context of its source, methodology, and relationship to the particular node.

CladoVision preserves the distinction between source estimates and values derived or adjusted during data preparation. It does not treat every age associated with a node as an independent published measurement.

### TimeTree age representations

CladoVision uses the **adjusted age** supplied by TimeTree as its default age representation.

TimeTree describes adjusted ages as values that account for temporal inconsistencies in a phylogenetic tree, such as an inferred ancestor having a younger age than one of its descendants. Our examination of the TimeTree 6 data found that the adjusted ages correspond closely to node-to-tip distances in the downloaded tetrapod tree for the examples examined.

TimeTree also supplies other age fields:

- **Summary time:** A separate query-level summary value. TimeTree documentation describes a Huber robust-average approach for summary times, but the available documentation does not establish exactly how that methodology maps to this particular API field.
- **Precomputed age:** A separately stored value that can differ from both the summary time and adjusted age. Its precise calculation is not sufficiently documented for CladoVision to assign it a more specific statistical interpretation.

These values are retained as distinct source data. They should not be assumed to be interchangeable or to represent the same calculation.

The adjusted age is CladoVision's default display choice, not a claim that every underlying study agrees with it or that it is a direct measurement from a single publication.

## Data sources and methodology

CladoVision draws on published research, curated taxonomic resources, and published or synthesized phylogenetic datasets.

Examples of sources investigated for the project include:

- **TimeTree 6**, for a broad tetrapod phylogeny and associated divergence-age information.
- **Aves 1.3**, a synthesized bird phylogeny incorporating dated information from published studies and additional inferred node ages.
- Published phylogenetic studies and taxonomic checklists that provide evidence for particular groups, names, classifications, and evolutionary relationships.

The exact sources used can vary between datasets. CladoVision aims to retain source references, versions, original values, and relevant methodological information so that users can trace data back to its origin.

### Data preparation

Source datasets are retained separately from the normalized datasets used by CladoVision. Data preparation records the inputs and the transformations applied to them, allowing prepared datasets to be traced back to their sources.

Taxonomic names and records are reconciled carefully. Differences between source classifications are preserved, and uncertain mappings are not silently treated as established facts.

Phylogenetic relationships are also kept distinct from taxonomic assignments. A node may have no corresponding named taxon, and a named taxon may not map cleanly to a single node in a particular tree.

### Interpreting estimates

An age displayed by CladoVision should be considered alongside its provenance and methodology. A synthesized or adjusted age is not necessarily an independently published estimate, and an age associated with a taxonomic group does not automatically establish the precise origin of every characteristic used to define that group.

Where information is incomplete or a correspondence is uncertain, CladoVision aims to preserve that uncertainty rather than imply a level of precision the source data do not support.

## An evolving resource

CladoVision is intended to grow as additional datasets, research, and taxonomic resources become available. Its datasets and mappings may be revised as evidence improves or interpretations change.

The goal is not to impose one final classification or phylogenetic interpretation, but to provide an accessible way to explore the available evidence, compare hypotheses, and understand how scientific knowledge of evolutionary relationships is assembled.

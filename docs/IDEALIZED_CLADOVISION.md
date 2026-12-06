# Idealized CladoVision Dataset

This package is an entirely fictional, complete test fixture for CladoVision.
It must never be mistaken for a real phylogeny, taxonomic classification,
divergence estimate, or fossil interpretation.

## Package

The baseline is installed at `data/idealized-cladovision/` and uses the existing:

- `taxonomy.json`
- `hypothesis.json`
- `divergence-estimates.json`
- `taxonomy-phylogeny-mappings.json`
- `terminal-classifications.json`
- `node-correspondence-evidence.json`
- `taxonomic-concepts.json`
- `node-taxonomic-treatments.json`
- `alternative-classifications.json`

The application dataset ID is `idealized-cladovision`.

## Baseline counts

- 47 phylogeny nodes
- 27 terminal taxa
- 20 internal nodes
- 46 directed parent-child edges
- 20 internal nodes with two preserved temporal estimate interpretations
- 1 exact zero-length internal edge
- 11 separately selectable edge-case fixtures

The topology contains three tetrapod major groups, nested mammal, bird, reptile,
and amphibian structure, binary branches, polytomies, unary chains, and a
zero-length internal edge. It includes meaningful terminal and internal
taxonomic identities.

## Temporal interpretation

The primary fixture uses idealized ages in Ma. Time before present is the
reference frame: terminals are 0 Ma, and every internal node is older than or
equal to each of its descendants.

Each edge target is independently verifiable as:

`abs(parent.age_ma - child.age_ma)`.

The hypothesis carries `age_ma` on every node. The divergence-estimates package
also carries a preferred idealized adjusted-age record and an independent
alternative synthesis record for every internal node. These records are
fictional and do not represent real source studies.

The existing temporal modes can therefore demonstrate:

- `stored_age_ma` / source-reported values
- strict adjusted-age interpretations
- proportional `pixelsPerTemporalUnit` scaling
- exact zero-length constraints

Conditional source-relative metrics are not invented for this package.
The primary absolute interpretation must not be relabeled as conditional
source data.

## Taxonomy

Taxonomy is represented as an independent hierarchy. Terminal taxa have complete
genus, family, order, class, and higher-rank paths.

Provider releases are represented by:

- `col_base`: `COL-IDEAL-2026`
- `provider_alt`: `ALT-IDEAL-2026`

The providers deliberately disagree for the orca/Cetacea-Artiodactyla
interpretation. The node-correlation data retains the disagreement instead of
silently averaging providers.

Every node has an explicit role in `sourceMetadata.nodeTaxonomicRoles`.
Internal-node correspondence records
use the existing `accepted`, `provisional`, `unresolved`, and `rejected`
vocabulary. Accepted mappings establish the fictional baseline labels only.
The selected provider is `col_base`.

### Reference concepts

`taxonomic-concepts.json` contains stable concept IDs independent from display
names. `taxonomy.json` supplies the reference hierarchy, with parent concept
IDs preserved across kingdom, phylum, class, order, family, genus, and species
where applicable. All concepts in the reference release are explicitly marked
fictional.

`node-taxonomic-treatments.json` is the machine-checkable audit for all 47
phylogeny nodes:

- 27 named terminal taxa use `named_terminal_taxon`
- 12 internal nodes assert a `named_concept`
- 6 internal nodes use a scoped `node_association`
- 2 internal nodes are `unnamed_phylogenetic_ancestor` treatments

The two unnamed ancestors are deliberately not assigned formal taxonomic
names. Their internal roles remain temporal or structural only.

### Mapping types and statuses

`taxonomy-phylogeny-mappings.json` demonstrates:

- 27 `terminal_representation` mappings, all accepted
- 12 accepted `clade_correspondence` mappings
- 3 accepted `node_association` mappings
- 2 provisional `node_association` mappings
- 1 unresolved `node_association` mapping
- 1 rejected `clade_correspondence` mapping

The Theria unary node and Cetacea node are scoped/provisional associations;
they do not establish complete crown or stem membership. The Anura association
on the amphibian unary node is unresolved and does not produce an accepted
label. The provider-alt Artiodactyla correspondence for the Cetacea node is
rejected and remains inspectable without becoming a primary label.

### Alternative classifications

`alternative-classifications.json` keeps provider assertions separate:

- `provider_alt` supplies an alternate complete 27-terminal path set and
  places the orca under Artiodactyla rather than Cetacea at equivalent order rank.
- `provider_dissent` supplies complete alternative paths for all terminals and
  demonstrates a rank/placement disagreement for Eagle and an unambiguously
  unmappable clade assignment for Crocodile.

Alternative classifications never modify `taxonomy.json` or the reference
concept registry. They are preserved as independent provider evidence.

### Normal pipeline integration

The normal dataset loader fetches the idealized `taxonomic-concepts.json`,
`node-taxonomic-treatments.json`, and `alternative-classifications.json` into
the same dataset context used for correspondence and terminal classification
records. `resolveNodeTaxonomicTreatment()` is the general display/resolver entry
for a node and combines the treatment, concept, mapping, label, and alternative
provider records. This is also available to other datasets without a
taxonomy-model redesign.

## Unary-chain reduction

The monotreme chain contains:

- a meaningful `Monotremata` unary association,
- a consecutive temporal-only unary segment,
- a zero-length parent edge,
- a branching Monotremata node.

The display-projection unary compression path retains the underlying nodes and
can hide/suppress redundant visual unary structure without changing topology.

## Edge-case fixtures

`data/idealized-cladovision/fixtures/index.json` independently identifies:

- missing temporal values
- missing taxonomy associations
- conflicting temporal estimates
- conflicting taxonomic classifications
- provisional correspondence
- unresolved correspondence
- rejected correspondence
- invalid temporal units
- ambiguous node correspondence
- zero-length branches
- incompatible constraints

These fixtures are documentation and test inputs, not silently loaded variants
of the primary baseline.

## Validation

Run:

```sh
node --test src/data/idealizedCladoVision.test.js
```

The focused test verifies loader compatibility, counts, complete node roles,
terminal ages, parent-age ordering, edge count, zero-length branches, temporal
estimates, valid taxonomy references, mapping targets, and fixture selection.

## Schema limitations

The existing hypothesis schema requires explicit node roles to remain in
`sourceMetadata.nodeTaxonomicRoles`, whose `additionalProperties` is already
extension-friendly. Node records remain in the established hypothesis schema;
there is no parallel scientific or projection schema.

The existing terminal-classification and node-correspondence schemas are
Working 314-specific names/statuses. The idealized package reuses their
correspondence/assertion shapes and review semantics, while the current
application loader for this package consumes the existing JSON structures
directly. New providers and fictional fixture concepts remain explicit and
versioned.

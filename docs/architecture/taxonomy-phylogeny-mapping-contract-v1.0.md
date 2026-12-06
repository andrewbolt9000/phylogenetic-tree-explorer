# CladoVision Taxonomy–Phylogeny Mapping Contract v1.0

**Status:** Conditionally frozen  
**Version:** 1.0  
**Normative dependencies:** [CladoVision Shared Data Conventions v1.0](./shared-data-conventions-v1.0.md); [CladoVision Canonical Registry Contract v1.0](./canonical-registry-contract-v1.0.md); [CladoVision Phylogeny Data Contract v1.0](./phylogeny-data-contract-v1.0.md); [CladoVision Classification Contract v1.7](./classification-contract-v1.7.md)  
**Cross-contract review:** Complete; review against the following dependencies found no blocking contradictions:

- Shared Data Conventions v1.0
- Classification Contract v1.7
- Canonical Registry Contract v1.0
- Phylogeny Data Contract v1.0

Non-blocking follow-ups remain as documented: informal biological grouping overlays are outside this contract's scope and remain a future coverage gap (§19); legacy `tax_` identifier compatibility and migration remain a separate approved task, and structured-content hash serialization remains delegated to the applicable schema artifact (§20).

**Revision history:** v1.0 — Initial candidate defining versioned taxonomic-concept to phylogenetic-node assertions, assessments, and overlay semantics.
Future navigation revision: independent classification switching and taxonomy-to-phylogeny navigation remain governed by this contract and Classification Contract v1.7; no contract or schema change is recorded here.

## 1. Purpose and scope

This contract defines the data model and interpretation of explicit mappings between canonical taxonomic concepts and nodes in independent phylogenetic hypotheses.

The mapping layer connects taxonomy and phylogeny without merging their hierarchies or modifying phylogenetic topology. It supports competing assertions, evidence, provenance, review history, versioned mapping sets, coverage and monophyly assessments, and taxonomy-to-phylogeny overlays.

This v1.0 contract covers `TaxonomicConcept` subjects governed by the Canonical Registry Contract. Informal biological groupings, data acquisition, application user-interface design, and ownership or storage of collections and saved annotations are outside its scope.

## 2. Normative dependencies and terminology

This contract adopts:

- **Shared Data Conventions v1.0** ([contract](./shared-data-conventions-v1.0.md)) for typed UUIDv4 identity, versioning, timestamps, missing values, provenance, integrity, and immutable publication.
- **Canonical Registry Contract v1.0** ([contract](./canonical-registry-contract-v1.0.md)) for taxonomic-concept identity, lifecycle, and registry snapshots.
- **Phylogeny Data Contract v1.0** ([contract](./phylogeny-data-contract-v1.0.md)) for hypothesis, dataset-version, node identity, topology, and terminal/internal-node semantics.
- **Classification Contract v1.7** ([contract](./classification-contract-v1.7.md)) for classification-release, membership-context, and overlay semantics when a classification is used as an assessment or exploration input.

A classification release is an optional assessment or overlay input, not a dependency that limits which concepts may have mapping assertions. A published mapping-set version pins no classification release. Each assessment or projection that uses a classification identifies its exact release.

The mapping-set version's pinned Registry snapshot and a Classification release's own pinned Registry snapshot are distinct inputs. When both are used, retain both exact references and resolve shared concepts by their permanent typed Registry IDs; do not substitute the current Registry state.

Controlled vocabularies defined by this contract are versioned with the contract. Published mapping-set versions pin this contract version and any separately versioned vocabulary they use.

In this contract:

- A **mapping assertion** is an independently identifiable assertion connecting one Registry taxonomic concept to one node in one phylogenetic hypothesis using one relationship type.
- A **mapping set** is a versioned collection of mapping assertions for one phylogenetic hypothesis.
- A **mapping-set version** is one versioned state of a mapping set, including its exact dependencies and included assertion records; it is immutable once published.
- An **assessment** is a separately identified, version-pinned evaluation of coverage or monophyly; it does not modify mapping assertions.
- A **superseded assertion** or **superseded mapping set** is retained historically but no longer participates in the default active overlay. Supersession is not a review status.

## 3. Architectural principles

1. Taxonomic classifications, canonical Registry concepts, and phylogenetic hypotheses remain independent data structures.
2. Mapping assertions connect a Registry `TaxonomicConcept` to a node in a specific phylogenetic hypothesis. They do not modify, merge, or redefine phylogenetic topology.
3. Mapping assertions are independent of any particular classification version. Classifications can supply context for membership and assessments but do not restrict assertion membership.
4. Source assertions, canonical mapping assertions, and review assessments remain distinguishable.
5. Competing assertions, uncertainty, and disagreement remain visible. Consumers must not silently resolve or combine them.
6. Matching names, classification descendants, node labels, or a calculated MRCA do not by themselves establish clade correspondence.
7. Mapping an individual concept to a node does not by itself establish complete biological membership of a larger group.
8. A mapping-set version selects one phylogenetic hypothesis and one exact phylogenetic dataset version. It does not merge hypotheses or mapping sets.
9. Independent classification navigation and taxonomy-to-phylogeny navigation require explicit correspondence records. A concept may map to a terminal, a clade, several nodes, or no node in a particular hypothesis. A node may have no taxonomic counterpart.

The optional taxonomic reference permitted by Phylogeny Data Contract §8 is not a mapping assertion and does not establish a reviewed correspondence. A mapping assertion remains a separate record with its own relationship type, status, evidence, and provenance.

## 4. Identity and references

Persistent internal record IDs follow Shared Data Conventions v1.0: opaque, permanent UUIDv4 values in the shared typed format `pe:<record-type>:<UUIDv4>`. Human-readable labels and provider identifiers are not internal IDs.

This contract uses the following record types:

| Record | Typed ID prefix | Purpose |
| --- | --- | --- |
| Mapping set | `pe:taxonomy-phylogeny-mapping-set:` | Stable identity for a mapping-set series tied to one hypothesis |
| Mapping-set version | `pe:taxonomy-phylogeny-mapping-set-version:` | Versioned mapping-set state; immutable once published |
| Mapping assertion | `pe:taxonomy-phylogeny-mapping:` | One concept-to-node assertion |
| Assertion review event | `pe:taxonomy-phylogeny-review-event:` | Append-only status assignment or review change |
| Assertion supersession | `pe:taxonomy-phylogeny-assertion-supersession:` | Recorded predecessor/successor assertion relationship |
| Mapping-set status event | `pe:taxonomy-phylogeny-set-event:` | Append-only mapping-set lifecycle event, including withdrawal or reinstatement |
| Mapping-set supersession | `pe:taxonomy-phylogeny-set-supersession:` | Recorded replacement relationship between mapping sets |
| Coverage assessment | `pe:taxonomy-phylogeny-coverage:` | Version-pinned mapping-coverage result |
| Monophyly assessment | `pe:taxonomy-phylogeny-monophyly:` | Version-pinned monophyly result |

These are record-type tokens under Shared Data Conventions. Referenced Registry concepts use their `TaxonomicConcept` IDs; referenced hypotheses and nodes use the typed identities defined by the Phylogeny Data Contract. Evidence items are assertion-local and need not have independent IDs.

Every internal reference must resolve against the exact Registry snapshot, phylogenetic dataset version, or other declared context in which it is used. Node IDs are interpreted only within their hypothesis. Provider-native identifiers remain external references with provider and release context.

## 5. Mapping assertion model

Every mapping assertion must target exactly:

- One canonical Registry `TaxonomicConcept`.
- One `PhylogeneticHypothesis`.
- One node belonging to that hypothesis.
- One relationship type from §6.

An assertion must have a stable typed ID and preserve, as applicable:

- The typed concept, hypothesis, and target-node IDs.
- Its relationship type and current review status, derived from review history.
- Its mapping-set membership and exact version context.
- Creation method, creator or responsible process, and ISO 8601 UTC creation timestamp.
- Modification metadata derived from subsequent events and mapping-set versions; a published assertion has no mutable modification timestamp.
- Creation provenance.
- Assertion-local evidence items and curator rationale where required.
- Append-only review history and any supersession references.
- Modification history through later events or mapping-set versions.

A published mapping-set version records the exact assertion contents, included review events, and assertion memberships it contains. Published assertions and their histories are not modified in place. A corrected target, concept, hypothesis, relationship type, or rationale that changes the assertion's meaning requires a successor assertion with an explicit supersession link.

Mapping assertions are not classification placements, membership assertions, source-to-subject mappings, or phylogenetic topology records.

## 6. Relationship types

The initial relationship-type vocabulary is:

| Type | Meaning | Permitted target |
| --- | --- | --- |
| `terminal_representation` | A sampled phylogenetic terminal represents the taxonomic concept under the stated evidence and scope. It does not imply that all biological members of the concept were sampled. | Terminal node only |
| `clade_correspondence` | The clade defined by an internal node corresponds to the concept's circumscription under the stated evidence and scope. | Internal node only |
| `node_association` | A stated, general association between the concept and a phylogenetic node without asserting terminal representation or clade correspondence. | Terminal or internal node |

These types are not interchangeable. `terminal_representation` is invalid for internal nodes, including sampled ancestors. `clade_correspondence` is invalid for terminal nodes. A one-node hypothesis has a terminal root and therefore cannot be the target of `clade_correspondence`.

An accepted `node_association` establishes only the stated association. Its assertion must state the basis and intended meaning of the association; it does not imply terminal representation, clade correspondence, exact circumscription equivalence, or monophyly.

## 7. Multiplicity, conflicts, and duplicates

The following multiplicities are permitted within one hypothesis and mapping set:

- One concept may have multiple assertions and may map to multiple nodes.
- Multiple concepts may map to the same node.
- One concept/node pair may have assertions with different relationship types.
- Multiple independent assertions with the same concept, node, and relationship type may coexist when their evidence or provenance is distinct.

Do not automatically merge or select among these assertions. Potentially conflicting accepted assertions remain available and must be flagged for inspection. A conflict flag is not a rejection, a structural error, or a rule for choosing one assertion over another.

Validation must detect exact accidental duplicates within a mapping-set version. For duplicate detection, compare the assertion's substantive fields, including its concept, hypothesis, node, relationship type, creation method, evidence, rationale, and provenance, while disregarding the record ID, event timestamps, and review-history IDs. Distinct evidence or creation provenance identifies independent assertions rather than duplicates. Duplicate detection must not silently merge or delete records.

Conflicting accepted assertions may be published. Their differences, evidence, provenance, and review histories must remain inspectable.

## 8. Concept lifecycle compatibility

Mapping assertions may reference Registry concepts in any of the Registry lifecycle states `active`, `provisional`, or `deprecated`. Registry lifecycle state and mapping-assertion review status are independent.

Creating a new assertion for a deprecated concept requires explicit justification and human review. Existing historical assertions referencing deprecated concepts remain valid references in their pinned Registry snapshots.

A `replaced_by` relationship does not transfer mapping assertions. Any assertion for a replacement concept requires an explicit new mapping assertion, its own evidence and review, and a published mapping-set version.

A concept need not appear in the classification release used for a coverage assessment. Its absence from that release does not invalidate the concept, its mapping assertion, or the mapping set.

## 9. Review status and history

Every assertion has an explicit initial review status from this vocabulary:

| Status | Meaning |
| --- | --- |
| `accepted` | A human reviewer accepts the assertion as supported for its stated relationship and scope. This is not a claim of universal scientific certainty. |
| `provisional` | The assertion is plausible but remains tentative or awaits further review. |
| `unresolved` | Available evidence does not establish whether the assertion is supported. |
| `rejected` | A reviewer rejects the assertion as stated. This is not an accepted assertion of the opposite relationship. |

Creation method does not determine review status. An accepted assertion requires an explicit human review event; automated generation or import alone cannot establish acceptance.

The initial status is recorded by an append-only review-history event. Each subsequent status change, including reconsideration of a rejected assertion, creates another event recording the new status, reviewer, ISO 8601 UTC timestamp, and rationale where applicable. The current status is derived from the latest applicable event; a mutable status field must not replace the history.

Review status may change in either direction. Earlier statuses and decisions remain recoverable in mapping-set versions that pin them. A supersession relationship does not erase or change an assertion's review history.

A review event that changes the effective status of an assertion in a published mapping set is included in a new mapping-set version. Earlier published versions retain their original review history and effective status.

## 10. Creation methods and rationale

The initial creation-method vocabulary is:

- `manual`
- `automated`
- `imported`

Each assertion identifies its creation method and appropriate creator or responsible process. Automated creation records the relevant algorithm or process and version. Imported creation records the source and import context. Creation provenance follows Shared Data Conventions v1.0.

Manual assertions require a concise curator rationale. Automated and imported assertions require appropriate generation or import provenance. A rationale may be added during subsequent review. Manual assertion creation is permitted even when no automated candidate exists.

Automated candidate generation may use names, identifiers, and structural comparisons between classification descendants and phylogenetic descendants. It may propose any relationship type in §6, but matching names or structural similarity never establishes acceptance automatically. Clade correspondence requires explicit human review. Rejected candidates remain in history and are excluded from ordinary active suggestions by default.

Creation metadata and review history must distinguish a source assertion, a generated or imported candidate, and the CladoVision mapping assertion. This contract defines no confidence score.

## 11. Evidence

Evidence is assertion-local in v1.0. Do not create a separate evidence registry or reusable evidence-record system under this contract.

An assertion may contain multiple evidence items. Each item records, where applicable:

- Evidence type and role.
- Source reference and locator.
- Description or contextual notes.

The initial evidence-role vocabulary is exactly:

- `supporting`
- `conflicting`
- `contextual`

The initial evidence-type vocabulary is:

- `source_taxonomic_record`
- `source_phylogenetic_record`
- `published_literature`
- `molecular_evidence`
- `morphological_evidence`
- `fossil_evidence`
- `expert_assessment`
- `structural_comparison`
- `name_match`
- `other`

The evidence-type vocabulary is extensible through a versioned contract or vocabulary revision. A published mapping-set version pins the exact version used; new types must not be introduced silently.

An evidence item of type `other` requires a description. Evidence items must contain enough information to identify and revisit their basis. Provide source references and locators where applicable; a documented description is acceptable when they do not apply.

A formal evidence item is not required for every assertion at creation. Manual assertions instead require the rationale in §10. Evidence alone does not determine review status. Evidence with role `conflicting` may coexist with an accepted assertion when the review event explains how it was considered.

## 12. Assertion supersession

An assertion may be superseded by one or more successor assertions. The supersession record identifies the predecessor, successor, reason, and provenance. Supersession links are explicit, resolvable, append-only, and must not form cycles.

The predecessor and its complete review history remain unchanged and accessible. Superseded assertions are excluded from the default active overlay but remain available in history. Supersession is separate from review status; a superseded assertion may retain any historically applicable review status.

## 13. Mapping sets and versioning

A `MappingSet` is a first-class record grouping assertions for exactly one phylogenetic hypothesis. It may contain multiple concepts and multiple assertions. All assertions in a set refer to its hypothesis. Changing the hypothesis requires a distinct mapping set; a relationship between the old and new sets may be recorded under §13.4.

A mapping set has:

- A permanent typed identity and human-readable title.
- Description and curator notes.
- Creator and ISO 8601 UTC creation timestamp.
- Its one hypothesis identity.
- Version history and mapping assertions.
- Explicit dependency pins for each published version.
- Lifecycle history and applicable supersession relationships.

Each `MappingSetVersion` has a permanent typed identity and is an immutable snapshot when published. A published version pins exactly one of each:

1. Exactly one Phylogeny Data Contract dataset version, representing the mapping set's hypothesis.
2. Exactly one Canonical Registry version, identified by its immutable Registry snapshot and the dataset/schema version it represents.
3. Shared Data Conventions version.

The mapping-set version records its schema and exact normative contract versions, including this Mapping Contract version, as publication metadata. A Classification release is not a mapping-set dependency and does not restrict which assertions the set may contain. Assessments that use a Classification release pin it separately under §§16–17.

A mapping set must contain at least one assertion to be published. Publication does not require any accepted assertions. A set containing only provisional, unresolved, or rejected assertions may be published if structural, referential, provenance, and integrity validation passes.

### 13.1 Mapping-set lifecycle

A mapping set has one lifecycle state:

- `in_preparation`: The set has not yet been published.
- `published`: The set has exactly one designated current published version.
- `superseded`: The set as a whole has been replaced by another mapping set.
- `withdrawn`: The set has been withdrawn from current use.

Mapping-set versions do not have lifecycle states independent of their mapping set. An unpublished version is preparation content; a published version is an immutable snapshot governed by Shared Data Conventions v1.0.

While a set is `published`, a candidate next version may be prepared without changing the set's lifecycle state or current version. Publishing it automatically supersedes the previous current version for current-version selection; the previous version remains unchanged as an immutable historical snapshot, and the set remains `published`. This does not assign the previous version an independent lifecycle state.

A set in `in_preparation`, `superseded`, or `withdrawn` state has no current published version. Superseding a set as a whole requires the explicit relationship in §13.4.

Corrections and additions to published content require a new mapping-set version. Titles, descriptions, and curator notes may change between versions without changing the stable mapping-set identity.

Withdrawal applies to the mapping set, requires a recorded reason, and removes its current-version designation without changing any version record. Reinstatement also applies to the mapping set and requires an explicit lifecycle event followed by publication of a new version. A withdrawn or superseded historical version must not be reactivated or modified.

### 13.2 Classification and assessment dependencies

Classification versions provide context for coverage, monophyly, and exploration; they do not restrict assertion membership. Assertions for concepts absent from a selected Classification release remain valid.

Each coverage or monophyly assessment records its exact Classification release where one is used. A change to that release may make an assessment stale but does not change the mapping-set version or any assertion.

### 13.3 Version history and immutability

The identity, publication, immutability, and historical-retention mechanics for mapping-set versions follow Shared Data Conventions v1.0. This contract defines their mapping-specific contents, dependency pins, and interactions with the mapping-set lifecycle.

### 13.4 Mapping-set supersession

A mapping set may be superseded by another mapping set through an explicit, independently identifiable relationship recording the predecessor, successor, reason, and provenance. Supersession is many-to-many and may cross hypothesis or collection boundaries. A supersession relationship does not transfer assertions, dependencies, or review decisions between sets.

## 14. Dependency changes and migration

Published mapping-set versions remain valid against their exact pinned dependencies when newer versions become available. A new phylogenetic dataset version, Registry snapshot, or Shared Data Conventions version does not silently alter an existing mapping.

Migration requires preparation and publication of a new mapping-set version. The migration record identifies the changed dependencies, potentially affected assertions, preparation method, and review requirements. A migration process may flag mappings for review or generate candidates; it must not automatically accept or transfer them.

Never automatically transfer an assertion to a Registry concept connected by `replaced_by`. Do not assume that a stable node ID guarantees unchanged clade meaning after a topology or dataset-version change. A changed Classification release affects assessments and projections that use it, not assertion membership.

Old mapping-set versions and assessments remain accessible for reproducibility.

## 15. Validation and publication

Publication requires structural, referential, provenance, and integrity validation to pass. Scientific uncertainty is permitted; structural invalidity is not.

Validation must check:

- Typed UUIDv4 identities, record types, and uniqueness.
- Exactly one concept, hypothesis, node, and relationship type per assertion.
- Concept resolution in the pinned Registry snapshot and node resolution in the pinned phylogenetic dataset version.
- Agreement between the mapping-set hypothesis, pinned phylogenetic dataset version, assertion hypothesis IDs, and target-node hypothesis scope.
- Relationship-type/target-node combinations under §6.
- Explicit initial status and valid, append-only review history; accepted assertions have a human review event.
- Required creation provenance, manual rationale, and evidence-item requirements under §§10–11.
- Exact dependency identification for each published mapping-set version.
- At least one assertion in a published mapping-set version.
- Detection of accidental exact duplicate assertions under §7.
- Valid and acyclic assertion and mapping-set supersession references.
- Mapping-set membership and hypothesis identity consistency.
- Content-integrity information and exact immutable inputs.

Potentially conflicting accepted assertions must be flagged for inspection, not automatically rejected or resolved. A mapping set must not be rejected solely because assertions are unresolved, provisional, rejected, or conflicting. Validation reports and publication records retain the exact inputs and rules used.

## 16. Coverage assessments

Coverage is a mapping-set-level assessment, not a property repeated on every assertion. Each `MappingCoverageAssessment` identifies:

- Exact mapping-set version.
- Exact Classification release, when used.
- Exact phylogenetic dataset version and the Registry snapshot pinned by the mapping-set version.
- Exact Registry snapshot pinned by the Classification release when it differs from the mapping set's Registry snapshot.
- Declared scope and expected universe.
- The membership basis and criteria used to define that universe.
- Coverage result, assessment timestamp, methodology, and relevant provenance.
- Any limitations and the evidence or records used.

Any external membership dataset or derived membership output used to define the assessment universe must also be pinned by its exact identity and version.

Member-level coverage is determined by the relationship type:

| Relationship type | Member-level coverage effect |
| --- | --- |
| `terminal_representation` | Counts for its mapped member when accepted, non-superseded, and otherwise valid and applicable to the assessment. |
| `clade_correspondence` | Establishes group-level correspondence, but does not by itself count every descendant as individually represented. |
| `node_association` | Does not count; association alone does not establish member representation. |

A clade correspondence may be reported separately as a group-level result. It must not be projected onto descendants to inflate member-level coverage. A node association likewise does not establish member representation.

Coverage assessments use these values:

| Value | Meaning |
| --- | --- |
| `complete` | Every member in the declared scope is represented under the relationship-type rules above, with no known unrepresented or unresolved members. |
| `partial` | One or more known members in the declared scope lack an applicable accepted `terminal_representation` under the relationship-type rules above. |
| `unknown` | Available information is insufficient to determine the declared scope or its mapping coverage reliably. |

`complete` never implies complete representation of all global extant or extinct members unless that is explicitly the declared scope. When a scope uses Classification descendants, the assessment identifies the exact Classification release and treats the result as a classification-descendant projection, not as proof of biological membership. Claims about biological membership require the applicable explicit membership assertions or documented derivation and pinned inputs.

For members considered in an assessment, distinguish:

- `represented`: At least one applicable accepted, non-superseded, otherwise valid `terminal_representation` represents the member for the stated assessment.
- `unrepresented`: No such accepted `terminal_representation` applies and no applicable provisional or unresolved `terminal_representation` is pending; an accepted `clade_correspondence` or `node_association` does not change this member-level result. This is an assessment result, not a mapping assertion.
- `unresolved`: One or more applicable provisional or unresolved `terminal_representation` assertions remain, and no accepted `terminal_representation` resolves the member-level requirement.

These per-member outcomes describe assessment coverage; they are not mapping-assertion review statuses. Any independent membership data used as an assessment input is pinned separately from mapping-set dependencies.

If accepted and unresolved `terminal_representation` alternatives coexist for a member, report its accepted representation and preserve the unresolved alternatives for inspection. An assessment must not hide competing assertions or treat `clade_correspondence` or `node_association` as individual representation. Recalculate when relevant mapping, Classification, Registry, or phylogenetic inputs change. Preserve prior assessments and mark affected results stale rather than presenting them as current; `stale` is not a coverage value.

## 17. Monophyly assessments

Monophyly is assessed independently of coverage. Each `MonophylyAssessment` pins the exact mapping-set version, Classification release when used, phylogenetic dataset version, Registry snapshot or snapshots used, declared scope and membership basis, method, result, timestamp, provenance, and history. Any external membership dataset or derived output used is also pinned by exact identity and version.

Assessment state is one of:

- `not_calculated`: No result has been calculated for the pinned inputs.
- `resolved`: The evidence and method support one of the defined monophyly results.
- `unresolved`: The assessment cannot reliably determine the result from the available membership and phylogenetic evidence.

These assessment states are distinct from mapping-assertion review status.

A `resolved` assessment has exactly one result:

- `monophyletic`
- `non_monophyletic`

Report `monophyletic` only when mapped membership and supporting evidence establish the conclusion and relevant missing or uncertain members cannot invalidate it. Report `non_monophyletic` when mapped membership demonstrably spans separate lineages. Report `unresolved` when missing or uncertain membership prevents a reliable conclusion.

Do not infer monophyly merely because currently mapped terminals form a clade. An MRCA is not proof of monophyly. A partially covered group may still be assessed as monophyletic if the method and evidence support that conclusion despite the unmapped members.

A relationship type or review status does not itself create or replace a monophyly assessment. Assessments become stale when relevant mapping, Classification, Registry, or phylogenetic inputs change. Preserve prior assessments with their exact inputs and history.

## 18. Overlay interpretation and exploration

Overlay behavior is a normative interpretation of pinned mapping data, not a detailed user-interface specification. An overlay uses one selected mapping-set version and its pinned phylogenetic dataset version. Independent mapping sets or hypotheses must not be silently combined.

### 18.1 Default status participation

- `accepted`: Include in the default overlay when the assertion is not superseded.
- `provisional`: May be displayed with a distinct, explicitly non-accepted treatment.
- `unresolved`: Inspectable but not highlighted as established correspondence.
- `rejected`: Excluded from the ordinary overlay by default but inspectable in history.
- `superseded`: Excluded from the default active overlay but historically accessible.

### 18.2 Taxonomy-to-phylogeny projection

When a user selects a concept or Classification entry:

1. Identify the selected concept directly. When the selection is a Classification entry or includes a descendant scope, resolve that entry and its descendants using the exact selected Classification release.
2. Resolve those concepts against assertions in the exact selected mapping-set version.
3. Highlight each applicable accepted terminal representation, clade correspondence, or node association according to its relationship type.
4. Preserve multiple mappings, competing accepted assertions, and applicable provisional or unresolved assertions for inspection. Where a pinned coverage assessment is available, expose `unrepresented` and `unresolved` outcomes according to §16's relationship-type rules, and expose conflicting membership information rather than hiding it.

A concept with accepted assertions to multiple nodes highlights all of them. Do not silently select one. A concept need not occur in the selected Classification to have a direct mapping assertion or to be inspected directly.

Multiple taxonomic selections may be combined in one overlay. Each selection retains its identity and membership even when highlights overlap.

Classification-descendant projection does not by itself establish biological membership. The overlay must distinguish descendant-based selection from explicit or derived biological membership under Classification Contract v1.7.

### 18.3 Relationship-specific highlighting and MRCA

An accepted `terminal_representation` highlights its mapped terminal. An accepted `clade_correspondence` highlights the full descendant clade defined by its internal target node by default; terminals in that clade remain separately inspectable. This visual highlight does not individually represent those descendants for member-level coverage under §16. An accepted `node_association` highlights the associated node only and does not imply a terminal or descendant-clade highlight or establish member-level coverage.

Generic clade highlighting is independent of taxonomy-to-phylogeny mappings. A user may select any internal phylogenetic node and highlight its descendants; a mapping overlay may reuse this operation for an accepted `clade_correspondence`.

If no accepted `clade_correspondence` applies but multiple accepted terminal mappings are available, an application may calculate and offer an optional MRCA projection. An MRCA projection is a calculated visualization operation, not a mapping assertion. It does not establish clade correspondence or monophyly, and must not imply that all intervening descendants belong to the concept. For non-monophyletic groups, highlight actual mapped members rather than treating their MRCA as a corresponding clade.

Mapped-terminal highlighting, accepted clade highlighting, provisional assertions, general node associations, and MRCA projections must remain distinguishable with a consistent legend.

### 18.4 Bidirectional inspection

The mapping data supports:

- **Taxonomy to phylogeny:** Inspect mapped nodes and terminals for a selected concept or Classification entry.
- **Phylogeny to taxonomy:** Inspect concepts and mapping assertions associated with a selected node, plus their placements in available Classification releases.

The active Classification release controls the main classification-based projection. Selecting a phylogenetic node exposes its associations across available Classification releases by default. Internal nodes may have no taxonomic mapping.

Inspecting an assertion exposes its concept, target hypothesis and node, relationship type, review status and history, evidence, creation method, and provenance.

### 18.5 Navigation between independent structures

Direct switching between independent taxonomic classifications or between a classification and a phylogenetic hypothesis must use explicit, exact correspondences. An exact correspondence requires an applicable human-accepted assertion and relationship scope appropriate to the destination element. Candidate, provisional, unresolved, rejected, synonym-only, and weak node-association evidence may be inspectable but may not qualify for direct navigation.

When no exact correspondence exists, a user may be offered two optional navigation choices:

- A nearest matching ancestor in the destination structure.
- A nearest matching descendant in the destination structure.

The application must not select between those choices automatically. If multiple descendant matches are equally close, they must remain alternatives rather than an arbitrary winner. If neither fallback exists, the application must not invent a destination node.

Each independent structure retains its own most recently visited node. Returning restores that node and, where practical, the structure-specific viewport and visibility state.

This navigation behavior does not make two hierarchies equivalent. Terminal representation, clade correspondence, and node association remain distinct. Navigation must never merge classifications or force a phylogenetic hypothesis to reproduce a classification.

## 19. Saved overlays and explicit exclusions

This contract does not define ownership or storage of saved overlay configurations. Those configurations belong to the future Collection and Annotation layer. That layer should be able to preserve selected concepts, exact Classification, mapping-set, and phylogenetic versions, selected hypothesis, display modes such as clade highlighting or MRCA projection, and relevant selections and filters. Saved configurations remain pinned to their original versions; updating one requires an explicit action, and the original remains reproducible.

This v1.0 contract does not introduce:

- Confidence scores.
- A separate reusable evidence registry.
- Edge or branch mapping targets.
- Automatic mapping transfer across Registry concept replacements.
- Automatic mapping transfer across changed phylogenetic topologies.
- Automatic acceptance based on names or structural similarity.
- A unified taxonomy/phylogeny hierarchy.
- A full collection, bookmark, or graph-annotation model.
- Mapping assertions for informal biological groupings.

Classification Contract v1.7 §14.5 also describes overlay relationships for informal biological groupings. Those relationships are outside this contract's taxonomic-concept scope and remain an explicit cross-contract coverage gap; this contract does not redefine or reject the Classification Contract's broader overlay model.

## 20. Compatibility and contract boundaries

This contract does not make taxonomy dependent on a phylogenetic hypothesis or make phylogeny dependent on a selected Classification release. A mapping set pins one hypothesis version; an assessment or projection separately pins any Classification release it uses.

The current [repository architecture](../ARCHITECTURE.md) and [data policy](../DATA_POLICY.md) use legacy `tax_` identifiers, while the normative Registry and Phylogeny contracts use typed UUIDv4 IDs. Compatibility and any migration of legacy data require a separate approved plan. This contract does not imply runtime support or authorize migration.

The byte-level hash input for multi-file or structured content remains governed by the applicable dataset or schema artifact under Shared Data Conventions v1.0 §11. This contract does not introduce a competing hash-serialization rule.

## 21. Governing principle

Taxonomic concepts, classifications, and phylogenetic hypotheses remain distinct. Mapping assertions make their relationships explicit, typed, evidence-backed, reviewable, versioned, and reversible through history without altering either underlying hierarchy.

**Map explicitly. Preserve competing interpretations. Pin exact inputs. Keep topology unchanged.**

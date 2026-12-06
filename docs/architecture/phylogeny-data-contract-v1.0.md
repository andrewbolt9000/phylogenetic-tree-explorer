# CladoVision Phylogeny Data Contract v1.0

**Status:** Architectural candidate — pending review  
**Version:** 1.0  
**Normative dependencies:** CladoVision Shared Data Conventions v1.0; CladoVision Canonical Registry Contract v1.0

## 1. Purpose and scope

This contract defines the data model and publication requirements for phylogenetic hypotheses and the immutable datasets that represent them.

A `PhylogeneticHypothesis` is an independently identifiable evolutionary interpretation of topology and, where applicable, temporal interpretation. Different evolutionary topologies constitute separate hypotheses. Different temporal interpretations may also constitute separate hypotheses when they represent genuinely different evolutionary interpretations. Multiple estimates from studies evaluating the same hypothesis may coexist as alternative measurement records within it; conflicting estimates alone do not automatically require a new hypothesis.

A `PhylogenyDatasetVersion` is a versioned representation of one hypothesis. A version under preparation becomes a published, immutable representation when it passes publication requirements. A new dataset version does not, by itself, create a new hypothesis. Dataset versions preserve the distinction between the underlying hypothesis, the representation prepared for publication, and the sources and decisions used to produce it.

This contract covers topology, node and edge identities, sampled entities, optional taxonomic references, branch measurements, node-age estimates, source-to-prepared mappings, provenance, validation, and publication. It does not infer a topology or establish that a taxonomic concept corresponds to a phylogenetic clade.

## 2. Scope and rooted-tree policy

A hypothesis may cover any evolutionary scope, from a small group to a broad portion of the tree of life. The scope and sampling of each hypothesis must be stated.

For v1.0, each hypothesis and each dataset version representing it must contain exactly one root. This is a deliberate scope decision for this phylogeny contract, not a universal statement about phylogenetic data. It does not change the forest model or root policies of classification datasets.

Polytomies and unresolved relationships must be preserved. The contract does not require binary branching and does not silently resolve an unresolved relationship.

Different hypotheses must remain separately identifiable and selectable; their topologies and genuinely distinct evolutionary interpretations must not be silently merged or substituted for one another. Within one hypothesis, estimates from different studies may coexist as independent records, including when they conflict. Conflicting estimates alone do not automatically require a separate hypothesis.

## 3. Core identity model

Persistent internal IDs follow Shared Data Conventions v1.0: opaque, permanent UUIDv4 values in the shared typed format `pe:<record-type>:<UUIDv4>`. Provider-native IDs remain external references with their provider, record-type, source-release, and snapshot context.

The phylogeny data model uses these record types:

| Record | Typed ID prefix | Identity and scope |
| --- | --- | --- |
| Phylogenetic hypothesis | `pe:phylogeny-hypothesis:` | One independently identifiable evolutionary interpretation |
| Phylogeny dataset | `pe:phylogeny-dataset:` | A maintained dataset series representing a hypothesis |
| Phylogeny dataset version | `pe:phylogeny-dataset-version:` | One dataset-version record, linked to one hypothesis; its published content is immutable |
| Phylogenetic node | `pe:phylogeny-node:` | A node identity scoped to one hypothesis |
| Phylogenetic edge | `pe:phylogeny-edge:` | A direct parent-child relationship identity scoped to one hypothesis |
| Sampled entity | `pe:sampled-entity:` | A specimen, population, sample, or other sampled entity in the separate Sampled Entity Registry |
| Sampled-entity association | `pe:sampled-entity-association:` | An association between a sampled entity and a node in a hypothesis dataset version |
| Branch measurement | `pe:branch-measurement:` | One independent measurement record associated with an edge in a dataset version |
| Node-age estimate | `pe:node-age-estimate:` | One independent age-estimate record associated with a node in a dataset version |
| Source-to-prepared mapping | `pe:phylogeny-source-mapping:` | A mapping between source topology records and prepared records or paths |
| Preparation process | `pe:phylogeny-preparation:` | A record of a preparation process and its inputs, outputs, method, and execution context |
| Dataset status event | `pe:phylogeny-status-event:` | An append-only dataset-version lifecycle status change |

These are record-type tokens under the Shared Data Conventions; they do not replace its identity rules. Each persistent record has an independently referenceable identity where required. Human-readable version labels, provider IDs, names, and source labels are not internal IDs.

Node and edge identities are scoped to a hypothesis; they must not be treated as globally equivalent across hypotheses. Preserve a node or edge identity across dataset versions of the same hypothesis when the underlying entity or relationship remains identifiable. If identity is uncertain, assign a new ID and preserve historical links or source mappings where appropriate rather than asserting continuity without evidence.

Schema version, dataset identity, dataset-version identity, hypothesis identity, immutable snapshot identity, and provider-native source release are distinct. Dataset versions must pin their exact schema and source versions.

## 4. Nodes and edges

A node represents a position in a hypothesis's topology. An edge represents exactly one direct parent-child relationship in a dataset version. Store node and edge records separately; edges are the authoritative representation of parentage.

Edges are structurally directed from parent to child regardless of visual orientation. The root has no incoming edge. Every other node has exactly one incoming edge. A node may have zero, one, or multiple outgoing edges; polytomies are permitted.

Structural role is distinct from terminal representation and sampled-entity association. A terminal has no child nodes; an internal node has one or more child nodes. The root is identified by the rooted topology. A sampled ancestor is a sampled entity associated with a node that also has descendants. Such a node may have one or multiple children; sampled ancestors do not require unary nodes, and not every unary node is a sampled ancestor.

Meaningful unary internal nodes are permitted when supported by the source topology or scientific interpretation. Do not remove a unary node automatically merely because it has one child. Any suppression during preparation must follow the source-to-prepared mapping and provenance requirements in §§15–16.

The root may also be terminal in a one-node hypothesis. A sampled-entity association does not, by itself, turn a node into a terminal or internal node.

## 5. Structural validation

Every dataset version must satisfy all of the following:

- It identifies exactly one hypothesis and uses valid, unique typed UUIDv4 identities within their declared record types and hypothesis scopes.
- It has exactly one root and no incoming edge to that root.
- Every non-root node has exactly one parent.
- The directed topology contains no cycles.
- Every node is reachable from the root.
- Every edge references valid nodes in the same hypothesis and dataset version.
- Every edge represents one direct parent-child relationship.
- Node and edge IDs are used consistently with their hypothesis scope.

Polytomies and meaningful unary internal nodes are valid. A unary node is not, by itself, evidence of a sampled ancestor or a reason to suppress it. A sampled ancestor is valid when a sampled entity is associated with a node that has descendants; it does not violate the root or parent rules. Any suppression during preparation must be documented and traceable under §§15–16.

Structural errors block publication. Dataset warnings, missing measurements, or incomplete temporal coverage do not waive structural requirements.

## 6. Terminal representations

Keep structural role, terminal representation type, optional taxonomic association, sampled-entity associations, and original source identity or label distinct.

A terminal representation may describe, for example, a species, subspecies, higher taxon, specimen, population, individual sample, sequence sample, fossil specimen, or unresolved source label. This list is illustrative, not a restrictive universal enumeration. Preserve a source-defined representation type and its original label where available.

A terminal need not have an optional taxonomic association or sampled-entity association. Conversely, an internal node may have sampled-entity associations, including when it represents a sampled ancestor.

## 7. Sampled Entity Registry

This contract defines a logical Sampled Entity Registry, represented as versioned data records and independent of the Canonical Taxonomic Registry. It owns permanent identities and applicable provenance for specimens, populations, samples, and other sampled entities. Its v1.0 responsibility is identity and provenance only; it is not a backend service, a comprehensive specimen database, or a replacement for museum, sequence, or biodiversity databases.

A sampled entity may occur in multiple hypotheses. Each hypothesis dataset version owns its own independently identified association records between sampled entities and nodes. A node may have zero, one, or multiple such associations. An association in one hypothesis does not imply an association in another.

These sampled-entity-to-node associations describe representation in a hypothesis; they are not taxonomy-to-phylogeny correspondence assertions.

A sampled-entity record may include, where available and applicable:

- An optional age and its meaning, source, and provenance.
- An optional typed reference to a Canonical Registry taxonomic concept.
- Provider or collection source identifiers as external references.
- Original source labels.
- A source-defined entity type.
- Provenance under Shared Data Conventions v1.0.

Sampled-entity age is not a node-age estimate or a divergence-time estimate. Missing optional information follows the shared null, omission, and empty-collection conventions.

## 8. Taxonomic references

A phylogenetic node may optionally reference a Canonical Registry `TaxonomicConcept` using its typed registry identity, including for an internal node where appropriate.

Such a reference does not establish topology, monophyly, exact equivalence, or a reviewed correspondence between the concept and a node or clade. This contract does not define taxonomy-to-phylogeny link assertions, their evidence or review statuses, correspondence types, or overlay behavior. Those responsibilities belong to the separate Taxonomy–Phylogeny Mapping Contract.

## 9. Branch measurements

Branch measurements are optional. A valid phylogeny may contain no branch measurements. Do not model branch length as one universal scalar.

An edge may have multiple independently identified, typed measurement records, including genetic distance, elapsed time, and other source-defined measurements. Each available value preserves its measurement kind, value, unit, interpretation, source, method, uncertainty where available, and provenance. Distinct measurement kinds and estimates must not be conflated.

Distinguish source-provided measurements from derived measurements. An unavailable measurement is not a zero value; absence of a measurement record means no measurement value is provided for that edge in that dataset version. Preserve an explicit source statement of unavailability when present.

Do not introduce a dedicated branch-support model in v1.0. Preserve source branch-support data where available and permitted as source data without assigning it unsupported semantics.

## 10. Node-age estimates

Represent divergence-time estimates as independently identified records associated with nodes. A node may have multiple estimates, and estimates may be absent, including for terminal nodes.

Each estimate preserves, where available:

- The original source value and unit.
- The normalized value and unit used by the application.
- Source and estimation method.
- The statistic represented by the estimate, where specified.
- The uncertainty value or representation and its source-defined type.
- Provenance and source context.

Normalize node-age values to millions of years ago (`Ma`) for runtime use while retaining the original source representation. Do not infer uncertainty, source, method, or precision that was not reported. A node-age estimate is not an estimate of taxon origin or first fossil occurrence.

Multiple estimates from studies evaluating the same hypothesis remain independent records within that hypothesis, even when their values conflict. Such conflict alone does not require a separate hypothesis; genuinely different temporal interpretations may be represented as separate hypotheses under §§1–2.

## 11. Preferred and alternative estimates

A dataset preparation may designate a preferred branch measurement or node-age estimate for a stated scope or use. A preference is a preparation-time selection, not an assertion of universal scientific superiority.

A published preference identifies the selected measurement or estimate record, its selection method, and rationale. The selection is part of the immutable dataset version. Alternative records remain independently available and are not overwritten or removed by the preference. A preference among estimates from studies evaluating the same hypothesis does not, by itself, create a separate hypothesis.

If no preferred record is designated, consumers must not arbitrarily select one as though it were preferred. User display choices do not modify published data or preference records.

## 12. Uncertainty and conflicting estimates

Preserve uncertainty types as reported, including:

- Point estimates without reported uncertainty.
- Minimum-maximum ranges.
- Confidence intervals.
- Credible intervals.
- Other source-defined uncertainty representations.

The source representation and uncertainty type must remain distinguishable. Do not reinterpret one uncertainty type as another without a documented transformation that preserves the original representation.

Conflicting estimates remain independent records. Do not silently average, reconcile, or discard them, and do not require a separate hypothesis solely because estimates conflict. A separate hypothesis is appropriate when it represents a genuinely different evolutionary interpretation, not merely an alternative estimate. Any preferred selection follows §11 and does not eliminate alternatives.

## 13. Derived measurements

A derived measurement identifies its derived status, calculation method, input measurement records, relevant assumptions, and applicable method or software version. Its provenance and execution context follow Shared Data Conventions v1.0.

Edge elapsed time may be calculated from parent and child node-age estimates when the estimates and their interpretation support that calculation. The preparation record must identify the inputs and method. Do not calculate unsupported values or invent uncertainty ranges.

Derived records remain distinct from original source measurements and must not overwrite them. A transformation does not itself constitute a human review decision.

## 14. Temporal coverage

Each dataset version must document its declared temporal scope and the criteria used to determine coverage within that scope, including when no node-age estimates are provided. Describe dataset-level temporal coverage with these states:

- `none`: No node-age estimates are provided within the declared scope.
- `partial`: Node-age estimates are provided for some, but not all, of the declared applicable scope.
- `comprehensive`: Node-age estimates are provided throughout the declared applicable scope under the stated coverage criteria.

These states describe estimate availability relative to the declared scope and criteria, not uniformity of precision, certainty, or scientific quality. Individual node-age records remain independently represented. Coverage must not be inferred beyond its declared scope and criteria.

## 15. Source and preparation topology

Distinguish original source topology from prepared topology. Preserve original source records in native form wherever licensing and technical constraints permit, and retain traceability from prepared nodes and edges to source nodes and edges.

Source-to-prepared mappings identify the relevant source records and prepared records. They preserve suppressed or transformed source records and the transformation applied. If a source node is suppressed, retain traceability to the original source path and document the preparation transformation; do not silently discard a relationship or meaningful ancestor.

A source-to-prepared mapping is not a taxonomy-to-phylogeny mapping assertion. Mapping cardinality and transformation details must reflect the documented preparation; they must not imply identity or continuity that the source and preparation do not establish.

When source topology is transformed, retain meaningful ancestors and evolutionary information. Branch measurements may be combined during suppression only when they are compatible for the stated interpretation and the method and input measurement records are documented. Do not combine incompatible measurements.

## 16. Source provenance

Every published dataset version requires dataset-level provenance using the shared multi-source provenance structure in Shared Data Conventions v1.0. For each source contribution, identify, as applicable:

- Source record, dataset, or publication identifiers.
- Provider or publication and source role.
- Provider-native version or release.
- Retrieval timestamp and acquisition method.
- License, redistribution terms, and retention restrictions.
- Preparation process and transformations.

Capture record-level provenance wherever available, but do not require a citation or source field the provider does not supply. Record transformation provenance for prepared and derived records, including method and software version, inputs, outputs, and ISO 8601 UTC execution timestamp. Represent unknown provenance according to shared missing-value rules; do not invent it.

Preserve original source records separately from normalized records wherever licensing and technical constraints permit. When raw retention or redistribution is restricted, preserve permitted identifiers and provenance and explicitly document the limitation. Do not imply that inaccessible source data was retained or that source availability grants redistribution rights.

## 17. Reproducibility

Every published dataset version identifies the preparation inputs and decisions needed to reproduce it, subject to licensing and source availability. Its manifest identifies exact source versions and snapshots, preparation procedures and process record, transformations, applicable review decisions, preferred-estimate selections, and software or configuration versions.

Preserve historical records and decisions. A corrected result or later review creates a new dataset version or decision record as appropriate; it does not erase the earlier published state.

## 18. Publication and integrity

A published dataset version is immutable. It has a unique typed identity, a dataset version label, an ISO 8601 UTC publication timestamp, content-integrity information, structural validation results, preparation-process record, and a manifest of exact inputs and versions. Use SHA-256 integrity information in accordance with Shared Data Conventions v1.0.

Dataset-version lifecycle states in this contract are:

- `in_preparation`: The dataset version is being prepared and is not published.
- `published`: The dataset version has passed publication requirements and is immutable.
- `superseded`: A later dataset version replaces this version for current use; the earlier version remains identifiable and inspectable.
- `withdrawn`: The version has been withdrawn from current use; its historical identity and publication record remain inspectable.

Lifecycle history is append-only. Each status change is a separately identified status event linked to the dataset version, recording the status change and its effective timestamp. A superseding event identifies the later dataset version where applicable. A status change must not alter the contents or manifest of a published version.

Changes and corrections create new dataset versions. Provider-native source releases, hypothesis identities, dataset identities, dataset version labels, and immutable dataset-version IDs remain distinct.

## 19. Validation

Validation reports distinguish:

- **Structural errors:** Violations of §5 that block publication.
- **Data warnings:** Conditions that do not necessarily block publication but must be visible and documented.
- **Provenance or licensing blockers:** Missing required provenance, unverified licensing, or restrictions that prevent publication until resolved or explicitly documented as permitted by the applicable contract.

Missing branch measurements, incomplete temporal coverage, and unavailable record-level citations must not automatically invalidate an otherwise structurally valid phylogeny. They remain subject to applicable provenance, licensing, and publication requirements.

## 20. Evolutionary landmarks and explicit exclusions

This contract does not introduce a mandatory dedicated evolutionary-landmark model in v1.0. Node-age estimates, sampled entities, and optional taxonomic references cover the current phylogeny-data scope. Graph annotations are separate application capabilities under §21. A distinct landmark model may be reconsidered if concrete scientific datasets require one.

Subtree extraction and presentation-level mutation are outside this contract.

## 21. Explicit exclusions and dependencies

This contract depends normatively on:

- **Shared Data Conventions v1.0** for typed UUIDv4 identity, versioning, timestamps, missing values, controlled vocabularies, provenance, source preservation, integrity, and immutable publication.
- **Canonical Registry Contract v1.0** for taxonomic-concept identity and lifecycle semantics used by optional taxonomic references.

The **Classification Contract v1.7** governs classification datasets and placements, not phylogenetic topology. Classification and phylogeny remain independently loadable; a selected classification must not rebuild or impose its hierarchy on a phylogenetic hypothesis. The single-root policy in §2 applies only to this contract's v1.0 phylogeny datasets and does not alter classification root policies.

The separate **Taxonomy–Phylogeny Mapping Contract** is responsible for explicit taxonomy-to-node or taxonomy-to-clade link assertions, their evidence, review outcomes, correspondence types, and overlay behavior. This contract does not create or imply those assertions.

Collections, bookmarks, and graph annotations are separate application capabilities, not Registry membership assertions or phylogenetic topology. The separate **Collection and Annotation Contract**, when established, owns their record semantics; they are outside this contract.

The Sampled Entity Registry is independent of the Canonical Taxonomic Registry. A sampled entity may reference a canonical taxonomic concept where supported, but the two registries do not share or merge record identities.

Compatibility with the current repository runtime is not established by this contract. The current [architecture documentation](../ARCHITECTURE.md) uses legacy `tax_` identifiers for terminal taxa and excludes unary internal nodes from the initial model, while this contract uses hypothesis-scoped UUIDv4 node identities and permits meaningful unary internal nodes, whether or not they represent sampled ancestors. Sampled ancestors do not require unary nodes. This contract does not migrate legacy data or imply runtime support; these differences must be addressed before implementation.

Implementation-specific serialization details not established by Shared Data Conventions, including the byte-level hash input for packaged or structured datasets, must be specified by the applicable dataset or schema artifact before they are needed. Such details must not alter the conventions or scientific distinctions in this contract.

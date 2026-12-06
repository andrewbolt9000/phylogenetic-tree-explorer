# CladoVision Classification Contract v1.7
**Status:** Architectural candidate — classification model ready for conditional freeze; pending Canonical Registry Contract v1.0 and final cross-contract review
**Supersedes:** Classification Contract v1.6
**Revision history:** v1.7 — Recreated from v1.6; formatted the tables in sections 3.3 and 6.4; clarified derived-membership persistence, coverage-claim cardinality, and the Registry dependency, membership semantics, mapping model, and name-usage ownership.
Future navigation revision: provider classifications remain independent exploration structures; switching and comparative display are governed by explicit placements and correspondence releases.
**Scope:** Taxonomic classification data, curated classifications, biological groupings, membership, placement, provenance, revision, publication, and classification overlays.

## 1. Purpose
This contract defines how CladoVision represents, preserves, reviews, versions, publishes, and explores taxonomic classifications.

It establishes a classification model that supports:

- Independent classifications from multiple taxonomic providers.
- Source-faithful preservation of provider hierarchies and assertions.
- Curated classifications built from reviewed records and decisions.
- Formal taxonomic concepts and informal biological groupings.
- Multiple roots and explicitly represented incomplete or unresolved placements.
- Distinct names, ranks, membership assertions, and classification placements.
- Reproducible revisions and immutable published releases.
- Explicit relationships between classifications and other datasets, including phylogenetic hypotheses.
The contract does not require different provider classifications to agree or to be merged into a single hierarchy.

## 2. Architectural boundaries

### 2.1 Independent data layers
CladoVision distinguishes:

1. **Registry:** Persistent identities for taxonomic concepts, informal biological groupings, names, external identifiers, relationships, and review decisions.
2. **Classification:** A versioned hierarchy of typed subjects and their placement assertions.
3. **Membership:** Explicit assertions describing which biological entities belong to which concepts or groupings.
4. **Enrichment:** Optional descriptions, images, common names, conservation information, and other supplementary data.
5. **Overlay relationships:** Explicit, versioned links between records in independently maintained datasets.
These layers must not be collapsed into one hierarchy or treated as interchangeable.

### 2.2 Source classifications
A source classification represents what a particular provider or source asserts.

It preserves the source's own hierarchy, names, ranks, synonym treatment, and other relevant information.

A source classification must not silently adopt another provider's hierarchy or replace unresolved source assertions with inferred canonical placements.

### 2.3 Curated classifications
A curated classification is a separately maintained classification whose placements and selections are governed by explicit review decisions.

It may incorporate information from multiple sources, but it must preserve the distinction between:

- Original source assertions.
- Canonical registry mappings.
- Curatorial decisions.
- The resulting classification structure.
A curated classification must not imply that disagreements have been resolved merely because records share a canonical identity.

### 2.4 Registry authority
The central registry framework is authoritative for persistent identities and lifecycle semantics.

The Canonical Registry Contract governs taxonomic concepts and their relationships, and must also define the identity and lifecycle semantics for informal biological groupings.

Classification records reference registry identities; they do not independently create competing identities for those subjects.

Membership assertions and other registry-owned relationships must follow the identity and relationship semantics of their governing registry contract.

## 3. Concepts, circumscriptions, and membership

### 3.1 Taxonomic concepts
A taxonomic concept represents a taxonomic group under a particular circumscription.

Its identity is independent of its name, rank, parent, and position in any particular classification.

A concept may appear in multiple classifications with different names, ranks, or placements.

A concept may exist in the registry without appearing in any published classification.

### 3.2 Membership assertions
Membership is represented separately from classification placement.

A membership assertion identifies:

- A typed biological subject.
- A typed membership target.
- The asserted membership state.
- Whether the assertion is direct or derived.
- Its evidence, provenance, and applicable review outcome and history.

The shared typed-reference, membership-state, direct-versus-derived, and review-outcome semantics are defined in Canonical Registry Contract v1.0 §11. Classification-owned records remain subject to the ownership model in §3.3.

Membership must not be inferred solely from matching names or placement in a hierarchy.

### 3.3 Membership assertion ownership
Membership assertions are owned by the dataset or layer appropriate to their source and purpose.

The ownership model is:

| Assertion type | Owning layer or record collection |
| --- | --- |
| Provider-supplied membership assertion | Source dataset |
| Assertion defining or documenting a taxonomic concept's circumscription | Registry |
| Curated membership assertion made as part of a classification | Classification dataset |
| Independently maintained membership collection | Membership dataset |
| Calculated membership result | Dataset or identifiable, versioned derived-output record or collection |

When the derivation process is not itself a dataset, its results must be stored in an identifiable, versioned derived-output record or collection. That output must preserve its permanent typed identity, inputs, derivation method, software version, provenance, and revision history. The process may be recorded as the responsible derivation agent, but cannot serve as the permanent storage or ownership boundary.

The owning dataset or output collection controls the assertion's identity, review history, and revision history.

The registry supplies the persistent identities needed to reference subjects and targets. It does not automatically own every membership assertion involving registry subjects.

Assertions originating in one layer must not be silently transferred into another layer. A curated or derived assertion may reference its source assertions and decisions without replacing them.

Published classifications and overlays must pin the exact external membership records, decisions, and releases they actually use.

A classification must not require unrelated membership records to be incorporated into its own registry or release.

All membership records use the shared semantics in Canonical Registry Contract v1.0 §11. This ownership matrix remains authoritative for which dataset retains each classification-related membership record.

### 3.4 Direct and derived membership
The distinction between direct and derived membership, and the required inputs, method, applicable method or software version, provenance, and revision history for derived membership, follow Canonical Registry Contract v1.0 §11.2.

### 3.5 Circumscription changes
Ordinary name changes or reclassification do not automatically create a new concept identity.

A material change in circumscription, including a split or lump, requires explicit registry relationships and appropriate identity decisions.

Historical identities and relationships must remain recoverable.

## 4. Source classifications and source assertions

### 4.1 Source-classification identity
Each independently referenceable source-classification dataset must have its own permanent CladoVision dataset identity.

Each independently referenceable release of that source classification must have its own permanent CladoVision release identity.

These internal identities are distinct from provider-native identifiers, names, URLs, and release labels. Provider-native identifiers and release identifiers must be preserved as external cross-references and provenance.

The source-classification dataset identity identifies the independently maintained classification. Its release identity identifies one particular immutable version of that classification.

Where a provider supplies multiple independently maintained classifications, each must be represented by a distinct source-classification dataset identity.

Where a provider supplies successive versions of one classification, those versions must be represented as distinct immutable releases of the same dataset identity, unless the provider's own structure establishes that they are separate datasets.

A provider name or provider-native identifier alone must not be used as the CladoVision identity.

### 4.2 Source hierarchy preservation
The source hierarchy must be represented faithfully.

Differences in parentage, rank, accepted-name treatment, and synonym treatment must remain available for exploration and comparison.

Unresolved canonical mappings do not justify dropping source records or removing them from their original source hierarchy.

### 4.3 Original records
Original provider records should be preserved in native form wherever licensing and technical constraints permit.

Unknown or currently unused fields must not be discarded merely because CladoVision does not yet interpret them.

Normalized records must retain traceability to their original source records or snapshots.

### 4.4 Source assertions, mappings, and review decisions
A source assertion describes what the provider says.

A source-to-subject mapping is a distinct assertion about its declared mapping subject: a source record, external identifier, or registry `NameUsage`. It identifies which typed CladoVision registry subject that input represents, if any.

A review decision records the assessment of that mapping.

These are distinct, independently identifiable records whenever they are persistent.

A mapping must reference its applicable review decision or decisions. Review decisions are append-only and must not be replaced by a mutable status field on the mapping.

The current effective review assessment may be determined from the decision history, but the historical decisions must remain recoverable.

A provider's own designation of a record as accepted does not constitute a CladoVision review decision.

### 4.5 Mapping history
Mapping status and resolution-decision outcome are separate dimensions and use the exact combinations defined by Canonical Registry Contract v1.0 §9.1:

| Mapping status | Resolution-decision outcome | Effective subject |
| --- | --- | --- |
| `accepted` | `accepted` | Exactly one typed subject |
| `provisional` | `unresolved` | None; one proposed target may be retained |
| `unresolved` | `unresolved` | None |
| `rejected` | `rejected` | None |

An accepted mapping requires a human-reviewed `accepted` resolution decision. A provisional mapping does not establish an effective subject. Rejecting an individual candidate does not automatically reject the entire input; candidate-level and input-level decisions remain distinct under Registry Contract §9.3.

Mapping history is append-only. Changing a mapping or its assessment must preserve the prior mapping and decision history.

A new source release or newly discovered candidate must not silently overwrite an existing mapping or review decision.

## 5. Curated classifications and typed subjects

### 5.1 Classification entries
A classification consists of entries representing typed subjects.

An entry is a classification-specific occurrence of a registry subject. It is not itself the persistent identity of that subject.

### 5.2 Subject types
The initial supported subject types are:

- `taxonomic_concept`
- `informal_biological_grouping`
Each entry must identify its subject type and corresponding permanent registry identity.

### 5.3 Informal biological groupings
Informal biological groupings may participate in classifications when they represent meaningful biological groupings.

They are not taxonomic concepts and must not be assigned taxonomic concept identities merely because they appear in a classification.

Their identities and lifecycle are governed by the central registry framework and the Canonical Registry Contract.

Presentation-only groupings, such as UI folders, search-result categories, and temporary display clusters, must not be represented as biological classification subjects.

### 5.4 Entry uniqueness
A subject may appear at most once in a given classification release.

Uniqueness is determined by the typed subject identity, not by its displayed name.

### 5.5 Entry identity and continuity
Classification entries have their own permanent typed identities.

An entry identity is distinct from the registry identity of its subject.

When the same classification-specific occurrence continues across revisions, its entry identity is preserved, including when its placement, selected name, or other assertions change.

A new entry identity is required when a materially different classification occurrence is created.

If an entry is split, replaced, or otherwise ceases to represent the same occurrence, explicit predecessor/successor or other appropriate continuity relationships must record that change. An identity must not be silently reused for a different occurrence.

### 5.6 Classification-specific information
Classification-specific placement, display selection, and other classification assertions belong to the classification layer.

They must not be treated as global properties of the underlying registry subject.

### 5.7 Entry placement state
Each classification entry has an explicit placement state:

- `placed`
- `unplaced`
- `unresolved`
- `incomplete`
A declared root is a `placed` entry with no accepted primary parent placement.

A null parent reference does not, by itself, establish that an entry is a root.

### 5.8 Placement role and review outcome
Placement role and review outcome are independent dimensions.

Placement roles:

- `primary`
- `alternative`
Review outcomes:

- `accepted`
- `provisional`
- `unresolved`
- `rejected`
A primary placement identifies the intended principal parent relationship. An alternative placement records another possible or documented relationship.

Review outcome describes the assessment of the assertion, not its structural role.

## 6. Placement assertions

### 6.1 Separate placement records
Parent-child relationships must be represented as explicit placement assertions rather than implicit properties of a subject or name.

Each assertion identifies the child entry, parent entry, placement role, review outcome through its applicable review decision, and provenance.

Persistent placement assertions have their own identities.

### 6.2 Primary placement
A primary placement is the intended principal parent-child relationship.

An accepted primary placement establishes the entry's accepted position in the classification hierarchy.

### 6.3 Alternative placement
An alternative placement records a possible, competing, historical, or otherwise non-primary relationship.

Alternative placements do not alter the primary hierarchy.

They must remain distinguishable from accepted primary placements.

### 6.4 Placement and entry-state rules
The accepted primary hierarchy must obey the following combinations:

| Entry placement state | Accepted primary placement | Non-accepted primary assertions | Root declaration |
| --- | --- | --- | --- |
| `placed` non-root | Exactly one | May be retained as additional candidate or historical assertions | No |
| `placed` root | None | May be retained as candidate or historical assertions | Required |
| `unplaced` | None | May be retained | No |
| `unresolved` | None | May be retained | No |
| `incomplete` | None | May be retained | No |

A declared root is therefore a special case of a `placed` entry, not a separate placement state.

A provisional, unresolved, or rejected primary assertion does not establish an accepted hierarchy position.

A provisional primary assertion may be retained in a published classification as an explicitly non-accepted assertion. Its entry must not be represented as `placed` on the basis of that assertion.

An entry remains `unresolved` when its intended primary placement has not been accepted and its placement cannot otherwise be established.

An `unplaced` entry has no established primary placement and is not being represented as a root.

An `incomplete` entry indicates that the available classification information is insufficient to establish its intended placement.

Roots and entries in non-placed states may retain non-accepted primary assertions as candidate, rejected, or historical records. These assertions must not be interpreted as accepted parent-child relationships.

Alternative assertions may be retained independently of the entry's primary placement state.

### 6.5 Multiple roots
A classification may contain multiple explicitly declared roots.

A classification may also contain unplaced, unresolved, or incomplete entries outside its declared root structure.

The classification must not invent a common root merely to produce a single connected tree.

### 6.6 Structural validation
The accepted primary hierarchy must be acyclic.

Every accepted primary placement must reference valid entries within the same classification release.

A non-root placed entry must have exactly one accepted primary parent.

A root must have no accepted primary parent.

Alternative placements must not be included in primary-hierarchy traversal unless a view explicitly requests them.

### 6.7 Placement history
Placement assertions and their review decisions must retain sufficient history to explain changes between revisions.

Changing or rejecting a placement must not erase the original assertion or its review history.

## 7. Names and ranks

### 7.1 Names are not identities
Names are searchable and displayable attributes or source assertions, not canonical identities.

Multiple names may refer to the same concept, and the same name may be used for different concepts.

### 7.2 Source name assertions
Original provider name assertions remain preserved in their native source records. Normalized, independently identifiable source-specific `NameUsage` records belong to the Registry and are defined by Canonical Registry Contract v1.0 §7.1.

Where a classification uses a represented source-specific name usage, it references the Registry's `NameUsage`; it must not create a competing identity for that same usage. The source identity, original terminology, and provenance remain traceable.

A provider's designation of a name as accepted does not itself constitute a CladoVision review decision.

### 7.3 Curated name assertions and selections
Classification-specific curated name assertions and selections are owned by the classification dataset. A classification may select preferred names for defined display contexts.

Each selection must reference an explicit, identifiable name assertion. If the selected assertion is a source-specific usage, it references the Registry's `NameUsage`; if it is a classification-specific curated assertion, it references that classification-owned assertion. These identities and assertions must not be merged.

A selection must identify its applicable entry and, where relevant, language and display context.

For each defined entry, language, and display-context combination, a release must provide no more than one effective selected name.

A publication must provide an identifiable display-name selection for each published entry. Where a suitable accepted name is unavailable, the release must explicitly identify the provisional, unresolved, or fallback selection and its status.

Alternative names and source-specific names must remain available where relevant.

### 7.4 Source rank assertions
Source rank assertions preserve the rank stated by a source.

Source rank terminology must not be silently converted into a different rank without a documented mapping or transformation.

### 7.5 Curated rank assertions
Curated classifications may record rank assertions independently of source assertions.

A selected rank must reference an explicit rank assertion.

Alternative and conflicting rank assertions may be retained.

### 7.6 Rank vocabulary and selection
Rank values must use a controlled vocabulary defined by a named, versioned rank vocabulary contract.

The vocabulary must include explicit representations for at least:

- Recognized taxonomic ranks.
- `unranked`, when a subject is intentionally not assigned a formal rank.
- `other`, when a source or curated assertion uses a rank designation not represented by the controlled vocabulary.
- Unknown or unresolved rank information, when the rank cannot be determined.
`unranked`, `other`, and unknown rank information are not interchangeable.

A source's original rank label must be preserved alongside any normalized rank value.

A curated classification must declare its rank-selection policy. The policy must specify whether one effective rank is selected per entry or whether distinct selections are permitted by context.

For each defined entry and rank-selection context, there must be no more than one effective selected rank.

A published selected rank must reference an explicit rank assertion. If no rank can be selected, the absence and reason must be represented explicitly.

### 7.7 Display names and ranks
Display formatting is a presentation concern.

A display name or display rank must not replace the underlying source or curated assertion.

## 8. Biological and presentation groupings

### 8.1 Biological groupings
Informal biological groupings represent meaningful biological groups or categories and may be registered independently of taxonomic concepts.

The identity and lifecycle of a registered informal biological grouping, and its representation in a registry snapshot, are governed by Canonical Registry Contract v1.0. Membership assertions involving a grouping use the shared semantics in Registry §11, but the Registry owns explicit membership assertions only when they define or document taxonomic-concept circumscriptions. Explicit membership assertions for informal biological groupings remain with their appropriate source, classification, or independent membership datasets according to origin and purpose (§3.3; Registry §11.3); each owning dataset governs those assertions' records and snapshots.

Curated, imported, or user-created collections, bookmarks, and graph annotations are separate application capabilities, not informal biological groupings or Registry membership records. They are outside the scope of this contract.

### 8.2 Classification participation
A registered informal biological grouping may appear as a classification subject through a typed classification entry.

Its placement does not transform it into a taxonomic concept or imply formal taxonomic status.

### 8.3 Presentation groupings
Presentation-only groupings are not biological subjects.

They may be generated or changed by the interface without creating registry identities or modifying classification records.

## 9. Membership and coverage

### 9.1 Membership is distinct from placement
A subject's placement in a classification does not, by itself, establish the complete biological membership of that subject.

Classification placement and biological membership must remain separate.

### 9.2 Typed membership targets
Membership assertions must identify their targets using explicit typed references.

The shared typed-reference and membership semantics are defined in Canonical Registry Contract v1.0 §11. Taxonomic concepts and informal biological groupings are initial supported targets, using the identities governed by the Registry Contract.

Additional biological target types may be introduced only after their authoritative identity and relationship semantics have been defined by the Registry Contract.

No unregistered or ambiguously identified target type may be introduced into published membership assertions.

### 9.3 Direct and derived membership
The shared distinction and requirements for direct and derived membership are defined in Canonical Registry Contract v1.0 §11.2. Classification-owned assertions and outputs must also follow their ownership and persistence requirements in §3.3.

### 9.4 Membership state
Classification membership assertions use the shared membership-state vocabulary and definitions in Canonical Registry Contract v1.0 §11.1: `included`, `excluded`, `uncertain`, and `not_assessed`. The explicit-state, source-term preservation, and absence-of-assertion semantics defined there apply without redefinition.

### 9.5 Membership review outcome
Classification membership assertions use the independent review-outcome vocabulary and semantics in Canonical Registry Contract v1.0 §11.1: `accepted`, `provisional`, `unresolved`, and `rejected`. Review outcome must remain distinct from membership state, and conflicting assertions retain their separate evidence, provenance, and review histories.

### 9.6 Coverage claims
Coverage claims belong to a classification release or an explicitly declared scope within that release.

They must not be duplicated as ordinary entry-level attributes.

A classification release may contain multiple independently scoped coverage claims. Each claim has its own coverage state, expected universe or reference set, assessment basis, and provenance. A claim describes only its declared scope and must not be assumed to characterize the entire release.

Each coverage claim must identify:

- The release or declared scope to which it applies.
- The expected universe or reference set against which coverage is assessed.
- The meaning and boundaries of that scope.
- The coverage state.
- The basis of assessment.
- Whether the claim is measured, calculated, or curator-asserted.
- Supporting evidence and provenance where applicable.
The controlled coverage-state vocabulary is:

- `complete`: The declared scope is fully represented relative to the identified expected universe and stated criteria.
- `partial`: The declared scope is represented, but some expected members or records are absent.
- `sampled`: The classification intentionally represents a sample of the expected universe rather than attempting complete coverage.
- `unknown`: Coverage cannot currently be determined.
Coverage state must always be interpreted relative to its declared scope, expected universe, and assessment basis.

A `complete` claim must identify the expected universe and the criteria used to establish completeness.

A `partial` or `sampled` claim must identify the relevant expected universe and the basis for identifying omissions or selecting the sample.

An `unknown` claim must explicitly state that coverage has not been established. It must not be treated as complete or partial by inference.

Coverage claims must distinguish measured or calculated coverage from curator-asserted coverage.

Absence from a classification must not automatically be interpreted as evidence that a taxon or grouping is biologically absent.

## 10. Evidence, confidence, and review

### 10.1 Evidence records
Assertions and decisions may reference supporting evidence, including source records, publications, datasets, and documented curatorial assessments.

Evidence references must retain provenance and stable identifiers where available.

### 10.2 Evidence roles
Evidence associated with an assertion or review must identify its role:

- `supporting`: Evidence that supports the assertion or decision.
- `conflicting`: Evidence that contradicts or challenges the assertion or decision.
- `contextual`: Evidence relevant to interpretation but not directly supporting or contradicting the assertion.
Evidence roles must not be collapsed into a single undifferentiated reference list.

### 10.3 Evidence considered and evidence available
The system must distinguish evidence actually considered during a review from evidence merely available or linked.

A review decision must preserve the evidence considered when the decision was made, including its role and relevant source version or snapshot.

Evidence that is merely available must not be represented as having been considered.

Newly available evidence must not silently alter the historical basis of an existing review decision.

A subsequent review may consider additional evidence and create a new decision.

### 10.4 Confidence
Confidence and review outcome are distinct.

Confidence describes the strength or quality of supporting evidence where a defined scale is used.

Review outcome records the disposition of an assertion.

An assertion must not be treated as accepted solely because it has a high confidence value.

Any confidence scale used must be identified and versioned.

### 10.5 Review decisions
Review decisions must identify the assertion or record being reviewed, the outcome, reviewer, date, evidence considered, and notes where applicable.

Review decisions are append-only.

A changed decision creates a new decision record that references the decision it supersedes.

Previously published decisions remain recoverable.

### 10.6 Effective review assessment
The current effective review assessment may be calculated from the applicable decision history.

A mutable status field must not replace the underlying append-only decisions.

Published releases must pin the exact decision records used to establish their effective assessments.

## 11. Provenance and source preservation

### 11.1 Shared provenance
Records use the shared provenance conventions defined by Shared Data Conventions.

Provenance must identify source providers, source records, snapshots, retrieval information, methods, and relevant notes.

### 11.2 Raw source preservation
Original source records should be retained in native form wherever permitted.

Unknown and unused fields should be preserved rather than discarded.

Provider-specific fields must remain distinguishable from canonical fields until their semantics are understood.

### 11.3 Source snapshots
Source snapshots identify the provider, release, retrieval time, acquisition method, endpoint or query information, applicable license or retention restrictions, and content integrity information.

### 11.4 Normalization
Normalization and transformation must be documented.

Original source values and units must be preserved when values are converted or normalized.

Normalized records must remain traceable to the source records or snapshots from which they were produced.

### 11.5 Licensing restrictions
Where a license prevents raw retention or redistribution, CladoVision must preserve permitted provenance and document the restriction.

The absence of a raw record must not be misrepresented as the absence of source provenance.

## 12. Versioning, revisions, and publication

### 12.1 Dataset and release identity
Each classification dataset has a persistent identity.

Published releases have immutable identities and contents.

A new publication creates a new release rather than modifying an existing release.

### 12.2 Working branches
A working branch is a mutable development pointer to its current revision.

The branch may advance as edits are made, but its referenced revisions remain immutable.

### 12.3 Immutable revisions
Every classification revision is an immutable snapshot.

Once created, its contents and referenced inputs must not be modified.

An edit creates a new revision with a permanent identity and a parent reference to the preceding revision or revisions.

Revision ancestry must remain recoverable.

This rule applies to working revisions as well as published revisions. A mutable working branch does not imply mutable revision contents.

### 12.4 Revision history and merges
Revisions must retain sufficient information to identify their parent revisions and the changes or decisions introduced.

A merge must identify its exact input revisions and the resulting revision.

Merge history must remain recoverable and reproducible to the extent permitted by its recorded inputs.

### 12.5 Registry and grouping snapshots
A published classification must pin the exact registry state used by its entries and assertions.

The registry state must be represented by an immutable snapshot or an equivalent verifiable manifest that identifies the exact immutable records and decisions.

The pinned registry state includes applicable:

- Taxonomic concept records.
- Informal biological grouping records.
- Name usages.
- External identifier mappings.
- Source-to-subject mappings.
- Concept relationships.
- Review decisions governing those records and mappings.
Membership assertions are pinned according to their owning layer and only when the classification uses them as inputs.

A classification must not resolve registry references against whichever registry state happens to be current at load time.

### 12.6 Complete release-input manifest
Every published classification release must include an immutable, verifiable release-input manifest.

The manifest must identify the exact inputs used to produce the release, including:

1. Classification dataset identity and exact parent revision or revisions.
2. Provider identities and provider-native release identifiers.
3. Exact source-classification dataset identities and immutable release identities.
4. Exact source snapshot identifiers and source classification versions.
5. Exact source records and source assertions used.
6. Exact source-to-subject mappings used, including their persistent identities.
7. Exact review decisions governing those mappings and other relevant assertions.
8. Exact registry snapshot or manifest and its referenced records.
9. Curatorial decisions and the applicable curation policy version.
10. Transformation, normalization, and derivation methods, including software versions and configurations.
11. Applicable schema, vocabulary, and normative contract versions.
12. Integrity information, including content hashes for the inputs and generated release artifacts.
13. External membership records and releases used as inputs, where applicable.
The manifest must distinguish source material that was acquired from source material actually used to produce the release.

It must also identify relevant inputs that were considered but not selected where that distinction is necessary to reproduce or explain curatorial decisions.

Provenance references alone do not satisfy this requirement. The manifest must identify exact immutable inputs or provide an equivalent verifiable means of retrieving and validating them.

Where licensing or retention restrictions prevent preservation or redistribution of an input, the manifest must retain all permitted identifiers, provenance, integrity information, and restriction details. Such a limitation must be explicit.

### 12.7 Publication immutability
Published classification releases are immutable.

Corrections, new mappings, revised placements, or updated assertions require a new revision and, where published, a new release.

Published releases must remain independently loadable and inspectable using their pinned inputs.

## 13. Validation and publication gates

### 13.1 Structural validation
Validation must check:

- Unique entry identity within the release.
- One entry per typed subject per release.
- Valid typed subject references.
- Valid parent and child references.
- Explicit root declarations.
- Placement-state and placement-assertion consistency.
- Exactly one accepted primary placement for each placed non-root entry.
- No accepted primary parent for roots or non-placed entries.
- Acyclic accepted primary hierarchy.
- Valid name and rank assertion references and selection cardinality.
- Valid membership target identities and membership states.
- Valid coverage scopes, expected universes, and coverage states.
- Valid registry snapshot references.
- Valid source and curation input-manifest references.

### 13.2 Provenance validation
Validation must check that required source, snapshot, transformation, review, and release-manifest references are present and resolvable, subject to documented licensing or retention restrictions.

### 13.3 Scientific and curatorial review
Scientific or curatorial review is distinct from structural validation.

A structurally valid classification is not automatically scientifically accepted.

This contract establishes the following minimum publication requirements:

- Published curated placements must satisfy the structural rules in §6.4. A placed non-root entry must have exactly one accepted primary placement.
- Provisional, unresolved, and rejected placement assertions may be retained in a published release, but must remain explicitly identified and must not establish accepted hierarchy positions.
- Every published entry must have an identifiable display-name selection. Where the selection is provisional, unresolved, or a fallback, that status must be explicit.
- Every selected rank must reference an explicit rank assertion and comply with the declared rank-selection policy. Unknown or unranked information must be represented explicitly.
- Published membership assertions must have typed targets, an explicit membership state, provenance, and a review assessment. Provisional and unresolved assertions may be published when visibly distinguished from accepted assertions.
- Rejected membership assertions may be preserved in published history but must not be presented as accepted membership conclusions.
- Every published classification must include its applicable coverage claims, with each claim identifying its scope, expected universe, coverage state, assessment basis, and provenance. Multiple independently scoped claims are permitted. Unknown coverage is permissible but must be explicit.
- Source assertions and unresolved source mappings may be published without being accepted, provided their source meaning and review state are preserved.
- A publication must not silently discard unresolved or conflicting information merely to produce a simplified hierarchy.
A publication policy may impose stricter requirements than these minimums, but it must not weaken the normative requirements of this contract.

### 13.4 Publication manifest requirements
A published release must include the complete release-input manifest defined in §12.6.

The manifest must pin all normative inputs and exact records needed to reconstruct, validate, and explain the release.

### 13.5 Validation reports
Validation reports are immutable records.

Each report must identify:

- The exact classification revision or published release validated.
- The exact registry snapshot or manifest used.
- The exact release-input manifest, where applicable.
- The validator name and version.
- The validation configuration and relevant rule-set version.
- The applicable schema and contract versions.
- The validation time.
- Results, warnings, and errors.
A report must remain associated with the exact inputs it evaluated. Revalidation creates a new report rather than modifying an earlier one.

## 14. Presentation, exploration, and overlays

### 14.1 Independent exploration
Taxonomic classifications must be independently loadable and navigable.

A user must be able to explore a source classification without requiring a phylogenetic hypothesis, and explore a phylogenetic hypothesis without requiring a selected classification.

### 14.2 Source-specific and comparison views
Source-specific views must preserve the selected provider's hierarchy.

Comparison views may display differences in placement, rank, name, synonym treatment, and coverage.

Combined views must not invent a unified hierarchy when source classifications disagree.

### 14.3 Overlay identity and lifecycle
An overlay is an independently identifiable relationship dataset connecting records in independently maintained datasets.

Each overlay has its own permanent identity, distinct from the identities of its participating datasets.

Overlay revisions have permanent identities and immutable contents.

Published overlay releases have permanent identities and immutable contents.

An overlay revision must identify its parent revision or revisions and its exact participating dataset releases, registry snapshots, and relationship assertions.

Changing an overlay assertion or any pinned input requires a new overlay revision.

Publishing that revision creates a new immutable overlay release.

An existing published overlay release must never be modified to incorporate new assertions or updated inputs.

An overlay may involve more than two participating datasets. It may contain relationship assertions between selected pairs or subsets of those datasets; it does not require every participating dataset to be connected to every other participating dataset.

Multiple overlays may connect the same participating datasets while representing different mapping scopes, review states, or curatorial purposes.

### 14.4 Overlay relationship model
An overlay relationship assertion has a persistent identity and must identify:

- Its relationship type.
- Its typed source endpoint.
- Its typed target endpoint.
- The exact participating dataset identities and immutable releases.
- Its review assessment.
- Its evidence and provenance.
- Its assertion method and applicable software version, where derived.
For classification-to-phylogeny relationships, the taxonomic subject is the source endpoint and the phylogenetic node or terminal is the target endpoint.

### 14.5 Overlay relationship types
The initial relationship types are:

`terminal_representation`

A phylogenetic terminal represents a particular taxonomic concept or informal biological grouping.

- The taxonomic subject endpoint identifies one registry subject.
- The phylogenetic endpoint identifies one terminal in a specific phylogenetic hypothesis release.
- Each assertion connects exactly one taxonomic subject to exactly one terminal.
- Multiple assertions are permitted, allowing multiple terminals to represent the same subject in a particular hypothesis.
- The assertion does not imply that all biological members of the subject are sampled.
`clade_correspondence`

A phylogenetic clade is assessed as corresponding to a taxonomic concept or informal biological grouping under a stated circumscription.

- The taxonomic subject endpoint identifies one registry subject.
- The phylogenetic endpoint identifies one clade-defining node in a specific phylogenetic hypothesis release.
- Each assertion connects exactly one taxonomic subject to exactly one clade-defining node.
- Multiple assertions are permitted where multiple hypotheses or distinct circumscription assessments are involved.
- The assertion requires explicit evidence and review.
- Correspondence does not automatically establish exact equivalence, identical circumscription, or monophyly under every classification or hypothesis.
`node_association`

A taxonomic concept or informal biological grouping is associated with a phylogenetic node without asserting exact terminal representation or clade correspondence.

- The taxonomic subject endpoint identifies one registry subject.
- The phylogenetic endpoint identifies one node in a specific phylogenetic hypothesis release.
- Each assertion connects exactly one taxonomic subject to exactly one phylogenetic node.
- The assertion must state or reference the basis and intended meaning of the association.
- It must not be interpreted as terminal representation or clade correspondence unless a separate assertion establishes that relationship.
These relationship types must not be treated as interchangeable.

### 14.6 Review and provenance requirements for overlays
Overlay relationships are explicit assertions, not automatically inferred facts.

Each persistent relationship assertion must have identifiable provenance and review history.

Review outcomes use the shared review vocabulary:

- `accepted`
- `provisional`
- `unresolved`
- `rejected`
A provisional or unresolved relationship may be retained for exploration but must not be presented as an accepted relationship.

A rejected relationship remains part of the historical record and must not be presented as accepted.

Evidence must distinguish supporting, conflicting, and contextual roles, and must identify evidence considered during review.

### 14.7 Multiple endpoints and partial sampling
An individual overlay relationship assertion connects one taxonomic subject to one phylogenetic endpoint.

Many-to-many relationships are represented by multiple independently identifiable assertions rather than by ambiguous multi-endpoint records.

Partial sampling, multiple terminal representations, and competing clade assessments must remain explicit.

A lack of a terminal representation does not establish biological absence.

### 14.8 Exact input pinning
Every overlay revision and published release must identify the exact participating dataset identities and immutable releases.

Each endpoint must identify its dataset, release, record type, and record identity.

Overlay relationships must reference the exact input assertions and registry state on which they depend.

Any calculated or derived overlay result must identify its method and software version.

### 14.9 Classification-descendant projection
Selecting a classification entry may produce a classification-descendant projection by traversing descendants in the exact selected classification release.

The projection identifies entries that are descendants of the selected subject within that particular classification.

It does not, by itself, establish complete biological membership or prove that every descendant is biologically included under a particular circumscription.

The projection may resolve descendant entries to their canonical registry identities and follow accepted overlay relationships to corresponding phylogenetic terminals.

This operation is an exploration of classification structure and explicit overlay assertions, not an independent biological-membership conclusion.

### 14.10 Biological-membership projection
A view intended to represent biological membership must use explicit membership assertions or a documented derivation from those assertions.

It must preserve the membership state, review outcome, evidence, and provenance of the underlying assertions.

Derived membership must identify its inputs, method, and applicable software version.

The interface must distinguish:

- Classification descendants.
- Accepted asserted biological members.
- Provisional or unresolved membership assertions.
- Accepted exclusions.
- Derived biological members.
- Conflicting membership assertions.
- Membership that has not been assessed.
Classification-descendant projections and biological-membership projections must not be presented as interchangeable.

### 14.11 MRCA projection
A calculated most recent common ancestor (MRCA) may be displayed as a projection, but must be labelled as calculated.

An MRCA projection does not establish monophyly or prove that a taxonomic concept corresponds to that clade.

It must remain distinct from reviewed clade correspondence and node association assertions.

### 14.12 Overlay independence
Overlays are independently versioned and must be reproducible from their pinned inputs.

Changing a classification or phylogenetic release does not silently update an existing overlay.

A new overlay revision must explicitly identify its new inputs. A published revision creates a new immutable overlay release.

## 15. Integrity invariants
The following rules are normative:

1. Registry identities are permanent and are not derived from names or provider IDs.
2. Taxonomic concepts and informal biological groupings have distinct typed identities.
3. Classification entries reference typed registry subjects.
4. A subject appears at most once in a classification release.
5. Classification placement is distinct from biological membership.
6. Source assertions are preserved independently of canonical mappings and review decisions.
7. Persistent source mappings and review decisions have independently identifiable records.
8. Unresolved source records remain available in their original hierarchy.
9. Roots are explicitly declared; null parentage alone does not establish a root.
10. The accepted primary hierarchy is acyclic and allows multiple roots.
11. A non-root placed entry has exactly one accepted primary placement.
12. Non-accepted primary assertions do not establish an accepted hierarchy position.
13. Alternative placements do not alter the accepted primary hierarchy.
14. Names and ranks are assertions or selections, not identities.
15. Membership state and review outcome are distinct.
16. Absence of a membership assertion does not establish exclusion.
17. Coverage claims identify their scope, expected universe, state, and assessment basis.
18. Direct and derived membership remain distinguishable.
19. Evidence roles and evidence considered during review remain recoverable.
20. Every classification revision and published release is an immutable snapshot.
21. Published classifications pin exact registry, source, mapping, decision, policy, membership, and transformation inputs actually used.
22. Source-classification datasets and releases have their own permanent internal identities.
23. Every overlay has its own permanent identity and immutable revisions and published releases.
24. An overlay may involve more than two datasets without requiring all-to-all relationships.
25. Overlays pin exact participating releases and endpoint identities.
26. Overlay relationships do not modify participating datasets.
27. Classification-descendant projections do not establish biological membership.
28. Biological-membership projections require explicit membership assertions or documented derivations.
29. Missing or unresolved information must not be interpreted as certainty or biological absence.
30. Provenance and review history must remain recoverable.
31. Structural validity does not imply scientific acceptance.

## 16. Shared conventions and repository compatibility

### 16.1 Shared data conventions
This contract depends normatively on **CladoVision Shared Data Conventions v1.0** for shared record identity, versioning, timestamps, missing-value semantics, provenance, controlled vocabularies, integrity, and immutable publication.

Where this contract defines classification-specific semantics, those definitions supplement the shared conventions without contradicting them.

### 16.2 Persistent record identities
Persistent classification records use the shared typed UUIDv4 identity convention.

This includes classification datasets and releases, revisions, working branches where persistently identified, entries, placement assertions, name and rank assertions, name and rank selections, membership assertions, coverage claims, validation reports, and overlay records.

Source-classification datasets and releases have their own permanent internal identities, as specified in §4.1.

Overlay datasets, overlay revisions, overlay releases, and overlay relationship assertions require permanent typed identities.

Registry or biological-grouping assertions also require permanent typed identities under their governing contracts.

Review decisions, source assertions, source mappings, source snapshots, and release manifests must have persistent identities where they are maintained as independently addressable records.

### 16.3 Registry contract dependency
This contract depends normatively on **Canonical Registry Contract v1.0**. The dependency direction is Shared Data Conventions v1.0 → Canonical Registry Contract v1.0 → Classification Contract v1.7; the Registry Contract does not normatively depend on this Classification Contract.

Published classification releases pin the exact normative contract versions in their release-input manifests under §12.6. This candidate remains subject to final cross-contract review.

The Registry Contract is the authoritative normative dependency for taxonomic concept identities and lifecycle semantics, informal biological grouping identities and lifecycle semantics, source-specific `NameUsage` records, external identifiers, source-to-subject mappings, concept relationships, shared membership semantics, registry-owned membership assertions, review decisions, and immutable registry snapshots.

Membership assertions owned by source, classification, independent membership, or calculated-output datasets remain in those owning datasets. Their shared semantics follow Registry Contract §11, while their identities, revisions, and publication are governed by their owning datasets and applicable contracts.

### 16.4 Provider adapter contracts
Provider adapter contracts govern provider-specific acquisition, source records, release metadata, licensing, and normalization.

Their exact versions must be pinned when formalized and used as normative dependencies where applicable.

Provider-specific behavior must not override the identity and classification rules in this contract.

### 16.5 Rank vocabulary dependency
The controlled rank vocabulary must be defined by a named, versioned contract or vocabulary specification.

Its exact version must be pinned by each published classification release that uses it.

### 16.6 Other membership target types
Additional biological membership target types may be introduced only after their authoritative identity and relationship semantics are defined in the relevant registry contract.

The classification contract must not independently invent persistent identity semantics for those target types.

### 16.7 Repository compatibility
The repository's existing single-root policy conflicts with this contract's explicit forest model.

The existing policy must be revised or explicitly superseded before this contract is treated as authoritative for implementation.

This requirement does not imply migration of legacy datasets.

Legacy data and runtime behavior may remain separate from the new architecture until an explicit compatibility or replacement plan is approved.

The current application, loaders, settings, and legacy schemas are not presumed to implement this contract.

### 16.8 Contract versioning
This document is Classification Contract v1.7.

Changes to its normative semantics require a new contract version and must preserve the history of prior versions.

Normative dependencies must be identified by exact versions once those dependencies are finalized.

## 17. Governing principle
CladoVision preserves the distinction between biological identity, source assertions, canonical mappings, classification placement, membership, review decisions, evidence, and relationships between independent datasets.

It preserves disagreements rather than hiding them, records uncertainty rather than silently resolving it, and makes published results reproducible by pinning their exact inputs.

**Preserve source meaning. Separate identity from classification. Make uncertainty explicit. Keep datasets independent. Make every published result reproducible.**
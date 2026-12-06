# CladoVision Canonical Registry Contract v1.0

**Status:** Draft architectural contract — pending final cross-contract review.  
**Version:** 1.0  
**Normative dependency:** CladoVision Shared Data Conventions v1.0  
**Revision history:** v1.0 — Draft updated with established typed name-subject mappings, normalized name vocabularies, shared taxonomic-concept and informal-grouping lifecycle states, explicit `replaced_by` semantics, mandatory human review of accepted mappings, shared membership semantics, and directional normative dependencies.

## 1. Purpose and scope

This contract defines the central CladoVision registry for taxonomic concepts and informal biological groupings. The registry provides stable identities and evidence-backed records that can be referenced by source classifications, curated classifications, membership datasets, overlays, and other datasets.

The registry is not a classification, a source provider, a phylogenetic hypothesis, or a display model. It does not select one provider hierarchy as universally authoritative. It preserves source records and disagreements, records CladoVision's mappings and decisions separately, and publishes immutable snapshots of the registry state.

This contract defines:

- Registry record types, identities, and ownership.
- Taxonomic concept and informal biological grouping identity.
- Source-specific name usages and their mappings.
- External provider identifier cross-references.
- Source-to-subject mappings and name-resolution decisions.
- Concept-to-concept relationship assertions.
- Review decisions and their append-only history.
- Source preservation, provenance, versioning, and registry snapshots.
- Structural, provenance, and review validation.

The registry does not own classification-specific parentage, rank selections, or placements. It does not determine phylogenetic topology or make a taxonomic concept equivalent to a phylogenetic node.

## 2. Normative dependencies and principles

### 2.1 Normative dependencies

This contract adopts:

- **CladoVision Shared Data Conventions v1.0** for record identity, versioning, dates, missing values, controlled vocabularies, provenance, source snapshots, integrity, transformations, and immutable publication.

If the normative dependency changes, registry schemas and published snapshots must identify the exact dependency version used. A conflict must be recorded and resolved through an explicit contract revision; it must not be settled by silently overriding the dependency.

### 2.2 Governing principles

1. A canonical taxonomic identity represents a taxonomic concept under a particular circumscription, not a name, provider identifier, or source record.
2. Taxonomic concepts and informal biological groupings have distinct identities and record types.
3. Names, external identifiers, mappings, and relationships are independently identifiable records or assertions, not identities.
4. Source assertions, registry mappings, review decisions, and curated classification decisions remain distinguishable.
5. The registry does not create one globally authoritative parent, rank, accepted name, or classification.
6. Provider hierarchies and unresolved source records remain accessible in their original source context.
7. Identity is permanent. Material changes in circumscription create a new concept identity; they do not repurpose an existing one.
8. Published registry snapshots are immutable and resolve references against their pinned state, never against whichever registry state is current at load time.

## 3. Registry boundaries and ownership

### 3.1 Records owned by the registry

The central registry owns:

- Permanent identities for canonical taxonomic concepts and informal biological groupings.
- Concept circumscription records and registry-owned evidence about those circumscriptions.
- Source-specific name-usage records and their effective mappings to zero or one typed registry subject (`taxon_concept` or `informal_grouping`) in a snapshot.
- External identifier cross-reference records and their source-release history.
- Source-to-subject mapping records and their review-decision history.
- Name-resolution cases and resolution decisions.
- Concept relationship assertions and their review history.
- Registry-owned membership assertions that define or document taxonomic-concept circumscriptions.
- Registry snapshots and their manifests.

Registering an informal biological grouping does not make its explicit membership assertions registry-owned. Such assertions remain with their appropriate source, classification, or independent membership dataset, according to their origin and purpose.

Each record's identity and history remain in its owning dataset. A registry reference to a source, classification, or membership record does not transfer ownership of that record to the registry.

### 3.2 Records not owned by the registry

The registry does not own:

- Provider source classifications or their original hierarchy assertions.
- Classification entries, roots, placements, or classification-specific rank and name selections.
- Membership assertions other than those defining or documenting taxonomic-concept circumscriptions. This includes explicit informal-grouping assertions owned as specified in §11.3 and calculated membership outputs retained by their identifiable, versioned owning datasets or output collections.
- Phylogenetic nodes, topology, or evolutionary hypotheses.
- Taxonomy-to-phylogeny overlay assertions.
- Presentation labels, UI groupings, or visualization-derived structure.

The applicable owning dataset controls those records' identities, versions, provenance, and history. References among these layers must use typed identities and the exact dataset or release context required by the owning contract.

## 4. Record identity and common record rules

### 4.1 Identity format

Every persistent registry record requiring independent reference has a permanent opaque UUIDv4 identity using the shared typed format:

`pe:<record-type>:<UUIDv4>`

The UUID is generated internally. It must not encode a name, rank, provider, source identifier, or biological meaning. An identifier is never reassigned or reused.

### 4.2 Registry record types

The registry uses the following record types. The typed prefixes below are the record-type values for this contract.

| Record type | Typed ID prefix | Purpose |
| --- | --- | --- |
| Taxonomic concept | `pe:taxon:` | Permanent identity for a taxonomic concept under a circumscription |
| Informal biological grouping | `pe:biological-grouping:` | Permanent identity for a registered informal biological grouping |
| Circumscription record | `pe:circumscription:` | Evidence and description associated with a concept's circumscription |
| Name usage | `pe:name-usage:` | A source-specific use of a name |
| Source-record reference | `pe:source-record:` | Internal handle for a retained or referenced provider record |
| External identifier cross-reference | `pe:external-id:` | Provider identifier linked to its source-record context |
| Source-to-subject mapping | `pe:source-mapping:` | Mapping assertion from a source record, external identifier, or name usage to a typed registry subject |
| Name-resolution case | `pe:name-resolution-case:` | Persistent original input and resolution context |
| Resolution decision | `pe:resolution-decision:` | Append-only decision about a case or candidate |
| Concept relationship assertion | `pe:concept-relationship:` | Evidence-backed relationship among taxonomic concepts |
| Registry membership assertion | `pe:membership:` | Registry-owned membership assertion defining or documenting a circumscription |
| Review decision | `pe:review-decision:` | Append-only review record for a registry assertion or record |
| Reassessment notice | `pe:review-trigger:` | Record that a prior decision needs review after relevant inputs change |
| Source snapshot | `pe:snapshot:` | Immutable retained source snapshot, following Shared Data Conventions |
| Registry snapshot | `pe:registry-snapshot:` | Immutable published registry state |

These prefixes do not replace the identity rules in Shared Data Conventions. If another contract already defines a shared record type, this contract must use that contract's type rather than minting a conflicting identity type.

### 4.3 References and missing values

- Every internal reference uses the complete typed ID and must resolve within the record's declared dataset or snapshot context.
- Provider-native identifiers are external cross-references, never canonical internal IDs.
- `null` represents an unknown or unavailable value only where the field permits null.
- An inapplicable optional field is omitted.
- A known empty collection is `[]`.
- Unresolved mapping and resolution states are represented by explicit mapping statuses and resolution-decision records; they do not redefine the meaning of `null`.
- A null effective-subject reference means that no effective subject is established; the reason is determined by the applicable mapping status and resolution-decision records.
- Missing information must not be represented with arbitrary strings such as `"unknown"` in fields intended for IDs, dates, or measurements.

### 4.4 Shared fields and controlled status

Persistent records follow the shared provenance, timestamp, version, status, and integrity conventions. Record lifecycle status and assertion review outcome are separate dimensions.

Taxonomic concepts and informal biological groupings share the lifecycle states `active`, `provisional`, and `deprecated`. These lifecycle states are distinct from source name-usage status, canonical mapping outcome, and assertion review outcome. `unresolved` and `rejected` are outcomes for assertions or decisions, not subject lifecycle states. A deprecated subject remains resolvable for historical references and is not deleted or reused.

Any registry-specific status vocabulary must be named, versioned, and pinned by snapshots that use it.

## 5. Taxonomic concepts

### 5.1 Concept identity

A `TaxonomicConcept` represents a taxonomic group under a particular circumscription. Its `pe:taxon:` identity is independent of:

- Scientific or common names.
- Provider records or provider identifiers.
- Rank.
- Parent, child, or classification placement.
- A phylogenetic node or terminal.

A concept may exist in the registry without appearing in any classification. The same concept may be referenced by multiple source and curated classifications, each of which determines its own placement and rank assertions.

### 5.2 Circumscription

The registry owns the identity-defining circumscription and its supporting evidence. A `CircumscriptionRecord` must identify the concept, describe or reference the evidence and interpretation defining its scope, and retain relevant provenance.

Where explicit included, excluded, or uncertain members are maintained as records, their ownership follows §11. Registry-owned membership assertions that define or document a concept's circumscription must reference that concept and preserve evidence and review history.

Classification entries and descendants must not be used as a substitute for concept circumscription or as proof of biological membership.

### 5.3 Identity-changing decisions

An ordinary name change, corrected source mapping, or placement change does not by itself create a new concept identity.

A materially different circumscription, including a split or lump, requires new concept identity decisions and explicit relationship assertions. Existing concept IDs and their histories remain available. A new interpretation must not silently rewrite the circumscription represented by an old identity.

### 5.4 Concept lifecycle

A concept record is permanent and has one shared subject lifecycle state: `active`, `provisional`, or `deprecated`. Deprecation does not erase the concept or its historical mappings, relationships, or snapshots.

The lifecycle status of a concept is not the review outcome of a mapping, relationship, membership assertion, or classification placement involving that concept.

## 6. Informal biological groupings

An `InformalBiologicalGrouping` is a registry subject with a distinct `pe:biological-grouping:` identity. It is not a taxonomic concept and must never be assigned a taxonomic concept ID solely because it appears in a classification or overlay.

A grouping record must preserve its biological meaning, defining criteria, descriptive information, evidence, provenance, and lifecycle history. These criteria and descriptive records do not make explicit membership assertions registry-owned. Such assertions remain with the appropriate source, classification, or independent membership dataset according to their origin and purpose, as specified in §11.3. A grouping may exist without appearing in a classification. A classification may reference it through a typed subject reference defined by its own contract.

Informal groupings do not acquire a taxonomic rank or global taxonomic parent by virtue of registry membership. Classification-specific placement remains in the classification dataset.

Informal biological groupings are distinct from curated, imported, or user-created collections, bookmarks, and graph annotations. Those are separate future application capabilities and are outside the scope of this contract.

An informal biological grouping uses the same lifecycle states as a taxonomic concept: `active`, `provisional`, or `deprecated`. This shared vocabulary does not merge their record types, identities, or semantics.

## 7. Source-specific name usages

### 7.1 Name-usage identity and contents

A `NameUsage` is an independently identifiable, source-specific record of a name as used by a provider or other cited source. The same spelling used in two source records or releases may correspond to distinct name-usage records.

Original provider records, including their name assertions in native form, remain preserved in their source records wherever licensing and technical constraints permit. The Registry's `NameUsage` is a normalized, independently identifiable interpretation of a source-specific usage; it does not replace or rewrite the original assertion.

A name-usage record must preserve, where available:

- The verbatim name and source terminology.
- The normalized name type: `scientific`, `common`, `vernacular`, or `other`.
- The source record and source snapshot or release context.
- The source provider's name-type and usage-status assertions, in their original terminology.
- The normalized usage status: `accepted`, `synonym`, `historical`, `alternative`, `uncertain`, or `other`.
- Provenance and source licensing or retention restrictions.

A name string is not a registry identity. Name usages must not be merged merely because their strings match.

A `NameUsage` identity and its source assertions do not change when its canonical mapping changes. Mapping state and review decisions are held in separate, independently identifiable records; they are not mutable state owned by the name-usage record.

### 7.2 Usage status

Name type, name-usage status, source-provider assertions, canonical mapping, and mapping review outcome are separate dimensions. `synonym` is a name-usage status, not a name type. The source's original assertions and terminology must be preserved separately from CladoVision's normalized interpretation.

The normalized name-type vocabulary is `scientific`, `common`, `vernacular`, and `other`. The normalized name-usage status vocabulary is `accepted`, `synonym`, `historical`, `alternative`, `uncertain`, and `other`. Both are controlled, versioned vocabularies. If a source value cannot be represented, preserve the original assertion and use `other` with the original value and explanation retained.

A provider's assertion that a name usage is accepted does not imply that CladoVision has accepted its canonical mapping. An accepted mapping requires its own reviewed `ResolutionDecision`.

### 7.3 Mapping a name usage

Within a particular immutable registry snapshot, the applicable mapping and decision records determine the effective subject associated with a `NameUsage`: zero or one typed registry subject, either a `TaxonomicConcept` (`taxon_concept`) or an `InformalBiologicalGrouping` (`informal_grouping`). The `NameUsage` record itself does not store or own this mutable mapping state.

The effective subject is supported by a `SourceToSubjectMapping` record and its applicable resolution decision, not by changing the name-usage identity. Mapping status is separate from resolution-decision outcome. A provisional mapping may retain one proposed subject, but that subject is not effective and the mapping is not an accepted resolution. Only an accepted, human-reviewed mapping establishes an effective canonical subject. An unassessed usage has no effective subject when no mapping or resolution-decision record has yet been created; this absence is not a mapping status or resolution-decision outcome. Where mapping and decision records exist, their statuses and outcomes determine the effective subject as specified in §§9.1 and 9.3. An unresolved or rejected mapping has no effective subject.

Multiple name usages, including usages with synonym status, may map to the same typed subject when supported by evidence and review. A usage must not have more than one effective subject in the same registry snapshot. If its mapping changes over time, each snapshot preserves the mapping and decision applicable in that snapshot; historical mapping records are not overwritten.

### 7.4 Informal-grouping names

A classification may reference Registry `NameUsage` records for informal biological groupings. When a name usage denotes an informal grouping, its applicable mapping may resolve to the typed `informal_grouping` subject; it does not create or imply a taxonomic concept. As with other name usages, the effective subject may be a `taxon_concept`, an `informal_grouping`, or null, and is determined by the mapping and decision records for that snapshot rather than stored on the `NameUsage`.

## 8. Source records and external identifiers

### 8.1 Source-record references

A `SourceRecordReference` provides an internal typed handle to a provider record without changing or replacing the provider's original record or ID. It must identify, where available:

- Provider or source.
- Provider-native record identifier and record type.
- Source snapshot and provider-native release.
- A permitted retained-record location or integrity reference.
- Provenance and applicable retention or redistribution restrictions.

The source record remains distinct from its normalized registry records. Unknown source fields must be retained in native records wherever licensing and technical constraints permit.

### 8.2 External identifier cross-references

An `ExternalIdentifierCrossReference` preserves an external provider identifier in its provider, record-type, source-release, and snapshot context. It references the applicable `SourceRecordReference`; it is not itself a taxonomic concept identity or a source-to-subject mapping decision.

The cross-reference represents the provider-assigned identifier and its association with a source record; the `SourceRecordReference` represents the underlying provider record and its context. A separate `SourceToSubjectMapping` is the CladoVision assertion associating either the source record or the release-specific external identifier with zero or one typed registry subject. Its applicable review decision records the assessment and outcome; neither the identifier nor the source record itself is the canonical mapping.

An external identifier may have different historical mappings or source-record associations in different provider releases. Each release-specific cross-reference and mapping is retained; a later provider release or assignment must not overwrite an earlier one. Provider name, URL, identifier string, or release label must never be used as a CladoVision canonical ID.

If an identifier is reused, ambiguous, changed, or associated with conflicting source records in one release, the conflicting references and release-scoped mapping assertions remain visible. Each mapping and review decision must identify the exact provider, release, external identifier, and source-record context it assessed; no association or canonical mapping may be silently selected or overwritten.

### 8.3 Source snapshots

Source snapshots follow Shared Data Conventions v1.0. Where permitted, a snapshot preserves original provider records in native form, including currently unused fields. Its manifest records provider, provider-native release, retrieval timestamp, acquisition method, endpoint or query context, licensing and retention restrictions, and SHA-256 content integrity information.

Where raw retention or redistribution is prohibited, retain permitted identifiers, provenance, retrieval and license metadata, and other allowed integrity information. Do not imply that missing raw data means missing source provenance.

## 9. Source-to-subject mappings and name resolution

### 9.1 Mapping record

A `SourceToSubjectMapping` is a persistent CladoVision assertion linking a specific source-record, external-identifier cross-reference, or name-usage identity to zero or one typed registry subject within its stated provider, source-release, and registry-snapshot context. A subject target is explicitly typed as `taxon_concept` or `informal_grouping`.

Each mapping is a distinct assertion about the exact mapping input it identifies: a source record, an external-identifier cross-reference, or a name usage. A source-record mapping does not automatically determine mappings for name usages associated with that record. A name-usage mapping does not overwrite or modify a source-record mapping. This permits separate mappings for multiple names, ambiguous identifications, or conflicting assertions within one source record. Each mapping retains its own mapping-input identity, target, evidence, source context, and review history.

The record must identify:

- The source-record, external-identifier cross-reference, or name-usage identity and exact source context.
- The mapping status and typed target subject ID, if any; a provisional target is a proposal, not an effective subject.
- The resolution case and review-decision records that support or assess the mapping.
- The evidence and provenance for the mapping.
- The applicable registry snapshot or version context.

Mapping status is distinct from resolution-decision outcome. The permitted combinations are:

| Mapping status | Resolution-decision outcome | Effective subject |
| --- | --- | --- |
| `accepted` | `accepted` | Exactly one typed subject |
| `provisional` | `unresolved` | None; one proposed target may be retained |
| `unresolved` | `unresolved` | None |
| `rejected` | `rejected` | None |

An accepted mapping has exactly one typed subject target and a human-reviewed `accepted` resolution decision. A provisional mapping may retain one proposed subject, but that proposal is never an effective canonical subject. An unresolved or rejected mapping has no effective subject. A source-to-subject mapping is not a classification placement.

### 9.2 Name-resolution case

A `NameResolutionCase` preserves an input that requires resolution. It must retain the original input without destructive normalization and, as applicable:

- Input kind and context, including a source record, name usage, provider identifier, or literal query.
- Original source or user-supplied value.
- Source release, snapshot, and provenance.
- Candidate typed registry-subject identities considered and the registry snapshot from which they were drawn.
- Evidence, matching method, method version, and relevant notes.

Normalization may produce additional search values but must not replace the original input. Matching by name alone does not establish identity.

### 9.3 Resolution decisions and outcomes

A `ResolutionDecision` is a persistent, append-only decision record linked to a resolution case or source mapping. Its outcome is one of:

- `accepted`
- `rejected`
- `unresolved`

A `ResolutionDecision` is the specialized review-decision record for name resolution and source-to-subject mapping. A duplicate generic `ReviewDecision` is not required for the same decision. Other registry assertion reviews use `ReviewDecision` records and may reference the resolution history they rely on.

An accepted decision for an input identifies exactly one selected candidate registry subject. An unresolved decision leaves the input without an effective selected subject. A provisional mapping may retain one proposed candidate subject, but this is mapping status, not a resolution-decision outcome; its decision remains unresolved until the input is accepted or rejected. A rejected input-level decision records that the entire input is rejected as a matchable registry input; it does not mean that one candidate alone was rejected.

Candidate-level assessments must identify the particular candidate. Rejecting a candidate does not reject the entire input. A candidate rejection alone does not create a source-to-subject mapping or settle the input-level outcome. If every current candidate is rejected, the input remains unresolved unless an explicit input-level decision rejects it.

Deterministic matching may generate a proposed mapping, but must not silently create an accepted canonical mapping. Every accepted canonical mapping is a human-reviewed, version-controlled decision. Automated candidate generation may support a reviewer but does not substitute for that review.

### 9.4 Decision record contents

Each resolution or mapping decision must preserve, as applicable:

- Its permanent typed identity and decision scope.
- The original input and exact source or registry snapshot context.
- All candidates considered at decision time and candidate-level dispositions.
- Selected typed registry-subject identity, if any.
- Outcome and rationale or notes.
- Evidence considered, including source identifiers, source versions, and evidence roles.
- Human reviewer identity for every accepted canonical mapping, plus any responsible process and the UTC decision timestamp.
- The prior decision it supersedes, if applicable.

A later decision does not edit or erase a prior decision. Supersession references must resolve and must not form a supersession cycle.

## 10. Concept relationship assertions

### 10.1 Relationship records

A `ConceptRelationshipAssertion` is a persistent, evidence-backed assertion between taxonomic concepts. It must identify the relationship type, endpoints, scope or circumscription context where relevant, source assertions, evidence, provenance, and review decisions.

Relationship assertions do not change concept identity, create classification parentage, assert rank, or imply membership unless a separate assertion states that relationship.

### 10.2 Relationship types and directionality

| Relationship type | Direction and endpoint cardinality | Meaning |
| --- | --- | --- |
| `split_into` | One source concept to two or more target concepts | The source concept is the pre-split concept; targets are the concepts resulting from the documented split. |
| `merged_into` | Two or more source concepts to one target concept | Source concepts are the concepts merged; the target is the resulting concept. |
| `replaced_by` | One source concept to one target concept | The source registry concept has been superseded by the target concept. This is a directional concept-level relationship, not a name replacement, nomenclatural synonym, or generic name-usage relationship. It is distinct from `merged_into` and `split_into` and must not be used as a generic substitute for either. |
| `overlaps_with` | Two distinct concepts; symmetric and unordered | Their circumscriptions overlap under the cited evidence. It does not imply containment or congruence. |
| `congruent_with` | Two distinct concepts; symmetric and unordered | Their circumscriptions are assessed as congruent under the stated evidence and context. It does not merge their identities. |

For directed relationships, the source and target orientation is normative. For symmetric relationships, neither endpoint is biologically or temporally prior; duplicate reversed assertions for the same evidence and context must not be used to manufacture direction.

A split or merge represented by one assertion must include all participants in its endpoint sets. Related pairwise representations, if used by an implementation, must preserve the identity of the common event so the split or merge is not mistaken for unrelated pairwise relationships.

### 10.3 Relationship history and review

Relationship assertions and decisions are append-only. A changed interpretation creates a new assertion or decision linked to the prior record. Conflicting relationship assertions remain available with their sources, evidence, review outcomes, and provenance.

No relationship is inferred transitively unless a documented, versioned derivation explicitly computes a result. In particular, `overlaps_with` does not imply inclusion, and `congruent_with` does not merge concepts. Synonymy is a name-usage status, not a concept relationship; `replaced_by` describes supersession of one registry concept by another and is not a name replacement, nomenclatural synonym, or generic name-usage relationship.

## 11. Shared membership semantics and registry-owned assertions

The Registry Contract defines the shared semantics for membership assertions without taking ownership of every such record. A membership assertion identifies:

- A typed biological subject.
- A typed membership target.
- An explicit membership state.
- Whether the assertion is direct or derived.
- Its evidence, provenance, and applicable review outcome and history.

Each endpoint uses an explicit typed identity resolved under its owning identity contract. The registry supplies persistent identities for taxonomic concepts and informal biological groupings; it does not thereby own membership records involving those subjects when another dataset owns the records.

### 11.1 Membership state

Membership state describes the biological membership assertion, not its review outcome. The shared membership-state vocabulary in this contract is:

- `included`: Membership is explicitly asserted.
- `excluded`: Non-membership is explicitly asserted.
- `uncertain`: An assessment has been made, but the membership question remains unresolved.
- `not_assessed`: No membership assessment has been made.

`excluded` is an affirmative assertion of non-membership. It must not be inferred from the absence of an inclusion assertion. Absence of a membership assertion is not equivalent to `excluded`, `uncertain`, or `not_assessed`; it means that no membership assertion is present. Every membership assertion must identify its state explicitly. Where a source uses different terminology, preserve the original source value alongside any normalized state.

Review outcome is independent of membership state. Membership assertions use the review outcomes `accepted`, `provisional`, `unresolved`, and `rejected`. An accepted `included` assertion accepts the inclusion claim; an accepted `excluded` assertion accepts the non-membership claim. A provisional or unresolved assertion does not establish an accepted membership conclusion. A rejected assertion records that the assertion was reviewed and rejected; it is not an accepted assertion of the opposite state. Conflicting assertions remain independently available with their evidence, provenance, and review histories; they must not be silently reconciled.

### 11.2 Direct and derived membership

Direct membership records an explicit assertion. Derived membership records a result calculated from identified inputs and must remain distinguishable from direct assertions. A derived assertion or output identifies its inputs, derivation method, applicable method or software version, provenance, and revision history. Derived results must not overwrite or masquerade as direct assertions.

When a derivation process is not itself a dataset, its results must be stored in an identifiable, versioned owning dataset or output collection with a permanent typed identity, inputs, derivation method, applicable method or software version, provenance, and revision history. The process may be recorded as the responsible derivation agent, but it is not the permanent storage or ownership boundary.

### 11.3 Membership record ownership

The registry owns explicit membership assertions only when they define or document a taxonomic concept's circumscription. It does not automatically own explicit membership assertions for informal biological groupings. Those assertions remain with the appropriate source, classification, or independent membership dataset according to their origin and purpose. Ownership of other membership records remains with their respective datasets:

- Provider-supplied assertions remain in source datasets.
- Curated classification assertions remain in classification datasets.
- Independently maintained assertions remain in independent membership datasets.
- Calculated membership outputs remain in their identifiable, versioned owning datasets or output collections.

Shared membership semantics do not transfer record identity, release, evidence, provenance, review history, or revision history to the registry. A registry snapshot or classification release pins external membership records only when it actually uses them. Membership must not be inferred solely from matching names, provider identifiers, concept mappings, or classification placement.

## 12. Lifecycle, review, and historical decisions

### 12.1 Identity and lifecycle

Taxonomic concept and informal-grouping identities are permanent. Their records are not deleted or reused. Both record types use the shared lifecycle states `active`, `provisional`, or `deprecated`. A lifecycle state represented in a published registry snapshot is immutable within that snapshot; a later snapshot may represent a revised state for the same permanent subject identity. The earlier snapshot retains its original state and remains independently inspectable. No published record or snapshot is modified in place.

A record that is no longer an appropriate default reference is retained with its applicable lifecycle status, reason, and history preserved.

Lifecycle status is distinct from mapping status and resolution-decision outcome. A concept may remain `active` while a mapping is `provisional` or its resolution decision is `unresolved` or `rejected`; relationship review status is likewise independent.

Source name usages and source records preserve the status and values asserted by their source; source status must not be rewritten as a registry lifecycle status.

### 12.2 Append-only decisions

Mapping decisions, resolution decisions, relationship decisions, and other review decisions are append-only. Corrections and new evidence create new records that reference the decision or assertion they supersede. Historical identities, decisions, evidence, and source inputs remain resolvable in later snapshots.

### 12.3 Reassessment triggers

Rebuilding registry data must reuse existing applicable review decisions. It must not silently rerun resolution and replace a reviewed outcome.

A new source release, changed source record, new source evidence, changed candidate set, or newly discovered candidate that may affect a decision must create a persistent reassessment notice or equivalent versioned pipeline record. The notice identifies the affected decision, changed inputs, reason for review, and relevant versions. Creating the notice does not alter the historical outcome or review status of a published decision; that decision remains as published in its original snapshot.

A new review creates a new decision record. Until then, a newer build may expose that reassessment is required, but must not present the old decision as newly reviewed or modify its historical outcome or review status.

## 13. Provenance, versioning, and registry snapshots

### 13.1 Provenance

Registry records use the shared provenance structure. Provenance identifies relevant providers, source record IDs, source snapshot IDs, provider-native releases, retrieval timestamps, methods, and notes. Transformations, mappings, interpretations, and decisions must identify their evidence and preparation method where applicable.

Original provider records must be retained in native form wherever licensing and technical constraints permit. Unknown fields must not be discarded from retained raw records. Provider-specific extensions remain namespaced until their semantics are understood.

### 13.2 Independent version systems

The following version systems remain separate:

- **Schema version:** Structure and interpretation, using semantic versioning.
- **Registry dataset version:** A published collection of registry records and decisions.
- **Registry snapshot identity:** A permanent typed ID for one immutable registry state.
- **Provider source release:** The provider-native release or version used as input.

A human-readable version label does not replace a permanent snapshot or release identity. Provider-native release identifiers are preserved wherever available.

### 13.3 Registry snapshots

A `RegistrySnapshot` is an immutable publication of the registry state. It has a permanent typed identity and a manifest identifying:

- Snapshot ID, registry dataset identity, dataset version, and schema version.
- Publication timestamp in ISO 8601 UTC.
- The exact concept and informal-grouping identities and records included.
- Circumscription records, name usages, source-record references, external identifier cross-references, source-to-subject mappings, concept relationship assertions, registry-owned membership assertions, and decision histories included.
- Reassessment notices associated with decisions included in the snapshot.
- Exact source snapshots and provider-native releases used.
- Methods, transformations, software versions, and configuration used to build the snapshot.
- Licensing and retention restrictions.
- Content hashes using the shared SHA-256 convention for snapshot artifacts and retained source content where permitted.

All internal references in a snapshot resolve to records in that snapshot or to explicitly permitted external records pinned by identity, release, and provenance. A snapshot must not resolve an identity against a later registry state.

### 13.4 Immutability and reproducibility

Published registry snapshots are immutable. Corrections, new mappings, new decisions, or changed source inputs produce a new registry snapshot and dataset version; they do not overwrite a published snapshot.

A snapshot must be reproducible from its manifest, retained source records where permitted, exact decisions, transformation descriptions, software/configuration versions, and hashes. If licensing prevents retention or redistribution, the snapshot preserves permitted provenance and restrictions and reports the limitation explicitly.

## 14. Validation and publication

Validation distinguishes structural validity, provenance completeness, and scientific or curatorial review. One category does not substitute for another.

### 14.1 Structural validation

Structural validation must check:

- Typed UUIDv4 identities are valid, unique, permanent, and used for the correct record type.
- Required internal references resolve within the declared snapshot or permitted external release context.
- Taxonomic concepts and informal groupings use distinct identity types.
- Taxonomic concepts and informal biological groupings use only the shared lifecycle states `active`, `provisional`, or `deprecated`; lifecycle status is not an assertion review outcome.
- Concepts do not acquire global parent or rank properties from registry records.
- Name usages preserve their source identity and assertions; their effective typed subject for a snapshot is derived from applicable mapping and decision records, not stored as mutable mapping state on the `NameUsage`.
- Mapping status, resolution-decision outcome, and effective target follow the combinations in §9.1: accepted/accepted has exactly one typed subject; provisional/unresolved has no effective subject and may retain one proposed target; unresolved/unresolved has no subject; rejected/rejected has no subject. A provisional target is never an effective canonical subject.
- Each source-to-subject mapping applies only to its declared source-record, external-identifier, or name-usage mapping-input identity. A source-record mapping does not determine associated name-usage mappings, and a name-usage mapping does not modify the source-record mapping; each mapping retains independent evidence, context, target, and review history.
- External identifiers remain provider-assigned cross-references with provider, record-type, source-release, and source-record context, not canonical IDs. A mapping that references one pins that exact context; changed or conflicting associations remain separately traceable and do not overwrite historical mappings.
- Source-to-subject mappings and resolution decisions agree on scope, typed target, mapping status, decision outcome, and candidate disposition without conflating mapping status with decision outcome.
- Membership assertions use typed subject and target references, one explicit state from the vocabulary in §11.1, and a review outcome from the independent vocabulary in §11.1. Direct and derived assertions remain distinguishable; derived assertions identify their inputs, derivation method, applicable method or software version, provenance, and revision history. The owning dataset is retained as defined in §11.3.
- Candidate-level rejection is not treated as input-level rejection.
- Relationship types satisfy the endpoint cardinality and directionality in §10.2.
- Review-decision supersession references resolve and are acyclic.
- Snapshot references, record inventories, and version fields are internally consistent.

Validation must not impose a single global classification, parent, or rank on registry concepts.

### 14.2 Provenance validation

Provenance validation must check required source, snapshot, provider-release, evidence, review, transformation, licensing, and integrity references. Missing required provenance blocks publication unless a documented source-retention restriction permits only the reduced provenance set.

Original provider records, unknown fields, and source disagreements must not be silently removed from retained source data.

### 14.3 Scientific and curatorial review

Scientific review evaluates evidence and the justification for concept circumscriptions, mappings, and relationship assertions. Structural validation does not establish that a concept mapping or relationship is scientifically accepted.

Unresolved, provisional, or rejected assertions may remain available in a snapshot when their status, evidence, and provenance are explicit. A rejected resolution does not become an accepted mapping, and a rejected candidate does not imply rejection of the whole input.

### 14.4 Snapshot publication gate

A registry snapshot may be published only when:

- Structural validation passes.
- Required provenance and licensing metadata are present.
- The snapshot manifest pins the exact registry and source inputs and their versions.
- Decisions and unresolved mappings are represented without silent fallback or overwrite.
- The snapshot is immutable and its content integrity information is recorded.

Scientific uncertainty alone does not establish a structural failure, but it must remain visible and must not be presented as certainty.

## 15. Compatibility with Classification Contract v1.7 and repository specifications

### 15.1 Classification boundary

This contract supplies the typed taxonomic-concept and informal-grouping identities that Classification Contract v1.7 references. The classification dataset owns its entries, roots, placements, ranks, preferred-name selections, and classification-specific coverage claims.

Registry membership assertions are owned by the registry only when they define or document a taxonomic concept's circumscription. Registering an informal biological grouping does not transfer ownership of its explicit membership assertions to the registry; those remain in source, classification, or independent membership datasets according to origin and purpose. Calculated membership outputs remain in their identifiable, versioned owning datasets or output collections under §11.2. Classification Contract v1.7 §3.3 documents the compatible classification ownership boundary; it does not govern registry record ownership.

The registry neither creates a unified provider hierarchy nor requires concepts to appear in a classification. A registry relationship is not a classification placement or a phylogenetic overlay.

### 15.2 Legacy repository model

Existing repository documents and datasets describe a legacy taxonomic roster, `tax_` identifiers, and a single-root taxonomy. These remain compatibility references and are not silently reinterpreted as registry records under this contract.

The existing `tax_` identifier policy and single-root policy must be explicitly superseded or addressed before implementation. No migration of legacy datasets is proposed or authorized by this contract.

## 16. Final cross-contract review

The following items remain open. They do not change the decisions established in this revision.

### 16.1 Normative dependency and final review

Shared Data Conventions v1.0 is this contract's sole normative dependency and is retained as the versioned repository artifact [shared-data-conventions-v1.0.md](./shared-data-conventions-v1.0.md). Classification Contract v1.7 is a related architecture contract for compatibility and cross-contract review, not a normative dependency of this Registry Contract. The current draft remains conditional pending final cross-contract review.

**Pre-freeze requirement:** Complete the cross-contract review against the pinned Shared Data Conventions v1.0 and Classification Contract v1.7 artifacts.

## 17. Governing principle

The registry preserves the distinction between what a source records, what a name usage denotes, what a canonical concept represents, what a mapping decision accepts, and what a relationship assertion claims.

Canonical identity is permanent; evidence and decisions remain traceable; provider identifiers remain external; and published registry states remain reproducible.

**Preserve source identity. Define concepts by circumscription. Map explicitly. Keep decisions append-only. Publish immutable, verifiable snapshots.**

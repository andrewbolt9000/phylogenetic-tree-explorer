# CladoVision Collection and Annotation Contract v1.0

**Status:** Conditionally frozen  
**Version:** 1.0  
**Scope:** Collections, Annotations, saved overlay configurations, revisions, and published Collection snapshots  
**Normative dependencies:** [Shared Data Conventions v1.0](./shared-data-conventions-v1.0.md); [Canonical Registry Contract v1.0](./canonical-registry-contract-v1.0.md); [Classification Contract v1.7](./classification-contract-v1.7.md); [Phylogeny Data Contract v1.0](./phylogeny-data-contract-v1.0.md); [Taxonomy–Phylogeny Mapping Contract v1.0](./taxonomy-phylogeny-mapping-contract-v1.0.md)

## 1. Purpose

This contract defines two related but distinct mechanisms within CladoVision:

- **Collections** organize explicitly selected objects into curated sets.
- **Annotations** attach descriptive, interpretive, or contextual information to objects and groups of objects.

Collections and Annotations support research organization and interpretation without modifying authoritative Registry, Classification, Phylogeny, or Taxonomy–Phylogeny Mapping data. They have separate identities, data models, revision histories, lifecycle semantics, and responsibilities. A shared contract does not imply a combined data model.

### 1.1 Design principle

Each mechanism has a distinct responsibility. Do not introduce redundant organizational or descriptive features when existing capabilities adequately express the same information.

## 2. Terminology and boundaries

### 2.1 Collection

A Collection is a curated set of explicitly included objects, with optional organization into user-defined groups and ordering.

Collection membership expresses inclusion only. It does not assert biological, taxonomic, phylogenetic, or other semantic relationships.

### 2.2 Annotation

An Annotation is an independently identifiable descriptive or interpretive record associated with one or more explicitly identified targets.

An Annotation does not become an authoritative domain assertion merely because it describes a biological or phylogenetic subject.

### 2.3 Saved overlay configuration

A saved overlay configuration is a separate record type owned by the Collection and Annotation layer. It records a user's selections and presentation settings for exploring pinned taxonomy and phylogeny inputs. It is neither a Collection nor an Annotation and does not make scientific assertions.

The Application Architecture and Interaction Contract defines its user-facing behavior. This contract defines the configuration record's identity, history, references, and provenance.

### 2.4 Authoritative data boundary

Neither Collections, Annotations, nor saved overlay configurations may modify or supersede:

- Canonical Registry concepts.
- Source taxonomic assertions or Classification structures.
- Phylogenetic hypotheses, nodes, edges, or divergence estimates.
- Taxonomy–Phylogeny Mapping assertions or review assessments.

They may reference these objects and provide organizational or contextual information about them.

## 3. Identity and shared reference conventions

Collections, membership entries, Collection revisions, Collection snapshots, Collection lifecycle events, snapshot availability events, Annotations, Annotation revisions, Annotation lifecycle events, saved overlay configurations, and their revisions have stable, permanent, typed identities consistent with Shared Data Conventions v1.0. Their identities use the shared opaque UUIDv4 format. The record-type tokens are:

| Record | Record-type token |
| --- | --- |
| Collection | `collection` |
| Collection membership entry | `collection-membership` |
| Collection revision | `collection-revision` |
| Published Collection snapshot | `collection-snapshot` |
| Collection lifecycle event | `collection-lifecycle-event` |
| Snapshot availability event | `collection-snapshot-availability-event` |
| Annotation | `annotation` |
| Annotation revision | `annotation-revision` |
| Annotation lifecycle event | `annotation-lifecycle-event` |
| Saved overlay configuration | `saved-overlay-configuration` |
| Saved overlay configuration revision | `saved-overlay-configuration-revision` |

Identity and reference rules:

- Identity does not depend on titles, descriptions, or other mutable metadata.
- Renaming or changing metadata does not change identity.
- Archival, withdrawal, restoration, and duplication do not reuse or reassign an identity.
- Duplication and importing as a new local object create new local identities.
- Original identities from imported material are preserved as provenance, not substituted for local canonical IDs.
- Updating an existing local object requires an explicit update operation and creates a new revision; it does not modify a published revision or snapshot.
- References identify their target type explicitly. References to versioned datasets, releases, revisions, or snapshots preserve the exact version and context.
- References do not silently resolve to a different object merely because the original becomes unavailable or a newer version is introduced.

Persistent application-user identities used for ownership, authorship, or event actors follow the applicable application identity contract. This contract does not define an account or identity-provider system.

The contract relies on Shared Data Conventions v1.0 for common identity, timestamps, missing values, provenance, immutable publication, integrity, and reproducibility.

## 4. Collections

### 4.1 Purpose and membership

A Collection is a curated set of explicitly included objects. It may contain heterogeneous object types, including:

- Taxonomic concepts.
- Informal biological groupings.
- Phylogenetic nodes and edges.
- Sampled entities.
- Mapping assertions.
- Other Collections.

Membership uses explicit typed references and has its own stable identity. An object may appear at most once in any individual Collection revision or snapshot. A Collection membership entry means only that the object is included in that Collection. It does not imply that members share a biological relationship, form a clade, or constitute a taxonomic grouping.

Collection membership is a simple inclusion relationship. Taxonomic review statuses and other authoritative assessment states do not apply. Uncertainty, qualification, and commentary about members belong in Annotations or other appropriate assessment mechanisms.

### 4.2 Membership provenance

Where applicable, a membership entry preserves its creation method. The initial method vocabulary is:

- `manual`
- `imported`
- `duplicated`
- `automated` — reserved for future use and not used to create dynamic membership in v1.0.

Membership changes record the responsible user or process, ISO 8601 UTC timestamp, relevant Collection revision, and operation. An automated method does not make a Collection dynamic; v1.0 membership is an explicit, revisioned set.

### 4.3 Membership removal and history

Removing a member creates a new Collection revision. Removal does not erase the previous membership entry from historical revisions.

Re-adding an object after removal creates a new membership identity. The old identity and its history remain available. Reordering or regrouping a member does not create a new membership identity.

Each membership entry permanently represents the inclusion of its particular referenced object. Changing the target is represented as removal of the old membership entry and creation of a new entry with a new membership identity. The original entry remains in historical revisions.

Historical membership entries preserve the referenced identity and exact reference, former position and grouping, and relevant change provenance. Removing an object from a Collection does not invalidate or delete the referenced object.

### 4.4 Ordering and grouping

Collections support:

- User-defined member ordering.
- User-defined sections or groups.
- Heterogeneous members within groups.

Groups and ordering are organizational structures only. They do not represent biological or taxonomic assertions. The underlying membership structure remains distinguishable from its presentation.

### 4.5 Nested Collections

A Collection may include another Collection as a member.

- Nested Collections retain independent identities and membership.
- Including a Collection does not copy its members into the parent.
- Cycles are prohibited.
- Nesting depth may be constrained by application-level configuration.
- Each parent Collection revision and snapshot pins the exact nested Collection revision or published snapshot it references.

A pinned nested revision or snapshot remains the referenced object if the child Collection later changes, is archived, is withdrawn, or becomes unavailable. Unavailability does not substitute a newer child revision or invalidate the historical reference.

### 4.6 Collection metadata

A Collection has:

- A required title.
- An optional description.
- A creation timestamp.
- A last-modified timestamp.
- An individual owner.
- A lifecycle state.
- Visibility and access settings.
- A revision history.

The revision history is the authoritative record of content changes. Collections may also contain external references, including citations, DOIs, websites, and dataset references. External references use the shared reference mechanism and preserve available citation metadata and URLs. External content is not archived by this contract.

### 4.7 Collection lifecycle

The Collection lifecycle states are:

- `in_preparation`
- `active`
- `archived`
- `withdrawn`

These are states of the mutable Collection, not publication states. Publication belongs to individual immutable snapshots under §6. A Collection may have multiple published snapshots; its lifecycle state does not change or rewrite those snapshots.

`in_preparation` means the Collection is being assembled and is not yet available for ordinary use. `active` means it is available for ordinary use and may continue to be edited through new revisions.

Permitted lifecycle transitions are:

| Current state | Permitted next state |
| --- | --- |
| `in_preparation` | `active` |
| `active` | `archived`, `withdrawn` |
| `archived` | `active`, `withdrawn` |
| `withdrawn` | `active`, through an explicit restoration operation only |

Lifecycle changes are recorded as append-only Collection lifecycle events. Each event has a unique typed identity, ISO 8601 UTC timestamp, actor where applicable, event type, reason where provided, and previous and resulting state. The effective lifecycle state is determined from the event history; a later state does not overwrite prior events.

Archival and withdrawal preserve identity and historical references. Restoration returns the Collection to `active` through an explicit append-only lifecycle event and does not change Collection identity or historical revisions. A Collection state change does not itself publish, modify, withdraw, or restore a snapshot; snapshot availability is recorded separately under §6.5.

Permanent deletion is distinct from archival and withdrawal and is governed by applicable privacy and retention requirements.

### 4.8 Collection ownership and permissions

Collections have individual ownership in v1.0. Sharing a Collection does not transfer ownership.

Visibility levels are:

- Private.
- Selectively shared.
- Public.

Viewing permission does not imply editing permission. Team ownership, organizational ownership, and collaborative editing are outside v1.0 scope.

## 5. Collection revision history

Collections support immutable revision history. Meaningful changes create a new, independently identifiable revision. Earlier revisions remain inspectable.

A revision captures:

- The Collection identity.
- Membership entries and their stable identities.
- Member ordering and grouping or section structure.
- Relevant Collection metadata and access settings.
- Exact referenced object and dataset versions.
- Exact nested Collection revisions or snapshots.
- Revision author and ISO 8601 UTC timestamp.

Restoring an earlier revision creates a new revision; it does not erase intervening history. Revision history preserves sufficient information to compare revisions, including:

- Added and removed members.
- Changed object references.
- Ordering and grouping changes.
- Metadata and description changes.
- Changes to Annotations included in a published snapshot, where applicable.

Revision comparison is an application capability; the contract preserves the necessary history.

## 6. Collection publication and snapshots

### 6.1 Published snapshots

Publication creates a new, immutable snapshot of a Collection. A snapshot preserves:

- Collection identity and exact Collection revision.
- Membership, including membership-entry identities.
- Ordering and grouping.
- Relevant metadata.
- Exact object references and pinned dataset, release, revision, or snapshot versions.
- Applicable schema, vocabulary, and normative contract versions.
- Snapshot identity and publication provenance.
- Content-integrity information, including applicable content hashes.

Publication and visibility are separate. A private or selectively shared Collection may have a published snapshot; publication alone does not make the Collection or its snapshot publicly accessible.

Each published snapshot has visibility and access settings independent of its parent Collection. Changing a Collection's visibility does not silently change access to snapshots already published from it. Changing a snapshot's visibility or access settings requires an explicit action. These settings are managed separately from immutable snapshot contents and do not modify the snapshot's identity, manifest, or publication provenance.

The snapshot manifest identifies the snapshot identity, applicable schema and contract versions, exact dataset and dependency versions, publication timestamp and responsible actor or process where applicable, and required integrity information under Shared Data Conventions v1.0. It records restrictions where they limit retention or reproducibility.

Subsequent edits to the Collection do not alter an existing snapshot. A later publication creates a new snapshot. Snapshot contents and manifests are immutable.

### 6.2 Annotation inclusion

Published Collection snapshots preserve Collection membership and organization by default. Annotations may be explicitly included when authorized.

Included Annotations are pinned to exact Annotation revisions. Their independent ownership and visibility permissions remain in effect. Publishing a Collection does not automatically make its Annotations public or grant permission to disclose them. Access to included Annotation content is evaluated using the Annotation's own permissions. If access is later revoked, the content must not be exposed to users who lack permission, including through the Collection snapshot; this does not modify the immutable snapshot.

### 6.3 Reference availability

Publication does not require every referenced object to be currently loaded or available. Reference conditions distinguish:

- **Valid:** The reference identifies a recognized object and source or dataset version, even if the resource is not currently loaded.
- **Unresolved:** The declared identity or source cannot currently be verified.
- **Invalid:** The reference violates the applicable reference contract.

Temporary unavailability alone does not block publication. Structural integrity and reference validity must still be assessed. An unavailable pinned object is not silently replaced.

### 6.4 Snapshot identity and distribution

Published snapshots have permanent, independently identifiable typed identities. This contract preserves the distinction between:

- The mutable Collection.
- Its immutable revisions.
- Its individual immutable published snapshots.

A citation-friendly identifier and stable URL, where provided, resolve to the exact snapshot rather than whichever Collection revision is currently latest. Exact URL and identifier implementation may be specified separately.

### 6.5 Snapshot withdrawal and availability

A published snapshot may be withdrawn from active distribution. Withdrawal does not modify snapshot contents, identity, manifest, or publication provenance, and does not recall copies already exported or distributed.

Withdrawal and other availability changes are recorded in separate append-only snapshot availability events, each with a unique typed identity, timestamp, actor where applicable, event type, reason where provided, and previous and resulting availability state. These events do not form part of or modify the immutable snapshot.

A withdrawn snapshot may be made available again through an explicit, append-only availability event whose resulting state is available. This changes only availability state; it does not modify snapshot contents, identity, manifest, or publication provenance.

A corrected publication requires a new snapshot.

Multiple published snapshots of the same Collection may coexist. Each has independent identity, content, provenance, and availability history.

## 7. Collection duplication and data exchange

### 7.1 Duplication

Duplicating a Collection creates a new Collection identity and revision history. Duplication copies:

- Membership, with new local membership-entry identities.
- Ordering.
- Grouping.
- Relevant Collection metadata.

Underlying references continue to identify the same objects and exact dataset versions. The new Collection records its source Collection as provenance.

Annotations attached to the original Collection are not automatically copied. Users may create new Annotations separately.

### 7.2 Export and import

Collection export and import preserve, where applicable:

- Collection structure.
- Membership and typed references.
- Ordering and grouping.
- Exact dataset versions.
- Provenance.
- Included Annotations and their pinned revisions, when explicitly selected and authorized.

Importing an existing Collection creates a new local Collection identity and new local membership identities unless an explicit update operation is selected. Original identities are preserved as provenance. An explicit update operation targets an existing local Collection and creates a new revision; it does not modify a published snapshot.

Missing or incompatible references are reported. They must not be silently substituted or discarded. The exact exchange format and implementation are defined separately.

## 8. Annotations

### 8.1 Purpose

Annotations are independently identifiable descriptive or interpretive records. They may provide:

- Notes and descriptions.
- Hypotheses.
- Questions.
- Evidence summaries.
- Warnings.
- Unresolved issues.
- Contextual information about data, objects, or Collections.

Annotations do not modify authoritative domain data.

### 8.2 Annotation targets

An Annotation may target one or more objects. Targets use explicit typed references and may include:

- Taxonomic concepts.
- Informal biological groupings.
- Phylogenetic nodes and edges.
- Phylogenetic hypotheses.
- Taxonomy or other datasets.
- Mapping assertions.
- Collections.
- Collection membership entries.
- Collection revisions.
- Graph regions.
- Other supported objects.

Annotations may describe comparisons or relationships among multiple targets without asserting an authoritative biological relationship. References to datasets, hypotheses, nodes, edges, mapping assertions, Collection memberships, revisions, or snapshots preserve the exact identity, record type, and dataset or release context required by the owning contract.

An Annotation targeting a particular Collection revision or membership entry preserves that exact reference rather than silently following later revisions or re-added members.

### 8.3 Graph-region annotations

A graph-region Annotation represents its target region through explicit references to selected nodes and/or edges in an exact phylogenetic dataset version. It must not depend on:

- Screen coordinates.
- Bounding boxes.
- Viewport positions.
- Graph layout geometry.

The visualization layer determines how the region is displayed. A graph region may contain connected or disconnected nodes and edges, or other explicitly selected combinations of objects. It does not imply a clade or biological relationship.

Changes to a phylogenetic topology must not silently replace the original references. Migration to newer objects requires an explicit operation.

### 8.4 Annotation content

An Annotation may have:

- An optional title.
- Main content.
- An optional controlled type.
- One or more typed targets.
- Optional external references.
- Optional temporal reference information.

Free-form content supports basic formatting, including headings, lists, emphasis, and links. Exact content serialization and rendering behavior are specified separately.

### 8.5 Annotation types

The type field is optional. The initial controlled vocabulary is:

- `hypothesis`
- `question`
- `evidence_summary`
- `warning`
- `unresolved_issue`

An Annotation without a type is a valid general note. The vocabulary is contract-controlled. Arbitrary user-defined types are not supported in v1.0.

### 8.6 Temporal references

An Annotation may include an optional date or date range describing the time to which its content refers. This is distinct from creation and modification timestamps.

The contract does not introduce a general temporal modeling subsystem for Annotations. System-event timestamps follow Shared Data Conventions v1.0.

### 8.7 External references and attribution

Annotations may contain external references using the same shared reference mechanism as Collections. References may identify publications, DOIs, websites, datasets, and other sources.

An Annotation may preserve source attribution separately from its local creator and owner. Imported authorship and source information are retained as provenance where available. A separate registry of external people and organizations is not required.

### 8.8 Annotation creation method

Annotations preserve their creation method:

- `manual`
- `imported`
- `automated`

Author and ISO 8601 UTC timestamp information are recorded. Automated origin remains distinguishable from manual creation.

Automated Annotations do not require a special human review workflow before their owner makes them visible. Ordinary ownership and visibility permissions apply.

### 8.9 Annotation ownership and visibility

Annotations have independent ownership and visibility settings. Their visibility is not inherited from their targets or containing Collections.

New Annotations default to private visibility. Making an Annotation public requires an explicit visibility change. Sharing does not transfer ownership.

Individual ownership is supported in v1.0. Multiple authorship, team ownership, and collaborative editing are deferred.

### 8.10 Annotation lifecycle

Annotation lifecycle states are:

- `active`
- `archived`
- `withdrawn`

Permitted lifecycle transitions are:

| Current state | Permitted next state |
| --- | --- |
| `active` | `archived`, `withdrawn` |
| `archived` | `active`, `withdrawn` |
| `withdrawn` | `active`, through an explicit restoration operation only |

Archival hides an Annotation from ordinary views while preserving its identity and history. Withdrawal explicitly marks it as no longer active. Lifecycle changes are recorded in append-only Annotation lifecycle events with unique typed identities, timestamps, actors where applicable, event types, reasons where provided, and previous and resulting states.

Restoration is recorded as an append-only lifecycle event; it does not create a new Annotation identity or modify a prior revision.

Permanent deletion is separate and governed by applicable privacy and retention requirements. Annotations do not have an independent publication lifecycle in v1.0.

## 9. Annotation revision history

Annotations support immutable revision history. Meaningful edits create a new, independently identifiable revision. Earlier revisions remain inspectable.

Revision history preserves:

- Annotation identity.
- Annotation content.
- Title and type.
- Target references.
- External references.
- Relevant metadata.
- Author and ISO 8601 UTC timestamp.

Changes to targets are revisioned. Previous target references remain available in earlier revisions. Restoring an earlier revision creates a new revision rather than erasing intervening history.

Deletion or withdrawal does not silently erase history, subject to applicable privacy and retention requirements.

## 10. Annotation export and import

Standalone Annotations may be exported and imported. Annotation exchange preserves, where possible:

- Original identity as provenance.
- Content and formatting.
- Type.
- Typed target references.
- Exact dataset versions.
- External references.
- Attribution and provenance.
- Revision information where supported by the exchange format.

Importing an Annotation as a new local object creates a new local identity and preserves the original identity as provenance. Updating an existing local Annotation requires an explicit update operation and creates a new revision; it does not modify a published Collection snapshot or previous Annotation revision.

Unavailable or unverifiable targets remain explicitly unresolved. They must not be silently discarded or substituted.

Annotations may also be included when exporting a Collection, subject to the Collection snapshot and Annotation permission rules.

## 11. Search and application capabilities

The data models expose consistent identities, types, references, membership, and metadata so that application-level search and filtering can operate reliably.

Initial application capabilities include:

**Within Collections**

- Search and filter by object type.
- Filter by section or group.
- Sort or display by member order.
- Filter by reference availability or resolution.

**Across accessible Collections and Annotations**

- Global search across resources the user is authorized to access.
- Respect visibility and access permissions.

**Across Annotations**

- Filter by type.
- Filter by target.
- Filter by owner.
- Filter by lifecycle status.

These are application capabilities, not separate query-language or search-subsystem requirements of this contract.

## 12. User-specific presentation preferences and saved overlays

Pinning and favoriting are user-specific presentation preferences:

- A favorite indicates personal importance or frequent use.
- A pin gives an object prominence in a particular interface or workspace.

These preferences do not change ownership, visibility, revision history, or Collection membership.

Saved overlay configurations are separate, independently identifiable records owned by the Collection and Annotation layer. They are distinct from Collections, Annotations, and user-specific pins or favorites. Each configuration has an immutable revision history and preserves, as applicable:

- Selected taxonomic concepts and exact taxonomy or Classification dataset versions, with the exact Registry snapshot where required by those references.
- The exact phylogenetic hypothesis and dataset version.
- The exact Mapping Set identity and version.
- Display mode, including any selected overlay projection.
- Relevant selections, filters, and configuration settings.
- Provenance for configuration creation or import.
- Author and ISO 8601 UTC timestamps for revisions.

Saved overlay configurations default to private visibility. They may be selectively shared or made public only through explicit visibility settings. Their permissions are independent of the Collections and Annotations they reference, and configuration visibility never grants access to referenced data that the viewer is otherwise not permitted to access.

Changing a configuration creates a new revision; earlier revisions remain inspectable. References to versioned inputs do not follow later releases automatically. Saved overlay configurations do not create or alter mapping assertions, topology, or biological membership.

The Application Architecture and Interaction Contract defines user-facing behavior, including how configurations are selected and displayed. This contract does not prescribe interface layout or graph rendering behavior.

## 13. Deletion, retention, and administrative safeguards

Permanent deletion is distinct from archival and withdrawal. Deletion follows applicable privacy and retention requirements.

Exceptional administrative deletion may be supported for circumstances such as abuse, legal obligations, or privacy requirements, with appropriate safeguards and auditability. The contract does not require a complete administrative moderation system in v1.0.

Historical preservation must not be interpreted as a promise to retain personal data indefinitely where a valid erasure obligation applies.

## 14. Explicitly deferred or out of scope

The following capabilities are not required for v1.0.

### Collections

- Smart or dynamic query-based membership.
- Collection merging.
- Direct transactional movement of members between Collections.
- Team or organizational ownership.
- Collaborative editing.
- User-supplied cover images and attachments.
- A separate tagging system.
- Sophisticated query languages.

### Annotations

- Independent Annotation publication.
- Standalone stable public URLs and citation identifiers.
- Replies, comments, or discussion threads.
- Annotation-to-Annotation links.
- Nested Annotations.
- User-supplied attachments.
- Structured external people and organization registries.
- Multiple authorship and collaborative editing.
- Priority or importance levels.
- Annotation-level confidence scores.
- Separate summary fields.
- Automatic expiration.
- Language metadata and language filtering.
- General-purpose URL fields separate from external references.
- Dynamic or rule-based graph-region selections.
- Customizable workflow status labels.

These features may be reconsidered in later versions when concrete requirements justify them.

## 15. Contract boundaries and implementation flexibility

This contract defines required identities, relationships, lifecycle semantics, history, reference behavior, snapshot reproducibility, and data integrity expectations.

It does not prescribe:

- Database technology.
- Physical storage layout.
- API design.
- User-interface layout.
- Exact serialization formats.
- Search engine implementation.
- Graph rendering implementation.
- Exact exchange file formats.
- Exact URL or citation identifier implementation.

Those details belong to the relevant implementation and application contracts. Deferral of serialization does not waive the identity, version-pinning, provenance, permission, or integrity requirements in this contract or Shared Data Conventions v1.0.

## 16. Final cross-contract review and remaining details

The final targeted cross-contract review was completed on 2026-11-18 against:

- Shared Data Conventions v1.0.
- Canonical Registry Contract v1.0.
- Classification Contract v1.7.
- Phylogeny Data Contract v1.0.
- Taxonomy–Phylogeny Mapping Contract v1.0.
- Relevant data exchange and Application Architecture and Interaction decisions.

The review covered identity and reference consistency, lifecycle compatibility, version pinning, permission boundaries, and the separation between authoritative domain assertions and user-created organizational or descriptive content. No blocking contradictions were found.

No Collection, Annotation, or saved overlay configuration behavior may silently override an authoritative contract.

The non-blocking follow-up concerning whether included Annotation content is physically embedded or represented by a pinned-revision reference, and how permissions apply to previously exported copies, is deferred to Data Exchange and Application Architecture and Interaction design. No normative contract changes were required by the review.

Exact serialization and field-level representation for manifests, provenance, schema versions, and integrity values remain deferred to the relevant schema and data-exchange design. This deferral does not waive the identity, version-pinning, provenance, permission, or integrity requirements in this contract or Shared Data Conventions v1.0.

**End of conditionally frozen contract.**

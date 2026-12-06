# CladoVision Shared Data Conventions v1.0

**Status:** Normative shared contract  
**Version:** 1.0  
**Scope:** Persistent record identity, versioning, event times, missing values, controlled vocabularies, provenance, source preservation, transformations, integrity, and reproducibility.

## 1. Purpose and use

This contract defines shared semantics for CladoVision datasets and records. Domain-specific contracts and schemas must adopt these conventions and may add requirements without redefining shared meanings.

The conventions do not make different record types or datasets interchangeable. Each owning contract remains responsible for record-specific semantics, permitted status values, required provenance, and domain validation.

## 2. Record identity

Every persistent internal record that requires independent reference has an opaque UUIDv4 identity in the shared typed format:

`pe:<record-type>:<UUIDv4>`

The record-type token is defined by the owning contract. An ID is permanent, is never reassigned or reused, and must not encode mutable or biological meaning such as a name, rank, provider, or source-native identifier.

Provider-native identifiers remain external references. Preserve their provider, record-type, and source-release context; do not use them as CladoVision canonical IDs.

## 3. Versioning and publication

The following are distinct and must not be substituted for one another:

- **Schema version:** The version of a record or dataset structure and its interpretation.
- **Dataset version:** The version of a published dataset's contents.
- **Snapshot identity:** The permanent typed identity of one immutable state or capture.
- **Provider-native source release:** The provider's own release or version identifier.

Published datasets, snapshots, and records are immutable. Changes to published content or decisions produce a new dataset version, snapshot, or record as appropriate; they do not overwrite the published state. Published outputs identify the exact schema version and input versions they use. Provider-native release identifiers are preserved as supplied.

Each owning contract defines how its schema and dataset versions are labeled. Labels do not replace persistent snapshot identities.

## 4. Dates and timestamps

System events that are recorded as timestamps use ISO 8601 UTC timestamps. Relevant event types are distinguished where applicable, including retrieval, publication, review, and transformation. A timestamp for one event must not be treated as another event's timestamp.

Biological dates, divergence estimates, fossil occurrences, and other domain event times are not system timestamps. Their meaning, precision, units, uncertainty, and representation are defined by the owning domain contract. Do not infer a timezone, precision, or event meaning that the source does not establish.

## 5. Missing values and empty collections

- `null` represents an unknown or unavailable value only where the field permits null.
- Omit an optional field when it is inapplicable.
- Use an empty array (`[]`) for a known empty collection.
- Do not use arbitrary sentinel strings such as `"unknown"` in typed identifier, date, or measurement fields.

The owning schema defines which fields are required and whether null is permitted. A null value, omitted value, and empty collection are not interchangeable.

## 6. Controlled vocabularies and status

Every shared controlled vocabulary must have a name and version. A published dataset or snapshot pins the exact vocabulary versions it uses.

Shared status terms include `accepted`, `provisional`, `unresolved`, `rejected`, and `deprecated`. The owning contract defines which terms are permitted for each record type and what each value means. A shared term does not require every record type to use it.

Record lifecycle status and assertion review outcome are separate dimensions. Contracts must not collapse them into one field or assume that a term has the same meaning across semantically different record types.

## 7. Provenance

Where provenance is required, represent it as a reusable provenance object that supports multiple sources. It contains a `sources` collection with zero or more source entries. Each entry records the following information where applicable:

- `provider`
- `sourceRecordId`
- `sourceSnapshotId`
- `providerRelease`
- `retrievedAt`
- `method`
- `notes`

`sourceSnapshotId`, when present, is a typed internal snapshot identity. Provider-native IDs and release identifiers remain external values. `retrievedAt` is an ISO 8601 UTC system timestamp.

Record-specific contracts may add provenance fields. Extensions must preserve the meaning of the shared members. The owning contract defines which source entries and provenance fields are required for its records; a source entry may not be omitted merely to hide known provenance.

## 8. Source preservation and snapshots

Preserve original provider records in native form, including unknown and currently unused fields, wherever licensing and technical constraints permit. Normalized records do not substitute for retained source records.

Each retained source snapshot has an immutable typed identity and a manifest. The manifest identifies, as applicable:

- Provider and provider-native release.
- Retrieval timestamp and acquisition method.
- Endpoint, query, or other acquisition context.
- Licensing and retention or redistribution restrictions.
- SHA-256 content integrity information.

Where raw retention or redistribution is prohibited, preserve the permitted identifiers and provenance, record the applicable restrictions, and state what could not be retained. Do not imply that inaccessible raw content was preserved.

## 9. Transformations

Document meaningful transformations with their method, method or software version, inputs, outputs, and UTC execution timestamp. Preserve original source values and units when normalizing or converting data; normalized values must not silently replace source values.

Automated transformations and human review decisions are distinct. A transformation record or log does not itself constitute a human review or decision.

## 10. Integrity, validation, and reproducibility

Validation must check, as applicable:

- Typed references resolve in their declared dataset, release, or snapshot context.
- Required provenance is present.
- Schema, dataset, snapshot, and provider-release versions are correctly identified and not conflated.
- Units and measurement constraints are valid under the owning domain contract.
- SHA-256 integrity information matches the content it claims to verify.

Published outputs must be reproducible from their pinned inputs, source snapshots, decisions, transformations, methods, and software or configuration versions wherever retention and licensing permit. Historical records and decisions remain available; a new review or corrected result does not erase the earlier published state.

When a restriction prevents full reproduction, preserve the permitted provenance and integrity information and document the limitation.

## 11. Details governed by owning contracts

This contract establishes shared semantics but does not choose details that belong to specific record types or serialization schemas. Owning contracts and schemas must specify, where needed:

- Record-type tokens and record-specific identity requirements.
- Required versus optional provenance members and record-specific provenance extensions.
- Permitted lifecycle and review statuses for each record type.
- Domain-specific date, unit, uncertainty, and measurement semantics.
- The syntax used for schema and dataset version labels.

The exact serialized snapshot-manifest schema, timestamp precision, and byte-level hash input for multi-file or structured content are not fixed here. They must be specified by the applicable dataset or schema contract before those details are needed for implementation; they must not alter the conventions above.

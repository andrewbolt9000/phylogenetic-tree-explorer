# CladoVision Taxonomy-First Package Contract v1.0

**Status:** Initial schema implementation stage.  
**Dependencies:** Shared Data Conventions v1.0, Canonical Registry Contract
v1.0, Classification Contract v1.7, Phylogeny Data Contract v1.0,
Taxonomy–Phylogeny Mapping Contract v1.0.

## 1. Scope

This contract adds independently versioned records and schemas around the
existing working package. It does not replace the runtime
`taxonomy.schema.json` or `hypothesis.schema.json`, and it does not migrate
Working 314.

The package separates:

1. taxonomic registry identity,
2. source and curated classifications,
3. phylogenetic hypotheses,
4. taxonomy-phylogeny correspondences,
5. cached enrichment,
6. fossil/specimen/age assertions.

## 2. Schemas

| Component | Schema |
|---|---|
| Concepts, name usages, external IDs | `data/schemas/taxonomy-registry.schema.json` |
| Provider/curated classification release | `data/schemas/classification-release.schema.json` |
| Correspondence set | `data/schemas/taxonomy-correspondence-set.schema.json` |
| Wikipedia and PhyloPic enrichment | `data/schemas/taxonomic-enrichment.schema.json` |
| Fossil specimens, occurrences, ages | `data/schemas/fossil-records.schema.json` |
| Package manifest | `data/schemas/taxonomy-package-manifest.schema.json` |
| Existing phylogeny compatibility | `data/schemas/hypothesis.schema.json` |

## 3. Identity distinctions

New persistent package records use permanent typed UUIDv4 IDs:

- `pe:taxon:` — concept under a circumscription
- `pe:name-usage:` — provider-specific name assertion
- `pe:external-id:` — namespace-specific identifier cross-reference
- `pe:classification-placement:` — parent/child placement in one release
- `pe:taxonomy-phylogeny-mapping:` — concept/node assertion
- `pe:sampled-entity:` — specimen, population, sample, or fossil specimen
- `pe:wikipedia-record:` — cached article association
- `pe:phylopic-association:` — image association and review scope

Names, source IDs, classification placements, concepts, phylogeny nodes,
specimens, occurrences, and divergence estimates are not interchangeable.

The optional `persistentId` on a hypothesis node supports migration to the
phylogeny contract while preserving legacy hypothesis-local node IDs. Source
structural paths remain provenance, never typed identity.

## 4. Registry and source classifications

A `TaxonomicConcept` has no required parent or rank. Parentage and rank are
classification-release properties.

A `NameUsage` contains:

- exact provider-release identity,
- original source record ID,
- spelling and source-asserted rank,
- accepted/synonym/misapplied/unresolved status,
- accepted-name link where known,
- parent/path context as asserted by the source,
- optional concept mapping and review status.

An accepted name usage does not automatically map to a concept. Identical
names in two providers remain separate records.

An `ExternalIdentifier` is a typed cross-reference. Its provider-native value
remains external; it is never reused as a canonical CladoVision ID.

A `ClassificationRelease` is either a provider source or a curated reference.
Every placement exists only within that release. Its parent is another
placement in the same release. Forests are permitted: unresolved or unplaced
subjects need not be forced under an inferred root.

## 5. Correspondences

The correspondence schema preserves:

- `terminal_representation`
- `clade_correspondence`
- `node_association`

and:

- `accepted`
- `provisional`
- `unresolved`
- `rejected`

Accepted assertions require explicit review history. Multiple assertions and
unmatched concepts/nodes remain valid. Concept-to-node correspondence never
changes either tree's topology or identity.

## 6. Enrichment

Wikipedia and PhyloPic records target a concept or name usage independently.
Absence of either enrichment is valid. A target can have multiple candidate
images or article matches.

Wikipedia records preserve title/URL, language, Wikidata QID, revision,
retrieval provenance, extract, image links, and match state. Wikipedia is not
used to establish taxonomy.

PhyloPic records preserve image UUID, represented/specific/general node,
association scope, source/vector/raster links, contributor, license,
attribution, and review status. A clade candidate remains a candidate, never
an automatically accepted ancestor image.

## 7. Fossils and geological ages

The fossil schema distinguishes:

- extinct taxonomic concept,
- sampled fossil specimen,
- PBDB occurrence,
- geological occurrence/specimen/taxon age assertion.

Taxon, specimen, and occurrence IDs remain distinct. A PBDB `occ:` value is an
external occurrence identifier. A PBDB `txn:` value is an external taxon
identifier, not a CladoVision concept ID.

Geological occurrence age is not a node divergence estimate. `first_occurrence`,
`last_occurrence`, `occurrence_age`, and `specimen_age` retain different
interpretations.

No retained PBDB source snapshot exists in this repository. The schemas support
a future reviewed PBDB acquisition but do not imply that fossil identities or
ages have been imported.

## 8. Package manifest

Each component records:

- component ID and kind,
- relative path,
- schema and schema version,
- SHA-256,
- byte size,
- record count,
- whether it is required,
- an explicit missing reason where an optional component is unavailable.

Missing Wikipedia, PhyloPic, fossil, or correspondence components therefore do
not invalidate the taxonomy component.

## 9. Existing-package compatibility

Compatibility is intentional:

- Working 314 continues to validate against its existing taxonomy and
  hypothesis schemas.
- The idealized package continues to validate unchanged.
- Existing `tax_...`, `ancestor_...`, and candidate source identifiers remain
  compatibility/source identities.
- A later migration may create typed IDs and alias mappings. It must not
  reinterpret existing descriptive parent fields as universal taxonomy.
- The existing `node-correspondence-evidence.json` can be transformed into the
  correspondence schema without modifying Working 314 data.
- The current idealized concept/treatment files are source fixtures. They do
  not yet satisfy the permanent UUID/provenance requirements by themselves.

## 10. Cross-record validation

`src/data/taxonomyPackageValidator.js` checks:

- unique typed IDs and UUIDv4 formatting,
- name-usage concept and accepted-name references,
- external-identifier subject references,
- classification placement references and cycles,
- phylogeny parent and duplicate persistent-ID checks,
- correspondence concept/node references,
- enrichment target references,
- specimen/occurrence references.

The validator preserves missing-data validity: an empty correspondence set or
empty enrichment/fossil component is not an integrity error.

## 11. Remaining limitations

- MDD, AviList, Reptile Database, and CoL snapshots are available and have
  representative validations.
- Full retained NCBI and ASW snapshots are unavailable. Their existing
  per-candidate assertions remain documented but cannot be normalized as
  complete provider classifications from repository evidence alone.
- PBDB is not retained locally; fossil specimen and occurrence examples were
  deliberately not invented.
- Existing provider `source_snapshot_id` fields are often null even where
  source hashes are retained. A separate snapshot publication/migration step
  is required before those records can satisfy strict snapshot references.

## 12. Recommended next ingestion

Create a **reviewed 500-candidate registry/classification pilot** from the
existing MDD, AviList, Reptile Database, CoL, and candidate ASW/NCBI assertions.
Emit:

1. permanent concept and name-usage IDs,
2. external-ID cross-references,
3. provider-specific placement releases,
4. an explicit curated placement release,
5. unresolved/missing source records,
6. a manifest with hashes and migration aliases.

Do not import all source rows until the pilot's mapping decisions, identifier
generation, and schema validation are reviewed.

# CladoVision Taxonomy-First Data Foundation v1

**Status:** Investigation and architecture recommendation. No production
taxonomy, Working 314 topology, or real source record was changed.

## 1. Architectural position

CladoVision needs two independently identified trees:

1. a taxonomy/classification tree,
2. one or more phylogenetic hypothesis trees,

connected by a versioned correspondence layer.

These structures must not be represented as one combined hierarchy.

### 1.1 Taxonomy tree

Recommended package components:

```text
taxonomy/
  registry-snapshot.json
  concepts.json
  name-usages.json
  external-identifiers.json
  source-releases/
  source-classifications/
  curated-classification-releases/
  memberships.json
  enrichment/
    wikipedia/
    phylopic/
    descriptions/
    temporal/
  manifest.json
```

The taxonomy layer has the following record boundaries:

- **Concept:** permanent, opaque identity for a circumscription. A concept can
  have several names, ranks, or placements over time.
- **Name usage:** provider, release, spelling, rank, nomenclatural status, and
  original source-record identity.
- **External identifier:** provider-native identifier such as NCBI TaxID, MDD
  ID, AviBase ID, Reptile Database species ID, Catalogue of Life name-usage
  ID, ASW record URL, Wikidata QID, or PBDB taxon OID.
- **Source classification:** exact provider hierarchy and release.
- **Curated classification:** a separate CladoVision interpretation with
  explicit decisions; never a silent edit of a provider classification.
- **Placement:** concept/name usage assigned to a parent within one
  classification release.
- **Membership:** explicitly asserted terminal or specimen/concept membership.
- **Enrichment:** common names, synonyms, descriptions, images, temporal
  assertions, and Wikipedia records. None of these own parent-child taxonomy.

A concept may be unmatched, have more than one source placement, or be absent
from the currently selected classification. It must still be addressable in
the taxonomy registry.

Taxonomic concept and classification-placement IDs follow the permanent typed
identity rules in the canonical registry and shared-data conventions. The
current idealized `tax_` IDs are fixture compatibility IDs, not the eventual
production identity format.

### 1.2 Phylogeny tree

Phylogeny remains a separate dataset:

- stable hypothesis and hypothesis-version IDs,
- persistent internal and terminal node IDs,
- explicit parent-child edges,
- terminal representations,
- sampled living terminals and separately identified fossil terminals,
- source-tree path only as snapshot-scoped provenance,
- branch lengths with original units,
- independently interpreted temporal estimates,
- source checksums and transformation provenance.

A source structural path is not a persistent node identity. A `taxonId` hint on
a phylogeny node is not, by itself, a reviewed correspondence.

### 1.3 Correspondence layer

Use the established mapping record types:

- `terminal_representation`
- `clade_correspondence`
- `node_association`

with:

- `accepted`
- `provisional`
- `unresolved`
- `rejected`

Each assertion has one concept, one hypothesis/version, one node, one
relationship type, evidence, stated scope, provenance, review history, and a
stable identity. Multiple assertions, unmatched concepts, unmatched nodes, and
conflicting assertions remain valid.

UI state should retain both identities:

```json
{
  "selectedTaxonomicConceptId": "pe:taxon:...",
  "selectedPhylogenyNodeId": "pe:phylogeny-node:...",
  "hypothesisId": "...",
  "correspondenceId": "...",
  "correspondenceStatus": "accepted",
  "taxonomyPosition": "...",
  "phylogenyPosition": "..."
}
```

Switching views changes the displayed structure, not the selected biological
subject. A correspondence without accepted status may be offered for
inspection but must not silently determine the other tree's selection.

## 2. Existing real-source inventory

### 2.1 Broad provider datasets

| Source | Existing in repository | Measured scale and notable quality |
|---|---:|---|
| MDD v2.5 | `data/providers/mdd-v2.5/` | 6,904 species records: 6,791 not marked extinct, 113 marked extinct. 66,616 synonym rows. Six duplicate synonym excess occurrences; 974 diagnostics report missing accepted targets. Classification fields cover multiple mammal ranks, but the normalized records do not yet have permanent parent-concept IDs. |
| AviList v2026 | `data/providers/avilist-v2026/` | 36,165 main data rows in each workbook. The retained full short workbook includes 11,172 species rows, 19,852 subspecies rows, 2,379 genus rows, 250 family rows, and 45 order rows. 5,348 rows have missing provider IDs across retained source rows. The list explicitly includes extinct-status records and provides Avibase IDs where present. |
| Reptile Database 2026-10 | `data/providers/reptile-database-2026/` | 12,687 main checklist records from 12,901 source rows, 94 families, and 21 records missing a source ID. Orders present are Sauria (8,042), Serpentes (4,251), Testudines (365), Crocodylia (27), Rhynchocephalia (1), plus one missing-order row. Parent concept IDs and higher-rank coverage are not complete in this source. |
| Catalogue of Life 26.10 Base | `data/providers/catalogue-of-life-base-26.10/` | 5,444,695 NameUsage rows across all life, 189,964 vernacular rows, 1,269,276 name-relation rows, and prebuilt identifier, parent, and name indexes. There are 9,609 missing parent targets, 5 malformed rows, and 177,672 broken foreign-key diagnostics overall; missing reference links, not parent links, dominate the latter, so the diagnostic total is not a count of bad taxonomic parentage. |
| NCBI taxonomy | Candidate-audit material only; no retained taxdump snapshot in `raw_source/` | In the 500-candidate comparison: 487 exact scientific-name matches, 11 synonym matches, 2 no-name matches. Stable NCBI TaxIDs and browser URLs exist for matched records. Full-tetrapod NCBI hierarchy coverage is therefore not yet reproducible from the repository. |
| ASW 6.2 | Candidate audit only; no retained full source snapshot | 100 amphibian candidates: 94 exact matches, 5 accepted-name crosswalks, 1 taxon-complex review case, spanning 58 families and Anura/Caudata/Gymnophiona. This is not a complete amphibian inventory. |

### 2.2 Existing 500-candidate roster

The repository has a separate 500-row discovery roster:

- 200 mammals,
- 100 birds,
- 100 reptiles,
- 100 amphibians.

For these candidates, Working-314-era data limitations are measurable:

| Coverage outcome | Count |
|---|---:|
| Exact TimeTree and PhyloPic match | 314 |
| TimeTree exact, PhyloPic not exact | 161 |
| PhyloPic exact, TimeTree not exact | 14 |
| Neither exact | 11 |
| Total outside Working 314 because of exact TimeTree/PhyloPic eligibility | 186 |

There are 35 overlapping possible alternate-name leads. These are review leads,
not approved identity substitutions.

The v4 taxonomy audit reviewed 194 flagged candidates. It recorded:

- 2,061 provider pair comparisons,
- 607 same-classification assertions,
- 100 rank/rank-convention differences,
- 16 different classification assertions at equivalent ranks,
- 74 source-record relationships not established,
- 1,264 insufficient-evidence comparisons,
- 8 genuine distinct source conflicts:
  - 5 MDD,
  - 2 AviList,
  - 1 Reptile Database.

Of the 500:

- MDD has 193 exact and 6 name-difference matches among 200 mammals, with one
  classification/rank disagreement.
- AviList has 99 exact species matches and one accepted-name change among 100
  birds.
- Reptile Database has 99 exact accepted-name matches and one crosswalk among
  100 reptiles.
- ASW has 94 exact-name matches, five crosswalks, and one complex case among
  100 amphibians.

These provider classifications overlap, but they are not interchangeable.
Catalogue of Life can supply identifiers and a broad hierarchy; MDD, AviList,
Reptile Database, and ASW provide stronger group-specific assertions. NCBI
provides useful cross-references but is not a universal taxonomic authority.

### 2.3 Stable-identifier readiness

The most useful existing identifiers are:

- MDD provider ID and source record,
- NCBI TaxID,
- AviBase ID,
- Reptile Database species ID and record URL,
- Catalogue of Life NameUsage/source record ID,
- ASW stable record URL,
- eventual Wikidata QID,
- PBDB taxon OID for fossil concepts.

Scientific-name equality is a candidate match only. Stable CladoVision concept
identity should be assigned after source-to-subject review and must retain the
crosswalks as independent assertions.

## 3. Recommended reference classification

Do not silently merge provider hierarchies.

Build a **curated tetrapod reference classification release** by:

1. registering candidate taxonomic concepts and source name usages;
2. pinning immutable MDD, AviList, Reptile Database, ASW, CoL, and NCBI source
   releases;
3. recording source-to-concept mappings with review histories;
4. creating explicit curated placement decisions;
5. preserving original provider classifications next to the curated release;
6. leaving unresolved concepts unplaced rather than inferring a parent from a
   similarly named provider record.

Recommended priority is evidential, not automatic:

1. group-specific current source,
2. corroborating CoL/NCBI identifiers,
3. explicit curator decision,
4. selected reference placement.

The priority assists review. It is not a rule that provider A always replaces
provider B.

### Recommended first real scope

An initial production-oriented tetrapod taxonomy package should not inherit a
314- or 500-terminal limit:

- all 6,904 MDD species concepts,
- all 11,172 AviList species rows,
- all 12,687 Reptile Database checklist records,
- all retained, explicitly versioned ASW records after a full ASW snapshot is
  acquired,
- Catalogue of Life and NCBI as cross-reference and comparison releases rather
  than the sole identity authority.

This provides approximately **30,763 immediately inventoried non-amphibian
source species records** (6,904 + 11,172 + 12,687), before deduplication into
concepts. Duplicated names across sources are not to be subtracted by name
matching; concept overlap is an explicit cross-source mapping decision.

For an immediate bounded pilot, use the existing 500 roster as the reviewed
cohort while building the broader source-derived package. “Pilot cohort” is an
application/testing choice, not a production roster ceiling. Full amphibian
coverage remains blocked on a retained ASW snapshot.

## 4. Fossil and extinct taxa

The repository currently has no Paleobiology Database snapshot. MDD and
AviList already contain extinction indicators, so extinct recent taxa can enter
the taxonomy tree without PBDB or a phylogeny match.

PBDB supports a separate fossil-taxonomy acquisition. A verified repository
probe for *Tyrannosaurus rex* returned:

- stable taxon OID `txn:54833`,
- name and authority,
- parent OID `txn:38613`,
- rank `species`,
- source reference OID `ref:9259`,
- retained age bounds and interval names.

An occurrence record is a different record type from a taxon. PBDB occurrences
carry taxon identity, reference, locality, classification fields, and age
information. Occurrence identity must not be reused as taxon identity.

Recommended fossil model:

- **Taxon concept:** stable identity under a stated PBDB or curated
  circumscription.
- **Taxonomy terminal:** a taxonomic node may be extinct and have no
  phylogenetic correspondence.
- **Fossil occurrence/specimen:** separate record linked to a fossil taxon and
  locality/reference.
- **Phylogenetic fossil terminal:** only when a particular hypothesis explicitly
  samples that taxon/specimen; linked by a correspondence assertion.
- **Temporal assertion:** taxon temporal range or occurrence age, clearly
  distinguished from a phylogeny-node divergence estimate.

Additional acquisition required:

1. approved PBDB snapshot and API-version pin;
2. taxonomy-only PBDB name/parent records;
3. optional occurrence records for specimens and age provenance;
4. PBDB↔living registry crosswalks using explicit external-ID/name-resolution
   review;
5. licensing, rate-limit, and redistribution review.

No fossil names, ages, images, or phylogenetic placements should be inferred
from modern descendants.

## 5. Wikipedia enrichment

Wikipedia is enrichment, never taxonomy authority.

### Acquisition

For each concept:

1. Prefer a provider/Wikidata external-identifier match.
2. Inspect the Wikidata item, language sitelinks, and relevant taxon
   identifiers.
3. Fetch the article summary through Wikimedia REST for the matched
   language/title.
4. Record:
   - Wikidata QID,
   - canonical article title and URL,
   - language,
   - page ID,
   - revision ID and timestamp,
   - short description,
   - summary/extract,
   - optional thumbnail/original image URL,
   - retrieval timestamp,
   - match basis and review state,
   - raw-response checksum.
5. Query Wikimedia Commons image metadata separately for attribution, author,
   source, and per-file license before caching media.

The API probe for `Tetrapoda` resolved to article `Tetrapod`, Wikidata
`Q19159`, revision `1388713595`, and a timestamped description/extract with
thumbnail links. This demonstrates that scientific name and Wikipedia title
must not be assumed identical.

Match outcomes:

- `matched`
- `matched_redirect`
- `review_required`
- `no_article`
- `retrieval_failed`
- `language_unavailable`

Only `matched` or reviewed `matched_redirect` records participate by default.
The app should ship cached records and never require a live Wikipedia request
for browsing.

Wikipedia text carries its applicable Creative Commons attribution
requirements. Commons image licensing is per file and cannot be inferred from
the article. Snapshot the exact text revision, citation details, and license.

## 6. PhyloPic enrichment

The existing PhyloPic audit covers all 500 candidates:

- 354 candidates returned at least one image,
- 328 had an exact specific-node title,
- 988 image assertions,
- 959 unique image UUIDs,
- 146 candidates returned no image.

License distribution in the retained audit:

- 583 CC0 1.0,
- 58 public-domain mark,
- 117 CC BY 4.0,
- 84 CC BY 3.0,
- 53 CC BY-NC 3.0,
- 40 CC BY-NC-SA 3.0,
- 53 CC BY-SA 3.0.

887 image assertions include attribution; 101 do not.

The existing scripts and cache already support node search, node details,
image details, direct represented nodes, and clade searches. The PhyloPic
documented matching sequence is:

1. Search `/nodes` with `filter_name`; or resolve an external identifier
   lineage through GBIF, Open Tree of Life, or PBDB.
2. Resolve the closest PhyloPic node, preserving the exact external-ID
   lineage used.
3. Use `/images?filter_node=<uuid>` for images directly representing that
   node.
4. Use `/images?filter_clade=<uuid>` only to retrieve inspectable descendant
   candidates; do not automatically call one an ancestor image.
5. Retain primary image, image UUID, specific node, general node, contributor,
   links, license, source file, raster choices, and generated SVG/vector-file
   availability.

Association scopes:

- `specific_node_exact`
- `specific_node_review`
- `general_node_review`
- `clade_candidate_review`
- `ancestral_reconstruction_review`
- `fossil_reconstruction_review`
- `unmapped`

A living species image, generic representative, fossil reconstruction, and
image for an internal phylogenetic ancestor are distinct meanings. A modern
descendant cannot be assigned to a fossil or ancestor merely because its
specific node lies within the displayed clade.

PBDB taxon OIDs can be passed through PhyloPic's documented
`/resolve/paleobiodb.org/txn` endpoint to find the closest node, but a direct
PBDB-assisted node match remains an image-association assertion requiring
scope and review.

## 7. Idealized fixture

Keep `data/idealized-cladovision/` as a controlled two-tree fixture:

- 27 terminals and 20 internal phylogeny nodes,
- 104 registered taxonomic concepts,
- 47 complete node taxonomic treatments,
- accepted, provisional, unresolved, and rejected correspondences,
- unmatched concepts,
- unary and zero-length cases,
- independent provider classifications and deliberate disagreements.

It is useful for deterministic loader, correspondence, resolver, state
switching, and detail-panel tests. It must remain independent from the real
taxonomy package and never serve as a biological fallback.

## 8. Concrete implementation sequence

1. **Contract/schema completion**
   - Formalize registry, source classification, curated classification,
     concept-name, placement, membership, external-ID, and mapping-set schemas.
   - Reuse the existing mapping vocabulary and typed-ID conventions.
2. **Immutable source releases**
   - Package MDD, AviList, Reptile Database, CoL, and future ASW/NCBI snapshots
     as pinned releases with hashes and manifests.
3. **Registry build**
   - Generate name-usage and external-ID records.
   - Preserve unresolved identities and synonym alternatives.
4. **Curated tetrapod reference**
   - Review the 500-candidate crosswalks first, then broaden concept generation
     from complete provider inventories.
   - Store decisions and placements as append-only events.
5. **Independent provider datasets**
   - Emit source-specific trees and paths without consensus merging.
6. **Taxonomy-first package**
   - Publish a manifest, searchable indexes, concept/chunk files, and complete
     path validation.
7. **Correspondence package**
   - Connect the existing phylogeny hypotheses to registry concepts with
     accepted/provisional/unresolved/rejected assertions.
8. **Enrichment preparation**
   - Cache Wikipedia summaries and Commons media provenance.
   - Retain PhyloPic candidate associations and verified image assets.
   - Acquire PBDB fossil taxonomy and occurrence snapshots separately.
9. **Integration contract tests**
   - Switch-view subject continuity, unmatched node/concept behavior, provider
     disagreement preservation, revision pinning, and offline component
     availability.
10. **Only after the data package is validated**
    - Implement taxonomy/phylogeny switching UI and position continuity.

## 9. Principal gaps

1. Full ASW and NCBI retained source snapshots are absent.
2. The broad provider inventories still need permanent concept/name-usage
   mappings and canonical review decisions.
3. No PBDB acquisition or fossil/specimen schema is implemented.
4. No Wikipedia acquisition or cached-summary schema exists.
5. PhyloPic has substantial candidate metadata but image/taxon associations are
   not all human-reviewed and local assets are incomplete.
6. CoL parent diagnostics and reference-link diagnostics require component-level
   treatment; the raw global totals must not be mistaken for equivalent
   taxonomy-path completeness.
7. The current application loads one phylogeny dataset at a time. A manifest-
   driven package loader and cross-view selection state are future architecture
   work, not part of this task.

The foundation is credible now: broad taxonomic source inventories exist,
provider disagreements are measurable, mapping semantics are defined, and the
idealized fixture can validate the architecture. The missing work is packaging,
identity review, and independently sourced enrichment—not another phylogeny
intersection or another fixed-size roster.

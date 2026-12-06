/**
 * Shared annotation resolver.
 *
 * Pure, deterministic resolution of node annotations for both graph layers and
 * the detail pane. No DOM, no fetching, no mutation of inputs, no randomness.
 *
 * Semantics (see docs/architecture/expanded-dataset-annotation-plan-v1.md §6 and
 * data/initial_lists/working314_internal_node_mapping_candidates_v1/fixture-specification.md):
 *
 * - Review statuses follow the Taxonomy–Phylogeny Mapping Contract §9:
 *   `accepted` may display as established; `provisional` only with an explicit
 *   provisional marker; `unresolved` and `rejected` never become primary labels
 *   but remain inspectable. Statuses are never changed or promoted here.
 * - The displayed taxonomic interpretation is authoritative to one explicitly
 *   selected classification source (default: pinned CoL Base): primary taxonomic
 *   labels, the ordered taxonomic path, branch identity, and node transitions
 *   all come only from assertions whose concept matches the selected provider
 *   AND release. When the selected source has no eligible assertion the resolver
 *   falls back (age -> generic -> root); another provider's assertion is never
 *   substituted. Other sources stay fully inspectable in `associations` and are
 *   never merged into a consensus. Gaps in the selected source stay gaps.
 * - Temporal evidence is independent of classification selection. Each temporal
 *   assertion keeps its interpretation (e.g. geological_temporal_range,
 *   stem_origin, crown_origin), original value/units, source, and method.
 *   Matching to concepts prefers exact concept references; a weaker
 *   rank-and-name match is used only when it identifies exactly one concept at
 *   the node and is always labeled with its basis. Evidence whose rank and name
 *   match multiple distinct concepts is never attached automatically; it is
 *   preserved in `ambiguousTaxonTemporal` for inspection. Nothing is averaged,
 *   substituted, or inferred.
 * - Branch identity: only `clade_correspondence` assertions establish identity
 *   that continues along descendant branches. `node_association` is a stated
 *   association at its node only. A unary node never acquires identity from its
 *   child; inheritance flows strictly root -> node.
 * - Branch lengths are never consulted: zero-length edges cannot produce ages
 *   or simultaneity claims.
 */

import { getRankLevel } from '../taxonomy/rankHierarchy.js';
import { resolveDisplayName } from '../taxonomy/displayNameResolver.js';

/** Default selected classification source: pinned CoL Base release used by Working 314. */
const DEFAULT_CLASSIFICATION_SOURCE = Object.freeze({
  key: 'col_base',
  release: 'COL26.10, dataset 316595, issued 2026-10-14'
});

const PRIMARY_ELIGIBLE_STATUSES = new Set(['accepted', 'provisional']);
const RELATIONSHIP_SPECIFICITY = { clade_correspondence: 0, terminal_representation: 0, node_association: 1 };

/** Stable identity key for a provider-name-usage concept reference. */
function conceptKey(concept) {
  if (!concept) return null;
  return [concept.provider, concept.source_release, concept.rank, concept.name].join('::');
}

function subjectMatches(subject, concept) {
  if (!subject || !concept) return null;
  const rankNameMatch = subject.rank === concept.rank && subject.name === concept.name;
  if (!rankNameMatch) return null;
  if (subject.provider === concept.provider && subject.source_release === concept.source_release
    && subject.provider !== undefined) {
    return 'exact_concept_reference';
  }
  return 'rank_and_name';
}

function matchSummaryRef(summaryRefs, concept) {
  for (const entry of summaryRefs) {
    const basis = subjectMatches(entry.subject, concept);
    if (basis) return { ...entry.ref, matchBasis: basis };
  }
  return null;
}

/**
 * The shared annotation resolver.
 */
class AnnotationResolver {
  /**
   * @param {object} inputs
   * @param {object} inputs.graph - PhyloGraph-compatible topology (getNode, getChildren, getPathToRoot, getRoot, hasNode).
   * @param {object} [inputs.taxonomy] - taxonId -> { scientificName, commonName } display records.
   * @param {Array}  [inputs.associations] - mapping/fixture assertion records:
   *   { fixture_id|id, target_node_id, concept, relationship_type, review_status, evidence?, rationale?, limitations? }.
   * @param {object} [inputs.divergenceEstimates] - nodeId -> [estimate records per divergence-estimates schema;
   *   an optional boolean `preferred` marks a preparation-designated preference].
   * @param {Array}  [inputs.taxonTemporal] - taxon-associated temporal assertions:
   *   { subject: {rank, name, provider?, source_release?}, interpretation, originalValue, originalUnits,
   *     normalizedMa?, uncertainty?, uncertaintyType?, source, method? }.
   * @param {Array}  [inputs.summaryRefs] - [{ subject, ref }] summary references keyed by concept subject.
   * @param {object} [inputs.terminalClassifications] - taxonId -> { sourceKey: [{rank, name}] } ordered paths.
   * @param {object} [policy]
   * @param {object} [policy.selectedClassificationSource] - { key, release }; release must be the pinned
   *   dataset release. Defaults to DEFAULT_CLASSIFICATION_SOURCE.
   * @param {string[]} [policy.providerPriority] - deterministic provider preference for tie-breaking.
   */
  constructor(inputs, policy = {}) {
    if (!inputs || !inputs.graph) {
      throw new Error('AnnotationResolver requires inputs.graph');
    }
    this.graph = inputs.graph;
    this.taxonomy = inputs.taxonomy || {};
    this.divergenceEstimates = inputs.divergenceEstimates || {};
    this.taxonTemporal = inputs.taxonTemporal || [];
    this.summaryRefs = inputs.summaryRefs || [];
    this.terminalClassifications = inputs.terminalClassifications || {};
    this.selectedSource = { ...DEFAULT_CLASSIFICATION_SOURCE, ...(policy.selectedClassificationSource || {}) };
    this.providerPriority = policy.providerPriority || [];

    // Normalize and index associations once, in a deterministic order so that
    // input ordering can never influence output.
    const normalized = (inputs.associations || []).map(raw => this._normalizeAssertion(raw));
    normalized.sort((a, b) => this._compareAssertions(a, b));
    this.assertionsByNode = new Map();
    for (const assertion of normalized) {
      if (!this.assertionsByNode.has(assertion.targetNodeId)) {
        this.assertionsByNode.set(assertion.targetNodeId, []);
      }
      this.assertionsByNode.get(assertion.targetNodeId).push(assertion);
    }
  }

  _normalizeAssertion(raw) {
    const concept = raw.concept || null;
    const status = raw.review_status;
    const isSelectedSource = !!concept
      && concept.provider === this.selectedSource.key
      && (this.selectedSource.release === undefined || concept.source_release === this.selectedSource.release);
    return {
      id: raw.fixture_id || raw.id,
      targetNodeId: raw.target_node_id,
      concept,
      conceptKey: conceptKey(concept),
      relationshipType: raw.relationship_type,
      reviewStatus: status,
      provisional: status === 'provisional',
      eligibleForPrimary: PRIMARY_ELIGIBLE_STATUSES.has(status),
      isSelectedSource,
      evidence: raw.evidence,
      rationale: raw.rationale,
      limitations: raw.limitations
    };
  }

  /**
   * Deterministic assertion ordering used for every selection:
   * status (accepted first) -> selected source first -> relationship specificity
   * -> more specific rank -> policy provider priority -> stable id.
   */
  _compareAssertions(a, b) {
    const statusRank = s => (s === 'accepted' ? 0 : s === 'provisional' ? 1 : s === 'unresolved' ? 2 : 3);
    if (statusRank(a.reviewStatus) !== statusRank(b.reviewStatus)) {
      return statusRank(a.reviewStatus) - statusRank(b.reviewStatus);
    }
    if (a.isSelectedSource !== b.isSelectedSource) return a.isSelectedSource ? -1 : 1;
    const rel = t => RELATIONSHIP_SPECIFICITY[t] ?? 2;
    if (rel(a.relationshipType) !== rel(b.relationshipType)) {
      return rel(a.relationshipType) - rel(b.relationshipType);
    }
    const level = assertion => {
      const value = assertion.concept ? getRankLevel(assertion.concept.rank) : null;
      return value === null ? -1 : value; // unplaceable ranks are least specific
    };
    if (level(a) !== level(b)) return level(b) - level(a); // more specific first
    const priority = assertion => {
      const index = this.providerPriority.indexOf(assertion.concept?.provider);
      return index === -1 ? this.providerPriority.length : index;
    };
    if (priority(a) !== priority(b)) return priority(a) - priority(b);
    const providerA = a.concept?.provider ?? '';
    const providerB = b.concept?.provider ?? '';
    if (providerA !== providerB) return providerA < providerB ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  }

  /**
   * Resolve the full annotation result for one node.
   * @param {string} nodeId
   * @returns {object} structured, display-ready result (see module docs).
   */
  resolve(nodeId) {
    if (!this.graph.hasNode(nodeId)) {
      throw new Error(`AnnotationResolver: unknown node '${nodeId}'`);
    }
    const node = this.graph.getNode(nodeId);
    const isRoot = nodeId === this.graph.getRoot();
    const ownAssertions = this.assertionsByNode.get(nodeId) || [];

    const branchIdentity = this._resolveBranchIdentity(nodeId);
    // Node transitions follow the selected classification interpretation.
    const nodeTransitions = ownAssertions
      .filter(a => a.eligibleForPrimary && a.isSelectedSource)
      .map(a => ({ assertion: a, newAtThisNode: true }));

    const divergence = this._resolveDivergence(nodeId);
    const taxonomicPath = this._resolveTaxonomicPath(node, nodeId, branchIdentity, ownAssertions);
    const temporal = this._resolveTaxonTemporal(taxonomicPath, ownAssertions);
    for (const entry of taxonomicPath) {
      entry.temporalAssertions = temporal.matched.filter(match => match.matchedConceptKey === entry.conceptKey);
    }
    const fallback = this._fallbackDescription(node, nodeId, isRoot);
    const primaryLabel = this._resolvePrimaryLabel(node, nodeId, isRoot, ownAssertions, divergence, fallback);

    const mostSpecificWithSummary = [...taxonomicPath].reverse().find(entry => entry.summaryRef);
    return {
      nodeId,
      nodeType: node.type,
      selectedClassificationSource: { ...this.selectedSource },
      primaryLabel,
      associations: ownAssertions.map(a => ({ ...a })),
      taxonomicPath,
      branchIdentity,
      nodeTransitions,
      divergence,
      taxonTemporal: temporal.matched,
      ambiguousTaxonTemporal: temporal.ambiguous,
      summaryRef: mostSpecificWithSummary ? mostSpecificWithSummary.summaryRef : null,
      fallback
    };
  }

  /**
   * Taxon-associated temporal assertions for every concept relevant to this
   * node: selected-source path entries plus all of the node's own assertion
   * concepts (any status and provider — temporal evidence is independent of
   * the selected classification source).
   *
   * Matching rules:
   * 1. An exact concept-reference match (provider, release, rank, and name)
   *    always takes precedence.
   * 2. Otherwise a rank-and-name match attaches only when it identifies exactly
   *    one concept at this node, and it is labeled `matchBasis: 'rank_and_name'`.
   * 3. When rank and name match multiple distinct concepts, the assertion is
   *    never attached automatically: it is preserved under `ambiguous` with the
   *    candidate concept keys for inspection.
   * Assertions whose subject matches no concept at this node are not evidence
   * about this node and are omitted.
   */
  _resolveTaxonTemporal(taxonomicPath, ownAssertions) {
    const concepts = new Map();
    for (const entry of taxonomicPath) {
      if (entry.conceptKey && !concepts.has(entry.conceptKey)) concepts.set(entry.conceptKey, entry.conceptRef);
    }
    for (const assertion of ownAssertions) {
      if (assertion.conceptKey && !concepts.has(assertion.conceptKey)) {
        concepts.set(assertion.conceptKey, assertion.concept);
      }
    }
    const matched = [];
    const ambiguous = [];
    for (const assertion of this.taxonTemporal) {
      let exactKey = null;
      const weakKeys = [];
      for (const [key, concept] of concepts) {
        const basis = subjectMatches(assertion.subject, concept);
        if (basis === 'exact_concept_reference') exactKey = key; // concept keys are unique, so at most one
        else if (basis === 'rank_and_name') weakKeys.push(key);
      }
      if (exactKey !== null) {
        matched.push({ ...assertion, matchBasis: 'exact_concept_reference', matchedConceptKey: exactKey });
      } else if (weakKeys.length === 1) {
        matched.push({ ...assertion, matchBasis: 'rank_and_name', matchedConceptKey: weakKeys[0] });
      } else if (weakKeys.length > 1) {
        ambiguous.push({ ...assertion, reason: 'ambiguous_rank_and_name', candidateConceptKeys: weakKeys });
      }
    }
    return { matched, ambiguous };
  }

  /**
   * Identity continuing along the branch: selected-source clade_correspondence
   * assertions with displayable statuses, collected strictly along the
   * root-to-node path. Assertions from other sources never establish the
   * displayed branch identity; they remain inspectable in `associations`.
   */
  _resolveBranchIdentity(nodeId) {
    const rootToNode = this.graph.getPathToRoot(nodeId).reverse();
    const lineage = [];
    for (const pathNodeId of rootToNode) {
      const assertions = this.assertionsByNode.get(pathNodeId) || [];
      for (const assertion of assertions) {
        if (assertion.relationshipType !== 'clade_correspondence') continue;
        if (!assertion.eligibleForPrimary) continue;
        if (!assertion.isSelectedSource) continue;
        lineage.push({
          conceptRef: assertion.concept,
          conceptKey: assertion.conceptKey,
          rank: assertion.concept?.rank ?? null,
          displayName: assertion.concept?.name ?? null,
          status: assertion.reviewStatus,
          provisional: assertion.provisional,
          assertionId: assertion.id,
          establishedAtNodeId: pathNodeId,
          inherited: pathNodeId !== nodeId
        });
      }
    }
    const current = lineage.length ? lineage[lineage.length - 1] : null;
    return {
      lineage,
      current,
      inherited: lineage.filter(entry => entry.inherited),
      establishedAtCurrentNode: lineage.filter(entry => !entry.inherited)
    };
  }

  /**
   * Ordered taxonomic path under the selected classification source only.
   * Terminals use their per-taxon classification record for that source;
   * internal nodes use selected-source assertions along the lineage.
   * Gaps are never filled from other providers.
   */
  _resolveTaxonomicPath(node, nodeId, branchIdentity, ownAssertions) {
    const entries = [];
    if (node.type === 'terminal') {
      const bySource = this.terminalClassifications[node.taxonId] || {};
      const path = bySource[this.selectedSource.key] || [];
      for (const { rank, name } of path) {
        entries.push(this._pathEntry({
          kind: 'provider_name_usage',
          provider: this.selectedSource.key,
          source_release: this.selectedSource.release,
          rank,
          name
        }, 'terminal_classification', null, null));
      }
      return entries;
    }

    // Internal node: selected-source lineage identities (already filtered to the
    // selected source by _resolveBranchIdentity) plus the node's own
    // selected-source eligible assertions (any relationship type).
    const seen = new Set();
    for (const lineageEntry of branchIdentity.lineage) {
      if (seen.has(lineageEntry.conceptKey)) continue;
      seen.add(lineageEntry.conceptKey);
      entries.push(this._pathEntry(lineageEntry.conceptRef, 'association',
        lineageEntry.establishedAtNodeId, lineageEntry.status));
    }
    for (const assertion of ownAssertions) {
      if (!assertion.eligibleForPrimary || !assertion.isSelectedSource) continue;
      if (seen.has(assertion.conceptKey)) continue;
      seen.add(assertion.conceptKey);
      entries.push(this._pathEntry(assertion.concept, 'association', nodeId, assertion.reviewStatus));
    }
    // Broadest to most specific; unplaceable ranks keep insertion (lineage) order.
    return entries
      .map((entry, index) => ({ entry, index, level: getRankLevel(entry.rank) }))
      .sort((a, b) => {
        if (a.level !== null && b.level !== null && a.level !== b.level) return a.level - b.level;
        return a.index - b.index;
      })
      .map(item => item.entry);
  }

  _pathEntry(concept, origin, establishedAtNodeId, status) {
    return {
      conceptRef: concept,
      conceptKey: conceptKey(concept),
      rank: concept.rank,
      displayName: concept.name,
      sourceKey: concept.provider,
      sourceRelease: concept.source_release,
      origin,
      establishedAtNodeId,
      status,
      temporalAssertions: [], // filled by resolve() after unambiguous matching
      summaryRef: matchSummaryRef(this.summaryRefs, concept)
    };
  }

  /**
   * Node divergence estimates. All records are preserved; a display value is
   * chosen only by explicit preferred designation or when exactly one estimate
   * exists. Multiple undesignated estimates are never silently selected.
   */
  _resolveDivergence(nodeId) {
    const estimates = (this.divergenceEstimates[nodeId] || []).map(estimate => ({ ...estimate }));
    let display = null;
    let displayBasis = 'none';
    const preferred = estimates.filter(estimate => estimate.preferred === true);
    if (preferred.length === 1) {
      display = preferred[0];
      displayBasis = 'preferred_designation';
    } else if (preferred.length === 0 && estimates.length === 1) {
      display = estimates[0];
      displayBasis = 'single_estimate';
    } else if (estimates.length > 0) {
      displayBasis = 'ambiguous_multiple';
    }
    return { estimates, display, displayBasis };
  }

  _fallbackDescription(node, nodeId, isRoot) {
    if (node.type === 'terminal') {
      return { kind: 'terminal', description: resolveDisplayName(node, this.taxonomy) };
    }
    if (isRoot) {
      return { kind: 'root', description: 'Root' };
    }
    const names = this._descendantTerminalNames(nodeId);
    if (names.length === 0) return { kind: 'generic', description: 'Internal node' };
    if (names.length === 1) return { kind: 'generic', description: `Ancestor of ${names[0]}` };
    if (names.length === 2) {
      return { kind: 'generic', description: `Common ancestor of ${names[0]} and ${names[1]}` };
    }
    if (names.length <= 4) {
      return {
        kind: 'generic',
        description: `Common ancestor of ${names.slice(0, 3).join(', ')}, and ${names.length - 3} other`
      };
    }
    return { kind: 'generic', description: `Common ancestor of ${names[0]} and ${names.length - 1} others` };
  }

  _descendantTerminalNames(nodeId) {
    const names = [];
    const stack = [...this.graph.getChildren(nodeId)];
    while (stack.length) {
      const current = stack.pop();
      const node = this.graph.getNode(current);
      if (node.type === 'terminal') {
        names.push(resolveDisplayName(node, this.taxonomy));
      } else {
        stack.push(...this.graph.getChildren(current));
      }
    }
    return names.sort((a, b) => a.localeCompare(b));
  }

  /**
   * Deterministic fallback chain under the selected-source policy: an eligible
   * taxonomic identity from the selected classification source -> displayable
   * node divergence -> generic descendant description -> neutral root/node label.
   * Another provider's assertion is never substituted as the primary label.
   */
  _resolvePrimaryLabel(node, nodeId, isRoot, ownAssertions, divergence, fallback) {
    if (node.type === 'terminal') {
      return {
        kind: 'terminal',
        text: fallback.description,
        rank: null,
        conceptRef: null,
        status: null,
        provisional: false
      };
    }
    const eligible = ownAssertions.filter(a => a.eligibleForPrimary && a.isSelectedSource);
    if (eligible.length > 0) {
      const chosen = eligible[0]; // assertions are pre-sorted deterministically
      return {
        kind: 'taxon',
        text: chosen.concept?.name ?? '',
        rank: chosen.concept?.rank ?? null,
        conceptRef: chosen.concept,
        assertionId: chosen.id,
        status: chosen.reviewStatus,
        provisional: chosen.provisional
      };
    }
    if (divergence.display && typeof divergence.display.centralEstimate === 'number') {
      return {
        kind: 'age',
        text: `${Math.round(divergence.display.centralEstimate)}Ma`,
        rank: null,
        conceptRef: null,
        status: null,
        provisional: false,
        estimateSourceId: divergence.display.sourceId ?? null
      };
    }
    return {
      kind: fallback.kind, // 'generic' or 'root'
      text: fallback.description,
      rank: null,
      conceptRef: null,
      status: null,
      provisional: false
    };
  }
}

export { AnnotationResolver, DEFAULT_CLASSIFICATION_SOURCE, conceptKey };

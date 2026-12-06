import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TaxonomyLoader, fsReadyPromise as taxonomyFsReady } from './taxonomyLoader.js';
import { HypothesisLoader, fsReadyPromise as hypothesisFsReady } from './hypothesisLoader.js';
import { DivergenceLoader, fsReadyPromise as divergenceFsReady } from './divergenceLoader.js';
import {
  TEMPORAL_DISTANCE_BINDING,
  resolveNodeTemporalPosition,
  resolveNodeLinkTemporalDistance,
} from '../scientific/ResolvedScientificInputs.js';
import { GeometricConstraintSolver } from '../physics/geometricConstraintSolver.js';
import {
  getTaxonomyLabel,
  resolveNodeTaxonomicTreatment,
} from '../visualization/displayProjection.js';
import { SchemaValidator } from './schemaValidator.js';

const root = process.cwd();
const dataDir = join(root, 'data', 'idealized-cladovision');
const hypothesisId = 'phylo_idealized_cladovision_v1';

test('Idealized CladoVision loads through the existing dataset mechanism', async () => {
  await Promise.all([taxonomyFsReady, hypothesisFsReady, divergenceFsReady]);
  const taxonomy = new TaxonomyLoader(join(root, 'data/schemas/taxonomy.schema.json'))
    .load(join(dataDir, 'taxonomy.json'));
  const hypothesis = new HypothesisLoader(join(root, 'data/schemas/hypothesis.schema.json'))
    .load(join(dataDir, 'hypothesis.json'), taxonomy.taxa);
  const divergences = new DivergenceLoader(join(root, 'data/schemas/divergence-estimates.schema.json'))
    .load(join(dataDir, 'divergence-estimates.json'), { [hypothesisId]: hypothesis });

  assert.equal(hypothesis.nodes.filter(node => node.type === 'terminal').length, 27);
  assert.equal(hypothesis.nodes.filter(node => node.type === 'internal').length, 20);
  assert.equal(hypothesis.nodes.length, 47);
  assert.equal(Object.keys(divergences.estimates).length, 20);
});

test('Idealized baseline has complete temporal and taxonomic roles', () => {
  const hypothesis = JSON.parse(readFileSync(join(dataDir, 'hypothesis.json'), 'utf8'));
  const nodes = new Map(hypothesis.nodes.map(node => [node.id, node]));
  const terminalCount = hypothesis.nodes.filter(node => node.type === 'terminal').length;
  const internalCount = hypothesis.nodes.filter(node => node.type === 'internal').length;
  assert.equal(Object.keys(hypothesis.sourceMetadata.nodeTaxonomicRoles).length, 47);

  assert.equal(terminalCount, 27);
  assert.equal(internalCount, 20);
  for (const node of hypothesis.nodes) {
    assert.equal(typeof node.age_ma, 'number');
    assert.ok(Number.isFinite(node.age_ma));
    assert.ok(node.age_ma >= 0);
    assert.ok(typeof hypothesis.sourceMetadata.nodeTaxonomicRoles[node.id] === 'string'
      && hypothesis.sourceMetadata.nodeTaxonomicRoles[node.id].length > 0);
    if (node.type === 'terminal') {
      assert.equal(node.age_ma, 0);
      assert.ok(node.taxonId);
    }
  }

  for (const node of nodes.values()) {
    if (node.parentId === null) continue;
    const parent = nodes.get(node.parentId);
    assert.ok(parent, `${node.id} parent exists`);
    assert.ok(parent.age_ma >= node.age_ma, `${parent.id} >= ${node.id}`);
  }

  const divergences = JSON.parse(readFileSync(join(dataDir, 'divergence-estimates.json'), 'utf8'))
    .divergenceEstimates[hypothesisId];
  for (const node of hypothesis.nodes.filter(item => item.type === 'internal')) {
    assert.ok(divergences[node.id]?.length >= 1);
    assert.ok(divergences[node.id].every(estimate =>
      estimate.unit === 'Ma'
      && typeof estimate.centralEstimate === 'number'
      && estimate.centralEstimate === node.age_ma
    ));
  }

  const taxonomy = JSON.parse(readFileSync(join(dataDir, 'taxonomy.json'), 'utf8')).taxonomy;
  const taxonomyIds = new Set(taxonomy.map(taxon => taxon.id));
  for (const node of hypothesis.nodes.filter(item => item.type === 'terminal')) {
    assert.ok(taxonomyIds.has(node.taxonId));
  }
});

test('Idealized edge differences and mappings are internally consistent', () => {
  const hypothesis = JSON.parse(readFileSync(join(dataDir, 'hypothesis.json'), 'utf8'));
  const nodeMap = new Map(hypothesis.nodes.map(node => [node.id, node]));
  let edgeCount = 0;
  let zeroCount = 0;
  for (const node of hypothesis.nodes) {
    if (!node.parentId) continue;
    edgeCount += 1;
    const parent = nodeMap.get(node.parentId);
    const target = Math.abs(parent.age_ma - node.age_ma);
    if (target === 0) zeroCount += 1;
  }
  assert.equal(edgeCount, 46);
  assert.ok(zeroCount >= 1);

  const correspondence = JSON.parse(readFileSync(join(dataDir, 'node-correspondence-evidence.json'), 'utf8'));
  for (const nodeRecord of Object.values(correspondence.nodes)) {
    assert.ok(nodeMap.has(nodeRecord.node_id));
  }
  const mapping = JSON.parse(readFileSync(join(dataDir, 'taxonomy-phylogeny-mappings.json'), 'utf8'));
  for (const item of mapping.mappings) {
    assert.ok(nodeMap.has(item.target_node_id));
  }

  const fixtureIndex = JSON.parse(readFileSync(join(dataDir, 'fixtures/index.json'), 'utf8'));
  assert.equal(fixtureIndex.fixtures.length, 11);
});

test('Idealized taxonomy has complete terminal paths and explicit treatment for every node', () => {
  const hypothesis = JSON.parse(readFileSync(join(dataDir, 'hypothesis.json'), 'utf8'));
  const terminalClassifications = JSON.parse(
    readFileSync(join(dataDir, 'terminal-classifications.json'), 'utf8')
  );
  assert.equal(Object.keys(terminalClassifications.terminals).length, 27);
  for (const terminal of Object.values(terminalClassifications.terminals)) {
    const path = terminal.sources.col_base.path;
    assert.ok(path.length >= 7);
    assert.deepEqual(
      ['kingdom', 'phylum', 'class', 'order', 'family', 'genus', 'species'],
      path.map(entry => entry.rank)
    );
    assert.ok(path.every(entry => typeof entry.name === 'string' && entry.name.length > 0));
  }

  const treatments = JSON.parse(
    readFileSync(join(dataDir, 'node-taxonomic-treatments.json'), 'utf8')
  ).nodes;
  assert.equal(Object.keys(treatments).length, 47);
  const internals = hypothesis.nodes.filter(node => node.type === 'internal');
  const terminals = hypothesis.nodes.filter(node => node.type === 'terminal');
  assert.equal(internals.length, 20);
  assert.equal(terminals.length, 27);

  const counts = { named_concept: 0, scoped_association: 0, unnamed_phylogenetic_ancestor: 0, named_terminal_taxon: 0 };
  for (const node of hypothesis.nodes) {
    const treatment = treatments[node.id];
    assert.ok(treatment, `Missing taxonomic treatment for ${node.id}`);
    assert.equal(treatment.node_id, node.id);
    assert.equal(treatment.node_type, node.type);
    assert.ok(treatment.treatment in counts);
    counts[treatment.treatment] += 1;
    if (treatment.treatment !== 'unnamed_phylogenetic_ancestor') {
      assert.ok(treatment.concept_id);
      assert.ok(treatment.relationship_type);
      assert.ok(treatment.scope);
    } else {
      assert.equal(treatment.concept_id, null);
      assert.equal(treatment.relationship_type, null);
    }
  }
  assert.deepEqual(counts, {
    named_concept: 12,
    scoped_association: 6,
    unnamed_phylogenetic_ancestor: 2,
    named_terminal_taxon: 27,
  });
});

test('Idealized concept hierarchy and mapping statuses remain internally valid', () => {
  const hypothesis = JSON.parse(readFileSync(join(dataDir, 'hypothesis.json'), 'utf8'));
  const nodeIds = new Set(hypothesis.nodes.map(node => node.id));
  const concepts = JSON.parse(readFileSync(join(dataDir, 'taxonomic-concepts.json'), 'utf8')).concepts;
  const conceptIds = new Set(concepts.map(concept => concept.concept_id));
  assert.equal(new Set(concepts.map(concept => concept.concept_id)).size, concepts.length);

  for (const concept of concepts) {
    assert.ok(concept.concept_id);
    assert.ok(concept.name);
    assert.ok(concept.rank);
    assert.ok(['reference', 'provider_alt'].includes(concept.provider));
    assert.equal(concept.fictional, true);
    if (concept.parent_concept_id !== null) {
      assert.ok(conceptIds.has(concept.parent_concept_id),
        `Missing parent concept ${concept.parent_concept_id}`);
    }
  }

  const mappings = JSON.parse(
    readFileSync(join(dataDir, 'taxonomy-phylogeny-mappings.json'), 'utf8')
  ).mappings;
  const typeStatus = new Map();
  for (const mapping of mappings) {
    assert.ok(nodeIds.has(mapping.target_node_id),
      `Mapping references missing node ${mapping.target_node_id}`);
    assert.ok(conceptIds.has(mapping.concept_id),
      `Mapping references missing concept ${mapping.concept_id}`);
    const key = `${mapping.relationship_type}:${mapping.review_status}`;
    typeStatus.set(key, (typeStatus.get(key) || 0) + 1);
  }
  assert.equal(typeStatus.get('terminal_representation:accepted'), 27);
  assert.ok(typeStatus.get('clade_correspondence:accepted') >= 1);
  assert.ok(typeStatus.get('node_association:accepted') >= 1);
  assert.ok(typeStatus.get('node_association:provisional') >= 1);
  assert.ok(typeStatus.get('node_association:unresolved') >= 1);
  assert.ok(typeStatus.get('clade_correspondence:rejected') >= 1);

  const correspondence = JSON.parse(
    readFileSync(join(dataDir, 'node-correspondence-evidence.json'), 'utf8')
  );
  const unresolved = correspondence.nodes['ancestor_ideal_amphibia_unary']?.correspondences
    ?.filter(item => item.review_status === 'unresolved') || [];
  assert.equal(unresolved.length, 1);
  assert.equal(getTaxonomyLabel(
    unresolved,
    correspondence.review_decisions,
    'ancestor_ideal_amphibia_unary',
    correspondence.default_selected_source
  ), null);

  const cetacea = correspondence.nodes['ancestor_ideal_cetacea'].correspondences;
  const label = getTaxonomyLabel(
    cetacea,
    correspondence.review_decisions,
    'ancestor_ideal_cetacea',
    correspondence.default_selected_source
  );
  assert.ok(label);
  assert.equal(label.status, 'provisional');
  assert.equal(label.text, '[Provisional] Cetacea');
});

test('Idealized alternative classifications remain independent and preserve disagreements', () => {
  const alternatives = JSON.parse(
    readFileSync(join(dataDir, 'alternative-classifications.json'), 'utf8')
  );
  assert.deepEqual(Object.keys(alternatives.providers).sort(), ['provider_alt', 'provider_dissent']);
  assert.equal(Object.keys(alternatives.providers.provider_alt.terminal_paths).length, 27);
  assert.equal(Object.keys(alternatives.providers.provider_dissent.terminal_paths).length, 27);

  const providerAltOrca = alternatives.providers.provider_alt.disagreements
    .find(item => item.taxon_id === 'tax_ideal_orca');
  assert.equal(providerAltOrca.reference.name, 'Cetacea');
  assert.equal(providerAltOrca.alternative.name, 'Artiodactyla');

  const dissent = alternatives.providers.provider_dissent.disagreements;
  assert.ok(dissent.some(item => item.kind === 'rank_and_placement_disagreement'));
  assert.ok(dissent.some(item => item.kind === 'unambiguous_phylogeny_mapping_limited'));
});

test('Idealized taxonomy packages integrate with the general resolver and correspondence schema', () => {
  const hypothesis = JSON.parse(readFileSync(join(dataDir, 'hypothesis.json'), 'utf8'));
  const concepts = JSON.parse(readFileSync(join(dataDir, 'taxonomic-concepts.json'), 'utf8'));
  const treatments = JSON.parse(readFileSync(join(dataDir, 'node-taxonomic-treatments.json'), 'utf8'));
  const alternatives = JSON.parse(readFileSync(join(dataDir, 'alternative-classifications.json'), 'utf8'));
  const correspondence = JSON.parse(readFileSync(join(dataDir, 'node-correspondence-evidence.json'), 'utf8'));
  const mappings = JSON.parse(readFileSync(join(dataDir, 'taxonomy-phylogeny-mappings.json'), 'utf8'));
  const terminalClassifications = JSON.parse(readFileSync(join(dataDir, 'terminal-classifications.json'), 'utf8'));

  for (const node of hypothesis.nodes) {
    const resolved = resolveNodeTaxonomicTreatment(node.id, {
      nodeType: node.type,
      taxonId: node.taxonId,
      terminalClassifications,
      correspondenceEvidence: correspondence,
      mapping: mappings,
      taxonomicConceptData: concepts,
      nodeTaxonomicTreatmentData: treatments,
      alternativeClassificationData: alternatives,
    });
    assert.notEqual(resolved.state, 'missing');
    assert.ok(resolved.treatment);
  }

  const schema = JSON.parse(readFileSync(
    join(root, 'data/schemas/node-correspondence-evidence.schema.json'), 'utf8'
  ));
  assert.doesNotThrow(() => new SchemaValidator(schema).validate(correspondence));

  assert.equal(Object.keys(alternatives.providers).length, 2);
  assert.equal(
    alternatives.providers.provider_alt.disagreements[0].alternative.name,
    'Artiodactyla'
  );

  const rejected = correspondence.nodes['ancestor_ideal_cetacea'].correspondences
    .find(item => item.review_status === 'rejected');
  assert.ok(rejected);
  assert.equal(rejected.name, 'Artiodactyla');

  const acceptedLabel = getTaxonomyLabel(
    correspondence.nodes['ancestor_ideal_mammalia'].correspondences,
    correspondence.review_decisions,
    'ancestor_ideal_mammalia',
    correspondence.default_selected_source
  );
  assert.equal(acceptedLabel.status, 'accepted');
  assert.equal(acceptedLabel.text, 'Mammalia');

  const provisionalLabel = getTaxonomyLabel(
    correspondence.nodes['ancestor_ideal_cetacea'].correspondences,
    correspondence.review_decisions,
    'ancestor_ideal_cetacea',
    correspondence.default_selected_source
  );
  assert.equal(provisionalLabel.status, 'provisional');
  assert.equal(provisionalLabel.text, '[Provisional] Cetacea');

  const unresolvedLabel = getTaxonomyLabel(
    correspondence.nodes['ancestor_ideal_amphibia_unary'].correspondences,
    correspondence.review_decisions,
    'ancestor_ideal_amphibia_unary',
    correspondence.default_selected_source
  );
  assert.equal(unresolvedLabel, null);
});

test('Idealized unary, polytomy, and zero-length topology remains intact', () => {
  const hypothesis = JSON.parse(readFileSync(join(dataDir, 'hypothesis.json'), 'utf8'));
  const nodes = new Map(hypothesis.nodes.map(node => [node.id, node]));
  assert.equal(nodes.get('ancestor_ideal_monotreme_unary2').children.length, 1);
  assert.equal(nodes.get('ancestor_ideal_monotreme_unary1').children.length, 1);
  assert.equal(nodes.get('ancestor_ideal_marsupialia').children.length, 3);
  assert.equal(nodes.get('ancestor_ideal_placentalia').children.length, 4);
  assert.equal(nodes.get('ancestor_ideal_primates').children.length, 3);

  const unary = nodes.get('ancestor_ideal_monotreme_unary1');
  const zero = nodes.get('ancestor_ideal_monotreme_unary2');
  assert.equal(unary.age_ma - zero.age_ma, 0);
});

test('Idealized temporal interpretations expose the default-adjusted eligibility gap and stored-age completeness', () => {
  const hypothesis = JSON.parse(readFileSync(join(dataDir, 'hypothesis.json'), 'utf8'));
  const divergence = JSON.parse(readFileSync(join(dataDir, 'divergence-estimates.json'), 'utf8'));
  const nodes = new Map(hypothesis.nodes.map(node => [node.id, node]));

  const bindingFor = interpretation => ({
    ...TEMPORAL_DISTANCE_BINDING,
    sourceSelection: {
      ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
      interpretation,
    },
  });

  const countInterpretation = interpretation => {
    const binding = bindingFor(interpretation);
    let resolved = 0;
    let missing = 0;
    for (const node of hypothesis.nodes) {
      const resolvedPosition = resolveNodeTemporalPosition({
        nodeId: node.id,
        nodeAgeMa: node.age_ma,
        divergenceData: divergence,
        binding,
      });
      if (resolvedPosition.result) resolved += 1;
      else if (resolvedPosition.diagnostic.state === 'missing') missing += 1;
    }
    return { resolved, missing };
  };

  assert.deepEqual(countInterpretation('adjusted'), { resolved: 20, missing: 27 });
  assert.deepEqual(countInterpretation('stored_age_ma'), { resolved: 47, missing: 0 });
  assert.deepEqual(countInterpretation('source_reported'), { resolved: 47, missing: 0 });

  const storedBinding = bindingFor('stored_age_ma');
  let eligibleEdges = 0;
  let unresolvedEdges = 0;
  let zeroEdges = 0;
  for (const node of hypothesis.nodes) {
    if (!node.parentId) continue;
    const parent = nodes.get(node.parentId);
    const resolved = resolveNodeLinkTemporalDistance({
      parentId: parent.id,
      childId: node.id,
      parentNodeAgeMa: parent.age_ma,
      childNodeAgeMa: node.age_ma,
      divergenceData: divergence,
      binding: storedBinding,
    });
    if (resolved.result) {
      eligibleEdges += 1;
      if (resolved.result.value === 0) zeroEdges += 1;
    } else {
      unresolvedEdges += 1;
    }
  }
  assert.equal(eligibleEdges, 46);
  assert.equal(unresolvedEdges, 0);
  assert.equal(zeroEdges, 1);

  const root = { id: 'ancestor_ideal_root', x: 633.3833239298883, y: 140.49396881796693, fx: 633.3833239298883, fy: 140.49396881796693 };
  const solver = new GeometricConstraintSolver().setConstraints([{
    id: 'fixedX:ancestor_ideal_root',
    type: 'fixedX',
    node: root,
    nodeId: root.id,
    targetX: 4.5,
    status: 'constrained',
  }]);
  solver.solve([root]);
  const fixedX = solver.getFixedXDiagnostics();
  assert.equal(fixedX.nodes[0].status, 'incompatible');
  assert.match(fixedX.nodes[0].reason, /Pinned X 633\.3833239298883 conflicts with temporal X 4\.5/);
  assert.equal(fixedX.satisfiedNodeCount, 0);
});

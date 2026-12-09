import test from 'node:test';
import assert from 'node:assert/strict';
// The d3 bundle re-exports the installed d3-force 3.0.1.
import * as d3 from 'd3';
import { ForceDirectedVisualization } from './forceDirectedVisualization.js';

function createTestVisualization(children, nodes) {
  const viz = Object.create(ForceDirectedVisualization.prototype);

  viz.phyloGraph = {
    getChildren(nodeId) {
      return children[nodeId] || [];
    }
  };

  viz.nodes = nodes;
  return viz;
}

test('taxonomy and phylogeny views use independent default marker colors', () => {
  const taxonomy = Object.create(ForceDirectedVisualization.prototype);
  taxonomy.options = { viewType: 'taxonomy' };
  const phylogeny = Object.create(ForceDirectedVisualization.prototype);
  phylogeny.options = { viewType: 'phylogeny' };
  assert.equal(
    taxonomy._getNodeMarkerColor({ type: 'terminal' }),
    '#2e7d32'
  );
  assert.equal(
    phylogeny._getNodeMarkerColor({ type: 'terminal' }),
    '#c0394b'
  );
  assert.notEqual(
    taxonomy._getNodeMarkerColor({ type: 'internal' }),
    phylogeny._getNodeMarkerColor({ type: 'internal' })
  );
});

test('taxonomy hover circles center on non-species ranks but preserve species offsets', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.options = { viewType: 'taxonomy' };
  viz.hoverHighlightXOffset = 9;
  viz.hoverHighlightYOffset = -4;

  assert.deepEqual(
    viz._getHoverHighlightPosition({ x: 20, y: 30, rank: 'species' }),
    { x: 29, y: 26 }
  );
  for (const rank of ['genus', 'family', 'subspecies', 'order', '']) {
    assert.deepEqual(
      viz._getHoverHighlightPosition({ x: 20, y: 30, rank }),
      { x: 20, y: 30 }
    );
  }
});

test('phylogeny hover circles preserve offsets for internal and terminal nodes', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.options = { viewType: 'phylogeny' };
  viz.hoverHighlightXOffset = 9;
  viz.hoverHighlightYOffset = -4;

  for (const type of ['internal', 'terminal']) {
    assert.deepEqual(
      viz._getHoverHighlightPosition({ x: 20, y: 30, type }),
      { x: 29, y: 26 }
    );
  }
});

test('taxonomy hover sizes select species and non-species radii independently', () => {
  const { viz } = createDomVisualization();
  try {
    viz.options.viewType = 'taxonomy';
    viz.nodes.find(node => node.id === 's1').rank = 'species';
    viz.nodes.find(node => node.id === 'anc').rank = 'family';
    viz.setTaxonomySpeciesHoverHighlightSize(22);
    viz.setTaxonomyAncestorHoverHighlightSize(41);

    const speciesCircle = viz.nodeCircles.filter(node => node.id === 's1');
    const speciesEnter = speciesCircle.node().__on.find(
      item => item.type === 'mouseenter'
    );
    speciesEnter.value.call(speciesCircle.node(), {
      target: speciesCircle.node(),
      currentTarget: speciesCircle.node(),
    }, speciesCircle.node().__data__);
    assert.equal(
      Number(viz.hoverHighlightCircle.attr('r')),
      22
    );

    viz.setTaxonomyAncestorHoverHighlightSize(47);
    assert.equal(
      Number(viz.hoverHighlightCircle.attr('r')),
      22,
      'changing the ancestor radius does not alter a hovered species'
    );

    const ancestorCircle = viz.nodeCircles.filter(node => node.id === 'anc');
    const ancestorEnter = ancestorCircle.node().__on.find(
      item => item.type === 'mouseenter'
    );
    ancestorEnter.value.call(ancestorCircle.node(), {
      target: ancestorCircle.node(),
      currentTarget: ancestorCircle.node(),
    }, ancestorCircle.node().__data__);
    assert.equal(
      Number(viz.hoverHighlightCircle.attr('r')),
      47
    );

    viz.setTaxonomySpeciesHoverHighlightSize(31);
    assert.equal(
      Number(viz.hoverHighlightCircle.attr('r')),
      47,
      'changing the species radius does not alter a hovered ancestor'
    );
  } finally {
    viz.simulation.stop();
  }
});

test('taxonomy-specific hover sizes do not affect phylogeny radius or position', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.options = { viewType: 'phylogeny' };
  viz.hoverHighlightSize = 18;
  viz.taxonomySpeciesHoverHighlightSize = 36;
  viz.taxonomyAncestorHoverHighlightSize = 52;
  viz.hoverHighlightXOffset = 7;
  viz.hoverHighlightYOffset = -5;
  const terminal = { x: 10, y: 20, rank: 'species', type: 'terminal' };
  const internal = { x: 30, y: 40, type: 'internal' };

  assert.equal(viz._getHoverHighlightSize(terminal), 18);
  assert.equal(viz._getHoverHighlightSize(internal), 18);
  assert.deepEqual(
    viz._getHoverHighlightPosition(terminal),
    { x: 17, y: 15 }
  );
  assert.deepEqual(
    viz._getHoverHighlightPosition(internal),
    { x: 37, y: 35 }
  );
});

test('Ancestral labels use resolved display labels for one descendant', () => {
  const viz = createTestVisualization(
    { ancestor: ['species-1'] },
    [{
      id: 'species-1',
      type: 'terminal',
      label: 'Panthera leo',
      commonName: 'Lion'
    }]
  );

  assert.equal(
    viz._generateAncestralLabel('ancestor', null),
    'Ancestor of Panthera leo'
  );
});

test('Ancestral labels use resolved display labels for two descendants', () => {
  const viz = createTestVisualization(
    { ancestor: ['species-1', 'species-2'] },
    [
      { id: 'species-1', type: 'terminal', label: 'Canis lupus', commonName: 'Wolf' },
      { id: 'species-2', type: 'terminal', label: 'Felis catus', commonName: 'Cat' }
    ]
  );

  assert.equal(
    viz._generateAncestralLabel('ancestor', null),
    'Common ancestor of Canis lupus and Felis catus'
  );
});

test('Ancestral labels sort and display four descendants by resolved label', () => {
  const viz = createTestVisualization(
    { ancestor: ['d', 'b', 'a', 'c'] },
    [
      { id: 'a', type: 'terminal', label: 'Aardvark', commonName: 'Zebra' },
      { id: 'b', type: 'terminal', label: 'Bear', commonName: 'Antelope' },
      { id: 'c', type: 'terminal', label: 'Cougar', commonName: 'Lion' },
      { id: 'd', type: 'terminal', label: 'Dolphin', commonName: 'Cat' }
    ]
  );

  assert.equal(
    viz._generateAncestralLabel('ancestor', null),
    'Common ancestor of Aardvark, Bear, Cougar, and 1 other'
  );
});

test('Ancestral labels preserve an available formal clade name', () => {
  const viz = createTestVisualization({}, []);

  assert.equal(
    viz._generateAncestralLabel('ancestor', { cladeName: 'Mammalia' }),
    'Mammalia'
  );
});

test('Ancestral labels return null when there are no terminal descendants', () => {
  const viz = createTestVisualization(
    { ancestor: ['internal-1'] },
    [{ id: 'internal-1', type: 'internal', label: 'Internal node' }]
  );

  assert.equal(viz._generateAncestralLabel('ancestor', null), null);
});

// Chainable stand-in for D3 selections; updateVisibility() only needs the calls to succeed.
function createSelectionStub() {
  const stub = new Proxy(function () {}, {
    get: () => () => stub
  });
  return stub;
}

// Builds the real simulation (as render() does) without any DOM rendering.
function createHeadlessVisualization(nodes, links) {
  // The constructor reads d3 from window and the container from document.
  globalThis.window = { d3 };
  globalThis.document = { getElementById: () => null };
  try {
    const viz = new ForceDirectedVisualization('viz', nodes, links, { rootNodeId: 'root' });
    viz.g = createSelectionStub();
    viz.linkLayer = createSelectionStub();
    viz.nodeLayer = createSelectionStub();
    viz.nodeDepths = viz._computeNodeDepths();
    viz.maxDepth = Math.max(0, ...Object.values(viz.nodeDepths));
    viz._createSimulation();
    viz.simulation.stop();
    viz.simulation.on('tick', () => viz._onTick());
    viz._renderSilhouettes = () => {};
    viz._renderLabels = () => {};
    return viz;
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }

  test('graph initialization stores navigation data without an all-pairs distance cache', () => {
    const nodes = [
      { id: 'root', type: 'internal', parentId: null },
      { id: 'branch', type: 'internal', parentId: 'root' },
      { id: 'leaf', type: 'terminal', parentId: 'branch' },
    ];
    const graph = {
      getRoot: () => 'root',
      getNodes: () => new Map(nodes.map(node => [node.id, node])),
      hasNode: id => nodes.some(node => node.id === id),
      getParent: id => nodes.find(node => node.id === id)?.parentId || null,
      getChildren: id => id === 'root' ? ['branch'] : id === 'branch' ? ['leaf'] : [],
    };
    const viz = Object.create(ForceDirectedVisualization.prototype);

    viz._initializeGraphAndCache(graph);

    assert.equal(viz.phyloGraph, graph);
    assert.equal(viz.graphDistances, null);
    assert.equal(viz._getGraphDistance('root', 'leaf'), 2);
    assert.equal(viz._getGraphDistance('branch', 'leaf'), 1);
    assert.deepEqual(viz._getGraphNodeDepths(), { root: 0, branch: 1, leaf: 2 });
  });
}

test('updateVisibility resolves abbreviated links for d3.forceLink without duplicating biological edges', () => {
  // Tree: root -> n1 -> { t1, t2 }; t1 and t2 are sampled terminals.
  const allNodes = ['root', 'n1', 't1', 't2'].map(id => ({
    id,
    type: id.startsWith('t') ? 'terminal' : 'internal'
  }));
  const bioLink = (sourceId, targetId) => ({ sourceId, targetId, source: sourceId, target: targetId });
  const allLinks = [bioLink('root', 'n1'), bioLink('n1', 't1'), bioLink('n1', 't2')];
  const viz = createHeadlessVisualization(allNodes, allLinks);

  // Abbreviated links use the TreeDisplayProjection.getAbbreviatedLinks() shape.
  // root->t1 has no biological edge; n1->t2 duplicates a visible biological edge.
  const abbreviatedLinks = [
    { sourceId: 'root', targetId: 't1', type: 'abbreviated' },
    { sourceId: 'n1', targetId: 't2', type: 'abbreviated' }
  ];
  const visible = new Set(['root', 'n1', 't1', 't2']);
  const bioWithoutT1 = allLinks.filter(l => l.targetId !== 't1');
  const bioN1ToT2 = allLinks[2];

  try {
    assert.doesNotThrow(() => viz.updateVisibility(visible, allNodes, bioWithoutT1, abbreviatedLinks));

    const nodeById = new Map(viz.simulation.nodes().map(n => [n.id, n]));
    for (const link of viz.links) {
      assert.equal(link.source, nodeById.get(link.sourceId), `source resolved for ${link.sourceId}-${link.targetId}`);
      assert.equal(link.target, nodeById.get(link.targetId), `target resolved for ${link.sourceId}-${link.targetId}`);
    }

    const abbreviated = viz.links.find(l => l.targetId === 't1');
    assert.equal(abbreviated.type, 'abbreviated');
    assert.equal(abbreviated.source.id, 'root');
    assert.equal(abbreviated.target.id, 't1');
    assert.equal(abbreviatedLinks[0].source, undefined, 'projection link objects are not mutated');

    const n1ToT2 = viz.links.filter(l => l.sourceId === 'n1' && l.targetId === 't2');
    assert.equal(n1ToT2.length, 1, 'n1-t2 is not duplicated');
    assert.equal(n1ToT2[0], bioN1ToT2, 'biological link object is preferred and reused');
    assert.equal(viz.links.length, 3);

    assert.equal(viz.simulation.force('link').links(), viz.links);
    assert.equal(typeof viz.simulation.on('tick'), 'function', 'tick handler attached');
  } finally {
    viz.simulation.stop();
  }
});

// Tree: root -> n1 -> { t1, t2 }. Internal nodes carry ages for the age-based link modifier.
function createLifecycleFixture() {
  const allNodes = [
    { id: 'root', type: 'internal', age_ma: 100 },
    { id: 'n1', type: 'internal', age_ma: 50 },
    { id: 't1', type: 'terminal' },
    { id: 't2', type: 'terminal' }
  ];
  const bioLink = (sourceId, targetId) => ({ sourceId, targetId, source: sourceId, target: targetId });
  const allLinks = [bioLink('root', 'n1'), bioLink('n1', 't1'), bioLink('n1', 't2')];
  const viz = createHeadlessVisualization(allNodes, allLinks);
  return { viz, allNodes, allLinks };
}

test('updateVisibility updates the existing simulation in place and reheats to alpha 0.3', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    viz.setWindStrength(100);
    viz.simulation.stop();
    const simulation = viz.simulation;
    const charge = simulation.force('charge');
    const collision = simulation.force('collision');
    const link = simulation.force('link');
    const wind = simulation.force('wind');
    simulation.alpha(0.01);

    viz.updateVisibility(new Set(['root', 'anc', 's1']), allNodes, allLinks, []);

    assert.equal(viz.simulation, simulation, 'simulation object retained');
    assert.equal(simulation.force('charge'), charge);
    assert.equal(simulation.force('collision'), collision);
    assert.equal(simulation.force('link'), link);
    assert.equal(simulation.force('wind'), wind);
    assert.equal(simulation.alpha(), 0.3);
    assert.equal(simulation.alphaTarget(), 0.1, 'wind alphaTarget preserved');
    assert.equal(simulation.alphaDecay(), 0.02);
    assert.equal(simulation.velocityDecay(), 0.4);
    assert.equal(typeof simulation.on('tick'), 'function');
  } finally {
    viz.simulation.stop();
  }
});

test('updateVisibility filters nodes and links and reinitializes forces against them', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    viz.updateVisibility(new Set(['root', 'n1', 't2']), allNodes, allLinks, []);

    assert.deepEqual(viz.simulation.nodes().map(n => n.id), ['root', 'n1', 't2']);
    assert.equal(viz.simulation.nodes(), viz.nodes);
    assert.deepEqual(viz.links.map(l => `${l.sourceId}-${l.targetId}`), ['root-n1', 'n1-t2']);
    assert.equal(viz.simulation.force('link').links(), viz.links);
    viz.simulation.nodes().forEach((node, i) => assert.equal(node.index, i));
    for (const l of viz.links) {
      assert.equal(viz.nodes[l.source.index], l.source);
      assert.equal(viz.nodes[l.target.index], l.target);
    }
    assert.equal(viz.nodes.find(n => n.id === 'root').fx, viz.nodes.find(n => n.id === 'root').x, 'root lock reapplied');

    // Hidden nodes can be revealed again.
    viz.updateVisibility(new Set(['root', 'n1', 't1', 't2']), allNodes, allLinks, []);
    assert.equal(viz.simulation.nodes().length, 4);
    assert.equal(viz.links.length, 3);
  } finally {
    viz.simulation.stop();
  }
});

test('updateVisibility spawns first-time descendants near parents and preserves them on re-entry', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  const sequence = [0.25, 0, 0.75, 0.5];
  viz.positionRandom = () => sequence.shift();
  viz.spawnDisplacementMin = 4;
  viz.spawnDisplacementMax = 4;
  viz.positionedNodeIds = new Set(['root']);
  try {
    const root = allNodes.find(node => node.id === 'root');
    viz.simulation.stop();
    root.x = 100;
    root.y = 120;
    root.fx = 100;
    root.fy = 120;
    viz.updateVisibility(new Set(['root', 'n1']), allNodes, allLinks, []);
    viz.simulation.stop();
    const n1 = allNodes.find(node => node.id === 'n1');
    const first = { x: n1.x, y: n1.y };
    assert.ok(Math.hypot(first.x - root.x, first.y - root.y) >= 4);

    viz.updateVisibility(new Set(['root', 'n1', 't1', 't2']), allNodes, allLinks, []);
    viz.simulation.stop();
    const leaves = allNodes.filter(node => node.id === 't1' || node.id === 't2');
    assert.notEqual(`${leaves[0].x},${leaves[0].y}`, `${leaves[1].x},${leaves[1].y}`);
    leaves.forEach(node => {
      const distance = Math.hypot(node.x - n1.x, node.y - n1.y);
      assert.ok(
        distance >= 4 - 1e-9 && distance <= 4 + 1e-9,
        `${node.id} distance ${distance} from ${JSON.stringify({ x: n1.x, y: n1.y })}, at ${JSON.stringify({ x: node.x, y: node.y })}`
      );
    });
    assert.deepEqual({ x: n1.x, y: n1.y }, first);

    const preserved = leaves.map(node => ({ id: node.id, x: node.x, y: node.y }));
    viz.updateVisibility(new Set(['root', 'n1']), allNodes, allLinks, []);
    viz.updateVisibility(new Set(['root', 'n1', 't1', 't2']), allNodes, allLinks, []);
    viz.simulation.stop();
    assert.deepEqual(
      leaves.map(node => ({ id: node.id, x: node.x, y: node.y })),
      preserved
    );
  } finally {
    viz.simulation.stop();
  }
});

test('spawn settings support reduced projection without moving existing nodes', () => {
  const allNodes = [
    { id: 'root', type: 'internal', parentId: null },
    { id: 'start', type: 'internal', parentId: 'root' },
    { id: 'middle', type: 'internal', parentId: 'start' },
    { id: 'branch', type: 'internal', parentId: 'middle' },
    { id: 'side', type: 'terminal', parentId: 'root' },
  ];
  const allLinks = [
    ['root', 'start'],
    ['start', 'middle'],
    ['middle', 'branch'],
    ['root', 'side'],
  ].map(([sourceId, targetId]) => ({
    sourceId, targetId, source: sourceId, target: targetId,
  }));
  const viz = createHeadlessVisualization([allNodes[0]], []);
  viz._renderTaxonomyLabels = () => {};
  viz._renderCompressedSegmentLabels = () => {};
  viz.setReducedTreeMode(true, {
    hypothesis: {
      nodes: allNodes.map(node => ({
        ...node,
        children: allLinks.filter(link => link.sourceId === node.id)
          .map(link => link.targetId),
      })),
    },
  });
  const originalRoot = allNodes.find(node => node.id === 'root');
  viz.simulation.stop();
  originalRoot.x = 50;
  originalRoot.y = 60;
  originalRoot.fx = 50;
  originalRoot.fy = 60;
  viz.positionRandom = (() => {
    const values = [0.2, 0.1, 0.8, 0.9, 0.5, 0.25];
    return () => values.shift() ?? 0.33;
  })();
  try {
    viz.setSpawnParameters({ minimum: 5, maximum: 9 });
    viz.updateVisibility(new Set(['root', 'start', 'side']), allNodes, allLinks, []);
    viz.simulation.stop();
    assert.deepEqual(viz.nodes.map(node => node.id), ['root', 'branch', 'side']);
    assert.deepEqual({ x: originalRoot.x, y: originalRoot.y }, { x: 50, y: 60 });
    const branch = viz.nodes.find(node => node.id === 'branch');
    const separation = Math.hypot(branch.x - originalRoot.x, branch.y - originalRoot.y);
    assert.ok(separation >= 5 && separation <= 9);
  } finally {
    viz.simulation.stop();
  }
});

test('updateVisibility keeps per-link root and age strength for biological and abbreviated links', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    viz.setLinkStrength(0.45);
    viz.setRootLinkStrength(500);
    viz.setAgeLinkStrength(50);
    viz.simulation.stop();

    // t1 is shown only through an abbreviated link from root.
    const abbreviatedLinks = [{ sourceId: 'root', targetId: 't1', type: 'abbreviated' }];
    viz.updateVisibility(new Set(['root', 'n1', 't1', 't2']), allNodes,
      allLinks.filter(l => l.targetId !== 't1'), abbreviatedLinks);

    const accessor = viz.simulation.force('link').strength();
    assert.equal(typeof accessor, 'function', 'per-link strength accessor retained');
    for (const link of viz.links) {
      assert.equal(accessor(link), viz._computePerLinkStrength(link, 0.45, 500, 50));
    }

    const strengthOf = (s, t) => accessor(viz.links.find(l => l.sourceId === s && l.targetId === t));
    assert.ok(strengthOf('root', 'n1') > strengthOf('n1', 't2'), 'age and depth modifiers applied');
    assert.ok(strengthOf('root', 'n1') > 0.45, 'root and age modifiers applied to biological link');
    assert.equal(strengthOf('root', 't1'), strengthOf('n1', 't2'),
      'abbreviated and biological links to same-depth targets get the same strength');
  } finally {
    viz.simulation.stop();
  }
});

test('updateVisibility keeps the resize center force registered', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    viz.handleResize(800, 600);
    viz.simulation.stop();
    const center = viz.simulation.force('center');

    viz.updateVisibility(new Set(['root', 'n1', 't2']), allNodes, allLinks, []);

    assert.equal(viz.simulation.force('center'), center);
    assert.equal(center.x(), 400);
    assert.equal(center.y(), 300);
  } finally {
    viz.simulation.stop();
  }
});

test('force layout parameters reach the active D3 forces without changing visibility', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    viz.updateVisibility(new Set(['root', 'n1', 't2']), allNodes, allLinks, []);
    const visible = viz.nodes.map(node => node.id);
    viz.setLinkDistance(85);
    viz.setManyBodyParameters({ distanceMin: 3, distanceMax: 400, theta: 0.7 });
    viz.setCollisionParameters({ radiusInternal: 12, radiusLeaf: 18, strength: 0.65 });

    assert.equal(viz.simulation.force('link').distance()('x'), 85);
    assert.equal(viz.simulation.force('charge').distanceMin(), 3);
    assert.equal(viz.simulation.force('charge').distanceMax(), 400);
    assert.equal(viz.simulation.force('charge').theta(), 0.7);
    assert.equal(viz.simulation.force('collision').strength(), 0.65);
    assert.deepEqual(viz.nodes.map(node => node.id), visible);
  } finally {
    viz.simulation.stop();
  }
});

test('reduced and normal projections retain the same active force configuration', () => {
  const { viz, allNodes, allLinks } = createReducedExpansionFixture();
  try {
    viz.setLinkDistance(72);
    viz.setCollisionParameters({ radiusLeaf: 19, strength: 0.8 });
    const snapshot = () => ({
      distance: viz.simulation.force('link').distance()('x'),
      collision: viz.simulation.force('collision').strength(),
      radius: viz.collisionRadiusLeaf,
    });

    viz.setReducedTreeMode(false);
    const normal = snapshot();
    viz.setReducedTreeMode(true, {
      hypothesis: {
        nodes: allNodes.map(node => ({
          ...node,
          children: allLinks.filter(link => link.sourceId === node.id)
            .map(link => link.targetId),
        })),
      },
    });
    assert.deepEqual(snapshot(), normal);
  } finally {
    viz.simulation.stop();
  }
});

test('increased edge thickness updates SVG stroke widths', () => {
  const { viz, doc, allNodes, allLinks } = createDomVisualization();
  try {
    viz.setEdgeThickness(24);
    assert.equal(viz.edgeThickness, 24);
    viz.updateVisibility(new Set(['root', 'anc', 's1']), allNodes, allLinks, []);
    const widths = doc.documentElement.querySelectorAll('line.link')
      .map(link => Number(link.getAttribute('stroke-width')));
    assert.deepEqual(widths, [24, 24]);
  } finally {
    viz.simulation.stop();
  }
});

function createReducedExpansionFixture() {
  const allNodes = [
    { id: 'root', type: 'internal', parentId: null },
    { id: 'start', type: 'internal', parentId: 'root' },
    { id: 'middle', type: 'internal', parentId: 'start' },
    { id: 'branch', type: 'internal', parentId: 'middle' },
    { id: 'side', type: 'terminal', parentId: 'root' },
    { id: 'a', type: 'terminal', parentId: 'branch' },
    { id: 'b', type: 'terminal', parentId: 'branch' },
  ];
  const allLinks = [
    ['root', 'start'],
    ['start', 'middle'],
    ['middle', 'branch'],
    ['root', 'side'],
    ['branch', 'a'],
    ['branch', 'b'],
  ].map(([sourceId, targetId]) => ({ sourceId, targetId, source: sourceId, target: targetId }));
  const hypothesisNodes = allNodes.map(node => ({
    ...node,
    children: allLinks.filter(link => link.sourceId === node.id).map(link => link.targetId),
  }));
  const viz = createHeadlessVisualization(allNodes, allLinks);
  viz._renderTaxonomyLabels = () => {};
  viz._renderCompressedSegmentLabels = () => {};
  viz.setReducedTreeMode(true, { hypothesis: { nodes: hypothesisNodes } });
  return { viz, allNodes, allLinks };
}

function linkKeys(links) {
  return links.map(link => `${link.sourceId}|${link.targetId}|${link.type || 'biological'}`);
}

function assertSimulationEndpoints(viz) {
  const nodeById = new Map(viz.simulation.nodes().map(node => [node.id, node]));
  assert.equal(viz.simulation.force('link').links(), viz.links);
  for (const link of viz.links) {
    assert.equal(link.source, nodeById.get(link.sourceId));
    assert.equal(link.target, nodeById.get(link.targetId));
  }
}

test('reduced mode connects descendants revealed by root expansion', () => {
  const { viz, allNodes, allLinks } = createReducedExpansionFixture();
  try {
    viz.updateVisibility(new Set(['root']), allNodes, [], []);
    viz.updateVisibility(
      new Set(['root', 'start', 'side']),
      allNodes,
      allLinks.filter(link =>
        (link.sourceId === 'root' && ['start', 'side'].includes(link.targetId))
      ),
      []
    );

    assert.deepEqual(
      linkKeys(viz.links),
      ['root|side|biological', 'root|branch|compressed']
    );
    assert.deepEqual(viz.nodes.map(node => node.id), ['root', 'branch', 'side']);
    assertSimulationEndpoints(viz);
  } finally {
    viz.simulation.stop();
  }
});

test('reduced mode preserves unary-chain edges at a non-root expansion boundary', () => {
  const { viz, allNodes, allLinks } = createReducedExpansionFixture();
  try {
    viz.updateVisibility(
      new Set(['root', 'start', 'middle', 'side']),
      allNodes,
      allLinks.filter(link => link.targetId !== 'branch' && link.targetId !== 'a' && link.targetId !== 'b'),
      []
    );
    assert.deepEqual(
      linkKeys(viz.links),
      [
        'root|side|biological',
        'root|branch|compressed',
      ]
    );

    const expanded = new Set(['root', 'start', 'middle', 'branch', 'side']);
    viz.updateVisibility(expanded, allNodes, allLinks.filter(link =>
      expanded.has(link.sourceId) && expanded.has(link.targetId)
    ), []);

    assert.deepEqual(
      linkKeys(viz.links),
      [
        'root|side|biological',
        'root|branch|compressed',
      ]
    );
    const compressed = viz.links.find(link => link.type === 'compressed');
    assert.deepEqual(
      compressed.compressedSegment.originalEdges.map(edge =>
        `${edge.sourceId}|${edge.targetId}`
      ),
      ['root|start', 'start|middle', 'middle|branch']
    );
    assertSimulationEndpoints(viz);
  } finally {
    viz.simulation.stop();
  }
});

test('compressed step labels use original edge counts and track moving midpoints', () => {
  const { viz } = createDomVisualization();
  try {
    viz.showReducedTree = true;
    viz.links = [
      {
        sourceId: 'root',
        targetId: 'a',
        type: 'compressed',
        source: { id: 'root', x: 0, y: 0 },
        target: { id: 'a', x: 1000, y: 0 },
        compressedSegment: {
          startId: 'root',
          destinationId: 'a',
          originalEdges: [
            { sourceId: 'root', targetId: 'u1' },
            { sourceId: 'u1', targetId: 'a' },
          ],
        },
      },
      {
        sourceId: 'root',
        targetId: 't1',
        type: 'biological',
        source: { id: 'root', x: 0, y: 0 },
        target: { id: 't1', x: 500, y: 500 },
      },
      {
        sourceId: 'root',
        targetId: 'unknown',
        type: 'compressed',
        source: { id: 'root', x: 0, y: 0 },
        target: { id: 'unknown', x: 100, y: 100 },
        compressedSegment: {
          startId: 'root',
          destinationId: 'unknown',
        },
      },
    ];
    viz.ancestorLabelLayer = viz.g.append('g');
    viz._renderCompressedStepLabels();
    const label = viz.compressedStepLabels.node();
    assert.equal(viz.compressedStepLabels.size(), 1);
    assert.equal(String(label.textContent), '2');
    viz._onTick();
    assert.equal(Number(label.getAttribute('x')), 500);
    assert.equal(Number(label.getAttribute('y')), 0);
    viz.links[0].source.x = 20;
    viz.links[0].source.y = 40;
    viz.links[0].target.x = 220;
    viz.links[0].target.y = 140;
    viz._onTick();
    assert.equal(Number(label.getAttribute('x')), 120);
    assert.equal(Number(label.getAttribute('y')), 90);
  } finally {
    viz.simulation.stop();
  }
});

test('compressed step labels preserve longer exact counts and full mode removes them', () => {
  const { viz } = createDomVisualization();
  try {
    viz.showReducedTree = true;
    viz.ancestorLabelLayer = viz.g.append('g');
    viz.links = [{
      sourceId: 'root',
      targetId: 'deep',
      type: 'compressed',
      source: { id: 'root', x: 0, y: 0 },
      target: { id: 'deep', x: 1, y: 1 },
      compressedSegment: {
        startId: 'root',
        destinationId: 'deep',
        originalEdges: Array.from({ length: 7 }, (_, index) => ({
          sourceId: `n${index}`,
          targetId: `n${index + 1}`,
        })),
      },
    }];
    viz._renderCompressedStepLabels();
    assert.equal(String(viz.compressedStepLabels.node().textContent), '7');
    viz.showReducedTree = false;
    viz._renderCompressedStepLabels();
    assert.equal(viz.ancestorLabelLayer.selectAll('text.compressed-step-label').size(), 0);
  } finally {
    viz.simulation.stop();
  }
});

test('sampling update preserves compressed step metadata and labels', () => {
  const { viz } = createDomVisualization();
  try {
    viz.showReducedTree = true;
    const source = { id: 'root', x: 0, y: 0, type: 'internal' };
    const target = { id: 'sampled', x: 10, y: 10, type: 'terminal' };
    viz.nodes = [source, target];
    viz.links = [{
      sourceId: 'root',
      targetId: 'sampled',
      type: 'compressed',
      source,
      target,
      compressedSegment: {
        startId: 'root',
        destinationId: 'sampled',
        originalEdges: [
          { sourceId: 'root', targetId: 'mid' },
          { sourceId: 'mid', targetId: 'sampled' },
        ],
      },
    }];
    viz._renderCompressedStepLabels();
    assert.equal(String(viz.compressedStepLabels.node().textContent), '2');
    assert.equal(viz.links[0].compressedSegment.originalEdges.length, 2);
  } finally {
    viz.simulation.stop();
  }
});

test('Alt-click abbreviated labels use original topology counts in full-tree mode', () => {
  const { viz } = createDomVisualization();
  try {
    viz.showReducedTree = false;
    const source = { id: 'root', x: 10, y: 20, type: 'internal' };
    const target = { id: 'sampled', x: 210, y: 220, type: 'terminal' };
    viz.links = [{
      sourceId: 'root',
      targetId: 'sampled',
      type: 'abbreviated',
      source,
      target,
      compressedSegment: {
        startId: 'root',
        destinationId: 'sampled',
        originalEdges: [
          { sourceId: 'root', targetId: 'mid1' },
          { sourceId: 'mid1', targetId: 'mid2' },
          { sourceId: 'mid2', targetId: 'sampled' },
        ],
      },
    }];
    viz.ancestorLabelLayer = viz.g.append('g');
    viz._renderCompressedStepLabels();
    viz._onTick();
    const label = viz.compressedStepLabels.node();
    assert.equal(String(label.textContent), '3');
    assert.equal(Number(label.getAttribute('x')), 110);
    assert.equal(Number(label.getAttribute('y')), 120);

    target.x = 410;
    target.y = 420;
    viz._onTick();
    assert.equal(Number(label.getAttribute('x')), 210);
    assert.equal(Number(label.getAttribute('y')), 220);
  } finally {
    viz.simulation.stop();
  }
});

test('single-link abbreviated projections do not display a count', () => {
  const { viz } = createDomVisualization();
  try {
    viz.showReducedTree = false;
    viz.ancestorLabelLayer = viz.g.append('g');
    viz.links = [{
      sourceId: 'root',
      targetId: 'sampled',
      type: 'abbreviated',
      source: { id: 'root', x: 0, y: 0 },
      target: { id: 'sampled', x: 10, y: 10 },
      compressedSegment: {
        startId: 'root',
        destinationId: 'sampled',
        originalEdges: [
          { sourceId: 'root', targetId: 'sampled' },
        ],
      },
    }];
    viz._renderCompressedStepLabels();
    assert.equal(
      viz.ancestorLabelLayer.selectAll('text.compressed-step-label').size(),
      0
    );
  } finally {
    viz.simulation.stop();
  }
});

test('representative label visibility is independent from size and artwork', () => {
  const { viz } = createDomVisualization();
  try {
    viz.options.viewType = 'taxonomy';
    viz.nodes.find(node => node.id === 'anc').rank = 'family';
    viz.setRepresentativeLabelFontSize(7);
    viz.setNodeDescendantRepresentatives('anc', [{
      placementId: 'one',
      scientificName: 'Descendant one',
      silhouetteUrl: 'blob:one',
    }]);
    let labels = viz.g.selectAll('text.descendant-representative-label');
    assert.equal(labels.size(), 1);
    assert.equal(labels.attr('font-size'), '7');
    assert.equal(labels.attr('fill'), '#fff');
    assert.equal(labels.attr('stroke'), '#000');
    assert.match(labels.attr('filter'), /drop-shadow/);
    viz.setRepresentativeLabelFontSize(12);
    labels = viz.g.selectAll('text.descendant-representative-label');
    assert.equal(labels.attr('font-size'), '12');
    viz.setShowRepresentativeLabels(false);
    assert.equal(labels.attr('display'), 'none');
    assert.equal(
      viz.g.selectAll('image.descendant-representative-image').size(),
      1
    );
    assert.equal(viz.representativeLabelFontSize, 12);
    viz.setShowRepresentativeLabels(true);
    labels = viz.g.selectAll('text.descendant-representative-label');
    assert.equal(labels.attr('display'), null);
    assert.equal(labels.attr('font-size'), '12');
  } finally {
    viz.simulation.stop();
  }
});

test('taxonomy representative circles are centered, evenly spaced, and ancestor-bound', () => {
  const { viz } = createDomVisualization();
  try {
    viz.options.viewType = 'taxonomy';
    viz.nodes.find(node => node.id === 'anc').rank = 'family';
    viz.nodes.find(node => node.id === 's1').rank = 'species';
    const representatives = ['one', 'two', 'three'].map(id => ({
      placementId: id,
      scientificName: `Descendant ${id}`,
      silhouetteUrl: `blob:${id}`,
    }));
    viz.setNodeDescendantRepresentatives('anc', representatives);
    const groups = viz.g.selectAll('g.node-group')
      .filter(node => node.id === 'anc')
      .selectAll('g.descendant-representative');
    assert.equal(groups.size(), 3);
    const positions = groups.nodes().map(node => [
      node.__data__.position.x,
      node.__data__.position.y,
    ]);
    const radii = positions.map(([x, y]) =>
      Math.sqrt(x * x + y * y)
    );
    assert.ok(radii.every(radius =>
      Math.abs(radius - radii[0]) < 1e-6
    ));
    assert.equal(radii[0], 24);
    const identityOrder = groups.nodes().map(
      node => node.__data__.placementId
    );
    viz.setDescendantRepresentativeCircleRadius(0);
    const centeredGroups = viz.g.selectAll(
      'g.descendant-representative'
    );
    assert.deepEqual(
      centeredGroups.nodes().map(node => node.__data__.placementId),
      identityOrder
    );
    assert.ok(centeredGroups.nodes().every(node => {
      const { x, y } = node.__data__.position;
      return x === 0 && y === 0;
    }));
    viz.setDescendantRepresentativeCircleRadius(48);
    assert.ok(viz.g.selectAll('g.descendant-representative').nodes()
      .every(node => {
        const { x, y } = node.__data__.position;
        return Math.abs(Math.sqrt(x * x + y * y) - 48) < 1e-6;
      }));
    viz.setDescendantRepresentativeCount(2);
    assert.equal(
      viz.g.selectAll('g.descendant-representative').size(),
      2
    );
    viz.setDescendantRepresentativeImageSize(120);
    const image = viz.g.selectAll(
      'image.descendant-representative-image'
    ).nodes()[0];
    assert.equal(Number(image.getAttribute('width')) > 0, true);

    assert.equal(
      viz.setNodeDescendantRepresentatives('s1', representatives),
      true
    );
    assert.equal(
      viz.g.selectAll('g.node-group')
        .filter(node => node.id === 's1')
        .selectAll('g.descendant-representative')
        .size(),
      0
    );
  } finally {
    viz.simulation.stop();
  }
});

test('direct artwork suppresses representatives and filter mode can hide fallback', () => {
  const { viz } = createDomVisualization();
  try {
    viz.options.viewType = 'taxonomy';
    const ancestors = viz.nodes.find(node => node.id === 'anc');
    ancestors.rank = 'family';
    viz.setNodeSilhouette('anc', 'blob:direct');
    viz.setNodeDescendantRepresentatives('anc', [{
      placementId: 'descendant',
      scientificName: 'Descendant',
      silhouetteUrl: 'blob:representative',
    }]);
    assert.equal(
      viz.g.selectAll('g.descendant-representative').size(),
      0
    );
    viz.setNodeSilhouette('anc', null);
    viz.setNodeDescendantRepresentatives('anc', [{
      placementId: 'descendant',
      scientificName: 'Descendant',
      silhouetteUrl: 'blob:representative',
    }]);
    assert.equal(
      viz.g.selectAll('g.descendant-representative').size(),
      1
    );
    viz.setDescendantRepresentativeRenderingEnabled(false);
    assert.equal(
      viz.g.selectAll('g.descendant-representative').size(),
      0
    );
    viz.setDescendantRepresentativeRenderingEnabled(true);
    assert.equal(
      viz.g.selectAll('g.descendant-representative').size(),
      1
    );
  } finally {
    viz.simulation.stop();
  }
});

test('reduced expansion rebuilds without stale links and survives mode switches', () => {
  const { viz, allNodes, allLinks } = createReducedExpansionFixture();
  try {
    const expanded = new Set(['root', 'start', 'middle', 'branch', 'side']);
    const biological = allLinks.filter(link =>
      expanded.has(link.sourceId) && expanded.has(link.targetId)
    );

    viz.updateVisibility(expanded, allNodes, biological, []);
    const firstKeys = linkKeys(viz.links);
    const firstNodes = viz.nodes.map(node => node.id);
    viz.updateVisibility(expanded, allNodes, biological, []);
    assert.deepEqual(linkKeys(viz.links), firstKeys);
    assert.equal(new Set(linkKeys(viz.links)).size, viz.links.length);
    assert.deepEqual(viz.nodes.map(node => node.id), firstNodes);
    assertSimulationEndpoints(viz);

    viz.setReducedTreeMode(false);
    assert.deepEqual(viz.nodes.map(node => node.id), [...expanded]);
    assert.deepEqual(linkKeys(viz.links), linkKeys(biological));
    assertSimulationEndpoints(viz);

    viz.setReducedTreeMode(true);
    assert.deepEqual(viz.nodes.map(node => node.id), firstNodes);
    assert.deepEqual(linkKeys(viz.links), firstKeys);
    assertSimulationEndpoints(viz);

    const representedEdges = viz.links.flatMap(link =>
      link.type === 'compressed'
        ? link.compressedSegment.originalEdges.map(edge =>
          `${edge.sourceId}|${edge.targetId}`
        )
        : `${link.sourceId}|${link.targetId}`
    );
    assert.deepEqual(new Set(representedEdges), new Set(linkKeys(biological)
      .map(key => key.split('|').slice(0, 2).join('|'))));
  } finally {
    viz.simulation.stop();
  }
});

test('reduced root expansion replaces a root-only constructor cache with the live canonical graph', () => {
  const allNodes = [
    { id: 'root', type: 'internal', parentId: null },
    { id: 'left', type: 'internal', parentId: 'root' },
    { id: 'right', type: 'internal', parentId: 'root' },
    { id: 'left-leaf', type: 'terminal', parentId: 'left' },
    { id: 'right-leaf', type: 'terminal', parentId: 'right' },
  ];
  const allLinks = [
    ['root', 'left'],
    ['root', 'right'],
    ['left', 'left-leaf'],
    ['right', 'right-leaf'],
  ].map(([sourceId, targetId]) => ({ sourceId, targetId, source: sourceId, target: targetId }));
  const hypothesis = {
    nodes: allNodes.map(node => ({
      ...node,
      children: allLinks.filter(link => link.sourceId === node.id).map(link => link.targetId),
    })),
  };
  const rootOnly = allNodes.filter(node => node.id === 'root');
  const viz = createHeadlessVisualization(rootOnly, []);
  viz._renderTaxonomyLabels = () => {};
  viz._renderCompressedSegmentLabels = () => {};

  try {
    viz.setReducedTreeMode(true, { hypothesis });
    const visible = new Set(['root', 'left', 'right']);
    const canonicalVisibleLinks = allLinks.filter(link =>
      visible.has(link.sourceId) && visible.has(link.targetId)
    );

    viz.updateVisibility(visible, allNodes, canonicalVisibleLinks, []);

    assert.deepEqual(viz.nodes.map(node => node.id), ['root', 'left-leaf', 'right-leaf']);
    assert.deepEqual(linkKeys(viz.links), [
      'root|left-leaf|compressed',
      'root|right-leaf|compressed',
    ]);
    assert.equal(viz.simulation.nodes().length, 3);
    assert.equal(viz.simulation.force('link').links().length, 2);
    assert.equal(viz.fullAllNodes.length, allNodes.length);
    assertSimulationEndpoints(viz);
    viz.nodes.forEach(node => {
      assert.ok(viz.links.some(link =>
        link.sourceId === node.id || link.targetId === node.id
      ), `${node.id} has an incident link`);
    });
  } finally {
    viz.simulation.stop();
  }
});

test('visibility notifications contain projected terminal IDs and remain deduplicated on rebuild', () => {
  const { viz, allNodes, allLinks } = createReducedExpansionFixture();
  const notifications = [];
  viz.setVisibilityChangeHandler(ids => notifications.push([...ids]));

  try {
    const expanded = new Set(['root', 'start', 'side']);
    viz.updateVisibility(
      expanded,
      allNodes,
      allLinks.filter(link =>
        expanded.has(link.sourceId) && expanded.has(link.targetId)
      ),
      []
    );
    viz.updateVisibility(
      expanded,
      allNodes,
      allLinks.filter(link =>
        expanded.has(link.sourceId) && expanded.has(link.targetId)
      ),
      []
    );

    assert.deepEqual(notifications.at(-1), ['root', 'branch', 'side']);
    assert.deepEqual(new Set(notifications.at(-1)), new Set(viz.nodes.map(node => node.id)));
    assert.equal(notifications.length, 2);
  } finally {
    viz.simulation.stop();
  }
});

test('an asynchronously loaded URL renders one silhouette when its hidden leaf becomes visible', () => {
  const { viz, doc, allNodes, allLinks } = createDomVisualization();
  try {
    const leaf = allNodes.find(node => node.id === 's2');
    leaf.silhouetteUrl = null;
    viz.updateVisibility(new Set(['root', 'anc', 's1']), allNodes, allLinks, []);
    assert.equal(
      doc.documentElement.querySelectorAll('image.silhouette[data-node-id="s2"]').length,
      0
    );

    const canonicalNode = viz.fullAllNodes.find(node => node.id === 's2');
    canonicalNode.silhouetteUrl = '/image-s2.svg';
    viz.updateVisibility(new Set(['root', 'anc', 's1', 's2']), allNodes, allLinks, []);

    const images = doc.documentElement.querySelectorAll('image.silhouette')
      .filter(image => image.parentNode.parentNode.__data__?.id === 's2');
    assert.equal(images.length, 1);
    assert.equal(images[0].getAttribute('href'), '/image-s2.svg');

    viz.updateVisibility(new Set(['root', 'anc', 's1', 's2']), allNodes, allLinks, []);
    assert.equal(
      doc.documentElement.querySelectorAll('image.silhouette')
        .filter(image => image.parentNode.parentNode.__data__?.id === 's2').length,
      1
    );
  } finally {
    viz.simulation.stop();
  }
});

test('setNodeSilhouette updates an already-visible leaf without opening details', () => {
  const { viz, doc, allNodes, allLinks } = createDomVisualization();
  try {
    viz.updateVisibility(new Set(['root', 'anc', 's1']), allNodes, allLinks, []);
    const leafGroup = doc.documentElement.querySelectorAll('g.node-group')
      .find(group => group.__data__?.id === 's1');
    assert.equal(leafGroup.querySelectorAll('image.silhouette').length, 0);

    viz.setNodeSilhouette('s1', '/async-s1.svg');

    const images = leafGroup.querySelectorAll('image.silhouette');
    assert.equal(images.length, 1);
    assert.equal(images[0].getAttribute('href'), '/async-s1.svg');
    assert.equal(viz.nodes.find(node => node.id === 's1').silhouetteUrl, '/async-s1.svg');
  } finally {
    viz.simulation.stop();
  }
});

test('regular fx/fy pins are not misclassified as manual locks', () => {
  const { viz } = createLifecycleFixture();
  try {
    viz.setLayoutContext('taxonomy', 'col-base-taxonomy');
    const node = viz.nodes.find(item => item.id === 't1');
    node.fx = 123;
    node.fy = 456;
    assert.equal(viz.isNodePositionLocked('t1'), false);
    assert.equal(viz.setNodePositionLocked('t1', true), true);
    assert.equal(viz.isNodePositionLocked('t1'), true);
  } finally {
    viz.simulation.stop();
  }
});

test('manual positions and locks remain isolated and survive simulation restart', () => {
  const { viz } = createLifecycleFixture();
  try {
    viz.setLayoutContext('taxonomy', 'col-base-taxonomy');
    const node = viz.nodes.find(item => item.id === 't1');
    assert.equal(viz.setManualNodePosition('t1', 123, 456, false), true);
    assert.equal(node.x, 123);
    assert.equal(node.y, 456);
    assert.equal(viz.isNodePositionLocked('t1'), false);
    assert.equal(viz.setNodePositionLocked('t1', true), true);
    assert.equal(viz.isNodePositionLocked('t1'), true);
    assert.equal(node.fx, 123);
    assert.equal(node.fy, 456);
    viz.simulation.stop().alpha(1).tick();
    assert.equal(node.fx, 123);
    assert.equal(node.fy, 456);
    assert.equal(viz.setNodePositionLocked('t1', false), true);
    assert.equal(viz.isNodePositionLocked('t1'), false);
  } finally {
    viz.simulation.stop();
  }
});

test('root-path alignment preserves the existing root lock', () => {
  const { viz } = createLifecycleFixture();
  try {
    viz.lockRootPosition = true;
    viz.phyloGraph = {
      getRoot: () => 'root',
      getPathToRoot: nodeId => {
        if (nodeId === 't2') return ['t2', 'n1', 'root'];
        return [nodeId];
      },
    };
    viz.setLayoutContext('phylogeny', 'working-314');
    const root = viz.nodes.find(item => item.id === 'root');
    root.fx = 100;
    root.fy = 300;
    const result = viz.alignRootPath('t2', 'horizontal');
    assert.ok(result.skippedLocked.includes('root'));
    assert.equal(root.fx, 100);
    assert.equal(root.fy, 300);
  } finally {
    viz.simulation.stop();
  }
});

test('root-path alignment holds exact targets until the next drag or alignment', () => {
  const { viz } = createLifecycleFixture();
  try {
    viz.phyloGraph = {
      getRoot: () => 'root',
      getPathToRoot: nodeId => nodeId === 't2' ? ['t2', 'n1', 'root'] : [nodeId],
    };
    viz.setLayoutContext('phylogeny', 'working-314');
    const result = viz.alignRootPath('t2', 'horizontal');
    assert.ok(result.aligned.includes('t2'));
    assert.equal(viz._alignmentTargetPositions.size > 0, true);
    const target = viz._alignmentTargetPositions.get('t2');
    assert.ok(target);
    viz.nodes.find(item => item.id === 't2').x += 100;
    viz._onTick();
    assert.equal(viz.nodes.find(item => item.id === 't2').x, target.x);
  } finally {
    viz.simulation.stop();
  }
});

test('root-path alignment respects locked nodes and does not mutate topology', () => {
  const { viz, allLinks } = createLifecycleFixture();
  try {
    const nodeMap = new Map(viz.nodes.map(node => [node.id, node]));
    viz.phyloGraph = {
      getRoot: () => 'root',
      getPathToRoot: nodeId => {
        if (nodeId === 't2') return ['t2', 'n1', 'root'];
        return [nodeId];
      },
    };
    viz.setLayoutContext('phylogeny', 'working-314');
    viz.setManualNodePosition('root', 100, 300, true);
    const result = viz.alignRootPath('t2', 'horizontal');
    assert.ok(result.aligned.includes('n1') || result.aligned.includes('t2'));
    assert.ok(result.skippedLocked.includes('root'));
    assert.deepEqual(
      allLinks.map(link => `${link.sourceId}->${link.targetId}`).sort(),
      viz.links.map(link => `${link.sourceId}->${link.targetId}`).sort()
    );
  } finally {
    viz.simulation.stop();
  }
});

test('layout noise zero disables spawn jitter without disabling collision', () => {
  const { viz } = createLifecycleFixture();
  try {
    viz.setLayoutNoise(0);
    assert.equal(viz.spawnDisplacementMin, 0);
    assert.equal(viz.spawnDisplacementMax, 0);
    assert.ok(viz.simulation.force('collision'));
  } finally {
    viz.simulation.stop();
  }
});

test('setVelocityDecay and setAlphaDecay keep current defaults and update the live simulation', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    const simulation = viz.simulation;
    assert.equal(simulation.velocityDecay(), 0.4, 'velocity decay default');
    assert.equal(simulation.alphaDecay(), 0.02, 'alpha decay default');

    simulation.alpha(0.01);
    viz.setVelocityDecay(0.7);
    viz.setAlphaDecay(0.05);
    simulation.stop();

    assert.equal(viz.simulation, simulation, 'simulation not recreated');
    assert.ok(Math.abs(simulation.velocityDecay() - 0.7) < 1e-12);
    assert.ok(Math.abs(simulation.alphaDecay() - 0.05) < 1e-12);
    assert.equal(simulation.alpha(), 0.3, 'changing a decay reheats the simulation');

    // Survives visibility updates without recreation, and forces stay registered.
    const forces = ['charge', 'collision', 'link'].map(name => simulation.force(name));
    viz.updateVisibility(new Set(['root', 'n1', 't2']), allNodes, allLinks, []);
    viz.updateVisibility(new Set(['root', 'n1', 't1', 't2']), allNodes, allLinks, []);
    assert.equal(viz.simulation, simulation);
    assert.ok(Math.abs(simulation.velocityDecay() - 0.7) < 1e-12);
    assert.ok(Math.abs(simulation.alphaDecay() - 0.05) < 1e-12);
    assert.deepEqual(['charge', 'collision', 'link'].map(name => simulation.force(name)), forces);

    // Out-of-range and invalid input is clamped or ignored.
    viz.setVelocityDecay(5);
    viz.setAlphaDecay('abc');
    assert.equal(simulation.velocityDecay(), 1, 'velocity decay clamped to 1');
    assert.ok(Math.abs(simulation.alphaDecay() - 0.05) < 1e-12);
  } finally {
    viz.simulation.stop();
  }
});

test('Friction slows nodes; higher alpha decay cools the simulation sooner', () => {
  const speedAfterTicks = velocityDecay => {
    const { viz } = createLifecycleFixture();
    viz.setVelocityDecay(velocityDecay);
    viz.simulation.stop();
    const t1 = viz.nodes.find(n => n.id === 't1');
    viz.simulation.force('charge', null).force('collision', null).force('link', null);
    t1.vx = 10;
    viz.simulation.tick(5);
    return Math.abs(t1.vx);
  };
  assert.ok(speedAfterTicks(0.8) < speedAfterTicks(0.2), 'higher friction leaves less velocity');

  const ticksToCool = alphaDecay => {
    const { viz } = createLifecycleFixture();
    viz.setAlphaDecay(alphaDecay);
    viz.simulation.stop().alpha(1).alphaTarget(0);
    let ticks = 0;
    while (viz.simulation.alpha() > viz.simulation.alphaMin()) {
      viz.simulation.tick();
      ticks++;
    }
    return ticks;
  };
  assert.ok(ticksToCool(0.08) < ticksToCool(0.01), 'higher alpha decay settles in fewer ticks');
});

// Minimal SVG DOM implementing just what d3-selection, d3-drag, and the renderers use.
// Document order is what SVG paints by: later elements are drawn on top.
class FakeElement {
  constructor(ownerDocument, tagName, namespaceURI) {
    this.ownerDocument = ownerDocument;
    this.tagName = tagName;
    this.namespaceURI = namespaceURI;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = new Map();
    const props = new Map();
    this.style = {
      setProperty: (name, value) => props.set(name, String(value)),
      removeProperty: name => props.delete(name),
      getPropertyValue: name => props.get(name) ?? ''
    };
    this.textContent = '';
  }
  get children() { return this.childNodes; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node === this.ownerDocument.documentElement;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  insertBefore(child, ref) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = ref ? this.childNodes.indexOf(ref) : -1;
    this.childNodes.splice(index === -1 ? this.childNodes.length : index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener() {}
  removeEventListener() {}
  matches(selector) {
    const m = /^([a-z]+)?((?:\.[\w-]+)*)(?:\[([\w-]+)="([^"]*)"\])?$/.exec(selector);
    if (!m) throw new Error(`Unsupported selector: ${selector}`);
    const [, tag, classes, attr, attrValue] = m;
    if (tag && this.tagName !== tag) return false;
    const own = (this.getAttribute('class') || '').split(/\s+/);
    if (classes && !classes.split('.').filter(Boolean).every(c => own.includes(c))) return false;
    return !attr || this.getAttribute(attr) === attrValue;
  }
  querySelectorAll(selector) {
    const found = [];
    const visit = node => node.childNodes.forEach(child => {
      if (child.matches(selector)) found.push(child);
      visit(child);
    });
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  compareDocumentPosition(other) {
    const order = this.ownerDocument.allElements();
    return order.indexOf(other) > order.indexOf(this) ? 4 : 2;
  }
}

function createFakeSvgDocument() {
  const doc = {
    createElementNS: (ns, tag) => new FakeElement(doc, tag, ns),
    allElements: () => [doc.documentElement, ...doc.documentElement.querySelectorAll('*')]
  };
  doc.documentElement = new FakeElement(doc, 'svg', 'http://www.w3.org/2000/svg');
  // '*' is only needed by allElements(); every element matches it.
  const matches = FakeElement.prototype.matches;
  FakeElement.prototype.matches = function (selector) {
    return selector === '*' || matches.call(this, selector);
  };
  return doc;
}

// Tree: root -> anc -> { s1, s2 }. anc has an age (date label); terminals have names.
function createDomVisualization() {
  const allNodes = [
    { id: 'root', type: 'internal', label: 'Root', age_ma: 100 },
    { id: 'anc', type: 'internal', age_ma: 40 },
    { id: 's1', type: 'terminal', commonName: 'Wolf', scientificName: 'Canis lupus' },
    { id: 's2', type: 'terminal', commonName: 'Fox', scientificName: 'Vulpes vulpes' }
  ];
  const bioLink = (sourceId, targetId) => ({ sourceId, targetId, source: sourceId, target: targetId });
  const allLinks = [bioLink('root', 'anc'), bioLink('anc', 's1'), bioLink('anc', 's2')];

  const doc = createFakeSvgDocument();
  globalThis.window = { d3 };
  globalThis.document = { getElementById: () => null };
  let viz;
  try {
    viz = new ForceDirectedVisualization('viz', allNodes.filter(n => n.id !== 's2'),
      allLinks.filter(l => l.targetId !== 's2'), { rootNodeId: 'root' });
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
  viz.showNodeDates = true;
  viz.g = d3.select(doc.documentElement).append('g').attr('class', 'viewport');
  viz.nodeDepths = viz._computeNodeDepths();
  viz.maxDepth = Math.max(0, ...Object.values(viz.nodeDepths));
  viz._createSimulation();
  viz.simulation.stop();
  viz._createLayers();
  viz._renderLinks();
  viz._renderNodes();
  viz._renderLabels();
  viz._renderRootLabel();
  viz._renderDateLabels();
  return { viz, doc, allNodes, allLinks };
}

function assertLabelLayering(doc, message) {
  const order = doc.allElements();
  const last = selector => Math.max(...doc.documentElement.querySelectorAll(selector).map(e => order.indexOf(e)));
  const first = selector => Math.min(...doc.documentElement.querySelectorAll(selector).map(e => order.indexOf(e)));
  const nodeGraphics = ['g.node-group', 'circle.node-circle', 'circle.node-marker', 'line.link'];
  const speciesLabels = ['text.node-label-common', 'text.node-label-scientific'];
  const ancestorLabels = ['text.node-date-label', 'text.root-label'];

  const lastGraphic = Math.max(...nodeGraphics.map(last));
  const firstLabel = Math.min(...[...speciesLabels, ...ancestorLabels].map(first));
  assert.ok(lastGraphic < firstLabel, `${message}: every label is painted after node graphics`);
  assert.ok(Math.max(...ancestorLabels.map(last)) < Math.min(...speciesLabels.map(first)),
    `${message}: species labels are painted after ancestor labels`);
}

test('Node labels render above node graphics, with species labels above ancestor labels', () => {
  const { viz, doc, allNodes, allLinks } = createDomVisualization();
  try {
    assertLabelLayering(doc, 'initial render');

    // Reveal s2: its node group and link enter during the join and must stay under the labels.
    viz.updateVisibility(new Set(['root', 'anc', 's1', 's2']), allNodes, allLinks, []);
    viz.simulation.stop();
    assert.equal(doc.documentElement.querySelectorAll('g.node-group').length, 4);
    assertLabelLayering(doc, 'after revealing a node');

    // Collapse, then show s2 again only through an abbreviated link from root.
    viz.updateVisibility(new Set(['root', 'anc']), allNodes, allLinks, []);
    viz.updateVisibility(new Set(['root', 'anc', 's2']), allNodes, allLinks.filter(l => l.targetId !== 's2'),
      [{ sourceId: 'root', targetId: 's2', type: 'abbreviated' }]);
    viz.simulation.stop();
    assert.equal(doc.documentElement.querySelectorAll('line.abbreviated-link').length, 1);
    assertLabelLayering(doc, 'after collapse and abbreviated reveal');
  } finally {
    viz.simulation.stop();
  }
});

test('Updating visibility while a node is hovered does not duplicate its node or labels', () => {
  const { viz, doc, allNodes, allLinks } = createDomVisualization();
  try {
    const s1Group = viz.nodeLayer.selectAll('g.node-group').filter(d => d.id === 's1');
    viz.currentHoveredNodeId = 's1';
    viz._moveNodeTextToForeground('s1', s1Group);

    viz.updateVisibility(new Set(['root', 'anc', 's1', 's2']), allNodes, allLinks, []);
    viz.simulation.stop();

    const count = selector => doc.documentElement.querySelectorAll(selector).length;
    assert.equal(count('g.node-group'), 4);
    assert.equal(count('text.node-label-common[data-node-id="s1"]'), 1);
    assert.equal(s1Group.node().parentNode, viz.foregroundLayer.node(), 'hovered node re-promoted');

    // Hiding the hovered node clears the hover state.
    viz.updateVisibility(new Set(['root', 'anc']), allNodes, allLinks, []);
    viz.simulation.stop();
    assert.equal(viz.currentHoveredNodeId, null);
    assert.equal(count('g.node-group'), 2);
  } finally {
    viz.simulation.stop();
  }
});

test('repeated hover on the promoted node does not reparent it again', () => {
  const { viz } = createDomVisualization();
  try {
    const group = viz.nodeLayer.selectAll('g.node-group').filter(d => d.id === 's1');
    viz._moveNodeTextToForeground('s1', group);
    let restores = 0;
    const restore = viz._restoreHoveredNodeFromForeground.bind(viz);
    viz._restoreHoveredNodeFromForeground = () => { restores++; restore(); };
    viz._moveNodeTextToForeground('s1', group);
    assert.equal(restores, 0);
    assert.equal(group.node().parentNode, viz.foregroundLayer.node());
    viz._raiseHoverLayers();
    const parent = viz.foregroundLayer.node().parentNode;
    let insertions = 0;
    const insertBefore = parent.insertBefore.bind(parent);
    parent.insertBefore = (...args) => { insertions++; return insertBefore(...args); };
    viz._raiseHoverLayers();
    assert.equal(insertions, 0);
  } finally {
    viz.simulation.stop();
  }
});

test('hover highlighting and persistent selection are independent', () => {
  const { viz } = createDomVisualization();
  try {
    const circle = viz.nodeCircles.filter(d => d.id === 's1');
    viz.setSelectedNode('s1');
    assert.equal(viz.getSelectedNodeId(), 's1');
    const enter = circle.node().__on.find(item => item.type === 'mouseenter');
    enter.value.call(circle.node(), {
      target: circle.node(),
      currentTarget: circle.node(),
    }, circle.node().__data__);
    assert.equal(viz.highlightedNodeId, 's1');
    assert.equal(viz.getSelectedNodeId(), 's1');
    const leave = circle.node().__on.find(item => item.type === 'mouseleave');
    leave.value.call(circle.node(), {
      target: circle.node(),
    }, circle.node().__data__);
    assert.equal(viz.highlightedNodeId, null);
    assert.equal(viz.getSelectedNodeId(), 's1');
    assert.equal(circle.node().parentNode.getAttribute('data-selected'), 'true');
    assert.equal(circle.node().parentNode.getAttribute('data-highlighted'), 'false');
  } finally {
    viz.simulation.stop();
  }
});

test('selecting another node transfers persistent selection', () => {
  const { viz } = createDomVisualization();
  try {
    viz.setSelectedNode('anc');
    viz.setSelectedNode('s1');
    const selected = viz.nodeLayer.selectAll('g.node-group')
      .filter(d => d.id === 's1')
      .node();
    const previous = viz.nodeLayer.selectAll('g.node-group')
      .filter(d => d.id === 'anc')
      .node();
    assert.equal(viz.getSelectedNodeId(), 's1');
    assert.equal(selected.getAttribute('data-selected'), 'true');
    assert.equal(previous.getAttribute('data-selected'), 'false');
  } finally {
    viz.simulation.stop();
  }
});

test('node double-click reuses callback and stops SVG propagation', () => {
  const { viz } = createDomVisualization();
  try {
    let calls = 0;
    let stopped = false;
    viz.setNodeDoubleClickHandler(() => { calls++; });
    const circle = viz.nodeCircles.filter(d => d.id === 's1').node();
    const listener = circle.__on.find(item => item.type === 'dblclick');
    listener.value.call(circle, {
      preventDefault() {},
      stopPropagation() { stopped = true; },
    }, circle.__data__);
    assert.equal(calls, 1);
    assert.equal(stopped, true);
  } finally {
    viz.simulation.stop();
  }
});

test('ordinary node click sets persistent selection before the application callback', () => {
  const { viz } = createDomVisualization();
  try {
    let selectedDuringCallback = null;
    viz.setNodeClickHandler(() => {
      selectedDuringCallback = viz.getSelectedNodeId();
    });
    const circle = viz.nodeCircles.filter(d => d.id === 's1').node();
    const listener = circle.__on.find(item => item.type === 'click');
    listener.value.call(circle, {
      altKey: false,
    }, circle.__data__);
    assert.equal(selectedDuringCallback, 's1');
    assert.equal(viz.getSelectedNodeId(), 's1');
  } finally {
    viz.simulation.stop();
  }
});

test('SVG background retains its zoom double-click handler', () => {
  const doc = createFakeSvgDocument();
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.g = d3.select(doc.documentElement).append('g');
  viz.svg = d3.select(doc.documentElement);
  viz._addZoomBehavior();
  try {
    const zoomHandler = viz.svg.node().__on.find(item =>
      item.type === 'dblclick' && item.name === 'zoom'
    );
    assert.ok(zoomHandler, 'D3 zoom double-click remains attached to SVG');
  } finally {}
});

test('Node labels have a 2px white outline behind the fill and a 6px white shadow', () => {
  const { viz, doc, allNodes, allLinks } = createDomVisualization();
  try {
    viz.updateVisibility(new Set(['root', 'anc', 's1', 's2']), allNodes, allLinks, []);
    viz.simulation.stop();
    const labels = doc.documentElement.querySelectorAll('text');
    const classes = new Set(labels.map(l => l.getAttribute('class')));
    for (const cls of ['node-label-common', 'node-label-scientific', 'node-date-label', 'root-label']) {
      assert.ok(classes.has(cls), `${cls} rendered`);
    }
    for (const label of labels) {
      const cls = label.getAttribute('class');
      assert.equal(label.getAttribute('stroke'), '#ffffff', `${cls} outline color`);
      assert.equal(label.getAttribute('stroke-width'), '2px', `${cls} outline width`);
      assert.equal(label.getAttribute('paint-order'), 'stroke fill', `${cls} outline behind fill`);
      assert.equal(label.style.getPropertyValue('filter'), 'drop-shadow(0 0 6px #ffffff)', `${cls} shadow`);
    }
    // Content, fonts, and positioning are unchanged.
    const common = doc.documentElement.querySelector('text.node-label-common[data-node-id="s1"]');
    assert.equal(common.textContent, 'Wolf');
    assert.equal(common.getAttribute('font-family'), 'Jost, sans-serif');
    assert.equal(common.getAttribute('font-size'), '11px');
    assert.equal(common.getAttribute('dy'), '-0.4em');
  } finally {
    viz.simulation.stop();
  }
});

test('taxonomy rank labels are uppercase without changing names, source ranks, or phylogeny labels', () => {
  const { viz, doc } = createDomVisualization();
  const taxonomyNode = {
    id: 'taxonomy-root',
    type: 'internal',
    taxonomyKind: 'classification-placement',
    rank: 'megaclass',
    scientificName: 'Tetrapoda',
    commonName: null,
    x: 0,
    y: 0,
  };
  const phylogenyNode = {
    id: 'phylogeny-leaf',
    type: 'terminal',
    taxonId: 'taxon',
    rank: 'species',
    commonName: 'Human',
    scientificName: 'Homo sapiens',
  };
  const taxonomyTerminal = {
    id: 'taxonomy-leaf',
    type: 'terminal',
    taxonomyKind: 'classification-placement',
    rank: 'species',
    scientificName: 'Panthera leo',
    commonName: null,
  };
  const unknownRankNode = {
    id: 'unknown-rank',
    type: 'internal',
    taxonomyKind: 'classification-placement',
    rank: 'unranked',
    scientificName: 'Unknown clade',
    commonName: null,
  };
  const missingRankNode = {
    id: 'missing-rank',
    type: 'internal',
    taxonomyKind: 'classification-placement',
    rank: null,
    scientificName: 'Unranked name',
    commonName: null,
  };
  viz.nodes = [taxonomyNode, taxonomyTerminal, unknownRankNode, missingRankNode, phylogenyNode];
  viz._renderLabels();

  const labels = doc.documentElement.querySelectorAll('text');
  const taxonomyRank = Array.from(labels).find(
    node => node.__data__?.id === 'taxonomy-root' &&
      node.textContent === 'MEGACLASS'
  );
  const taxonomyName = Array.from(labels).find(
    node => node.__data__?.id === 'taxonomy-root' &&
      node.textContent === 'Tetrapoda'
  );
  const phylogenyTop = Array.from(labels).find(
    node => node.__data__?.id === 'phylogeny-leaf' &&
      node.textContent === 'Human'
  );
  assert.equal(taxonomyRank.getAttribute('fill'), '#777777');
  assert.equal(taxonomyName.getAttribute('fill'), '#000000');
  assert.equal(phylogenyTop.getAttribute('fill'), '#000000');
  const label = (id, cls) => doc.documentElement.querySelector(
    `text.${cls}[data-node-id="${id}"]`
  );
  assert.equal(label('taxonomy-leaf', 'node-label-common').textContent, 'SPECIES');
  assert.equal(label('taxonomy-leaf', 'node-label-scientific').textContent, 'Panthera leo');
  assert.equal(label('unknown-rank', 'node-label-common').textContent, 'UNRANKED');
  assert.equal(label('unknown-rank', 'node-label-scientific').textContent, 'Unknown clade');
  assert.equal(label('missing-rank', 'node-label-common'), null);
  assert.equal(label('missing-rank', 'node-label-scientific').textContent, 'Unranked name');
  assert.equal(label('phylogeny-leaf', 'node-label-scientific').textContent, 'Homo sapiens');
  assert.equal(taxonomyNode.rank, 'megaclass');
  assert.equal(taxonomyTerminal.rank, 'species');
  assert.equal(unknownRankNode.rank, 'unranked');
  assert.equal(missingRankNode.rank, null);
  assert.equal(phylogenyNode.rank, 'species');
  viz.simulation.stop();
});

test('taxonomy nodes with missing optional labels use safe text measurement', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  for (const rank of ['kingdom', 'Phylum', 'class', 'order', 'family', 'genus', 'species', 'unrecognized rank']) {
    assert.equal(viz._getTopLabel({
      taxonomyKind: 'classification-placement',
      rank,
    }), rank.toUpperCase());
  }
  assert.equal(viz._getTopLabel({
    commonName: null,
    taxonomyKind: 'classification-placement',
    rank: 'order',
  }), 'ORDER');
  assert.equal(viz._getTopLabel({
    commonName: 'Common name',
    taxonomyKind: 'classification-placement',
    rank: 'species',
  }), 'Common name');
  assert.equal(viz._getTopLabel({
    commonName: null,
    taxonomyKind: 'classification-placement',
    rank: null,
  }), '');
  assert.equal(viz._estimateTextDimensions(null, 11).width, 8);
  assert.equal(viz._estimateTextDimensions(undefined, 11).width, 8);
});

test('taxonomy Y-offset updates rank-backed backgrounds when commonName is null', () => {
  const { viz } = createDomVisualization();
  try {
    viz.simulation.stop();
    const taxonomyNode = viz.nodes.find(node => node.id === 's1');
    taxonomyNode.taxonomyKind = 'classification-placement';
    taxonomyNode.rank = 'class';
    taxonomyNode.scientificName = 'Mammalia';
    taxonomyNode.commonName = null;
    viz._renderLabels();
    assert.doesNotThrow(() => viz.setTextBackgroundYOffset(7));
    const rankLabel = viz.commonNameBackgrounds.nodes()[0];
    assert.equal(rankLabel.__data__.rank, 'class');
  } finally {
    viz.simulation.stop();
  }
});

test('temporal mode calculates exact rigid targets without legacy bounds or spring fallback', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.nodes = [
    { id: 'root', age_ma: 100 },
    { id: 'parent', age_ma: 40 },
    { id: 'child', age_ma: 10 },
  ];
  viz.temporalDistanceMode = true;
  viz.temporalDistanceInterpretation = 'stored_age_ma';
  viz.temporalPixelsPerUnit = 2;
  viz.temporalDistanceMin = 5;
  viz.temporalDistanceMax = 100;
  viz.temporalZeroPolicy = 'useMinimumNumericalConstraint';
  viz.temporalReconciliationData = null;
  viz.nodeMetricsData = null;
  viz.divergenceData = null;
  const links = [
    { sourceId: 'root', targetId: 'parent', source: 'root', target: 'parent' },
    { sourceId: 'parent', targetId: 'child', source: 'parent', target: 'child' },
  ];
  viz._applyTemporalLinkTargets(links);
  assert.equal(links[0].temporalResolution.result.value, 60);
  assert.equal(links[0].temporalTargetDistance, 120);
  assert.equal(links[1].temporalTargetDistance, 60);
  assert.equal(viz.linkDistance, undefined, 'rigid temporal targets do not read an ordinary link distance');
  assert.equal(viz._getLinkStrengthAccessor(0.5)(links[0]), 0);

  links[1].temporalTargetDistance = null;
  links[1].temporalUnresolved = true;
  assert.equal(viz._getLinkStrengthAccessor(0.5)(links[1]), 0);
  assert.equal(viz.linkDistance, undefined);
});

test('temporal rigid target scaling is proportional and genuine zero remains zero', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.nodes = [
    { id: 'parent', age_ma: 12.3456789 },
    { id: 'child', age_ma: 2.2222222 },
    { id: 'same-age', age_ma: 12.3456789 },
  ];
  viz.temporalDistanceMode = true;
  viz.temporalDistanceInterpretation = 'stored_age_ma';
  viz.temporalPixelsPerUnit = 3;
  viz.temporalDistanceMin = 999;
  viz.temporalDistanceMax = 1000;
  viz.temporalZeroPolicy = 'useMinimumNumericalConstraint';
  viz.temporalReconciliationData = null;
  viz.nodeMetricsData = null;
  viz.divergenceData = null;
  const links = [
    { sourceId: 'parent', targetId: 'child', source: 'parent', target: 'child' },
    { sourceId: 'parent', targetId: 'same-age', source: 'parent', target: 'same-age' },
  ];

  viz._applyTemporalLinkTargets(links);
  const resolvedDifference = 12.3456789 - 2.2222222;
  assert.equal(links[0].temporalResolution.result.value, resolvedDifference);
  assert.equal(links[0].temporalTargetDistance, resolvedDifference * 3);
  assert.equal(links[1].temporalTargetDistance, 0);

  viz.temporalPixelsPerUnit = 6;
  viz._applyTemporalLinkTargets(links);
  assert.equal(links[0].temporalTargetDistance, resolvedDifference * 6);
  assert.equal(links[1].temporalTargetDistance, 0);
});

test('missing temporal values remain unresolved without an ordinary link fallback', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.nodes = [{ id: 'parent' }, { id: 'child' }];
  viz.temporalDistanceMode = true;
  viz.temporalDistanceInterpretation = 'stored_age_ma';
  viz.temporalPixelsPerUnit = 1;
  viz.temporalReconciliationData = null;
  viz.nodeMetricsData = null;
  viz.divergenceData = null;
  const link = { sourceId: 'parent', targetId: 'child', source: 'parent', target: 'child' };

  viz._applyTemporalLinkTargets([link]);

  assert.equal(link.temporalTargetDistance, null);
  assert.equal(link.temporalUnresolved, true);
  assert.equal(viz._getLinkStrengthAccessor(0.5)(link), 0);
  assert.equal(viz.linkDistance, undefined);
});

test('time-locked X marks unresolved nodes as missing without fabricating coordinates', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.nodes = [
    { id: 'resolved', age_ma: 40 },
    { id: 'missing' },
  ];
  viz.temporalXMode = true;
  viz.temporalDistanceInterpretation = 'stored_age_ma';
  viz.temporalPixelsPerUnit = 1;
  viz.temporalXReferenceTime = 0;
  viz.temporalXAxisOrigin = 500;
  viz.temporalReconciliationData = null;
  viz.nodeMetricsData = null;
  viz.divergenceData = null;
  viz.sourceNodeMap = null;

  viz._applyTemporalXTargets(viz.nodes);

  assert.equal(viz.nodes[0].temporalTargetX, 460);
  assert.equal(viz.nodes[0].temporalXUnresolved, false);
  assert.equal(viz.nodes[0].temporalXMissing, false);
  assert.equal(viz.nodes[1].temporalTargetX, null);
  assert.equal(viz.nodes[1].temporalXUnresolved, true);
  assert.equal(viz.nodes[1].temporalXMissing, true);
});

test('time-locked X uses exact temporal coordinates, chronological sign, and proportional scale', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.nodes = [
    { id: 'older', age_ma: 40.125, x: 0, y: 0 },
    { id: 'newer', age_ma: 10.5, x: 0, y: 0 },
    { id: 'zero', age_ma: 0, x: 0, y: 0 },
    { id: 'missing', x: 0, y: 0 },
  ];
  viz.temporalXMode = true;
  viz.temporalDistanceInterpretation = 'stored_age_ma';
  viz.temporalPixelsPerUnit = 2;
  viz.temporalXReferenceTime = 0;
  viz.temporalXAxisOrigin = 500;
  viz.temporalReconciliationData = null;
  viz.nodeMetricsData = null;
  viz.divergenceData = null;

  viz._applyTemporalXTargets(viz.nodes);

  assert.equal(viz.nodes[0].temporalTargetX, 419.75);
  assert.equal(viz.nodes[1].temporalTargetX, 479);
  assert.equal(viz.nodes[2].temporalTargetX, 500);
  assert.ok(viz.nodes[0].temporalTargetX < viz.nodes[1].temporalTargetX);
  assert.equal(viz.nodes[3].temporalTargetX, null);
  assert.equal(viz.nodes[3].temporalXUnresolved, true);

  viz.temporalPixelsPerUnit = 4;
  viz._applyTemporalXTargets(viz.nodes);
  assert.equal(viz.nodes[0].temporalTargetX, 339.5);
  assert.equal(viz.nodes[1].temporalTargetX, 458);
  assert.equal(viz.nodes[2].temporalTargetX, 500);
});

test('time-locked X is independent of rigid edge mode and retains the link force', () => {
  const { viz, allNodes, allLinks } = createDomVisualization();
  try {
    viz.updateVisibility(new Set(['root', 'anc', 's1']), allNodes, allLinks, []);
    viz.temporalXMode = false;
    viz.temporalDistanceMode = false;
    viz.temporalDistanceInterpretation = 'stored_age_ma';
    viz.temporalPixelsPerUnit = 1;
    const link = viz.simulation.force('link');
    assert.ok(link);

    viz.setTemporalXMode(true);

    assert.equal(viz.simulation.force('link'), link, 'X locking does not remove ordinary link springs');
    assert.equal(viz.temporalDistanceMode, false);
    assert.ok(viz.getTimeLockedXDiagnostics().constrainedNodeCount >= 1);
  } finally {
    viz.simulation.stop();
  }
});

test('enabling time-locked X mutually excludes rigid temporal edges', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    viz.setRootLocked(false);
    viz.temporalDistanceInterpretation = 'stored_age_ma';
    viz.temporalPixelsPerUnit = 1;
    viz.temporalXAxisOrigin = 500;
    viz.setTemporalDistanceMode(true);
    viz.setTemporalXMode(true);

    const x = viz.getTimeLockedXDiagnostics();
    const edge = viz.getTemporalConstraintDiagnostics();

    assert.equal(x.unsatisfiedNodeCount, 0);
    assert.equal(viz.temporalDistanceMode, false);
    assert.equal(viz.temporalXMode, true);
    assert.equal(edge.unsatisfiedConstraintCount, 0);
    assert.equal(edge.satisfiedConstraintCount, 0);
  } finally {
    viz.simulation.stop();
  }
});

test('time-locked X owns horizontal root pinning and restores it when disabled', () => {
  const { viz, allNodes, allLinks } = createLifecycleFixture();
  try {
    viz.updateVisibility(new Set(['root', 'n1']), allNodes, allLinks, []);
    viz.temporalDistanceInterpretation = 'stored_age_ma';
    viz.temporalPixelsPerUnit = 1;
    const root = viz.nodes.find(node => node.id === 'root');
    const originalPin = root.fx;
    assert.ok(Number.isFinite(originalPin));

    viz.setTemporalXMode(true);
    assert.equal(root.fx, null);
    assert.equal(root.x, root.temporalTargetX);
    assert.ok(Number.isFinite(root.fy), 'vertical root anchoring remains active');
    assert.equal(viz.getTimeLockedXDiagnostics().incompatibleNodeCount ?? 0, 0);

    viz.setTemporalXMode(false);
    assert.ok(Number.isFinite(root.fx));
    assert.ok(Number.isFinite(root.fy));
    assert.equal(root.fx, root.x);

    viz.setTemporalXMode(true);
    assert.equal(root.fx, null);
    assert.equal(root.x, root.temporalTargetX);
    viz.setTemporalDistanceMode(true);
    assert.equal(viz.temporalXMode, false);
    assert.ok(Number.isFinite(root.fx), 'rigid temporal mode restores the ordinary horizontal root pin');
    assert.equal(root.fx, root.x);
    viz.setTemporalXMode(true);
    assert.equal(viz.temporalDistanceMode, false);
    assert.equal(root.fx, null);
    viz.setTemporalXMode(false);
    assert.ok(Number.isFinite(root.fx));
  } finally {
    viz.simulation.stop();
  }
});

test('enabling and scaling rigid temporal mode updates SVG link lengths synchronously', () => {
  const { viz, allNodes, allLinks } = createDomVisualization();
  try {
    viz.updateVisibility(new Set(['root', 'anc', 's1']), allNodes, allLinks, []);
    viz.temporalDistanceInterpretation = 'stored_age_ma';
    viz.temporalPixelsPerUnit = 1;

    viz.setTemporalDistanceMode(true);

    const diagnostics = viz.getGeometricConstraintDiagnostics();
    const constrained = diagnostics.rigidDistance.edges.filter(edge => edge.status === 'satisfied');
    assert.ok(constrained.length > 0);
    for (const edge of constrained) {
      const line = [...viz.linkElements.nodes()].find(link =>
        link.__data__.sourceId === edge.sourceId
        && link.__data__.targetId === edge.targetId
      );
      assert.ok(line);
      const x1 = Number(line.getAttribute('x1'));
      const y1 = Number(line.getAttribute('y1'));
      const x2 = Number(line.getAttribute('x2'));
      const y2 = Number(line.getAttribute('y2'));
      const actual = Math.hypot(x2 - x1, y2 - y1);
      assert.ok(Math.abs(actual - edge.targetLength) <= 0.01);
    }

    const first = viz.getGeometricConstraintDiagnostics().rigidDistance.edges
      .find(edge => edge.status === 'satisfied');
    if (first) {
      viz.setTemporalDistanceMode(true, {
        interpretation: 'stored_age_ma',
        pixelsPerUnit: 2,
        missingPolicy: 'preserveTopology',
      });
      const scaled = viz.getGeometricConstraintDiagnostics().rigidDistance.edges
        .find(edge => edge.id === first.id);
      assert.ok(scaled);
      assert.equal(scaled.targetLength, first.targetLength * 2);
      assert.ok(scaled.pixelsPerTemporalUnit === 2);
      assert.ok(scaled.absoluteError <= 0.01);
    }
  } finally {
    viz.simulation.stop();
  }
});

test('rigid temporal mode removes the D3 link force and ordinary mode restores it', () => {
  const { viz, allNodes, allLinks } = createDomVisualization();
  try {
    viz.updateVisibility(new Set(['root', 'anc']), allNodes, allLinks, []);
    assert.ok(viz.simulation.force('link'));

    viz.setTemporalDistanceMode(true, { interpretation: 'stored_age_ma' });
    assert.equal(viz.simulation.force('link'), undefined);

    viz.setTemporalDistanceMode(false);
    assert.ok(viz.simulation.force('link'));
  } finally {
    viz.simulation.stop();
  }
});

test('ordinary visual mode preserves the scalar link distance and spring strength', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.temporalDistanceMode = false;
  viz.linkDistance = 30;
  viz.currentRootLinkStrength = 0;
  viz.currentAgeLinkStrength = 0;
  assert.equal(viz._getLinkDistanceAccessor(), 30);
  const strength = viz._getLinkStrengthAccessor(0.5);
  assert.equal(typeof strength === 'function' ? strength({}) : strength, 0.5);
});

test('switching temporal mode does not mutate link topology or expansion IDs', () => {
  const viz = Object.create(ForceDirectedVisualization.prototype);
  viz.nodes = [{ id: 'root', age_ma: 100 }, { id: 'child', age_ma: 20 }];
  viz.temporalDistanceMode = false;
  viz.temporalDistanceInterpretation = 'stored_age_ma';
  viz.temporalPixelsPerUnit = 1;
  viz.temporalDistanceMin = 1;
  viz.temporalDistanceMax = 500;
  viz.temporalZeroPolicy = 'useMinimumNumericalConstraint';
  viz.temporalReconciliationData = null;
  viz.nodeMetricsData = null;
  viz.divergenceData = null;
  const links = [{ sourceId: 'root', targetId: 'child', source: 'root', target: 'child' }];
  viz.links = links;
  viz.setTemporalDistanceMode(true);
  viz._applyTemporalLinkTargets(links);
  assert.deepEqual([links[0].sourceId, links[0].targetId], ['root', 'child']);
  viz.temporalDistanceMode = false;
  viz._applyTemporalLinkTargets(links);
  assert.equal(links[0].temporalTargetDistance, undefined);
});

/**
 * Force-Directed Graph Visualization
 *
 * Renders an immutable PhyloGraph using D3.js force simulation.
 * All visualization state (node positions, velocities, etc.) is kept separate
 * from the scientific graph data.
 */

import {
  getTaxonomyLabel,
  getNodeTaxonomyLabel,
  buildReducedGraphProjection,
  projectVisibleReducedGraph,
  getNodeTemporalLabel,
  getAttachedLabelPosition,
  resolveNodeTaxonomicTreatment,
} from './displayProjection.js';
import { initializeNewNodes } from '../physics/nodeSpawn.js';
import {
  resolveNodeLinkTemporalDistance,
  resolveNodeTemporalPosition,
  TEMPORAL_DISTANCE_BINDING,
} from '../scientific/ResolvedScientificInputs.js';
import { GeometricConstraintSolver } from '../physics/geometricConstraintSolver.js';
import {
  representativeCircleGeometry,
  supportsDescendantRepresentatives,
} from '../navigation/DescendantRepresentativeSelector.js';
import { ManualLayoutState } from '../layout/ManualLayoutState.js';

// Get d3 from global scope (loaded from CDN in browser)
let d3;

const LABEL_HALO_COLOR = '#ffffff';
const LABEL_OUTLINE_WIDTH_PX = 2;
const LABEL_SHADOW_BLUR_PX = 6;

const DEFAULT_VELOCITY_DECAY = 0.4;
const DEFAULT_ALPHA_DECAY = 0.02;

class ForceDirectedVisualization {
  /**
   * Initialize the force-directed visualization.
   *
   * @param {string} containerId - ID of the HTML container element
   * @param {Array} nodes - Visualization node objects
   * @param {Array} links - Visualization link objects
   * @param {Object} options - Configuration options
   */
  constructor(containerId, nodes, links, options = {}) {
    // Initialize d3 reference if not already done
    if (!d3) {
      if (typeof window !== 'undefined' && window.d3) {
        d3 = window.d3;
      } else {
        throw new Error(
          'D3 is not available. In browser, ensure d3 is loaded from CDN before this script. ' +
          'In Node.js/tests, d3 must be imported separately.'
        );
      }
    }

    this.containerId = containerId;
    this.container = document.getElementById(containerId);
    this.nodes = nodes;
    this.links = links;

    // Default options
    this.options = {
      width: this.container?.clientWidth || 1000,
      height: this.container?.clientHeight || 800,
      chargeStrength: -300,
      linkStrength: 0.5,
      rootNodeId: null,
      assetMetadata: {},  // Asset source metadata
      onNodeClick: null,  // Optional callback for node click events
      onDragStart: null,  // Optional callback when node drag starts
      onDragEnd: null,    // Optional callback when node drag ends
      ...options
    };
    this.descendantRepresentativeRenderingEnabled = true;
    this._alignmentAnchorIds = new Set();
    this._alignmentAnchorTicksRemaining = 0;
    this._alignmentTargetPositions = new Map();

    // D3 simulation state
    this.simulation = null;
    this.svg = null;
    this.g = null;
    this.linkElements = null;
    this.nodeElements = null;
    this.nodeCircles = null;
    this.labelElements = null;
    this.scientificLabelElements = null;
    this.commonNameBackgrounds = null;  // D3 selection for common name background rects
    this.scientificNameBackgrounds = null;  // D3 selection for scientific name background rects
    this.dateBackgrounds = null;  // D3 selection for date label background rects
    this.ancestralLabelBackgrounds = null;  // D3 selection for ancestral label background rects
    this.rootLabelBackground = null;  // D3 selection for root label background rect
    this.zoom = null;

    // Current force parameters
    this.currentChargeStrength = this.options.chargeStrength;
    this.currentLeafChargeStrength = this.options.chargeStrength;  // Same as charge by default
    this.currentLinkStrength = this.options.linkStrength;
    this.currentRootLinkStrength = 0;  // Root-proximity modifier (UI 0-1000, internal 0-10 via /100 in _computePerLinkStrength)
    this.currentAgeLinkStrength = 0;   // Age-based modifier (UI 0-100, produces per-Ma coefficient via /1000 in _computePerLinkStrength)
    this.linkDistance = 30;
    this.chargeDistanceMin = 0;
    this.chargeDistanceMax = Infinity;
    this.chargeTheta = 0.9;
    this.collisionRadiusInternal = 6;
    this.collisionRadiusLeaf = 8;
    this.collisionStrength = 1;
    this.spawnDisplacementMin = 4;
    this.spawnDisplacementMax = 14;
    this.temporalDistanceMode = false;
    this.temporalDistanceInterpretation = 'adjusted';
    this.temporalPixelsPerUnit = 1;
    this.temporalDistanceMin = 1;
    this.temporalDistanceMax = 500;
    this.temporalZeroPolicy = 'useMinimumNumericalConstraint';
    this.temporalMissingPolicy = 'preserveTopology';
    this.temporalXMode = false;
    this.temporalXReferenceTime = Number.isFinite(this.options.temporalXReferenceTime)
      ? this.options.temporalXReferenceTime
      : 0;
    this.temporalXAxisOrigin = Number.isFinite(this.options.temporalXOrigin)
      ? this.options.temporalXOrigin
      : this.options.width / 2;
    this.temporalReconciliationData = this.options.temporalReconciliationData || null;
    this.nodeMetricsData = this.options.nodeMetricsData || null;
    this.sourceNodeMap = this.options.sourceNodeMap || null;
    this.geometricConstraintSolver = new GeometricConstraintSolver();
    this.layoutSeed = Number.isFinite(this.options.layoutSeed)
      ? this.options.layoutSeed
      : 2026;
    let seed = this.layoutSeed >>> 0;
    const seededRandom = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    this.positionRandom = typeof this.options.random === 'function'
      ? this.options.random
      : seededRandom;
    this.layoutViewType = this.options.viewType || null;
    this.layoutDatasetId = this.options.datasetId || null;
    this.manualLayoutState = new ManualLayoutState(
      this.options.manualLayoutRecords || '{}'
    );
    this.layoutSeed = Number.isFinite(this.options.layoutSeed)
      ? this.options.layoutSeed
      : 2026;
    this.layoutNoise = Number.isFinite(this.options.layoutNoise)
      ? Math.max(0, Math.min(100, this.options.layoutNoise))
      : 50;

    // Node depth cache for root link strength calculations
    this.nodeDepths = {};   // Map of nodeId to depth from root
    this.maxDepth = 0;      // Maximum depth (for normalization)

    // Root positioning
    this.lockRootPosition = true;

    // Directional wind force
    this.windDirection = 0; // Degrees: 0 = right
    this.windStrength = 0;  // UI range 0-2000
    this.windForce = null;

    // Simulation damping: friction on node velocity, and how fast the simulation cools
    this.velocityDecay = DEFAULT_VELOCITY_DECAY;
    this.alphaDecay = DEFAULT_ALPHA_DECAY;

    // Appearance parameters
    this.backgroundWhiteLevel = 0;  // 0-100 blend from light blue to white
    this.edgeThickness = 1.5;
    this.nodeCircleScale = 1.0;
    this.fontSizeBase = 11;

    // Silhouette offsets (in pixels, relative to node center)
    this.silhouetteXOffset = 0;
    this.silhouetteYOffset = 0;
    this.silhouetteSizePercent = 100;  // Size as percentage of default (100 = 5x node radius)
    this.silhouetteOpacity = 1.0;  // Opacity (0-1)
    this.silhouetteGrayscale = 50;  // Grayscale (0=black, 50=gray, 100=white)
    this.descendantRepresentativeCount = 3;
    this.representativeLabelFontSize = 7;
    this.showRepresentativeLabels = true;
    this.descendantRepresentativeImageSizePercent = 80;
    this.descendantRepresentativeCircleRadius = 24;

    // Hover highlight settings
    this.hoverHighlightSize = 15;
    this.taxonomySpeciesHoverHighlightSize = 15;
    this.taxonomyAncestorHoverHighlightSize = 15;
    this.hoverHighlightXOffset = 0;
    this.hoverHighlightYOffset = 0;
    this.hoverHighlightOpacity = 0.7;
    this.hoverHighlightCircle = null;  // D3 selection for hover highlight element
    this.hoverHighlightLayer = null;   // D3 selection for hover highlight group
    this.highlightedNodeId = null;
    this.currentHoveredNodeId = null;
    this.highlightedNodeId = null;
    this.selectedNodeId = null;
    this._hoveredNodeGroup = null;

    // Text background settings
    this.textBackgroundYOffset = 0;  // Y offset for text backgrounds in pixels

    // Silhouette shadow settings
    this.silhouetteShadowEnabled = true;
    this.silhouetteShadowXOffset = 2;
    this.silhouetteShadowYOffset = 2;
    this.silhouetteShadowOpacity = 0.3;

    // Grid parameters
    this.showGrid = true;
    this.gridSpacing = 50;  // Distance between minor grid lines in pixels
    this.gridMinorLineWidth = 0.5;  // Width of ordinary grid lines
    this.gridMediumLineWidth = 1.0;  // Width of every fifth line
    this.gridMajorLineWidth = 1.5;  // Width of every tenth line
    this.gridOpacity = 0.3;  // Opacity of grid (0-1)
    this.gridElement = null;  // SVG group containing grid lines

    // Node date display
    this.showNodeDates = false;
    this.showTaxonomyLabels = true;
    this.showReducedTree = false;
    this.nodeDateFontSize = 8;  // Font size in pixels (6-16)
    this.divergenceData = this.options.divergenceData || null;  // Can be set during construction or later
    this.nodeMetricsData = this.options.nodeMetricsData || null;
    this.temporalReconciliationData = this.options.temporalReconciliationData || null;
    this.hypothesisId = this.options.hypothesisId || null;  // The active hypothesis ID for data lookups (passed independently of display toggles)
    this.nodeDateLabels = null;

    // Ancestral labels display
    this.showAncestralLabels = false;
    this.hypothesisData = null;
    this.taxonomyCorrespondenceData = null;
    this.terminalTaxonomyData = null;
    this.taxonomicConceptData = null;
    this.nodeTaxonomicTreatmentData = null;
    this.alternativeClassificationData = null;
    this.taxonomyMappingData = null;
    this.reducedProjectionContext = null;
    this.reducedProjection = null;
    this.fullAllNodes = nodes;
    this.fullAllLinks = links;
    this.fullAbbreviatedLinks = [];
    this.lastVisibleNodeIds = new Set(nodes.map(node => node.id));
    this.positionedNodeIds = new Set(nodes.map(node => node.id));
    this.phyloGraph = null;  // Store graph for label generation and root-path navigation
    this.ancestralLabelElements = null;
    this.rootNodeId = this.options.rootNodeId;

    // Text layer for guaranteed layering
    this.textLayer = null;  // D3 selection for dedicated text layer
    this.textBackgroundsLayer = null;  // D3 selection for text background rectangles
    this.textBackgroundHeight = 1.2;   // Multiplier for text background rectangle height
    this.foregroundLayer = null;  // Foreground overlay for hovered node and labels

    // Asset metadata for diagnostics
    this.assetMetadata = this.options.assetMetadata;

    // Keep graph navigation available without eagerly computing pairwise distances.
    if (this.options.phyloGraph) {
      this._initializeGraphAndCache(this.options.phyloGraph);
    }
  }

  /**
   * Initialize the scientific graph used for taxonomy/phylogeny navigation.
   * Called during construction if phyloGraph is provided in options,
   * or when setShowAncestralLabels receives a new graph.
   *
   * @param {PhyloGraph} phyloGraph - The scientific phylogenetic graph
   * @throws {Error} If graph is invalid
   * @private
   */
  _initializeGraphAndCache(phyloGraph) {
    // Validate graph
    if (!phyloGraph) {
      console.warn('[ForceDirectedVisualization] No phyloGraph provided for graph initialization');
      this.phyloGraph = null;
      return;
    }

    if (typeof phyloGraph.getNodes !== 'function') {
      console.error('[ForceDirectedVisualization] Invalid phyloGraph: missing getNodes() method');
      this.phyloGraph = null;
      return;
    }

    this.phyloGraph = phyloGraph;
  }

  /**
   * Render the visualization.
   */
  render() {
    if (!this.container) {
      throw new Error(`Container with ID '${this.containerId}' not found`);
    }

    // Clear any existing SVG
    d3.select(`#${this.containerId}`).selectAll('svg').remove();

    // Create SVG with light blue background
    this.svg = d3.select(`#${this.containerId}`)
      .append('svg')
      .attr('width', this.options.width)
      .attr('height', this.options.height)
      .attr('style', 'border: 1px solid #ccc; background: #e8f4f8;');

    // Create defs for gradients and other SVG definitions
    this._createSVGDefs();

    // Create a single viewport group that receives the zoom/pan transform.
    // All child layers inherit this transform automatically, improving performance.
    this.g = this.svg.append('g')
      .attr('class', 'viewport');

    // Render grid as the first element in viewport
    this._renderGrid();

    // Compute node depths for root link strength modifiers
    this.nodeDepths = this._computeNodeDepths();
    this.maxDepth = Math.max(0, ...Object.values(this.nodeDepths));

    // Create force simulation
    this._createSimulation();

    // Add zoom behavior
    this._addZoomBehavior();

    this._createLayers();

    // Render graph elements into their dedicated layers
    this._renderLinks();
    this._renderNodes();

    // Render all text elements into the text layer
    this._renderLabels();
    this._renderRootLabel();
    this._renderTaxonomyLabels();
    this._renderCompressedSegmentLabels();
    this._renderDateLabels();
    this._renderAncestralLabels();

    // Start simulation
    this.simulation.on('tick', () => this._onTick());

    return this;
  }

  /**
   * Create the fixed, ordered layers of the viewport group. SVG paints later siblings on
   * top, so the order below is the z-order:
   *   grid → links → nodes → hover highlight → text (backgrounds → ancestor labels →
   *   species labels) → foreground (hovered node).
   * Every renderer appends into its own layer, so elements entering during later D3
   * joins (e.g. in updateVisibility) can never be painted above the labels.
   * @private
   */
  _createLayers() {
    this.linkLayer = this.g.append('g')
      .attr('class', 'link-layer');

    this.nodeLayer = this.g.append('g')
      .attr('class', 'node-layer');

    this.hoverHighlightLayer = this.g.append('g')
      .attr('class', 'hover-highlight-layer');

    this.hoverHighlightCircle = this.hoverHighlightLayer.append('circle')
      .attr('class', 'hover-highlight')
      .attr('r', this.hoverHighlightSize)
      .attr('fill', '#ffffff')
      .attr('stroke', '#000000')
      .attr('stroke-width', 2)
      .attr('opacity', 0)
      .attr('pointer-events', 'none');

    this.textLayer = this.g.append('g')
      .attr('class', 'text-layer');

    this.textBackgroundsLayer = this.textLayer.append('g')
      .attr('class', 'text-backgrounds');

    // Date, taxonomy, ancestral, and root labels.
    this.ancestorLabelLayer = this.textLayer.append('g')
      .attr('class', 'ancestor-labels');

    // Common and scientific names, painted above ancestor labels where they overlap.
    this.speciesLabelLayer = this.textLayer.append('g')
      .attr('class', 'species-labels');

    // Foreground overlay for the complete hovered node and its labels.
    this.foregroundLayer = this.g.append('g')
      .attr('class', 'foreground-overlay');
  }

  /**
   * Give node labels a white halo: an outline painted behind the fill plus a soft shadow.
   * @private
   */
  _applyLabelHalo(selection) {
    return selection
      .attr('stroke', LABEL_HALO_COLOR)
      .attr('stroke-width', `${LABEL_OUTLINE_WIDTH_PX}px`)
      .attr('stroke-linejoin', 'round')
      .attr('paint-order', 'stroke fill')
      .style('filter', `drop-shadow(0 0 ${LABEL_SHADOW_BLUR_PX}px ${LABEL_HALO_COLOR})`);
  }

  /**
   * Create the D3 force simulation.
   * @private
   */
  _createSimulation() {
    try {
      // Start with basic forces
      this.simulation = d3.forceSimulation(this.nodes)
        .force('charge', d3.forceManyBody()
          .strength(d => this._getNodeCharge(d))
          .distanceMin(this.chargeDistanceMin)
          .distanceMax(this.chargeDistanceMax)
          .theta(this.chargeTheta))
        .force('collision', d3.forceCollide()
          .radius(d => d.type === 'terminal'
            ? this.collisionRadiusLeaf
            : this.collisionRadiusInternal)
          .strength(this.collisionStrength))
        .alpha(1)
        .alphaDecay(this.alphaDecay)
        .velocityDecay(this.velocityDecay);

      this._configureSimulationLinkForce();

      // Apply root lock after D3 has initialized node positions.
      this._applyRootLock();

      // Register wind force if enabled.
      this._updateWindForce();
    } catch (e) {
      console.error('[ForceDirectedVisualization] Error creating simulation:', e.message);
      throw e;
    }
  }

  /**
   * Get the charge strength for a node based on its type.
   * @private
   */
  _getNodeCharge(d) {
    if (d.type === 'terminal') {
      return this.currentLeafChargeStrength;
    } else {
      return this.currentChargeStrength;
    }
  }

  _configureSimulationLinkForce() {
    if (!this.simulation) return;
    const linkForce = this.simulation.force('link');
    if (this.temporalDistanceMode) {
      if (linkForce) this.simulation.force('link', null);
      return;
    }
    if (linkForce) {
      linkForce
        .links(this.links)
        .distance(this._getLinkDistanceAccessor())
        .strength(this._getLinkStrengthAccessor(this.currentLinkStrength));
      return;
    }
    this.simulation.force('link', d3.forceLink(this.links)
      .id(d => d.id)
      .strength(this._getLinkStrengthAccessor(this.currentLinkStrength))
      .distance(this._getLinkDistanceAccessor()));
  }

  /**
   * Create SVG gradient definitions.
   * @private
   */
  _createSVGDefs() {
    const defs = this.svg.append('defs');

    // Create radial gradient for hover highlight
    // Gradient ID: hoverHighlightGradient
    // White center that gradually fades to transparent at edges
    defs.append('radialGradient')
      .attr('id', 'hoverHighlightGradient')
      .attr('cx', '50%')
      .attr('cy', '50%')
      .attr('r', '50%')
      .selectAll('stop')
      .data([
        { offset: '0%', color: '#ffffff', opacity: 1 },
        { offset: '100%', color: '#ffffff', opacity: 0 }
      ])
      .enter()
      .append('stop')
      .attr('offset', d => d.offset)
      .attr('stop-color', d => d.color)
      .attr('stop-opacity', d => d.opacity);

    // Create horizontal linear gradient for text backgrounds
    // Gradient ID: textBackgroundGradient
    // White center at 50% opacity, fading to transparent at both horizontal edges
    defs.append('linearGradient')
      .attr('id', 'textBackgroundGradient')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '100%')
      .attr('y2', '0%')  // Horizontal gradient only (x-axis)
      .selectAll('stop')
      .data([
        { offset: '0%', color: '#ffffff', opacity: 0 },
        { offset: '50%', color: '#c6c6c6', opacity: 0.0 },
        { offset: '100%', color: '#ffffff', opacity: 0 }
      ])
      .enter()
      .append('stop')
      .attr('offset', d => d.offset)
      .attr('stop-color', d => d.color)
      .attr('stop-opacity', d => d.opacity);
  }

  /**
   * Render link elements (edges).
   * @private
   */
  _renderLinks() {
    this.linkElements = this.linkLayer.selectAll('line.link')
      .data(this.links, d => `${d.sourceId}-${d.targetId}`)
      .enter()
      .append('line')
      .attr('class', 'link')
      .attr('stroke', '#999')
      .attr('stroke-opacity', 0.3)
      .attr('stroke-width', this.edgeThickness);
  }

  /**
   * Render node elements (layered: circles + silhouettes + labels).
   * @private
   */
  _renderNodes() {
    // Create groups for each node (will contain circle + silhouette + label)
    const nodeGroups = this.nodeLayer.selectAll('g.node-group')
      .data(this.nodes, d => d.id)
      .enter()
      .append('g')
      .attr('class', 'node-group')
      .attr('data-selected', d => String(d.id === this.selectedNodeId))
      .attr('data-highlighted', d => String(d.id === this.highlightedNodeId));

    // Render grey background circles
    this.nodeCircles = nodeGroups
      .append('circle')
      .attr('class', 'node-circle')
      .attr('r', d => this._getNodeCircleRadius(d))
      .attr('fill', '#ccc')
      .attr('opacity', 0.6)
      .attr('pointer-events', 'all');

    // Render colored node circles (visible nodes)
    this.nodeElements = nodeGroups
      .append('circle')
      .attr('class', 'node-marker')
      .attr('r', d => d.type === 'terminal' ? 6 : 4)
      .attr('fill', d => this._getNodeMarkerColor(d))
      .attr('opacity', 0.8)
      .attr('stroke', '#fff')
      .attr('stroke-width', 1.5)
      .attr('pointer-events', 'none');

    // Render silhouettes for terminal species (if available)
    this._renderSilhouettes(nodeGroups);
    this._renderDescendantRepresentatives(nodeGroups);

    // Add drag behavior to the entire node group
    nodeGroups.call(this._addDragBehavior.bind(this));

    // Promote the complete hovered node as one foreground unit.
    this.nodeCircles
      .on('mouseenter', (event, d) => {
        if (this.currentHoveredNodeId !== null &&
          this.currentHoveredNodeId !== d.id) {
          this._restoreHoveredNodeFromForeground();
        }

        this.highlightedNodeId = d.id;
        this.currentHoveredNodeId = d.id;
        this._updateNodeInteractionStyles();
        d3.select(event.target).attr('opacity', 0.8);

        const hoveredNodeGroup = d3.select(event.currentTarget.parentNode);
        this._moveNodeTextToForeground(d.id, hoveredNodeGroup);

        // The highlight sits above ordinary nodes but behind the promoted node.
        this._raiseHoverLayers();

        this.hoverHighlightCircle
          .interrupt();

        this.hoverHighlightCircle
          .attr('r', this._getHoverHighlightSize(d))
          .attr('cx', this._getHoverHighlightPosition(d).x)
          .attr('cy', this._getHoverHighlightPosition(d).y)
          .transition()
          .duration(100)
          .attr('opacity', this.hoverHighlightOpacity);
      })
      .on('mouseleave', (event, d) => {
        d3.select(event.target).attr('opacity', 0.6);

        if (this.currentHoveredNodeId === d.id) {
          this.highlightedNodeId = null;
          this.currentHoveredNodeId = null;
          this._updateNodeInteractionStyles();
          this.hoverHighlightCircle
            .interrupt()
            .transition()
            .duration(100)
            .attr('opacity', 0);
          this._restoreHoveredNodeFromForeground();
        }
      })
      .on('click', (event, d) => {
        // Prevent context menu on Alt-click
        if (event.altKey) {
          event.preventDefault();
        }

        // Call the optional click handler callback if set
        this.setSelectedNode(d.id);
        if (typeof this.options.onNodeClick === 'function') {
          this.options.onNodeClick(d, event);
        }
      })
      .on('dblclick', (event, d) => {
        event.preventDefault();
        event.stopPropagation();
        this.setSelectedNode(d.id);
        if (typeof this.options.onNodeDoubleClick === 'function') {
          this.options.onNodeDoubleClick(d, event);
        }
      });
  }

  /**
   * Render silhouette SVG images for terminal species.
   * Silhouettes are centered on each node and scaled proportionally.
   * Uses SVG foreignObject to embed external SVG files with proper styling.
   * @private
   */
  _renderSilhouettes(nodeGroups) {
    // Render silhouettes for any node that has them (terminal or internal with taxonId)
    let silhouetteCount = 0;
    nodeGroups.each((d, i, nodes) => {
      const group = d3.select(nodes[i]);
      group.selectAll('g.silhouette-group').remove();
      group.selectAll('g.silhouette-shadow-group').remove();
      if (d.silhouetteFilename || d.silhouetteUrl) {
        silhouetteCount++;

        // Determine the image URL to use
        // Prefer silhouetteUrl; if not available, handle silhouetteFilename
        // Support both legacy format (plain filename in assets/silhouettes/) and
        // full paths like data/tetrapods/phylopic_images/...
        let imageUrl;
        if (d.silhouetteUrl) {
          imageUrl = d.silhouetteUrl;
        } else if (d.silhouetteFilename) {
          // If filename starts with a path component (contains /), use it as-is
          // Otherwise, treat it as a legacy filename in assets/silhouettes/
          if (d.silhouetteFilename.includes('/')) {
            imageUrl = `./${d.silhouetteFilename}`;
          } else {
            imageUrl = `./assets/silhouettes/${d.silhouetteFilename}`;
          }
        }

        // Create a group for silhouette that will contain an image element
        // Base size is 5x the node circle, adjusted by silhouetteSizePercent
        const baseSize = this._getNodeCircleRadius(d) * 5;
        const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);

        // Create shadow image first (so it renders behind the main silhouette)
        if (this.silhouetteShadowEnabled) {
          const shadowGroup = group
            .append('g')
            .attr('class', 'silhouette-shadow-group')
            .attr('transform', `translate(${this.silhouetteXOffset + this.silhouetteShadowXOffset},${this.silhouetteYOffset + this.silhouetteShadowYOffset})`);

          shadowGroup
            .append('image')
            .attr('class', 'silhouette-shadow')
            .attr('x', -silhouetteSize / 2)
            .attr('y', -silhouetteSize / 2)
            .attr('width', silhouetteSize)
            .attr('height', silhouetteSize)
            .attr('preserveAspectRatio', 'xMidYMid meet')
            .attr('href', imageUrl)
            .attr('opacity', this.silhouetteShadowOpacity)
            .attr('pointer-events', 'none')
            .style('filter', 'brightness(0) saturate(100%) invert(60%)')
            .on('load', function () {
              console.log(`[Silhouette Shadow] Loaded: ${d.silhouetteFilename || d.silhouetteUrl}`);
            })
            .on('error', function () {
              console.warn(`[Silhouette Shadow] Failed to load: ${d.silhouetteFilename || d.silhouetteUrl}`);
            });
        }

        // Create an image element with SVG-specific attributes
        // Use <image> with proper scaling and SVG support
        const silhouetteGroup = group
          .append('g')
          .attr('class', 'silhouette-group')
          .attr('transform', `translate(${this.silhouetteXOffset},${this.silhouetteYOffset})`);

        silhouetteGroup
          .append('image')
          .attr('class', 'silhouette')
          .attr('x', -silhouetteSize / 2)
          .attr('y', -silhouetteSize / 2)
          .attr('width', silhouetteSize)
          .attr('height', silhouetteSize)
          .attr('preserveAspectRatio', 'xMidYMid meet')
          .attr('href', imageUrl)
          .attr('opacity', 0.85)
          .attr('pointer-events', 'none')
          .style('mix-blend-mode', 'multiply')
          .on('load', function () {
            console.log(`[Silhouette] Loaded: ${d.silhouetteFilename || d.silhouetteUrl}`);
          })
          .on('error', function () {
            // Silhouette failed to load - just log it, don't crash
            console.warn(`[Silhouette] Failed to load: ${d.silhouetteFilename || d.silhouetteUrl}`);
          });
      }
    });
    console.log(`[Silhouettes] Rendered ${silhouetteCount} silhouettes`);
  }

  _renderDescendantRepresentatives(nodeGroups) {
    if (!this.g) return;
    if (!this.descendantRepresentativeRenderingEnabled) {
      nodeGroups.each((datum, index, elements) => {
        d3.select(elements[index]).selectAll('g.descendant-representative').remove();
      });
      return;
    }
    nodeGroups.each((datum, index, elements) => {
      const group = d3.select(elements[index]);
      const eligibleRank = this.options.viewType === 'taxonomy'
        ? supportsDescendantRepresentatives(datum.rank)
        : datum.type === 'internal';
      const hasDirectArtwork = Boolean(
        datum.silhouetteUrl || datum.silhouetteFilename
      );
      const representatives = eligibleRank && !hasDirectArtwork
        ? (datum.descendantRepresentativeImages || [])
          .slice(0, this.descendantRepresentativeCount)
        : [];
      const imageSize = this._representativeImageSize(datum);
      const orbitRadius = this.descendantRepresentativeCircleRadius;
      const positions = representativeCircleGeometry(
        representatives.length,
        orbitRadius
      );
      const positioned = representatives.map((representative, positionIndex) => ({
        ...representative,
        position: positions[positionIndex],
      }));
      group.selectAll('g.descendant-representative')
        .data(positioned, item => item.placementId)
        .join(
          enter => {
            const representative = enter.append('g')
              .attr('class', 'descendant-representative')
              .attr('data-representative-placement-id', d => d.placementId)
              .attr('pointer-events', 'none');
            representative.append('image')
              .attr('class', 'descendant-representative-image')
              .attr('preserveAspectRatio', 'xMidYMid meet')
              .attr('opacity', 0.78);
            representative.append('title')
               .text(d => `Representative artwork for ${datum.scientificName || datum.label || 'this node'} — depicts ${d.scientificName || d.label || 'an illustrated descendant'}`);
            representative.append('text')
               .attr('class', 'descendant-representative-label')
               .attr('text-anchor', 'middle')
               .attr('y', imageSize * 0.72)
               .attr('font-size', this.representativeLabelFontSize)
               .attr('fill', '#fff')
               .attr('stroke', '#000')
               .attr('stroke-width', '1px')
               .attr('paint-order', 'stroke fill')
               .attr('filter', 'drop-shadow(0 1px 1px rgba(0,0,0,0.95))')
               .attr('pointer-events', 'none')
               .attr('display', this.showRepresentativeLabels ? null : 'none')
               .text('Representative');
            return representative;
          },
          update => update,
          exit => exit.remove()
        )
        .attr('transform', d =>
          `translate(${d.position.x},${d.position.y})`
        )
        .selectAll('text.descendant-representative-label')
        .attr('font-size', this.representativeLabelFontSize)
        .attr('fill', '#fff')
        .attr('stroke', '#000')
        .attr('stroke-width', '1px')
        .attr('paint-order', 'stroke fill')
        .attr('filter', 'drop-shadow(0 1px 1px rgba(0,0,0,0.95))');
      group.selectAll('text.descendant-representative-label')
        .attr('display', this.showRepresentativeLabels ? null : 'none');
      group.selectAll('g.descendant-representative')
        .select('image.descendant-representative-image')
        .attr('href', d => d.silhouetteUrl)
        .attr('x', -imageSize / 2)
        .attr('y', -imageSize / 2)
        .attr('width', imageSize)
        .attr('height', imageSize);
    });
  }

  _representativeImageSize(node) {
    return Math.max(
      10,
      this._getNodeCircleRadius(node) *
        3.2 *
        (this.descendantRepresentativeImageSizePercent / 100)
    );
  }

  setNodeSilhouette(nodeId, url) {
    const node = this.nodes.find(item => item.id === nodeId);
    if (!node) return;
    node.silhouetteFilename = null;
    node.silhouetteUrl = url;
    if (url) node.descendantRepresentativeImages = [];
    const groups = this.g.selectAll('g.node-group').filter(item => item.id === nodeId);
    this._renderSilhouettes(groups);
    this._renderDescendantRepresentatives(groups);
    this._updateSilhouettesImmediate();
  }

  setNodeDescendantRepresentatives(nodeId, representatives) {
    const node =
      this.nodes.find(item => item.id === nodeId) ||
      this.fullAllNodes.find(item => item.id === nodeId);
    if (!node) return false;
    node.descendantRepresentativeImages =
      (
        (this.options.viewType === 'taxonomy' &&
          supportsDescendantRepresentatives(node.rank)) ||
        (this.options.viewType === 'phylogeny' && node.type === 'internal')
      ) &&
      !node.silhouetteUrl &&
      !node.silhouetteFilename &&
      Array.isArray(representatives)
      ? representatives.filter(item =>
        item?.placementId && item?.silhouetteUrl
      )
      : [];
    if (!this.g) return true;
    const groups = this.g.selectAll('g.node-group')
      .filter(item => item.id === nodeId);
    this._renderDescendantRepresentatives(groups);
    return true;
  }

  setDescendantRepresentativeRenderingEnabled(enabled) {
    this.descendantRepresentativeRenderingEnabled = Boolean(enabled);
    if (!this.g) return;
    this.g.selectAll('g.node-group').each((datum, index, elements) => {
      this._renderDescendantRepresentatives(
        d3.select(elements[index])
      );
    });
  }

  setDescendantRepresentativeCount(count) {
    this.descendantRepresentativeCount = Math.max(
      0,
      Math.min(12, Math.round(Number(count) || 0))
    );
    if (this.g) {
      this._renderDescendantRepresentatives(
        this.g.selectAll('g.node-group')
      );
    }
  }

  setRepresentativeLabelFontSize(size) {
    this.representativeLabelFontSize = Math.max(
      6,
      Math.min(12, Math.round(Number(size) || 7))
    );
    if (!this.g) return;
    this.g.selectAll('text.descendant-representative-label')
      .attr('font-size', this.representativeLabelFontSize)
      .attr('fill', '#fff')
      .attr('stroke', '#000')
      .attr('stroke-width', '1px')
      .attr('paint-order', 'stroke fill')
      .attr('filter', 'drop-shadow(0 1px 1px rgba(0,0,0,0.95))');
  }

  setShowRepresentativeLabels(show) {
    this.showRepresentativeLabels = Boolean(show);
    if (!this.g) return;
    this.g.selectAll('text.descendant-representative-label')
      .attr('display', this.showRepresentativeLabels ? null : 'none');
  }

  setDescendantRepresentativeImageSize(percent) {
    this.descendantRepresentativeImageSizePercent = Math.max(
      30,
      Math.min(200, Number(percent) || 80)
    );
    if (this.g) {
      this._renderDescendantRepresentatives(
        this.g.selectAll('g.node-group')
      );
    }
  }

  _getHoverHighlightPosition(node) {
    if (
      this.options.viewType === 'taxonomy' &&
      String(node?.rank || '').trim().toLocaleLowerCase() !== 'species'
    ) {
      return { x: node.x, y: node.y };
    }
    return {
      x: node.x + this.hoverHighlightXOffset,
      y: node.y + this.hoverHighlightYOffset,
    };
  }

  _getHoverHighlightSize(node) {
    if (this.options.viewType !== 'taxonomy') {
      return this.hoverHighlightSize;
    }
    return String(node?.rank || '').trim().toLocaleLowerCase() === 'species'
      ? this.taxonomySpeciesHoverHighlightSize
      : this.taxonomyAncestorHoverHighlightSize;
  }

  _updateHoveredHighlightCircleSize() {
    if (!this.hoverHighlightCircle || this.currentHoveredNodeId === null) return;
    const hoveredNode = this.nodes.find(
      node => node.id === this.currentHoveredNodeId
    );
    if (hoveredNode) {
      this.hoverHighlightCircle.attr(
        'r',
        this._getHoverHighlightSize(hoveredNode)
      );
    }
  }

  setDescendantRepresentativeCircleRadius(radius) {
    this.descendantRepresentativeCircleRadius = Math.max(
      0,
      Math.min(200, Number(radius) || 0)
    );
    if (this.g) {
      this._renderDescendantRepresentatives(
        this.g.selectAll('g.node-group')
      );
    }
  }

  /**
   * Render text labels for phylogenetic taxa and taxonomy placements.
   * Phylogenetic common names remain above scientific names; taxonomy ranks
   * occupy the top line with uppercase presentation.
   * @private
   */
  _renderLabels() {
    // Data for common and scientific names: any node with a taxonId and the corresponding data
    const commonNameData = this.nodes.filter(
      d => d.commonName || (
        d.taxonomyKind === 'classification-placement' && d.rank
      )
    );
    const scientificNameData = this.nodes.filter(d => d.scientificName);

    // Render common name backgrounds
    const commonNameBackgrounds = this.textBackgroundsLayer.selectAll('rect.node-label-common-bg')
      .data(commonNameData, d => d.id)
      .join(enter => enter.append('rect')
        .attr('class', 'node-label-common-bg')
        .attr('data-node-id', d => d.id)
        .attr('fill', 'url(#textBackgroundGradient)')
        .attr('pointer-events', 'none'))
      .attr('x', d => {
        const topLabel = this._getTopLabel(d);
        const dims = this._estimateTextDimensions(topLabel, this.fontSizeBase);
        return dims.x;
      })
      .attr('y', d => {
        const topLabel = this._getTopLabel(d);
        const dims = this._estimateTextDimensions(topLabel, this.fontSizeBase);
        // Offset by -0.4em for common names (same as text dy) plus Y offset setting
        return dims.y - (this.fontSizeBase * 0.4) + this.textBackgroundYOffset;
      })
      .attr('width', d => this._estimateTextDimensions(
        this._getTopLabel(d), this.fontSizeBase
      ).width)
      .attr('height', d => this._estimateTextDimensions(
        this._getTopLabel(d), this.fontSizeBase
      ).height * this.textBackgroundHeight);

    // Render common names (top line)
    const commonNameLabels = this.speciesLabelLayer.selectAll('text.node-label-common')
      .data(commonNameData, d => d.id)
      .join(enter => enter.append('text')
        .attr('class', 'node-label-common')
        .attr('data-node-id', d => d.id)
        .attr('font-family', 'Jost, sans-serif')
        .attr('font-weight', 'normal')
        .attr('text-anchor', 'middle')
        .attr('dy', '-0.4em')  // Offset upward
        .attr('fill', d =>
          d.taxonomyKind === 'classification-placement' ? '#777777' : '#000000'
        )
        .attr('pointer-events', 'none'))
      .call(selection => this._applyLabelHalo(selection))
      .attr('font-size', `${this.fontSizeBase}px`)
      .text(d => this._getTopLabel(d));

    // Render scientific name backgrounds
    const scientificNameBackgrounds = this.textBackgroundsLayer.selectAll('rect.node-label-scientific-bg')
      .data(scientificNameData, d => d.id)
      .join(enter => enter.append('rect')
        .attr('class', 'node-label-scientific-bg')
        .attr('data-node-id', d => d.id)
        .attr('fill', 'url(#textBackgroundGradient)')
        .attr('pointer-events', 'none'))
      .attr('x', d => {
        const dims = this._estimateTextDimensions(d.scientificName, this.fontSizeBase);
        return dims.x;
      })
      .attr('y', d => {
        const dims = this._estimateTextDimensions(d.scientificName, this.fontSizeBase);
        // Offset by 0.8em for scientific names (same as text dy) plus Y offset setting
        return dims.y + (this.fontSizeBase * 0.8) + this.textBackgroundYOffset;
      })
      .attr('width', d => this._estimateTextDimensions(d.scientificName, this.fontSizeBase).width)
      .attr('height', d => this._estimateTextDimensions(d.scientificName, this.fontSizeBase).height * this.textBackgroundHeight);

    // Render scientific names (bottom line, italic)
    const scientificNameLabels = this.speciesLabelLayer.selectAll('text.node-label-scientific')
      .data(scientificNameData, d => d.id)
      .join(enter => enter.append('text')
        .attr('class', 'node-label-scientific')
        .attr('data-node-id', d => d.id)
        .attr('font-family', 'Jost, sans-serif')
        .attr('font-style', 'italic')
        .attr('text-anchor', 'middle')
        .attr('dy', '0.8em')  // Offset downward
        .attr('fill', d =>
          d.taxonomyKind === 'classification-placement' ? '#000000' : '#343434'
        )
        .attr('pointer-events', 'none'))
      .call(selection => this._applyLabelHalo(selection))
      .attr('font-size', `${this.fontSizeBase}px`)
      .text(d => d.scientificName);

    // Store references for updating font size
    this.labelElements = commonNameLabels;
    this.scientificLabelElements = scientificNameLabels;
    this.commonNameBackgrounds = commonNameBackgrounds;
    this.scientificNameBackgrounds = scientificNameBackgrounds;
  }

  _getTopLabel(node) {
    if (node.commonName) return node.commonName;
    if (node.taxonomyKind === 'classification-placement' && node.rank) {
      return typeof node.rank === 'string' ? node.rank.toUpperCase() : node.rank;
    }
    return '';
  }

  _renderTemporalLabels() {
    if (!this.showNodeDates) {
      this.ancestorLabelLayer?.selectAll('text.node-date-label').remove();
      this.textBackgroundsLayer?.selectAll('rect.node-date-label-bg').remove();
      return;
    }

    const labels = (this.nodes || []).map(node => {
      const label = getNodeTemporalLabel(node.id, {
        nodeMetrics: this.nodeMetricsData,
        reconciliation: this.temporalReconciliationData,
        divergenceData: this.divergenceData,
        legacyAgeMa: node.age_ma,
        sourceNodeMap: this.sourceNodeMap,
        interpretation: (this.temporalDistanceMode || this.temporalXMode)
          ? this.temporalDistanceInterpretation
          : undefined,
      });
      if (!label) return null;
      node.temporalLabelText = label.text;
      node.temporalLabelKind = label.kind;
      node.temporalLabelQualification = label.qualification;
      return node;
    }).filter(Boolean);

    this.nodeDateLabels = this.ancestorLabelLayer
      .selectAll('text.node-date-label')
      .data(labels, d => d.id)
      .join(
        enter => enter.append('text')
          .attr('class', 'node-date-label')
          .attr('data-node-id', d => d.id)
          .attr('text-anchor', 'middle')
          .attr('font-family', 'Jost, sans-serif')
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .attr('x', d => d.x || 0)
      .attr('y', d => getAttachedLabelPosition(
        d,
        d.temporalLabelKind === 'conditional' ? 'conditional' : 'temporal'
      ).y)
      .attr('font-size', `${this.nodeDateFontSize}px`)
      .attr('font-style', d => d.temporalLabelKind === 'conditional' ? 'italic' : 'normal')
      .attr('fill', d => d.temporalLabelKind === 'conditional' ? '#777777' : '#767676')
      .call(selection => this._applyLabelHalo(selection))
      .text(d => d.temporalLabelText);

    this.dateBackgrounds = this.textBackgroundsLayer?.selectAll('rect.node-date-label-bg')
      .data(labels, d => d.id)
      .join(
        enter => enter.append('rect')
          .attr('class', 'node-date-label-bg')
          .attr('data-node-id', d => d.id)
          .attr('fill', 'url(#textBackgroundGradient)')
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .attr('x', d => (d.x || 0) - this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).width / 2)
      .attr('y', d => getAttachedLabelPosition(
        d,
        d.temporalLabelKind === 'conditional' ? 'conditional' : 'temporal'
      ).y
        - this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).height)
      .attr('width', d => this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).width)
      .attr('height', d => this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).height);
  }

  /**
   * Render date labels for ancestral nodes.
   * Only displays if showNodeDates is true and divergenceData is available.
   * Uses the helper to get divergence estimates (returns null for 0 or multiple estimates).
   * @private
   */
  _renderDateLabels() {
    this._renderTemporalLabels();
    return;
    // Check if we can show dates: either have stored node ages or legacy divergence data
    const hasNodeAges = this.nodes && this.nodes.some(n => n.type === 'internal' && typeof n.age_ma === 'number' && isFinite(n.age_ma));
    const hasLegacyDivergenceData = this.divergenceData && this.hypothesisId;

    if (!this.showNodeDates || (!hasNodeAges && !hasLegacyDivergenceData)) {
      if (this.textLayer) {
        this.textLayer.selectAll('text.node-date-label').remove();
        this.textLayer.selectAll('text.node-taxonomy-label').remove();
      }
      if (this.textBackgroundsLayer) {
        this.textBackgroundsLayer.selectAll('rect.node-date-label-bg').remove();
      }
      return;
    }

    // Extract central estimate for each node and build label data
    const labelDataByNodeId = {};

    // Working 314 uses only defensible TimeTree adjusted-age correspondences.
    // Raw graph ages and branch lengths are never converted or substituted.
    if (this.taxonomyCorrespondenceData && this.divergenceData?.divergenceEstimates?.phylo_working_314) {
      const estimatesByNode =
        this.divergenceData.divergenceEstimates.phylo_working_314;
      for (const [nodeId, estimates] of Object.entries(estimatesByNode)) {
        const adjusted = (estimates || []).filter(estimate =>
          String(estimate.sourceId || '').includes('adjusted_age')
          && estimate.correspondence?.grade === 'exact_sampled_node'
          && typeof estimate.centralEstimate === 'number'
          && Number.isFinite(estimate.centralEstimate)
        );
        if (adjusted.length !== 1) continue;
        labelDataByNodeId[nodeId] = {
          date: `~${Math.round(adjusted[0].centralEstimate)} Ma`,
          taxonomy: null,
          isTwoLine: false
        };
      }
    }

    // First, add labels from node-level ages and taxonomy
    if (hasNodeAges && !this.taxonomyCorrespondenceData) {
      for (const node of this.nodes) {
        if (node.type === 'internal' && typeof node.age_ma === 'number' && isFinite(node.age_ma)) {
          const unit = 'Ma';
          const dateText = `${Math.round(node.age_ma)}${unit}`;

          labelDataByNodeId[node.id] = {
            date: dateText,
            taxonomy: null,
            isTwoLine: false
          };
        }
      }
    }

    // Then, add labels from legacy divergence data (only if not already set from node ages)
    if (hasLegacyDivergenceData) {
      const estimatesByHypothesis = this.divergenceData.estimatesByHypothesis || {};
      const hypothesisEstimates = estimatesByHypothesis[this.hypothesisId];

      if (hypothesisEstimates) {
        for (const nodeId in hypothesisEstimates) {
          // Only add if not already populated from node ages
          if (!labelDataByNodeId[nodeId]) {
            const divergenceAge = this._getDivergenceEstimate(nodeId);
            if (divergenceAge !== null) {
              const unit = 'Ma';
              const dateText = `${Math.round(divergenceAge)}${unit}`;
              labelDataByNodeId[nodeId] = {
                date: dateText,
                taxonomy: null,
                isTwoLine: false
              };
            }
          }
        }
      }
    }

    // Render date labels using data binding
    const nodesWithDates = this.nodes.filter(d => d.type === 'internal' && labelDataByNodeId[d.id]);

    // Render date label backgrounds (expanded height for two-line labels)
    const dateBackgrounds = this.textBackgroundsLayer.selectAll('rect.node-date-label-bg')
      .data(nodesWithDates, d => d.id)
      .join(enter => enter.append('rect')
        .attr('class', 'node-date-label-bg')
        .attr('data-node-id', d => d.id)
        .attr('fill', 'url(#textBackgroundGradient)')
        .attr('pointer-events', 'none'))
      .attr('x', d => {
        const labelData = labelDataByNodeId[d.id];
        const textToMeasure = labelData.taxonomy || labelData.date;
        const dims = this._estimateTextDimensions(textToMeasure, this.nodeDateFontSize);
        return dims.x;
      })
      .attr('y', d => {
        const labelData = labelDataByNodeId[d.id];
        const textToMeasure = labelData.taxonomy || labelData.date;
        const dims = this._estimateTextDimensions(textToMeasure, this.nodeDateFontSize);
        const lineHeight = this.nodeDateFontSize * 1.2;
        // For two-line labels, add extra height
        const extraHeight = labelData.isTwoLine ? lineHeight : 0;
        return dims.y + lineHeight + this.textBackgroundYOffset - extraHeight;
      })
      .attr('width', d => {
        const labelData = labelDataByNodeId[d.id];
        const textToMeasure = labelData.taxonomy || labelData.date;
        return this._estimateTextDimensions(textToMeasure, this.nodeDateFontSize).width;
      })
      .attr('height', d => {
        const labelData = labelDataByNodeId[d.id];
        const baseHeight = this._estimateTextDimensions(labelData.date, this.nodeDateFontSize).height * this.textBackgroundHeight;
        // For two-line labels, double the height
        return labelData.isTwoLine ? baseHeight * 2 : baseHeight;
      });

    // Render taxonomy labels (first line, if present)
    this.nodeTaxonomyLabels = this.ancestorLabelLayer.selectAll('text.node-taxonomy-label')
      .data(nodesWithDates.filter(d => labelDataByNodeId[d.id].taxonomy), d => d.id)
      .join(
        enter => enter.append('text')
          .attr('class', 'node-taxonomy-label')
          .attr('data-node-id', d => d.id)
          .attr('font-family', 'Jost, sans-serif')
          .attr('font-style', 'italic')
          .attr('text-anchor', 'middle')
          .attr('dy', 'calc(0.5em - 4px)')
          .attr('fill', '#000000')
          .attr('font-size', `${this.nodeDateFontSize}px`)
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .call(selection => this._applyLabelHalo(selection))
      .text(d => labelDataByNodeId[d.id].taxonomy);

    // Render date labels (second line for two-line labels, only line for single-line)
    this.nodeDateLabels = this.ancestorLabelLayer.selectAll('text.node-date-label')
      .data(nodesWithDates, d => d.id)
      .join(enter => enter.append('text')
        .attr('class', 'node-date-label')
        .attr('data-node-id', d => d.id)
        .attr('font-family', 'Jost, sans-serif')
        .attr('text-anchor', 'middle')
        .attr('dy', d => labelDataByNodeId[d.id].isTwoLine ? '1.2em' : '1.2em')
        .attr('fill', '#767676')
        .attr('pointer-events', 'none'))
      .call(selection => this._applyLabelHalo(selection))
      .attr('font-size', `${this.nodeDateFontSize}px`)
      .text(d => labelDataByNodeId[d.id].date);

    this.dateBackgrounds = dateBackgrounds;
  }

  /**
   * Build a taxonomy label from a node's taxonomic summary.
   * Returns "Rank: Name" or null if no taxonomic summary.
   * @private
   */
  _buildTaxonomyLabel(node) {
    if (node) {
      const label = getNodeTaxonomyLabel(node.id, {
        nodeType: node.type,
        taxonId: node.taxonId,
        terminalClassifications: this.terminalTaxonomyData,
        correspondenceEvidence: this.taxonomyCorrespondenceData,
        reconciliation: this.temporalReconciliationData,
      });
      if (label?.text) return label.text;
      if (label?.resolved?.diagnostic?.state === 'conflict') return 'Taxonomic conflict';
    }
    if (!node) return null;
    if (!node.taxonomic_summary) {
      return null;
    }

    const summary = node.taxonomic_summary;
    const rank = summary.rank || 'Unknown';
    const name = summary.name || '';

    return `${rank}: ${name}`;
  }

  /**
   * Render independent, evidence-qualified taxonomy labels above internal nodes.
   * Candidate names are visibly marked; conflicts and unresolved/rejected
   * correspondences do not become ordinary labels.
   */
  _renderTaxonomyLabels() {
    if (!this.showTaxonomyLabels || !this.taxonomyCorrespondenceData) {
      this.ancestorLabelLayer?.selectAll('text.node-taxonomy-evidence-label').remove();
      return;
    }
    const labels = this.nodes.filter(node => {
      if (node.type !== 'internal') return false;
      const record = this.taxonomyCorrespondenceData.nodes?.[node.id];
      if (!record?.correspondences?.length) return false;
      const label = getTaxonomyLabel(
        record.correspondences,
        this.taxonomyCorrespondenceData.review_decisions,
        node.id,
        this.taxonomyCorrespondenceData.default_selected_source
      );
      return Boolean(label?.text);
    }).map(node => {
      const record = this.taxonomyCorrespondenceData.nodes[node.id];
      const label = getTaxonomyLabel(
        record.correspondences,
        this.taxonomyCorrespondenceData.review_decisions,
        node.id,
        this.taxonomyCorrespondenceData.default_selected_source
      );
      node.taxonomyLabelText = label.text;
      node.taxonomyLabelStatus = label.status;
      return node;
    });

    this.nodeTaxonomyEvidenceLabels = this.ancestorLabelLayer
      .selectAll('text.node-taxonomy-evidence-label')
      .data(labels, d => d.id)
      .join(
        enter => enter.append('text')
          .attr('class', 'node-taxonomy-evidence-label')
          .attr('data-node-id', d => d.id)
          .attr('text-anchor', 'middle')
          .attr('font-family', 'Jost, sans-serif')
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .attr('x', d => d.x || 0)
      .attr('y', d => getAttachedLabelPosition(d, 'taxonomy').y)
      .attr('font-size', `${Math.max(7, this.nodeDateFontSize)}px`)
      .attr('font-style', d =>
        d.taxonomyLabelStatus === 'candidate' || d.taxonomyLabelStatus === 'provisional'
          ? 'italic'
          : 'normal')
      .attr('fill', d =>
        d.taxonomyLabelStatus === 'candidate' || d.taxonomyLabelStatus === 'provisional'
          ? '#777777'
          : '#000000')
      .call(selection => this._applyLabelHalo(selection))
      .text(d => d.taxonomyLabelText);

    this.nodeTaxonomyEvidenceLabelsLower = null;
  }

  _renderCompressedSegmentLabels() {
    this._renderCompressedStepLabels();
    if (!this.showTaxonomyLabels || !this.showReducedTree) {
      this.ancestorLabelLayer?.selectAll('text.compressed-transition-label').remove();
      return;
    }
    const segments = (this.links || [])
      .filter(link => link.type === 'compressed')
      .map(link => link.compressedSegment)
      .filter(Boolean);
    this.compressedTransitionLabels = this.ancestorLabelLayer
      .selectAll('text.compressed-transition-label')
      .data(segments, d => `${d.startId}-${d.destinationId}`)
      .join(
        enter => enter.append('text')
          .attr('class', 'compressed-transition-label')
          .attr('text-anchor', 'middle')
          .attr('font-family', 'Jost, sans-serif')
          .attr('font-size', `${Math.max(7, this.nodeDateFontSize)}px`)
          .attr('fill', '#777777')
          .attr('font-style', 'italic')
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .call(selection => this._applyLabelHalo(selection))
      .text(d => d.transition
        || (d.taxonomicSequence?.length
          ? d.taxonomicSequence.map(item => item.name).join(' -> ')
          : 'Compressed original path'));
  }

  _getCompressedStepCount(link) {
    if (!['compressed', 'abbreviated'].includes(link?.type)) return null;
    const edges = link.compressedSegment?.originalEdges;
    if (!Array.isArray(edges) || edges.length < 2) return null;
    return edges.length;
  }

  _renderCompressedStepLabels() {
    if (!this.ancestorLabelLayer) {
      this.compressedStepLabels = null;
      return;
    }
    const links = (this.links || []).filter(link =>
      (link.type !== 'compressed' || this.showReducedTree) &&
      this._getCompressedStepCount(link) !== null
    );
    this.compressedStepLabels = this.ancestorLabelLayer
      .selectAll('text.compressed-step-label')
      .data(links, d => `${d.sourceId}-${d.targetId}`)
      .join(
        enter => enter.append('text')
          .attr('class', 'compressed-step-label')
          .attr('text-anchor', 'middle')
          .attr('dominant-baseline', 'central')
          .attr('font-family', 'Jost, sans-serif')
          .attr('font-size', `${Math.max(7, this.nodeDateFontSize - 1)}px`)
          .attr('fill', '#777777')
          .attr('font-weight', '500')
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .call(selection => this._applyLabelHalo(selection))
      .text(d => this._getCompressedStepCount(d));
  }


  /**
   * Get all descendant taxa (terminal nodes) for a given ancestral node.
   * @private
   */
  _getDescendantTaxa(nodeId, visited = new Set()) {
    if (!this.phyloGraph) return [];
    if (visited.has(nodeId)) return [];
    visited.add(nodeId);

    const children = this.phyloGraph.getChildren(nodeId);
    const descendants = [];

    for (const childId of children) {
      const childVizNode = this.nodes.find(n => n.id === childId);
      if (childVizNode && childVizNode.type === 'terminal') {
        descendants.push(childVizNode);
      } else {
        descendants.push(...this._getDescendantTaxa(childId, visited));
      }
    }

    return descendants;
  }

  /**
   * Generate a descriptive label for an ancestral node based on its descendants.
   * @private
   */
  _generateAncestralLabel(nodeId, node) {
    // Use formal clade name if available
    if (node && node.cladeName) {
      return node.cladeName;
    }

    // Generate label from descendants
    const descendants = this._getDescendantTaxa(nodeId);
    if (descendants.length === 0) {
      return null;
    }

    // Sort by resolved display name for consistency
    descendants.sort((a, b) => {
      const aName = a.label || a.id;
      const bName = b.label || b.id;
      return aName.localeCompare(bName);
    });

    // Generate label based on number of descendants
    if (descendants.length === 1) {
      return `Ancestor of ${descendants[0].label || descendants[0].id}`;
    } else if (descendants.length === 2) {
      return `Common ancestor of ${descendants[0].label || descendants[0].id} and ${descendants[1].label || descendants[1].id}`;
    } else if (descendants.length <= 4) {
      const names = descendants.slice(0, 3).map(d => d.label || d.id).join(', ');
      return `Common ancestor of ${names}, and ${descendants.length - 3} other`;
    } else {
      const firstName = descendants[0].label || descendants[0].id;
      return `Common ancestor of ${firstName} and ${descendants.length - 1} others`;
    }
  }

  _renderAncestralLabels() {
    if (!this.showAncestralLabels || !this.hypothesisData) {
      // Remove all ancestral labels and backgrounds
      this.textLayer.selectAll('text.ancestral-label').remove();
      this.textBackgroundsLayer.selectAll('rect.ancestral-label-bg').remove();
      return;
    }

    // Build a map of node ID to hypothesis node (for clade names)
    const hypothesisNodesByNodeId = {};
    if (this.hypothesisData && this.hypothesisData.nodes) {
      for (const node of this.hypothesisData.nodes) {
        if (node.id) {
          hypothesisNodesByNodeId[node.id] = node;
        }
      }
    }

    // Build array of ancestral nodes with labels
    const ancestralNodesWithLabels = [];
    this.nodes.forEach(d => {
      if (d.type === 'internal' && d.id !== this.rootNodeId) {
        const hypothesisNode = hypothesisNodesByNodeId[d.id];
        const label = this._generateAncestralLabel(d.id, hypothesisNode);
        if (label) {
          ancestralNodesWithLabels.push({ ...d, label });
        }
      }
    });

    // Render ancestral label backgrounds
    const ancestralBackgrounds = this.textBackgroundsLayer.selectAll('rect.ancestral-label-bg')
      .data(ancestralNodesWithLabels, d => d.id)
      .join(
        enter => enter.append('rect')
          .attr('class', 'ancestral-label-bg')
          .attr('data-node-id', d => d.id)
          .attr('fill', 'url(#textBackgroundGradient)')
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .attr('x', d => {
        const dims = this._estimateTextDimensions(d.label, this.fontSizeBase * 0.85);
        return dims.x;
      })
      .attr('y', d => {
        const dims = this._estimateTextDimensions(d.label, this.fontSizeBase * 0.85);
        return dims.y + (this.fontSizeBase * 0.85 * 1.0) + this.textBackgroundYOffset;
      })
      .attr('width', d => this._estimateTextDimensions(d.label, this.fontSizeBase * 0.85).width)
      .attr('height', d => this._estimateTextDimensions(d.label, this.fontSizeBase * 0.85).height * this.textBackgroundHeight);

    // Use D3 data binding to render ancestral labels
    this.ancestorLabelLayer.selectAll('text.ancestral-label')
      .data(ancestralNodesWithLabels, d => d.id)
      .join(
        enter => enter.append('text')
          .attr('class', 'ancestral-label')
          .attr('data-node-id', d => d.id)
          .attr('font-family', 'Jost, sans-serif')
          .attr('text-anchor', 'middle')
          .attr('dy', '1.0em')
          .attr('fill', '#555')
          .attr('pointer-events', 'none'),
        update => update,
        exit => exit.remove()
      )
      .call(selection => this._applyLabelHalo(selection))
      .attr('font-size', `${this.fontSizeBase * 0.85}px`)
      .text(d => d.label);

    this.ancestralLabelBackgrounds = ancestralBackgrounds;
  }

  /**
   * Render the root node label.
   * @private
   */
  _renderRootLabel() {
    if (!this.rootNodeId) return;

    // Find root node in viz nodes
    const rootVizNode = this.nodes.find(n => n.id === this.rootNodeId);
    if (!rootVizNode) return;

    const label = rootVizNode.label || 'Root';

    // Render root label background
    this.rootLabelBackground = this.textBackgroundsLayer.selectAll('rect.root-label-bg')
      .data([rootVizNode], d => d.id)
      .join(enter => enter.append('rect')
        .attr('class', 'root-label-bg')
        .attr('data-node-id', d => d.id)
        .attr('fill', 'url(#textBackgroundGradient)')
        .attr('pointer-events', 'none'))
      .attr('x', () => {
        const dims = this._estimateTextDimensions(label, this.fontSizeBase);
        return dims.x;
      })
      .attr('y', () => {
        const dims = this._estimateTextDimensions(label, this.fontSizeBase);
        return dims.y + (this.fontSizeBase * 0.3) + this.textBackgroundYOffset;
      })
      .attr('width', () => this._estimateTextDimensions(label, this.fontSizeBase).width)
      .attr('height', () => this._estimateTextDimensions(label, this.fontSizeBase).height * this.textBackgroundHeight);

    this.ancestorLabelLayer.selectAll('text.root-label')
      .data([rootVizNode], d => d.id)
      .join(enter => enter.append('text')
        .attr('class', 'root-label')
        .attr('data-node-id', d => d.id)
        .attr('font-family', 'Jost, sans-serif')
        .attr('font-weight', 'bold')
        .attr('text-anchor', 'middle')
        .attr('dy', '0.3em')
        .attr('fill', '#320384')
        .attr('pointer-events', 'none'))
      .call(selection => this._applyLabelHalo(selection))
      .attr('font-size', `${this.fontSizeBase}px`)
      .text(label);

    // Store root node reference for updating position in _onTick
    this.rootNode = rootVizNode;
  }

  /**
   * Get the radius of a node's grey background circle.
   * @private
   */
  _getNodeCircleRadius(d) {
    const baseRadius = d.type === 'terminal' ? 12 : 8;
    return baseRadius * this.nodeCircleScale;
  }

  /**
   * Estimate dimensions of a text element for background sizing.
   * In SVG, text dimensions depend on font, size, and content.
   * This provides a reasonable estimate for background rectangles.
   * @param {string} text - The text content
   * @param {number} fontSize - Font size in pixels
   * @returns {{width: number, height: number, x: number, y: number}} Dimensions for background rect
   * @private
   */
  _estimateTextDimensions(text, fontSize) {
    // Estimate character width based on font size (Jost/sans-serif is roughly 0.5-0.6 of font size)
    const charWidth = fontSize * 0.55;
    const textWidth = (text == null ? 0 : String(text).length) * charWidth;

    // Text height is approximately 1.2 * fontSize (including ascenders/descenders)
    const textHeight = fontSize * 1.2;

    // Calculate background padding (small margins around text)
    const paddingX = 4;
    const paddingY = 2;

    const bgWidth = textWidth + (paddingX * 2);
    const bgHeight = textHeight + (paddingY * 2);

    // Position relative to text anchor (middle)
    const bgX = -bgWidth / 2;
    const bgY = -bgHeight / 2;

    return {
      width: bgWidth,
      height: bgHeight,
      x: bgX,
      y: bgY
    };
  }
  _addDragBehavior(selection) {
    selection.call(d3.drag()
      .on('start', (event, d) => {
        this._alignmentTargetPositions?.delete(d.id);
        if (this.isNodePositionLocked(d.id)) {
          d.fx = d.x;
          d.fy = d.y;
          return;
        }
        if (!event.active) this.simulation.alphaTarget(0.3).restart();
        d.fx = this._getTemporalXTarget(d.id) ?? d.x;
        d.x = d.fx;
        d.fy = d.y;

        // Notify TreeManipulation that dragging has started
        if (typeof this.options.onDragStart === 'function') {
          this.options.onDragStart();
        }
      })
      .on('drag', (event, d) => {
        if (this.isNodePositionLocked(d.id)) {
          d.fx = d.x;
          d.fy = d.y;
          return;
        }
        d.fx = this._getTemporalXTarget(d.id) ?? event.x;
        d.x = d.fx;
        d.fy = event.y;
      })
      .on('end', (event, d) => {
        if (this.isNodePositionLocked(d.id)) {
          d.fx = d.x;
          d.fy = d.y;
          if (typeof this.options.onDragEnd === 'function') {
            this.options.onDragEnd();
          }
          return;
        }
        if (!event.active) this.simulation.alphaTarget(0);

        const temporalXTarget = this._getTemporalXTarget(d.id);
        if (Number.isFinite(temporalXTarget)) {
          d.x = temporalXTarget;
          d.fx = null;
          d.fy = d.id === this.rootNodeId && this.lockRootPosition ? d.y : null;
        } else if (d.id === this.rootNodeId && this.lockRootPosition) {
          // Keep a locked root pinned at its newly dragged position.
          d.fx = d.x;
          d.fy = d.y;
        } else {
          d.fx = null;
          d.fy = null;
        }
        const existing = this.layoutViewType && this.layoutDatasetId
          ? this.manualLayoutState.get(this.layoutViewType, this.layoutDatasetId, d.id)
          : null;
        if (existing?.locked) {
          this.setManualNodePosition(d.id, existing.x, existing.y, true);
        } else if (!Number.isFinite(temporalXTarget)) {
          this.setManualNodePosition(d.id, d.x, d.fy ?? d.y, false);
        }

        // Notify TreeManipulation that dragging has ended
        if (typeof this.options.onDragEnd === 'function') {
          this.options.onDragEnd();
        }
      }));
  }

  /**
   * Add zoom and pan behavior.
   * @private
   */
  _addZoomBehavior() {
    this.zoom = d3.zoom()
      .on('zoom', (event) => {
        // Apply transform to viewport group. All children, including text layer, inherit it.
        this.g.attr('transform', event.transform);
      });

    this.svg.call(this.zoom);
  }

  /**
   * Update on each simulation tick.
   * @private
   */
  _updateMissingTemporalNodeState() {
    if (!this.g) return;
    const groups = this.g.selectAll('g.node-group');
    if (!groups?.attr) return;
    groups
      .classed('temporal-missing-node', d =>
        Boolean(this.temporalXMode && d.temporalXUnresolved)
      );
    groups.each((d, index, elements) => {
      const group = d3.select(elements[index]);
      const missing = Boolean(this.temporalXMode && d.temporalXUnresolved);
      group.selectAll('circle.node-circle')
        .attr('fill', missing ? '#777777' : '#ccc')
        .attr('opacity', missing ? 0.18 : 0.6);
      group.selectAll('circle.node-marker')
        .attr('fill', missing ? '#777777' : this._getNodeMarkerColor(d))
        .attr('opacity', missing ? 0.25 : 0.8);
      const existingTitle = group.select('title.temporal-missing-data');
      if (missing) {
        if (existingTitle.empty()) {
          group.append('title')
            .attr('class', 'temporal-missing-data')
            .text('Missing temporal position');
        }
      } else if (!existingTitle.empty()) {
        existingTitle.remove();
      }
    });
  }

  _onTick() {
    if (this._alignmentTargetPositions?.size) {
      for (const [nodeId, position] of this._alignmentTargetPositions) {
        const node = (this.nodes || []).find(item => item.id === nodeId);
        if (!node || node.manualPositionLocked) continue;
        node.x = position.x;
        node.y = position.y;
        node.vx = 0;
        node.vy = 0;
      }
    }
    if (this._alignmentAnchorTicksRemaining > 0) {
      this._alignmentAnchorTicksRemaining -= 1;
      if (this._alignmentAnchorTicksRemaining === 0) {
        for (const nodeId of this._alignmentAnchorIds || []) {
          const node = (this.nodes || []).find(item => item.id === nodeId);
          if (!node || node.manualPositionLocked) continue;
          node.fx = null;
          node.fy = null;
        }
        this._alignmentAnchorIds = new Set();
      }
    }
    if (this.temporalDistanceMode || this.temporalXMode) {
      this.geometricConstraintSolver.solve(this.nodes);
    }
    if (!this.g) return;
    this._updateMissingTemporalNodeState();

    // Update link positions
    if (this.linkElements) {
      this.linkElements
        .attr('x1', d => this.nodes[d.source.index].x)
        .attr('y1', d => this.nodes[d.source.index].y)
        .attr('x2', d => this.nodes[d.target.index].x)
        .attr('y2', d => this.nodes[d.target.index].y);
    }

    // Update node group positions
    this.g.selectAll('g.node-group')
      .attr('transform', d => `translate(${d.x},${d.y})`);

    // Update hover highlight position if a node is hovered
    if (this.currentHoveredNodeId !== null) {
      const hoveredNode = this.nodes.find(n => n.id === this.currentHoveredNodeId);

      if (hoveredNode) {
        const position = this._getHoverHighlightPosition(hoveredNode);
        this.hoverHighlightCircle
          .attr('cx', position.x)
          .attr('cy', position.y);
      }
    }

    // Update text positions (text layer elements track their corresponding nodes)
    // Text layer inherits viewport zoom/pan transform, but needs individual node coordinates
    if (this.textLayer) {
      this.g.selectAll('text')
        .attr('x', d => d.x || 0)
        .attr('y', d => d.y || 0);
      if (this.nodeTaxonomyEvidenceLabels) {
        this.nodeTaxonomyEvidenceLabels
          .attr('x', d => getAttachedLabelPosition(d, 'taxonomy').x)
          .attr('y', d => getAttachedLabelPosition(d, 'taxonomy').y);
      }
      if (this.nodeDateLabels) {
        this.nodeDateLabels
          .attr('x', d => getAttachedLabelPosition(
            d,
            d.temporalLabelKind === 'conditional' ? 'conditional' : 'temporal'
          ).x)
          .attr('y', d => getAttachedLabelPosition(
            d,
            d.temporalLabelKind === 'conditional' ? 'conditional' : 'temporal'
          ).y);
      }
      if (this.dateBackgrounds) {
        this.dateBackgrounds
          .attr('x', d => (d.x || 0)
            - this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).width / 2)
          .attr('y', d => getAttachedLabelPosition(
            d,
            d.temporalLabelKind === 'conditional' ? 'conditional' : 'temporal'
          ).y
            - this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).height)
          .attr('width', d => this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).width)
          .attr('height', d => this._estimateTextDimensions(d.temporalLabelText, this.nodeDateFontSize).height);
      }
      if (this.compressedTransitionLabels) {
        this.compressedTransitionLabels
          .attr('x', d => {
            const link = this.links.find(item =>
              item.type === 'compressed'
              && item.compressedSegment?.startId === d.startId
              && item.compressedSegment?.destinationId === d.destinationId
            );
            if (!link) return 0;
            return ((link.source?.x || 0) + (link.target?.x || 0)) / 2;
          })
          .attr('y', d => {
            const link = this.links.find(item =>
              item.type === 'compressed'
              && item.compressedSegment?.startId === d.startId
              && item.compressedSegment?.destinationId === d.destinationId
            );
            if (!link) return 0;
            return ((link.source?.y || 0) + (link.target?.y || 0)) / 2 - 8;
          });
      }
      if (this.compressedStepLabels) {
        this.compressedStepLabels
          .attr('x', d => ((d.source?.x || 0) + (d.target?.x || 0)) / 2)
          .attr('y', d => ((d.source?.y || 0) + (d.target?.y || 0)) / 2);
      }

      // Update text background positions
      if (this.commonNameBackgrounds) {
        this.commonNameBackgrounds
          .attr('x', d => {
            const dims = this._estimateTextDimensions(
              this._getTopLabel(d),
              this.fontSizeBase
            );
            return (d.x || 0) + dims.x;
          })
          .attr('y', d => {
            const dims = this._estimateTextDimensions(
              this._getTopLabel(d),
              this.fontSizeBase
            );
            return (d.y || 0) + dims.y - (this.fontSizeBase * 0.4) + this.textBackgroundYOffset;
          });
      }

      // Scientific name backgrounds
      if (this.scientificNameBackgrounds) {
        this.scientificNameBackgrounds
          .attr('x', d => {
            const dims = this._estimateTextDimensions(d.scientificName, this.fontSizeBase);
            return (d.x || 0) + dims.x;
          })
          .attr('y', d => {
            const dims = this._estimateTextDimensions(d.scientificName, this.fontSizeBase);
            return (d.y || 0) + dims.y + (this.fontSizeBase * 0.8) + this.textBackgroundYOffset;
          });
      }

      // Ancestral label backgrounds
      if (this.ancestralLabelBackgrounds) {
        this.ancestralLabelBackgrounds
          .attr('x', d => {
            const label = d.label;
            if (!label) return 0;
            const dims = this._estimateTextDimensions(label, this.fontSizeBase * 0.85);
            return (d.x || 0) + dims.x;
          })
          .attr('y', d => {
            const label = d.label;
            if (!label) return 0;
            const dims = this._estimateTextDimensions(label, this.fontSizeBase * 0.85);
            return (d.y || 0) + dims.y + (this.fontSizeBase * 0.85 * 1.0) + this.textBackgroundYOffset;
          });
      }

      // Root label background
      if (this.rootLabelBackground && this.rootNode) {
        const rootLabel = this.rootNode.label || 'Root';
        this.rootLabelBackground
          .attr('x', d => {
            const dims = this._estimateTextDimensions(rootLabel, this.fontSizeBase);
            return (this.rootNode.x || 0) + dims.x;
          })
          .attr('y', d => {
            const dims = this._estimateTextDimensions(rootLabel, this.fontSizeBase);
            return (this.rootNode.y || 0) + dims.y + (this.fontSizeBase * 0.3) + this.textBackgroundYOffset;
          });
      }
    }

    // Update silhouette-group transforms (size and offset)
    // The group contains the image element and controls overall sizing and positioning
    this.g.selectAll('g.silhouette-group')
      .attr('transform', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
        // Note: offset is applied via translate, not by moving the image x/y
        return `translate(${this.silhouetteXOffset},${this.silhouetteYOffset})`;
      });

    // Update silhouette shadow transforms if shadows are enabled
    if (this.silhouetteShadowEnabled) {
      this.g.selectAll('g.silhouette-shadow-group')
        .attr('transform', d => {
          const baseSize = this._getNodeCircleRadius(d) * 5;
          const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
          return `translate(${this.silhouetteXOffset + this.silhouetteShadowXOffset},${this.silhouetteYOffset + this.silhouetteShadowYOffset})`;
        });

      // Update shadow image sizes
      this.g.selectAll('image.silhouette-shadow')
        .attr('x', d => {
          const baseSize = this._getNodeCircleRadius(d) * 5;
          const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
          return -silhouetteSize / 2;
        })
        .attr('y', d => {
          const baseSize = this._getNodeCircleRadius(d) * 5;
          const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
          return -silhouetteSize / 2;
        })
        .attr('width', d => {
          const baseSize = this._getNodeCircleRadius(d) * 5;
          return baseSize * (this.silhouetteSizePercent / 100);
        })
        .attr('height', d => {
          const baseSize = this._getNodeCircleRadius(d) * 5;
          return baseSize * (this.silhouetteSizePercent / 100);
        })
        .attr('opacity', this.silhouetteShadowOpacity);
    }

    // Update silhouette image sizes within the group
    this.g.selectAll('image.silhouette')
      .attr('x', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
        return -silhouetteSize / 2;
      })
      .attr('y', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
        return -silhouetteSize / 2;
      })
      .attr('width', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        return baseSize * (this.silhouetteSizePercent / 100);
      })
      .attr('height', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        return baseSize * (this.silhouetteSizePercent / 100);
      })
      .attr('opacity', this.silhouetteOpacity)
      .style('filter', this._getSilhouetteGrayscaleFilter(this.silhouetteGrayscale));
  }

  /**
   * Immediately update silhouettes without waiting for simulation tick.
   * Called when silhouette size, position, opacity, or grayscale changes.
   * @private
   */
  _updateSilhouettesImmediate() {
    if (!this.g) return; // Visualization not yet rendered

    // Update silhouette-group transforms (size and offset)
    this.g.selectAll('g.silhouette-group')
      .attr('transform', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
        return `translate(${this.silhouetteXOffset},${this.silhouetteYOffset})`;
      });

    // Update silhouette image sizes within the group
    this.g.selectAll('image.silhouette')
      .attr('x', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
        return -silhouetteSize / 2;
      })
      .attr('y', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        const silhouetteSize = baseSize * (this.silhouetteSizePercent / 100);
        return -silhouetteSize / 2;
      })
      .attr('width', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        return baseSize * (this.silhouetteSizePercent / 100);
      })
      .attr('height', d => {
        const baseSize = this._getNodeCircleRadius(d) * 5;
        return baseSize * (this.silhouetteSizePercent / 100);
      })
      .attr('opacity', this.silhouetteOpacity)
      .style('filter', this._getSilhouetteGrayscaleFilter(this.silhouetteGrayscale));
  }

  /**
   * Get the divergence age (Ma) for a node.
   *
   * Returns the central estimate only when exactly one estimate is available.
   * Returns null when there are zero or multiple estimates (never silently selects first).
   * Returns null if divergence data is unavailable.
   *
   * @param {string} nodeId - The node ID
   * @returns {number|null} Central estimate in Ma, or null if unavailable or ambiguous
   * @private
   */
  _getDivergenceEstimate(nodeId) {
    if (!nodeId) {
      return null;
    }

    // First, check if the node has a stored age_ma value (e.g., from Tetrapods hypothesis)
    const node = this.nodes.find(n => n.id === nodeId);
    if (node && typeof node.age_ma === 'number' && isFinite(node.age_ma)) {
      return node.age_ma;
    }

    // Fall back to legacy divergence data lookup
    if (!this.divergenceData || !this.hypothesisId) {
      return null;
    }

    const estimatesByHypothesis = this.divergenceData.estimatesByHypothesis || {};

    // Navigate: hypothesisId -> nodeId -> {estimates: [...]}
    const hypothesisEstimates = estimatesByHypothesis[this.hypothesisId];
    if (!hypothesisEstimates) {
      return null;
    }

    const nodeData = hypothesisEstimates[nodeId];
    if (!nodeData) {
      return null;
    }

    const estimates = nodeData.estimates;
    if (!Array.isArray(estimates)) {
      return null;
    }

    // Only return if exactly one estimate exists
    if (estimates.length === 1) {
      return estimates[0].centralEstimate || null;
    }

    // Multiple estimates: return null (don't silently select first)
    // Zero estimates: return null
    return null;
  }

  /**
   * Compute per-link strength using base strength, root-proximity modifier, and age modifier.
   *
   * Formula:
   * rootContribution = baseLinkStrength * (rootLinkStrength / 100) * (1 - childDepth / maxDepth)
   * ageContribution = (ageLinkStrength / 1000) * (divergenceAgeMa / 100)
   * edgeStrength = baseLinkStrength + rootContribution + ageContribution
   *
   * Scaling:
   * - rootLinkStrength: UI 0-1000 → internal 0-10 via /100 conversion
   * - ageLinkStrength: UI 0-100 → coefficient scaled by age/100 normalization
   *   - At max slider (100), max age (320 Ma): 100/1000 * 320/100 = 0.32 contribution
   *   - At mid slider (50), median age (80 Ma): 50/1000 * 80/100 = 0.04 contribution
   *   - At max slider (100), young age (6 Ma): 100/1000 * 6/100 = 0.006 contribution
   *
   * @param {Object} link - D3 link object with source/target
   * @param {number} baseLinkStrength - Base link strength (0-1)
   * @param {number} rootLinkStrength - Root proximity modifier (UI 0-1000)
   * @param {number} ageLinkStrength - Age modifier coefficient (UI 0-100)
   * @returns {number} Per-link strength value
   * @private
   */
  _computePerLinkStrength(link, baseLinkStrength, rootLinkStrength, ageLinkStrength) {
    let strength = baseLinkStrength;

    // Root-proximity contribution
    // rootLinkStrength is UI 0-1000, convert to internal 0-10 via /100
    const internalRootStrength = rootLinkStrength / 100;
    if (internalRootStrength > 0 && this.maxDepth > 0) {
      const targetId = typeof link.target === 'object' ? link.target.id : link.target;
      const childDepth = this.nodeDepths[targetId] || 0;
      const depthFraction = childDepth / this.maxDepth;
      const rootContribution = baseLinkStrength * internalRootStrength * (1 - depthFraction);
      strength += rootContribution;
    }

    // Age-based contribution (supports both stored node ages and legacy divergence data)
    // ageLinkStrength is UI 0-100, normalized by age in hundreds of Ma
    if (ageLinkStrength > 0) {
      const targetId = typeof link.target === 'object' ? link.target.id : link.target;

      // Get the divergence age for this node using the helper
      // Returns null if zero or multiple estimates (never silently selects)
      const divergenceAgeMa = this._getDivergenceEstimate(targetId);

      if (divergenceAgeMa !== null && divergenceAgeMa > 0) {
        // Scale: (ageLinkStrength / 1000) * (age / 100)
        // Normalizes ages to roughly 0-3.2 range (since max age ~320 Ma)
        const ageContribution = (ageLinkStrength / 1000) * (divergenceAgeMa / 100);
        strength += ageContribution;
      }
    }

    return strength;
  }

  /**
   * Update the charge/repulsion force for non-leaf nodes.
   */
  setChargeStrength(strength) {
    this.currentChargeStrength = strength;
    if (this.simulation) {
      this.simulation.force('charge').strength(d => this._getNodeCharge(d));
      this.simulation.alpha(0.3).restart();
    }
  }

  /**
   * Update the charge/repulsion force for leaf nodes.
   */
  setLeafChargeStrength(strength) {
    this.currentLeafChargeStrength = strength;
    if (this.simulation) {
      this.simulation.force('charge').strength(d => this._getNodeCharge(d));
      this.simulation.alpha(0.3).restart();
    }
  }

  /**
   * Update the link/spring force.
   * Uses per-link strength accessor to support root-proximity and age-based modifiers.
   */
  setLinkStrength(strength) {
    this.currentLinkStrength = strength;
    if (this.simulation) {
      this._configureSimulationLinkForce();

      this.simulation.alpha(0.3).restart();
    }
  }

  setLinkDistance(distance) {
    const next = Math.max(1, Number(distance));
    if (next === this.linkDistance) return;
    this.linkDistance = next;
    this._configureSimulationLinkForce();
    this.simulation?.alpha(0.3).restart();
  }

  setTemporalDistanceContext(context = {}) {
    this.temporalReconciliationData = context.reconciliation || null;
    this.nodeMetricsData = context.nodeMetrics || null;
    this.sourceNodeMap = context.sourceNodeMap || this.sourceNodeMap;
    this.divergenceData = context.divergenceData || this.divergenceData;
    if (this.temporalDistanceMode || this.temporalXMode) {
      if (this.temporalDistanceMode) this._applyTemporalLinkTargets(this.links);
      if (this.temporalXMode) this._applyTemporalXTargets(this.nodes);
      this._refreshTemporalConstraints();
      this.geometricConstraintSolver.solve(this.nodes);
      this.simulation?.alpha(0.3).restart();
      this._onTick();
      this._renderTemporalLabels();
    }
  }

  setTemporalXMode(mode, settings = {}) {
    const previous = {
      mode: this.temporalXMode,
      distanceMode: this.temporalDistanceMode,
      interpretation: this.temporalDistanceInterpretation,
      pixelsPerUnit: this.temporalPixelsPerUnit,
    };
    this.temporalXMode = Boolean(mode);
    if (this.temporalXMode) {
      this.temporalDistanceMode = false;
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'interpretation')) {
      this.temporalDistanceInterpretation = settings.interpretation;
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'pixelsPerUnit')) {
      this.temporalPixelsPerUnit = Math.max(0.01, Number(settings.pixelsPerUnit));
    }
    const changed =
      previous.mode !== this.temporalXMode ||
      previous.interpretation !== this.temporalDistanceInterpretation ||
      previous.pixelsPerUnit !== this.temporalPixelsPerUnit;
    if (!changed) return;

    if (previous.distanceMode && !this.temporalDistanceMode) {
      this._applyTemporalLinkTargets(this.links);
      this._configureSimulationLinkForce();
    }
    this._applyTemporalXTargets(this.nodes);
    this._applyRootLock();
    if (this.temporalDistanceMode) this._applyTemporalLinkTargets(this.links);
    this._refreshTemporalConstraints();
    this.geometricConstraintSolver.solve(this.nodes);
    this.simulation?.alpha(0.3).restart();
    this._onTick();
    this._renderTemporalLabels();
  }

  setTemporalDistanceMode(mode, settings = {}) {
    const previous = {
      mode: this.temporalDistanceMode,
      xMode: this.temporalXMode,
      interpretation: this.temporalDistanceInterpretation,
      pixelsPerUnit: this.temporalPixelsPerUnit,
      missingPolicy: this.temporalMissingPolicy,
    };
    this.temporalDistanceMode = Boolean(mode);
    if (this.temporalDistanceMode) {
      this.temporalXMode = false;
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'interpretation')) {
      this.temporalDistanceInterpretation = settings.interpretation;
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'pixelsPerUnit')) {
      this.temporalPixelsPerUnit = Math.max(0.01, Number(settings.pixelsPerUnit));
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'minimumPixels')) {
      this.temporalDistanceMin = Math.max(0, Number(settings.minimumPixels));
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'maximumPixels')) {
      this.temporalDistanceMax = Math.max(0.01, Number(settings.maximumPixels));
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'zeroPolicy')) {
      this.temporalZeroPolicy = settings.zeroPolicy;
    }
    if (Object.prototype.hasOwnProperty.call(settings, 'missingPolicy')) {
      this.temporalMissingPolicy = settings.missingPolicy;
    }
    const constraintConfigurationChanged =
      previous.mode !== this.temporalDistanceMode ||
      previous.interpretation !== this.temporalDistanceInterpretation ||
      previous.pixelsPerUnit !== this.temporalPixelsPerUnit ||
      previous.missingPolicy !== this.temporalMissingPolicy;
    if (!constraintConfigurationChanged) return;

    if (previous.xMode && !this.temporalXMode) {
      this._applyTemporalXTargets(this.nodes);
      this._applyRootLock();
    }
    this._applyTemporalLinkTargets(this.links);
    if (this.temporalXMode) this._applyTemporalXTargets(this.nodes);
    this._refreshTemporalConstraints();
    if (this.temporalDistanceMode || this.temporalXMode) {
      this.geometricConstraintSolver.solve(this.nodes);
    }
    this._configureSimulationLinkForce();
    this.simulation?.alpha(0.3).restart();
    this._onTick();
  }

  _applyTemporalLinkTargets(links = []) {
    if (!this.temporalDistanceMode) {
      for (const link of links) {
        delete link.temporalTargetDistance;
        delete link.temporalResolution;
        delete link.temporalUnresolved;
      }
      return;
    }
    const binding = {
      ...TEMPORAL_DISTANCE_BINDING,
      sourceSelection: {
        ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
        interpretation: this.temporalDistanceInterpretation,
      },
    };
    for (const link of links) {
      const sourceId = link.sourceId || (typeof link.source === 'object' ? link.source.id : link.source);
      const targetId = link.targetId || (typeof link.target === 'object' ? link.target.id : link.target);
      const parentNode = this.nodes.find(node => node.id === sourceId);
      const childNode = this.nodes.find(node => node.id === targetId);
      const resolved = resolveNodeLinkTemporalDistance({
        parentId: sourceId,
        childId: targetId,
        parentNodeAgeMa: parentNode?.age_ma,
        childNodeAgeMa: childNode?.age_ma,
        nodeMetrics: this.nodeMetricsData,
        reconciliation: this.temporalReconciliationData,
        divergenceData: this.divergenceData,
        sourceNodeMap: this.sourceNodeMap,
        binding,
      });
      link.temporalResolution = resolved;
      if (resolved.result) {
        if (resolved.result.unit === 'unverified_source_units'
          && resolved.interpretation?.kind === 'conditional_position') {
          if (Number.isFinite(resolved.result.parentValue)) {
            if (parentNode) {
              parentNode.temporalConditionalPosition = resolved.result.parentValue;
            }
          }
          if (Number.isFinite(resolved.result.childValue)) {
            if (childNode) {
              childNode.temporalConditionalPosition = resolved.result.childValue;
            }
          }
        }
        const target = resolved.result.value * this.temporalPixelsPerUnit;
        if (Number.isFinite(target)) {
          link.temporalTargetDistance = target;
          link.temporalUnresolved = false;
        } else {
          link.temporalTargetDistance = null;
          link.temporalUnresolved = true;
        }
      } else {
        link.temporalTargetDistance = null;
        link.temporalUnresolved = true;
      }
    }
  }

  _refreshTemporalConstraints() {
    if (!this.geometricConstraintSolver) {
      this.geometricConstraintSolver = new GeometricConstraintSolver();
    }
    const constraints = [];
    if (this.temporalDistanceMode) {
      constraints.push(...(this.links || []).map(link => {
          const unresolved = link.temporalUnresolved || !Number.isFinite(link.temporalTargetDistance);
          const resolution = link.temporalResolution;
          const sourceId = link.sourceId || (typeof link.source === 'object' ? link.source.id : link.source);
          const targetId = link.targetId || (typeof link.target === 'object' ? link.target.id : link.target);
          return {
            id: `rigidDistance:${sourceId}:${targetId}`,
            type: 'rigidDistance',
            source: typeof link.source === 'object' ? link.source : undefined,
            target: typeof link.target === 'object' ? link.target : undefined,
            sourceId,
            targetId,
            targetLength: unresolved ? null : link.temporalTargetDistance,
            resolvedTemporalDifference: resolution?.result?.value ?? null,
            temporalUnit: resolution?.result?.unit ?? resolution?.diagnostic?.unit ?? null,
            pixelsPerTemporalUnit: this.temporalPixelsPerUnit,
            treeMaintenanceEligible: Boolean(
              resolution?.result
              && Number.isFinite(link.temporalTargetDistance)
            ),
            status: unresolved ? 'unresolved' : 'constrained',
            reason: unresolved
              ? resolution?.diagnostic?.reason || 'No eligible selected temporal distance is available.'
              : null,
          };
        }));
    }
    if (this.temporalXMode) {
      constraints.push(...this.nodes.map(node => {
        const resolution = node.temporalXResolution;
        const unresolved = node.temporalXUnresolved
          || !Number.isFinite(node.temporalTargetX);
        return {
          id: `fixedX:${node.id}`,
          type: 'fixedX',
          node,
          nodeId: node.id,
          targetX: unresolved ? null : node.temporalTargetX,
          resolvedTemporalValue: resolution?.result?.value ?? null,
          interpretation: resolution?.result?.interpretation
            ?? resolution?.interpretation?.kind
            ?? this.temporalDistanceInterpretation,
          provenance: {
            inputSourceRefs: resolution?.interpretation?.inputSourceRefs || [],
            mappingRefs: resolution?.interpretation?.mappingRefs || [],
            qualification: resolution?.interpretation?.qualification || null,
          },
          referenceTime: this.temporalXReferenceTime,
          pixelsPerTemporalUnit: this.temporalPixelsPerUnit,
          xOrigin: this.temporalXAxisOrigin,
          status: unresolved ? 'unresolved' : 'constrained',
          reason: unresolved
            ? resolution?.diagnostic?.reason || 'No eligible selected temporal position is available.'
            : null,
        };
      }));
    }
    /* constraints are rebuilt together so rigid-edge and fixed-X conflicts are diagnosed. */
    this.geometricConstraintSolver.setConstraints(constraints);
  }

  _applyTemporalXTargets(nodes = []) {
    if (!this.temporalXMode) {
      for (const node of nodes) {
        delete node.temporalTargetX;
        delete node.temporalXResolution;
        delete node.temporalXUnresolved;
        node.temporalXMissing = false;
        if (Object.prototype.hasOwnProperty.call(node, 'preTemporalXPin')) {
          node.fx = node.preTemporalXPin;
          delete node.preTemporalXPin;
        }
      }
      return;
    }
    const binding = {
      ...TEMPORAL_DISTANCE_BINDING,
      sourceSelection: {
        ...TEMPORAL_DISTANCE_BINDING.sourceSelection,
        interpretation: this.temporalDistanceInterpretation,
      },
    };
    for (const node of nodes) {
      const resolution = resolveNodeTemporalPosition({
        nodeId: node.id,
        nodeAgeMa: node.age_ma,
        nodeMetrics: this.nodeMetricsData,
        reconciliation: this.temporalReconciliationData,
        divergenceData: this.divergenceData,
        sourceNodeMap: this.sourceNodeMap,
        binding,
      });
      node.temporalXResolution = resolution;
      if (resolution.result) {
        const targetX = this.temporalXAxisOrigin
          + (this.temporalXReferenceTime - resolution.result.value)
          * this.temporalPixelsPerUnit;
        node.temporalTargetX = Number.isFinite(targetX) ? targetX : null;
        node.temporalXUnresolved = !Number.isFinite(targetX);
        if (!node.temporalXUnresolved) {
          if (!Object.prototype.hasOwnProperty.call(node, 'preTemporalXPin')) {
            node.preTemporalXPin = Number.isFinite(node.fx) ? node.fx : null;
          }
          node.fx = null;
        }
      } else {
        node.temporalTargetX = null;
        node.temporalXUnresolved = true;
      }
      node.temporalXMissing =
        Boolean(this.temporalXMode) && Boolean(node.temporalXUnresolved);
    }
  }

  _getTemporalXTarget(nodeId) {
    if (!this.temporalXMode) return null;
    const node = this.nodes.find(candidate => candidate.id === nodeId);
    return Number.isFinite(node?.temporalTargetX) ? node.temporalTargetX : null;
  }

  getTimeLockedXDiagnostics() {
    if (!this.temporalXMode) {
      return {
        tolerance: this.geometricConstraintSolver.tolerance,
        totalEligibleNodeCount: 0,
        constrainedNodeCount: 0,
        unresolvedNodeCount: 0,
        satisfiedNodeCount: 0,
        unsatisfiedNodeCount: 0,
        maximumCoordinateError: 0,
        nodes: [],
      };
    }
    return this.geometricConstraintSolver.getFixedXDiagnostics();
  }

  getGeometricConstraintDiagnostics() {
    return this.geometricConstraintSolver.getCombinedDiagnostics();
  }

  getTemporalConstraintDiagnostics() {
    if (!this.temporalDistanceMode) {
      return {
        tolerance: this.geometricConstraintSolver.tolerance,
        iterations: this.geometricConstraintSolver.iterations,
        constrainedEdgeCount: 0,
        unresolvedEdgeCount: 0,
        satisfiedConstraintCount: 0,
        unsatisfiedConstraintCount: 0,
        maximumError: 0,
        representativeErrors: [],
        edges: [],
      };
    }
    return this.geometricConstraintSolver.getRigidDistanceDiagnostics();
  }

  _getLinkDistanceAccessor() {
    return this.linkDistance;
  }

  setManyBodyParameters({ distanceMin, distanceMax, theta }) {
    const previous = {
      distanceMin: this.chargeDistanceMin,
      distanceMax: this.chargeDistanceMax,
      theta: this.chargeTheta,
    };
    if (Number.isFinite(distanceMin)) this.chargeDistanceMin = Math.max(0, distanceMin);
    if (Number.isFinite(distanceMax)) {
      this.chargeDistanceMax = Math.max(this.chargeDistanceMin, distanceMax);
    }
    if (Number.isFinite(theta)) this.chargeTheta = Math.max(0, Math.min(1, theta));
    if (previous.distanceMin === this.chargeDistanceMin
      && previous.distanceMax === this.chargeDistanceMax
      && previous.theta === this.chargeTheta) return;
    const force = this.simulation?.force('charge');
    if (force) {
      force
        .distanceMin(this.chargeDistanceMin)
        .distanceMax(this.chargeDistanceMax)
        .theta(this.chargeTheta);
      this.simulation.alpha(0.3).restart();
    }
  }

  setCollisionParameters({ radiusInternal, radiusLeaf, strength }) {
    const previous = {
      radiusInternal: this.collisionRadiusInternal,
      radiusLeaf: this.collisionRadiusLeaf,
      strength: this.collisionStrength,
    };
    if (Number.isFinite(radiusInternal)) this.collisionRadiusInternal = Math.max(0, radiusInternal);
    if (Number.isFinite(radiusLeaf)) this.collisionRadiusLeaf = Math.max(0, radiusLeaf);
    if (Number.isFinite(strength)) this.collisionStrength = Math.max(0, Math.min(1, strength));
    if (previous.radiusInternal === this.collisionRadiusInternal
      && previous.radiusLeaf === this.collisionRadiusLeaf
      && previous.strength === this.collisionStrength) return;
    const force = this.simulation?.force('collision');
    if (force) {
      force
        .radius(d => d.type === 'terminal'
          ? this.collisionRadiusLeaf
          : this.collisionRadiusInternal)
        .strength(this.collisionStrength);
      this.simulation.alpha(0.3).restart();
    }

  }

  setSpawnParameters({ minimum, maximum }) {
    const min = Number(minimum);
    const max = Number(maximum);
    if (!Number.isFinite(min) || min < 0) {
      throw new RangeError('Minimum spawn displacement must be a finite non-negative value.');
    }
    if (!Number.isFinite(max) || max < min || max === 0) {
      throw new RangeError('Maximum spawn displacement must be greater than or equal to minimum and greater than zero.');
    }
    this.spawnDisplacementMin = min;
    this.spawnDisplacementMax = max;
  }

  /**
   * Link strength for d3.forceLink().strength(): a per-link accessor when the
   * root-proximity or age modifiers are active, otherwise the scalar base strength.
   * @private
   */
  _getLinkStrengthAccessor(strength) {
    if (this.temporalDistanceMode) {
      return () => 0;
    }
    if (this.currentRootLinkStrength > 0 || this.currentAgeLinkStrength > 0) {
      return link => this._computePerLinkStrength(
        link,
        strength,
        this.currentRootLinkStrength,
        this.currentAgeLinkStrength
      );
    }
    return strength;
  }

  /**
   * Set root-proximity link strength modifier.
   * Strengthens edges near the root; affects parent-child pulling.
   *
   * @param {number} value - UI value (0-100), converted to internal 0-10
   */
  setRootLinkStrength(value) {
    // Store the raw UI value (0-1000) for use in _computePerLinkStrength
    // Conversion to internal 0-10 happens in _computePerLinkStrength via /100
    this.currentRootLinkStrength = value;
    if (this.simulation) {
      // Recompute link force with new modifier
      this.setLinkStrength(this.currentLinkStrength);
    }
  }

  /**
   * Set age-based link strength modifier.
   * Adds strength based on divergence age (Ma), normalized by age/100.
   * Formula: ageContribution = (ageLinkStrength / 1000) * (divergenceAgeMa / 100)
   *
   * @param {number} value - UI coefficient 0-100 (produces scaled age contribution)
   */
  setAgeLinkStrength(value) {
    this.currentAgeLinkStrength = value;
    if (this.simulation) {
      // Recompute link force with new modifier
      this.setLinkStrength(this.currentLinkStrength);
    }
  }

  /**
   * Reset the view to initial zoom/pan.
   */
  resetView() {
    if (this.svg && this.zoom) {
      this.svg.transition()
        .duration(750)
        .call(this.zoom.transform, d3.zoomIdentity
          .translate(this.options.width / 2, this.options.height / 2)
          .scale(1));
    }
  }

  getViewportTransform() {
    if (!this.svg) return null;
    const transform = d3.zoomTransform(this.svg.node());
    return { x: transform.x, y: transform.y, k: transform.k };
  }

  setViewportTransform(transform) {
    if (!this.svg || !this.zoom || !transform) return;
    const next = d3.zoomIdentity
      .translate(transform.x, transform.y)
      .scale(transform.k);
    this.svg.call(this.zoom.transform, next);
  }

  focusOnNode(nodeId, scale = 1) {
    if (!this.svg || !this.zoom) return false;
    const node = this.nodes.find(item => item.id === nodeId);
    if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      return false;
    }
    const k = Math.max(0.05, Number(scale) || 1);
    this.setViewportTransform({
      x: (this.options.width / 2) - (node.x * k),
      y: (this.options.height / 2) - (node.y * k),
      k,
    });
    return true;
  }

  /**
   * Handle window resize.
   */
  handleResize(width, height) {
    this.options.width = width;
    this.options.height = height;

    if (this.svg) {
      this.svg
        .attr('width', width)
        .attr('height', height);
    }

    if (this.simulation) {
      this.simulation.force('center', d3.forceCenter(width / 2, height / 2));
      this.simulation.alpha(0.3).restart();
    }
  }

  /**
   * Update edge thickness without rebuilding the graph.
   */
  setEdgeThickness(thickness) {
    this.edgeThickness = thickness;
    if (this.linkElements) {
      this.linkElements.attr('stroke-width', thickness);
    }
  }

  /**
   * Update node circle size without resetting positions or selection.
   */
  setNodeCircleSize(scale) {
    this.nodeCircleScale = scale;
    if (this.nodeCircles) {
      this.nodeCircles.attr('r', d => this._getNodeCircleRadius(d));
    }
    // Also update silhouette sizes (3x node circle for visibility)
    if (this.g) {
      this.g.selectAll('image.silhouette')
        .attr('width', d => this._getNodeCircleRadius(d) * 3)
        .attr('height', d => this._getNodeCircleRadius(d) * 3)
        .attr('x', d => -this._getNodeCircleRadius(d) * 1.5 + this.silhouetteXOffset)
        .attr('y', d => -this._getNodeCircleRadius(d) * 1.5 + this.silhouetteYOffset);
    }
  }

  /**
   * Update graph font size without resetting positions or selection.
   */
  setGraphFontSize(sizePixels) {
    this.fontSizeBase = sizePixels;
    if (this.labelElements) {
      this.labelElements.attr('font-size', `${sizePixels}px`);
    }
    if (this.scientificLabelElements) {
      this.scientificLabelElements.attr('font-size', `${sizePixels}px`);
    }
    if (this.nodeDateLabels) {
      this.nodeDateLabels.attr('font-size', `${sizePixels * 0.75}px`);
    }
  }

  /**
   * Set horizontal offset for silhouettes (in pixels).
   */
  setSilhouetteXOffset(offsetPixels) {
    this.silhouetteXOffset = offsetPixels;
    // Immediately update silhouettes without waiting for simulation tick
    this._updateSilhouettesImmediate();
  }

  /**
   * Set vertical offset for silhouettes (in pixels).
   */
  setSilhouetteYOffset(offsetPixels) {
    this.silhouetteYOffset = offsetPixels;
    // Immediately update silhouettes without waiting for simulation tick
    this._updateSilhouettesImmediate();
  }

  /**
   * Set silhouette size as a percentage of default (100 = 5x node radius).
   */
  setSilhouetteSize(sizePercent) {
    this.silhouetteSizePercent = Math.max(30, Math.min(300, sizePercent));
    // Immediately update silhouettes without waiting for simulation tick
    this._updateSilhouettesImmediate();
  }

  /**
   * Set silhouette opacity (0-1).
   */
  setSilhouetteOpacity(opacity) {
    this.silhouetteOpacity = Math.max(0, Math.min(1, opacity));
    // Immediately update silhouettes without waiting for simulation tick
    this._updateSilhouettesImmediate();
  }

  /**
   * Set silhouette grayscale amount (0-100, 0=black, 50=gray, 100=white).
   */
  setSilhouetteGrayscale(grayscale) {
    this.silhouetteGrayscale = Math.max(0, Math.min(100, grayscale));
    // Immediately update silhouettes without waiting for simulation tick
    this._updateSilhouettesImmediate();
  }

  /**
   * Generate CSS filter string for silhouette grayscale.
   * At 0%, the image is fully black (saturate 0%, brightness 0%).
   * At 50%, the image is medium gray (saturate 0%, brightness 50%).
   * At 100%, the image is fully white (saturate 0%, brightness 100%).
   * @private
   */
  _getSilhouetteGrayscaleFilter(grayscalePercent) {
    if (grayscalePercent === 50) {
      // Middle gray: desaturate and set to 50% brightness
      return 'grayscale(100%) brightness(0.5)';
    } else if (grayscalePercent < 50) {
      // Darker: interpolate from black (0%) to gray (50%)
      const brightness = grayscalePercent / 50;  // 0 to 1
      return `grayscale(100%) brightness(${brightness})`;
    } else {
      // Lighter: interpolate from gray (50%) to white (100%)
      const brightness = grayscalePercent / 100;  // 0.5 to 1
      return `grayscale(100%) brightness(${brightness})`;
    }
  }

  /**
   * Toggle display of node date labels.
   *
   * Note: This controls label visibility only. Divergence data is passed during
   * construction (divergenceData option) and is independent of this toggle.
   * The divergence data is used for force calculations regardless of label visibility.
   *
   * @param {boolean} show - Whether to show date labels
   * @param {Object} divergenceData - (Optional) If provided, store this as the current data
   */
  setShowNodeDates(show, divergenceData) {
    this.showNodeDates = show;

    // If new divergence data is provided, update it
    // (For backward compatibility with existing code that passes data here)
    if (divergenceData) {
      this.divergenceData = divergenceData;
    }

    this._renderDateLabels();
  }

  setTaxonomyCorrespondenceData(correspondenceData) {
    this.taxonomyCorrespondenceData = correspondenceData || null;
    this._renderTaxonomyLabels();
    this._renderDateLabels();
  }

  setTerminalTaxonomyData(terminalTaxonomyData) {
    this.terminalTaxonomyData = terminalTaxonomyData || null;
  }

  setTaxonomicTreatmentContext({
    taxonomicConceptData,
    nodeTaxonomicTreatmentData,
    alternativeClassificationData,
    taxonomyMappingData,
  } = {}) {
    this.taxonomicConceptData = taxonomicConceptData || null;
    this.nodeTaxonomicTreatmentData = nodeTaxonomicTreatmentData || null;
    this.alternativeClassificationData = alternativeClassificationData || null;
    this.taxonomyMappingData = taxonomyMappingData || null;
  }

  resolveNodeTaxonomicTreatment(nodeId) {
    const node = (this.nodes || []).find(candidate => candidate.id === nodeId)
      || null;
    return resolveNodeTaxonomicTreatment(nodeId, {
      nodeType: node?.type,
      taxonId: node?.taxonId,
      terminalClassifications: this.terminalTaxonomyData,
      correspondenceEvidence: this.taxonomyCorrespondenceData,
      mapping: this.taxonomyMappingData,
      taxonomicConceptData: this.taxonomicConceptData,
      nodeTaxonomicTreatmentData: this.nodeTaxonomicTreatmentData,
      alternativeClassificationData: this.alternativeClassificationData,
    });
  }

  setTemporalContext({ nodeMetrics, reconciliation, divergenceData, sourceNodeMap }) {
    this.nodeMetricsData = nodeMetrics || null;
    this.temporalReconciliationData = reconciliation || null;
    this.sourceNodeMap = sourceNodeMap || this.sourceNodeMap;
    if (divergenceData) this.divergenceData = divergenceData;
    this._renderDateLabels();
  }

  setShowTaxonomyLabels(show) {
    this.showTaxonomyLabels = Boolean(show);
    this._renderTaxonomyLabels();
    this._renderCompressedSegmentLabels();
  }

  setReducedTreeMode(show, context = {}) {
    this.showReducedTree = Boolean(show);
    if (Object.keys(context).length > 0) {
      this.reducedProjectionContext = context;
    }

    if (!this.showReducedTree) {
      this.reducedProjection = null;
      this.updateVisibility(
        this.lastVisibleNodeIds,
        this.fullAllNodes,
        this.fullAllLinks,
        this.fullAbbreviatedLinks
      );
      return;
    }

    this.updateVisibility(
      this.lastVisibleNodeIds,
      this.fullAllNodes,
      this.fullAllLinks,
      this.fullAbbreviatedLinks
    );
  }

  /**
   * Set the font size for node date labels independently.
   * @param {number} sizePixels - Font size in pixels (6-16)
   */
  setNodeDateFontSize(sizePixels) {
    sizePixels = Math.max(6, Math.min(16, parseInt(sizePixels)));
    this.nodeDateFontSize = sizePixels;
    this._updateNodeDateFontSize();
  }

  /**
   * Update font size of all node date labels.
   * @private
   */
  _updateNodeDateFontSize() {
    if (this.nodeDateLabels) {
      this.nodeDateLabels.attr('font-size', `${this.nodeDateFontSize}px`);
    }
  }

  /**
   * Toggle display of ancestral node labels.
   */
  setShowAncestralLabels(show, hypothesisData, phyloGraph) {
    this.showAncestralLabels = show;
    this.hypothesisData = hypothesisData;

    // If a different graph is supplied, adopt it
    if (phyloGraph && phyloGraph !== this.phyloGraph) {
      this._initializeGraphAndCache(phyloGraph);
    }

    this._renderAncestralLabels();
  }

  /**
   * Compute depth (distance from root) for each visualization node.
   * Depth is the number of edges from root to this node.
   *
   * @returns {Object} Map of nodeId to depth
   * @private
   */
  _computeNodeDepths() {
    const depths = {};

    if (!this.rootNodeId) {
      console.warn('[ForceDirectedVisualization] No root node set; cannot compute depths');
      return depths;
    }

    // BFS from root to assign depths
    const queue = [[this.rootNodeId, 0]];
    const visited = new Set([this.rootNodeId]);
    depths[this.rootNodeId] = 0;

    while (queue.length > 0) {
      const [nodeId, depth] = queue.shift();
      const vizNode = this.nodes.find(n => n.id === nodeId);

      if (!vizNode) continue;

      // For each child of this node (in visualization links),
      // find the next depth level
      const childLinks = this.links.filter(l =>
        (typeof l.source === 'object' ? l.source.id : l.source) === nodeId
      );

      for (const link of childLinks) {
        const childId = typeof link.target === 'object' ? link.target.id : link.target;

        if (!visited.has(childId)) {
          visited.add(childId);
          depths[childId] = depth + 1;
          queue.push([childId, depth + 1]);
        }
      }
    }

    return depths;
  }

  /**
   * Get diagnostic information about asset loading for a specific taxon.
   * @param {string} taxonId - The taxon ID to check
   * @returns {Object|null} Asset metadata or null if not found
   */
  getAssetDiagnostics(taxonId) {
    return this.assetMetadata?.[taxonId] || null;
  }

  /**
   * Apply or release the root position lock.
   * @private
   */
  _applyRootLock() {
    const root = this.nodes.find(node => node.id === this.rootNodeId);
    if (!root) return;

    if (this.lockRootPosition) {
      root.fx = this.temporalXMode ? null : root.x;
      root.fy = root.y;
      root.vx = 0;
      root.vy = 0;
    } else {
      root.fx = null;
      root.fy = null;
    }
  }

  /**
   * Set whether the root is locked in place.
   * @param {boolean} locked - True to lock the root, false to release it
   */
  setRootLocked(locked) {
    this.lockRootPosition = Boolean(locked);
    this._applyRootLock();

    // If wind is active, update it to reflect the new root participation
    if (this.windStrength > 0) {
      this._updateWindForce();
    }

    if (this.simulation) {
      this.simulation.alpha(0.3).restart();
    }
  }

  /**
   * Set velocity decay (friction). Higher values damp node motion faster; lower values let
   * nodes keep momentum. Applied to the existing simulation without recreating it.
   * @param {number} decay - D3 velocityDecay (0-1, clamped)
   */
  setVelocityDecay(decay) {
    const value = Number(decay);
    if (!Number.isFinite(value)) return;
    const clamped = Math.max(0, Math.min(1, value));
    if (clamped === this.velocityDecay) return;
    this.velocityDecay = clamped;
    if (this.simulation) {
      this.simulation.velocityDecay(this.velocityDecay).alpha(0.3).restart();
    }
  }

  /**
   * Set alpha decay (cooling rate). Higher values make the simulation settle and stop
   * sooner; lower values keep it active longer. Applied to the existing simulation.
   * @param {number} decay - D3 alphaDecay (0-1, clamped)
   */
  setAlphaDecay(decay) {
    const value = Number(decay);
    if (!Number.isFinite(value)) return;
    const clamped = Math.max(0, Math.min(1, value));
    if (clamped === this.alphaDecay) return;
    this.alphaDecay = clamped;
    if (this.simulation) {
      this.simulation.alphaDecay(this.alphaDecay).alpha(0.3).restart();
    }
  }

  /**
   * Set the wind direction in degrees.
   * 0° = right, 90° = down, 180° = left, 270° = up
   * @param {number} degrees - Wind direction (0-360)
   */
  setWindDirection(degrees) {
    this.windDirection = ((Number(degrees) % 360) + 360) % 360;
    this._updateWindForce();
  }

  /**
   * Set the wind strength.
   * Wind strength is in the range 0-2000 (UI).
   * @param {number} strength - Wind strength (0-2000, clamped)
   */
  setWindStrength(strength) {
    this.windStrength = Math.max(0, Math.min(2000, Number(strength)));
    this._updateWindForce();
  }

  /**
   * Update or register the wind force in the D3 simulation.
   *
   * Wind applies constant directional acceleration independently of simulation alpha,
   * ensuring it remains active even as the simulation cools.
   *
   * Conversion: UI range 0-2000 → force magnitude 0-1.0
   * Formula: magnitude = (windStrength / 2000)
   * This produces the same max magnitude (1.0) as the previous 0-100 UI range with /100 conversion.
   *
   * Root participation:
   * - If lockRootPosition is true: root is excluded from wind (remains pinned)
   * - If lockRootPosition is false: root participates in wind like other nodes
   *
   * When wind strength is zero, the force is removed and alphaTarget is cleared to allow
   * normal simulation cooling.
   *
   * @private
   */
  _updateWindForce() {
    if (!this.simulation) return;

    if (this.windStrength === 0) {
      // Wind disabled: remove force and restore normal simulation cooling
      this.simulation.force('wind', null);
      this.simulation.alphaTarget(0);  // Allow simulation to cool naturally
      this.windForce = null;
      return;
    }

    // Wind enabled: create directional force
    const radians = this.windDirection * Math.PI / 180;
    const forceX = Math.cos(radians);
    const forceY = Math.sin(radians);
    const magnitude = this.windStrength / 2000;  // Convert UI 0-2000 to force magnitude 0-1

    this.windForce = () => {
      for (const node of this.nodes) {
        // Exclude root only if it is locked in place.
        // If root is unlocked, it participates in wind like other nodes.
        if (node.id === this.rootNodeId && this.lockRootPosition) {
          continue;
        }

        node.vx += forceX * magnitude;
        node.vy += forceY * magnitude;
      }
    };

    this.simulation.force('wind', this.windForce);
    // Keep simulation running while wind is active.
    // Use a small alphaTarget to maintain gentle cooling while wind persists.
    this.simulation.alphaTarget(0.1);
    this.simulation.alpha(0.3).restart();
  }

  /**
   * Render the graph-paper grid as the first element in this.g.
   * The grid participates in zoom/pan transforms and covers a large range
   * to avoid visible edges when panning.
   * @private
   */
  _renderGrid() {
    // Remove existing grid if present
    this.g.selectAll('g.grid-container').remove();

    if (!this.showGrid) {
      this.gridElement = null;
      return;
    }

    // Create a grid container group as the first child of this.g
    this.gridElement = this.g
      .insert('g', ':first-child')
      .attr('class', 'grid-container')
      .attr('opacity', this.gridOpacity);

    // Draw grid lines using explicit SVG rendering for fine control
    // Large range covers panned and zoomed viewports
    const range = 5000;

    // Draw vertical grid lines
    for (let x = -range; x <= range; x += this.gridSpacing) {
      let lineWidth = this.gridMinorLineWidth;

      // Determine if this is a medium (every 5th) or major (every 10th) line
      const lineIndex = Math.round(x / this.gridSpacing);
      if (lineIndex % 10 === 0) {
        lineWidth = this.gridMajorLineWidth;
      } else if (lineIndex % 5 === 0) {
        lineWidth = this.gridMediumLineWidth;
      }

      this.gridElement.append('line')
        .attr('class', `grid-line grid-line-${lineIndex % 10 === 0 ? 'major' : lineIndex % 5 === 0 ? 'medium' : 'minor'}`)
        .attr('x1', x)
        .attr('y1', -range)
        .attr('x2', x)
        .attr('y2', range)
        .attr('stroke', '#45a9c2')
        .attr('stroke-width', lineWidth);
    }

    // Draw horizontal grid lines
    for (let y = -range; y <= range; y += this.gridSpacing) {
      let lineWidth = this.gridMinorLineWidth;

      const lineIndex = Math.round(y / this.gridSpacing);
      if (lineIndex % 10 === 0) {
        lineWidth = this.gridMajorLineWidth;
      } else if (lineIndex % 5 === 0) {
        lineWidth = this.gridMediumLineWidth;
      }

      this.gridElement.append('line')
        .attr('class', `grid-line grid-line-${lineIndex % 10 === 0 ? 'major' : lineIndex % 5 === 0 ? 'medium' : 'minor'}`)
        .attr('x1', -range)
        .attr('y1', y)
        .attr('x2', range)
        .attr('y2', y)
        .attr('stroke', '#4a9fb5')
        .attr('stroke-width', lineWidth);
    }
  }

  /**
   * Update grid appearance (spacing, line widths, opacity).
   * Called when any grid setting changes.
   * @private
   */
  _updateGridAppearance() {
    if (!this.gridElement) return;

    // Update all minor grid lines (scoped to this visualization's grid)
    this.gridElement.selectAll('line.grid-line-minor')
      .attr('stroke-width', this.gridMinorLineWidth);

    // Update all medium grid lines (scoped to this visualization's grid)
    this.gridElement.selectAll('line.grid-line-medium')
      .attr('stroke-width', this.gridMediumLineWidth);

    // Update all major grid lines (scoped to this visualization's grid)
    this.gridElement.selectAll('line.grid-line-major')
      .attr('stroke-width', this.gridMajorLineWidth);

    // Update opacity of the grid container
    this.gridElement.attr('opacity', this.gridOpacity);
  }

  /**
   * Set whether the grid is visible.
   * When disabling, hides the grid without removing it.
   * When enabling, shows the grid or re-renders if needed.
   * @param {boolean} show - Whether to show the grid
   */
  setShowGrid(show) {
    this.showGrid = Boolean(show);

    if (this.showGrid) {
      // If grid doesn't exist, render it
      if (!this.gridElement) {
        this._renderGrid();
      } else {
        // If it exists, just show it
        this.gridElement.style('display', null);
      }
    } else {
      // Hide the grid without removing or regenerating
      if (this.gridElement) {
        this.gridElement.style('display', 'none');
      }
    }
  }

  /**
   * Set the spacing between minor grid lines.
   * @param {number} spacing - Distance in pixels
   */
  setGridSpacing(spacing) {
    this.gridSpacing = Math.max(10, Math.min(200, Number(spacing)));
    // Re-render the entire grid when spacing changes
    this._renderGrid();
  }

  /**
   * Set the width of minor grid lines.
   * @param {number} width - Stroke width in pixels
   */
  setGridMinorLineWidth(width) {
    this.gridMinorLineWidth = Math.max(0.25, Math.min(5, Number(width)));
    this._updateGridAppearance();
  }

  /**
   * Set the width of medium grid lines (every 5th).
   * @param {number} width - Stroke width in pixels
   */
  setGridMediumLineWidth(width) {
    this.gridMediumLineWidth = Math.max(0.25, Math.min(5, Number(width)));
    this._updateGridAppearance();
  }

  /**
   * Set the width of major grid lines (every 10th).
   * @param {number} width - Stroke width in pixels
   */
  setGridMajorLineWidth(width) {
    this.gridMajorLineWidth = Math.max(0.25, Math.min(5, Number(width)));
    this._updateGridAppearance();
  }

  /**
   * Set the opacity of all grid lines.
   * @param {number} opacity - Opacity value (0-1)
   */
  setGridOpacity(opacity) {
    this.gridOpacity = Math.max(0, Math.min(1, Number(opacity)));
    this._updateGridAppearance();
  }

  /**
   * Set hover highlight circle size.
   * @param {number} size - Radius in pixels
   */
  setHoverHighlightSize(size) {
    this.hoverHighlightSize = Math.max(0, Math.min(200, Number(size)));
    this._updateHoveredHighlightCircleSize();
  }

  setTaxonomySpeciesHoverHighlightSize(size) {
    this.taxonomySpeciesHoverHighlightSize = Math.max(
      0,
      Math.min(200, Number(size))
    );
    this._updateHoveredHighlightCircleSize();
  }

  setTaxonomyAncestorHoverHighlightSize(size) {
    this.taxonomyAncestorHoverHighlightSize = Math.max(
      0,
      Math.min(200, Number(size))
    );
    this._updateHoveredHighlightCircleSize();
  }

  /**
   * Set hover highlight X offset.
   * @param {number} offset - X offset in pixels
   */
  setHoverHighlightXOffset(offset) {
    this.hoverHighlightXOffset = Math.max(-50, Math.min(50, Number(offset)));
    // Position will be updated on next tick if hovering
  }

  /**
   * Set hover highlight Y offset.
   * @param {number} offset - Y offset in pixels
   */
  setHoverHighlightYOffset(offset) {
    this.hoverHighlightYOffset = Math.max(-50, Math.min(50, Number(offset)));
    // Position will be updated on next tick if hovering
  }

  /**
   * Set hover highlight opacity.
   * @param {number} opacity - Opacity as percentage (0-100)
   */
  setHoverHighlightOpacity(opacity) {
    this.hoverHighlightOpacity = Math.max(0, Math.min(100, Number(opacity))) / 100;
    // Opacity will be applied on next hover
  }

  /**
   * Set vertical offset for text backgrounds.
   * @param {number} offset - Vertical offset in pixels
   */
  setTextBackgroundYOffset(offset) {
    this.textBackgroundYOffset = Number(offset);
    this._onTick();
  }

  /**
   * Set text background rectangle height multiplier.
   * @param {number} height - Height multiplier (0.5-2.0)
   */
  setTextBackgroundHeight(height) {
    this.textBackgroundHeight = Math.max(0.5, Math.min(2.0, Number(height)));
    // Backgrounds are updated on next render
    this._renderLabels();
    this._renderDateLabels();
    this._renderAncestralLabels();
    this._renderRootLabel();
  }

  setSilhouetteShadowEnabled(enabled) {
    this.silhouetteShadowEnabled = Boolean(enabled);
    // Shadows are updated on next tick or re-render
  }

  /**
   * Set silhouette shadow X offset.
   * @param {number} offset - X offset in pixels
   */
  setSilhouetteShadowXOffset(offset) {
    this.silhouetteShadowXOffset = Math.max(-20, Math.min(20, Number(offset)));
    // Position will be updated on next tick
  }

  /**
   * Set silhouette shadow Y offset.
   * @param {number} offset - Y offset in pixels
   */
  setSilhouetteShadowYOffset(offset) {
    this.silhouetteShadowYOffset = Math.max(-20, Math.min(20, Number(offset)));
    // Position will be updated on next tick
  }

  /**
   * Set silhouette shadow opacity.
   * @param {number} opacity - Opacity (0-1)
   */
  setSilhouetteShadowOpacity(opacity) {
    this.silhouetteShadowOpacity = Math.max(0, Math.min(1, Number(opacity)));
    // Opacity will be updated on next tick
  }

  /**
   * Interpolate between two hex colors.
   * @param {string} color1 - Start color (e.g. '#e8f4f8')
   * @param {string} color2 - End color (e.g. '#ffffff')
   * @param {number} t - Blend factor (0-1; 0 returns color1, 1 returns color2)
   * @returns {string} Interpolated color as hex string
   * @private
   */
  _blendColors(color1, color2, t) {
    t = Math.max(0, Math.min(1, Number(t)));

    // Parse hex colors
    const hex1 = color1.replace('#', '');
    const hex2 = color2.replace('#', '');

    const r1 = parseInt(hex1.substring(0, 2), 16);
    const g1 = parseInt(hex1.substring(2, 4), 16);
    const b1 = parseInt(hex1.substring(4, 6), 16);

    const r2 = parseInt(hex2.substring(0, 2), 16);
    const g2 = parseInt(hex2.substring(2, 4), 16);
    const b2 = parseInt(hex2.substring(4, 6), 16);

    // Interpolate
    const r = Math.round(r1 + (r2 - r1) * t);
    const g = Math.round(g1 + (g2 - g1) * t);
    const b = Math.round(b1 + (b2 - b1) * t);

    // Return as hex
    return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Set the background white level (0-100 blend from light blue to white).
   * @param {number} level - White level (0-100; 0=light blue #e8f4f8, 100=white #ffffff)
   */
  setBackgroundWhiteLevel(level) {
    this.backgroundWhiteLevel = Math.max(0, Math.min(100, Number(level)));

    // Calculate blend factor (0-1)
    const t = this.backgroundWhiteLevel / 100;
    const color = this._blendColors('#e8f4f8', '#ffffff', t);

    // Update SVG background color
    if (this.svg) {
      this.svg.attr('style', `border: 1px solid #ccc; background: ${color};`);
    }
  }

  /**
   * Promote a complete node and all its labels into the foreground layer.
   * Original parent/child positions are recorded for restoration.
   * @private
   */
  _moveNodeTextToForeground(nodeId, nodeGroup) {
    if (!this.foregroundLayer || !nodeGroup || nodeGroup.empty()) return;
    if (nodeGroup.node() === this._hoveredNodeGroup &&
        nodeGroup.node().parentNode === this.foregroundLayer.node()) return;

    this._restoreHoveredNodeFromForeground();

    const rememberAndMove = (element, destination) => {
      const node = element.node();
      if (!node || node.parentNode === destination.node()) return;
      node._foregroundPosition = {
        parent: node.parentNode,
        index: Array.prototype.indexOf.call(node.parentNode.childNodes, node)
      };
      destination.append(() => node);
    };
    const rememberAndMoveMany = (elements, destination) => {
      // Capture every original index before moving any sibling.
      const nodes = elements.map(element => element.node())
        .filter(node => node && node.parentNode !== destination.node());
      nodes.forEach(node => {
        node._foregroundPosition = {
          parent: node.parentNode,
          index: Array.prototype.indexOf.call(node.parentNode.childNodes, node)
        };
      });
      nodes.forEach(node => destination.append(() => node));
    };

    // Node artwork first: circles, marker, silhouette, and silhouette shadow.
    rememberAndMove(nodeGroup, this.foregroundLayer);
    this._hoveredNodeGroup = nodeGroup.node();

    const textSelectors = [
      `text.node-label-common[data-node-id="${nodeId}"]`,
      `text.node-label-scientific[data-node-id="${nodeId}"]`,
      `text.node-date-label[data-node-id="${nodeId}"]`,
      `text.ancestral-label[data-node-id="${nodeId}"]`,
      `text.root-label[data-node-id="${nodeId}"]`
    ];
    const bgSelectors = [
      `rect.node-label-common-bg[data-node-id="${nodeId}"]`,
      `rect.node-label-scientific-bg[data-node-id="${nodeId}"]`,
      `rect.node-date-label-bg[data-node-id="${nodeId}"]`,
      `rect.ancestral-label-bg[data-node-id="${nodeId}"]`,
      `rect.root-label-bg[data-node-id="${nodeId}"]`
    ];

    // Capture all original sibling positions before moving either collection.
    const backgrounds = bgSelectors
      .map(selector => this.g.select(selector))
      .filter(element => !element.empty());
    const texts = textSelectors
      .map(selector => this.g.select(selector))
      .filter(element => !element.empty());

    // Backgrounds follow the node, then text follows backgrounds.
    rememberAndMoveMany(backgrounds, this.foregroundLayer);
    rememberAndMoveMany(texts, this.foregroundLayer);
  }

  _raiseHoverLayers() {
    const highlight = this.hoverHighlightLayer.node();
    const foreground = this.foregroundLayer.node();
    if (highlight.nextSibling === foreground && !foreground.nextSibling) return;
    this.hoverHighlightLayer.raise();
    this.foregroundLayer.raise();
  }

  /**
   * Restore the promoted node and labels to their original DOM positions.
   * @private
   */
  _restoreHoveredNodeFromForeground() {
    if (!this.foregroundLayer) return;

    const elements = Array.from(this.foregroundLayer.node().children)
      .filter(node => node._foregroundPosition);
    const byParent = new Map();

    elements.forEach(node => {
      const { parent, index } = node._foregroundPosition;
      if (!parent || !parent.isConnected) return;
      if (!byParent.has(parent)) byParent.set(parent, []);
      byParent.get(parent).push({ node, index });
    });

    byParent.forEach((entries, parent) => {
      entries.sort((a, b) => a.index - b.index);
      entries.forEach(({ node, index }) => {
        parent.insertBefore(node, parent.childNodes[index] || null);
        delete node._foregroundPosition;
      });
    });

    elements.forEach(node => {
      if (node._foregroundPosition &&
        (!node._foregroundPosition.parent ||
          !node._foregroundPosition.parent.isConnected)) {
        delete node._foregroundPosition;
      }
    });

    this._hoveredNodeGroup = null;
  }

  /**
   * Update visibility to show only specified nodes and their connecting links.
   * Filters visualization nodes/links and updates D3 simulation.
   * Removes all text labels and visual elements for hidden nodes.
   *
   * @param {Set<string>} visibleNodeIds - Set of node IDs that should be visible
   * @param {Array} allNodes - Original complete node list
   * @param {Array} allLinks - Original complete link list
   * @param {Array} abbreviatedLinks - Projection links ({ sourceId, targetId, type: 'abbreviated' })
   * @public
   */
  updateVisibility(visibleNodeIds, allNodes, allLinks, abbreviatedLinks = []) {
    if (!visibleNodeIds) visibleNodeIds = new Set();

    this.lastVisibleNodeIds = new Set(visibleNodeIds);
    this.fullAbbreviatedLinks = abbreviatedLinks;

    // The visualization is initially constructed with only the root visible. Every
    // later interaction receives the complete node set plus the currently visible
    // biological links, so merge those inputs before either display projection uses
    // them. Replacing or retaining the constructor's root-only cache creates a
    // disconnected reduced view after the first expansion.
    const completeNodes = new Map(
      (this.fullAllNodes || []).map(node => [node.id, node])
    );
    for (const node of allNodes) {
      completeNodes.set(node.id, node);
    }
    this.fullAllNodes = [...completeNodes.values()];

    const completeLinks = new Map(
      (this.fullAllLinks || []).map(link => [`${link.sourceId}|${link.targetId}`, link])
    );
    for (const link of allLinks) {
      completeLinks.set(`${link.sourceId}|${link.targetId}`, link);
    }
    this.fullAllLinks = [...completeLinks.values()];

    if (this.showReducedTree && this.reducedProjectionContext) {
      this.reducedProjection = buildReducedGraphProjection(this.reducedProjectionContext);
      const projected = projectVisibleReducedGraph({
        nodes: this.fullAllNodes,
        links: this.fullAllLinks,
        abbreviatedLinks,
        visibleNodeIds,
        reducedProjection: this.reducedProjection,
      });
      visibleNodeIds = projected.visibleNodeIds;
      allNodes = projected.nodes;
      allLinks = projected.links;
      abbreviatedLinks = projected.abbreviatedLinks;
    }

    // Filter nodes to only visible ones
    const filteredNodes = allNodes.filter(n => visibleNodeIds.has(n.id));

    // Filter links to only those between visible nodes
    const filteredLinks = allLinks.filter(l =>
      visibleNodeIds.has(l.sourceId) && visibleNodeIds.has(l.targetId)
    );

    // Merge biological and abbreviated links with endpoints resolved for d3.forceLink()
    const allFilteredLinks = buildSimulationLinks(filteredNodes, filteredLinks, abbreviatedLinks);
    this._applyTemporalLinkTargets(allFilteredLinks);

    initializeNewNodes({
      nodes: filteredNodes,
      canonicalNodes: this.fullAllNodes,
      positionedIds: this.positionedNodeIds,
      getParentId: nodeId => {
        try {
          const graphParent = this.phyloGraph?.getParent?.(nodeId);
          if (graphParent) return graphParent;
        } catch {
          // Fall through to cached visualization topology.
        }
        return this.fullAllNodes.find(node => node.id === nodeId)?.parentId
          || this.fullAllLinks.find(link =>
            (link.targetId || (typeof link.target === 'object' ? link.target.id : link.target)) === nodeId
          )?.sourceId
          || null;
      },
      minimum: this.spawnDisplacementMin,
      maximum: this.spawnDisplacementMax,
      random: this.positionRandom,
      fallback: {
        x: this.options.width / 2,
        y: this.options.height / 2,
      },
    });

    for (const node of filteredNodes) {
      this.applySavedLayoutPosition(node);
    }

    // Update internal references
    this.nodes = filteredNodes;
    this.links = allFilteredLinks;
    this._applyTemporalLinkTargets(this.links);
    this._applyTemporalXTargets(this.nodes);
    this._refreshTemporalConstraints();
    if (this.temporalDistanceMode || this.temporalXMode) {
      this.geometricConstraintSolver.solve(this.nodes);
    }

    // Return the hovered node to its layers so the joins below see (and don't duplicate) it.
    this._restoreHoveredNodeFromForeground();

    // Remove all text labels associated with hidden nodes from all text layers
    if (this.textLayer) {
      // Remove node name labels (common names and scientific names)
      this.textLayer.selectAll('text.node-label-common').data(filteredNodes, d => d.id).exit().remove();
      this.textLayer.selectAll('text.node-label-scientific').data(filteredNodes, d => d.id).exit().remove();
      this.textLayer.selectAll('text.node-date-label').data(filteredNodes.filter(d => d.type === 'internal'), d => d.id).exit().remove();
      this.textLayer.selectAll('text.node-taxonomy-label').data(filteredNodes.filter(d => d.type === 'internal'), d => d.id).exit().remove();
      this.textLayer.selectAll('text.node-label-ancestral').data(filteredNodes.filter(d => d.type === 'internal'), d => d.id).exit().remove();
    }

    // Remove background rectangles for hidden node labels
    if (this.textBackgroundsLayer) {
      this.textBackgroundsLayer.selectAll('rect.node-label-common-bg').data(filteredNodes, d => d.id).exit().remove();
      this.textBackgroundsLayer.selectAll('rect.node-label-scientific-bg').data(filteredNodes, d => d.id).exit().remove();
      this.textBackgroundsLayer.selectAll('rect.node-date-label-bg').data(filteredNodes.filter(d => d.type === 'internal'), d => d.id).exit().remove();
      this.textBackgroundsLayer.selectAll('rect.node-label-ancestral-bg').data(filteredNodes.filter(d => d.type === 'internal'), d => d.id).exit().remove();
    }

    // Update the existing simulation in place so every registered force (charge, collision,
    // link strength accessors, center, wind) and its configuration survive.
    // Links are swapped first; simulation.nodes() then re-initializes every force, including
    // the link force, against the new node indices. buildSimulationLinks() has already resolved
    // endpoints to node objects, so the link force never looks up IDs among stale nodes.
    this._configureSimulationLinkForce();
    this.simulation.nodes(this.nodes);

    // Reapply root lock
    this._applyRootLock();

    // Update D3 selections with new data
    // Update links with support for both biological and abbreviated links
    this.linkElements = this.linkLayer.selectAll('line.link')
      .data(this.links, d => `${d.sourceId}-${d.targetId}-${d.type || 'biological'}`)
      .join(
        enter => enter
          .append('line')
          .attr('class', d => `link ${d.type === 'abbreviated' ? 'abbreviated-link' : 'biological-link'}`)
          .attr('stroke', '#999')
          .attr('stroke-opacity', d => d.type === 'abbreviated' ? 0.5 : 0.3)
          .attr('stroke-width', d => d.type === 'abbreviated' ? this.edgeThickness * 0.8 : this.edgeThickness)
          .attr('stroke-dasharray', d => d.type === 'abbreviated' ? '5,5' : d.type === 'compressed' ? '3,3' : 'none')
          .on('click', (event, d) => {
            if (d.type === 'compressed' && typeof this.options.onLinkClick === 'function') {
              event.stopPropagation();
              this.options.onLinkClick(d.compressedSegment, event);
            }
          }),
        update => update
          .attr('stroke-dasharray', d => d.type === 'abbreviated' ? '5,5' : d.type === 'compressed' ? '3,3' : 'none')
          .on('click', (event, d) => {
            if (d.type === 'compressed' && typeof this.options.onLinkClick === 'function') {
              event.stopPropagation();
              this.options.onLinkClick(d.compressedSegment, event);
            }
          }),
        exit => exit.remove()
      );

    // Update node groups
    const nodeGroups = this.nodeLayer.selectAll('g.node-group')
      .data(this.nodes, d => d.id)
      .join(
        enter => {
          const groups = enter
            .append('g')
            .attr('class', 'node-group');

          // Background circle
          groups.append('circle')
            .attr('class', 'node-circle')
            .attr('r', d => this._getNodeCircleRadius(d))
            .attr('fill', '#ccc')
            .attr('opacity', 0.6)
            .attr('pointer-events', 'all');

          // Colored node circle
          groups.append('circle')
            .attr('class', 'node-marker')
            .attr('r', d => d.type === 'terminal' ? 6 : 4)
            .attr('fill', d => this._getNodeMarkerColor(d))
            .attr('opacity', 0.8)
            .attr('stroke', '#fff')
            .attr('stroke-width', 1.5)
            .attr('pointer-events', 'none');

          return groups;
        },
        update => update,
        exit => exit.remove()
      );

    // Re-render silhouettes for entering nodes
    this._renderSilhouettes(nodeGroups);
    this._renderDescendantRepresentatives(nodeGroups);

    // Re-render common name and scientific name labels for newly visible nodes
    this._renderLabels();
    this._renderTaxonomyLabels();
    this._renderCompressedSegmentLabels();

    // Re-render date labels if enabled
    if (this.showNodeDates) {
      this._renderDateLabels();
    }

    // Re-render ancestral labels if enabled
    if (this.showAncestralLabels) {
      this._renderAncestralLabels();
    }

    // Update drag behavior
    nodeGroups.call(this._addDragBehavior.bind(this));

    if (this.temporalDistanceMode || this.temporalXMode) {
      this.geometricConstraintSolver.solve(this.nodes);
      this._onTick();
    }

    // Add mouse and click event handlers
    nodeGroups.select('circle.node-circle')
      .on('mouseenter', (event, d) => {
        if (this.currentHoveredNodeId !== null &&
          this.currentHoveredNodeId !== d.id) {
          this._restoreHoveredNodeFromForeground();
        }

        this.currentHoveredNodeId = d.id;
        d3.select(event.target).attr('opacity', 0.8);

        const hoveredNodeGroup = d3.select(event.currentTarget.parentNode);
        this._moveNodeTextToForeground(d.id, hoveredNodeGroup);

        // The highlight sits above ordinary nodes but behind the promoted node.
        this._raiseHoverLayers();

        this.hoverHighlightCircle.interrupt();

        this.highlightedNodeId = d.id;
        this.currentHoveredNodeId = d.id;
        this._updateNodeInteractionStyles();
        this.hoverHighlightCircle
          .attr('r', this._getHoverHighlightSize(d))
          .attr('cx', this._getHoverHighlightPosition(d).x)
          .attr('cy', this._getHoverHighlightPosition(d).y)
          .transition()
          .duration(100)
          .attr('opacity', this.hoverHighlightOpacity);
      })
      .on('mouseleave', (event, d) => {
        d3.select(event.target).attr('opacity', 0.6);

        if (this.currentHoveredNodeId === d.id) {
          this.highlightedNodeId = null;
          this.currentHoveredNodeId = null;
          this._updateNodeInteractionStyles();
          this.hoverHighlightCircle
            .interrupt()
            .transition()
            .duration(100)
            .attr('opacity', 0);
          this._restoreHoveredNodeFromForeground();
        }
      })
      .on('click', (event, d) => {
        // Prevent context menu on Alt-click
        if (event.altKey) {
          event.preventDefault();
        }

        // Call the optional click handler callback if set
        this.setSelectedNode(d.id);
        if (typeof this.options.onNodeClick === 'function') {
          this.options.onNodeClick(d, event);
        }
      })
      .on('dblclick', (event, d) => {
        event.preventDefault();
        event.stopPropagation();
        this.setSelectedNode(d.id);
        if (typeof this.options.onNodeDoubleClick === 'function') {
          this.options.onNodeDoubleClick(d, event);
        }
      });

    this._repromoteHoveredNode(nodeGroups);
    this._updateNodeInteractionStyles();

    // Reheat the retained simulation; alphaTarget (e.g. wind's) is left unchanged.
    this.simulation.alpha(0.3).restart();
    this.options.onVisibilityChange?.(new Set(this.nodes.map(node => node.id)));
  }

  /**
   * After a visibility update, move the still-hovered node back into the foreground, or
   * clear the hover state if that node is no longer visible.
   * @private
   */
  _repromoteHoveredNode(nodeGroups) {
    if (this.currentHoveredNodeId === null) return;

    const hoveredGroup = nodeGroups.filter(d => d.id === this.currentHoveredNodeId);
    if (hoveredGroup.empty()) {
      this.highlightedNodeId = null;
      this.currentHoveredNodeId = null;
      if (this.hoverHighlightCircle) {
        this.hoverHighlightCircle.interrupt().attr('opacity', 0);
      }
      return;
    }
    this._moveNodeTextToForeground(this.currentHoveredNodeId, hoveredGroup);
  }

  /**
   * Set the node click handler callback after construction.
   * @param {Function} callback - Function to call when a node is clicked, receives (nodeId, event)
   */
  setNodeClickHandler(callback) {
    if (typeof callback === 'function') {
      this.options.onNodeClick = callback;
    }
  }

  setNodeDoubleClickHandler(callback) {
    if (typeof callback === 'function') {
      this.options.onNodeDoubleClick = callback;
    }
  }

  setSelectedNode(nodeId) {
    const next = nodeId == null ? null : String(nodeId);
    if (this.selectedNodeId === next) return;
    this.selectedNodeId = next;
    this._updateNodeInteractionStyles();
  }

  getSelectedNodeId() {
    return this.selectedNodeId;
  }

  _getNodeMarkerColor(node) {
    if (this.options.viewType === 'taxonomy') {
      return node.type === 'terminal' ? '#2e7d32' : '#72a635';
    }
    if (this.options.viewType === 'phylogeny') {
      return node.type === 'terminal' ? '#c0394b' : '#8b1e3f';
    }
    return node.type === 'terminal' ? '#1d81b0' : '#a0326d';
  }

  _updateNodeInteractionStyles() {
    if (!this.g) return;
    this.g.selectAll('g.node-group')
      .attr('data-selected', d => String(d.id === this.selectedNodeId))
      .attr('data-highlighted', d => String(d.id === this.highlightedNodeId));
    this.g.selectAll('circle.node-circle')
      .attr('stroke', d => d.id === this.selectedNodeId ? '#172f3d' : null)
      .attr('stroke-width', d => d.id === this.selectedNodeId ? 3 : null);
    this.g.selectAll('circle.node-marker')
      .attr('opacity', d =>
        d.id === this.selectedNodeId ? 1 :
          d.id === this.highlightedNodeId ? 0.95 : 0.8
      );
  }

  getCompressedSegmentForDestination(nodeId) {
    const link = this.links.find(item =>
      item.type === 'compressed' && item.targetId === nodeId
    );
    return link?.compressedSegment || null;
  }

  setLinkClickHandler(callback) {
    if (typeof callback === 'function') {
      this.options.onLinkClick = callback;
    }
  }

  setVisibilityChangeHandler(callback) {
    this.options.onVisibilityChange =
      typeof callback === 'function' ? callback : null;
  }

  /**
   * Set the drag state callbacks after construction.
   * @param {Function} onStart - Called when node drag starts
   * @param {Function} onEnd - Called when node drag ends
   */
  setDragStateCallbacks(onStart, onEnd) {
    if (typeof onStart === 'function') {
      this.options.onDragStart = onStart;
    }
    if (typeof onEnd === 'function') {
      this.options.onDragEnd = onEnd;
    }
  }

  setLayoutContext(viewType, datasetId, options = {}) {
    this.layoutViewType = viewType;
    this.layoutDatasetId = datasetId;
    if (options.manualLayoutRecords !== undefined) {
      this.manualLayoutState = new ManualLayoutState(options.manualLayoutRecords);
    }
    if (Number.isFinite(options.layoutSeed)) this.layoutSeed = options.layoutSeed;
    if (Number.isFinite(options.layoutNoise)) {
      this.layoutNoise = Math.max(0, Math.min(100, options.layoutNoise));
      this.spawnDisplacementMin = this.layoutNoise === 0 ? 0 : 4;
      this.spawnDisplacementMax = this.layoutNoise === 0
        ? 0
        : 14 * (this.layoutNoise / 100);
    }
    for (const node of this.nodes || []) {
      this.applySavedLayoutPosition(node);
    }
  }

  applySavedLayoutPosition(node) {
    if (!node || !this.layoutViewType || !this.layoutDatasetId) return false;
    const saved = this.manualLayoutState.get(
      this.layoutViewType,
      this.layoutDatasetId,
      node.id
    );
    if (!saved) return false;
    node.x = saved.x;
    node.y = saved.y;
    if (saved.locked) {
      node.fx = saved.x;
      node.fy = saved.y;
      node.manualPositionLocked = true;
    } else {
      node.fx = null;
      node.fy = null;
      node.manualPositionLocked = false;
    }
    return true;
  }

  setManualNodePosition(nodeId, x, y, locked = false) {
    const node = (this.nodes || []).find(item => item.id === nodeId);
    if (!node || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    node.x = x;
    node.y = y;
    if (locked) {
      node.fx = x;
      node.fy = y;
      node.manualPositionLocked = true;
    } else {
      node.fx = null;
      node.fy = null;
      node.manualPositionLocked = false;
    }
    if (this.layoutViewType && this.layoutDatasetId) {
      this.manualLayoutState.set(this.layoutViewType, this.layoutDatasetId, nodeId, {
        x,
        y,
        locked,
      });
    }
    if (typeof this.options.onManualLayoutChange === 'function') {
      this.options.onManualLayoutChange(this.manualLayoutState.serialize());
    }
    if (this.g) {
      const group = this.g.selectAll('g.node-group')
        .filter(item => item.id === nodeId);
      group.selectAll('text.manual-position-lock').remove();
      if (locked) {
        group.append('text')
          .attr('class', 'manual-position-lock')
          .attr('x', 10)
          .attr('y', -10)
          .attr('aria-label', 'Position locked')
          .text('LOCK');
      }
    }
    this.simulation?.alpha(0.3).restart();
    return true;
  }

  setNodePositionLocked(nodeId, locked) {
    if (locked && (this.temporalXMode || this.temporalDistanceMode)) {
      return false;
    }
    const node = (this.nodes || []).find(item => item.id === nodeId);
    if (!node) return false;
    if (locked) {
      node.fx = Number.isFinite(node.x) ? node.x : node.fx;
      node.fy = Number.isFinite(node.y) ? node.y : node.fy;
      node.manualPositionLocked = true;
    } else {
      node.fx = null;
      node.fy = null;
      node.manualPositionLocked = false;
    }
    if (this.layoutViewType && this.layoutDatasetId) {
      const existing = this.manualLayoutState.get(
        this.layoutViewType,
        this.layoutDatasetId,
        nodeId
      );
      this.manualLayoutState.set(this.layoutViewType, this.layoutDatasetId, nodeId, {
        x: existing?.x ?? node.x,
        y: existing?.y ?? node.y,
        locked,
      });
    }
    if (typeof this.options.onManualLayoutChange === 'function') {
      this.options.onManualLayoutChange(this.manualLayoutState.serialize());
    }
    if (this.g) {
      const group = this.g.selectAll('g.node-group')
        .filter(item => item.id === nodeId);
      group.selectAll('text.manual-position-lock').remove();
      if (locked) {
        group.append('text')
          .attr('class', 'manual-position-lock')
          .attr('x', 10)
          .attr('y', -10)
          .attr('aria-label', 'Position locked')
          .text('LOCK');
      }
    }
    this.simulation?.alpha(0.3).restart();
    return true;
  }

  isNodePositionLocked(nodeId) {
    if (this.layoutViewType && this.layoutDatasetId) {
      const saved = this.manualLayoutState.get(
        this.layoutViewType,
        this.layoutDatasetId,
        nodeId
      );
      if (saved) {
        if (saved.locked) return true;
        return false;
      }
    }
    const node = (this.nodes || []).find(item => item.id === nodeId);
    return Boolean(node?.manualPositionLocked === true);
  }

  alignRootPath(nodeId, axis = 'horizontal') {
    if (this.temporalDistanceMode || this.temporalXMode) {
      return {
        aligned: [],
        skippedLocked: [],
        axis,
        reason: 'temporal_constraints',
      };
    }
    if (!this.phyloGraph?.getRoot) return { aligned: [], skippedLocked: [], axis };
    const rootId = this.phyloGraph.getRoot();
    if (!rootId || rootId === nodeId) {
      return { aligned: [], skippedLocked: [], axis, reason: 'root_or_missing' };
    }
    let path;
    try {
      path = this.phyloGraph.getPathToRoot(nodeId).reverse();
    } catch {
      return { aligned: [], skippedLocked: [], axis, reason: 'missing_path' };
    }
    if (!path.length || path[0] !== rootId) {
      return { aligned: [], skippedLocked: [], axis, reason: 'missing_path' };
    }
    const nodeById = new Map((this.nodes || []).map(node => [node.id, node]));
    const start = axis === 'vertical'
      ? { x: nodeById.get(rootId)?.x ?? this.options.width / 2, y: 80 }
      : { x: 80, y: nodeById.get(rootId)?.y ?? this.options.height / 2 };
    const end = axis === 'vertical'
      ? { x: start.x, y: this.options.height - 80 }
      : { x: this.options.width - 80, y: start.y };
    this._alignmentTargetPositions.clear();
    const aligned = [];
    const skippedLocked = [];
    for (let index = 0; index < path.length; index += 1) {
      const node = nodeById.get(path[index]);
      if (!node) continue;
      if (node.id === rootId && this.lockRootPosition) {
        skippedLocked.push(node.id);
        continue;
      }
      if (this.isNodePositionLocked(node.id)) {
        skippedLocked.push(node.id);
        continue;
      }
      const fraction = path.length === 1 ? 0 : index / (path.length - 1);
      const x = start.x + (end.x - start.x) * fraction;
      const y = start.y + (end.y - start.y) * fraction;
      node.x = x;
      node.y = y;
      node.fx = null;
      node.fy = null;
      this._alignmentTargetPositions.set(node.id, { x, y });
      if (this.layoutViewType && this.layoutDatasetId) {
        this.manualLayoutState.set(this.layoutViewType, this.layoutDatasetId, node.id, {
          x,
          y,
          locked: false,
        });
      }
      aligned.push(node.id);
    }
    this.simulation?.alpha(0.3).restart();
    return { aligned, skippedLocked, axis };
  }

  setLayoutNoise(percent) {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    this.layoutNoise = value;
    this.spawnDisplacementMin = value === 0 ? 0 : 4;
    this.spawnDisplacementMax = value === 0 ? 0 : 14 * (value / 100);
    this.simulation?.alpha(0.3).restart();
  }

  /**
   * Destroy the visualization and clean up.
   */
  destroy() {
    if (this.simulation) {
      this.simulation.stop();
      this.simulation.on('tick', null);
    }
    if (this.zoom) {
      this.svg?.on('.zoom', null);
    }
    this.options.onNodeClick = null;
    this.options.onNodeDoubleClick = null;
    this.options.onDragStart = null;
    this.options.onDragEnd = null;
    d3.select(`#${this.containerId}`).selectAll('*').remove();
    this.simulation = null;
    this.svg = null;
    this.g = null;
  }
}

/**
 * Build the link array passed to d3.forceLink() from biological and abbreviated links.
 *
 * Projection links are D3-independent ({ sourceId, targetId, type }), but d3.forceLink()
 * resolves only `source`/`target` and throws "node not found" when they are missing.
 * Every returned link therefore has `source`/`target` set to node objects from `nodes`.
 *
 * Biological link objects are reused (D3 already mutates them in place) so their identity
 * is preserved across updates. Abbreviated links are copied so projection output is never
 * mutated, and are dropped when a biological link already connects the same pair.
 * Links whose endpoints are not in `nodes` are dropped.
 *
 * @param {Array} nodes - Simulation node objects
 * @param {Array} biologicalLinks - Visualization links with sourceId/targetId
 * @param {Array} abbreviatedLinks - Projection links with sourceId/targetId/type
 * @returns {Array} Links with resolved source/target node objects
 */
function buildSimulationLinks(nodes, biologicalLinks = [], abbreviatedLinks = []) {
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const links = [];
  const biologicalPairs = new Set();

  for (const link of biologicalLinks || []) {
    const source = nodeById.get(link.sourceId);
    const target = nodeById.get(link.targetId);
    if (!source || !target) continue;
    link.source = source;
    link.target = target;
    links.push(link);
    biologicalPairs.add(`${link.sourceId}|${link.targetId}`);
  }

  for (const link of abbreviatedLinks || []) {
    if (biologicalPairs.has(`${link.sourceId}|${link.targetId}`)) continue;
    const source = nodeById.get(link.sourceId);
    const target = nodeById.get(link.targetId);
    if (!source || !target || source === target) continue;
    links.push({ ...link, source, target });
  }

  return links;
}

export { ForceDirectedVisualization, buildSimulationLinks };

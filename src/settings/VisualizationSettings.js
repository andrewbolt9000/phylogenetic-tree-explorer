/**
 * Centralized settings management for PhyloExplorer visualization.
 *
 * This module provides:
 * - A single source of truth for all visualization parameters
 * - Validation of settings values
 * - Default settings
 * - Settings persistence (via YAML)
 *
 * All visualization controls and updates flow through this module.
 */

// Must match the <option> values of #dataset-selector in index.html.
const DATASET_IDS = ['mammals', 'animals', 'mammals-600', 'tetrapods', 'working-314', 'idealized-cladovision', 'col-base-taxonomy'];
const SETTINGS_SCHEMA_VERSION = '2.3';
const SUPPORTED_YAML_VERSIONS = new Set(['1.0', '2.0', '2.1', '2.2', '2.3']);

class VisualizationSettings {
  static get DATASET_IDS() {
    return [...DATASET_IDS];
  }

  static getDefaultTemporalInterpretation(dataset) {
    return dataset === 'idealized-cladovision' ? 'stored_age_ma' : 'adjusted';
  }

  constructor() {
    this.settings = this.getDefaults();
    this.listeners = [];
  }

  /**
   * Get default settings.
   * These are the built-in defaults used when the application starts.
   */
  static getDefaults() {
    return {
      version: SETTINGS_SCHEMA_VERSION,

      // Dataset and tree manipulation
      dataset: 'mammals',             // Dataset loaded by default (see DATASET_IDS)
      maxSampledSpecies: 10,          // Maximum leaves in a fresh Alt-click sample (1-50)

      // Force parameters
      charge: 300,                    // Repulsion strength for non-leaf nodes (0-1500)
      leafCharge: 300,                // Repulsion strength for leaf/terminal nodes (0-1500)
      linkStrength: 0.5,              // Link/edge stiffness (0-1)
      rootLinkStrength: 0, // Root-proximity link strength modifier (UI 0-2000, internal 0-20 via /100)
      ageLinkStrength: 0,             // Age-based link strength modifier (UI 0-500, per Ma)
      topologyRepulsionX: 0,           // Topology repulsion master control (UI 0-100, internal 0-10)
      topologyRepulsionA: 10,          // Topology repulsion baseline/offset (UI 0-100, internal 0-10)
      topologyRepulsionB: 10,          // Topology repulsion force scale (UI 0-100, internal 0-10)
      topologyFalloffModel: 'inverse',
      topologyDistanceMin: 1,
      topologyDistanceMax: 256,
      topologyForceMin: 0,
      topologyForceMax: 1000,
      topologyForceBase: 1,
      topologyForceMultiplier: 1,
      topologyLinearEnd: 0,
      topologyExponentialDecay: 2,
      topologyPowerExponent: 2,
      topologyPowerScale: 1,
      topologyInverseSquareScale: 1,
      topologyInverseSquareOffset: 0,
      topologyLogisticMidpoint: 0.5,
      topologyLogisticSteepness: 10,
      linkDistance: 30,
      chargeDistanceMin: 0,
      chargeDistanceMax: 100000,
      chargeTheta: 0.9,
      collisionRadiusInternal: 6,
      collisionRadiusLeaf: 8,
      collisionStrength: 1,
      spawnDisplacementMin: 4,
      spawnDisplacementMax: 14,
      temporalDistanceMode: false,
      temporalXMode: false,
      temporalDistanceInterpretation: 'adjusted',
      temporalPixelsPerUnit: 1,
      temporalDistanceMin: 1,
      temporalDistanceMax: 500,
      temporalZeroPolicy: 'useMinimumNumericalConstraint',
      temporalMissingPolicy: 'preserveTopology',

      // Appearance parameters
      backgroundWhiteLevel: 0,        // Background color blend (0=#e8f4f8 light blue, 100=#ffffff white)
      edgeThickness: 1.5,             // Stroke width of edges (0.5-11)
      nodeCircleSize: 1.0,            // Radius multiplier for node circles (0.5-8)
      graphFontSize: 11,              // Font size for node labels (8-38px)
      sidebarFontSize: 14,            // Font size for sidebar controls (10-24px)

      // Silhouette parameters
      silhouetteSizePercent: 100,     // Size relative to default (30-300%)
      descendantRepresentativeCount: 3,
      descendantRepresentativeImageSizePercent: 80,
      descendantRepresentativeCircleRadius: 24,
      silhouetteXOffset: 0,           // Horizontal offset in pixels (-100 to 100)
      silhouetteYOffset: 0,           // Vertical offset in pixels (-100 to 100)
      silhouetteGrayscale: 50,        // Grayscale amount (0-100, 0=black, 100=white)
      silhouetteOpacity: 1.0,         // Opacity (0-1)

      // Grid parameters
      showGrid: true,                 // Whether to display the grid
      gridSpacing: 50,                // Distance between minor grid lines (10-200 pixels)
      gridMinorLineWidth: 0.5,        // Width of ordinary grid lines (0.25-5 px)
      gridMediumLineWidth: 1.0,       // Width of every-fifth-line (0.25-5 px)
      gridMajorLineWidth: 1.5,        // Width of every-tenth-line (0.25-5 px)
      gridOpacity: 0.3,               // Grid line opacity (0-1)

      // Toggle parameters
      showNodeDates: true,            // Display divergence age estimates
      showTaxonomyLabels: true,       // Display taxonomy correspondence labels
      reducedTreeView: false,         // Compress safe unary chains in the display
      nodeDateFontSize: 8,            // Independent font size for node date labels (6-16px)
      showSpeciesEstablishmentDates: false,  // Display species/taxon establishment/description dates (placeholder, data not yet available)
      showAncestralLabels: false,     // Display clade names on ancestral nodes

      // Root-proximity edge weighting
      rootProximityWeighting: 0,      // Edge thickness scaling near root (0-1)

      // Edge elasticity parameters (from previous milestone)
      edgeElasticityC: 0,             // Root elasticity adjustment (0-10)

      // Root positioning and wind
      lockRootPosition: true,
      windDirection: 0,
      windStrength: 0,

      // Simulation damping (D3 defaults used by this app)
      velocityDecay: 0.4,             // Friction applied to node velocity each tick (0.05-0.9)
      alphaDecay: 0.02,               // Simulation cooling rate per tick (0.001-0.1)

      // Hover highlight settings
      hoverHighlightSize: 15,         // Radius of hover highlight circle (0-200px)
      taxonomySpeciesHoverHighlightSize: 15,
      taxonomyAncestorHoverHighlightSize: 15,
      hoverHighlightXOffset: 0,       // Horizontal offset in pixels (-50 to 50)
      hoverHighlightYOffset: 0,       // Vertical offset in pixels (-50 to 50)
      hoverHighlightOpacity: 70,      // Opacity of hover highlight (0-100%)

      // Text background settings
      textBackgroundYOffset: 0,       // Vertical offset of text backgrounds in pixels (-50 to 50)
      textBackgroundHeight: 1.2,      // Height multiplier for text backgrounds (0.5-2.0)

      // Silhouette shadow settings
      silhouetteShadowEnabled: true,  // Whether to display shadows
      silhouetteShadowXOffset: 2,     // Horizontal offset in pixels (-20 to 20)
      silhouetteShadowYOffset: 2,     // Vertical offset in pixels (-20 to 20)
      silhouetteShadowOpacity: 0.3,   // Shadow opacity (0-1)
    };
  }

  /**
   * Load default settings from the current instance.
   */
  getDefaults() {
    return VisualizationSettings.getDefaults();
  }

  /**
   * Get current settings object (read-only clone).
   */
  getSettings() {
    return JSON.parse(JSON.stringify(this.settings));
  }

  /**
   * Update a single setting value.
   * Validates the value and notifies listeners if it changed.
   */
  setSetting(key, value) {
    if (!(key in this.settings)) {
      throw new Error(`Unknown setting: ${key}`);
    }

    const validated = this.validateSetting(key, value);
    if ((key === 'temporalDistanceMode' || key === 'temporalXMode')
      && validated === true) {
      const counterpart = key === 'temporalDistanceMode'
        ? 'temporalXMode'
        : 'temporalDistanceMode';
      const proposed = {
        ...this.settings,
        [key]: true,
        [counterpart]: false,
      };
      VisualizationSettings.validateConfiguration(proposed);
      let changed = false;
      if (this.settings[key] !== true) {
        this.settings[key] = true;
        changed = true;
      }
      if (this.settings[counterpart] !== false) {
        this.settings[counterpart] = false;
        changed = true;
      }
      if (changed) this.notifyListeners();
      return changed;
    }
    const proposed = { ...this.settings, [key]: validated };
    VisualizationSettings.validateConfiguration(proposed);
    if (this.settings[key] !== validated) {
      this.settings[key] = validated;
      this.notifyListeners();
      return true; // Setting changed
    }
    return false; // Setting unchanged
  }

  /**
   * Update multiple settings at once.
   * Validates all values before updating any.
   */
  updateSettings(partialSettings) {
    // First validate all
    const validated = {};
    for (const [key, value] of Object.entries(partialSettings)) {
      if (!(key in this.settings)) {
        throw new Error(`Unknown setting: ${key}`);
      }
      validated[key] = this.validateSetting(key, value);
    }
    const proposed = { ...this.settings, ...validated };
    VisualizationSettings.validateConfiguration(proposed);

    // Then update all
    let changed = false;
    for (const [key, value] of Object.entries(validated)) {
      if (this.settings[key] !== value) {
        this.settings[key] = value;
        changed = true;
      }
    }

    if (changed) {
      this.notifyListeners();
    }
    return changed;
  }

  /**
   * Reset all settings to defaults.
   */
  resetToDefaults() {
    this.settings = this.getDefaults();
    this.notifyListeners();
  }

  /**
   * Validate a setting value based on its key.
   * Returns the validated (and possibly bounded) value.
   */
  validateSetting(key, value) {
    if (key === 'spawnDisplacementMin' && Number(value) < 0) {
      throw new Error('Minimum spawn displacement must be nonnegative');
    }
    if (key === 'spawnDisplacementMax' && Number(value) <= 0) {
      throw new Error('Maximum spawn displacement must be greater than zero');
    }
    const schema = this.getSchema();
    if (!(key in schema)) {
      throw new Error(`Unknown setting: ${key}`);
    }

    const spec = schema[key];
    let validated = value;

    // Coerce to correct type
    if (spec.type === 'number') {
      validated = Number(value);
      if (isNaN(validated)) {
        throw new Error(`${key} must be a number, got ${value}`);
      }
    } else if (spec.type === 'boolean') {
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized !== 'true' && normalized !== 'false') {
          throw new Error(`${key} must be true or false, got ${value}`);
        }
        validated = normalized === 'true';
      } else {
        validated = Boolean(value);
      }
    } else if (spec.type === 'string') {
      if (typeof value !== 'string') {
        throw new Error(`${key} must be a string, got ${value}`);
      }
      if (spec.enum && !spec.enum.includes(value)) {
        throw new Error(`${key} must be one of ${spec.enum.join(', ')}, got ${value}`);
      }
    } else if (spec.type === 'integer') {
      validated = Math.round(Number(value));
      if (isNaN(validated)) {
        throw new Error(`${key} must be an integer, got ${value}`);
      }
    }

    // Enforce bounds
    if (typeof spec.min !== 'undefined' && validated < spec.min) {
      validated = spec.min;
    }
    if (typeof spec.max !== 'undefined' && validated > spec.max) {
      validated = spec.max;
    }

    return validated;
  }

  static validateConfiguration(settings) {
    if (settings.temporalDistanceMode === true
      && settings.temporalXMode === true) {
      throw new Error('Temporal distance and time-locked X modes are mutually exclusive');
    }
    if (settings.topologyDistanceMax <= settings.topologyDistanceMin) {
      throw new Error('Maximum topology distance must be greater than minimum topology distance');
    }
    if (settings.topologyForceMax < settings.topologyForceMin) {
      throw new Error('Maximum force must be greater than or equal to minimum force');
    }
    if (settings.chargeDistanceMax < settings.chargeDistanceMin) {
      throw new Error('Many-body maximum distance must be greater than or equal to minimum distance');
    }
    if (settings.spawnDisplacementMin < 0) {
      throw new Error('Minimum spawn displacement must be nonnegative');
    }
    if (settings.spawnDisplacementMax < settings.spawnDisplacementMin) {
      throw new Error('Maximum spawn displacement must be greater than or equal to minimum displacement');
    }
    if (settings.spawnDisplacementMax === 0) {
      throw new Error('Maximum spawn displacement must be greater than zero');
    }
    if (settings.temporalDistanceMax < settings.temporalDistanceMin) {
      throw new Error('Maximum temporal distance must be greater than or equal to minimum temporal distance');
    }
    if (settings.temporalPixelsPerUnit <= 0) {
      throw new Error('Temporal pixels per unit must be greater than zero');
    }
    return settings;
  }

  /**
   * Get the schema defining all valid settings.
   * Each entry specifies type, bounds, description, and UI category.
   */
  static getSchema() {
    return {
      version: {
        type: 'string',
        default: SETTINGS_SCHEMA_VERSION,
        description: 'Settings schema version',
        category: 'metadata',
      },

      // Dataset and tree manipulation
      dataset: {
        type: 'string',
        enum: DATASET_IDS,
        default: 'mammals',
        description: 'Dataset loaded by default',
        category: 'dataset',
      },
      maxSampledSpecies: {
        type: 'integer',
        min: 1,
        max: 50,
        default: 10,
        description: 'Maximum number of leaves in a fresh Alt-click sample',
        category: 'treeManipulation',
      },

      // Forces
      charge: {
        type: 'integer',
        min: 0,
        max: 1500,
        default: 300,
        description: 'Repulsion strength for non-leaf nodes',
        category: 'forces',
      },
      topologyFalloffModel: {
        type: 'string', enum: ['inverse', 'linear', 'exponential', 'power', 'inverseSquare', 'logistic'],
        default: 'inverse', description: 'Topology repulsion distance falloff model', category: 'forceLayout',
      },
      topologyDistanceMin: { type: 'number', min: 0.01, max: 1000, default: 1, description: 'Minimum effective topology distance', category: 'forceLayout' },
      topologyDistanceMax: { type: 'number', min: 0.02, max: 10000, default: 256, description: 'Maximum effective topology distance', category: 'forceLayout' },
      topologyForceMin: { type: 'number', min: 0, max: 1000, default: 0, description: 'Minimum topology force magnitude', category: 'forceLayout' },
      topologyForceMax: { type: 'number', min: 0, max: 1000, default: 1000, description: 'Maximum topology force magnitude', category: 'forceLayout' },
      topologyForceBase: { type: 'number', min: 0, max: 100, default: 1, description: 'Base topology force magnitude', category: 'forceLayout' },
      topologyForceMultiplier: { type: 'number', min: 0, max: 100, default: 1, description: 'Topology force multiplier', category: 'forceLayout' },
      topologyLinearEnd: { type: 'number', min: 0, max: 1, default: 0, description: 'Linear falloff at maximum distance', category: 'forceLayout' },
      topologyExponentialDecay: { type: 'number', min: 0, max: 50, default: 2, description: 'Exponential decay coefficient', category: 'forceLayout' },
      topologyPowerExponent: { type: 'number', min: 0.05, max: 20, default: 2, description: 'Power-law exponent', category: 'forceLayout' },
      topologyPowerScale: { type: 'number', min: 0, max: 1000, default: 1, description: 'Power-law scale', category: 'forceLayout' },
      topologyInverseSquareScale: { type: 'number', min: 0, max: 10000, default: 1, description: 'Inverse-square scale', category: 'forceLayout' },
      topologyInverseSquareOffset: { type: 'number', min: 0, max: 1000, default: 0, description: 'Inverse-square distance offset', category: 'forceLayout' },
      topologyLogisticMidpoint: { type: 'number', min: 0, max: 1, default: 0.5, description: 'Logistic normalized-distance midpoint', category: 'forceLayout' },
      topologyLogisticSteepness: { type: 'number', min: 0.01, max: 100, default: 10, description: 'Logistic transition steepness', category: 'forceLayout' },
      linkDistance: { type: 'number', min: 1, max: 1000, default: 30, description: 'Preferred D3 link equilibrium distance in pixels', category: 'forceLayout' },
      chargeDistanceMin: { type: 'number', min: 0, max: 1000, default: 0, description: 'D3 many-body minimum distance in pixels', category: 'forceLayout' },
      chargeDistanceMax: { type: 'number', min: 1, max: 100000, default: 100000, description: 'D3 many-body maximum distance in pixels; 100000 is effectively unbounded', category: 'forceLayout' },
      chargeTheta: { type: 'number', min: 0, max: 1, default: 0.9, description: 'Barnes-Hut theta accuracy/performance threshold', category: 'forceLayout' },
      collisionRadiusInternal: { type: 'number', min: 0, max: 200, default: 6, description: 'Internal-node collision radius in pixels', category: 'forceLayout' },
      collisionRadiusLeaf: { type: 'number', min: 0, max: 200, default: 8, description: 'Leaf collision radius in pixels', category: 'forceLayout' },
      collisionStrength: { type: 'number', min: 0, max: 1, default: 1, description: 'D3 collision correction strength', category: 'forceLayout' },
      spawnDisplacementMin: { type: 'number', min: 0, max: 500, default: 4, description: 'Minimum initial distance from a newly revealed node parent in pixels', category: 'forceLayout' },
      spawnDisplacementMax: { type: 'number', min: 0.01, max: 500, default: 14, description: 'Maximum initial distance from a newly revealed node parent in pixels', category: 'forceLayout' },
      temporalDistanceMode: { type: 'boolean', default: false, description: 'Use resolved temporal differences as exact geometric edge constraints', category: 'forceLayout' },
      temporalXMode: { type: 'boolean', default: false, description: 'Lock eligible node X coordinates to their exact resolved temporal positions', category: 'forceLayout' },
      temporalDistanceInterpretation: {
        type: 'string',
        enum: ['adjusted', 'source_reported', 'conditional_position', 'stored_age_ma'],
        default: 'adjusted',
        description: 'Selected scientific interpretation for temporal link distances',
        category: 'forceLayout',
      },
      temporalPixelsPerUnit: { type: 'number', min: 0.01, max: 10000, default: 1, description: 'Pixels per resolved temporal unit', category: 'forceLayout' },
      temporalDistanceMin: { type: 'number', min: 0, max: 10000, default: 1, description: 'Legacy temporal minimum retained for YAML compatibility; ignored by rigid constraints', category: 'forceLayout' },
      temporalDistanceMax: { type: 'number', min: 0.01, max: 10000, default: 500, description: 'Legacy temporal maximum retained for YAML compatibility; ignored by rigid constraints', category: 'forceLayout' },
      temporalZeroPolicy: {
        type: 'string',
        enum: ['useMinimumNumericalConstraint', 'preserveZero'],
        default: 'useMinimumNumericalConstraint',
        description: 'Legacy zero policy retained for YAML compatibility; rigid constraints always preserve genuine zero',
        category: 'forceLayout',
      },
      temporalMissingPolicy: {
        type: 'string',
        enum: ['preserveTopology'],
        default: 'preserveTopology',
        description: 'Missing or invalid links preserve topology without an ordinary spring target',
        category: 'forceLayout',
      },
      leafCharge: {
        type: 'integer',
        min: 0,
        max: 1500,
        default: 300,
        description: 'Repulsion strength for leaf/terminal nodes',
        category: 'forces',
      },
      linkStrength: {
        type: 'number',
        min: 0,
        max: 1,
        default: 0.5,
        description: 'Link/edge stiffness (spring strength)',
        category: 'forces',
      },
      rootLinkStrength: {
        type: 'integer',
        min: 0,
        max: 2000,
        default: 0,
        description: 'Root-proximity link strength modifier (UI 0-2000, internal 0-20 via /100 conversion; 0 disables)',
        category: 'forces',
      },
      ageLinkStrength: {
        type: 'number',
        min: 0,
        max: 500,
        default: 0,
        description: 'Age-based link strength modifier (UI 0-500; produces ageLinkStrength/1000 * divergenceAgeMa contribution; 0 disables)',
        category: 'forces',
      },
      topologyRepulsionX: {
        type: 'integer',
        min: 0,
        max: 100,
        default: 0,
        description: 'Topology repulsion master control (UI 0-100, internal 0-10 after /10 conversion; 0 disables)',
        category: 'forces',
      },
      topologyRepulsionA: {
        type: 'integer',
        min: 0,
        max: 100,
        default: 10,
        description: 'Topology repulsion baseline/offset (UI 0-100, internal 0-10 after /10 conversion)',
        category: 'forces',
      },
      topologyRepulsionB: {
        type: 'integer',
        min: 0,
        max: 100,
        default: 10,
        description: 'Topology repulsion force scale multiplier (UI 0-100, internal 0-10 after /10 conversion)',
        category: 'forces',
      },

      // Appearance
      backgroundWhiteLevel: {
        type: 'integer',
        min: 0,
        max: 100,
        default: 0,
        description: 'Background color blend (0=#e8f4f8 light blue, 100=#ffffff white)',
        category: 'appearance',
      },
      edgeThickness: {
        type: 'number',
        min: 0.5,
        max: 32,
        default: 1.5,
        description: 'Stroke width of phylogenetic edges',
        category: 'appearance',
      },
      nodeCircleSize: {
        type: 'number',
        min: 0.5,
        max: 8,
        default: 1.0,
        description: 'Radius multiplier for node background circles',
        category: 'appearance',
      },
      graphFontSize: {
        type: 'integer',
        min: 8,
        max: 38,
        default: 11,
        description: 'Font size for node labels in pixels',
        category: 'appearance',
      },
      sidebarFontSize: {
        type: 'integer',
        min: 10,
        max: 24,
        default: 14,
        description: 'Font size for sidebar controls in pixels',
        category: 'appearance',
      },

      // Silhouettes
      silhouetteSizePercent: {
        type: 'integer',
        min: 30,
        max: 300,
        default: 100,
        description: 'Silhouette size relative to default (%)',
        category: 'silhouettes',
      },
      descendantRepresentativeCount: {
        type: 'integer',
        min: 0,
        max: 12,
        default: 3,
        description: 'Number of verified descendant images shown around higher-rank taxonomy nodes',
        category: 'silhouettes',
      },
      descendantRepresentativeImageSizePercent: {
        type: 'integer',
        min: 30,
        max: 200,
        default: 80,
        description: 'Descendant representative image size relative to its base (%)',
        category: 'silhouettes',
      },
      descendantRepresentativeCircleRadius: {
        type: 'number',
        min: 0,
        max: 200,
        default: 24,
        description: 'Radius of the descendant representative image circle in pixels',
        category: 'silhouettes',
      },
      silhouetteXOffset: {
        type: 'integer',
        min: -100,
        max: 100,
        default: 0,
        description: 'Horizontal offset for silhouettes (pixels)',
        category: 'silhouettes',
      },
      silhouetteYOffset: {
        type: 'integer',
        min: -100,
        max: 100,
        default: 0,
        description: 'Vertical offset for silhouettes (pixels)',
        category: 'silhouettes',
      },
      silhouetteGrayscale: {
        type: 'integer',
        min: 0,
        max: 100,
        default: 50,
        description: 'Grayscale amount (0=black, 50=gray, 100=white)',
        category: 'silhouettes',
      },
      silhouetteOpacity: {
        type: 'number',
        min: 0,
        max: 1,
        default: 1.0,
        description: 'Opacity of silhouettes',
        category: 'silhouettes',
      },

      // Toggles
      showNodeDates: {
        type: 'boolean',
        default: true,
        description: 'Display divergence age estimates on nodes',
        category: 'controls',
      },
      showTaxonomyLabels: {
        type: 'boolean',
        default: true,
        description: 'Display taxonomy correspondence labels on nodes',
        category: 'controls',
      },
      reducedTreeView: {
        type: 'boolean',
        default: false,
        description: 'Display a reversible reduced view of safe unary chains',
        category: 'controls',
      },
      nodeDateFontSize: {
        type: 'integer',
        min: 6,
        max: 16,
        default: 8,
        description: 'Font size for node date labels in pixels',
        category: 'appearance',
      },
      showSpeciesEstablishmentDates: {
        type: 'boolean',
        default: false,
        description: 'Display species/taxon establishment/description dates (data not yet available)',
        category: 'controls',
      },
      showAncestralLabels: {
        type: 'boolean',
        default: false,
        description: 'Display clade names on ancestral nodes',
        category: 'controls',
      },

      // Root proximity weighting
      rootProximityWeighting: {
        type: 'number',
        min: 0,
        max: 1,
        default: 0,
        description: 'Edge thickness weighting near root',
        category: 'appearance',
      },

      // Edge elasticity
      edgeElasticityC: {
        type: 'number',
        min: 0,
        max: 10,
        default: 0,
        description: 'Root elasticity adjustment',
        category: 'forces',
      },

      // Root positioning and wind
      lockRootPosition: {
        type: 'boolean',
        default: true,
        description: 'Keep the phylogenetic root fixed in place',
        category: 'forces',
      },
      windDirection: {
        type: 'integer',
        min: 0,
        max: 360,
        default: 0,
        description: 'Wind direction in degrees; 0 is right, 90 is down',
        category: 'forces',
      },
      windStrength: {
        type: 'integer',
        min: 0,
        max: 2000,
        default: 0,
        description: 'Directional wind force (UI 0-2000, internal 0-1.0 via /2000 conversion; 0 disables wind). Wind applies constant acceleration independent of simulation cooling.',
        category: 'forces',
      },

      // Simulation damping
      velocityDecay: {
        type: 'number',
        min: 0.05,
        max: 0.9,
        default: 0.4,
        description: 'Friction: fraction of node velocity removed each tick. Higher values stop motion sooner; lower values preserve momentum.',
        category: 'forces',
      },
      alphaDecay: {
        type: 'number',
        min: 0.001,
        max: 0.1,
        default: 0.02,
        description: 'Cooling: how fast the simulation energy (alpha) decays. Higher values settle sooner; lower values keep the layout active longer.',
        category: 'forces',
      },

      // Grid parameters
      showGrid: {
        type: 'boolean',
        default: true,
        description: 'Display the background grid',
        category: 'appearance',
      },
      gridSpacing: {
        type: 'integer',
        min: 10,
        max: 200,
        default: 50,
        description: 'Distance between minor grid lines in pixels',
        category: 'appearance',
      },
      gridMinorLineWidth: {
        type: 'number',
        min: 0.25,
        max: 5,
        default: 0.5,
        description: 'Stroke width of ordinary grid lines',
        category: 'appearance',
      },
      gridMediumLineWidth: {
        type: 'number',
        min: 0.25,
        max: 5,
        default: 1.0,
        description: 'Stroke width of every-fifth grid line',
        category: 'appearance',
      },
      gridMajorLineWidth: {
        type: 'number',
        min: 0.25,
        max: 5,
        default: 1.5,
        description: 'Stroke width of every-tenth grid line',
        category: 'appearance',
      },
      gridOpacity: {
        type: 'number',
        min: 0,
        max: 1,
        default: 0.3,
        description: 'Opacity of grid lines (0-1)',
        category: 'appearance',
      },

      // Hover highlight settings
      hoverHighlightSize: {
        type: 'integer',
        min: 0,
        max: 200,
        default: 15,
        description: 'Radius of the hover highlight circle in pixels',
        category: 'appearance',
      },
      taxonomySpeciesHoverHighlightSize: {
        type: 'integer',
        min: 0,
        max: 200,
        default: 15,
        description: 'Radius of the hover highlight circle for taxonomy species leaves',
        category: 'appearance',
      },
      taxonomyAncestorHoverHighlightSize: {
        type: 'integer',
        min: 0,
        max: 200,
        default: 15,
        description: 'Radius of the hover highlight circle for non-species taxonomy nodes',
        category: 'appearance',
      },
      hoverHighlightXOffset: {
        type: 'integer',
        min: -50,
        max: 50,
        default: 0,
        description: 'Horizontal offset of hover highlight in pixels',
        category: 'appearance',
      },
      hoverHighlightYOffset: {
        type: 'integer',
        min: -50,
        max: 50,
        default: 0,
        description: 'Vertical offset of hover highlight in pixels',
        category: 'appearance',
      },
      hoverHighlightOpacity: {
        type: 'integer',
        min: 0,
        max: 100,
        default: 70,
        description: 'Opacity of hover highlight in percentage',
        category: 'appearance',
      },

      // Text background settings
      textBackgroundYOffset: {
        type: 'integer',
        min: -50,
        max: 50,
        default: 0,
        description: 'Vertical offset of text backgrounds in pixels',
        category: 'appearance',
      },
      textBackgroundHeight: {
        type: 'number',
        min: 0.5,
        max: 2.0,
        default: 1.2,
        description: 'Height multiplier for text background rectangles',
        category: 'appearance',
      },

      // Silhouette shadow settings
      silhouetteShadowEnabled: {
        type: 'boolean',
        default: true,
        description: 'Display shadow effects beneath silhouettes',
        category: 'appearance',
      },
      silhouetteShadowXOffset: {
        type: 'integer',
        min: -20,
        max: 20,
        default: 2,
        description: 'Horizontal offset of silhouette shadow in pixels',
        category: 'appearance',
      },
      silhouetteShadowYOffset: {
        type: 'integer',
        min: -20,
        max: 20,
        default: 2,
        description: 'Vertical offset of silhouette shadow in pixels',
        category: 'appearance',
      },
      silhouetteShadowOpacity: {
        type: 'number',
        min: 0,
        max: 1,
        default: 0.3,
        description: 'Opacity of silhouette shadows (0-1)',
        category: 'appearance',
      },
    };
  }

  /**
   * Get schema for a single setting or all settings.
   */
  getSchema(key) {
    const allSchema = VisualizationSettings.getSchema();
    return key ? allSchema[key] : allSchema;
  }

  /**
   * Export settings as a YAML string.
   */
  toYAML() {
    const categoryTitles = {
      dataset: 'DATASET',
      treeManipulation: 'TREE MANIPULATION',
      forces: 'FORCES',
      forceLayout: 'FORCE LAYOUT & SPACING',
      appearance: 'APPEARANCE',
      silhouettes: 'SILHOUETTES',
      controls: 'TOGGLES',
      metadata: null,
    };
    const grouped = new Map();
    for (const [key, spec] of Object.entries(VisualizationSettings.getSchema())) {
      if (key === 'version') continue;
      const category = spec.category || 'settings';
      if (!grouped.has(category)) grouped.set(category, []);
      grouped.get(category).push([key, spec]);
    }
    const lines = [
      '# PhyloExplorer Visualization Settings',
      `# Version: ${SETTINGS_SCHEMA_VERSION}`,
      '# Version 1.0 files remain supported; missing version-2 fields use current defaults.',
      '# Generated at: ' + new Date().toISOString(),
    ];

    for (const [category, entries] of grouped) {
      const title = categoryTitles[category]
        || category.replace(/([A-Z])/g, ' $1').toUpperCase();
      lines.push('', `# ${title}`);
      for (const [key, spec] of entries) {
        const value = this.settings[key];
        const scalar = typeof value === 'number'
          ? (spec.type === 'integer' ? String(value) : String(value))
          : String(value);
        const range = spec.min !== undefined && spec.max !== undefined
          ? `; range ${spec.min}..${spec.max}`
          : spec.enum
            ? `; values ${spec.enum.join(', ')}`
            : '';
        lines.push(`${key}: ${scalar}  # ${spec.description}${range}; default ${spec.default}`);
      }
    }

    return lines.join('\n');
  }

  /**
   * Parse settings from YAML string.
   * Returns an object with parsed settings, or throws on error.
   */
  static parseYAMLDocument(yamlString) {
    const settings = {};
    const lines = yamlString.split('\n');
    const schema = VisualizationSettings.getSchema();
    const unsupported = [];
    const malformed = [];
    const seen = new Set();
    let version = '1.0';

    for (const line of lines) {
      const trimmed = line.trim();
      const versionMatch = /^#\s*Version:\s*([^\s#]+)/i.exec(trimmed);
      if (versionMatch) version = versionMatch[1];
      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }

      // Parse key: value
      const colonIndex = trimmed.indexOf(':');
      if (colonIndex === -1) {
        malformed.push(`Malformed line: ${trimmed}`);
        continue;
      }

      const key = trimmed.substring(0, colonIndex).trim();
      const valueStr = trimmed.substring(colonIndex + 1).trim();
      if (!key || !valueStr) {
        malformed.push(`Malformed setting: ${trimmed}`);
        continue;
      }

      // Remove inline comments
      let value = valueStr;
      const commentIndex = valueStr.indexOf('#');
      if (commentIndex !== -1) {
        value = valueStr.substring(0, commentIndex).trim();
      }

      if (!(key in schema)) {
        unsupported.push(key);
        continue;
      }
      if (seen.has(key)) {
        malformed.push(`Duplicate setting: ${key}`);
        continue;
      }
      seen.add(key);

      // Parse value based on type
      const spec = schema[key];
      try {
        if (spec.type === 'boolean') {
          // Anything other than true/false is left as text so validation rejects it.
          const normalized = value.toLowerCase();
          settings[key] = normalized === 'true' ? true : normalized === 'false' ? false : value;
        } else if (spec.type === 'integer') {
          settings[key] = Math.round(parseFloat(value));
        } else if (spec.type === 'number') {
          settings[key] = parseFloat(value);
        } else {
          // Strings may optionally be quoted.
          settings[key] = value.replace(/^(['"])(.*)\1$/, '$2');
        }
      } catch (e) {
        throw new Error(`Failed to parse ${key}: ${value}`);
      }
    }

    return { settings, version, unsupported, malformed };
  }

  static parseYAML(yamlString) {
    return VisualizationSettings.parseYAMLDocument(yamlString).settings;
  }

  /**
   * Load settings from YAML string.
   * Validates all values before updating.
   * Throws on validation error; leaves existing settings unchanged.
   * Handles backward compatibility for new settings like leafCharge.
   */
  loadFromYAML(yamlString) {
    const { settings, errors } = this.prepareImport(yamlString, this.getDefaults());
    if (errors.length) throw new Error(errors.join('\n'));
    this.updateSettings(settings);
  }

  /**
   * Resolve a complete settings object from an imported YAML file without
   * changing the current settings.
   * Fields missing from the file take their values from baseSettings (the
   * application defaults), so older files remain importable. Every present
   * value is validated; invalid values are reported rather than replaced.
   * @param {string} yamlString
   * @param {Object} baseSettings - Values used for fields absent from the file
   * @returns {{settings: Object, errors: string[]}}
   */
  prepareImport(yamlString, baseSettings = this.getDefaults()) {
    const document = VisualizationSettings.parseYAMLDocument(yamlString);
    const parsed = document.settings;
    const errors = [...document.malformed];
    if (!SUPPORTED_YAML_VERSIONS.has(document.version)) {
      errors.push(`Unsupported YAML version ${document.version}; supported versions: ${[...SUPPORTED_YAML_VERSIONS].join(', ')}`);
    }
    if (document.unsupported.length) {
      errors.push(`Unsupported setting(s): ${[...new Set(document.unsupported)].join(', ')}`);
    }

    if (document.version === '1.0'
      && !('leafCharge' in parsed)
      && 'charge' in parsed) {
      parsed.leafCharge = parsed.charge;
    }
    if ('hoverHighlightSize' in parsed) {
      if (!('taxonomySpeciesHoverHighlightSize' in parsed)) {
        parsed.taxonomySpeciesHoverHighlightSize = parsed.hoverHighlightSize;
      }
      if (!('taxonomyAncestorHoverHighlightSize' in parsed)) {
        parsed.taxonomyAncestorHoverHighlightSize = parsed.hoverHighlightSize;
      }
    }

    const settings = {
      ...this.getDefaults(),
      ...baseSettings,
      version: SETTINGS_SCHEMA_VERSION,
    };
    for (const [key, value] of Object.entries(parsed)) {
      try {
        settings[key] = this.validateSetting(key, value);
      } catch (error) {
        errors.push(`${key}: ${error.message}`);
      }
    }

    if (!errors.length) {
      try {
        VisualizationSettings.validateConfiguration(settings);
      } catch (error) {
        errors.push(`Configuration: ${error.message}`);
      }
    }

    return { settings, version: document.version, errors };
  }

  /**
   * Register a listener to be called when settings change.
   * Listener receives the updated settings object.
   */
  onChange(listener) {
    if (typeof listener !== 'function') {
      throw new Error('Listener must be a function');
    }
    this.listeners.push(listener);
  }

  /**
   * Unregister a listener.
   */
  offChange(listener) {
    const index = this.listeners.indexOf(listener);
    if (index !== -1) {
      this.listeners.splice(index, 1);
    }
  }

  /**
   * Notify all listeners of a settings change.
   * @private
   */
  notifyListeners() {
    const current = this.getSettings();
    for (const listener of this.listeners) {
      try {
        listener(current);
      } catch (e) {
        console.error('[VisualizationSettings] Error in listener:', e);
      }
    }
  }
}

export { VisualizationSettings };

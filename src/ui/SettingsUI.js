/**
 * SettingsUI - Bridges between VisualizationSettings and the HTML control panel
 *
 * Responsibilities:
 * - Load and apply default settings on startup
 * - Wire UI sliders/toggles to VisualizationSettings
 * - Update UI display when settings change
 * - Handle YAML import/export
 */

import { VisualizationSettings } from '../settings/VisualizationSettings.js';
import {
  FORCE_FALLOFF_MODELS,
} from '../physics/forceFalloff.js';

class SettingsUI {
  constructor(settings, visualization) {
    this.settings = settings;  // VisualizationSettings instance
    this.viz = visualization;  // ForceDirectedVisualization instance

    // Settings in effect after loading config/default-settings.yaml.
    // Imported files fall back to these for fields they do not contain.
    this.applicationDefaults = VisualizationSettings.getDefaults();

    // Track which UI elements are currently being updated to avoid feedback loops
    this.updatingUI = false;
  }

  /**
   * Control mappings defining how HTML elements connect to settings.
   * Each entry specifies: element ID → { setting name, transform, display element ID, suffix }
   * uiScale: slider value = setting value × uiScale (transform must divide by the same factor).
   * This is the source of truth for control wiring and display updates.
   * @static
   */
  static getControlMap() {
    return {
      // Dataset and tree manipulation controls (applied by index.html via settings.onChange)
      'dataset-selector': { setting: 'dataset', transform: v => v },
      'max-sampled-species': { setting: 'maxSampledSpecies', transform: v => parseInt(v), display: 'max-species-value' },

      // Force/physics controls
      'charge-slider': { setting: 'charge', transform: v => parseInt(v), display: 'charge-value' },
      'leafCharge-slider': { setting: 'leafCharge', transform: v => parseInt(v), display: 'leafCharge-value' },
      'link-slider': { setting: 'linkStrength', transform: v => parseFloat(v), display: 'link-value' },
      'root-link-strength-slider': { setting: 'rootLinkStrength', transform: v => parseInt(v), display: 'root-link-strength-value' },
      'age-link-strength-slider': { setting: 'ageLinkStrength', transform: v => parseFloat(v), display: 'age-link-strength-value', suffix: '' },
      'edge-thickness-slider': { setting: 'edgeThickness', transform: v => parseFloat(v), display: 'edge-thickness-value' },

      // Topology repulsion equation: F = B * (A + X) / D
      'topology-repulsion-a-slider': { setting: 'topologyRepulsionA', transform: v => parseFloat(v), display: 'topology-repulsion-a-value' },
      'topology-repulsion-b-slider': { setting: 'topologyRepulsionB', transform: v => parseFloat(v), display: 'topology-repulsion-b-value' },
      'topology-repulsion-x-slider': { setting: 'topologyRepulsionX', transform: v => parseInt(v), display: 'topology-repulsion-x-value' },
      'topology-falloff-model': { setting: 'topologyFalloffModel', transform: v => v },
      'topology-distance-min': { setting: 'topologyDistanceMin', transform: v => parseFloat(v), display: 'topology-distance-min-value' },
      'topology-distance-max': { setting: 'topologyDistanceMax', transform: v => parseFloat(v), display: 'topology-distance-max-value' },
      'topology-force-min': { setting: 'topologyForceMin', transform: v => parseFloat(v), display: 'topology-force-min-value' },
      'topology-force-max': { setting: 'topologyForceMax', transform: v => parseFloat(v), display: 'topology-force-max-value' },
      'topology-force-base': { setting: 'topologyForceBase', transform: v => parseFloat(v), display: 'topology-force-base-value' },
      'topology-force-multiplier': { setting: 'topologyForceMultiplier', transform: v => parseFloat(v), display: 'topology-force-multiplier-value' },
      'topology-linear-end': { setting: 'topologyLinearEnd', transform: v => parseFloat(v), display: 'topology-linear-end-value' },
      'topology-exponential-decay': { setting: 'topologyExponentialDecay', transform: v => parseFloat(v), display: 'topology-exponential-decay-value' },
      'topology-power-exponent': { setting: 'topologyPowerExponent', transform: v => parseFloat(v), display: 'topology-power-exponent-value' },
      'topology-power-scale': { setting: 'topologyPowerScale', transform: v => parseFloat(v), display: 'topology-power-scale-value' },
      'topology-inverse-square-scale': { setting: 'topologyInverseSquareScale', transform: v => parseFloat(v), display: 'topology-inverse-square-scale-value' },
      'topology-inverse-square-offset': { setting: 'topologyInverseSquareOffset', transform: v => parseFloat(v), display: 'topology-inverse-square-offset-value' },
      'topology-logistic-midpoint': { setting: 'topologyLogisticMidpoint', transform: v => parseFloat(v), display: 'topology-logistic-midpoint-value' },
      'topology-logistic-steepness': { setting: 'topologyLogisticSteepness', transform: v => parseFloat(v), display: 'topology-logistic-steepness-value' },
      'link-distance': { setting: 'linkDistance', transform: v => parseFloat(v), display: 'link-distance-value' },
      'charge-distance-min': { setting: 'chargeDistanceMin', transform: v => parseFloat(v), display: 'charge-distance-min-value' },
      'charge-distance-max': { setting: 'chargeDistanceMax', transform: v => parseFloat(v), display: 'charge-distance-max-value' },
      'charge-theta': { setting: 'chargeTheta', transform: v => parseFloat(v), display: 'charge-theta-value' },
      'collision-radius-internal': { setting: 'collisionRadiusInternal', transform: v => parseFloat(v), display: 'collision-radius-internal-value' },
      'collision-radius-leaf': { setting: 'collisionRadiusLeaf', transform: v => parseFloat(v), display: 'collision-radius-leaf-value' },
      'collision-strength': { setting: 'collisionStrength', transform: v => parseFloat(v), display: 'collision-strength-value' },
      'spawn-displacement-min': { setting: 'spawnDisplacementMin', transform: v => parseFloat(v), display: 'spawn-displacement-min-value' },
      'spawn-displacement-max': { setting: 'spawnDisplacementMax', transform: v => parseFloat(v), display: 'spawn-displacement-max-value' },
      'temporal-distance-mode-toggle': { setting: 'temporalDistanceMode', transform: v => v.checked, isToggle: true },
      'temporal-x-mode-toggle': { setting: 'temporalXMode', transform: v => v.checked, isToggle: true },
      'temporal-distance-interpretation': { setting: 'temporalDistanceInterpretation', transform: v => v },
      'temporal-pixels-per-unit': { setting: 'temporalPixelsPerUnit', transform: v => parseFloat(v), display: 'temporal-pixels-per-unit-value' },
      'temporal-missing-policy': { setting: 'temporalMissingPolicy', transform: v => v },

      // Root positioning and wind controls
      'lock-root-position-toggle': { setting: 'lockRootPosition', transform: v => v.checked, isToggle: true },
      'wind-direction-slider': { setting: 'windDirection', transform: v => parseInt(v), display: 'wind-direction-value', suffix: '°' },
      'wind-strength-slider': { setting: 'windStrength', transform: v => parseInt(v), display: 'wind-strength-value' },

      // Simulation damping controls
      'velocity-decay-slider': { setting: 'velocityDecay', transform: v => parseFloat(v), display: 'velocity-decay-value' },
      'alpha-decay-slider': { setting: 'alphaDecay', transform: v => parseFloat(v), display: 'alpha-decay-value' },

      // Appearance controls
      'background-white-level-slider': { setting: 'backgroundWhiteLevel', transform: v => parseInt(v), display: 'background-white-level-value', suffix: '%' },
      'node-circle-slider': { setting: 'nodeCircleSize', transform: v => parseFloat(v), display: 'node-circle-value' },
      'font-size-slider': { setting: 'graphFontSize', transform: v => parseInt(v), display: 'font-size-value' },
      'sidebar-font-size-slider': { setting: 'sidebarFontSize', transform: v => parseInt(v), display: 'sidebar-font-size-value' },

      // Silhouette controls
      'silhouette-size-slider': { setting: 'silhouetteSizePercent', transform: v => parseInt(v), display: 'silhouette-size-value', suffix: '%' },
      'descendant-representative-count-slider': { setting: 'descendantRepresentativeCount', transform: v => parseInt(v), display: 'descendant-representative-count-value' },
      'descendant-representative-size-slider': { setting: 'descendantRepresentativeImageSizePercent', transform: v => parseInt(v), display: 'descendant-representative-size-value', suffix: '%' },
      'descendant-representative-radius-slider': { setting: 'descendantRepresentativeCircleRadius', transform: v => parseFloat(v), display: 'descendant-representative-radius-value', suffix: 'px' },
      'silhouette-x-offset-slider': { setting: 'silhouetteXOffset', transform: v => parseInt(v), display: 'silhouette-x-offset-value', suffix: 'px' },
      'silhouette-y-offset-slider': { setting: 'silhouetteYOffset', transform: v => parseInt(v), display: 'silhouette-y-offset-value', suffix: 'px' },
      'silhouette-grayscale-slider': { setting: 'silhouetteGrayscale', transform: v => parseInt(v), display: 'silhouette-grayscale-value', suffix: '%' },
      'silhouette-opacity-slider': { setting: 'silhouetteOpacity', transform: v => parseFloat(v) / 100, uiScale: 100, display: 'silhouette-opacity-value', suffix: '%' },

      // Hover highlight controls
      'hover-highlight-size-slider': { setting: 'hoverHighlightSize', transform: v => parseInt(v), display: 'hover-highlight-size-value', suffix: 'px' },
      'taxonomy-species-hover-highlight-size-slider': { setting: 'taxonomySpeciesHoverHighlightSize', transform: v => parseInt(v), display: 'taxonomy-species-hover-highlight-size-value', suffix: 'px' },
      'taxonomy-ancestor-hover-highlight-size-slider': { setting: 'taxonomyAncestorHoverHighlightSize', transform: v => parseInt(v), display: 'taxonomy-ancestor-hover-highlight-size-value', suffix: 'px' },
      'hover-highlight-x-offset-slider': { setting: 'hoverHighlightXOffset', transform: v => parseInt(v), display: 'hover-highlight-x-offset-value', suffix: 'px' },
      'hover-highlight-y-offset-slider': { setting: 'hoverHighlightYOffset', transform: v => parseInt(v), display: 'hover-highlight-y-offset-value', suffix: 'px' },
      'hover-highlight-opacity-slider': { setting: 'hoverHighlightOpacity', transform: v => parseInt(v), display: 'hover-highlight-opacity-value', suffix: '%' },

      // Text background controls
      'text-background-y-offset-slider': { setting: 'textBackgroundYOffset', transform: v => parseInt(v), display: 'text-background-y-offset-value', suffix: 'px' },
      'text-background-height-slider': { setting: 'textBackgroundHeight', transform: v => parseFloat(v), display: 'text-background-height-value', suffix: 'x' },

      // Silhouette shadow controls
      'silhouette-shadow-enabled-toggle': { setting: 'silhouetteShadowEnabled', transform: v => v.checked, isToggle: true },
      'silhouette-shadow-x-offset-slider': { setting: 'silhouetteShadowXOffset', transform: v => parseInt(v), display: 'silhouette-shadow-x-offset-value', suffix: 'px' },
      'silhouette-shadow-y-offset-slider': { setting: 'silhouetteShadowYOffset', transform: v => parseInt(v), display: 'silhouette-shadow-y-offset-value', suffix: 'px' },
      'silhouette-shadow-opacity-slider': { setting: 'silhouetteShadowOpacity', transform: v => parseFloat(v) / 100, uiScale: 100, display: 'silhouette-shadow-opacity-value', suffix: '%' },

      // Grid controls
      'show-grid-toggle': { setting: 'showGrid', transform: v => v.checked, isToggle: true },
      'grid-spacing-slider': { setting: 'gridSpacing', transform: v => parseInt(v), display: 'grid-spacing-value' },
      'grid-minor-width-slider': { setting: 'gridMinorLineWidth', transform: v => parseFloat(v), display: 'grid-minor-width-value' },
      'grid-medium-width-slider': { setting: 'gridMediumLineWidth', transform: v => parseFloat(v), display: 'grid-medium-width-value' },
      'grid-major-width-slider': { setting: 'gridMajorLineWidth', transform: v => parseFloat(v), display: 'grid-major-width-value' },
      'grid-opacity-slider': { setting: 'gridOpacity', transform: v => parseFloat(v), display: 'grid-opacity-value' },

      // Toggle controls
      'show-node-dates-toggle': { setting: 'showNodeDates', transform: v => v.checked, isToggle: true },
      'show-taxonomy-labels-toggle': { setting: 'showTaxonomyLabels', transform: v => v.checked, isToggle: true },
      'reduced-tree-view-toggle': { setting: 'reducedTreeView', transform: v => v.checked, isToggle: true },
      'node-date-font-size-slider': { setting: 'nodeDateFontSize', transform: v => parseInt(v), display: 'node-date-font-size-display', suffix: 'px' },
      'show-species-establishment-dates-toggle': { setting: 'showSpeciesEstablishmentDates', transform: v => v.checked, isToggle: true },
      'show-ancestral-labels-toggle': { setting: 'showAncestralLabels', transform: v => v.checked, isToggle: true },
    };
  }

  /**
   * Initialize UI by loading defaults and wiring controls
   */
  async initialize({ preserveDataset = null } = {}) {
    // Load default settings from repository config
    await this._loadDefaultSettings();
    if (preserveDataset) {
      this.settings.setSetting('dataset', preserveDataset);
    }
    this.applicationDefaults = this.settings.getSettings();

    // Wire all existing controls to the settings system
    this._wireControls();
    this._wireForceLayoutReset();

    // Listen for settings changes and update UI
    this.settings.onChange((newSettings) => {
      if (!this.updatingUI) {
        this._updateUIFromSettings(newSettings);
      }

      this._applySettingsToVisualization(newSettings);
    });

    // Apply initial settings explicitly
    // Settings loaded before listener registration may not have been applied
    const current = this.settings.getSettings();
    this._updateUIFromSettings(current);
    this._applySettingsToVisualization(current);

    // Add import/export buttons
    this._addImportExportButtons();
  }

  /**
   * Load default settings from config/default-settings.yaml
   * @private
   */
  async _loadDefaultSettings() {
    try {
      const response = await fetch('./config/default-settings.yaml', { cache: 'no-cache' });
      if (!response.ok) {
        console.warn('Could not load default settings: HTTP', response.status);
        // Use in-code defaults
        return;
      }

      const yamlText = await response.text();
      const defaultSettings = VisualizationSettings.parseYAML(yamlText);

      // Apply all defaults atomically in a single update
      this.settings.updateSettings(defaultSettings);

      console.log('[Settings] Loaded defaults from config/default-settings.yaml');
    } catch (error) {
      console.error('[Settings] Error loading defaults:', error);
    }
  }

  /**
   * Wire HTML controls to settings
   * This connects existing sliders and toggles to the VisualizationSettings system
   * @private
   */
  _wireControls() {
    const controlMap = SettingsUI.getControlMap();

    let wiredCount = 0;
    let skippedCount = 0;

    Object.entries(controlMap).forEach(([elementId, config]) => {
      const element = document.getElementById(elementId);
      if (!element) {
        // Control doesn't exist in this version - skip it
        skippedCount++;
        return;
      }

      wiredCount++;

      // Wire control to settings (<select> also fires 'input' on change)
      element.addEventListener('input', (e) => {
        try {
          this.updatingUI = true;
          const value = config.transform(
            config.isToggle ? e.target : e.target.value
          );
          if (config.setting === 'temporalDistanceMode' && value === true) {
            const xToggle = document.getElementById('temporal-x-mode-toggle');
            if (xToggle) xToggle.checked = false;
          }
          if (config.setting === 'temporalXMode' && value === true) {
            const distanceToggle = document.getElementById('temporal-distance-mode-toggle');
            if (distanceToggle) distanceToggle.checked = false;
          }
          this.settings.setSetting(config.setting, value);
          this.updatingUI = false;

          // Update display if this control has a value display
          if (config.display) {
            const displayElement = document.getElementById(config.display);
            if (displayElement) {
              // For display, use the raw slider value (not the transformed value)
              // This ensures users see "300" not "-300" for charge
              let displayValue = e.target.value;
              if (config.suffix) {
                displayValue = displayValue + config.suffix;
              }
              displayElement.textContent = displayValue;
            }
          }
        } catch (error) {
          console.error(`[SettingsUI] Error handling control '${elementId}':`, error);
          const feedback = document.getElementById('force-layout-validation');
          if (feedback) {
            feedback.textContent = error.message;
            if (feedback.dataset) feedback.dataset.state = 'error';
          }
          this.updatingUI = false;
        }
      });
    });

    console.log(`[SettingsUI] Wired ${wiredCount} controls, skipped ${skippedCount} missing controls`);
  }

  _wireForceLayoutReset() {
    const button = document.getElementById?.('force-layout-reset');
    if (typeof button?.addEventListener !== 'function') return;
    button.addEventListener('click', () => {
      const defaults = VisualizationSettings.getDefaults();
      const keys = Object.keys(defaults).filter(key =>
        key.startsWith('topology')
        || key === 'linkDistance'
        || key.startsWith('spawnDisplacement')
        || key.startsWith('chargeDistance')
        || key === 'chargeTheta'
        || key.startsWith('collision')
      );
      const reset = Object.fromEntries(keys.map(key => [key, defaults[key]]));
      this.settings.updateSettings(reset);
      this._updateUIFromSettings(this.settings.getSettings());
    });
  }

  _updateForceDiagnostics() {
    if (typeof document?.getElementById !== 'function') return;
    const equation = document.getElementById('force-layout-equation');
    const variables = document.getElementById('force-layout-variables');
    const bounds = document.getElementById('force-layout-bounds');
    const samples = document.getElementById('force-layout-samples');
    const validation = document.getElementById('force-layout-validation');
    const curve = document.getElementById('force-layout-curve');
    const diagnostics = this.viz?.getTopologyForceDiagnostics?.();
    if (!diagnostics) return;

    const model = FORCE_FALLOFF_MODELS[diagnostics.config.model];
    if (equation && model) equation.textContent = model.equation;
    if (variables && model) {
      const common =
        'D: graph distance (dimensionless edge count); d_min/d_max: effective distance bounds; ' +
        't = clamp((D - d_min) / (d_max - d_min), 0, 1); F: force magnitude (simulation units/tick).';
      variables.textContent = `${common} Increasing decay, exponent, or steepness generally reduces or sharpens longer-distance influence. Scale and multiplier increase magnitude.`;
    }
    if (bounds) {
      bounds.textContent =
        `Force ${diagnostics.config.forceMin}–${diagnostics.config.forceMax}; ` +
        `distance ${diagnostics.config.distanceMin}–${diagnostics.config.distanceMax}; ` +
        `base ${diagnostics.config.baseMagnitude.toFixed(3)}; multiplier ${diagnostics.config.multiplier}.`;
    }
    if (samples) {
      const useful = [0, .25, .5, .75, 1].map(ratio =>
        diagnostics.samples[Math.round(ratio * (diagnostics.samples.length - 1))]
      ).filter(Boolean);
      samples.textContent = useful.map(point =>
        `D=${point.distance.toFixed(2)}: ${point.force.toFixed(4)}`
      ).join(' · ');
    }
    if (validation) {
      validation.textContent = diagnostics.errors.length
        ? diagnostics.errors.join(' ')
        : 'Valid configuration. Force, topology, link, many-body, and collision changes reheat the simulation; curve and equation updates are display-only.';
      if (validation.dataset) {
        validation.dataset.state = diagnostics.errors.length ? 'error' : 'valid';
      }
    }
    if (curve && typeof curve.setAttribute === 'function' && diagnostics.samples.length) {
      const width = 260;
      const height = 92;
      const maxForce = Math.max(...diagnostics.samples.map(point => point.force), 1);
      const points = diagnostics.samples.map((point, index) => {
        const x = 4 + index * (width - 8) / Math.max(1, diagnostics.samples.length - 1);
        const y = height - 4 - point.force / maxForce * (height - 8);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      curve.setAttribute('points', points);
    }
  }

  /**
   * Update UI controls from settings
   * Synchronizes slider values and display labels with current settings.
   * @private
   */
  _updateUIFromSettings(settings) {
    const controlMap = SettingsUI.getControlMap();

    // Update all controls based on controlMap
    Object.entries(controlMap).forEach(([elementId, config]) => {
      const element = document.getElementById(elementId);
      if (!element) return;

      const settingValue = settings[config.setting];
      if (settingValue === undefined) return;

      if (config.isToggle) {
        // Toggle control
        element.checked = settingValue;
      } else {
        // Slider control: update value and display label
        let sliderValue = settingValue;

        // Opacity settings are stored as 0-1 but shown on 0-100 sliders
        if (config.uiScale) {
          sliderValue = Math.round(settingValue * config.uiScale);
        }

        element.value = sliderValue;

        // Update display label if this control has one
        if (config.display) {
          const displayElement = document.getElementById(config.display);
          if (displayElement) {
            let displayValue = element.value;  // Use slider value, not transformed value
            if (config.suffix) {
              displayValue = displayValue + config.suffix;
            }
            displayElement.textContent = displayValue;
          }
        }
      }
    });
  }

  /**
   * Point the settings at a new visualization (e.g. after a dataset switch)
   * and apply the current settings to it.
   */
  setVisualization(visualization) {
    this.viz = visualization;
    this._applySettingsToVisualization(this.settings.getSettings());
    this._updateUIFromSettings(this.settings.getSettings());
  }

  /**
   * Import settings from YAML text.
   * Missing fields use the application defaults; if any present value is
   * invalid, nothing is changed.
   * @param {string} yamlContent
   * @returns {{success: boolean, errors: string[]}}
   */
  importYAML(yamlContent) {
    const { settings, errors } = this.settings.prepareImport(yamlContent, this.applicationDefaults);
    if (errors.length > 0) {
      return { success: false, errors };
    }
    this.settings.updateSettings(settings);
    return { success: true, errors: [] };
  }

  /**
   * Apply settings to visualization.
   * dataset, maxSampledSpecies, showNodeDates and showAncestralLabels need
   * application state (loaded data, TreeManipulation) and are applied by index.html.
   * @private
   */
  _applySettingsToVisualization(settings) {
    if (!this.viz) return;

    // Apply force parameters
    if (settings.charge !== undefined) {
      this.viz.setChargeStrength(-settings.charge);  // Negate for repulsion
    }
    if (settings.leafCharge !== undefined) {
      this.viz.setLeafChargeStrength(-settings.leafCharge);  // Negate for repulsion
    }
    if (settings.linkStrength !== undefined) {
      this.viz.setLinkStrength(settings.linkStrength);
    }
    if (settings.rootLinkStrength !== undefined) {
      this.viz.setRootLinkStrength(settings.rootLinkStrength);
    }
    if (settings.ageLinkStrength !== undefined) {
      this.viz.setAgeLinkStrength(settings.ageLinkStrength);
    }
    if (settings.lockRootPosition !== undefined) {
      this.viz.setRootLocked(settings.lockRootPosition);
    }
    if (settings.windDirection !== undefined) {
      this.viz.setWindDirection(settings.windDirection);
    }
    if (settings.windStrength !== undefined) {
      this.viz.setWindStrength(settings.windStrength);
    }
    if (settings.velocityDecay !== undefined) {
      this.viz.setVelocityDecay(settings.velocityDecay);
    }
    if (settings.alphaDecay !== undefined) {
      this.viz.setAlphaDecay(settings.alphaDecay);
    }

    // Apply topology repulsion parameters (A, B, X)
    if (settings.topologyRepulsionA !== undefined) {
      this.viz.setTopologyRepulsionA(settings.topologyRepulsionA);
    }
    if (settings.topologyRepulsionB !== undefined) {
      this.viz.setTopologyRepulsionB(settings.topologyRepulsionB);
    }
    if (settings.topologyRepulsionX !== undefined) {
      this.viz.setTopologyRepulsionX(settings.topologyRepulsionX);
    }
    const topologyConfig = {
      model: settings.topologyFalloffModel,
      distanceMin: settings.topologyDistanceMin,
      distanceMax: settings.topologyDistanceMax,
      forceMin: settings.topologyForceMin,
      forceMax: settings.topologyForceMax,
      baseMagnitude: settings.topologyForceBase,
      multiplier: settings.topologyForceMultiplier,
      linearEnd: settings.topologyLinearEnd,
      exponentialDecay: settings.topologyExponentialDecay,
      powerExponent: settings.topologyPowerExponent,
      powerScale: settings.topologyPowerScale,
      inverseSquareScale: settings.topologyInverseSquareScale,
      inverseSquareOffset: settings.topologyInverseSquareOffset,
      logisticMidpoint: settings.topologyLogisticMidpoint,
      logisticSteepness: settings.topologyLogisticSteepness,
    };
    this.viz.setTopologyForceConfig(topologyConfig);
    this.viz.setLinkDistance(settings.linkDistance);
    if (typeof this.viz.setTemporalDistanceMode === 'function') {
      this.viz.setTemporalDistanceMode(settings.temporalDistanceMode, {
        interpretation: settings.temporalDistanceInterpretation,
        pixelsPerUnit: settings.temporalPixelsPerUnit,
        // Legacy bound and zero-policy fields are intentionally accepted for YAML
        // compatibility but are not used by rigid temporal constraints.
        minimumPixels: settings.temporalDistanceMin,
        maximumPixels: settings.temporalDistanceMax,
        zeroPolicy: settings.temporalZeroPolicy,
        missingPolicy: settings.temporalMissingPolicy,
      });
    }
    if (typeof this.viz.setTemporalXMode === 'function') {
      this.viz.setTemporalXMode(settings.temporalXMode, {
        interpretation: settings.temporalDistanceInterpretation,
        pixelsPerUnit: settings.temporalPixelsPerUnit,
      });
    }
    this.viz.setManyBodyParameters({
      distanceMin: settings.chargeDistanceMin,
      distanceMax: settings.chargeDistanceMax,
      theta: settings.chargeTheta,
    });
    this.viz.setCollisionParameters({
      radiusInternal: settings.collisionRadiusInternal,
      radiusLeaf: settings.collisionRadiusLeaf,
      strength: settings.collisionStrength,
    });
    this.viz.setSpawnParameters({
      minimum: settings.spawnDisplacementMin,
      maximum: settings.spawnDisplacementMax,
    });
    this._updateForceDiagnostics();

    // Apply appearance parameters
    if (settings.backgroundWhiteLevel !== undefined) {
      this.viz.setBackgroundWhiteLevel(settings.backgroundWhiteLevel);
    }
    if (settings.edgeThickness !== undefined) {
      this.viz.setEdgeThickness(settings.edgeThickness);
    }
    if (settings.nodeCircleSize !== undefined) {
      this.viz.setNodeCircleSize(settings.nodeCircleSize);
    }
    if (settings.graphFontSize !== undefined) {
      this.viz.setGraphFontSize(settings.graphFontSize);
    }

    // Apply silhouette parameters
    if (settings.silhouetteSizePercent !== undefined) {
      this.viz.setSilhouetteSize(settings.silhouetteSizePercent);
    }
    if (settings.descendantRepresentativeCount !== undefined) {
      this.viz.setDescendantRepresentativeCount?.(
        settings.descendantRepresentativeCount
      );
    }
    if (settings.descendantRepresentativeImageSizePercent !== undefined) {
      this.viz.setDescendantRepresentativeImageSize?.(
        settings.descendantRepresentativeImageSizePercent
      );
    }
    if (settings.descendantRepresentativeCircleRadius !== undefined) {
      this.viz.setDescendantRepresentativeCircleRadius?.(
        settings.descendantRepresentativeCircleRadius
      );
    }
    if (settings.silhouetteXOffset !== undefined) {
      this.viz.setSilhouetteXOffset(settings.silhouetteXOffset);
    }
    if (settings.silhouetteYOffset !== undefined) {
      this.viz.setSilhouetteYOffset(settings.silhouetteYOffset);
    }
    if (settings.silhouetteOpacity !== undefined) {
      this.viz.setSilhouetteOpacity(settings.silhouetteOpacity);
    }
    if (settings.silhouetteGrayscale !== undefined) {
      this.viz.setSilhouetteGrayscale(settings.silhouetteGrayscale);
    }

    // Apply CSS-based parameters
    if (settings.sidebarFontSize !== undefined) {
      document.documentElement.style.setProperty('--sidebar-font-size', settings.sidebarFontSize + 'px');
    }

    // Apply toggle parameters
    if (settings.showNodeDates !== undefined) {
      // Note: these require additional data, handled separately
    }
    if (settings.nodeDateFontSize !== undefined) {
      this.viz.setNodeDateFontSize(settings.nodeDateFontSize);
    }
    if (settings.showSpeciesEstablishmentDates !== undefined) {
      // Placeholder: data sources not yet available
    }

    // Apply grid parameters
    if (settings.showGrid !== undefined) {
      this.viz.setShowGrid(settings.showGrid);
    }
    if (settings.gridSpacing !== undefined) {
      this.viz.setGridSpacing(settings.gridSpacing);
    }
    if (settings.gridMinorLineWidth !== undefined) {
      this.viz.setGridMinorLineWidth(settings.gridMinorLineWidth);
    }
    if (settings.gridMediumLineWidth !== undefined) {
      this.viz.setGridMediumLineWidth(settings.gridMediumLineWidth);
    }
    if (settings.gridMajorLineWidth !== undefined) {
      this.viz.setGridMajorLineWidth(settings.gridMajorLineWidth);
    }
    if (settings.gridOpacity !== undefined) {
      this.viz.setGridOpacity(settings.gridOpacity);
    }
    
    // Apply text background parameters
    if (settings.textBackgroundYOffset !== undefined) {
      this.viz.setTextBackgroundYOffset(settings.textBackgroundYOffset);
    }
    if (settings.textBackgroundHeight !== undefined) {
      this.viz.setTextBackgroundHeight(settings.textBackgroundHeight);
    }
    // Apply hover highlight parameters
    if (settings.hoverHighlightSize !== undefined) {
      this.viz.setHoverHighlightSize(settings.hoverHighlightSize);
    }
    if (settings.taxonomySpeciesHoverHighlightSize !== undefined) {
      this.viz.setTaxonomySpeciesHoverHighlightSize?.(
        settings.taxonomySpeciesHoverHighlightSize
      );
    }
    if (settings.taxonomyAncestorHoverHighlightSize !== undefined) {
      this.viz.setTaxonomyAncestorHoverHighlightSize?.(
        settings.taxonomyAncestorHoverHighlightSize
      );
    }
    if (settings.hoverHighlightXOffset !== undefined) {
      this.viz.setHoverHighlightXOffset(settings.hoverHighlightXOffset);
    }
    if (settings.hoverHighlightYOffset !== undefined) {
      this.viz.setHoverHighlightYOffset(settings.hoverHighlightYOffset);
    }
    if (settings.hoverHighlightOpacity !== undefined) {
      this.viz.setHoverHighlightOpacity(settings.hoverHighlightOpacity);
    }

    // Apply silhouette shadow parameters
    if (settings.silhouetteShadowEnabled !== undefined) {
      this.viz.setSilhouetteShadowEnabled(settings.silhouetteShadowEnabled);
    }
    if (settings.silhouetteShadowXOffset !== undefined) {
      this.viz.setSilhouetteShadowXOffset(settings.silhouetteShadowXOffset);
    }
    if (settings.silhouetteShadowYOffset !== undefined) {
      this.viz.setSilhouetteShadowYOffset(settings.silhouetteShadowYOffset);
    }
    if (settings.silhouetteShadowOpacity !== undefined) {
      this.viz.setSilhouetteShadowOpacity(settings.silhouetteShadowOpacity);
    }

    if (settings.showAncestralLabels !== undefined) {
      // Note: these require additional data, handled separately
    }
  }

  /**
   * Add YAML import/export buttons to the UI
   * @private
   */
  _addImportExportButtons() {
    // Find the settings panel (look for a good place to put these buttons)
    const configurationPanel =
      document.getElementById('sidebar-configuration-panel');
    const panel = (
      configurationPanel &&
      typeof configurationPanel.appendChild === 'function'
    ) ? configurationPanel :
      document.querySelector('.settings-panel') ||
      document.querySelector('.sidebar') ||
      document.querySelector('aside') ||
      document.querySelector('#sidebar');
    if (!panel) {
      console.warn('[SettingsUI] Could not find panel for import/export buttons');
      return;
    }

    // Create a settings management section
    const section = document.createElement('div');
    section.className = 'settings-management';
    section.innerHTML = `
      <h3>Settings Management</h3>
      <button id="export-settings-btn" class="settings-btn">Export Settings as YAML</button>
      <button id="import-settings-btn" class="settings-btn">Import Settings from YAML</button>
      <p class="info-text" style="font-size: 0.9em;">
        Export current settings to a YAML file for backup or sharing.
        Import a previously exported file to restore settings.
      </p>
    `;

    panel.appendChild(section);

    const bottomLogo = document.querySelector('.sidebar-bottom-logo');
    if (bottomLogo &&
        panel.id !== 'sidebar-configuration-panel') {
      panel.appendChild(bottomLogo);
    }

    // Wire export button
    document.getElementById('export-settings-btn').addEventListener('click', () => {
      this._exportSettings();
    });

    // Wire import button
    document.getElementById('import-settings-btn').addEventListener('click', () => {
      this._showImportDialog();
    });
  }

  /**
   * Export current settings to a YAML file
   * @private
   */
  _exportSettings() {
    const yamlContent = this.settings.toYAML();

    // Create a blob and download
    const blob = new Blob([yamlContent], { type: 'text/yaml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `phyloexplorer-settings-${new Date().toISOString().split('T')[0]}.yaml`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    console.log('[SettingsUI] Settings exported');
  }

  /**
   * Show file import dialog and import settings
   * @private
   */
  _showImportDialog() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.yaml,.yml';

    input.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const { success, errors } = this.importYAML(event.target.result);

          if (!success) {
            alert('Settings import cancelled due to validation errors:\n' + errors.join('\n'));
            console.log('[SettingsUI] Import validation failed; no settings changed');
            return;
          }

          alert('Settings imported successfully!');
          console.log('[SettingsUI] Settings imported from file');
        } catch (error) {
          alert('Error parsing YAML file: ' + error.message);
          console.error('[SettingsUI] Import error:', error);
        }
      };

      reader.readAsText(file);
    });

    document.body.appendChild(input);
    input.click();
    document.body.removeChild(input);
  }
}

// Export for use in index.html and other modules
export default SettingsUI;

if (typeof window !== 'undefined') {
  window.SettingsUI = SettingsUI;
}

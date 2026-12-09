import { test } from 'node:test';
import assert from 'assert/strict';
import { VisualizationSettings, resolveLegacyDataset } from './VisualizationSettings.js';

// Tests for VisualizationSettings - Defaults and Initialization
test('VisualizationSettings: initialize with defaults', () => {
  const settings = new VisualizationSettings();
  const current = settings.getSettings();
  assert.equal(current.charge, 300);
  assert.equal(current.linkStrength, 0.5);
});

test('VisualizationSettings: has sensible defaults', () => {
  const defaults = VisualizationSettings.getDefaults();
  assert(defaults.hasOwnProperty('charge'));
  assert(defaults.hasOwnProperty('linkStrength'));
});

test('manual layout settings serialize JSON records and noise deterministically', () => {
  const settings = new VisualizationSettings();
  assert.equal(settings.getSettings().manualLayoutRecords, '{}');
  assert.equal(settings.getSettings().layoutSeed, 2026);
  assert.equal(settings.getSettings().layoutNoise, 50);
  settings.updateSettings({
    manualLayoutRecords: '{"taxonomy:col-base-taxonomy:node-a":{"x":12,"y":34,"locked":true}}',
    layoutSeed: 42,
    layoutNoise: 0,
  });
  const restored = new VisualizationSettings();
  restored.loadFromYAML(settings.toYAML());
  assert.equal(
    restored.getSettings().manualLayoutRecords,
    settings.getSettings().manualLayoutRecords
  );
  assert.equal(restored.getSettings().layoutSeed, 42);
  assert.equal(restored.getSettings().layoutNoise, 0);
  assert.throws(
    () => restored.setSetting('manualLayoutRecords', '{bad'),
    /Invalid manualLayoutRecords/
  );
});

test('scientific visibility filters default off and round-trip independently', () => {
  const settings = new VisualizationSettings();
  const defaults = settings.getSettings();
  for (const key of [
    'taxonomyFilterPhylopic',
    'taxonomyFilterWikipedia',
    'taxonomyFilterShared',
    'phylogenyFilterPhylopic',
    'phylogenyFilterWikipedia',
    'phylogenyFilterShared',
  ]) {
    assert.equal(defaults[key], false);
  }
  settings.updateSettings({
    taxonomyFilterPhylopic: true,
    taxonomyFilterShared: true,
    phylogenyFilterWikipedia: true,
  });
  const restored = new VisualizationSettings();
  restored.loadFromYAML(settings.toYAML());
  assert.equal(restored.getSettings().taxonomyFilterPhylopic, true);
  assert.equal(restored.getSettings().taxonomyFilterWikipedia, false);
  assert.equal(restored.getSettings().taxonomyFilterShared, true);
  assert.equal(restored.getSettings().phylogenyFilterPhylopic, false);
  assert.equal(restored.getSettings().phylogenyFilterWikipedia, true);
  assert.equal(restored.getSettings().phylogenyFilterShared, false);
});

// Tests for Validation
test('VisualizationSettings: validate and bound integer values', () => {
  const settings = new VisualizationSettings();
  settings.setSetting('charge', 2000);
  assert.equal(settings.getSettings().charge, 1500);
  settings.setSetting('charge', -100);
  assert.equal(settings.getSettings().charge, 0);
});

test('VisualizationSettings: validate boolean values', () => {
  const settings = new VisualizationSettings();
  settings.setSetting('showNodeDates', true);
  assert.equal(settings.getSettings().showNodeDates, true);
});

test('VisualizationSettings: throw on unknown setting', () => {
  const settings = new VisualizationSettings();
  assert.throws(() => settings.setSetting('unknownSetting', 42));
});

// Tests for Setting Updates
test('VisualizationSettings: update a single setting', () => {
  const settings = new VisualizationSettings();
  settings.setSetting('charge', 500);
  assert.equal(settings.getSettings().charge, 500);
});

test('VisualizationSettings: return true if setting changed', () => {
  const settings = new VisualizationSettings();
  const changed = settings.setSetting('charge', 500);
  assert.equal(changed, true);
});

test('VisualizationSettings: return false if unchanged', () => {
  const settings = new VisualizationSettings();
  const changed = settings.setSetting('charge', 300);
  assert.equal(changed, false);
});

test('VisualizationSettings: update multiple settings', () => {
  const settings = new VisualizationSettings();
  settings.updateSettings({
    charge: 400,
    linkStrength: 0.75,
    silhouetteSizePercent: 150,
  });
  const current = settings.getSettings();
  assert.equal(current.charge, 400);
  assert.equal(current.linkStrength, 0.75);
  assert.equal(current.silhouetteSizePercent, 150);
});

// Tests for Reset
test('VisualizationSettings: reset to defaults', () => {
  const settings = new VisualizationSettings();
  settings.updateSettings({charge: 600, silhouetteSizePercent: 200});
  settings.resetToDefaults();
  const current = settings.getSettings();
  assert.equal(current.charge, 300);
  assert.equal(current.silhouetteSizePercent, 100);
});

// Tests for YAML Export
test('VisualizationSettings: export as YAML', () => {
  const settings = new VisualizationSettings();
  const yaml = settings.toYAML();
  assert(yaml.includes('# PhyloExplorer Visualization Settings'));
  assert(yaml.includes('# Version: 2.5'));
  assert(yaml.includes('charge: 300'));
});

test('Version 2 YAML round-trips every schema setting losslessly', () => {
  const source = new VisualizationSettings();
  source.updateSettings({
    taxonomyDatasetId: 'phylopic-filtered-col-tetrapod-pruned',
    phylogenyDatasetId: 'working-314-pruned',
    activeViewType: 'phylogeny',
    charge: 712,
    leafCharge: 913,
    linkStrength: 0.123,
    linkDistance: 91.25,
    chargeDistanceMin: 4,
    chargeDistanceMax: 640,
    chargeTheta: 0.73,
    collisionRadiusInternal: 7.5,
    collisionRadiusLeaf: 14,
    collisionStrength: 0.81,
    edgeThickness: 24.25,
    reducedTreeView: true,
  });

  test('dataset-specific temporal interpretation defaults preserve other datasets', () => {
    assert.equal(
      VisualizationSettings.getDefaultTemporalInterpretation('idealized-cladovision'),
      'stored_age_ma'
    );
    assert.equal(
      VisualizationSettings.getDefaultTemporalInterpretation('working-314'),
      'adjusted'
    );
    assert.equal(
      VisualizationSettings.getDefaultTemporalInterpretation('tetrapods'),
      'adjusted'
    );
  });
  const original = source.getSettings();
  const yaml = source.toYAML();
  const parsed = VisualizationSettings.parseYAML(yaml);
  for (const key of Object.keys(VisualizationSettings.getSchema())) {
    if (key !== 'version') assert.ok(key in parsed, `${key} is exported`);
  }

  const restored = new VisualizationSettings();
  restored.loadFromYAML(yaml);
  assert.deepEqual(restored.getSettings(), original);
  assert.deepEqual(
    VisualizationSettings.parseYAML(restored.toYAML()),
    VisualizationSettings.parseYAML(yaml)
  );
});

// Tests for YAML Parsing
test('VisualizationSettings: parse YAML settings', () => {
  const yamlString = `charge: 500\nlinkStrength: 0.75`;
  const parsed = VisualizationSettings.parseYAML(yamlString);
  assert.equal(parsed.charge, 500);
  assert.equal(parsed.linkStrength, 0.75);
});

test('VisualizationSettings: skip YAML comments', () => {
  const yamlString = `# Comment\ncharge: 400`;
  const parsed = VisualizationSettings.parseYAML(yamlString);
  assert.equal(parsed.charge, 400);
});

test('VisualizationSettings: parse booleans from YAML', () => {
  const yamlString = `showNodeDates: true`;
  const parsed = VisualizationSettings.parseYAML(yamlString);
  assert.equal(parsed.showNodeDates, true);
});

// Tests for YAML Load
test('VisualizationSettings: load from YAML string', () => {
  const settings = new VisualizationSettings();
  const yamlString = `charge: 600\nlinkStrength: 0.85`;
  settings.loadFromYAML(yamlString);
  const current = settings.getSettings();
  assert.equal(current.charge, 600);
  assert.equal(current.linkStrength, 0.85);
});

test('VisualizationSettings: validate before YAML load', () => {
  const settings = new VisualizationSettings();
  const yamlString = `charge: 999999`;
  settings.loadFromYAML(yamlString);
  assert.equal(settings.getSettings().charge, 1500);
});

test('Version 1 YAML defaults missing force-layout fields and preserves legacy leaf charge', () => {
  const settings = new VisualizationSettings();
  settings.loadFromYAML(`# Version: 1.0
charge: 460
linkStrength: 0.4
showGrid: false`);

  const current = settings.getSettings();
  assert.equal(current.version, '2.5');
  assert.equal(current.leafCharge, 460);
  assert.equal(current.linkDistance, 30);
  assert.equal(current.chargeDistanceMax, 100000);
  assert.equal(current.showGrid, false);
});

test('YAML import reports unsupported fields, malformed lines, duplicates, and unsupported versions', () => {
  const settings = new VisualizationSettings();
  const result = settings.prepareImport(`# Version: 9.0
charge: 300
unknownForce: 12
linkStrength
charge: 400`);

  assert.match(result.errors.join('\n'), /Unsupported YAML version 9\.0/);
  assert.match(result.errors.join('\n'), /Unsupported setting\(s\): unknownForce/);
  assert.match(result.errors.join('\n'), /Malformed line: linkStrength/);
  assert.match(result.errors.join('\n'), /Duplicate setting: charge/);
});

test('YAML import rejects incompatible force and distance bounds atomically', () => {
  const settings = new VisualizationSettings();
  const original = settings.getSettings();
  const result = settings.prepareImport(`# Version: 2.0
chargeDistanceMin: 80
chargeDistanceMax: 40`);
  assert.match(result.errors.join('\n'), /Many-body maximum distance/);
  assert.deepEqual(settings.getSettings(), original);
});

// Tests for Round-trip
test('VisualizationSettings: preserve through export/import', () => {
  const settings1 = new VisualizationSettings();
  settings1.updateSettings({charge: 550, linkStrength: 0.65});
  const yaml = settings1.toYAML();
  const settings2 = new VisualizationSettings();
  settings2.loadFromYAML(yaml);
  assert.deepEqual(settings2.getSettings(), settings1.getSettings());
});

// Tests for Listeners
test('VisualizationSettings: notify listeners on change', () => {
  const settings = new VisualizationSettings();
  let callCount = 0;
  settings.onChange(() => callCount++);
  settings.setSetting('charge', 400);
  assert.equal(callCount, 1);
});

test('VisualizationSettings: not notify on unchanged', () => {
  const settings = new VisualizationSettings();
  let callCount = 0;
  settings.onChange(() => callCount++);
  settings.setSetting('charge', 300);
  assert.equal(callCount, 0);
});

test('VisualizationSettings: allow removing listeners', () => {
  const settings = new VisualizationSettings();
  let callCount = 0;
  const listener = () => callCount++;
  settings.onChange(listener);
  settings.offChange(listener);
  settings.setSetting('charge', 400);
  assert.equal(callCount, 0);
});

test('force layout settings validate independent bounds and reset to defaults', () => {
  const settings = new VisualizationSettings();
  const defaults = settings.getSettings();
  settings.updateSettings({
    linkDistance: 120,
  });

  test('spawn displacement settings validate, serialize, and import', () => {
    const settings = new VisualizationSettings();
    assert.equal(settings.getSettings().spawnDisplacementMin, 4);
    assert.equal(settings.getSettings().spawnDisplacementMax, 14);
    assert.throws(() => settings.setSetting('spawnDisplacementMin', -1));
    assert.throws(() => settings.setSetting('spawnDisplacementMax', 0), /greater than zero/);
    settings.updateSettings({ spawnDisplacementMin: 7.5, spawnDisplacementMax: 20 });

    const yaml = settings.toYAML();
    assert.match(yaml, /^spawnDisplacementMin: 7.5\b/m);
    assert.match(yaml, /^spawnDisplacementMax: 20\b/m);
    const restored = new VisualizationSettings();
    restored.loadFromYAML(yaml);
    assert.equal(restored.getSettings().spawnDisplacementMin, 7.5);
    assert.equal(restored.getSettings().spawnDisplacementMax, 20);
    assert.throws(() => restored.setSetting('spawnDisplacementMax', 5), /greater than or equal/);
  });
  assert.equal(settings.getSettings().linkDistance, 120);
  settings.resetToDefaults();
  assert.equal(settings.getSettings().linkDistance, defaults.linkDistance);
  assert.equal(settings.getSettings().collisionStrength, 1);
});

test('edge thickness range is substantially wider while retaining its default', () => {
  const schema = VisualizationSettings.getSchema();
  assert.equal(schema.edgeThickness.default, 1.5);
  assert.ok(schema.edgeThickness.max >= 32);
});

test('representative label font size has bounded default and YAML round-trip', () => {
  const settings = new VisualizationSettings();
  assert.equal(settings.getSettings().representativeLabelFontSize, 7);
  assert.equal(settings.getSettings().showRepresentativeLabels, true);
  settings.setSetting('representativeLabelFontSize', 12);
  assert.equal(settings.getSettings().representativeLabelFontSize, 12);
  settings.setSetting('representativeLabelFontSize', 3);
  assert.equal(settings.getSettings().representativeLabelFontSize, 6);
  settings.setSetting('representativeLabelFontSize', 99);
  assert.equal(settings.getSettings().representativeLabelFontSize, 12);
  settings.setSetting('showRepresentativeLabels', false);
  const restored = new VisualizationSettings();
  restored.loadFromYAML(settings.toYAML());
  assert.equal(restored.getSettings().representativeLabelFontSize, 12);
  assert.equal(restored.getSettings().showRepresentativeLabels, false);
});

test('descendant representative settings have bounded defaults and YAML round-trip', () => {
  const settings = new VisualizationSettings();
  assert.equal(settings.getSettings().descendantRepresentativeCount, 3);
  assert.equal(
    settings.getSettings().descendantRepresentativeImageSizePercent,
    80
  );
  assert.equal(
    settings.getSettings().descendantRepresentativeCircleRadius,
    24
  );
  assert.equal(
    settings.setSetting('descendantRepresentativeCount', 20),
    true
  );
  assert.equal(settings.getSettings().descendantRepresentativeCount, 12);
  settings.updateSettings({
    descendantRepresentativeCount: 0,
    descendantRepresentativeImageSizePercent: 145,
    descendantRepresentativeCircleRadius: 0,
  });
  const imported = new VisualizationSettings();
  imported.loadFromYAML(settings.toYAML());
  assert.equal(imported.getSettings().descendantRepresentativeCount, 0);
  assert.equal(
    imported.getSettings().descendantRepresentativeImageSizePercent,
    145
  );
  assert.equal(imported.getSettings().descendantRepresentativeCircleRadius, 0);
});

test('descendant representative circle radius defaults when absent from older YAML', () => {
  const settings = new VisualizationSettings();
  const yamlWithoutRadius = settings.toYAML()
    .split('\n')
    .filter(line => !line.startsWith('descendantRepresentativeCircleRadius:'))
    .join('\n');
  const imported = new VisualizationSettings();
  imported.loadFromYAML(yamlWithoutRadius);
  assert.equal(imported.getSettings().descendantRepresentativeCircleRadius, 24);
});

test('taxonomy hover sizes default to the existing hover size and round-trip independently', () => {
  const defaults = VisualizationSettings.getDefaults();
  assert.equal(defaults.taxonomySpeciesHoverHighlightSize, 15);
  assert.equal(defaults.taxonomyAncestorHoverHighlightSize, 15);

  const settings = new VisualizationSettings();
  settings.updateSettings({
    taxonomySpeciesHoverHighlightSize: 27,
    taxonomyAncestorHoverHighlightSize: 49,
  });
  const imported = new VisualizationSettings();
  imported.loadFromYAML(settings.toYAML());
  assert.equal(imported.getSettings().taxonomySpeciesHoverHighlightSize, 27);
  assert.equal(imported.getSettings().taxonomyAncestorHoverHighlightSize, 49);
});

test('legacy YAML reuses its hover size for both taxonomy hover sizes', () => {
  const settings = new VisualizationSettings();
  settings.loadFromYAML(`
# Version: 2.3
hoverHighlightSize: 38
`);
  assert.equal(settings.getSettings().hoverHighlightSize, 38);
  assert.equal(settings.getSettings().taxonomySpeciesHoverHighlightSize, 38);
  assert.equal(settings.getSettings().taxonomyAncestorHoverHighlightSize, 38);
});

test('VisualizationSettings: velocity and alpha decay default to current D3 values and round-trip', async () => {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const settings = new VisualizationSettings();
  assert.equal(settings.getSettings().velocityDecay, 0.4);
  assert.equal(settings.getSettings().alphaDecay, 0.02);

  settings.setSetting('velocityDecay', 2);
  settings.setSetting('alphaDecay', 0);
  assert.equal(settings.getSettings().velocityDecay, 0.9, 'clamped to schema max');
  assert.equal(settings.getSettings().alphaDecay, 0.001, 'clamped to schema min');

  settings.updateSettings({ velocityDecay: 0.65, alphaDecay: 0.035 });
  const parsed = VisualizationSettings.parseYAML(settings.toYAML());
  assert.equal(parsed.velocityDecay, 0.65);
  assert.equal(parsed.alphaDecay, 0.035);

  // Sliders map to the settings, and settings are applied to the visualization setters.
  const controls = SettingsUI.getControlMap();
  assert.equal(controls['velocity-decay-slider'].setting, 'velocityDecay');
  assert.equal(controls['alpha-decay-slider'].setting, 'alphaDecay');
  const calls = {};
  const viz = new Proxy({}, { get: (_, name) => (value) => { calls[name] = value; } });
  globalThis.document = { documentElement: { style: { setProperty() {} } } };
  try {
    new SettingsUI(settings, viz)._applySettingsToVisualization(settings.getSettings());
  } finally {
    delete globalThis.document;
  }
  assert.equal(calls.setVelocityDecay, 0.65);
  assert.equal(calls.setAlphaDecay, 0.035);
});

// ---------------------------------------------------------------------------
// YAML export/import must cover every sidebar setting, including the dataset.
// ---------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const INDEX_HTML = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const DEFAULT_CONFIG_YAML = readFileSync(new URL('../../config/default-settings.yaml', import.meta.url), 'utf8');

function attr(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return match ? match[1] : undefined;
}

/** Fake sidebar built from the real <input>/<select> elements in index.html. */
function createFakeSidebar() {
  const elements = new Map();
  for (const [tag] of INDEX_HTML.matchAll(/<input\b[^>]*>/g)) {
    const id = attr(tag, 'id');
    if (!id) continue;
    elements.set(id, {
      id, tagName: 'INPUT', type: attr(tag, 'type'),
      min: attr(tag, 'min'), max: attr(tag, 'max'), step: attr(tag, 'step'),
      value: attr(tag, 'value') ?? '', checked: /\schecked[\s>]/.test(tag), listeners: {},
    });
  }
  for (const [, id, body] of INDEX_HTML.matchAll(/<select[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const options = [...body.matchAll(/<option value="([^"]+)"/g)].map(m => m[1]);
    elements.set(id, { id, tagName: 'SELECT', options, value: options[0], listeners: {} });
  }
  for (const element of elements.values()) {
    element.addEventListener = (name, handler) => { element.listeners[name] = handler; };
  }

  const displays = new Map();
  const document = {
    documentElement: { style: { setProperty() {} } },
    querySelector: () => null,
    getElementById(id) {
      if (elements.has(id)) return elements.get(id);
      if (!displays.has(id)) displays.set(id, { id, textContent: '' });
      return displays.get(id);
    },
  };
  const userInput = (element) => {
    element.listeners.input({ target: element });
  };
  return { elements, document, userInput };
}

/** A value on the slider's step grid that differs from the given slider value. */
function nonDefaultSliderValue(element, defaultSliderValue) {
  const min = Number(element.min);
  const max = Number(element.max);
  const step = Number(element.step ?? 1);
  const steps = Math.floor((max - min) / step);
  let k = Math.max(1, Math.round(steps * 0.37));
  let value = Number((min + k * step).toFixed(6));
  if (value === Number(defaultSliderValue)) value = Number((min + (k + 1) * step).toFixed(6));
  return String(value);
}

async function createInitializedSettingsUI() {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const sidebar = createFakeSidebar();
  const settings = new VisualizationSettings();
  const viz = new Proxy({}, { get: () => () => {} });
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const originalLog = console.log;
  globalThis.document = sidebar.document;
  globalThis.fetch = async () => ({ ok: true, text: async () => DEFAULT_CONFIG_YAML });
  console.warn = () => {};
  console.log = () => {};
  try {
    const ui = new SettingsUI(settings, viz);
    await ui.initialize();
    return { ui, settings, sidebar, SettingsUI };
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    console.log = originalLog;
  }
}

test('YAML policy: every sidebar control is a setting and every setting is exported', async () => {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const controlMap = SettingsUI.getControlMap();
  const { elements } = createFakeSidebar();

  for (const id of elements.keys()) {
    if (['taxonomy-component-search', 'taxonomy-component-select'].includes(id)) continue;
    assert.ok(controlMap[id], `sidebar control #${id} must be mapped to a setting`);
  }

  const exported = VisualizationSettings.parseYAML(new VisualizationSettings().toYAML());
  for (const key of Object.keys(VisualizationSettings.getSchema())) {
    if (key === 'version') continue;  // exported in the header comment
    assert.ok(key in exported, `${key} must be exported to YAML`);
  }

  for (const [viewType, key] of [
    ['taxonomy', 'taxonomyDatasetId'], ['phylogeny', 'phylogenyDatasetId'],
  ]) {
    assert.deepEqual(elements.get(`${viewType}-dataset-selector`).options,
      VisualizationSettings.getSchema()[key].enum);
  }
});

test('YAML round-trip restores every sidebar setting and the selected dataset', async () => {
  const { ui, settings, sidebar, SettingsUI } = await createInitializedSettingsUI();
  try {
    const controlMap = SettingsUI.getControlMap();
    const applicationDefaults = settings.getSettings();

    // 1-2. Set every sidebar control (including the dataset) through its real wiring.
    const sliderValues = {};
    for (const [id, config] of Object.entries(controlMap)) {
      const element = sidebar.elements.get(id);
      if (config.applicationManaged) {
        const value = element.options.find(o => o !== applicationDefaults[config.setting]);
        settings.setSetting(config.setting, value);
        sliderValues[id] = value;
        continue;
      }
      if (config.setting === 'temporalMissingPolicy') {
        element.value = 'preserveTopology';
      } else if (config.setting === 'temporalDistanceMode') {
        element.checked = true;
      } else if (config.setting === 'temporalXMode') {
        element.checked = false;
      } else if (element.tagName === 'SELECT') {
        element.value = element.options.find(o => o !== applicationDefaults[config.setting]);
      } else if (config.isToggle) {
        element.checked = !element.checked;
      } else if (config.setting === 'spawnDisplacementMin') {
        element.value = '5';
      } else if (config.setting === 'spawnDisplacementMax') {
        element.value = '20';
      } else if (config.setting === 'temporalDistanceMin') {
        element.value = '4';
      } else if (config.setting === 'temporalDistanceMax') {
        element.value = '120';
      } else {
        element.value = nonDefaultSliderValue(element, element.value);
      }
      sliderValues[id] = config.isToggle ? element.checked : element.value;
      sidebar.userInput(element);
    }

    const customized = settings.getSettings();
    for (const config of Object.values(controlMap)) {
      if (config.setting === 'temporalMissingPolicy') continue;
      if (config.setting === 'temporalXMode') continue;
      assert.notDeepEqual(customized[config.setting], applicationDefaults[config.setting],
        `${config.setting} should have been changed from its default`);
    }
    assert.notEqual(customized.taxonomyDatasetId, applicationDefaults.taxonomyDatasetId);

    // 3. Export.
    const yaml = settings.toYAML();

    // 4. Change everything back to the application defaults.
    settings.updateSettings(applicationDefaults);
    assert.equal(settings.getSettings().taxonomyDatasetId, applicationDefaults.taxonomyDatasetId);

    // 5. Import.
    const result = ui.importYAML(yaml);
    assert.deepEqual(result, { success: true, errors: [], ignored: [] });

    // 6. Every setting and every sidebar control is restored.
    assert.deepEqual(settings.getSettings(), customized);
    for (const [id, config] of Object.entries(controlMap)) {
      const element = sidebar.elements.get(id);
      const shown = config.isToggle ? element.checked : String(element.value);
      const expected = config.isToggle ? sliderValues[id] : String(sliderValues[id]);
      assert.equal(shown, expected, `#${id} should show the imported value`);
    }
  } finally {
    delete globalThis.document;
  }
});

test('SettingsUI startup applies global visualization defaults', async () => {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const sidebar = createFakeSidebar();
  const settings = new VisualizationSettings();
  const originalFetch = globalThis.fetch;
  globalThis.document = sidebar.document;
  globalThis.fetch = async () => ({
    ok: true,
    text: async () => DEFAULT_CONFIG_YAML,
  });

  const applied = [];
  const viz = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'setShowGrid') {
        return value => applied.push(['showGrid', value]);
      }
      if (property === 'setGridSpacing') {
        return value => applied.push(['gridSpacing', value]);
      }
      if (property === 'setChargeStrength') {
        return value => applied.push(['charge', value]);
      }
      return () => {};
    },
  });
  try {
    const ui = new SettingsUI(settings, viz);
    await ui.initialize();
    assert.equal(settings.getSettings().showGrid, true);
    assert.equal(settings.getSettings().gridSpacing, 20);
    assert.equal(settings.getSettings().charge, 450);
    assert.ok(applied.some(([key, value]) => key === 'showGrid' && value === true));
    assert.ok(applied.some(([key, value]) => key === 'gridSpacing' && value === 20));
    assert.ok(applied.some(([key, value]) => key === 'charge' && value === -450));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a new renderer receives the global YAML settings exactly once per activation', async () => {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const sidebar = createFakeSidebar();
  const settings = new VisualizationSettings();
  const originalFetch = globalThis.fetch;
  globalThis.document = sidebar.document;
  globalThis.fetch = async () => ({
    ok: true,
    text: async () => DEFAULT_CONFIG_YAML,
  });
  const calls = [];
  const visualization = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'setChargeStrength') {
        return value => calls.push(['charge', value]);
      }
      if (property === 'setShowGrid') {
        return value => calls.push(['grid', value]);
      }
      return () => {};
    },
  });
  try {
    const ui = new SettingsUI(settings, null);
    await ui.initialize();
    ui.setVisualization(visualization);
    assert.equal(
      calls.filter(([key, value]) => key === 'charge' && value === -450).length,
      1
    );
    assert.equal(
      calls.filter(([key, value]) => key === 'grid' && value === true).length,
      1
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('YAML: independent dataset selections export and import immediately', async () => {
  const { ui, settings, sidebar } = await createInitializedSettingsUI();
  try {
    settings.updateSettings({
      maxSampledSpecies: 37,
      taxonomyDatasetId: 'phylopic-filtered-col-tetrapod-unpruned',
      phylogenyDatasetId: 'working-314-pruned',
      activeViewType: 'phylogeny',
    });
    const yaml = settings.toYAML();
    assert.match(yaml, /^maxSampledSpecies: 37\b/m);
    assert.match(yaml, /^taxonomyDatasetId: phylopic-filtered-col-tetrapod-unpruned\b/m);
    assert.match(yaml, /^phylogenyDatasetId: working-314-pruned\b/m);
    assert.doesNotMatch(yaml, /^dataset:/m);

    settings.updateSettings({
      maxSampledSpecies: 3,
      taxonomyDatasetId: 'col-base-taxonomy',
      phylogenyDatasetId: 'working-314',
      activeViewType: 'taxonomy',
    });
    assert.equal(ui.importYAML(yaml).success, true);
    assert.equal(settings.getSettings().maxSampledSpecies, 37);
    assert.equal(settings.getSettings().taxonomyDatasetId, 'phylopic-filtered-col-tetrapod-unpruned');
    assert.equal(settings.getSettings().phylogenyDatasetId, 'working-314-pruned');
    assert.equal(settings.getSettings().activeViewType, 'phylogeny');
    assert.equal(sidebar.elements.get('max-sampled-species').value, 37);
    assert.equal(sidebar.elements.get('taxonomy-dataset-selector').value, 'phylopic-filtered-col-tetrapod-unpruned');
    assert.equal(sidebar.elements.get('phylogeny-dataset-selector').value, 'working-314-pruned');
    assert.deepEqual(VisualizationSettings.parseYAML(settings.toYAML()), VisualizationSettings.parseYAML(yaml));
  } finally {
    delete globalThis.document;
  }
});

test('dataset variants round-trip independently in either view', () => {
  for (const taxonomyDatasetId of [
    'col-base-taxonomy',
    'phylopic-filtered-col-tetrapod-unpruned',
    'phylopic-filtered-col-tetrapod-pruned',
  ]) {
    for (const phylogenyDatasetId of ['working-314', 'working-314-pruned']) {
      for (const activeViewType of ['taxonomy', 'phylogeny']) {
        const source = new VisualizationSettings();
        source.updateSettings({ taxonomyDatasetId, phylogenyDatasetId, activeViewType });
        const restored = new VisualizationSettings();
        restored.loadFromYAML(source.toYAML());
        assert.deepEqual(restored.getSettings(), source.getSettings());
      }
    }
  }
});

test('legacy dataset migration sets its own view and leaves the other at defaults', () => {
  for (const [dataset, view, taxonomy, phylogeny] of [
    ['phylopic-filtered-col-tetrapod-pruned', 'taxonomy', 'phylopic-filtered-col-tetrapod-pruned', 'working-314'],
    ['working-314-pruned', 'phylogeny', 'col-base-taxonomy', 'working-314-pruned'],
  ]) {
    const settings = new VisualizationSettings();
    settings.loadFromYAML(`# Version: 2.3\ndataset: "${dataset}"`);
    const current = settings.getSettings();
    assert.equal(current.taxonomyDatasetId, taxonomy);
    assert.equal(current.phylogenyDatasetId, phylogeny);
    assert.equal(current.activeViewType, view);
    assert.doesNotMatch(settings.toYAML(), /^dataset:/m);
  }
  const settings = new VisualizationSettings();
  settings.updateSettings({
    taxonomyDatasetId: 'phylopic-filtered-col-tetrapod-pruned',
    phylogenyDatasetId: 'working-314-pruned',
    activeViewType: 'phylogeny',
  });
  settings.loadFromYAML('charge: 410');
  assert.equal(settings.getSettings().taxonomyDatasetId, 'col-base-taxonomy');
  assert.equal(settings.getSettings().phylogenyDatasetId, 'working-314');
  assert.equal(settings.getSettings().activeViewType, 'taxonomy');
});

test('unknown, unavailable, ambiguous and conflicting legacy datasets fail explicitly', () => {
  assert.throws(() => resolveLegacyDataset('shared', ['shared'], ['shared']), /Ambiguous legacy dataset/);
  const settings = new VisualizationSettings();
  const before = settings.getSettings();
  for (const yaml of [
    'dataset: not-a-dataset',
    'dataset: mammals',
    'dataset: working-314\nphylogenyDatasetId: working-314-pruned',
  ]) {
    assert.throws(() => settings.loadFromYAML(yaml), /dataset:/);
    assert.deepEqual(settings.getSettings(), before);
  }
});

test('SettingsUI legacy imports use the application dataset defaults', async () => {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const sidebar = createFakeSidebar();
  const settings = new VisualizationSettings();
  const originalFetch = globalThis.fetch;
  globalThis.document = sidebar.document;
  globalThis.fetch = async () => ({ ok: true, text: async () => 'charge: 450' });
  try {
    const ui = new SettingsUI(settings, null);
    await ui.initialize();
    settings.updateSettings({
      taxonomyDatasetId: 'phylopic-filtered-col-tetrapod-unpruned',
      phylogenyDatasetId: 'working-314-pruned',
    });
    assert.equal(ui.importYAML('dataset: working-314-pruned').success, true);
    assert.equal(settings.getSettings().taxonomyDatasetId, 'col-base-taxonomy');
    assert.equal(settings.getSettings().phylogenyDatasetId, 'working-314-pruned');
    assert.equal(settings.getSettings().activeViewType, 'phylogeny');
    assert.equal(ui.importYAML('dataset: phylopic-filtered-col-tetrapod-pruned').success, true);
    assert.equal(settings.getSettings().taxonomyDatasetId, 'phylopic-filtered-col-tetrapod-pruned');
    assert.equal(settings.getSettings().phylogenyDatasetId, 'working-314');
    assert.equal(settings.getSettings().activeViewType, 'taxonomy');
    const before = settings.getSettings();
    assert.equal(ui.importYAML('dataset: unknown').success, false);
    assert.deepEqual(settings.getSettings(), before);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.document;
  }
});

test('SettingsUI startup loads independent, partial, legacy and invalid dataset defaults', async () => {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const { ViewSelectorController } = await import('../ui/ViewSelectorController.js');
  const { TAXONOMY_DATASET_IDS, PHYLOGENY_DATASET_IDS } = await import('../data/datasetCatalog.js');
  const originalFetch = globalThis.fetch;
  const originalDocument = globalThis.document;
  const originalError = console.error;
  const defaults = ['col-base-taxonomy', 'working-314', 'taxonomy'];
  const cases = [
    ['taxonomyDatasetId: phylopic-filtered-col-tetrapod-unpruned\nphylogenyDatasetId: working-314-pruned\nactiveViewType: phylogeny',
      ['phylopic-filtered-col-tetrapod-unpruned', 'working-314-pruned', 'phylogeny']],
    ['taxonomyDatasetId: phylopic-filtered-col-tetrapod-pruned',
      ['phylopic-filtered-col-tetrapod-pruned', 'working-314', 'taxonomy']],
    ['phylogenyDatasetId: working-314-pruned',
      ['col-base-taxonomy', 'working-314-pruned', 'taxonomy']],
    ['charge: 410', defaults],
    ['dataset: phylopic-filtered-col-tetrapod-unpruned',
      ['phylopic-filtered-col-tetrapod-unpruned', 'working-314', 'taxonomy']],
    ['dataset: working-314-pruned',
      ['col-base-taxonomy', 'working-314-pruned', 'phylogeny']],
    ['taxonomyDatasetId: unavailable', defaults, true],
    ['dataset: unavailable', defaults, true],
  ];
  try {
    for (const [yaml, expected, invalid] of cases) {
      const sidebar = createFakeSidebar();
      const settings = new VisualizationSettings();
      const errors = [];
      let releaseDefaults;
      const defaultsReady = new Promise(resolve => { releaseDefaults = resolve; });
      globalThis.document = sidebar.document;
      globalThis.fetch = async (url, options) => {
        assert.equal(url, './config/default-settings.yaml');
        assert.equal(options.cache, 'no-cache');
        await defaultsReady;
        return { ok: true, text: async () => yaml };
      };
      console.error = (...args) => errors.push(args);
      const selector = new ViewSelectorController({
        taxonomyChoices: TAXONOMY_DATASET_IDS.map(datasetId => ({ datasetId })),
        phylogenyChoices: PHYLOGENY_DATASET_IDS.map(datasetId => ({ datasetId })),
      });
      const ensureStart = INDEX_HTML.indexOf('    async function ensureSettingsUI(');
      const ensureEnd = INDEX_HTML.indexOf('    function updateViewSelectorControls()', ensureStart);
      const loadStart = INDEX_HTML.indexOf("    window.addEventListener('load', async () => {");
      const loadEnd = INDEX_HTML.indexOf('\n    });', loadStart) + '\n    });'.length;
      assert.ok(ensureStart >= 0 && ensureEnd > ensureStart && loadStart >= 0 && loadEnd > loadStart);
      let onLoad;
      let loadedSelection;
      const context = {
        SettingsUI, settings, viewSelector: selector, console,
        document: sidebar.document,
        currentSettingsUI: null,
        datasetLoadPending: false,
        applyApplicationSettings() {},
        async syncDatasetWithSettings() {
          assert.equal(context.datasetLoadPending, true);
          loadedSelection = selector.snapshot();
        },
        window: { addEventListener: (_event, handler) => { onLoad = handler; } },
      };
      runInNewContext(
        INDEX_HTML.slice(ensureStart, ensureEnd) + INDEX_HTML.slice(loadStart, loadEnd),
        context
      );
      const startup = onLoad();
      assert.equal(loadedSelection, undefined);
      releaseDefaults();
      await startup;
      const ui = context.currentSettingsUI;
      const state = settings.getSettings();
      assert.deepEqual([state.taxonomyDatasetId, state.phylogenyDatasetId, state.activeViewType], expected);
      assert.deepEqual(
        [selector.taxonomyDatasetId, selector.phylogenyDatasetId, selector.activeViewType], expected
      );
      assert.equal(loadedSelection.datasetId,
        expected[2] === 'taxonomy' ? expected[0] : expected[1]);
      assert.equal(errors.length > 0, Boolean(invalid));
      if (invalid) assert.match(String(errors[0][1]), /unavailable/);
      const exported = settings.toYAML();
      assert.equal(ui.importYAML(exported).success, true);
      assert.deepEqual(
        [settings.getSettings().taxonomyDatasetId, settings.getSettings().phylogenyDatasetId,
          settings.getSettings().activeViewType], expected
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.document = originalDocument;
    console.error = originalError;
  }
});

test('Temporal-distance UI: rigid controls render, initialize, wire, and export their settings', async () => {
  const temporalIds = [
    'temporal-distance-mode-toggle',
    'temporal-x-mode-toggle',
    'temporal-distance-interpretation',
    'temporal-pixels-per-unit',
    'temporal-missing-policy',
  ];

  assert.match(INDEX_HTML, /Temporal-distance layout/);
  assert.match(INDEX_HTML, /Time-locked X positioning/);
  assert.match(INDEX_HTML, /exact temporal positions while Y remains force-directed/);
  assert.match(INDEX_HTML, /Temporal interpretation/);
  assert.match(INDEX_HTML, /Pixels per temporal unit/);
  assert.match(INDEX_HTML, /Missing temporal data policy/);
  assert.match(INDEX_HTML, /exact geometric edge-length constraints/i);
  assert.match(INDEX_HTML, /no ordinary spring-distance fallback/i);
  assert.match(INDEX_HTML, /coordinate constraint, not a spring force/);
  assert.doesNotMatch(INDEX_HTML, /id="temporal-distance-min"/);
  assert.doesNotMatch(INDEX_HTML, /id="temporal-distance-max"/);
  assert.doesNotMatch(INDEX_HTML, /id="temporal-zero-policy"/);

  for (const id of temporalIds) {
    assert.match(INDEX_HTML, new RegExp(`id="${id}"`), `#${id} should render in index.html`);
  }

  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const controlMap = SettingsUI.getControlMap();
  assert.equal(controlMap['temporal-missing-policy'].setting, 'temporalMissingPolicy');

  const sidebar = createFakeSidebar();
  const settings = new VisualizationSettings();
  let temporalCall = null;
  const viz = new Proxy({}, {
    get: (_, name) => {
      if (name === 'setTemporalDistanceMode') {
        return (...args) => { temporalCall = args; };
      }
      return () => {};
    },
  });
  const originalFetch = globalThis.fetch;
  globalThis.document = sidebar.document;
  globalThis.fetch = async () => ({ ok: true, text: async () => DEFAULT_CONFIG_YAML });
  try {
    const ui = new SettingsUI(settings, viz);
    await ui.initialize();

    assert.equal(
      sidebar.elements.get('temporal-missing-policy').value,
      settings.getSettings().temporalMissingPolicy,
      'missing-policy control initializes from VisualizationSettings',
    );
    assert.equal(sidebar.elements.get('temporal-missing-policy').options[0], 'preserveTopology');

    const missingElement = sidebar.elements.get('temporal-missing-policy');
    missingElement.value = 'preserveTopology';
    sidebar.userInput(missingElement);
    assert.equal(settings.getSettings().temporalMissingPolicy, 'preserveTopology');
    assert.ok(temporalCall, 'missing-policy input propagates through setTemporalDistanceMode');
    assert.equal(temporalCall[1].missingPolicy, 'preserveTopology');

    settings.updateSettings({ temporalMissingPolicy: 'preserveTopology' });
    const yaml = settings.toYAML();
    assert.match(yaml, /^temporalMissingPolicy: preserveTopology\b/m);
    assert.equal(ui.importYAML(yaml).success, true);
    assert.equal(settings.getSettings().temporalMissingPolicy, 'preserveTopology');
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.document;
  }
});

test('temporal layout modes are mutually exclusive in settings and YAML import', () => {
  const settings = new VisualizationSettings();
  assert.equal(settings.setSetting('temporalDistanceMode', true), true);
  assert.equal(settings.getSettings().temporalXMode, false);
  assert.equal(settings.setSetting('temporalXMode', true), true);
  assert.equal(settings.getSettings().temporalDistanceMode, false);
  assert.equal(settings.setSetting('temporalDistanceMode', true), true);
  assert.equal(settings.getSettings().temporalXMode, false);

  assert.throws(
    () => settings.updateSettings({
      temporalDistanceMode: true,
      temporalXMode: true,
    }),
    /mutually exclusive/,
  );

  assert.equal(
    settings.prepareImport('# Version: 2.2\ntemporalDistanceMode: true\ntemporalXMode: true\n').errors
      .some(error => /mutually exclusive/.test(error)),
    true,
  );
  assert.equal(settings.getSettings().temporalDistanceMode, true);
  assert.equal(settings.getSettings().temporalXMode, false);
});

test('YAML import: older files without newer fields use application defaults', async () => {
  const { ui, settings } = await createInitializedSettingsUI();
  try {
    const applicationDefaults = settings.getSettings();
    settings.updateSettings({ maxSampledSpecies: 42, phylogenyDatasetId: 'working-314-pruned', velocityDecay: 0.8, showGrid: false });

    const oldYaml = '# PhyloExplorer Visualization Settings\n# Version: 1.0\ncharge: 500  # old file\nedgeThickness: 3.00\n';
    assert.equal(ui.importYAML(oldYaml).success, true);

    const imported = settings.getSettings();
    assert.equal(imported.charge, 500);
    assert.equal(imported.edgeThickness, 3);
    assert.equal(imported.leafCharge, 500, 'legacy leafCharge falls back to charge');
    for (const key of [
      'maxSampledSpecies',
      'taxonomyDatasetId',
      'phylogenyDatasetId',
      'activeViewType',
      'velocityDecay',
      'alphaDecay',
      'showGrid',
      'gridSpacing',
      'temporalDistanceMode',
      'temporalXMode',
      'temporalDistanceInterpretation',
      'temporalPixelsPerUnit',
      'temporalDistanceMin',
      'temporalDistanceMax',
      'temporalZeroPolicy',
      'temporalMissingPolicy',
    ]) {
      assert.equal(imported[key], applicationDefaults[key], `${key} missing from file uses the default`);
    }
  } finally {
    delete globalThis.document;
  }
});

test('YAML import: invalid values are rejected without changing settings; values are exported losslessly', async () => {
  const { ui, settings } = await createInitializedSettingsUI();
  try {
    const before = settings.getSettings();
    const result = ui.importYAML([
      'charge: 400',
      'dataset: dinosaurs',
      'maxSampledSpecies: lots',
      'showGrid: maybe',
      'linkStrength: abc',
    ].join('\n'));

    assert.equal(result.success, false);
    assert.deepEqual(result.errors.map(e => e.split(':')[0]).sort(),
      ['dataset', 'linkStrength', 'maxSampledSpecies', 'showGrid']);
    assert.deepEqual(settings.getSettings(), before, 'nothing changes when any value is invalid');

    // Out-of-range numbers are clamped to the schema bounds, as for sidebar input.
    assert.equal(ui.importYAML('maxSampledSpecies: 500\ncharge: -20\n').success, true);
    assert.equal(settings.getSettings().maxSampledSpecies, 50);
    assert.equal(settings.getSettings().charge, 0);

    // Values finer than the conventional display precision are not truncated.
    settings.updateSettings({ linkStrength: 0.123, alphaDecay: 0.0125, textBackgroundHeight: 1.25 });
    const reparsed = VisualizationSettings.parseYAML(settings.toYAML());
    assert.equal(reparsed.linkStrength, 0.123);
    assert.equal(reparsed.alphaDecay, 0.0125);
    assert.equal(reparsed.textBackgroundHeight, 1.25);
  } finally {
    delete globalThis.document;
  }
});

test('Settings UI import applies serialized force controls without updating visibility', async () => {
    const { default: SettingsUI } = await import('../ui/SettingsUI.js');
    const { elements, document } = createFakeSidebar();
    const settings = new VisualizationSettings();
    const calls = {};
    const viz = new Proxy({}, {
      get: (_, name) => {
        return (...args) => { calls[name] = args; };
      }
    });
    const ui = new SettingsUI(settings, viz);
    const originalDocument = globalThis.document;
    globalThis.document = document;
    try {
      const result = ui.importYAML(`# Version: 2.0
charge: 610
leafCharge: 720
linkDistance: 77
chargeDistanceMin: 2
chargeDistanceMax: 900
chargeTheta: 0.65
collisionRadiusInternal: 11
collisionRadiusLeaf: 17
collisionStrength: 0.6
reducedTreeView: true`);
      assert.deepEqual(result, { success: true, errors: [], ignored: [] });
      ui._updateUIFromSettings(settings.getSettings());
      ui._applySettingsToVisualization(settings.getSettings());

      assert.equal(elements.get('link-distance').value, 77);
      assert.equal(elements.get('reduced-tree-view-toggle').checked, true);
      assert.deepEqual(calls.setManyBodyParameters, [{ distanceMin: 2, distanceMax: 900, theta: 0.65 }]);
      assert.deepEqual(calls.setCollisionParameters, [{ radiusInternal: 11, radiusLeaf: 17, strength: 0.6 }]);
      assert.equal(calls.setLinkDistance[0], 77);
      assert.equal(calls.updateVisibility, undefined);
    } finally {
      globalThis.document = originalDocument;
    }
});

test('temporal distance settings default off and round-trip independently', () => {
  const settings = new VisualizationSettings();
  const defaults = settings.getSettings();
  assert.equal(defaults.temporalDistanceMode, false);
  assert.equal(defaults.temporalXMode, false);
  assert.equal(defaults.temporalDistanceInterpretation, 'adjusted');
  assert.equal(defaults.temporalPixelsPerUnit, 1);
  assert.equal(defaults.temporalDistanceMin, 1);
  assert.equal(defaults.temporalDistanceMax, 500);
  assert.equal(defaults.temporalZeroPolicy, 'useMinimumNumericalConstraint');
  assert.equal(defaults.temporalMissingPolicy, 'preserveTopology');

  settings.updateSettings({
    temporalDistanceMode: true,
    temporalXMode: false,
    temporalDistanceInterpretation: 'conditional_position',
    temporalPixelsPerUnit: 2.5,
    temporalDistanceMin: 4,
    temporalDistanceMax: 120,
    temporalZeroPolicy: 'preserveZero',
  });
  const yaml = settings.toYAML();
  assert.match(yaml, /^temporalDistanceMode: true\b/m);
  assert.match(yaml, /^temporalXMode: false\b/m);
  assert.match(yaml, /^temporalDistanceInterpretation: conditional_position\b/m);
  assert.match(yaml, /^temporalPixelsPerUnit: 2.5\b/m);
  assert.match(yaml, /^temporalZeroPolicy: preserveZero\b/m);
  assert.match(yaml, /^temporalMissingPolicy: preserveTopology\b/m);

  const restored = new VisualizationSettings();
  restored.loadFromYAML(yaml);
  assert.equal(restored.getSettings().temporalDistanceMode, true);
  assert.equal(restored.getSettings().temporalXMode, false);
  assert.equal(restored.getSettings().temporalDistanceInterpretation, 'conditional_position');
  assert.equal(restored.getSettings().temporalPixelsPerUnit, 2.5);
  assert.equal(restored.getSettings().temporalDistanceMin, 4);
  assert.equal(restored.getSettings().temporalDistanceMax, 120);
  assert.equal(restored.getSettings().temporalZeroPolicy, 'preserveZero');
  assert.equal(restored.getSettings().temporalMissingPolicy, 'preserveTopology');
  assert.throws(() => restored.setSetting('temporalDistanceMax', 2), /greater than or equal/);
});

// Settings version 2.5 retired the legacy topology-repulsion force.
const RETIRED_TOPOLOGY_YAML = `# Version: 2.4
charge: 640
edgeThickness: 7.5
showGrid: false
topologyRepulsionX: 80
topologyRepulsionA: 55
topologyRepulsionB: 35
topologyFalloffModel: power
topologyDistanceMin: 3
topologyDistanceMax: 90
topologyForceMax: 40
topologyPowerExponent: 3.5`;

test('YAML export is version 2.5 and contains no retired topology settings', () => {
  const settings = new VisualizationSettings();
  const yaml = settings.toYAML();
  assert.match(yaml, /^# Version: 2\.5$/m);
  assert.doesNotMatch(yaml, /^topology[A-Z]\w*:/m);
  for (const key of Object.keys(VisualizationSettings.getObsoleteSettingKeys())) {
    assert.ok(!(key in VisualizationSettings.getSchema()), `${key} must not be in the schema`);
    assert.ok(!(key in settings.getSettings()), `${key} must not be a live setting`);
  }
});

test('YAML import reports retired topology settings as ignored without applying or reinterpreting them', () => {
  const settings = new VisualizationSettings();
  const defaults = settings.getSettings();
  const result = settings.prepareImport(RETIRED_TOPOLOGY_YAML);

  assert.deepEqual(result.errors, [], 'retired settings must not make the import fail');
  assert.deepEqual(result.ignored.map(item => item.key), [
    'topologyRepulsionX', 'topologyRepulsionA', 'topologyRepulsionB', 'topologyFalloffModel',
    'topologyDistanceMin', 'topologyDistanceMax', 'topologyForceMax', 'topologyPowerExponent',
  ]);
  assert.deepEqual(result.ignored.find(item => item.key === 'topologyRepulsionX'), {
    key: 'topologyRepulsionX',
    value: '80',
    reason: 'Legacy topology repulsion was removed in settings version 2.5',
  });

  // Unrelated settings are preserved; nothing else changes, so no retired value was mapped elsewhere.
  const changed = Object.keys(result.settings)
    .filter(key => JSON.stringify(result.settings[key]) !== JSON.stringify(defaults[key]));
  assert.deepEqual(changed.sort(), ['charge', 'edgeThickness', 'showGrid']);
  assert.equal(result.settings.charge, 640);
  assert.equal(result.settings.edgeThickness, 7.5);
  assert.equal(result.settings.showGrid, false);
  for (const key of Object.keys(VisualizationSettings.getObsoleteSettingKeys())) {
    assert.ok(!(key in result.settings), `${key} must not be applied`);
  }
});

test('loadFromYAML accepts a file with retired settings and leaves current settings clean', () => {
  const settings = new VisualizationSettings();
  settings.loadFromYAML(RETIRED_TOPOLOGY_YAML);
  const current = settings.getSettings();
  assert.equal(current.charge, 640);
  assert.equal(current.version, '2.5');
  assert.ok(!Object.keys(current).some(key => key.startsWith('topology')));
  assert.doesNotMatch(settings.toYAML(), /^topology[A-Z]\w*:/m);
});

test('retired settings that are still genuinely unknown or malformed are reported separately', () => {
  const result = new VisualizationSettings().prepareImport(`# Version: 2.5
topologyRepulsionX: 10
somethingElse: 1`);
  assert.deepEqual(result.ignored.map(item => item.key), ['topologyRepulsionX']);
  assert.match(result.errors.join('\n'), /Unsupported setting\(s\): somethingElse/);
  assert.doesNotMatch(result.errors.join('\n'), /topologyRepulsionX/);
});

test('SettingsUI.importYAML returns the ignored report and applies the remaining settings', async () => {
  const { default: SettingsUI } = await import('../ui/SettingsUI.js');
  const settings = new VisualizationSettings();
  const ui = new SettingsUI(settings, new Proxy({}, { get: () => () => {} }));
  const result = ui.importYAML(RETIRED_TOPOLOGY_YAML);
  assert.equal(result.success, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ignored.length, 8);
  assert.equal(settings.getSettings().charge, 640);
});

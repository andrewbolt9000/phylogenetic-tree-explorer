/**
 * Test: Slider Responsiveness
 * 
 * Verifies that all visualization sliders respond to user input immediately,
 * without requiring node dragging.
 */

import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

test('Slider Responsiveness Architecture', async (t) => {
  // Test 1: SettingsUI is imported and initialized through ensureSettingsUI in index.html
  await t.test('SettingsUI is initialized in index.html', async () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    
    assert.ok(html.includes("import SettingsUI from './src/ui/SettingsUI.js'"), 'SettingsUI is imported');

    // Extract ensureSettingsUI by brace matching and execute it against stubs.
    const declaration = html.indexOf('async function ensureSettingsUI(');
    assert.notEqual(declaration, -1, 'index.html defines ensureSettingsUI');
    const open = html.indexOf('{', declaration);
    let depth = 0;
    let close = -1;
    for (let index = open; index < html.length; index += 1) {
      if (html[index] === '{') depth += 1;
      if (html[index] === '}') depth -= 1;
      if (depth === 0) {
        close = index;
        break;
      }
    }
    assert.notEqual(close, -1, 'ensureSettingsUI has a balanced body');
    const source = html.slice(declaration, close + 1);

    const events = [];
    class StubSettingsUI {
      constructor(settings, visualization) {
        events.push(['construct', settings, visualization]);
      }
      async initialize() {
        events.push(['initialize']);
      }
      setVisualization(visualization) {
        events.push(['setVisualization', visualization]);
      }
    }
    const settings = {
      onChange(listener) {
        events.push(['onChange', listener]);
      },
    };
    const applyApplicationSettings = () => {};
    const run = new Function(
      'SettingsUI', 'settings', 'applyApplicationSettings',
      `let currentSettingsUI = null;
       ${source}
       return ensureSettingsUI;`
    );
    const ensureSettingsUI = run(StubSettingsUI, settings, applyApplicationSettings);

    const firstViz = { name: 'first' };
    const secondViz = { name: 'second' };
    await ensureSettingsUI(firstViz);
    // First call: construct once with the settings and visualization, initialize, then
    // subscribe the application's change handler exactly once.
    assert.deepEqual(events.map(event => event[0]), ['construct', 'initialize', 'onChange']);
    assert.equal(events[0][1], settings, 'SettingsUI is constructed with the shared settings');
    assert.equal(events[0][2], firstViz, 'SettingsUI is constructed with the current visualization');
    assert.equal(events[2][1], applyApplicationSettings, 'applyApplicationSettings subscribes to changes');

    // Later calls (a new dataset or view) rebind the visualization without
    // constructing, initializing or subscribing again.
    events.length = 0;
    await ensureSettingsUI(secondViz);
    await ensureSettingsUI(null);
    assert.deepEqual(events, [['setVisualization', secondViz], ['setVisualization', null]]);
  });

  // Test 2: SettingsUI has _wireControls with no error handling gaps
  await t.test('SettingsUI._wireControls has proper error handling', () => {
    const uiPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const code = fs.readFileSync(uiPath, 'utf8');
    
    // Check for try-catch in event listener
    const wiredLineStart = code.indexOf('element.addEventListener(\'input\'');
    const wiredLineEnd = code.indexOf('});', wiredLineStart);
    const eventListenerCode = code.substring(wiredLineStart, wiredLineEnd);
    
    assert.ok(eventListenerCode.includes('try'), 'Event listener has try block');
    assert.ok(eventListenerCode.includes('catch'), 'Event listener has catch block');
  });

  // Test 3: Slider IDs match between HTML and SettingsUI
  await t.test('All slider IDs in SettingsUI exist in HTML', () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    
    const uiPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const uiCode = fs.readFileSync(uiPath, 'utf8');
    
    // Extract slider IDs from SettingsUI controlMap
    const sliderMatches = uiCode.match(/'([^']*(?:-slider|-toggle))':/g) || [];
    const sliderIds = new Set(sliderMatches.map(m => m.replace(/'/g, '').replace(':', '')));
    
    for (const sliderId of sliderIds) {
      assert.ok(html.includes(`id="${sliderId}"`), `Slider ID '${sliderId}' exists in HTML`);
    }
  });

  // Test 4: Display element IDs match
  await t.test('All display element IDs in SettingsUI exist in HTML', () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    
    const uiPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const uiCode = fs.readFileSync(uiPath, 'utf8');
    
    // Extract display IDs from SettingsUI controlMap
    const displayMatches = uiCode.match(/display: '([^']+)'/g) || [];
    const displayIds = new Set(displayMatches.map(m => m.replace("display: '", '').replace("'", '')));
    
    for (const displayId of displayIds) {
      assert.ok(html.includes(`id="${displayId}"`), `Display element '${displayId}' exists in HTML`);
    }
  });

  // Test 5: No conflicting duplicate event listeners
  await t.test('HTML has no duplicate event listeners for SettingsUI-wired controls', () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    
    // Check that these controls are NOT manually wired in HTML (SettingsUI handles them)
    const controlsNotManuallyWired = [
      'charge-slider',
      'link-slider',
      'edge-thickness-slider',
      'node-circle-slider',
      'font-size-slider',
      'sidebar-font-size-slider',
      'silhouette-size-slider',
      'silhouette-x-offset-slider',
      'silhouette-y-offset-slider',
      'silhouette-grayscale-slider',
      'silhouette-opacity-slider'
    ];
    
    // Count how many manual addEventListener calls there are for each control
    for (const controlId of controlsNotManuallyWired) {
      const regex = new RegExp(`getElementById\\(['"]${controlId}['"]\\)`, 'g');
      const matches = html.match(regex) || [];
      // Should have exactly 1 match: in SettingsUI comment or implicit through SettingsUI
      // Should NOT have explicit manual addEventListener calls
      assert.ok(!html.includes(`getElementById('${controlId}').addEventListener`), 
        `'${controlId}' should not have manual addEventListener in HTML`);
    }
  });

  // Test 6: Display value uses raw slider value, not transformed
  await t.test('Display values use raw slider values (not transformed)', () => {
    const uiPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const code = fs.readFileSync(uiPath, 'utf8');
    
    // Check that display uses e.target.value, not the transformed value
    const wiredLineStart = code.indexOf('element.addEventListener(\'input\'');
    const wiredLineEnd = code.indexOf('});', wiredLineStart);
    const eventListenerCode = code.substring(wiredLineStart, wiredLineEnd);
    
    assert.ok(eventListenerCode.includes('e.target.value'), 
      'Display value is set from raw slider value (e.target.value)');
  });

  // Test 7: Toggles are manually wired (they require special data)
  await t.test('Toggle controls have manual event listeners in HTML', () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    
    // These require divergenceData and hypothesisData, so manual listeners are OK
    assert.ok(html.includes('show-node-dates-toggle') && html.includes('divergenceData'), 
      'showNodeDates toggle is manually wired with divergenceData');
    assert.ok(html.includes('show-ancestral-labels-toggle') && html.includes('hypothesisData'), 
      'showAncestralLabels toggle is manually wired with hypothesisData');
  });

  // Test 8: ForceDirectedVisualization has force update methods
  await t.test('ForceDirectedVisualization has methods to update active forces', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    assert.ok(code.includes('setChargeStrength'), 'Has setChargeStrength method');
    assert.ok(code.includes('setLinkStrength'), 'Has setLinkStrength method');
  });

  // Test 9: Settings are stored and onChange callback is used
  await t.test('VisualizationSettings stores values and triggers onChange', () => {
    const settingsPath = path.join(process.cwd(), 'src/settings/VisualizationSettings.js');
    const code = fs.readFileSync(settingsPath, 'utf8');
    
    assert.ok(code.includes('setSetting('), 'Has setSetting method');
    assert.ok(code.includes('onChange('), 'Has onChange callback');
    assert.ok(code.includes('this.listeners'), 'Has listeners storage');
  });

  // Test 10: Settings update triggers visualization methods
  await t.test('_applySettingsToVisualization maps all settings to viz methods', () => {
    const uiPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const code = fs.readFileSync(uiPath, 'utf8');
    
    // Check that major settings are applied with correct names
    assert.ok(code.includes('setChargeStrength(-settings.charge)'), 'Charge applied (negated for D3)');
    assert.ok(code.includes('setLinkStrength(settings.linkStrength)'), 'Link strength applied');
    assert.ok(code.includes('setSilhouetteSize(settings.silhouetteSizePercent)'), 'Silhouette size applied');
  });
});

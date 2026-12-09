import { test } from 'node:test';
import assert from 'assert/strict';
import fs from 'fs';
import path from 'path';

test('Force Controls - Repulsion Charge', async (t) => {

  await t.test('Repulsion Charge slider HTML has correct initial values', () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');

    assert.ok(html.includes('id="charge-slider"'), 'Charge slider exists');
    assert.ok(html.includes('min="0"'), 'Charge slider has min=0');
    assert.ok(html.includes('max="1500"'), 'Charge slider has max=1500');
    assert.ok(html.includes('value="300"'), 'Charge slider has default value=300');
    assert.ok(html.includes('step="10"'), 'Charge slider has step=10');
    assert.ok(html.includes('id="charge-value">300</span>'), 'Display value initialized to 300');
  });

  await t.test('SettingsUI wires all controls to settings', () => {
    const uiPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const code = fs.readFileSync(uiPath, 'utf8');

    assert.ok(code.includes('_wireControls'), 'SettingsUI has _wireControls method');
    assert.ok(code.includes('charge-slider'), 'charge-slider is wired');
    assert.ok(code.includes('link-slider'), 'link-slider is wired');
    assert.ok(code.includes("'input'"), 'Input events are handled');
    assert.ok(code.includes('settings.setSetting'), 'Settings are updated');
  });

  await t.test('Charge slider event listener maps positive UI values to negative D3 values', () => {
    // The charge slider stores positive values; negation happens in the application layer.
    const settingsPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const settings = fs.readFileSync(settingsPath, 'utf8');

    assert.ok(settings.includes("'charge-slider'"), 'charge-slider control exists');
    assert.ok(settings.includes("setting: 'charge'"), 'charge setting name is used');
    assert.ok(settings.includes('transform: v => parseInt(v)'), 'charge values stored as positive integers');
    assert.ok(settings.includes('this.viz.setChargeStrength(-settings.charge)'), 'charge is negated when applying to D3');
  });

  await t.test('Charge strength is stored separately from the other D3 forces', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');

    assert.ok(code.includes('this.currentChargeStrength'), 'Stores charge strength separately');
    assert.ok(code.includes("this.simulation.force('charge'"), 'Charge is a separate D3 force');
  });

  await t.test('Retired topology-repulsion controls are absent from HTML and SettingsUI', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    const ui = fs.readFileSync(path.join(process.cwd(), 'src/ui/SettingsUI.js'), 'utf8');
    assert.ok(!/id="topology-/.test(html), 'No topology-* control remains in index.html');
    assert.ok(!/'topology-/.test(ui), 'No topology-* control is mapped in SettingsUI');
    assert.ok(!html.includes('F<sub>topology</sub>'), 'The topology equation is no longer displayed');
  });
});

test('Silhouette Offset Controls', async (t) => {
  
  // Test 1: Verify HTML sliders exist
  await t.test('Silhouette offset sliders exist in HTML with correct ranges', () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    
    // Horizontal offset slider
    assert.ok(html.includes('id="silhouette-x-offset-slider"'), 'Horizontal offset slider exists');
    assert.ok(html.includes('id="silhouette-x-offset-value"'), 'Horizontal offset value display exists');
    assert.ok(html.includes('min="-100"'), 'Horizontal slider has min=-100');
    assert.ok(html.includes('max="100"'), 'Horizontal slider has max=100');
    assert.ok(html.includes('value="0"'), 'Horizontal slider defaults to 0');
    
    // Vertical offset slider
    assert.ok(html.includes('id="silhouette-y-offset-slider"'), 'Vertical offset slider exists');
    assert.ok(html.includes('id="silhouette-y-offset-value"'), 'Vertical offset value display exists');
  });

  // Test 2: Verify controls are wired through SettingsUI
  await t.test('HTML offset sliders are wired through SettingsUI', () => {
    const settingsUIPath = path.join(process.cwd(), 'src/ui/SettingsUI.js');
    const code = fs.readFileSync(settingsUIPath, 'utf8');
    
    assert.ok(code.includes('silhouette-x-offset-slider'), 'X offset slider is wired in SettingsUI');
    assert.ok(code.includes('silhouetteXOffset'), 'silhouetteXOffset setting is mapped');
    assert.ok(code.includes('silhouette-y-offset-slider'), 'Y offset slider is wired in SettingsUI');
    assert.ok(code.includes('silhouetteYOffset'), 'silhouetteYOffset setting is mapped');
  });

  // Test 3: Verify visualization methods exist
  await t.test('ForceDirectedVisualization has silhouette offset setter methods', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    assert.ok(code.includes('setSilhouetteXOffset'), 'setSilhouetteXOffset method exists');
    assert.ok(code.includes('setSilhouetteYOffset'), 'setSilhouetteYOffset method exists');
    assert.ok(code.includes('this.silhouetteXOffset'), 'silhouetteXOffset property exists');
    assert.ok(code.includes('this.silhouetteYOffset'), 'silhouetteYOffset property exists');
  });

  // Test 4: Verify silhouette offset properties are initialized
  await t.test('Silhouette offset properties are initialized to zero', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    assert.ok(code.includes('this.silhouetteXOffset = 0'), 'X offset initialized to 0');
    assert.ok(code.includes('this.silhouetteYOffset = 0'), 'Y offset initialized to 0');
  });

  // Test 5: Verify offset application in rendering
  await t.test('Silhouette offsets are applied in _renderSilhouettes', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    // Find the _renderSilhouettes method
    const renderStart = code.indexOf('_renderSilhouettes(nodeGroups) {');
    assert.ok(renderStart > -1, '_renderSilhouettes method found');
    
    // Get a large chunk to capture the entire method
    const renderEnd = code.indexOf('    };\n  }', renderStart);
    const renderCode = code.substring(renderStart, renderEnd + 50);
    
    assert.ok(renderCode.includes('this.silhouetteXOffset'), 'X offset used in rendering');
    assert.ok(renderCode.includes('this.silhouetteYOffset'), 'Y offset used in rendering');
    assert.ok(renderCode.includes('+'), 'Offsets added to base position');
  });

  // Test 6: Verify offset update in tick handler
  await t.test('Silhouette positions are updated in _onTick', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    // Find the _onTick method
    const tickStart = code.indexOf('_onTick() {');
    assert.ok(tickStart > -1, '_onTick method found');
    
    const tickEnd = code.indexOf('\n  }', tickStart + 20);
    const tickCode = code.substring(tickStart, tickEnd + 4);
    
    assert.ok(tickCode.includes('image.silhouette'), 'Tick updates silhouette elements');
    assert.ok(tickCode.includes('.attr(\'x\''), 'Tick updates silhouette x position');
    assert.ok(tickCode.includes('.attr(\'y\''), 'Tick updates silhouette y position');
  });

  // Test 7: Verify setter methods store values
  await t.test('setSilhouetteXOffset stores the offset value', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    const methodStart = code.indexOf('setSilhouetteXOffset(offsetPixels)');
    assert.ok(methodStart > -1, 'setSilhouetteXOffset method found');
    
    const methodEnd = code.indexOf('\n  }', methodStart);
    const methodCode = code.substring(methodStart, methodEnd);
    
    assert.ok(methodCode.includes('this.silhouetteXOffset = offsetPixels'), 'X offset is stored');
  });

  // Test 8: Verify setter methods store values for Y
  await t.test('setSilhouetteYOffset stores the offset value', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    const methodStart = code.indexOf('setSilhouetteYOffset(offsetPixels)');
    assert.ok(methodStart > -1, 'setSilhouetteYOffset method found');
    
    const methodEnd = code.indexOf('\n  }', methodStart);
    const methodCode = code.substring(methodStart, methodEnd);
    
    assert.ok(methodCode.includes('this.silhouetteYOffset = offsetPixels'), 'Y offset is stored');
  });

  // Test 9: Verify offsets do not affect node coordinates
  await t.test('Silhouette offsets apply only to SVG element positions, not node data', () => {
    const vizPath = path.join(process.cwd(), 'src/visualization/forceDirectedVisualization.js');
    const code = fs.readFileSync(vizPath, 'utf8');
    
    // setSilhouetteXOffset should NOT modify node data
    const methodStart = code.indexOf('setSilhouetteXOffset(offsetPixels)');
    const methodEnd = code.indexOf('\n  }', methodStart);
    const methodCode = code.substring(methodStart, methodEnd);
    
    // Should only store the offset, not modify nodes
    assert.ok(!methodCode.includes('this.nodes'), 'Does not modify node data');
    assert.ok(!methodCode.includes('.x ='), 'Does not modify node x coordinates');
    assert.ok(!methodCode.includes('.y ='), 'Does not modify node y coordinates');
  });

  // Test 10: Verify default silhouette behavior has zero offset
  await t.test('Default silhouette rendering uses zero offsets', () => {
    const htmlPath = path.join(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    
    // Both sliders should have value="0" as default
    const xOffsetSlider = html.match(/id="silhouette-x-offset-slider"[^>]*value="0"/);
    const yOffsetSlider = html.match(/id="silhouette-y-offset-slider"[^>]*value="0"/);
    
    assert.ok(xOffsetSlider, 'Horizontal offset defaults to 0');
    assert.ok(yOffsetSlider, 'Vertical offset defaults to 0');
  });
});

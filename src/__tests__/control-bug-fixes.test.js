import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';

test('Part A: Sidebar Font Size Control Bug Fixes', async (t) => {
  await t.test('CSS uses CSS variable for font sizing, not hardcoded pixels', () => {
    const indexContent = fs.readFileSync('./index.html', 'utf-8');
    
    // The sidebar title is deliberately sized from the sidebar's own width, not from
    // the font-size setting (commit 39ba090 moved it into .sidebar-header beside the
    // logo). Container query units only resolve against the sidebar if the sidebar
    // is a size container.
    assert.match(indexContent, /\.sidebar-header h1\s*\{[^}]*font-size:\s*clamp\([^;]*\d+(?:\.\d+)?cqi/,
      'the sidebar title should be sized with container query units');
    assert.match(indexContent, /\.sidebar\s*\{[^}]*container-type:\s*inline-size/,
      '.sidebar should be an inline-size container so the title\'s cqi units resolve against it');
    
    // Check that h2 uses CSS variable
    assert.match(indexContent, /h2\s*\{[^}]*font-size:\s*var\(--sidebar-font-size\)/,
      'h2 should use var(--sidebar-font-size)');
    
    // Check that .control-label uses CSS variable
    assert.match(indexContent, /\.control-label\s*\{[^}]*font-size:\s*calc\(var\(--sidebar-font-size\)/,
      '.control-label should use calc(var(--sidebar-font-size))');
    
    // Check that .stats uses CSS variable
    assert.match(indexContent, /\.stats\s*\{[^}]*font-size:\s*calc\(var\(--sidebar-font-size\)/,
      '.stats should use calc(var(--sidebar-font-size))');
    
    // Check that button uses CSS variable
    assert.match(indexContent, /button\s*\{[^}]*font-size:\s*calc\(var\(--sidebar-font-size\)/,
      'button should use calc(var(--sidebar-font-size))');
    
    // Check that .checkbox-label uses CSS variable
    assert.match(indexContent, /\.checkbox-label\s*\{[^}]*font-size:\s*var\(--sidebar-font-size\)/,
      '.checkbox-label should use var(--sidebar-font-size)');
    
    // Check that .legend uses CSS variable
    assert.match(indexContent, /\.legend\s*\{[^}]*font-size:\s*calc\(var\(--sidebar-font-size\)/,
      '.legend should use calc(var(--sidebar-font-size))');
    
    // Check that .info-text uses CSS variable
    assert.match(indexContent, /\.info-text\s*\{[^}]*font-size:\s*calc\(var\(--sidebar-font-size\)/,
      '.info-text should use calc(var(--sidebar-font-size))');
  });

  await t.test('no hardcoded font-size pixels in sidebar CSS classes', () => {
    const indexContent = fs.readFileSync('./index.html', 'utf-8');
    
    // Extract the CSS from the style tag
    const styleMatch = indexContent.match(/<style>([\s\S]*?)<\/style>/);
    assert.ok(styleMatch, 'should have style tag');
    
    const css = styleMatch[1];
    
    // Specific checks: these classes should NOT have hardcoded px values
    // (The sidebar title, `.sidebar-header h1`, is checked in the previous test: its
    // clamp() bounds are pixels by design and its preferred size is container-relative.)
    const classesToCheck = [
      'h2', '.control-label', '.stats', 'button',
      '.checkbox-label', '.legend', '.info-text'
    ];
    
    // Inspect only the font-size declaration of every rule for each class. Other
    // declarations in the same rule (such as `margin: 6px`) are irrelevant.
    const escape = name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const className of classesToCheck) {
      const rulePattern = new RegExp(`(?:^|[\\s,}])${escape(className)}\\s*\\{([^}]*)\\}`, 'gi');
      let rulesWithFontSize = 0;
      for (const rule of css.matchAll(rulePattern)) {
        const declaration = rule[1].match(/(?:^|[;\s])font-size:\s*([^;]+)/i);
        if (!declaration) continue;
        rulesWithFontSize += 1;
        const value = declaration[1].trim();
        assert.ok(
          value.includes('var(') || !/\d(?:\.\d+)?px\b/.test(value),
          `${className} should not have a hardcoded px font-size: ${value}`
        );
      }
      assert.ok(rulesWithFontSize > 0, `${className} should declare a font-size`);
    }
  });
});

test('Part B: Repulsion Charge Control Bug Fixes', async (t) => {
  await t.test('slider uses positive UI range (0-1500)', () => {
    const indexContent = fs.readFileSync('./index.html', 'utf-8');
    
    // Check slider min/max attributes
    assert.match(indexContent, /<input[^>]*id="charge-slider"[^>]*min="0"/,
      'charge-slider should have min="0"');
    
    assert.match(indexContent, /<input[^>]*id="charge-slider"[^>]*max="1500"/,
      'charge-slider should have max="1500"');
    
    assert.match(indexContent, /<input[^>]*id="charge-slider"[^>]*value="300"/,
      'charge-slider should have value="300" (positive default)');
  });

  await t.test('charge slider event listener maps UI value to D3 negative value', () => {
    // New architecture: charge setting stores positive value from slider
    // Negation happens in _applySettingsToVisualization when applying to D3
    const settingsUiContent = fs.readFileSync('./src/ui/SettingsUI.js', 'utf-8');
    
    // Check that the transform function stores positive values (not negative)
    assert.match(settingsUiContent, /'charge-slider'.*?transform:\s*v\s*=>\s*parseInt\(v\)/s,
      'charge slider transform should store positive UI value');
    
    // Verify negation happens in application layer for D3 compatibility
    assert.match(settingsUiContent, /if \(settings\.charge.*?\{[^}]*this\.viz\.setChargeStrength\(-settings\.charge\)/s,
      'charge should be negated when applying to D3 in _applySettingsToVisualization');
  });

  await t.test('charge slider help text is updated', () => {
    const indexContent = fs.readFileSync('./index.html', 'utf-8');
    
    // Check that the help text no longer mentions negative values
    assert.match(indexContent, /Higher values increase repulsion/,
      'help text should explain positive values increase repulsion');
    
    assert.match(indexContent, /Zero disables repulsion/,
      'help text should mention that zero disables repulsion');
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import SettingsUI from '../ui/SettingsUI.js';

const root = process.cwd();
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const settingsUi = fs.readFileSync(
  path.join(root, 'src/ui/SettingsUI.js'),
  'utf8'
);

test('sidebar has accessible General and Configuration tab scaffolding', () => {
  assert.match(html, /id="sidebar-general-tab"[\s\S]*?role="tab"/);
  assert.match(html, /id="sidebar-general-tab"[\s\S]*?aria-controls="sidebar-general-panel"/);
  assert.match(html, /id="sidebar-configuration-tab"[\s\S]*?role="tab"/);
  assert.match(html, /id="sidebar-configuration-tab"[\s\S]*?aria-controls="sidebar-configuration-panel"/);
  assert.match(html, /id="sidebar-general-panel"[\s\S]*?role="tabpanel"/);
  assert.match(html, /id="sidebar-configuration-panel"[\s\S]*?role="tabpanel"/);
  assert.match(html, /function organizeSidebarControls\(\)/);
  assert.match(html, /ArrowLeft/);
  assert.match(html, /ArrowRight/);
});

test('navigation remains separate from tab contents', () => {
  assert.match(html, /id="sidebar-navigation-panel"[^>]*aria-label="Tree navigation"/);
  assert.match(html, /moveSectionByHeading\('Dataset', navigation\)/);
  assert.match(html, /id="taxonomy-component-search"/);
  assert.match(html, /id="taxonomy-dataset-selector"/);
  assert.match(html, /id="phylogeny-dataset-selector"/);
  assert.match(html, /id="taxonomy-view-button"/);
  assert.match(html, /id="phylogeny-view-button"/);
});

test('official view selector exposes enabled taxonomy and Working 314 choices', () => {
  assert.match(
    html,
    /id="taxonomy-dataset-selector"[\s\S]*?<option value="col-base-taxonomy">CoL Base 26\.10<\/option>/
  );
  assert.match(
    html,
    /id="phylogeny-dataset-selector"[\s\S]*?<option value="working-314">Working 314 animals<\/option>/
  );
  const datasetSection = html.slice(
    html.indexOf('<h2>Dataset</h2>'),
    html.indexOf('<div class="view-switch"')
  );
  assert.doesNotMatch(datasetSection, /idealized-cladovision/);
  assert.doesNotMatch(datasetSection, /value="mammals"/);
  assert.match(html, /taxonomySelector\.disabled = false/);
  assert.match(html, /phylogenySelector\.disabled = false/);
});

test('dataset selection and manual switching use the same selector controller', () => {
  assert.match(html, /selectViewRequest\('taxonomy', event\.target\.value\)/);
  assert.match(html, /selectViewRequest\('phylogeny', event\.target\.value\)/);
  assert.match(html, /viewSelector\.restoreSelections\(current\)/);
  assert.match(html, /settings\.updateSettings\(\{/);
  assert.match(html, /viewSelector\.isCurrent/);
  const initializeBody = html.slice(
    html.indexOf('async function initializeVisualization()'),
    html.indexOf('// Initialize on page load')
  );
  assert.ok(
    initializeBody.indexOf('saveCurrentViewRuntimeState();') <
      initializeBody.indexOf('currentViz.destroy();'),
    'outgoing runtime state must be saved before renderer teardown'
  );
  assert.match(
    initializeBody,
    /ViewRuntimeStateAdapter\.apply\(savedPhylogenyState/
  );
  assert.match(
    html,
    /currentViewDescriptor = view;[\s\S]*ViewRuntimeStateAdapter\.apply\(saved/
  );
  assert.match(html, /markRendererActivated\(currentViewLoadRequest\)/);
  assert.match(html, /markRendererActivated\(loadRequest\)/);
  assert.match(html, /ensureSettingsUI\(null\)/);
  assert.match(html, /await ensureSettingsUI\(currentViz\)/);
  assert.match(html, /captureOutgoingLandingSelection\(loadRequest\)/);
  const initializeSlice = html.slice(
    html.indexOf('async function initializeVisualization()'),
    html.indexOf('// Initialize on page load')
  );
  assert.ok(
    initializeSlice.indexOf('captureOutgoingLandingSelection(loadRequest);') <
      initializeSlice.indexOf('currentViz.destroy();'),
    'outgoing cross-view identity must be captured before teardown'
  );
  assert.match(html, /buildPhylogenyLandingCandidates/);
  assert.match(html, /buildTaxonomyLandingCandidates/);
  assert.match(html, /currentTreeManipulation\.revealNodePath/);
  assert.match(html, /incomingTaxonomyLanding/);
});

test('all mapped controls still exist exactly once in index.html', () => {
  for (const controlId of Object.keys(SettingsUI.getControlMap())) {
    const matches = html.match(new RegExp(`id=["']${controlId}["']`, 'g')) || [];
    assert.equal(matches.length, 1, `${controlId} should occur exactly once`);
  }
});

test('ordinary view controls move to General and developer controls remain for Configuration', () => {
  assert.match(html, /moveSectionByHeading\('Tree Manipulation', general\)/);
  assert.match(html, /moveSectionByHeading\('Controls', general\)/);
  assert.match(html, /moveNestedControl\('link-distance', general\)/);
  assert.match(html, /moveControlGroup\(controlId, general\)/);
  assert.match(html, /configuration\.appendChild\(child\)/);
});

test('YAML management is appended to Configuration when tabs exist', () => {
  assert.match(
    settingsUi,
    /getElementById\('sidebar-configuration-panel'\)/
  );
  assert.match(
    settingsUi,
    /panel\.id !== 'sidebar-configuration-panel'/
  );
});

test('taxonomy-only unavailable temporal controls are disabled without changing mappings', () => {
  assert.match(html, /function updateSidebarControlAvailability\(\)/);
  assert.match(html, /control\.disabled = isTaxonomy/);
  assert.match(html, /show-node-dates-toggle/);
  assert.match(html, /temporal-distance-mode-toggle/);
  assert.match(html, /temporal-x-mode-toggle/);
});

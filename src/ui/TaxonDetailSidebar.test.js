import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ImagePreferenceStore } from '../data/ImagePreferenceStore.js';
import { TaxonDetailSidebar } from './TaxonDetailSidebar.js';
import { imagePreferenceIdentity, resolvePreferredImage } from './preferredImage.js';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function panel() {
  const handlers = new Map();
  const state = { focused: null };
  const result = {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    get focused() { return state.focused; },
    querySelector(selector) {
      if (selector === '#taxonomy-classification-path') {
        return {
          set innerHTML(value) {
            result.innerHTML = result.innerHTML.replace(
              /<section id="taxonomy-classification-path">[\s\S]*?<\/section>/,
              `<section id="taxonomy-classification-path">${value}</section>`
            );
          },
        };
      }
      return {
        addEventListener: (event, handler) => handlers.set(`${selector}:${event}`, handler),
        setAttribute() {},
        focus: () => { state.focused = selector; },
      };
    },
    querySelectorAll: () => [],
    click: selector => handlers.get(`${selector}:click`)(),
    keydown: (selector, event) => handlers.get(`${selector}:keydown`)(event),
  };
  return result;
}

function fixture() {
  return {
    candidate_id: '1',
    working_display_taxon_id: 'tax_working_1',
    roster: { common_name_candidate: 'Animal', scientific_name_candidate: 'Species example' },
    coverage_and_review: { timetree_exact_terminal_label: 'Species_example', source_terminal_path: 'root/0/1' },
    image_assertions: [
      { association: 'specific_node_exact_title', specific_node_uuid: 'source-node', image_uuid: 'one',
        vector_url: 'https://example.test/one.svg', attribution: 'Artist', license_url: 'license-one' },
      { association: 'specific_node_exact_title', specific_node_uuid: 'source-node', image_uuid: 'two',
        vector_url: 'https://example.test/two.svg', attribution: 'Another artist', license_url: 'license-two' },
    ],
  };
}

function tabContent(root, tab) {
  const marker = `<div id="detail-panel-${tab}"`;
  const content = root.innerHTML.split(marker)[1];
  return tab === 'general' ? content.split('<div id="detail-panel-developer"')[0] : content;
}

test('taxonomy tabs separate readable content from complete source and image details', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  sidebar.showTaxonomyPlacement({
    placement: { id: 'placement-secret', sourceRecordId: 'source-secret', rank: 'species',
      reviewStatus: 'provisional', parentResolution: 'outside_package' },
    usage: { id: 'usage-secret', scientificName: 'Panthera leo', rank: 'species', sourceStatus: 'accepted' },
    synonymDetails: [{
      usage: { id: 'synonym-secret', scientificName: 'Old name', sourceStatus: 'synonym' },
      provenance: { sourceFile: 'source-secret.tsv', sourceRecordSha256: 'hash-secret' },
    }],
  }, null, [{
    kind: 'representative', scientificName: 'Panthera leo', silhouetteUrl: 'blob:art',
    creatorName: 'Artist', licenseLabel: 'CC BY', image: { imageId: 'image-secret' },
  }], {
    matchStatus: 'matched', articleTitle: 'Lion',
    canonicalUrl: 'https://en.wikipedia.org/wiki/Lion',
    extract: 'The lion is a cat.',
    license: { name: 'CC BY-SA 4.0', url: 'https://example.test/license' },
  });
  assert.match(root.innerHTML, /id="detail-tab-general"[^>]*aria-selected="true"/);
  assert.match(root.innerHTML, /id="detail-tab-developer"[^>]*aria-selected="false"/);
  assert.match(root.innerHTML, /id="detail-panel-developer"[^>]* hidden/);
  const general = tabContent(root, 'general');
  const developer = tabContent(root, 'developer');
  for (const text of ['Panthera leo', 'species', 'The lion is a cat.', 'https://en.wikipedia.org/wiki/Lion',
    'Representative descendant animal', 'Artist', 'CC BY', 'Image credits and usage rights',
    'Placement review status: provisional', 'ancestry beyond it is unavailable']) {
    assert.ok(general.includes(text), text);
  }
  assert.doesNotMatch(general, /placement-secret|source-secret|usage-secret|synonym-secret|hash-secret|image-secret/);
  for (const text of ['placement-secret', 'source-secret', 'usage-secret', 'synonym-secret',
    'hash-secret', 'Source classification', 'Review status', 'Provenance', 'Wikipedia context',
    'Image credits and usage rights']) {
    assert.ok(developer.includes(text), text);
  }
});

test('detail tab selection persists between nodes, supports keyboard, and resets on close', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  const placement = name => ({
    placement: { id: name, rank: 'family' },
    usage: { id: `${name}-usage`, scientificName: name, rank: 'family' },
  });
  sidebar.showTaxonomyPlacement(placement('First'));
  root.click('#detail-tab-developer');
  assert.equal(sidebar.activeTab, 'developer');
  sidebar.showTaxonomyPlacement(placement('Second'));
  assert.match(root.innerHTML, /id="detail-tab-developer"[^>]*aria-selected="true"/);
  assert.match(root.innerHTML, /id="detail-panel-general"[^>]* hidden/);
  let prevented = false;
  root.keydown('#detail-tab-developer', { key: 'Home', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(sidebar.activeTab, 'general');
  assert.equal(root.focused, '#detail-tab-general');
  root.click('#detail-tab-developer');
  root.click('#detail-close');
  sidebar.showTaxonomyPlacement(placement('Third'));
  assert.match(root.innerHTML, /id="detail-tab-general"[^>]*aria-selected="true"/);
});

test('phylogeny and partial details keep readable summaries separate from diagnostics', async () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  await sidebar.show(fixture(), { providers: {
    NCBI: { NCBI_rank: 'species', NCBI_family: 'Felidae', NCBI_taxid: 'secret-taxid' },
    ASW: { ASW_family: 'Other family' },
  } }, {}, null);
  assert.match(tabContent(root, 'general'), /Animal[\s\S]*Species example/);
  assert.match(tabContent(root, 'general'), /NCBI[\s\S]*Rank: species[\s\S]*Family: Felidae/);
  assert.match(tabContent(root, 'general'), /ASW[\s\S]*Family: Other family/);
  assert.match(tabContent(root, 'general'), /separate source assertions are unreviewed/);
  assert.doesNotMatch(tabContent(root, 'general'), /tax_working_1|source-node|secret-taxid|specific.node.uuid/i);
  assert.match(tabContent(root, 'developer'), /tax_working_1/);
  assert.match(tabContent(root, 'developer'), /source-node/);
  assert.match(tabContent(root, 'developer'), /license-one/);
  sidebar.showInternalNode({
    workingNodeId: 'node-secret', fullTreePersistentNodeId: 'uuid-secret',
    taxonomyCandidates: [], estimates: [],
    summary: { taxonomicPath: ['Mammalia'], taxonomicStatus: 'Candidate',
      qualification: 'Membership remains uncertain.', defaultAge: 'Unavailable' },
  });
  assert.match(tabContent(root, 'general'), /Mammalia/);
  assert.match(tabContent(root, 'general'), /Membership remains uncertain/);
  assert.doesNotMatch(tabContent(root, 'general'), /node-secret|uuid-secret/);
  assert.match(tabContent(root, 'developer'), /node-secret/);
  assert.match(tabContent(root, 'developer'), /Normalized temporal information/);
  sidebar.showTaxonomyPlacement(null);
  assert.match(tabContent(root, 'general'), /placement unavailable/);
  sidebar.showInternalNode({});
  assert.match(tabContent(root, 'developer'), /No source-backed age estimate/);
});

test('taxonomy Details includes direct and representative image credits', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(
    root,
    new ImagePreferenceStore(storage())
  );
  sidebar.showTaxonomyPlacement({
    placement: {
      id: 'accepted-placement',
      parentResolution: 'resolved_accepted',
      rank: 'family',
    },
    usage: {
      id: 'accepted-usage',
      scientificName: 'Example family',
      rank: 'family',
      sourceStatus: 'accepted',
      status: 'accepted',
    },
    synonyms: [],
  }, null, [
    {
      kind: 'direct',
      scientificName: 'Example family',
      silhouetteUrl: 'blob:direct',
      creatorName: 'Direct Artist',
      licenseLabel: 'CC BY 4.0',
      image: {
        imageId: 'direct-image',
        creator: { name: 'Direct Artist' },
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      },
    },
    {
      kind: 'representative',
      scientificName: 'Example species',
      silhouetteUrl: 'blob:representative',
      creatorName: 'Representative Artist',
      licenseLabel: 'CC BY-NC 3.0',
      image: {
        imageId: 'representative-image',
        creator: { name: 'Representative Artist' },
        licenseUrl: 'https://creativecommons.org/licenses/by-nc/3.0/',
      },
    },
  ]);
  assert.match(root.innerHTML, /Direct Artist/);
  assert.match(root.innerHTML, /Representative Artist/);
  assert.match(
    root.innerHTML,
    /Representative descendant animal/
  );
  assert.match(root.innerHTML, /Image credits and usage rights/);
});

test('representative details preserve target and depicted identity and Google Images', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(
    root,
    new ImagePreferenceStore(storage())
  );
  sidebar.showTaxonomyPlacement({
    placement: { id: 'target-placement', rank: 'family' },
    usage: {
      id: 'target-usage',
      scientificName: 'Example family',
      commonName: 'Example common',
      rank: 'family',
    },
  }, null, [{
    kind: 'representative',
    targetName: 'Example family',
    depictedPlacementId: 'depicted-placement',
    scientificName: 'Example species',
    silhouetteUrl: 'blob:representative',
    creatorName: 'Example Artist',
    licenseLabel: 'CC BY-NC 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
    image: {
      imageId: 'representative-image',
      creator: { name: 'Example Artist' },
    },
  }]);
  const general = tabContent(root, 'general');
  assert.match(general, /Representative artwork/);
  assert.match(general, /Target: Example family/);
  assert.match(general, /Depicts:/);
  assert.match(general, /Example species/);
  assert.match(general, /Search Google Images/);
  assert.match(general, /google\.com\/search\?tbm=isch/);
  assert.doesNotMatch(general, /target-placement|depicted-placement|representative-image/);
  assert.match(tabContent(root, 'developer'), /target-placement/);
});

test('Wikipedia General text excludes URL-only and ambiguous records', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(
    root,
    new ImagePreferenceStore(storage())
  );
  sidebar.showTaxonomyPlacement({
    placement: { id: 'placement', rank: 'species' },
    usage: { id: 'usage', scientificName: 'Example species', rank: 'species' },
  }, null, [], {
    matchStatus: 'matched',
    matchEvidence: { disambiguation: false },
    extract: '',
    canonicalUrl: 'https://en.wikipedia.org/wiki/Example_species',
  });
  assert.match(root.innerHTML, /en\.wikipedia\.org\/wiki\/Example_species/);

  sidebar.showTaxonomyPlacement({
    placement: { id: 'placement', rank: 'species' },
    usage: { id: 'usage', scientificName: 'Example species', rank: 'species' },
  }, null, [], {
    matchStatus: 'review_required',
    extract: 'Ambiguous summary should not appear',
  });
  assert.doesNotMatch(tabContent(root, 'general'), /Ambiguous summary should not appear/);
});

test('taxonomy synonym navigation retains searched name and accepted target context', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(
    root,
    new ImagePreferenceStore(storage())
  );
  sidebar.showTaxonomyPlacement({
    placement: {
      id: 'accepted-placement',
      sourceRecordId: 'accepted-source',
      parentResolution: 'resolved_accepted',
      parentPlacementId: 'parent',
      sourceRecordOccurrenceId: 'accepted-occurrence',
    },
    usage: {
      id: 'accepted-usage',
      scientificName: 'Accepted name',
      rank: 'species',
      sourceStatus: 'accepted',
      status: 'accepted',
      mappingStatus: 'provisional',
      providerRelease: 'COL26.10',
      sourceRecordOccurrenceId: 'accepted-occurrence',
    },
    synonyms: [],
  }, {
    navigationKind: 'confirmed_synonym',
    result: {
      navigationKind: 'confirmed_synonym',
      name: 'Old name',
      authorship: 'Author, 1900',
      sourceStatus: 'synonym',
      acceptedTargetName: 'Accepted name',
    },
  });
  assert.match(root.innerHTML, /Synonym search/);
  assert.match(root.innerHTML, /Old name/);
  assert.match(root.innerHTML, /Accepted name/);
});

test('confirmed synonyms render as individual expandable source usages', () => {
      const root = panel();
      const sidebar = new TaxonDetailSidebar(
        root,
        new ImagePreferenceStore(storage())
      );
      const accepted = {
        placement: { id: 'accepted-placement', sourceRecordId: 'accepted-source' },
        usage: { id: 'accepted-usage', scientificName: 'Pellorneum', status: 'accepted' },
      };
      const synonym = suffix => ({
        placement: { id: `synonym-placement-${suffix}` },
        usage: {
          id: `synonym-usage-${suffix}`,
          scientificName: 'Repeated name',
          authorship: `Author ${suffix}`,
          status: 'synonym',
          sourceStatus: 'synonym',
          sourceRecordId: `source-${suffix}`,
          acceptedNameUsageId: accepted.usage.id,
          acceptedSourceRecordId: accepted.placement.sourceRecordId,
          mappingStatus: 'provisional',
          sourceNameStatus: null,
          basionymSourceRecordId: null,
          provider: 'Catalogue of Life',
          providerRelease: 'COL26.10',
          sourceRecordOccurrenceId: `occurrence-${suffix}`,
        },
        provenance: {
          sourceSnapshotId: `snapshot-${suffix}`,
          sourceFile: 'NameUsage.tsv',
          sourceTable: 'NameUsage.tsv',
          recordOrdinal: Number(suffix),
          sourceRecordSha256: `hash-${suffix}`,
          coordinate: { byteOffset: Number(suffix), byteLength: 10 },
        },
        acceptedTarget: accepted,
      });
      sidebar.showTaxonomyPlacement({
        ...accepted,
        synonyms: [synonym('1').usage, synonym('2').usage],
        synonymDetails: [synonym('1'), synonym('2')],
      });
      assert.equal((root.innerHTML.match(/class="taxonomy-synonym"/g) || []).length, 2);
      assert.equal((root.innerHTML.match(/Confirmed synonym/g) || []).length, 2);
      assert.match(root.innerHTML, /synonym-usage-1/);
      assert.match(root.innerHTML, /synonym-usage-2/);
      assert.match(root.innerHTML, /accepted-usage/);
      assert.match(root.innerHTML, /accepted-source/);
      assert.match(root.innerHTML, /snapshot-1/);
      assert.match(root.innerHTML, /hash-2/);
});

test('missing optional synonym provenance fields are omitted', () => {
      const root = panel();
      const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
      sidebar.showTaxonomyPlacement({
        placement: { id: 'accepted-placement' },
        usage: {
          id: 'accepted-usage',
          scientificName: 'Accepted',
          status: 'accepted',
          sourceStatus: 'accepted',
          providerRelease: 'COL26.10',
        },
        synonyms: [],
        synonymDetails: [{
          placement: { id: 'synonym-placement' },
          usage: {
            id: 'synonym-usage',
            scientificName: 'Old name',
            sourceStatus: 'synonym',
            status: 'synonym',
            acceptedNameUsageId: 'accepted-usage',
          },
          provenance: null,
          acceptedTarget: {
            placement: { id: 'accepted-placement' },
            usage: { id: 'accepted-usage', scientificName: 'Accepted' },
          },
        }],
      });
      assert.match(root.innerHTML, /Name-usage ID/);
      assert.doesNotMatch(root.innerHTML, /Source snapshot ID/);
      assert.doesNotMatch(root.innerHTML, /Source record SHA-256/);
      assert.doesNotMatch(root.innerHTML, /Basionym source ID/);
});

test('classification path renders loaded path and ignores stale selection', () => {
    const root = panel();
    const sidebar = new TaxonDetailSidebar(
      root,
      new ImagePreferenceStore(storage())
    );
    sidebar.showTaxonomyPlacement({
      placement: {
        id: 'leaf',
        sourceRecordId: 'leaf-source',
        parentResolution: 'resolved_accepted',
        parentPlacementId: 'middle',
      },
      usage: {
        id: 'leaf-usage',
        scientificName: 'Panthera leo',
        rank: 'species',
        sourceStatus: 'accepted',
        status: 'accepted',
        providerRelease: 'COL26.10',
      },
      synonyms: [],
    });
    assert.match(root.innerHTML, /Loading source-backed path/);
    sidebar.updateTaxonomyClassificationPath({
      selectedPlacementId: 'leaf',
      componentRoot: {
        placementId: 'root',
        scientificName: 'Tetrapoda',
        rank: 'megaclass',
        parentResolution: 'outside_package',
        sourceParentRecordId: '8VVWB',
      },
      entries: [
        { placementId: 'root', scientificName: 'Tetrapoda', rank: 'megaclass', parentPlacementId: null },
        { placementId: 'middle', scientificName: 'Mammalia', rank: 'class', parentPlacementId: 'root' },
        { placementId: 'leaf', scientificName: 'Panthera leo', rank: 'species', parentPlacementId: 'middle' },
      ],
    });
    const path = root.innerHTML.match(/<section id="taxonomy-classification-path">[\s\S]*?<\/section>/)[0];
    assert.ok(path.indexOf('Tetrapoda') < path.indexOf('Panthera leo'));
    assert.match(root.innerHTML, /aria-current="location"/);
    assert.match(root.innerHTML, /not complete source ancestry/);
    const before = root.innerHTML;
    sidebar.updateTaxonomyClassificationPath({
      selectedPlacementId: 'stale',
      entries: [{ placementId: 'stale' }],
    });
    assert.equal(root.innerHTML, before);
});

test('classification path shows explicit resolution errors', () => {
    const root = panel();
    const sidebar = new TaxonDetailSidebar(
      root,
      new ImagePreferenceStore(storage())
    );
    sidebar.showTaxonomyPlacement({
      placement: {
        id: 'leaf',
        sourceRecordId: 'source',
        parentResolution: 'resolved_accepted',
        parentPlacementId: 'missing',
      },
      usage: {
        id: 'usage',
        scientificName: 'Leaf',
        rank: 'species',
        sourceStatus: 'accepted',
        status: 'accepted',
        providerRelease: 'COL26.10',
      },
      synonyms: [],
    });
    sidebar.updateTaxonomyClassificationPath(
      { selectedPlacementId: 'leaf' },
      new Error('missing parent detail')
    );
    assert.match(root.innerHTML, /Classification path unavailable: missing parent detail/);
});

test('stored Wikipedia enrichment renders alongside taxonomy without changing placement', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(
    root,
    new ImagePreferenceStore(storage())
  );
  sidebar.showTaxonomyPlacement({
    placement: {
      id: 'placement',
      subjectId: 'pe:taxon:subject',
      displayName: 'Homo sapiens',
      rank: 'species',
      sourceRecordId: 'source',
    },
    usage: {
      id: 'usage',
      scientificName: 'Homo sapiens',
      rank: 'species',
      status: 'accepted',
      mappedConceptId: 'pe:taxon:subject',
    },
  }, null, [], {
    matchStatus: 'matched',
    confidence: 'high',
    articleTitle: 'Homo sapiens',
    canonicalUrl: 'https://en.wikipedia.org/wiki/Homo_sapiens',
    extract: 'Homo sapiens is a species of great ape.',
    license: {
      name: 'Creative Commons Attribution-ShareAlike 4.0',
      url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    },
  });
  assert.match(root.innerHTML, /Wikipedia context/);
  assert.match(root.innerHTML, /Homo sapiens is a species of great ape/);
  assert.match(root.innerHTML, /Creative Commons Attribution-ShareAlike/);
});

test('unresolved source usage is presented as detail-only', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(
    root,
    new ImagePreferenceStore(storage())
  );
  sidebar.showTaxonomyUsage({
    placement: {
      id: 'unresolved-placement',
      sourceRecordId: 'source-unresolved',
      sourceRecordOccurrenceId: 'occurrence',
      displayName: 'Unresolved name',
    },
    usage: {
      id: 'unresolved-usage',
      scientificName: 'Unresolved name',
      sourceStatus: 'ambiguous synonym',
      status: 'unresolved',
      mappingStatus: 'unresolved',
      providerRelease: 'COL26.10',
      sourceRecordOccurrenceId: 'occurrence',
    },
  }, 'No accepted destination is available.');
  assert.match(root.innerHTML, /Ambiguous source usage/);
  assert.match(root.innerHTML, /No accepted destination is available/);
  assert.match(root.innerHTML, /No relationship or accepted placement has been invented/);
  assert.match(root.innerHTML, /Ambiguous source usage/);
  assert.match(root.innerHTML, /CladoVision mapping status/);
});

test('provisional source usage heading is not a CladoVision review heading', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(
    root,
    new ImagePreferenceStore(storage())
  );
  sidebar.showTaxonomyUsage({
    placement: {
      id: 'provisional-placement',
      sourceRecordId: 'source-provisional',
      sourceRecordOccurrenceId: 'occurrence',
      displayName: 'Provisional name',
    },
    usage: {
      id: 'provisional-usage',
      scientificName: 'Provisional name',
      sourceStatus: 'provisionally accepted',
      status: 'provisional',
      mappingStatus: 'unresolved',
      providerRelease: 'COL26.10',
      sourceRecordOccurrenceId: 'occurrence',
    },
  }, 'This source usage is provisional.');
  assert.match(root.innerHTML, /Provisional source usage/);
  assert.match(root.innerHTML, /provisionally accepted/);
  assert.match(root.innerHTML, /CladoVision mapping status/);
});

test('graph and details share preferred image resolution without changing stored preferences', async () => {
  const detail = fixture();
  const store = new ImagePreferenceStore(storage());
  const identity = imagePreferenceIdentity(detail);
  const inventory = { species: [{ images: [{ image_uuid: 'two', download_status: 'downloaded', local_file: 'data/two.svg' }] }] };
  store.set(identity, { imageUuid: 'two', vectorUrl: 'https://example.test/two.svg' });
  const root = panel();
  let graphUrl;
  const sidebar = new TaxonDetailSidebar(root, store, d => {
    graphUrl = resolvePreferredImage(d, store, inventory).url;
  });
  await sidebar.show(detail, {}, {}, inventory);
  assert.equal(resolvePreferredImage(detail, store, inventory).url, './data/two.svg');
  assert.match(root.innerHTML, /class="detail-general"[\s\S]*src="\.\/data\/two.svg"/);
  root.click('#image-next');
  assert.equal(root.focused, '#image-next');
  assert.equal(store.get(identity).imageUuid, 'two');
  assert.match(root.innerHTML, /class="detail-general"[\s\S]*src="\.\/data\/two.svg"/);
  root.click('#image-select');
  assert.equal(root.focused, '#image-select');
  assert.equal(store.get(identity).imageUuid, 'one');
  assert.equal(graphUrl, 'https://example.test/one.svg');
  assert.match(root.innerHTML, /class="detail-general"[\s\S]*src="https:\/\/example\.test\/one\.svg"/);
});

test('detail actions and phylogeny layout have accessible styling', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(html, /\.image-browser button\s*\{[^}]*background:\s*white;[^}]*color:\s*#222;/);
  assert.match(html, /\.image-browser button:hover\s*\{[^}]*color:/);
  assert.match(html, /\.image-browser button:focus-visible\s*\{[^}]*outline:/);
  assert.match(html, /\.image-browser button:active\s*\{[^}]*background:/);
  assert.match(html, /\.phylogeny-details\s*\{[^}]*display:\s*block;/);
  assert.match(html, /\.phylogeny-details dt\s*\{[^}]*text-align:\s*left;[^}]*font-size:[^}]*font-weight:\s*500;[^}]*color:/);
  assert.match(html, /\.phylogeny-details dd\s*\{[^}]*width:\s*100%;[^}]*text-align:\s*left;[^}]*overflow-wrap:\s*anywhere;/);
});

test('failed images are replaced by an explicit unavailable message', async () => {
  const root = panel();
  let errorHandler;
  let replacement;
  root.querySelectorAll = () => [{
    addEventListener: (event, handler) => { if (event === 'error') errorHandler = handler; },
    ownerDocument: { createTextNode: text => text },
    replaceWith: text => { replacement = text; },
  }];
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  await sidebar.show(fixture(), {}, {}, null);
  errorHandler();
  assert.equal(replacement, 'Image unavailable.');
});

test('canonical and provisional preferences remain separate; missing preferred images are not replaced', () => {
  const detail = fixture();
  const store = new ImagePreferenceStore(storage());
  const provisional = imagePreferenceIdentity(detail);
  const canonical = { kind: 'canonical', canonicalTaxonId: 'canonical-id' };
  store.set(canonical, { imageUuid: 'two' });
  store.set(provisional, { imageUuid: 'missing' });
  assert.equal(resolvePreferredImage(detail, store, null, canonical).image.image_uuid, 'two');
  const result = resolvePreferredImage(detail, store, null, provisional);
  assert.equal(result.image.image_uuid, 'missing');
  assert.equal(result.url, null);
  assert.equal(store.get(provisional).imageUuid, 'missing');
});

test('showing a detail with a resolvable preferred image backfills the tree node', async () => {
  const detail = fixture();
  const inventory = { species: [] };
  const calls = [];
  const sidebar = new TaxonDetailSidebar(panel(), new ImagePreferenceStore(storage()),
    (d, inv) => calls.push([d.candidate_id, inv]));
  await sidebar.show(detail, {}, {}, inventory);
  assert.deepEqual(calls, [['1', inventory]]);
});

test('showing a detail without a resolvable image does not backfill the tree node', async () => {
  const detail = { candidate_id: '2', working_display_taxon_id: 'tax_working_2' };
  let called = 0;
  const sidebar = new TaxonDetailSidebar(panel(), new ImagePreferenceStore(storage()), () => { called += 1; });
  await sidebar.show(detail, null, null, null);
  assert.equal(called, 0);
});

test('general section handles absent names and images and phylogeny renders the complete path', async () => {
  const detail = { candidate_id: '2', working_display_taxon_id: 'tax_working_2' };
  const graph = {
    hasNode: id => id === 'terminal',
    getPathToRoot: () => ['terminal', 'ancestor<&>', 'root'],
  };
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  await sidebar.show(detail, null, null, null, graph, 'terminal');
  assert.match(root.innerHTML, /<h3>General<\/h3>/);
  assert.match(root.innerHTML, /Common name not supplied/);
  assert.match(root.innerHTML, /Scientific name not supplied/);
  assert.match(root.innerHTML, /Preferred image unavailable/);
  assert.match(root.innerHTML, /<dl class="phylogeny-details">/);
  assert.match(root.innerHTML, /<li>root<\/li><li>ancestor&lt;&amp;&gt;<\/li><li>terminal<\/li>/);
});

test('idealized terminal detail exposes reference path and alternative providers', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  const taxon = {
    id: 'tax_ideal_orca',
    scientificName: 'Orcinus orca',
    commonName: 'Orca',
    rank: 'species',
  };
  const classification = {
    sources: {
      col_base: {
        path: [
          { rank: 'kingdom', name: 'Animalia' },
          { rank: 'phylum', name: 'Chordata' },
          { rank: 'class', name: 'Mammalia' },
          { rank: 'order', name: 'Cetacea' },
          { rank: 'species', name: 'Orcinus orca' },
        ],
      },
    },
  };
  sidebar.showIdealizedTerminal(taxon, classification, { id: 'tax_ideal_orca' }, {
    taxonomicConceptData: { concepts: [
      { concept_id: 'tax_ideal_root', name: 'Tetrapoda', rank: 'superclass', parent_concept_id: null },
      { concept_id: 'tax_ideal_placentalia', name: 'Placentalia', rank: 'infraclass', parent_concept_id: 'tax_ideal_root' },
      { concept_id: 'tax_ideal_cetacea', name: 'Cetacea', rank: 'order', parent_concept_id: 'tax_ideal_placentalia' },
      { concept_id: 'tax_ideal_orca', name: 'Orcinus orca', rank: 'species', parent_concept_id: 'tax_ideal_cetacea' },
    ] },
    taxonomyMappingData: { mappings: [{
      target_node_id: 'tax_ideal_orca',
      relationship_type: 'terminal_representation',
      review_status: 'accepted',
    }] },
    alternativeClassificationData: { providers: {
      provider_alt: {
        release: 'ALT-IDEAL-2026',
        disagreements: [{
          taxon_id: 'tax_ideal_orca',
          kind: 'equivalent_rank_disagreement',
          reference: { rank: 'order', name: 'Cetacea' },
          alternative: { rank: 'order', name: 'Artiodactyla' },
          qualification: 'Provider disagreement retained',
        }],
      },
    } },
  });
  assert.match(root.innerHTML, /Complete reference path/);
  assert.match(root.innerHTML, /Orcinus orca/);
  assert.match(root.innerHTML, /Alternative provider classifications/);
  assert.match(root.innerHTML, /Artiodactyla/);
});

test('internal node detail exposes unnamed ancestor and scoped association states', () => {
  const unnamedRoot = panel();
  const sidebar = new TaxonDetailSidebar(unnamedRoot, new ImagePreferenceStore(storage()));
  sidebar.showInternalNode({
    workingNodeId: 'ancestor_ideal_monotreme_unary2',
    fullTreePersistentNodeId: 'ancestor_ideal_monotreme_unary2',
    descendantTerminalCount: 2,
    immediateChildren: 1,
    isPolytomy: false,
    estimates: [],
    taxonomyCandidates: [],
    taxonomicTreatment: {
      nodeId: 'ancestor_ideal_monotreme_unary2',
      treatment: 'unnamed_phylogenetic_ancestor',
      concept: null,
      conceptPath: [],
      relationshipType: null,
      reviewStatus: 'unresolved',
      scope: 'Temporal-only unnamed unary segment',
      alternatives: [],
      mappings: [],
    },
  });
  assert.match(unnamedRoot.innerHTML, /Formal taxonomic concept/);
  assert.match(unnamedRoot.innerHTML, /None asserted/);
  assert.doesNotMatch(unnamedRoot.innerHTML, /<dt>Taxonomic concept<\/dt>\s*<dd>[^N]/);

  const scopedRoot = panel();
  const scopedSidebar = new TaxonDetailSidebar(scopedRoot, new ImagePreferenceStore(storage()));
  scopedSidebar.showInternalNode({
    workingNodeId: 'ancestor_ideal_cetacea',
    fullTreePersistentNodeId: 'ancestor_ideal_cetacea',
    descendantTerminalCount: 1,
    immediateChildren: 1,
    isPolytomy: false,
    estimates: [],
    taxonomyCandidates: [],
    taxonomicTreatment: {
      nodeId: 'ancestor_ideal_cetacea',
      treatment: 'scoped_association',
      concept: { name: 'Cetacea', rank: 'order' },
      conceptPath: [
        { name: 'Tetrapoda', rank: 'superclass' },
        { name: 'Placentalia', rank: 'infraclass' },
        { name: 'Cetacea', rank: 'order' },
      ],
      relationshipType: 'node_association',
      reviewStatus: 'provisional',
      scope: 'Cetacea association; crown/scope remains scoped',
      alternatives: [{
        provider: 'provider_alt',
        release: 'ALT-IDEAL-2026',
        disagreement: {
          kind: 'equivalent_rank_disagreement',
          reference: { rank: 'order', name: 'Cetacea' },
          alternative: { rank: 'order', name: 'Artiodactyla' },
          qualification: 'Provider disagreement retained',
        },
      }],
      mappings: [],
    },
  });
  assert.match(scopedRoot.innerHTML, /provisional/i);
  assert.match(scopedRoot.innerHTML, /crown\/scope remains scoped/);
  assert.match(scopedRoot.innerHTML, /Alternative provider classifications/);
  assert.match(scopedRoot.innerHTML, /Artiodactyla/);
});

test('compressed segment summary exposes ordered original path and evidence', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  sidebar.showCompressedSegment({
    startId: 'start',
    destinationId: 'dest',
    originalNodeIds: ['start', 'middle', 'dest'],
    sourcePaths: ['root/0', 'root/0/0', 'root/0/0/0'],
    startAge: '~20 Ma',
    destinationAge: '~15 Ma',
    transition: null,
    taxonomicSequence: [
      { nodeId: 'start', name: 'Mammalia', rank: 'class', status: 'candidate' },
      { nodeId: 'dest', name: 'Hominidae', rank: 'family', status: 'provisional' },
    ],
    originalEdges: [
      { sourceId: 'start', targetId: 'middle', sourceNode: { branch_length: 1 } },
      { sourceId: 'middle', targetId: 'dest', sourceNode: { branch_length: 2 } },
    ],
    originalEvidence: [
      { nodeId: 'start', taxonomyEvidenceRefs: ['tax:1'], estimateEvidenceRefs: ['age:1'] },
    ],
    orderedAges: [
      { kind: 'source-backed', text: '~20 Ma', originalValue: 19.6, uncertaintyLower: 18, uncertaintyUpper: 21, qualification: 'Exact sampled node' },
      { kind: 'conditional', text: 'Conditional position: 15', originalValue: 15, qualification: 'Not geological Ma.' },
    ],
  });
  assert.match(root.innerHTML, /Compressed-path details/);
  assert.match(root.innerHTML, /Starting taxonomic identity/);
  assert.match(root.innerHTML, /root\/0\/0/);
  assert.match(root.innerHTML, /~20 Ma/);
  assert.match(root.innerHTML, /Original temporal path/);
  assert.match(root.innerHTML, /Conditional position: 15/);
  assert.match(root.innerHTML, /Source branch measurement/);
  assert.match(root.innerHTML, /display-only connection/);
});

test('internal-node detail shows normalized temporal subsections and never labels them as geological ages', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  sidebar.showInternalNode({
    workingNodeId: 'ancestor_working_1',
    fullTreePersistentNodeId: 'pe:phylogeny-node:root',
    sourcePath: 'root/1',
    nodeType: 'internal',
    descendantTerminalCount: 272,
    immediateChildren: 2,
    isPolytomy: false,
    rootToNodeRaw: 35.12762,
    nodeToTipRawMin: 316.9543,
    nodeToTipRawMax: 316.9543,
    conditionalAgePositionRaw: 316.9543,
    reconciliation: null,
    taxonomyCandidates: [],
    estimates: [],
  });
  assert.match(root.innerHTML, /Internal-node details/);
  assert.match(root.innerHTML, /Normalized temporal information/);
  assert.match(root.innerHTML, /Source branch measurements/);
  assert.match(root.innerHTML, /Derived temporal position/);
  assert.match(root.innerHTML, /Source-backed age estimates/);
  assert.match(root.innerHTML, /Root-to-node raw depth/);
  assert.match(root.innerHTML, /Node-to-tip raw minimum/);
  assert.match(root.innerHTML, /Conditional age position/);
  assert.match(root.innerHTML, /Units unverified/);
  assert.doesNotMatch(root.innerHTML, /<dd>[^<]*(Ma|Ma\\.|geological)[^<]*<\/dd>/i);
  assert.doesNotMatch(root.innerHTML, />[^<]*adjusted_age[^<]*</i);
});

test('internal-node candidate reconciliation and estimate evidence stay visibly separate', () => {
  const root = panel();
  const sidebar = new TaxonDetailSidebar(root, new ImagePreferenceStore(storage()));
  sidebar.showInternalNode({
    workingNodeId: 'ancestor_working_candidate',
    fullTreePersistentNodeId: 'pe:phylogeny-node:candidate',
    sourcePath: 'root/1/0',
    descendantTerminalCount: 8,
    immediateChildren: 2,
    isPolytomy: false,
    rootToNodeRaw: 10,
    nodeToTipRawMin: 20,
    nodeToTipRawMax: 20,
    conditionalAgePositionRaw: 20,
    reconciliation: {
      relationshipLabel: 'Full-tree MRCA with additional descendants',
      fullTreeMrcaPersistentNodeId: 'pe:phylogeny-node:candidate',
      workingSampledDescendantCount: 8,
      fullTreeMrcaDescendantCount: 25,
      additionalFullTreeDescendantCount: 17,
      limitation: 'MRCA of sampled descendants only.',
      exactMatches: [],
      directSourcePath: {
        fullTreePersistentNodeId: 'pe:phylogeny-node:candidate',
        sourcePath: 'root/1/0',
      },
    },
    taxonomyCandidates: [{
      evidenceId: 'corr:NCBI:order:Crocodylia',
      name: 'Crocodylia',
      rank: 'order',
      provider: 'NCBI',
      release: 'Taxdump',
      reviewStatus: 'candidate',
    }],
    estimates: [{
      sourceId: 'study:1',
      centralEstimate: 10,
      unit: 'Ma',
      uncertaintyLower: 8,
      uncertaintyUpper: 12,
      uncertaintyType: 'source-specific',
      source: 'Published study',
      statisticDetail: 'study estimate',
      candidateStatus: 'candidate',
    }],
  });
  assert.match(root.innerHTML, /Candidate taxonomy evidence/);
  assert.match(root.innerHTML, /Crocodylia/);
  assert.match(root.innerHTML, /Candidate · order · NCBI/);
  assert.match(root.innerHTML, /Full-tree MRCA with additional descendants/);
  assert.match(root.innerHTML, /Source-backed age estimates/);
  assert.match(root.innerHTML, /Uncertainty: 8–12/);
  assert.doesNotMatch(root.innerHTML, /<strong>accepted taxonomy<\/strong>|<dd>[^<]*(confirmed geological age)[^<]*<\/dd>/i);
});

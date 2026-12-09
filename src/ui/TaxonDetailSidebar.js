import { imageUrl, resolvePreferredImage } from './preferredImage.js';
import { formatRawMetric } from '../data/internalNodeDetailAdapter.js';
import { ImageRightsModal } from './ImageRightsModal.js';

export class TaxonDetailSidebar {
  constructor(root, preferenceStore, onPreferredImageChange = null) {
    this.root = root;
    this.preferenceStore = preferenceStore;
    this.detail = null;
    this.classification = null;
    this.imageIndex = 0;
    this.images = [];
    this.wikipediaRecord = null;
    this.onPreferredImageChange = onPreferredImageChange;
    this.imageRightsModal = new ImageRightsModal(root.ownerDocument);
    this.imageCredits = [];
    this.activeTab = 'general';
  }

  clear() {
    this.detail = null;
    this.classification = null;
    this.images = [];
    this.wikipediaRecord = null;
    this.activeTab = 'general';
    this.root.classList.remove('detail-visible');
    this.root.innerHTML = '<div class="detail-empty">Select an animal terminal to view taxon details.</div>';
  }

  showTaxonomyPlacement(detail, searchContext = null, imageCredits = [], wikipediaRecord = null) {
    if (!detail?.placement || !detail?.usage) {
      this.root.classList.add('detail-visible');
      this.detail = null;
      this.root.innerHTML = this._tabsHtml('Classification placement',
        '<p>Taxonomy placement unavailable.</p>', '<p>Taxonomy placement unavailable.</p>');
      this._wireTabs();
      return;
    }
    const { placement, usage, synonyms, synonymDetails, classificationPath, navigation } = detail;
    const parentContext = placement.parentResolution === 'outside_package'
      ? `Outside retained package: source parent ${this._escape(
          usage.sourceParentRecordId ||
          placement.sourceParentRecordId ||
          'Unavailable'
        )}`
      : placement.parentResolution === 'resolved_accepted'
        ? 'Resolved accepted in-package parent'
        : this._escape(placement.parentResolution || 'Unresolved');
    this.detail = { selectedPlacementId: placement.id };
    this.imageCredits = Array.isArray(imageCredits) ? imageCredits : [];
    this.classification = null;
    this.root.classList.add('detail-visible');
    const general = `
      ${this._taxonomyGeneralHtml(placement, usage, wikipediaRecord)}
      <div class="detail-general-images">${this._imageCreditsHtml(this.imageCredits)}</div>
    `;
    this.root.innerHTML = this._tabsHtml('Classification placement', general, `
      ${this._taxonomySearchContextHtml(searchContext)}
      ${this._classificationPathHtml(classificationPath, placement.id)}
      ${this._collapsedLineageHtml(navigation?.collapsedLineage)}
      <div class="detail-developer-images">${this._imageCreditsHtml(this.imageCredits, true)}</div>
      ${this._wikipediaHtml(wikipediaRecord)}
      <section>
        <h3>Identity</h3>
        <dl>
          <dt>Scientific name</dt><dd><em>${this._escape(usage.scientificName || placement.displayName)}</em></dd>
          <dt>Authorship</dt><dd>${this._escape(usage.authorship || 'Not provided')}</dd>
          <dt>Rank</dt><dd>${this._escape(usage.rank || placement.rank || 'Unranked')}</dd>
          <dt>Placement ID</dt><dd><code>${this._escape(placement.id)}</code></dd>
          <dt>Name usage ID</dt><dd><code>${this._escape(usage.id)}</code></dd>
        </dl>
      </section>
      <section>
        <h3>Source classification</h3>
        <dl>
          <dt>Classification and release</dt>
          <dd>${this._escape(usage.provider || 'Catalogue of Life')} — ${this._escape(usage.providerRelease || 'Unavailable')}</dd>
          <dt>CoL source status</dt><dd>${this._escape(usage.sourceStatus || usage.status || 'Unavailable')}</dd>
          <dt>Source rank</dt><dd>${this._escape(usage.rank || placement.rank || 'Unranked')}</dd>
          <dt>Source record ID</dt><dd>${this._escape(placement.sourceRecordId || usage.sourceRecordId || 'Unavailable')}</dd>
          <dt>Source parent ID</dt><dd>${this._escape(usage.sourceParentRecordId || placement.sourceParentRecordId || 'None declared')}</dd>
          <dt>Parent context</dt><dd>${parentContext}</dd>
          <dt>Placement parent</dt><dd><code>${this._escape(placement.parentPlacementId || 'None retained')}</code></dd>
        </dl>
      </section>
      <section>
        <h3>Review status</h3>
        <dl>
          <dt>CladoVision mapping status</dt><dd>${this._escape(usage.mappingStatus || 'Not supplied')}</dd>
          <dt>Placement review status</dt><dd>${this._escape(placement.reviewStatus || 'Not supplied')}</dd>
          <dt>Source vs review</dt>
          <dd>CoL source acceptance and CladoVision review/mapping status are separate values.</dd>
        </dl>
      </section>
      <section>
        <h3>Synonyms and associated usages</h3>
        ${(synonymDetails?.length || synonyms?.length)
          ? `<div class="taxonomy-synonym-list">${
              (synonymDetails || synonyms || []).map(item =>
                this._confirmedSynonymHtml(item)
              ).join('')
            }</div>`
          : '<p>No confirmed synonyms associated with this placement.</p>'}
      </section>
      <section>
        <h3>Provenance</h3>
        <dl>
          <dt>Source occurrence</dt><dd><code>${this._escape(usage.sourceRecordOccurrenceId || placement.sourceRecordOccurrenceId || 'Unavailable')}</code></dd>
          <dt>Source snapshot</dt><dd>${this._escape(usage.sourceSnapshotId || 'Recorded by source occurrence')}</dd>
          <dt>Source table</dt><dd>NameUsage.tsv</dd>
        </dl>
      </section>
    `);
    this._wireTabs();
    this._wireImageCredits();
  }

  setTaxonomyImageCredits(imageCredits) {
    this.imageCredits = Array.isArray(imageCredits) ? imageCredits : [];
    if (!this.root.isConnected) return;
    for (const container of this.root.querySelectorAll('.detail-general-images, .detail-developer-images')) {
      container.innerHTML = this._imageCreditsHtml(
        this.imageCredits,
        container.classList.contains('detail-developer-images')
      );
    }
    this._wireImageCredits();
  }

  _imageCreditsHtml(records, developer = false) {
    if (!records?.length) return '';
    return `
      <section class="taxonomy-image-credits">
        <h3>${records.length === 1 && records[0].kind === 'direct'
          ? 'Taxon image'
          : 'Descendant representative images'}</h3>
        ${records.map((record, index) => `
          <figure class="taxonomy-image-credit">
            <button type="button" class="taxonomy-image-open"
              data-image-credit-index="${index}"
              aria-label="Open image credits for ${this._escape(record.scientificName || record.image?.title || 'image')}">
              ${record.silhouetteUrl
                ? `<img src="${this._escape(record.silhouetteUrl)}" alt="${this._escape(record.scientificName || 'PhyloPic artwork')}">`
                : ''}
            </button>
            <figcaption>
              ${record.kind === 'representative'
                ? `<strong>Representative artwork</strong><br><small>Target: ${this._escape(record.targetName || 'Unnamed target')}</small><br><small>Depicts: <em>${this._escape(record.scientificName || 'Unnamed depicted taxon')}</em></small>`
                : `<em>${this._escape(record.scientificName || 'Unnamed represented taxon')}</em>`}
              <br>
              ${this._escape(record.creatorName || record.image?.creator?.name || 'Creator not supplied')}
              · ${this._escape(record.licenseLabel || record.image?.licenseUrl || 'License not supplied')}
              · <button type="button" class="image-credit-link" data-image-credit-index="${index}">Image credits and usage rights</button>
              ${record.kind === 'representative'
                ? `<br><small>Representative descendant animal; illustrated descendant of this target; not an image of the higher-rank taxon.</small>${record.sourceUrl ? `<br><a href="${this._escape(record.sourceUrl)}" target="_blank" rel="noopener noreferrer">Original artwork source</a>` : ''}${record.creatorProfileUrl ? `<br><a href="${this._escape(record.creatorProfileUrl)}" target="_blank" rel="noopener noreferrer">Creator profile</a>` : ''}${record.licenseUrl ? `<br><a href="${this._escape(record.licenseUrl)}" target="_blank" rel="noopener noreferrer">License terms</a>` : ''}`
                : ''}
              ${developer && record.kind === 'representative' ? `
                <dl class="representative-artwork-diagnostics">
                  <dt>Target placement ID</dt><dd><code>${this._escape(record.targetPlacementId || 'Unavailable')}</code></dd>
                  <dt>Depicted placement ID</dt><dd><code>${this._escape(record.depictedPlacementId || 'Unavailable')}</code></dd>
                  <dt>Source artwork ID</dt><dd><code>${this._escape(record.image?.imageId || 'Unavailable')}</code></dd>
                  <dt>Association validity</dt><dd>${this._escape(record.image?.validation?.status || 'Verified direct for depicted taxon')}</dd>
                  <dt>Rights status</dt><dd>${this._escape(record.image?.rightsAssessment?.status || record.licenseLabel || 'Unavailable')}</dd>
                </dl>
              ` : ''}
            </figcaption>
          </figure>
        `).join('')}
      </section>
    `;
  }

  _wireImageCredits() {
    this.root.querySelectorAll('[data-image-credit-index]').forEach(element => {
      element.addEventListener('click', () => {
        const record = this.imageCredits[
          Number(element.dataset.imageCreditIndex)
        ];
        if (!record?.image) return;
        this.imageRightsModal.open({
          ...record.image,
          silhouetteUrl: record.silhouetteUrl || record.image.silhouetteUrl,
        });
      });
    });
  }

  _confirmedSynonymHtml(detail) {
    const usage = detail.usage || detail;
    const placement = detail.placement || {};
    const provenance = detail.provenance || null;
    const target = detail.acceptedTarget || {};
    const targetUsage = target.usage || null;
    const targetPlacement = target.placement || null;
    const fields = [
      ['Name-usage ID', usage.id],
      ['Placement ID', placement.id],
      ['Source record ID', usage.sourceRecordId || placement.sourceRecordId],
      ['Accepted target name', targetUsage?.scientificName],
      ['Accepted target name-usage ID', usage.acceptedNameUsageId],
      ['Accepted target source record ID', usage.acceptedSourceRecordId],
      ['Accepted target placement ID', targetPlacement?.id],
      ['CoL mapping status', usage.mappingStatus],
      ['Original source name status', usage.sourceNameStatus],
      ['Basionym source ID', usage.basionymSourceRecordId],
      ['Provider', usage.provider],
      ['Provider release', usage.providerRelease],
      ['Accepted-target resolution', usage.sourceFields?.acceptedTargetResolution],
      ['Transformations', usage.transformations?.length
        ? usage.transformations.map(item =>
            `${item.method || 'transformation'}${item.sourceField ? ` (${item.sourceField})` : ''}`
          ).join('; ')
        : null],
      ['Source occurrence ID', usage.sourceRecordOccurrenceId],
      ['Source snapshot ID', provenance?.sourceSnapshotId],
      ['Source file', provenance?.sourceFile],
      ['Source table', provenance?.sourceTable],
      ['Source record ordinal', provenance?.recordOrdinal],
      ['Source row byte offset', provenance?.coordinate?.byteOffset],
      ['Source row byte length', provenance?.coordinate?.byteLength],
      ['Source record SHA-256', provenance?.sourceRecordSha256],
      ['Provenance method', provenance?.provenanceMethod],
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');
    return `
      <details class="taxonomy-synonym">
        <summary>
          <strong><em>${this._escape(usage.scientificName || placement.displayName || 'Unnamed usage')}</em></strong>
          ${usage.authorship ? ` ${this._escape(usage.authorship)}` : ''}
          — <strong>Confirmed synonym</strong>
          — ${this._escape(usage.sourceStatus || 'synonym')}
        </summary>
        <dl>${fields.map(([label, value]) => `
          <dt>${this._escape(label)}</dt>
          <dd>${String(label).includes('ID') || label.includes('SHA-256')
            ? `<code>${this._escape(String(value))}</code>`
            : this._escape(String(value))}</dd>
        `).join('')}</dl>
      </details>
    `;
  }

  updateTaxonomyClassificationPath(path, error = null) {
    const selectedPlacementId = this.detail?.selectedPlacementId;
    if (!selectedPlacementId ||
        !path?.selectedPlacementId ||
        selectedPlacementId !== path.selectedPlacementId) {
      return;
    }
    const container = this.root.querySelector('#taxonomy-classification-path');
    if (!container) return;
    container.innerHTML = this._classificationPathContent(
      error ? null : path,
      selectedPlacementId,
      error
    );
  }

  _classificationPathHtml(path, selectedPlacementId) {
    return `
      <section id="taxonomy-classification-path">
        ${this._classificationPathContent(path, selectedPlacementId)}
      </section>
    `;
  }

  _classificationPathContent(path, selectedPlacementId, error = null) {
    if (error) {
      return `
        <h3>Classification path</h3>
        <p>Classification path unavailable: ${this._escape(error.message || error)}</p>
      `;
    }
    if (!path) {
      return '<h3>Classification path</h3><p>Loading source-backed path…</p>';
    }
    const root = path.componentRoot;
    const boundary = root?.parentResolution === 'outside_package'
      ? `This path stops at retained component ${this._escape(root.scientificName || root.placementId)}. CoL source parent ${this._escape(root.sourceParentRecordId || 'Unavailable')} is not in the retained package, so this is not complete source ancestry.`
      : root?.parentResolution === 'unresolved' ||
          root?.parentResolution === 'ambiguous'
        ? `The retained component boundary has ${this._escape(root.parentResolution)} parent resolution; no ancestors beyond it are claimed.`
        : 'The displayed path ends at the retained component root.';
    return `
      <h3>Classification path</h3>
      <p>${boundary}</p>
      <ol class="taxonomy-classification-path">
        ${path.entries.map(entry => `
          <li${entry.placementId === selectedPlacementId
            ? ' aria-current="location"'
            : ''}>
            <strong>${this._escape(entry.scientificName || 'Unnamed placement')}</strong>
            ${entry.authorship ? ` ${this._escape(entry.authorship)}` : ''}
            — ${this._escape(entry.rank || 'unranked')}
            ${entry.placementId === selectedPlacementId
              ? ' <em>(selected)</em>'
              : ''}
            <br><code>${this._escape(entry.placementId)}</code>
          </li>
        `).join('')}
      </ol>
      <dl>
        <dt>Component identity</dt>
        <dd><code>${this._escape(root?.placementId || 'Unavailable')}</code></dd>
        <dt>Component root</dt>
        <dd>${this._escape(root?.scientificName || 'Unavailable')} — ${this._escape(root?.rank || 'unranked')}</dd>
        <dt>Source parent resolution</dt>
        <dd>${this._escape(root?.parentResolution || 'Unavailable')}</dd>
      </dl>
    `;
  }

  showTaxonomyUsage(detail, reason = null, wikipediaRecord = null) {
    const { placement, usage, provenance } = detail || {};
    if (!placement || !usage) {
      this.root.classList.add('detail-visible');
      this.detail = null;
      this.root.innerHTML = this._tabsHtml('Source name usage',
        '<p>The selected name-usage detail is unavailable.</p>',
        '<p>The selected name-usage detail is unavailable.</p>');
      this._wireTabs();
      return;
    }
    this.detail = null;
    this.classification = null;
    this.root.classList.add('detail-visible');
    const title = usage.sourceStatus === 'ambiguous synonym'
          ? 'Ambiguous source usage'
          : usage.status === 'unresolved'
            ? 'Unresolved source usage'
            : usage.status === 'provisional'
              ? 'Provisional source usage'
              : 'Source name usage';
    const general = `
      ${this._taxonomyGeneralHtml(placement, usage, wikipediaRecord)}
      <section><h3>Classification destination</h3>
        <p>${this._escape(reason || 'No accepted destination is currently available.')}</p>
        <p>No relationship or accepted placement has been invented for this usage.</p>
      </section>
    `;
    this.root.innerHTML = this._tabsHtml(title, general, `
      <section>
        <h3>Search result</h3>
        <dl>
          <dt>Scientific name</dt><dd><em>${this._escape(usage.scientificName || placement.displayName)}</em></dd>
          <dt>Authorship</dt><dd>${this._escape(usage.authorship || 'Not provided')}</dd>
          <dt>Rank</dt><dd>${this._escape(usage.rank || placement.rank || 'Unranked')}</dd>
          <dt>CoL source status</dt><dd>${this._escape(usage.sourceStatus || usage.status)}</dd>
          <dt>CladoVision mapping status</dt><dd>${this._escape(usage.mappingStatus || 'Not supplied')}</dd>
          <dt>Source ID</dt><dd>${this._escape(usage.sourceRecordId || placement.sourceRecordId || 'Unavailable')}</dd>
          <dt>Name usage ID</dt><dd><code>${this._escape(usage.id)}</code></dd>
        </dl>
      </section>
      ${this._wikipediaHtml(wikipediaRecord)}
      <section>
        <h3>Classification destination</h3>
        <p>${this._escape(reason || 'No accepted destination is currently available.')}</p>
        <p>No relationship or accepted placement has been invented for this usage.</p>
      </section>
      <section>
        <h3>Provenance</h3>
        <dl>
          <dt>Source occurrence</dt><dd><code>${this._escape(usage.sourceRecordOccurrenceId || placement.sourceRecordOccurrenceId)}</code></dd>
          <dt>Provider release</dt><dd>${this._escape(usage.providerRelease || 'Unavailable')}</dd>
          <dt>Source snapshot</dt><dd>${this._escape(provenance?.sourceSnapshotId || 'Recorded by source occurrence')}</dd>
        </dl>
      </section>
    `);
    this._wireTabs();
  }

  _collapsedLineageHtml(lineage = []) {
    if (!lineage.length) return '';
    return `
      <section>
        <h3>Collapsed taxonomic lineage</h3>
        <ol>
          ${lineage.map(entry => `
            <li>
              ${this._escape(entry.name || 'Unnamed taxon')} —
              ${this._escape(entry.rank || 'unranked')} —
              <code>${this._escape(entry.conceptId || 'Unavailable concept')}</code>
            </li>
          `).join('')}
        </ol>
        <small>These concepts remain in the package lineage metadata; they are suppressed only from the compact visual projection.</small>
      </section>
    `;
  }

  _taxonomySearchContextHtml(searchContext) {
    if (!searchContext) return '';
    const searched = searchContext.result || searchContext;
    if (searched.navigationKind !== 'confirmed_synonym') return '';
    return `
      <section>
        <h3>Synonym search</h3>
        <dl>
          <dt>Searched usage</dt>
          <dd><em>${this._escape(searched.name)}</em>${searched.authorship ? ` ${this._escape(searched.authorship)}` : ''}</dd>
          <dt>Searched source status</dt><dd>${this._escape(searched.sourceStatus || 'synonym')}</dd>
          <dt>Accepted destination</dt><dd><em>${this._escape(searched.acceptedTargetName || 'Unavailable')}</em></dd>
        </dl>
        <p>The searched synonym is not displayed as an independent accepted branch.</p>
      </section>
    `;
  }

  showInternalNode(detail) {
    this.detail = null;
    this.classification = null;
    this.root.classList.add('detail-visible');
    this.root.innerHTML = this._tabsHtml('Internal-node details', `
      ${this._internalGeneralSummaryHtml(detail.summary)}
      ${this._internalGeneralTreatmentHtml(detail.taxonomicTreatment)}
      <p>Taxonomic associations are evidence about this phylogenetic node, not proof of an accepted placement.</p>
    `, `
      ${this._internalSummaryHtml(detail)}
      <section>
        <h3>Identity</h3>
        <dl class="phylogeny-details">
          <dt>Phylogeny node ID</dt>
          <dd>${this._escape(detail.fullTreePersistentNodeId || 'Unavailable')}</dd>
          <dt>Working 314 node ID</dt>
          <dd>${this._escape(detail.workingNodeId || 'Unavailable')}</dd>
          <dt>Source path</dt>
          <dd>${this._escape(detail.sourcePath || 'Unavailable')}</dd>
        </dl>
      </section>
      <section>
        <h3>Structure</h3>
        <dl class="phylogeny-details">
          <dt>Sampled descendants</dt>
          <dd>${this._escape(detail.descendantTerminalCount ?? 'Unavailable')}</dd>
          <dt>Immediate children</dt>
          <dd>${this._escape(detail.immediateChildren ?? 'Unavailable')}</dd>
          <dt>Polytomy</dt>
          <dd>${detail.isPolytomy ? 'Yes' : 'No / not a polytomy'}</dd>
        </dl>
      </section>
      <section>
        <h3>Normalized temporal information</h3>
        <h4>Source branch measurements</h4>
        <dl class="phylogeny-details">
          <dt>Root-to-node raw depth</dt>
          <dd>${this._escape(formatRawMetric(detail.rootToNodeRaw))}</dd>
          <dt>Node-to-tip raw minimum</dt>
          <dd>${this._escape(formatRawMetric(detail.nodeToTipRawMin))}</dd>
          <dt>Node-to-tip raw maximum</dt>
          <dd>${this._escape(formatRawMetric(detail.nodeToTipRawMax))}</dd>
          <dt>Raw branch-length scale</dt>
          <dd>Units unverified</dd>
        </dl>
        <h4>Derived temporal position</h4>
        <dl class="phylogeny-details">
          <dt>Conditional age position</dt>
          <dd>${this._escape(formatRawMetric(detail.conditionalAgePositionRaw))}</dd>
        </dl>
        <small>Conditional on branch lengths representing elapsed time and contemporaneous tips at zero. It is not an independently established geological age and is not an adjusted-age value.</small>
        ${this._internalEstimateHtml(detail)}
      </section>
      ${this._internalReconciliationHtml(detail)}
      ${this._taxonomicTreatmentHtml(detail.taxonomicTreatment)}
      ${this._internalTaxonomyHtml(detail)}
    `);
    this._wireTabs();
  }

  showIdealizedTerminal(taxon, classification, graphNode, taxonomyContext = {}) {
    this.detail = null;
    this.classification = classification || null;
    this.root.classList.add('detail-visible');
    const paths = classification?.sources?.col_base?.path || [];
    const path = paths.map(item => `${item.rank}: ${item.name}`).join(' > ');
    const treatment =
      taxonomyContext.nodeTaxonomicTreatmentData?.nodes?.[graphNode.id] || null;
    const conceptId = treatment?.concept_id || taxon.id;
    const concept = (taxonomyContext.taxonomicConceptData?.concepts || [])
      .find(item => item.concept_id === conceptId) || null;
    const conceptPath = [];
    let current = concept;
    const conceptById = new Map(
      (taxonomyContext.taxonomicConceptData?.concepts || [])
        .map(item => [item.concept_id, item])
    );
    while (current) {
      conceptPath.unshift(`${current.rank}: ${current.name}`);
      current = current.parent_concept_id
        ? conceptById.get(current.parent_concept_id)
        : null;
    }
    const mapping = (taxonomyContext.taxonomyMappingData?.mappings || [])
      .find(item => item.target_node_id === graphNode.id);
    const alternatives = [];
    for (const [provider, providerData] of Object.entries(
      taxonomyContext.alternativeClassificationData?.providers || {}
    )) {
      const terminalEntry = providerData.terminal_paths?.[graphNode.id];
      const providerPath = terminalEntry?.sources?.[provider]?.path
        || terminalEntry?.path
        || null;
      const disagreement = (providerData.disagreements || [])
        .find(item => item.taxon_id === graphNode.id);
      if (providerPath || disagreement) {
        alternatives.push({ provider, release: providerData.release, providerPath, disagreement });
      }
    }
    this.root.innerHTML = this._tabsHtml(taxon.commonName || taxon.scientificName || 'Terminal taxon', `
      <section><h3>Terminal taxon</h3>
        ${taxon.commonName ? `<div class="detail-common-name">${this._escape(taxon.commonName)}</div>` : ''}
        ${taxon.scientificName ? `<div><em>${this._escape(taxon.scientificName)}</em></div>` : ''}
        ${concept?.rank || taxon.rank ? `<p>Rank: ${this._escape(concept?.rank || taxon.rank)}</p>` : ''}
        <p>This identity and classification are invented for CladoVision testing and must not be treated as a real scientific record.</p>
      </section>
    `, `
      <section class="detail-section">
        <h3>Terminal taxon</h3>
        <dl>
          <dt>Scientific name</dt><dd><em>${taxon.scientificName}</em></dd>
          <dt>Stable taxon ID</dt><dd><code>${taxon.id}</code></dd>
          <dt>Phylogeny node ID</dt><dd><code>${graphNode.id}</code></dd>
          <dt>Temporal position</dt><dd>0 Ma (idealized baseline; terminal present-time reference)</dd>
        </dl>
      </section>
      <section class="detail-section">
        <h3>Taxonomic path</h3>
        <dl>
          <dt>Reference taxonomic name</dt>
          <dd>${this._escape(concept?.name || taxon.scientificName)}</dd>
          <dt>Rank</dt>
          <dd>${this._escape(concept?.rank || taxon.rank)}</dd>
          <dt>Parent concept</dt>
          <dd>${this._escape(concept?.parent_concept_id
            ? conceptById.get(concept.parent_concept_id)?.name || 'Unavailable'
            : 'Root of reference hierarchy')}</dd>
          <dt>Complete reference path</dt>
          <dd>${this._escape(conceptPath.join(' > ') || path || 'No classification path available')}</dd>
          <dt>Node relationship</dt>
          <dd>${this._escape(mapping?.relationship_type || 'terminal_representation')}</dd>
          <dt>Mapping status</dt>
          <dd>${this._escape(mapping?.review_status || 'accepted')}</dd>
        </dl>
      </section>
      <section class="detail-section">
        <h3>Fictional fixture notice</h3>
        <p>This identity and classification are invented for CladoVision testing and must not be treated as a real scientific record.</p>
      </section>
      ${this._alternativeClassificationsHtml(alternatives)}
    `);
    this._wireTabs();
  }

  showCompressedSegment(segment) {
    this.detail = null;
    this.classification = null;
    this.root.classList.add('detail-visible');
    const taxonomyPath = segment.taxonomicSequence?.length
      ? segment.taxonomicSequence.map(item =>
          `${item.rank || 'unranked'}: ${item.name} (${item.status})`
        ).join(' -> ')
      : 'Unavailable';
    const nodeIds = segment.originalNodeIds || [];
    const sourcePaths = segment.sourcePaths || [];
    const evidence = segment.originalEvidence || [];
    const orderedTemporal = (segment.orderedAges || []).map((item, index) => {
      const id = nodeIds[index] || 'Unavailable';
      if (!item) return `<li>${this._escape(id)} — Temporal information unavailable</li>`;
      const original = item.originalValue !== null && item.originalValue !== undefined
        ? `; original value: ${this._escape(item.originalValue)}`
        : '';
      const uncertainty = item.uncertaintyLower !== null && item.uncertaintyLower !== undefined
        ? `; uncertainty: ${this._escape(item.uncertaintyLower)}–${this._escape(item.uncertaintyUpper)}`
        : '';
      return `<li>${this._escape(id)} — ${this._escape(item.text)}${original}${uncertainty}<br><small>${this._escape(item.qualification || 'Source-backed or conditional temporal qualification unavailable')}</small></li>`;
    }).join('');
    const summary = `
      <section>
        <h3>Summary</h3>
        <dl class="phylogeny-details">
          <dt>Starting taxonomic identity</dt>
          <dd>${this._escape(segment.taxonomicSequence?.[0]?.name || 'Unavailable')}</dd>
          <dt>Destination taxonomic identity</dt>
          <dd>${this._escape(segment.taxonomicSequence?.at(-1)?.name || 'Unavailable')}</dd>
          <dt>Complete ordered taxonomic path</dt>
          <dd>${this._escape(taxonomyPath)}</dd>
          <dt>Start age</dt>
          <dd>${this._escape(segment.startAge || 'Unavailable')}</dd>
          <dt>Destination age</dt>
          <dd>${this._escape(segment.destinationAge || 'Unavailable')}</dd>
          <dt>Taxonomic transition</dt>
          <dd>${this._escape(segment.transition || 'No certain transition — original taxonomy retained below')}</dd>
        </dl>
        <small>This is a display-only connection. It does not imply direct evolutionary transformation or create a biological branch.</small>
      </section>
    `;
    this.root.innerHTML = this._tabsHtml('Compressed-path details', summary, `
      ${summary}
      <section>
        <h3>Original node path</h3>
        <ol>${nodeIds.map((id, index) =>
          `<li>${this._escape(id)}${sourcePaths[index] ? `<br><small>Source path: ${this._escape(sourcePaths[index])}</small>` : ''}</li>`
        ).join('')}</ol>
      </section>
      <section>
        <h3>Original temporal path</h3>
        <ol>${orderedTemporal}</ol>
      </section>
      <section>
        <h3>Original edges and evidence</h3>
        ${segment.originalEdges?.length
          ? `<ol>${segment.originalEdges.map(edge =>
              `<li>${this._escape(edge.sourceId)} -> ${this._escape(edge.targetId)}
                ${edge.sourceNode?.branch_length !== undefined
                  ? `<br><small>Source branch measurement: ${this._escape(edge.sourceNode.branch_length)}</small>`
                  : ''}
              </li>`
            ).join('')}</ol>`
          : '<div>No original edge records available.</div>'}
        ${evidence.length
          ? evidence.map(item => `
              <div class="classification-provider">
                <strong>${this._escape(item.nodeId)}</strong>
                <div><small>Taxonomy evidence: ${this._escape(item.taxonomyEvidenceRefs?.join(', ') || 'None')}</small></div>
                <div><small>Temporal evidence: ${this._escape(item.estimateEvidenceRefs?.join(', ') || 'None')}</small></div>
              </div>
            `).join('')
          : '<div>No evidence references available.</div>'}
      </section>
    `);
    this._wireTabs();
  }

  _internalSummaryHtml(detail) {
    const summary = detail.summary;
    if (!summary) return '';
    const path = summary.taxonomicPath?.length
      ? summary.taxonomicPath.join(' -> ')
      : 'Unavailable';
    const fullSequence = summary.fullTaxonomicSequence?.length
      ? summary.fullTaxonomicSequence.map(item =>
          `${item.rank || 'unranked'}: ${item.name} (${item.status})`
        ).join(' -> ')
      : null;
    return `
      <section>
        <h3>Summary</h3>
        <dl class="phylogeny-details">
          <dt>Taxonomic path</dt>
          <dd>${this._escape(path)}</dd>
          ${fullSequence ? `<dt>Full taxonomic sequence</dt><dd>${this._escape(fullSequence)}</dd>` : ''}
          <dt>Default age</dt>
          <dd>${this._escape(summary.defaultAge || 'Unavailable')}</dd>
          <dt>Taxonomic status</dt>
          <dd>${this._escape(summary.taxonomicStatus || 'No usable taxonomy')}</dd>
          <dt>Important qualification</dt>
          <dd>${this._escape(summary.qualification || 'None recorded')}</dd>
        </dl>
      </section>
    `;
  }

  _taxonomyStatusLabel(candidate) {
    if (candidate.reviewStatus === 'accepted') return 'Accepted only with traceable decision';
    if (candidate.reviewStatus === 'provisional') return 'Provisional candidate';
    if (candidate.reviewStatus === 'rejected') return 'Rejected — no ordinary label';
    if (candidate.reviewStatus === 'unresolved') return 'Unresolved candidate';
    return 'Candidate';
  }

  _taxonomicTreatmentHtml(treatment) {
    if (!treatment) return '';
    const conceptPath = treatment.conceptPath?.length
      ? treatment.conceptPath.map(item => `${item.rank}: ${item.name}`).join(' > ')
      : null;
    const status = treatment.reviewStatus || 'unresolved';
    if (treatment.treatment === 'unnamed_phylogenetic_ancestor') {
      return `
        <section>
          <h3>Taxonomic context</h3>
          <dl class="phylogeny-details">
            <dt>Phylogeny node</dt>
            <dd>${this._escape(treatment.nodeId || 'Selected internal node')}</dd>
            <dt>Formal taxonomic concept</dt>
            <dd>None asserted</dd>
            <dt>Status</dt>
            <dd>Unnamed phylogenetic ancestor</dd>
          </dl>
          <small>This node has no invented taxonomic name or formal hierarchy path.</small>
        </section>
        ${this._alternativeClassificationsHtml(treatment.alternatives)}
      `;
    }
    return `
      <section>
        <h3>Taxonomic context</h3>
        <dl class="phylogeny-details">
          <dt>Phylogeny node</dt>
          <dd>${this._escape(treatment.nodeId || 'Selected internal node')}</dd>
          <dt>Taxonomic concept</dt>
          <dd>${this._escape(treatment.concept?.name || 'Unavailable')}</dd>
          <dt>Rank</dt>
          <dd>${this._escape(treatment.concept?.rank || 'Unavailable')}</dd>
          <dt>Complete reference path</dt>
          <dd>${this._escape(conceptPath || 'No formal path available')}</dd>
          <dt>Relationship type</dt>
          <dd>${this._escape(treatment.relationshipType || 'Unavailable')}</dd>
          <dt>Mapping status</dt>
          <dd>${this._escape(status)}</dd>
          <dt>Scope / qualification</dt>
          <dd>${this._escape(treatment.scope || 'None recorded')}</dd>
        </dl>
        ${treatment.mappings?.length
          ? treatment.mappings.map(mapping => `
              <div class="classification-provider">
                <strong>${this._escape(mapping.mapping_id || 'Taxonomic mapping')}</strong>
                <div><small>${this._escape(mapping.relationship_type)} · ${this._escape(mapping.review_status)} · ${this._escape(mapping.concept?.rank || 'unranked')} · ${this._escape(mapping.concept?.name || 'Unavailable')}</small></div>
                ${mapping.scope ? `<div><small>${this._escape(mapping.scope)}</small></div>` : ''}
              </div>
            `).join('')
          : ''}
      </section>
      ${this._alternativeClassificationsHtml(treatment.alternatives)}
    `;
  }

  _alternativeClassificationsHtml(alternatives = []) {
    if (!alternatives.length) return '';
    return `
      <section>
        <h3>Alternative provider classifications</h3>
        ${alternatives.map(item => `
          <div class="classification-provider">
            <strong>${this._escape(item.provider)}</strong>
            <div><small>Release: ${this._escape(item.release)}</small></div>
            ${item.disagreement
              ? `<div><small>${this._escape(item.disagreement.kind)}: reference ${this._escape(item.disagreement.reference?.rank || 'rank unspecified')} ${this._escape(item.disagreement.reference?.name || '')}; alternative ${this._escape(item.disagreement.alternative?.rank || 'rank unspecified')} ${this._escape(item.disagreement.alternative?.name || '')}</small></div>
                 <div><small>${this._escape(item.disagreement.qualification || 'No qualification recorded')}</small></div>`
              : ''}
            ${item.providerPath
              ? `<div><small>Provider path: ${this._escape(item.providerPath.map(entry => `${entry.rank}: ${entry.name}`).join(' > '))}</small></div>`
              : ''}
          </div>
        `).join('')}
        <small>Alternative assertions remain separate and do not replace the reference taxonomy or phylogeny mapping.</small>
      </section>
    `;
  }

  _internalReconciliationHtml(detail) {
    const reconciliation = detail.reconciliation;
    if (!reconciliation) {
      return '<section><h3>Working 314 reconciliation</h3><div>No reconciled Working 314 relationship is available.</div></section>';
    }
    const exactHtml = reconciliation.exactMatches.length
      ? reconciliation.exactMatches.map(match =>
          `<li>${this._escape(match.fullTreePersistentNodeId)} — ${this._escape(match.matchingDescendantCount)} matching descendants</li>`
        ).join('')
      : '<li>No exact descendant-set match recorded</li>';
    return `
      <section>
        <h3>Working 314 reconciliation</h3>
        <dl class="phylogeny-details">
          <dt>Direct source-path relationship</dt>
          <dd>${this._escape(reconciliation.directSourcePath.fullTreePersistentNodeId || 'Unavailable')}<br><small>${this._escape(reconciliation.directSourcePath.sourcePath || '')}</small></dd>
          <dt>Sampled-MRCA relationship</dt>
          <dd>${this._escape(reconciliation.relationshipLabel)}<br><small>${this._escape(reconciliation.fullTreeMrcaPersistentNodeId || 'Unavailable')}</small></dd>
          <dt>Working descendants</dt>
          <dd>${this._escape(reconciliation.workingSampledDescendantCount)}</dd>
          <dt>Full-tree descendants</dt>
          <dd>${this._escape(reconciliation.fullTreeMrcaDescendantCount)}</dd>
          <dt>Additional descendants</dt>
          <dd>${this._escape(reconciliation.additionalFullTreeDescendantCount)}</dd>
        </dl>
        <small>${this._escape(reconciliation.limitation)}</small>
        <div><strong>Exact descendant-set matches</strong><ul>${exactHtml}</ul></div>
        ${reconciliation.relationshipClass === 'full_tree_mrca_with_extra_descendants'
          ? '<small>This full-tree MRCA includes additional descendants outside the Working 314 sampled group. It is broader than the candidate taxonomic group.</small>'
          : reconciliation.relationshipClass === 'exact_descendant_set_match'
            ? '<small>This is an exact match only over the selected Working 314 descendants, not proof of complete biological membership or crown identity.</small>'
            : ''}
      </section>
    `;
  }

  _internalTaxonomyHtml(detail) {
    if (!detail.taxonomyCandidates?.length) {
      return '<section><h3>Candidate taxonomy evidence</h3><div>No reconciled candidate taxonomy evidence.</div></section>';
    }
    return `
      <section>
        <h3>Candidate taxonomy evidence</h3>
        ${detail.taxonomyCandidates.map(candidate => `
          <div class="classification-provider">
            <strong>${this._escape(candidate.name)}</strong>
            <div><small>${this._taxonomyStatusLabel(candidate)} · ${this._escape(candidate.rank || 'unranked')} · ${this._escape(candidate.provider)} · ${this._escape(candidate.release)}</small></div>
            <div><small>Evidence ID: ${this._escape(candidate.evidenceId)}</small></div>
            ${candidate.traceableDecisionId
              ? `<div><small>Traceable review decision: ${this._escape(candidate.traceableDecisionId)}</small></div>`
              : ''}
          </div>
        `).join('')}
        <small>Candidate associations do not rename this node or establish accepted taxonomy or crown/stem identity.</small>
      </section>
    `;
  }

  _internalEstimateHtml(detail) {
    if (!detail.estimates?.length) {
      return '<h4>Source-backed age estimates</h4><div>No source-backed age estimate is available for this reconciliation.</div>';
    }
    const summary = detail.estimates.slice(0, 3).map(estimate => `
      <li>
        <strong>${this._escape(estimate.centralEstimate)} ${this._escape(estimate.unit || 'unit unspecified')}</strong>
        — ${this._escape(estimate.estimateType === 'adjusted_age'
          ? 'adjusted_age'
          : estimate.estimateType === 'precomputed_age'
            ? 'precomputed_age'
            : estimate.estimateType === 'summary_time'
              ? 'summary_time'
              : estimate.statisticDetail || estimate.sourceId)}
        ${estimate.uncertaintyLower !== null && estimate.uncertaintyUpper !== null
          ? `<br><small>Uncertainty: ${this._escape(estimate.uncertaintyLower)}–${this._escape(estimate.uncertaintyUpper)} (${this._escape(estimate.uncertaintyType || 'original interpretation unspecified')})</small>`
          : ''}
        ${estimate.originalUnits
          ? `<br><small>Original units: ${this._escape(estimate.originalUnits)}</small>`
          : ''}
        ${estimate.sourceTitle
          ? `<br><small>Source title: ${this._escape(estimate.sourceTitle)}</small>`
          : ''}
        ${estimate.sourceAuthors?.length
          ? `<br><small>Authors: ${this._escape(estimate.sourceAuthors.join(', '))}</small>`
          : ''}
        ${estimate.sourceYear
          ? `<br><small>Source year: ${this._escape(estimate.sourceYear)}</small>`
          : ''}
        ${estimate.studyCount !== null && estimate.studyCount !== undefined
          ? `<br><small>Study count: ${this._escape(estimate.studyCount)}</small>`
          : ''}
        ${estimate.apiVersion
          ? `<br><small>API version: ${this._escape(estimate.apiVersion)}</small>`
          : ''}
        <br><small>Candidate · ${this._escape(estimate.source || 'Source not supplied')}</small>
        ${estimate.sourceReference
          ? `<br><small>Reference: ${this._escape(estimate.sourceReference)}</small>`
          : ''}
      </li>
    `).join('');
    const rest = detail.estimates.length > 3
      ? `<details><summary>${detail.estimates.length - 3} additional evidence records</summary><ul>${detail.estimates.slice(3).map(estimate => `<li>${this._escape(estimate.sourceId)} — ${this._escape(estimate.centralEstimate)} ${this._escape(estimate.unit || '')}<br><small>${this._escape(estimate.statisticDetail || '')}</small></li>`).join('')}</ul></details>`
      : '';
    return `
        <h4>Source-backed age estimates</h4>
        ${detail.estimates.length
          ? `<ul>${summary}</ul>`
          : '<div>No source-backed age estimate is available for this reconciliation.</div>'}
        ${rest}
        <small>These records remain candidate evidence and are distinct from raw branch-derived temporal position. No estimate is confirmed as the node's geological age.</small>
    `;
  }

  async show(detail, classification, mapping, localInventory, graph = null, nodeId = null, wikipediaRecord = null) {
    this.detail = detail;
    this.classification = classification;
    const resolved = resolvePreferredImage(detail, this.preferenceStore, localInventory);
    this.images = resolved.images;
    this.imageIndex = Math.max(0, this.images.findIndex(image => image === resolved.image));
    this.graph = graph;
    this.nodeId = nodeId;
    this.root.classList.add('detail-visible');
    this.wikipediaRecord = wikipediaRecord;
    this._render(resolved.identity, mapping, localInventory);
    // Backfill the tree node: a transient graph-side fetch failure may have left
    // it without a silhouette even though this record resolves a preferred image.
    if (resolved.url) {
      this.onPreferredImageChange?.(detail, localInventory);
    }
  }

  _wikipediaHtml(record) {
    if (!record) return '';
    const status = record.matchStatus === 'matched'
      ? 'Confident exact-name match'
      : record.matchStatus === 'review_required'
        ? 'Ambiguous or redirect — review required'
        : record.matchStatus === 'no_article'
          ? 'No English Wikipedia article found'
          : 'Wikipedia retrieval unresolved';
    const title = record.articleTitle || record.candidateTitle;
    const article = record.canonicalUrl
      ? `<a href="${this._escape(record.canonicalUrl)}" target="_blank" rel="noopener noreferrer">${this._escape(title || 'Wikipedia article')}</a>`
      : this._escape(title || 'No article link');
    const extract = record.extract
      ? `<p>${this._escape(record.extract)}</p>`
      : '';
    const license = record.license || record.attribution;
    return `
      <section>
        <h3>Wikipedia context</h3>
        <dl>
          <dt>Match status</dt><dd>${this._escape(status)}</dd>
          <dt>Article</dt><dd>${article}</dd>
          <dt>Confidence</dt><dd>${this._escape(record.confidence || 'none')}</dd>
          <dt>Scientific-name evidence</dt>
          <dd>${this._escape(record.matchEvidence?.basis || 'Exact title lookup')}</dd>
        </dl>
        ${extract}
        ${license ? `<small>Source: English Wikipedia. License: ${this._escape(license.name || license.licenseName || 'CC BY-SA 4.0')}. ${license.url || license.licenseUrl ? `<a href="${this._escape(license.url || license.licenseUrl)}" target="_blank" rel="noopener noreferrer">License details</a>` : ''}</small>` : ''}
      </section>
    `;
  }

  _tabsHtml(title, general, developer) {
    const selected = this.activeTab;
    return `
      <div class="detail-header">
        <h2>${this._escape(title)}</h2>
        <button type="button" id="detail-close" aria-label="Clear selected node">Close</button>
      </div>
      <div class="detail-tabs" role="tablist" aria-label="Details">
        <button type="button" id="detail-tab-general" class="detail-tab" role="tab"
          aria-controls="detail-panel-general" aria-selected="${selected === 'general'}"
          tabindex="${selected === 'general' ? '0' : '-1'}">General</button>
        <button type="button" id="detail-tab-developer" class="detail-tab" role="tab"
          aria-controls="detail-panel-developer" aria-selected="${selected === 'developer'}"
          tabindex="${selected === 'developer' ? '0' : '-1'}">Developer</button>
      </div>
      <div id="detail-panel-general" role="tabpanel" aria-labelledby="detail-tab-general"${selected === 'general' ? '' : ' hidden'}>${general}</div>
      <div id="detail-panel-developer" role="tabpanel" aria-labelledby="detail-tab-developer"${selected === 'developer' ? '' : ' hidden'}>${developer}</div>
    `;
  }

  _wireTabs() {
    this.root.querySelector('#detail-close')?.addEventListener('click', () => this.clear());
    for (const tab of ['general', 'developer']) {
      const button = this.root.querySelector(`#detail-tab-${tab}`);
      button?.addEventListener('click', () => this._selectTab(tab));
      button?.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'general'
          : event.key === 'End' ? 'developer'
            : tab === 'general' ? 'developer' : 'general';
        this._selectTab(next);
        this.root.querySelector(`#detail-tab-${next}`)?.focus();
      });
    }
  }

  _selectTab(tab) {
    this.activeTab = tab;
    for (const name of ['general', 'developer']) {
      const button = this.root.querySelector(`#detail-tab-${name}`);
      const panel = this.root.querySelector(`#detail-panel-${name}`);
      button?.setAttribute('aria-selected', String(name === tab));
      if (button) button.tabIndex = name === tab ? 0 : -1;
      if (panel) panel.hidden = name !== tab;
    }
  }

  _taxonomyGeneralHtml(placement, usage, wikipediaRecord) {
    const name = usage.scientificName || placement.displayName;
    const rank = usage.rank || placement.rank;
    return `
      <section>
        <h3>Taxonomic concept</h3>
        ${usage.commonName ? `<div class="detail-common-name">${this._escape(usage.commonName)}</div>` : ''}
        ${name ? `<div><em>${this._escape(name)}</em></div>` : '<div>Scientific name not supplied.</div>'}
        ${rank ? `<p>Rank: ${this._escape(rank)}</p>` : ''}
        ${usage.sourceStatus ? `<p>Source name status: ${this._escape(usage.sourceStatus)}</p>` : ''}
        ${placement.reviewStatus ? `<p>Placement review status: ${this._escape(placement.reviewStatus)}</p>` : ''}
        ${placement.parentResolution === 'outside_package'
          ? '<p>This classification path stops at the retained package boundary; ancestry beyond it is unavailable.</p>'
          : ['unresolved', 'ambiguous'].includes(placement.parentResolution)
            ? '<p>The parent classification is unresolved; no further ancestry is claimed.</p>'
            : ''}
      </section>
      ${this._wikipediaGeneralHtml(wikipediaRecord)}
      ${this._googleImagesHtml(name, usage.commonName)}
    `;
  }

  _googleImagesHtml(scientificName, commonName) {
    const terms = [scientificName, commonName]
      .filter((value, index, values) =>
        typeof value === 'string' &&
        value.trim() &&
        values.findIndex(item => item === value) === index
      )
      .map(value => value.trim());
    if (!terms.length) return '';
    const query = encodeURIComponent(terms.join(' '));
    return `
      <section>
        <h3>External image search</h3>
        <p><a href="https://www.google.com/search?tbm=isch&amp;q=${query}"
          target="_blank" rel="noopener noreferrer">Search Google Images</a></p>
        <small>Search results are unverified and may include unsuitable or unlicensed images.</small>
      </section>
    `;
  }

  _wikipediaGeneralHtml(record) {
    if (!record) return '';
    const usableSummary =
      record.matchStatus === 'matched' &&
      record.matchEvidence?.disambiguation !== true &&
      typeof record.extract === 'string' &&
      record.extract.trim().length > 0;
    if (!usableSummary && !record.canonicalUrl) return '';
    if (record.matchStatus !== 'matched') return '';
    const title = record.articleTitle || record.candidateTitle || 'Wikipedia article';
    const license = record.license || record.attribution;
    return `
      <section>
        <h3>Wikipedia context</h3>
        ${record.matchStatus !== 'matched' ? '<p>Article match is not confirmed.</p>' : ''}
        ${record.extract ? `<p>${this._escape(record.extract)}</p>` : ''}
        ${record.canonicalUrl ? `<p><a href="${this._escape(record.canonicalUrl)}" target="_blank" rel="noopener noreferrer">${this._escape(title)}</a></p>` : ''}
        ${license ? `<small>Source: English Wikipedia. License: ${this._escape(license.name || license.licenseName || 'CC BY-SA 4.0')}. ${license.url || license.licenseUrl ? `<a href="${this._escape(license.url || license.licenseUrl)}" target="_blank" rel="noopener noreferrer">License details</a>` : ''}</small>` : ''}
      </section>
    `;
  }

  _internalGeneralTreatmentHtml(treatment) {
    if (!treatment) return '';
    if (treatment.treatment === 'unnamed_phylogenetic_ancestor') {
      return '<section><h3>Taxonomic context</h3><p>Unnamed phylogenetic ancestor; no formal taxonomic concept is asserted.</p></section>';
    }
    return `
      <section><h3>Taxonomic context</h3>
        ${treatment.concept?.name ? `<p>${this._escape(treatment.concept.name)}${treatment.concept.rank ? ` — ${this._escape(treatment.concept.rank)}` : ''}</p>` : '<p>No formal taxonomic concept available.</p>'}
        <p>Status: ${this._escape(treatment.reviewStatus || 'unresolved')}</p>
        ${treatment.scope ? `<p>${this._escape(treatment.scope)}</p>` : ''}
      </section>
    `;
  }

  _internalGeneralSummaryHtml(summary) {
    if (!summary) return '<section><h3>Summary</h3><p>No summary available.</p></section>';
    const candidates = summary.fullTaxonomicSequence?.length
      ? summary.fullTaxonomicSequence.map(item =>
          `${item.rank || 'unranked'}: ${item.name} (${item.status})`
        )
      : summary.taxonomicPath || [];
    return `
      <section><h3>Summary</h3>
        ${candidates.length ? `<p>Taxonomic evidence: ${this._escape(candidates.join('; '))}</p>` : ''}
        <p>Taxonomic status: ${this._escape(summary.taxonomicStatus || 'No usable taxonomy')}</p>
        ${summary.defaultAge ? `<p>Candidate adjusted age: ${this._escape(summary.defaultAge)}. This is not a confirmed geological age.</p>` : ''}
        ${summary.qualification ? `<p>${this._escape(summary.qualification)}</p>` : ''}
      </section>
    `;
  }

  _terminalGeneralClassificationsHtml(classification) {
    const prefixes = {
      NCBI: 'NCBI',
      MDD: 'MDD',
      AviList: 'AviList',
      'Reptile Database': 'Reptile_Database',
      ASW: 'ASW',
    };
    const assertions = Object.entries(classification?.providers || {}).flatMap(([provider, fields]) => {
      const prefix = prefixes[provider];
      if (!prefix || !fields) return [];
      const values = [
        ['Rank', fields[`${prefix}_rank`]],
        ['Class', fields[`${prefix}_lineage_class`]],
        ['Order', fields[`${prefix}_order`]],
        ['Family', fields[`${prefix}_family`]],
      ].filter(([, value]) => value);
      if (!values.length) return [];
      return [`<p><strong>${this._escape(provider)}</strong>: ${values.map(([label, value]) =>
        `${label}: ${this._escape(value)}`).join('; ')}</p>`];
    });
    if (!assertions.length) return '';
    return `<section><h3>Taxonomic context</h3>${assertions.join('')}
      <small>These separate source assertions are unreviewed and do not establish a phylogenetic placement.</small></section>`;
  }

  _escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  _render(identity, mapping, localInventory) {
    const detail = this.detail;
    const roster = detail.roster || {};
    const coverage = detail.coverage_and_review || {};
    const classification = this.classification || {};
    const image = this.images[this.imageIndex] || null;
    const saved = this.preferenceStore.get(identity);
    const previewUrl = imageUrl(image, localInventory);
    const preferred = resolvePreferredImage(detail, this.preferenceStore, localInventory, identity);
    const isPreferred = saved?.imageUuid === image?.image_uuid;
    const sourceMapping = (mapping?.mappings || []).find(
      item => item.candidate_id === detail.candidate_id
    );
    const sourceMappingHtml = sourceMapping
      ? `<div><strong>Source-to-phylogeny display binding:</strong> ${this._escape(sourceMapping.status)}`
        + `<br><small>${this._escape(sourceMapping.identity_note)}</small></div>`
      : '<div><strong>Source-to-phylogeny display binding:</strong> unavailable</div>';

    const general = `
      <section class="detail-general">
        <h3>General</h3>
        <div class="detail-common-name">${this._escape(roster.common_name_candidate || 'Common name not supplied')}</div>
        <div><em>${this._escape(roster.scientific_name_candidate || 'Scientific name not supplied')}</em></div>
        ${preferred.url
          ? `<img class="detail-image" src="${this._escape(preferred.url)}" alt="${this._escape(roster.scientific_name_candidate || 'Preferred PhyloPic image')}">`
          : '<div>Preferred image unavailable.</div>'}
        ${preferred.image ? `<small>Attribution: ${this._escape(preferred.image.attribution || 'Not supplied')} · License: ${this._escape(preferred.image.license_url || 'Not supplied')} · <button type="button" class="image-credit-link" id="preferred-image-rights">Image credits and usage rights</button></small>` : ''}
        <p><small>Identity is based on an unreviewed source-record match.${preferred.image ? ' The image association is also unreviewed.' : ''}</small></p>
      </section>
      ${this._terminalGeneralClassificationsHtml(classification)}
      ${this._wikipediaGeneralHtml(this.wikipediaRecord)}
      ${this._googleImagesHtml(
        roster.scientific_name_candidate,
        roster.common_name_candidate
      )}
    `;
    this.root.innerHTML = this._tabsHtml('Animal details', general, `
      <section>
        <h3>Identity</h3>
        <div><strong>Scientific name:</strong> <em>${this._escape(roster.scientific_name_candidate)}</em></div>
        <div><strong>Common name:</strong> ${this._escape(roster.common_name_candidate || 'Not supplied')}</div>
        <div><strong>Candidate ID:</strong> ${this._escape(detail.candidate_id)}</div>
        <div><strong>Taxon ID:</strong> ${this._escape(detail.working_display_taxon_id)}</div>
        <div><strong>Identity status:</strong> Unreviewed source-record match</div>
        <div><strong>Review scope:</strong> ${this._escape(coverage.taxonomic_v4_review_scope || 'not supplied')}</div>
      </section>
      <section>
        <h3>Phylogeny</h3>
        <dl class="phylogeny-details">
          <dt>Terminal</dt><dd>${this._escape(coverage.timetree_exact_terminal_label || 'Not supplied')}</dd>
          <dt>Path</dt><dd>${this._pathHtml()}</dd>
          <dt>Source path</dt><dd>${this._escape(coverage.source_terminal_path || 'Not supplied')}</dd>
        </dl>
        ${sourceMappingHtml}
      </section>
      <section>
        <h3>Classifications</h3>
        ${this._classificationHtml(classification)}
      </section>
      <section>
        <h3>PhyloPic images</h3>
        ${this._imageHtml(image, previewUrl, isPreferred)}
      </section>
      ${this._wikipediaHtml(this.wikipediaRecord)}
    `);
    this._wireTabs();
    this.root.querySelector('#image-prev')?.addEventListener('click', () => this._move(-1, identity, mapping, localInventory));
    this.root.querySelector('#image-next')?.addEventListener('click', () => this._move(1, identity, mapping, localInventory));
    this.root.querySelector('#image-select')?.addEventListener('click', () => {
      if (!image) return;
      this.preferenceStore.set(identity, {
        imageUuid: image.image_uuid,
        attribution: image.attribution,
        contributor: image.contributor,
        licenseUrl: image.license_url,
        sourceUrl: image.image_api_url,
        vectorUrl: image.vector_url,
      });
      this.onPreferredImageChange?.(detail, localInventory);
      this._render(identity, mapping, localInventory);
      this.root.querySelector('#image-select')?.focus();
    });
    this.root.querySelector('#preferred-image-rights')?.addEventListener(
      'click',
      () => this._openLegacyImageRights(preferred.image, preferred.url)
    );
    this.root.querySelector('#detail-image-rights')?.addEventListener(
      'click',
      () => this._openLegacyImageRights(image, previewUrl)
    );
    this.root.querySelector('#detail-image-rights-text')?.addEventListener(
      'click',
      () => this._openLegacyImageRights(image, previewUrl)
    );
    this.root.querySelectorAll('img.detail-image').forEach(element => {
      element.addEventListener('error', () => {
        element.replaceWith(element.ownerDocument.createTextNode('Image unavailable.'));
      });
    });
  }

  _pathHtml() {
    if (!this.graph || !this.nodeId || !this.graph.hasNode(this.nodeId)) return 'Not supplied';
    const path = this.graph.getPathToRoot(this.nodeId).reverse();
    return `<ol class="phylogeny-path">${path.map(id => `<li>${this._escape(id)}</li>`).join('')}</ol>`;
  }

  _classificationHtml(record) {
    if (!record) return '<div>No classification assertion record loaded.</div>';
    const parts = [];
    for (const [provider, fields] of Object.entries(record.providers || {})) {
      const available = Object.entries(fields).filter(([, value]) => value !== '' && value !== null);
      parts.push(`<div class="classification-provider"><strong>${this._escape(provider)}</strong><br>` +
        (available.length
          ? available.map(([key, value]) => `<div><span>${this._escape(key.replace(/^(NCBI_|MDD_|AviList_|Reptile_Database_|ASW_)/, '').replaceAll('_', ' '))}:</span> ${this._escape(value)}</div>`).join('')
          : '<small>No available assertion fields.</small>') +
        '</div>');
    }
    for (const release of ['col_base', 'col_extended']) {
      const assertions = record[release];
      if (!Array.isArray(assertions) || !assertions.length) continue;
      const root = assertions[0];
      const accepted = root.accepted_records || [];
      const hierarchy = accepted.flatMap(item => ['kingdom', 'phylum', 'subphylum', 'class', 'subclass',
        'order', 'suborder', 'superfamily', 'family', 'subfamily', 'genus', 'species']
        .filter(rank => item[rank])
        .map(rank => `${rank}: ${item[rank]}`));
      parts.push(`<div class="classification-provider"><strong>${release === 'col_base'
        ? 'Catalogue of Life Base'
        : 'Catalogue of Life Extended'}</strong><br>` +
        (hierarchy.length
          ? hierarchy.map(value => `<div>${this._escape(value)}</div>`).join('')
          : `<small>Record: ${this._escape(root.record?.ID || 'identifier unavailable')}</small>`) +
        '</div>');
    }
    return parts.join('');
  }

  _imageHtml(image, imageUrl, isPreferred) {
    if (!image) return '<div>No exact specific-node image assertion is available.</div>';
    return `
      ${isPreferred ? '<div class="preferred-badge">Currently preferred</div>' : ''}
      ${imageUrl
        ? `<button type="button" class="detail-image-button" id="detail-image-rights" aria-label="Open image credits and usage rights"><img class="detail-image" src="${this._escape(imageUrl)}" alt="${this._escape(image.specific_node_name || '')}"></button>`
        : '<div>Image preview unavailable; retain metadata below.</div>'}
      <div><strong>${this._escape(image.specific_node_name || 'Specific node title unavailable')}</strong></div>
      <div><strong>Image UUID:</strong> ${this._escape(image.image_uuid)}</div>
      <div><strong>Specific node UUID:</strong> ${this._escape(image.specific_node_uuid)}</div>
      <div><strong>Attribution:</strong> ${this._escape(image.attribution || 'Not supplied')}</div>
      <div><strong>Contributor:</strong> ${this._escape(image.contributor || 'Not supplied')}</div>
      <div><strong>License assertion:</strong> ${this._escape(image.license_url || 'Not supplied')}</div>
      <div><button type="button" class="image-credit-link" id="detail-image-rights-text">Image credits and usage rights</button></div>
      <div><strong>Source URL:</strong> ${image.image_api_url
        ? `<a href="${this._escape(image.image_api_url)}" target="_blank" rel="noopener noreferrer">Open source record</a>`
        : 'Not supplied'}</div>
      <div class="image-browser">
        ${this.images.length > 1 ? `
          <button type="button" id="image-prev">Previous</button>
          <span>${this.imageIndex + 1} / ${this.images.length}</span>
          <button type="button" id="image-next">Next</button>
        ` : ''}
        <button type="button" id="image-select">${isPreferred ? 'Preferred' : 'Use this preferred image'}</button>
      </div>
    `;
  }

  _openLegacyImageRights(image, silhouetteUrl) {
    if (!image) return;
    let specificScientificNames = [];
    try {
      specificScientificNames =
        JSON.parse(image.specific_scientific_names || '[]');
    } catch {
      specificScientificNames = [];
    }
    this.imageRightsModal.open({
      imageId: image.image_uuid,
      title: image.specific_node_name || image.title || null,
      phylopicUrl:
        image.image_api_url ||
        `https://www.phylopic.org/images/${image.image_uuid}`,
      sourceSvgUrl: image.vector_url || null,
      vectorSvgUrl: image.vector_url || null,
      imageApiUrl: image.image_api_url || null,
      creator: { name: image.attribution || null, profileUrl: null },
      uploader: {
        name: image.contributor || null,
        profileUrl: image.contributor_url || null,
      },
      attribution: image.attribution || null,
      sourceLicense: {
        title: image.license_url || null,
        url: image.license_url || null,
      },
      licenseUrl: image.license_url || null,
      specificNode: {
        title: image.specific_node_name || null,
        id: image.specific_node_uuid || null,
        scientificNames: image.specific_scientific_names
          ? specificScientificNames
          : [],
      },
      sourceMetadata: {
        build: null,
        imageCreated: null,
        imageModified: null,
      },
      rightsAssessment: {
        status: 'source_assertion_preserved',
        conditions: [],
        reason:
          'This legacy record preserves source assertions; full normalized rights metadata is not available.',
      },
      cladovisionModifications: [
        'No SVG content modification recorded; displayed with application-controlled sizing and opacity.',
      ],
      silhouetteUrl,
    });
  }

  _move(delta, identity, mapping, localInventory) {
    if (!this.images.length) return;
    this.imageIndex = (this.imageIndex + delta + this.images.length) % this.images.length;
    this._render(identity, mapping, localInventory);
    this.root.querySelector(delta < 0 ? '#image-prev' : '#image-next')?.focus();
  }
}

import { getViewProductSupport } from '../data/treeViewSupport.js';

export function buildOfficialViewChoices({
  taxonomyViews = [],
  phylogenyViews = [],
} = {}) {
  const official = views => views.filter(view =>
    view?.availability?.presentable === true &&
    getViewProductSupport(view).officiallySupported
  );
  return {
    taxonomy: official(taxonomyViews),
    phylogeny: official(phylogenyViews),
  };
}

export class ViewSelectorController {
  constructor({
    taxonomyChoices = [],
    phylogenyChoices = [],
    activeViewType = 'taxonomy',
    taxonomyDatasetId = null,
    phylogenyDatasetId = null,
  } = {}) {
    this.taxonomyChoices = [...taxonomyChoices];
    this.phylogenyChoices = [...phylogenyChoices];
    this.activeViewType = activeViewType;
    this.taxonomyDatasetId =
      taxonomyDatasetId ?? this.taxonomyChoices[0]?.datasetId ?? null;
    this.phylogenyDatasetId =
      phylogenyDatasetId ?? this.phylogenyChoices[0]?.datasetId ?? null;
    this.generation = 0;
    this.activeRendererViewType = null;
  }

  selectDataset(viewType, datasetId) {
    this._assertViewType(viewType);
    const choices = this._choices(viewType);
    if (!choices.some(choice => choice.datasetId === datasetId)) {
      throw new Error(`Unavailable ${viewType} dataset: ${datasetId}`);
    }
    if (viewType === 'taxonomy') {
      this.taxonomyDatasetId = datasetId;
    } else {
      this.phylogenyDatasetId = datasetId;
    }
    this.activeViewType = viewType;
    return this.beginLoad();
  }

  setActiveView(viewType) {
    this._assertViewType(viewType);
    const datasetId = viewType === 'taxonomy'
      ? this.taxonomyDatasetId
      : this.phylogenyDatasetId;
    if (!this._choices(viewType).some(choice =>
      choice.datasetId === datasetId
    )) {
      throw new Error(`Unavailable ${viewType} dataset: ${datasetId || 'unset'}`);
    }
    this.activeViewType = viewType;
    return this.beginLoad();
  }

  restoreSelections({ taxonomyDatasetId, phylogenyDatasetId, activeViewType }) {
    this._assertViewType(activeViewType);
    for (const [viewType, datasetId] of [
      ['taxonomy', taxonomyDatasetId],
      ['phylogeny', phylogenyDatasetId],
    ]) {
      if (!this._choices(viewType).some(choice => choice.datasetId === datasetId)) {
        throw new Error(`Unavailable ${viewType} dataset: ${datasetId}`);
      }
    }
    const previousViewType = this.activeViewType;
    const previousDatasetId = this.getActiveDatasetId();
    this.taxonomyDatasetId = taxonomyDatasetId;
    this.phylogenyDatasetId = phylogenyDatasetId;
    this.activeViewType = activeViewType;
    if (previousViewType !== activeViewType ||
        previousDatasetId !== this.getActiveDatasetId()) {
      this.beginLoad();
      return true;
    }
    return false;
  }

  beginLoad() {
    this.generation += 1;
    return this.snapshot();
  }

  isCurrent(snapshot) {
    return snapshot?.generation === this.generation &&
      snapshot.activeViewType === this.activeViewType &&
      snapshot.datasetId === this.getActiveDatasetId();
  }

  deactivateRenderer() {
    this.activeRendererViewType = null;
  }

  markRendererActivated(snapshot) {
    if (!this.isCurrent(snapshot)) return false;
    this.activeRendererViewType = snapshot.activeViewType;
    return true;
  }

  getActiveDatasetId() {
    return this.activeViewType === 'taxonomy'
      ? this.taxonomyDatasetId
      : this.phylogenyDatasetId;
  }

  snapshot() {
    return {
      generation: this.generation,
      activeViewType: this.activeViewType,
      datasetId: this.getActiveDatasetId(),
      taxonomyDatasetId: this.taxonomyDatasetId,
      phylogenyDatasetId: this.phylogenyDatasetId,
    };
  }

  _choices(viewType) {
    return viewType === 'taxonomy'
      ? this.taxonomyChoices
      : this.phylogenyChoices;
  }

  _assertViewType(viewType) {
    if (!['taxonomy', 'phylogeny'].includes(viewType)) {
      throw new Error(`Unknown view type: ${viewType}`);
    }
  }
}


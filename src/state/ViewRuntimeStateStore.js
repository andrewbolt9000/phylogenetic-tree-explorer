function cloneValue(value) {
  if (value instanceof Set) {
    return new Set([...value].map(cloneValue));
  }
  if (value instanceof Map) {
    return new Map([...value].map(([key, item]) => [
      cloneValue(key),
      cloneValue(item),
    ]));
  }
  if (Array.isArray(value)) {
    return value.map(cloneValue);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneValue(item)])
    );
  }
  return value;
}

function createState(view) {
  return {
    identity: {
      viewKey: view.viewKey,
      viewType: view.viewType,
    },
    selection: {
      entityId: null,
      entityType: view.viewType === 'taxonomy' ? 'placement' : 'phylogeny-node',
    },
    tree: {
      visibleNodeIds: [],
      collapsedNodeIds: [],
      reducedTreeView: false,
      sampling: {
        maxSampledSpecies: null,
        samples: [],
      },
    },
    viewport: null,
    details: null,
    presentation: {
      reducedTreeView: false,
    },
  };
}

function identityKey(view) {
  if (!view || !['taxonomy', 'phylogeny'].includes(view.viewType) ||
      typeof view.viewKey !== 'string' || !view.viewKey.trim()) {
    return null;
  }
  return view.viewKey;
}

function normalizeSelection(selection, fallbackType) {
  if (!selection || typeof selection !== 'object') {
    return {
      entityId: null,
      entityType: fallbackType,
    };
  }
  return {
    entityId: typeof selection.entityId === 'string' && selection.entityId
      ? selection.entityId
      : null,
    entityType: fallbackType,
  };
}

function normalizeTree(tree) {
  const source = tree && typeof tree === 'object' ? tree : {};
  const sampling = source.sampling && typeof source.sampling === 'object'
    ? source.sampling
    : {};
  return {
    visibleNodeIds: Array.isArray(source.visibleNodeIds)
      ? [...new Set(source.visibleNodeIds.filter(
        item => typeof item === 'string' && item
      ))]
      : [],
    collapsedNodeIds: Array.isArray(source.collapsedNodeIds)
      ? [...new Set(source.collapsedNodeIds.filter(
        item => typeof item === 'string' && item
      ))]
      : [],
    reducedTreeView: source.reducedTreeView === true,
    sampling: {
      maxSampledSpecies:
        Number.isFinite(sampling.maxSampledSpecies) &&
        sampling.maxSampledSpecies > 0
          ? sampling.maxSampledSpecies
          : null,
      samples: Array.isArray(sampling.samples)
        ? sampling.samples
          .filter(item => item && typeof item === 'object')
          .map(item => ({
            ancestorId: typeof item.ancestorId === 'string'
              ? item.ancestorId
              : null,
            terminalIds: Array.isArray(item.terminalIds)
              ? [...new Set(item.terminalIds.filter(
                id => typeof id === 'string' && id
              ))]
              : [],
          }))
          .filter(item => item.ancestorId)
        : [],
    },
  };
}

function normalizeViewport(viewport) {
  if (!viewport || typeof viewport !== 'object' ||
      !Number.isFinite(viewport.x) ||
      !Number.isFinite(viewport.y) ||
      !Number.isFinite(viewport.k) ||
      viewport.k <= 0) {
    return null;
  }
  return {
    x: viewport.x,
    y: viewport.y,
    k: viewport.k,
    contextKey: typeof viewport.contextKey === 'string'
      ? viewport.contextKey
      : null,
  };
}

function normalizeState(view, candidate) {
  const initial = createState(view);
  if (!candidate || typeof candidate !== 'object') return initial;
  const selection = normalizeSelection(
    candidate.selection,
    initial.selection.entityType
  );
  const details = candidate.details && typeof candidate.details === 'object'
    ? cloneValue(candidate.details)
    : null;
  return {
    ...initial,
    selection,
    tree: normalizeTree(candidate.tree),
    viewport: normalizeViewport(candidate.viewport),
    details: details?.entityId === selection.entityId ? details : null,
    presentation:
      candidate.presentation && typeof candidate.presentation === 'object'
        ? { ...initial.presentation, ...cloneValue(candidate.presentation) }
        : initial.presentation,
  };
}

function sanitizeForAvailability(state, {
  availableEntityIds = null,
  viewportContextKey = undefined,
} = {}) {
  const available = availableEntityIds
    ? new Set(availableEntityIds)
    : null;
  if (available) {
    state.tree.visibleNodeIds = state.tree.visibleNodeIds.filter(id =>
      available.has(id)
    );
    state.tree.collapsedNodeIds = state.tree.collapsedNodeIds.filter(id =>
      available.has(id)
    );
    state.tree.sampling.samples = state.tree.sampling.samples
      .filter(sample => available.has(sample.ancestorId))
      .map(sample => ({
        ...sample,
        terminalIds: sample.terminalIds.filter(id => available.has(id)),
      }))
      .filter(sample => sample.terminalIds.length > 0);
    if (state.selection.entityId &&
        !available.has(state.selection.entityId)) {
      state.selection.entityId = null;
    }
  }
  if (
    state.details &&
    (
      !state.selection.entityId ||
      state.details.entityId !== state.selection.entityId
    )
  ) {
    state.details = null;
  }
  if (
    state.viewport &&
    viewportContextKey !== undefined &&
    state.viewport.contextKey !== viewportContextKey
  ) {
    state.viewport = null;
  }
  return state;
}

export class ViewRuntimeStateStore {
  constructor() {
    this.states = new Map();
  }

  getOrCreate(view) {
    const key = identityKey(view);
    if (!key) return null;
    if (!this.states.has(key)) {
      this.states.set(key, createState(view));
    }
    return cloneValue(this.states.get(key));
  }

  read(view) {
    const key = identityKey(view);
    return key && this.states.has(key)
      ? cloneValue(this.states.get(key))
      : null;
  }

  save(view, state) {
    const key = identityKey(view);
    if (!key) return null;
    const normalized = normalizeState(view, state);
    this.states.set(key, normalized);
    return cloneValue(normalized);
  }

  update(view, section, update) {
    const key = identityKey(view);
    if (!key) return null;
    const current = this.getOrCreate(view);
    const previous = current[section];
    if (previous === undefined || typeof update !== 'function') return current;
    const next = update(cloneValue(previous));
    current[section] = cloneValue(next);
    return this.save(view, current);
  }

  restore(view, validation = {}) {
    const key = identityKey(view);
    if (!key || !this.states.has(key)) {
      return this.getOrCreate(view);
    }
    const state = cloneValue(this.states.get(key));
    if (
      state.identity.viewKey !== key ||
      state.identity.viewType !== view.viewType
    ) {
      return createState(view);
    }
    return sanitizeForAvailability(state, validation);
  }

  clear(view) {
    const key = identityKey(view);
    if (!key) return false;
    return this.states.delete(key);
  }

  has(view) {
    const key = identityKey(view);
    return Boolean(key && this.states.has(key));
  }
}


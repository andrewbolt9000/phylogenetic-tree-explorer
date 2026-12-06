const VIEWPORT_CONTEXT_KEY = 'force-directed-v1';

export class ViewRuntimeStateAdapter {
  static capture({
    view,
    visualization = null,
    visibilityState = null,
    treeManipulation = null,
    selectedEntityId = undefined,
    detailsContext = null,
    presentation = {},
  }) {
    const selectedNodeId =
      selectedEntityId !== undefined
        ? selectedEntityId
        : visualization?.getSelectedNodeId?.() ?? null;
    const samples = treeManipulation?.projection?.getAllActiveSamples?.();
    const normalizedSamples = samples
      ? [...samples.values()].map(sample => ({
        ancestorId: sample.ancestorId,
        terminalIds: [...sample.terminalIds],
      }))
      : [];
    const details = detailsContext && selectedNodeId
      ? {
        ...detailsContext,
        entityId: selectedNodeId,
      }
      : null;
    return {
      identity: {
        viewKey: view.viewKey,
        viewType: view.viewType,
      },
      selection: {
        entityId: selectedNodeId,
        entityType: view.viewType === 'taxonomy'
          ? 'placement'
          : 'phylogeny-node',
      },
      tree: {
        visibleNodeIds: visibilityState
          ? [...visibilityState.getVisibleNodeIds()]
          : [],
        collapsedNodeIds: visibilityState
          ? [...visibilityState.collapsedNodeIds]
          : [],
        reducedTreeView: Boolean(
          visualization?.showReducedTree ?? presentation.reducedTreeView
        ),
        sampling: {
          maxSampledSpecies:
            treeManipulation?.projection?.options?.maxSampledSpecies ?? null,
          samples: normalizedSamples,
        },
      },
      viewport: visualization?.getViewportTransform?.()
        ? {
          ...visualization.getViewportTransform(),
          contextKey: VIEWPORT_CONTEXT_KEY,
        }
        : null,
      details,
      presentation: { ...presentation },
    };
  }

  static apply(state, {
    visualization = null,
    visibilityState = null,
    treeManipulation = null,
    settings = null,
  } = {}) {
    if (!state || typeof state !== 'object') return false;
    if (visibilityState) {
      visibilityState.restoreVisibilityState?.({
        visibleNodeIds: state.tree?.visibleNodeIds,
        collapsedNodeIds: state.tree?.collapsedNodeIds,
      });
    }
    if (treeManipulation?.projection) {
      treeManipulation.projection.restoreActiveSamples?.(
        state.tree?.sampling?.samples || [],
        state.tree?.sampling?.maxSampledSpecies
      );
      treeManipulation.projection.regenerate?.();
    }
    if (visualization) {
      visualization.setSelectedNode?.(state.selection?.entityId ?? null);
      visualization.setReducedTreeMode?.(
        state.tree?.reducedTreeView === true
      );
      if (state.viewport?.contextKey === VIEWPORT_CONTEXT_KEY) {
        visualization.setViewportTransform?.(state.viewport);
      }
    }
    if (settings && state.presentation &&
        typeof settings.setSetting === 'function') {
      const knownSettings = typeof settings.getSettings === 'function'
        ? settings.getSettings()
        : {};
      for (const [key, value] of Object.entries(state.presentation)) {
        if (!Object.prototype.hasOwnProperty.call(knownSettings, key)) continue;
        settings.setSetting(key, value);
      }
    }
    return true;
  }
}

export { VIEWPORT_CONTEXT_KEY };


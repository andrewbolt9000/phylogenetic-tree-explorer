function usageType(result) {
  const sourceStatus = String(
    result.sourceStatus || result.status || ''
  ).toLocaleLowerCase();
  if (sourceStatus === 'ambiguous synonym') return 'ambiguous';
  if (result.status === 'provisional' ||
      sourceStatus === 'provisionally accepted') {
    return 'provisional';
  }
  if (result.status === 'synonym' || sourceStatus === 'synonym') {
    return 'synonym';
  }
  if (result.status === 'unresolved' || sourceStatus === 'unresolved') {
    return 'unresolved';
  }
  return 'accepted';
}

export function formatTaxonomySearchResult(result, componentName = null) {
  const name = `${result.name}${
    result.authorship ? ` ${result.authorship}` : ''
  }`;
  const rank = result.rank || 'unranked';
  const type = usageType(result);
  const component = componentName || result.componentName || 'CoL Base component';

  if (type === 'accepted') {
    return `${name} — ${rank} — Accepted placement in CoL Base — ${component}`;
  }
  if (type === 'provisional') {
    return `${name} — ${rank} — Provisional source usage; not accepted in CoL Base — ${component}`;
  }
  if (type === 'synonym') {
    const destination = result.acceptedTargetName;
    return destination
      ? `${name} — ${rank} — Synonym → accepted placement: ${destination}; select to navigate`
      : `${name} — ${rank} — Synonym — source detail only; no confirmed accepted destination`;
  }
  if (type === 'ambiguous') {
    return `${name} — ${rank} — Ambiguous synonym — source detail only; no verified destination`;
  }
  return `${name} — ${rank} — Unresolved usage — source detail only; no verified destination`;
}

export function taxonomySearchResultType(result) {
  return usageType(result);
}

export class ImagePreferenceStore {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
    this.key = 'cladovision:image-preferences:v1';
  }

  _read() {
    if (!this.storage) return { version: 1, preferences: {} };
    try {
      const value = JSON.parse(this.storage.getItem(this.key));
      if (value && value.version === 1 && value.preferences) return value;
    } catch (error) {
      return { version: 1, preferences: {} };
    }
    return { version: 1, preferences: {} };
  }

  _write(value) {
    if (!this.storage) throw new Error('Browser localStorage is unavailable');
    this.storage.setItem(this.key, JSON.stringify(value));
  }

  identityKey(identity) {
    if (identity?.kind === 'canonical' && identity.canonicalTaxonId) {
      return `canonical:${identity.canonicalTaxonId}`;
    }
    if (identity?.specificNodeUuid) {
      return `provisional:phylopic-node:${identity.specificNodeUuid}`;
    }
    if (identity?.sourceProvider && identity.sourceTaxonId) {
      return `provisional:${identity.sourceProvider}:${identity.sourceTaxonId}`;
    }
    if (identity?.workingTaxonId) {
      return `provisional:working-taxon:${identity.workingTaxonId}`;
    }
    throw new Error('No stable identity is available for an image preference');
  }

  get(identity) {
    const key = this.identityKey(identity);
    return this._read().preferences[key] || null;
  }

  set(identity, image, now = new Date()) {
    if (!identity || !image?.imageUuid) throw new Error('Invalid image preference');
    const key = this.identityKey(identity);
    const registry = this._read();
    registry.preferences[key] = {
      identity: identity.kind === 'canonical'
        ? { kind: 'canonical', canonicalTaxonId: identity.canonicalTaxonId }
        : {
            kind: 'provisional',
            specificNodeUuid: identity.specificNodeUuid || null,
            sourceProvider: identity.sourceProvider || null,
            sourceTaxonId: identity.sourceTaxonId || null,
            workingTaxonId: identity.workingTaxonId || null,
            scientificName: identity.scientificName || null,
          },
      imageUuid: image.imageUuid,
      image: {
        imageUuid: image.imageUuid,
        attribution: image.attribution || '',
        contributor: image.contributor || '',
        licenseUrl: image.licenseUrl || image.license_url || '',
        sourceUrl: image.sourceUrl || image.image_api_url || '',
        vectorUrl: image.vectorUrl || image.vector_url || '',
      },
      humanSelected: true,
      selectedAtUtc: now.toISOString(),
    };
    this._write(registry);
    return registry.preferences[key];
  }
}

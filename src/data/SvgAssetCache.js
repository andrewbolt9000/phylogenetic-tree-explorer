export class SvgAssetCache {
  constructor({
    fetchFn = (...args) => fetch(...args),
    createObjectUrl = blob => URL.createObjectURL(blob),
    revokeObjectUrl = url => URL.revokeObjectURL(url),
    validate = content => /<svg[\s>]/i.test(content),
  } = {}) {
    this.fetchFn = fetchFn;
    this.createObjectUrl = createObjectUrl;
    this.revokeObjectUrl = revokeObjectUrl;
    this.validate = validate;
    this.promises = new Map();
    this.failed = new Map();
    this.urls = new Map();
  }

  load(url) {
    if (!url) return Promise.reject(new Error('SVG URL is required'));
    if (this.promises.has(url)) return this.promises.get(url);
    const promise = this.fetchFn(`./${url.replace(/^\.?\//, '')}`)
      .then(response => {
        if (!response.ok) {
          throw new Error(`SVG load failed: HTTP ${response.status}`);
        }
        return response.text();
      })
      .then(content => {
        if (!this.validate(content)) {
          throw new Error(`Invalid SVG payload: ${url}`);
        }
        const objectUrl = this.createObjectUrl(
          new Blob([content], { type: 'image/svg+xml' })
        );
        this.urls.set(url, objectUrl);
        return objectUrl;
      })
      .catch(error => {
        this.failed.set(url, error);
        this.promises.delete(url);
        throw error;
      });
    this.promises.set(url, promise);
    return promise;
  }

  peek(url) {
    return this.promises.get(url) || null;
  }

  clearFailure(url) {
    this.failed.delete(url);
  }

  withdraw(url) {
    const objectUrl = this.urls.get(url);
    if (objectUrl) this.revokeObjectUrl(objectUrl);
    this.urls.delete(url);
    this.promises.delete(url);
    this.failed.delete(url);
  }
}

